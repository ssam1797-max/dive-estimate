import { previewImport, recentRuns, IDCMAP_KIND_LABEL } from "@/lib/erp/idcmap";
import { formatWon } from "@/lib/erp/format";
import { IdcmapImportButton, IdcmapItemLink, IdcmapPartnerLink, IdcmapPartnerUnlink } from "@/components/erp/idcmap-import";

export const metadata = { title: "IDC맵 가져오기 · 장부" };

/** 30분 안에 연결된 key ('방금 연결' 표시) */
const isRecent = (at: string) => Date.now() - new Date(at).getTime() < 30 * 60 * 1000;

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
          IDC맵(idcmap.kr) 강사 전용 주문에서 생긴 거래를 전표로 가져와요 — 입금 확인 = 매출 + 입금, 발주 완료 = 매입, 환불 완료 = 반품(매출 −) + 출금, 공급처 송금 기록 = 그 공급처 출금. 금액은 부가세 포함·면세(부가세 0).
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

          {preview.held > 0 && (
            <p className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
              거래처를 골라 주세요 <strong>{preview.held}건</strong> — 이름이 같거나 비슷한 거래처가 있어요. 아래에서 고르기 전까지는 가져올 때 건너뛰어요.
            </p>
          )}

          {preview.unlinked.length > 0 && (
            <section className="space-y-2 rounded-lg border p-4">
              <h2 className="font-medium">아직 연결 안 된 거래처</h2>
              <p className="text-xs text-muted-foreground">
                가져올 때 이렇게 돼요 — ① 연결된 거래처 ② 사업자번호가 같은 거래처 1곳 ③ 이름이 같은 거래처 1곳(공백·(주)·주식회사 무시) ④ 이름이 비슷한 거래처가 있으면 멈추고 물어봄 ⑤ 없으면 새 거래처.
                다르게 하려면 기존 거래처를 골라 [연결]하거나 [새로 만들기]를 누르세요. 연결하거나 만들면 이 목록에서 빠지고 아래 &apos;이미 연결된 IDC맵 거래처&apos;로 옮겨져요.
                거래처 이름(예: 관리자 이메일)이 틀렸으면 여기가 아니라 IDC맵 매입·매출 기록의 [수정]에서 먼저 고쳐 주세요.
              </p>
              <ul className="divide-y">
                {preview.unlinked.map((u) => (
                  <li key={u.key} className="space-y-1 py-2 text-sm">
                    <div className="flex flex-wrap items-baseline gap-x-3">
                      <span className="font-medium">
                        {u.name} <span className="text-xs text-muted-foreground">({u.type === "instructor" ? "강사" : "공급처"} · 거래 {u.events}건)</span>
                      </span>
                      {u.plan.action === "link" && (
                        <span className="text-emerald-700">
                          → 기존 거래처 <strong>{u.plan.partnerName}</strong>에 연결{u.plan.by === "biz_no" ? " (사업자번호 같음)" : " (이름 같음)"}
                        </span>
                      )}
                      {u.plan.action === "create" && <span className="text-muted-foreground">→ 새 거래처로 만듦</span>}
                      {u.plan.action === "ambiguous" && <span className="font-medium text-amber-700">→ {u.plan.reason === "same" ? `같은 이름 ${u.plan.candidates.length}곳` : "비슷한 거래처가 있어요"} — 골라 주세요</span>}
                      <span className="text-xs text-muted-foreground break-all">{u.key}</span>
                    </div>
                    <IdcmapPartnerLink
                      idcmapKey={u.key}
                      name={u.name}
                      suggested={u.plan.action === "link" ? u.plan.partnerId : null}
                      partners={preview!.partners}
                      candidates={u.plan.action === "ambiguous" ? u.plan.candidates : undefined}
                      candidateLabel={u.plan.action === "ambiguous" && u.plan.reason === "similar" ? "비슷한 이름" : "같은 이름"}
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {preview.newItems.length > 0 && (
            <section className="space-y-2 rounded-lg border p-4">
              <h2 className="font-medium">아직 연결 안 된 품목 {preview.newItems.length}개</h2>
              <p className="text-xs text-muted-foreground">
                가져올 때 아래 이름으로 새 품목을 만들어요(면세·재고 관리, 매입가 = 장비 원가, 판매가 = 강사가, 소비가 = 정가). 색·사이즈는 전표 줄 적요로 들어가요.
                이미 장부에 같은 품목이 있으면 골라서 [연결]하세요 — 다음부터는 자동으로 그 품목으로 들어가요.
              </p>
              <ul className="divide-y">
                {preview.newItems.map((it) => (
                  <li key={it.key} className="space-y-1 py-2 text-sm">
                    <div className="flex flex-wrap items-baseline gap-x-3">
                      <span className="font-medium">{it.lineName}</span>
                      <span className="text-muted-foreground">
                        → 새 품목 <strong className="text-foreground">{it.itemName}</strong>
                        {it.lines > 1 && ` (줄 ${it.lines}개)`}
                      </span>
                    </div>
                    <IdcmapItemLink idcmapKey={it.key} items={preview!.items} />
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

      {preview && preview.linkedKeys.length > 0 && (
        <details className="rounded-lg border p-4" open={preview.linkedKeys.some((k) => isRecent(k.createdAt))}>
          <summary className="cursor-pointer font-medium">이미 연결된 IDC맵 거래처 {preview.linkedKeys.length}개</summary>
          <p className="mt-2 text-xs text-muted-foreground">
            IDC맵 거래처 key → 장부 거래처. 잘못 붙은 연결(예: 관리자 계정 user:… 가 다른 거래처에 붙음)은 [연결 해제]하면 다음 가져오기 때 다시 찾아요. 이미 쓴 전표는 그대로예요.
          </p>
          <ul className="mt-2 divide-y text-sm">
            {preview.linkedKeys.map((k) => (
              <li key={k.key} className="flex flex-wrap items-center gap-x-3 py-1.5">
                <span className="font-medium">{k.partnerName}</span>
                {isRecent(k.createdAt) && <span className="rounded bg-emerald-100 px-1.5 text-xs text-emerald-800">방금 연결</span>}
                <span className="text-xs text-muted-foreground break-all">{k.key}</span>
                <IdcmapPartnerUnlink idcmapKey={k.key} />
              </li>
            ))}
          </ul>
        </details>
      )}

      {preview && preview.linkedItems.length > 0 && (
        <details className="rounded-lg border p-4" open={preview.linkedItems.some((k) => isRecent(k.createdAt))}>
          <summary className="cursor-pointer font-medium">이미 연결된 IDC맵 품목 {preview.linkedItems.length}개</summary>
          <p className="mt-2 text-xs text-muted-foreground">IDC맵 장비·교재 → 장부 품목. 연결을 바꿔도 이미 쓴 전표는 그대로예요(전표에서 직접 고쳐 주세요).</p>
          <ul className="mt-2 divide-y text-sm">
            {preview.linkedItems.map((k) => (
              <li key={k.key} className="flex flex-wrap items-center gap-x-3 py-1.5">
                <span className="font-medium">{k.itemName}</span>
                {isRecent(k.createdAt) && <span className="rounded bg-emerald-100 px-1.5 text-xs text-emerald-800">방금 연결</span>}
                <span className="text-xs text-muted-foreground break-all">{k.key}</span>
                <IdcmapItemLink idcmapKey={k.key} linked />
              </li>
            ))}
          </ul>
        </details>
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
                {!!r.items_created && ` · 새 품목 ${r.items_created}개`}
                {!!r.held && <span className="text-amber-700"> · 건너뜀 {r.held}건</span>}
                {r.note && <span className="text-amber-700"> · {r.note}</span>}
                {r.error && ` · 오류: ${r.error}`}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
