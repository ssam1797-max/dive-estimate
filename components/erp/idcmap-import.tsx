"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { importIdcmapAction, linkIdcmapPartnerAction } from "@/lib/erp/idcmap-actions";

/** [IDC맵에서 가져오기] */
export function IdcmapImportButton({ count }: { count: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        disabled={pending || count === 0}
        onClick={() =>
          start(async () => {
            const r = await importIdcmapAction();
            setMessage(
              r.error
                ? { ok: false, text: `멈췄어요 (전표 ${r.imported}건까지 반영): ${r.error}` }
                : { ok: true, text: `전표 ${r.imported}건을 썼어요${r.partnersCreated ? ` · 새 거래처 ${r.partnersCreated}곳` : ""}${r.skipped ? ` · 이미 있던 ${r.skipped}건은 건너뜀` : ""}` },
            );
            router.refresh();
          })
        }
      >
        {pending ? "가져오는 중…" : "IDC맵에서 가져오기"}
      </Button>
      {message && <span className={message.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>{message.text}</span>}
    </div>
  );
}

/** 처음 보는 IDC맵 거래처 → 기존 거래처에 연결 */
export function IdcmapPartnerLink({
  idcmapKey,
  suggested,
  partners,
}: {
  idcmapKey: string;
  suggested: number | null;
  partners: { id: number; name: string; kind: string }[];
}) {
  const router = useRouter();
  const [value, setValue] = useState(suggested ? String(suggested) : "");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex flex-wrap items-center gap-2">
      <select value={value} onChange={(e) => setValue(e.target.value)} className="h-8 max-w-72 rounded-md border bg-background px-2 text-sm" aria-label="연결할 거래처">
        <option value="">새 거래처로 만들기</option>
        {partners.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={pending || !value}
        onClick={() =>
          start(async () => {
            const r = await linkIdcmapPartnerAction(idcmapKey, value ? Number(value) : null);
            setError(r.ok ? null : r.error);
            router.refresh();
          })
        }
      >
        연결
      </Button>
      {suggested && <span className="text-xs text-muted-foreground">이름이 같은 거래처를 골라 뒀어요</span>}
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}
