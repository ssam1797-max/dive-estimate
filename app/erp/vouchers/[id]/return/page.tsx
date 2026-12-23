import { notFound } from "next/navigation";
import { loadErpData } from "@/lib/erp/repo";
import { itemsWithStock, partnersWithBalance, recentPrices } from "@/lib/erp/compute";
import { lastPurchases, returnAddresses, returnContext } from "@/lib/erp/returns";
import { todayKST } from "@/lib/erp/format";
import { ReturnForm } from "@/components/erp/return-form";

export default async function ReturnPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await loadErpData();
  const ctx = returnContext(data, Number(id));
  if (!ctx) notFound();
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
