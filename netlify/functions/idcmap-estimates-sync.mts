/**
 * 10분마다 IDC맵 강사 장비 주문 → 견적서 보관함 (00036)
 * 실제 일은 /api/estimates/idcmap-import 가 함 (예약 함수는 호출만, idcmap-import-monthly 와 같은 방식)
 */
export const config = {
  schedule: "*/10 * * * *",
};

const handler = async () => {
  const siteUrl = process.env.URL;
  const cronSecret = process.env.CRON_SECRET;
  if (!siteUrl || !cronSecret) {
    console.error("[idcmap-estimates-sync] URL 또는 CRON_SECRET 환경 변수가 없습니다.");
    return new Response("설정 누락", { status: 500 });
  }
  try {
    const res = await fetch(`${siteUrl}/api/estimates/idcmap-import?mode=auto`, { method: "POST", headers: { "x-cron-secret": cronSecret } });
    console.log(`[idcmap-estimates-sync] 상태 ${res.status}: ${(await res.text()).slice(0, 300)}`);
  } catch (error) {
    console.error("[idcmap-estimates-sync] 호출 실패:", error);
  }
  return new Response("done", { status: 200 });
};

export default handler;
