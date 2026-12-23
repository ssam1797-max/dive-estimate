"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { KindBadge } from "@/components/erp/kind-badge";
import { actionErrorText } from "@/lib/erp/action-error";
import { deleteReturnAction, updateReturnAction } from "@/lib/erp/actions";
import { formatDate, formatWon } from "@/lib/erp/format";
import { idcmapOrderUrl, PAYER_LABEL, statusLabel, type ReturnView, type ReturnVoucherView } from "@/lib/erp/returns";
import type { ReturnStatus } from "@/lib/erp/types";
import { cn } from "@/lib/utils";

/** 교환·반품 한 건: 원래 전표 ↔ 만들어진 전표, 진행 상태, 택배 기록 */
export function ReturnCard({ view: r, currentId }: { view: ReturnView; currentId?: number }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  const [f, setF] = React.useState({ address: r.address ?? "", courier: r.courier ?? "", tracking_no: r.tracking_no ?? "", note: r.note ?? "" });

  const run = async (job: () => Promise<{ ok: true } | { ok: false; error: string }>, done?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      const res = await job();
      if (!res.ok) return setError(res.error);
      done?.();
      router.refresh();
    } catch (e) {
      setError(actionErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  const cancel = () =>
    run(
      () => deleteReturnAction(r.id),
      () => {
        // 지금 보는 전표가 함께 지워지면 원래 전표로
        if (r.vouchers.some((v) => v.id === currentId)) router.push(r.source ? `/erp/vouchers/${r.source.id}` : "/erp/returns");
      }
    );

  const details: [string, string | null][] = [
    ["사유", r.reason],
    ["택배비", r.shipping_payer ? `${PAYER_LABEL[r.shipping_payer]} ${formatWon(r.shipping_fee)}원${r.shipping_settled ? " (잔액에 반영)" : " (기록만)"}` : null],
    ["반품 주소", r.address],
    ["송장", [r.courier, r.tracking_no].filter(Boolean).join(" ") || null],
    ["메모", r.note],
  ];

  return (
    <section aria-label={`${r.type === "exchange" ? "교환" : "반품"} ${r.return_date}`} className="rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <b>{r.type === "exchange" ? "교환" : "반품"} · {formatDate(r.return_date)}</b>
        {r.idcmap_refund_id ? (
          <a href={idcmapOrderUrl(r.idcmap_order_no)} target="_blank" rel="noreferrer" className="text-xs text-primary underline underline-offset-2">
            IDC맵에서 처리한 건 ({r.idcmap_order_no})
          </a>
        ) : (
        <div className="flex flex-wrap gap-1" role="group" aria-label="진행 상태">
          {(["open", "received", "done"] as ReturnStatus[]).map((s) => (
            <button
              key={s}
              type="button"
              disabled={busy}
              aria-pressed={r.status === s}
              onClick={() => r.status !== s && run(() => updateReturnAction(r.id, { status: s }))}
              className={cn("rounded-md border px-2 py-1 text-xs", r.status === s ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent")}
            >
              {statusLabel(r.source?.kind, r.type, s)}
            </button>
          ))}
        </div>
        )}
        <div className="ml-auto flex gap-1">
          <Button variant="ghost" size="sm" onClick={() => setEditing((x) => !x)}>{editing ? "닫기" : "송장·메모 고치기"}</Button>
          {!r.idcmap_refund_id && <Button variant="ghost" size="sm" className="text-destructive" disabled={busy} onClick={() => setConfirm(true)}>취소하기</Button>}
        </div>
      </div>
      <ul className="mt-2 space-y-1">
        {r.source && <VoucherRow v={r.source} tag="원래" current={r.source.id === currentId} />}
        {r.vouchers.map((v) => (
          <VoucherRow key={v.id} v={v} tag="새 전표" current={v.id === currentId} />
        ))}
      </ul>
      {editing ? (
        <form
          className="mt-3 grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => updateReturnAction(r.id, f), () => setEditing(false));
          }}
        >
          {([["courier", "택배사"], ["tracking_no", "송장번호"], ["address", "반품 주소"], ["note", "메모"]] as const).map(([k, label]) => (
            <label key={k} className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">{label}</span>
              <Input value={f[k]} onChange={(e) => setF((p) => ({ ...p, [k]: e.target.value }))} />
            </label>
          ))}
          <Button type="submit" size="sm" className="w-fit" disabled={busy}>저장</Button>
        </form>
      ) : (
        <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {details.filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="flex gap-1">
              <dt className="text-muted-foreground">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {error && <p className="mt-2 text-destructive">{error}</p>}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="이 교환·반품을 취소할까요?"
        description={`새로 만들어진 전표 ${r.vouchers.length}장이 함께 지워지고 잔액과 재고가 원래대로 돌아가요. 원래 전표는 그대로예요. 되돌릴 수 없어요.`}
        confirmLabel="교환·반품 취소"
        onConfirm={cancel}
      />
    </section>
  );
}

function VoucherRow({ v, tag, current }: { v: ReturnVoucherView; tag: string; current: boolean }) {
  const text = `${v.voucher_date.slice(5).replace("-", "/")} ${v.voucher_no}번 ${v.partner}`;
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className="w-12 shrink-0 text-xs text-muted-foreground">{tag}</span>
      <KindBadge kind={v.kind} />
      {current ? <span className="font-medium">{text} (지금 보는 전표)</span> : <Link href={`/erp/vouchers/${v.id}`} className="underline underline-offset-2">{text}</Link>}
      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={v.lines.join(", ")}>{v.lines.join(", ")}</span>
      <span className="tabular-nums">{formatWon(v.total)}원</span>
    </li>
  );
}
