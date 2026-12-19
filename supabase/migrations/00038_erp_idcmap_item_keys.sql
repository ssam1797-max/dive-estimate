-- =====================================================================
-- 00038 ERP: IDC맵 장비·교재 → 장부 품목 연결 (2026-12-19)
--   배경: 가져온 전표 줄이 품목 없이 적요에만 이름이 들어감 (품목과 맞춰 보는 단계가 없었음)
--   결정(대표님): 장비 6,600여 개를 미리 넣지 않고, 처음 주문될 때 그 장비만 품목으로 만듦 + 재고 관리 켬
--   - 연결표: key = 'equipment:<장비 id>' · 'textbook:<교재 코드>' → acct_items (품목 하나에 key 여러 개 가능)
--   - 새 품목: '브랜드-종류(모델)', 면세, 재고 관리, 매입가 = 장비 원가, 판매가 = 강사가, 소비가 = 정가 (lib/erp/idcmap-items.ts)
--   - 미리보기(/erp/idcmap)에서 기존 품목에 먼저 연결해 두면 새로 만들지 않음
-- =====================================================================

create table if not exists public.acct_item_idcmap_keys (
  idcmap_key  text primary key check (char_length(idcmap_key) between 3 and 200),
  item_id     bigint not null references public.acct_items (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists acct_item_idcmap_keys_item on public.acct_item_idcmap_keys (item_id);

-- RLS: acct_items 와 같은 수준 (장부 회원)
alter table public.acct_item_idcmap_keys enable row level security;
drop policy if exists "acct_item_idcmap_keys_member" on public.acct_item_idcmap_keys;
create policy "acct_item_idcmap_keys_member" on public.acct_item_idcmap_keys for all to authenticated
  using ((select public.acct_is_member())) with check ((select public.acct_is_member()));

-- 가져오기 기록: 새로 만든 품목 수
alter table public.erp_idcmap_runs add column if not exists items_created integer not null default 0;

-- 롤백: drop table public.acct_item_idcmap_keys; alter table public.erp_idcmap_runs drop column items_created;
