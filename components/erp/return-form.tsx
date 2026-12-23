"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EMPTY_ITEM, ItemForm } from "@/components/erp/item-manager";
import { KindBadge } from "@/components/erp/kind-badge";
import { PartnerForm } from "@/components/erp/partner-form";
import { actionErrorText } from "@/lib/erp/action-error";
import { createReturnAction } from "@/lib/erp/actions";
import { partnerDelta, salePriceFor, type ItemWithStock, type PartnerWithBalance, type RecentPrices } from "@/lib/erp/compute";
import { formatDate, formatQty, formatWon } from "@/lib/erp/format";
import { buildReturnVouchers, PAYER_LABEL, shippingTarget, type ReturnContext, type ReturnInput } from "@/lib/erp/returns";
import type { ItemGroup, ReturnType_, ShippingPayer, VoucherInput } from "@/lib/erp/types";
import { cn } from "@/lib/utils";

type Pick = { qty: number; unit_price: number; supplier_id: number | null; supplier_price: number };
type NewLine = ReturnInput["new_lines"][number] & { key: number };
const NONE = "0";

export function ReturnForm({
  ctx: ctxProp,
  partners: partnersProp,
  items: itemsProp,
  groups,
  recent,
  lastPurchase,
  addresses,
  today,
}: {
  ctx: ReturnContext;
  partners: PartnerWithBalance[];
  items: ItemWithStock[];
  groups: ItemGroup[];
  recent: RecentPrices;
  lastPurchase: Record<number, { partner_id: number; price: number }>;
  addresses: Record<number, string>;
  today: string;
}) {
  const router = useRouter();
  const { source } = ctxProp;
  const isSale = source.kind === "sale";
  const only = ctxProp.lines.filter((l) => l.remaining > 0);

  const [type, setType] = React.useState<ReturnType_>("exchange");
  const [date, setDate] = React.useState(today);
  const [picks, setPicks] = React.useState<Record<number, Pick>>(() =>
    only.length === 1 ? { [only[0].line_no]: { qty: only[0].remaining, unit_price: only[0].unit_price, supplier_id: null, supplier_price: 0 } } : {}
  );
  const keyRef = React.useRef(1);
  const blank = (key: number): NewLine => ({ key, item_id: null, description: "", qty: 1, unit_price: 0, partner_id: null, supplier_price: 0 });
  const [newLines, setNewLines] = React.useState<NewLine[]>([blank(0)]);
  const [withSupplier, setWithSupplier] = React.useState(false);
  const [payer, setPayer] = React.useState<ShippingPayer | null>(null);
  const [fee, setFee] = React.useState(0);
  const [settle, setSettle] = React.useState(true);
  const [f, setF] = React.useState({ reason: "", courier: "", tracking_no: "", note: "" });
  // null = 직접 고치지 않음(거래처의 지난 주소를 자동으로)
  const [addressText, setAddressText] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // 입력 중 새로 등록한 거래처·품목
  const [extraPartners, setExtraPartners] = React.useState<PartnerWithBalance[]>([]);
  const [extraItems, setExtraItems] = React.useState<ItemWithStock[]>([]);
  const [newPartner, setNewPartner] = React.useState<{ name: string; apply: (id: number) => void } | null>(null);
  const [newItem, setNewItem] = React.useState<{ name: string; key: number } | null>(null);
  const merge = <T extends { id: number }>(a: T[], b: T[]) => [...a, ...b.filter((x) => !a.some((y) => y.id === x.id))];
  const partners = merge(partnersProp, extraPartners);
  const items = merge(itemsProp, extraItems);
  const ctx: ReturnContext = {
    ...ctxProp,
    partnerIds: partners.map((p) => p.id),
    vatTypes: { ...ctxProp.vatTypes, ...Object.fromEntries(extraItems.map((i) => [i.id, i.vat_type])) },
  };
  const partnerById = new Map(partners.map((p) => [p.id, p]));
  const sourcePartner = partnerById.get(source.partner_id);

  const supplierOptions = [...partners]
    .filter((p) => p.active && p.kind !== "card")
    .sort((a, b) => Number(b.kind === "supplier") - Number(a.kind === "supplier") || (b.last_date ?? "").localeCompare(a.last_date ?? "") || a.name.localeCompare(b.name, "ko"))
    .map((p) => ({ value: String(p.id), label: p.name, description: p.kind === "supplier" ? "매입처" : undefined, keywords: [p.rep_name, p.contact].filter(Boolean).join(" ") }));
  const itemOptions = items
    .filter((i) => i.active)
    .sort((a, b) => a.name.localeCompare(b.name, "ko"))
    .map((i) => ({
      value: String(i.id),
      label: i.name,
      description: [i.spec, i.track_stock ? `재고 ${formatQty(i.stock)}` : null].filter(Boolean).join(" · "),
      aliases: i.aliases ?? [],
    }));

  const buyPrice = (itemId: number | null, partnerId: number | null) => {
    if (itemId == null) return 0;
    return recent[`purchase:${partnerId}:${itemId}`]?.price ?? items.find((i) => i.id === itemId)?.purchase_price ?? 0;
  };
  const patchPick = (no: number, p: Partial<Pick>) => setPicks((prev) => ({ ...prev, [no]: { ...prev[no], ...p } }));
  const patchNew = (key: number, p: Partial<NewLine>) => setNewLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...p } : l)));

  const supplierDefaults = (itemId: number | null) => {
    const last = itemId != null ? lastPurchase[itemId] : undefined;
    return { supplier_id: last?.partner_id ?? null, supplier_price: last?.price ?? 0 };
  };
  const togglePick = (l: ReturnContext["lines"][number]) =>
    setPicks((prev) => {
      const next = { ...prev };
      if (next[l.line_no]) delete next[l.line_no];
      else next[l.line_no] = { qty: l.remaining, unit_price: l.unit_price, ...(withSupplier ? supplierDefaults(l.item_id) : { supplier_id: null, supplier_price: 0 }) };
      return next;
    });
  const toggleSupplier = (on: boolean) => {
    setWithSupplier(on);
    if (!on) return;
    setPicks((prev) => Object.fromEntries(Object.entries(prev).map(([no, p]) => [no, { ...p, ...supplierDefaults(ctx.lines.find((l) => l.line_no === Number(no))?.item_id ?? null) }])));
  };
  const pickNewItem = (key: number, item: ItemWithStock) =>
    setNewLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        const pid = isSale ? l.partner_id : (l.partner_id ?? source.partner_id);
        const buy = recent[`purchase:${pid}:${item.id}`]?.price ?? item.purchase_price;
        return { ...l, item_id: item.id, unit_price: isSale ? salePriceFor(item, sourcePartner?.price_grade) : buy, supplier_price: buy };
      })
    );
  /** 불량 교환·색상 변경: 돌려보낸 물건을 그대로 새 물건 칸에 */
  const copySame = () =>
    setNewLines(
      ctx.lines
        .filter((l) => picks[l.line_no] && l.item_id != null)
        .map((l) => {
          const p = picks[l.line_no];
          return { key: keyRef.current++, item_id: l.item_id, description: l.description, qty: p.qty, unit_price: p.unit_price, partner_id: isSale && withSupplier ? p.supplier_id : null, supplier_price: p.supplier_price };
        })
    );

  // 반품이 실제로 가는 매입처 → 지난번 주소를 자동으로
  const destId = isSale ? (withSupplier ? (Object.values(picks).find((p) => p.supplier_id != null)?.supplier_id ?? null) : null) : source.partner_id;
  const autoAddress = destId != null ? (addresses[destId] ?? partnerById.get(destId)?.address ?? "") : "";
  const address = addressText ?? autoAddress;

  const input: ReturnInput = {
    source_voucher_id: source.id,
    type,
    return_date: date,
    lines: Object.entries(picks).map(([no, p]) => ({ line_no: Number(no), ...p, supplier_id: isSale && withSupplier ? p.supplier_id : null })),
    new_lines:
      type === "exchange"
        ? newLines.map((l) => ({ item_id: l.item_id, description: l.description, qty: l.qty, unit_price: l.unit_price, supplier_price: l.supplier_price, partner_id: isSale && !withSupplier ? null : l.partner_id }))
        : [],
    shipping_payer: payer,
    shipping_fee: fee,
    shipping_settle: settle,
    address,
    ...f,
  };
  let preview: VoucherInput[] = [];
  let problem: string | null = null;
  try {
    preview = buildReturnVouchers(ctx, input).vouchers;
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  const target = shippingTarget(ctx, input);

  const save = async () => {
    if (problem) return setError(problem);
    setSaving(true);
    setError(null);
    try {
      const res = await createReturnAction(input);
      if (!res.ok) return setError(res.error);
      router.push(`/erp/vouchers/${source.id}?returned=1`);
      router.refresh();
    } catch (e) {
      setError(actionErrorText(e));
    } finally {
      setSaving(false);
    }
  };

  const itemNameOf = (id: number | null, desc: string) => {
    const n = id != null ? items.find((i) => i.id === id)?.name : null;
    return n ? (desc ? `${n} (${desc})` : n) : desc;
  };
  const supplierPicker = (value: number | null, noneLabel: string, onPick: (id: number | null) => void, label: string) => (
    <div className="flex min-w-52 flex-1 flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Combobox
        options={[{ value: NONE, label: noneLabel }, ...supplierOptions.filter((o) => isSale || o.value !== String(source.partner_id))]}
        value={value == null ? NONE : String(value)}
        onChange={(v) => onPick(v && v !== NONE ? Number(v) : null)}
        placeholder="거래처 선택"
        searchPlaceholder="이름 검색 (초성 가능)"
        onCreateNew={(name) => setNewPartner({ name, apply: onPick })}
        createPrompt="새로운 거래처입니다. 거래처를 등록할까요?"
      />
    </div>
  );

  return (
    <main className="flex flex-col gap-5">
      <Link href={`/erp/vouchers/${source.id}`} className="w-fit text-sm text-muted-foreground hover:underline">← 원래 전표로 (저장하지 않고 돌아가기)</Link>
      <div>
        <h1 className="text-2xl font-semibold">교환·반품</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          원래 전표: {formatDate(source.voucher_date)} {source.voucher_no}번 {isSale ? "매출" : "매입"} · {source.partner}. 이 전표는 바뀌지 않아요.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <Choice label="종류" value={type} onChange={setType} options={[["exchange", "교환 (다른 물건으로)"], ["return", "반품만"]]} />
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">날짜</span>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" />
        </label>
      </div>

      <section className="rounded-lg border p-3 text-sm">
        <h2 className="mb-2 font-semibold">{isSale ? "손님이 돌려주는 물건" : "돌려보내는 물건"}</h2>
        <ul className="divide-y">
          {ctx.lines.map((l) => {
            const p = picks[l.line_no];
            return (
              <li key={l.line_no} className="flex flex-wrap items-end gap-3 py-2">
                <label className={cn("flex min-w-56 flex-1 items-center gap-2 self-center", l.remaining <= 0 && "opacity-50")}>
                  <input type="checkbox" className="size-4" disabled={l.remaining <= 0} checked={!!p} onChange={() => togglePick(l)} />
                  <span>
                    {l.name}
                    {l.item_id != null && l.description && ` (${l.description})`}
                    <span className="block text-xs text-muted-foreground">
                      {formatQty(l.qty)}개 × {formatWon(l.unit_price)}원
                      {l.remaining < l.qty && (l.remaining > 0 ? ` · 남은 수량 ${formatQty(l.remaining)}개` : " · 이미 모두 돌려보냄")}
                    </span>
                  </span>
                </label>
                {p && (
                  <>
                    <NumField label="수량" value={p.qty} onChange={(v) => patchPick(l.line_no, { qty: v })} className="w-20" />
                    <NumField label="단가" value={p.unit_price} onChange={(v) => patchPick(l.line_no, { unit_price: v })} className="w-28" />
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {only.length === 0 && <p className="mt-2 text-muted-foreground">이 전표의 물건은 이미 모두 교환·반품했어요.</p>}
      </section>

      {type === "exchange" && (
        <section className="rounded-lg border p-3 text-sm">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">{isSale ? "손님에게 새로 보내는 물건" : "새로 받는 물건"}</h2>
            <Button variant="outline" size="sm" className="ml-auto" disabled={!Object.keys(picks).length} onClick={copySame}>같은 제품으로 (불량·색상 교환)</Button>
          </div>
          <ul className="space-y-4">
            {newLines.map((l) => (
              <li key={l.key} className="flex flex-wrap items-end gap-3">
                <div className="flex min-w-60 flex-[2] flex-col gap-1">
                  <span className="text-xs text-muted-foreground">품목</span>
                  <Combobox
                    options={itemOptions}
                    value={l.item_id ? String(l.item_id) : ""}
                    onChange={(v) => {
                      const it = items.find((i) => i.id === Number(v));
                      if (it) pickNewItem(l.key, it);
                    }}
                    placeholder="품목 선택"
                    searchPlaceholder="품목 검색 (초성 가능)"
                    onCreateNew={(name) => setNewItem({ name, key: l.key })}
                    createPrompt="새로운 품목입니다. 품목을 등록할까요?"
                  />
                </div>
                <label className="flex min-w-36 flex-1 flex-col gap-1">
                  <span className="text-xs text-muted-foreground">비고 (색상·사이즈)</span>
                  <Input value={l.description} onChange={(e) => patchNew(l.key, { description: e.target.value })} />
                </label>
                <NumField label="수량" value={l.qty} onChange={(v) => patchNew(l.key, { qty: v })} className="w-20" />
                <NumField label={isSale ? "판매 단가" : "매입 단가"} value={l.unit_price} onChange={(v) => patchNew(l.key, { unit_price: v })} className="w-28" />
                {newLines.length > 1 && (
                  <button type="button" aria-label="새 물건 줄 삭제" className="flex size-9 items-center justify-center rounded-md hover:bg-accent" onClick={() => setNewLines((p) => p.filter((x) => x.key !== l.key))}>
                    <Trash2 className="size-4" />
                  </button>
                )}
                {!isSale && (
                  <div className="flex basis-full sm:max-w-md">
                    {supplierPicker(l.partner_id, `${source.partner} (원래 거래처)`, (id) => patchNew(l.key, { partner_id: id, unit_price: l.item_id ? buyPrice(l.item_id, id ?? source.partner_id) : l.unit_price }), "새 물건을 사는 거래처")}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => { const key = keyRef.current++; setNewLines((p) => [...p, blank(key)]); }}>
            <Plus /> 새 물건 추가
          </Button>
        </section>
      )}

      {isSale && (
        <section className="rounded-lg border p-3 text-sm">
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" className="size-4" checked={withSupplier} onChange={(e) => toggleSupplier(e.target.checked)} />
            매입처 쪽도 함께 처리
          </label>
          <p className="mt-1 text-xs text-muted-foreground">돌려받은 물건을 매입처에 다시 반품하거나, 새 물건을 매입처에서 사 올 때 켜세요. 매입 전표도 거래처별로 만들어요.</p>
          {withSupplier && (
            <div className="mt-3 space-y-3">
              {ctx.lines.filter((l) => picks[l.line_no]).map((l) => {
                const p = picks[l.line_no];
                return (
                  <div key={l.line_no} className="flex flex-wrap items-end gap-3">
                    {supplierPicker(p.supplier_id, "반품 안 함 (내 재고로)", (id) => patchPick(l.line_no, { supplier_id: id, supplier_price: buyPrice(l.item_id, id) }), `${l.name} — 반품할 매입처`)}
                    {p.supplier_id != null && <NumField label="매입 단가" value={p.supplier_price} onChange={(v) => patchPick(l.line_no, { supplier_price: v })} className="w-28" />}
                  </div>
                );
              })}
              {type === "exchange" && newLines.filter((l) => l.item_id != null).map((l) => (
                <div key={l.key} className="flex flex-wrap items-end gap-3">
                  {supplierPicker(l.partner_id, "사지 않음 (내 재고에서)", (id) => patchNew(l.key, { partner_id: id, supplier_price: buyPrice(l.item_id, id) }), `${itemNameOf(l.item_id, "")} — 새로 사는 매입처`)}
                  {l.partner_id != null && <NumField label="매입 단가" value={l.supplier_price} onChange={(v) => patchNew(l.key, { supplier_price: v })} className="w-28" />}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="flex flex-col gap-3 rounded-lg border p-3 text-sm">
        <h2 className="font-semibold">택배</h2>
        <div className="flex flex-wrap items-end gap-4">
          <Choice label="택배비 부담" value={payer} onChange={(v) => setPayer(v === payer ? null : v)} options={(["customer", "me", "supplier"] as const).map((k) => [k, PAYER_LABEL[k]])} />
          <NumField label="택배비" value={fee} onChange={setFee} className="w-32" />
        </div>
        {payer && fee > 0 &&
          (target ? (
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-4" checked={settle} onChange={(e) => setSettle(e.target.checked)} />
              {partnerById.get(target.partner_id)?.name} 잔액에 택배비 {formatWon(fee)}원 넣기
              <span className="text-xs text-muted-foreground">— 상대가 택배사에 직접 냈으면 꺼 주세요</span>
            </label>
          ) : (
            <p className="text-xs text-muted-foreground">거래처 잔액은 바뀌지 않고 기록만 남아요.</p>
          ))}
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label={isSale && destId == null ? "반품 받을 주소" : "반품 보낼 주소"} value={address} onChange={setAddressText} className="sm:col-span-2" />
          <TextField label="택배사" value={f.courier} onChange={(v) => setF({ ...f, courier: v })} />
          <TextField label="송장번호" value={f.tracking_no} onChange={(v) => setF({ ...f, tracking_no: v })} />
          <TextField label="사유" value={f.reason} onChange={(v) => setF({ ...f, reason: v })} placeholder="예: 단순 변심, 불량, 색상 변경" />
          <TextField label="메모" value={f.note} onChange={(v) => setF({ ...f, note: v })} />
        </div>
      </section>

      <section aria-label="만들어질 전표" className="rounded-lg border bg-muted/40 p-3 text-sm">
        <h2 className="mb-2 font-semibold">이렇게 만들어져요</h2>
        {problem ? (
          <p className="text-muted-foreground">{problem}</p>
        ) : (
          <ul className="space-y-2">
            {preview.map((v) => {
              const total = v.lines.reduce((s, l) => s + l.amount + l.vat, 0);
              const p = partnerById.get(v.partner_id!);
              const after = (p?.balance ?? 0) + partnerDelta(v.kind, total);
              return (
                <li key={`${v.kind}-${v.partner_id}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <KindBadge kind={v.kind} />
                    <b>{p?.name}</b>
                    <span className="tabular-nums">{formatWon(total)}원</span>
                    <span className="text-xs text-muted-foreground">
                      잔액 {balanceText(p?.balance ?? 0)} → {balanceText(after)}
                    </span>
                  </div>
                  <p className="text-muted-foreground">
                    {v.lines.map((l) => `${itemNameOf(l.item_id, l.description)} ${l.qty > 0 ? "+" : "−"}${formatQty(Math.abs(l.qty))}`).join(", ")}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {error && <p className="text-destructive">{error}</p>}
          <Button className="ml-auto h-10 px-6" disabled={saving || problem != null} onClick={save}>{saving ? "저장 중…" : "교환·반품 저장"}</Button>
        </div>
      </section>

      <Dialog open={newPartner != null} onOpenChange={(o) => !o && setNewPartner(null)} widthClassName="max-w-2xl">
        {newPartner && (
          <DialogContent onClose={() => setNewPartner(null)}>
            <DialogHeader><DialogTitle>새 거래처 등록</DialogTitle></DialogHeader>
            <PartnerForm
              initial={{ name: newPartner.name, kind: "supplier" }}
              onDone={(id, saved) => {
                setExtraPartners((prev) => [...prev, { ...saved, id, legacy_code: null, balance: Number(saved.opening_balance) || 0, last_date: null }]);
                newPartner.apply(id);
                setNewPartner(null);
              }}
            />
          </DialogContent>
        )}
      </Dialog>
      <Dialog open={newItem != null} onOpenChange={(o) => !o && setNewItem(null)} widthClassName="max-w-xl">
        {newItem && (
          <DialogContent onClose={() => setNewItem(null)}>
            <DialogHeader><DialogTitle>새 품목 등록</DialogTitle></DialogHeader>
            <ItemForm
              initial={{ ...EMPTY_ITEM, name: newItem.name }}
              groups={groups}
              currentStock={null}
              onDone={(id, saved) => {
                const created: ItemWithStock = { ...saved, id, legacy_code: null, stock: saved.track_stock ? saved.opening_stock : null, group_name: null, last_used_at: null, last_sale_at: null, last_purchase_at: null };
                setExtraItems((prev) => [...prev, created]);
                pickNewItem(newItem.key, created);
                setNewItem(null);
              }}
            />
          </DialogContent>
        )}
      </Dialog>
    </main>
  );
}

function balanceText(n: number) {
  return n === 0 ? "0원" : `${formatWon(Math.abs(n))}원 ${n > 0 ? "받을 돈" : "줄 돈"}`;
}

function Choice<T extends string>({ label, value, onChange, options }: { label: string; value: T | null; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="flex flex-col gap-1 text-sm" role="group" aria-label={label}>
      <span className="font-medium">{label}</span>
      <div className="flex flex-wrap gap-1">
        {options.map(([v, text]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)} className={cn("h-9 rounded-md border px-3", value === v ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent")}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function TextField({ label, value, onChange, placeholder, className }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <label className={cn("flex flex-col gap-1", className)}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <Input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function NumField({ label, value, onChange, className }: { label: string; value: number; onChange: (v: number) => void; className?: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Input
        inputMode="decimal"
        className={cn("text-right tabular-nums", className)}
        value={value ? formatQty(value) : ""}
        placeholder="0"
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/,/g, ""));
          if (Number.isFinite(n)) onChange(n);
        }}
      />
    </label>
  );
}
