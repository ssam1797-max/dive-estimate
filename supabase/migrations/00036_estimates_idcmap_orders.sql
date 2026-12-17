-- =====================================================================
-- 00036 견적서: IDC맵 장비 주문 → 견적서 보관함 (2026-12-17)
--   IDC맵(idcmap.kr) 강사 전용 주문의 장비 줄을 견적서로 자동으로 만듦 (IDC맵 0091 pro_estimate_feed)
--   - estimates.idcmap_order_no: IDC맵 주문번호 (같은 주문은 한 번만, 취소되면 이 견적서도 '취소됨')
--   - profiles.idcmap_key: IDC맵 강사 회원(user:<id>) ↔ 공급받는자 프로필 연결 (처음이면 새로 만들고 다음부터 같은 프로필)
--   - idcmap_estimate_settings: 기본 공급자 (결정 2026-12-17: 씨유(SEAU)). 견적서마다 수정 화면에서 바꿀 수 있음
--   - 연결 정보는 회계(00035)와 같은 idcmap_link() — 같은 읽기 토큰
-- =====================================================================

alter table public.estimates add column if not exists idcmap_order_no text;
create unique index if not exists estimates_idcmap_order_no on public.estimates (idcmap_order_no) where idcmap_order_no is not null;
comment on column public.estimates.idcmap_order_no is 'IDC맵 강사 주문번호 (예: P261217-001). IDC맵에서 자동으로 만든 견적서만';

alter table public.profiles add column if not exists idcmap_key text;
create unique index if not exists profiles_idcmap_key on public.profiles (idcmap_key) where idcmap_key is not null;
comment on column public.profiles.idcmap_key is 'IDC맵 강사 회원 키 (user:<id>) — IDC맵 주문 견적서의 공급받는자';

create table if not exists public.idcmap_estimate_settings (
  id          boolean primary key default true check (id),
  provider_id uuid references public.profiles (id) on delete set null,
  updated_at  timestamptz not null default now()
);
alter table public.idcmap_estimate_settings enable row level security;  -- 정책 없음 = 서버(service_role)만

insert into public.idcmap_estimate_settings (id, provider_id)
select true, (select id from public.profiles where type = 'PROVIDER' and name like '씨유%' order by created_at limit 1)
on conflict (id) do nothing;

-- 가져오기 기록 (자동·버튼)
create table if not exists public.idcmap_estimate_runs (
  id        bigint generated always as identity primary key,
  ran_at    timestamptz not null default now(),
  mode      text not null check (mode in ('manual', 'auto')),
  created   integer not null default 0,
  cancelled integer not null default 0,
  error     text
);
alter table public.idcmap_estimate_runs enable row level security;  -- 정책 없음 = 서버(service_role)만

-- 롤백: drop table idcmap_estimate_runs, idcmap_estimate_settings; drop index profiles_idcmap_key, estimates_idcmap_order_no;
--       alter table profiles drop column idcmap_key; alter table estimates drop column idcmap_order_no;
