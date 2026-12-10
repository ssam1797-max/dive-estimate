/**
 * 인터오션몰(걸 등 수입사 ㈜인터오션 공식몰) 자동 동기화의 진입점. 3시간마다
 * (매시 30분, KST 00:30/03:30/…) 실행한다 — 재고 때문에 퐁당 대신 여기서
 * 가져오는 브랜드라 퐁당(6시간마다)보다 자주 돈다.
 *
 * 예약 함수는 30초 안에 끝나야 해서, 실제 수집은 백그라운드 함수
 * (interocean-sync-background.mts, 최대 15분)를 호출만 하고 바로 끝난다
 * (pongdang-sync-trigger.mts 와 같은 구성).
 *
 * 브랜드 네 개(약 430개 상품)를 한 번에 돌리면 백그라운드 함수 15분 제한에
 * 가까워서, 상품 수가 비슷한 두 묶음으로 나눠 따로 호출한다.
 */
const SOURCE_GROUPS = ["gull,oceanreef", "streamtrail,trion"];
export const config = {
  schedule: "30 */3 * * *",
};

const handler = async () => {
  const siteUrl = process.env.URL;
  const cronSecret = process.env.CRON_SECRET;

  if (!siteUrl || !cronSecret) {
    console.error(
      "[interocean-sync-trigger] URL 또는 CRON_SECRET 환경 변수가 설정되지 않았습니다. " +
        "Netlify Site configuration > Environment variables 를 확인하세요."
    );
    return new Response("설정 누락", { status: 500 });
  }

  for (const sources of SOURCE_GROUPS) {
    try {
      const response = await fetch(
        `${siteUrl}/.netlify/functions/interocean-sync-background?sources=${sources}`,
        { method: "POST", headers: { "x-cron-secret": cronSecret } }
      );
      if (response.ok) {
        console.log(`[interocean-sync-trigger] ${sources} 백그라운드 동기화 호출 상태: ${response.status}`);
      } else {
        console.error(`[interocean-sync-trigger] ${sources} 백그라운드 동기화 호출 거부: HTTP ${response.status}`);
      }
    } catch (error) {
      console.error(`[interocean-sync-trigger] ${sources} 백그라운드 함수 호출 실패:`, error);
    }
  }

  return new Response("triggered", { status: 202 });
};

export default handler;
