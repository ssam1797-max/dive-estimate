-- =====================================================================
-- 00041 ERP: IDC맵 교환·반품을 한 건으로 묶기 (2026-12-23, IDC맵 0098 pro_exchange 와 짝)
--   IDC맵 주문의 교환·반품은 IDC맵에서 처리 → 가져올 때 손님·매입처 전표를 acct_returns 한 건으로 묶는다.
--   - idcmap_refund_id: IDC맵 교환·반품 id (같은 건은 한 번만)
--   - idcmap_order_no: IDC맵 주문번호 (화면에서 IDC맵으로 바로 가기)
--   추가 전용. 기존 전표·계산은 그대로.
-- =====================================================================
alter table public.acct_returns
  add column if not exists idcmap_refund_id uuid,
  add column if not exists idcmap_order_no text;
create unique index if not exists acct_returns_idcmap_refund on public.acct_returns (idcmap_refund_id);

-- 롤백: alter table public.acct_returns drop column idcmap_refund_id, drop column idcmap_order_no;
