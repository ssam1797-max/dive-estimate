"use server";

import { revalidatePath } from "next/cache";
import { getIsAdmin } from "@/lib/auth/admin-session";
import { todayKST } from "@/lib/erp/format";
import { parseQty } from "@/lib/erp/line-qty";
import * as repo from "@/lib/erp/repo";
import type { ReturnInput } from "@/lib/erp/returns";
import {
  VOUCHER_KINDS,
  PARTNER_KINDS,
  type ItemInput,
  type PartnerInput,
  type VoucherInput,
} from "@/lib/erp/types";

export type ActionResult = { ok: true; id: number } | { ok: false; error: string };

async function guard() {
  if (!(await getIsAdmin())) throw new Error("관리자 모드에서만 사용할 수 있습니다. 먼저 관리자 로그인을 해주세요.");
}

function fail(e: unknown): ActionResult {
  return { ok: false, error: e instanceof Error ? e.message : String(e) };
}

/** 빈칸·잘못된 값이면 null(= A 가격 사용) */
function optionalPrice(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function saveVoucherAction(input: VoucherInput): Promise<ActionResult> {
  try {
    await guard();
    if (!VOUCHER_KINDS.includes(input.kind)) throw new Error("전표 종류가 올바르지 않습니다.");
    if (!DATE_RE.test(input.voucher_date)) throw new Error("날짜를 확인해주세요.");
    if (!input.partner_id) throw new Error("거래처를 선택해주세요.");
    if (input.kind === "card_receipt" && !input.card_partner_id) throw new Error("카드사를 선택해주세요.");
    const id = await repo.saveVoucher(input);
    revalidatePath("/erp", "layout");
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteVoucherAction(id: number): Promise<ActionResult> {
  try {
    await guard();
    await repo.deleteVoucher(id);
    revalidatePath("/erp", "layout");
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

export async function convertEstimateAction(
  id: number,
  kind: "sale" | "purchase"
): Promise<ActionResult> {
  try {
    await guard();
    if (kind !== "sale" && kind !== "purchase") throw new Error("전환할 종류가 올바르지 않습니다.");
    const newId = await repo.convertEstimate(id, kind, todayKST());
    revalidatePath("/erp", "layout");
    return { ok: true, id: newId };
  } catch (e) {
    return fail(e);
  }
}

export async function savePartnerAction(input: PartnerInput): Promise<ActionResult> {
  try {
    await guard();
    if (!PARTNER_KINDS.includes(input.kind)) throw new Error("거래처 구분이 올바르지 않습니다.");
    const id = await repo.savePartner({
      ...input,
      opening_balance: Number(input.opening_balance) || 0,
      price_grade: input.price_grade === "B" || input.price_grade === "C" ? input.price_grade : "A",
    });
    revalidatePath("/erp", "layout");
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

export async function saveItemAction(input: ItemInput): Promise<ActionResult> {
  try {
    await guard();
    const id = await repo.saveItem({
      ...input,
      purchase_price: Number(input.purchase_price) || 0,
      sale_price: Number(input.sale_price) || 0,
      sale_price_b: optionalPrice(input.sale_price_b),
      sale_price_c: optionalPrice(input.sale_price_c),
      opening_stock: Number(input.opening_stock) || 0,
      consumer_price: optionalPrice(input.consumer_price),
      min_stock: optionalPrice(input.min_stock),
      vat_type: [0, 1, 3].includes(Number(input.vat_type)) ? Number(input.vat_type) : 1,
    });
    revalidatePath("/erp", "layout");
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

/** 전표 품목 찾기에서 비슷한 품목을 고를 때, 입력한 이름을 그 품목의 별칭으로 저장 */
export async function addItemAliasAction(itemId: number, alias: string): Promise<ActionResult> {
  try {
    await guard();
    if (!Number.isInteger(itemId) || itemId <= 0) throw new Error("품목을 확인해주세요.");
    await repo.addItemAlias(itemId, String(alias ?? ""));
    revalidatePath("/erp", "layout");
    return { ok: true, id: itemId };
  } catch (e) {
    return fail(e);
  }
}

export async function changeVouchersAction(
  ids: number[],
  change: { date?: string; kind?: (typeof VOUCHER_KINDS)[number] }
): Promise<ActionResult> {
  try {
    await guard();
    if (!Array.isArray(ids) || ids.length === 0) throw new Error("바꿀 전표를 골라주세요.");
    if (!change.date && !change.kind) throw new Error("바꿀 날짜나 종류를 정해주세요.");
    if (change.date && !DATE_RE.test(change.date)) throw new Error("날짜를 확인해주세요.");
    if (change.kind && !VOUCHER_KINDS.includes(change.kind)) throw new Error("전표 종류가 올바르지 않습니다.");
    const n = await repo.changeVouchers(ids.map(Number), change);
    revalidatePath("/erp", "layout");
    return { ok: true, id: n };
  } catch (e) {
    return fail(e);
  }
}

/** 현황 날짜 목록에서 체크한 전표 여러 건 삭제 */
export async function deleteVouchersAction(ids: number[]): Promise<ActionResult> {
  try {
    await guard();
    if (!Array.isArray(ids) || ids.length === 0) throw new Error("지울 전표를 골라주세요.");
    if (ids.length > 200) throw new Error("한 번에 200건까지 지울 수 있어요.");
    const clean = [...new Set(ids.map(Number))];
    if (clean.some((id) => !Number.isInteger(id) || id <= 0)) throw new Error("전표 번호가 올바르지 않습니다.");
    for (const id of clean) await repo.deleteVoucher(id);
    revalidatePath("/erp", "layout");
    return { ok: true, id: clean.length };
  } catch (e) {
    return fail(e);
  }
}

/** 현황 날짜 목록에서 단가·수량 바로 고치기 (바꾼 것만 보냄) */
export async function changeLinesAction(changes: repo.LineChange[]): Promise<ActionResult> {
  try {
    await guard();
    if (!Array.isArray(changes) || changes.length === 0) throw new Error("바꾼 단가·수량이 없어요.");
    if (changes.length > 500) throw new Error("한 번에 500줄까지 고칠 수 있어요.");
    const clean = changes.map((c) => {
      const clean: repo.LineChange = { voucherId: Number(c.voucherId), lineNo: Number(c.lineNo) };
      if (!Number.isInteger(clean.voucherId) || !Number.isInteger(clean.lineNo)) throw new Error("잘못된 요청입니다.");
      if (c.unitPrice !== undefined) {
        clean.unitPrice = Math.round(Number(c.unitPrice));
        if (!Number.isFinite(clean.unitPrice) || clean.unitPrice < 0 || clean.unitPrice > 1_000_000_000) throw new Error("단가를 확인해주세요.");
      }
      if (c.qty !== undefined) {
        const qty = parseQty(String(c.qty));
        if (qty == null) throw new Error("수량을 확인해주세요.");
        clean.qty = qty;
      }
      if (clean.unitPrice === undefined && clean.qty === undefined) throw new Error("바꾼 단가·수량이 없어요.");
      return clean;
    });
    const n = await repo.changeLines(clean);
    revalidatePath("/erp", "layout");
    return { ok: true, id: n };
  } catch (e) {
    return fail(e);
  }
}

export async function createReturnAction(input: ReturnInput): Promise<ActionResult> {
  try {
    await guard();
    if (!DATE_RE.test(input.return_date)) throw new Error("날짜를 확인해주세요.");
    const id = await repo.createReturn(input);
    revalidatePath("/erp", "layout");
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

export async function updateReturnAction(id: number, patch: repo.ReturnPatch): Promise<ActionResult> {
  try {
    await guard();
    const text = (v: unknown) => String(v ?? "").trim() || null;
    const clean: repo.ReturnPatch = {};
    if (patch.status !== undefined) {
      if (!["open", "received", "done"].includes(patch.status)) throw new Error("진행 상태가 올바르지 않습니다.");
      clean.status = patch.status;
    }
    for (const k of ["address", "courier", "tracking_no", "note"] as const) if (patch[k] !== undefined) clean[k] = text(patch[k]);
    await repo.updateReturn(Number(id), clean);
    revalidatePath("/erp", "layout");
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteReturnAction(id: number): Promise<ActionResult> {
  try {
    await guard();
    await repo.deleteReturn(Number(id));
    revalidatePath("/erp", "layout");
    return { ok: true, id };
  } catch (e) {
    return fail(e);
  }
}
