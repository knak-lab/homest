-- 予算：家具・家電とDIY（外構・植栽など）の品目リスト
-- [{id, cat: 'furniture'|'diy', name, qty, price(円/1つ), on, url, note}]
alter table public.house_plans add column if not exists furnish_items jsonb;
