import { timingSafeEqual } from "node:crypto";

/**
 * 인터오션몰 걸(GULL) 동기화 실제 작업(백그라운드 함수, 최대 15분).
 * interocean-sync-trigger.mts 가 3시간마다 HTTP로 호출한다.
 *
 * pongdang-sync-background.mts 와 같은 이유로 크롤러/DB 코드를 직접
 * import하지 않고, 같은 사이트의 API 라우트(/api/equipment/import/interocean)
 * 를 조각 단위로 반복 호출한다. 전체가 끝까지 성공했을 때만 "사이트에서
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
  next: { page: number; offset: number } | null;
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
  const seenItemIds: string[] = [];
  const totals = { totalParsed: 0, insertedCount: 0, updatedCount: 0, protectedCount: 0, failedCount: 0 };
  const warnings: string[] = [];
  let catalogYear = new Date().getFullYear();

  try {
    let next: { page: number; offset: number } | null = { page: 1, offset: 0 };
    let chunks = 0;

    while (next !== null) {
      chunks += 1;
      if (chunks > MAX_CHUNKS) throw new Error("조각 수가 너무 많아 중단했습니다. 사이트 구조가 바뀌었을 수 있습니다.");

      const url = `${siteUrl}/api/equipment/import/interocean?page=${next.page}&offset=${next.offset}`;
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
      next = body.next;
    }

    if (totals.totalParsed === 0) {
      throw new Error("인터오션몰에서 걸 상품을 하나도 가져오지 못했습니다. 사이트 구조가 바뀌었을 수 있습니다.");
    }

    let soldOutCount = 0;
    try {
      const result = await postJsonWithRetry<{ ok: true; soldOutCount: number }>(
        `${siteUrl}/api/equipment/import/interocean?finalize=1`,
        headers,
        { catalogYear, seenItemIds }
      );
      soldOutCount = result.soldOutCount;
    } catch (error) {
      console.error("[interocean-sync-background] 품절 반영 실패:", error);
    }

    if (warnings.length > 0) {
      console.warn(`[interocean-sync-background] 경고 ${warnings.length}건:\n${warnings.slice(0, 30).join("\n")}`);
    }
    console.log(
      `[interocean-sync-background] 완료: ${totals.totalParsed}건 ` +
        `(신규 ${totals.insertedCount} · 갱신 ${totals.updatedCount} · ` +
        `확인필요 ${totals.protectedCount} · 실패 ${totals.failedCount} · 사이트에서 내려감 ${soldOutCount})`
    );
    return new Response("ok", { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "동기화 중 알 수 없는 오류가 발생했습니다.";
    console.error("[interocean-sync-background] 동기화 실패:", message);
    return new Response(message, { status: 500 });
  }
};

export default handler;
