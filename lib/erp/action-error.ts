/**
 * 서버 저장 실패 문구
 * 화면을 연 뒤에 새 버전이 배포되면, 예전 화면의 저장 버튼이 서버와 어긋나 실패한다(Next.js Server Action 주소가 바뀜).
 * 그때는 '연결이 끊겼어요'가 아니라 새로고침하라고 안내한다.
 */
export function actionErrorText(err: unknown, verb = "저장") {
  const m = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? "");
  if (/server action|failed to find|deployment|unexpected response|chunk/i.test(m)) {
    return `프로그램이 새 버전으로 바뀌어서 ${verb}하지 못했어요. 고친 값을 기억해 두고 Ctrl+Shift+R(Mac은 Cmd+Shift+R)로 새로고침한 뒤 다시 해 주세요.`;
  }
  return `${verb} 중 연결이 끊겼어요. 잠시 후 다시 시도해주세요. 계속되면 Ctrl+Shift+R로 새로고침해 주세요.`;
}
