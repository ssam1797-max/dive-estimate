/**
 * ERP(경영박사 대체) 도메인 타입. Supabase 의 acct_* 테이블과 1:1 로 대응한다.
 * 잔액·재고·전표 합계 같은 파생 값은 저장하지 않고 lib/erp/compute.ts 에서 계산한다.
 */

export const VOUCHER_KINDS = [
  "sale",
  "purchase",
  "receipt",
  "payment",
  "card_receipt",
  "estimate",
] as const;
export type VoucherKind = (typeof VOUCHER_KINDS)[number];

export const VOUCHER_KIND_LABEL: Record<VoucherKind, string> = {
  sale: "매출",
  purchase: "매입",
  receipt: "입금",
  payment: "출금",
  card_receipt: "카드입금",
  estimate: "견적",
};

/** 품목 줄이 있는 전표(매출·매입·견적). 나머지는 금액 한 줄짜리. */
export const ITEMIZED_KINDS: VoucherKind[] = ["sale", "purchase", "estimate"];

export const PARTNER_KINDS = ["customer", "supplier", "consumer", "card", "other"] as const;
export type PartnerKind = (typeof PARTNER_KINDS)[number];

export const PARTNER_KIND_LABEL: Record<PartnerKind, string> = {
  customer: "매출처",
  supplier: "매입처",
  consumer: "소비자",
  card: "카드사",
  other: "기타",
};

/** 경영박사 ITEM.VAT 값 그대로: 0 과세(10%), 1 면세, 3 영세 */
export const VAT_TYPE_LABEL: Record<number, string> = { 0: "과세", 1: "면세", 3: "영세" };

export const PRICE_GRADES = ["A", "B", "C"] as const;
export type PriceGrade = (typeof PRICE_GRADES)[number];

export type Partner = {
  id: number;
  legacy_code: number | null;
  name: string;
  kind: PartnerKind;
  biz_no: string | null;
  rep_name: string | null;
  biz_type: string | null;
  biz_item: string | null;
  zip: string | null;
  address: string | null;
  tel: string | null;
  mobile: string | null;
  fax: string | null;
  email: string | null;
  contact: string | null;
  bank: string | null;
  bank_account: string | null;
  bank_holder: string | null;
  memo: string | null;
  opening_balance: number;
  active: boolean;
  /** 단가 등급 — 매출·견적에서 품목 판매가 A/B/C 중 무엇을 쓸지 */
  price_grade: PriceGrade;
};

export type ItemGroup = { id: number; legacy_code: number | null; name: string };

export type Item = {
  id: number;
  legacy_code: number | null;
  sku: string | null;
  group_id: number | null;
  name: string;
  spec: string | null;
  unit: string | null;
  purchase_price: number;
  /** 판매가 A(기본) */
  sale_price: number;
  /** 판매가 B — null 이면 A 가격 사용 */
  sale_price_b: number | null;
  /** 판매가 C — null 이면 A 가격 사용 */
  sale_price_c: number | null;
  vat_type: number;
  memo: string | null;
  active: boolean;
  track_stock: boolean;
  opening_stock: number;
  /** 소비가(권장소비자가) — 없으면 null */
  consumer_price: number | null;
  /** 적정재고 — 현재고가 이보다 적으면 부족재고 */
  min_stock: number | null;
  /** 별칭 — 다른 표기·영문명·제조사 제품번호·판매처 상품번호 (검색에만 씀) */
  aliases: string[];
};

export type Voucher = {
  id: number;
  voucher_date: string; // YYYY-MM-DD
  voucher_no: number;
  kind: VoucherKind;
  partner_id: number | null;
  card_partner_id: number | null;
  card_fee: number;
  memo: string | null;
  legacy_key: string | null;
  source_voucher_id: number | null;
  /** 실제로 입력(저장)한 시각 — 품목 '최근 사용' 순서에 씀 */
  created_at?: string | null;
  /** 교환·반품 때문에 만들어진 전표면 그 건의 id */
  return_id?: number | null;
};

export type VoucherLine = {
  id: number;
  voucher_id: number;
  line_no: number;
  item_id: number | null;
  description: string | null;
  qty: number;
  unit_price: number;
  amount: number;
  vat: number;
};

export type ReturnType_ = "return" | "exchange";
export type ReturnStatus = "open" | "received" | "done";
export type ShippingPayer = "customer" | "me" | "supplier";

/** 교환·반품 한 건. 만들어진 전표는 Voucher.return_id 로 연결된다 */
export type ReturnCase = {
  id: number;
  source_voucher_id: number | null;
  type: ReturnType_;
  return_date: string;
  status: ReturnStatus;
  reason: string | null;
  shipping_payer: ShippingPayer | null;
  shipping_fee: number;
  /** 택배비를 거래처 잔액에 넣었는지 */
  shipping_settled: boolean;
  address: string | null;
  courier: string | null;
  tracking_no: string | null;
  note: string | null;
  /** IDC맵에서 넘어온 건 (00041) — IDC맵에서만 고친다 */
  idcmap_refund_id?: string | null;
  idcmap_order_no?: string | null;
};

export type ErpData = {
  partners: Partner[];
  groups: ItemGroup[];
  items: Item[];
  vouchers: Voucher[];
  lines: VoucherLine[];
  returns: ReturnCase[];
};

/** 전표 저장 입력값(화면 → 서버). id 가 있으면 수정, 없으면 새로 만든다. */
export type VoucherInput = {
  id?: number;
  voucher_date: string;
  kind: VoucherKind;
  partner_id: number | null;
  card_partner_id: number | null;
  memo: string;
  source_voucher_id?: number | null;
  lines: {
    item_id: number | null;
    description: string;
    qty: number;
    unit_price: number;
    amount: number;
    vat: number;
  }[];
};

export type PartnerInput = Omit<Partner, "id" | "legacy_code"> & { id?: number };
export type ItemInput = Omit<Item, "id" | "legacy_code"> & { id?: number };
