-- =====================================================================
-- 00035 ERP: IDC맵 강사 주문 매입·매출 가져오기 (2026-12-16)
--   IDC맵(idcmap.kr) 이 쌓은 거래 기록(pro_ledger)을 매월 1일 자동 + [IDC맵에서 가져오기] 버튼으로 가져와 전표를 씀
--   - 거래처: 강사·공급처를 idcmap_key 로 한 번 연결해 두고 다음부터 같은 거래처 사용 (처음이면 새로 만듦, 이름은 나중에 고쳐도 됨)
--   - 전표: legacy_key = 'idcmap:<기록 이름>' → 같은 거래가 두 번 들어가지 않음
--   - IDC맵 주소·공개키·읽기 토큰은 vault 에만 (화면·파일에 안 남김), 서버(service_role)만 idcmap_link() 로 꺼냄
-- =====================================================================

alter table public.acct_partners add column if not exists idcmap_key text;
create unique index if not exists acct_partners_idcmap_key on public.acct_partners (idcmap_key) where idcmap_key is not null;

create unique index if not exists acct_vouchers_idcmap_legacy on public.acct_vouchers (legacy_key) where legacy_key like 'idcmap:%';

-- 가져오기 기록 (자동·버튼)
create table if not exists public.erp_idcmap_runs (
  id          bigint generated always as identity primary key,
  ran_at      timestamptz not null default now(),
  mode        text not null check (mode in ('manual', 'auto')),
  imported    integer not null default 0,
  skipped     integer not null default 0,
  partners_created integer not null default 0,
  error       text
);
alter table public.erp_idcmap_runs enable row level security;  -- 정책 없음 = 서버(service_role)만

-- IDC맵 연결 정보 (vault): idcmap_url, idcmap_publishable_key, idcmap_ledger_token
create or replace function public.idcmap_link(out url text, out publishable_key text, out token text)
language sql stable security definer set search_path = public as $$
  select
    (select decrypted_secret from vault.decrypted_secrets where name = 'idcmap_url'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'idcmap_publishable_key'),
    (select decrypted_secret from vault.decrypted_secrets where name = 'idcmap_ledger_token');
$$;
revoke all on function public.idcmap_link() from public, anon, authenticated;
grant execute on function public.idcmap_link() to service_role;

-- 값 넣기(파일에 남기지 않음):
--   select vault.create_secret('https://zbeecxslgluyhjldimso.supabase.co', 'idcmap_url', 'IDC맵 Supabase 주소');
--   select vault.create_secret('<IDC맵 공개키>', 'idcmap_publishable_key', 'IDC맵 공개키(비밀 아님)');
--   select vault.create_secret('<토큰>', 'idcmap_ledger_token', 'IDC맵 pro_ledger_feed 읽기 토큰 (해시는 IDC맵 pro_ledger_tokens)');
-- 롤백: drop function public.idcmap_link(); drop table public.erp_idcmap_runs; drop index acct_vouchers_idcmap_legacy, acct_partners_idcmap_key;
--       alter table public.acct_partners drop column idcmap_key;
