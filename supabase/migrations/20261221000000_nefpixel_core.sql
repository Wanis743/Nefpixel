-- NEFPIXEL core schema
-- PostgreSQL / Supabase migration. Safe to run once on a fresh project.

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.order_status as enum (
  'pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned'
);
create type public.payment_status as enum ('unpaid', 'paid', 'refunded');
create type public.payment_method as enum ('cod', 'cib', 'edahabia', 'bank_transfer');
create type public.product_status as enum ('active', 'draft', 'archived');
create type public.customer_status as enum ('lead', 'active', 'vip', 'inactive');
create type public.discount_type as enum ('percent', 'fixed');
create type public.promotion_scope as enum ('all', 'category', 'product');
create type public.promotion_status as enum ('active', 'scheduled', 'expired', 'disabled');
create type public.review_status as enum ('pending', 'approved', 'rejected');
create type public.subscriber_status as enum ('subscribed', 'unsubscribed');
create type public.interaction_type as enum ('note', 'call', 'email', 'whatsapp', 'meeting', 'support');
create type public.movement_reason as enum ('initial', 'restock', 'sale', 'return', 'cancellation', 'correction', 'damage');

-- ---------------------------------------------------------------------------
-- Staff profiles
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null default '',
  full_name text not null default '',
  role text not null default 'customer' check (role in ('customer', 'support', 'manager', 'admin', 'owner')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_touch before update on public.profiles
for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and is_active
      and role in ('owner', 'admin', 'manager', 'support')
  );
$$;

create or replace function public.is_manager()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and is_active
      and role in ('owner', 'admin', 'manager')
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and is_active
      and role in ('owner', 'admin')
  );
$$;

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and is_active
      and role = 'owner'
  );
$$;

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name jsonb not null check (name ? 'fr' and name ? 'en' and name ? 'ar'),
  icon text not null default 'grid',
  image_url text,
  is_featured boolean not null default false,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger categories_touch before update on public.categories
for each row execute function public.set_updated_at();

create table public.brands (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null unique,
  logo_url text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger brands_touch before update on public.brands
for each row execute function public.set_updated_at();

create table public.products (
  id uuid primary key default gen_random_uuid(),
  sku text not null unique,
  slug text not null unique,
  name text not null,
  brand_id uuid not null references public.brands (id) on delete restrict,
  category_id uuid not null references public.categories (id) on delete restrict,
  short_description jsonb not null default '{}'::jsonb,
  description jsonb not null default '{}'::jsonb,
  specs jsonb not null default '[]'::jsonb check (jsonb_typeof(specs) = 'array'),
  price numeric(12, 2) not null check (price >= 0),
  compare_at_price numeric(12, 2) check (compare_at_price is null or compare_at_price >= 0),
  cost_price numeric(12, 2) not null default 0 check (cost_price >= 0),
  stock integer not null default 0 check (stock >= 0),
  low_stock_threshold integer not null default 5 check (low_stock_threshold >= 0),
  image_url text,
  gallery jsonb not null default '[]'::jsonb check (jsonb_typeof(gallery) = 'array'),
  use_cases text[] not null default '{}'::text[]
    check (use_cases <@ array['gaming', 'creative', 'work']::text[]),
  status public.product_status not null default 'active',
  is_featured boolean not null default false,
  is_new boolean not null default false,
  warranty_months integer not null default 12 check (warranty_months >= 0),
  weight_grams integer check (weight_grams is null or weight_grams >= 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index products_category_idx on public.products (category_id);
create index products_brand_idx on public.products (brand_id);
create index products_status_idx on public.products (status);

create trigger products_touch before update on public.products
for each row execute function public.set_updated_at();

create table public.product_reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  customer_id uuid,
  author_name text not null,
  rating integer not null check (rating between 1 and 5),
  title text not null default '',
  body text not null,
  status public.review_status not null default 'pending',
  is_verified boolean not null default false,
  created_at timestamptz not null default now(),
  moderated_at timestamptz,
  moderated_by uuid references public.profiles (id) on delete set null
);

create index product_reviews_product_idx on public.product_reviews (product_id, status);

-- ---------------------------------------------------------------------------
-- Delivery taxonomy
-- ---------------------------------------------------------------------------
create table public.wilayas (
  code text primary key check (code ~ '^[0-9]{2}$'),
  name_fr text not null,
  name_en text not null,
  name_ar text not null,
  home_fee numeric(10, 2) not null default 1000 check (home_fee >= 0),
  relay_fee numeric(10, 2) check (relay_fee is null or relay_fee >= 0),
  relay_available boolean not null default false,
  delivery_days_min integer not null default 3 check (delivery_days_min >= 0),
  delivery_days_max integer not null default 7 check (delivery_days_max >= delivery_days_min),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now(),
  check (not relay_available or relay_fee is not null)
);

create trigger wilayas_touch before update on public.wilayas
for each row execute function public.set_updated_at();

create table public.cities (
  id bigint generated always as identity primary key,
  wilaya_code text not null references public.wilayas (code) on delete cascade,
  name_fr text not null,
  name_en text not null,
  name_ar text not null,
  sort_order integer not null default 0,
  unique (wilaya_code, name_fr)
);

create index cities_wilaya_idx on public.cities (wilaya_code);

-- ---------------------------------------------------------------------------
-- Customers / CRM
-- ---------------------------------------------------------------------------
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  phone text not null unique,
  email text,
  wilaya_code text references public.wilayas (code) on delete set null,
  city_id bigint references public.cities (id) on delete set null,
  city_name text,
  address text,
  status public.customer_status not null default 'active',
  tags text[] not null default '{}'::text[],
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index customers_email_idx on public.customers (lower(email));
create index customers_wilaya_idx on public.customers (wilaya_code);

create trigger customers_touch before update on public.customers
for each row execute function public.set_updated_at();

create table public.customer_interactions (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.customers (id) on delete cascade,
  type public.interaction_type not null default 'note',
  subject text not null default '',
  body text not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index customer_interactions_customer_idx on public.customer_interactions (customer_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Promotions
-- ---------------------------------------------------------------------------
create table public.promotions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code = upper(code) and code ~ '^[A-Z0-9_-]{3,24}$'),
  name text not null,
  description text not null default '',
  discount_type public.discount_type not null default 'percent',
  discount_value numeric(12, 2) not null check (discount_value > 0),
  min_order_total numeric(12, 2) not null default 0 check (min_order_total >= 0),
  max_uses integer check (max_uses is null or max_uses > 0),
  used_count integer not null default 0 check (used_count >= 0),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  scope public.promotion_scope not null default 'all',
  category_id uuid references public.categories (id) on delete set null,
  product_id uuid references public.products (id) on delete set null,
  status public.promotion_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at),
  check (scope <> 'category' or category_id is not null),
  check (scope <> 'product' or product_id is not null),
  check (discount_type <> 'percent' or discount_value <= 100)
);

create trigger promotions_touch before update on public.promotions
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Storefront content & settings
-- ---------------------------------------------------------------------------
create table public.store_settings (
  id integer primary key default 1 check (id = 1),
  store_name text not null default 'NEFPIXEL',
  tagline jsonb not null default '{"fr":"Build Beyond Limits.","en":"Build Beyond Limits.","ar":"تجاوز الحدود."}'::jsonb,
  contact_email text not null default '',
  contact_phone text not null default '',
  whatsapp text not null default '',
  instagram text not null default '',
  facebook text not null default '',
  currency text not null default 'DZD',
  free_shipping_threshold numeric(12, 2) not null default 0 check (free_shipping_threshold >= 0),
  cod_enabled boolean not null default true,
  cib_enabled boolean not null default false,
  edahabia_enabled boolean not null default false,
  bank_transfer_enabled boolean not null default false,
  announcement jsonb not null default '{"fr":"","en":"","ar":""}'::jsonb,
  announcement_active boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into public.store_settings (id) values (1) on conflict (id) do nothing;

create trigger store_settings_touch before update on public.store_settings
for each row execute function public.set_updated_at();

create table public.hero_slides (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  eyebrow text not null default '',
  theme text not null default 'pink' check (theme in ('pink', 'violet', 'blue')),
  image_url text,
  badge jsonb,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger hero_slides_touch before update on public.hero_slides
for each row execute function public.set_updated_at();

create table public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  locale text not null default 'fr' check (locale in ('fr', 'en', 'ar')),
  source text not null default 'footer',
  status public.subscriber_status not null default 'subscribed',
  created_at timestamptz not null default now(),
  unsubscribed_at timestamptz
);

create unique index newsletter_subscribers_email_key on public.newsletter_subscribers (lower(email));

-- ---------------------------------------------------------------------------
-- Orders & inventory
-- ---------------------------------------------------------------------------
create sequence public.order_number_seq start with 1001 increment by 1;

create or replace function public.next_order_number()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_code text;
begin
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

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique default public.next_order_number(),
  customer_id uuid references public.customers (id) on delete set null,
  customer_name text not null,
  customer_phone text not null,
  customer_email text,
  wilaya_code text not null references public.wilayas (code) on delete restrict,
  wilaya_name text not null,
  city_id bigint references public.cities (id) on delete set null,
  city_name text not null,
  address text not null default '',
  delivery_method text not null default 'home' check (delivery_method in ('home', 'relay')),
  delivery_fee numeric(12, 2) not null default 0 check (delivery_fee >= 0),
  subtotal numeric(12, 2) not null check (subtotal >= 0),
  discount_total numeric(12, 2) not null default 0 check (discount_total >= 0),
  total numeric(12, 2) not null check (total >= 0),
  promo_code text,
  promotion_id uuid references public.promotions (id) on delete set null,
  status public.order_status not null default 'pending',
  payment_method public.payment_method not null default 'cod',
  payment_status public.payment_status not null default 'unpaid',
  notes text not null default '',
  source text not null default 'storefront' check (source in ('storefront', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index orders_customer_idx on public.orders (customer_id);
create index orders_status_idx on public.orders (status);
create index orders_created_idx on public.orders (created_at desc);
create index orders_wilaya_idx on public.orders (wilaya_code);

create trigger orders_touch before update on public.orders
for each row execute function public.set_updated_at();

create table public.order_items (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id uuid references public.products (id) on delete set null,
  product_name text not null,
  product_sku text not null default '',
  product_brand text not null default '',
  image_url text,
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  quantity integer not null check (quantity > 0),
  line_total numeric(12, 2) not null check (line_total >= 0),
  specs jsonb not null default '[]'::jsonb
);

create index order_items_order_idx on public.order_items (order_id);
create index order_items_product_idx on public.order_items (product_id);

create table public.order_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  status public.order_status,
  note text not null default '',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index order_events_order_idx on public.order_events (order_id, created_at);

create table public.inventory_movements (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products (id) on delete cascade,
  delta integer not null,
  reason public.movement_reason not null,
  note text not null default '',
  order_id uuid references public.orders (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index inventory_movements_product_idx on public.inventory_movements (product_id, created_at desc);

create or replace function public.products_record_initial_stock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.stock > 0 then
    insert into public.inventory_movements (product_id, delta, reason, note, created_by)
    values (new.id, new.stock, 'initial', 'Opening stock', auth.uid());
  end if;
  return new;
end;
$$;

create trigger products_initial_stock after insert on public.products
for each row execute function public.products_record_initial_stock();

-- ---------------------------------------------------------------------------
-- Public RPCs
-- ---------------------------------------------------------------------------
create or replace function public.promotion_discount_for_items(p_promo public.promotions, p_lines jsonb)
returns numeric
language plpgsql
immutable
as $$
declare
  v_eligible numeric := 0;
  v_discount numeric := 0;
begin
  if p_promo.scope = 'all' then
    select coalesce(sum((line ->> 'line_total')::numeric), 0) into v_eligible
    from jsonb_array_elements(p_lines) line;
  elsif p_promo.scope = 'category' then
    select coalesce(sum((line ->> 'line_total')::numeric), 0) into v_eligible
    from jsonb_array_elements(p_lines) line
    where (line ->> 'category_id') = p_promo.category_id::text;
  elsif p_promo.scope = 'product' then
    select coalesce(sum((line ->> 'line_total')::numeric), 0) into v_eligible
    from jsonb_array_elements(p_lines) line
    where (line ->> 'product_id') = p_promo.product_id::text;
  end if;

  if p_promo.discount_type = 'percent' then
    v_discount := round(v_eligible * p_promo.discount_value / 100, 2);
  else
    v_discount := least(p_promo.discount_value, v_eligible);
  end if;

  return greatest(0, least(v_discount, v_eligible));
end;
$$;

create or replace function public.validate_promotion(p_code text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_promo public.promotions;
  v_lines jsonb := '[]'::jsonb;
  v_subtotal numeric := 0;
  v_discount numeric := 0;
  v_item jsonb;
  v_product record;
  v_qty integer;
begin
  if p_code is null or trim(p_code) = '' then
    return jsonb_build_object('valid', false, 'message', 'Enter a promo code.');
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return jsonb_build_object('valid', false, 'message', 'Your bag is empty.');
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    begin
      v_qty := greatest(1, least(50, coalesce((v_item ->> 'quantity')::integer, 1)));
      select id, category_id, price, status into v_product
      from public.products where id = (v_item ->> 'product_id')::uuid;
    exception when others then
      return jsonb_build_object('valid', false, 'message', 'This promo code cannot be applied to the current bag.');
    end;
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

  select * into v_promo from public.promotions where code = upper(trim(p_code));
  if not found then
    return jsonb_build_object('valid', false, 'message', 'Promo code not found.');
  end if;
  if v_promo.status <> 'active' then
    return jsonb_build_object('valid', false, 'message', 'This promo code is not active.');
  end if;
  if v_promo.starts_at > now() then
    return jsonb_build_object('valid', false, 'message', 'This promo code is not active yet.');
  end if;
  if v_promo.ends_at is not null and v_promo.ends_at <= now() then
    return jsonb_build_object('valid', false, 'message', 'This promo code has expired.');
  end if;
  if v_promo.max_uses is not null and v_promo.used_count >= v_promo.max_uses then
    return jsonb_build_object('valid', false, 'message', 'This promo code has reached its usage limit.');
  end if;
  if v_subtotal < v_promo.min_order_total then
    return jsonb_build_object('valid', false, 'message', 'Your bag does not reach the minimum order for this code.');
  end if;

  v_discount := public.promotion_discount_for_items(v_promo, v_lines);
  if v_discount <= 0 then
    return jsonb_build_object('valid', false, 'message', 'This promo code does not apply to the products in your bag.');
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
set search_path = public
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
  v_address text;
  v_city_id bigint;
  v_city_name text;
  v_method text;
  v_payment_method public.payment_method;
  v_notes text;
  v_code text;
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
  v_line_total numeric;
  v_lines jsonb := '[]'::jsonb;
  v_item jsonb;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid order payload.';
  end if;

  select * into v_settings from public.store_settings where id = 1;
  if not found then
    raise exception 'Store settings are not configured.';
  end if;

  v_customer := coalesce(p_payload -> 'customer', '{}'::jsonb);
  v_delivery := coalesce(p_payload -> 'delivery', '{}'::jsonb);

  v_name := trim(coalesce(v_customer ->> 'full_name', ''));
  v_phone := regexp_replace(coalesce(v_customer ->> 'phone', ''), '\s+', '', 'g');
  v_email := nullif(lower(trim(coalesce(v_customer ->> 'email', ''))), '');
  v_address := trim(coalesce(v_customer ->> 'address', ''));
  v_method := coalesce(nullif(trim(v_delivery ->> 'method'), ''), 'home');
  v_notes := left(trim(coalesce(p_payload ->> 'notes', '')), 1000);

  if length(v_name) < 2 then
    raise exception 'Please enter your full name.';
  end if;
  if v_phone !~ '^(\+213|0)[5-7][0-9]{8}$' then
    raise exception 'Please enter a valid Algerian mobile number (0X XX XX XX XX or +213...).';
  end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Please enter a valid email address.';
  end if;
  if v_method not in ('home', 'relay') then
    raise exception 'Invalid delivery method.';
  end if;
  if v_method = 'home' and length(v_address) < 5 then
    raise exception 'Please enter your street address.';
  end if;

  select * into v_wilaya from public.wilayas
  where code = trim(coalesce(v_customer ->> 'wilaya_code', '')) and is_active;
  if not found then
    raise exception 'Please choose an active wilaya.';
  end if;

  begin
    v_city_id := (v_customer ->> 'city_id')::bigint;
  exception when others then
    raise exception 'Please choose your municipality.';
  end;
  if v_city_id is null then
    raise exception 'Please choose your municipality.';
  end if;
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

  v_payment_method := coalesce(nullif(trim(p_payload ->> 'payment_method'), ''), 'cod')::public.payment_method;
  if (v_payment_method = 'cod' and not v_settings.cod_enabled)
     or (v_payment_method = 'cib' and not v_settings.cib_enabled)
     or (v_payment_method = 'edahabia' and not v_settings.edahabia_enabled)
     or (v_payment_method = 'bank_transfer' and not v_settings.bank_transfer_enabled) then
    raise exception 'This payment method is not available.';
  end if;

  if p_payload -> 'items' is null
     or jsonb_typeof(p_payload -> 'items') <> 'array'
     or jsonb_array_length(p_payload -> 'items') = 0 then
    raise exception 'Your bag is empty.';
  end if;

  for v_row in
    select (item ->> 'product_id')::uuid as product_id,
           sum(coalesce((item ->> 'quantity')::integer, 0))::integer as quantity
    from jsonb_array_elements(p_payload -> 'items') item
    group by 1
  loop
    v_qty := v_row.quantity;
    if v_qty is null or v_qty < 1 or v_qty > 50 then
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

  v_code := nullif(upper(trim(coalesce(p_payload ->> 'promo_code', ''))), '');
  if v_code is not null then
    select * into v_promo from public.promotions where code = v_code for update;
    if not found
       or v_promo.status <> 'active'
       or v_promo.starts_at > v_now
       or (v_promo.ends_at is not null and v_promo.ends_at <= v_now)
       or (v_promo.max_uses is not null and v_promo.used_count >= v_promo.max_uses) then
      raise exception 'Invalid or expired promo code.';
    end if;
    if v_subtotal < v_promo.min_order_total then
      raise exception 'Your bag does not reach the minimum order for this promo code.';
    end if;
    v_discount := public.promotion_discount_for_items(v_promo, v_lines);
    if v_discount <= 0 then
      raise exception 'This promo code does not apply to the products in your bag.';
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
    status, payment_method, payment_status, notes, source, created_at
  ) values (
    v_order_number, v_customer_id, v_name, v_phone, v_email,
    v_wilaya.code, v_wilaya.name_fr, v_city_id, v_city_name, v_address, v_method,
    v_delivery_fee, v_subtotal, v_discount, v_total, case when v_has_promo then v_promo.code end,
    case when v_has_promo then v_promo.id end,
    'pending', v_payment_method, 'unpaid', v_notes, 'storefront', v_now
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
    'created_at', v_now
  );
end;
$$;

create or replace function public.track_order(p_order_number text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_result jsonb;
begin
  select * into v_order from public.orders
  where upper(order_number) = upper(trim(coalesce(p_order_number, '')))
    and customer_phone = regexp_replace(coalesce(p_phone, ''), '\s+', '', 'g')
  limit 1;
  if not found then
    return null;
  end if;

  select jsonb_build_object(
    'order_number', v_order.order_number,
    'status', v_order.status,
    'payment_status', v_order.payment_status,
    'payment_method', v_order.payment_method,
    'customer_name', v_order.customer_name,
    'wilaya_name', v_order.wilaya_name,
    'city_name', v_order.city_name,
    'address', v_order.address,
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
        'note', e.note,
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
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_locale text := case when p_locale in ('fr', 'en', 'ar') then p_locale else 'fr' end;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Please enter a valid email address.';
  end if;

  insert into public.newsletter_subscribers (email, locale, source, status)
  values (v_email, v_locale, left(coalesce(nullif(trim(p_source), ''), 'footer'), 40), 'subscribed')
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
set search_path = public
as $$
declare
  v_id uuid;
  v_name text := trim(coalesce(p_author_name, ''));
  v_body text := trim(coalesce(p_body, ''));
begin
  if not exists (select 1 from public.products where id = p_product_id and status = 'active') then
    raise exception 'Product not found.';
  end if;
  if length(v_name) < 2 or length(v_name) > 80 then
    raise exception 'Please enter your name.';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'Please choose a rating from 1 to 5.';
  end if;
  if length(v_body) < 5 or length(v_body) > 1500 then
    raise exception 'Please write a review between 5 and 1500 characters.';
  end if;

  insert into public.product_reviews (product_id, author_name, rating, title, body, status)
  values (p_product_id, left(v_name, 80), p_rating, left(trim(coalesce(p_title, '')), 120), v_body, 'pending')
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'status', 'pending');
end;
$$;

create or replace function public.get_bestseller_ids(p_limit integer default 8)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(id), '{}'::uuid[]) from (
    select p.id
    from public.products p
    left join (
      select oi.product_id, sum(oi.quantity) as units
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      where o.status not in ('cancelled', 'returned')
      group by oi.product_id
    ) s on s.product_id = p.id
    where p.status = 'active'
    order by coalesce(s.units, 0) desc, p.is_featured desc, p.sort_order asc
    limit greatest(1, least(coalesce(p_limit, 8), 24))
  ) ranked;
$$;

-- ---------------------------------------------------------------------------
-- Admin RPCs
-- ---------------------------------------------------------------------------
create or replace function public.admin_update_order_status(
  p_order_id uuid,
  p_status public.order_status,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_item record;
  v_allowed boolean := false;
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

  update public.orders set status = p_status, updated_at = now() where id = v_order.id;
  insert into public.order_events (order_id, status, note, created_by)
  values (v_order.id, p_status, left(trim(coalesce(p_note, '')), 500), auth.uid());

  return jsonb_build_object('id', v_order.id, 'status', p_status);
end;
$$;

create or replace function public.admin_update_payment_status(
  p_order_id uuid,
  p_payment_status public.payment_status
)
returns jsonb
language plpgsql
security definer
set search_path = public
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
  insert into public.order_events (order_id, status, note, created_by)
  values (v_order.id, null, 'Payment status changed to ' || p_payment_status, auth.uid());

  return jsonb_build_object('id', v_order.id, 'payment_status', p_payment_status);
end;
$$;

create or replace function public.admin_adjust_stock(
  p_product_id uuid,
  p_delta integer,
  p_reason public.movement_reason,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_product public.products;
  v_new_stock integer;
begin
  if not public.is_manager() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;
  if p_delta is null or p_delta = 0 then
    raise exception 'Stock adjustment must be a non-zero number.';
  end if;
  if p_reason not in ('restock', 'correction', 'damage', 'return') then
    raise exception 'Invalid stock adjustment reason.';
  end if;

  select * into v_product from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Product not found.';
  end if;

  v_new_stock := v_product.stock + p_delta;
  if v_new_stock < 0 then
    raise exception 'Stock cannot go below zero. Current stock is %.', v_product.stock;
  end if;

  update public.products set stock = v_new_stock, updated_at = now() where id = v_product.id;
  insert into public.inventory_movements (product_id, delta, reason, note, created_by)
  values (v_product.id, p_delta, p_reason, left(trim(coalesce(p_note, '')), 300), auth.uid());

  return jsonb_build_object('product_id', v_product.id, 'stock', v_new_stock);
end;
$$;

create or replace function public.admin_set_staff_role(
  p_profile_id uuid,
  p_role text,
  p_is_active boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target public.profiles;
  v_owner_count integer;
begin
  if not public.is_admin() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;
  if p_role not in ('customer', 'support', 'manager', 'admin', 'owner') then
    raise exception 'Invalid role.';
  end if;

  select * into v_target from public.profiles where id = p_profile_id for update;
  if not found then
    raise exception 'Profile not found.';
  end if;
  if v_target.id = auth.uid() and (p_role <> v_target.role or not p_is_active) then
    raise exception 'You cannot change your own role or deactivate your own account.';
  end if;
  if (v_target.role = 'owner' or p_role = 'owner') and not public.is_owner() then
    raise exception 'Only the owner can manage owner accounts.';
  end if;

  if v_target.role = 'owner' and (p_role <> 'owner' or not p_is_active) then
    select count(*) into v_owner_count from public.profiles where role = 'owner' and is_active;
    if v_owner_count <= 1 then
      raise exception 'The store must keep at least one active owner.';
    end if;
  end if;

  update public.profiles
  set role = p_role, is_active = p_is_active, updated_at = now()
  where id = p_profile_id;

  return jsonb_build_object('id', p_profile_id, 'role', p_role, 'is_active', p_is_active);
end;
$$;

create or replace function public.get_dashboard_metrics(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_days integer := greatest(7, least(coalesce(p_days, 30), 365));
  v_from date := current_date - (v_days - 1);
  v_prev_from date := v_from - v_days;
  v_until timestamp := (v_from + v_days)::timestamp;
  v_prev_until timestamp := v_from::timestamp;
  v_from_ts timestamp := v_from::timestamp;
  v_result jsonb;
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'range_days', v_days,
    'from', v_from,
    'to', current_date,
    'current', jsonb_build_object(
      'revenue', coalesce((select sum(total) from public.orders where created_at >= v_from_ts and created_at < v_until and status not in ('cancelled', 'returned')), 0),
      'orders', (select count(*) from public.orders where created_at >= v_from_ts and created_at < v_until),
      'net_orders', (select count(*) from public.orders where created_at >= v_from_ts and created_at < v_until and status not in ('cancelled', 'returned')),
      'new_customers', (select count(*) from public.customers where created_at >= v_from_ts and created_at < v_until)
    ),
    'previous', jsonb_build_object(
      'revenue', coalesce((select sum(total) from public.orders where created_at >= v_prev_from::timestamp and created_at < v_prev_until and status not in ('cancelled', 'returned')), 0),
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
$$;

-- ---------------------------------------------------------------------------
-- Reporting views (respect caller RLS)
-- ---------------------------------------------------------------------------
create view public.customer_stats with (security_invoker = true) as
select
  c.id as customer_id,
  count(o.id) filter (where o.status not in ('cancelled', 'returned'))::integer as orders_count,
  coalesce(sum(o.total) filter (where o.status not in ('cancelled', 'returned')), 0)::numeric(14, 2) as total_spent,
  max(o.created_at) as last_order_at,
  min(o.created_at) as first_order_at,
  count(o.id) filter (where o.status in ('pending', 'confirmed', 'processing', 'shipped'))::integer as open_orders
from public.customers c
left join public.orders o on o.customer_id = c.id
group by c.id;

create view public.product_sales_stats with (security_invoker = true) as
select
  p.id as product_id,
  coalesce(sum(oi.quantity) filter (where o.status not in ('cancelled', 'returned')), 0)::integer as units_sold,
  coalesce(sum(oi.line_total) filter (where o.status not in ('cancelled', 'returned')), 0)::numeric(14, 2) as revenue,
  count(distinct o.id) filter (where o.status not in ('cancelled', 'returned'))::integer as orders_count
from public.products p
left join public.order_items oi on oi.product_id = p.id
left join public.orders o on o.id = oi.order_id
group by p.id;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
grant select on public.categories, public.brands, public.products, public.product_reviews,
  public.wilayas, public.cities, public.store_settings, public.hero_slides to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant select on public.customer_stats, public.product_sales_stats to authenticated, service_role;

revoke all on function public.set_updated_at() from public;
revoke all on function public.handle_new_user() from public;
revoke all on function public.is_staff() from public;
revoke all on function public.is_manager() from public;
revoke all on function public.is_admin() from public;
revoke all on function public.is_owner() from public;
revoke all on function public.products_record_initial_stock() from public;
revoke all on function public.next_order_number() from public;
revoke all on function public.promotion_discount_for_items(public.promotions, jsonb) from public;
grant execute on function public.is_staff() to authenticated;
grant execute on function public.is_manager() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_owner() to authenticated;

revoke all on function public.validate_promotion(text, jsonb) from public;
revoke all on function public.place_order(jsonb) from public;
revoke all on function public.track_order(text, text) from public;
revoke all on function public.subscribe_newsletter(text, text, text) from public;
revoke all on function public.submit_review(uuid, text, integer, text, text) from public;
revoke all on function public.get_bestseller_ids(integer) from public;
grant execute on function public.validate_promotion(text, jsonb) to anon, authenticated;
grant execute on function public.place_order(jsonb) to anon, authenticated;
grant execute on function public.track_order(text, text) to anon, authenticated;
grant execute on function public.subscribe_newsletter(text, text, text) to anon, authenticated;
grant execute on function public.submit_review(uuid, text, integer, text, text) to anon, authenticated;
grant execute on function public.get_bestseller_ids(integer) to anon, authenticated;

revoke all on function public.admin_update_order_status(uuid, public.order_status, text) from public;
revoke all on function public.admin_update_payment_status(uuid, public.payment_status) from public;
revoke all on function public.admin_adjust_stock(uuid, integer, public.movement_reason, text) from public;
revoke all on function public.admin_set_staff_role(uuid, text, boolean) from public;
revoke all on function public.get_dashboard_metrics(integer) from public;
grant execute on function public.admin_update_order_status(uuid, public.order_status, text) to authenticated;
grant execute on function public.admin_update_payment_status(uuid, public.payment_status) to authenticated;
grant execute on function public.admin_adjust_stock(uuid, integer, public.movement_reason, text) to authenticated;
grant execute on function public.admin_set_staff_role(uuid, text, boolean) to authenticated;
grant execute on function public.get_dashboard_metrics(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.brands enable row level security;
alter table public.products enable row level security;
alter table public.product_reviews enable row level security;
alter table public.wilayas enable row level security;
alter table public.cities enable row level security;
alter table public.customers enable row level security;
alter table public.customer_interactions enable row level security;
alter table public.promotions enable row level security;
alter table public.store_settings enable row level security;
alter table public.hero_slides enable row level security;
alter table public.newsletter_subscribers enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_events enable row level security;
alter table public.inventory_movements enable row level security;

-- Profiles: own row + staff directory; changes go through admin RPCs.
create policy "profiles_select" on public.profiles
for select to authenticated using (id = auth.uid() or public.is_staff());

-- Public storefront reads
create policy "categories_public_read" on public.categories
for select to anon, authenticated using (is_active);
create policy "categories_staff_read" on public.categories
for select to authenticated using (public.is_staff());
create policy "categories_manager_insert" on public.categories
for insert to authenticated with check (public.is_manager());
create policy "categories_manager_update" on public.categories
for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy "categories_manager_delete" on public.categories
for delete to authenticated using (public.is_manager());

create policy "brands_public_read" on public.brands
for select to anon, authenticated using (is_active);
create policy "brands_staff_read" on public.brands
for select to authenticated using (public.is_staff());
create policy "brands_manager_insert" on public.brands
for insert to authenticated with check (public.is_manager());
create policy "brands_manager_update" on public.brands
for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy "brands_manager_delete" on public.brands
for delete to authenticated using (public.is_manager());

create policy "products_public_read" on public.products
for select to anon, authenticated using (status = 'active');
create policy "products_staff_read" on public.products
for select to authenticated using (public.is_staff());
create policy "products_manager_insert" on public.products
for insert to authenticated with check (public.is_manager());
create policy "products_manager_update" on public.products
for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy "products_manager_delete" on public.products
for delete to authenticated using (public.is_manager());

create policy "reviews_public_read" on public.product_reviews
for select to anon, authenticated using (status = 'approved');
create policy "reviews_staff_read" on public.product_reviews
for select to authenticated using (public.is_staff());
create policy "reviews_staff_update" on public.product_reviews
for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy "reviews_staff_delete" on public.product_reviews
for delete to authenticated using (public.is_staff());

create policy "wilayas_public_read" on public.wilayas
for select to anon, authenticated using (is_active);
create policy "wilayas_staff_read" on public.wilayas
for select to authenticated using (public.is_staff());
create policy "wilayas_manager_insert" on public.wilayas
for insert to authenticated with check (public.is_manager());
create policy "wilayas_manager_update" on public.wilayas
for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy "wilayas_manager_delete" on public.wilayas
for delete to authenticated using (public.is_manager());

create policy "cities_public_read" on public.cities
for select to anon, authenticated using (
  exists (select 1 from public.wilayas w where w.code = cities.wilaya_code and w.is_active)
);
create policy "cities_staff_read" on public.cities
for select to authenticated using (public.is_staff());
create policy "cities_manager_insert" on public.cities
for insert to authenticated with check (public.is_manager());
create policy "cities_manager_update" on public.cities
for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy "cities_manager_delete" on public.cities
for delete to authenticated using (public.is_manager());

-- CRM
create policy "customers_staff_all" on public.customers
for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy "interactions_staff_all" on public.customer_interactions
for all to authenticated using (public.is_staff()) with check (public.is_staff());

-- Promotions: staff only (storefront validates through RPC)
create policy "promotions_staff_read" on public.promotions
for select to authenticated using (public.is_staff());
create policy "promotions_manager_insert" on public.promotions
for insert to authenticated with check (public.is_manager());
create policy "promotions_manager_update" on public.promotions
for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy "promotions_manager_delete" on public.promotions
for delete to authenticated using (public.is_manager());

-- Content & settings
create policy "settings_public_read" on public.store_settings
for select to anon, authenticated using (true);
create policy "settings_manager_update" on public.store_settings
for update to authenticated using (public.is_manager()) with check (public.is_manager());

create policy "hero_public_read" on public.hero_slides
for select to anon, authenticated using (is_active);
create policy "hero_staff_read" on public.hero_slides
for select to authenticated using (public.is_staff());
create policy "hero_manager_insert" on public.hero_slides
for insert to authenticated with check (public.is_manager());
create policy "hero_manager_update" on public.hero_slides
for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy "hero_manager_delete" on public.hero_slides
for delete to authenticated using (public.is_manager());

create policy "newsletter_staff_read" on public.newsletter_subscribers
for select to authenticated using (public.is_staff());
create policy "newsletter_staff_update" on public.newsletter_subscribers
for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy "newsletter_staff_delete" on public.newsletter_subscribers
for delete to authenticated using (public.is_staff());

-- Orders & inventory: read for staff; mutations via RPCs except manager metadata edits
create policy "orders_staff_read" on public.orders
for select to authenticated using (public.is_staff());
create policy "orders_manager_update" on public.orders
for update to authenticated using (public.is_manager()) with check (public.is_manager());
create policy "order_items_staff_read" on public.order_items
for select to authenticated using (public.is_staff());
create policy "order_events_staff_read" on public.order_events
for select to authenticated using (public.is_staff());
create policy "inventory_staff_read" on public.inventory_movements
for select to authenticated using (public.is_staff());
