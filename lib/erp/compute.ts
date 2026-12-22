import type { ErpData, Item, Partner, PriceGrade, Voucher, VoucherKind, VoucherLine } from "@/lib/erp/types";

/**
 * 파생 값 계산. DB 뷰(acct_voucher_totals / acct_partner_movements /
 * acct_partner_balances / acct_item_stock)와 같은 규칙을 따른다.
 * 1인 사업장 규모(전표 수백~수천 건)라 전체를 한 번에 읽어 계산해도 충분히 빠르다.
 */

export type VoucherTotal = Voucher & { supply: number; vat: number; total: number };

export function voucherTotals(data: ErpData): Map<number, VoucherTotal> {
  const map = new Map<number, VoucherTotal>();
  for (const v of data.vouchers) map.set(v.id, { ...v, supply: 0, vat: 0, total: 0 });
  for (const l of data.lines) {
    const t = map.get(l.voucher_id);
    if (!t) continue;
    t.supply += Number(l.amount);
    t.vat += Number(l.vat);
    t.total += Number(l.amount) + Number(l.vat);
  }
  return map;
}

/** 거래처 외상 증감. + 는 받을 돈(미수) 증가, − 는 줄 돈(미지급) 증가 쪽이다. */
export function partnerDelta(kind: VoucherKind, total: number): number {
  switch (kind) {
    case "sale":
      return total;
    case "purchase":
      return -total;
    case "receipt":
      return -total;
    case "payment":
      return total;
    case "card_receipt":
      return -total;
    default:
      return 0; // 견적은 잔액에 반영하지 않는다
  }
}

export type Movement = {
  voucher_id: number;
  voucher_date: string;
  voucher_no: number;
  kind: VoucherKind;
  delta: number;
  total: number;
  memo: string | null;
  counterpart_id: number | null;
};

export function partnerMovements(data: ErpData, totals = voucherTotals(data)): Map<number, Movement[]> {
  const map = new Map<number, Movement[]>();
  const push = (pid: number | null, m: Movement) => {
    if (pid == null) return;
    const arr = map.get(pid) ?? [];
    arr.push(m);
    map.set(pid, arr);
  };
  for (const t of totals.values()) {
    if (t.kind === "estimate") continue;
    const base = {
      voucher_id: t.id,
      voucher_date: t.voucher_date,
      voucher_no: t.voucher_no,
      kind: t.kind,
      total: t.total,
      memo: t.memo,
    };
    push(t.partner_id, { ...base, delta: partnerDelta(t.kind, t.total), counterpart_id: t.card_partner_id });
    if (t.kind === "card_receipt" && t.card_partner_id != null) {
      // 카드 결제: 고객 외상이 줄고, 그만큼 카드사에서 받을 돈이 생긴다(수수료 차감분 제외).
      push(t.card_partner_id, {
        ...base,
        delta: t.total - Number(t.card_fee || 0),
        counterpart_id: t.partner_id,
      });
    }
  }
  // 같은 날짜에서는 매출·매입을 먼저, 입금·출금을 나중에 — 그날 거래를 쌓은 뒤 결제가 빠지도록
  const rank = (k: VoucherKind) => (k === "sale" || k === "purchase" ? 0 : 1);
  for (const arr of map.values()) {
    arr.sort((a, b) =>
      a.voucher_date === b.voucher_date
        ? rank(a.kind) - rank(b.kind) || a.voucher_no - b.voucher_no || a.voucher_id - b.voucher_id
        : a.voucher_date < b.voucher_date
          ? -1
          : 1
    );
  }
  return map;
}

export type PartnerWithBalance = Partner & { balance: number; last_date: string | null };

export function partnersWithBalance(data: ErpData): PartnerWithBalance[] {
  const moves = partnerMovements(data);
  return data.partners.map((p) => {
    const arr = moves.get(p.id) ?? [];
    const balance = Number(p.opening_balance || 0) + arr.reduce((s, m) => s + m.delta, 0);
    return { ...p, balance, last_date: arr.length ? arr[arr.length - 1].voucher_date : null };
  });
}

export type ItemWithStock = Item & {
  stock: number | null;
  group_name: string | null;
  /** 마지막으로 전표에 쓴 시각(전표를 실제로 입력한 시각 기준, 없으면 null) */
  last_used_at: string | null;
  /** 매출 쪽(매출·견적) 전표에서 마지막으로 쓴 시각 */
  last_sale_at: string | null;
  /** 매입 전표에서 마지막으로 쓴 시각 */
  last_purchase_at: string | null;
};

/**
 * 재고 부족: 재고관리 품목인데 현재고가 마이너스이거나, 적정재고를 정했고 그보다 적을 때.
 * (현재고 0 은 적정재고를 안 정했으면 부족으로 보지 않는다)
 * (품목·재고 목록, 전표 품목 선택, 재고보고서에서 빨간색으로 보여준다)
 */
export function isLowStock(i: { track_stock: boolean; stock: number | null; min_stock: number | null }): boolean {
  if (!i.track_stock) return false;
  const stock = i.stock ?? 0;
  return stock < 0 || (i.min_stock != null && stock < i.min_stock);
}

export function itemsWithStock(data: ErpData): ItemWithStock[] {
  const kindById = new Map(data.vouchers.map((v) => [v.id, v.kind]));
  const net = new Map<number, number>();
  for (const l of data.lines) {
    if (l.item_id == null) continue;
    const k = kindById.get(l.voucher_id);
    const q = Number(l.qty);
    if (k === "purchase") net.set(l.item_id, (net.get(l.item_id) ?? 0) + q);
    else if (k === "sale") net.set(l.item_id, (net.get(l.item_id) ?? 0) - q);
  }
  const groupName = new Map(data.groups.map((g) => [g.id, g.name]));
  // 최근 사용: 전표 날짜(지난 날짜로도 입력 가능) 대신 실제로 입력한 시각(created_at) 기준
  const usedAt = new Map(data.vouchers.map((v) => [v.id, v.created_at ?? `${v.voucher_date}T00:00:00Z`]));
  const lastAny = new Map<number, string>();
  const lastSale = new Map<number, string>();
  const lastPurchase = new Map<number, string>();
  const bump = (m: Map<number, string>, id: number, at: string) => {
    const prev = m.get(id);
    if (!prev || prev < at) m.set(id, at);
  };
  for (const l of data.lines) {
    if (l.item_id == null) continue;
    const at = usedAt.get(l.voucher_id);
    if (!at) continue;
    bump(lastAny, l.item_id, at);
    const k = kindById.get(l.voucher_id);
    if (k === "sale" || k === "estimate") bump(lastSale, l.item_id, at);
    else if (k === "purchase") bump(lastPurchase, l.item_id, at);
  }
  return data.items.map((i) => ({
    ...i,
    stock: i.track_stock ? Number(i.opening_stock || 0) + (net.get(i.id) ?? 0) : null,
    group_name: i.group_id != null ? (groupName.get(i.group_id) ?? null) : null,
    last_used_at: lastAny.get(i.id) ?? null,
    last_sale_at: lastSale.get(i.id) ?? null,
    last_purchase_at: lastPurchase.get(i.id) ?? null,
  }));
}

/** 기간(YYYY-MM-DD, 포함) 안의 종류별 합계 */
export function kindTotals(data: ErpData, from: string, to: string) {
  const out: Record<VoucherKind, number> = {
    sale: 0,
    purchase: 0,
    receipt: 0,
    payment: 0,
    card_receipt: 0,
    estimate: 0,
  };
  for (const t of voucherTotals(data).values()) {
    if (t.voucher_date >= from && t.voucher_date <= to) out[t.kind] += t.total;
  }
  return out;
}

/** 최근 n 개월 월별 매출·매입 합계 (오래된 달 → 최근 달) */
export function monthlySeries(data: ErpData, months: number, today: string) {
  const [y, m] = today.split("-").map(Number);
  const keys: string[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  const rows = keys.map((k) => ({ month: k, sale: 0, purchase: 0 }));
  const idx = new Map(keys.map((k, i) => [k, i]));
  for (const t of voucherTotals(data).values()) {
    const i = idx.get(t.voucher_date.slice(0, 7));
    if (i == null) continue;
    if (t.kind === "sale") rows[i].sale += t.total;
    if (t.kind === "purchase") rows[i].purchase += t.total;
  }
  return rows;
}

/** 같은 날짜의 다음 전표번호(경영박사 dNO 와 같은 방식: 날짜별 1부터) */
export function nextVoucherNo(data: ErpData, date: string): number {
  let max = 0;
  for (const v of data.vouchers) if (v.voucher_date === date && v.voucher_no > max) max = v.voucher_no;
  return max + 1;
}

/** 등급별 판매가. B·C 가격이 비어 있으면 A 가격을 쓴다. */
export function salePriceFor(item: Pick<Item, "sale_price" | "sale_price_b" | "sale_price_c">, grade: PriceGrade | null | undefined): number {
  if (grade === "B" && item.sale_price_b != null) return Number(item.sale_price_b);
  if (grade === "C" && item.sale_price_c != null) return Number(item.sale_price_c);
  return Number(item.sale_price);
}

/** 과세 품목이면 공급가의 10%(원 단위 반올림), 면세·영세는 0 */
export function vatFor(vatType: number, amount: number): number {
  return vatType === 0 ? Math.round(amount * 0.1) : 0;
}

/** 최근 거래 단가: `${종류}:${거래처}:${품목}` → 가장 최근 단가·날짜 (경영박사 '품목 최근거래') */
export type RecentPrices = Record<string, { price: number; date: string }>;

export function recentPrices(data: ErpData, excludeVoucherId?: number): RecentPrices {
  const vById = new Map(data.vouchers.map((v) => [v.id, v]));
  const out: RecentPrices = {};
  for (const l of data.lines) {
    if (l.item_id == null || l.voucher_id === excludeVoucherId) continue;
    const v = vById.get(l.voucher_id);
    if (!v || v.partner_id == null || (v.kind !== "sale" && v.kind !== "purchase")) continue;
    const key = `${v.kind}:${v.partner_id}:${l.item_id}`;
    const prev = out[key];
    if (!prev || v.voucher_date >= prev.date) out[key] = { price: l.unit_price, date: v.voucher_date };
  }
  return out;
}

/** 전표를 쓰면서 찾아보는 지난 매입·매출 줄 (최근 날짜부터) */
export type PriceHistoryEntry = {
  id: number;
  kind: "sale" | "purchase";
  date: string;
  partner: string | null;
  item_id: number | null;
  name: string;
  description: string;
  qty: number;
  price: number;
  /** 검색 대상: 품목명·규격·별칭·비고·거래처 */
  search: string;
};

export function priceHistory(data: ErpData, excludeVoucherId?: number): PriceHistoryEntry[] {
  const vById = new Map(data.vouchers.map((v) => [v.id, v]));
  const itemById = new Map(data.items.map((i) => [i.id, i]));
  const partnerName = new Map(data.partners.map((p) => [p.id, p.name]));
  const out: PriceHistoryEntry[] = [];
  for (const l of data.lines) {
    const v = vById.get(l.voucher_id);
    if (!v || v.id === excludeVoucherId || (v.kind !== "sale" && v.kind !== "purchase")) continue;
    const item = l.item_id != null ? itemById.get(l.item_id) : undefined;
    const name = item?.name ?? l.description ?? "";
    if (!name) continue;
    const description = item ? (l.description ?? "") : "";
    const partner = v.partner_id != null ? (partnerName.get(v.partner_id) ?? null) : null;
    out.push({
      id: l.id,
      kind: v.kind,
      date: v.voucher_date,
      partner,
      item_id: l.item_id,
      name,
      description,
      qty: Number(l.qty),
      price: Number(l.unit_price),
      search: [name, item?.spec, ...(item?.aliases ?? []), description, partner].filter(Boolean).join(" "),
    });
  }
  return out.sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));
}

/** 매출↔매입 가져오기용: 최근에 입력한 매출·매입 전표와 그 품목 줄 */
export type RecentVoucher = {
  id: number;
  kind: "sale" | "purchase";
  voucher_date: string;
  voucher_no: number;
  partner_name: string | null;
  lines: { item_id: number | null; description: string; qty: number; unit_price: number; amount: number; vat: number }[];
};

/** 종류별로 가장 최근에 입력한(id 가 큰) 전표부터 perKind 개씩 */
export function recentVouchers(data: ErpData, perKind = 15, excludeVoucherId?: number): RecentVoucher[] {
  const partnerName = new Map(data.partners.map((p) => [p.id, p.name]));
  const linesBy = new Map<number, VoucherLine[]>();
  for (const l of data.lines) {
    const arr = linesBy.get(l.voucher_id);
    if (arr) arr.push(l);
    else linesBy.set(l.voucher_id, [l]);
  }
  const out: RecentVoucher[] = [];
  for (const kind of ["sale", "purchase"] as const) {
    const picked = data.vouchers
      .filter((v) => v.kind === kind && v.id !== excludeVoucherId && linesBy.has(v.id))
      .sort((a, b) => b.id - a.id)
      .slice(0, perKind);
    for (const v of picked) {
      out.push({
        id: v.id,
        kind,
        voucher_date: v.voucher_date,
        voucher_no: v.voucher_no,
        partner_name: v.partner_id != null ? (partnerName.get(v.partner_id) ?? null) : null,
        lines: (linesBy.get(v.id) ?? [])
          .sort((a, b) => a.line_no - b.line_no)
          .map((l) => ({
            item_id: l.item_id,
            description: l.description ?? "",
            qty: l.qty,
            unit_price: l.unit_price,
            amount: l.amount,
            vat: l.vat,
          })),
      });
    }
  }
  return out;
}
