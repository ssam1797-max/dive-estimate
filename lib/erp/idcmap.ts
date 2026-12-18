import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { planPartner, type PartnerPlan, type PartnerRow } from "@/lib/erp/idcmap-plan";
export { partnerNorm, planPartner, type PartnerPlan } from "@/lib/erp/idcmap-plan";

/**
 * IDC맵(idcmap.kr) 강사 주문 매입·매출 가져오기 (DB 00035 · IDC맵 0081 pro_ledger)
 *
 * IDC맵이 주문에서 생긴 거래를 한 줄씩 쌓아 두면(입금 확인 = 매출 + 입금, 발주 = 매입, 환불 = 반품 + 출금)
 * 여기서 가져와 전표를 쓴다. 매월 1일 자동(netlify/functions/idcmap-import-monthly.mts) + [IDC맵에서 가져오기] 버튼.
 * - 금액은 부가세 포함, 품목은 모두 면세 → 전표 줄 부가세 0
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
};

export type IdcmapEvent = {
  id: number;
  event_key: string;
  kind: "sale" | "receipt" | "purchase" | "sale_return" | "payment";
  event_date: string;
  order_no: string;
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
  sale_return: "반품(매출 −)",
  payment: "출금(환불)",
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
  return {
    events,
    linked: Object.fromEntries([...keyMap].map(([k, id]) => [k, byId.get(id)?.name ?? `#${id}`])),
    unlinked: list,
    /** 같은 이름이 2곳 이상이라 가져올 때 건너뛸 거래 수 */
    held: list.filter((u) => u.plan.action === "ambiguous").reduce((n, u) => n + u.events, 0),
    partners: partners.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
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

type PartnerCtx = Awaited<ReturnType<typeof loadPartnerContext>>;

/** 가져오기용: 찾거나(①~③, 찾으면 연결표에 추가) 만들거나(④). 같은 이름 2곳 이상이면 held */
async function ensurePartner(supabase: Admin, e: IdcmapEvent, ctx: PartnerCtx): Promise<{ id: number; created: boolean } | { held: number }> {
  const plan = planPartner(e, ctx.keyMap, ctx.partners);
  if (plan.action === "linked") return { id: plan.partnerId, created: false };
  if (plan.action === "ambiguous") return { held: plan.candidates.length };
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

/** 장비 원가 (여기 장비 마스터의 price_cost) */
async function equipmentCosts(supabase: Awaited<ReturnType<typeof createAdminClient>>, events: IdcmapEvent[]) {
  const ids = [...new Set(events.flatMap((e) => e.lines.filter((l) => l.cost_unknown && l.equipment_id).map((l) => l.equipment_id!)))];
  const map = new Map<string, number>();
  if (!ids.length) return map;
  const { data } = await supabase.from("equipment").select("id, price_cost").in("id", ids);
  for (const r of (data ?? []) as { id: string; price_cost: number | null }[]) if (r.price_cost != null && Number(r.price_cost) > 0) map.set(r.id, Number(r.price_cost));
  return map;
}

/**
 * 가져오기: 안 가져온 거래를 전부 전표로. 하나씩 쓰고 바로 IDC맵에 '가져감' 표시 → 중간에 멈춰도 다음에 이어서
 */
export async function importPending(mode: "manual" | "auto") {
  const supabase = await createAdminClient();
  const result = { imported: 0, skipped: 0, partnersCreated: 0, held: 0, notes: [] as string[], error: null as string | null };
  try {
    const link = await loadLink();
    const events = await idcmapRpc<IdcmapEvent[]>(link, "pro_ledger_feed", {});
    const ctx = await loadPartnerContext(supabase);
    const notes = new Set<string>();
    const costs = await equipmentCosts(supabase, events);

    for (const e of events) {
      const legacy = `idcmap:${e.event_key}`;
      const { data: existing } = await supabase.from("acct_vouchers").select("id").eq("legacy_key", legacy).maybeSingle();
      if (existing) {
        await idcmapRpc(link, "pro_ledger_mark_imported", { p_rows: [{ id: e.id, voucher_id: existing.id }] });
        result.skipped++;
        continue;
      }
      const partner = await ensurePartner(supabase, e, ctx);
      if ("held" in partner) {
        // 같은 이름 거래처가 여러 곳: 추측하지 않고 건너뜀 ('가져감' 표시 안 함 → 다음 가져오기 때 다시 시도)
        result.held++;
        notes.add(`거래처 확인 필요: ${e.partner_name} (같은 이름 ${partner.held}곳)`);
        result.notes = [...notes];
        continue;
      }
      if (partner.created) result.partnersCreated++;

      let costMissing = false;
      const lines = (e.lines.length ? e.lines : [{ name: e.memo ?? "", qty: 1, unit_price: e.total, amount: e.total }]).map((l, i) => {
        let unit = Number(l.unit_price) || 0;
        let amount = Number(l.amount) || 0;
        if (l.cost_unknown) {
          const c = l.equipment_id ? costs.get(l.equipment_id) : undefined;
          if (c != null) {
            unit = Math.round(c);
            amount = Math.round(c) * (Number(l.qty) || 0);
          } else costMissing = true;
        }
        return { line_no: i + 1, item_id: null, description: l.name || null, qty: Number(l.qty) || 0, unit_price: unit, amount: Math.round(amount), vat: 0 };
      });
      const kind = e.kind === "sale_return" ? "sale" : e.kind;
      const memo = [`IDC맵 ${e.order_no}`, e.memo, e.kind === "sale_return" ? "반품" : null, costMissing ? "원가 확인 필요" : null].filter(Boolean).join(" · ");

      const { data: vid, error } = await supabase.rpc("acct_save_voucher", {
        p: { id: null, voucher_date: e.event_date, kind, partner_id: partner.id, card_partner_id: null, memo, source_voucher_id: null, lines },
      });
      if (error) throw new Error(`전표 쓰기 실패 (${e.event_key}): ${error.message}`);
      const voucherId = Number(vid);
      const { error: keyError } = await supabase.from("acct_vouchers").update({ legacy_key: legacy }).eq("id", voucherId);
      if (keyError) throw new Error(`전표 표시 실패 (${e.event_key}): ${keyError.message}`);
      await idcmapRpc(link, "pro_ledger_mark_imported", { p_rows: [{ id: e.id, voucher_id: voucherId }] });
      result.imported++;
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }
  await supabase.from("erp_idcmap_runs").insert({
    mode,
    imported: result.imported,
    skipped: result.skipped,
    partners_created: result.partnersCreated,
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
    held?: number;
    note?: string | null;
    error: string | null;
  }[];
}

