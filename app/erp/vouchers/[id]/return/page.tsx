import Link from "next/link";
import { notFound } from "next/navigation";
import { loadErpData } from "@/lib/erp/repo";
import { itemsWithStock, partnersWithBalance, recentPrices } from "@/lib/erp/compute";
import { idcmapOrderUrl, lastPurchases, returnAddresses, returnContext } from "@/lib/erp/returns";
import { todayKST } from "@/lib/erp/format";
import { ReturnForm } from "@/components/erp/return-form";

export default async function ReturnPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await loadErpData();
  const ctx = returnContext(data, Number(id));
  if (!ctx) notFound();
  // IDC맵 주문은 IDC맵에서 처리 — 여기서도 만들면 두 번 빠진다
  if (ctx.source.idcmap != null) {
    return (
      <main className="flex max-w-xl flex-col gap-4">
        <h1 className="text-2xl font-semibold">IDC맵에서 처리해 주세요</h1>
        <p className="text-sm leading-relaxed">
          이 전표는 IDC맵 주문{ctx.source.idcmap && ` ${ctx.source.idcmap}`}에서 넘어왔어요. IDC맵의 주문 카드에서 [교환·반품 등록]을 누르면 주문자에게 알림이 가고,
          손님·매입처 전표는 장부로 자동으로 넘어와요. 여기서 또 만들면 재고와 잔액이 두 번 빠져요.
        </p>
        <div className="flex flex-wrap gap-2">
          <a href={idcmapOrderUrl(ctx.source.idcmap)} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            IDC맵 주문 열기
          </a>
          <Link href={`/erp/vouchers/${ctx.source.id}`} className="inline-flex h-10 items-center rounded-md border px-4 text-sm hover:bg-accent">전표로 돌아가기</Link>
        </div>
      </main>
    );
  }
  return (
    <ReturnForm
      ctx={ctx}
      partners={partnersWithBalance(data)}
      items={itemsWithStock(data)}
      groups={data.groups}
      recent={recentPrices(data)}
      lastPurchase={lastPurchases(data)}
      addresses={returnAddresses(data)}
      today={todayKST()}
    />
  );
}
