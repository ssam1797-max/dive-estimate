/**
 * scubapro.co.kr(스쿠버프로 수입사 사이트) 자동 동기화의 진입점. 하루 한 번
 * 새벽 4시(KST, 19:00 UTC)에 실행한다(2026-12-10 사용자 결정 — 3시간마다에서
 * 변경). 인터오션몰과 같은 시각이지만 사이트가 달라 서로 부담을 주지 않는다.
 *
 * 예약 함수는 30초 안에 끝나야 해서, 실제 수집은 백그라운드 함수
 * (scubapro-sync-background.mts, 최대 15분)를 호출만 하고 바로 끝난다
 * (interocean-sync-trigger.mts 와 같은 구성).
 */
export const config = {
  schedule: "0 19 * * *",
};

const handler = async () => {
  const siteUrl = process.env.URL;
  const cronSecret = process.env.CRON_SECRET;

  if (!siteUrl || !cronSecret) {
    console.error(
      "[scubapro-sync-trigger] URL 또는 CRON_SECRET 환경 변수가 설정되지 않았습니다. " +
        "Netlify Site configuration > Environment variables 를 확인하세요."
    );
    return new Response("설정 누락", { status: 500 });
  }

  try {
    const response = await fetch(`${siteUrl}/.netlify/functions/scubapro-sync-background`, {
      method: "POST",
      headers: { "x-cron-secret": cronSecret },
    });
    console.log(`[scubapro-sync-trigger] 백그라운드 동기화 호출 상태: ${response.status}`);
  } catch (error) {
    console.error("[scubapro-sync-trigger] 백그라운드 함수 호출 실패:", error);
  }

  return new Response("triggered", { status: 202 });
};

export default handler;
