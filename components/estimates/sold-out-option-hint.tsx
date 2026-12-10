import type { OptionSoldOut } from "@/lib/equipment/optionStock";
import { isColorSoldOut, isSizeSoldOut } from "@/lib/equipment/optionStock";
import { stockSourceLabel } from "@/lib/equipment/externalSourceBrands";

interface SoldOutOptionHintProps {
  soldOut: OptionSoldOut | undefined;
  /** 걸(GULL)처럼 수입사에서 재고를 가져오는 브랜드면 "수입사"로 안내한다. */
  brand?: string | null;
  color: string;
  size: string;
}

/**
 * 고른 색상/사이즈가 퐁당닷컴에서 품절이면 담기 전에 알려준다. 선택을
 * 막지는 않는다(품절 옵션도 견적은 낼 수 있고, 입고는 따로 확인한다).
 */
export function SoldOutOptionHint({ soldOut, brand, color, size }: SoldOutOptionHintProps) {
  const colorSoldOut = color !== "" && isColorSoldOut(soldOut, color);
  const sizeSoldOut = size !== "" && isSizeSoldOut(soldOut, size, color || undefined);
  if (!colorSoldOut && !sizeSoldOut) return null;

  const target = colorSoldOut && size === "" ? `"${color}" 색상` : "선택한 옵션";
  return (
    <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
      {target}은 {stockSourceLabel(brand) === "수입사" ? "수입사" : "퐁당닷컴"}에서 품절이에요. 견적에는 담을 수 있지만 주문 전에 입고 일정을 확인하세요.
    </p>
  );
}
