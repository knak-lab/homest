-- homest: 明細の行ごとの「採用」チェック（外した行は集計から除外）
-- Supabase の SQL Editor に貼り付けて、一度だけ実行してください。
alter table public.cost_items add column if not exists adopted boolean not null default true;
notify pgrst, 'reload schema';
