import Link from "next/link";
import { loadErpData } from "@/lib/erp/repo";
import { partnerLedger } from "@/lib/erp/ledger";
import { partnerRunning } from "@/lib/erp/running";
import { partnersWithBalance } from "@/lib/erp/compute";
import { loadSuppliers } from "@/lib/erp/supplier";
import { formatDate, formatWon, todayKST } from "@/lib/erp/format";
import { PARTNER_KIND_LABEL } from "@/lib/erp/types";
import { DateRange, ReportShell, T, defaultRange } from "@/components/erp/report-shell";
import { LedgerSummary } from "@/components/erp/ledger-summary";
import { RunningTable } from "@/components/erp/running-table";

/** 기간 빠른 선택: [이름, 시작일, 종료일] */
function presets(today: string): [string, string, string][] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const pad = (n: number) => String(n).padStart(2, "0");
  const lastDay = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const monthStart = (yy: number, mm: number) => `${yy}-${pad(mm)}-01`;
  const monthEnd = (yy: number, mm: number) => `${yy}-${pad(mm)}-${pad(lastDay(yy, mm))}`;
  const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
  const back3 = new Date(Date.UTC(y, m - 3, 1));
  return [
    ["이번 달", monthStart(y, m), today],
    ["지난 달", monthStart(py, pm), monthEnd(py, pm)],
    ["최근 3개월", `${back3.getUTCFullYear()}-${pad(back3.getUTCMonth() + 1)}-01`, today],
    ["올해", `${y}-01-01`, today],
    ["작년", `${y - 1}-01-01`, `${y - 1}-12-31`],
  ];
}

export default async function PartnerLedgerReportPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; partner?: string; supplier?: string; all?: string }>;
}) {
  const sp = await searchParams;
  const { from, to } = defaultRange(sp);
  const [data, { supplier, suppliers }] = await Promise.all([loadErpData(), loadSuppliers(sp.supplier)]);
  const partnerId = Number(sp.partner) || null;
  const showAll = sp.all === "1";
  // 거래처 고르는 목록: 최근 거래한 곳이 위로
  const partners = partnersWithBalance(data)
    .filter((p) => p.active || p.id === partnerId)
    .sort((a, b) => (b.last_date ?? "").localeCompare(a.last_date ?? "") || a.name.localeCompare(b.name, "ko"));

  const ledger = partnerId ? partnerLedger(data, partnerId, from, to) : null;
  const running = partnerId && ledger?.partner ? partnerRunning(data, partnerId, from, to) : null;
  const p = ledger?.partner ?? null;

  // 거래처를 안 골랐으면 기간 요약 목록
  const summary = partnerId
    ? []
    : partners
        .map((x) => ({ p: x, l: partnerLedger(data, x.id, from, to) }))
        .filter(({ l }) => showAll || l.rows.length > 0 || l.carried !== 0);

  const href = (extra: Record<string, string>) => {
    const q = new URLSearchParams({ from, to, ...(partnerId ? { partner: String(partnerId) } : {}), ...extra });
    return `/erp/reports/partner-ledger?${q}`;
  };

  return (
    <ReportShell
      title="거래처원장"
      fileName={`거래처원장_${p?.name ?? "전체"}_${from}_${to}`}
      from={from}
      to={to}
      supplier={supplier}
      suppliers={suppliers}
      filters={
        <>
          <label className="flex min-w-56 flex-col gap-1">
            <span className="text-muted-foreground">거래처</span>
            <select key={partnerId ?? "all"} name="partner" defaultValue={partnerId ?? ""} className="h-9 rounded-md border bg-background px-2 text-base sm:text-sm">
              <option value="">전체 거래처 요약</option>
              {partners.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} · {PARTNER_KIND_LABEL[x.kind]}
                </option>
              ))}
            </select>
          </label>
          {/* 빠른 기간 버튼으로 옮겨 오면 입력칸도 새 값으로 (key) */}
          <DateRange key={`${from}_${to}`} from={from} to={to} />
          {!partnerId && (
            <label className="flex items-center gap-1.5 self-end pb-2">
              <input type="checkbox" name="all" value="1" defaultChecked={showAll} className="size-4" />
              <span className="text-muted-foreground">거래 없는 거래처도</span>
            </label>
          )}
          <div className="flex basis-full flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground">기간</span>
            {presets(todayKST()).map(([label, f, t]) => (
              <Link
                key={label}
                href={href({ from: f, to: t })}
                className={`rounded-md border px-2.5 py-1 text-xs hover:bg-accent ${f === from && t === to ? "border-primary bg-primary/10 font-medium" : ""}`}
              >
                {label}
              </Link>
            ))}
          </div>
        </>
      }
    >
      {partnerId && (!p || !running) ? (
        <p className="py-10 text-center text-neutral-500">거래처를 찾을 수 없어요.</p>
      ) : p && ledger && running ? (
        <>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
            <span className="text-base font-semibold">
              {p.name} <span className="text-[12px] font-normal text-neutral-500">{PARTNER_KIND_LABEL[p.kind]}</span>
            </span>
            <span className="print:hidden">
              <Link href="/erp/reports/partner-ledger" className="text-neutral-500 underline">
                ← 거래처 목록
              </Link>
            </span>
          </div>
          <LedgerSummary carried={ledger.carried} byKind={ledger.byKind} closing={ledger.closing} />
          <RunningTable carried={running.carried} rows={running.rows} closing={running.closing} payable={p.kind === "supplier"} />
        </>
      ) : summary.length === 0 ? (
        <p className="py-10 text-center text-neutral-500">이 기간에 거래한 거래처가 없어요.</p>
      ) : (
        <>
          <p className="mb-2 text-[13px] text-neutral-600">
            {formatDate(from)} ~ {formatDate(to)} · 거래처 {summary.length}곳 · 이름을 누르면 그 거래처의 원장(거래 하나하나와 잔액)이 나와요.
          </p>
          <table className={T.table}>
            <thead>
              <tr className={T.head}>
                <th className={T.th}>거래처</th>
                <th className={T.thr}>전기 이월</th>
                <th className={T.thr}>매출</th>
                <th className={T.thr}>매입</th>
                <th className={T.thr}>입금</th>
                <th className={T.thr}>출금</th>
                <th className={T.thr}>기말 잔액</th>
              </tr>
            </thead>
            <tbody>
              {summary.map(({ p: x, l }) => (
                <tr key={x.id} className={T.tr}>
                  <td className={T.td}>
                    <Link href={href({ partner: String(x.id) })} className="font-medium hover:underline">
                      {x.name}
                    </Link>
                  </td>
                  <td className={T.num}>{formatWon(l.carried)}</td>
                  <td className={T.num}>{formatWon(l.byKind.sale)}</td>
                  <td className={T.num}>{formatWon(l.byKind.purchase)}</td>
                  <td className={T.num}>{formatWon(l.byKind.receipt)}</td>
                  <td className={T.num}>{formatWon(l.byKind.payment)}</td>
                  <td className={`${T.num} font-medium`}>
                    {l.closing === 0 ? "0" : `${formatWon(Math.abs(l.closing))} ${l.closing > 0 ? "받을" : "줄"}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </ReportShell>
  );
}
