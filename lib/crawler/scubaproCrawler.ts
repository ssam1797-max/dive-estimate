import "server-only";
import axios from "axios";
import * as cheerio from "cheerio";
import { buildOptions } from "@/lib/crawler/interoceanCrawler";
import type { SourceMallItem } from "@/lib/db/source-mall-repo";

/**
 * scubapro.co.kr(스쿠버프로 수입사 해성코어의 제품안내 사이트) 크롤러.
 *
 * 퐁당닷컴보다 옵션 이름이 깨끗하고 옵션별 구매가능/품절이 정확해서
 * 스쿠버프로는 여기서 가져온다(lib/equipment/externalSourceBrands.ts).
 * 로그인 없이 공개된 정보만 쓴다 — 재고 "수량"은 공개되지 않고
 * 구매가능/품절만 나온다. 샵가/공급가는 "브랜드 할인율 설정"의 스쿠버프로
 * 할인율로 계산한다.
 *
 * 실측한 마크업(2026-12-10, JSP):
 *  - 카테고리: /product/index.jsp 의 메뉴 링크 `index.jsp?sdepth1=호흡기&sdepth2=1단계`.
 *    "기타 브랜드"(JJ-CCR, 다이브프로, 스파이더코 등 다른 브랜드)는 수집하지 않는다.
 *  - 목록: POST /product/indexJquery.jsp {reqPageNo, sdepth1, sdepth2, stype, sval},
 *    페이지당 20개. 상품 1개 = `<li onclick="location.href='read.jsp?...&no=28'">`
 *      · 이름: `.txt_part p`, 가격: `.price strong`("가격문의"면 숫자 없음)
 *      · 썸네일: `.img_part img[src]`
 *  - 상세: /product/read.jsp?no=N
 *      · 이름 `.prd_name`, 가격 `.pric strong`("2,114,000", "44,500~", "상품별 가격확인")
 *      · 옵션 `.pro_btn select option`(첫 항목 "재고확인"은 안내 문구).
 *        텍스트는 "25-768-400 | L | 품절", "12-770-060 딘 +32,000 | 구매가능",
 *        "210cm | 156,000 | 구매가능"처럼 [품번 | 옵션 (가격)] | 상태 형식이다.
 *        모든 상품에 최소 1개의 옵션(품번만 있는 것 포함)이 있다.
 *  - robots.txt 는 /product/ 를 막지 않는다.
 */

const BASE_URL = "https://www.scubapro.co.kr";
const USER_AGENT =
  "Mozilla/5.0 (compatible; DiveEstimateCatalogSync/1.0; +internal equipment price sync)";
const REQUEST_TIMEOUT_MS = 20000;
/** 상세 페이지를 동시에 몇 개까지 받을지(실측 응답이 빨라 4개면 충분). */
const DETAIL_CONCURRENCY = 4;
/** 동시 요청 묶음 사이 쉬는 시간(사이트 부담 줄이기). */
const BATCH_DELAY_MS = 200;
/** 목록 1페이지 상품 수(사이트 고정값). */
export const SCUBAPRO_PAGE_SIZE = 20;
/** 한 카테고리 안 페이지네이션 안전장치(실측 최대 41개 = 3페이지). */
const MAX_PAGES_PER_SECTION = 20;

export const SCUBAPRO_BRAND = "스쿠버프로";

/** 수집하지 않는 최상위 메뉴. */
const EXCLUDED_DEPTH1 = new Set(["기타 브랜드"]);

/** 메뉴를 못 읽었을 때 쓰는 카테고리 목록(2026-12-10 실측). */
const FALLBACK_SECTIONS: ScubaproSection[] = [
  ["NEW", "NEW"],
  ["호흡기", "세트시스템"],
  ["호흡기", "1단계"],
  ["호흡기", "2단계"],
  ["호흡기", "옥토퍼스"],
  ["부력조절기", "자켓형"],
  ["부력조절기", "백플레이트형"],
  ["부력조절기", "테크니컬"],
  ["컴퓨터", "컴퓨터"],
  ["컴퓨터", "게이지"],
  ["컴퓨터", "나침반"],
  ["슈트", "웻슈트"],
  ["슈트", "레쉬가드"],
  ["슈트", "글로브"],
  ["슈트", "후드/부츠"],
  ["핀", "오픈힐"],
  ["핀", "풀풋"],
  ["마스크&스노클", "마스크"],
  ["마스크&스노클", "스노클"],
  ["가방", "롤러백"],
  ["가방", "드라이백"],
  ["가방", "휴대용가방"],
  ["액세서리", "나이프"],
  ["액세서리", "라이트"],
  ["액세서리", "기타 액세서리"],
  ["S-TEK", "부력조절기"],
  ["S-TEK", "액세서리"],
  ["S-TEK", "호흡기"],
].map(([depth1, depth2]) => ({ depth1, depth2 }));

export interface ScubaproSection {
  depth1: string;
  depth2: string;
}

export interface ScubaproListItem {
  productNo: string;
  rawName: string;
  imageUrl: string | null;
}

export interface ScubaproOption {
  /** 화면에 쓸 옵션 이름(품번 제외, 가격 정보는 "(+32,000원)"처럼 정리). */
  label: string;
  soldOut: boolean;
}

/** 다음 조각 위치: sections[section] 의 목록 page 페이지. */
export interface ScubaproCursor {
  section: number;
  page: number;
}

export interface ScubaproChunkResult {
  items: SourceMallItem[];
  warnings: string[];
  /** 상세 수집에 실패한 상품 번호. 이번에 못 봤을 뿐이라 품절 처리하면 안 된다. */
  failedItemIds: string[];
  /** 다음 조각 위치. 더 없으면 null. */
  next: ScubaproCursor | null;
  /** 페이지 수 제한에 걸려 카테고리 끝까지 못 읽었으면 true — 이때는 품절 처리를 하면 안 된다. */
  truncated: boolean;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchHtml(path: string): Promise<string> {
  const response = await axios.get<string>(`${BASE_URL}${path}`, {
    headers: { "User-Agent": USER_AGENT, "Accept-Language": "ko-KR,ko;q=0.9" },
    timeout: REQUEST_TIMEOUT_MS,
    responseType: "text",
  });
  return response.data;
}

async function postForm(path: string, form: Record<string, string>): Promise<string> {
  const response = await axios.post<string>(`${BASE_URL}${path}`, new URLSearchParams(form).toString(), {
    headers: {
      "User-Agent": USER_AGENT,
      "Accept-Language": "ko-KR,ko;q=0.9",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
    },
    timeout: REQUEST_TIMEOUT_MS,
    responseType: "text",
  });
  return response.data;
}

function parsePrice(text: string): number | null {
  const digits = text.replace(/[^0-9]/g, "");
  if (!digits) return null;
  const value = Number(digits);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function toAbsoluteUrl(src: string | undefined): string | null {
  if (!src) return null;
  const trimmed = src.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  return `${BASE_URL}${trimmed.startsWith("/") ? "" : "/"}${trimmed}`;
}

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

const formatWon = (value: number) => value.toLocaleString("ko-KR");

// ── 카테고리 목록 ───────────────────────────────────────────────────────────

/** 제품안내 메뉴에서 (대분류, 소분류) 목록을 읽는다. 못 읽으면 실측 목록을 쓴다. */
export async function fetchScubaproSections(): Promise<ScubaproSection[]> {
  try {
    const html = await fetchHtml("/product/index.jsp");
    const sections: ScubaproSection[] = [];
    const seen = new Set<string>();
    for (const match of html.matchAll(/sdepth1=([^&"']+)&(?:amp;)?sdepth2=([^&"']+)/g)) {
      const decode = (v: string) => decodeURIComponent(v.replace(/\+/g, " ")).trim();
      const depth1 = decode(match[1]);
      const depth2 = decode(match[2]);
      if (!depth1 || !depth2 || EXCLUDED_DEPTH1.has(depth1)) continue;
      const key = `${depth1}\u0000${depth2}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sections.push({ depth1, depth2 });
    }
    // 메뉴가 바뀌어 거의 못 읽었으면(정상은 28개) 실측 목록이 더 안전하다.
    return sections.length >= 10 ? sections : FALLBACK_SECTIONS;
  } catch {
    return FALLBACK_SECTIONS;
  }
}

// ── 목록 ─────────────────────────────────────────────────────────────────────

function parseListFragment(html: string): ScubaproListItem[] {
  const $ = cheerio.load(`<ul>${html}</ul>`);
  const items: ScubaproListItem[] = [];
  $("li").each((_, li) => {
    const $li = $(li);
    const productNo = ($li.attr("onclick") ?? "").match(/[?&]no=(\d+)/)?.[1];
    if (!productNo) return;
    items.push({
      productNo,
      rawName: collapse($li.find(".txt_part p").first().text()),
      imageUrl: toAbsoluteUrl($li.find(".img_part img").first().attr("src")),
    });
  });
  return items;
}

async function fetchListPage(section: ScubaproSection, page: number): Promise<ScubaproListItem[]> {
  const html = await postForm("/product/indexJquery.jsp", {
    reqPageNo: String(page),
    stype: "",
    sval: "",
    sdepth1: section.depth1,
    sdepth2: section.depth2,
  });
  return parseListFragment(html);
}

// ── 이름 ─────────────────────────────────────────────────────────────────────

/** "[옥토증정 이벤트] MK25 EVO / S600" → "MK25 EVO / S600", "(한정수량) 써머 텍 5mm 남성" → "써머 텍 5mm 남성". */
export function cleanScubaproName(rawName: string): string {
  let name = collapse(rawName);
  // 앞에 붙은 홍보 태그([NEW], [옥토증정 이벤트], (한정수량) 등)는 상품명이 아니다.
  for (;;) {
    const stripped = name.replace(/^(\[[^\]]*\]|\((한정수량|한정판매|단종|품절)\))\s*/, "");
    if (stripped === name) break;
    name = stripped;
  }
  return name.replace(/\((한정수량|한정판매)\)/g, "").replace(/\s+/g, " ").trim();
}

// ── 카테고리 ─────────────────────────────────────────────────────────────────

/** 대분류 → 우리 표준 카테고리(lib/equipment/constants.ts). */
const DEPTH1_CATEGORY: Record<string, string> = {
  호흡기: "레귤레이터",
  부력조절기: "BCD",
  핀: "핀",
  가방: "가방",
};

/** 소분류 → 표준 카테고리. 대분류보다 먼저 본다. */
const DEPTH2_CATEGORY: Record<string, string> = {
  "컴퓨터>컴퓨터": "다이빙 컴퓨터",
  "컴퓨터>게이지": "게이지",
  "컴퓨터>나침반": "게이지",
  "슈트>웻슈트": "슈트",
  "슈트>레쉬가드": "슈트",
  "슈트>글로브": "장갑",
  "마스크&스노클>마스크": "마스크",
  "마스크&스노클>스노클": "스노클",
  "액세서리>나이프": "악세서리",
  "액세서리>라이트": "다이빙 라이트",
  "액세서리>기타 액세서리": "악세서리",
  "S-TEK>부력조절기": "BCD",
  "S-TEK>액세서리": "부속품",
  "S-TEK>호흡기": "레귤레이터",
};

/** 부품·교체품으로 보이는 이름(어느 메뉴에 있든 "부속품"). */
const PARTS_NAME =
  /프로텍터|커버|컬러\s*키트|컬러키트|패드|보호\s*필름|스트랩|번지|마우스피스|커넥터|아답터|어댑터|BPI|O-?링|오링|부속|액세사리&|악세사리|버클|클립/i;

/** NEW 메뉴처럼 소분류가 상품 종류를 말해주지 않을 때 이름으로 추정한다. */
const NAME_CATEGORY_RULES: [RegExp, string][] = [
  [/MK\s?\d+|EVO|A700|S6\d0|G260|C370|D420|R105|R195|S270|S600|호흡기|레귤레이터|옥토/i, "레귤레이터"],
  [/하이드로스|HYDROS|BCD|자켓|재킷|윙|백플레이트|시스템/i, "BCD"],
  [/갈릴레오|GALILEO|G3|루나|LUNA|알라딘|ALADIN|메르디안|MERIDIAN|컴퓨터|M2/i, "다이빙 컴퓨터"],
  [/게이지|콘솔|나침반/, "게이지"],
  [/마스크/, "마스크"],
  [/스노클/, "스노클"],
  [/부츠|슈즈/, "부츠"],
  [/후드/, "후드"],
  [/글러브|장갑/, "장갑"],
  [/핀/, "핀"],
  [/슈트|스티머|래쉬|래시|티-?플렉스|팬츠|레깅스|슬리브/, "슈트"],
  [/라이트/, "다이빙 라이트"],
  [/가방|백$|롤러|드라이백/, "가방"],
];

export function mapScubaproCategory(section: ScubaproSection, name: string): string {
  if (/웨이트/.test(name)) return "웨이트 시스템";
  if (/호스/.test(name) && !/프로텍터/.test(name)) return "호스";
  if (PARTS_NAME.test(name)) return "부속품";

  if (section.depth1 === "슈트" && section.depth2 === "후드/부츠") {
    return /부츠|슈즈|삭스/.test(name) ? "부츠" : "후드";
  }
  if (section.depth1 === "슈트" && /후드/.test(name)) return "후드";

  const byDepth2 = DEPTH2_CATEGORY[`${section.depth1}>${section.depth2}`];
  if (byDepth2) return byDepth2;
  const byDepth1 = DEPTH1_CATEGORY[section.depth1];
  if (byDepth1) return byDepth1;

  for (const [pattern, category] of NAME_CATEGORY_RULES) {
    if (pattern.test(name)) return category;
  }
  return "기타";
}

// ── 옵션 ─────────────────────────────────────────────────────────────────────

/** 품번: "25-768-400", "21.770.200", "64-465(473)-400", "K22-241-096A", "21-719-200M". */
const PART_NUMBER = /K?\d{2}[-.]\d{3}(?:\(\d+\))?[-.]\d{3}[A-Z]?/g;

/** "+32,000", "(-2,000)", "+ 32,000원". */
const PRICE_DELTA = /\(?\s*([+-])\s*(\d{1,3}(?:,\d{3})+|\d{4,})\s*원?\s*\)?/;
/** "156,000", "(226,000)", "BPI뭉치(168.000)", "48000", "44,500원". */
const PRICE_ABSOLUTE = /\(?\s*(\d{1,3}(?:[,.]\d{3})+|\d{5,})\s*원?\s*\)?/;

/**
 * 옵션 텍스트 하나를 나눈다.
 * "12-770-060 딘 +32,000 | 구매가능" → {label:"딘 (+32,000원)", soldOut:false}
 * "210cm | 156,000 | 품절" → {label:"210cm (156,000원)", soldOut:true}
 * "25-768-400 | L | 구매가능" → {label:"L"}
 * 품번만 있으면 label 은 빈 문자열이고 partNumber 에 품번이 남는다.
 */
export function parseScubaproOptionText(
  raw: string,
  basePrice: number | null
): { label: string; soldOut: boolean; partNumber: string | null } {
  let text = collapse(raw);
  let soldOut = false;
  const status = text.match(/\|\s*(구매가능|품절)\s*$/);
  if (status) {
    soldOut = status[1] === "품절";
    text = text.slice(0, status.index).trim();
  } else if (/품절\s*$/.test(text)) {
    soldOut = true;
    text = text.replace(/품절\s*$/, "").trim();
  }

  const partNumber = text.match(PART_NUMBER)?.[0] ?? null;
  text = text.replace(PART_NUMBER, " ");

  let priceNote = "";
  const delta = text.match(PRICE_DELTA);
  if (delta) {
    const amount = Number(delta[2].replace(/,/g, ""));
    if (amount > 0) priceNote = `(${delta[1]}${formatWon(amount)}원)`;
    text = text.replace(delta[0], " ");
  } else {
    const absolute = text.match(PRICE_ABSOLUTE);
    if (absolute) {
      const amount = Number(absolute[1].replace(/[,.]/g, ""));
      if (amount > 0 && amount !== basePrice) priceNote = `(${formatWon(amount)}원)`;
      text = text.replace(absolute[0], " ");
    }
  }

  const label = text
    // 구분자("|", 한글 "ㅣ")와 대괄호("[S/S]", "[Lite]")는 표시용이 아니다.
    .replace(/[|ㅣ]/g, " ")
    .replace(/[[\]]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-/,]+|[\s\-/,]+$/g, "")
    .trim();

  return {
    label: [label, priceNote].filter(Boolean).join(" "),
    soldOut,
    partNumber,
  };
}

const SIZE = "(?:[2-4]?X{1,3}[SL]|[2-4]X[SL]|[SML]|MS|MT|ML|LS|LR|LT|XLS|2XLS|MIDI|MAXI|FREE)";
const SIZE_ONLY = new RegExp(`^${SIZE}(?:\\/${SIZE})?$`, "i");
const SIZE_AFTER_HANGUL = new RegExp(`^(.*[가-힣])\\s*(${SIZE}(?:\\/${SIZE})?)$`, "i");
/** "Black - XXS - M"처럼 사이즈 범위가 붙은 옵션. */
const SIZE_RANGE = new RegExp(`^(.*?)\\s*-\\s*(${SIZE})\\s*-\\s*(${SIZE})$`, "i");

/**
 * "블랙XS"/"블랙 XS" → {color:"블랙", size:"XS"}, "XS" → {size:"XS"},
 * "블레이드 블랙 - MIDI" → {color:"블레이드 블랙", size:"MIDI"},
 * "Black - XXS - M" → {color:"Black", size:"XXS~M"}, 나머지는 색상(단일 축).
 * 가격 정보가 붙은 옵션("딘 (+32,000원)")은 나누지 않는다.
 */
export function splitScubaproOptionLabel(label: string): { color: string | null; size: string | null } {
  const text = collapse(label);
  if (!text) return { color: null, size: null };
  if (SIZE_ONLY.test(text)) return { color: null, size: text.toUpperCase() };
  if (/원\)$/.test(text)) return { color: text, size: null };

  const range = text.match(SIZE_RANGE);
  if (range && range[1]) return { color: range[1].trim(), size: `${range[2]}~${range[3]}`.toUpperCase() };

  const glued = text.match(SIZE_AFTER_HANGUL);
  if (glued) return { color: glued[1].replace(/[\s\-/]+$/, "").trim(), size: glued[2].toUpperCase() };

  const lastSpace = text.lastIndexOf(" ");
  if (lastSpace > 0) {
    const tail = text.slice(lastSpace + 1);
    if (SIZE_ONLY.test(tail)) {
      const color = text.slice(0, lastSpace).replace(/[\s\-/]+$/, "").trim();
      if (color) return { color, size: tail.toUpperCase() };
    }
  }
  return { color: text, size: null };
}

interface DetailPage {
  name: string;
  price: number | null;
  imageUrl: string | null;
  options: ScubaproOption[];
}

function parseDetailPage(html: string): DetailPage {
  const $ = cheerio.load(html);
  const name = collapse($(".prd_name").first().text());
  const priceText = collapse($(".pric strong").first().text() || $(".pric").first().text());
  let price = parsePrice(priceText);
  const imageUrl = toAbsoluteUrl($(".main_img img").first().attr("src"));

  const rawOptions = $(".pro_btn select option")
    .toArray()
    .map((el) => collapse($(el).text()))
    .filter((text) => text && text !== "재고확인");

  // "상품별 가격확인"처럼 상품 가격이 없으면 옵션 가격 중 가장 싼 값을 기준가로 쓴다.
  // "+32,000" 같은 추가금은 상품 가격이 아니므로 빼고, 옵션 자체 가격만 본다
  // (추가금만 있으면 가격 없음 → 가격문의로 건너뛴다).
  if (price === null) {
    const optionPrices = rawOptions
      .map((text) => text.replace(PART_NUMBER, " "))
      .filter((text) => !PRICE_DELTA.test(text))
      .map((text) => text.match(PRICE_ABSOLUTE)?.[1])
      .filter((v): v is string => Boolean(v))
      .map((v) => Number(v.replace(/[,.]/g, "")))
      .filter((v) => v > 0);
    if (optionPrices.length > 0) price = Math.min(...optionPrices);
  }

  const parsed = rawOptions.map((text) => parseScubaproOptionText(text, price));
  // 이름 없는 옵션(품번만)이 여러 개면 품번으로라도 구분한다.
  const options: ScubaproOption[] = parsed.map((o, idx) => ({
    label: o.label || (parsed.length > 1 ? o.partNumber ?? `옵션 ${idx + 1}` : ""),
    soldOut: o.soldOut,
  }));

  return { name, price, imageUrl, options };
}

/**
 * 고를 것이 없는 옵션인지. 옵션이 1개뿐이고 사이즈가 아니면(품번만, 또는
 * "MK25 EVO / S620TI 더블"처럼 상품 이름 반복) 색상/사이즈로 보여주지 않는다.
 */
function isSingleNonChoice(options: ScubaproOption[]): boolean {
  if (options.length !== 1) return false;
  const { size } = splitScubaproOptionLabel(options[0].label);
  return !size;
}

async function crawlItem(section: ScubaproSection, listItem: ScubaproListItem): Promise<SourceMallItem> {
  const html = await fetchHtml(`/product/read.jsp?no=${listItem.productNo}`);
  const detail = parseDetailPage(html);
  const name = cleanScubaproName(detail.name || listItem.rawName);

  const choiceOptions = isSingleNonChoice(detail.options) ? [] : detail.options;
  const { colors, sizes, soldOut } = buildOptions(
    choiceOptions.map((o) => ({ label: o.label, stock: o.soldOut ? 0 : 1 })),
    splitScubaproOptionLabel,
    name
  );
  const isSoldOut = detail.options.length > 0 && detail.options.every((o) => o.soldOut);

  return {
    itemId: listItem.productNo,
    brand: SCUBAPRO_BRAND,
    name,
    category: mapScubaproCategory(section, name),
    price_retail: detail.price ?? 0,
    colors,
    sizes,
    option_sold_out: soldOut,
    is_sold_out: isSoldOut,
    image_url: detail.imageUrl ?? listItem.imageUrl,
  };
}

/**
 * sections[cursor.section] 카테고리의 목록 cursor.page 페이지(최대 20개)를
 * 상세까지 수집한다. 서버 함수 시간 제한(약 30초) 안에 끝나도록 한 번에
 * 목록 1페이지씩 나눠 부른다(app/api/equipment/import/scubapro).
 */
export async function crawlScubaproChunk(
  sections: ScubaproSection[],
  cursor: ScubaproCursor
): Promise<ScubaproChunkResult> {
  const warnings: string[] = [];
  const failedItemIds: string[] = [];
  const section = sections[cursor.section];
  if (!section) return { items: [], warnings, failedItemIds, next: null, truncated: false };

  const nextSection: ScubaproCursor | null =
    cursor.section + 1 < sections.length ? { section: cursor.section + 1, page: 1 } : null;

  if (cursor.page > MAX_PAGES_PER_SECTION) {
    // 마지막 허용 페이지가 꽉 차서 넘어온 것일 수 있으니, 다음 페이지에 정말 상품이 있을 때만 "끝까지 못 읽음"으로 본다.
    const overflow = await fetchListPage(section, cursor.page);
    if (overflow.length === 0) return { items: [], warnings, failedItemIds, next: nextSection, truncated: false };
    warnings.push(`[${section.depth1} > ${section.depth2}] 페이지가 너무 많아 ${MAX_PAGES_PER_SECTION}페이지에서 멈췄습니다.`);
    return { items: [], warnings, failedItemIds, next: nextSection, truncated: true };
  }

  const listItems = await fetchListPage(section, cursor.page);
  const items: SourceMallItem[] = [];

  for (let i = 0; i < listItems.length; i += DETAIL_CONCURRENCY) {
    if (i > 0) await sleep(BATCH_DELAY_MS);
    const batch = listItems.slice(i, i + DETAIL_CONCURRENCY);
    const results = await Promise.allSettled(batch.map((item) => crawlItem(section, item)));
    results.forEach((result, idx) => {
      const listItem = batch[idx];
      if (result.status === "fulfilled") {
        if (result.value.price_retail > 0) items.push(result.value);
        else {
          failedItemIds.push(listItem.productNo);
          warnings.push(`[${listItem.rawName}] 가격이 공개되지 않아(가격문의) 건너뛰었습니다.`);
        }
      } else {
        failedItemIds.push(listItem.productNo);
        const reason = result.reason instanceof Error ? result.reason.message : "요청 실패";
        warnings.push(`[${listItem.rawName}] 상세 페이지 수집 실패: ${reason}`);
      }
    });
  }

  const next =
    listItems.length >= SCUBAPRO_PAGE_SIZE ? { section: cursor.section, page: cursor.page + 1 } : nextSection;

  return { items, warnings, failedItemIds, next, truncated: false };
}
