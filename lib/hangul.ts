/**
 * 한글 초성(첫소리) 검색 유틸리티.
 * 검색어가 초성으로만 이루어져 있으면(예: "ㅅㅋㅍㄹ") 대상 문자열의 초성과
 * 비교하고, 그렇지 않으면 일반 부분 문자열 일치로 검색합니다.
 */

const CHOSUNG_LIST = [
  "ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ",
  "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ",
];

const HANGUL_BASE = 0xac00;
const HANGUL_END = 0xd7a3;
const CHOSUNG_UNIT = 588; // (종성 27 * 중성 21 + ... ) 한 초성이 차지하는 코드 범위 크기

/** 완성형 한글 문자열에서 초성만 추출합니다. 한글 음절이 아닌 문자는 그대로 둡니다. */
export function extractChosung(text: string): string {
  let result = "";
  for (const ch of text) {
    const code = ch.charCodeAt(0) - HANGUL_BASE;
    if (code >= 0 && code <= HANGUL_END - HANGUL_BASE) {
      result += CHOSUNG_LIST[Math.floor(code / CHOSUNG_UNIT)];
    } else {
      result += ch;
    }
  }
  return result;
}

const CHOSUNG_ONLY_REGEX = /^[ㄱ-ㅎ]+$/;

/**
 * 대소문자와 공백 차이를 완전히 무시하고 비교하기 위한 정규화.
 * "scubapro" / "SCUBAPRO" / "ScUbApRo" / "SCUBA PRO" 가 전부 같은 검색어로
 * 취급되도록 소문자화 + 문자열 내부의 모든 공백(연속 공백 포함)을 제거한다.
 */
function normalizeForSearch(text: string): string {
  return text.toLowerCase().replace(/\s+/g, "");
}

/** 한 단어가 대상과 맞는지: 초성이면 초성 비교, 아니면 대소문자·공백 무시 → 안 맞으면 소리 비슷한 표기까지 */
function matchesOne(label: string, word: string): boolean {
  if (CHOSUNG_ONLY_REGEX.test(word)) {
    return normalizeForSearch(extractChosung(label)).includes(normalizeForSearch(word));
  }
  if (normalizeForSearch(label).includes(normalizeForSearch(word))) return true;
  // 콰트로 ↔ 꽈뜨로 ↔ 쿼트로: 소리 키로 한 번 더 (한글이 들어간 2글자 이상 검색어만 — 너무 넓게 걸리지 않게)
  if (/[가-힣]/.test(word) && [...word.replace(/\s+/g, "")].length >= 2) {
    const k = soundKey(word);
    return k.length > 0 && soundKey(label).includes(k);
  }
  return false;
}

/**
 * 검색어가 초성으로만 이루어져 있으면 초성 일치, 아니면 대소문자·공백 무시 부분 문자열 일치.
 * 소리가 비슷한 한글 표기(콰트로/꽈뜨로/쿼트로)도 같은 것으로 보고,
 * 띄어 쓴 검색어는 단어마다 들어 있으면 맞는 것으로 본다(순서 무관 — "마레스 꽈뜨로").
 */
export function matchesKoreanSearch(label: string, query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;
  if (matchesOne(label, trimmed)) return true;
  const words = trimmed.split(/\s+/).filter(Boolean);
  return words.length > 1 && words.every((w) => matchesOne(label, w));
}

// ---------------------------------------------------------------- 소리 비슷한 표기 묶기
// 같은 물건이 판매처마다 콰트로 / 꽈뜨로 / 쿼트로 / 콰뜨로 처럼 다르게 적혀도 찾히도록
// 한글을 자모로 풀어 소리가 비슷한 글자를 같은 기호로 바꾼 "소리 키"를 만든다.
// (검색에만 쓰고, 이름 자체는 바꾸지 않는다. 영문↔한글 변환은 하지 않음 — 별칭으로 해결)

//            ㄱ   ㄲ   ㄴ   ㄷ   ㄸ   ㄹ   ㅁ   ㅂ   ㅃ   ㅅ   ㅆ   ㅇ  ㅈ   ㅉ   ㅊ   ㅋ   ㅌ   ㅍ   ㅎ
const CHO_KEY = ["k", "k", "n", "t", "t", "r", "m", "p", "p", "s", "s", "", "j", "j", "j", "k", "t", "p", "h"];
//            ㅏ    ㅐ    ㅑ     ㅒ     ㅓ     ㅔ    ㅕ     ㅖ     ㅗ    ㅘ     ㅙ     ㅚ     ㅛ     ㅜ    ㅝ     ㅞ     ㅟ     ㅠ     ㅡ     ㅢ    ㅣ
const JUNG_KEY = ["a", "e", "ya", "ye", "eo", "e", "yeo", "ye", "o", "wa", "we", "we", "yo", "u", "wa", "we", "wi", "yu", "eu", "i", "i"];
// 받침: 대표음으로 (ㄱ ㄴ ㄷ ㄹ ㅁ ㅂ ㅇ) — 대문자로 써서 다음 글자 첫소리와 구분
const JONG_KEY = [
  "", "K", "K", "K", "N", "N", "N", "T", "L", "K", "M", "L", "L", "L", "P", "L",
  "M", "P", "P", "T", "T", "G", "T", "T", "K", "T", "P", "T",
];

/** 소리 키: 소문자, 공백·기호 제거, "+" 는 "플러스", 한글은 비슷한 소리끼리 같은 기호로. */
export function soundKey(text: string): string {
  const src = text.toLowerCase().replace(/\+/g, "플러스");
  let out = "";
  for (const ch of src) {
    const code = ch.charCodeAt(0) - HANGUL_BASE;
    if (code >= 0 && code <= HANGUL_END - HANGUL_BASE) {
      const cho = Math.floor(code / CHOSUNG_UNIT);
      const jung = Math.floor((code % CHOSUNG_UNIT) / 28);
      const jong = code % 28;
      out += CHO_KEY[cho] + JUNG_KEY[jung] + JONG_KEY[jong];
    } else if (/[a-z0-9]/.test(ch)) {
      out += ch;
    }
    // 그 밖의 문자(공백·기호·자모 낱자)는 버린다
  }
  return out;
}

/** 소리 키끼리 비슷한 정도(0~1). 두 글자씩 묶은 조각이 얼마나 겹치는지(Dice). */
export function soundSimilarity(a: string, b: string): number {
  const ka = soundKey(a);
  const kb = soundKey(b);
  if (!ka || !kb) return 0;
  if (ka === kb) return 1;
  const grams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const ga = grams(ka);
  const gb = grams(kb);
  let both = 0;
  for (const [g, n] of ga) both += Math.min(n, gb.get(g) ?? 0);
  const total = Math.max(ka.length - 1, 0) + Math.max(kb.length - 1, 0);
  return total ? (2 * both) / total : 0;
}
