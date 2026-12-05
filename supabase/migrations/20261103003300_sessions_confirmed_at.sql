-- CamFlow: 確定撮影情報を登録した日時
--
-- ダッシュボードの撮影料グラフは、支払方法が「支払済み」の撮影を「確定情報を登録した月」に数える。
-- updated_at は保管先の登録などでも変わるため、確定した日時を別に持つ。

alter table public.sessions add column confirmed_at timestamptz;

-- 既存の確定済みは、分かる範囲で最後に更新された日時にする
update public.sessions set confirmed_at = updated_at where status in ('confirmed', 'done');

comment on column public.sessions.confirmed_at is '確定撮影情報を登録した日時。予約中・予約を通さない過去データは NULL の場合がある';
