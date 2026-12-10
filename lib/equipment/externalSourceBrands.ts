/**
 * 퐁당닷컴 대신 다른 곳에서 수집하는 브랜드 목록.
 *
 * 걸(GULL)은 퐁당에 재고가 자주 없다고 나오지만 수입사(㈜인터오션)에는
 * 재고가 있어서, 수입사 공식몰(인터오션몰)에서 직접 가져온다
 * (2026-12-10 요청, lib/crawler/interoceanCrawler.ts 참고).
 *
 * 이 목록의 브랜드는
 *  - 퐁당 동기화가 저장하지 않고(app/api/equipment/import/pongdang),
 *  - 퐁당 동기화의 품절/재입고 반영에서도 빠진다
 *    (lib/db/equipment-repo.ts reconcileSoldOutStatus) — 퐁당에서 안 보인다고
 *    품절로 바꾸면 인터오션몰 재고와 어긋난다.
 *
 * 브랜드는 DB에 저장되는 표준 표기(한글, normalizeBrand 결과)로 적는다.
 */
import { normalizeBrand } from "@/lib/equipment/normalizeBrand";

export const INTEROCEAN_BRANDS: readonly string[] = ["걸"];

const INTEROCEAN_BRAND_KEYS = new Set(INTEROCEAN_BRANDS.map((b) => normalizeBrand(b).toLowerCase()));

/**
 * 품절/재고 안내에 붙일 출처 이름. 인터오션몰에서 수집하는 브랜드(걸)는
 * "수입사", 나머지는 "퐁당" — 화면에 "수입사 품절"/"퐁당 품절"처럼 쓴다.
 */
export function stockSourceLabel(brand: string | null | undefined): "수입사" | "퐁당" {
  return isInteroceanBrand(brand) ? "수입사" : "퐁당";
}

/** 퐁당 대신 인터오션몰에서 수집하는 브랜드면 true. */
export function isInteroceanBrand(brand: string | null | undefined): boolean {
  if (!brand) return false;
  return INTEROCEAN_BRAND_KEYS.has(normalizeBrand(brand).toLowerCase());
}
