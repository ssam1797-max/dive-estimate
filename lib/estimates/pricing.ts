/**
 * 가격 버전(소비자/강사/센터/원가) 계산 로직.
 * 브라우저(미리보기)와 서버(엑셀 다운로드) 양쪽에서 동일한 계산 결과를
 * 보장하기 위해 순수 함수로 분리했습니다. ("server-only" 를 import 하지 않음)
 */

export type PriceTier = "RETAIL" | "INSTRUCTOR" | "CENTER" | "COST";

export const PRICE_TIERS: PriceTier[] = ["RETAIL", "INSTRUCTOR", "CENTER", "COST"];

export const PRICE_TIER_LABELS: Record<PriceTier, string> = {
  RETAIL: "소비자가",
  INSTRUCTOR: "샵가",
  CENTER: "공급가",
  COST: "원가",
};

/**
 * 화면에 선택 가능한 등급 목록. 관리자 모드가 아니면 "원가"(COST)는 원가
 * 보안 정책상 아예 선택지에서 제외한다 — 등급 탭/체크박스 등 모든 등급
 * 선택 UI가 이 함수를 통해 옵션을 구성해야 한다.
 */
export function getAllowedPriceTiers(isAdmin: boolean): PriceTier[] {
  return isAdmin ? PRICE_TIERS : PRICE_TIERS.filter((tier) => tier !== "COST");
}

/**
 * 저장된 견적서를 비관리자가 열람/수정할 때 쓸 "표시 등급"을 정한다.
 * 저장 당시 등급이 원가(COST)였더라도 비관리자에게는 그대로 보여주지
 * 않고 소비자가(RETAIL)로 대체한다(단가 입력칸 등에 원가 숫자가 그대로
 * 노출되는 것을 막기 위함).
 */
export function resolveViewableTier(
  savedTier: PriceTier | null | undefined,
  isAdmin: boolean
): PriceTier {
  const tier = savedTier ?? "RETAIL";
  return !isAdmin && tier === "COST" ? "RETAIL" : tier;
}

/** discount_policies 1행에 해당하는 브랜드별 할인율 (%) */
export interface BrandDiscountRates {
  rate_retail: number;
  rate_instructor: number;
  rate_center: number;
  rate_cost: number;
  /** 사용자가 [브랜드 할인율 설정] 화면에서 직접 저장했으면 true. */
  is_custom: boolean;
}

/** 브랜드명 -> 할인율 맵 */
export type DiscountPolicyMap = Record<string, BrandDiscountRates>;

/**
 * discount_policies 행 목록(브랜드 + 별칭 + 등급별 할인율)을 DiscountPolicyMap
 * 으로 변환한다. 브라우저(장비 수정 다이얼로그의 실시간 할인 미리보기)와
 * 서버(discount-policy-repo.getDiscountPolicyMap) 양쪽에서 완전히 같은
 * 별칭 매핑 규칙을 쓰기 위해 순수 함수로 분리했다.
 */
export function buildDiscountPolicyMap(
  policies: {
    brand: string;
    aliases: string[];
    rate_retail: number;
    rate_instructor: number;
    rate_center: number;
    rate_cost: number;
    is_custom?: boolean;
  }[]
): DiscountPolicyMap {
  const map: DiscountPolicyMap = {};
  for (const p of policies) {
    const rates: BrandDiscountRates = {
      rate_retail: p.rate_retail,
      rate_instructor: p.rate_instructor,
      rate_center: p.rate_center,
      rate_cost: p.rate_cost,
      is_custom: p.is_custom ?? false,
    };
    map[p.brand] = rates;
    for (const alias of p.aliases) {
      const trimmed = alias.trim();
      if (trimmed) map[trimmed] = rates;
    }
  }
  return map;
}

function rateForTier(tier: PriceTier, rates: BrandDiscountRates | undefined): number {
  if (!rates) return 0;
  switch (tier) {
    case "RETAIL":
      return rates.rate_retail;
    case "INSTRUCTOR":
      return rates.rate_instructor;
    case "CENTER":
      return rates.rate_center;
    case "COST":
      return rates.rate_cost;
    default:
      return 0;
  }
}

/** 대소문자뿐 아니라 앞뒤/연속 공백 차이도 무시하고 비교하기 위한 키. */
function normalizeBrandKey(brand: string): string {
  return brand.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * discountPolicies[brand] 직접 조회는 대소문자/공백 차이에 취약하다 — 실제로
 * 할인율 정책은 "Scubapro"(영문, 브랜드 설정 화면에서 수동 입력)로 등록돼
 * 있는데, 장비 마스터의 brand 값은 크롤러가 그대로 가져온 "SCUBAPRO"(전체
 * 대문자)나 "마레스"(한글)라, 정확히 일치하는 키가 없어 항상 rate=0(정책 없음)
 * 으로 빠지는 게 실제 버그였다 — 가격 탭을 바꿔도 단가가 안 바뀐 이유.
 * 대소문자/앞뒤 공백을 무시하고 비교해서 이 불일치를 흡수한다.
 */
export function findDiscountRates(
  brand: string,
  discountPolicies: DiscountPolicyMap
): BrandDiscountRates | undefined {
  if (discountPolicies[brand]) return discountPolicies[brand];
  const target = normalizeBrandKey(brand);
  for (const key of Object.keys(discountPolicies)) {
    if (normalizeBrandKey(key) === target) return discountPolicies[key];
  }
  return undefined;
}

/**
 * 부동소수점 이진 표현 오차 보정 절사. 예: 109000 * (1 - 33/100) 의 수학적으로
 * 정확한 값은 73030(정수)이지만, 0.33 이 이진수로 정확히 표현되지 않아 JS에서
 * 73029.99999999999 로 계산될 수 있다 — 이걸 그냥 Math.floor 하면 정당하게 원
 * 단위여야 할 값에서 1원이 부당하게 깎여나간다. 실제 소수점(할인율 계산상 진짜
 * 남는 원 미만 잔돈)만 절사하고, 부동소수점 노이즈는 무시하도록 아주 작은
 * epsilon 을 더한 뒤 버림 처리한다.
 */
function floorWon(value: number): number {
  return Math.floor(value + 1e-6);
}

/**
 * 정가(listPrice = 소비자가격, price_retail)에 브랜드별 수동 할인율 정책
 * (discount_policies, [브랜드 할인율 설정] 화면에서 사용자가 직접 입력)을
 * 적용한 실제 단가를 계산합니다 — "소비자가격 기준 직격" 방식으로, 다른 티어를
 * 거쳐 누적 차감하지 않고 매번 price_retail 에서 곧바로 계산합니다:
 *   - 소비자가(RETAIL):   price_retail (할인 0%)
 *   - 강사가(INSTRUCTOR): price_retail * (1 - 브랜드 수동 강사할인율/100)
 *   - 센터가(CENTER):     price_retail * (1 - 브랜드 수동 센터할인율/100)
 *   - 원가(COST):         price_retail * (1 - 브랜드 수동 원가할인율/100)
 *
 * 해당 브랜드에 할인율 정책이 등록되어 있지 않으면 할인 없이 정가를 그대로
 * 사용합니다.
 *
 * listPrice 는 항상 number 여야 하지만, 크롤러/외부 데이터 소스를 거쳐 들어온
 * 값이 문자열로 새어 들어오는 경우를 대비해 Number() 로 한 번 더 강제 변환한다.
 *
 * overrideRate(품목별 예외 할인율, equipment.override_discount_rate)가
 * null/undefined 가 아니면, 브랜드 할인율 정책을 아예 조회하지 않고 이
 * 값을 4개 가격 등급 전부에 그대로 적용한다 — "예외 할인율이 있으면
 * 최우선, 없으면 브랜드 기본 할인율" 규칙이라 등급별로 다른 값을 두지
 * 않는다.
 *
 * realPrices(선택, 6번째 인자)는 퐁당닷컴 샵 계정 로그인으로 실제 수집한
 * 등급별 금액이다(equipment.price_instructor/price_center/price_cost).
 * overrideRate 가 없고 realPrices 에 해당 등급 값이 있으면, 브랜드 할인율
 * 추정 계산을 건너뛰고 그 실제 금액을 그대로 쓴다 — "수집된 품목만 실제
 * 값, 나머지는 기존 추정 방식 유지"라는 점진적 전환 규칙이다.
 *
 * 단, **공급가(CENTER) 등급만** 예외로, 그 브랜드가 [브랜드 할인율 설정]
 * 화면에서 사용자가 직접 저장한 수동(is_custom=true) 정책이면 실제 수집
 * 데이터보다 그 수동 할인율을 항상 우선한다 — 사용자가 직접 지정한
 * 공급가는 실측 샵가가 있어도 덮어쓰지 말아달라는 요청에 따른 규칙이다
 * (2026-10-25). 샵가(INSTRUCTOR)는 공급처가 실제로 부르는 가격 그 자체라
 * 이 예외를 적용하지 않는다 — 적용했더니 "공급가만 수동 지정했는데
 * 브랜드 설정에 비워둔(기본값 0%) 샵가 할인율까지 실측 데이터를 덮어써
 * 0%로 보이는" 부작용이 바로 발견돼(마레스 브랜드 사례) 범위를
 * CENTER로 좁혔다. 원가(COST)의 realPrices.cost 는 애초에 브랜드
 * 추정치가 아니라 품목마다 사용자가 직접 입력한 값(equipment.price_cost)
 * 이라 마찬가지로 이 예외 대상이 아니다(항상 실제 입력값이 우선).
 * 기존 호출부는 이 인자를 넘기지 않으면 지금까지와 완전히 동일하게
 * 동작한다(하위 호환). 우선순위:
 *   - CENTER·INSTRUCTOR: overrideRate > 브랜드 수동(is_custom) 할인율(0%가 아닐 때) > realPrices > 브랜드 할인율
 *     (2026-12-17 변경: 샵가도 수동 할인율 우선, 0%는 '비워 둠'으로 보고 수집값 사용)
 *   - 그 외 등급: overrideRate > realPrices > 브랜드 할인율(수동/자동 무관)
 *
 * 결과값은 소수점을 버리는 절사(floorWon)로 원단위까지 정리한다.
 */
export interface RealTierPrices {
  instructor?: number | null;
  center?: number | null;
  cost?: number | null;
}

function realPriceForTier(tier: PriceTier, realPrices: RealTierPrices | undefined): number | null {
  if (!realPrices) return null;
  switch (tier) {
    case "INSTRUCTOR":
      return realPrices.instructor ?? null;
    case "CENTER":
      return realPrices.center ?? null;
    case "COST":
      return realPrices.cost ?? null;
    default:
      return null;
  }
}

export function calculateEffectiveUnitPrice(
  listPrice: number,
  brand: string,
  tier: PriceTier,
  discountPolicies: DiscountPolicyMap,
  overrideRate?: number | null,
  realPrices?: RealTierPrices
): number {
  const numericListPrice = Number(listPrice);
  if (!Number.isFinite(numericListPrice)) return 0;

  // 음수 금액은 "할인 품목" 줄이다 — 깎아 주기로 한 금액 자체이므로 브랜드
  // 할인율을 곱하지 않고, 어느 가격 등급에서든 입력한 금액 그대로 쓴다.
  if (numericListPrice < 0) return Math.round(numericListPrice);

  const brandRates = findDiscountRates(brand, discountPolicies);
  // 2026-12-17 대표님 결정: 직접 저장(is_custom)한 브랜드는 샵가·공급가 둘 다 수집값보다 저장한 할인율이 먼저.
  // 단, 그 등급 할인율이 0%(비워 둠)면 수집값을 씀 — 0%로 덮어써 소비자가가 되는 일을 막음(마레스 사례)
  const brandCustomOverridesReal =
    (tier === "CENTER" || tier === "INSTRUCTOR") && brandRates?.is_custom === true && rateForTier(tier, brandRates) > 0;

  if (overrideRate == null && !brandCustomOverridesReal) {
    const real = realPriceForTier(tier, realPrices);
    if (real != null && Number.isFinite(Number(real))) {
      return Math.max(0, floorWon(Number(real)));
    }
  }

  const rate = overrideRate != null ? Number(overrideRate) : rateForTier(tier, brandRates);
  return Math.max(0, floorWon(numericListPrice * (1 - rate / 100)));
}

/**
 * 금액 입력 문자열을 부호 있는 정수(원)로 바꾼다. 콤마 등 숫자가 아닌 문자는
 * 무시하고, "-" 가 어디든 있으면 음수로 본다(빈 입력이나 "-" 만 있으면 0).
 */
export function parseSignedWon(raw: string): number {
  const digits = raw.replace(/[^0-9]/g, "");
  if (!digits) return 0;
  const value = Number(digits);
  return raw.includes("-") && value !== 0 ? -value : value;
}

/**
 * 입력 중인 금액 문자열을 콤마 표기로 정리한다. parseSignedWon 과 달리 "-" 만
 * 입력한 중간 상태를 그대로 남겨, 이어서 숫자를 칠 수 있게 한다.
 */
export function formatSignedWonDraft(raw: string): string {
  const sign = raw.includes("-") ? "-" : "";
  const digits = raw.replace(/[^0-9]/g, "");
  return digits ? `${sign}${Number(digits).toLocaleString("ko-KR")}` : sign;
}

/**
 * 부가세 포함가 정책: 견적서에 표시되는 단가/금액은 이미 부가세가 포함된
 * 최종 판매 금액이다 — 별도로 10%를 더 얹지 않고, 그 금액 안에서 부가세
 * 몫을 역산해서 보여준다(금액 ÷ 1.1 = 공급가액, 금액 - 공급가액 = 부가세,
 * 즉 금액 × 10/110 = 금액 ÷ 11).
 */
export function calculateInclusiveVat(amount: number): number {
  return Math.round(amount / 11);
}

/**
 * 소비자가격(listPrice) 대비 현재 단가(unitPrice)의 할인율(%)을 계산합니다.
 * 화면 표기용으로 소수점 첫째 자리까지 반올림합니다 (예: 15.5, 20).
 *
 * - listPrice 가 0 이하이거나 유효하지 않으면 비교 기준이 없으므로 0을 반환합니다.
 * - unitPrice 가 listPrice 이상(할인 없음/직접 인상 입력)이면 0을 반환합니다 — 이
 *   테이블의 "할인율" 표기는 소비자가격보다 싸질 때만 의미가 있습니다.
 */
export function calculateDiscountRate(listPrice: number, unitPrice: number): number {
  const numericListPrice = Number(listPrice);
  const numericUnitPrice = Number(unitPrice);
  if (!Number.isFinite(numericListPrice) || numericListPrice <= 0) return 0;
  if (!Number.isFinite(numericUnitPrice)) return 0;

  const rate = ((numericListPrice - numericUnitPrice) / numericListPrice) * 100;
  if (rate <= 0) return 0;

  return Math.round(rate * 10) / 10;
}

/** 할인율(%) 표시용 문자열 변환 — 정수면 "20", 아니면 "15.5" 형태로 소수점 첫째 자리까지. */
export function formatDiscountRate(rate: number): string {
  return Number.isInteger(rate) ? `${rate}` : rate.toFixed(1);
}

/**
 * 저장된 견적서 항목의 등급별 단가 스냅샷 중 원하는 등급의 값을 돌려준다.
 * 이 스냅샷 기능이 추가되기 전에 저장된 견적서(전부 null)는 저장 당시의
 * 단일 unitPrice 로 폴백한다 — 인쇄/수정/보관함/복제 화면이 전부 같은
 * 규칙을 따라야 등급 탭을 바꿔도 금액이 일관된다.
 */
export function tierPriceOfSnapshot(
  item: {
    unitPrice: number;
    priceRetail: number | null;
    priceInstructor: number | null;
    priceCenter: number | null;
    priceCost: number | null;
  },
  tier: PriceTier
): number {
  const snapshot: Record<PriceTier, number | null> = {
    RETAIL: item.priceRetail,
    INSTRUCTOR: item.priceInstructor,
    CENTER: item.priceCenter,
    COST: item.priceCost,
  };
  return snapshot[tier] ?? item.unitPrice;
}
