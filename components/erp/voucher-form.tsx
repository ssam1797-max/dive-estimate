"use client";

import * as React from "react";
import { actionErrorText } from "@/lib/erp/action-error";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EMPTY_ITEM, ItemForm } from "@/components/erp/item-manager";
import { PartnerForm } from "@/components/erp/partner-form";
import { CopyFromRecent, type CopiedLine } from "@/components/erp/copy-from-recent";
import { PriceHistory, brandOf } from "@/components/erp/price-history";
import { cn } from "@/lib/utils";
import { addItemAliasAction, convertEstimateAction, deleteVoucherAction, saveVoucherAction } from "@/lib/erp/actions";
import { isLowStock, partnerDelta, salePriceFor, vatFor } from "@/lib/erp/compute";
import { consumerDiscountText, formatQty, formatWon } from "@/lib/erp/format";
import {
  ITEMIZED_KINDS,
  PARTNER_KIND_LABEL,
  VOUCHER_KINDS,
  VOUCHER_KIND_LABEL,
  VAT_TYPE_LABEL,
  type ItemGroup,
  type Partner,
  type VoucherInput,
  type VoucherKind,
} from "@/lib/erp/types";
import type { ItemWithStock, PartnerWithBalance, PriceHistoryEntry, RecentPrices, RecentVoucher } from "@/lib/erp/compute";

/** priceManual: 단가를 직접 고쳤으면 true — 거래처를 바꿔도 단가를 다시 매기지 않는다 */
type Line = VoucherInput["lines"][number] & { key: number; vatManual: boolean; priceManual: boolean };

export type VoucherFormProps = {
  partners: PartnerWithBalance[];
  items: ItemWithStock[];
  groups: ItemGroup[];
  /** 거래처·품목별 최근 단가 */
  recent?: RecentPrices;
  /** 매출↔매입 가져오기용 최근 전표 */
  recentVouchers?: RecentVoucher[];
  /** 전표를 쓰면서 찾아보는 지난 매입·매출 */
  history?: PriceHistoryEntry[];
  initial?: VoucherInput & { id: number; voucher_no: number; source_voucher_id: number | null };
  /** 이 견적에서 전환된 전표들(견적 화면에서 링크로 보여준다) */
  derived?: { id: number; kind: VoucherKind; voucher_date: string }[];
  defaultDate: string;
  defaultKind?: VoucherKind;
  defaultPartnerId?: number | null;
  /** 현황 날짜 목록 등에서 열었으면 저장·삭제 뒤 돌아갈 곳 (예: /erp?month=2026-12&day=2026-12-17) */
  backHref?: string | null;
  /** 현황에서 날짜·거래처를 정해 열었으면 그 값은 고정해서 보여준다([바꾸기]로 풀 수 있음) */
  lockDate?: boolean;
  lockPartner?: boolean;
};

let keySeq = 1;
const emptyLine = (): Line => ({
  key: keySeq++,
  item_id: null,
  description: "",
  qty: 1,
  unit_price: 0,
  amount: 0,
  vat: 0,
  vatManual: false,
  priceManual: false,
});

export function VoucherForm({
  partners: partnersProp,
  items: itemsProp,
  groups,
  recent = {},
  recentVouchers = [],
  history = [],
  initial,
  derived = [],
  defaultDate,
  defaultKind = "sale",
  defaultPartnerId = null,
  backHref = null,
  lockDate = false,
  lockPartner = false,
}: VoucherFormProps) {
  const [dateLocked, setDateLocked] = React.useState(lockDate);
  const [partnerLocked, setPartnerLocked] = React.useState(lockPartner && defaultPartnerId != null);
  const router = useRouter();
  const [kind, setKind] = React.useState<VoucherKind>(initial?.kind ?? defaultKind);
  const [date, setDate] = React.useState(initial?.voucher_date ?? defaultDate);
  const [partnerId, setPartnerId] = React.useState<number | null>(initial?.partner_id ?? defaultPartnerId);
  const [cardPartnerId, setCardPartnerId] = React.useState<number | null>(initial?.card_partner_id ?? null);
  const [memo, setMemo] = React.useState(initial?.memo ?? "");
  const [lines, setLines] = React.useState<Line[]>(() =>
    initial?.lines.length
      ? initial.lines.map((l) => ({ ...l, key: keySeq++, vatManual: true, priceManual: true }))
      : [emptyLine()]
  );
  const [amountOnly, setAmountOnly] = React.useState<number>(() =>
    initial && !ITEMIZED_KINDS.includes(initial.kind)
      ? initial.lines.reduce((s, l) => s + l.amount + l.vat, 0)
      : 0
  );
  // 경영박사처럼 매출(매입) 전표를 쓰면서 그 자리에서 받은 돈(준 돈)도 함께 기록
  const [payAmount, setPayAmount] = React.useState(0);
  const [payMethod, setPayMethod] = React.useState<"현금" | "계좌이체" | "카드">("계좌이체");
  const [payCardId, setPayCardId] = React.useState<number | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  // 매출·견적에서 단가를 매입가보다 낮게 고쳤을 때 확인 창
  const [lowPrice, setLowPrice] = React.useState<{ key: number; prev: number; price: number; cost: number; prevAmount?: number } | null>(null);
  const lowPriceOkRef = React.useRef(false);

  // 전표 입력 중 새로 등록한 거래처(서버 새로고침 전에도 바로 고를 수 있게)
  const [extraPartners, setExtraPartners] = React.useState<PartnerWithBalance[]>([]);
  const partners = React.useMemo(() => {
    const ids = new Set(partnersProp.map((p) => p.id));
    return [...partnersProp, ...extraPartners.filter((p) => !ids.has(p.id))];
  }, [partnersProp, extraPartners]);
  const [newPartner, setNewPartner] = React.useState<{ name: string; card: boolean } | null>(null);

  // 전표 입력 중 새로 등록한 품목(서버 새로고침 전에도 바로 고를 수 있게)
  const [extraItems, setExtraItems] = React.useState<ItemWithStock[]>([]);
  // 이 화면에서 방금 추가한 별칭(서버 새로고침 전에도 바로 검색되게)
  const [extraAliases, setExtraAliases] = React.useState<Record<number, string[]>>({});
  // 저장 전이라도 이 전표에서 방금 고른 품목은 '최근 사용' 맨 위로
  const [pickedAt, setPickedAt] = React.useState<Record<number, string>>({});
  const items = React.useMemo(() => {
    const ids = new Set(itemsProp.map((i) => i.id));
    return [...itemsProp, ...extraItems.filter((i) => !ids.has(i.id))].map((i) =>
      extraAliases[i.id] ? { ...i, aliases: [...(i.aliases ?? []), ...extraAliases[i.id]] } : i
    );
  }, [itemsProp, extraItems, extraAliases]);
  const [newItem, setNewItem] = React.useState<{ lineKey: number; name: string } | null>(null);

  // 지난 거래 창을 연 줄 — 창을 여닫아도 쓰던 전표는 그대로 남는다
  const [historyKey, setHistoryKey] = React.useState<number | null>(null);

  const itemized = ITEMIZED_KINDS.includes(kind);
  const itemById = React.useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const partner = partners.find((p) => p.id === partnerId) ?? null;

  // 경영박사처럼 Enter 로 칸을 옮겨 다닌다: 품목 → 수량 → 단가 → 비고 → 금액 → 저장
  // (줄 key 는 서버·브라우저에서 값이 달라질 수 있어 DOM 속성 대신 ref 로 칸을 찾는다)
  const saveButtonRef = React.useRef<HTMLButtonElement>(null);
  const fieldRefs = React.useRef(new Map<string, HTMLInputElement>());
  const navRef = (name: string) => (el: HTMLInputElement | null) => {
    if (el) fieldRefs.current.set(name, el);
    else fieldRefs.current.delete(name);
  };
  const focusField = (key: number, field: "qty" | "price" | "desc" | "amount" | "save") => {
    // 품목 선택·줄 추가로 화면이 다시 그려진 뒤에 옮긴다
    setTimeout(() => {
      if (field === "save") return saveButtonRef.current?.focus();
      const el = fieldRefs.current.get(`${field}-${key}`);
      if (!el) return;
      el.focus();
      el.select();
    }, 30);
  };
  const enterTo = (key: number, field: "qty" | "price" | "desc" | "amount" | "save") =>
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
      e.preventDefault();
      focusField(key, field);
    };

  const partnerOptions = React.useMemo(
    () =>
      [...partners]
        .filter((p) => p.active || p.id === partnerId)
        .sort(byRecentUse)
        .map((p) => partnerOption(p)),
    [partners, partnerId]
  );
  const cardOptions = partners
    .filter((p) => p.kind === "card")
    .sort(byRecentUse)
    .map((p) => partnerOption(p));
  // 품목 드롭다운: 맨 위 "최근 사용"(최대 8개 — 지금 전표 종류에서 쓴 것 먼저), 그 아래 전체 품목(이름순)
  const itemOptions = React.useMemo(() => {
    const side: "sale" | "purchase" | null = kind === "purchase" ? "purchase" : kind === "sale" || kind === "estimate" ? "sale" : null;
    const sideAt = (i: ItemWithStock) =>
      pickedAt[i.id] ?? (side === "purchase" ? i.last_purchase_at : side === "sale" ? i.last_sale_at : i.last_used_at);
    const anyAt = (i: ItemWithStock) => pickedAt[i.id] ?? i.last_used_at;
    const active = items.filter((i) => i.active);
    // 최근 사용 순: 같은 종류에서 쓴 시각 → 아무 종류에서나 쓴 시각
    const byRecent = active
      .filter((i) => anyAt(i))
      .sort((a, b) => {
        const sa = sideAt(a) ?? "";
        const sb = sideAt(b) ?? "";
        if (sa !== sb) return sa < sb ? 1 : -1;
        const aa = anyAt(a) ?? "";
        const ab = anyAt(b) ?? "";
        return aa === ab ? a.name.localeCompare(b.name, "ko") : aa < ab ? 1 : -1;
      });
    const rankOf = new Map(byRecent.map((i, n) => [i.id, n]));
    const recent = byRecent.slice(0, 8);
    const recentIds = new Set(recent.map((i) => i.id));
    const rest = active.filter((i) => !recentIds.has(i.id)).sort((a, b) => a.name.localeCompare(b.name, "ko"));
    const toOption = (i: ItemWithStock, group: string) => {
      const at = anyAt(i);
      return {
        value: String(i.id),
        label: i.name,
        description: [
          i.spec,
          i.group_name,
          i.track_stock ? `재고 ${formatQty(i.stock)}${isLowStock(i) ? " (부족)" : ""}` : null,
          at ? `${usedDateText(at)} 사용` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        keywords: i.sku ?? undefined,
        aliases: i.aliases ?? [],
        danger: isLowStock(i),
        group,
        // 검색 결과에서 일치 정도가 같으면 최근에 쓴 것부터
        rank: rankOf.get(i.id),
      };
    };
    return [
      ...recent.map((i) => toOption(i, "최근 사용")),
      ...rest.map((i) => toOption(i, recent.length ? "전체 품목" : "")),
    ];
  }, [items, kind, pickedAt]);

  /** 비슷한 품목을 골랐을 때: 그 품목으로 넣고, 원하면 입력한 이름을 별칭으로 저장 */
  const pickSimilarItem = (key: number, idStr: string, typed: string, addAlias: boolean) => {
    pickItem(key, idStr);
    if (!addAlias) return;
    const id = Number(idStr);
    setExtraAliases((prev) => ({ ...prev, [id]: [...(prev[id] ?? []), typed] }));
    void addItemAliasAction(id, typed).then((r) => {
      if (!r.ok) setError(`별칭 저장 실패: ${r.error}`);
    });
  };

  const updateLine = (key: number, patch: Partial<Line>) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        const next = { ...l, ...patch };
        // 반품(수량이 마이너스)이면 단가는 +, 공급가는 − 로 맞춘다. 부호를 빼먹으면 잔액이 거꾸로 늘어난다
        if (next.qty < 0) {
          if ("unit_price" in patch) next.unit_price = Math.abs(next.unit_price);
          if ("amount" in patch) next.amount = -Math.abs(next.amount);
          if ("qty" in patch) next.unit_price = Math.abs(next.unit_price);
        }
        if ("qty" in patch || "unit_price" in patch) next.amount = Math.round(next.qty * next.unit_price);
        // 공급가를 직접 적으면 단가 = 공급가 ÷ 수량 (거래처 원장 합계에 맞출 때). 적은 공급가는 그대로 둔다
        else if ("amount" in patch && next.qty !== 0) {
          next.unit_price = unitPriceFromAmount(next.amount, next.qty);
          next.priceManual = true;
        }
        if (!next.vatManual && ("qty" in patch || "unit_price" in patch || "amount" in patch || "item_id" in patch)) {
          const vt = next.item_id ? (itemById.get(next.item_id)?.vat_type ?? 1) : 1;
          next.vat = vatFor(vt, next.amount);
        }
        return next;
      })
    );
  };

  const pickItem = (key: number, idStr: string) => {
    const item = itemById.get(Number(idStr));
    if (item) {
      applyItem(key, item);
      focusField(key, "qty");
    }
  };

  const applyItem = (key: number, item: ItemWithStock) => {
    setPickedAt((prev) => ({ ...prev, [item.id]: new Date().toISOString() }));
    const price = unitPriceFor(item, kind, partner);
    setLines((prev) => {
      const next = prev.map((l) => {
        if (l.key !== key) return l;
        const amount = Math.round((l.qty || 1) * price);
        return {
          ...l,
          item_id: item.id,
          description: "",
          qty: l.qty || 1,
          unit_price: price,
          amount,
          vat: vatFor(item.vat_type, amount),
          vatManual: false,
          priceManual: false,
        };
      });
      // 마지막 줄에서 품목을 고르면 빈 줄을 하나 더 붙여 입력 동선을 줄인다
      return next[next.length - 1].key === key ? [...next, emptyLine()] : next;
    });
  };

  /** 지난 거래에서 고른 단가를 줄에 넣는다. 품목이 비어 있던 줄이면 품목까지 */
  const pickHistory = (key: number, e: PriceHistoryEntry) => {
    const line = lines.find((l) => l.key === key);
    const item = e.item_id != null ? itemById.get(e.item_id) : undefined;
    if (line && line.item_id == null && item) applyItem(key, item);
    updateLine(key, { unit_price: e.price, priceManual: true });
    setHistoryKey(null);
    focusField(key, "qty");
  };
  const historyLine = historyKey != null ? lines.find((l) => l.key === historyKey) : undefined;
  const historyItemName = (historyLine?.item_id ? itemById.get(historyLine.item_id)?.name : null) ?? "";

  /** 최근 매출(매입) 전표에서 체크한 줄을 지금 전표 끝(빈 줄 자리)에 붙인다 */
  const copyLines = (picked: CopiedLine[]) => {
    const added: Line[] = picked.map((src) => {
      const item = src.item_id ? itemById.get(src.item_id) : undefined;
      if (!item) {
        // 품목 없이 적요만 있던 줄은 금액까지 그대로
        return { ...emptyLine(), ...src, item_id: src.item_id, vatManual: true, priceManual: true };
      }
      const qty = src.qty || 1;
      const unit_price = unitPriceFor(item, kind, partner);
      const amount = Math.round(qty * unit_price);
      return {
        ...emptyLine(),
        item_id: item.id,
        description: src.description,
        qty,
        unit_price,
        amount,
        vat: vatFor(item.vat_type, amount),
      };
    });
    setLines((prev) => {
      const filled = prev.filter((l) => l.item_id != null || l.amount !== 0 || l.description.trim() !== "");
      return [...filled, ...added, emptyLine()];
    });
  };
  const copyFrom: "sale" | "purchase" | null = kind === "purchase" ? "sale" : kind === "sale" ? "purchase" : null;

  /** 거래처를 바꾸면 직접 고치지 않은 줄의 단가를 새 거래처 등급에 맞춰 다시 매긴다 */
  const changePartner = (id: number | null) => changePartnerTo(partners.find((p) => p.id === id) ?? null);
  const changePartnerTo = (next: PartnerWithBalance | null) => {
    setPartnerId(next?.id ?? null);
    setLines((prev) => prev.map((l) => repriceLine(l, kind, next)));
  };

  const repriceLine = (l: Line, k: VoucherKind, p: PartnerWithBalance | null): Line => {
    if (l.priceManual || !l.item_id) return l;
    const item = itemById.get(l.item_id);
    if (!item) return l;
    const unit_price = unitPriceFor(item, k, p);
    const amount = Math.round(l.qty * unit_price);
    return { ...l, unit_price, amount, vat: l.vatManual ? l.vat : vatFor(item.vat_type, amount) };
  };

  /** 종류를 바꿀 때 금액이 사라지지 않도록 품목 줄 합계 ↔ 금액 칸을 서로 옮겨 준다 */
  const changeKind = (next: VoucherKind) => {
    const wasItemized = ITEMIZED_KINDS.includes(kind);
    const willItemize = ITEMIZED_KINDS.includes(next);
    if (wasItemized && !willItemize) {
      const sum = lines.reduce((s, l) => s + l.amount + l.vat, 0);
      if (sum !== 0) setAmountOnly(sum);
    } else if (!wasItemized && willItemize && amountOnly !== 0) {
      const hasContent = lines.some((l) => l.item_id != null || l.amount !== 0 || l.description.trim() !== "");
      if (!hasContent) {
        setLines([{ ...emptyLine(), description: memo || VOUCHER_KIND_LABEL[kind], qty: 1, unit_price: amountOnly, amount: amountOnly, vat: 0, vatManual: true }]);
      }
    }
    // 매출↔매입처럼 가격 기준이 바뀌면 직접 고치지 않은 줄의 단가를 다시 매긴다
    if (willItemize) setLines((prev) => prev.map((l) => repriceLine(l, next, partner)));
    setKind(next);
  };

  const totals = itemized
    ? lines.reduce(
        (s, l) => ({ supply: s.supply + l.amount, vat: s.vat + l.vat }),
        { supply: 0, vat: 0 }
      )
    : { supply: amountOnly, vat: 0 };

  // 오른쪽 요약: 전잔액 → 이번 전표 → 함께 받은/준 돈 → 잔액 (받을 돈 +, 줄 돈 −)
  const withPayment = !initial && (kind === "sale" || kind === "purchase");
  const initialTotal = initial ? initial.lines.reduce((s, l) => s + l.amount + l.vat, 0) : 0;
  const prevBalance = partner
    ? partner.balance - (initial && initial.partner_id === partner.id ? partnerDelta(initial.kind, initialTotal) : 0)
    : 0;
  const thisDelta = partnerDelta(kind, totals.supply + totals.vat);
  const payDelta = withPayment && payAmount ? (kind === "sale" ? -payAmount : payAmount) : 0;
  const afterBalance = prevBalance + thisDelta + payDelta;

  const save = async () => {
    setSaving(true);
    setError(null);
    const input: VoucherInput = {
      id: initial?.id,
      voucher_date: date,
      kind,
      partner_id: partnerId,
      card_partner_id: cardPartnerId,
      memo,
      source_voucher_id: initial?.source_voucher_id ?? null,
      lines: itemized
        ? lines.map(({ item_id, description, qty, unit_price, amount, vat }) => ({
            item_id,
            description,
            qty,
            unit_price,
            amount,
            vat,
          }))
        : [
            {
              item_id: null,
              description: memo || VOUCHER_KIND_LABEL[kind],
              qty: 0,
              unit_price: 0,
              amount: amountOnly,
              vat: 0,
            },
          ],
    };
    const pay = withPayment && payAmount !== 0;
    if (pay && payMethod === "카드" && !payCardId) {
      setSaving(false);
      return setError("카드로 받은 돈은 카드사를 골라주세요.");
    }
    try {
      const res = await saveVoucherAction(input);
      if (!res.ok) return setError(res.error);
      if (pay) {
        const payKind: VoucherKind = kind === "purchase" ? "payment" : payMethod === "카드" ? "card_receipt" : "receipt";
        const payMemo = [payMethod, memo].filter(Boolean).join(" · ");
        const r2 = await saveVoucherAction({
          voucher_date: date,
          kind: payKind,
          partner_id: partnerId,
          card_partner_id: payKind === "card_receipt" ? payCardId : null,
          memo: payMemo,
          source_voucher_id: null,
          lines: [{ item_id: null, description: payMemo, qty: 0, unit_price: 0, amount: payAmount, vat: 0 }],
        });
        if (!r2.ok) {
          router.push(`/erp/vouchers/${res.id}?saved=1`);
          router.refresh();
          return setError(`전표는 저장됐지만 ${kind === "purchase" ? "출금" : "입금"} 기록은 실패했어요: ${r2.error}`);
        }
      }
      if (backHref) {
        // 현황 날짜 목록에서 열었으면 저장 뒤 그 목록으로 (다른 거래도 이어서 보게)
        router.push(`${backHref}${backHref.includes("?") ? "&" : "?"}saved=${res.id}`, { scroll: false });
      } else if (initial) {
        router.push(`/erp/vouchers/${res.id}?saved=1`);
      } else {
        // 새 전표는 저장 후 빈 입력 화면으로 — 같은 종류·날짜로 이어서 입력하기 쉽게
        router.push(`/erp/vouchers/new?kind=${kind}&date=${date}&saved=${res.id}`);
      }
      router.refresh();
    } catch (e) {
      setError(actionErrorText(e, "저장"));
    } finally {
      setSaving(false);
    }
  };

  const convert = async (to: "sale" | "purchase") => {
    if (!initial) return;
    setSaving(true);
    setError(null);
    try {
      const res = await convertEstimateAction(initial.id, to);
      if (!res.ok) return setError(res.error);
      router.push(`/erp/vouchers/${res.id}?converted=1`);
      router.refresh();
    } catch (e) {
      setError(actionErrorText(e, "전환"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!initial) return;
    try {
      const res = await deleteVoucherAction(initial.id);
      if (!res.ok) return setError(res.error);
      router.push(backHref ?? "/erp/vouchers");
      router.refresh();
    } catch (e) {
      setError(actionErrorText(e, "삭제"));
    }
  };

  return (
    <div className={cn("grid gap-6", copyFrom && "xl:grid-cols-[minmax(0,1fr)_18rem]")}>
    <div className="flex min-w-0 flex-col gap-6">
      {backHref && (
        <Link href={backHref} scroll={false} className="-mb-3 w-fit text-sm text-muted-foreground hover:text-foreground hover:underline print:hidden">
          ← 날짜 목록으로 (저장하지 않고 돌아가기)
        </Link>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-2xl font-semibold">
          {initial ? `${VOUCHER_KIND_LABEL[initial.kind]} 전표` : "전표 입력"}
        </h1>
        {initial && (
          <span className="text-sm text-muted-foreground">
            {initial.voucher_date} · {initial.voucher_no}번
          </span>
        )}
        {initial && (
          <div className="ml-auto flex flex-wrap gap-2 print:hidden">
            <Link
              href={`/erp/vouchers/${initial.id}/print`}
              className="inline-flex h-9 items-center rounded-md border px-3 text-sm font-medium hover:bg-accent"
            >
              {initial.kind === "estimate" ? "견적서 출력·공유" : initial.kind === "sale" ? "거래명세서 출력·공유" : "출력·공유"}
            </Link>
            {(initial.kind === "sale" || initial.kind === "purchase") && initial.lines.some((l) => l.qty > 0) && (
              <Link
                href={`/erp/vouchers/${initial.id}/return`}
                className="inline-flex h-9 items-center rounded-md border px-3 text-sm font-medium hover:bg-accent"
              >
                교환·반품
              </Link>
            )}
            {initial.kind === "estimate" && (
              <>
                <Button variant="secondary" disabled={saving} onClick={() => convert("sale")}>매출로 전환</Button>
                <Button variant="secondary" disabled={saving} onClick={() => convert("purchase")}>매입으로 전환</Button>
              </>
            )}
            <Button variant="outline" className="text-destructive" onClick={() => setConfirmDelete(true)}>
              <Trash2 /> 삭제
            </Button>
          </div>
        )}
      </div>

      {initial?.source_voucher_id && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm">
          견적에서 전환된 전표예요.{" "}
          <Link className="underline" href={`/erp/vouchers/${initial.source_voucher_id}`}>원래 견적 보기</Link>
        </p>
      )}
      {derived.length > 0 && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm">
          이 견적으로 만든 전표:{" "}
          {derived.map((d, i) => (
            <React.Fragment key={d.id}>
              {i > 0 && ", "}
              <Link className="underline" href={`/erp/vouchers/${d.id}`}>
                {VOUCHER_KIND_LABEL[d.kind]} {d.voucher_date}
              </Link>
            </React.Fragment>
          ))}
        </p>
      )}

      <div role="tablist" aria-label="전표 종류" className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
        {VOUCHER_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kind === k}
            onClick={() => changeKind(k)}
            className={cn(
              "min-h-9 rounded-md px-3 text-sm font-medium",
              kind === k ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {VOUCHER_KIND_LABEL[k]}
          </button>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">날짜</span>
          {dateLocked ? (
            <LockedValue text={date} onUnlock={() => setDateLocked(false)} />
          ) : (
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="text-base sm:text-sm" />
          )}
        </label>
        <div className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{kind === "card_receipt" ? "결제한 거래처" : "거래처"}</span>
          {partnerLocked && partner ? (
            <LockedValue text={partner.name} onUnlock={() => setPartnerLocked(false)} />
          ) : (
            <Combobox
              options={partnerOptions}
              value={partnerId ? String(partnerId) : ""}
              onChange={(v) => changePartner(v ? Number(v) : null)}
              placeholder="거래처 선택"
              searchPlaceholder="이름 검색 (초성 가능)"
              onCreateNew={(name) => setNewPartner({ name, card: false })}
              createPrompt="새로운 거래처입니다. 거래처를 등록할까요?"
            />
          )}
          {partner && (
            <span className="text-xs text-muted-foreground">
              {kind !== "purchase" && kind !== "payment" && `단가 ${partner.price_grade}등급 · `}
              현재 잔액 {formatWon(Math.abs(partner.balance))}원 {partner.balance > 0 ? "받을 돈" : partner.balance < 0 ? "줄 돈" : ""}
            </span>
          )}
        </div>
      </div>

      {kind === "card_receipt" && (
        <div className="flex flex-col gap-1 text-sm sm:max-w-sm">
          <span className="font-medium">카드사</span>
          <Combobox
            options={cardOptions}
            value={cardPartnerId ? String(cardPartnerId) : ""}
            onChange={(v) => setCardPartnerId(v ? Number(v) : null)}
            placeholder="카드사 선택"
            onCreateNew={(name) => setNewPartner({ name, card: true })}
            createPrompt="새로운 카드사입니다. 등록할까요?"
          />
          <span className="text-xs text-muted-foreground">거래처의 외상이 줄고, 같은 금액을 카드사에서 받을 돈으로 잡아요.</span>
        </div>
      )}

      {itemized ? (
        // 넓은 화면에서는 드롭다운이 표 밖으로 펼쳐지도록 overflow 를 풀고,
        // 좁은 화면(가로 스크롤 필요)에서는 드롭다운이 잘리지 않게 아래 여백을 둔다.
        <div className="overflow-x-auto rounded-lg border max-lg:pb-56 lg:overflow-visible">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th className="w-[38%] px-2 py-2 font-medium">품목</th>
                <th className="px-2 py-2 text-right font-medium">수량</th>
                <th className="px-2 py-2 text-right font-medium">단가</th>
                <th className="px-2 py-2 text-right font-medium">공급가</th>
                <th className="px-2 py-2 text-right font-medium">부가세</th>
                <th className="w-10 px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {lines.map((l) => {
                const item = l.item_id ? itemById.get(l.item_id) : null;
                return (
                  <tr key={l.key} className="align-top">
                    <td className="px-2 py-2">
                      <Combobox
                        options={itemOptions}
                        value={l.item_id ? String(l.item_id) : ""}
                        onChange={(v) => pickItem(l.key, v)}
                        placeholder="품목 선택"
                        searchPlaceholder="품목 검색 (초성 가능)"
                        onCreateNew={(name) => setNewItem({ lineKey: l.key, name })}
                        createPrompt="새로운 품목입니다. 품목을 등록할까요?"
                        onPickSimilar={(v, typed, addAlias) => pickSimilarItem(l.key, v, typed, addAlias)}
                      />
                      {/* 값이 들어 있으면 placeholder 가 사라져 무슨 칸인지 몰라서, 이름표를 늘 붙여 둔다 */}
                      <label className="mt-1 flex items-center gap-1.5">
                        <span className="shrink-0 text-xs font-medium text-muted-foreground">{item ? "비고" : "적요"}</span>
                        <Input
                          className="h-8 text-xs"
                          placeholder={item ? "색상·길이·사이즈 등 (선택)" : "품목 없이 적요만 입력해도 돼요"}
                          value={l.description}
                          ref={navRef(`desc-${l.key}`)}
                          onKeyDown={enterTo(l.key, "amount")}
                          onChange={(e) => updateLine(l.key, { description: e.target.value })}
                        />
                      </label>
                      {item && (
                        <div className="mt-1 text-xs text-muted-foreground">
                          {VAT_TYPE_LABEL[item.vat_type] ?? "면세"}
                          {kind !== "purchase" && ` · 판매가 A ${formatWon(item.sale_price)}`}
                          {kind !== "purchase" && item.sale_price_b != null && ` / B ${formatWon(item.sale_price_b)}`}
                          {kind !== "purchase" && item.sale_price_c != null && ` / C ${formatWon(item.sale_price_c)}`}
                          {item.track_stock && (
                            <span className={cn(isLowStock(item) && "font-semibold text-rose-600 dark:text-rose-400")}>
                              {` · 현재고 ${formatQty(item.stock)}`}
                              {isLowStock(item) && " (부족)"}
                            </span>
                          )}
                        </div>
                      )}
                      {item?.track_stock && (kind === "sale" || kind === "estimate") && l.qty > (item.stock ?? 0) && (
                        <div className="mt-1 text-xs font-semibold text-rose-600 dark:text-rose-400">
                          재고 부족 — 현재고 {formatQty(item.stock)}개보다 {formatQty(l.qty - (item.stock ?? 0))}개 많아요
                        </div>
                      )}
                      {item && partnerId && (kind === "sale" || kind === "purchase" || kind === "estimate") && (() => {
                        const r = recent[`${kind === "purchase" ? "purchase" : "sale"}:${partnerId}:${item.id}`];
                        if (!r) return null;
                        return (
                          <button
                            type="button"
                            className="mt-1 block text-left text-xs text-sky-700 hover:underline dark:text-sky-400"
                            title="누르면 이 단가로 바꿔요"
                            onClick={() => updateLine(l.key, { unit_price: r.price, priceManual: true })}
                          >
                            최근 {kind === "purchase" ? "매입" : "판매"} {formatWon(r.price)}원 ({r.date.slice(2).replace(/-/g, ".")})
                          </button>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => setHistoryKey(l.key)}
                        className="mt-1 block text-left text-xs text-sky-700 underline-offset-2 hover:underline dark:text-sky-400"
                      >
                        지난 거래 찾아보기
                      </button>
                    </td>
                    <td className="px-2 py-2">
                      <NumInput
                        value={l.qty}
                        onChange={(v) => updateLine(l.key, { qty: v })}
                        inputRef={navRef(`qty-${l.key}`)}
                        onKeyDown={enterTo(l.key, "price")}
                        className="w-20"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <NumInput
                        value={l.unit_price}
                        onChange={(v) => updateLine(l.key, { unit_price: v, priceManual: true })}
                        inputRef={navRef(`price-${l.key}`)}
                        onKeyDown={enterTo(l.key, "desc")}
                        onCommit={(prev, next) => {
                          const cost = item?.purchase_price ?? 0;
                          if (kind !== "purchase" && item && cost > 0 && next < cost && next !== prev) {
                            setLowPrice({ key: l.key, prev, price: next, cost });
                          }
                        }}
                        className="w-28"
                      />
                      {/* 소비자가 대비 할인율 (품목에 소비자가가 있을 때) */}
                      {item && ITEMIZED_KINDS.includes(kind) && l.unit_price > 0 && (
                        <div className="mt-1 w-28 text-[11px] leading-tight text-muted-foreground">
                          {consumerDiscountText(item.consumer_price, l.unit_price) ?? "소비자가 없음"}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <NumInput
                        value={l.amount}
                        onChange={(v) => updateLine(l.key, { amount: v })}
                        inputRef={navRef(`amount-${l.key}`)}
                        onKeyDown={enterTo(l.key, "save")}
                        onCommit={(prevAmount, nextAmount) => {
                          const cost = item?.purchase_price ?? 0;
                          if (kind === "purchase" || !item || cost <= 0 || l.qty === 0 || nextAmount === prevAmount) return;
                          const price = unitPriceFromAmount(nextAmount, l.qty);
                          if (price < cost) {
                            setLowPrice({ key: l.key, prev: unitPriceFromAmount(prevAmount, l.qty), price, cost, prevAmount });
                          }
                        }}
                        className="w-32"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <NumInput
                        value={l.vat}
                        onChange={(v) => updateLine(l.key, { vat: v, vatManual: true })}
                        className="w-24"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <button
                        type="button"
                        aria-label="줄 삭제"
                        onClick={() => setLines((prev) => (prev.length > 1 ? prev.filter((x) => x.key !== l.key) : [emptyLine()]))}
                        className="flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="border-t p-2">
            <Button variant="ghost" size="sm" onClick={() => setLines((p) => [...p, emptyLine()])}>
              <Plus /> 줄 추가
            </Button>
          </div>
        </div>
      ) : (
        <label className="flex flex-col gap-1 text-sm sm:max-w-sm">
          <span className="font-medium">금액</span>
          <NumInput value={amountOnly} onChange={setAmountOnly} className="text-lg" />
        </label>
      )}

      {withPayment && (
        <fieldset className="flex flex-wrap items-end gap-3 rounded-lg border border-dashed p-3 text-sm">
          <legend className="px-1 font-medium">
            {kind === "sale" ? "이번에 함께 받은 돈(입금)" : "이번에 함께 준 돈(출금)"}{" "}
            <span className="font-normal text-muted-foreground">— 없으면 비워 두세요</span>
          </legend>
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">금액</span>
            <NumInput value={payAmount} onChange={setPayAmount} className="w-40" />
          </label>
          <button
            type="button"
            className="h-9 rounded-md border px-3 hover:bg-accent"
            onClick={() => setPayAmount(totals.supply + totals.vat)}
          >
            전액
          </button>
          <div className="flex flex-col gap-1">
            <span className="text-muted-foreground">방법</span>
            <div className="flex gap-1">
              {(kind === "sale" ? (["현금", "계좌이체", "카드"] as const) : (["현금", "계좌이체"] as const)).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={payMethod === m}
                  onClick={() => setPayMethod(m)}
                  className={cn(
                    "h-9 rounded-md border px-3",
                    payMethod === m ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent"
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          {kind === "sale" && payMethod === "카드" && (
            <div className="flex min-w-48 flex-col gap-1">
              <span className="text-muted-foreground">카드사</span>
              <Combobox
                options={cardOptions}
                value={payCardId ? String(payCardId) : ""}
                onChange={(v) => setPayCardId(v ? Number(v) : null)}
                placeholder="카드사 선택"
              />
            </div>
          )}
          <p className="basis-full text-xs text-muted-foreground">
            저장하면 같은 날짜로 {kind === "sale" ? "입금" : "출금"} 전표가 따로 하나 더 생기고, 거래처원장에 함께 나와요.
          </p>
        </fieldset>
      )}

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">
          적요(메모) <span className="font-normal text-muted-foreground">— 전표 전체에 붙는 메모예요{itemized ? ". 품목별 메모(색상·길이 등)는 품목 아래 비고 칸에 적어요" : ""}</span>
        </span>
        <Input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="예: 계좌이체, 현금" className="text-base sm:text-sm" />
      </label>

      <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-4 border-t bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border">
        <div className="text-sm">
          공급가 <b className="tabular-nums">{formatWon(totals.supply)}</b> · 부가세{" "}
          <b className="tabular-nums">{formatWon(totals.vat)}</b> · 합계{" "}
          <b className="text-base tabular-nums">{formatWon(totals.supply + totals.vat)}원</b>
        </div>
        {partner && kind !== "estimate" && (
          <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="잔액 계산">
            <BalanceCell label="전잔액" v={prevBalance} />
            <BalanceCell label={VOUCHER_KIND_LABEL[kind]} v={thisDelta} signed />
            {payDelta !== 0 && <BalanceCell label={kind === "sale" ? "입금" : "출금"} v={payDelta} signed />}
            <BalanceCell label="잔액" v={afterBalance} strong />
          </dl>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button ref={saveButtonRef} className="ml-auto h-10 px-6" disabled={saving} onClick={save}>
          {saving ? "저장 중…" : initial ? "수정 저장" : "저장"}
        </Button>
      </div>
    </div>

      {copyFrom && (
        <CopyFromRecent
          from={copyFrom}
          vouchers={recentVouchers}
          itemById={itemById}
          onCopy={copyLines}
          className="xl:sticky xl:top-4 xl:self-start"
        />
      )}

      <Dialog open={historyLine != null} onOpenChange={(o) => !o && setHistoryKey(null)} widthClassName="max-w-2xl">
        {historyLine && (
          <DialogContent onClose={() => setHistoryKey(null)}>
            <DialogHeader>
              <DialogTitle>지난 거래 찾아보기</DialogTitle>
            </DialogHeader>
            <PriceHistory
              key={historyLine.key}
              entries={history}
              initialQuery={historyItemName}
              brand={brandOf(historyItemName)}
              initialSide={kind === "purchase" ? "purchase" : "all"}
              pickSide={kind === "purchase" ? "purchase" : "sale"}
              pickLabel="단가 넣기"
              onPick={(e) => pickHistory(historyLine.key, e)}
            />
          </DialogContent>
        )}
      </Dialog>

      <Dialog open={newPartner != null} onOpenChange={(o) => !o && setNewPartner(null)} widthClassName="max-w-2xl">
        {newPartner && (
          <DialogContent onClose={() => setNewPartner(null)}>
            <DialogHeader>
              <DialogTitle>{newPartner.card ? "새 카드사 등록" : "새 거래처 등록"}</DialogTitle>
            </DialogHeader>
            <PartnerForm
              initial={{
                name: newPartner.name,
                kind: newPartner.card ? "card" : kind === "purchase" || kind === "payment" ? "supplier" : "customer",
              }}
              onDone={(id, saved) => {
                const created: PartnerWithBalance = {
                  ...saved,
                  id,
                  legacy_code: null,
                  balance: Number(saved.opening_balance) || 0,
                  last_date: null,
                };
                setExtraPartners((prev) => [...prev, created]);
                if (newPartner.card) setCardPartnerId(id);
                else changePartnerTo(created);
                setNewPartner(null);
              }}
            />
          </DialogContent>
        )}
      </Dialog>

      <Dialog open={newItem != null} onOpenChange={(o) => !o && setNewItem(null)} widthClassName="max-w-xl">
        {newItem && (
          <DialogContent onClose={() => setNewItem(null)}>
            <DialogHeader>
              <DialogTitle>새 품목 등록</DialogTitle>
            </DialogHeader>
            <ItemForm
              initial={{ ...EMPTY_ITEM, name: newItem.name }}
              groups={groups}
              currentStock={null}
              history={history}
              onDone={(id, saved) => {
                const created: ItemWithStock = {
                  ...saved,
                  id,
                  legacy_code: null,
                  stock: saved.track_stock ? saved.opening_stock : null,
                  group_name: groups.find((g) => g.id === saved.group_id)?.name ?? null,
                  last_used_at: null,
                  last_sale_at: null,
                  last_purchase_at: null,
                };
                setExtraItems((prev) => [...prev, created]);
                applyItem(newItem.lineKey, created);
                focusField(newItem.lineKey, "qty");
                setNewItem(null);
              }}
            />
          </DialogContent>
        )}
      </Dialog>

      <ConfirmDialog
        open={lowPrice != null}
        onOpenChange={(o) => {
          if (o) return;
          // [계속]이 아니라 취소·닫기로 닫으면 원래 단가로 되돌린다
          if (!lowPriceOkRef.current && lowPrice) {
            updateLine(lowPrice.key, lowPrice.prevAmount != null ? { amount: lowPrice.prevAmount } : { unit_price: lowPrice.prev });
          }
          lowPriceOkRef.current = false;
          setLowPrice(null);
        }}
        title="매입가보다 낮은 금액입니다. 계속하시겠습니까?"
        description={
          lowPrice
            ? `입력한 단가 ${formatWon(lowPrice.price)}원이 매입가 ${formatWon(lowPrice.cost)}원보다 ${formatWon(lowPrice.cost - lowPrice.price)}원 낮아요. 취소하면 원래 단가(${formatWon(lowPrice.prev)}원)로 돌아가요.`
            : ""
        }
        confirmLabel="계속"
        variant="default"
        onConfirm={() => {
          lowPriceOkRef.current = true;
        }}
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="전표를 삭제할까요?"
        description="삭제하면 잔액과 재고에서도 빠지고, 되돌릴 수 없어요."
        confirmLabel="삭제"
        onConfirm={remove}
      />
    </div>
  );
}

function BalanceCell({ label, v, signed, strong }: { label: string; v: number; signed?: boolean; strong?: boolean }) {
  return (
    <div className="flex items-baseline gap-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("tabular-nums", strong && "font-semibold", v < 0 && "text-red-600")}>
        {signed && v > 0 ? "+" : ""}
        {formatWon(v)}
      </dd>
    </div>
  );
}

/** 공급가 ÷ 수량. 나누어떨어지지 않으면 소수 둘째 자리까지 */
function unitPriceFromAmount(amount: number, qty: number): number {
  return Math.round((amount / qty) * 100) / 100;
}

/** 매입은 매입가, 매출·견적은 거래처 단가 등급의 판매가 */
function unitPriceFor(item: ItemWithStock, kind: VoucherKind, partner: PartnerWithBalance | null): number {
  return kind === "purchase" ? item.purchase_price : salePriceFor(item, partner?.price_grade);
}

function NumInput({
  value,
  onChange,
  onCommit,
  onKeyDown,
  inputRef,
  className,
}: {
  value: number;
  onChange: (v: number) => void;
  /** 입력을 마쳤을 때(포커스가 빠질 때) 고치기 전 값과 새 값 */
  onCommit?: (prev: number, next: number) => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  /** Enter 로 칸을 옮길 때 이 칸을 찾기 위한 ref */
  inputRef?: React.Ref<HTMLInputElement>;
  className?: string;
}) {
  const [text, setText] = React.useState(formatQty(value));
  const [focused, setFocused] = React.useState(false);
  const startRef = React.useRef(value);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!focused) setText(formatQty(value));
  }, [value, focused]);
  return (
    <Input
      inputMode="decimal"
      className={cn("text-right tabular-nums text-base sm:text-sm", className)}
      value={text}
      ref={inputRef}
      onKeyDown={onKeyDown}
      onFocus={() => {
        startRef.current = value;
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
        onCommit?.(startRef.current, value);
      }}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value.replace(/,/g, ""));
        if (Number.isFinite(n)) onChange(n);
      }}
    />
  );
}

export type { Partner };

/** 거래처 선택 목록: 회사명·대표자명·담당자명(·전화)으로 찾을 수 있게 */
/** 최근에 거래한 거래처가 위로 (거래 없는 곳은 아래에 가나다순) */
/** 최근 사용 표시: 입력 시각(ISO)을 한국 날짜 MM/DD 로 */
function usedDateText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  return `${String(kst.getUTCMonth() + 1).padStart(2, "0")}/${String(kst.getUTCDate()).padStart(2, "0")}`;
}

function byRecentUse(a: PartnerWithBalance, b: PartnerWithBalance) {
  const da = a.last_date ?? "";
  const db = b.last_date ?? "";
  if (da !== db) return da < db ? 1 : -1;
  return a.name.localeCompare(b.name, "ko");
}

function partnerOption(p: PartnerWithBalance) {
  const people = [p.rep_name && `대표 ${p.rep_name}`, p.contact && `담당 ${p.contact}`].filter(Boolean).join(" · ");
  return {
    value: String(p.id),
    label: p.name,
    description: [
      PARTNER_KIND_LABEL[p.kind],
      people,
      p.last_date ? `최근 ${p.last_date.slice(2).replace(/-/g, ".")}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
    keywords: [p.rep_name, p.contact, p.tel, p.mobile].filter(Boolean).join(" "),
  };
}

/** 현황에서 정해 온 날짜·거래처 — 실수로 바뀌지 않게 글자로만 보여주고, 꼭 필요할 때만 [바꾸기] */
function LockedValue({ text, onUnlock }: { text: string; onUnlock: () => void }) {
  return (
    <div className="flex h-9 items-center justify-between gap-2 rounded-md border border-dashed bg-muted/40 px-3 text-sm">
      <span className="truncate font-medium">🔒 {text}</span>
      <button type="button" onClick={onUnlock} className="shrink-0 text-xs text-muted-foreground underline hover:text-foreground">
        바꾸기
      </button>
    </div>
  );
}
