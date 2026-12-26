-- Batch 3 operational features (PGlite-safe: no non-WASM extensions created here):
--   1. Staff manual phone / walk-in order creation RPC.
--   2. Verified-purchase reviews tied to delivered orders (+ order number & phone).
--   3. Returns / RMA tickets and per-item serial numbers.
--   4. Supplier directory + product supplier_id for reorder planning.
--   5. Auto-expiry of stale pending reservations (configurable hours, throttled trigger sweep + staff RPC).
--   6. Order notification outbox trigger (guarded dynamic pg_net call to order-notify Edge Function).

-- ---------------------------------------------------------------------------
-- 1. Staff manual order creation (phone orders & counter walk-in sales)
-- ---------------------------------------------------------------------------
create or replace function public.admin_create_order(p_order jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.store_settings;
  v_wilaya public.wilayas;
  v_cust jsonb;
  v_del jsonb;
  v_name text;
  v_phone text;
  v_email text;
  v_address text;
  v_method text;
  v_source text := lower(coalesce(coalesce(private.clean_text(p_order ->> 'source', 20), 'phone'), 'phone'));
  v_status text := lower(coalesce(coalesce(private.clean_text(p_order ->> 'status', 20), 'confirmed'), 'confirmed'));
  v_payment_raw text;
  v_payment_method public.payment_method;
  v_payment_status public.payment_status;
  v_notes text;
  v_city_id bigint;
  v_city_name text;
  v_delivery_fee numeric;
  v_subtotal numeric := 0;
  v_total numeric;
  v_customer_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_fee_override numeric;
  v_line record;
  v_product public.products;
  v_qty integer;
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  if p_order is null or jsonb_typeof(p_order) <> 'object' or pg_column_size(p_order) > 30000 then
    raise exception 'Invalid order request.';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_order) k
    where k not in ('customer', 'delivery', 'items', 'payment_method', 'payment_status', 'source', 'status', 'notes', 'delivery_fee_override')
  ) then
    raise exception 'Invalid order request.';
  end if;

  select * into v_settings from public.store_settings where id = 1;
  if not found then raise exception 'Store settings missing.'; end if;

  v_cust := p_order -> 'customer';
  v_del := p_order -> 'delivery';
  if v_cust is null or jsonb_typeof(v_cust) <> 'object' then raise exception 'Customer is required.'; end if;

  v_name := private.clean_text(v_cust ->> 'full_name', 120);
  v_phone := private.normalize_phone(v_cust ->> 'phone');
  v_email := nullif(lower(private.clean_text(v_cust ->> 'email', 254)), '');
  v_address := private.clean_text(v_cust ->> 'address', 300);
  v_notes := private.clean_text(p_order ->> 'notes', 500);
  v_method := coalesce(nullif(private.clean_text(v_del ->> 'method', 10), ''), 'home');

  if v_source not in ('phone', 'walk-in') then raise exception 'Invalid order source.'; end if;
  if v_status not in ('pending', 'confirmed') then raise exception 'Invalid initial order status.'; end if;
  if length(v_name) < 2 then raise exception 'Please enter the customer full name.'; end if;
  if v_phone !~ '^0[5-7][0-9]{8}$' then raise exception 'Please enter a valid Algerian mobile number.'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Invalid customer email.'; end if;
  if v_method not in ('home', 'relay') then raise exception 'Invalid delivery method.'; end if;
  if v_method = 'home' and length(v_address) < 5 then
    v_address := 'Commande ' || v_source;
  end if;

  select * into v_wilaya from public.wilayas
   where code = private.clean_text(v_cust ->> 'wilaya_code', 2) and is_active;
  if not found then raise exception 'Please choose an active wilaya.'; end if;

  if v_method = 'relay' then
    if not v_wilaya.relay_available or v_wilaya.relay_fee is null then
      raise exception 'Relay delivery is not available in this wilaya.';
    end if;
    v_delivery_fee := v_wilaya.relay_fee;
  else
    v_delivery_fee := v_wilaya.home_fee;
  end if;

  if p_order ? 'delivery_fee_override' and jsonb_typeof(p_order -> 'delivery_fee_override') <> 'null' then
    v_fee_override := (p_order ->> 'delivery_fee_override')::numeric;
    if v_fee_override < 0 or v_fee_override > 100000 then raise exception 'Invalid delivery fee override.'; end if;
    v_delivery_fee := v_fee_override;
  end if;

  if v_cust ? 'city_id' and nullif(btrim(coalesce(v_cust ->> 'city_id', '')), '') is not null and v_cust ->> 'city_id' ~ '^[0-9]{1,12}$' then
    v_city_id := (v_cust ->> 'city_id')::bigint;
    select name_fr into v_city_name from public.cities where id = v_city_id and wilaya_code = v_wilaya.code;
    if not found then raise exception 'Municipality does not belong to this wilaya.'; end if;
  else
    select id, name_fr into v_city_id, v_city_name from public.cities
     where wilaya_code = v_wilaya.code order by name_fr asc limit 1;
  end if;

  v_payment_raw := lower(coalesce(nullif(private.clean_text(p_order ->> 'payment_method', 30), ''), 'cod'));
  if v_payment_raw not in ('cod', 'cib', 'edahabia', 'bank_transfer') then raise exception 'Invalid payment method.'; end if;
  v_payment_method := v_payment_raw::public.payment_method;
  v_payment_status := case when lower(coalesce(p_order ->> 'payment_status', 'unpaid')) = 'paid' then 'paid' else 'unpaid' end;

  if p_order -> 'items' is null or jsonb_typeof(p_order -> 'items') <> 'array' or jsonb_array_length(p_order -> 'items') = 0 or jsonb_array_length(p_order -> 'items') > 50 then
    raise exception 'Order must contain between 1 and 50 line items.';
  end if;

  -- Lock stock rows and verify availability so stock can never go negative.
  for v_line in
    select e.value ->> 'product_id' as pid_text, sum((e.value ->> 'quantity')::int)::int as qty
      from jsonb_array_elements(p_order -> 'items') as e
     group by 1
  loop
    if not private.is_uuid(v_line.pid_text) or v_line.qty < 1 then raise exception 'Invalid product or quantity.'; end if;
    select * into v_product from public.products where id = v_line.pid_text::uuid and status = 'active' for update;
    if not found then raise exception 'A selected product is no longer available.'; end if;
    if v_product.stock < v_line.qty then
      raise exception 'Insufficient stock for % (available: %, requested: %).', v_product.name, v_product.stock, v_line.qty;
    end if;
    v_subtotal := v_subtotal + (v_product.price * v_line.qty);
  end loop;

  if v_delivery_fee = v_wilaya.home_fee and v_settings.free_shipping_threshold > 0 and v_subtotal >= v_settings.free_shipping_threshold and not (p_order ? 'delivery_fee_override') then
    v_delivery_fee := 0;
  end if;
  v_total := round(v_subtotal + v_delivery_fee, 2);

  insert into public.customers (full_name, phone, email, wilaya_code, city_id, city_name, address, status)
  values (v_name, v_phone, v_email, v_wilaya.code, v_city_id, v_city_name, nullif(v_address, ''), 'active')
  on conflict (phone) do update set
    full_name = excluded.full_name,
    wilaya_code = excluded.wilaya_code,
    city_id = excluded.city_id,
    city_name = excluded.city_name,
    address = coalesce(excluded.address, public.customers.address),
    updated_at = now()
  returning id into v_customer_id;

  v_order_number := public.next_order_number();

  insert into public.orders (
    order_number, customer_id, customer_name, customer_phone, customer_email,
    wilaya_code, wilaya_name, city_id, city_name, address, delivery_method,
    delivery_fee, subtotal, discount_total, total, status, payment_method, payment_status,
    notes, source
  ) values (
    v_order_number, v_customer_id, v_name, v_phone, v_email,
    v_wilaya.code, v_wilaya.name_fr, v_city_id, v_city_name, v_address, v_method,
    v_delivery_fee, v_subtotal, 0, v_total, v_status::public.order_status, v_payment_method, v_payment_status,
    v_notes, 'admin'
  ) returning id into v_order_id;

  for v_line in
    select e.value ->> 'product_id' as pid_text, sum((e.value ->> 'quantity')::int)::int as qty
      from jsonb_array_elements(p_order -> 'items') as e
     group by 1
  loop
    select * into v_product from public.products where id = v_line.pid_text::uuid for update;
    insert into public.order_items (
      order_id, product_id, product_name, product_sku, product_brand, image_url,
      unit_price, quantity, line_total, specs
    ) values (
      v_order_id, v_product.id, v_product.name, v_product.sku, '', v_product.image_url,
      v_product.price, v_line.qty, round(v_product.price * v_line.qty, 2), v_product.specs
    );
    update public.products set stock = stock - v_line.qty where id = v_product.id;
    insert into public.inventory_movements (product_id, delta, reason, note, order_id, created_by)
    values (v_product.id, -v_line.qty, 'sale', 'Manual order ' || v_order_number || ' (' || v_source || ')', v_order_id, auth.uid());
  end loop;

  insert into public.order_events (order_id, status, note, customer_note, created_by)
  values (
    v_order_id, v_status::public.order_status,
    'Order created manually by staff (' || v_source || ')',
    'Your order has been recorded by our team.',
    auth.uid()
  );

  return jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'customer_id', v_customer_id,
    'subtotal', v_subtotal,
    'discount_total', 0,
    'delivery_fee', v_delivery_fee,
    'total', v_total,
    'status', v_status,
    'payment_method', v_payment_method,
    'payment_status', v_payment_status,
    'source', 'admin',
    'channel', v_source,
    'created_at', now()
  );
end;
$$;

revoke all on function public.admin_create_order(jsonb) from public, anon, authenticated;
grant execute on function public.admin_create_order(jsonb) to authenticated;

-- Fix product brand lookup in order_items (look up brand name from brands table rather than blank).
create or replace function public.fill_order_item_brand()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(NEW.product_brand, '') = '' and NEW.product_id is not null then
    select b.name into NEW.product_brand
      from public.products p join public.brands b on b.id = p.brand_id
     where p.id = NEW.product_id;
  end if;
  return NEW;
end;
$$;
drop trigger if exists order_items_fill_brand on public.order_items;
create trigger order_items_fill_brand
before insert on public.order_items
for each row execute function public.fill_order_item_brand();

-- ---------------------------------------------------------------------------
-- 2. Verified-purchase reviews (order number + phone verification)
-- ---------------------------------------------------------------------------
alter table public.product_reviews add column if not exists order_id uuid references public.orders(id) on delete set null;
create unique index if not exists product_reviews_order_product_uidx
  on public.product_reviews (order_id, product_id) where order_id is not null;

drop function if exists public.submit_review(uuid, text, integer, text, text);

create or replace function public.submit_review(
  p_product_id uuid,
  p_author_name text,
  p_rating integer,
  p_title text,
  p_body text,
  p_order_number text default null,
  p_phone text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_name text := private.clean_text(p_author_name, 80);
  v_title text := private.clean_text(p_title, 120);
  v_body text := private.clean_text(p_body, 1500);
  v_number text := upper(private.clean_text(p_order_number, 32));
  v_phone text := private.normalize_phone(coalesce(p_phone, ''));
  v_order_id uuid;
  v_verified boolean := false;
begin
  perform private.enforce_client_rate_limit('review_ip', 3, 600);

  if p_product_id is null or not exists (
    select 1 from public.products where id = p_product_id and status = 'active'
  ) then
    raise exception 'Product not found.';
  end if;
  if length(v_name) < 2 then raise exception 'Please enter your name.'; end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then raise exception 'Please choose a rating from 1 to 5.'; end if;
  if length(coalesce(p_body, '')) > 1500 or length(v_body) < 5 then
    raise exception 'Please write a review between 5 and 1500 characters.';
  end if;

  if v_number <> '' or v_phone <> '' then
    if v_number !~ '^NP-[0-9]{4}-[A-Z0-9]{5,10}$' or v_phone !~ '^0[5-7][0-9]{8}$' then
      raise exception 'Enter a valid order number and phone to verify your purchase.';
    end if;
    select o.id into v_order_id from public.orders as o
     where o.order_number = v_number
       and private.normalize_phone(o.customer_phone) = v_phone
       and o.status = 'delivered'
       and exists (
         select 1 from public.order_items oi
          where oi.order_id = o.id and oi.product_id = p_product_id
       )
     limit 1;
    if not found then
      raise exception 'We could not verify a delivered order with that reference and phone containing this product.';
    end if;
    v_verified := true;
  end if;

  insert into public.product_reviews (product_id, author_name, rating, title, body, status, is_verified, order_id)
  values (p_product_id, v_name, p_rating, v_title, v_body, 'pending', v_verified, v_order_id)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'status', 'pending', 'is_verified', v_verified);
end;
$$;

revoke all on function public.submit_review(uuid, text, integer, text, text, text, text) from public, authenticated;
grant execute on function public.submit_review(uuid, text, integer, text, text, text, text) to anon;

-- track_order (verbatim live definition, adding item id & product_id for verified review/RMA links).
CREATE OR REPLACE FUNCTION public.track_order(p_order_number text, p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.orders;
  v_wilaya public.wilayas;
  v_number text := upper(private.clean_text(p_order_number, 32));
  v_phone text := private.normalize_phone(p_phone);
  v_result jsonb;
begin
  -- 40/min per IP and 20/10 min per order leave room for the 35-second auto-refresh on the tracking page while still blocking enumeration.
  perform private.enforce_client_rate_limit('track_ip', 40, 60);

  if v_number !~ '^NP-[0-9]{4}-[A-Z0-9]{5,10}$' or v_phone !~ '^0[5-7][0-9]{8}$' then
    return null;
  end if;

  perform private.enforce_rate_limit(
    'track_order',
    md5(private.request_ip() || ':' || v_number),
    20,
    600
  );

  select * into v_order from public.orders
  where order_number = v_number
    and private.normalize_phone(customer_phone) = v_phone
  limit 1;
  if not found then
    return null;
  end if;

  select * into v_wilaya from public.wilayas where code = v_order.wilaya_code;

  -- Deliberately omit the full address, customer name and internal staff notes:
  -- a tracking reference plus phone should not expose internal CRM notes.
  select jsonb_build_object(
    'order_number', v_order.order_number,
    'status', v_order.status,
    'payment_status', v_order.payment_status,
    'payment_method', v_order.payment_method,
    'wilaya_name', v_order.wilaya_name,
    'city_name', v_order.city_name,
    'delivery_method', v_order.delivery_method,
    'subtotal', v_order.subtotal,
    'discount_total', v_order.discount_total,
    'delivery_fee', v_order.delivery_fee,
    'total', v_order.total,
    'promo_code', v_order.promo_code,
    'carrier', coalesce(v_order.carrier, ''),
    'tracking_number', coalesce(v_order.tracking_number, ''),
    'created_at', v_order.created_at,
    'updated_at', v_order.updated_at,
    'shipped_at', v_order.shipped_at,
    'delivered_at', v_order.delivered_at,
    'delivery_days_min', coalesce(v_wilaya.delivery_days_min, 2),
    'delivery_days_max', coalesce(v_wilaya.delivery_days_max, 5),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'product_id', i.product_id,
        'product_name', i.product_name,
        'product_brand', i.product_brand,
        'image_url', i.image_url,
        'unit_price', i.unit_price,
        'quantity', i.quantity,
        'line_total', i.line_total
      ) order by i.id)
      from public.order_items i where i.order_id = v_order.id
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'status', e.status,
        'note', coalesce(nullif(e.customer_note, ''), ''),
        'created_at', e.created_at
      ) order by e.created_at)
      from public.order_events e
      where e.order_id = v_order.id
        and (e.status is not null or e.customer_note <> '')
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Serial numbers and RMA tickets
-- ---------------------------------------------------------------------------
alter table public.order_items add column if not exists serials jsonb not null default '[]'::jsonb;
alter table public.order_items drop constraint if exists order_items_serials_array_check;
alter table public.order_items add constraint order_items_serials_array_check check (jsonb_typeof(serials) = 'array');

create or replace function public.admin_set_item_serials(p_order_item_id bigint, p_serials text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cleaned text[] := '{}';
  v_s text;
  v_result jsonb;
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;
  for v_s in select unnest(coalesce(p_serials, '{}'::text[])) loop
    v_s := private.clean_text(v_s, 80);
    if v_s <> '' and not (v_s = any(v_cleaned)) then
      v_cleaned := array_append(v_cleaned, v_s);
    end if;
  end loop;
  if cardinality(v_cleaned) > 100 then raise exception 'Too many serial numbers.'; end if;

  update public.order_items set serials = to_jsonb(v_cleaned) where id = p_order_item_id returning to_jsonb(serials) into v_result;
  if not found then raise exception 'Order item not found.'; end if;
  return v_result;
end;
$$;

revoke all on function public.admin_set_item_serials(bigint, text[]) from public, anon, authenticated;
grant execute on function public.admin_set_item_serials(bigint, text[]) to authenticated;

create table if not exists public.rma_requests (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  order_id uuid not null references public.orders(id) on delete cascade,
  order_item_id bigint references public.order_items(id) on delete set null,
  product_id uuid references public.products(id) on delete set null,
  reason text not null,
  status text not null default 'requested' check (status in ('requested', 'received', 'inspecting', 'replaced', 'refunded', 'rejected')),
  customer_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists rma_requests_order_idx on public.rma_requests (order_id, created_at desc);
create index if not exists rma_requests_status_idx on public.rma_requests (status, created_at desc);

alter table public.rma_requests enable row level security;
drop policy if exists "rma_staff_read" on public.rma_requests;
create policy "rma_staff_read" on public.rma_requests
for select to authenticated using (public.is_staff());

revoke all on public.rma_requests from public, anon, authenticated;
grant select on public.rma_requests to authenticated;

create or replace function public.request_rma(
  p_order_number text,
  p_phone text,
  p_order_item_id bigint,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_item public.order_items;
  v_number text := upper(private.clean_text(p_order_number, 32));
  v_phone text := private.normalize_phone(p_phone);
  v_reason text := private.clean_text(p_reason, 1000);
  v_ref text;
begin
  perform private.enforce_client_rate_limit('rma_ip', 8, 60);

  if v_number !~ '^NP-[0-9]{4}-[A-Z0-9]{5,10}$' or v_phone !~ '^0[5-7][0-9]{8}$' then
    raise exception 'Check the order number and phone number.';
  end if;

  perform private.enforce_rate_limit('rma_request', md5(coalesce(private.request_ip(), 'local') || ':' || v_number), 5, 3600);

  if length(v_reason) < 5 or length(coalesce(p_reason, '')) > 1000 then
    raise exception 'Describe the issue in 5 to 1000 characters.';
  end if;

  select * into v_order from public.orders as o
   where o.order_number = v_number and private.normalize_phone(o.customer_phone) = v_phone
   limit 1;
  if not found then raise exception 'Order not found for this phone number.'; end if;
  if v_order.status <> 'delivered' then
    raise exception 'Warranty and return requests are accepted once the order has been delivered.';
  end if;

  select * into v_item from public.order_items where id = p_order_item_id and order_id = v_order.id;
  if not found then raise exception 'Select a valid item from this order.'; end if;

  v_ref := 'RMA-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.rma_requests (reference, order_id, order_item_id, product_id, reason)
  values (v_ref, v_order.id, v_item.id, v_item.product_id, v_reason);

  return jsonb_build_object('ok', true, 'reference', v_ref, 'status', 'requested');
end;
$$;

revoke all on function public.request_rma(text, text, bigint, text) from public, authenticated;
grant execute on function public.request_rma(text, text, bigint, text) to anon;

create or replace function public.track_rma(p_order_number text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_number text := upper(private.clean_text(p_order_number, 32));
  v_phone text := private.normalize_phone(p_phone);
begin
  perform private.enforce_client_rate_limit('track_ip', 40, 60);

  if v_number !~ '^NP-[0-9]{4}-[A-Z0-9]{5,10}$' or v_phone !~ '^0[5-7][0-9]{8}$' then
    return '[]'::jsonb;
  end if;

  select * into v_order from public.orders as o
   where o.order_number = v_number and private.normalize_phone(o.customer_phone) = v_phone
   limit 1;
  if not found then return '[]'::jsonb; end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'reference', r.reference,
      'order_item_id', r.order_item_id,
      'product_name', coalesce(oi.product_name, ''),
      'reason', r.reason,
      'status', r.status,
      'customer_note', r.customer_note,
      'created_at', r.created_at,
      'updated_at', r.updated_at
    ) order by r.created_at desc)
    from public.rma_requests as r
    left join public.order_items as oi on oi.id = r.order_item_id
    where r.order_id = v_order.id
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.track_rma(text, text) from public, authenticated;
grant execute on function public.track_rma(text, text) to anon;

create or replace function public.admin_update_rma_status(
  p_id uuid,
  p_status text,
  p_customer_note text default '',
  p_internal_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text := lower(private.clean_text(p_status, 20));
  v_note text := private.clean_text(p_customer_note, 1000);
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;
  if v_status not in ('requested', 'received', 'inspecting', 'replaced', 'refunded', 'rejected') then
    raise exception 'Invalid RMA status.';
  end if;

  update public.rma_requests
     set status = v_status,
         customer_note = case when v_note <> '' then v_note else customer_note end,
         updated_at = now()
   where id = p_id;
  if not found then raise exception 'RMA request not found.'; end if;

  if private.clean_text(p_internal_note, 500) <> '' then
    insert into public.order_events (order_id, note, created_by)
    select order_id, 'RMA ' || reference || ' (' || v_status || '): ' || private.clean_text(p_internal_note, 400), auth.uid()
      from public.rma_requests where id = p_id;
  end if;

  return jsonb_build_object('ok', true, 'status', v_status);
end;
$$;

revoke all on function public.admin_update_rma_status(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_update_rma_status(uuid, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Suppliers directory & supplier_id on products
-- ---------------------------------------------------------------------------
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null default '',
  lead_time_days integer not null default 7 check (lead_time_days >= 0 and lead_time_days <= 180),
  notes text not null default '',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.suppliers enable row level security;
drop policy if exists "suppliers_manager_all" on public.suppliers;
create policy "suppliers_manager_all" on public.suppliers
for all to authenticated using (public.is_manager()) with check (public.is_manager());

revoke all on public.suppliers from public, anon, authenticated;
grant select, insert, update, delete on public.suppliers to authenticated;

alter table public.products add column if not exists supplier_id uuid references public.suppliers(id) on delete set null;
grant update (supplier_id) on public.products to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Auto-expiry of stale pending reservations (throttled, cron-free)
-- ---------------------------------------------------------------------------
alter table public.store_settings add column if not exists pending_order_expiry_hours integer not null default 48;
alter table public.store_settings drop constraint if exists store_settings_expiry_hours_check;
alter table public.store_settings add constraint store_settings_expiry_hours_check check (pending_order_expiry_hours between 1 and 720);

create table if not exists private.maintenance_state (
  id boolean primary key default true check (id),
  last_expiry timestamptz not null default now() - interval '1 hour'
);
insert into private.maintenance_state (id) values (true) on conflict (id) do nothing;
revoke all on private.maintenance_state from public, anon, authenticated;

create or replace function public.expire_stale_pending_orders_core(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hours integer;
  v_order record;
  v_item record;
  v_count integer := 0;
begin
  select coalesce(pending_order_expiry_hours, 48) into v_hours from public.store_settings where id = 1;
  v_hours := greatest(1, least(coalesce(v_hours, 48), 720));

  for v_order in
    select id, order_number
      from public.orders
     where status = 'pending'
       and payment_status = 'unpaid'
       and created_at < now() - make_interval(hours => v_hours)
     order by created_at asc
     limit greatest(1, least(coalesce(p_limit, 200), 1000))
     for update skip locked
  loop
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
        'Order ' || v_order.order_number || ' auto-expired after ' || v_hours || 'h pending',
        v_order.id,
        null
      );
    end loop;

    update public.orders set status = 'cancelled', updated_at = now() where id = v_order.id;
    insert into public.order_events (order_id, status, note, customer_note, created_by)
    values (
      v_order.id, 'cancelled',
      'Auto-expired: not confirmed within ' || v_hours || ' hours',
      'Your pending reservation expired before confirmation. Please place a new order if still needed.',
      null
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.expire_stale_pending_orders_core(integer) from public, anon, authenticated;
grant execute on function public.expire_stale_pending_orders_core(integer) to service_role;

create or replace function public.admin_expire_stale_orders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;
  return public.expire_stale_pending_orders_core(200);
end;
$$;

revoke all on function public.admin_expire_stale_orders() from public, anon, authenticated;
grant execute on function public.admin_expire_stale_orders() to authenticated;

create or replace function public.throttled_expire_stale_orders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $tg$
declare
  v_last timestamptz;
  v_got_lock boolean;
begin
  -- Lock-free MVCC read: sessions that skip maintenance never touch shared row locks.
  select last_expiry into v_last from private.maintenance_state where id = true;
  if v_last is null or v_last >= now() - interval '5 minutes' then
    return NEW;
  end if;

  -- Non-blocking advisory mutex: only one session may run expiry; others return immediately.
  select pg_try_advisory_xact_lock(779901223) into v_got_lock;
  if not coalesce(v_got_lock, false) then
    return NEW;
  end if;

  select last_expiry into v_last from private.maintenance_state where id = true;
  if v_last is not null and v_last < now() - interval '5 minutes' then
    update private.maintenance_state set last_expiry = now() where id = true;
    perform public.expire_stale_pending_orders_core(100);
  end if;

  return NEW;
exception when others then
  -- Maintenance must never block or fail an order insert.
  return NEW;
end;
$tg$;

drop trigger if exists orders_throttled_expiry on public.orders;
create trigger orders_throttled_expiry
before insert on public.orders
for each row execute function public.throttled_expire_stale_orders();

-- ---------------------------------------------------------------------------
-- 6. Order notification trigger (guarded dynamic pg_net, opt-in via config row)
-- ---------------------------------------------------------------------------
create table if not exists private.notification_config (
  key text primary key,
  value text not null default ''
);
insert into private.notification_config (key, value)
values ('url', 'https://zclwdwelaoyzkmdrsygk.supabase.co/functions/v1/order-notify'), ('secret', ''), ('enabled', 'false')
on conflict (key) do nothing;
revoke all on private.notification_config from public, anon, authenticated;

create or replace function public.notify_order_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $tg$
declare
  v_url text;
  v_secret text;
  v_enabled text;
  v_req bigint;
begin
  select value into v_enabled from private.notification_config where key = 'enabled';
  if v_enabled is distinct from 'true' then return NEW; end if;

  select value into v_url from private.notification_config where key = 'url';
  select value into v_secret from private.notification_config where key = 'secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then return NEW; end if;

  if not exists (
    select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'net' and p.proname = 'http_post'
  ) then
    return NEW;
  end if;

  begin
    execute 'select net.http_post($1, $2, $3, $4, $5)'
      into v_req
      using v_url,
            jsonb_build_object(
              'type', 'INSERT',
              'table', 'orders',
              'record', jsonb_build_object(
                'id', NEW.id,
                'order_number', NEW.order_number,
                'total', NEW.total,
                'payment_method', NEW.payment_method,
                'payment_status', NEW.payment_status,
                'customer_name', NEW.customer_name,
                'customer_phone', NEW.customer_phone,
                'wilaya_name', NEW.wilaya_name,
                'delivery_method', NEW.delivery_method,
                'source', NEW.source,
                'cod_risk_level', NEW.cod_risk_level,
                'cod_prior_cancelled', NEW.cod_prior_cancelled,
                'notes', NEW.notes
              )
            ),
            '{}'::jsonb,
            jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_secret),
            4000;
  exception when others then
    -- Notifications are best-effort and must never fail order placement.
    null;
  end;

  return NEW;
end;
$tg$;

drop trigger if exists orders_notify_webhook on public.orders;
create trigger orders_notify_webhook
after insert on public.orders
for each row execute function public.notify_order_created();
