import { timingSafeEqual } from "node:crypto";

/**
 * 인터오션몰 동기화 실제 작업(백그라운드 함수, 최대 15분).
 * 걸, 스트림트레일, 트라이온, 오션리프를 브랜드별로 차례로 수집한다.
 * interocean-sync-trigger.mts 가 매일 새벽 4시(KST)에 HTTP로 호출한다.
 *
 * pongdang-sync-background.mts 와 같은 이유로 크롤러/DB 코드를 직접
 * import하지 않고, 같은 사이트의 API 라우트(/api/equipment/import/interocean)
 * 를 조각 단위로 반복 호출한다. 한 브랜드가 끝까지 성공했을 때만 그 브랜드의
 * "사이트에서 내려간 상품 품절 처리"(finalize)를 호출한다 — 중간에 실패했는데
 * 호출하면 아직 못 받은 상품까지 품절로 잘못 바뀐다. 한 브랜드가 실패해도
 * 다음 브랜드는 계속 수집한다.
 */
export const config = {
  background: true,
};

function hasValidCronSecret(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const provided = request.headers.get("x-cron-secret");
  if (!provided) return false;
  const secretBuf = Buffer.from(secret);
  const providedBuf = Buffer.from(provided);
  if (secretBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(secretBuf, providedBuf);
}

interface ChunkSummary {
  catalogYear: number;
  totalParsed: number;
  insertedCount: number;
  updatedCount: number;
  protectedCount: number;
  failedCount: number;
  warnings: string[];
  seenItemIds: string[];
  items?: { category?: string }[];
  next: { page: number; offset: number } | null;
}

interface SyncRunInput {
  startedAt: string;
  status: "success" | "error";
  totalParsed: number;
  insertedCount: number;
  updatedCount: number;
  protectedCount: number;
  failedCount: number;
  soldOutCount: number;
  /** 이번에 저장한 상품의 카테고리 수. */
  distinctCategoryCount: number;
  message: string | null;
}

/** "데이터 동기화 현황" 실행 로그에 브랜드별로 1건 남긴다. 기록 실패는 동기화 결과를 바꾸지 않는다. */
async function persistSyncRun(
  siteUrl: string,
  headers: Record<string, string>,
  sourceKey: string,
  input: SyncRunInput
): Promise<void> {
  try {
    const response = await fetch(`${siteUrl}/api/equipment/sync-runs`, {
      method: "POST",
      headers,
      // 기록 요청이 멈춰도 이미 끝난 동기화 함수가 붙잡혀 있지 않게 끊는다.
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        source: `interocean:${sourceKey}`,
        ...input,
        finishedAt: new Date().toISOString(),
        distinctBrandCount: 1,
        // 수입사 사이트 수집은 품절이던 상품이 다시 보이면 저장 때 바로 재고 있음으로 바뀌어,
        // 퐁당처럼 "재입고"를 따로 세지 않는다.
        restoredCount: 0,
      }),
    });
    if (!response.ok) {
      console.error(`[interocean-sync-background] ${sourceKey} 실행 기록 저장 거부: HTTP ${response.status}`);
    }
  } catch (error) {
    console.error(`[interocean-sync-background] ${sourceKey} 실행 기록 저장 실패:`, error);
  }
}

/**
 * 수집할 브랜드 키(lib/equipment/interoceanSources.ts 의 key). 이 함수는 위
 * 이유로 앱 코드를 import 하지 않아서 목록을 여기 따로 둔다 — 브랜드를
 * 추가하면 두 곳을 같이 고칠 것.
 */
const SOURCE_KEYS: readonly string[] = ["gull", "streamtrail", "trion", "oceanreef"];

/**
 * ?sources=gull,oceanreef 처럼 이번에 수집할 브랜드를 고른다(없으면 전체).
 * 네 브랜드 합계가 약 430개라 한 번에 돌리면 15분 제한에 가까워서,
 * interocean-sync-trigger.mts 가 두 묶음으로 나눠 호출한다.
 */
function pickSources(request: Request): string[] {
  const raw = new URL(request.url).searchParams.get("sources");
  if (!raw) return [...SOURCE_KEYS];
  const wanted = raw.split(",").map((key) => key.trim());
  return SOURCE_KEYS.filter((key) => wanted.includes(key));
}

const CHUNK_MAX_ATTEMPTS = 3;
const CHUNK_RETRY_DELAY_MS = 10000;
/** 무한 반복 방지(실측 170개 = 조각 약 18개). */
const MAX_CHUNKS = 80;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function postJsonWithRetry<T>(
  url: string,
  headers: Record<string, string>,
  body?: unknown
): Promise<T> {
  let lastError = "동기화에 실패했습니다.";

  for (let attempt = 1; attempt <= CHUNK_MAX_ATTEMPTS; attempt += 1) {
    if (attempt > 1) await sleep(CHUNK_RETRY_DELAY_MS * (attempt - 1));
    try {
      const response = await fetch(url, {
        method: "POST",
        headers,
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      let parsed: (T & { error?: string }) | null = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        lastError = `JSON이 아닌 응답(HTTP ${response.status})`;
      }
      if (parsed) {
        if (response.ok && !parsed.error) return parsed;
        lastError = parsed.error ?? `HTTP ${response.status}`;
        if (response.status < 500) break;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : "요청 실패";
    }
  }

  throw new Error(lastError);
}

const handler = async (request: Request) => {
  if (!hasValidCronSecret(request)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const siteUrl = process.env.URL;
  const cronSecret = process.env.CRON_SECRET;
  if (!siteUrl || !cronSecret) {
    console.error("[interocean-sync-background] URL 또는 CRON_SECRET 환경 변수가 설정되지 않았습니다.");
    return new Response("설정 누락", { status: 500 });
  }

  const headers = { "x-cron-secret": cronSecret, "Content-Type": "application/json" };
  const failures: string[] = [];

  const sourceKeys = pickSources(request);
  if (sourceKeys.length === 0) {
    return new Response("수집할 브랜드가 없습니다(sources 확인).", { status: 400 });
  }

  for (const sourceKey of sourceKeys) {
    try {
      await syncSource(siteUrl, headers, sourceKey);
    } catch (error) {
      const message = error instanceof Error ? error.message : "동기화 중 알 수 없는 오류가 발생했습니다.";
      console.error(`[interocean-sync-background] ${sourceKey} 동기화 실패:`, message);
      failures.push(`${sourceKey}: ${message}`);
    }
  }

  if (failures.length > 0) {
    return new Response(`일부 브랜드 실패\n${failures.join("\n")}`, { status: 500 });
  }
  return new Response("ok", { status: 200 });
};

/** 브랜드 하나를 끝까지 수집하고, 성공하면 사이트에서 내려간 상품을 품절 처리한다. */
async function syncSource(
  siteUrl: string,
  headers: Record<string, string>,
  sourceKey: string
): Promise<void> {
  const seenItemIds: string[] = [];
  const totals = { totalParsed: 0, insertedCount: 0, updatedCount: 0, protectedCount: 0, failedCount: 0 };
  const warnings: string[] = [];
  let catalogYear = new Date().getFullYear();
  let soldOutCount = 0;
  const startedAt = new Date().toISOString();
  const categories = new Set<string>();
  const base = `${siteUrl}/api/equipment/import/interocean?source=${sourceKey}`;

  try {
    let next: { page: number; offset: number } | null = { page: 1, offset: 0 };
    let chunks = 0;

    while (next !== null) {
      chunks += 1;
      if (chunks > MAX_CHUNKS) throw new Error("조각 수가 너무 많아 중단했습니다. 사이트 구조가 바뀌었을 수 있습니다.");

      const url = `${base}&page=${next.page}&offset=${next.offset}`;
      let body: ChunkSummary;
      try {
        body = await postJsonWithRetry<ChunkSummary>(url, headers);
      } catch (error) {
        const message = error instanceof Error ? error.message : "동기화에 실패했습니다.";
        throw new Error(`[${next.page}페이지 ${next.offset}번째부터] ${message}`);
      }

      catalogYear = body.catalogYear;
      totals.totalParsed += body.totalParsed;
      totals.insertedCount += body.insertedCount;
      totals.updatedCount += body.updatedCount;
      totals.protectedCount += body.protectedCount;
      totals.failedCount += body.failedCount;
      seenItemIds.push(...body.seenItemIds);
      warnings.push(...body.warnings);
      for (const item of body.items ?? []) if (item.category) categories.add(item.category);
      next = body.next;
    }

    if (totals.totalParsed === 0) {
      throw new Error("인터오션몰에서 상품을 하나도 가져오지 못했습니다. 사이트 구조가 바뀌었을 수 있습니다.");
    }

    try {
      const result = await postJsonWithRetry<{ ok: true; soldOutCount: number }>(
        `${base}&finalize=1`,
        headers,
        { catalogYear, seenItemIds }
      );
      soldOutCount = result.soldOutCount;
    } catch (error) {
      // 상품 저장은 끝났지만 "사이트에서 내려간 상품 품절 처리"를 못 했으니 실패로 알린다.
      const message = error instanceof Error ? error.message : "요청 실패";
      throw new Error(`상품 ${totals.totalParsed}건은 저장했지만 품절 반영에 실패했습니다: ${message}`);
    }

    if (warnings.length > 0) {
      console.warn(
        `[interocean-sync-background] ${sourceKey} 경고 ${warnings.length}건:\n${warnings.slice(0, 30).join("\n")}`
      );
    }
    console.log(
      `[interocean-sync-background] ${sourceKey} 완료: ${totals.totalParsed}건 ` +
        `(신규 ${totals.insertedCount} · 갱신 ${totals.updatedCount} · ` +
        `확인필요 ${totals.protectedCount} · 실패 ${totals.failedCount} · 사이트에서 내려감 ${soldOutCount})`
    );
    await persistSyncRun(siteUrl, headers, sourceKey, {
      startedAt,
      status: "success",
      ...totals,
      soldOutCount,
      distinctCategoryCount: categories.size,
      message: warnings.length > 0 ? `경고 ${warnings.length}건: ${warnings.slice(0, 3).join(" / ")}` : null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "동기화 중 알 수 없는 오류가 발생했습니다.";
    await persistSyncRun(siteUrl, headers, sourceKey, { startedAt, status: "error", ...totals, soldOutCount, distinctCategoryCount: categories.size, message });
    throw error;
  }
}

export default handler;
