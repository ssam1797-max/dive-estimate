/**
 * 인터오션몰(걸 등 수입사 ㈜인터오션 공식몰) 자동 동기화의 진입점. 하루 한 번
 * 새벽 4시(KST, 19:00 UTC)에 실행한다(2026-12-10 사용자 결정 — 3시간마다에서 변경).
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
  schedule: "0 19 * * *",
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

  const failures: string[] = [];
  for (const sources of SOURCE_GROUPS) {
    try {
      const response = await fetch(
        `${siteUrl}/.netlify/functions/interocean-sync-background?sources=${sources}`,
        // 예약 함수는 약 30초 안에 끝나야 해서, 한 묶음 호출이 멈춰도 다음 묶음을 부를 수 있게 끊는다.
        { method: "POST", headers: { "x-cron-secret": cronSecret }, signal: AbortSignal.timeout(10000) }
      );
      if (response.ok) {
        console.log(`[interocean-sync-trigger] ${sources} 백그라운드 동기화 호출 상태: ${response.status}`);
      } else {
        console.error(`[interocean-sync-trigger] ${sources} 백그라운드 동기화 호출 거부: HTTP ${response.status}`);
        failures.push(`${sources}: HTTP ${response.status}`);
      }
    } catch (error) {
      // 시간 초과는 요청이 이미 접수돼 실행 중일 수 있어 실패로 세지 않는다. 실제 결과는
      // 백그라운드 함수가 "데이터 동기화 현황" 실행 로그에 브랜드별로 남긴다.
      if (error instanceof Error && error.name === "TimeoutError") {
        console.warn(`[interocean-sync-trigger] ${sources} 응답이 10초 안에 오지 않았습니다(실행 여부는 실행 로그에서 확인).`);
        continue;
      }
      console.error(`[interocean-sync-trigger] ${sources} 백그라운드 함수 호출 실패:`, error);
      failures.push(`${sources}: 호출 실패`);
    }
  }

  // 한 묶음이라도 호출이 거부되면 예약 실행을 실패로 남겨 알 수 있게 한다.
  if (failures.length > 0) {
    return new Response(`일부 묶음 호출 실패\n${failures.join("\n")}`, { status: 500 });
  }
  return new Response("triggered", { status: 202 });
};

export default handler;
