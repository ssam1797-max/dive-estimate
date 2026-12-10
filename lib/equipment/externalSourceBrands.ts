/**
 * 퐁당닷컴 대신 수입사 사이트에서 직접 수집하는 브랜드 목록.
 *
 *  - 걸(GULL): 퐁당에 재고가 자주 없다고 나오지만 수입사(㈜인터오션)에는
 *    재고가 있어서, 수입사 공식몰(인터오션몰)에서 가져온다
 *    (2026-12-10 요청, lib/crawler/interoceanCrawler.ts 참고).
 *  - 스트림트레일, 트라이온, 오션리프: 같은 수입사 몰에서 함께 가져온다
 *    (2026-12-10 요청).
 *  - 스쿠버프로(SCUBAPRO): 수입사(해성코어) 사이트 scubapro.co.kr 이 옵션별
 *    구매가능/품절을 보여줘서 퐁당보다 정확하다
 *    (2026-12-10 요청, lib/crawler/scubaproCrawler.ts 참고).
 *
 * 이 목록의 브랜드는
 *  - 퐁당 동기화가 저장하지 않고(app/api/equipment/import/pongdang),
 *  - 퐁당 동기화의 품절/재입고 반영에서도 빠진다
 *    (lib/db/equipment-repo.ts reconcileSoldOutStatus) — 퐁당에서 안 보인다고
 *    품절로 바꾸면 수입사 재고와 어긋난다.
 *
 * 브랜드는 DB에 저장되는 표준 표기(한글, normalizeBrand 결과)로 적는다.
 */
import { normalizeBrand } from "@/lib/equipment/normalizeBrand";
import { INTEROCEAN_SOURCES } from "@/lib/equipment/interoceanSources";

/** 인터오션몰에서 수집하는 브랜드(lib/equipment/interoceanSources.ts). */
export const INTEROCEAN_BRANDS: readonly string[] = INTEROCEAN_SOURCES.map((source) => source.brand);
export const SCUBAPRO_SITE_BRANDS: readonly string[] = ["스쿠버프로"];

/** 퐁당 대신 수입사 사이트에서 수집하는 브랜드 전체. */
export const EXTERNAL_SOURCE_BRANDS: readonly string[] = [...INTEROCEAN_BRANDS, ...SCUBAPRO_SITE_BRANDS];

const brandKey = (brand: string) => normalizeBrand(brand).toLowerCase();
const INTEROCEAN_BRAND_KEYS = new Set(INTEROCEAN_BRANDS.map(brandKey));
const EXTERNAL_SOURCE_BRAND_KEYS = new Set(EXTERNAL_SOURCE_BRANDS.map(brandKey));

/**
 * 품절/재고 안내에 붙일 출처 이름. 수입사 사이트에서 수집하는 브랜드(걸 등
 * 인터오션몰 브랜드, 스쿠버프로)는 "수입사", 나머지는 "퐁당" — 화면에 "수입사 품절"/"퐁당 품절"처럼 쓴다.
 */
export function stockSourceLabel(brand: string | null | undefined): "수입사" | "퐁당" {
  return isExternalSourceBrand(brand) ? "수입사" : "퐁당";
}

/** 퐁당 대신 인터오션몰에서 수집하는 브랜드면 true. */
export function isInteroceanBrand(brand: string | null | undefined): boolean {
  if (!brand) return false;
  return INTEROCEAN_BRAND_KEYS.has(brandKey(brand));
}

/** 퐁당 대신 수입사 사이트(인터오션몰, scubapro.co.kr)에서 수집하는 브랜드면 true. */
export function isExternalSourceBrand(brand: string | null | undefined): boolean {
  if (!brand) return false;
  return EXTERNAL_SOURCE_BRAND_KEYS.has(brandKey(brand));
}
