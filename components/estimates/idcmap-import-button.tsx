"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

type Result = { created: { orderNo: string; estimateNumber: string }[]; cancelled: string[]; receiversCreated: number; error?: string };

/** 보관함 [IDC맵 주문 가져오기] — 관리자만. 10분마다 자동으로도 가져옴 (00036) */
export function IdcmapImportButton() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ text: string; error?: boolean } | null>(null);

  const run = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/estimates/idcmap-import", { method: "POST" });
      const data = (await res.json().catch(() => null)) as Result | null;
      if (!data) throw new Error(`가져오기 실패 (${res.status})`);
      if (data.error) throw new Error(data.error);
      const parts: string[] = [];
      if (data.created.length) parts.push(`새 견적서 ${data.created.length}장 (${data.created.map((c) => `${c.orderNo} → ${c.estimateNumber}`).join(", ")})`);
      if (data.cancelled.length) parts.push(`취소 반영 ${data.cancelled.length}장`);
      if (data.receiversCreated) parts.push(`새 공급받는자 ${data.receiversCreated}명`);
      setMessage({ text: parts.length ? parts.join(" · ") : "새로 가져올 IDC맵 주문이 없어요." });
      if (data.created.length || data.cancelled.length) router.refresh();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "가져오기 실패", error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <Button type="button" variant="outline" size="sm" onClick={run} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <Download />}
        IDC맵 주문 가져오기
      </Button>
      {message && <p className={message.error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{message.text}</p>}
    </div>
  );
}
