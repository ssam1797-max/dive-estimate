"use client";

import * as React from "react";
import { actionErrorText } from "@/lib/erp/action-error";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { changeLinesAction, changeVouchersAction, deleteVouchersAction } from "@/lib/erp/actions";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { consumerDiscountText, formatQty, formatWon } from "@/lib/erp/format";
import { parseQty, qtyChangeError } from "@/lib/erp/line-qty";
import { VOUCHER_KIND_LABEL, type VoucherKind } from "@/lib/erp/types";
import { KindBadge } from "@/components/erp/kind-badge";

export type DayVoucher = {
  id: number;
  date: string;
  no: number;
  kind: VoucherKind;
  partner: string;
  partnerId?: number | null;
  /** 그 거래처의 현재 잔액 (+ 받을 돈, − 줄 돈) */
  partnerBalance?: number | null;
  /** 매출·매입·견적 전표의 줄 (목록에서 단가·수량 바로 고치기) */
  lines?: { lineNo: number; name: string; qty: number; unitPrice: number; consumerPrice?: number | null; hasItem?: boolean }[];
  summary: string;
  /** 전표 적요(메모) — 품목 줄이 있어도 목록에 함께 보여준다 */
  memo?: string | null;
  total: number;
};

const DOT: Record<VoucherKind, string> = {
  sale: "bg-sky-600",
  purchase: "bg-amber-500",
  receipt: "bg-emerald-600",
  payment: "bg-rose-600",
  card_receipt: "bg-violet-600",
  estimate: "bg-slate-400",
};

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

/**
 * 경영박사 메인 달력: 거래가 있는 날은 점, 날짜를 누르면 그날 전표 목록,
 * 목록에서 골라 날짜·종류(매출↔매입, 입금↔출금)를 한꺼번에 바꿀 수 있다.
 */
export function CalendarBoard({
  month,
  today,
  selectedDay,
  vouchers,
  savedId = null,
}: {
  savedId?: number | null; // 전표 수정 화면에서 저장하고 돌아왔을 때 그 전표
  month: string; // YYYY-MM
  today: string; // YYYY-MM-DD
  selectedDay: string | null;
  vouchers: DayVoucher[]; // 이 달의 전표(견적 포함)
}) {
  const router = useRouter();
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = first.getUTCDay();
  const byDay = React.useMemo(() => {
    const map = new Map<string, DayVoucher[]>();
    for (const v of vouchers) {
      const arr = map.get(v.date) ?? [];
      arr.push(v);
      map.set(v.date, arr);
    }
    return map;
  }, [vouchers]);

  const go = (params: { month?: string; day?: string | null }) => {
    const sp = new URLSearchParams();
    sp.set("month", params.month ?? month);
    const d = params.day === undefined ? selectedDay : params.day;
    if (d) sp.set("day", d);
    router.push(`/erp?${sp.toString()}`, { scroll: false });
  };
  const shift = (delta: number) => {
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    go({ month: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`, day: null });
  };

  const cells: (string | null)[] = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= days; d++) cells.push(`${month}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);

  const dayList = selectedDay ? (byDay.get(selectedDay) ?? []) : [];

  return (
    <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="rounded-lg border p-3">
        <div className="mb-2 flex items-center justify-between">
          <button type="button" aria-label="이전 달" onClick={() => shift(-1)} className="flex size-9 items-center justify-center rounded-md hover:bg-accent">
            <ChevronLeft className="size-5" />
          </button>
          <div className="flex items-center gap-2">
            <span className="text-lg font-semibold tabular-nums">
              {y}년 {m}월
            </span>
            {month !== today.slice(0, 7) && (
              <button type="button" onClick={() => go({ month: today.slice(0, 7), day: today })} className="rounded-md border px-2 py-0.5 text-xs hover:bg-accent">
                오늘
              </button>
            )}
          </div>
          <button type="button" aria-label="다음 달" onClick={() => shift(1)} className="flex size-9 items-center justify-center rounded-md hover:bg-accent">
            <ChevronRight className="size-5" />
          </button>
        </div>
        <div className="grid grid-cols-7 text-center text-xs text-muted-foreground">
          {WEEK.map((w, i) => (
            <div key={w} className={cn("py-1", i === 0 && "text-rose-600", i === 6 && "text-sky-600")}>{w}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {cells.map((d, i) => {
            if (!d) return <div key={`e${i}`} />;
            const list = byDay.get(d) ?? [];
            const kinds = [...new Set(list.map((v) => v.kind))];
            const isSel = d === selectedDay;
            const isToday = d === today;
            const dow = i % 7;
            return (
              <button
                key={d}
                type="button"
                onClick={() => go({ day: d })}
                aria-pressed={isSel}
                aria-label={`${Number(d.slice(8))}일${list.length ? `, 거래 ${list.length}건` : ""}`}
                className={cn(
                  "flex h-14 flex-col items-center justify-start rounded-md pt-1.5 text-sm transition-colors hover:bg-accent",
                  isSel && "bg-primary text-primary-foreground hover:bg-primary/90",
                  !isSel && isToday && "ring-1 ring-primary"
                )}
              >
                <span className={cn("tabular-nums", !isSel && dow === 0 && "text-rose-600", !isSel && dow === 6 && "text-sky-600")}>
                  {Number(d.slice(8))}
                </span>
                {list.length > 0 && (
                  <span className="mt-1 flex gap-0.5">
                    {kinds.slice(0, 4).map((k) => (
                      <span key={k} className={cn("size-1.5 rounded-full", isSel ? "bg-primary-foreground" : DOT[k])} />
                    ))}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-muted-foreground">
          {(["sale", "purchase", "receipt", "payment", "estimate"] as VoucherKind[]).map((k) => (
            <span key={k} className="flex items-center gap-1">
              <span className={cn("size-1.5 rounded-full", DOT[k])} />
              {VOUCHER_KIND_LABEL[k]}
            </span>
          ))}
        </div>
      </div>

      <DayPanel key={selectedDay ?? "none"} day={selectedDay} month={month} list={dayList} savedId={savedId} />
    </section>
  );
}

function DayPanel({ day, month, list, savedId }: { day: string | null; month: string; list: DayVoucher[]; savedId: number | null }) {
  const router = useRouter();
  const [picked, setPicked] = React.useState<Set<number>>(new Set());
  const [newDate, setNewDate] = React.useState(day ?? "");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [confirmDel, setConfirmDel] = React.useState(false);
  // 단가 바로 고치기: `${전표id}:${줄번호}` → 새 단가
  const [prices, setPrices] = React.useState<Map<string, number>>(new Map());
  // 수량 바로 고치기: 적는 중인 글자 그대로 (예: "-", "1.")
  const [qtys, setQtys] = React.useState<Map<string, string>>(new Map());
  const [priceBusy, setPriceBusy] = React.useState(false);
  const [priceMsg, setPriceMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  if (!day) {
    return (
      <div className="flex items-center justify-center rounded-lg border p-6 text-sm text-muted-foreground">
        달력에서 날짜를 누르면 그날 거래가 여기에 나와요.
      </div>
    );
  }

  const pickedList = list.filter((v) => picked.has(v.id));
  const allItems = pickedList.length > 0 && pickedList.every((v) => v.kind === "sale" || v.kind === "purchase" || v.kind === "estimate");
  const allMoney = pickedList.length > 0 && pickedList.every((v) => v.kind === "receipt" || v.kind === "payment");
  const toggle = (id: number) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const run = async (change: { date?: string; kind?: VoucherKind }, label: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await changeVouchersAction([...picked], change);
      if (!res.ok) return setMsg({ ok: false, text: res.error });
      setMsg({ ok: true, text: `${res.id}건을 ${label}(으)로 바꿨어요.` });
      setPicked(new Set());
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: actionErrorText(e, "변경") });
    } finally {
      setBusy(false);
    }
  };

  const removePicked = async () => {
    const ids = [...picked];
    const res = await deleteVouchersAction(ids);
    // 확인 창 안에 오류를 보여주도록 던진다
    if (!res.ok) throw new Error(res.error);
    setMsg({ ok: true, text: `${res.id}건을 삭제했어요.` });
    setPicked(new Set());
    router.refresh();
  };

  const lineOf = (k: string) => {
    const [vid, no] = k.split(":").map(Number);
    return list.find((v) => v.id === vid)?.lines?.find((l) => l.lineNo === no);
  };
  const changedPrices = [...prices.entries()].filter(([k, p]) => lineOf(k)?.unitPrice !== p);
  const changedQtys = [...qtys.entries()].filter(([k, q]) => parseQty(q) !== lineOf(k)?.qty);
  const changedKeys = [...new Set([...changedPrices, ...changedQtys].map(([k]) => k))];
  const changedText = [changedPrices.length && `단가 ${changedPrices.length}줄`, changedQtys.length && `수량 ${changedQtys.length}줄`].filter(Boolean).join(" · ");
  const setPrice = (vid: number, no: number, raw: string) =>
    setPrices((prev) => {
      const next = new Map(prev);
      const digits = raw.replace(/[^0-9]/g, "");
      next.set(`${vid}:${no}`, digits ? Number(digits) : 0);
      return next;
    });
  const saveLines = async () => {
    for (const [k, q] of changedQtys) {
      const reason = qtyChangeError(lineOf(k)?.qty ?? 0, parseQty(q));
      if (reason) return setPriceMsg({ ok: false, text: `${lineOf(k)?.name ?? ""}: ${reason}` });
    }
    setPriceBusy(true);
    setPriceMsg(null);
    try {
      const newPrice = new Map(changedPrices);
      const newQty = new Map(changedQtys);
      const res = await changeLinesAction(
        changedKeys.map((k) => {
          const [voucherId, lineNo] = k.split(":").map(Number);
          return {
            voucherId,
            lineNo,
            ...(newPrice.has(k) && { unitPrice: newPrice.get(k) }),
            ...(newQty.has(k) && { qty: parseQty(newQty.get(k)!)! }),
          };
        }),
      );
      if (!res.ok) return setPriceMsg({ ok: false, text: res.error });
      setPriceMsg({ ok: true, text: `${changedText}을 저장했어요.` });
      setPrices(new Map());
      setQtys(new Map());
      router.refresh();
    } catch (e) {
      setPriceMsg({ ok: false, text: actionErrorText(e, "저장") });
    } finally {
      setPriceBusy(false);
    }
  };
  const priceBar = (changedKeys.length > 0 || priceMsg) && (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-amber-50 px-3 py-2 text-sm shadow-sm dark:bg-amber-950">
      {changedKeys.length > 0 && (
        <>
          <span>{changedText} 바뀜</span>
          <Button size="sm" disabled={priceBusy} onClick={saveLines}>
            {priceBusy ? "저장 중…" : "모두 저장"}
          </Button>
          <Button size="sm" variant="ghost" disabled={priceBusy} onClick={() => {
              setPrices(new Map());
              setQtys(new Map());
              setPriceMsg(null);
            }}
          >
            되돌리기
          </Button>
        </>
      )}
      {priceMsg && <span className={priceMsg.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}>{priceMsg.text}</span>}
    </div>
  );

  const [, mm, dd] = day.split("-");
  const backHref = `/erp?month=${month}&day=${day}`;
  const total = (k: VoucherKind[]) => list.filter((v) => k.includes(v.kind)).reduce((s, v) => s + v.total, 0);

  return (
    <div className="flex flex-col rounded-lg border">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b px-3 py-2.5">
        <h2 className="text-lg font-semibold">
          {Number(mm)}월 {Number(dd)}일 거래 {list.length}건
        </h2>
        <span className="w-full text-xs text-muted-foreground">
          수량·단가는 여기서 바로 고치고 Enter 또는 [저장]을 누르세요(금액 = 수량 × 단가). 품목 등 다른 것은 거래를 눌러 전표를 열어 고치면 저장 뒤 이 목록으로 돌아와요.
        </span>
        <span className="text-xs text-muted-foreground">
          매출 {formatWon(total(["sale"]))} · 매입 {formatWon(total(["purchase"]))} · 입금 {formatWon(total(["receipt", "card_receipt"]))} · 출금 {formatWon(total(["payment"]))}
        </span>
        <Link href={`/erp/vouchers/new?date=${day}&lock=date&back=${encodeURIComponent(backHref)}`} className="ml-auto text-sm font-medium text-primary hover:underline">
          + 이 날짜로 입력
        </Link>
      </div>

      {priceBar}
      {list.length === 0 ? (
        <p className="p-6 text-center text-sm text-muted-foreground">이 날은 거래가 없어요.</p>
      ) : (
        <ul className="divide-y">
          {groupByPartner(list).map((g) => (
            <li key={g.key}>
              {/* 거래처별 묶음 */}
              <div className="flex items-baseline gap-2 bg-muted/40 px-3 py-1.5 text-sm">
                <span className="font-semibold">{g.partner || "(거래처 없음)"}</span>
                <span className="text-xs text-muted-foreground">{g.list.length}건</span>
                {g.balance != null && (
                  <span
                    className={cn(
                      "text-xs font-medium tabular-nums",
                      g.balance > 0 ? "text-sky-700 dark:text-sky-400" : g.balance < 0 ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground",
                    )}
                    title="지금까지 모든 거래를 합한 현재 잔액"
                  >
                    {g.balance > 0 ? `받을 돈 ${formatWon(g.balance)}원` : g.balance < 0 ? `줄 돈 ${formatWon(-g.balance)}원` : "잔액 0원"}
                  </span>
                )}
                {g.partnerId != null && (
                  <Link
                    href={`/erp/vouchers/new?date=${day}&partner=${g.partnerId}&lock=date,partner&back=${encodeURIComponent(backHref)}`}
                    className="ml-auto text-xs font-medium text-primary hover:underline"
                  >
                    + 이 거래처로 입력
                  </Link>
                )}
                {g.partnerId != null && (
                  <Link
                    href={`/erp/reports/partner-ledger?partner=${g.partnerId}&from=${day.slice(0, 7)}-01&to=${day}`}
                    className="text-xs font-medium text-primary hover:underline"
                  >
                    원장
                  </Link>
                )}
              </div>
              <ul className="divide-y">
                {g.list.map((v) => (
                  <li key={v.id} className={cn("flex flex-wrap items-center gap-2 py-2 pl-5 pr-3", picked.has(v.id) && "bg-accent/60", savedId === v.id && "bg-emerald-50 dark:bg-emerald-950/40")}>
                    <input
                      type="checkbox"
                      className="size-4 shrink-0"
                      aria-label={`${v.partner} ${VOUCHER_KIND_LABEL[v.kind]} 선택`}
                      checked={picked.has(v.id)}
                      onChange={() => toggle(v.id)}
                    />
                    <KindBadge kind={v.kind} />
                    <Link href={`/erp/vouchers/${v.id}?back=${encodeURIComponent(backHref)}`} className="flex min-w-0 flex-1 items-center gap-2 hover:underline">
                      <span className="min-w-0 truncate text-sm">{v.summary || VOUCHER_KIND_LABEL[v.kind]}</span>
                      {savedId === v.id && <span className="shrink-0 text-xs text-emerald-700 dark:text-emerald-400">저장됨</span>}
                    </Link>
                    <span className="shrink-0 text-sm tabular-nums">{formatWon(v.total)}</span>
                    {(v.kind === "sale" || v.kind === "purchase") && v.total > 0 && (
                      <Link href={`/erp/vouchers/${v.id}/return`} className="shrink-0 rounded-md border px-2 py-1 text-xs font-medium hover:bg-accent">
                        교환·반품
                      </Link>
                    )}
                    {v.memo && v.lines && v.lines.length > 0 && (
                      <p className="basis-full truncate pl-6 text-xs text-muted-foreground" title={v.memo}>
                        적요: {v.memo}
                      </p>
                    )}
                    {v.lines && v.lines.length > 0 && (
                      <ul className="basis-full space-y-1 pl-6 pt-1">
                        {v.lines.map((l) => {
                          const key = `${v.id}:${l.lineNo}`;
                          const price = prices.get(key) ?? l.unitPrice;
                          const qtyText = qtys.get(key) ?? formatQty(l.qty);
                          const qty = parseQty(qtyText);
                          const qtyDirty = qtys.has(key) && qty !== l.qty;
                          const priceDirty = prices.has(key) && price !== l.unitPrice;
                          const dirty = priceDirty || qtyDirty;
                          // Enter 로 바로 저장(경영박사처럼)
                          const enterSave = (e: React.KeyboardEvent) => {
                            if (e.key === "Enter" && !e.nativeEvent.isComposing && changedKeys.length > 0 && !priceBusy) {
                              e.preventDefault();
                              void saveLines();
                            }
                          };
                          return (
                            <li key={key} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                              <span className="min-w-0 flex-1 truncate text-muted-foreground">{l.name || "(품목 없음)"}</span>
                              <input
                                inputMode="decimal"
                                value={qtyText}
                                onChange={(e) => setQtys((prev) => new Map(prev).set(key, e.target.value.replace(/[^0-9.-]/g, "")))}
                                onFocus={(e) => e.currentTarget.select()}
                                onKeyDown={enterSave}
                                aria-label={`${l.name} 수량`}
                                aria-invalid={qtyDirty && qtyChangeError(l.qty, qty) != null}
                                className={cn(
                                  "h-7 w-14 rounded border bg-background px-2 text-right text-base tabular-nums sm:text-xs",
                                  qtyDirty && "border-primary ring-1 ring-primary",
                                  qtyDirty && qtyChangeError(l.qty, qty) != null && "border-destructive ring-destructive",
                                )}
                              />
                              <span className="text-muted-foreground">×</span>
                              <input
                                inputMode="numeric"
                                value={price ? price.toLocaleString("ko-KR") : ""}
                                placeholder="0"
                                onChange={(e) => setPrice(v.id, l.lineNo, e.target.value)}
                                onKeyDown={enterSave}
                                aria-label={`${l.name} 단가`}
                                className={cn(
                                  "h-7 w-28 rounded border bg-background px-2 text-right text-base tabular-nums sm:text-xs",
                                  !price && "border-amber-400 bg-amber-50 dark:bg-amber-950/30",
                                  priceDirty && "border-primary ring-1 ring-primary",
                                )}
                              />
                              <span className="w-24 text-right tabular-nums">= {formatWon(Math.round((qty ?? 0) * price))}</span>
                              {dirty && (
                                <Button size="sm" className="h-7 px-2 text-xs" disabled={priceBusy} onClick={saveLines}>
                                  {priceBusy ? "저장 중…" : "저장"}
                                </Button>
                              )}
                              {l.hasItem && price > 0 && (
                                <span className={cn("basis-full text-right text-[11px]", priceDirty ? "text-primary" : "text-muted-foreground")}>
                                  {consumerDiscountText(l.consumerPrice, price) ?? "소비자가 없음"}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}

      {list.length > 0 && (
        <div className="mt-auto flex flex-col gap-2 border-t bg-muted/30 p-3 text-sm">
          <div className="text-muted-foreground">
            {picked.size === 0 ? "여러 건의 날짜·종류를 한꺼번에 바꾸거나 삭제하려면 앞의 칸을 체크하세요." : `${picked.size}건 선택`}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              className="h-9 rounded-md border bg-background px-2 text-base sm:text-sm"
              aria-label="옮길 날짜"
            />
            <Button
              variant="outline"
              disabled={busy || picked.size === 0 || !newDate || newDate === day}
              onClick={() => run({ date: newDate }, newDate)}
            >
              날짜 변경
            </Button>
            <span className="mx-1 h-5 w-px bg-border" />
            {allItems && (
              <>
                <Button variant="outline" disabled={busy} onClick={() => run({ kind: "sale" }, "매출")}>매출로</Button>
                <Button variant="outline" disabled={busy} onClick={() => run({ kind: "purchase" }, "매입")}>매입으로</Button>
              </>
            )}
            {allMoney && (
              <>
                <Button variant="outline" disabled={busy} onClick={() => run({ kind: "receipt" }, "입금")}>입금으로</Button>
                <Button variant="outline" disabled={busy} onClick={() => run({ kind: "payment" }, "출금")}>출금으로</Button>
              </>
            )}
            {picked.size > 0 && !allItems && !allMoney && (
              <span className="text-xs text-muted-foreground">종류 변경은 매출·매입끼리, 입금·출금끼리 골랐을 때만 돼요.</span>
            )}
            <Button
              variant="destructive"
              className="ml-auto"
              disabled={busy || picked.size === 0}
              onClick={() => {
                setMsg(null);
                setConfirmDel(true);
              }}
            >
              선택 삭제{picked.size > 0 ? ` (${picked.size}건)` : ""}
            </Button>
          </div>
          {msg && <p className={msg.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}>{msg.text}</p>}
        </div>
      )}
      <ConfirmDialog
        open={confirmDel}
        onOpenChange={setConfirmDel}
        title={`전표 ${pickedList.length}건을 삭제할까요?`}
        description={`합계 ${formatWon(pickedList.reduce((s, v) => s + v.total, 0))}원 · 삭제하면 되돌릴 수 없고, 잔액·재고·보고서에서도 빠져요.`}
        confirmLabel={`${pickedList.length}건 삭제`}
        onConfirm={removePicked}
      >
        <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2 text-sm">
          {pickedList.map((v) => (
            <li key={v.id} className="flex items-center gap-2">
              <KindBadge kind={v.kind} />
              <span className="min-w-0 flex-1 truncate">
                {v.partner ? `${v.partner} · ` : ""}
                {v.summary || VOUCHER_KIND_LABEL[v.kind]}
              </span>
              <span className="shrink-0 tabular-nums">{formatWon(v.total)}</span>
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </div>
  );
}

/** 그날 전표를 거래처별로 (처음 나온 순서) */
function groupByPartner(list: DayVoucher[]) {
  const map = new Map<string, { key: string; partner: string; partnerId: number | null; balance: number | null; list: DayVoucher[] }>();
  for (const v of list) {
    const key = v.partnerId != null ? `p${v.partnerId}` : `n${v.partner}`;
    const g = map.get(key) ?? { key, partner: v.partner, partnerId: v.partnerId ?? null, balance: v.partnerBalance ?? null, list: [] };
    g.list.push(v);
    map.set(key, g);
  }
  return [...map.values()];
}
