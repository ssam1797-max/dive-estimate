-- =====================================================================
-- 걸(GULL) 브랜드를 퐁당닷컴 대신 수입사 공식몰(인터오션몰)에서 수집한다.
--
-- interocean_item_id: 인터오션몰 상품 번호(/shop/item.php?it_id=).
-- 상품명이 바뀌어도 같은 상품으로 이어 붙이려고 저장한다
-- (lib/db/interocean-repo.ts). 다른 브랜드는 항상 null.
-- =====================================================================

alter table public.equipment
  add column if not exists interocean_item_id text;

create unique index if not exists equipment_interocean_item_id_key
  on public.equipment (catalog_year, interocean_item_id)
  where interocean_item_id is not null;

comment on column public.equipment.interocean_item_id is
  '인터오션몰 상품 번호(it_id). 걸(GULL)처럼 인터오션몰에서 수집하는 브랜드만 채워진다.';
