import { NextResponse } from "next/server";
import { requireAdminOrCronSecret } from "@/lib/auth/admin-session";
import { importPending } from "@/lib/erp/idcmap";

/**
 * IDC맵 강사 주문 매입·매출 가져오기
 * - 매월 1일 자동: netlify/functions/idcmap-import-monthly.mts 가 x-cron-secret 으로 호출 (?mode=auto)
 * - 관리자 쿠키로도 호출 가능
 */
export const maxDuration = 60;

export async function POST(request: Request) {
  const denied = await requireAdminOrCronSecret(request);
  if (denied) return denied;
  const mode = new URL(request.url).searchParams.get("mode") === "auto" ? "auto" : "manual";
  const result = await importPending(mode);
  return NextResponse.json(result, { status: result.error ? 500 : 200 });
}
