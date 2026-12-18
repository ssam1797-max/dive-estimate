-- =====================================================================
-- 00037 ERP: IDC맵 거래처를 기존 거래처에 자동 연결 (2026-12-18)
--   배경: 00035 는 acct_partners.idcmap_key 가 같을 때만 기존 거래처를 쓰고 아니면 새로 만듦.
--         거래처 하나에 key 하나만(unique) 붙어서, 같은 곳이 key 만 다르면(예: IDC맵에서 거래처를 고쳐 key 가 바뀜) 중복 거래처가 생김.
--   → 연결표: 거래처 하나에 IDC맵 key 여러 개
--   가져올 때 찾는 순서(lib/erp/idcmap.ts): ① 연결표 ② 사업자번호가 같은 거래처 1곳 ③ 이름이 같은 사용 중 거래처 1곳 ④ 새로 만듦
--     ①~③에서 찾으면 연결표에 key 추가. ③에서 같은 이름이 2곳 이상이면 그 거래는 건너뛰고 가져오기 기록에 남김
--   acct_partners.idcmap_key 칸은 당장 지우지 않음 (값은 연결표로 옮기고, 코드는 더 이상 쓰지 않음)
-- =====================================================================

create table if not exists public.acct_partner_idcmap_keys (
  idcmap_key  text primary key check (char_length(idcmap_key) between 3 and 200),
  partner_id  bigint not null references public.acct_partners (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists acct_partner_idcmap_keys_partner on public.acct_partner_idcmap_keys (partner_id);

-- RLS: acct_partners 와 같은 수준 (장부 회원)
alter table public.acct_partner_idcmap_keys enable row level security;
drop policy if exists "acct_partner_idcmap_keys_member" on public.acct_partner_idcmap_keys;
create policy "acct_partner_idcmap_keys_member" on public.acct_partner_idcmap_keys for all to authenticated
  using ((select public.acct_is_member())) with check ((select public.acct_is_member()));

-- 지금 값 옮기기
insert into public.acct_partner_idcmap_keys (idcmap_key, partner_id)
select idcmap_key, id from public.acct_partners where idcmap_key is not null
on conflict (idcmap_key) do nothing;

-- 가져오기 기록: 건너뛴 거래 수 · 확인할 거래처 ("거래처 확인 필요: <이름> (같은 이름 n곳)")
alter table public.erp_idcmap_runs
  add column if not exists held integer not null default 0,
  add column if not exists note text;

-- 롤백: drop table public.acct_partner_idcmap_keys; alter table public.erp_idcmap_runs drop column held, drop column note;
