-- CamFlow: 過去撮影の「非表示」
--
-- 過去の撮影（撮影済みの枠・過去撮影登録）を、削除せずに統計・検索の対象から外す。
-- hidden_at が入っている行が非表示。画面の「非表示データ」から戻せる（null に戻す）。
-- 論理削除（deleted_at）とは別物で、非表示の撮影は一覧から消えるだけでデータは残る。

alter table public.slots
  add column hidden_at timestamptz;

alter table public.shoot_history
  add column hidden_at timestamptz;

comment on column public.slots.hidden_at is
  '非表示にした日時。入っていると過去の撮影の検索・統計・ダッシュボードの対象外。null に戻すと再び対象になる';
comment on column public.shoot_history.hidden_at is
  '非表示にした日時。入っていると過去の撮影の検索・統計・ダッシュボードの対象外。null に戻すと再び対象になる';

-- 統合ビューは非表示を除く（列は変えない）
create or replace view public.v_shoot_history_all
with (security_invoker = true) as
select
  'slot'::text                                   as source,
  sl.id                                          as source_id,
  sl.user_id,
  se.session_date                                as shoot_date,
  se.title,
  se.shoot_type,
  se.venue_id,
  se.venue_name,
  se.organizer_id,
  se.organizer,
  sl.start_at,
  sl.end_at,
  sl.frame_count,
  sl.storage_path,
  sl.storage_label,
  sl.storage_size_mb,
  sl.backup_location,
  sl.backed_up_at,
  sl.rating,
  sl.memo,
  se.id                                          as session_id,
  sl.slot_no,
  se.shoot_category,
  se.concept,
  se.place_category,
  se.meeting_point,
  sl.storage_urls
from public.slots sl
  join public.sessions se on se.id = sl.session_id and se.deleted_at is null
where sl.deleted_at is null
  and sl.hidden_at is null
  and sl.shoot_status = 'shot'

union all

select
  'history'::text,
  h.id,
  h.user_id,
  h.shoot_date,
  h.title,
  h.shoot_type,
  h.venue_id,
  h.venue_name,
  h.organizer_id,
  h.organizer,
  h.start_at,
  h.end_at,
  h.frame_count,
  h.storage_path,
  h.storage_label,
  h.storage_size_mb,
  h.backup_location,
  h.backed_up_at,
  h.rating,
  h.memo,
  null::uuid,
  null::int,
  h.shoot_category,
  h.concept,
  h.place_category,
  null::text,
  h.storage_urls
from public.shoot_history h
where h.deleted_at is null
  and h.hidden_at is null;

-- モデル実績も、非表示の撮影は数えない
create or replace view public.v_model_stats
with (security_invoker = true) as
with shoots as (
  select
    sm.model_id,
    se.session_date                         as shoot_date,
    sl.session_id::text                     as group_key,
    sm.fee + sm.extension_fee               as fee,
    sm.payment_status,
    sl.shoot_status = 'shot'                as is_shot
  from public.slot_models sm
    join public.slots    sl on sl.id = sm.slot_id    and sl.deleted_at is null and sl.hidden_at is null
    join public.sessions se on se.id = sl.session_id and se.deleted_at is null

  union all

  select
    hm.model_id,
    h.shoot_date,
    'history:' || h.id::text,
    hm.fee,
    hm.payment_status,
    true
  from public.shoot_history_models hm
    join public.shoot_history h on h.id = hm.shoot_history_id and h.deleted_at is null and h.hidden_at is null
)
select
  m.id      as model_id,
  m.user_id,
  m.name    as model_name,
  count(*)                      filter (where s.is_shot) as shot_count,
  count(distinct s.group_key)   filter (where s.is_shot) as session_count,
  min(s.shoot_date)             filter (where s.is_shot) as first_shot_date,
  max(s.shoot_date)             filter (where s.is_shot) as last_shot_date,
  coalesce(sum(s.fee), 0)                                              as total_fee,
  coalesce(sum(s.fee) filter (where s.payment_status = 'paid'), 0)     as total_paid,
  coalesce(sum(s.fee) filter (where s.payment_status = 'unpaid'), 0)   as total_unpaid
from public.models m
  left join shoots s on s.model_id = m.id
where m.deleted_at is null
group by m.id, m.user_id, m.name;
