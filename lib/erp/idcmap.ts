import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { planPartner, type PartnerPlan, type PartnerRow } from "@/lib/erp/idcmap-plan";
import { ensureItem, equipmentCost, loadLastPurchasePrices, itemKey, itemNameFor, loadEquipment, loadItemContext, loadItemPrices, loadPolicies, optionOf, textbookItemName } from "@/lib/erp/idcmap-items";
export { partnerNorm, planPartner, type PartnerPlan } from "@/lib/erp/idcmap-plan";

/**
 * IDC맵(idcmap.kr) 강사 주문 매입·매출 가져오기 (DB 00035 · IDC맵 0081 pro_ledger)
 *
 * IDC맵이 주문에서 생긴 거래를 한 줄씩 쌓아 두면(입금 확인 = 매출 + 입금, 발주 = 매입, 환불 = 반품 + 출금, 공급처 송금 = 출금)
 * 여기서 가져와 전표를 쓴다. 매월 1일 자동(netlify/functions/idcmap-import-monthly.mts) + [IDC맵에서 가져오기] 버튼.
 * - 금액은 부가세 포함, 품목은 모두 면세 → 전표 줄 부가세 0
 * - 교환·반품(IDC맵 0098): 같은 refund_id 의 손님(sale_return)·매입처(purchase −/+) 전표를 acct_returns 한 건으로 묶음 (00041)
 * - 반품(sale_return)은 '매출' 전표에 음수 줄로 (반품 배송비는 + 줄)
 * - 장비 매입 원가는 IDC맵에 없어서, 여기 장비 원가(equipment.price_cost)로 채움. 그것도 없으면 0 + 메모 '원가 확인 필요'
 * - 전표 legacy_key = 'idcmap:<기록 이름>' → 두 번 들어가지 않음
 * - 거래처(00037): 연결표 acct_partner_idcmap_keys (거래처 하나에 key 여러 개). 찾는 순서 = planPartner()
 */

export type IdcmapLine = {
  name: string;
  qty: number;
  unit_price: number;
  amount: number;
  kind?: string;
  code?: string | null;
  equipment_id?: string | null;
  cost_unknown?: boolean;
  /** 매입처 반품: 원래 매입 기록 이름 — 그 매입 전표의 단가로 돌려보냄 */
  cost_ref?: string;
};

export type IdcmapEvent = {
  id: number;
  event_key: string;
  kind: "sale" | "receipt" | "purchase" | "sale_return" | "payment";
  event_date: string;
  order_no: string;
  order_id?: string | null;
  refund_id?: string | null;
  /** 교환·반품 기록 (손님 쪽 sale_return 에만) */
  meta?: {
    type?: "return" | "exchange";
    reason?: string | null;
    payer?: "customer" | "me" | "supplier" | null;
    fee?: number;
    address?: string | null;
    carrier?: string | null;
    tracking?: string | null;
  } | null;
  partner_type: "instructor" | "supplier";
  partner_key: string;
  partner_name: string;
  partner_info: { email?: string; phone?: string; biz_no?: string } | null;
  lines: IdcmapLine[];
  total: number;
  memo: string | null;
};

export const IDCMAP_KIND_LABEL: Record<IdcmapEvent["kind"], string> = {
  sale: "매출",
  receipt: "입금",
  purchase: "매입",
  sale_return: "반품·교환",
  payment: "출금(환불·송금)",
};

type Link = { url: string; publishable_key: string; token: string };

export async function loadLink(): Promise<Link> {
  const supabase = await createAdminClient();
  const { data, error } = await supabase.rpc("idcmap_link");
  const row = (Array.isArray(data) ? data[0] : data) as Partial<Link> | null;
  if (error || !row?.url || !row.publishable_key || !row.token) {
    throw new Error(`IDC맵 연결 정보가 없어요 (DB 00035 · vault 확인). ${error?.message ?? ""}`.trim());
  }
  return row as Link;
}

export async function idcmapRpc<T>(link: Link, fn: string, body: Record<string, unknown>): Promise<T> {
  const key = link.publishable_key;
  const res = await fetch(`${link.url.replace(/\/$/, "")}/rest/v1/rpc/${fn}`, {
    method: "POST",
    // 새 공개키(sb_publishable_…)는 apikey 헤더만, 예전 anon 키(JWT)는 Authorization 도 함께
    headers: { apikey: key, ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}), "Content-Type": "application/json" },
    body: JSON.stringify({ p_token: link.token, ...body }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`IDC맵 연결 실패 (${res.status}) ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

/** 아직 안 가져온 IDC맵 거래 (오래된 것부터) */
export async function fetchPending(): Promise<IdcmapEvent[]> {
  const link = await loadLink();
  return idcmapRpc<IdcmapEvent[]>(link, "pro_ledger_feed", {});
}

type Admin = Awaited<ReturnType<typeof createAdminClient>>;

/** 연결표 + 거래처 목록 (가져오기·미리보기 공용) */
async function loadPartnerContext(supabase: Admin) {
  const [{ data: keys, error: keyError }, { data: partners, error }] = await Promise.all([
    supabase.from("acct_partner_idcmap_keys").select("idcmap_key, partner_id, created_at"),
    supabase.from("acct_partners").select("id, name, kind, biz_no, active").order("name"),
  ]);
  if (keyError) throw new Error(`거래처 연결표 조회 실패 (DB 00037 확인): ${keyError.message}`);
  if (error) throw new Error(`거래처 조회 실패: ${error.message}`);
  const keyRows = (keys ?? []) as { idcmap_key: string; partner_id: number; created_at: string }[];
  return { keyRows, keyMap: new Map(keyRows.map((k) => [k.idcmap_key, Number(k.partner_id)])), partners: (partners ?? []) as PartnerRow[] };
}

/** 가져오기 미리보기: 거래 목록 + 아직 연결 안 된 거래처마다 어떻게 될지 + 이미 연결된 key 목록 */
export async function previewImport() {
  const events = await fetchPending();
  const supabase = await createAdminClient();
  const { keyRows, keyMap, partners } = await loadPartnerContext(supabase);
  const byId = new Map(partners.map((p) => [p.id, p]));
  const unlinked = new Map<string, { key: string; name: string; type: IdcmapEvent["partner_type"]; events: number; plan: PartnerPlan }>();
  for (const e of events) {
    if (keyMap.has(e.partner_key)) continue;
    const u = unlinked.get(e.partner_key);
    if (u) u.events++;
    else unlinked.set(e.partner_key, { key: e.partner_key, name: e.partner_name, type: e.partner_type, events: 1, plan: planPartner(e, keyMap, partners) });
  }
  const list = [...unlinked.values()];

  // 00038 품목: 아직 연결 안 된 장비·교재 → 가져올 때 새 품목으로 만들 이름
  const itemCtx = await loadItemContext(supabase);
  const allLines = events.flatMap((e) => e.lines);
  const equipment = await loadEquipment(supabase, allLines);
  const newItems = new Map<string, { key: string; lineName: string; itemName: string; lines: number }>();
  for (const l of allLines) {
    const key = itemKey(l);
    if (!key || itemCtx.keyMap.has(key)) continue;
    const n = newItems.get(key);
    if (n) n.lines++;
    else {
      const eq = l.equipment_id ? equipment.get(l.equipment_id) : undefined;
      newItems.set(key, { key, lineName: l.name, itemName: eq ? itemNameFor(eq) : textbookItemName(l.name), lines: 1 });
    }
  }
  const { data: itemRows } = await supabase.from("acct_items").select("id, name").eq("active", true).order("name");
  const itemName = new Map(((itemRows ?? []) as { id: number; name: string }[]).map((r) => [Number(r.id), r.name]));
  return {
    events,
    linked: Object.fromEntries([...keyMap].map(([k, id]) => [k, byId.get(id)?.name ?? `#${id}`])),
    unlinked: list,
    /** 같은 이름이 2곳 이상이거나 비슷한 이름이 있어, 고르기 전까지 건너뛸 거래 수 */
    held: list.filter((u) => u.plan.action === "ambiguous").reduce((n, u) => n + u.events, 0),
    partners: partners.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
    newItems: [...newItems.values()],
    items: ((itemRows ?? []) as { id: number; name: string }[]).map((r) => ({ id: Number(r.id), name: r.name })),
    linkedItems: itemCtx.keyRows
      .map((k) => ({ key: k.idcmap_key, itemId: Number(k.item_id), itemName: itemName.get(Number(k.item_id)) ?? `#${k.item_id}`, createdAt: k.created_at }))
      .sort((a, b) => a.itemName.localeCompare(b.itemName, "ko")),
    linkedKeys: keyRows
      .map((k) => ({ key: k.idcmap_key, partnerId: Number(k.partner_id), partnerName: byId.get(Number(k.partner_id))?.name ?? `#${k.partner_id}`, createdAt: k.created_at }))
      .sort((a, b) => a.partnerName.localeCompare(b.partnerName, "ko") || a.key.localeCompare(b.key)),
  };
}

/** 기존 거래처에 IDC맵 key 연결 (partnerId = null 이면 연결 해제 = 그 key 행 삭제) */
export async function linkPartner(idcmapKey: string, partnerId: number | null) {
  const supabase = await createAdminClient();
  if (!partnerId) {
    const { error } = await supabase.from("acct_partner_idcmap_keys").delete().eq("idcmap_key", idcmapKey);
    if (error) throw new Error(`연결 해제 실패: ${error.message}`);
    return;
  }
  const { error } = await supabase.from("acct_partner_idcmap_keys").upsert({ idcmap_key: idcmapKey, partner_id: partnerId }, { onConflict: "idcmap_key" });
  if (error) throw new Error(`거래처 연결 실패: ${error.message}`);
}

/** 새 거래처 만들고 연결 (강사 쪽 customer, 매입 supplier) */
async function createPartner(supabase: Admin, e: Pick<IdcmapEvent, "partner_key" | "partner_name" | "partner_type" | "partner_info">) {
  const { data, error } = await supabase
    .from("acct_partners")
    .insert({
      name: e.partner_name,
      kind: e.partner_type === "instructor" ? "customer" : "supplier",
      email: e.partner_info?.email ?? null,
      mobile: e.partner_info?.phone ?? null,
      biz_no: e.partner_info?.biz_no ?? null,
      memo: "IDC맵에서 자동 생성",
      opening_balance: 0,
      active: true,
      price_grade: "A",
    })
    .select("id, name, kind, biz_no, active")
    .single();
  if (error) throw new Error(`거래처 만들기 실패 (${e.partner_name}): ${error.message}`);
  const { error: keyError } = await supabase.from("acct_partner_idcmap_keys").insert({ idcmap_key: e.partner_key, partner_id: data.id });
  if (keyError) throw new Error(`거래처 연결 실패 (${e.partner_name}): ${keyError.message}`);
  return data as PartnerRow;
}

/** 미리보기 [새로 만들기]: 아직 안 가져온 거래에서 그 key 를 찾아 새 거래처로 만들고 연결 */
export async function createPartnerForKey(idcmapKey: string) {
  const e = (await fetchPending()).find((x) => x.partner_key === idcmapKey);
  if (!e) throw new Error("가져올 거래에 이 거래처가 없어요. 새로고침해 주세요.");
  const supabase = await createAdminClient();
  const { data: existing } = await supabase.from("acct_partner_idcmap_keys").select("partner_id").eq("idcmap_key", idcmapKey).maybeSingle();
  if (existing) throw new Error("이미 연결된 거래처예요.");
  return createPartner(supabase, e);
}

/** 교환·반품 전표를 한 건(acct_returns)으로 묶기. 여러 번 불러도 결과가 같음. 돈(입금·출금)은 묶지 않음 */
async function linkReturn(supabase: Admin, e: IdcmapEvent, voucherId: number) {
  if (!e.refund_id || (e.kind !== "sale_return" && e.kind !== "purchase")) return;
  const find = await supabase.from("acct_returns").select("id").eq("idcmap_refund_id", e.refund_id).maybeSingle();
  if (find.error) throw new Error(`교환·반품 조회 실패: ${find.error.message}`);
  let id = find.data?.id as number | undefined;
  if (!id) {
    const m = e.meta ?? {};
    // 원래 매출 전표 (IDC맵 주문의 매출 기록)
    const { data: src } = e.order_id
      ? await supabase.from("acct_vouchers").select("id").like("legacy_key", `idcmap:sale:${e.order_id}%`).order("id", { ascending: false }).limit(1)
      : { data: null };
    const { data, error } = await supabase
      .from("acct_returns")
      .insert({
        idcmap_refund_id: e.refund_id,
        idcmap_order_no: e.order_no,
        source_voucher_id: src?.[0]?.id ?? null,
        type: m.type ?? "return",
        return_date: e.event_date,
        status: "done",
        reason: m.reason ?? null,
        shipping_payer: m.fee ? (m.payer ?? null) : null,
        shipping_fee: m.fee ?? 0,
        // 고객·매입처 부담은 전표 줄에 이미 들어 있음
        shipping_settled: Boolean(m.fee) && (m.payer === "customer" || m.payer === "supplier"),
        address: m.address ?? null,
        courier: m.carrier ?? null,
        tracking_no: m.tracking ?? null,
      })
      .select("id")
      .single();
    if (error) throw new Error(`교환·반품 묶기 실패 (${e.event_key}): ${error.message}`);
    id = data.id as number;
  }
  const { error } = await supabase.from("acct_vouchers").update({ return_id: id }).eq("id", voucherId);
  if (error) throw new Error(`교환·반품 연결 실패 (${e.event_key}): ${error.message}`);
}

/** 원래 매입 전표에 적힌 그 품목의 단가 (IDC맵에서 넘어온 뒤 장부에서 고쳤으면 고친 단가) */
async function originalCost(supabase: Admin, costRef: string, itemId: number | null): Promise<number | null> {
  const { data: v } = await supabase.from("acct_vouchers").select("id").eq("legacy_key", `idcmap:${costRef}`).maybeSingle();
  if (!v) return null;
  let q = supabase.from("acct_voucher_lines").select("unit_price").eq("voucher_id", v.id).gt("qty", 0);
  if (itemId != null) q = q.eq("item_id", itemId);
  const { data } = await q.order("line_no").limit(1);
  const price = Number(data?.[0]?.unit_price ?? 0);
  return price > 0 ? price : null;
}

type PartnerCtx = Awaited<ReturnType<typeof loadPartnerContext>>;

/** 가져오기용: 찾거나(①~③, 찾으면 연결표에 추가) 만들거나(⑤). 같은 이름 2곳 이상·비슷한 이름(④)이면 held */
async function ensurePartner(supabase: Admin, e: IdcmapEvent, ctx: PartnerCtx): Promise<{ id: number; created: boolean } | { held: string }> {
  const plan = planPartner(e, ctx.keyMap, ctx.partners);
  if (plan.action === "linked") return { id: plan.partnerId, created: false };
  if (plan.action === "ambiguous") {
    const names = plan.candidates.map((c) => c.name).join(", ");
    return { held: plan.reason === "same" ? `같은 이름 ${plan.candidates.length}곳` : `비슷한 거래처 있음: ${names}` };
  }
  if (plan.action === "link") {
    const { error } = await supabase.from("acct_partner_idcmap_keys").upsert({ idcmap_key: e.partner_key, partner_id: plan.partnerId }, { onConflict: "idcmap_key" });
    if (error) throw new Error(`거래처 연결 실패 (${e.partner_name}): ${error.message}`);
    ctx.keyMap.set(e.partner_key, plan.partnerId);
    return { id: plan.partnerId, created: false };
  }
  const p = await createPartner(supabase, e);
  ctx.keyMap.set(e.partner_key, p.id);
  ctx.partners.push(p);
  return { id: p.id, created: true };
}

/**
 * 가져오기: 안 가져온 거래를 전부 전표로. 하나씩 쓰고 바로 IDC맵에 '가져감' 표시 → 중간에 멈춰도 다음에 이어서
 */
export async function importPending(mode: "manual" | "auto") {
  const supabase = await createAdminClient();
  const result = { imported: 0, skipped: 0, partnersCreated: 0, itemsCreated: 0, held: 0, notes: [] as string[], error: null as string | null };
  try {
    const link = await loadLink();
    const events = await idcmapRpc<IdcmapEvent[]>(link, "pro_ledger_feed", {});
    const ctx = await loadPartnerContext(supabase);
    const notes = new Set<string>();
    // 00038 품목: 연결표 + 장비 정보 + 연결된 품목 매입가
    const itemCtx = await loadItemContext(supabase);
    const equipment = await loadEquipment(supabase, events.flatMap((e) => e.lines));
    await loadItemPrices(supabase, itemCtx, [...itemCtx.keyMap.values()]);
    const policies = await loadPolicies();
    const lastPurchase = await loadLastPurchasePrices(supabase, [...itemCtx.keyMap.values()]);

    for (const e of events) {
      const legacy = `idcmap:${e.event_key}`;
      const { data: existing } = await supabase.from("acct_vouchers").select("id").eq("legacy_key", legacy).maybeSingle();
      if (existing) {
        await linkReturn(supabase, e, Number(existing.id));
        await idcmapRpc(link, "pro_ledger_mark_imported", { p_rows: [{ id: e.id, voucher_id: existing.id }] });
        result.skipped++;
        continue;
      }
      const partner = await ensurePartner(supabase, e, ctx);
      if ("held" in partner) {
        // 같은 이름 여러 곳·비슷한 이름 있음: 추측하지 않고 건너뜀 ('가져감' 표시 안 함 → 다음 가져오기 때 다시 시도)
        result.held++;
        notes.add(`거래처 확인 필요: ${e.partner_name} (${partner.held})`);
        result.notes = [...notes];
        continue;
      }
      if (partner.created) result.partnersCreated++;

      let costMissing = false;
      const src = e.lines.length ? e.lines : [{ name: e.memo ?? "", qty: 1, unit_price: e.total, amount: e.total } as IdcmapLine];
      const lines = [];
      for (const [i, l] of src.entries()) {
        const item = await ensureItem(supabase, l, itemCtx, equipment, policies);
        if (item?.created) result.itemsCreated++;
        const qty = Number(l.qty) || 0;
        let unit = Number(l.unit_price) || 0;
        let amount = Number(l.amount) || 0;
        const refCost = l.cost_ref ? await originalCost(supabase, l.cost_ref, item?.id ?? null) : null;
        if (refCost != null) {
          unit = refCost;
          amount = Math.round(refCost * qty);
        } else if (l.cost_unknown) {
          // 매입 단가: 그 품목의 직전 매입 단가 → 품목 매입가 → 견적 프로그램 원가(예외 할인율 > 원가 입력값 > 브랜드 원가 할인율)
          //           → 없으면 0 + '원가 확인 필요'
          const last = item ? lastPurchase.get(item.id)?.price : null;
          const itemCost = item ? itemCtx.items.get(item.id)?.purchase_price : null;
          const eqCost = l.equipment_id ? equipmentCost(equipment.get(l.equipment_id), policies) : null;
          const c = last != null && last > 0 ? last : itemCost != null && itemCost > 0 ? itemCost : eqCost;
          if (c != null) {
            unit = Math.round(c);
            amount = Math.round(c) * qty;
          } else costMissing = true;
        }
        // 품목에 연결되면 적요는 옵션(색·사이즈)만, 아니면 지금처럼 이름 전체
        const description = item ? optionOf(l.name) : l.name || null;
        lines.push({ line_no: i + 1, item_id: item?.id ?? null, description, qty, unit_price: unit, amount: Math.round(amount), vat: 0 });
      }
      const kind = e.kind === "sale_return" ? "sale" : e.kind;
      const memo = [`IDC맵 ${e.order_no}`, e.memo, costMissing ? "원가 확인 필요" : null].filter(Boolean).join(" · ");

      const { data: vid, error } = await supabase.rpc("acct_save_voucher", {
        p: { id: null, voucher_date: e.event_date, kind, partner_id: partner.id, card_partner_id: null, memo, source_voucher_id: null, lines },
      });
      if (error) throw new Error(`전표 쓰기 실패 (${e.event_key}): ${error.message}`);
      const voucherId = Number(vid);
      const { error: keyError } = await supabase.from("acct_vouchers").update({ legacy_key: legacy }).eq("id", voucherId);
      if (keyError) throw new Error(`전표 표시 실패 (${e.event_key}): ${keyError.message}`);
      await linkReturn(supabase, e, voucherId);
      await idcmapRpc(link, "pro_ledger_mark_imported", { p_rows: [{ id: e.id, voucher_id: voucherId }] });
      result.imported++;
      // 같은 가져오기 안에서 뒤에 오는 매입도 방금 단가를 '직전 매입 단가'로
      if (kind === "purchase")
        for (const ln of lines) if (ln.item_id && ln.unit_price > 0) lastPurchase.set(ln.item_id, { price: ln.unit_price, date: e.event_date, voucherId });
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }
  await supabase.from("erp_idcmap_runs").insert({
    mode,
    imported: result.imported,
    skipped: result.skipped,
    partners_created: result.partnersCreated,
    items_created: result.itemsCreated,
    held: result.held,
    note: result.notes.join(" / ").slice(0, 1000) || null,
    error: result.error?.slice(0, 500) ?? null,
  });
  return result;
}

/** 최근 가져오기 기록 */
export async function recentRuns() {
  const supabase = await createAdminClient();
  const { data } = await supabase.from("erp_idcmap_runs").select("*").order("ran_at", { ascending: false }).limit(10);
  return (data ?? []) as {
    id: number;
    ran_at: string;
    mode: "manual" | "auto";
    imported: number;
    skipped: number;
    partners_created: number;
    items_created?: number;
    held?: number;
    note?: string | null;
    error: string | null;
  }[];
}

