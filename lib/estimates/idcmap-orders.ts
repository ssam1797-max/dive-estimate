import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { idcmapRpc, loadLink } from "@/lib/erp/idcmap";
import { getNextEstimateNumber } from "@/lib/db/estimate-repo";

/**
 * IDC맵(idcmap.kr) 강사 장비 주문 → 견적서 보관함 (DB 00036 · IDC맵 0091 pro_estimate_feed)
 *
 * - IDC맵 주문 1건(장비 줄만) = 견적서 1장. 상태 '승인됨'
 *   가격 등급 = 주문의 price_tier (IDC맵 0094, 2026-12-19 대표님 결정): 'shop' = 샵가(INSTRUCTOR, 일반 강사),
 *   'supply' 또는 없음(예전 주문) = 공급가(CENTER, 스텝강사·샵·리조트·코스디렉터)
 *   단가 = 강사가 주문할 때 낸 값(그 등급 가격 스냅샷). 나머지 등급 값·원가는 지금 장비 값으로 채움(관리자만 봄)
 * - 공급자 = 기본 공급자(idcmap_estimate_settings, 처음 값 씨유(SEAU)), 공급받는자 = 주문한 강사
 *   (profiles.idcmap_key 로 연결 — 처음이면 새로 만듦). 둘 다 수정 화면에서 바꿀 수 있음
 * - 받는사람(발주 배송지) = IDC맵 장비 택배 주소 → [발주 복사]에 그대로
 * - 품목 비고 = 강사가 적은 장비 비고 (IDC맵 0090)
 * - 같은 주문번호는 한 번만(estimates.idcmap_order_no). IDC맵에서 취소되면 견적서도 '취소됨'
 *   (그 밖의 상태·내용은 여기서 고친 대로 둠)
 * - 버튼(보관함 [IDC맵 주문 가져오기]) + 10분마다 자동(netlify/functions/idcmap-estimates-sync.mts)
 */

export type IdcmapOrderLine = {
  equipment_id: string | null;
  name: string;
  brand: string | null;
  color: string | null;
  size: string | null;
  qty: number;
  unit_price: number;
  price_retail: number | null;
  note: string | null;
};

export type IdcmapOrder = {
  order_no: string;
  status: "pending" | "paid" | "done" | "cancelled";
  created_at: string;
  order_date: string;
  buyer_key: string;
  buyer_name: string;
  buyer_info: { email?: string; phone?: string } | null;
  memo: string | null;
  /** IDC맵 0094: 'shop' = 샵가로 주문, 'supply' = 공급가로 주문 (예전 주문은 없음 → 공급가) */
  price_tier?: "shop" | "supply" | null;
  ship: { name: string | null; phone: string | null; address: string | null; memo: string | null } | null;
  lines: IdcmapOrderLine[] | null;
};

export type IdcmapEstimateResult = {
  created: { orderNo: string; estimateNumber: string }[];
  cancelled: string[];
  receiversCreated: number;
  error?: string;
};

type Admin = Awaited<ReturnType<typeof createAdminClient>>;

async function ensureReceiver(supabase: Admin, o: IdcmapOrder, cache: Map<string, string>) {
  const hit = cache.get(o.buyer_key);
  if (hit) return { id: hit, created: false };
  const { data: found, error: findError } = await supabase.from("profiles").select("id").eq("idcmap_key", o.buyer_key).maybeSingle();
  if (findError) throw new Error(`공급받는자 찾기 실패: ${findError.message}`);
  if (found) {
    cache.set(o.buyer_key, found.id as string);
    return { id: found.id as string, created: false };
  }
  const { data, error } = await supabase
    .from("profiles")
    .insert({
      type: "RECEIVER",
      name: o.buyer_name || "IDC맵 강사",
      contact: o.buyer_info?.phone ?? o.ship?.phone ?? null,
      email: o.buyer_info?.email ?? null,
      idcmap_key: o.buyer_key,
    })
    .select("id")
    .single();
  if (error) throw new Error(`공급받는자 만들기 실패 (${o.buyer_name}): ${error.message}`);
  cache.set(o.buyer_key, data.id as string);
  return { id: data.id as string, created: true };
}

async function createEstimateFor(supabase: Admin, o: IdcmapOrder, providerId: string, receiverId: string) {
  const lines = (o.lines ?? []).filter((l) => l.qty > 0);
  if (!lines.length) return null;

  // 지금 장비 마스터 (종류·공급가·원가). 지워진 장비는 연결 없이 이름만
  const ids = [...new Set(lines.map((l) => l.equipment_id).filter((v): v is string => Boolean(v)))];
  const master = new Map<string, { category: string; price_instructor: number | null; price_center: number | null; price_cost: number | null }>();
  if (ids.length) {
    const { data, error } = await supabase.from("equipment").select("id, category, price_instructor, price_center, price_cost").in("id", ids);
    if (error) throw new Error(`장비 조회 실패: ${error.message}`);
    for (const e of data ?? []) {
      master.set(e.id as string, {
        category: (e.category as string) ?? "",
        price_instructor: e.price_instructor == null ? null : Number(e.price_instructor),
        price_center: e.price_center == null ? null : Number(e.price_center),
        price_cost: e.price_cost == null ? null : Number(e.price_cost),
      });
    }
  }

  const tier = o.price_tier === "shop" ? "INSTRUCTOR" : "CENTER";
  const items = lines.map((l) => {
    const m = l.equipment_id ? master.get(l.equipment_id) : undefined;
    return {
      equipment_id: m ? l.equipment_id : null,
      item_name: l.name,
      item_brand: l.brand ?? "",
      item_category: m?.category ?? "",
      color: l.color ?? "",
      size: l.size ?? "",
      quantity: l.qty,
      unit_price: l.unit_price,
      item_remarks: l.note?.trim() || null,
      price_retail: l.price_retail,
      // 주문한 등급의 칸 = 주문 단가, 다른 등급 칸 = 지금 장비 값
      price_instructor: tier === "INSTRUCTOR" ? l.unit_price : (m?.price_instructor ?? null),
      price_center: tier === "CENTER" ? l.unit_price : (m?.price_center ?? null),
      price_cost: m?.price_cost ?? null,
    };
  });
  const remarks = [`IDC맵 강사 주문 ${o.order_no}`, o.memo?.trim() ? `요청사항: ${o.memo.trim()}` : null].filter(Boolean).join("\n");
  const date = o.order_date || new Date().toISOString().slice(0, 10);

  // 견적서 번호가 겹치면(같은 날 동시에 저장) 한 번 더
  let estimateId: string | null = null;
  let estimateNumber = "";
  for (let attempt = 0; attempt < 3 && !estimateId; attempt++) {
    estimateNumber = await getNextEstimateNumber(date);
    const { data, error } = await supabase.rpc("create_estimate_with_items", {
      p_estimate_number: estimateNumber,
      p_date: date,
      p_provider_id: providerId,
      p_receiver_id: receiverId,
      p_remarks: remarks,
      p_template_name: null,
      p_price_tier: tier,
      p_items: items,
    });
    if (!error) estimateId = data as string;
    else if (error.code !== "23505") throw new Error(`견적서 저장 실패 (${o.order_no}): ${error.message}`);
  }
  if (!estimateId) throw new Error(`견적서 번호를 정하지 못했어요 (${o.order_no})`);

  const { error: updateError } = await supabase
    .from("estimates")
    .update({
      status: "approved",
      idcmap_order_no: o.order_no,
      ship_to_name: o.ship?.name ?? null,
      ship_to_contact: o.ship?.phone ?? null,
      ship_to_address: o.ship?.address ?? null,
      ship_to_memo: o.ship?.memo ?? null,
    })
    .eq("id", estimateId);
  if (updateError) {
    // 같은 주문이 다른 실행에서 먼저 들어갔으면 방금 만든 것은 지움
    await supabase.from("estimates").delete().eq("id", estimateId);
    if (updateError.code === "23505") return null;
    throw new Error(`견적서 표시 실패 (${o.order_no}): ${updateError.message}`);
  }
  return estimateNumber;
}

/** IDC맵 장비 주문을 견적서로 가져오기 (새 주문은 만들고, 취소된 주문은 '취소됨'으로) */
export async function importIdcmapEstimates(mode: "manual" | "auto"): Promise<IdcmapEstimateResult> {
  const result: IdcmapEstimateResult = { created: [], cancelled: [], receiversCreated: 0 };
  const supabase = await createAdminClient();
  try {
    const link = await loadLink();
    const orders = (await idcmapRpc<IdcmapOrder[] | null>(link, "pro_estimate_feed", {})) ?? [];
    if (orders.length) {
      const { data: existing, error: exError } = await supabase
        .from("estimates")
        .select("id, idcmap_order_no, status")
        .in("idcmap_order_no", orders.map((o) => o.order_no));
      if (exError) throw new Error(`견적서 조회 실패: ${exError.message}`);
      const byNo = new Map((existing ?? []).map((e) => [e.idcmap_order_no as string, e as { id: string; status: string }]));

      const { data: settings } = await supabase.from("idcmap_estimate_settings").select("provider_id").eq("id", true).maybeSingle();
      const providerId = (settings?.provider_id as string | null) ?? null;

      const receivers = new Map<string, string>();
      for (const o of orders) {
        const saved = byNo.get(o.order_no);
        if (saved) {
          if (o.status === "cancelled" && saved.status !== "cancelled") {
            const { error } = await supabase.from("estimates").update({ status: "cancelled" }).eq("id", saved.id);
            if (error) throw new Error(`취소 반영 실패 (${o.order_no}): ${error.message}`);
            result.cancelled.push(o.order_no);
          }
          continue;
        }
        if (o.status === "cancelled") continue;
        if (!providerId) throw new Error("기본 공급자가 정해져 있지 않아요 (idcmap_estimate_settings)");
        const receiver = await ensureReceiver(supabase, o, receivers);
        if (receiver.created) result.receiversCreated++;
        const estimateNumber = await createEstimateFor(supabase, o, providerId, receiver.id);
        if (estimateNumber) result.created.push({ orderNo: o.order_no, estimateNumber });
      }
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
  }
  await supabase.from("idcmap_estimate_runs").insert({
    mode,
    created: result.created.length,
    cancelled: result.cancelled.length,
    error: result.error ?? null,
  });
  return result;
}
