import { listSavedEstimates } from "@/lib/db/estimate-repo";
import { isMockMode } from "@/lib/db/is-mock";
import { EstimateArchiveTable } from "@/components/estimates/estimate-archive-table";
import type { SavedEstimateSummary } from "@/lib/estimates/types";
import { getIsAdmin } from "@/lib/auth/admin-session";
import { stripCostFromSummary } from "@/lib/estimates/adminVisibility";
import { IdcmapImportButton } from "@/components/estimates/idcmap-import-button";

export const metadata = { title: "견적서 보관함" };
export const dynamic = "force-dynamic";

export default async function EstimateArchivePage() {
  let estimates: SavedEstimateSummary[] = [];
  let loadError = false;
  const mockMode = isMockMode();
  const isAdmin = await getIsAdmin();

  try {
    const rawEstimates = await listSavedEstimates();
    estimates = rawEstimates.map((estimate) => stripCostFromSummary(estimate, isAdmin));
  } catch (error) {
    console.error("견적서 보관함 목록 조회 실패:", error);
    loadError = true;
  }

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-6 sm:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">견적서 보관함</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            [견적서 작성] 화면에서 저장한 견적서 목록입니다. 항목을 눌러 담겼던
            장비 내역을 확인할 수 있습니다. IDC맵 강사 장비 주문은 10분마다 자동으로 들어와요.
          </p>
        </div>
        {isAdmin && !mockMode && <IdcmapImportButton />}
      </div>

      {mockMode && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <strong>Mock 모드</strong> — Supabase 환경변수가 설정되지 않아 인메모리 데이터를 사용합니다.
          변경사항은 서버가 재시작되면 초기화됩니다.
        </div>
      )}

      {loadError ? (
        <p className="text-sm text-destructive">
          견적서 목록을 불러오지 못했습니다. 환경 설정을 확인해주세요.
        </p>
      ) : (
        <EstimateArchiveTable initialEstimates={estimates} isAdmin={isAdmin} />
      )}
    </main>
  );
}
