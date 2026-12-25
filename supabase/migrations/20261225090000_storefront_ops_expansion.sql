-- Storefront & operations expansion:
--   1. Structured product attributes (socket, RAM type, wattage, VRAM, capacity) for compare & build compatibility.
--   2. Immutable unit_cost snapshots on order_items + profit / margin_pct in dashboard metrics.
--   3. COD reliability scoring per phone (order snapshot columns + staff stats RPC).
--   4. Guest self-cancellation for pending unpaid orders (restores stock via audited movements).
--   5. Back-in-stock phone alert requests (guest RPC + staff read / mark-notified).
--   6. Admin audit log with database triggers on price/product, promotion and store settings changes.

-- ---------------------------------------------------------------------------
-- 1. Structured product attributes
-- ---------------------------------------------------------------------------
alter table public.products add column if not exists attributes jsonb not null default '{}'::jsonb;
alter table public.products drop constraint if exists products_attributes_object_check;
alter table public.products add constraint products_attributes_object_check check (jsonb_typeof(attributes) = 'object');

grant select (attributes) on public.products to anon;
grant update (attributes) on public.products to authenticated;

create or replace function private.derive_product_attributes(
  p_category_slug text,
  p_name text,
  p_specs jsonb
)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_specs_text text := '';
  v_txt text := '';
  v_attrs jsonb := '{}'::jsonb;
  v_sockets text[] := '{}';
  v_num integer;
  v_match text[];
begin
  if jsonb_typeof(coalesce(p_specs, '[]'::jsonb)) = 'array' then
    select coalesce(string_agg(value, ' '), '') into v_specs_text from jsonb_array_elements_text(p_specs);
  end if;
  v_txt := upper(coalesce(p_name, '') || ' ' || coalesce(v_specs_text, ''));

  if v_txt ~ '(^|[^A-Z0-9])AM5([^0-9]|$)' then v_sockets := array_append(v_sockets, 'AM5'); end if;
  if v_txt ~ '(^|[^A-Z0-9])AM4([^0-9]|$)' then v_sockets := array_append(v_sockets, 'AM4'); end if;
  if v_txt ~ 'LGA[ -]?1851' then v_sockets := array_append(v_sockets, 'LGA1851'); end if;
  if v_txt ~ 'LGA[ -]?1700' then v_sockets := array_append(v_sockets, 'LGA1700'); end if;

  if p_category_slug in ('processeurs', 'cartes-meres') and cardinality(v_sockets) > 0 then
    v_attrs := v_attrs || jsonb_build_object('socket', v_sockets[1]);
  elsif p_category_slug = 'refroidissement' and cardinality(v_sockets) > 0 then
    v_attrs := v_attrs || jsonb_build_object('sockets', to_jsonb(v_sockets));
  end if;

  if p_category_slug in ('cartes-meres', 'memoire-ram') then
    if v_txt ~ '(^|[^A-Z0-9])DDR5([^0-9]|$)' then
      v_attrs := v_attrs || jsonb_build_object('ramType', 'DDR5');
    elsif v_txt ~ '(^|[^A-Z0-9])DDR4([^0-9]|$)' then
      v_attrs := v_attrs || jsonb_build_object('ramType', 'DDR4');
    end if;
  end if;

  if p_category_slug = 'alimentations' then
    v_num := substring(v_txt from '([0-9]{3,4})[ ]?W')::integer;
    if v_num is not null and v_num between 200 and 3000 then
      v_attrs := v_attrs || jsonb_build_object('powerW', v_num);
    end if;
  end if;

  if p_category_slug = 'cartes-graphiques' then
    v_num := substring(v_txt from '([0-9]{1,3})[ ]?GB')::integer;
    if v_num is not null and v_num between 1 and 256 then
      v_attrs := v_attrs || jsonb_build_object('vramGb', v_num);
    end if;
  end if;

  if p_category_slug in ('cartes-graphiques', 'processeurs') then
    v_num := substring(v_txt from '([0-9]{2,3})[ ]?W')::integer;
    if v_num is not null and v_num between 15 and 1200 then
      v_attrs := v_attrs || jsonb_build_object('tdpW', v_num);
    end if;
  end if;

  if p_category_slug = 'memoire-ram' then
    v_match := regexp_match(v_txt, '([0-9]+)[ ]*[×X][ ]*([0-9]+)[ ]?GB');
    if v_match is not null and cardinality(v_match) = 2 then
      v_attrs := v_attrs || jsonb_build_object('ramCapacityGb', v_match[1]::integer * v_match[2]::integer);
    else
      v_num := substring(v_txt from '([0-9]{1,3})[ ]?GB')::integer;
      if v_num is not null and v_num > 0 then
        v_attrs := v_attrs || jsonb_build_object('ramCapacityGb', v_num);
      end if;
    end if;
  end if;

  return v_attrs;
end;
$$;

revoke all on function private.derive_product_attributes(text, text, jsonb) from public, anon, authenticated;
grant execute on function private.derive_product_attributes(text, text, jsonb) to service_role;

create or replace function public.sync_product_attributes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cat_slug text := '';
  v_derived jsonb;
begin
  select slug into v_cat_slug from public.categories where id = NEW.category_id;
  v_derived := private.derive_product_attributes(coalesce(v_cat_slug, ''), NEW.name, NEW.specs);
  if TG_OP = 'INSERT' or NEW.attributes is distinct from OLD.attributes then
    NEW.attributes := v_derived || coalesce(NEW.attributes, '{}'::jsonb);
  else
    NEW.attributes := coalesce(NEW.attributes, '{}'::jsonb) || v_derived;
  end if;
  return NEW;
end;
$$;

drop trigger if exists products_sync_attributes on public.products;
create trigger products_sync_attributes
before insert or update on public.products
for each row execute function public.sync_product_attributes();

-- Backfill existing catalog rows from category slug, name and specs strings.
update public.products as p
set attributes = private.derive_product_attributes(c.slug, p.name, p.specs) || coalesce(p.attributes, '{}'::jsonb)
from public.categories as c
where c.id = p.category_id;

-- ---------------------------------------------------------------------------
-- 2. Unit cost snapshots and profit / margin dashboard metrics
-- ---------------------------------------------------------------------------
alter table public.order_items add column if not exists unit_cost numeric not null default 0;
alter table public.order_items drop constraint if exists order_items_unit_cost_nonnegative;
alter table public.order_items add constraint order_items_unit_cost_nonnegative check (unit_cost >= 0);

update public.order_items as oi
set unit_cost = coalesce(p.cost_price, 0)
from public.products as p
where p.id = oi.product_id and oi.unit_cost = 0;

create or replace function public.set_order_item_unit_cost()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cost numeric;
begin
  if NEW.unit_cost is null or NEW.unit_cost = 0 then
    select coalesce(p.cost_price, 0) into v_cost from public.products as p where p.id = NEW.product_id;
    NEW.unit_cost := coalesce(v_cost, 0);
  end if;
  return NEW;
end;
$$;

drop trigger if exists order_items_set_unit_cost on public.order_items;
create trigger order_items_set_unit_cost
before insert on public.order_items
for each row execute function public.set_order_item_unit_cost();

-- Dashboard metrics (preserves existing metrics + manager guard, adds profit & margin_pct).
CREATE OR REPLACE FUNCTION public.get_dashboard_metrics(p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_days integer := greatest(7, least(coalesce(p_days, 30), 365));
  v_from date := current_date - (v_days - 1);
  v_prev_from date := v_from - v_days;
  v_until timestamp := (v_from + v_days)::timestamp;
  v_prev_until timestamp := v_from::timestamp;
  v_from_ts timestamp := v_from::timestamp;
  v_result jsonb;
  v_profit_current numeric := 0;
  v_profit_previous numeric := 0;
  v_netprod_current numeric := 0;
  v_netprod_previous numeric := 0;
begin
  if not public.is_manager() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  select coalesce(sum((o.subtotal - o.discount_total) - coalesce(c.cost, 0)), 0),
         coalesce(sum(o.subtotal - o.discount_total), 0)
    into v_profit_current, v_netprod_current
    from public.orders as o
    left join (
      select order_id, sum(quantity * coalesce(unit_cost, 0)) as cost
        from public.order_items group by order_id
    ) as c on c.order_id = o.id
   where o.created_at >= v_from_ts and o.created_at < v_until
     and o.status not in ('cancelled', 'returned');

  select coalesce(sum((o.subtotal - o.discount_total) - coalesce(c.cost, 0)), 0),
         coalesce(sum(o.subtotal - o.discount_total), 0)
    into v_profit_previous, v_netprod_previous
    from public.orders as o
    left join (
      select order_id, sum(quantity * coalesce(unit_cost, 0)) as cost
        from public.order_items group by order_id
    ) as c on c.order_id = o.id
   where o.created_at >= v_prev_from::timestamp and o.created_at < v_prev_until
     and o.status not in ('cancelled', 'returned');

  select jsonb_build_object(
    'range_days', v_days,
    'from', v_from,
    'to', current_date,
    'current', jsonb_build_object(
      'profit', round(v_profit_current), 'margin_pct', case when v_netprod_current > 0 then round(v_profit_current * 100 / v_netprod_current, 1) else 0 end, 'revenue', coalesce((select sum(total) from public.orders where created_at >= v_from_ts and created_at < v_until and status not in ('cancelled', 'returned')), 0),
      'orders', (select count(*) from public.orders where created_at >= v_from_ts and created_at < v_until),
      'net_orders', (select count(*) from public.orders where created_at >= v_from_ts and created_at < v_until and status not in ('cancelled', 'returned')),
      'new_customers', (select count(*) from public.customers where created_at >= v_from_ts and created_at < v_until)
    ),
    'previous', jsonb_build_object(
      'profit', round(v_profit_previous), 'margin_pct', case when v_netprod_previous > 0 then round(v_profit_previous * 100 / v_netprod_previous, 1) else 0 end, 'revenue', coalesce((select sum(total) from public.orders where created_at >= v_prev_from::timestamp and created_at < v_prev_until and status not in ('cancelled', 'returned')), 0),
      'orders', (select count(*) from public.orders where created_at >= v_prev_from::timestamp and created_at < v_prev_until),
      'net_orders', (select count(*) from public.orders where created_at >= v_prev_from::timestamp and created_at < v_prev_until and status not in ('cancelled', 'returned')),
      'new_customers', (select count(*) from public.customers where created_at >= v_prev_from::timestamp and created_at < v_prev_until)
    ),
    'open_orders', (select count(*) from public.orders where status in ('pending', 'confirmed', 'processing', 'shipped')),
    'pending_orders', (select count(*) from public.orders where status = 'pending'),
    'low_stock_count', (select count(*) from public.products where status = 'active' and stock <= low_stock_threshold),
    'active_products', (select count(*) from public.products where status = 'active'),
    'customers_total', (select count(*) from public.customers),
    'unpaid_total', coalesce((select sum(total) from public.orders where payment_status = 'unpaid' and status not in ('cancelled', 'returned')), 0),
    'avg_rating', coalesce((select round(avg(rating)::numeric, 2) from public.product_reviews where status = 'approved'), 0),
    'pending_reviews', (select count(*) from public.product_reviews where status = 'pending'),
    'subscribers', (select count(*) from public.newsletter_subscribers where status = 'subscribed'),
    'revenue_series', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', to_char(d, 'YYYY-MM-DD'),
        'revenue', coalesce(r.revenue, 0),
        'orders', coalesce(r.orders, 0)
      ) order by d)
      from generate_series(v_from, v_from + v_days - 1, interval '1 day') d
      left join (
        select date_trunc('day', created_at)::date as day, sum(total) as revenue, count(*)::integer as orders
        from public.orders
        where created_at >= v_from_ts and created_at < v_until and status not in ('cancelled', 'returned')
        group by 1
      ) r on r.day = d::date
    ), '[]'::jsonb),
    'customer_series', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', to_char(d, 'YYYY-MM-DD'),
        'customers', coalesce(c.customers, 0)
      ) order by d)
      from generate_series(v_from, v_from + v_days - 1, interval '1 day') d
      left join (
        select date_trunc('day', created_at)::date as day, count(*)::integer as customers
        from public.customers
        where created_at >= v_from_ts and created_at < v_until
        group by 1
      ) c on c.day = d::date
    ), '[]'::jsonb),
    'orders_by_status', coalesce((
      select jsonb_object_agg(status, total) from (
        select status::text as status, count(*)::integer as total
        from public.orders
        where created_at >= v_from_ts and created_at < v_until
        group by 1
      ) s
    ), '{}'::jsonb),
    'top_products', coalesce((
      select jsonb_agg(x) from (
        select oi.product_name, oi.product_brand, sum(oi.quantity)::integer as units, sum(oi.line_total) as revenue
        from public.order_items oi
        join public.orders o on o.id = oi.order_id
        where o.created_at >= v_from_ts and o.created_at < v_until and o.status not in ('cancelled', 'returned')
        group by 1, 2
        order by revenue desc
        limit 5
      ) x
    ), '[]'::jsonb),
    'top_customers', coalesce((
      select jsonb_agg(x) from (
        select c.id, c.full_name, c.phone, count(o.id)::integer as orders, sum(o.total) as revenue
        from public.customers c
        join public.orders o on o.customer_id = c.id
        where o.created_at >= v_from_ts and o.created_at < v_until and o.status not in ('cancelled', 'returned')
        group by 1, 2, 3
        order by revenue desc
        limit 5
      ) x
    ), '[]'::jsonb),
    'revenue_by_wilaya', coalesce((
      select jsonb_agg(x) from (
        select wilaya_name, sum(total) as revenue, count(*)::integer as orders
        from public.orders
        where created_at >= v_from_ts and created_at < v_until and status not in ('cancelled', 'returned')
        group by 1
        order by revenue desc
        limit 6
      ) x
    ), '[]'::jsonb),
    'low_stock', coalesce((
      select jsonb_agg(x) from (
        select id, name, sku, stock, low_stock_threshold
        from public.products
        where status = 'active' and stock <= low_stock_threshold
        order by stock asc, name asc
        limit 6
      ) x
    ), '[]'::jsonb),
    'recent_orders', coalesce((
      select jsonb_agg(x) from (
        select id, order_number, customer_name, total, status, payment_status, created_at
        from public.orders
        order by created_at desc
        limit 6
      ) x
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 3. COD reliability scoring
-- ---------------------------------------------------------------------------
alter table public.orders add column if not exists cod_prior_orders integer not null default 0;
alter table public.orders add column if not exists cod_prior_cancelled integer not null default 0;
alter table public.orders add column if not exists cod_risk_level text not null default 'normal';
alter table public.orders drop constraint if exists orders_cod_risk_level_check;
alter table public.orders add constraint orders_cod_risk_level_check check (cod_risk_level in ('normal', 'watch', 'high'));

create or replace function private.cod_risk_tier(p_total integer, p_bad integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_bad >= 3 or (p_bad >= 2 and p_bad * 2 >= p_total and p_total > 0) then 'high'
    when p_bad >= 1 then 'watch'
    else 'normal'
  end;
$$;

create or replace function public.set_order_cod_risk()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text := private.normalize_phone(NEW.customer_phone);
  v_total integer := 0;
  v_bad integer := 0;
begin
  select count(*)::integer,
         count(*) filter (where o.status in ('cancelled', 'returned'))::integer
    into v_total, v_bad
    from public.orders as o
   where private.normalize_phone(o.customer_phone) = v_phone
     and o.status in ('delivered', 'cancelled', 'returned');

  NEW.cod_prior_orders := v_total;
  NEW.cod_prior_cancelled := v_bad;
  NEW.cod_risk_level := private.cod_risk_tier(v_total, v_bad);
  return NEW;
end;
$$;

drop trigger if exists orders_set_cod_risk on public.orders;
create trigger orders_set_cod_risk
before insert on public.orders
for each row execute function public.set_order_cod_risk();

create or replace function public.get_customer_cod_stats()
returns table (
  phone text,
  orders_count integer,
  delivered_count integer,
  cancelled_count integer,
  returned_count integer,
  resolved_count integer,
  risk_level text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  return query
    select private.normalize_phone(o.customer_phone) as phone,
           count(*)::integer as orders_count,
           count(*) filter (where o.status = 'delivered')::integer as delivered_count,
           count(*) filter (where o.status = 'cancelled')::integer as cancelled_count,
           count(*) filter (where o.status = 'returned')::integer as returned_count,
           count(*) filter (where o.status in ('delivered', 'cancelled', 'returned'))::integer as resolved_count,
           private.cod_risk_tier(
             count(*) filter (where o.status in ('delivered', 'cancelled', 'returned'))::integer,
             count(*) filter (where o.status in ('cancelled', 'returned'))::integer
           ) as risk_level
      from public.orders as o
     group by 1;
end;
$$;

revoke all on function public.get_customer_cod_stats() from public, anon, authenticated;
grant execute on function public.get_customer_cod_stats() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Guest self-cancellation for pending unpaid orders
-- ---------------------------------------------------------------------------
create or replace function public.cancel_guest_order(p_order_number text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_number text := upper(private.clean_text(p_order_number, 32));
  v_phone text := private.normalize_phone(p_phone);
  v_item record;
begin
  perform private.enforce_client_rate_limit('cancel_order_ip', 10, 60);

  if v_number !~ '^NP-[0-9]{4}-[A-Z0-9]{5,10}$' or v_phone !~ '^0[5-7][0-9]{8}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Check the order number and phone number.');
  end if;

  perform private.enforce_rate_limit(
    'cancel_guest_order',
    md5(coalesce(private.request_ip(), 'local') || ':' || v_number),
    6,
    3600
  );

  select * into v_order from public.orders as o
   where o.order_number = v_number
     and private.normalize_phone(o.customer_phone) = v_phone
   limit 1
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found', 'message', 'Order not found for this phone number.');
  end if;

  if v_order.status <> 'pending' then
    return jsonb_build_object('ok', false, 'code', 'not_pending', 'message', 'Only pending orders can be cancelled online. Please contact our team.');
  end if;

  if v_order.payment_status <> 'unpaid' then
    return jsonb_build_object('ok', false, 'code', 'paid', 'message', 'This order is already paid. Please contact our team for a refund.');
  end if;

  for v_item in
    select product_id, quantity from public.order_items
     where order_id = v_order.id and product_id is not null
  loop
    update public.products set stock = stock + v_item.quantity where id = v_item.product_id;
    insert into public.inventory_movements (product_id, delta, reason, note, order_id, created_by)
    values (
      v_item.product_id,
      v_item.quantity,
      'cancellation'::public.movement_reason,
      'Order ' || v_order.order_number || ' cancelled online by customer',
      v_order.id,
      auth.uid()
    );
  end loop;

  update public.orders set status = 'cancelled', updated_at = now() where id = v_order.id;

  insert into public.order_events (order_id, status, note, customer_note, created_by)
  values (v_order.id, 'cancelled', 'Cancelled online by customer from tracking page', 'Your order has been cancelled.', null);

  return jsonb_build_object('ok', true, 'order_number', v_order.order_number, 'status', 'cancelled');
end;
$$;

revoke all on function public.cancel_guest_order(text, text) from public, authenticated;
grant execute on function public.cancel_guest_order(text, text) to anon;

-- ---------------------------------------------------------------------------
-- 5. Back-in-stock alerts
-- ---------------------------------------------------------------------------
create table if not exists public.restock_notifications (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  phone text not null,
  status text not null default 'pending' check (status in ('pending', 'notified', 'cancelled')),
  created_at timestamptz not null default now(),
  notified_at timestamptz
);

create index if not exists restock_notifications_product_idx on public.restock_notifications (product_id, status);
create unique index if not exists restock_notifications_pending_uidx
  on public.restock_notifications (product_id, phone) where status = 'pending';

alter table public.restock_notifications enable row level security;

drop policy if exists "restock_staff_read" on public.restock_notifications;
create policy "restock_staff_read" on public.restock_notifications
for select to authenticated using (public.is_staff());

revoke all on public.restock_notifications from public, anon, authenticated;
grant select on public.restock_notifications to authenticated;

create or replace function public.request_restock_alert(p_product_id uuid, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text := private.normalize_phone(p_phone);
  v_stock integer;
  v_id uuid;
begin
  perform private.enforce_client_rate_limit('restock_ip', 8, 600);

  if v_phone !~ '^0[5-7][0-9]{8}$' then
    raise exception 'Enter a valid Algerian mobile number (0X XX XX XX XX).';
  end if;

  perform private.enforce_rate_limit(
    'restock_pair',
    md5(coalesce(private.request_ip(), 'local') || ':' || coalesce(p_product_id::text, '') || ':' || v_phone),
    4,
    86400
  );

  if p_product_id is null then
    raise exception 'Choose a product first.';
  end if;

  select stock into v_stock from public.products where id = p_product_id and status = 'active';
  if not found then
    raise exception 'This product is no longer available.';
  end if;

  if v_stock > 0 then
    return jsonb_build_object('ok', true, 'already_in_stock', true);
  end if;

  insert into public.restock_notifications (product_id, phone)
  values (p_product_id, v_phone)
  on conflict (product_id, phone) where status = 'pending' do nothing
  returning id into v_id;

  return jsonb_build_object('ok', true, 'already_registered', v_id is null);
end;
$$;

revoke all on function public.request_restock_alert(uuid, text) from public, authenticated;
grant execute on function public.request_restock_alert(uuid, text) to anon;

create or replace function public.admin_mark_restock_notified(p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  update public.restock_notifications
     set status = 'notified', notified_at = now()
   where id = any(coalesce(p_ids, '{}'::uuid[])) and status = 'pending';
  get diagnostics v_count = row_count;

  return jsonb_build_object('ok', true, 'updated', v_count);
end;
$$;

revoke all on function public.admin_mark_restock_notified(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_mark_restock_notified(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Admin audit log + database triggers
-- ---------------------------------------------------------------------------
create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_label text not null default '',
  action text not null check (action in ('insert', 'update', 'delete')),
  entity_table text not null,
  entity_id text not null,
  summary text not null,
  changes jsonb not null default '{}'::jsonb,
  severity text not null default 'info' check (severity in ('info', 'warning')),
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_created_idx on public.admin_audit_log (created_at desc);
create index if not exists admin_audit_log_entity_idx on public.admin_audit_log (entity_table, entity_id);

alter table public.admin_audit_log enable row level security;
drop policy if exists "admin_audit_manager_read" on public.admin_audit_log;
create policy "admin_audit_manager_read" on public.admin_audit_log
for select to authenticated using (public.is_manager());

revoke all on public.admin_audit_log from public, anon, authenticated;
grant select on public.admin_audit_log to authenticated;
revoke all on sequence public.admin_audit_log_id_seq from public, anon, authenticated;

create or replace function public.log_admin_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changes jsonb := '{}'::jsonb;
  v_summary text := '';
  v_severity text := 'info';
  v_entity_id text := '';
  v_actor_label text := '';
  v_old_price numeric;
  v_new_price numeric;
begin
  select coalesce(nullif(raw_user_meta_data ->> 'full_name', ''), email, '') into v_actor_label
    from auth.users where id = auth.uid();
  v_actor_label := coalesce(v_actor_label, '');

  if TG_TABLE_NAME = 'products' then
    v_entity_id := NEW.id::text;
    if OLD.price is distinct from NEW.price then
      v_changes := v_changes || jsonb_build_object('price', jsonb_build_object('from', OLD.price, 'to', NEW.price));
      v_summary := 'Price changed from ' || trim(to_char(OLD.price, 'FM999999990')) || ' to ' || trim(to_char(NEW.price, 'FM999999990')) || ' DZD on ' || left(NEW.name, 60);
      v_old_price := OLD.price;
      v_new_price := NEW.price;
      if (v_old_price > 0 and (v_new_price < v_old_price * 0.5 or v_new_price > v_old_price * 3)) then
        v_severity := 'warning';
      end if;
    end if;
    if OLD.cost_price is distinct from NEW.cost_price then
      v_changes := v_changes || jsonb_build_object('cost_price', jsonb_build_object('from', OLD.cost_price, 'to', NEW.cost_price));
    end if;
    if OLD.compare_at_price is distinct from NEW.compare_at_price then
      v_changes := v_changes || jsonb_build_object('compare_at_price', jsonb_build_object('from', OLD.compare_at_price, 'to', NEW.compare_at_price));
    end if;
    if OLD.name is distinct from NEW.name then
      v_changes := v_changes || jsonb_build_object('name', jsonb_build_object('from', OLD.name, 'to', NEW.name));
    end if;
    if OLD.status is distinct from NEW.status then
      v_changes := v_changes || jsonb_build_object('status', jsonb_build_object('from', OLD.status::text, 'to', NEW.status::text));
    end if;
    if v_changes = '{}'::jsonb then
      return NEW;
    end if;
    if v_summary = '' then
      v_summary := 'Updated product ' || left(NEW.name, 80);
    end if;
    insert into public.admin_audit_log (actor_id, actor_label, action, entity_table, entity_id, summary, changes, severity)
    values (auth.uid(), v_actor_label, 'update', 'products', v_entity_id, v_summary, v_changes, v_severity);
    return NEW;
  end if;

  if TG_TABLE_NAME = 'promotions' then
    if TG_OP = 'DELETE' then
      v_entity_id := OLD.id::text;
      insert into public.admin_audit_log (actor_id, actor_label, action, entity_table, entity_id, summary, changes, severity)
      values (auth.uid(), v_actor_label, 'delete', 'promotions', v_entity_id, 'Deleted promotion ' || OLD.code, jsonb_build_object('code', OLD.code, 'status', OLD.status), 'warning');
      return OLD;
    end if;
    v_entity_id := NEW.id::text;
    if TG_OP = 'INSERT' then
      insert into public.admin_audit_log (actor_id, actor_label, action, entity_table, entity_id, summary, changes, severity)
      values (auth.uid(), v_actor_label, 'insert', 'promotions', v_entity_id, 'Created promotion ' || NEW.code, jsonb_build_object('code', NEW.code, 'discount_value', NEW.discount_value), 'info');
      return NEW;
    end if;
    if OLD.status is distinct from NEW.status then
      v_changes := v_changes || jsonb_build_object('status', jsonb_build_object('from', OLD.status, 'to', NEW.status));
    end if;
    if OLD.discount_value is distinct from NEW.discount_value then
      v_changes := v_changes || jsonb_build_object('discount_value', jsonb_build_object('from', OLD.discount_value, 'to', NEW.discount_value));
      v_summary := 'Promotion ' || NEW.code || ' value changed to ' || trim(to_char(NEW.discount_value, 'FM999999990'));
    end if;
    if v_changes = '{}'::jsonb then
      return NEW;
    end if;
    if v_summary = '' then
      v_summary := 'Updated promotion ' || NEW.code;
    end if;
    insert into public.admin_audit_log (actor_id, actor_label, action, entity_table, entity_id, summary, changes, severity)
    values (auth.uid(), v_actor_label, 'update', 'promotions', v_entity_id, v_summary, v_changes, v_severity);
    return NEW;
  end if;

  if TG_TABLE_NAME = 'store_settings' then
    v_entity_id := '1';
    if OLD.store_name is distinct from NEW.store_name then
      v_changes := v_changes || jsonb_build_object('store_name', jsonb_build_object('from', OLD.store_name, 'to', NEW.store_name));
    end if;
    if OLD.contact_email is distinct from NEW.contact_email then
      v_changes := v_changes || jsonb_build_object('contact_email', jsonb_build_object('from', OLD.contact_email, 'to', NEW.contact_email));
    end if;
    if OLD.contact_phone is distinct from NEW.contact_phone then
      v_changes := v_changes || jsonb_build_object('contact_phone', jsonb_build_object('from', OLD.contact_phone, 'to', NEW.contact_phone));
    end if;
    if OLD.default_lang is distinct from NEW.default_lang then
      v_changes := v_changes || jsonb_build_object('default_lang', jsonb_build_object('from', OLD.default_lang, 'to', NEW.default_lang));
    end if;
    if OLD.cod_enabled is distinct from NEW.cod_enabled then
      v_changes := v_changes || jsonb_build_object('cod_enabled', jsonb_build_object('from', OLD.cod_enabled, 'to', NEW.cod_enabled));
    end if;
    if OLD.cib_enabled is distinct from NEW.cib_enabled then
      v_changes := v_changes || jsonb_build_object('cib_enabled', jsonb_build_object('from', OLD.cib_enabled, 'to', NEW.cib_enabled));
    end if;
    if OLD.edahabia_enabled is distinct from NEW.edahabia_enabled then
      v_changes := v_changes || jsonb_build_object('edahabia_enabled', jsonb_build_object('from', OLD.edahabia_enabled, 'to', NEW.edahabia_enabled));
    end if;
    if OLD.bank_transfer_enabled is distinct from NEW.bank_transfer_enabled then
      v_changes := v_changes || jsonb_build_object('bank_transfer_enabled', jsonb_build_object('from', OLD.bank_transfer_enabled, 'to', NEW.bank_transfer_enabled));
    end if;
    if v_changes = '{}'::jsonb then
      return NEW;
    end if;
    insert into public.admin_audit_log (actor_id, actor_label, action, entity_table, entity_id, summary, changes, severity)
    values (auth.uid(), v_actor_label, 'update', 'store_settings', v_entity_id, 'Updated store settings', v_changes, 'info');
    return NEW;
  end if;

  if TG_OP = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end;
$$;

drop trigger if exists audit_products_update on public.products;
create trigger audit_products_update
after update on public.products
for each row execute function public.log_admin_audit();

drop trigger if exists audit_promotions_change on public.promotions;
create trigger audit_promotions_change
after insert or update or delete on public.promotions
for each row execute function public.log_admin_audit();

drop trigger if exists audit_store_settings_update on public.store_settings;
create trigger audit_store_settings_update
after update on public.store_settings
for each row execute function public.log_admin_audit();
