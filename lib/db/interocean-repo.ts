import "server-only";
import type { InteroceanItem } from "@/lib/crawler/interoceanCrawler";
import type { InteroceanSource } from "@/lib/equipment/interoceanSources";
import {
  markMissingSourceMallItemsSoldOut,
  upsertSourceMallItems,
  type SourceMall,
  type SourceMallUpsertResult,
} from "@/lib/db/source-mall-repo";

/**
 * 인터오션몰에서 수집한 상품 저장(걸, 스트림트레일, 트라이온, 오션리프).
 * 저장 규칙은 수입사 사이트 공통(lib/db/source-mall-repo.ts)이고, 상품 번호는
 * interocean_item_id 에 둔다. 브랜드별로 따로 저장·품절 처리한다.
 */
function toSourceMall(source: InteroceanSource): SourceMall {
  return { brand: source.brand, idColumn: "interocean_item_id" };
}

export type InteroceanUpsertResult = SourceMallUpsertResult;

export function upsertInteroceanItems(
  source: InteroceanSource,
  catalogYear: number,
  items: InteroceanItem[]
): Promise<InteroceanUpsertResult> {
  return upsertSourceMallItems(toSourceMall(source), catalogYear, items);
}

export function markMissingInteroceanItemsSoldOut(
  source: InteroceanSource,
  catalogYear: number,
  seenItemIds: string[]
): Promise<number> {
  return markMissingSourceMallItemsSoldOut(toSourceMall(source), catalogYear, seenItemIds);
}
