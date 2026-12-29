import "server-only";
import axios from "axios";
import * as cheerio from "cheerio";
import { comboKey, stockKey, type OptionSoldOut } from "@/lib/equipment/optionStock";
import { flattenSplit, hasOptionPrice, type OptionSplit } from "@/lib/equipment/optionAxes";
import { INTEROCEAN_SOURCES, type InteroceanSource } from "@/lib/equipment/interoceanSources";

/**
 * 인터오션몰(걸/GULL 등 수입사 ㈜인터오션의 공식몰) 크롤러.
 * 수집 브랜드(걸, 스트림트레일, 트라이온, 오션리프)와 브랜드 코드는
 * lib/equipment/interoceanSources.ts 에 있다.
 *
 * 걸은 퐁당닷컴에 재고가 없다고 나오는 경우가 많아, 수입사 몰에서 직접
 * 가져온다(lib/equipment/externalSourceBrands.ts). 로그인 없이 공개된
 * 정보만 쓴다 — 회원(카카오) 로그인은 서버에서 자동으로 할 수 없어서,
 * 샵가/공급가는 "브랜드 할인율 설정"의 걸 할인율로 계산한다.
 *
 * 실측한 마크업(2026-12-10, Gnuboard5 영카트 기반):
 *  - 브랜드 목록: /shop/brand.php?br_cd=<브랜드 코드>&page=N, 페이지당 20개.
 *    상품 1개 = `ul.product-list-10 > li.item-list-wrap`
 *      · 이름: `.product-name a` (href 에 it_id), "[품절]" 이 이름 앞에 붙으면 품절
 *      · 가격: `.product-price .title-price` — 할인 중이면 2개이고 취소선
 *        (`.line-through`)이 붙은 쪽이 정가(소비자가), 아니면 1개뿐
 *      · 썸네일: `.first-img img[src]`
 *  - 상세: /shop/item.php?it_id=..., `<title>`이 "스쿠버다이빙 < 마스크 [수경] |
 *    인터오션몰" 처럼 카테고리 경로다.
 *    옵션은 `select#top_it_child_1` 이고 옵션 하나하나가 별도 상품(it_id)이다.
 *    텍스트는 "블랙 L,  재고수량 1개" / "MIR 코랄, 재고수량 9개 이상", 재고가
 *    0이면 value 가 "0"이다. 첫 항목은 상품 자기 자신(옵션 아님)이다.
 *    옵션 상품 가격은 부모 상품과 같다(실측 확인).
 *    상품 정보 표의 `<th>브랜드</th><td>STREAM TRAIL</td>` 가 실제 브랜드다.
 *  - robots.txt 는 없다(404).
 */

const BASE_URL = "https://interocean-mall.com";
const USER_AGENT =
  "Mozilla/5.0 (compatible; DiveEstimateCatalogSync/1.0; +internal equipment price sync)";
const REQUEST_TIMEOUT_MS = 20000;
/** 상세 페이지를 동시에 몇 개까지 받을지(사이트 응답이 개당 약 3초로 느리다). */
const DETAIL_CONCURRENCY = 4;
/** 동시 요청 묶음 사이 쉬는 시간(사이트 부담 줄이기). */
const BATCH_DELAY_MS = 300;
/** 목록 1페이지 상품 수(사이트 고정값). */
export const INTEROCEAN_PAGE_SIZE = 20;
/** 페이지네이션 안전장치. 실측 9페이지(170개). */
const MAX_PAGES = 30;

const GULL_SOURCE = INTEROCEAN_SOURCES[0];

export interface InteroceanListItem {
  itemId: string;
  /** 사이트에 표시된 이름 그대로(브랜드 접두어/품절 표시 포함). */
  rawName: string;
  /** 정가(소비자가). 할인 중이면 취소선 가격. */
  priceRetail: number | null;
  imageUrl: string | null;
  /** 목록 이름 앞에 "[품절]" 이 붙어 있으면 true. */
  soldOutMark: boolean;
}

export interface InteroceanOption {
  label: string;
  stock: number;
  /** "재고수량 9개 이상"처럼 하한만 나온 경우 true. */
  atLeast: boolean;
}

export interface InteroceanItem {
  itemId: string;
  brand: string;
  name: string;
  category: string;
  price_retail: number;
  colors: string[];
  sizes: string[];
  option_sold_out: OptionSoldOut;
  is_sold_out: boolean;
  image_url: string | null;
}

export interface InteroceanChunkResult {
  items: InteroceanItem[];
  warnings: string[];
  /**
   * 상세 수집에 실패한 상품 it_id. 이번에 못 봤을 뿐이라 품절 처리하면 안 된다.
   * 품절이라 가격이 없는 상품은 여기 넣지 않는다(finalize 에서 품절로 바뀌어야 함).
   */
  failedItemIds: string[];
  /** 다음 조각 위치. 더 없으면 null. */
  next: { page: number; offset: number } | null;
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

/** 목록 이름에서 "[품절]" 표시를 뗀다. */
function stripSoldOutMark(rawName: string): string {
  return rawName.replace(/\[품절\]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * 브랜드 목록에 다른 브랜드 상품(걸 목록의 아쿠아 바이오닉, REVO 등)도 섞여
 * 있어, 설정에 이름 패턴이 있으면 이름으로 먼저 거른다.
 */
function matchesListName(source: InteroceanSource, rawName: string): boolean {
  return source.listNamePattern ? source.listNamePattern.test(stripSoldOutMark(rawName)) : true;
}

/** "[품절] GULL 만티스 LVR +AR" → "만티스 LVR +AR", "ST 쉘" → "쉘". */
export function cleanInteroceanName(rawName: string, source: InteroceanSource = GULL_SOURCE): string {
  // "GULL 걸 루보스용 프레임"처럼 브랜드가 두 번 붙은 이름도 있다.
  const cleaned = stripSoldOutMark(rawName).replace(source.namePrefixPattern, "").trim();
  return cleaned || stripSoldOutMark(rawName);
}

function parseListPage(html: string): InteroceanListItem[] {
  const $ = cheerio.load(html);
  const items: InteroceanListItem[] = [];

  $("ul[class*='product-list'] > li.item-list-wrap").each((_, li) => {
    const $li = $(li);
    const $link = $li.find(".product-name a").first();
    const href = $link.attr("href") ?? "";
    const itemId = href.match(/it_id=(\d+)/)?.[1];
    if (!itemId) return;

    const rawName = $link.text().replace(/\s+/g, " ").trim();
    const $prices = $li.find(".product-price .title-price");
    const $struck = $prices.filter(".line-through").first();
    const priceRetail = $struck.length
      ? parsePrice($struck.text())
      : parsePrice($prices.first().text());

    items.push({
      itemId,
      rawName,
      priceRetail,
      imageUrl: toAbsoluteUrl($li.find(".first-img img").first().attr("src")),
      soldOutMark: rawName.includes("[품절]"),
    });
  });

  return items;
}

/** 목록 페이지 하나를 받아 이 브랜드 상품만 돌려준다. 페이지에 상품이 하나도 없으면 null. */
async function fetchListPage(
  source: InteroceanSource,
  page: number
): Promise<InteroceanListItem[] | null> {
  const html = await fetchHtml(
    `/shop/brand.php?br_cd=${source.brandCode}&sort=&sortodr=&page=${page}`
  );
  const all = parseListPage(html);
  if (all.length === 0) return null;
  return all.filter((item) => matchesListName(source, item.rawName));
}

// ── 카테고리 ─────────────────────────────────────────────────────────────────

/** 카테고리 경로(마지막 단계)와 상품명에서 찾을 키워드 → 우리 표준 카테고리. 위에서부터 먼저 맞는 것. */
const CATEGORY_RULES: [RegExp, string][] = [
  [/프레임|스트랩|밴드|버클|홀더|고리|마우스피스|커버|클램프|그립|스커트|렌즈|마운트/, "부속품"],
  [/안티포그|데미스타|김서림/, "소모품"],
  [/마스크|수경/, "마스크"],
  [/스노클|스노쿨|숨대롱/, "스노클"],
  [/부츠|삭스/, "부츠"],
  [/핀|오리발/, "핀"],
  [/장갑|글러브/, "장갑"],
  [/후드/, "후드"],
  [/슈트|웻|네오|자켓|재킷|팬츠|터퍼|베스트|하의|상의|슬리브|래시|지퍼|트렌카|토렌카/, "슈트"],
  [/윙|BC/i, "BCD"],
  [/웨이트/, "웨이트 시스템"],
  [/가방|백|파우치|럭색|캐리|더플|트롤리/, "가방"],
];

function mapCategory(titlePath: string, name: string, fallback = "기타"): string {
  // 상품명이 더 구체적이라(예: "만티스 LV용 프레임"이 마스크 카테고리에 있음)
  // 상품명을 먼저 보고, 못 찾으면 사이트 카테고리 경로를 본다.
  for (const source of [name, titlePath]) {
    for (const [pattern, category] of CATEGORY_RULES) {
      if (pattern.test(source)) return category;
    }
  }
  return fallback;
}

// ── 옵션 ─────────────────────────────────────────────────────────────────────

const SIZE_TOKEN =
  /^(XXS|XS|S|MS|M|ML|L|LL|XL|XXL|2XL|3XL|4XL|F|FREE|프리|\d{2,3}(\.\d)?(cm|mm)?|\d{2,3}[~-]\d{2,3}|(XXS|XS|S|MS|M|ML|L|LL|XL|XXL)\s*[(（][^)）]*[)）])$/i;

/** "블랙 L" → {color:"블랙", size:"L"}, "M 블랙크롬" → {color:"M 블랙크롬"}, "L" → {size:"L"}. */
export function splitOptionLabel(label: string): { color: string | null; size: string | null } {
  const text = label.replace(/\s+/g, " ").trim();
  if (!text) return { color: null, size: null };
  if (SIZE_TOKEN.test(text)) return { color: null, size: text };

  const slash = text.match(/^(.+?)\s*\/\s*(\S+)$/);
  if (slash && SIZE_TOKEN.test(slash[2])) return { color: slash[1].trim(), size: slash[2] };

  const lastSpace = text.lastIndexOf(" ");
  if (lastSpace > 0) {
    const tail = text.slice(lastSpace + 1);
    if (SIZE_TOKEN.test(tail)) return { color: text.slice(0, lastSpace).trim(), size: tail };
  }
  return { color: text, size: null };
}

function isAtLeast(text: string): boolean {
  return /재고수량\s*[0-9,]+\s*개\s*이상/.test(text);
}

function parseStock(text: string): number {
  const match = text.match(/재고수량\s*([0-9,]+)\s*개/);
  if (!match) return 0;
  return Number(match[1].replace(/,/g, "")) || 0;
}

interface DetailPage {
  titlePath: string;
  /** 상품 정보 표의 "브랜드" 칸(예: "STREAM TRAIL"). 없으면 빈 문자열. */
  detailBrand: string;
  options: InteroceanOption[];
  /** 옵션이 없는 상품의 재고(상품 자체). 못 찾으면 null. */
  ownStock: number | null;
  ownStockAtLeast: boolean;
}

function parseDetailPage(html: string, itemId: string): DetailPage {
  const $ = cheerio.load(html);
  const titlePath = $("title").first().text().replace(/\|\s*인터오션몰.*$/, "").trim();
  let detailBrand = "";
  $("th").each((_, th) => {
    if (detailBrand) return;
    if ($(th).text().replace(/\s+/g, "") === "브랜드") {
      detailBrand = $(th).next("td").text().replace(/\s+/g, " ").trim();
    }
  });

  const options: InteroceanOption[] = [];
  let ownStock: number | null = null;
  let ownStockAtLeast = false;

  $("select#top_it_child_1 option").each((_, el) => {
    const $opt = $(el);
    const value = ($opt.attr("value") ?? "").trim();
    const text = $opt.text().replace(/\s+/g, " ").trim();
    if (!value && !/재고수량/.test(text)) return; // "옵션을 선택해 주세요" 안내 문구
    const [labelPart] = text.split(/,\s*재고수량/);
    const stock = value === "0" ? 0 : parseStock(text);
    const atLeast = stock > 0 && isAtLeast(text);
    // 첫 항목은 상품 자기 자신(it_id 가 같음)이다.
    if (value === itemId) {
      ownStock = stock;
      ownStockAtLeast = atLeast;
      return;
    }
    options.push({ label: labelPart.trim(), stock, atLeast });
  });

  if (ownStock === null) {
    $(".shop-description-box tr").each((_, tr) => {
      const rowText = $(tr).text().replace(/\s+/g, " ").trim();
      if (rowText.startsWith("재고수량")) {
        ownStock = parseStock(rowText);
        ownStockAtLeast = ownStock > 0 && isAtLeast(rowText);
      }
    });
  }

  return { titlePath, detailBrand, options, ownStock, ownStockAtLeast };
}

/** 키별 재고를 더한다. 하나라도 "N개 이상"이면 합계도 "이상"이다. */
function addStock(
  stock: Record<string, number>,
  atLeast: Set<string>,
  key: string,
  option: { stock: number; atLeast: boolean }
): void {
  stock[key] = (stock[key] ?? 0) + option.stock;
  if (option.atLeast) atLeast.add(key);
}

/**
 * 옵션별 재고 수량을 색상+사이즈, 색상만, 사이즈만, 상품 전체 키로 모은다
 * (optionStock.stockKey). 옵션이 없는 상품은 전체 키 하나만 남는다.
 */
export function buildStockCounts(
  options: InteroceanOption[],
  ownStock: number | null,
  ownStockAtLeast: boolean,
  productName = ""
): { stock: Record<string, number>; stockAtLeast: string[] } {
  const stock: Record<string, number> = {};
  const atLeast = new Set<string>();
  if (options.length === 0) {
    if (ownStock !== null) addStock(stock, atLeast, stockKey("", ""), { stock: ownStock, atLeast: ownStockAtLeast });
    return { stock, stockAtLeast: [...atLeast] };
  }
  const split = flattenSplit(options, splitOptionLabel, productName) ?? splitOptionLabel;
  for (const option of options) {
    const { color, size } = split(option.label);
    if (color && size) addStock(stock, atLeast, stockKey(color, size), option);
    if (color) addStock(stock, atLeast, stockKey(color, ""), option);
    if (size) addStock(stock, atLeast, stockKey("", size), option);
    addStock(stock, atLeast, stockKey("", ""), option);
  }
  return { stock, stockAtLeast: [...atLeast] };
}

/**
 * 옵션 목록(라벨 + 재고)에서 색상/사이즈 목록과 옵션별 품절을 만든다.
 * 스쿠버프로(scubapro.co.kr)도 같은 규칙을 쓰고, 라벨을 나누는 방식만
 * split 으로 바꿔 넘긴다(lib/crawler/scubaproCrawler.ts).
 * 두 칸으로 나누면 고를 수 없는 옵션이 생기는 상품은 한 칸으로 합친다
 * (lib/equipment/optionAxes.ts).
 */
export function buildOptions(
  rawOptions: { label: string; stock: number }[],
  baseSplit: OptionSplit = splitOptionLabel,
  productName = ""
): {
  colors: string[];
  sizes: string[];
  soldOut: OptionSoldOut;
  allSoldOut: boolean;
} {
  const flat = flattenSplit(rawOptions, baseSplit, productName);
  const split = flat ?? baseSplit;
  // 합치면서 금액이 다른 옵션까지 기본 가격으로 열리지 않게 품절로 둔다.
  const options = flat
    ? rawOptions.map((o) => (hasOptionPrice(o.label) ? { ...o, stock: 0 } : o))
    : rawOptions;

  const colors: string[] = [];
  const sizes: string[] = [];
  const stockByCombo = new Map<string, number>();
  const colorStock = new Map<string, number>();
  const sizeStock = new Map<string, number>();

  for (const option of options) {
    const { color, size } = split(option.label);
    if (color && !colors.includes(color)) colors.push(color);
    if (size && !sizes.includes(size)) sizes.push(size);
    if (color) colorStock.set(color, (colorStock.get(color) ?? 0) + option.stock);
    if (size) sizeStock.set(size, (sizeStock.get(size) ?? 0) + option.stock);
    // 같은 옵션 이름이 두 번 나오면 재고를 더한다(buildStockCounts 와 같은 기준).
    if (color && size) {
      const key = comboKey(color, size);
      stockByCombo.set(key, (stockByCombo.get(key) ?? 0) + option.stock);
    }
  }

  const soldOutColors = colors.filter((c) => (colorStock.get(c) ?? 0) <= 0);
  const soldOutSizes = sizes.filter((s) => (sizeStock.get(s) ?? 0) <= 0);
  const combos: string[] = [];
  if (colors.length > 0 && sizes.length > 0) {
    for (const color of colors) {
      if (soldOutColors.includes(color)) continue;
      for (const size of sizes) {
        if (soldOutSizes.includes(size)) continue;
        const key = comboKey(color, size);
        // 사이트에 없는 조합(예: 오렌지는 XL만 있음)도 주문할 수 없으니 품절로 본다.
        if ((stockByCombo.get(key) ?? 0) <= 0) combos.push(key);
      }
    }
  }

  const allSoldOut = options.length > 0 && options.every((o) => o.stock <= 0);
  return { colors, sizes, soldOut: { colors: soldOutColors, sizes: soldOutSizes, combos }, allSoldOut };
}

/** 리퍼브/아웃렛 상품은 정상 신품 가격이 아니라 견적에 쓰지 않는다. */
const EXCLUDED_CATEGORY_PATH = /^(리퍼브|아웃렛|outlet)/i;

/** 상세까지 수집한다. 리퍼브/아웃렛 상품이거나 다른 브랜드 상품이면 null. */
async function crawlItem(
  source: InteroceanSource,
  listItem: InteroceanListItem
): Promise<InteroceanItem | null> {
  const html = await fetchHtml(`/shop/item.php?it_id=${listItem.itemId}`);
  const detail = parseDetailPage(html, listItem.itemId);
  if (EXCLUDED_CATEGORY_PATH.test(detail.titlePath)) return null;
  if (source.detailBrandPattern) {
    // 브랜드 칸을 못 찾으면 사이트 구조가 바뀐 것일 수 있어 실패로 남긴다
    // (조용히 빼면 경고 없이 상품이 사라진다).
    if (!detail.detailBrand) throw new Error("상세 페이지에서 브랜드 칸을 찾지 못했습니다.");
    if (!source.detailBrandPattern.test(detail.detailBrand)) return null;
  }
  const name = cleanInteroceanName(listItem.rawName, source);
  const { colors, sizes, soldOut, allSoldOut } = buildOptions(detail.options, splitOptionLabel, name);

  const noStock =
    detail.options.length > 0 ? allSoldOut : detail.ownStock !== null && detail.ownStock <= 0;
  const { stock, stockAtLeast } = buildStockCounts(
    detail.options,
    detail.ownStock,
    detail.ownStockAtLeast,
    name
  );

  return {
    itemId: listItem.itemId,
    brand: source.brand,
    name,
    category: mapCategory(detail.titlePath, name, source.defaultCategory),
    price_retail: listItem.priceRetail ?? 0,
    colors,
    sizes,
    option_sold_out: { ...soldOut, stock, stockAtLeast },
    is_sold_out: listItem.soldOutMark || noStock,
    image_url: listItem.imageUrl,
  };
}

/**
 * source 브랜드 목록 page 의 offset 번째 상품부터 limit 개를 상세까지 수집한다.
 * 상세 페이지가 개당 약 3초라, 서버 함수 시간 제한(약 30초) 안에 끝나도록
 * 한 번에 조금씩 나눠 부른다(app/api/equipment/import/interocean).
 */
export async function crawlInteroceanChunk(
  source: InteroceanSource,
  page: number,
  offset: number,
  limit: number
): Promise<InteroceanChunkResult> {
  const warnings: string[] = [];
  const failedItemIds: string[] = [];
  if (page > MAX_PAGES) return { items: [], warnings, failedItemIds, next: null };

  const listItems = await fetchListPage(source, page);
  if (listItems === null) return { items: [], warnings, failedItemIds, next: null };

  const slice = listItems.slice(offset, offset + limit);
  const items: InteroceanItem[] = [];

  for (let i = 0; i < slice.length; i += DETAIL_CONCURRENCY) {
    if (i > 0) await sleep(BATCH_DELAY_MS);
    const batch = slice.slice(i, i + DETAIL_CONCURRENCY);
    const results = await Promise.allSettled(batch.map((item) => crawlItem(source, item)));
    results.forEach((result, idx) => {
      const listItem = batch[idx];
      if (result.status === "fulfilled") {
        if (result.value === null) return;
        if (result.value.price_retail > 0) items.push(result.value);
        else if (result.value.is_sold_out) {
          // 품절 상품은 사이트가 가격을 숨겨 저장할 수 없다. 실패 목록(failedItemIds)에
          // 넣으면 "이번에 못 본 상품"이 돼 품절 처리에서 빠지고, DB에는 재고 있음으로
          // 남는다. 그래서 어디에도 넣지 않는다 — 브랜드 수집이 끝까지 성공하면
          // finalize(markMissingInteroceanItemsSoldOut)가 이 상품을 품절로 바꾼다.
          return;
        } else {
          failedItemIds.push(listItem.itemId);
          warnings.push(`[${listItem.rawName}] 가격을 찾지 못해 건너뛰었습니다.`);
        }
      } else {
        failedItemIds.push(listItem.itemId);
        const reason = result.reason instanceof Error ? result.reason.message : "요청 실패";
        warnings.push(`[${listItem.rawName}] 상세 페이지 수집 실패: ${reason}`);
      }
    });
  }

  const nextOffset = offset + limit;
  const next =
    nextOffset < listItems.length
      ? { page, offset: nextOffset }
      : { page: page + 1, offset: 0 };

  return { items, warnings, failedItemIds, next };
}
