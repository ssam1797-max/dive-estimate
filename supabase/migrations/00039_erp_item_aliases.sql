-- =====================================================================
-- 00039 ERP: 품목 별칭 (2026-12-19)
--   배경: 같은 장비가 판매처마다 콰트로 / 꽈뜨로 / 쿼트로 / Quattro 로 달라
--         전표 [품목 선택]에서 못 찾고 같은 품목을 또 만들 뻔함
--   - aliases: 다른 표기·영문명(Avanti Quattro +)·제조사 제품번호(410003)·판매처 상품번호(42510)
--   - 검색은 화면에서 전체 품목을 받아 처리 (소리 비슷한 한글 묶기: lib/hangul.ts soundKey)
--   - 품목이 120개 정도라 search_key 칼럼·pg_trgm 인덱스는 두지 않음
-- =====================================================================

alter table public.acct_items
  add column if not exists aliases text[] not null default '{}';

comment on column public.acct_items.aliases is
  '별칭 — 다른 표기·영문명·제품번호. 품목 검색에만 쓰고 이름은 바꾸지 않음';
