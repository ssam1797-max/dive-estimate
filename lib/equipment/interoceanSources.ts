/**
 * 인터오션몰(interocean-mall.com, ㈜인터오션 공식몰)에서 수집하는 브랜드 설정.
 * 크롤러(lib/crawler/interoceanCrawler.ts), 저장(lib/db/interocean-repo.ts),
 * 퐁당 동기화 제외 목록(lib/equipment/externalSourceBrands.ts)이 같이 쓴다.
 *
 * 브랜드 목록 페이지(/shop/brand.php?br_cd=...)에는 다른 브랜드 상품이 섞여
 * 있는 경우가 있다(걸 목록의 아쿠아 바이오닉, 인터오션 목록의 트라이온 발목납
 * 등). 그래서
 *  - listNamePattern 이 있으면 목록 이름으로 먼저 거르고,
 *  - detailBrandPattern 이 있으면 상세 페이지의 "브랜드" 칸(예: "STREAM TRAIL")
 *    으로 한 번 더 거른다.
 *
 * 브랜드 코드는 2026-12-10 브랜드 목록 65개를 모두 열어 확인했다.
 */

export type InteroceanSourceKey = "gull" | "streamtrail" | "trion" | "oceanreef";

export interface InteroceanSource {
  key: InteroceanSourceKey;
  /** DB에 저장하는 브랜드 표기(한글, normalizeBrand 결과). */
  brand: string;
  /** 인터오션몰 브랜드 목록 코드(br_cd). */
  brandCode: string;
  /** 목록 이름("[품절]" 뗀 것)이 이 패턴이어야 이 브랜드 상품으로 본다. */
  listNamePattern?: RegExp;
  /** 상세 페이지 "브랜드" 칸이 이 패턴이어야 이 브랜드 상품으로 본다. */
  detailBrandPattern?: RegExp;
  /** 이름 앞에서 뗄 브랜드 접두어(여러 번 붙어 있어도 모두 뗀다). */
  namePrefixPattern: RegExp;
  /** 카테고리 규칙에 하나도 안 맞을 때 쓸 카테고리. 없으면 "기타". */
  defaultCategory?: string;
}

export const INTEROCEAN_SOURCES: readonly InteroceanSource[] = [
  {
    key: "gull",
    brand: "걸",
    brandCode: "1660882758",
    listNamePattern: /^((GULL|걸)(\s|$)|ST-GULL)/i,
    namePrefixPattern: /^((GULL|걸)\s+)+/i,
  },
  {
    // 방수 가방 브랜드. "트라이온 드라이 방수백"처럼 이름에 다른 브랜드가 붙은
    // 상품도 상세 브랜드는 STREAM TRAIL 이라 상세 칸으로 거른다.
    key: "streamtrail",
    brand: "스트림트레일",
    brandCode: "1697004878",
    detailBrandPattern: /STREAM\s*TRAIL|스트림\s*트레일/i,
    namePrefixPattern: /^((ST|STREAM\s*TRAIL|스트림\s*트레일)\s+)+/i,
    defaultCategory: "가방",
  },
  {
    key: "trion",
    brand: "트라이온",
    brandCode: "1706159971",
    detailBrandPattern: /TRION|트라이온/i,
    namePrefixPattern: /^((TRION|트라이온)\s+)+/i,
  },
  {
    key: "oceanreef",
    brand: "오션리프",
    brandCode: "1697003992",
    detailBrandPattern: /OCEAN\s*REEF|오션\s*리프/i,
    namePrefixPattern: /^((OCEAN\s*REEF|오션\s*리프)\s+)+/i,
  },
];

export const DEFAULT_INTEROCEAN_SOURCE_KEY: InteroceanSourceKey = "gull";

export function getInteroceanSource(key: string | null | undefined): InteroceanSource | null {
  const wanted = key ?? DEFAULT_INTEROCEAN_SOURCE_KEY;
  return INTEROCEAN_SOURCES.find((source) => source.key === wanted) ?? null;
}
