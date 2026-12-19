"use server";

import { revalidatePath } from "next/cache";
import { getIsAdmin } from "@/lib/auth/admin-session";
import { createPartnerForKey, importPending, linkPartner } from "@/lib/erp/idcmap";
import { linkItem, searchEquipment } from "@/lib/erp/idcmap-items";

/** [IDC맵에서 가져오기] */
export async function importIdcmapAction() {
  if (!(await getIsAdmin())) return { imported: 0, skipped: 0, partnersCreated: 0, itemsCreated: 0, held: 0, notes: [] as string[], error: "관리자 모드에서만 사용할 수 있습니다." };
  const r = await importPending("manual");
  revalidatePath("/erp", "layout");
  return r;
}

/** IDC맵 거래처 key 모양: user:<회원id> · supplier:<id> · customer:name:<이름> · supplier:name:<이름> (IDC맵 0092) */
const KEY_RE = /^(user:[0-9a-f-]{36}|supplier:[a-z]{2,30}|(customer|supplier):name:[^\s]{1,100})$/u;

/** IDC맵 거래처를 기존 거래처에 연결 (partnerId = null 이면 연결 해제) */
export async function linkIdcmapPartnerAction(idcmapKey: string, partnerId: number | null) {
  if (!(await getIsAdmin())) return { ok: false, error: "관리자 모드에서만 사용할 수 있습니다." };
  if (!KEY_RE.test(idcmapKey)) return { ok: false, error: "잘못된 요청입니다." };
  try {
    await linkPartner(idcmapKey, partnerId);
    revalidatePath("/erp/idcmap");
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 미리보기 [새로 만들기]: 이 IDC맵 거래처를 새 거래처로 만들고 연결 */
export async function createIdcmapPartnerAction(idcmapKey: string) {
  if (!(await getIsAdmin())) return { ok: false, error: "관리자 모드에서만 사용할 수 있습니다." };
  if (!KEY_RE.test(idcmapKey)) return { ok: false, error: "잘못된 요청입니다." };
  try {
    const p = await createPartnerForKey(idcmapKey);
    revalidatePath("/erp", "layout");
    return { ok: true, error: null, name: p.name };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** IDC맵 장비·교재를 기존 품목에 연결 (itemId = null 이면 연결 해제) */
export async function linkIdcmapItemAction(idcmapKey: string, itemId: number | null) {
  if (!(await getIsAdmin())) return { ok: false, error: "관리자 모드에서만 사용할 수 있습니다." };
  if (!/^(equipment:[0-9a-f-]{36}|textbook:[^\s]{1,80})$/u.test(idcmapKey)) return { ok: false, error: "잘못된 요청입니다." };
  try {
    await linkItem(idcmapKey, itemId);
    revalidatePath("/erp/idcmap");
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 품목 화면: 견적 프로그램 장비 목록에서 찾기 */
export async function searchEquipmentAction(q: string) {
  if (!(await getIsAdmin())) return { ok: false, error: "관리자 모드에서만 사용할 수 있습니다.", rows: [] };
  try {
    return { ok: true, error: null, rows: await searchEquipment(String(q ?? "").slice(0, 80)) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), rows: [] };
  }
}
