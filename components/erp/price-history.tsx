"use client";

import * as React from "react";

import { Input } from "@/components/ui/input";
import { matchesKoreanSearch } from "@/lib/hangul";
import { formatQty, formatWon } from "@/lib/erp/format";
import type { PriceHistoryEntry } from "@/lib/erp/compute";
import { cn } from "@/lib/utils";

const MAX_ROWS = 100;

/** "홀리스-게이지(브라스SPG)" → "홀리스" (품목 이름은 "브랜드-장비" 한 이름) */
export function brandOf(name: string): string {
  return name.trim().split(/[-\s]/)[0] ?? "";
}

/** 전표를 쓰는 중에 지난 매입·매출 단가를 찾아보는 목록. 고르면 그 단가를 넣는다. */
export function PriceHistory({
  entries,
  initialQuery = "",
  brand = "",
  initialSide = "all",
  pickSide,
  pickLabel,
  onPick,
}: {
  entries: PriceHistoryEntry[];
  initialQuery?: string;
  /** 있으면 "[브랜드] 전체" 버튼을 보여 준다 */
  brand?: string;
  initialSide?: "all" | "purchase" | "sale";
  /** 이 종류의 거래만 고를 수 있다(매출 단가 칸에 매입가가 들어가지 않게) */
  pickSide: "purchase" | "sale";
  pickLabel: string;
  onPick: (e: PriceHistoryEntry) => void;
}) {
  const [q, setQ] = React.useState(initialQuery);
  const [side, setSide] = React.useState(initialSide);
  const rows = React.useMemo(
    () => entries.filter((e) => (side === "all" || e.kind === side) && matchesKoreanSearch(e.search, q)),
    [entries, q, side]
  );

  return (
    <div className="flex min-w-0 flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          // 품목 등록 폼 안에서도 쓰므로 Enter 로 폼이 저장되지 않게 막는다
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          placeholder="브랜드·품목·거래처 검색 (초성 가능)"
          aria-label="지난 거래 검색"
          className="min-w-48 flex-1 text-base sm:text-sm"
        />
        {brand && q !== brand && (
          <button type="button" onClick={() => setQ(brand)} className="h-9 rounded-md border px-3 hover:bg-accent">
            {brand} 전체
          </button>
        )}
        <div className="flex gap-1">
          {([["all", "전체"], ["purchase", "매입"], ["sale", "매출"]] as const).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={side === k}
              onClick={() => setSide(k)}
              className={cn("h-9 rounded-md border px-3", side === k ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-md border px-3 py-6 text-center text-muted-foreground">찾는 거래가 없어요. 단어를 줄여 보세요(예: 브랜드만).</p>
      ) : (
        <ul className="max-h-[45vh] divide-y overflow-y-auto rounded-md border">
          {rows.slice(0, MAX_ROWS).map((e) => (
            <li key={e.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="break-words font-medium">
                  {e.name}
                  {e.description && <span className="font-normal text-muted-foreground"> ({e.description})</span>}
                </div>
                <div className="text-xs text-muted-foreground">
                  {e.date.slice(2).replace(/-/g, ".")} ·{" "}
                  <span className={e.kind === "purchase" ? "text-amber-700 dark:text-amber-400" : "text-sky-700 dark:text-sky-400"}>
                    {e.kind === "purchase" ? "매입" : "매출"}
                    {e.qty < 0 && " 반품"}
                  </span>{" "}
                  · {e.partner ?? "거래처 없음"} · {formatQty(e.qty)}개
                </div>
              </div>
              <span className="shrink-0 font-semibold tabular-nums">{formatWon(e.price)}원</span>
              {e.kind === pickSide ? (
                <button type="button" onClick={() => onPick(e)} className="h-8 w-20 shrink-0 rounded-md border px-2 text-xs hover:bg-accent">
                  {pickLabel}
                </button>
              ) : (
                <span className="w-20 shrink-0" />
              )}
            </li>
          ))}
        </ul>
      )}
      {rows.length > MAX_ROWS && <p className="text-xs text-muted-foreground">최근 {MAX_ROWS}건만 보여요. 검색어를 더 적어 보세요.</p>}
    </div>
  );
}
