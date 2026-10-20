-- Uruchom raz w Supabase -> SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (length(trim(display_name)) > 0),
  created_at timestamptz not null default now()
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  description text not null default '',
  price numeric(12,2) check (price is null or price >= 0),
  quantity integer not null default 0 check (quantity >= 0),
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.site_settings (
  id integer primary key default 1 check (id = 1),
  store_name text not null default 'STOCKROOM',
  price_list text not null default 'Skontaktuj się z nami, aby poznać aktualny cennik.',
  updated_at timestamptz not null default now()
);
insert into public.site_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.stock_history (
  id bigint generated always as identity primary key,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  change_amount integer not null,
  quantity_after integer not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_name text not null,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.admins where user_id = (select auth.uid())) $$;

create or replace function public.log_stock_change() returns trigger
language plpgsql security definer set search_path = public
as $$
declare person text;
declare amount integer;
begin
  if tg_op = 'UPDATE' then
    new.updated_at = now();
    amount := new.quantity - old.quantity;
  else
    amount := new.quantity;
  end if;
  if amount <> 0 then
    select display_name into person from public.admins where user_id = auth.uid();
    insert into public.stock_history(product_id, product_name, change_amount, quantity_after, actor_id, actor_name)
    values (new.id, new.name, amount, new.quantity, auth.uid(), coalesce(person, 'Administrator'));
  end if;
  return new;
end $$;

drop trigger if exists trg_stock_change on public.products;
create trigger trg_stock_change before insert or update on public.products
for each row execute function public.log_stock_change();

-- Jedyna metoda zmiany ilości w panelu: operacja atomowa, bez utraconych aktualizacji.
create or replace function public.adjust_stock(p_product_id uuid, p_delta integer)
returns void language plpgsql security invoker set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Brak uprawnień'; end if;
  if p_delta = 0 then raise exception 'Zmiana musi być różna od zera'; end if;
  update public.products set quantity = quantity + p_delta where id = p_product_id
    and quantity + p_delta >= 0;
  if not found then raise exception 'Produkt nie istnieje lub niewystarczający stan'; end if;
end $$;

alter table public.admins enable row level security;
alter table public.products enable row level security;
alter table public.site_settings enable row level security;
alter table public.stock_history enable row level security;

-- Każdy widzi katalog i cennik, ale nie widzi danych administratorów ani historii.
create policy "public products read" on public.products for select to anon, authenticated using (true);
create policy "admins products insert" on public.products for insert to authenticated with check (public.is_admin());
create policy "admins products update" on public.products for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admins products delete" on public.products for delete to authenticated using (public.is_admin());
create policy "public settings read" on public.site_settings for select to anon, authenticated using (true);
create policy "admins settings update" on public.site_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admins read history" on public.stock_history for select to authenticated using (public.is_admin());
create policy "admins see themselves" on public.admins for select to authenticated using (user_id = (select auth.uid()));

-- Historia jest automatycznie zapisywana przez trigger; klient nie ma uprawnień do edycji/usuwania.
revoke all on public.stock_history from anon, authenticated;
grant select on public.stock_history to authenticated;

-- Zdjęcia produktów, odczyt publiczny, zapis tylko dla administratorów.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 5242880, array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update set public = true;
create policy "public product image read" on storage.objects for select to anon, authenticated using (bucket_id = 'product-images');
create policy "admin product image upload" on storage.objects for insert to authenticated with check (bucket_id = 'product-images' and public.is_admin());
create policy "admin product image update" on storage.objects for update to authenticated using (bucket_id = 'product-images' and public.is_admin()) with check (bucket_id = 'product-images' and public.is_admin());
create policy "admin product image delete" on storage.objects for delete to authenticated using (bucket_id = 'product-images' and public.is_admin());

-- WAŻNE: Załóż konta administratorów w Supabase -> Authentication -> Users.
-- Następnie dodaj ich ID poniższym poleceniem, maksymalnie trzy wiersze:
-- insert into public.admins (user_id, display_name) values
-- ('UUID_PIERWSZEGO_UZYTKOWNIKA', 'Anna'),
-- ('UUID_DRUGIEGO_UZYTKOWNIKA', 'Bartek'),
-- ('UUID_TRZECIEGO_UZYTKOWNIKA', 'Karol');
-- Nie dodawaj więcej niż 3 osób do tabeli admins.
