-- homest: 費用の明細管理（見積書ごとの明細・状態・支払いスケジュール・VE/CD検討・抜け漏れチェック・見積書PDFの添付）
-- Supabase の SQL Editor に貼り付けて、一度だけ実行してください。

-- 見積書（業者・書類ごと）
create table if not exists public.cost_docs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  vendor text not null default '',          -- 業者名
  title text not null default '',           -- 書類名・工事名
  issued_on date,                           -- 発行日
  tax_mode text not null default 'incl' check (tax_mode in ('excl', 'incl')), -- 明細が税抜（合計に消費税10%を足す）か税込か
  bucket text not null default 'fees' check (bucket in ('land', 'building', 'exterior', 'fees', 'living')), -- 区分の既定値
  status text not null default 'estimate' check (status in ('budget', 'rough', 'estimate', 'contract')), -- 状態の既定値
  note text not null default '',
  sort double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cost_docs_household_idx on public.cost_docs(household_id);

-- 明細（見積書の1行ずつ）。金額は円。amount が空なら 数量×単価
create table if not exists public.cost_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  doc_id uuid not null references public.cost_docs(id) on delete cascade,
  section text not null default '',         -- 見出し（仮設工事・A.建物本体価格 など）
  name text not null default '',
  spec text not null default '',            -- 規格・仕様
  qty numeric,
  unit text not null default '',
  unit_price numeric,
  amount numeric,
  taxable boolean not null default true,    -- 税抜の見積書で消費税の対象か（税込後の値引きなどは false）
  bucket text check (bucket in ('land', 'building', 'exterior', 'fees', 'living')), -- 空なら見積書の区分
  status text check (status in ('budget', 'rough', 'estimate', 'contract')),        -- 空なら見積書の状態
  note text not null default '',
  sort double precision not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists cost_items_doc_idx on public.cost_items(doc_id);
create index if not exists cost_items_household_idx on public.cost_items(household_id);

-- 支払いスケジュール
create table if not exists public.cost_payments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  doc_id uuid references public.cost_docs(id) on delete cascade,
  label text not null default '',
  due_on date,
  amount numeric,                           -- 円（税込）
  source text not null default 'tbd' check (source in ('own', 'loan', 'bridge', 'tbd')), -- 自己資金・住宅ローン・つなぎ融資・未定
  paid boolean not null default false,
  paid_on date,
  note text not null default '',
  sort double precision not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists cost_payments_household_idx on public.cost_payments(household_id);

-- VE・CD（コストダウン）検討
create table if not exists public.cost_ve (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  doc_id uuid references public.cost_docs(id) on delete set null,
  title text not null default '',
  delta numeric,                            -- 増減額（円・税込）。減額はマイナス
  status text not null default 'idea' check (status in ('idea', 'considering', 'adopted', 'rejected', 'reflected')),
  note text not null default '',
  sort double precision not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists cost_ve_household_idx on public.cost_ve(household_id);

-- 抜け漏れチェック（項目キー → { state, amount, note }）
alter table public.house_plans add column if not exists cost_checks jsonb;

alter table public.cost_docs enable row level security;
alter table public.cost_items enable row level security;
alter table public.cost_payments enable row level security;
alter table public.cost_ve enable row level security;
drop policy if exists cost_docs_all on public.cost_docs;
create policy cost_docs_all on public.cost_docs for all to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));
drop policy if exists cost_items_all on public.cost_items;
create policy cost_items_all on public.cost_items for all to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));
drop policy if exists cost_payments_all on public.cost_payments;
create policy cost_payments_all on public.cost_payments for all to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));
drop policy if exists cost_ve_all on public.cost_ve;
create policy cost_ve_all on public.cost_ve for all to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));

-- 見積書にも添付（PDF・写真・リンク）を付けられるようにする
alter table public.attachments drop constraint if exists attachments_target_type_check;
alter table public.attachments add constraint attachments_target_type_check
  check (target_type in ('wish', 'land', 'builder', 'area', 'agency', 'cost_doc'));
alter table public.attachments drop constraint if exists attachments_kind_check;
alter table public.attachments add constraint attachments_kind_check
  check (kind in ('link', 'image', 'file'));

-- 見積書を消したら、その添付の行も消す（ファイル本体はアプリ側で削除）
create or replace function public.cleanup_cost_doc() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.attachments where target_type = 'cost_doc' and target_id = old.id;
  return old;
end $$;
drop trigger if exists cost_docs_cleanup on public.cost_docs;
create trigger cost_docs_cleanup after delete on public.cost_docs
  for each row execute function public.cleanup_cost_doc();

notify pgrst, 'reload schema';
