-- NEFPIXEL expansion migration
-- Apply after 20261222000000_nefpixel_security_hardening.sql.
--
-- Adds:
--   * store identity / legal company details, logo, default storefront language
--   * legal pages + buying guides managed from the operations system
--   * real order tracking (carrier, tracking number, shipped/delivered stamps,
--     customer-facing event notes, delivery window from the wilaya)
--   * owner-only staff management RPC
--   * public media storage bucket with manager-only writes
--
-- Re-runnable.

-- ---------------------------------------------------------------------------
-- Store identity, legal details and default language
-- ---------------------------------------------------------------------------
alter table public.store_settings add column if not exists logo_url text not null default '';
alter table public.store_settings add column if not exists legal_name text not null default '';
alter table public.store_settings add column if not exists legal_email text not null default '';
alter table public.store_settings add column if not exists legal_phone text not null default '';
alter table public.store_settings add column if not exists address text not null default '';
alter table public.store_settings add column if not exists rc_number text not null default '';
alter table public.store_settings add column if not exists nif_number text not null default '';
alter table public.store_settings add column if not exists ai_number text not null default '';
alter table public.store_settings add column if not exists support_hours text not null default '';
alter table public.store_settings add column if not exists default_lang text not null default 'en';

alter table public.store_settings drop constraint if exists store_settings_default_lang_check;
alter table public.store_settings
  add constraint store_settings_default_lang_check check (default_lang in ('fr', 'en', 'ar'));

alter table public.newsletter_subscribers alter column locale set default 'en';

-- ---------------------------------------------------------------------------
-- Legal pages
-- ---------------------------------------------------------------------------
create table if not exists public.legal_pages (
  slug text primary key check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' and length(slug) <= 60),
  title jsonb not null default '{}'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  body jsonb not null default '{}'::jsonb,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists legal_pages_touch on public.legal_pages;
create trigger legal_pages_touch before update on public.legal_pages
for each row execute function public.set_updated_at();

alter table public.legal_pages enable row level security;

drop policy if exists "legal_pages_public_read" on public.legal_pages;
create policy "legal_pages_public_read" on public.legal_pages
for select to anon using (is_active);
drop policy if exists "legal_pages_staff_read" on public.legal_pages;
create policy "legal_pages_staff_read" on public.legal_pages
for select to authenticated using (public.is_staff());
drop policy if exists "legal_pages_manager_insert" on public.legal_pages;
create policy "legal_pages_manager_insert" on public.legal_pages
for insert to authenticated with check (public.is_manager());
drop policy if exists "legal_pages_manager_update" on public.legal_pages;
create policy "legal_pages_manager_update" on public.legal_pages
for update to authenticated using (public.is_manager()) with check (public.is_manager());
drop policy if exists "legal_pages_manager_delete" on public.legal_pages;
create policy "legal_pages_manager_delete" on public.legal_pages
for delete to authenticated using (public.is_manager());

-- ---------------------------------------------------------------------------
-- Buying guides
-- ---------------------------------------------------------------------------
create table if not exists public.buying_guides (
  id uuid primary key default gen_random_uuid(),
  title jsonb not null default '{}'::jsonb,
  body jsonb not null default '{}'::jsonb,
  category_id uuid references public.categories (id) on delete set null,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists buying_guides_touch on public.buying_guides;
create trigger buying_guides_touch before update on public.buying_guides
for each row execute function public.set_updated_at();

alter table public.buying_guides enable row level security;

drop policy if exists "buying_guides_public_read" on public.buying_guides;
create policy "buying_guides_public_read" on public.buying_guides
for select to anon using (is_active);
drop policy if exists "buying_guides_staff_read" on public.buying_guides;
create policy "buying_guides_staff_read" on public.buying_guides
for select to authenticated using (public.is_staff());
drop policy if exists "buying_guides_manager_insert" on public.buying_guides;
create policy "buying_guides_manager_insert" on public.buying_guides
for insert to authenticated with check (public.is_manager());
drop policy if exists "buying_guides_manager_update" on public.buying_guides;
create policy "buying_guides_manager_update" on public.buying_guides
for update to authenticated using (public.is_manager()) with check (public.is_manager());
drop policy if exists "buying_guides_manager_delete" on public.buying_guides;
create policy "buying_guides_manager_delete" on public.buying_guides
for delete to authenticated using (public.is_manager());

-- ---------------------------------------------------------------------------
-- Orders: real tracking fields + customer-facing timeline notes
-- ---------------------------------------------------------------------------
alter table public.orders add column if not exists carrier text not null default '';
alter table public.orders add column if not exists tracking_number text not null default '';
alter table public.orders add column if not exists shipped_at timestamptz;
alter table public.orders add column if not exists delivered_at timestamptz;

alter table public.order_events add column if not exists customer_note text not null default '';

-- Existing timeline events created by the system get a safe customer message.
update public.order_events
set customer_note = case status
  when 'pending' then 'Order placed. We will contact you to confirm.'
  when 'confirmed' then 'Your order has been confirmed.'
  when 'processing' then 'Your order is being prepared.'
  when 'shipped' then 'Your order has been handed to the delivery partner.'
  when 'delivered' then 'Your order has been delivered.'
  when 'cancelled' then 'Your order has been cancelled.'
  when 'returned' then 'Your order has been marked as returned.'
  else ''
end
where customer_note = '' and status is not null;

update public.order_events
set customer_note = 'Payment status updated.'
where customer_note = '' and status is null and note ilike 'Payment status changed%';

update public.orders
set shipped_at = coalesce(shipped_at, (select min(e.created_at) from public.order_events e where e.order_id = orders.id and e.status = 'shipped'))
where shipped_at is null and status in ('shipped', 'delivered', 'returned')
  and exists (select 1 from public.order_events e where e.order_id = orders.id and e.status = 'shipped');

update public.orders
set delivered_at = coalesce(delivered_at, (select min(e.created_at) from public.order_events e where e.order_id = orders.id and e.status = 'delivered'))
where delivered_at is null and status in ('delivered', 'returned')
  and exists (select 1 from public.order_events e where e.order_id = orders.id and e.status = 'delivered');

-- ---------------------------------------------------------------------------
-- Order workflow RPC (adds customer-facing note + shipped/delivered stamps)
-- ---------------------------------------------------------------------------
drop function if exists public.admin_update_order_status(uuid, public.order_status, text);

create or replace function public.admin_update_order_status(
  p_order_id uuid,
  p_status public.order_status,
  p_note text default '',
  p_customer_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_item record;
  v_allowed boolean := false;
  v_customer_note text;
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found.';
  end if;
  if v_order.status = p_status then
    return jsonb_build_object('id', v_order.id, 'status', v_order.status);
  end if;

  v_allowed := case
    when v_order.status = 'pending' and p_status in ('confirmed', 'cancelled') then true
    when v_order.status = 'confirmed' and p_status in ('processing', 'cancelled') then true
    when v_order.status = 'processing' and p_status in ('shipped', 'cancelled') then true
    when v_order.status = 'shipped' and p_status in ('delivered', 'returned') then true
    when v_order.status = 'delivered' and p_status = 'returned' then true
    else false
  end;
  if not v_allowed then
    raise exception 'Cannot move an order from % to %.', v_order.status, p_status;
  end if;

  if p_status in ('cancelled', 'returned') then
    for v_item in select product_id, quantity from public.order_items where order_id = v_order.id and product_id is not null loop
      update public.products set stock = stock + v_item.quantity where id = v_item.product_id;
      insert into public.inventory_movements (product_id, delta, reason, note, order_id, created_by)
      values (
        v_item.product_id,
        v_item.quantity,
        case when p_status = 'cancelled' then 'cancellation'::public.movement_reason else 'return'::public.movement_reason end,
        'Order ' || v_order.order_number || ' marked ' || p_status,
        v_order.id,
        auth.uid()
      );
    end loop;
  end if;

  v_customer_note := private.clean_text(p_customer_note, 300);
  if v_customer_note = '' then
    v_customer_note := case p_status
      when 'confirmed' then 'Your order has been confirmed.'
      when 'processing' then 'Your order is being prepared.'
      when 'shipped' then 'Your order has been handed to the delivery partner.'
      when 'delivered' then 'Your order has been delivered. Thank you for shopping with us.'
      when 'cancelled' then 'Your order has been cancelled.'
      when 'returned' then 'Your order has been marked as returned.'
      else 'Order updated.'
    end;
  end if;

  update public.orders
  set status = p_status,
      updated_at = now(),
      shipped_at = case when p_status = 'shipped' then coalesce(shipped_at, now()) else shipped_at end,
      delivered_at = case when p_status = 'delivered' then coalesce(delivered_at, now()) else delivered_at end
  where id = v_order.id;

  insert into public.order_events (order_id, status, note, customer_note, created_by)
  values (v_order.id, p_status, private.clean_text(p_note, 500), v_customer_note, auth.uid());

  return jsonb_build_object('id', v_order.id, 'status', p_status);
end;
$$;

-- ---------------------------------------------------------------------------
-- Order workflow RPC (carrier + tracking number)
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_order_tracking(
  p_order_id uuid,
  p_carrier text,
  p_tracking_number text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_carrier text := private.clean_text(p_carrier, 60);
  v_tracking text := private.clean_text(p_tracking_number, 80);
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found.';
  end if;
  if v_order.status in ('cancelled', 'returned') then
    raise exception 'A cancelled or returned order cannot be updated.';
  end if;
  if v_carrier = v_order.carrier and v_tracking = v_order.tracking_number then
    return jsonb_build_object('id', v_order.id, 'carrier', v_carrier, 'tracking_number', v_tracking);
  end if;

  update public.orders
  set carrier = v_carrier, tracking_number = v_tracking, updated_at = now()
  where id = v_order.id;

  insert into public.order_events (order_id, status, note, customer_note, created_by)
  values (
    v_order.id,
    null,
    'Delivery details updated: ' || coalesce(nullif(v_carrier, ''), '—') || ' ' || coalesce(nullif(v_tracking, ''), '—'),
    case when v_tracking <> '' then 'Delivery details updated. Tracking number: ' || v_tracking else 'Delivery details updated.' end,
    auth.uid()
  );

  return jsonb_build_object('id', v_order.id, 'carrier', v_carrier, 'tracking_number', v_tracking);
end;
$$;

-- ---------------------------------------------------------------------------
-- Public tracking RPC (customer-safe timeline + delivery window)
-- ---------------------------------------------------------------------------
create or replace function public.track_order(p_order_number text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

-- ---------------------------------------------------------------------------
-- Public order placement (keeps hardening rules, adds inactive catalog guard,
-- customer-facing first event, raw note length guard)
-- ---------------------------------------------------------------------------
create or replace function public.place_order(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.store_settings;
  v_wilaya public.wilayas;
  v_promo public.promotions;
  v_has_promo boolean := false;
  v_customer jsonb;
  v_delivery jsonb;
  v_name text;
  v_phone text;
  v_email text;
  v_email_raw text;
  v_address text;
  v_address_raw text;
  v_city_id bigint;
  v_city_name text;
  v_method text;
  v_payment_raw text;
  v_payment_method public.payment_method;
  v_notes text;
  v_code text;
  v_idem text;
  v_existing public.orders;
  v_discount numeric := 0;
  v_subtotal numeric := 0;
  v_delivery_fee numeric := 0;
  v_total numeric := 0;
  v_customer_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_now timestamptz := now();
  v_row record;
  v_product record;
  v_qty integer;
  v_total_units integer := 0;
  v_line_total numeric;
  v_lines jsonb := '[]'::jsonb;
  v_item jsonb;
begin
  perform private.enforce_client_rate_limit('order_ip', 20, 60);

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload) > 20000 then
    raise exception 'Invalid order request.';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_payload) k
    where k not in ('customer', 'delivery', 'items', 'promo_code', 'payment_method', 'notes', 'idempotency_key')
  ) then
    raise exception 'Invalid order request.';
  end if;

  select * into v_settings from public.store_settings where id = 1;
  if not found then
    raise exception 'Invalid order request.';
  end if;

  v_customer := p_payload -> 'customer';
  v_delivery := p_payload -> 'delivery';
  if v_customer is null or jsonb_typeof(v_customer) <> 'object'
     or v_delivery is null or jsonb_typeof(v_delivery) <> 'object' then
    raise exception 'Invalid order request.';
  end if;
  if exists (
    select 1 from jsonb_object_keys(v_customer) k
    where k not in ('full_name', 'phone', 'email', 'wilaya_code', 'city_id', 'address')
  ) then
    raise exception 'Invalid order request.';
  end if;
  if exists (select 1 from jsonb_object_keys(v_delivery) k where k <> 'method') then
    raise exception 'Invalid order request.';
  end if;

  v_idem := nullif(btrim(coalesce(p_payload ->> 'idempotency_key', '')), '');
  if v_idem is not null and (
    length(v_idem) < 16 or length(v_idem) > 80 or v_idem !~ '^[A-Za-z0-9_-]+$'
  ) then
    raise exception 'Invalid order request.';
  end if;

  if length(coalesce(v_customer ->> 'full_name', '')) > 120 then
    raise exception 'Please enter your full name.';
  end if;
  if length(coalesce(p_payload ->> 'notes', '')) > 500 then
    raise exception 'Invalid order request.';
  end if;
  v_name := private.clean_text(v_customer ->> 'full_name', 120);
  v_phone := private.normalize_phone(v_customer ->> 'phone');
  v_email_raw := btrim(coalesce(v_customer ->> 'email', ''));
  v_email := nullif(lower(private.clean_text(v_email_raw, 254)), '');
  v_address_raw := coalesce(v_customer ->> 'address', '');
  v_address := private.clean_text(v_address_raw, 300);
  v_method := coalesce(nullif(private.clean_text(v_delivery ->> 'method', 10), ''), 'home');
  v_notes := private.clean_text(p_payload ->> 'notes', 500);

  if length(v_name) < 2 then
    raise exception 'Please enter your full name.';
  end if;
  if v_phone !~ '^0[5-7][0-9]{8}$' then
    raise exception 'Please enter a valid Algerian mobile number (0X XX XX XX XX or +213...).';
  end if;
  if length(v_email_raw) > 254 or (v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'Please enter a valid email address.';
  end if;
  if v_method not in ('home', 'relay') then
    raise exception 'Invalid delivery method.';
  end if;
  if v_method = 'home' and (length(v_address_raw) > 300 or length(v_address) < 5) then
    raise exception 'Please enter your street address.';
  end if;
  if v_method = 'relay' and length(v_address_raw) > 300 then
    raise exception 'Invalid order request.';
  end if;

  -- Idempotent replay: return the original order instead of charging stock twice.
  if v_idem is not null then
    perform pg_advisory_xact_lock(hashtext('nefpixel-order:' || v_idem));
    select * into v_existing from public.orders where idempotency_key = v_idem limit 1;
    if found then
      if private.normalize_phone(v_existing.customer_phone) <> v_phone then
        raise exception 'Invalid order request.';
      end if;
      return jsonb_build_object(
        'order_id', v_existing.id,
        'order_number', v_existing.order_number,
        'customer_id', v_existing.customer_id,
        'subtotal', v_existing.subtotal,
        'discount_total', v_existing.discount_total,
        'delivery_fee', v_existing.delivery_fee,
        'total', v_existing.total,
        'status', v_existing.status,
        'payment_method', v_existing.payment_method,
        'payment_status', v_existing.payment_status,
        'created_at', v_existing.created_at,
        'replayed', true
      );
    end if;
  end if;

  perform private.enforce_rate_limit(
    'order_phone',
    md5(private.request_ip() || ':' || v_phone),
    3,
    600
  );

  select * into v_wilaya from public.wilayas
  where code = private.clean_text(v_customer ->> 'wilaya_code', 2) and is_active;
  if not found then
    raise exception 'Please choose an active wilaya.';
  end if;

  if coalesce(v_customer ->> 'city_id', '') !~ '^[0-9]{1,12}$' then
    raise exception 'Please choose your municipality.';
  end if;
  v_city_id := (v_customer ->> 'city_id')::bigint;
  select name_fr into v_city_name from public.cities
  where id = v_city_id and wilaya_code = v_wilaya.code;
  if not found then
    raise exception 'The selected municipality does not belong to this wilaya.';
  end if;

  if v_method = 'relay' then
    if not v_wilaya.relay_available or v_wilaya.relay_fee is null then
      raise exception 'Relay delivery is not available in this wilaya.';
    end if;
    v_delivery_fee := v_wilaya.relay_fee;
  else
    v_delivery_fee := v_wilaya.home_fee;
  end if;

  v_payment_raw := coalesce(nullif(private.clean_text(p_payload ->> 'payment_method', 30), ''), 'cod');
  if v_payment_raw not in ('cod', 'cib', 'edahabia', 'bank_transfer') then
    raise exception 'This payment method is not available.';
  end if;
  v_payment_method := v_payment_raw::public.payment_method;
  if (v_payment_method = 'cod' and not v_settings.cod_enabled)
     or (v_payment_method = 'cib' and not v_settings.cib_enabled)
     or (v_payment_method = 'edahabia' and not v_settings.edahabia_enabled)
     or (v_payment_method = 'bank_transfer' and not v_settings.bank_transfer_enabled) then
    raise exception 'This payment method is not available.';
  end if;

  if p_payload -> 'items' is null or jsonb_typeof(p_payload -> 'items') <> 'array' then
    raise exception 'Your bag is empty.';
  end if;
  if jsonb_array_length(p_payload -> 'items') = 0 then
    raise exception 'Your bag is empty.';
  end if;
  if jsonb_array_length(p_payload -> 'items') > 25 then
    raise exception 'Invalid order request.';
  end if;

  for v_item in select value from jsonb_array_elements(p_payload -> 'items') loop
    if jsonb_typeof(v_item) <> 'object' or not private.is_uuid(v_item ->> 'product_id') then
      raise exception 'A product in your bag is no longer available.';
    end if;
    if exists (select 1 from jsonb_object_keys(v_item) k where k not in ('product_id', 'quantity')) then
      raise exception 'Invalid order request.';
    end if;
    begin
      v_qty := (v_item ->> 'quantity')::integer;
    exception when others then
      raise exception 'Invalid quantity in bag.';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 50 then
      raise exception 'Invalid quantity in bag.';
    end if;
  end loop;

  for v_row in
    select lower(item ->> 'product_id')::uuid as product_id,
           sum((item ->> 'quantity')::integer)::integer as quantity
    from jsonb_array_elements(p_payload -> 'items') item
    group by 1
    order by 1
  loop
    v_qty := v_row.quantity;
    if v_qty is null or v_qty < 1 or v_qty > 50 then
      raise exception 'Invalid quantity in bag.';
    end if;
    v_total_units := v_total_units + v_qty;
    if v_total_units > 50 then
      raise exception 'Invalid quantity in bag.';
    end if;

    select p.*, b.name as brand_name into v_product
    from public.products p
    join public.brands b on b.id = p.brand_id and b.is_active
    join public.categories c on c.id = p.category_id and c.is_active
    where p.id = v_row.product_id
    for update of p;
    if not found or v_product.status <> 'active' then
      raise exception 'A product in your bag is no longer available.';
    end if;
    if v_product.stock < v_qty then
      raise exception 'Only % unit(s) of % are available.', v_product.stock, v_product.name;
    end if;

    v_line_total := round(v_product.price * v_qty, 2);
    v_subtotal := v_subtotal + v_line_total;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'product_id', v_product.id,
      'category_id', v_product.category_id,
      'product_name', v_product.name,
      'product_sku', v_product.sku,
      'product_brand', v_product.brand_name,
      'image_url', v_product.image_url,
      'unit_price', v_product.price,
      'quantity', v_qty,
      'line_total', v_line_total,
      'specs', v_product.specs
    ));
  end loop;

  v_subtotal := round(v_subtotal, 2);

  v_code := nullif(upper(private.clean_text(p_payload ->> 'promo_code', 24)), '');
  if v_code is not null then
    if v_code !~ '^[A-Z0-9_-]{3,24}$' then
      raise exception 'Invalid or expired promo code.';
    end if;
    select * into v_promo from public.promotions where code = v_code for update;
    if not found
       or v_promo.status <> 'active'
       or v_promo.starts_at > v_now
       or (v_promo.ends_at is not null and v_promo.ends_at <= v_now)
       or (v_promo.max_uses is not null and v_promo.used_count >= v_promo.max_uses) then
      raise exception 'Invalid or expired promo code.';
    end if;
    if v_subtotal < v_promo.min_order_total then
      raise exception 'Invalid or expired promo code.';
    end if;
    v_discount := public.promotion_discount_for_items(v_promo, v_lines);
    if v_discount <= 0 then
      raise exception 'Invalid or expired promo code.';
    end if;
    v_has_promo := true;
  end if;

  if v_settings.free_shipping_threshold > 0
     and v_subtotal >= v_settings.free_shipping_threshold then
    v_delivery_fee := 0;
  end if;

  v_total := round(v_subtotal - v_discount + v_delivery_fee, 2);

  insert into public.customers (full_name, phone, email, wilaya_code, city_id, city_name, address, status)
  values (v_name, v_phone, v_email, v_wilaya.code, v_city_id, v_city_name, nullif(v_address, ''), 'active')
  on conflict (phone) do update set
    full_name = excluded.full_name,
    email = coalesce(excluded.email, public.customers.email),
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
    delivery_fee, subtotal, discount_total, total, promo_code, promotion_id,
    status, payment_method, payment_status, notes, source, created_at, idempotency_key
  ) values (
    v_order_number, v_customer_id, v_name, v_phone, v_email,
    v_wilaya.code, v_wilaya.name_fr, v_city_id, v_city_name, v_address, v_method,
    v_delivery_fee, v_subtotal, v_discount, v_total, case when v_has_promo then v_promo.code end,
    case when v_has_promo then v_promo.id end,
    'pending', v_payment_method, 'unpaid', v_notes, 'storefront', v_now, v_idem
  ) returning id into v_order_id;

  for v_item in select value from jsonb_array_elements(v_lines) loop
    insert into public.order_items (
      order_id, product_id, product_name, product_sku, product_brand, image_url,
      unit_price, quantity, line_total, specs
    ) values (
      v_order_id,
      (v_item ->> 'product_id')::uuid,
      v_item ->> 'product_name',
      v_item ->> 'product_sku',
      v_item ->> 'product_brand',
      v_item ->> 'image_url',
      (v_item ->> 'unit_price')::numeric,
      (v_item ->> 'quantity')::integer,
      (v_item ->> 'line_total')::numeric,
      coalesce(v_item -> 'specs', '[]'::jsonb)
    );

    update public.products
    set stock = stock - (v_item ->> 'quantity')::integer
    where id = (v_item ->> 'product_id')::uuid;

    insert into public.inventory_movements (product_id, delta, reason, note, order_id)
    values (
      (v_item ->> 'product_id')::uuid,
      -((v_item ->> 'quantity')::integer),
      'sale',
      'Storefront order ' || v_order_number,
      v_order_id
    );
  end loop;

  insert into public.order_events (order_id, status, note, customer_note)
  values (v_order_id, 'pending', 'Order placed via storefront', 'Order placed. We will contact you to confirm.');

  if v_has_promo then
    update public.promotions set used_count = used_count + 1 where id = v_promo.id;
  end if;

  return jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'customer_id', v_customer_id,
    'subtotal', v_subtotal,
    'discount_total', v_discount,
    'delivery_fee', v_delivery_fee,
    'total', v_total,
    'status', 'pending',
    'payment_method', v_payment_method,
    'payment_status', 'unpaid',
    'created_at', v_now,
    'replayed', false
  );
end;
$$;

-- Payment status RPC: add a customer-facing note for the timeline.
create or replace function public.admin_update_payment_status(
  p_order_id uuid,
  p_payment_status public.payment_status
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found.';
  end if;
  if v_order.payment_status = p_payment_status then
    return jsonb_build_object('id', v_order.id, 'payment_status', v_order.payment_status);
  end if;
  if v_order.status in ('cancelled', 'returned') and p_payment_status = 'paid' then
    raise exception 'A cancelled or returned order cannot be marked as paid.';
  end if;

  update public.orders set payment_status = p_payment_status, updated_at = now() where id = v_order.id;
  insert into public.order_events (order_id, status, note, customer_note, created_by)
  values (
    v_order.id,
    null,
    'Payment status changed to ' || p_payment_status,
    case p_payment_status
      when 'paid' then 'Payment received. Thank you.'
      when 'refunded' then 'Your payment has been refunded.'
      else 'Payment status updated.'
    end,
    auth.uid()
  );

  return jsonb_build_object('id', v_order.id, 'payment_status', v_order.payment_status);
end;
$$;

-- ---------------------------------------------------------------------------
-- Staff management: the owner is the only role that can manage staff accounts
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_staff_role(
  p_profile_id uuid,
  p_role text,
  p_is_active boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.profiles;
  v_owner_count integer;
  v_role text := lower(private.clean_text(p_role, 20));
begin
  if not public.is_owner() then
    raise exception 'Only the owner can manage staff accounts.' using errcode = '42501';
  end if;
  if v_role not in ('support', 'manager', 'admin', 'owner') or p_is_active is null then
    raise exception 'Invalid role.';
  end if;

  select * into v_target from public.profiles where id = p_profile_id for update;
  if not found then
    raise exception 'Profile not found.';
  end if;
  if v_target.id = auth.uid() and (v_role <> v_target.role or not p_is_active) then
    raise exception 'You cannot change your own role or deactivate your own account.';
  end if;

  if v_target.role = 'owner' and (v_role <> 'owner' or not p_is_active) then
    select count(*) into v_owner_count from public.profiles where role = 'owner' and is_active;
    if v_owner_count <= 1 then
      raise exception 'The store must keep at least one active owner.';
    end if;
  end if;

  update public.profiles
  set role = v_role, is_active = p_is_active, updated_at = now()
  where id = p_profile_id;

  -- Keep the service-only marker aligned with the authoritative profiles.role.
  update auth.users
  set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
    || jsonb_build_object('nefpixel_role', v_role)
  where id = p_profile_id;

  return jsonb_build_object('id', p_profile_id, 'role', v_role, 'is_active', p_is_active);
end;
$$;

-- ---------------------------------------------------------------------------
-- Function grants
-- ---------------------------------------------------------------------------
revoke all on function public.admin_update_order_status(uuid, public.order_status, text, text) from public, anon;
grant execute on function public.admin_update_order_status(uuid, public.order_status, text, text) to authenticated, service_role;
revoke all on function public.admin_set_order_tracking(uuid, text, text) from public, anon;
grant execute on function public.admin_set_order_tracking(uuid, text, text) to authenticated, service_role;
revoke all on function public.admin_update_payment_status(uuid, public.payment_status) from public, anon;
grant execute on function public.admin_update_payment_status(uuid, public.payment_status) to authenticated, service_role;
revoke all on function public.track_order(text, text) from public;
grant execute on function public.track_order(text, text) to anon, authenticated, service_role;
revoke all on function public.place_order(jsonb) from public;
grant execute on function public.place_order(jsonb) to anon, authenticated, service_role;
revoke all on function public.admin_set_staff_role(uuid, text, boolean) from public, anon;
grant execute on function public.admin_set_staff_role(uuid, text, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Table grants for the new content tables
-- ---------------------------------------------------------------------------
grant select on public.legal_pages, public.buying_guides to anon;
grant select, insert, update, delete on public.legal_pages, public.buying_guides to authenticated;
revoke all on public.legal_pages, public.buying_guides from public;

-- ---------------------------------------------------------------------------
-- Public media bucket (product photos, category tiles, logos, hero banners)
-- Writes are limited to active managers through storage RLS.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('media', 'media', true, 2097152, array['image/webp', 'image/png', 'image/jpeg', 'image/avif'])
    on conflict (id) do update
      set public = true,
          file_size_limit = excluded.file_size_limit,
          allowed_mime_types = excluded.allowed_mime_types;
  end if;

  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists "media_public_read" on storage.objects';
    execute 'create policy "media_public_read" on storage.objects for select to anon, authenticated using (bucket_id = ''media'')';
    execute 'drop policy if exists "media_manager_insert" on storage.objects';
    execute 'create policy "media_manager_insert" on storage.objects for insert to authenticated with check (bucket_id = ''media'' and public.is_manager())';
    execute 'drop policy if exists "media_manager_update" on storage.objects';
    execute 'create policy "media_manager_update" on storage.objects for update to authenticated using (bucket_id = ''media'' and public.is_manager()) with check (bucket_id = ''media'' and public.is_manager())';
    execute 'drop policy if exists "media_manager_delete" on storage.objects';
    execute 'create policy "media_manager_delete" on storage.objects for delete to authenticated using (bucket_id = ''media'' and public.is_manager())';
  end if;
end;
$$;
