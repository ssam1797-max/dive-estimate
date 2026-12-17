import { NextResponse } from "next/server";
import { requireAdminOrCronSecret } from "@/lib/auth/admin-session";
import { importIdcmapEstimates } from "@/lib/estimates/idcmap-orders";

/**
 * IDC맵 강사 장비 주문 → 견적서 보관함 (00036)
 * - 10분마다 자동: netlify/functions/idcmap-estimates-sync.mts 가 x-cron-secret 으로 호출 (?mode=auto)
 * - 보관함 [IDC맵 주문 가져오기] 버튼(관리자)
 */
export const maxDuration = 60;

export async function POST(request: Request) {
  const denied = await requireAdminOrCronSecret(request);
  if (denied) return denied;
  const mode = new URL(request.url).searchParams.get("mode") === "auto" ? "auto" : "manual";
  const result = await importIdcmapEstimates(mode);
  return NextResponse.json(result, { status: result.error ? 500 : 200 });
}
