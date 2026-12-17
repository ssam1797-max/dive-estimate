import "server-only";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * IDC맵(idcmap.kr) 강사 주문 매입·매출 가져오기 (DB 00035 · IDC맵 0081 pro_ledger)
 *
 * IDC맵이 주문에서 생긴 거래를 한 줄씩 쌓아 두면(입금 확인 = 매출 + 입금, 발주 = 매입, 환불 = 반품 + 출금)
 * 여기서 가져와 전표를 쓴다. 매월 1일 자동(netlify/functions/idcmap-import-monthly.mts) + [IDC맵에서 가져오기] 버튼.
 * - 금액은 부가세 포함, 품목은 모두 면세 → 전표 줄 부가세 0
 * - 반품(sale_return)은 '매출' 전표에 음수 줄로 (반품 배송비는 + 줄)
 * - 장비 매입 원가는 IDC맵에 없어서, 여기 장비 원가(equipment.price_cost)로 채움. 그것도 없으면 0 + 메모 '원가 확인 필요'
 * - 전표 legacy_key = 'idcmap:<기록 이름>' → 두 번 들어가지 않음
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
  partner_info: { email?: string; phone?: string };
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

type PartnerRow = { id: number; name: string; kind: string; idcmap_key: string | null; active: boolean };

/** 가져오기 미리보기: 거래 목록 + 아직 연결 안 된 거래처(이름이 같은 기존 거래처가 있으면 추천) */
export async function previewImport() {
  const events = await fetchPending();
  const supabase = await createAdminClient();
  const { data: partners, error } = await supabase.from("acct_partners").select("id, name, kind, idcmap_key, active").order("name");
  if (error) throw new Error(`거래처 조회 실패: ${error.message}`);
  const all = (partners ?? []) as PartnerRow[];
  const byKey = new Map(all.filter((p) => p.idcmap_key).map((p) => [p.idcmap_key!, p]));
  const seen = new Map<string, { key: string; name: string; type: IdcmapEvent["partner_type"]; suggested: number | null }>();
  for (const e of events) {
    if (byKey.has(e.partner_key) || seen.has(e.partner_key)) continue;
    const same = all.find((p) => p.active && p.name.replace(/\s/g, "") === e.partner_name.replace(/\s/g, ""));
    seen.set(e.partner_key, { key: e.partner_key, name: e.partner_name, type: e.partner_type, suggested: same?.id ?? null });
  }
  return {
    events,
    linked: Object.fromEntries([...byKey].map(([k, p]) => [k, p.name])),
    unlinked: [...seen.values()],
    partners: all.filter((p) => p.active && !p.idcmap_key).map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
  };
}

/** 기존 거래처에 IDC맵 거래처 연결 (partnerId = null 이면 연결 해제) */
export async function linkPartner(idcmapKey: string, partnerId: number | null) {
  const supabase = await createAdminClient();
  await supabase.from("acct_partners").update({ idcmap_key: null }).eq("idcmap_key", idcmapKey);
  if (partnerId) {
    const { error } = await supabase.from("acct_partners").update({ idcmap_key: idcmapKey }).eq("id", partnerId);
    if (error) throw new Error(`거래처 연결 실패: ${error.message}`);
  }
}

async function ensurePartner(supabase: Awaited<ReturnType<typeof createAdminClient>>, e: IdcmapEvent, cache: Map<string, number>) {
  const hit = cache.get(e.partner_key);
  if (hit) return { id: hit, created: false };
  const { data: found } = await supabase.from("acct_partners").select("id").eq("idcmap_key", e.partner_key).maybeSingle();
  if (found) {
    cache.set(e.partner_key, found.id as number);
    return { id: found.id as number, created: false };
  }
  const { data, error } = await supabase
    .from("acct_partners")
    .insert({
      name: e.partner_name,
      kind: e.partner_type === "instructor" ? "customer" : "supplier",
      email: e.partner_info?.email ?? null,
      mobile: e.partner_info?.phone ?? null,
      memo: e.partner_type === "instructor" ? "IDC맵 강사 회원 (자동 생성)" : "IDC맵 발주 공급처 (자동 생성)",
      idcmap_key: e.partner_key,
      opening_balance: 0,
      active: true,
      price_grade: "A",
    })
    .select("id")
    .single();
  if (error) throw new Error(`거래처 만들기 실패 (${e.partner_name}): ${error.message}`);
  cache.set(e.partner_key, data.id as number);
  return { id: data.id as number, created: true };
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
  const result = { imported: 0, skipped: 0, partnersCreated: 0, error: null as string | null };
  try {
    const link = await loadLink();
    const events = await idcmapRpc<IdcmapEvent[]>(link, "pro_ledger_feed", {});
    const partnerCache = new Map<string, number>();
    const costs = await equipmentCosts(supabase, events);

    for (const e of events) {
      const legacy = `idcmap:${e.event_key}`;
      const { data: existing } = await supabase.from("acct_vouchers").select("id").eq("legacy_key", legacy).maybeSingle();
      if (existing) {
        await idcmapRpc(link, "pro_ledger_mark_imported", { p_rows: [{ id: e.id, voucher_id: existing.id }] });
        result.skipped++;
        continue;
      }
      const partner = await ensurePartner(supabase, e, partnerCache);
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
    error: result.error?.slice(0, 500) ?? null,
  });
  return result;
}

/** 최근 가져오기 기록 */
export async function recentRuns() {
  const supabase = await createAdminClient();
  const { data } = await supabase.from("erp_idcmap_runs").select("*").order("ran_at", { ascending: false }).limit(10);
  return (data ?? []) as { id: number; ran_at: string; mode: "manual" | "auto"; imported: number; skipped: number; partners_created: number; error: string | null }[];
}

