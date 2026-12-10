import "server-only";
import { isMockMode } from "@/lib/db/is-mock";
import { mockStore } from "@/lib/db/mock-store";
import { fetchAllPages } from "@/lib/db/paginate";
import { INTEROCEAN_BRAND, type InteroceanItem } from "@/lib/crawler/interoceanCrawler";
import type { EquipmentImportItemResult } from "@/lib/equipment/types";
import type { OptionSoldOut } from "@/lib/equipment/optionStock";

/**
 * 인터오션몰에서 수집한 걸(GULL) 상품을 equipment 테이블에 저장한다.
 *
 * 퐁당 동기화(upsertEquipmentMultiBrand)와 다른 점:
 *  - 같은 상품은 이름이 아니라 인터오션몰 상품 번호(interocean_item_id)로
 *    먼저 찾는다. 처음 한 번은 번호가 없으니 이름으로 찾는다.
 *  - 옵션(색상/사이즈)과 옵션별 품절은 사이트 값을 그대로 덮어쓴다 —
 *    인터오션몰은 옵션별 재고수량을 공개하므로 따로 "옵션 보완" 작업이 없다.
 *  - 샵가/공급가는 수집하지 않는다(카카오 로그인은 자동화할 수 없음).
 *    price_instructor/price_center 를 비워 두면 견적 계산이 "브랜드 할인율
 *    설정"의 걸 할인율을 쓴다(lib/estimates/pricing.ts). 관리자가 고정한
 *    공급가(price_center_overridden)와 원가(price_cost)는 건드리지 않는다.
 *  - 보호 품목(is_custom)은 가격·이름·옵션을 바꾸지 않고, 가격이 다르면 "가격
 *    확인 필요"로만 남긴다. 다만 재고(품절 여부)는 사용자가 정하는 값이
 *    아니라서 보호 품목도 갱신한다.
 */

interface ExistingRow {
  id: string;
  name: string;
  is_custom: boolean;
  price_retail: number;
  pending_review_price: number | null;
  price_center_overridden: boolean;
  interocean_item_id: string | null;
}

export interface InteroceanUpsertResult {
  insertedCount: number;
  updatedCount: number;
  protectedCount: number;
  failedCount: number;
  items: EquipmentImportItemResult[];
}

/** 같은 이름이 이미 다른 인터오션몰 상품에 쓰이고 있으면(사이트에 같은 이름이 2번 올라온 경우) 번호를 붙여 구분한다. */
function resolveName(item: InteroceanItem, byName: Map<string, ExistingRow>): string {
  const taken = byName.get(item.name);
  if (!taken || !taken.interocean_item_id || taken.interocean_item_id === item.itemId) {
    return item.name;
  }
  return `${item.name} (${item.itemId})`;
}

export async function upsertInteroceanItems(
  catalogYear: number,
  items: InteroceanItem[]
): Promise<InteroceanUpsertResult> {
  const result: InteroceanUpsertResult = {
    insertedCount: 0,
    updatedCount: 0,
    protectedCount: 0,
    failedCount: 0,
    items: [],
  };
  if (items.length === 0) return result;

  const now = new Date().toISOString();

  if (isMockMode()) {
    for (const item of items) {
      const existing =
        mockStore.equipment.find(
          (e) => e.catalog_year === catalogYear && e.interocean_item_id === item.itemId
        ) ??
        mockStore.equipment.find(
          (e) =>
            e.catalog_year === catalogYear && e.brand === INTEROCEAN_BRAND && e.name === item.name
        );
      if (existing?.is_custom) {
        existing.is_sold_out = item.is_sold_out;
        existing.option_sold_out = item.option_sold_out;
        existing.interocean_item_id = item.itemId;
        if (item.price_retail !== existing.price_retail) {
          existing.pending_review_price = item.price_retail;
          existing.pending_review_detected_at = now;
        }
        result.protectedCount += 1;
        result.items.push({
          brand: INTEROCEAN_BRAND,
          name: existing.name,
          category: existing.category,
          status: "protected",
          id: existing.id,
          oldPrice: existing.price_retail,
          newPrice: item.price_retail,
        });
      } else if (existing) {
        Object.assign(existing, {
          category: item.category,
          name: item.name,
          price_retail: item.price_retail,
          colors: item.colors,
          sizes: item.sizes,
          option_sold_out: item.option_sold_out,
          option_checked_at: now,
          is_sold_out: item.is_sold_out,
          image_url: item.image_url ?? existing.image_url ?? null,
          interocean_item_id: item.itemId,
          pongdang_goods_id: null,
          price_instructor: null,
          price_center: existing.price_center_overridden ? existing.price_center : null,
          updated_at: now,
        });
        result.updatedCount += 1;
        result.items.push({ brand: INTEROCEAN_BRAND, name: item.name, category: item.category, status: "updated" });
      } else {
        mockStore.equipment.push({
          id: crypto.randomUUID(),
          brand: INTEROCEAN_BRAND,
          catalog_year: catalogYear,
          category: item.category,
          name: item.name,
          price_retail: item.price_retail,
          colors: item.colors,
          sizes: item.sizes,
          option_sold_out: item.option_sold_out,
          option_checked_at: now,
          is_sold_out: item.is_sold_out,
          image_url: item.image_url,
          interocean_item_id: item.itemId,
          price_instructor: null,
          price_center: null,
          price_center_overridden: false,
          price_cost: null,
          created_at: now,
          updated_at: now,
        });
        result.insertedCount += 1;
        result.items.push({ brand: INTEROCEAN_BRAND, name: item.name, category: item.category, status: "inserted" });
      }
    }
    return result;
  }

  const { createAdminClient } = await import("@/lib/supabase/server");
  const supabase = await createAdminClient();

  const rows = await fetchAllPages<Record<string, unknown>>((from, to) =>
    supabase
      .from("equipment")
      .select(
        "id, name, is_custom, price_retail, pending_review_price, price_center_overridden, interocean_item_id",
        { count: "exact" }
      )
      .eq("catalog_year", catalogYear)
      .eq("brand", INTEROCEAN_BRAND)
      .order("id", { ascending: true })
      .range(from, to)
  );
  const existingRows: ExistingRow[] = rows.map((r) => ({
    id: r.id as string,
    name: r.name as string,
    is_custom: Boolean(r.is_custom),
    price_retail: Number(r.price_retail),
    pending_review_price: r.pending_review_price == null ? null : Number(r.pending_review_price),
    price_center_overridden: Boolean(r.price_center_overridden),
    interocean_item_id: (r.interocean_item_id as string | null) ?? null,
  }));
  const byItemId = new Map(
    existingRows.filter((r) => r.interocean_item_id).map((r) => [r.interocean_item_id as string, r])
  );
  const byName = new Map(existingRows.map((r) => [r.name, r]));

  for (const item of items) {
    try {
      const name = resolveName(item, byName);
      const existing = byItemId.get(item.itemId) ?? (byName.get(name)?.interocean_item_id ? undefined : byName.get(name));
      const stockFields: { is_sold_out: boolean; option_sold_out: OptionSoldOut } = {
        is_sold_out: item.is_sold_out,
        option_sold_out: item.option_sold_out,
      };

      if (existing?.is_custom) {
        const priceChanged = item.price_retail !== existing.price_retail;
        const { error } = await supabase
          .from("equipment")
          .update({
            ...stockFields,
            interocean_item_id: item.itemId,
            ...(priceChanged
              ? { pending_review_price: item.price_retail, pending_review_detected_at: now }
              : existing.pending_review_price != null
                ? { pending_review_price: null, pending_review_detected_at: null }
                : {}),
          })
          .eq("id", existing.id);
        if (error) throw error;
        result.protectedCount += 1;
        result.items.push({
          brand: INTEROCEAN_BRAND,
          name: existing.name,
          category: item.category,
          status: "protected",
          id: existing.id,
          oldPrice: existing.price_retail,
          newPrice: item.price_retail,
        });
        continue;
      }

      const fields = {
        brand: INTEROCEAN_BRAND,
        catalog_year: catalogYear,
        category: item.category,
        name,
        price_retail: item.price_retail,
        colors: item.colors,
        sizes: item.sizes,
        ...stockFields,
        option_checked_at: now,
        // 이번에 썸네일을 못 찾았으면 기존 이미지를 지우지 않도록 아예 보내지 않는다.
        ...(item.image_url ? { image_url: item.image_url } : {}),
        interocean_item_id: item.itemId,
        pongdang_goods_id: null,
        price_instructor: null,
      };

      if (existing) {
        const { error } = await supabase
          .from("equipment")
          .update({
            ...fields,
            ...(existing.price_center_overridden ? {} : { price_center: null }),
            updated_at: now,
          })
          .eq("id", existing.id);
        if (error) throw error;
        result.updatedCount += 1;
        result.items.push({ brand: INTEROCEAN_BRAND, name, category: item.category, status: "updated" });
      } else {
        const { data, error } = await supabase.from("equipment").insert(fields).select("id").single();
        if (error) throw error;
        const inserted: ExistingRow = {
          id: data.id as string,
          name,
          is_custom: false,
          price_retail: item.price_retail,
          pending_review_price: null,
          price_center_overridden: false,
          interocean_item_id: item.itemId,
        };
        byItemId.set(item.itemId, inserted);
        byName.set(name, inserted);
        result.insertedCount += 1;
        result.items.push({ brand: INTEROCEAN_BRAND, name, category: item.category, status: "inserted" });
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "object" && error && "message" in error
            ? String((error as { message: unknown }).message)
            : "저장 실패";
      result.failedCount += 1;
      result.items.push({
        brand: INTEROCEAN_BRAND,
        name: item.name,
        category: item.category,
        status: "failed",
        message,
      });
    }
  }

  return result;
}

/**
 * 인터오션몰 전체 수집이 끝까지 성공한 뒤 1번 호출한다. 이번에 보이지 않은
 * 인터오션몰 상품(사이트에서 내려감)을 품절로 표시한다. 보인 상품의 품절
 * 여부는 upsertInteroceanItems 가 이미 재고수량 기준으로 저장했다.
 */
export async function markMissingInteroceanItemsSoldOut(
  catalogYear: number,
  seenItemIds: string[]
): Promise<number> {
  const seen = new Set(seenItemIds);

  if (isMockMode()) {
    let count = 0;
    for (const row of mockStore.equipment) {
      if (
        row.catalog_year === catalogYear &&
        row.interocean_item_id &&
        !seen.has(row.interocean_item_id) &&
        !row.is_sold_out
      ) {
        row.is_sold_out = true;
        count += 1;
      }
    }
    return count;
  }

  const { createAdminClient } = await import("@/lib/supabase/server");
  const supabase = await createAdminClient();
  const rows = await fetchAllPages<{ id: string; interocean_item_id: string }>((from, to) =>
    supabase
      .from("equipment")
      .select("id, interocean_item_id", { count: "exact" })
      .eq("catalog_year", catalogYear)
      .eq("is_sold_out", false)
      .not("interocean_item_id", "is", null)
      .order("id", { ascending: true })
      .range(from, to)
  );
  const ids = rows.filter((r) => !seen.has(r.interocean_item_id)).map((r) => r.id);
  if (ids.length === 0) return 0;

  const { error } = await supabase.from("equipment").update({ is_sold_out: true }).in("id", ids);
  if (error) throw new Error(`품절 반영 실패: ${error.message}`);
  return ids.length;
}
