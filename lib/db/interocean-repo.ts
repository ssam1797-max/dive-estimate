import "server-only";
import { INTEROCEAN_BRAND, type InteroceanItem } from "@/lib/crawler/interoceanCrawler";
import {
  markMissingSourceMallItemsSoldOut,
  upsertSourceMallItems,
  type SourceMall,
  type SourceMallUpsertResult,
} from "@/lib/db/source-mall-repo";

/**
 * 인터오션몰에서 수집한 걸(GULL) 상품 저장. 저장 규칙은 수입사 사이트 공통
 * (lib/db/source-mall-repo.ts)이고, 상품 번호는 interocean_item_id 에 둔다.
 */
const INTEROCEAN: SourceMall = { brand: INTEROCEAN_BRAND, idColumn: "interocean_item_id" };

export type InteroceanUpsertResult = SourceMallUpsertResult;

export function upsertInteroceanItems(
  catalogYear: number,
  items: InteroceanItem[]
): Promise<InteroceanUpsertResult> {
  return upsertSourceMallItems(INTEROCEAN, catalogYear, items);
}

export function markMissingInteroceanItemsSoldOut(
  catalogYear: number,
  seenItemIds: string[]
): Promise<number> {
  return markMissingSourceMallItemsSoldOut(INTEROCEAN, catalogYear, seenItemIds);
}
