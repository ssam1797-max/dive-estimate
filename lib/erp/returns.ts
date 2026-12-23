import { vatFor, voucherTotals } from "@/lib/erp/compute";
import type { ErpData, ReturnCase, ReturnStatus, ReturnType_, ShippingPayer, VoucherInput, VoucherKind } from "@/lib/erp/types";

/**
 * 교환·반품 규칙. 원래 전표는 절대 고치지 않고, 반품 날짜로 새 전표를 만든다.
 *   매입 전표에서: 원래 매입처 −, 새 물건은 그 매입처 또는 다른 매입처 +
 *   매출 전표에서: 손님 −/+, 그리고 원하면 매입처 쪽(A 매입처에 반품 −, B 매입처에서 매입 +)도 함께
 * 종류·거래처가 같은 줄은 전표 한 장으로 합친다. 화면 미리보기와 서버 저장이 같은 함수를 쓴다.
 */

export const PAYER_LABEL: Record<ShippingPayer, string> = {
  customer: "고객 부담",
  me: "내 부담",
  supplier: "매입처 부담",
};

export function statusLabel(kind: VoucherKind | undefined, type: ReturnType_, s: ReturnStatus): string {
  if (s === "done") return "완료";
  const sale = kind === "sale";
  if (s === "received") return type === "return" ? (sale ? "반품 받음" : "반품 도착") : sale ? "새 물건 보냄" : "새 물건 받음";
  return sale ? "반품 받는 중" : "반품 보냄";
}

/** IDC맵 주문에서 온 전표면 주문번호(못 찾으면 빈 글자), 아니면 null */
export function idcmapOrderNo(v: { legacy_key: string | null; memo: string | null }): string | null {
  if (!v.legacy_key?.startsWith("idcmap:")) return null;
  return /IDC맵 ([A-Za-z]\d{6}-\d+)/.exec(v.memo ?? "")?.[1] ?? "";
}

/** IDC맵 주문 관리에서 그 주문 열기 */
export const idcmapOrderUrl = (orderNo: string | null | undefined) =>
  `https://idcmap.kr/admin/pro-orders${orderNo ? `?order=${encodeURIComponent(orderNo)}` : ""}`;

const SHIPPING_TEXT = "교환·반품 택배비";

export type ReturnInput = {
  source_voucher_id: number;
  type: ReturnType_;
  return_date: string;
  /** 돌려보내는 물건. supplier_* 는 매출 전표에서 매입처에도 반품할 때만 */
  lines: { line_no: number; qty: number; unit_price: number; supplier_id: number | null; supplier_price: number }[];
  /**
   * 새로 받는(보내는) 물건.
   * partner_id: 매입 전표면 새 물건을 산 매입처(null = 원래 매입처), 매출 전표면 새 물건을 들여온 매입처(null = 내 재고에서)
   */
  new_lines: { item_id: number | null; description: string; qty: number; unit_price: number; partner_id: number | null; supplier_price: number }[];
  shipping_payer: ShippingPayer | null;
  shipping_fee: number;
  /** 택배비를 고객·매입처 잔액에 넣을지 */
  shipping_settle: boolean;
  reason: string;
  address: string;
  courier: string;
  tracking_no: string;
  note: string;
};

export type ReturnableLine = {
  line_no: number;
  item_id: number | null;
  name: string;
  description: string;
  qty: number;
  /** 이미 교환·반품한 수량을 뺀 나머지 */
  remaining: number;
  unit_price: number;
  amount: number;
  vat: number;
};

export type ReturnContext = {
  source: { id: number; kind: "sale" | "purchase"; voucher_date: string; voucher_no: number; partner_id: number; partner: string; idcmap: string | null };
  lines: ReturnableLine[];
  /** 품목별 과세 구분 */
  vatTypes: Record<number, number>;
  partnerIds: number[];
  shippingItemId: number | null;
};

export function returnContext(data: ErpData, voucherId: number): ReturnContext | null {
  const v = data.vouchers.find((x) => x.id === voucherId);
  if (!v || (v.kind !== "sale" && v.kind !== "purchase") || v.partner_id == null) return null;
  const itemName = new Map(data.items.map((i) => [i.id, i.name]));

  // 이미 돌려보낸 수량: 이 전표의 교환·반품 전표 중 같은 종류(매출/매입)의 마이너스 줄
  const caseIds = new Set(data.returns.filter((r) => r.source_voucher_id === voucherId).map((r) => r.id));
  const madeIds = new Set(
    data.vouchers.filter((x) => x.return_id != null && caseIds.has(x.return_id) && x.kind === v.kind && x.partner_id === v.partner_id).map((x) => x.id)
  );
  const back = data.lines
    .filter((l) => madeIds.has(l.voucher_id) && l.qty < 0 && l.description !== SHIPPING_TEXT)
    .map((l) => ({ item_id: l.item_id, description: l.description ?? "", left: -l.qty }));

  const lines: ReturnableLine[] = data.lines
    .filter((l) => l.voucher_id === voucherId && l.qty > 0)
    .sort((a, b) => a.line_no - b.line_no)
    .map((l) => ({
      line_no: l.line_no,
      item_id: l.item_id,
      name: (l.item_id != null ? itemName.get(l.item_id) : null) ?? l.description ?? "(품목 없음)",
      description: l.description ?? "",
      qty: l.qty,
      remaining: l.qty,
      unit_price: l.unit_price,
      amount: l.amount,
      vat: l.vat,
    }));
  // 같은 품목·비고 줄에서 먼저 빼고, 비고가 바뀌었으면 같은 품목 줄에서 뺀다
  for (const exact of [true, false]) {
    for (const b of back) {
      for (const l of lines) {
        if (b.left <= 0) break;
        if (l.item_id !== b.item_id || (exact && l.description !== b.description)) continue;
        if (!exact && l.item_id == null) continue;
        const n = Math.min(b.left, l.remaining);
        l.remaining -= n;
        b.left -= n;
      }
    }
  }
  return {
    source: {
      id: v.id,
      kind: v.kind,
      voucher_date: v.voucher_date,
      voucher_no: v.voucher_no,
      partner_id: v.partner_id,
      partner: data.partners.find((p) => p.id === v.partner_id)?.name ?? "",
      idcmap: idcmapOrderNo(v),
    },
    lines,
    vatTypes: Object.fromEntries(data.items.map((i) => [i.id, i.vat_type])),
    partnerIds: data.partners.map((p) => p.id),
    shippingItemId: data.items.find((i) => i.active && i.name.replace(/\s/g, "") === "택배비")?.id ?? null,
  };
}

/** 택배비를 잔액에 넣을 거래처. 넣을 곳이 없으면 null(기록만) */
export function shippingTarget(ctx: ReturnContext, input: ReturnInput): { kind: "sale" | "purchase"; partner_id: number; qty: 1 | -1 } | null {
  if (input.shipping_payer === "customer" && ctx.source.kind === "sale") return { kind: "sale", partner_id: ctx.source.partner_id, qty: 1 };
  if (input.shipping_payer === "supplier") {
    const pid = ctx.source.kind === "purchase" ? ctx.source.partner_id : input.lines.find((l) => l.supplier_id != null)?.supplier_id;
    if (pid != null) return { kind: "purchase", partner_id: pid, qty: -1 };
  }
  return null;
}

export function buildReturnVouchers(ctx: ReturnContext, input: ReturnInput): { vouchers: VoucherInput[]; settled: boolean } {
  const { source } = ctx;
  if (input.type !== "return" && input.type !== "exchange") throw new Error("교환인지 반품인지 골라주세요.");
  const money = (n: number, what: string) => {
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000_000) throw new Error(`${what}을(를) 확인해주세요.`);
  };
  const partnerOk = (id: number) => {
    if (!ctx.partnerIds.includes(id)) throw new Error("거래처를 찾을 수 없습니다. 새로고침해 주세요.");
  };
  if (!input.lines.length) throw new Error("돌려보낼 물건을 골라주세요.");
  if (new Set(input.lines.map((l) => l.line_no)).size !== input.lines.length) throw new Error("같은 줄을 두 번 골랐어요.");
  const newLines = input.type === "exchange" ? input.new_lines : [];
  if (input.type === "exchange" && !newLines.length) throw new Error("새로 바꿀 물건을 골라주세요.");
  money(input.shipping_fee, "택배비");
  if (input.shipping_fee > 0 && !input.shipping_payer) throw new Error("택배비를 누가 부담하는지 골라주세요.");

  const label = input.type === "exchange" ? "교환" : "반품";
  const memo = `${label} · 원래 전표 ${source.voucher_date} ${source.voucher_no}번`;
  const out: VoucherInput[] = [];
  const add = (kind: "sale" | "purchase", partner_id: number, line: VoucherInput["lines"][number]) => {
    partnerOk(partner_id);
    let v = out.find((x) => x.kind === kind && x.partner_id === partner_id);
    if (!v) {
      v = { voucher_date: input.return_date, kind, partner_id, card_partner_id: null, memo, source_voucher_id: null, lines: [] };
      out.push(v);
    }
    v.lines.push(line);
  };
  const vat = (item_id: number | null, amount: number) => (item_id == null ? 0 : vatFor(ctx.vatTypes[item_id] ?? 1, amount));

  for (const r of input.lines) {
    const src = ctx.lines.find((l) => l.line_no === r.line_no);
    if (!src) throw new Error("원래 전표가 바뀌었어요. 새로고침해 주세요.");
    if (!(r.qty > 0)) throw new Error(`${src.name}: 수량을 확인해주세요.`);
    if (r.qty > src.remaining) throw new Error(`${src.name}: 돌려보낼 수 있는 수량은 ${src.remaining}개예요.`);
    money(r.unit_price, "단가");
    // 원래 단가 그대로면 원래 금액·부가세를 수량만큼 나눠 원 단위까지 맞춘다
    const same = r.unit_price === src.unit_price;
    const ratio = r.qty / src.qty;
    const amount = same ? Math.round(src.amount * ratio) : Math.round(r.qty * r.unit_price);
    const vatAmount = same ? Math.round(src.vat * ratio) : src.vat !== 0 ? Math.round(amount * 0.1) : 0;
    add(source.kind, source.partner_id, {
      item_id: src.item_id, description: src.description, qty: -r.qty, unit_price: r.unit_price, amount: -amount, vat: -vatAmount,
    });
  }
  for (const n of newLines) {
    if (n.item_id == null || !(n.item_id in ctx.vatTypes)) throw new Error("새로 바꿀 물건을 골라주세요.");
    if (!(n.qty > 0)) throw new Error("새 물건의 수량을 확인해주세요.");
    money(n.unit_price, "새 물건 단가");
    const amount = Math.round(n.qty * n.unit_price);
    add(source.kind, source.kind === "purchase" ? (n.partner_id ?? source.partner_id) : source.partner_id, {
      item_id: n.item_id, description: n.description, qty: n.qty, unit_price: n.unit_price, amount, vat: vat(n.item_id, amount),
    });
  }
  if (source.kind === "sale") {
    for (const r of input.lines) {
      if (r.supplier_id == null) continue;
      money(r.supplier_price, "매입처 반품 단가");
      const src = ctx.lines.find((l) => l.line_no === r.line_no)!;
      const amount = Math.round(r.qty * r.supplier_price);
      add("purchase", r.supplier_id, {
        item_id: src.item_id, description: src.description, qty: -r.qty, unit_price: r.supplier_price, amount: -amount, vat: -vat(src.item_id, amount),
      });
    }
    for (const n of newLines) {
      if (n.partner_id == null) continue;
      money(n.supplier_price, "새 물건 매입 단가");
      const amount = Math.round(n.qty * n.supplier_price);
      add("purchase", n.partner_id, {
        item_id: n.item_id, description: n.description, qty: n.qty, unit_price: n.supplier_price, amount, vat: vat(n.item_id, amount),
      });
    }
  }
  const target = input.shipping_settle && input.shipping_fee > 0 ? shippingTarget(ctx, input) : null;
  if (target) {
    add(target.kind, target.partner_id, {
      item_id: ctx.shippingItemId, description: SHIPPING_TEXT, qty: target.qty, unit_price: input.shipping_fee, amount: target.qty * input.shipping_fee, vat: 0,
    });
  }
  return { vouchers: out, settled: target != null };
}

export type ReturnVoucherView = { id: number; kind: VoucherKind; voucher_date: string; voucher_no: number; partner_id: number | null; partner: string; total: number; lines: string[] };
export type ReturnView = ReturnCase & { source: ReturnVoucherView | null; vouchers: ReturnVoucherView[] };

/** 화면용: 최근 건부터. 만들어진 전표를 모두 지운 건은 뺀다 */
export function returnViews(data: ErpData): ReturnView[] {
  if (!data.returns.length) return [];
  const totals = voucherTotals(data);
  const partner = new Map(data.partners.map((p) => [p.id, p.name]));
  const item = new Map(data.items.map((i) => [i.id, i.name]));
  const view = (id: number): ReturnVoucherView | null => {
    const v = totals.get(id);
    if (!v) return null;
    return {
      id: v.id, kind: v.kind, voucher_date: v.voucher_date, voucher_no: v.voucher_no,
      partner_id: v.partner_id, partner: partner.get(v.partner_id ?? -1) ?? "", total: v.total,
      lines: data.lines
        .filter((l) => l.voucher_id === id)
        .sort((a, b) => a.line_no - b.line_no)
        .map((l) => {
          const name = l.item_id != null ? item.get(l.item_id) : null;
          const text = name && l.description && l.description !== SHIPPING_TEXT ? `${name} (${l.description})` : (name ?? l.description ?? "");
          return `${text} ${l.qty > 0 ? "+" : "−"}${Math.abs(l.qty)}`;
        }),
    };
  };
  return [...data.returns]
    .sort((a, b) => (a.return_date === b.return_date ? b.id - a.id : a.return_date < b.return_date ? 1 : -1))
    .map((r) => ({
      ...r,
      source: r.source_voucher_id != null ? view(r.source_voucher_id) : null,
      vouchers: data.vouchers.filter((v) => v.return_id === r.id).sort((a, b) => a.id - b.id).map((v) => view(v.id)!),
    }))
    .filter((r) => r.vouchers.length > 0);
}

/** 원래 전표 id → "교환 1건 · 반품 1건" */
export function returnBadges(data: ErpData): Map<number, string> {
  const live = new Set(data.vouchers.map((v) => v.return_id).filter((x) => x != null));
  const n = new Map<number, { exchange: number; return: number }>();
  for (const r of data.returns) {
    if (r.source_voucher_id == null || !live.has(r.id)) continue;
    const c = n.get(r.source_voucher_id) ?? { exchange: 0, return: 0 };
    c[r.type]++;
    n.set(r.source_voucher_id, c);
  }
  return new Map([...n].map(([id, c]) => [id, [c.exchange && `교환 ${c.exchange}건`, c.return && `반품 ${c.return}건`].filter(Boolean).join(" · ")]));
}

/** 거래처별로 지난번에 적은 반품 주소 */
export function returnAddresses(data: ErpData): Record<number, string> {
  const out: Record<number, string> = {};
  for (const r of returnViews(data)) {
    if (!r.address) continue;
    const pid = (r.source?.kind === "purchase" ? r.source : r.vouchers.find((v) => v.kind === "purchase"))?.partner_id;
    if (pid != null && !(pid in out)) out[pid] = r.address;
  }
  return out;
}

/** 품목별 최근 매입처와 매입 단가 (반품 건 제외) */
export function lastPurchases(data: ErpData): Record<number, { partner_id: number; price: number }> {
  const v = new Map(data.vouchers.map((x) => [x.id, x]));
  const best: Record<number, { partner_id: number; price: number; key: string }> = {};
  for (const l of data.lines) {
    const x = v.get(l.voucher_id);
    if (l.item_id == null || l.qty <= 0 || x?.kind !== "purchase" || x.partner_id == null) continue;
    const key = `${x.voucher_date}:${String(x.id).padStart(9, "0")}`;
    if (!best[l.item_id] || key > best[l.item_id].key) best[l.item_id] = { partner_id: x.partner_id, price: l.unit_price, key };
  }
  return best;
}
