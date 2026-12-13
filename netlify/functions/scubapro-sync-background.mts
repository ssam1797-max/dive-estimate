import { timingSafeEqual } from "node:crypto";

/**
 * scubapro.co.kr 스쿠버프로 동기화 실제 작업(백그라운드 함수, 최대 15분).
 * scubapro-sync-trigger.mts 가 매일 새벽 4시(KST)에 HTTP로 호출한다.
 *
 * 인터오션몰 동기화와 같은 구성이다 — 크롤러/DB 코드를 직접
 * import하지 않고, 같은 사이트의 API 라우트(/api/equipment/import/scubapro)
 * 를 조각(카테고리 목록 1페이지) 단위로 반복 호출한다. 전체가 끝까지 성공했을 때만 "사이트에서
 * 내려간 상품 품절 처리"(finalize)를 호출한다 — 중간에 실패했는데 호출하면
 * 아직 못 받은 상품까지 품절로 잘못 바뀐다.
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
  next: { section: number; page: number } | null;
  truncated?: boolean;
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

/** "데이터 동기화 현황" 실행 로그에 1건 남긴다. 기록 실패는 동기화 결과를 바꾸지 않는다. */
async function persistSyncRun(
  siteUrl: string,
  headers: Record<string, string>,
  input: SyncRunInput
): Promise<void> {
  try {
    const response = await fetch(`${siteUrl}/api/equipment/sync-runs`, {
      method: "POST",
      headers,
      // 기록 요청이 멈춰도 이미 끝난 동기화 함수가 붙잡혀 있지 않게 끊는다.
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        source: "scubapro",
        ...input,
        finishedAt: new Date().toISOString(),
        distinctBrandCount: 1,
        // 수입사 사이트 수집은 품절이던 상품이 다시 보이면 저장 때 바로 재고 있음으로 바뀌어,
        // 퐁당처럼 "재입고"를 따로 세지 않는다.
        restoredCount: 0,
      }),
    });
    if (!response.ok) console.error(`[scubapro-sync-background] 실행 기록 저장 거부: HTTP ${response.status}`);
  } catch (error) {
    console.error("[scubapro-sync-background] 실행 기록 저장 실패:", error);
  }
}

const CHUNK_MAX_ATTEMPTS = 3;
const CHUNK_RETRY_DELAY_MS = 10000;
/** 무한 반복 방지(실측 약 410개 = 조각 약 35개). */
const MAX_CHUNKS = 120;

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
    console.error("[scubapro-sync-background] URL 또는 CRON_SECRET 환경 변수가 설정되지 않았습니다.");
    return new Response("설정 누락", { status: 500 });
  }

  const headers = { "x-cron-secret": cronSecret, "Content-Type": "application/json" };
  const seenItemIds: string[] = [];
  const totals = { totalParsed: 0, insertedCount: 0, updatedCount: 0, protectedCount: 0, failedCount: 0 };
  const warnings: string[] = [];
  let catalogYear = new Date().getFullYear();
  let truncated = false;
  let soldOutCount = 0;
  const startedAt = new Date().toISOString();
  const categories = new Set<string>();

  try {
    let next: { section: number; page: number } | null = { section: 0, page: 1 };
    let chunks = 0;

    while (next !== null) {
      chunks += 1;
      if (chunks > MAX_CHUNKS) throw new Error("조각 수가 너무 많아 중단했습니다. 사이트 구조가 바뀌었을 수 있습니다.");

      const url = `${siteUrl}/api/equipment/import/scubapro?section=${next.section}&page=${next.page}`;
      let body: ChunkSummary;
      try {
        body = await postJsonWithRetry<ChunkSummary>(url, headers);
      } catch (error) {
        const message = error instanceof Error ? error.message : "동기화에 실패했습니다.";
        throw new Error(`[카테고리 ${next.section + 1}번째 ${next.page}페이지] ${message}`);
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
      if (body.truncated) truncated = true;
      next = body.next;
    }

    if (totals.totalParsed === 0) {
      throw new Error("scubapro.co.kr 에서 스쿠버프로 상품을 하나도 가져오지 못했습니다. 사이트 구조가 바뀌었을 수 있습니다.");
    }

    // 카테고리를 끝까지 못 읽었으면 못 본 상품이 품절로 잘못 바뀌므로 품절 처리를 하지 않는다.
    if (truncated) {
      throw new Error(
        `상품 ${totals.totalParsed}건은 저장했지만 페이지 수 제한으로 일부 카테고리를 끝까지 못 읽어 품절 반영을 건너뛰었습니다.`
      );
    }

    try {
      const result = await postJsonWithRetry<{ ok: true; soldOutCount: number }>(
        `${siteUrl}/api/equipment/import/scubapro?finalize=1`,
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
      console.warn(`[scubapro-sync-background] 경고 ${warnings.length}건:\n${warnings.slice(0, 30).join("\n")}`);
    }
    console.log(
      `[scubapro-sync-background] 완료: ${totals.totalParsed}건 ` +
        `(신규 ${totals.insertedCount} · 갱신 ${totals.updatedCount} · ` +
        `확인필요 ${totals.protectedCount} · 실패 ${totals.failedCount} · 사이트에서 내려감 ${soldOutCount})`
    );
    await persistSyncRun(siteUrl, headers, {
      startedAt,
      status: "success",
      ...totals,
      soldOutCount,
      distinctCategoryCount: categories.size,
      message: warnings.length > 0 ? `경고 ${warnings.length}건: ${warnings.slice(0, 3).join(" / ")}` : null,
    });
    return new Response("ok", { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "동기화 중 알 수 없는 오류가 발생했습니다.";
    console.error("[scubapro-sync-background] 동기화 실패:", message);
    await persistSyncRun(siteUrl, headers, { startedAt, status: "error", ...totals, soldOutCount, distinctCategoryCount: categories.size, message });
    return new Response(message, { status: 500 });
  }
};

export default handler;
