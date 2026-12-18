/**
 * IDC맵 거래처 → 장부 거래처 찾기 규칙 (00037) — 서버·화면·시험 공용 (DB 접근 없음)
 */

export type PartnerRow = { id: number; name: string; kind: string; biz_no: string | null; active: boolean };

/** 거래처 이름 비교 규칙 — IDC맵(pro_partner_norm·partnerNorm)과 같음: 공백·(주)·㈜·주식회사 빼고 영문 소문자 */
export function partnerNorm(name: string) {
  return (name ?? "")
    .replace(/\(주\)|（주）|㈜|주식회사/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}
const bizDigits = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

export type PartnerPlan =
  | { action: "linked"; partnerId: number; partnerName: string }
  | { action: "link"; partnerId: number; partnerName: string; by: "biz_no" | "name" }
  | { action: "create" }
  | { action: "ambiguous"; candidates: { id: number; name: string }[] };

/**
 * IDC맵 거래처 → 장부 거래처 찾는 순서
 *   ① 연결표에 key 가 있으면 그 거래처
 *   ② info.biz_no 가 있고 사업자번호가 같은 사용 중 거래처가 1곳이면 그 거래처
 *   ③ 이름(partnerNorm)이 같은 사용 중 거래처가 정확히 1곳이면 그 거래처 (고객/공급처 구분 안 따짐)
 *      2곳 이상이면 추측하지 않음(ambiguous → 그 거래는 건너뜀)
 *   ④ 없으면 새로 만듦
 */
export function planPartner(
  e: { partner_key: string; partner_name: string; partner_info: { biz_no?: string } | null },
  keyMap: Map<string, number>,
  partners: PartnerRow[],
): PartnerPlan {
  const byId = new Map(partners.map((p) => [p.id, p]));
  const linked = keyMap.get(e.partner_key);
  if (linked != null) return { action: "linked", partnerId: linked, partnerName: byId.get(linked)?.name ?? `#${linked}` };
  const active = partners.filter((p) => p.active);
  const biz = bizDigits(e.partner_info?.biz_no);
  if (biz.length >= 10) {
    const same = active.filter((p) => bizDigits(p.biz_no) === biz);
    if (same.length === 1) return { action: "link", partnerId: same[0].id, partnerName: same[0].name, by: "biz_no" };
  }
  const n = partnerNorm(e.partner_name);
  if (n) {
    const same = active.filter((p) => partnerNorm(p.name) === n);
    if (same.length === 1) return { action: "link", partnerId: same[0].id, partnerName: same[0].name, by: "name" };
    if (same.length > 1) return { action: "ambiguous", candidates: same.map((p) => ({ id: p.id, name: p.name })) };
  }
  return { action: "create" };
}
