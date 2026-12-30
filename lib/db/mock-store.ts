import "server-only";
import type { OptionSoldOut } from "@/lib/equipment/optionStock";

// ── 타입 ─────────────────────────────────────────────────────────────────────

export interface MockEquipment {
  id: string;
  brand: string;
  category: string;
  name: string;
  price_retail: number;
  colors: string[];
  sizes: string[];
  catalog_year: number | null;
  /** 품목별 예외 할인율(%). 이 필드가 추가되기 전에 만들어진 시드 데이터를
   *  위해 optional로 두고, 읽는 쪽에서 `?? null` 로 방어한다. */
  override_discount_rate?: number | null;
  /** 사용자가 직접 등록/수정한 품목이면 true — 자동 동기화가 덮어쓰지 않는다.
   *  이 필드가 추가되기 전 시드 데이터를 위해 optional로 두고, 읽는 쪽에서
   *  `?? false` 로 방어한다. */
  is_custom?: boolean;
  /** 이 품목이 마지막으로 실제 견적서(템플릿 제외)에 저장된 시각. 검색 결과
   *  정렬(최근 사용 우선)에 쓰인다. 한 번도 사용된 적 없으면 null. */
  last_used_at?: string | null;
  /** 상품 썸네일 이미지 URL(외부 링크, 파일 자체는 저장하지 않음). 퐁당닷컴
   *  동기화 시 수집되며, 수동 등록 품목은 없을 수 있다. */
  image_url?: string | null;
  /** 보호(is_custom) 품목의 동기화 중 감지된 새 퐁당닷컴 가격. price_retail과
   *  다를 때만 채워지며, 확인 완료 처리(반영/유지)하면 다시 null로 돌아간다. */
  pending_review_price?: number | null;
  /** pending_review_price가 감지된 시각. */
  pending_review_detected_at?: string | null;
  /** 퐁당닷컴 동기화에서 더 이상 발견되지 않아 품절로 간주된 품목이면 true.
   *  삭제하지 않고 견적서 작성 화면의 선택 목록에서만 제외한다. */
  is_sold_out?: boolean;
  /** 상세페이지에서 옵션(색상/사이즈)을 마지막으로 확인(보완 시도)한 시각.
   *  null/undefined면 한 번도 확인된 적 없음 — 옵션 보완 작업이 이 값이
   *  가장 오래된 품목부터 확인한다(getOptionBackfillTargets). */
  option_checked_at?: string | null;
  /** 옵션별 품절 정보(lib/equipment/optionStock.ts). */
  option_sold_out?: OptionSoldOut;
  /** 퐁당닷컴 상품 번호(/goods/view?no=). */
  pongdang_goods_id?: string | null;
  /** 인터오션몰 상품 번호(/shop/item.php?it_id=). 걸(GULL)처럼 인터오션몰에서
   *  수집하는 브랜드만 채워진다(lib/crawler/interoceanCrawler.ts). */
  interocean_item_id?: string | null;
  /** scubapro.co.kr 상품 번호(/product/read.jsp?no=). 스쿠버프로만 채워진다
   *  (lib/crawler/scubaproCrawler.ts). */
  scubapro_product_no?: string | null;
  /** 퐁당닷컴 샵 계정 로그인으로 수집한 실제 샵가(INSTRUCTOR 등급). */
  price_instructor?: number | null;
  /** 공급가(CENTER 등급). price_center_overridden=false면 자동 계산값. */
  price_center?: number | null;
  /** 공급가를 관리자가 직접 고정했으면 true — 동기화가 재계산하지 않는다. */
  price_center_overridden?: boolean;
  /** 원가(COST 등급). 관리자가 직접 입력, 동기화가 절대 안 건드림. */
  price_cost?: number | null;
  /** 택배비 없음(수리·대여 등 보낼 물건이 없는 품목). */
  no_shipping?: boolean;
  created_at: string;
  updated_at: string;
}

/** "데이터 동기화 현황" 카드 / 실행 로그에 쓰이는 동기화 1회 실행 기록. */
export interface MockSyncRun {
  id: string;
  source: string;
  started_at: string;
  finished_at: string;
  status: "success" | "error";
  total_parsed: number;
  inserted_count: number;
  updated_count: number;
  protected_count: number;
  failed_count: number;
  distinct_brand_count: number;
  distinct_category_count: number;
  sold_out_count: number;
  restored_count: number;
  message: string | null;
  created_at: string;
}

export interface MockDiscountPolicy {
  id: string;
  brand: string;
  /** 같은 할인율 정책을 적용할 다른 표기(한글 브랜드명, 대소문자 변형 등). */
  aliases: string[];
  rate_retail: number;
  rate_instructor: number;
  rate_center: number;
  rate_cost: number;
  /** 사용자가 "브랜드 할인율 설정" 화면에서 직접 저장했으면 true — 퐁당닷컴
   *  동기화가 덮어쓰지 않는다. 이 필드가 추가되기 전 데이터를 위해
   *  optional로 두고, 읽는 쪽에서 `?? false` 로 방어한다. */
  is_custom?: boolean;
  created_at: string;
  updated_at: string;
}

export interface MockProfile {
  id: string;
  type: "PROVIDER" | "RECEIVER";
  name: string;
  contact: string | null;
  address: string | null;
  stamp_url: string | null;
  business_number?: string | null;
  representative?: string | null;
  business_type?: string | null;
  business_category?: string | null;
  email?: string | null;
  fax?: string | null;
}

export interface MockProfileAddress {
  id: string;
  profile_id: string;
  label: string | null;
  recipient_name: string;
  contact: string | null;
  address: string;
  memo: string | null;
  created_at: string;
  updated_at: string;
}

export interface MockEstimate {
  id: string;
  estimate_number: string;
  date: string;
  provider_id: string;
  receiver_id: string;
  total_amount: number;
  remarks: string | null;
  template_name: string | null;
  /** 저장 시점 선택되어 있던 가격 등급 ("RETAIL"|"INSTRUCTOR"|"CENTER"|"COST"). 템플릿은 null. */
  price_tier: string | null;
  /** "draft"|"sent"|"approved"|"ordered"|"cancelled". 템플릿 행에는 의미 없음. */
  status: string;
  /** 수정/삭제 보호 비밀번호 해시("salt:hash"). null이면 보호 없음(템플릿 포함). */
  edit_password_hash: string | null;
  /** 발주 배송지 스냅샷. 이 필드가 추가되기 전 데이터를 위해 optional, 읽는 쪽에서 `?? null`. */
  ship_to_name?: string | null;
  ship_to_contact?: string | null;
  ship_to_address?: string | null;
  ship_to_memo?: string | null;
  created_at: string;
  updated_at: string;
}

export interface MockEstimateItem {
  id: string;
  estimate_id: string;
  equipment_id: string | null;
  /** 항목 자체에 저장된 품명/브랜드/카테고리 (equipment 마스터 조인과 별개). */
  item_name: string | null;
  item_brand: string | null;
  item_category: string | null;
  color: string | null;
  size: string | null;
  quantity: number;
  unit_price: number;
  item_remarks: string | null;
  /** 저장 시점 4개 가격 등급 단가 스냅샷. */
  price_retail: number | null;
  price_instructor: number | null;
  price_center: number | null;
  price_cost: number | null;
  /** 견적서 내 표시 순서(0부터 시작) — 저장 시 배열 순서 그대로. */
  sort_order: number;
  created_at: string;
}

export interface MockBankAccountSettings {
  bankName: string;
  accountNumber: string;
  accountHolder: string;
}

export interface MockStore {
  equipment: MockEquipment[];
  discountPolicies: MockDiscountPolicy[];
  profiles: MockProfile[];
  profileAddresses: MockProfileAddress[];
  estimates: MockEstimate[];
  estimateItems: MockEstimateItem[];
  bankAccount: MockBankAccountSettings;
  syncRuns: MockSyncRun[];
}

// ── 시드 데이터 ───────────────────────────────────────────────────────────────

const NOW = new Date().toISOString();

// ── Seed 데이터 ID 상수 (유효한 UUID v4 형식) ────────────────────────────────
const EQ_ID_1 = "a1b2c3d4-e001-4000-8000-000000000010";
const EQ_ID_2 = "a1b2c3d4-e002-4000-8000-000000000020";
const EQ_ID_3 = "a1b2c3d4-e003-4000-8000-000000000030";
const EQ_ID_4 = "a1b2c3d4-e004-4000-8000-000000000040";
const EQ_ID_5 = "a1b2c3d4-e005-4000-8000-000000000050";
const DP_ID_1 = "a1b2c3d4-d001-4000-8000-000000000010";
const DP_ID_2 = "a1b2c3d4-d002-4000-8000-000000000020";
const DP_ID_3 = "a1b2c3d4-d003-4000-8000-000000000030";
const DP_ID_4 = "a1b2c3d4-d004-4000-8000-000000000040";
const PROVIDER_ID = "a1b2c3d4-0001-4000-8000-000000000001";
const RECEIVER_ID = "a1b2c3d4-0002-4000-8000-000000000002";

const SEED_EQUIPMENT: MockEquipment[] = [
  {
    id: EQ_ID_1,
    brand: "Scubapro",
    category: "BCD",
    name: "Hydros Pro",
    price_retail: 1280000,
    colors: ["블랙", "네이비", "화이트"],
    sizes: ["XS", "S", "M", "L", "XL"],
    catalog_year: 2026,
    created_at: NOW,
    updated_at: NOW,
  },
  {
    id: EQ_ID_2,
    brand: "Scubapro",
    category: "레귤레이터",
    name: "MK25 EVO / A700",
    price_retail: 1650000,
    colors: ["블랙"],
    sizes: [],
    catalog_year: 2026,
    created_at: NOW,
    updated_at: NOW,
  },
  {
    id: EQ_ID_3,
    brand: "Mares",
    category: "마스크",
    name: "X-Vision Ultra",
    price_retail: 95000,
    colors: ["블랙", "화이트", "블루"],
    sizes: [],
    catalog_year: 2026,
    created_at: NOW,
    updated_at: NOW,
  },
  {
    id: EQ_ID_4,
    brand: "Cressi",
    category: "핀",
    name: "Agua",
    price_retail: 89000,
    colors: ["블랙", "블루", "옐로우"],
    sizes: ["S", "M", "L", "XL"],
    catalog_year: 2026,
    created_at: NOW,
    updated_at: NOW,
  },
  {
    id: EQ_ID_5,
    brand: "Aqualung",
    category: "다이빙 컴퓨터",
    name: "i770R",
    price_retail: 1150000,
    colors: ["블랙", "실버"],
    sizes: [],
    catalog_year: 2026,
    created_at: NOW,
    updated_at: NOW,
  },
];

const SEED_DISCOUNT_POLICIES: MockDiscountPolicy[] = [
  {
    id: DP_ID_1,
    brand: "Scubapro",
    // 크롤러가 그대로 저장한 장비 마스터의 실제 brand 표기(대문자/한글)를 별칭으로 등록해서
    // 대소문자·언어가 달라도 같은 할인율 정책이 적용되게 한다.
    aliases: ["SCUBAPRO", "스쿠버프로"],
    rate_retail: 0,
    rate_instructor: 30,
    rate_center: 40,
    rate_cost: 55,
    created_at: NOW,
    updated_at: NOW,
  },
  {
    id: DP_ID_2,
    brand: "Mares",
    aliases: ["마레스"],
    rate_retail: 0,
    rate_instructor: 28,
    rate_center: 38,
    rate_cost: 50,
    created_at: NOW,
    updated_at: NOW,
  },
  {
    id: DP_ID_3,
    brand: "Cressi",
    aliases: ["크레씨"],
    rate_retail: 0,
    rate_instructor: 25,
    rate_center: 35,
    rate_cost: 48,
    created_at: NOW,
    updated_at: NOW,
  },
  {
    id: DP_ID_4,
    brand: "Aqualung",
    aliases: ["아쿠아렁"],
    rate_retail: 0,
    rate_instructor: 27,
    rate_center: 37,
    rate_cost: 52,
    created_at: NOW,
    updated_at: NOW,
  },
];

const SEED_PROFILES: MockProfile[] = [
  {
    id: PROVIDER_ID,
    type: "PROVIDER",
    name: "오션다이브 강남점",
    contact: "02-1234-5678",
    address: "서울시 강남구 테헤란로 123 해양빌딩 4층",
    stamp_url: null,
    business_number: "123-45-67890",
    representative: "이춘형",
    business_type: "도소매",
    business_category: "스포츠용품",
    email: "info@oceandive.co.kr",
  },
  {
    id: RECEIVER_ID,
    type: "RECEIVER",
    name: "강진소방서",
    contact: "061-430-0119",
    address: "전라남도 강진군 강진읍 탐진로 43",
    stamp_url: null,
  },
];

// ── 싱글턴 (globalThis 로 HMR 재사용 보장) ───────────────────────────────────

declare global {
  // eslint-disable-next-line no-var
  var __mockStore: MockStore | undefined;
}

function createStore(): MockStore {
  return {
    equipment: structuredClone(SEED_EQUIPMENT),
    discountPolicies: structuredClone(SEED_DISCOUNT_POLICIES),
    profiles: structuredClone(SEED_PROFILES),
    profileAddresses: [],
    estimates: [],
    estimateItems: [],
    bankAccount: { bankName: "", accountNumber: "", accountHolder: "" },
    syncRuns: [],
  };
}

if (!global.__mockStore) {
  global.__mockStore = createStore();
}
// 개발 서버 HMR 로 이전 형태의 스토어가 재사용될 때를 대비한 보강.
if (!global.__mockStore.profileAddresses) {
  global.__mockStore.profileAddresses = [];
}

export const mockStore: MockStore = global.__mockStore;
