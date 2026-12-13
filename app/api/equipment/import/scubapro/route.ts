import { NextResponse } from "next/server";
import {
  crawlScubaproChunk,
  fetchScubaproSections,
  SCUBAPRO_BRAND,
  type ScubaproCursor,
} from "@/lib/crawler/scubaproCrawler";
import {
  markMissingSourceMallItemsSoldOut,
  upsertSourceMallItems,
  type SourceMall,
} from "@/lib/db/source-mall-repo";
import { requireAdminOrCronSecret } from "@/lib/auth/admin-session";
import type { EquipmentImportItemResult } from "@/lib/equipment/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const SCUBAPRO: SourceMall = { brand: SCUBAPRO_BRAND, idColumn: "scubapro_product_no" };

export interface ScubaproChunkSummary {
  catalogYear: number;
  /** 이번 조각이 수집한 카테고리("호흡기 > 1단계"). */
  sectionLabel: string | null;
  totalParsed: number;
  insertedCount: number;
  updatedCount: number;
  protectedCount: number;
  failedCount: number;
  items: EquipmentImportItemResult[];
  warnings: string[];
  /** 이번에 확인한 상품 번호(수집 실패한 것 포함 — 품절 처리에서 빼야 함). */
  seenItemIds: string[];
  next: ScubaproCursor | null;
  /** 페이지 수 제한으로 카테고리를 끝까지 못 읽었으면 true(품절 처리를 건너뛰어야 함). */
  truncated: boolean;
}

function toNonNegativeInt(value: string | null, fallback: number): number {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * scubapro.co.kr 스쿠버프로 동기화.
 *
 *  - POST ?section=0&page=1 : 카테고리 하나의 목록 1페이지(최대 20개)를
 *    상세까지 수집·저장하고 다음 위치(next)를 돌려준다. next 가 null 이 될
 *    때까지 반복 호출한다(netlify/functions/scubapro-sync-background.mts).
 *  - POST ?finalize=1, body {catalogYear, seenItemIds} : 전체가 끝까지 성공한
 *    뒤 1번 호출 — 이번에 사이트에서 안 보인 스쿠버프로 상품을 품절로 표시한다.
 */
export async function POST(request: Request) {
  const denied = await requireAdminOrCronSecret(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);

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
      const soldOutCount = await markMissingSourceMallItemsSoldOut(
        SCUBAPRO,
        input.catalogYear,
        input.seenItemIds as string[]
      );
      return NextResponse.json({ ok: true, soldOutCount });
    }

    const cursor: ScubaproCursor = {
      section: toNonNegativeInt(searchParams.get("section"), 0),
      page: Math.max(1, toNonNegativeInt(searchParams.get("page"), 1)),
    };
    const catalogYear = new Date().getFullYear();

    const sections = await fetchScubaproSections();
    const section = sections[cursor.section];
    const chunk = await crawlScubaproChunk(sections, cursor);
    const saved = await upsertSourceMallItems(SCUBAPRO, catalogYear, chunk.items);

    const summary: ScubaproChunkSummary = {
      catalogYear,
      sectionLabel: section ? `${section.depth1} > ${section.depth2}` : null,
      totalParsed: chunk.items.length,
      insertedCount: saved.insertedCount,
      updatedCount: saved.updatedCount,
      protectedCount: saved.protectedCount,
      failedCount: saved.failedCount,
      items: saved.items,
      warnings: chunk.warnings,
      seenItemIds: [...chunk.items.map((item) => item.itemId), ...chunk.failedItemIds],
      next: chunk.next,
      truncated: chunk.truncated,
    };
    return NextResponse.json(summary, { status: 200 });
  } catch (error) {
    console.error("스쿠버프로 동기화 중 예외 발생:", error);
    const message = error instanceof Error ? error.message : "알 수 없는 오류가 발생했습니다.";
    return NextResponse.json(
      { error: `서버 처리 중 오류가 발생했습니다: ${message}` },
      { status: 500 }
    );
  }
}
