"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { createIdcmapPartnerAction, importIdcmapAction, linkIdcmapItemAction, linkIdcmapPartnerAction } from "@/lib/erp/idcmap-actions";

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
                : {
                    ok: true,
                    text: `전표 ${r.imported}건을 썼어요${r.partnersCreated ? ` · 새 거래처 ${r.partnersCreated}곳` : ""}${r.itemsCreated ? ` · 새 품목 ${r.itemsCreated}개` : ""}${r.skipped ? ` · 이미 있던 ${r.skipped}건은 건너뜀` : ""}${r.held ? ` · 거래처를 골라 주세요 ${r.held}건 (${r.notes.join(", ")})` : ""}`,
                  },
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

/** 아직 연결 안 된 IDC맵 거래처 → 기존 거래처 고르기(연결표에 저장) 또는 지금 새로 만들기 */
export function IdcmapPartnerLink({
  idcmapKey,
  suggested,
  partners,
  candidates,
  candidateLabel = "같은 이름",
  name,
}: {
  idcmapKey: string;
  /** IDC맵 쪽 거래처 이름 (새로 만들 때 이 이름) */
  name: string;
  suggested: number | null;
  partners: { id: number; name: string; kind: string }[];
  /** 이름이 같거나 비슷한 거래처 — 버튼으로 바로 연결 + 목록 맨 위 */
  candidates?: { id: number; name: string }[];
  candidateLabel?: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(suggested ? String(suggested) : "");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const candidateIds = new Set((candidates ?? []).map((c) => c.id));
  const partnerOptions: ComboboxOption[] = [
    ...(candidates ?? []).map((p) => ({ value: String(p.id), label: `${p.name} (#${p.id})`, group: candidateLabel, rank: 0 })),
    ...partners.filter((p) => !candidateIds.has(p.id)).map((p) => ({ value: String(p.id), label: p.name, group: candidates?.length ? "전체" : undefined })),
  ];
  const run = (fn: () => Promise<{ ok: boolean; error: string | null }>) =>
    start(async () => {
      const r = await fn();
      setError(r.ok ? null : r.error);
      router.refresh();
    });
  return (
    <span className="flex flex-wrap items-center gap-2">
      {!!candidates?.length && (
        <span className="flex w-full flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
          <span>혹시 이 거래처인가요?</span>
          {candidates.map((c) => (
            <Button key={c.id} type="button" size="sm" disabled={pending} onClick={() => run(() => linkIdcmapPartnerAction(idcmapKey, c.id))}>
              {c.name}
              {candidates.some((o) => o.id !== c.id && o.name === c.name) && ` (#${c.id})`}
            </Button>
          ))}
          <span className="text-xs">아니면 아래에서 다른 거래처를 고르거나 [새로 만들기]를 누르세요.</span>
        </span>
      )}
      {/* 이름(초성)으로 찾아 고르기 — 같은·비슷한 이름 거래처는 맨 위 묶음 */}
      <Combobox
        options={partnerOptions}
        value={value}
        onChange={setValue}
        placeholder="기존 거래처 고르기…"
        searchPlaceholder="거래처 이름 검색 (초성 가능)"
        emptyMessage="찾는 거래처가 없어요."
        className="w-72 max-w-full"
      />
      <Button type="button" size="sm" variant="outline" disabled={pending || !value} onClick={() => run(() => linkIdcmapPartnerAction(idcmapKey, Number(value)))}>
        연결
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() => {
          if (window.confirm(`'${name}' 이름으로 새 거래처를 만들고 연결할까요?\n(이름이 틀렸으면 취소하고 IDC맵 매입·매출 기록에서 먼저 고쳐 주세요)`)) run(() => createIdcmapPartnerAction(idcmapKey));
        }}
      >
        새로 만들기
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}

/** 이미 연결된 key 연결 해제 */
export function IdcmapPartnerUnlink({ idcmapKey }: { idcmapKey: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await linkIdcmapPartnerAction(idcmapKey, null);
            setError(r.ok ? null : r.error);
            router.refresh();
          })
        }
      >
        {pending ? "해제 중…" : "연결 해제"}
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}

/** 아직 연결 안 된 장비 → 기존 품목에 연결 (안 고르면 가져올 때 새 품목) / 연결 해제 */
export function IdcmapItemLink({ idcmapKey, items, linked = false }: { idcmapKey: string; items?: { id: number; name: string }[]; linked?: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (itemId: number | null) =>
    start(async () => {
      const r = await linkIdcmapItemAction(idcmapKey, itemId);
      setError(r.ok ? null : r.error);
      router.refresh();
    });
  if (linked) {
    return (
      <span className="inline-flex items-center gap-2">
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(null)}>
          {pending ? "해제 중…" : "연결 해제"}
        </Button>
        {error && <span className="text-xs text-destructive">{error}</span>}
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      {/* 품목 이름(초성)으로 찾아 고르기 */}
      <Combobox
        options={(items ?? []).map((p) => ({ value: String(p.id), label: p.name }))}
        value={value}
        onChange={setValue}
        placeholder="기존 품목 고르기…"
        searchPlaceholder="품목 이름 검색 (예: 서비스키트, ㅅㅂㅅㅋㅌ)"
        emptyMessage="찾는 품목이 없어요."
        className="w-80 max-w-full"
      />
      <Button type="button" size="sm" variant="outline" disabled={pending || !value} onClick={() => run(Number(value))}>
        연결
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}
