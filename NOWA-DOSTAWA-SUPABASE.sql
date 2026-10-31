-- Migracja: Nowa dostawa. Uruchom RAZ w Supabase SQL Editor po wykonaniu kopii zapasowej.
alter table public.products add column if not exists last_delivery_at timestamptz;
create table if not exists public.stock_deliveries (
 id bigint generated always as identity primary key,
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 note text not null default ''
);
create table if not exists public.stock_delivery_items (
 id bigint generated always as identity primary key,
 delivery_id bigint not null references public.stock_deliveries(id) on delete cascade,
 product_id uuid references public.products(id) on delete set null,
 product_name text not null,
 quantity integer not null check(quantity > 0)
);
alter table public.stock_deliveries enable row level security;
alter table public.stock_delivery_items enable row level security;
drop policy if exists "dawid reads deliveries" on public.stock_deliveries;
create policy "dawid reads deliveries" on public.stock_deliveries for select to authenticated using (auth.uid() = 'e6332f8a-c932-405c-8a05-367e1c38daf7'::uuid and public.is_admin());
drop policy if exists "dawid reads delivery items" on public.stock_delivery_items;
create policy "dawid reads delivery items" on public.stock_delivery_items for select to authenticated using (auth.uid() = 'e6332f8a-c932-405c-8a05-367e1c38daf7'::uuid and public.is_admin());
create or replace function public.receive_stock_delivery(p_items jsonb, p_note text default '')
returns bigint
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
 actor uuid := auth.uid();
 entry jsonb;
 pid uuid;
 qty integer;
 title text;
 receipt bigint;
 count_items integer := 0;
begin
 if actor is distinct from 'e6332f8a-c932-405c-8a05-367e1c38daf7'::uuid or not public.is_admin() then
   raise exception 'Tylko Dawid może przyjmować dostawy';
 end if;
 if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 300 then
   raise exception 'Nieprawidłowa lista dostawy';
 end if;
 if length(coalesce(p_note,'')) > 500 then raise exception 'Zbyt długa notatka'; end if;
 -- Odrzuć powtarzające się produkty, aby historia nie była niejednoznaczna.
 if (select count(distinct item->>'product_id') from jsonb_array_elements(p_items) item) <> jsonb_array_length(p_items) then
   raise exception 'Produkt występuje więcej niż raz';
 end if;
 insert into public.stock_deliveries(created_by,note) values (actor,coalesce(p_note,'')) returning id into receipt;
 for entry in select value from jsonb_array_elements(p_items) as t(value) order by value->>'product_id' loop
   if not(entry ? 'product_id') or not(entry ? 'quantity') then raise exception 'Niepełna pozycja dostawy'; end if;
   pid := (entry->>'product_id')::uuid;
   qty := (entry->>'quantity')::integer;
   if qty < 1 or qty > 1000000 then raise exception 'Nieprawidłowa ilość'; end if;
   update public.products set quantity = quantity + qty, last_delivery_at = now()
     where id = pid and quantity <= 2147483647 - qty
     returning name into title;
   if not found then raise exception 'Produkt nie istnieje lub stan byłby zbyt duży'; end if;
   insert into public.stock_delivery_items(delivery_id,product_id,product_name,quantity)
     values (receipt,pid,title,qty);
   count_items := count_items + 1;
 end loop;
 if count_items = 0 then raise exception 'Pusta dostawa'; end if;
 return receipt;
end $$;
revoke all on function public.receive_stock_delivery(jsonb,text) from public,anon;
grant execute on function public.receive_stock_delivery(jsonb,text) to authenticated;
grant select on public.stock_deliveries,public.stock_delivery_items to authenticated;
notify pgrst, 'reload schema';
