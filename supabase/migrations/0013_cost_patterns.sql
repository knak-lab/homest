-- homest: 建物金額の複数パターン（見積書ごとに「合計に使う」かどうかとパターン名）
-- Supabase の SQL Editor に貼り付けて、一度だけ実行してください。
alter table public.cost_docs add column if not exists in_total boolean not null default true;
alter table public.cost_docs add column if not exists pattern_name text not null default '';
notify pgrst, 'reload schema';
