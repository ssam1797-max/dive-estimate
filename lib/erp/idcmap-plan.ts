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

/** 비슷한 이름 비교용: partnerNorm + 괄호·기호와 끝의 호칭(강사님·대표·CD …) 빼기 */
function similarCore(name: string) {
  const n = partnerNorm(name).replace(/[()（）[\]*·.,&_-]/g, "");
  const core = n.replace(/(강사님|강사|대표님|대표|선생님|트레이너|cd|님)$/u, "");
  return core.length >= 2 ? core : n;
}

/** short 가 long 의 어느 부분과 가장 비슷한지 → 고쳐야 하는 자모 수 (앞뒤에 더 붙은 '지점' 등은 세지 않음) */
function partialDistance(short: string, long: string) {
  let prev = new Array<number>(long.length + 1).fill(0);
  for (let i = 1; i <= short.length; i++) {
    const cur = [i];
    for (let j = 1; j <= long.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (short[i - 1] === long[j - 1] ? 0 : 1));
    prev = cur;
  }
  return Math.min(...prev);
}

/**
 * 두 이름이 얼마나 비슷한지 (0 = 다름, 1 = 호칭·기호만 다름)
 *   - 한쪽 이름이 다른 쪽에 그대로 들어 있음 (3자 이상): 서울다이브 ↔ 서울다이브아카데미
 *   - 자모로 풀어 80% 이상 같음 (5자 이상): 이수인터네셔널 ↔ 이수인터내셔널 지점
 *   사람 이름(2~4자)은 한 글자만 달라도 다른 사람이라 오타 비교를 하지 않음
 */
export function partnerSimilarity(a: string, b: string): number {
  const [s, l] = [similarCore(a), similarCore(b)].sort((x, y) => x.length - y.length);
  if (!s) return 0;
  if (s === l) return 1;
  if (s.length >= 3 && l.includes(s)) return 0.95;
  if (s.length < 5) return 0;
  const js = s.normalize("NFD");
  const score = 1 - partialDistance(js, l.normalize("NFD")) / js.length;
  return score >= 0.8 ? Math.min(score, 0.94) : 0;
}

/** 이름이 비슷한 사용 중 거래처 (비슷한 순, 최대 5곳). 카드사·통장 같은 거래처는 뺌 */
export function similarPartners(name: string, partners: PartnerRow[]) {
  return partners
    .filter((p) => p.active && p.kind !== "card" && p.kind !== "other")
    .map((p) => ({ id: p.id, name: p.name, score: partnerSimilarity(name, p.name) }))
    .filter((p) => p.score > 0)
    .sort((x, y) => y.score - x.score || x.name.localeCompare(y.name, "ko"))
    .slice(0, 5)
    .map(({ id, name: n }) => ({ id, name: n }));
}

export type PartnerPlan =
  | { action: "linked"; partnerId: number; partnerName: string }
  | { action: "link"; partnerId: number; partnerName: string; by: "biz_no" | "name" }
  | { action: "create" }
  /** 사람이 골라야 함 (고르기 전까지 안 가져옴): same = 같은 이름 여러 곳, similar = 비슷한 이름이 있음 */
  | { action: "ambiguous"; reason: "same" | "similar"; candidates: { id: number; name: string }[] };

/**
 * IDC맵 거래처 → 장부 거래처 찾는 순서
 *   ① 연결표에 key 가 있으면 그 거래처
 *   ② info.biz_no 가 있고 사업자번호가 같은 사용 중 거래처가 1곳이면 그 거래처
 *   ③ 이름(partnerNorm)이 같은 사용 중 거래처가 정확히 1곳이면 그 거래처 (고객/공급처 구분 안 따짐)
 *      2곳 이상이면 추측하지 않음(ambiguous → 그 거래는 건너뜀)
 *   ④ 이름이 비슷한 거래처가 있으면 추측하지 않음(ambiguous → 고르거나 [새로 만들기] 할 때까지 건너뜀)
 *   ⑤ 없으면 새로 만듦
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
    if (same.length > 1) return { action: "ambiguous", reason: "same", candidates: same.map((p) => ({ id: p.id, name: p.name })) };
    const similar = similarPartners(e.partner_name, partners);
    if (similar.length) return { action: "ambiguous", reason: "similar", candidates: similar };
  }
  return { action: "create" };
}
