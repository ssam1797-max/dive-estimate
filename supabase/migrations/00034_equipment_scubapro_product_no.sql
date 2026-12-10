-- =====================================================================
-- 스쿠버프로(SCUBAPRO)를 퐁당닷컴 대신 수입사(해성코어) 사이트
-- scubapro.co.kr 에서 수집한다.
--
-- scubapro_product_no: scubapro.co.kr 상품 번호(/product/read.jsp?no=).
-- 상품명이 바뀌어도 같은 상품으로 이어 붙이려고 저장한다
-- (lib/db/source-mall-repo.ts). 다른 브랜드는 항상 null.
-- =====================================================================

alter table public.equipment
  add column if not exists scubapro_product_no text;

create unique index if not exists equipment_scubapro_product_no_key
  on public.equipment (catalog_year, scubapro_product_no)
  where scubapro_product_no is not null;

comment on column public.equipment.scubapro_product_no is
  'scubapro.co.kr 상품 번호(read.jsp?no=). 스쿠버프로처럼 수입사 사이트에서 수집하는 브랜드만 채워진다.';
