-- Deployed to Supabase project magazyn on 2026-11-03.
-- Accurate snapshots are recorded only for NEW history entries and order completions.
-- Older rows intentionally remain NULL rather than displaying invented past totals.

alter table public.stock_history
  add column if not exists total_bb_after integer,
  add column if not exists total_lq_after integer;

alter table public.admin_orders
  add column if not exists total_bb_at_completion integer,
  add column if not exists total_lq_at_completion integer;

create or replace function public.record_history_stock_totals()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare bb integer; lq integer;
begin
  select coalesce(sum(quantity) filter (where product_type = 'BB'), 0)::integer,
         coalesce(sum(quantity) filter (where product_type = 'LQ'), 0)::integer
    into bb, lq from public.products;
  update public.stock_history set total_bb_after = bb, total_lq_after = lq where id = new.id;
  return null;
end $$;

drop trigger if exists trg_history_stock_totals on public.stock_history;
create trigger trg_history_stock_totals after insert on public.stock_history
for each row execute function public.record_history_stock_totals();

create or replace function public.record_order_completion_totals()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare bb integer; lq integer;
begin
  if new.status = 'zrealizowane' and old.status is distinct from 'zrealizowane' then
    select coalesce(sum(quantity) filter (where product_type = 'BB'), 0)::integer,
           coalesce(sum(quantity) filter (where product_type = 'LQ'), 0)::integer
      into bb, lq from public.products;
    update public.admin_orders
      set total_bb_at_completion = bb, total_lq_at_completion = lq
      where id = new.id;
  end if;
  return null;
end $$;

drop trigger if exists trg_order_completion_totals on public.admin_orders;
create trigger trg_order_completion_totals after update of status on public.admin_orders
for each row execute function public.record_order_completion_totals();

revoke all on function public.record_history_stock_totals() from public, anon, authenticated;
revoke all on function public.record_order_completion_totals() from public, anon, authenticated;
notify pgrst, 'reload schema';
