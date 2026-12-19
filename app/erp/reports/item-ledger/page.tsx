import Link from "next/link";
import { loadErpData } from "@/lib/erp/repo";
import { itemLedger, itemLedgerSummary } from "@/lib/erp/reports";
import { loadSuppliers } from "@/lib/erp/supplier";
import { formatDate, formatQty, formatWon } from "@/lib/erp/format";
import { VOUCHER_KIND_LABEL } from "@/lib/erp/types";
import { DateRange, ReportShell, T, defaultRange } from "@/components/erp/report-shell";

export default async function ItemLedgerPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; item?: string; supplier?: string; q?: string; all?: string }>;
}) {
  const sp = await searchParams;
  const { from, to } = defaultRange(sp);
  const [data, { supplier, suppliers }] = await Promise.all([loadErpData(), loadSuppliers(sp.supplier)]);
  const items = [...data.items].filter((i) => i.active || String(i.id) === sp.item).sort((a, b) => a.name.localeCompare(b.name, "ko"));
  const itemId = Number(sp.item) || null;
  const ledger = itemId ? itemLedger(data, itemId, from, to) : null;
  const name = ledger?.item?.name ?? "";
  // 품목을 안 골랐으면 품목 목록(기간 입고·출고, 마지막 거래, 현재고)
  const q = (sp.q ?? "").trim().toLowerCase();
  const showAll = sp.all === "1";
  const summary = itemId
    ? []
    : itemLedgerSummary(data, from, to)
        .filter((r) => (r.active || r.moves > 0) && (showAll || r.moves > 0) && (!q || `${r.name} ${r.spec ?? ""} ${r.group}`.toLowerCase().includes(q)))
        .sort((a, b) => (b.last?.date ?? "").localeCompare(a.last?.date ?? "") || a.name.localeCompare(b.name, "ko"));
  const listHref = `/erp/reports/item-ledger?from=${from}&to=${to}`;
  return (
    <ReportShell
      title={itemId ? "품목별 원장" : "품목원장"}
      fileName={`품목별원장_${name}_${from}_${to}`}
      from={from}
      to={to}
      supplier={supplier}
      suppliers={suppliers}
      filters={
        <>
          <DateRange from={from} to={to} />
          <label className="flex min-w-44 flex-col gap-1">
            <span className="text-muted-foreground">품목 찾기</span>
            <input name="q" defaultValue={sp.q ?? ""} placeholder="이름·규격·그룹" className="h-9 rounded-md border bg-background px-2 text-base sm:text-sm" />
          </label>
          <label className="flex items-center gap-1.5 self-end pb-2">
            <input type="checkbox" name="all" value="1" defaultChecked={showAll} className="size-4" />
            <span className="text-muted-foreground">거래 없는 품목도</span>
          </label>
          <label className="flex min-w-56 flex-col gap-1">
            <span className="text-muted-foreground">품목</span>
            <select name="item" defaultValue={itemId ?? ""} className="h-9 rounded-md border bg-background px-2 text-base sm:text-sm">
              <option value="">전체 품목 목록</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>{i.name}{i.spec ? ` (${i.spec})` : ""}{i.track_stock ? " · 재고관리" : ""}</option>
              ))}
            </select>
          </label>
        </>
      }
    >
      {!ledger ? (
        summary.length === 0 ? (
          <p className="py-10 text-center text-neutral-500">{q ? "찾는 품목이 없어요." : "아직 매입·매출된 품목이 없어요. [거래 없는 품목도]를 체크하면 전체 품목이 나와요."}</p>
        ) : (
          <>
            <p className="mb-2 text-[13px] text-neutral-600">
              품목 {summary.length}개 · 입고·출고는 {formatDate(from)} ~ {formatDate(to)} 기간 수량, 현재고는 지금까지 전체 매입 − 매출이에요. 품목 이름을 누르면 언제·누구에게·몇 개인지 나와요.
            </p>
            <table className={T.table}>
              <thead>
                <tr className={T.head}>
                  <th className={T.th}>품목</th>
                  <th className={T.th}>그룹</th>
                  <th className={T.thr}>입고(매입)</th>
                  <th className={T.thr}>출고(매출)</th>
                  <th className={T.th}>마지막 거래</th>
                  <th className={T.thr}>현재고</th>
                </tr>
              </thead>
              <tbody>
                {summary.map((r) => (
                  <tr key={r.id} className={T.tr}>
                    <td className={T.td}>
                      <Link href={`${listHref}&item=${r.id}`} className="font-medium hover:underline">
                        {r.name}
                      </Link>
                      {r.spec ? <span className="text-neutral-500"> ({r.spec})</span> : null}
                      {!r.active && <span className="text-neutral-500"> · 사용 안 함</span>}
                    </td>
                    <td className={T.td}>{r.group}</td>
                    <td className={T.num}>{r.inQty ? formatQty(r.inQty) : ""}</td>
                    <td className={T.num}>{r.outQty ? formatQty(r.outQty) : ""}</td>
                    <td className={`${T.td} whitespace-nowrap`}>
                      {r.last && (
                        <Link href={`/erp/vouchers/${r.last.id}`} className="hover:underline">
                          {formatDate(r.last.date).slice(2)} {VOUCHER_KIND_LABEL[r.last.kind as keyof typeof VOUCHER_KIND_LABEL]} {r.last.partner}
                        </Link>
                      )}
                    </td>
                    <td className={`${T.num} font-medium`}>{r.track_stock ? formatQty(r.stock) : <span className="font-normal text-neutral-400">관리 안 함</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )
      ) : (
        <>
          <p className="mb-2 text-[13px]">
            <Link href={listHref} className="mr-2 text-neutral-500 hover:underline print:hidden">← 품목 목록</Link>
            <b>{name}</b>
            {ledger.item?.spec ? ` · ${ledger.item.spec}` : ""}
            {ledger.item && !ledger.item.track_stock && " · 재고관리를 하지 않는 품목이라 재고는 참고용이에요"}
          </p>
          <table className={T.table}>
            <thead>
              <tr className={T.head}>
                <th className={T.th}>날짜</th>
                <th className={T.th}>구분</th>
                <th className={T.th}>거래처</th>
                <th className={T.thr}>입고</th>
                <th className={T.thr}>출고</th>
                <th className={T.thr}>단가</th>
                <th className={T.thr}>금액</th>
                <th className={T.thr}>재고</th>
              </tr>
            </thead>
            <tbody>
              <tr className={T.tr}>
                <td className={T.td} colSpan={7}>&lt; 전 기 이 월 &gt;</td>
                <td className={T.num}>{formatQty(ledger.carried)}</td>
              </tr>
              {ledger.rows.map((r, i) => (
                <tr key={`${r.voucher_id}-${i}`} className={T.tr}>
                  <td className={`${T.td} whitespace-nowrap`}>
                    <Link href={`/erp/vouchers/${r.voucher_id}`} className="hover:underline">{formatDate(r.date).slice(2)}</Link>
                  </td>
                  <td className={T.td}>{VOUCHER_KIND_LABEL[r.kind]}</td>
                  <td className={T.td}>{r.partner}</td>
                  <td className={T.num}>{r.inQty ? formatQty(r.inQty) : ""}</td>
                  <td className={T.num}>{r.outQty ? formatQty(r.outQty) : ""}</td>
                  <td className={T.num}>{formatWon(r.unit_price)}</td>
                  <td className={T.num}>{formatWon(r.amount)}</td>
                  <td className={`${T.num} font-medium`}>{formatQty(r.stock)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className={T.foot}>
                <td className={T.td} colSpan={3}>합계</td>
                <td className={T.num}>{formatQty(ledger.sum.inQty)}</td>
                <td className={T.num}>{formatQty(ledger.sum.outQty)}</td>
                <td colSpan={2} />
                <td className={T.num}>{formatQty(ledger.closing)}</td>
              </tr>
            </tfoot>
          </table>
        </>
      )}
    </ReportShell>
  );
}
