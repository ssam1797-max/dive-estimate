-- =====================================================================
-- 00040 ERP: 교환·반품 (2026-12-23)
--   원래 전표는 그대로 두고, 마이너스 전표와 새 물건 전표를 만들어 한 건으로 묶는다.
--   - acct_returns: 교환·반품 한 건의 기록(사유·택배비·반품 주소·송장·진행 상태)
--   - acct_vouchers.return_id: 그 건 때문에 만들어진 전표들(거래처가 다르면 여러 장)
--     → 건을 취소(삭제)하면 만들어진 전표도 함께 지워진다. 원래 전표에는 붙지 않으므로 영향 없음
--   모두 추가 전용. 잔액·재고 계산 규칙은 바뀌지 않는다.
-- =====================================================================

create table if not exists public.acct_returns (
  id                 bigint generated always as identity primary key,
  source_voucher_id  bigint references public.acct_vouchers (id) on delete set null,
  type               text not null check (type in ('return', 'exchange')),
  return_date        date not null,
  status             text not null default 'open' check (status in ('open', 'received', 'done')),
  reason             text,
  shipping_payer     text check (shipping_payer in ('customer', 'me', 'supplier')),
  shipping_fee       numeric not null default 0 check (shipping_fee >= 0),
  shipping_settled   boolean not null default false,
  address            text,
  courier            text,
  tracking_no        text,
  note               text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists acct_returns_source on public.acct_returns (source_voucher_id);

alter table public.acct_vouchers
  add column if not exists return_id bigint references public.acct_returns (id) on delete cascade;
create index if not exists acct_vouchers_return on public.acct_vouchers (return_id) where return_id is not null;

alter table public.acct_returns enable row level security;
drop policy if exists "acct_returns_member" on public.acct_returns;
create policy "acct_returns_member" on public.acct_returns for all to authenticated
  using ((select public.acct_is_member())) with check ((select public.acct_is_member()));

-- 기록 + 전표 여러 장을 한 트랜잭션으로 저장 (중간에 실패하면 모두 취소)
create or replace function public.acct_create_return(p jsonb)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r jsonb := p->'ret';
  v jsonb;
  v_ret bigint;
  v_voucher bigint;
begin
  if jsonb_array_length(coalesce(p->'vouchers', '[]'::jsonb)) = 0 then
    raise exception '만들 전표가 없습니다.';
  end if;
  insert into public.acct_returns
    (source_voucher_id, type, return_date, reason, shipping_payer, shipping_fee, shipping_settled, address, courier, tracking_no, note)
  values (
    (r->>'source_voucher_id')::bigint, r->>'type', (r->>'return_date')::date, nullif(r->>'reason', ''),
    nullif(r->>'shipping_payer', ''), coalesce((r->>'shipping_fee')::numeric, 0), coalesce((r->>'shipping_settled')::boolean, false),
    nullif(r->>'address', ''), nullif(r->>'courier', ''), nullif(r->>'tracking_no', ''), nullif(r->>'note', '')
  ) returning id into v_ret;
  for v in select * from jsonb_array_elements(p->'vouchers') loop
    v_voucher := public.acct_save_voucher(v);
    update public.acct_vouchers set return_id = v_ret where id = v_voucher;
  end loop;
  return v_ret;
end;
$$;
revoke all on function public.acct_create_return(jsonb) from public, anon, authenticated;
grant execute on function public.acct_create_return(jsonb) to service_role;

-- 롤백: drop function public.acct_create_return(jsonb); alter table public.acct_vouchers drop column return_id; drop table public.acct_returns;
