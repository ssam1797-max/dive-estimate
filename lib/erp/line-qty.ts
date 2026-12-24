/** 현황 목록에서 수량 바로 고치기 규칙 — 서버·화면 공용 (DB 접근 없음) */

/** 입력한 글자 → 수량. 숫자가 아니면 null (소수 넷째 자리까지) */
export function parseQty(raw: string): number | null {
  const t = raw.replace(/,/g, "").trim();
  if (!/^-?\d+(\.\d{1,4})?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && Math.abs(n) <= 1_000_000 ? n : null;
}

/** 바꿀 수 없으면 이유, 괜찮으면 null. 부호는 못 바꿈: 매출이 반품으로 뒤집히면 잔액·재고가 거꾸로 감 */
export function qtyChangeError(prev: number, next: number | null): string | null {
  if (next == null) return "수량을 숫자로 적어 주세요.";
  if (next === 0) return "수량 0은 저장할 수 없어요. 줄을 빼려면 거래를 눌러 전표에서 지워 주세요.";
  if (prev >= 0 && next < 0) return "수량을 마이너스로 바꿀 수 없어요. 돌려받은 물건은 [교환·반품]으로 적어 주세요.";
  if (prev < 0 && next > 0) return "반품 줄이라 수량 앞에 −를 붙여 주세요.";
  return null;
}
