"use server";

import { revalidatePath } from "next/cache";
import { getIsAdmin } from "@/lib/auth/admin-session";
import { importPending, linkPartner } from "@/lib/erp/idcmap";

/** [IDC맵에서 가져오기] */
export async function importIdcmapAction() {
  if (!(await getIsAdmin())) return { imported: 0, skipped: 0, partnersCreated: 0, error: "관리자 모드에서만 사용할 수 있습니다." };
  const r = await importPending("manual");
  revalidatePath("/erp", "layout");
  return r;
}

/** IDC맵 거래처를 기존 거래처에 연결 (빈 값 = 새 거래처로 만들기) */
export async function linkIdcmapPartnerAction(idcmapKey: string, partnerId: number | null) {
  if (!(await getIsAdmin())) return { ok: false, error: "관리자 모드에서만 사용할 수 있습니다." };
  if (!/^(user|supplier):[A-Za-z0-9-]{2,60}$/.test(idcmapKey)) return { ok: false, error: "잘못된 요청입니다." };
  try {
    await linkPartner(idcmapKey, partnerId);
    revalidatePath("/erp/idcmap");
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
