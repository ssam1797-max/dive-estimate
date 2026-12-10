import type { OptionSoldOut } from "@/lib/equipment/optionStock";
import { formatStockCount, getStockCount } from "@/lib/equipment/optionStock";

interface StockCountHintProps {
  soldOut: OptionSoldOut | undefined;
  color: string;
  size: string;
}

/**
 * 수입사 몰(인터오션몰)에서 받은 재고 수량을 보여준다. 수량 정보가 없거나
 * (퐁당 브랜드) 0개면(품절 안내가 따로 나온다) 아무것도 그리지 않는다.
 *
 * 고른 옵션이 있으면 그 옵션의 수량을, 아직 고르지 않았으면 상품 전체
 * 합계를 보여준다. 어느 한쪽만 골랐을 때는 그 색상(또는 사이즈) 합계다.
 */
export function StockCountHint({ soldOut, color, size }: StockCountHintProps) {
  const text = formatStockCount(getStockCount(soldOut, color, size));
  if (!text) return null;

  const picked = [color, size].filter((v) => v !== "").join(" / ");
  const target = picked ? `"${picked}"` : "전체 옵션 합계";
  return (
    <p className="rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-950/40 dark:text-sky-300">
      수입사 {text} · {target} 기준 (매일 새벽 4시 갱신)
    </p>
  );
}
