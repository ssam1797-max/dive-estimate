import { loadErpData } from "@/lib/erp/repo";
import Link from "next/link";
import { itemsWithStock, partnersWithBalance, priceHistory, recentPrices, recentVouchers, voucherTotals } from "@/lib/erp/compute";
import { formatWon, todayKST } from "@/lib/erp/format";
import { VOUCHER_KINDS, VOUCHER_KIND_LABEL, type VoucherKind } from "@/lib/erp/types";
import { VoucherForm } from "@/components/erp/voucher-form";

export default async function NewVoucherPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; partner?: string; date?: string; saved?: string; lock?: string; back?: string }>;
}) {
  const sp = await searchParams;
  const data = await loadErpData();
  const kind = VOUCHER_KINDS.includes(sp.kind as VoucherKind) ? (sp.kind as VoucherKind) : "sale";
  // 방금 저장한 전표(저장 후 빈 화면으로 돌아왔을 때 안내)
  const savedId = sp.saved ? Number(sp.saved) : null;
  // 현황 날짜 목록에서 열면 날짜(·거래처)를 고정하고, 저장 뒤 그 목록으로 돌아간다
  const lock = (sp.lock ?? "").split(",");
  const backHref = sp.back && /^\/erp(\?|\/|$)/.test(sp.back) && !sp.back.startsWith("//") ? sp.back : null;
  const saved = savedId ? voucherTotals(data).get(savedId) : undefined;
  const savedPartner = saved?.partner_id != null ? data.partners.find((p) => p.id === saved.partner_id)?.name : null;
  return (
    <>
      {saved && (
        <p className="mb-4 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 print:hidden dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
          저장했어요 — {VOUCHER_KIND_LABEL[saved.kind]} {savedPartner ?? ""} {formatWon(saved.total)}원.{" "}
          <Link className="font-medium underline" href={`/erp/vouchers/${saved.id}`}>방금 전표 보기·출력</Link>
        </p>
      )}
    <VoucherForm
      key={sp.saved ?? "new"}
      partners={partnersWithBalance(data)}
      items={itemsWithStock(data)}
      recent={recentPrices(data)}
      recentVouchers={recentVouchers(data)}
      history={priceHistory(data)}
        groups={data.groups}
      defaultDate={/^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : todayKST()}
      defaultKind={kind}
      defaultPartnerId={sp.partner ? Number(sp.partner) : null}
      lockDate={lock.includes("date") && !!sp.date}
      lockPartner={lock.includes("partner") && !!sp.partner}
      backHref={backHref}
    />
    </>
  );
}
