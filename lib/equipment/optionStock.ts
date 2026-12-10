/**
 * 퐁당닷컴 옵션별 품절 정보. 서버(옵션 보완 작업)와 브라우저(견적 화면의
 * 색상/사이즈 선택) 양쪽에서 쓰는 순수 함수만 둔다.
 *
 * 품절 옵션도 견적에는 담을 수 있어야 하므로(주문은 따로 확인) 옵션 목록
 * 자체(equipment.colors/sizes)에서는 빼지 않고, 품절 여부만 따로 저장한다.
 *
 * - colors: 모든 사이즈가 품절인 색상(또는 색상만 있는 상품의 품절 색상)
 * - sizes: 모든 색상에서 품절인 사이즈(또는 사이즈만 있는 상품의 품절 사이즈)
 * - combos: 특정 색상의 특정 사이즈만 품절인 조합(comboKey 로 만든 문자열)
 * - stock: 옵션별 재고 수량. 수입사 몰(인터오션몰)처럼 수량을 공개하는 곳만
 *   채운다(퐁당닷컴은 품절 여부만 알 수 있어 비어 있다). 키는 stockKey 로 만든다.
 * - stockAtLeast: "9개 이상"처럼 사이트가 정확한 수 대신 하한만 보여준 키.
 */

export interface OptionSoldOut {
  colors: string[];
  sizes: string[];
  combos: string[];
  stock?: Record<string, number>;
  stockAtLeast?: string[];
}

export const EMPTY_OPTION_SOLD_OUT: OptionSoldOut = { colors: [], sizes: [], combos: [] };

const COMBO_SEPARATOR = "\t";

export function comboKey(color: string, size: string): string {
  return `${color}${COMBO_SEPARATOR}${size}`;
}

/**
 * 재고 수량 키. 색상+사이즈 조합, 색상만(size 비움), 사이즈만(color 비움),
 * 상품 전체(둘 다 비움)를 같은 방식으로 나타낸다.
 */
export function stockKey(color: string | null | undefined, size: string | null | undefined): string {
  return comboKey(color ?? "", size ?? "");
}

function toStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** DB(jsonb)에서 읽은 값을 안전하게 OptionSoldOut 으로 바꾼다. */
export function normalizeOptionSoldOut(raw: unknown): OptionSoldOut {
  if (!raw || typeof raw !== "object") return EMPTY_OPTION_SOLD_OUT;
  const obj = raw as Record<string, unknown>;
  return {
    colors: toStringArray(obj.colors),
    sizes: toStringArray(obj.sizes),
    combos: toStringArray(obj.combos),
    ...(obj.stock !== null && typeof obj.stock === "object" ? { stock: toStockRecord(obj.stock) } : {}),
    ...(Array.isArray(obj.stockAtLeast) ? { stockAtLeast: toStringArray(obj.stockAtLeast) } : {}),
  };
}

function toStockRecord(value: object): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, count] of Object.entries(value)) {
    if (typeof count === "number" && Number.isFinite(count)) result[key] = count;
  }
  return result;
}

export interface StockCount {
  count: number;
  /** true 면 "count개 이상"(사이트가 하한만 공개). */
  atLeast: boolean;
}

/**
 * 고른 색상/사이즈의 재고 수량. 빈 문자열은 "그 축은 고르지 않음"이다.
 * 수량 정보가 없으면(퐁당 브랜드 등) null.
 */
export function getStockCount(
  soldOut: OptionSoldOut | undefined,
  color: string,
  size: string
): StockCount | null {
  if (!soldOut?.stock) return null;
  const key = stockKey(color, size);
  const count = soldOut.stock[key];
  if (count === undefined) return null;
  return { count, atLeast: Boolean(soldOut.stockAtLeast?.includes(key)) };
}

/** "재고 3개" / "재고 9개 이상". 0개면 null(품절 표시가 따로 붙는다). */
export function formatStockCount(stock: StockCount | null): string | null {
  if (!stock || stock.count <= 0) return null;
  return `재고 ${stock.count.toLocaleString("ko-KR")}개${stock.atLeast ? " 이상" : ""}`;
}

/**
 * 드롭다운에 보여줄 옵션 이름: 품절이면 (품절), 수량을 알면 (재고 N개).
 * 저장되는 값에는 붙이지 않는다.
 */
export function withStockMark(label: string, soldOut: boolean, stock: StockCount | null): string {
  if (soldOut) return `${label} (품절)`;
  const text = formatStockCount(stock);
  return text ? `${label} (${text})` : label;
}

export function isColorSoldOut(soldOut: OptionSoldOut | undefined, color: string): boolean {
  return Boolean(soldOut?.colors.includes(color));
}

/** 색상을 이미 골랐으면 그 색상 기준으로, 아니면 모든 색상에서 품절인지 본다. */
export function isSizeSoldOut(
  soldOut: OptionSoldOut | undefined,
  size: string,
  color?: string
): boolean {
  if (!soldOut) return false;
  if (soldOut.sizes.includes(size)) return true;
  if (color && soldOut.colors.includes(color)) return true;
  return Boolean(color && soldOut.combos.includes(comboKey(color, size)));
}
