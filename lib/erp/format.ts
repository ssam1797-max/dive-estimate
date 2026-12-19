const won = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 0 });
const qtyFmt = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 4 });

export function formatWon(value: number | null | undefined): string {
  // || 0 : 반올림 결과가 -0 이면 "-0" 으로 보이지 않게 0 으로
  return won.format(Math.round(Number(value ?? 0)) || 0);
}

export function formatQty(value: number | null | undefined): string {
  return qtyFmt.format(Number(value ?? 0) || 0);
}

/** 서버(UTC)에서도 한국 날짜 기준으로 오늘을 YYYY-MM-DD 로 */
export function todayKST(): string {
  const now = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 10);
}

export function monthRange(date: string): { from: string; to: string } {
  const [y, m] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, "0")}` };
}

export function formatDate(date: string): string {
  const [y, m, d] = date.split("-");
  return `${y}.${m}.${d}`;
}

/**
 * 소비자가 대비 할인율 표시 (전표 단가 아래)
 *   소비자가 없음 → null, 단가 0 → null
 *   예: 소비자가 2,690,000 · 단가 1,345,000 → "소비자가 2,690,000원 대비 50% 할인"
 */
export function consumerDiscountText(consumerPrice: number | null | undefined, unitPrice: number): string | null {
  const c = Number(consumerPrice ?? 0);
  const p = Number(unitPrice ?? 0);
  if (!(c > 0) || !(p > 0)) return null;
  const pct = Math.round(((c - p) / c) * 1000) / 10; // 소수 첫째 자리
  const base = `소비자가 ${c.toLocaleString("ko-KR")}원 대비`;
  if (pct > 0) return `${base} ${pct}% 할인`;
  if (pct < 0) return `${base} ${-pct}% 비쌈`;
  return `${base} 같은 값`;
}
