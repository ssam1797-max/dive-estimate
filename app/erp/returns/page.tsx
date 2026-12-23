import Link from "next/link";
import { loadErpData } from "@/lib/erp/repo";
import { returnViews } from "@/lib/erp/returns";
import { ReturnCard } from "@/components/erp/return-card";

export default async function ReturnsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const all = (await searchParams).show === "all";
  const views = returnViews(await loadErpData());
  const active = views.filter((r) => r.status !== "done");
  const rows = all ? views : active;
  const tab = (on: boolean) => `rounded-md border px-3 py-1.5 ${on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent"}`;
  return (
    <main className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">교환·반품</h1>
      <nav aria-label="보기" className="flex gap-1 text-sm">
        <Link href="/erp/returns" className={tab(!all)}>진행 중 {active.length}</Link>
        <Link href="/erp/returns?show=all" className={tab(all)}>전체 {views.length}</Link>
      </nav>
      {rows.map((r) => (
        <ReturnCard key={r.id} view={r} />
      ))}
      {rows.length === 0 && (
        <p className="rounded-lg border px-4 py-8 text-center text-sm text-muted-foreground">
          {all ? "아직 교환·반품 기록이 없어요." : "진행 중인 교환·반품이 없어요."} 전표를 열고 [교환·반품]을 누르면 시작할 수 있어요.
        </p>
      )}
    </main>
  );
}
