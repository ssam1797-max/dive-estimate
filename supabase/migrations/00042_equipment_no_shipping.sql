-- =====================================================================
-- 장비별 "택배비 없음" 표시 (2026-12-31 대표님 결정)
--
-- 오버홀·수밀테스트·선박임차처럼 보낼 물건이 없는 품목에 체크한다.
-- IDC맵이 장비 목록을 가져갈 때(idcmap_equipment_feed) 함께 넘겨 택배비를
-- 0원으로 하고, '수리' 카테고리는 이 표시가 있는 품목만 IDC맵에 나간다.
-- 견적서·장부의 금액 계산에는 쓰지 않는다.
--
-- 내보내는 함수는 IDC맵 저장소 supabase/external/dive-estimate_0005_*.sql.
-- 이 파일을 먼저 실행한 뒤 앱을 배포한다(앱이 이 칸을 읽고 쓴다).
-- =====================================================================

alter table public.equipment
  add column if not exists no_shipping boolean not null default false;

comment on column public.equipment.no_shipping is
  '택배비 없음(수리·대여 등 보낼 물건이 없는 품목). 관리자가 장비 추가/수정 화면에서 체크. 자동 동기화는 건드리지 않는다.';
