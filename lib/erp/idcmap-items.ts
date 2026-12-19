import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { getDiscountPolicyMap } from "@/lib/db/discount-policy-repo";
import { calculateEffectiveUnitPrice, findDiscountRates, type DiscountPolicyMap } from "@/lib/estimates/pricing";

/**
 * IDC맵 장비·교재 → ERP 품목 연결 (DB 00038)
 *
 * - 장비 6,600여 개를 미리 넣지 않고, 처음 주문(가져오기)될 때 그 장비만 품목으로 만듦
 * - 연결표 acct_item_idcmap_keys: key = 'equipment:<장비 id>' · 'textbook:<교재 코드>' → acct_items.id
 * - 새 품목: 이름 '브랜드-종류(모델)' (기존 품목 방식, 예: 아토믹-레귤레이터(ST1)), 매입가 = 장비 원가, 판매가 = 강사가, 소비가 = 정가,
 *   면세, 재고 관리 켬, 그룹 = 스쿠버장비(교재는 교재)
 * - 색·사이즈는 품목을 나누지 않고 전표 줄 적요로
 * - 원가: 견적 프로그램과 같은 계산(equipmentCost) — 품목별 예외 할인율 > 장비 원가 입력값 > 브랜드 원가 할인율
 */

type Admin = Awaited<ReturnType<typeof createAdminClient>>;

export type ItemLine = { name: string; kind?: string; code?: string | null; equipment_id?: string | null };
export type EquipmentRow = {
  id: string;
  brand: string | null;
  category: string | null;
  name: string;
  price_cost: number | null;
  price_retail: number | null;
  price_instructor: number | null;
  override_discount_rate: number | null;
};

/**
 * 장비 원가 — 견적 프로그램 '원가' 등급과 같은 계산 (lib/estimates/pricing.ts calculateEffectiveUnitPrice, COST)
 *   품목별 예외 할인율 > 장비에 직접 입력한 원가(price_cost) > 브랜드 할인율 설정의 원가 할인율
 *   원가를 정한 적이 없으면(예외·입력값 없고 브랜드 원가 할인율이 0%이며 직접 저장 안 함) null = '원가 확인 필요'
 */
export function equipmentCost(eq: EquipmentRow | undefined, policies: DiscountPolicyMap): number | null {
  if (!eq) return null;
  const retail = Number(eq.price_retail ?? 0);
  const rates = findDiscountRates(eq.brand ?? "", policies);
  const known =
    eq.override_discount_rate != null ||
    (eq.price_cost != null && Number(eq.price_cost) > 0) ||
    (rates != null && (Number(rates.rate_cost) > 0 || rates.is_custom === true));
  if (!known || !(retail > 0 || eq.price_cost != null)) return null;
  const cost = calculateEffectiveUnitPrice(retail, eq.brand ?? "", "COST", policies, eq.override_discount_rate, { cost: eq.price_cost });
  return cost > 0 ? cost : null;
}

/** 브랜드 할인율 설정 (견적 프로그램과 같은 표) */
export async function loadPolicies(): Promise<DiscountPolicyMap> {
  return getDiscountPolicyMap();
}
type ItemRow = { id: number; name: string; purchase_price: number | null };

/** 품목 연결 key (없으면 품목 연결 안 함: 입금·배송비 줄 등) */
export function itemKey(l: ItemLine) {
  if (l.equipment_id) return `equipment:${l.equipment_id}`;
  if (l.kind === "textbook" && l.code) return `textbook:${l.code}`;
  return null;
}

/** IDC맵 줄 이름 끝의 옵션 '(빨강)' · '(블랙/M)' → 적요 ('기본'은 뺌) */
export function optionOf(lineName: string) {
  const m = /\(([^()]*)\)\s*$/.exec(lineName ?? "");
  const opt = m?.[1]?.trim();
  return opt && opt !== "기본" ? opt : null;
}

/** 새 품목 이름: '브랜드-종류(모델)' — 모델 이름 앞의 브랜드 중복은 뺌 (마이플렉스 30”저압호스 → 30”저압호스) */
export function itemNameFor(eq: Pick<EquipmentRow, "brand" | "category" | "name">) {
  const brand = (eq.brand ?? "").trim();
  let model = (eq.name ?? "").trim();
  if (brand && model.startsWith(brand + " ")) model = model.slice(brand.length + 1).trim();
  const head = [brand, (eq.category ?? "").trim()].filter(Boolean).join("-");
  return (head ? `${head}(${model})` : model).slice(0, 120);
}

/** 교재 새 품목 이름: 줄 이름에서 옵션 괄호를 뺀 것 */
export function textbookItemName(lineName: string) {
  return (lineName ?? "").replace(/\s*\([^()]*\)\s*$/, "").trim().slice(0, 120) || "PADI 교재";
}

export async function loadItemContext(supabase: Admin) {
  const [{ data: keys, error }, { data: groups }] = await Promise.all([
    supabase.from("acct_item_idcmap_keys").select("idcmap_key, item_id, created_at"),
    supabase.from("acct_item_groups").select("id, name"),
  ]);
  if (error) throw new Error(`품목 연결표 조회 실패 (DB 00038 확인): ${error.message}`);
  const keyRows = (keys ?? []) as { idcmap_key: string; item_id: number; created_at: string }[];
  const group = (name: string) => (groups ?? []).find((g) => g.name === name)?.id ?? null;
  return {
    keyRows,
    keyMap: new Map(keyRows.map((k) => [k.idcmap_key, Number(k.item_id)])),
    equipmentGroup: group("스쿠버장비") as number | null,
    textbookGroup: group("교재") as number | null,
    items: new Map<number, ItemRow>(),
    consumerFilled: new Set<number>(),
  };
}
export type ItemContext = Awaited<ReturnType<typeof loadItemContext>>;

/** 이번 거래에 나온 장비 정보 (장비 마스터) */
export async function loadEquipment(supabase: Admin, lines: ItemLine[]) {
  const ids = [...new Set(lines.map((l) => l.equipment_id).filter((x): x is string => !!x))];
  const map = new Map<string, EquipmentRow>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await supabase
      .from("equipment")
      .select("id, brand, category, name, price_cost, price_retail, price_instructor, override_discount_rate")
      .in("id", ids.slice(i, i + 200));
    for (const r of (data ?? []) as EquipmentRow[])
      map.set(r.id, {
        ...r,
        price_cost: r.price_cost == null ? null : Number(r.price_cost),
        price_retail: r.price_retail == null ? null : Number(r.price_retail),
        price_instructor: r.price_instructor == null ? null : Number(r.price_instructor),
        override_discount_rate: r.override_discount_rate == null ? null : Number(r.override_discount_rate),
      });
  }
  return map;
}

/** 연결된 품목들의 매입가 (장비 원가가 없을 때 매입 단가로) */
export async function loadItemPrices(supabase: Admin, ctx: ItemContext, ids: number[]) {
  const need = [...new Set(ids)].filter((id) => !ctx.items.has(id));
  if (!need.length) return;
  const { data } = await supabase.from("acct_items").select("id, name, purchase_price").in("id", need);
  for (const r of (data ?? []) as ItemRow[]) ctx.items.set(r.id, { ...r, purchase_price: r.purchase_price == null ? null : Number(r.purchase_price) });
}

/** 줄의 품목 찾기·만들기 (연결표에 있으면 그것, 없으면 새 품목 + 연결) */
export async function ensureItem(supabase: Admin, l: ItemLine, ctx: ItemContext, equipment: Map<string, EquipmentRow>, policies: DiscountPolicyMap) {
  const key = itemKey(l);
  if (!key) return null;
  const hit = ctx.keyMap.get(key);
  if (hit != null) {
    // 연결된 기존 품목에 소비자가가 비어 있으면 장비 정가로 채움 (한 번만)
    const eqHit = l.equipment_id ? equipment.get(l.equipment_id) : undefined;
    if (eqHit?.price_retail && !ctx.consumerFilled.has(hit)) {
      ctx.consumerFilled.add(hit);
      await supabase.from("acct_items").update({ consumer_price: eqHit.price_retail }).eq("id", hit).is("consumer_price", null);
    }
    return { id: hit, created: false };
  }

  const eq = l.equipment_id ? equipment.get(l.equipment_id) : undefined;
  const row = eq
    ? {
        name: itemNameFor(eq),
        group_id: ctx.equipmentGroup,
        purchase_price: equipmentCost(eq, policies) ?? 0,
        sale_price: eq.price_instructor ?? 0,
        consumer_price: eq.price_retail ?? null,
        // 장비 모델명(예: 꽈뜨로 플러스)을 별칭으로 — 품목 검색에서 바로 찾히게
        aliases: eq.name?.trim() ? [eq.name.trim()] : [],
      }
    : {
        name: textbookItemName(l.name),
        group_id: l.kind === "textbook" ? ctx.textbookGroup : null,
        purchase_price: 0,
        sale_price: 0,
        consumer_price: null,
        aliases: [] as string[],
      };
  const { data, error } = await supabase
    .from("acct_items")
    .insert({
      ...row,
      unit: "EA",
      vat_type: 1, // 면세
      track_stock: true,
      opening_stock: 0,
      active: true,
      memo: `IDC맵에서 자동 생성 (${key})`,
    })
    .select("id, name, purchase_price")
    .single();
  if (error) throw new Error(`품목 만들기 실패 (${row.name}): ${error.message}`);
  const { error: keyError } = await supabase.from("acct_item_idcmap_keys").insert({ idcmap_key: key, item_id: data.id });
  if (keyError) throw new Error(`품목 연결 실패 (${row.name}): ${keyError.message}`);
  ctx.keyMap.set(key, Number(data.id));
  ctx.items.set(Number(data.id), { id: Number(data.id), name: data.name, purchase_price: Number(data.purchase_price ?? 0) });
  return { id: Number(data.id), created: true };
}

/** 품목 연결 (itemId = null 이면 연결 해제) — 이미 쓴 전표는 그대로 */
export async function linkItem(idcmapKey: string, itemId: number | null) {
  const supabase = await createAdminClient();
  if (!itemId) {
    const { error } = await supabase.from("acct_item_idcmap_keys").delete().eq("idcmap_key", idcmapKey);
    if (error) throw new Error(`연결 해제 실패: ${error.message}`);
    return;
  }
  const { error } = await supabase.from("acct_item_idcmap_keys").upsert({ idcmap_key: idcmapKey, item_id: itemId }, { onConflict: "idcmap_key" });
  if (error) throw new Error(`품목 연결 실패: ${error.message}`);
  // 장비에 연결하면, 품목 소비자가가 비어 있을 때 장비 정가로 채움
  const eqId = /^equipment:([0-9a-f-]{36})$/.exec(idcmapKey)?.[1];
  if (eqId) {
    const { data: eq } = await supabase.from("equipment").select("name, price_retail").eq("id", eqId).maybeSingle();
    const retail = Number(eq?.price_retail ?? 0);
    if (retail > 0) await supabase.from("acct_items").update({ consumer_price: retail }).eq("id", itemId).is("consumer_price", null);
    // 이름이 다른 기존 품목에 연결하면 장비 이름을 별칭으로 붙여 둔다 (예: 품목 "오리발 콰트로" ← 장비 "꽈뜨로 플러스")
    const eqName = String(eq?.name ?? "").trim();
    if (eqName) {
      const { data: item } = await supabase.from("acct_items").select("name, aliases").eq("id", itemId).maybeSingle();
      const have = [item?.name ?? "", ...((item?.aliases as string[] | null) ?? [])].map((t) => t.toLowerCase().replace(/\s+/g, ""));
      const k = eqName.toLowerCase().replace(/\s+/g, "");
      if (item && !have.some((h) => h.includes(k))) {
        await supabase.from("acct_items").update({ aliases: [...((item.aliases as string[] | null) ?? []), eqName] }).eq("id", itemId);
      }
    }
  }
}

/** 견적 프로그램 장비 목록에서 찾기 (품목 화면 '장비 목록에서 소비자가 찾기') — 단어마다 브랜드·이름에 들어 있는 것 */
export async function searchEquipment(q: string) {
  const words = q
    .replace(/[,()%*\\]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean)
    .slice(0, 5);
  if (!words.length) return [];
  const supabase = await createAdminClient();
  let query = supabase.from("equipment").select("id, brand, category, name, price_retail").order("brand").limit(20);
  for (const w of words) query = query.or(`brand.ilike.%${w}%,name.ilike.%${w}%`);
  const { data, error } = await query;
  if (error) throw new Error(`장비 찾기 실패: ${error.message}`);
  return ((data ?? []) as { id: string; brand: string | null; category: string | null; name: string; price_retail: number | null }[]).map((r) => ({
    id: r.id,
    label: [r.brand, r.name].filter(Boolean).join(" "),
    category: r.category,
    price_retail: r.price_retail == null ? null : Number(r.price_retail),
  }));
}

/**
 * 품목별 직전 매입 단가 (가장 최근 매입 전표 줄, 단가 > 0)
 * 매입 단가 순서: 직전 매입 단가 → 품목 매입가 → 견적 프로그램 원가 (대표님 결정 2026-12-19)
 */
export async function loadLastPurchasePrices(supabase: Admin, itemIds: number[]) {
  const map = new Map<number, { price: number; date: string; voucherId: number }>();
  const ids = [...new Set(itemIds)];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from("acct_voucher_lines")
      .select("item_id, unit_price, voucher:acct_vouchers!inner(id, kind, voucher_date)")
      .in("item_id", ids.slice(i, i + 200))
      .eq("voucher.kind", "purchase")
      .gt("unit_price", 0);
    if (error) throw new Error(`직전 매입가 조회 실패: ${error.message}`);
    for (const r of (data ?? []) as unknown as { item_id: number; unit_price: number; voucher: { id: number; voucher_date: string } }[]) {
      const prev = map.get(Number(r.item_id));
      const cur = { price: Number(r.unit_price), date: r.voucher.voucher_date, voucherId: Number(r.voucher.id) };
      if (!prev || cur.date > prev.date || (cur.date === prev.date && cur.voucherId > prev.voucherId)) map.set(Number(r.item_id), cur);
    }
  }
  return map;
}
