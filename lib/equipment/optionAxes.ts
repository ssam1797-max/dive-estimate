/**
 * 색상·사이즈 두 칸으로 나눌 수 없는 옵션 목록을 한 줄 목록으로 합친다(순수 함수).
 *
 * 수입사 사이트는 옵션이 한 줄 목록인데 우리는 색상/사이즈 두 칸으로 나눈다.
 * 그런데 한 상품 안에 사이즈가 없는 옵션("GULL GT 스프링 핀 스트랩 -M")과
 * 사이즈만 있는 옵션("L")이 섞이면, 실제로 없는 "-M + L" 조합만 남아 모두
 * 품절로 보이고 재고가 있어도 주문할 수 없다(2026-12-30 확인).
 */

export interface OptionAxes {
  color: string | null;
  size: string | null;
}

export type OptionSplit = (label: string) => OptionAxes;

/**
 * 옵션 이름에 금액이 붙은 것("M + 13,000원", "닌자포켓 (100,000원)")은 상품 가격과
 * 다르다. 새로 고를 수 있게 열면 기본 가격으로 주문되므로 열지 않는다.
 */
export function hasOptionPrice(label: string): boolean {
  return /\d\s*원/.test(label);
}

const SIZE_PART = "(?:\\d?X{0,4}[SML]{1,2}|FREE|\\d{2,3}(?:\\.\\d)?(?:cm|mm)?)";
const SIZE_LIKE = new RegExp(`^${SIZE_PART}(?:\\s*[/~-]\\s*${SIZE_PART})?\\+?$`, "i");

/** 옵션 이름 앞에 상품명이 되풀이되면 뗀다. "GULL GT 스프링 핀 스트랩 -M" → "M". */
export function stripProductName(label: string, productName: string): string {
  const text = label.replace(/\s+/g, " ").trim();
  const name = productName.replace(/\s+/g, " ").trim();
  const at = name ? text.toLowerCase().indexOf(name.toLowerCase()) : -1;
  if (at < 0) return text;
  const rest = text.slice(at + name.length).replace(/^[\s\-/,]+/, "").trim();
  return rest || text;
}

/**
 * 재고가 있는데 두 칸으로는 고를 수 없는 옵션이 있으면, 모든 옵션을 한 칸에
 * 담는 split 을 돌려준다. 문제가 없으면 null(원래대로 두 칸).
 */
export function flattenSplit(
  options: { label: string; stock: number }[],
  split: OptionSplit,
  productName: string
): OptionSplit | null {
  const axes = options.map((o) => split(o.label));
  if (!axes.some((a) => a.color) || !axes.some((a) => a.size)) return null;
  const unreachable = options.some(
    (o, i) => o.stock > 0 && !hasOptionPrice(o.label) && Boolean(axes[i].color) !== Boolean(axes[i].size)
  );
  if (!unreachable) return null;

  const toText = (label: string) => split(label).color === null
    ? split(label).size ?? ""
    : stripProductName(label, productName);
  // 모두 사이즈면(M, L, XL) 사이즈 칸, 아니면 색상 칸에 담는다.
  const allSizes = options.every((o) => SIZE_LIKE.test(toText(o.label)));
  return (label) => {
    const text = toText(label) || null;
    return allSizes ? { color: null, size: text } : { color: text, size: null };
  };
}
