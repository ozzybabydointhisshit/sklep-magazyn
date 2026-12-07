create or replace function public.receive_stock_delivery_bulk(
  p_items jsonb,
  p_new_product_type text,
  p_note text default ''
)
returns bigint
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_actor uuid := auth.uid();
  v_entry jsonb;
  v_name text;
  v_qty integer;
  v_product_id uuid;
  v_product_name text;
  v_existing_count integer;
  v_delivery_id bigint;
  v_count integer := 0;
begin
  if v_actor is distinct from 'e6332f8a-c932-405c-8a05-367e1c38daf7'::uuid or not public.is_admin() then
    raise exception 'Tylko Dawid może przyjmować dostawy';
  end if;
  if p_new_product_type is null or p_new_product_type not in ('LQ','BB','Twins') then
    raise exception 'Wybierz kategorię nowych smaków: LQ, BB lub Twins';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 300 then
    raise exception 'Nieprawidłowa lista dostawy';
  end if;
  if length(coalesce(p_note,'')) > 500 then
    raise exception 'Zbyt długa notatka';
  end if;

  insert into public.stock_deliveries(created_by,note)
  values(v_actor,coalesce(p_note,''))
  returning id into v_delivery_id;

  for v_entry in select value from jsonb_array_elements(p_items) as t(value) loop
    v_name := trim(coalesce(v_entry->>'name',''));
    v_qty := (v_entry->>'quantity')::integer;
    if v_name = '' or length(v_name) > 150 then
      raise exception 'Nieprawidłowa nazwa smaku';
    end if;
    if v_qty is null or v_qty < 1 or v_qty > 1000000 then
      raise exception 'Nieprawidłowa ilość dla smaku: %', v_name;
    end if;

    if nullif(v_entry->>'product_id','') is not null then
      select id,name into v_product_id,v_product_name
      from public.products
      where id = (v_entry->>'product_id')::uuid
      for update;
      if not found then
        raise exception 'Nie znaleziono produktu: %', v_name;
      end if;
    else
      select count(*) into v_existing_count
      from public.products
      where lower(trim(name)) = lower(v_name);
      if v_existing_count > 1 then
        raise exception 'W katalogu jest więcej niż jeden produkt o nazwie: %', v_name;
      elsif v_existing_count = 1 then
        select id,name into v_product_id,v_product_name
        from public.products
        where lower(trim(name)) = lower(v_name)
        for update;
      else
        insert into public.products(name,description,price,quantity,product_type,last_delivery_at,is_new_arrival)
        values(v_name,'',null,0,p_new_product_type,now(),true)
        returning id,name into v_product_id,v_product_name;
      end if;
    end if;

    update public.products
    set quantity = quantity + v_qty,
        last_delivery_at = now(),
        is_new_arrival = case when created_at > now() - interval '7 days' then true else is_new_arrival end
    where id = v_product_id
      and quantity <= 2147483647 - v_qty
    returning name into v_product_name;
    if not found then
      raise exception 'Nie można zwiększyć stanu produktu: %', v_name;
    end if;

    insert into public.stock_delivery_items(delivery_id,product_id,product_name,quantity)
    values(v_delivery_id,v_product_id,v_product_name,v_qty);
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception 'Pusta dostawa';
  end if;
  return v_delivery_id;
end
$function$;

revoke execute on function public.receive_stock_delivery_bulk(jsonb,text,text) from public;
revoke execute on function public.receive_stock_delivery_bulk(jsonb,text,text) from anon;
grant execute on function public.receive_stock_delivery_bulk(jsonb,text,text) to authenticated;