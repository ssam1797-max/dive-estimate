/**
 * "추가 할인 없음" 브랜드 목록.
 *
 * 우리 공급가(CENTER 등급)는 기본적으로 퐁당닷컴 샵가(INSTRUCTOR 등급)에서
 * 소비자가 대비 2%p를 더 할인해서 자동 계산한다
 * (lib/db/equipment-repo.ts computePriceCenter).
 *
 * 하지만 퐁당이 직접 수입하는 브랜드는 우리가 퐁당보다 더 싸게 공급할 수
 * 없으므로, 이 목록에 있는 브랜드는 추가 할인 없이 퐁당 샵가(= 퐁당과 동일한
 * 할인율)를 공급가로 그대로 쓴다.
 *
 * 브랜드를 추가할 때는 DB에 저장되는 표준 표기(한글, normalizeBrand 결과)로
 * 적는다. 영문 표기는 normalizeBrand 의 BRAND_ALIASES 에서 한글로 바뀌므로
 * 별도로 적지 않아도 된다.
 */
import { normalizeBrand } from "@/lib/equipment/normalizeBrand";

export const NO_EXTRA_DISCOUNT_BRANDS: readonly string[] = [
  // 퐁당닷컴 수입 브랜드 (2026-12-10 요청)
  "다이브원",
];

function toKey(brand: string): string {
  return normalizeBrand(brand).toLowerCase();
}

const NO_EXTRA_DISCOUNT_KEYS = new Set(NO_EXTRA_DISCOUNT_BRANDS.map(toKey));

/** 이 브랜드가 추가 할인 없이 퐁당 할인율을 그대로 따라야 하면 true. */
export function isNoExtraDiscountBrand(brand: string | null | undefined): boolean {
  if (!brand) return false;
  return NO_EXTRA_DISCOUNT_KEYS.has(toKey(brand));
}
