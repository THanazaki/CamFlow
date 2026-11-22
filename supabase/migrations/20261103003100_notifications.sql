-- CamFlow: 通知（Web Push）・通知設定・GPS 戻り限界アラート
--
-- - notification_settings : 通知設定。1ユーザー1行。端末にも同期する（画面で編集するのはローカル行）
-- - push_subscriptions    : Web Push の購読（端末ごと）。端末に同期しない。API 経由で登録する
-- - notification_deliveries: 送信済みの記録。同じ枠に同じ通知を二度送らないための重複防止。サーバ（service role）だけが書く
-- - venues.requires_return_alert : 広い施設・屋外併設のスタジオ（戻り限界アラートを自動で ON にする）
-- - sessions.gps_return_alert_override : 予約ごとの個別上書き（null = 自動判定）
-- - sessions.meeting_lat / meeting_lng : 集合場所の座標。基準位置を取得できないときのフォールバック
-- - slots.return_alert_sent_at : 戻り限界アラートを通知した日時（同一枠での連投防止）

-- ============================================================
-- 1. 既存テーブルのカラム
-- ============================================================
alter table public.venues
  add column requires_return_alert boolean not null default false;
comment on column public.venues.requires_return_alert is
  '広い施設・屋外併設のスタジオ。true なら戻り限界アラートを自動で ON にする（通常の屋内スタジオは false）';

alter table public.sessions
  add column gps_return_alert_override boolean,
  add column meeting_lat double precision check (meeting_lat between -90 and 90),
  add column meeting_lng double precision check (meeting_lng between -180 and 180),
  add constraint sessions_meeting_coords_pair check ((meeting_lat is null) = (meeting_lng is null));
comment on column public.sessions.gps_return_alert_override is
  '戻り限界アラートの予約ごとの個別上書き。true / false ならそれを優先、null なら自動判定（屋外・施設フラグ付きスタジオは ON）';
comment on column public.sessions.meeting_lat is '集合場所の緯度。撮影開始時の現在地を取得できないときの基準位置';
comment on column public.sessions.meeting_lng is '集合場所の経度';

alter table public.slots
  add column return_alert_sent_at timestamptz;
comment on column public.slots.return_alert_sent_at is
  '戻り限界アラートを通知した日時。入っていれば同じ枠では再通知しない';

-- ============================================================
-- 2. notification_settings
-- ============================================================
create table public.notification_settings (
  id                       uuid        primary key default gen_random_uuid(),
  user_id                  uuid        not null unique references auth.users (id) on delete cascade,

  -- 全体
  master_enabled           boolean     not null default false,
  timezone                 text        not null default 'Asia/Tokyo',

  -- 撮影前通知
  pre_shoot_enabled        boolean     not null default true,
  pre_shoot_timings        text[]      not null default '{before_60}',
  day_before_time          text        not null default '20:00',

  -- 撮影中通知（残り時間）
  during_enabled           boolean     not null default true,
  during_timings           text[]      not null default '{end_10}',

  -- GPS 連携（戻り限界アラート）
  gps_return_alert         boolean     not null default false,
  return_buffer_minutes    int         not null default 5  check (return_buffer_minutes between 0 and 120),
  walking_speed_m_per_min  int         not null default 80 check (walking_speed_m_per_min between 10 and 300),

  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),

  constraint notification_settings_pre_shoot_timings check (
    pre_shoot_timings <@ array['day_before', 'before_60', 'before_15', 'before_5', 'at_start']
  ),
  constraint notification_settings_during_timings check (
    during_timings <@ array['end_15', 'end_10', 'end_5', 'half']
  ),
  constraint notification_settings_day_before_time check (day_before_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);

comment on table public.notification_settings is '通知設定。1ユーザー1行。行が無いときはアプリ側の既定値（通知オフ）で動く';

create trigger notification_settings_set_updated_at
  before update on public.notification_settings
  for each row execute function public.set_updated_at();

create trigger notification_settings_record_tombstone
  after delete on public.notification_settings
  for each row execute function public.record_tombstone();

create trigger notification_settings_record_audit_log
  after insert or update or delete on public.notification_settings
  for each row execute function public.record_audit_log();

alter table public.notification_settings enable row level security;

create policy notification_settings_owner_all on public.notification_settings
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.notification_settings to authenticated;

-- ============================================================
-- 3. push_subscriptions
-- ============================================================
create table public.push_subscriptions (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references auth.users (id) on delete cascade,
  endpoint    text        not null unique,
  p256dh      text        not null,
  auth        text        not null,
  user_agent  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint push_subscriptions_endpoint_not_blank check (btrim(endpoint) <> '')
);

comment on table public.push_subscriptions is
  'Web Push の購読（端末・ブラウザごと）。端末には同期しない。画面からは /api/push/subscribe 経由で登録する';

create index push_subscriptions_user_id_idx on public.push_subscriptions (user_id);

create trigger push_subscriptions_set_updated_at
  before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

create trigger push_subscriptions_record_audit_log
  after insert or update or delete on public.push_subscriptions
  for each row execute function public.record_audit_log();

alter table public.push_subscriptions enable row level security;

create policy push_subscriptions_owner_all on public.push_subscriptions
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- ============================================================
-- 4. notification_deliveries
-- ============================================================
create table public.notification_deliveries (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users (id) on delete cascade,
  slot_id    uuid        not null references public.slots (id) on delete cascade,
  kind       text        not null,
  sent_at    timestamptz not null default now(),

  constraint notification_deliveries_unique unique (slot_id, kind),
  constraint notification_deliveries_kind check (
    kind in ('day_before', 'before_60', 'before_15', 'before_5', 'at_start', 'end_15', 'end_10', 'end_5', 'half')
  )
);

comment on table public.notification_deliveries is
  '送信済みの通知。(slot_id, kind) が一意で、同じ枠に同じ通知を二度送らない。サーバ（service role）だけが書く';

create index notification_deliveries_user_id_idx on public.notification_deliveries (user_id);

create trigger notification_deliveries_record_audit_log
  after insert or update or delete on public.notification_deliveries
  for each row execute function public.record_audit_log();

alter table public.notification_deliveries enable row level security;

-- 本人は読むだけ。書き込みは service role（RLS を通らない）だけ
create policy notification_deliveries_owner_select on public.notification_deliveries
  for select to authenticated
  using ((select auth.uid()) = user_id);

grant select on public.notification_deliveries to authenticated;
