/**
 * 매월 1일 IDC맵 강사 주문 매입·매출 가져오기 (00035)
 * schedule 은 UTC 기준 — "0 0 1 * *" = 매월 1일 00:00 UTC = 한국 09:00
 * 실제 일은 /api/erp/idcmap-import 가 함 (예약 함수는 호출만, pongdang-sync-trigger 와 같은 방식)
 */
export const config = {
  schedule: "0 0 1 * *",
};

const handler = async () => {
  const siteUrl = process.env.URL;
  const cronSecret = process.env.CRON_SECRET;
  if (!siteUrl || !cronSecret) {
    console.error("[idcmap-import-monthly] URL 또는 CRON_SECRET 환경 변수가 없습니다.");
    return new Response("설정 누락", { status: 500 });
  }
  try {
    const res = await fetch(`${siteUrl}/api/erp/idcmap-import?mode=auto`, { method: "POST", headers: { "x-cron-secret": cronSecret } });
    console.log(`[idcmap-import-monthly] 상태 ${res.status}: ${(await res.text()).slice(0, 300)}`);
  } catch (error) {
    console.error("[idcmap-import-monthly] 호출 실패:", error);
  }
  return new Response("done", { status: 200 });
};

export default handler;
