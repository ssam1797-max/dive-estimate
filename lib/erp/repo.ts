import "server-only";
import { readFileSync } from "fs";
import { isMockMode } from "@/lib/db/is-mock";
import { createAdminClient } from "@/lib/supabase/server";
import { nextVoucherNo, vatFor } from "@/lib/erp/compute";
import { qtyChangeError } from "@/lib/erp/line-qty";
import { buildReturnVouchers, returnContext, type ReturnInput } from "@/lib/erp/returns";
import { buildSampleData } from "@/lib/erp/sample-data";
import type {
  ErpData,
  Item,
  ItemInput,
  Partner,
  PartnerInput,
  ReturnCase,
  Voucher,
  VoucherInput,
  VoucherKind,
  VoucherLine,
} from "@/lib/erp/types";

/**
 * ERP 데이터 접근 계층. 실제 DB 모드에서는 서비스 롤 키(createAdminClient)로
 * acct_* 테이블을 읽고 쓰며, 호출하는 쪽(서버 액션·페이지)에서 반드시
 * 관리자 세션을 먼저 확인한다. Mock 모드에서는 메모리 안의 예시 데이터를 쓴다.
 */

const num = (v: unknown) => (v == null ? 0 : Number(v));

function normalize(raw: ErpData): ErpData {
  return {
    partners: raw.partners.map((p) => ({
      ...p,
      opening_balance: num(p.opening_balance),
      price_grade: p.price_grade === "B" || p.price_grade === "C" ? p.price_grade : "A",
    })),
    groups: raw.groups,
    items: raw.items.map((i) => ({
      ...i,
      purchase_price: num(i.purchase_price),
      sale_price: num(i.sale_price),
      sale_price_b: i.sale_price_b == null ? null : num(i.sale_price_b),
      sale_price_c: i.sale_price_c == null ? null : num(i.sale_price_c),
      opening_stock: num(i.opening_stock),
      track_stock: Boolean(i.track_stock),
      consumer_price: i.consumer_price == null ? null : num(i.consumer_price),
      min_stock: i.min_stock == null ? null : num(i.min_stock),
      aliases: cleanAliases(i.aliases),
    })),
    vouchers: raw.vouchers.map((v) => ({ ...v, card_fee: num(v.card_fee) })),
    lines: raw.lines.map((l) => ({
      ...l,
      qty: num(l.qty),
      unit_price: num(l.unit_price),
      amount: num(l.amount),
      vat: num(l.vat),
    })),
    returns: (raw.returns ?? []).map((r) => ({ ...r, shipping_fee: num(r.shipping_fee) })),
  };
}

// ---------------------------------------------------------------- Mock store
type MockStore = { data: ErpData; seq: number };
const g = globalThis as unknown as { __erpMock?: MockStore };

function mockStore(): MockStore {
  if (!g.__erpMock) {
    let data: ErpData;
    const seedPath = process.env.ERP_MOCK_SEED_PATH;
    if (seedPath) {
      data = normalize(JSON.parse(readFileSync(seedPath, "utf8")) as ErpData);
    } else {
      data = buildSampleData();
    }
    const maxId = Math.max(
      0,
      ...data.vouchers.map((v) => v.id),
      ...data.lines.map((l) => l.id),
      ...data.partners.map((p) => p.id),
      ...data.items.map((i) => i.id)
    );
    g.__erpMock = { data, seq: maxId + 1 };
  }
  return g.__erpMock;
}

// ---------------------------------------------------------------- Supabase helpers
async function selectAll<T>(table: string, columns = "*"): Promise<T[]> {
  const supabase = await createAdminClient();
  const out: T[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .order("id", { ascending: true })
      .range(from, from + page - 1);
    if (error) throw new Error(`${table} 조회 실패: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < page) break;
  }
  return out;
}

// ---------------------------------------------------------------- Public API
export async function loadErpData(): Promise<ErpData> {
  if (isMockMode()) return structuredClone(mockStore().data);
  const [partners, groups, items, vouchers, lines, returns] = await Promise.all([
    selectAll<Partner>("acct_partners"),
    selectAll<{ id: number; legacy_code: number | null; name: string }>("acct_item_groups"),
    selectAll<Item>("acct_items"),
    selectAll<Voucher>("acct_vouchers"),
    selectAll<VoucherLine>("acct_voucher_lines"),
    selectAll<ReturnCase>("acct_returns"),
  ]);
  return normalize({ partners, groups, items, vouchers, lines, returns });
}

function cleanLines(input: VoucherInput) {
  return input.lines
    .filter((l) => l.item_id != null || l.description.trim() !== "" || l.amount !== 0)
    .map((l, i) => ({
      line_no: i + 1,
      item_id: l.item_id,
      description: l.description.trim() || null,
      qty: Number(l.qty) || 0,
      unit_price: Number(l.unit_price) || 0,
      amount: Math.round(Number(l.amount) || 0),
      vat: Math.round(Number(l.vat) || 0),
    }));
}

/** 전표를 저장하고 id 를 돌려준다. 수정할 때는 줄을 통째로 바꾼다. */
export async function saveVoucher(input: VoucherInput): Promise<number> {
  const lines = cleanLines(input);
  const header = {
    voucher_date: input.voucher_date,
    kind: input.kind,
    partner_id: input.partner_id,
    card_partner_id: input.kind === "card_receipt" ? input.card_partner_id : null,
    memo: input.memo.trim() || null,
  };

  if (isMockMode()) {
    const store = mockStore();
    const d = store.data;
    let id = input.id;
    if (id) {
      const v = d.vouchers.find((x) => x.id === id);
      if (!v) throw new Error("전표를 찾을 수 없습니다.");
      if (v.voucher_date !== header.voucher_date) v.voucher_no = nextVoucherNo(d, header.voucher_date);
      Object.assign(v, header);
      d.lines = d.lines.filter((l) => l.voucher_id !== id);
    } else {
      id = store.seq++;
      d.vouchers.push({
        id,
        ...header,
        voucher_no: nextVoucherNo(d, header.voucher_date),
        card_fee: 0,
        legacy_key: null,
        source_voucher_id: input.source_voucher_id ?? null,
      });
    }
    for (const l of lines) d.lines.push({ id: store.seq++, voucher_id: id, ...l });
    return id;
  }

  // 머리 저장 + 줄 교체를 DB 함수 하나(한 트랜잭션)로 처리한다.
  // 중간에 실패하면 전부 취소되어 기존 전표가 그대로 남는다.
  const supabase = await createAdminClient();
  const { data, error } = await supabase.rpc("acct_save_voucher", {
    p: { ...header, id: input.id ?? null, source_voucher_id: input.source_voucher_id ?? null, lines },
  });
  if (error) throw new Error(`전표 저장 실패: ${error.message}`);
  return Number(data);
}

export async function deleteVoucher(id: number): Promise<void> {
  if (isMockMode()) {
    const d = mockStore().data;
    d.lines = d.lines.filter((l) => l.voucher_id !== id);
    d.vouchers = d.vouchers.filter((v) => v.id !== id);
    for (const v of d.vouchers) if (v.source_voucher_id === id) v.source_voucher_id = null;
    return;
  }
  // 줄은 FK(ON DELETE CASCADE)로 함께 지워지므로 한 문장으로 끝난다.
  const supabase = await createAdminClient();
  const { error } = await supabase.from("acct_vouchers").delete().eq("id", id);
  if (error) throw new Error(`전표 삭제 실패: ${error.message}`);
}

/** 교환·반품: 원래 전표는 그대로 두고 마이너스·새 물건 전표를 만들어 한 건으로 묶는다 */
export async function createReturn(input: ReturnInput): Promise<number> {
  const data = await loadErpData();
  const ctx = returnContext(data, input.source_voucher_id);
  if (!ctx) throw new Error("매출·매입 전표만 교환·반품할 수 있어요.");
  if (ctx.source.idcmap != null) throw new Error("IDC맵 주문에서 온 전표예요. IDC맵에서 교환·반품을 처리하면 장부로 자동으로 넘어와요.");
  const { vouchers, settled } = buildReturnVouchers(ctx, input);
  const ret = {
    source_voucher_id: input.source_voucher_id,
    type: input.type,
    return_date: input.return_date,
    reason: input.reason.trim() || null,
    shipping_payer: input.shipping_fee > 0 ? input.shipping_payer : null,
    shipping_fee: input.shipping_fee,
    shipping_settled: settled,
    address: input.address.trim() || null,
    courier: input.courier.trim() || null,
    tracking_no: input.tracking_no.trim() || null,
    note: input.note.trim() || null,
  };
  if (isMockMode()) {
    const store = mockStore();
    const id = store.seq++;
    for (const v of vouchers) {
      const vid = await saveVoucher(v);
      store.data.vouchers.find((x) => x.id === vid)!.return_id = id;
    }
    store.data.returns.push({ id, status: "open", ...ret });
    return id;
  }
  const supabase = await createAdminClient();
  const { data: id, error } = await supabase.rpc("acct_create_return", {
    p: { ret, vouchers: vouchers.map((v) => ({ ...v, memo: v.memo.trim() || null, lines: cleanLines(v) })) },
  });
  if (error) throw new Error(`교환·반품 저장 실패: ${error.message}`);
  return Number(id);
}

export type ReturnPatch = Partial<Pick<ReturnCase, "status" | "address" | "courier" | "tracking_no" | "note">>;

export async function updateReturn(id: number, patch: ReturnPatch): Promise<void> {
  if (isMockMode()) {
    const r = mockStore().data.returns.find((x) => x.id === id);
    if (!r) throw new Error("교환·반품 기록을 찾을 수 없습니다.");
    Object.assign(r, patch);
    return;
  }
  const supabase = await createAdminClient();
  const { data, error } = await supabase
    .from("acct_returns")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("id");
  if (error) throw new Error(`교환·반품 수정 실패: ${error.message}`);
  if (!data?.length) throw new Error("교환·반품 기록을 찾을 수 없습니다.");
}

/** 교환·반품 취소: 이 건으로 만들어진 전표까지 함께 지운다(FK cascade). 원래 전표는 그대로 */
export async function deleteReturn(id: number): Promise<void> {
  if (isMockMode()) {
    const d = mockStore().data;
    const ids = new Set(d.vouchers.filter((v) => v.return_id === id).map((v) => v.id));
    d.lines = d.lines.filter((l) => !ids.has(l.voucher_id));
    d.vouchers = d.vouchers.filter((v) => !ids.has(v.id));
    d.returns = d.returns.filter((r) => r.id !== id);
    return;
  }
  const supabase = await createAdminClient();
  const { data: row } = await supabase.from("acct_returns").select("idcmap_refund_id").eq("id", id).maybeSingle();
  if (row?.idcmap_refund_id) throw new Error("IDC맵에서 온 건이라 장부에서 취소할 수 없어요.");
  const { error } = await supabase.from("acct_returns").delete().eq("id", id);
  if (error) throw new Error(`교환·반품 취소 실패: ${error.message}`);
}

/** 견적을 같은 내용의 매출/매입 전표로 복사한다(원본 견적은 그대로 남는다). */
export async function convertEstimate(
  estimateId: number,
  kind: Extract<VoucherKind, "sale" | "purchase">,
  date: string
): Promise<number> {
  const data = await loadErpData();
  const est = data.vouchers.find((v) => v.id === estimateId);
  if (!est || est.kind !== "estimate") throw new Error("견적 전표를 찾을 수 없습니다.");
  const lines = data.lines
    .filter((l) => l.voucher_id === estimateId)
    .sort((a, b) => a.line_no - b.line_no);
  return saveVoucher({
    voucher_date: date,
    kind,
    partner_id: est.partner_id,
    card_partner_id: null,
    memo: est.memo ?? "",
    source_voucher_id: estimateId,
    lines: lines.map((l) => ({
      item_id: l.item_id,
      description: l.description ?? "",
      qty: l.qty,
      unit_price: l.unit_price,
      amount: l.amount,
      vat: l.vat,
    })),
  });
}

/** 별칭: 앞뒤 공백 정리, 빈 값·중복(대소문자·공백 무시) 제거 */
export function cleanAliases(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const t = v.replace(/\s+/g, " ").trim().slice(0, 80);
    const k = t.toLowerCase().replace(/\s+/g, "");
    if (!t || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out.slice(0, 30);
}

function blankToNull<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = typeof v === "string" && v.trim() === "" ? null : v;
  return out as T;
}

export async function savePartner(input: PartnerInput): Promise<number> {
  const { id, ...rest } = input;
  const row = blankToNull({ ...rest, name: rest.name.trim() });
  if (!row.name) throw new Error("거래처 이름을 입력해주세요.");
  if (isMockMode()) {
    const store = mockStore();
    if (id) {
      const p = store.data.partners.find((x) => x.id === id);
      if (!p) throw new Error("거래처를 찾을 수 없습니다.");
      Object.assign(p, row);
      return id;
    }
    const newId = store.seq++;
    store.data.partners.push({ id: newId, legacy_code: null, ...row } as Partner);
    return newId;
  }
  const supabase = await createAdminClient();
  if (id) {
    const { error } = await supabase.from("acct_partners").update(row).eq("id", id);
    if (error) throw new Error(`거래처 수정 실패: ${error.message}`);
    return id;
  }
  const { data, error } = await supabase.from("acct_partners").insert(row).select("id").single();
  if (error) throw new Error(`거래처 저장 실패: ${error.message}`);
  return data.id as number;
}

export async function saveItem(input: ItemInput): Promise<number> {
  const { id } = input;
  // 화면에서 넘어온 값에는 계산용 칸(재고·묶음 이름·최근 사용 등)이 섞여 있을 수 있어 표의 칸만 골라 저장한다
  const rest = {
    sku: input.sku,
    group_id: input.group_id,
    name: input.name,
    spec: input.spec,
    unit: input.unit,
    purchase_price: input.purchase_price,
    sale_price: input.sale_price,
    sale_price_b: input.sale_price_b,
    sale_price_c: input.sale_price_c,
    vat_type: input.vat_type,
    memo: input.memo,
    active: input.active,
    track_stock: input.track_stock,
    opening_stock: input.opening_stock,
    consumer_price: input.consumer_price,
    min_stock: input.min_stock,
  };
  const row = blankToNull({ ...rest, name: rest.name.trim(), aliases: cleanAliases(input.aliases) });
  if (!row.name) throw new Error("품목 이름을 입력해주세요.");
  if (isMockMode()) {
    const store = mockStore();
    if (id) {
      const it = store.data.items.find((x) => x.id === id);
      if (!it) throw new Error("품목을 찾을 수 없습니다.");
      Object.assign(it, row);
      return id;
    }
    const newId = store.seq++;
    store.data.items.push({ id: newId, legacy_code: null, ...row } as Item);
    return newId;
  }
  const supabase = await createAdminClient();
  if (id) {
    const { error } = await supabase.from("acct_items").update(row).eq("id", id);
    if (error) throw new Error(`품목 수정 실패: ${error.message}`);
    return id;
  }
  const { data, error } = await supabase.from("acct_items").insert(row).select("id").single();
  if (error) throw new Error(`품목 저장 실패: ${error.message}`);
  return data.id as number;
}

/** 품목에 별칭 하나 추가 (이미 있으면 그대로). 저장된 별칭 목록을 돌려준다 */
export async function addItemAlias(itemId: number, alias: string): Promise<string[]> {
  const t = alias.replace(/\s+/g, " ").trim();
  if (!t) throw new Error("별칭을 입력해주세요.");
  if (isMockMode()) {
    const it = mockStore().data.items.find((x) => x.id === itemId);
    if (!it) throw new Error("품목을 찾을 수 없습니다.");
    it.aliases = cleanAliases([...(it.aliases ?? []), t]);
    return it.aliases;
  }
  const supabase = await createAdminClient();
  const { data, error } = await supabase.from("acct_items").select("aliases").eq("id", itemId).single();
  if (error) throw new Error(`품목 조회 실패: ${error.message}`);
  const next = cleanAliases([...((data?.aliases as string[] | null) ?? []), t]);
  const { error: upErr } = await supabase.from("acct_items").update({ aliases: next }).eq("id", itemId);
  if (upErr) throw new Error(`별칭 저장 실패: ${upErr.message}`);
  return next;
}

/** 같은 묶음 안에서만 종류를 바꿀 수 있다: 품목 전표끼리, 금액 전표끼리 */
const KIND_GROUP: Record<VoucherKind, "items" | "money" | "card"> = {
  sale: "items",
  purchase: "items",
  estimate: "items",
  receipt: "money",
  payment: "money",
  card_receipt: "card",
};

/**
 * 여러 전표의 날짜나 종류를 한꺼번에 바꾼다(잘못 입력한 매출↔매입, 입금↔출금, 날짜).
 * 전표마다 기존 줄을 그대로 둔 채 머리만 바꿔 다시 저장한다(전표별 트랜잭션).
 * 날짜가 바뀌면 그 날짜의 다음 전표번호가 새로 매겨진다.
 */
export async function changeVouchers(
  ids: number[],
  change: { date?: string; kind?: VoucherKind }
): Promise<number> {
  const data = await loadErpData();
  const targets = ids.map((id) => {
    const v = data.vouchers.find((x) => x.id === id);
    if (!v) throw new Error("전표를 찾을 수 없습니다.");
    return v;
  });
  if (change.kind) {
    const to = KIND_GROUP[change.kind];
    const bad = targets.find((v) => KIND_GROUP[v.kind] !== to);
    if (bad || to === "card") {
      throw new Error("매출·매입·견적끼리, 입금·출금끼리만 종류를 바꿀 수 있어요.");
    }
  }
  for (const v of targets) {
    const lines = data.lines.filter((l) => l.voucher_id === v.id).sort((a, b) => a.line_no - b.line_no);
    await saveVoucher({
      id: v.id,
      voucher_date: change.date ?? v.voucher_date,
      kind: change.kind ?? v.kind,
      partner_id: v.partner_id,
      card_partner_id: v.card_partner_id,
      memo: v.memo ?? "",
      source_voucher_id: v.source_voucher_id,
      lines: lines.map((l) => ({
        item_id: l.item_id,
        description: l.description ?? "",
        qty: l.qty,
        unit_price: l.unit_price,
        amount: l.amount,
        vat: l.vat,
      })),
    });
  }
  return targets.length;
}

/**
 * 현황 날짜 목록에서 단가·수량 바로 고치기: 금액 = 수량 × 단가, 부가세는 품목 과세 구분대로. 재고·잔액은 전표에서 계산되므로 따로 고칠 것 없음
 * 바꾼 뒤 그 전표에 단가 0원 줄이 없으면 IDC맵 메모의 '원가 확인 필요'도 지움
 */
export type LineChange = { voucherId: number; lineNo: number; unitPrice?: number; qty?: number };
export async function changeLines(changes: LineChange[]): Promise<number> {
  const data = await loadErpData();
  const itemVat = new Map(data.items.map((i) => [i.id, i.vat_type]));
  const byVoucher = new Map<number, Map<number, LineChange>>();
  for (const c of changes) {
    const m = byVoucher.get(c.voucherId) ?? new Map<number, LineChange>();
    m.set(c.lineNo, c);
    byVoucher.set(c.voucherId, m);
  }
  for (const [vid, edits] of byVoucher) {
    const v = data.vouchers.find((x) => x.id === vid);
    if (!v) throw new Error("전표를 찾을 수 없습니다. 새로고침해 주세요.");
    if (v.kind !== "sale" && v.kind !== "purchase" && v.kind !== "estimate") throw new Error("매출·매입·견적 전표만 단가·수량을 고칠 수 있어요.");
    const lines = data.lines.filter((l) => l.voucher_id === vid).sort((a, b) => a.line_no - b.line_no);
    for (const no of edits.keys()) if (!lines.some((l) => l.line_no === no)) throw new Error("전표 줄을 찾을 수 없습니다. 새로고침해 주세요.");
    const next = lines.map((l) => {
      const edit = edits.get(l.line_no);
      if (!edit) return { item_id: l.item_id, description: l.description ?? "", qty: l.qty, unit_price: l.unit_price, amount: l.amount, vat: l.vat };
      const price = edit.unitPrice ?? Number(l.unit_price);
      const qty = edit.qty ?? Number(l.qty);
      if (edit.qty !== undefined) {
        const reason = qtyChangeError(Number(l.qty), qty);
        if (reason) throw new Error(reason);
        // 단가 없이 금액만 적힌 줄: 수량 × 0 으로 금액이 지워지지 않게
        if (price === 0 && Number(l.amount) !== 0) throw new Error("단가 없이 금액만 적힌 줄이에요. 단가를 먼저 적거나 거래를 눌러 전표에서 고쳐 주세요.");
      }
      const amount = Math.round(qty * price);
      const vat = l.item_id != null ? vatFor(itemVat.get(l.item_id) ?? 1, amount) : Number(l.vat) ? Math.round(amount * 0.1) : 0;
      return { item_id: l.item_id, description: l.description ?? "", qty, unit_price: price, amount, vat };
    });
    let memo = v.memo ?? "";
    if (next.every((l) => Number(l.unit_price) > 0)) memo = memo.replace(/ \(원가 확인 필요\)/g, "").replace(/ · 원가 확인 필요/g, "");
    await saveVoucher({
      id: v.id,
      voucher_date: v.voucher_date,
      kind: v.kind,
      partner_id: v.partner_id,
      card_partner_id: v.card_partner_id,
      memo,
      source_voucher_id: v.source_voucher_id,
      lines: next,
    });
  }
  return changes.length;
}
