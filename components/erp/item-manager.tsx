"use client";

import * as React from "react";
import { actionErrorText } from "@/lib/erp/action-error";
import { linkIdcmapItemAction, searchEquipmentAction } from "@/lib/erp/idcmap-actions";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { matchesKoreanSearch } from "@/lib/hangul";
import { saveItemAction } from "@/lib/erp/actions";
import { formatQty, formatWon } from "@/lib/erp/format";
import { VAT_TYPE_LABEL, type ItemGroup, type ItemInput } from "@/lib/erp/types";
import { isLowStock, type ItemWithStock, type PriceHistoryEntry } from "@/lib/erp/compute";
import { cn } from "@/lib/utils";
import { PriceHistory, brandOf } from "@/components/erp/price-history";

export const EMPTY_ITEM: ItemInput = {
  sku: null,
  group_id: null,
  name: "",
  spec: null,
  unit: "EA",
  purchase_price: 0,
  sale_price: 0,
  sale_price_b: null,
  sale_price_c: null,
  vat_type: 1,
  memo: null,
  active: true,
  track_stock: false,
  opening_stock: 0,
  consumer_price: null,
  min_stock: null,
  aliases: [],
};

export function ItemManager({ items, groups, history }: { items: ItemWithStock[]; groups: ItemGroup[]; history?: PriceHistoryEntry[] }) {
  const [q, setQ] = React.useState("");
  const [group, setGroup] = React.useState<string>("");
  const [onlyStock, setOnlyStock] = React.useState(false);
  const [onlyLow, setOnlyLow] = React.useState(false);
  const [showInactive, setShowInactive] = React.useState(false);
  const [editing, setEditing] = React.useState<ItemInput | null>(null);

  const rows = items
    .filter((i) => showInactive || i.active)
    .filter((i) => !group || String(i.group_id) === group)
    .filter((i) => !onlyStock || i.track_stock)
    .filter((i) => !onlyLow || isLow(i))
    .filter((i) => !q.trim() || matchesKoreanSearch([i.name, i.spec, i.sku, ...(i.aliases ?? [])].filter(Boolean).join(" "), q))
    .sort((a, b) => a.name.localeCompare(b.name, "ko"));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-2xl font-semibold">품목·재고</h1>
        <Button onClick={() => setEditing({ ...EMPTY_ITEM })}>+ 품목 추가</Button>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Input placeholder="품목 검색 (초성 가능)" value={q} onChange={(e) => setQ(e.target.value)} className="w-56 text-base sm:text-sm" />
        <Select value={group} onChange={(e) => setGroup(e.target.value)} className="w-40 text-base sm:text-sm">
          <option value="">전체 분류</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>{g.name}</option>
          ))}
        </Select>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="size-4" checked={onlyStock} onChange={(e) => setOnlyStock(e.target.checked)} />
          재고관리 품목만
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="size-4" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} />
          부족재고만 ({items.filter((i) => i.active && isLow(i)).length})
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="size-4" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          사용 안 함 포함
        </label>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">품목</th>
              <th className="px-3 py-2 font-medium">분류</th>
              <th className="px-3 py-2 font-medium">과세</th>
              <th className="px-3 py-2 text-right font-medium">매입가</th>
              <th className="px-3 py-2 text-right font-medium">소비가</th>
              <th className="px-3 py-2 text-right font-medium">판매가 A</th>
              <th className="px-3 py-2 text-right font-medium">B</th>
              <th className="px-3 py-2 text-right font-medium">C</th>
              <th className="px-3 py-2 text-right font-medium">현재고</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((i) => (
              <tr key={i.id} className="cursor-pointer hover:bg-accent/50" onClick={() => setEditing({ ...i })}>
                <td className="px-3 py-2">
                  <span className={cn("font-medium", isLow(i) && "text-rose-700 dark:text-rose-400")}>{i.name}</span>
                  {i.spec && <span className="text-muted-foreground"> · {i.spec}</span>}
                  {!i.active && <span className="ml-2 text-xs text-muted-foreground">(사용 안 함)</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{i.group_name}</td>
                <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{VAT_TYPE_LABEL[i.vat_type] ?? ""}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatWon(i.purchase_price)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground">
                  {i.consumer_price != null ? formatWon(i.consumer_price) : "-"}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatWon(i.sale_price)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground">
                  {i.sale_price_b != null ? formatWon(i.sale_price_b) : "-"}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted-foreground">
                  {i.sale_price_c != null ? formatWon(i.sale_price_c) : "-"}
                </td>
                <td className={cn(
                    "whitespace-nowrap px-3 py-2 text-right tabular-nums",
                    isLow(i) && "bg-rose-50 font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-400"
                  )}>
                  {i.track_stock ? `${formatQty(i.stock)} ${i.unit ?? ""}` : <span className="text-muted-foreground">관리 안 함</span>}
                  {isLow(i) && (
                    <span className="ml-1.5 rounded bg-rose-600 px-1.5 py-0.5 text-xs font-medium text-white">
                      부족
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-muted-foreground">조건에 맞는 품목이 없어요.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Dialog open={editing != null} onOpenChange={(o) => !o && setEditing(null)} widthClassName="max-w-xl">
        {editing && (
          <DialogContent onClose={() => setEditing(null)}>
            <DialogHeader>
              <DialogTitle>{editing.id ? "품목 수정" : "품목 추가"}</DialogTitle>
            </DialogHeader>
            <ItemForm
              initial={editing}
              groups={groups}
              currentStock={editing.id ? (items.find((x) => x.id === editing.id)?.stock ?? null) : null}
              history={history}
              onDone={() => setEditing(null)}
            />
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

export function ItemForm({
  initial,
  groups,
  currentStock,
  history,
  onDone,
}: {
  initial: ItemInput;
  groups: ItemGroup[];
  currentStock: number | null;
  /** 있으면 매입가 칸 아래에서 지난 매입가를 찾아볼 수 있다(전표 입력 중 새 품목 등록) */
  history?: PriceHistoryEntry[];
  onDone: (id: number, saved: ItemInput) => void;
}) {
  const router = useRouter();
  const [f, setF] = React.useState<ItemInput>(initial);
  const [saving, setSaving] = React.useState(false);
  const [showHistory, setShowHistory] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const set = <K extends keyof ItemInput>(k: K, v: ItemInput[K]) => setF((p) => ({ ...p, [k]: v }));
  const num = (s: string) => Number(s.replace(/,/g, "")) || 0;
  // 견적 프로그램 장비 목록에서 소비자가 찾기 → 고르면 소비가 채움 + 저장할 때 그 장비와 연결(IDC맵 주문도 이 품목으로)
  const [eqQ, setEqQ] = React.useState("");
  const [eqRows, setEqRows] = React.useState<{ id: string; label: string; category: string | null; price_retail: number | null }[] | null>(null);
  const [eqPicked, setEqPicked] = React.useState<{ id: string; label: string } | null>(null);
  const [eqBusy, setEqBusy] = React.useState(false);
  const [eqError, setEqError] = React.useState<string | null>(null);
  const findEquipment = async () => {
    setEqBusy(true);
    setEqError(null);
    try {
      const r = await searchEquipmentAction(eqQ);
      if (!r.ok) setEqError(r.error);
      setEqRows(r.rows);
    } catch (e) {
      setEqError(actionErrorText(e, "찾기"));
    } finally {
      setEqBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await saveItemAction(f);
      if (!res.ok) return setError(res.error);
      if (eqPicked) {
        const r2 = await linkIdcmapItemAction(`equipment:${eqPicked.id}`, res.id);
        if (!r2.ok) return setError(`품목은 저장됐지만 장비 연결은 실패했어요: ${r2.error}`);
      }
      router.refresh();
      onDone(res.id, f);
    } catch (e) {
      setError(actionErrorText(e, "저장"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-sm sm:col-span-2">
        <span className="font-medium">품목명 *</span>
        <Input value={f.name} onChange={(e) => set("name", e.target.value)} required className="text-base sm:text-sm" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">규격</span>
        <Input value={f.spec ?? ""} onChange={(e) => set("spec", e.target.value)} className="text-base sm:text-sm" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">분류</span>
        <Select value={f.group_id ?? ""} onChange={(e) => set("group_id", e.target.value ? Number(e.target.value) : null)} className="text-base sm:text-sm">
          <option value="">없음</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>{g.name}</option>
          ))}
        </Select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">매입가</span>
        <Input inputMode="decimal" value={String(f.purchase_price)} onChange={(e) => set("purchase_price", num(e.target.value))} className="text-right text-base tabular-nums sm:text-sm" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">
          소비가(권장소비자가) <Margin cost={f.purchase_price} price={f.consumer_price} />
        </span>
        <Input
          inputMode="decimal"
          placeholder="없으면 비워 두세요"
          value={f.consumer_price == null ? "" : String(f.consumer_price)}
          onChange={(e) => {
            const raw = e.target.value.replace(/,/g, "").trim();
            set("consumer_price", raw === "" ? null : num(raw));
          }}
          className="text-right text-base tabular-nums sm:text-sm"
        />
      </label>
      {history && (
        <div className="flex flex-col gap-2 text-sm sm:col-span-2">
          <button
            type="button"
            aria-expanded={showHistory}
            onClick={() => setShowHistory((v) => !v)}
            className="w-fit rounded-md border px-3 py-1.5 hover:bg-accent"
          >
            {showHistory ? "지난 매입가 닫기" : "지난 매입가 찾아보기"}
          </button>
          {showHistory && (
            <PriceHistory
              entries={history}
              initialQuery={brandOf(f.name)}
              initialSide="purchase"
              pickSide="purchase"
              pickLabel="매입가로"
              onPick={(e) => {
                set("purchase_price", e.price);
                setShowHistory(false);
              }}
            />
          )}
        </div>
      )}
      <div className="flex flex-col gap-2 rounded-md border border-dashed p-3 text-sm sm:col-span-2">
        <span className="font-medium">견적 프로그램 장비 목록에서 소비자가 찾기</span>
        <div className="flex gap-2">
          <Input
            value={eqQ}
            onChange={(e) => setEqQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                findEquipment();
              }
            }}
            placeholder="예: 홀리스 SPG, 아토믹 T3"
            className="text-base sm:text-sm"
          />
          <Button type="button" variant="outline" disabled={eqBusy || !eqQ.trim()} onClick={findEquipment}>
            {eqBusy ? "찾는 중…" : "찾기"}
          </Button>
        </div>
        {eqError && <span className="text-xs text-destructive">{eqError}</span>}
        {eqRows && eqRows.length === 0 && <span className="text-xs text-muted-foreground">찾는 장비가 없어요. 단어를 줄여 보세요(예: 브랜드 + 모델 하나).</span>}
        {eqRows && eqRows.length > 0 && (
          <ul className="max-h-48 divide-y overflow-y-auto rounded border">
            {eqRows.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className={cn("flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left hover:bg-accent", eqPicked?.id === r.id && "bg-primary/10")}
                  onClick={() => {
                    setEqPicked({ id: r.id, label: r.label });
                    if (r.price_retail) set("consumer_price", r.price_retail);
                  }}
                >
                  <span className="min-w-0 truncate">
                    {r.label} <span className="text-xs text-muted-foreground">{r.category}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">{r.price_retail ? `${r.price_retail.toLocaleString("ko-KR")}원` : "정가 없음"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {eqPicked && (
          <span className="text-xs text-emerald-700 dark:text-emerald-400">
            {eqPicked.label} 정가로 소비가를 채웠어요. 저장하면 이 장비와 연결돼서, IDC맵 주문도 이 품목으로 들어와요.
          </span>
        )}
      </div>
      <fieldset className="grid grid-cols-3 gap-2 rounded-md border p-3 sm:col-span-2">
        <legend className="px-1 text-sm font-medium">판매가 (거래처 단가 등급별)</legend>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">A (기본) <Margin cost={f.purchase_price} price={f.sale_price} /></span>
          <Input inputMode="decimal" value={String(f.sale_price)} onChange={(e) => set("sale_price", num(e.target.value))} className="text-right text-base tabular-nums sm:text-sm" />
        </label>
        {(["sale_price_b", "sale_price_c"] as const).map((k) => (
          <label key={k} className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">
              {k === "sale_price_b" ? "B" : "C"} <Margin cost={f.purchase_price} price={f[k]} />
            </span>
            <Input
              inputMode="decimal"
              placeholder="비우면 A"
              value={f[k] == null ? "" : String(f[k])}
              onChange={(e) => {
                const raw = e.target.value.replace(/,/g, "").trim();
                set(k, raw === "" ? null : num(raw));
              }}
              className="text-right text-base tabular-nums sm:text-sm"
            />
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">과세 구분</span>
        <Select value={String(f.vat_type)} onChange={(e) => set("vat_type", Number(e.target.value))} className="text-base sm:text-sm">
          <option value="0">과세 (부가세 10%)</option>
          <option value="1">면세</option>
          <option value="3">영세</option>
        </Select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">단위</span>
        <Input value={f.unit ?? ""} onChange={(e) => set("unit", e.target.value)} className="text-base sm:text-sm" />
      </label>

      <fieldset className="rounded-md border p-3 sm:col-span-2">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" className="size-4" checked={f.track_stock} onChange={(e) => set("track_stock", e.target.checked)} />
          재고관리 하기
        </label>
        <p className="mt-1 text-xs text-muted-foreground">켜면 매입할 때 재고가 늘고, 매출할 때 줄어요. 교육·택배비처럼 재고가 없는 품목은 꺼 두세요.</p>
        {f.track_stock && (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">기초재고</span>
              <Input inputMode="decimal" value={String(f.opening_stock)} onChange={(e) => set("opening_stock", num(e.target.value))} className="w-32 text-right text-base tabular-nums sm:text-sm" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">적정재고</span>
              <Input
                inputMode="decimal"
                placeholder="없음"
                value={f.min_stock == null ? "" : String(f.min_stock)}
                onChange={(e) => {
                  const raw = e.target.value.replace(/,/g, "").trim();
                  set("min_stock", raw === "" ? null : num(raw));
                }}
                className="w-28 text-right text-base tabular-nums sm:text-sm"
              />
            </label>
            {currentStock != null && (
              <span className="pb-2 text-sm text-muted-foreground">저장 전 현재고 {formatQty(currentStock)}</span>
            )}
          </div>
        )}
      </fieldset>

      <AliasInput value={f.aliases ?? []} onChange={(v) => set("aliases", v)} />
      <label className="flex flex-col gap-1 text-sm sm:col-span-2">
        <span className="text-muted-foreground">메모</span>
        <Input value={f.memo ?? ""} onChange={(e) => set("memo", e.target.value)} className="text-base sm:text-sm" />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4" checked={f.active} onChange={(e) => set("active", e.target.checked)} />
        사용 중
      </label>
      <div className="flex items-center justify-end gap-3 sm:col-span-2">
        {error && <span className="text-sm text-destructive">{error}</span>}
        <Button type="submit" disabled={saving}>{saving ? "저장 중…" : "저장"}</Button>
      </div>
    </form>
  );
}

/**
 * 별칭 입력 — 판매처마다 다른 표기(꽈뜨로/콰트로), 영문명,
 * 제조사 제품번호, 판매처 상품번호(예: 퐁당 42510) 등을 넣어 두면 품목 검색에 함께 걸린다.
 * Enter·쉼표로 추가, x 로 삭제.
 */
function AliasInput({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = React.useState("");
  const add = () => {
    const parts = draft.split(",").map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (parts.length === 0) return;
    const seen = new Set(value.map((v) => v.toLowerCase().replace(/\s+/g, "")));
    const next = [...value];
    for (const t of parts) {
      const k = t.toLowerCase().replace(/\s+/g, "");
      if (!seen.has(k)) {
        seen.add(k);
        next.push(t);
      }
    }
    onChange(next);
    setDraft("");
  };
  return (
    <div className="flex flex-col gap-1 text-sm sm:col-span-2">
      <span className="text-muted-foreground">
        별칭 <span className="text-xs">— 다른 표기·영문명·제품번호. 검색할 때 같이 찾아져요</span>
      </span>
      <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input px-2 py-1">
        {value.map((a) => (
          <span key={a} className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-xs">
            {a}
            <button
              type="button"
              aria-label={`${a} 삭제`}
              className="text-muted-foreground hover:text-foreground"
              onClick={() => onChange(value.filter((x) => x !== a))}
            >
              ×
            </button>
          </span>
        ))}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add();
            } else if (e.key === "Backspace" && !draft && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
          onBlur={add}
          aria-label="별칭 입력"
          placeholder={value.length ? "" : "예: 콰트로 플러스, 42510"}
          className="min-w-32 flex-1 bg-transparent py-1 text-base outline-none placeholder:text-muted-foreground sm:text-sm"
        />
      </div>
    </div>
  );
}

/** 재고 부족(현재고 마이너스이거나 적정재고보다 적음) */
export function isLow(i: ItemWithStock): boolean {
  return isLowStock(i);
}

/** 경영박사처럼 매입가 대비 이익률(%)을 가격 옆에 보여준다 */
function Margin({ cost, price }: { cost: number; price: number | null }) {
  if (!cost || price == null || price <= 0) return null;
  const pct = ((price - cost) / price) * 100;
  return (
    <span className={cn("ml-1 text-xs tabular-nums", pct < 0 ? "text-rose-600" : "text-emerald-700 dark:text-emerald-400")}>
      {pct.toFixed(1)}%
    </span>
  );
}
