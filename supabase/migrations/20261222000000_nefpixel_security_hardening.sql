-- NEFPIXEL security hardening
-- Apply after 20261221000000_nefpixel_core.sql.
--
-- Defence in depth for a guest-only storefront:
--   * public account creation is blocked at the auth.users trigger level
--   * staff-only profiles, least-privilege grants and anon-only public RLS
--   * cost prices and moderation metadata removed from the anonymous API
--   * bounded inputs, rate limits, idempotent orders and non-sequential order numbers
--   * SECURITY DEFINER functions pinned to an empty search_path
--
-- Run this migration, then disable public sign-up in Supabase Dashboard →
-- Authentication → Sign In / Providers as an additional platform-level control.

-- ---------------------------------------------------------------------------
-- Private schema: rate limits and internal helpers (not exposed by the API)
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon, authenticated;
grant usage on schema private to service_role;

create table if not exists private.rate_limits (
  scope text not null,
  subject text not null,
  window_start timestamptz not null,
  hits integer not null default 1,
  expires_at timestamptz not null,
  primary key (scope, subject, window_start)
);
create index if not exists rate_limits_expires_idx on private.rate_limits (expires_at);

create or replace function private.clean_text(p_value text, p_max integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select left(
    btrim(
      regexp_replace(
        left(coalesce(p_value, ''), greatest(0, least(coalesce(p_max, 500), 5000)) + 1),
        '[[:cntrl:]]+',
        ' ',
        'g'
      )
    ),
    greatest(0, least(coalesce(p_max, 500), 5000))
  );
$$;

create or replace function private.is_uuid(p_value text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_value, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
$$;

create or replace function private.normalize_phone(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when regexp_replace(coalesce(p_phone, ''), '[\s.\-()]', '', 'g') ~ '^\+213[5-7][0-9]{8}$'
      then '0' || substr(regexp_replace(coalesce(p_phone, ''), '[\s.\-()]', '', 'g'), 5)
    when regexp_replace(coalesce(p_phone, ''), '[\s.\-()]', '', 'g') ~ '^00213[5-7][0-9]{8}$'
      then '0' || substr(regexp_replace(coalesce(p_phone, ''), '[\s.\-()]', '', 'g'), 6)
    when regexp_replace(coalesce(p_phone, ''), '[\s.\-()]', '', 'g') ~ '^213[5-7][0-9]{8}$'
      then '0' || substr(regexp_replace(coalesce(p_phone, ''), '[\s.\-()]', '', 'g'), 4)
    else regexp_replace(coalesce(p_phone, ''), '[\s.\-()]', '', 'g')
  end;
$$;

create or replace function private.request_ip()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_headers jsonb;
  v_ip text;
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := null;
  end;
  v_ip := coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'x-real-ip', '');
  -- Use the last hop: proxies append the real peer after any client-supplied value.
  v_ip := trim(regexp_replace(v_ip, '^.*,', ''));
  v_ip := regexp_replace(v_ip, '[^0-9a-fA-F:.]', '', 'g');
  if v_ip = '' then
    v_ip := 'local';
  end if;
  return left(v_ip, 64);
end;
$$;

create or replace function private.enforce_rate_limit(
  p_scope text,
  p_subject text,
  p_limit integer,
  p_window_seconds integer
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_window timestamptz;
  v_hits integer;
  v_limit integer := greatest(1, least(coalesce(p_limit, 1), 10000));
  v_seconds integer := greatest(1, least(coalesce(p_window_seconds, 60), 86400));
begin
  v_window := to_timestamp(floor(extract(epoch from clock_timestamp()) / v_seconds) * v_seconds);
  insert into private.rate_limits (scope, subject, window_start, hits, expires_at)
  values (
    left(coalesce(p_scope, 'unknown'), 60),
    left(coalesce(p_subject, 'unknown'), 200),
    v_window,
    1,
    v_window + make_interval(secs => v_seconds)
  )
  on conflict (scope, subject, window_start)
  do update set hits = private.rate_limits.hits + 1
  returning hits into v_hits;

  if v_hits > v_limit then
    raise exception 'Too many requests. Please wait a moment and try again.' using errcode = 'P0001';
  end if;

  -- Cheap opportunistic cleanup so the table never grows without bound.
  if v_hits = 1 and (floor(extract(epoch from clock_timestamp()))::bigint % 37) = 0 then
    delete from private.rate_limits where expires_at < now() - interval '1 hour';
  end if;
end;
$$;

create or replace function private.enforce_client_rate_limit(
  p_scope text,
  p_limit integer,
  p_window_seconds integer
)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select private.enforce_rate_limit(p_scope, md5(private.request_ip()), p_limit, p_window_seconds);
$$;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.request_ip() to service_role;
grant execute on function private.clean_text(text, integer) to service_role;
grant execute on function private.is_uuid(text) to service_role;
grant execute on function private.normalize_phone(text) to service_role;
grant execute on function private.enforce_rate_limit(text, text, integer, integer) to service_role;
grant execute on function private.enforce_client_rate_limit(text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Staff-only accounts: block public sign-ups at the database boundary
-- ---------------------------------------------------------------------------
create or replace function private.guard_staff_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
begin
  -- Hosted GoTrue inserts the auth.users row first and applies app_metadata in a
  -- follow-up UPDATE, so this runs as a DEFERRED constraint trigger and re-reads
  -- the committed row. app_metadata is service-role only; user_metadata is ignored.
  select coalesce(raw_app_meta_data ->> 'nefpixel_role', '')
    into v_role
    from auth.users
   where id = new.id;
  if v_role not in ('owner', 'admin', 'manager', 'support') then
    raise exception 'Public account creation is disabled. Customers order as guests.'
      using errcode = '42501';
  end if;
  return null;
end;
$$;

drop trigger if exists nefpixel_guard_staff_signup on auth.users;
create constraint trigger nefpixel_guard_staff_signup
after insert on auth.users
deferrable initially deferred
for each row execute function private.guard_staff_signup();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(new.raw_app_meta_data ->> 'nefpixel_role', '');
begin
  if v_role in ('owner', 'admin', 'manager', 'support') then
    insert into public.profiles (id, email, full_name, role)
    values (
      new.id,
      coalesce(new.email, ''),
      private.clean_text(new.raw_user_meta_data ->> 'full_name', 120),
      v_role
    )
    on conflict (id) do nothing;
  end if;
  return new;
end;
$$;

-- Staff provisioning through the hosted Admin API sets app_metadata after INSERT,
-- so mirror the marker into profiles on that UPDATE as well.
create or replace function public.handle_staff_meta_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(new.raw_app_meta_data ->> 'nefpixel_role', '');
begin
  if v_role in ('owner', 'admin', 'manager', 'support') then
    insert into public.profiles (id, email, full_name, role)
    values (
      new.id,
      coalesce(new.email, ''),
      private.clean_text(new.raw_user_meta_data ->> 'full_name', 120),
      v_role
    )
    on conflict (id) do update
      set role = excluded.role,
          email = case when excluded.email <> '' then excluded.email else public.profiles.email end,
          updated_at = now();
  end if;
  return new;
end;
$$;

drop trigger if exists nefpixel_sync_staff_meta on auth.users;
create trigger nefpixel_sync_staff_meta
after update of raw_app_meta_data on auth.users
for each row execute function public.handle_staff_meta_update();

revoke all on function private.guard_staff_signup() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.handle_staff_meta_update() from public, anon, authenticated;

-- Remove legacy customer-role profiles and forbid that role going forward.
delete from public.profiles where role = 'customer';
alter table public.profiles alter column role drop default;
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check check (role in ('support', 'manager', 'admin', 'owner'));

-- ---------------------------------------------------------------------------
-- Orders: idempotency key + non-sequential tracking reference
-- ---------------------------------------------------------------------------
alter table public.orders add column if not exists idempotency_key text;
create unique index if not exists orders_idempotency_key_key
  on public.orders (idempotency_key)
  where idempotency_key is not null;

create or replace function public.next_order_number()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_code text;
begin
  -- 40 bits of randomness instead of a predictable sequence, so order numbers
  -- cannot be enumerated even before the phone factor is checked.
  for i in 1..10 loop
    v_code := 'NP-' || lpad(floor(random() * 10000)::integer::text, 4, '0') || '-' ||
      upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
    if not exists (select 1 from public.orders where order_number = v_code) then
      return v_code;
    end if;
  end loop;
  raise exception 'Could not generate an order number.';
end;
$$;

-- ---------------------------------------------------------------------------
-- Public storefront RPCs (hardened)
-- ---------------------------------------------------------------------------
create or replace function public.validate_promotion(p_code text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_promo public.promotions;
  v_lines jsonb := '[]'::jsonb;
  v_subtotal numeric := 0;
  v_discount numeric := 0;
  v_item jsonb;
  v_product record;
  v_qty integer;
  v_qty_map jsonb := '{}'::jsonb;
  v_existing integer;
  v_key text;
  v_code text := upper(private.clean_text(p_code, 24));
  v_invalid constant text := 'This promo code is invalid or not applicable.';
begin
  perform private.enforce_client_rate_limit('promo_validate', 20, 60);

  if v_code = '' then
    return jsonb_build_object('valid', false, 'message', 'Enter a promo code.');
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return jsonb_build_object('valid', false, 'message', 'Your bag is empty.');
  end if;
  if jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 25 then
    return jsonb_build_object('valid', false, 'message', 'Your bag is empty.');
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' or not private.is_uuid(v_item ->> 'product_id') then
      return jsonb_build_object('valid', false, 'message', v_invalid);
    end if;
    begin
      v_qty := (v_item ->> 'quantity')::integer;
    exception when others then
      return jsonb_build_object('valid', false, 'message', 'Invalid quantity in bag.');
    end;
    if v_qty is null or v_qty < 1 or v_qty > 50 then
      return jsonb_build_object('valid', false, 'message', 'Invalid quantity in bag.');
    end if;
    v_key := lower(v_item ->> 'product_id');
    v_existing := coalesce((v_qty_map ->> v_key)::integer, 0) + v_qty;
    if v_existing > 50 then
      return jsonb_build_object('valid', false, 'message', 'Invalid quantity in bag.');
    end if;
    v_qty_map := jsonb_set(v_qty_map, array[v_key], to_jsonb(v_existing), true);
  end loop;

  for v_key, v_qty in select key, value::integer from jsonb_each_text(v_qty_map) loop
    select id, category_id, price, status into v_product
    from public.products where id = v_key::uuid;
    if found and v_product.status = 'active' then
      v_subtotal := v_subtotal + v_product.price * v_qty;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'product_id', v_product.id,
        'category_id', v_product.category_id,
        'quantity', v_qty,
        'unit_price', v_product.price,
        'line_total', v_product.price * v_qty
      ));
    end if;
  end loop;

  if v_subtotal <= 0 then
    return jsonb_build_object('valid', false, 'message', 'Your bag is empty.');
  end if;

  select * into v_promo from public.promotions where code = v_code;
  if not found
     or v_promo.status <> 'active'
     or v_promo.starts_at > now()
     or (v_promo.ends_at is not null and v_promo.ends_at <= now())
     or (v_promo.max_uses is not null and v_promo.used_count >= v_promo.max_uses) then
    return jsonb_build_object('valid', false, 'message', v_invalid);
  end if;
  if v_subtotal < v_promo.min_order_total then
    return jsonb_build_object('valid', false, 'message', v_invalid);
  end if;

  v_discount := public.promotion_discount_for_items(v_promo, v_lines);
  if v_discount <= 0 then
    return jsonb_build_object('valid', false, 'message', v_invalid);
  end if;

  return jsonb_build_object(
    'valid', true,
    'code', v_promo.code,
    'name', v_promo.name,
    'discount_type', v_promo.discount_type,
    'discount_value', v_promo.discount_value,
    'discount_total', v_discount,
    'message', 'Promo code applied.'
  );
end;
$$;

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
    join public.brands b on b.id = p.brand_id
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

  insert into public.order_events (order_id, status, note)
  values (v_order_id, 'pending', 'Order placed via storefront');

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

create or replace function public.track_order(p_order_number text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_number text := upper(private.clean_text(p_order_number, 32));
  v_phone text := private.normalize_phone(p_phone);
  v_result jsonb;
begin
  perform private.enforce_client_rate_limit('track_ip', 12, 60);

  if v_number !~ '^NP-[0-9]{4}-[A-Z0-9]{5,10}$' or v_phone !~ '^0[5-7][0-9]{8}$' then
    return null;
  end if;

  perform private.enforce_rate_limit(
    'track_order',
    md5(private.request_ip() || ':' || v_number),
    6,
    600
  );

  select * into v_order from public.orders
  where order_number = v_number
    and private.normalize_phone(customer_phone) = v_phone
  limit 1;
  if not found then
    return null;
  end if;

  -- Deliberately omit the full address, customer name and staff event notes:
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
    'created_at', v_order.created_at,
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
        'created_at', e.created_at
      ) order by e.created_at)
      from public.order_events e where e.order_id = v_order.id
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

create or replace function public.subscribe_newsletter(
  p_email text,
  p_locale text default 'fr',
  p_source text default 'footer'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_locale text := case when p_locale in ('fr', 'en', 'ar') then p_locale else 'fr' end;
  v_source text := lower(private.clean_text(p_source, 20));
begin
  perform private.enforce_client_rate_limit('newsletter_ip', 6, 60);

  if length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Please enter a valid email address.';
  end if;
  if v_source not in ('footer', 'checkout', 'admin') then
    v_source := 'footer';
  end if;

  perform private.enforce_rate_limit(
    'newsletter_email',
    md5(private.request_ip() || ':' || v_email),
    2,
    600
  );

  insert into public.newsletter_subscribers (email, locale, source, status)
  values (v_email, v_locale, v_source, 'subscribed')
  on conflict (lower(email)) do update set
    locale = excluded.locale,
    source = excluded.source,
    status = 'subscribed',
    unsubscribed_at = null;

  return jsonb_build_object('subscribed', true, 'email', v_email);
end;
$$;

create or replace function public.submit_review(
  p_product_id uuid,
  p_author_name text,
  p_rating integer,
  p_title text,
  p_body text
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
begin
  perform private.enforce_client_rate_limit('review_ip', 3, 600);

  if p_product_id is null or not exists (
    select 1 from public.products where id = p_product_id and status = 'active'
  ) then
    raise exception 'Product not found.';
  end if;
  if length(v_name) < 2 then
    raise exception 'Please enter your name.';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'Please choose a rating from 1 to 5.';
  end if;
  if length(coalesce(p_body, '')) > 1500 or length(v_body) < 5 then
    raise exception 'Please write a review between 5 and 1500 characters.';
  end if;

  insert into public.product_reviews (product_id, author_name, rating, title, body, status)
  values (p_product_id, v_name, p_rating, v_title, v_body, 'pending')
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'status', 'pending');
end;
$$;

-- ---------------------------------------------------------------------------
-- Staff RPCs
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
  if not public.is_admin() then
    raise exception 'Not authorized.' using errcode = '42501';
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
  -- Administrators manage managers/support; only owners manage admin/owner rows.
  if not public.is_owner()
     and (v_target.role in ('owner', 'admin') or v_role in ('owner', 'admin')) then
    raise exception 'Only the owner can manage owner and administrator accounts.';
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

-- Pin every SECURITY DEFINER / trigger helper to an empty search_path.
alter function public.set_updated_at() set search_path = '';
alter function public.is_staff() set search_path = '';
alter function public.is_manager() set search_path = '';
alter function public.is_admin() set search_path = '';
alter function public.is_owner() set search_path = '';
alter function public.products_record_initial_stock() set search_path = '';
alter function public.promotion_discount_for_items(public.promotions, jsonb) set search_path = '';
alter function public.get_bestseller_ids(integer) set search_path = '';
alter function public.admin_update_order_status(uuid, public.order_status, text) set search_path = '';
alter function public.admin_update_payment_status(uuid, public.payment_status) set search_path = '';
alter function public.admin_adjust_stock(uuid, integer, public.movement_reason, text) set search_path = '';
alter function public.get_dashboard_metrics(integer) set search_path = '';

-- ---------------------------------------------------------------------------
-- Least-privilege grants
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

-- Anonymous storefront surface (read-only, no cost prices / moderation fields).
grant select on public.categories, public.brands, public.wilayas, public.cities,
  public.store_settings, public.hero_slides to anon;
grant select (
  id, sku, slug, name, brand_id, category_id, short_description, description,
  specs, price, compare_at_price, stock, image_url, gallery, use_cases, status,
  is_featured, is_new, warranty_months, weight_grams, sort_order, created_at, updated_at
) on public.products to anon;
grant select (
  id, product_id, author_name, rating, title, body, status, is_verified, created_at
) on public.product_reviews to anon;

-- Authenticated staff surface (RLS policies decide which rows are visible).
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.categories, public.brands, public.products,
  public.promotions, public.wilayas, public.cities, public.hero_slides,
  public.customers, public.customer_interactions to authenticated;
grant select, update, delete on public.product_reviews to authenticated;
grant select, update on public.store_settings to authenticated;
grant select, update, delete on public.newsletter_subscribers to authenticated;
grant select on public.orders, public.order_items, public.order_events,
  public.inventory_movements, public.customer_stats, public.product_sales_stats to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- RLS helpers + admin RPCs.
grant execute on function public.is_staff() to authenticated;
grant execute on function public.is_manager() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_owner() to authenticated;
grant execute on function public.admin_update_order_status(uuid, public.order_status, text) to authenticated, service_role;
grant execute on function public.admin_update_payment_status(uuid, public.payment_status) to authenticated, service_role;
grant execute on function public.admin_adjust_stock(uuid, integer, public.movement_reason, text) to authenticated, service_role;
grant execute on function public.admin_set_staff_role(uuid, text, boolean) to authenticated, service_role;
grant execute on function public.get_dashboard_metrics(integer) to authenticated, service_role;

-- Public RPCs: callable by anonymous shoppers and signed-in staff previewing the store.
grant execute on function public.validate_promotion(text, jsonb) to anon, authenticated, service_role;
grant execute on function public.place_order(jsonb) to anon, authenticated, service_role;
grant execute on function public.track_order(text, text) to anon, authenticated, service_role;
grant execute on function public.subscribe_newsletter(text, text, text) to anon, authenticated, service_role;
grant execute on function public.submit_review(uuid, text, integer, text, text) to anon, authenticated, service_role;
grant execute on function public.get_bestseller_ids(integer) to anon, authenticated, service_role;
grant execute on function public.next_order_number() to service_role;

-- ---------------------------------------------------------------------------
-- Row Level Security: public reads are anonymous-only; staff reads need is_staff()
-- ---------------------------------------------------------------------------
drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles
for select to authenticated using (public.is_staff());

drop policy if exists "categories_public_read" on public.categories;
create policy "categories_public_read" on public.categories
for select to anon using (is_active);

drop policy if exists "brands_public_read" on public.brands;
create policy "brands_public_read" on public.brands
for select to anon using (is_active);

drop policy if exists "products_public_read" on public.products;
create policy "products_public_read" on public.products
for select to anon using (status = 'active');

drop policy if exists "reviews_public_read" on public.product_reviews;
create policy "reviews_public_read" on public.product_reviews
for select to anon using (status = 'approved');

drop policy if exists "wilayas_public_read" on public.wilayas;
create policy "wilayas_public_read" on public.wilayas
for select to anon using (is_active);

drop policy if exists "cities_public_read" on public.cities;
create policy "cities_public_read" on public.cities
for select to anon using (
  exists (select 1 from public.wilayas w where w.code = cities.wilaya_code and w.is_active)
);

drop policy if exists "settings_public_read" on public.store_settings;
create policy "settings_public_read" on public.store_settings
for select to anon using (true);
drop policy if exists "settings_staff_read" on public.store_settings;
create policy "settings_staff_read" on public.store_settings
for select to authenticated using (public.is_staff());

drop policy if exists "hero_public_read" on public.hero_slides;
create policy "hero_public_read" on public.hero_slides
for select to anon using (is_active);

-- Orders are mutated only through the workflow RPCs (stock restore, transitions, audit).
drop policy if exists "orders_manager_update" on public.orders;
