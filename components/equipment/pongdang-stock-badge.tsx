"use client";

import { useAdminMode } from "@/components/layout/admin-mode-context";
import {
  getPongdangStockStatus,
  hasPongdangStockInfo,
} from "@/lib/equipment/stockNote";
import { cn } from "@/lib/utils";
import { stockSourceLabel } from "@/lib/equipment/externalSourceBrands";

interface PongdangStockBadgeProps {
  item: { name: string; brand?: string | null; is_sold_out?: boolean | null };
  className?: string;
}

/**
 * 견적서 작성 화면에서만 보이는 퐁당닷컴 재고 표시. 관리자 모드일 때만
 * 그린다 — 공급처 이름과 재고 사정은 고객에게 보여줄 정보가 아니다.
 * 견적서/거래명세서/엑셀 같은 출력물에는 이 배지가 들어가지 않는다.
 */
export function PongdangStockBadge({ item, className }: PongdangStockBadgeProps) {
  const isAdmin = useAdminMode();
  if (!isAdmin) return null;

  const status = getPongdangStockStatus(item);
  if (!hasPongdangStockInfo(status)) return null;

  // 걸(GULL)은 수입사(인터오션몰) 재고 기준이라 "수입사 품절"로 표시한다.
  const source = stockSourceLabel(item.brand);
  const sourceName = source === "수입사" ? "수입사(인터오션몰)" : "퐁당닷컴";
  const title = status.soldOut
    ? status.note
      ? `${sourceName}에서 품절로 처리된 품목입니다. 품절 당시 표기: ${status.note}`
      : `${sourceName}에서 품절로 처리된 품목입니다.`
    : `${sourceName} 표기: ${status.note}`;

  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)} title={title}>
      {status.soldOut && (
        <span className="rounded-full bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
          {source} 품절
        </span>
      )}
      {status.note && (
        <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
          {status.note}
        </span>
      )}
    </span>
  );
}
