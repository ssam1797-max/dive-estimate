import { previewImport, recentRuns, IDCMAP_KIND_LABEL } from "@/lib/erp/idcmap";
import { formatWon } from "@/lib/erp/format";
import { IdcmapImportButton, IdcmapPartnerLink } from "@/components/erp/idcmap-import";

export const metadata = { title: "IDC맵 가져오기 · 장부" };

/**
 * IDC맵 강사 주문 매입·매출 가져오기 (00035)
 * 미리보기(가져올 거래·새 거래처) → [IDC맵에서 가져오기]. 매월 1일 09:00 자동으로도 가져옴
 */
export default async function IdcmapImportPage() {
  let preview: Awaited<ReturnType<typeof previewImport>> | null = null;
  let loadError: string | null = null;
  try {
    preview = await previewImport();
  } catch (e) {
    loadError = e instanceof Error ? e.message : String(e);
  }
  const runs = await recentRuns().catch(() => []);

  return (
    <main className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">IDC맵 강사 주문 가져오기</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          IDC맵(idcmap.kr) 강사 전용 주문에서 생긴 거래를 전표로 가져와요 — 입금 확인 = 매출 + 입금, 발주 완료 = 매입, 환불 완료 = 반품(매출 −) + 출금. 금액은 부가세 포함·면세(부가세 0).
          매월 1일 오전 9시에 자동으로 가져오고, 아래 버튼으로 언제든 가져올 수 있어요. 같은 거래는 두 번 들어가지 않아요.
        </p>
      </div>

      {loadError ? (
        <p className="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">IDC맵에서 읽지 못했어요: {loadError}</p>
      ) : preview && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <IdcmapImportButton count={preview.events.length} />
            <span className="text-sm text-muted-foreground">
              가져올 거래 <strong className="text-foreground">{preview.events.length}건</strong>
              {preview.unlinked.length > 0 && <> · 처음 보는 거래처 {preview.unlinked.length}곳</>}
            </span>
          </div>

          {preview.unlinked.length > 0 && (
            <section className="space-y-2 rounded-lg border p-4">
              <h2 className="font-medium">처음 보는 거래처</h2>
              <p className="text-xs text-muted-foreground">
                이미 장부에 있는 거래처면 골라서 [연결]하세요(예: 퐁당닷컴). 그대로 두면 가져올 때 새 거래처로 만들어요(이름·연락처는 나중에 고칠 수 있어요).
              </p>
              <ul className="divide-y">
                {preview.unlinked.map((u) => (
                  <li key={u.key} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                    <span className="min-w-40 font-medium">
                      {u.name} <span className="text-xs text-muted-foreground">({u.type === "instructor" ? "강사" : "공급처"})</span>
                    </span>
                    <IdcmapPartnerLink idcmapKey={u.key} suggested={u.suggested} partners={preview!.partners} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {preview.events.length > 0 && (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">날짜</th>
                    <th className="px-3 py-2">구분</th>
                    <th className="px-3 py-2">IDC맵 주문</th>
                    <th className="px-3 py-2">거래처</th>
                    <th className="px-3 py-2">품목</th>
                    <th className="px-3 py-2 text-right">금액</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {preview.events.map((e) => (
                    <tr key={e.id} className="align-top">
                      <td className="px-3 py-2 whitespace-nowrap tabular-nums">{e.event_date}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{IDCMAP_KIND_LABEL[e.kind]}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{e.order_no}</td>
                      <td className="px-3 py-2">
                        {e.partner_name}
                        {preview!.linked[e.partner_key] && <span className="ml-1 text-xs text-muted-foreground">→ {preview!.linked[e.partner_key]}</span>}
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {e.lines.map((l, i) => (
                          <div key={i}>
                            {l.name}
                            {l.qty !== 1 && ` ×${l.qty}`}
                            {l.cost_unknown && <span className="ml-1 rounded bg-amber-100 px-1 text-amber-900">원가는 장비 원가로</span>}
                          </div>
                        ))}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">{formatWon(e.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <section className="space-y-2">
        <h2 className="font-medium">최근 가져오기</h2>
        {runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">아직 없어요.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {runs.map((r) => (
              <li key={r.id} className={r.error ? "text-destructive" : undefined}>
                {new Date(r.ran_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} · {r.mode === "auto" ? "자동" : "버튼"} · 전표 {r.imported}건
                {r.skipped > 0 && ` · 이미 있음 ${r.skipped}건`}
                {r.partners_created > 0 && ` · 새 거래처 ${r.partners_created}곳`}
                {r.error && ` · 오류: ${r.error}`}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
