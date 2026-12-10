import { NextResponse } from "next/server";
import { crawlInteroceanChunk } from "@/lib/crawler/interoceanCrawler";
import {
  markMissingInteroceanItemsSoldOut,
  upsertInteroceanItems,
} from "@/lib/db/interocean-repo";
import { requireAdminOrCronSecret } from "@/lib/auth/admin-session";
import { getInteroceanSource, INTEROCEAN_SOURCES } from "@/lib/equipment/interoceanSources";
import type { EquipmentImportItemResult } from "@/lib/equipment/types";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * 호출 1번에 상세까지 수집할 상품 수. 인터오션몰은 목록 페이지가 약 6초,
 * 상세 페이지가 개당 약 3초 걸려서(실측), 4개씩 동시에 받으면 10개가 약
 * 15초다 — Netlify 서버 함수가 약 30초를 넘기면 끊기므로 넉넉히 잡았다.
 */
const ITEMS_PER_CHUNK = 10;

export interface InteroceanChunkSummary {
  /** 수집한 브랜드 설정 키(lib/equipment/interoceanSources.ts). */
  source: string;
  catalogYear: number;
  totalParsed: number;
  insertedCount: number;
  updatedCount: number;
  protectedCount: number;
  failedCount: number;
  items: EquipmentImportItemResult[];
  warnings: string[];
  /** 이번에 확인한 인터오션몰 상품 번호(수집 실패한 것 포함 — 품절 처리에서 빼야 함). */
  seenItemIds: string[];
  next: { page: number; offset: number } | null;
}

function toPositiveInt(value: string | null, fallback: number): number {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * 인터오션몰 브랜드별 동기화(걸, 스트림트레일, 트라이온, 오션리프).
 * source 는 브랜드 설정 키이고 생략하면 gull 이다.
 *
 *  - POST ?source=gull&page=1&offset=0 : 조각 하나를 수집·저장하고 다음
 *    위치(next)를 돌려준다. next 가 null 이 될 때까지 반복 호출한다
 *    (netlify/functions/interocean-sync-background.mts).
 *  - POST ?source=gull&finalize=1, body {catalogYear, seenItemIds} : 그 브랜드
 *    전체가 끝까지 성공한 뒤 1번 호출 — 이번에 사이트에서 안 보인 그 브랜드
 *    상품을 품절로 표시한다.
 */
export async function POST(request: Request) {
  const denied = await requireAdminOrCronSecret(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const source = getInteroceanSource(searchParams.get("source"));
    if (!source) {
      return NextResponse.json(
        {
          error: `알 수 없는 source 입니다. 가능한 값: ${INTEROCEAN_SOURCES.map((s) => s.key).join(", ")}`,
        },
        { status: 400 }
      );
    }

    if (searchParams.get("finalize") === "1") {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return NextResponse.json({ error: "JSON 형식의 요청이 필요합니다." }, { status: 400 });
      }
      const input = body as { catalogYear?: unknown; seenItemIds?: unknown };
      if (
        typeof input?.catalogYear !== "number" ||
        !Array.isArray(input.seenItemIds) ||
        !input.seenItemIds.every((id) => typeof id === "string")
      ) {
        return NextResponse.json(
          { error: "catalogYear(number)와 seenItemIds(string[])가 필요합니다." },
          { status: 400 }
        );
      }
      if (input.seenItemIds.length === 0) {
        return NextResponse.json(
          { error: "확인한 상품이 하나도 없어 품절 처리를 건너뜁니다." },
          { status: 400 }
        );
      }
      const soldOutCount = await markMissingInteroceanItemsSoldOut(
        source,
        input.catalogYear,
        input.seenItemIds as string[]
      );
      return NextResponse.json({ ok: true, soldOutCount });
    }

    const page = Math.max(1, toPositiveInt(searchParams.get("page"), 1));
    const offset = toPositiveInt(searchParams.get("offset"), 0);
    const catalogYear = new Date().getFullYear();

    const chunk = await crawlInteroceanChunk(source, page, offset, ITEMS_PER_CHUNK);
    const saved = await upsertInteroceanItems(source, catalogYear, chunk.items);

    const summary: InteroceanChunkSummary = {
      source: source.key,
      catalogYear,
      totalParsed: chunk.items.length,
      insertedCount: saved.insertedCount,
      updatedCount: saved.updatedCount,
      protectedCount: saved.protectedCount,
      failedCount: saved.failedCount,
      items: saved.items,
      warnings: chunk.warnings,
      seenItemIds: [...chunk.items.map((item) => item.itemId), ...chunk.failedItemIds],
      next: chunk.next,
    };
    return NextResponse.json(summary, { status: 200 });
  } catch (error) {
    console.error("인터오션몰 동기화 중 예외 발생:", error);
    const message = error instanceof Error ? error.message : "알 수 없는 오류가 발생했습니다.";
    return NextResponse.json(
      { error: `서버 처리 중 오류가 발생했습니다: ${message}` },
      { status: 500 }
    );
  }
}
