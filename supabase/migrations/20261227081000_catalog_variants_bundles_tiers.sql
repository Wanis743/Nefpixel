-- NEFPIXEL platform rollout (1/4): product variants, quantity-break price tiers, product bundles,
-- GTIN/MPN/barcode identifiers, and a single unified order pricing + stock engine shared by
-- storefront checkout, staff manual/POS orders, status cancellations, guest self-cancel and auto-expiry.
--
-- Idempotent. No enum alterations. Compatible with column-level grants (never uses SELECT * for public).

-- ---------------------------------------------------------------------------
-- 1. Product identifier columns & order extension columns
-- ---------------------------------------------------------------------------
alter table public.products add column if not exists gtin text;
alter table public.products add column if not exists mpn text not null default '';
alter table public.products add column if not exists barcode text not null default '';
alter table public.products add column if not exists is_bundle boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'products_gtin_format' and conrelid = 'public.products'::regclass) then
    alter table public.products add constraint products_gtin_format
      check (gtin is null or gtin = '' or gtin ~ '^[0-9]{8}$' or gtin ~ '^[0-9]{12,14}$');
  end if;
end $$;

create index if not exists products_barcode_idx on public.products (barcode) where barcode <> '';
create index if not exists products_gtin_idx on public.products (gtin) where gtin is not null and gtin <> '';

grant select (gtin, mpn, barcode, is_bundle) on public.products to anon, authenticated;

alter table public.store_settings add column if not exists timbre_enabled boolean not null default false;
alter table public.store_settings add column if not exists timbre_threshold numeric(12, 2) not null default 0 check (timbre_threshold >= 0);
alter table public.store_settings add column if not exists timbre_rate_percent numeric(6, 3) not null default 0 check (timbre_rate_percent >= 0 and timbre_rate_percent <= 10);
alter table public.store_settings add column if not exists timbre_fixed_amount numeric(12, 2) not null default 0 check (timbre_fixed_amount >= 0);
alter table public.store_settings add column if not exists timbre_max_amount numeric(12, 2) not null default 0 check (timbre_max_amount >= 0);

grant select (timbre_enabled, timbre_threshold, timbre_rate_percent, timbre_fixed_amount, timbre_max_amount)
  on public.store_settings to anon, authenticated;
grant update (timbre_enabled, timbre_threshold, timbre_rate_percent, timbre_fixed_amount, timbre_max_amount)
  on public.store_settings to authenticated;

alter table public.orders add column if not exists timbre_amount numeric(12, 2) not null default 0;
alter table public.orders add column if not exists refunded_amount numeric(12, 2) not null default 0;
alter table public.orders add column if not exists fb_tracking jsonb not null default '{}'::jsonb;
alter table public.orders add column if not exists is_pos boolean not null default false;
alter table public.orders add column if not exists pos_shift_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'orders_pos_shift_id_idx_check' and conrelid = 'public.orders'::regclass) then
    null;
  end if;
end $$;

alter table public.order_items add column if not exists variant_id uuid;
alter table public.order_items add column if not exists variant_label text not null default '';
alter table public.order_items add column if not exists stock_components jsonb not null default '[]'::jsonb;
alter table public.order_items add column if not exists restocked_qty integer not null default 0;
alter table public.order_items add column if not exists refunded_qty integer not null default 0;

alter table public.inventory_movements add column if not exists variant_id uuid;

-- ---------------------------------------------------------------------------
-- 2. Product variants, price tiers, bundle items tables + RLS + grants
-- ---------------------------------------------------------------------------
create table if not exists public.product_variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 140),
  options jsonb not null default '{}'::jsonb check (jsonb_typeof(options) = 'object'),
  sku text not null check (sku ~ '^[A-Za-z0-9._/-]{1,80}$'),
  barcode text not null default '',
  gtin text not null default '',
  price numeric(12, 2) not null check (price >= 0 and price <= 1000000000),
  compare_at_price numeric(12, 2) check (compare_at_price is null or compare_at_price >= 0),
  cost_price numeric(12, 2) not null default 0 check (cost_price >= 0),
  stock integer not null default 0 check (stock >= 0 and stock <= 1000000),
  image_url text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists product_variants_sku_lower_key on public.product_variants (lower(sku));
create index if not exists product_variants_product_idx on public.product_variants (product_id, is_active, sort_order);
create index if not exists product_variants_barcode_idx on public.product_variants (barcode) where barcode <> '';

drop trigger if exists product_variants_touch on public.product_variants;
create trigger product_variants_touch before update on public.product_variants
for each row execute function public.set_updated_at();

alter table public.product_variants enable row level security;

drop policy if exists product_variants_public_read on public.product_variants;
create policy product_variants_public_read on public.product_variants
  for select to anon
  using (
    is_active
    and exists (select 1 from public.products p where p.id = product_id and p.status = 'active')
  );

drop policy if exists product_variants_staff_read on public.product_variants;
create policy product_variants_staff_read on public.product_variants
  for select to authenticated
  using (public.is_staff());

drop policy if exists product_variants_manager_write on public.product_variants;
create policy product_variants_manager_write on public.product_variants
  for all to authenticated
  using (public.is_manager()) with check (public.is_manager());

revoke all on public.product_variants from public, anon;
grant select on public.product_variants to authenticated;
grant insert, update, delete on public.product_variants to authenticated;
-- Anonymous shoppers get display/stock fields only, never cost_price.
grant select (id, product_id, label, options, sku, barcode, gtin, price, compare_at_price, stock, image_url, sort_order, is_active)
  on public.product_variants to anon;

create table if not exists public.product_price_tiers (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products (id) on delete cascade,
  min_qty integer not null check (min_qty between 2 and 50),
  unit_price numeric(12, 2) not null check (unit_price >= 0 and unit_price <= 1000000000),
  created_at timestamptz not null default now(),
  unique (product_id, min_qty)
);

create index if not exists product_price_tiers_product_idx on public.product_price_tiers (product_id, min_qty);

alter table public.product_price_tiers enable row level security;
drop policy if exists product_price_tiers_public_read on public.product_price_tiers;
create policy product_price_tiers_public_read on public.product_price_tiers
  for select to anon
  using (exists (select 1 from public.products p where p.id = product_id and p.status = 'active'));

drop policy if exists product_price_tiers_authenticated_read on public.product_price_tiers;
create policy product_price_tiers_authenticated_read on public.product_price_tiers
  for select to authenticated
  using (exists (select 1 from public.products p where p.id = product_id and p.status = 'active') or public.is_staff());

drop policy if exists product_price_tiers_manager_write on public.product_price_tiers;
create policy product_price_tiers_manager_write on public.product_price_tiers
  for all to authenticated
  using (public.is_manager()) with check (public.is_manager());

revoke all on public.product_price_tiers from public, anon;
grant select on public.product_price_tiers to anon, authenticated;
grant insert, update, delete on public.product_price_tiers to authenticated;

create table if not exists public.product_bundle_items (
  bundle_product_id uuid not null references public.products (id) on delete cascade,
  component_product_id uuid not null references public.products (id) on delete cascade,
  quantity integer not null check (quantity between 1 and 50),
  created_at timestamptz not null default now(),
  primary key (bundle_product_id, component_product_id),
  check (bundle_product_id <> component_product_id)
);

create index if not exists product_bundle_items_component_idx on public.product_bundle_items (component_product_id);

alter table public.product_bundle_items enable row level security;
drop policy if exists product_bundle_items_public_read on public.product_bundle_items;
create policy product_bundle_items_public_read on public.product_bundle_items
  for select to anon, authenticated using (true);

drop policy if exists product_bundle_items_manager_write on public.product_bundle_items;
create policy product_bundle_items_manager_write on public.product_bundle_items
  for all to authenticated
  using (public.is_manager()) with check (public.is_manager());

revoke all on public.product_bundle_items from public, anon;
grant select on public.product_bundle_items to anon, authenticated;
grant insert, update, delete on public.product_bundle_items to authenticated;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'order_items_variant_id_fk' and conrelid = 'public.order_items'::regclass) then
    alter table public.order_items add constraint order_items_variant_id_fk
      foreign key (variant_id) references public.product_variants (id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'inventory_movements_variant_id_fk' and conrelid = 'public.inventory_movements'::regclass) then
    alter table public.inventory_movements add constraint inventory_movements_variant_id_fk
      foreign key (variant_id) references public.product_variants (id) on delete set null;
  end if;
end $$;

create index if not exists order_items_variant_idx on public.order_items (variant_id) where variant_id is not null;
create index if not exists inventory_movements_variant_idx on public.inventory_movements (variant_id) where variant_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Derived stock synchronization (variants sum -> product stock; bundle kit availability)
-- ---------------------------------------------------------------------------
create or replace function private.recompute_variant_parent_stock(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_product_id is null then return; end if;
  update public.products p
     set stock = coalesce((
       select sum(v.stock)::integer from public.product_variants v
       where v.product_id = p_product_id and v.is_active
     ), 0)
   where p.id = p_product_id
     and exists (select 1 from public.product_variants v where v.product_id = p_product_id)
     and p.stock is distinct from coalesce((
       select sum(v.stock)::integer from public.product_variants v
       where v.product_id = p_product_id and v.is_active
     ), 0);
end;
$$;

create or replace function public.product_variants_sync_parent_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'UPDATE') then
    perform private.recompute_variant_parent_stock(old.product_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform private.recompute_variant_parent_stock(new.product_id);
  end if;
  return null;
end;
$$;

drop trigger if exists product_variants_sync_parent_stock on public.product_variants;
create trigger product_variants_sync_parent_stock
after insert or update or delete on public.product_variants
for each row execute function public.product_variants_sync_parent_stock();

create or replace function private.recompute_bundle_stock(p_bundle_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_avail integer;
  v_count integer;
begin
  if p_bundle_id is null then return; end if;
  if not exists (select 1 from public.products where id = p_bundle_id and is_bundle) then
    return;
  end if;
  select count(*), coalesce(min(floor(c.stock::numeric / i.quantity))::int, 0)
    into v_count, v_avail
    from public.product_bundle_items i
    join public.products c on c.id = i.component_product_id
   where i.bundle_product_id = p_bundle_id;

  v_avail := greatest(0, least(1000000, coalesce(v_avail, 0)));
  if coalesce(v_count, 0) = 0 then v_avail := 0; end if;

  update public.products set stock = v_avail
   where id = p_bundle_id and stock is distinct from v_avail;
end;
$$;

create or replace function private.validate_bundle_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.bundle_product_id = new.component_product_id then
    raise exception 'A bundle cannot contain itself.';
  end if;
  if exists (select 1 from public.products where id = new.component_product_id and is_bundle)
     or exists (select 1 from public.product_bundle_items where bundle_product_id = new.component_product_id) then
    raise exception 'A bundle component cannot itself be a bundle (nested bundles are not supported).';
  end if;
  if exists (select 1 from public.product_bundle_items where component_product_id = new.bundle_product_id) then
    raise exception 'This bundle product is already used as a component in another bundle.';
  end if;
  return new;
end;
$$;

drop trigger if exists product_bundle_items_validate on public.product_bundle_items;
create trigger product_bundle_items_validate
before insert or update on public.product_bundle_items
for each row execute function private.validate_bundle_item();

create or replace function public.product_bundle_items_sync_stock()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'UPDATE') then
    perform private.recompute_bundle_stock(old.bundle_product_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform private.recompute_bundle_stock(new.bundle_product_id);
  end if;
  return null;
end;
$$;

drop trigger if exists product_bundle_items_sync_stock on public.product_bundle_items;
create trigger product_bundle_items_sync_stock
after insert or update or delete on public.product_bundle_items
for each row execute function public.product_bundle_items_sync_stock();

-- When a component product's stock changes, refresh any non-nested bundles using it.
create or replace function public.products_sync_bundle_dependents()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  if pg_trigger_depth() > 6 or new.stock is not distinct from old.stock then
    return null;
  end if;
  for r in
    select distinct i.bundle_product_id
      from public.product_bundle_items i
      join public.products b on b.id = i.bundle_product_id
     where i.component_product_id = new.id and b.is_bundle
  loop
    perform private.recompute_bundle_stock(r.bundle_product_id);
  end loop;
  return null;
end;
$$;

drop trigger if exists products_sync_bundle_dependents on public.products;
create trigger products_sync_bundle_dependents
after update of stock on public.products
for each row execute function public.products_sync_bundle_dependents();

-- ---------------------------------------------------------------------------
-- 4. Shared pricing helpers: quantity tiers, stamp duty (timbre fiscal), line builder
-- ---------------------------------------------------------------------------
create or replace function private.tier_unit_price(
  p_product_id uuid,
  p_base_price numeric,
  p_variant_price numeric,
  p_qty integer
)
returns numeric
language sql
stable
set search_path = ''
as $$
  select case
    when t.id is null then round(coalesce(p_variant_price, p_base_price), 2)
    when p_variant_price is not null and p_base_price > 0 then
      round(p_variant_price * (t.unit_price / p_base_price), 2)
    else round(t.unit_price, 2)
  end
  from (select 1) one
  left join lateral (
    select pt.id, pt.unit_price
      from public.product_price_tiers pt
     where pt.product_id = p_product_id and pt.min_qty <= greatest(1, coalesce(p_qty, 1))
     order by pt.min_qty desc
     limit 1
  ) t on true
  limit 1;
$$;

create or replace function private.timbre_for(p_payment_method text, p_amount_ttc numeric)
returns numeric
language plpgsql
stable
set search_path = ''
as $$
declare
  v_s public.store_settings;
  v_raw numeric := 0;
begin
  select * into v_s from public.store_settings where id = 1;
  if not found or not v_s.timbre_enabled then return 0; end if;
  if lower(coalesce(p_payment_method, '')) <> 'cod' then return 0; end if;
  if coalesce(p_amount_ttc, 0) <= 0 then return 0; end if;
  if v_s.timbre_threshold > 0 and p_amount_ttc < v_s.timbre_threshold then return 0; end if;

  if v_s.timbre_rate_percent > 0 then
    v_raw := p_amount_ttc * v_s.timbre_rate_percent / 100.0;
  else
    v_raw := v_s.timbre_fixed_amount;
  end if;
  if v_s.timbre_max_amount > 0 then
    v_raw := least(v_raw, v_s.timbre_max_amount);
  end if;
  return greatest(0, floor(v_raw + 0.5));
end;
$$;

-- Resolves and validates order items with variants, bundles and quantity-break pricing.
-- Locks product/variant rows (when p_lock_rows) and never trusts client prices.
create or replace function private.prepare_order_lines(
  p_items jsonb,
  p_is_staff boolean default false,
  p_lock_rows boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_qty integer;
  v_row record;
  v_pid uuid;
  v_vid uuid;
  v_p record;
  v_var record;
  v_unit numeric;
  v_line_total numeric;
  v_is_preorder boolean := false;
  v_is_bundle boolean := false;
  v_avail int;
  v_comp_count int := 0;
  v_comp jsonb;
  v_unit_cost numeric;
  v_lines jsonb := '[]'::jsonb;
  v_total_units int := 0;
  v_has_any_variant boolean;
  v_var_stock int;
  v_max_qty constant int := 50;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 60 then
    raise exception 'Invalid order items.';
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' or not private.is_uuid(v_item ->> 'product_id') then
      raise exception 'A product in your bag is no longer available.';
    end if;
    if exists (
      select 1 from jsonb_object_keys(v_item) k
      where k not in ('product_id', 'variant_id', 'quantity', 'unit_price_override')
    ) then
      raise exception 'Invalid order request.';
    end if;
    if not p_is_staff and (v_item ? 'unit_price_override') then
      raise exception 'Invalid order request.';
    end if;
    begin
      v_qty := (v_item ->> 'quantity')::integer;
    exception when others then
      raise exception 'Invalid quantity in bag.';
    end;
    if v_qty is null or v_qty < 1 or v_qty > v_max_qty then
      raise exception 'Invalid quantity in bag.';
    end if;
    if nullif(btrim(coalesce(v_item ->> 'variant_id', '')), '') is not null
       and not private.is_uuid(v_item ->> 'variant_id') then
      raise exception 'Invalid variant selection.';
    end if;
  end loop;

  for v_row in
    select lower(e.value ->> 'product_id')::uuid as pid,
           case when nullif(btrim(coalesce(e.value ->> 'variant_id', '')), '') is null
                then null else lower(e.value ->> 'variant_id')::uuid end as vid,
           sum((e.value ->> 'quantity')::int)::int as qty
      from jsonb_array_elements(p_items) e
     group by 1, 2
     order by 1, 2 nulls first
  loop
    if v_row.qty < 1 or v_row.qty > v_max_qty then
      raise exception 'Quantity per line cannot exceed 50.';
    end if;
    v_total_units := v_total_units + v_row.qty;
    if v_total_units > (case when p_is_staff then 500 else 50 end) then
      raise exception 'Order contains too many units.';
    end if;
    v_pid := v_row.pid;
    v_vid := v_row.vid;

    if p_is_staff then
      select p.*, b.name as brand_name into v_p
        from public.products p
        left join public.brands b on b.id = p.brand_id
       where p.id = v_pid;
    else
      select p.*, b.name as brand_name into v_p
        from public.products p
        join public.brands b on b.id = p.brand_id and b.is_active
        join public.categories c on c.id = p.category_id and c.is_active
       where p.id = v_pid;
    end if;

    if v_p.id is null or v_p.status <> 'active' then
      raise exception 'A product in your bag is no longer available.';
    end if;

    v_is_bundle := coalesce(v_p.is_bundle, false) or exists (
      select 1 from public.product_bundle_items bi where bi.bundle_product_id = v_pid
    );

    if v_is_bundle and v_vid is not null then
      raise exception 'Bundles do not take variant options.';
    end if;

    if v_is_bundle then
      select coalesce(min(floor(c.stock::numeric / bi.quantity))::int, 0), count(*)::int
        into v_avail, v_comp_count
        from public.product_bundle_items bi
        join public.products c on c.id = bi.component_product_id
       where bi.bundle_product_id = v_pid;
      if v_comp_count = 0 or coalesce(v_p.status::text, '') <> 'active' then
        raise exception 'Bundle % is no longer available.', v_p.name;
      end if;
      v_avail := greatest(0, coalesce(v_avail, 0));
      if v_avail < v_row.qty and not v_p.preorder_enabled then
        raise exception 'Only % kit(s) of % are available.', v_avail, v_p.name;
      end if;
      v_is_preorder := (v_avail < v_row.qty);
      v_unit := private.tier_unit_price(v_pid, v_p.price, null, v_row.qty);
      -- Optional staff unit price override per line.
      if p_is_staff then
        select min(coalesce(nullif(x.value ->> 'unit_price_override', '')::numeric, v_unit))
          into v_unit
          from jsonb_array_elements(p_items) x
         where lower(x.value ->> 'product_id') = lower(v_pid::text)
           and coalesce(x.value ->> 'variant_id', '') = '';
      end if;
      v_unit := round(greatest(0, least(100000000, v_unit)), 2);

      select jsonb_agg(jsonb_build_object(
        'product_id', c.id,
        'quantity', bi.quantity * v_row.qty,
        'unit_cost', coalesce(c.cost_price, 0)
      ) order by c.id) into v_comp
        from public.product_bundle_items bi
        join public.products c on c.id = bi.component_product_id
       where bi.bundle_product_id = v_pid;

      select coalesce(sum(bi.quantity * coalesce(c.cost_price, 0)), 0) into v_unit_cost
        from public.product_bundle_items bi
        join public.products c on c.id = bi.component_product_id
       where bi.bundle_product_id = v_pid;

      v_line_total := round(v_unit * v_row.qty, 2);
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'product_id', v_pid,
        'variant_id', null,
        'variant_label', '',
        'stock_components', v_comp,
        'unit_cost', round(v_unit_cost, 2),
        'category_id', v_p.category_id,
        'product_name', v_p.name,
        'product_sku', v_p.sku,
        'product_brand', coalesce(v_p.brand_name, ''),
        'image_url', v_p.image_url,
        'unit_price', v_unit,
        'quantity', v_row.qty,
        'line_total', v_line_total,
        'specs', coalesce(to_jsonb(v_p.specs), '[]'::jsonb),
        'is_preorder', v_is_preorder,
        'preorder_eta_days', case when v_is_preorder then v_p.preorder_eta_days else null end
      ));
      continue;
    end if;

    select exists (select 1 from public.product_variants pv where pv.product_id = v_pid) into v_has_any_variant;
    if v_has_any_variant and v_vid is null then
      raise exception 'Please choose an option for %.', v_p.name;
    end if;

    if v_vid is not null then
      if p_lock_rows then
        select * into v_var from public.product_variants where id = v_vid and product_id = v_pid for update;
      else
        select * into v_var from public.product_variants where id = v_vid and product_id = v_pid;
      end if;
      if not found or not v_var.is_active then
        raise exception 'Selected option is no longer available for %.', v_p.name;
      end if;
      v_var_stock := v_var.stock;
      if v_var_stock < v_row.qty and not v_p.preorder_enabled then
        raise exception 'Only % unit(s) of option % are available.', v_var_stock, v_var.label;
      end if;
      v_is_preorder := (v_var_stock < v_row.qty);
      v_unit := private.tier_unit_price(v_pid, v_p.price, v_var.price, v_row.qty);
      if p_is_staff then
        select min(coalesce(nullif(x.value ->> 'unit_price_override', '')::numeric, v_unit))
          into v_unit
          from jsonb_array_elements(p_items) x
         where lower(x.value ->> 'product_id') = lower(v_pid::text)
           and lower(coalesce(x.value ->> 'variant_id', '')) = lower(v_vid::text);
      end if;
      v_unit := round(greatest(0, least(100000000, v_unit)), 2);
      v_unit_cost := case when coalesce(v_var.cost_price, 0) > 0 then v_var.cost_price else coalesce(v_p.cost_price, 0) end;
      v_line_total := round(v_unit * v_row.qty, 2);
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'product_id', v_pid,
        'variant_id', v_var.id,
        'variant_label', v_var.label,
        'stock_components', '[]'::jsonb,
        'unit_cost', round(v_unit_cost, 2),
        'category_id', v_p.category_id,
        'product_name', v_p.name,
        'product_sku', v_var.sku,
        'product_brand', coalesce(v_p.brand_name, ''),
        'image_url', coalesce(v_var.image_url, v_p.image_url),
        'unit_price', v_unit,
        'quantity', v_row.qty,
        'line_total', v_line_total,
        'specs', coalesce(to_jsonb(v_p.specs), '[]'::jsonb),
        'is_preorder', v_is_preorder,
        'preorder_eta_days', case when v_is_preorder then v_p.preorder_eta_days else null end
      ));
    else
      if v_p.stock < v_row.qty and not v_p.preorder_enabled then
        raise exception 'Only % unit(s) of % are available.', v_p.stock, v_p.name;
      end if;
      v_is_preorder := (v_p.stock < v_row.qty);
      v_unit := private.tier_unit_price(v_pid, v_p.price, null, v_row.qty);
      if p_is_staff then
        select min(coalesce(nullif(x.value ->> 'unit_price_override', '')::numeric, v_unit))
          into v_unit
          from jsonb_array_elements(p_items) x
         where lower(x.value ->> 'product_id') = lower(v_pid::text)
           and coalesce(x.value ->> 'variant_id', '') = '';
      end if;
      v_unit := round(greatest(0, least(100000000, v_unit)), 2);
      v_unit_cost := coalesce(v_p.cost_price, 0);
      v_line_total := round(v_unit * v_row.qty, 2);
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'product_id', v_pid,
        'variant_id', null,
        'variant_label', '',
        'stock_components', '[]'::jsonb,
        'unit_cost', round(v_unit_cost, 2),
        'category_id', v_p.category_id,
        'product_name', v_p.name,
        'product_sku', v_p.sku,
        'product_brand', coalesce(v_p.brand_name, ''),
        'image_url', v_p.image_url,
        'unit_price', v_unit,
        'quantity', v_row.qty,
        'line_total', v_line_total,
        'specs', coalesce(to_jsonb(v_p.specs), '[]'::jsonb),
        'is_preorder', v_is_preorder,
        'preorder_eta_days', case when v_is_preorder then v_p.preorder_eta_days else null end
      ));
    end if;
  end loop;

  return v_lines;
end;
$$;

-- Applies stock delta (-1 deduct / +1 restore) for one line's snapshot and writes the ledger.
create or replace function private.apply_line_stock(
  p_line jsonb,
  p_direction integer,
  p_reason public.movement_reason,
  p_note text,
  p_order_id uuid,
  p_actor uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sc record;
  v_pid uuid;
  v_vid uuid;
  v_units int;
  v_delta int;
  v_note text;
begin
  if p_direction not in (-1, 1) then raise exception 'Invalid stock direction.'; end if;
  v_pid := (p_line ->> 'product_id')::uuid;
  v_vid := case when nullif(coalesce(p_line ->> 'variant_id', ''), '') is null then null else (p_line ->> 'variant_id')::uuid end;
  v_note := left(coalesce(p_note, ''), 200);

  if jsonb_typeof(p_line -> 'stock_components') = 'array' and jsonb_array_length(p_line -> 'stock_components') > 0 then
    for v_sc in
      select lower(value ->> 'product_id')::uuid as cid, (value ->> 'quantity')::int as qty
        from jsonb_array_elements(p_line -> 'stock_components')
       order by 1
    loop
      v_units := v_sc.qty;
      if v_units is null or v_units < 1 then continue; end if;
      v_delta := p_direction * v_units;
      if p_direction = -1 then
        update public.products set stock = stock - v_units where id = v_sc.cid and stock >= v_units;
        if not found then
          raise exception 'Insufficient component stock for bundle item %.', v_sc.cid;
        end if;
      else
        update public.products set stock = stock + v_units where id = v_sc.cid;
      end if;
      insert into public.inventory_movements (product_id, delta, reason, note, order_id, created_by)
      values (v_sc.cid, v_delta, p_reason, left(v_note || ' [bundle]', 200), p_order_id, p_actor);
    end loop;
  elsif v_vid is not null then
    v_units := greatest(1, (p_line ->> 'quantity')::int);
    v_delta := p_direction * v_units;
    if p_direction = -1 then
      update public.product_variants set stock = stock - v_units where id = v_vid and stock >= v_units;
      if not found then
        raise exception 'Insufficient variant stock for item %.', v_pid;
      end if;
    else
      update public.product_variants set stock = stock + v_units where id = v_vid;
    end if;
    insert into public.inventory_movements (product_id, variant_id, delta, reason, note, order_id, created_by)
    values (v_pid, v_vid, v_delta, p_reason, v_note, p_order_id, p_actor);
  else
    v_units := greatest(1, (p_line ->> 'quantity')::int);
    v_delta := p_direction * v_units;
    if p_direction = -1 then
      update public.products set stock = stock - v_units where id = v_pid and stock >= v_units;
      if not found then
        raise exception 'Insufficient stock for item %.', v_pid;
      end if;
    else
      update public.products set stock = stock + v_units where id = v_pid;
    end if;
    insert into public.inventory_movements (product_id, delta, reason, note, order_id, created_by)
    values (v_pid, v_delta, p_reason, v_note, p_order_id, p_actor);
  end if;
end;
$$;

-- Restores only units not yet restored (restocked_qty), making every cancel/return path idempotent.
create or replace function private.restore_order_stock(
  p_order_id uuid,
  p_reason public.movement_reason,
  p_note text,
  p_actor uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item record;
  v_remaining int;
begin
  for v_item in
    select id, product_id, variant_id, quantity, stock_components, coalesce(is_preorder, false) as is_preorder,
           greatest(0, quantity - coalesce(restocked_qty, 0)) as remaining
      from public.order_items
     where order_id = p_order_id and product_id is not null
     order by id
     for update
  loop
    v_remaining := v_item.remaining;
    if v_item.is_preorder or v_remaining <= 0 then
      continue;
    end if;
    perform private.apply_line_stock(
      jsonb_build_object(
        'product_id', v_item.product_id,
        'variant_id', v_item.variant_id,
        'quantity', v_remaining,
        -- Scale bundle component totals down to remaining units when partially restored before.
        'stock_components', case
          when jsonb_typeof(v_item.stock_components) = 'array' and jsonb_array_length(v_item.stock_components) > 0
            and v_item.quantity > 0
          then (
            select coalesce(jsonb_agg(jsonb_build_object(
              'product_id', c.value -> 'product_id',
              'quantity', greatest(1, floor((c.value ->> 'quantity')::numeric * v_remaining / v_item.quantity))::int
            )), '[]'::jsonb)
            from jsonb_array_elements(v_item.stock_components) c
          )
          else '[]'::jsonb end
      ),
      1,
      p_reason,
      p_note,
      p_order_id,
      p_actor
    );
    update public.order_items set restocked_qty = least(quantity, coalesce(restocked_qty, 0) + v_remaining) where id = v_item.id;
  end loop;
end;
$$;

revoke all on function private.tier_unit_price(uuid, numeric, numeric, integer) from public, anon, authenticated;
revoke all on function private.timbre_for(text, numeric) from public, anon, authenticated;
revoke all on function private.prepare_order_lines(jsonb, boolean, boolean) from public, anon, authenticated;
revoke all on function private.apply_line_stock(jsonb, integer, public.movement_reason, text, uuid, uuid) from public, anon, authenticated;
revoke all on function private.restore_order_stock(uuid, public.movement_reason, text, uuid) from public, anon, authenticated;
revoke all on function private.recompute_variant_parent_stock(uuid) from public, anon, authenticated;
revoke all on function private.recompute_bundle_stock(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Insert order lines helper (shared between storefront & staff orders)
-- ---------------------------------------------------------------------------
create or replace function private.insert_prepared_order_lines(
  p_order_id uuid,
  p_order_number text,
  p_lines jsonb,
  p_note_prefix text,
  p_actor uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
begin
  for v_item in select value from jsonb_array_elements(p_lines) loop
    insert into public.order_items (
      order_id, product_id, variant_id, variant_label, stock_components, unit_cost,
      product_name, product_sku, product_brand, image_url,
      unit_price, quantity, line_total, specs, is_preorder, preorder_eta_days, restocked_qty
    ) values (
      p_order_id,
      (v_item ->> 'product_id')::uuid,
      case when nullif(coalesce(v_item ->> 'variant_id', ''), '') is null then null else (v_item ->> 'variant_id')::uuid end,
      coalesce(v_item ->> 'variant_label', ''),
      coalesce(v_item -> 'stock_components', '[]'::jsonb),
      greatest(0, coalesce((v_item ->> 'unit_cost')::numeric, 0)),
      v_item ->> 'product_name',
      v_item ->> 'product_sku',
      coalesce(v_item ->> 'product_brand', ''),
      v_item ->> 'image_url',
      (v_item ->> 'unit_price')::numeric,
      (v_item ->> 'quantity')::integer,
      (v_item ->> 'line_total')::numeric,
      coalesce(v_item -> 'specs', '[]'::jsonb),
      coalesce((v_item ->> 'is_preorder')::boolean, false),
      case when coalesce((v_item ->> 'is_preorder')::boolean, false) then (v_item ->> 'preorder_eta_days')::integer else null end,
      0
    );

    if not coalesce((v_item ->> 'is_preorder')::boolean, false) then
      perform private.apply_line_stock(
        v_item,
        -1,
        'sale'::public.movement_reason,
        p_note_prefix || ' ' || p_order_number,
        p_order_id,
        p_actor
      );
    end if;
  end loop;
end;
$$;

revoke all on function private.insert_prepared_order_lines(uuid, text, jsonb, text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Public place_order / admin_create_order / validate_promotion / stock-restore paths
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.place_order(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_timbre numeric := 0;
  v_total numeric := 0;
  v_customer_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_now timestamptz := now();
  v_total_units integer := 0;
  v_lines jsonb := '[]'::jsonb;
  v_fbp text := '';
  v_fbc text := '';
begin
  perform private.enforce_client_rate_limit('order_ip', 20, 60);

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload) > 20000 then
    raise exception 'Invalid order request.';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_payload) k
    where k not in ('customer', 'delivery', 'items', 'promo_code', 'payment_method', 'notes', 'idempotency_key', 'fbp', 'fbc')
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

  v_fbp := btrim(coalesce(p_payload ->> 'fbp', ''));
  v_fbc := btrim(coalesce(p_payload ->> 'fbc', ''));
  if v_fbp !~ '^[A-Za-z0-9_.-]{0,120}$' or v_fbc !~ '^[A-Za-z0-9_.-]{0,120}$' then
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
  if v_method not in ('home', 'relay', 'pickup') then
    raise exception 'Invalid delivery method.';
  end if;
  if v_method = 'home' and (length(v_address_raw) > 300 or length(v_address) < 5) then
    raise exception 'Please enter your street address.';
  end if;
  if v_method = 'relay' and length(v_address_raw) > 300 then
    raise exception 'Invalid order request.';
  end if;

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
        'timbre_amount', coalesce(v_existing.timbre_amount, 0),
        'total', v_existing.total,
        'status', v_existing.status,
        'payment_method', v_existing.payment_method,
        'payment_status', v_existing.payment_status,
        'created_at', v_existing.created_at,
        'capi_event_id', md5('purchase:' || v_existing.order_number),
        'replayed', true
      );
    end if;
  end if;

  perform private.enforce_rate_limit('order_phone', md5(private.request_ip() || ':' || v_phone), 3, 600);

  select * into v_wilaya from public.wilayas
  where code = private.clean_text(v_customer ->> 'wilaya_code', 2) and is_active;
  if not found then
    raise exception 'Please choose an active wilaya.';
  end if;

  if v_method = 'pickup' and coalesce(v_customer ->> 'city_id', '') !~ '^[0-9]{1,12}$' then
    select id, name_fr into v_city_id, v_city_name from public.cities where wilaya_code = v_wilaya.code order by name_fr asc limit 1;
  else
    if coalesce(v_customer ->> 'city_id', '') !~ '^[0-9]{1,12}$' then
      raise exception 'Please choose your municipality.';
    end if;
    v_city_id := (v_customer ->> 'city_id')::bigint;
    select name_fr into v_city_name from public.cities
    where id = v_city_id and wilaya_code = v_wilaya.code;
    if not found then
      raise exception 'The selected municipality does not belong to this wilaya.';
    end if;
  end if;

  if v_method = 'pickup' then
    if not v_settings.pickup_enabled then
      raise exception 'In-store pickup is not available right now.';
    end if;
    v_delivery_fee := 0;
    v_address := 'Retrait en magasin — ' || v_settings.store_name;
  elsif v_method = 'relay' then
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

  v_lines := private.prepare_order_lines(p_payload -> 'items', false, true);
  select coalesce(sum((l.value ->> 'line_total')::numeric), 0),
         coalesce(sum((l.value ->> 'quantity')::int), 0)
    into v_subtotal, v_total_units
    from jsonb_array_elements(v_lines) l;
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
    if v_promo.first_order_only and exists (
      select 1 from public.orders o
      where private.normalize_phone(o.customer_phone) = v_phone and o.status <> 'cancelled'
    ) then
      raise exception 'This promo code is only valid for a first order.';
    end if;
    if v_promo.max_uses_per_customer is not null and (
      select count(*) from public.orders o
      where o.promotion_id = v_promo.id
        and private.normalize_phone(o.customer_phone) = v_phone
        and o.status <> 'cancelled'
    ) >= v_promo.max_uses_per_customer then
      raise exception 'You have already used this promo code the maximum number of times.';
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

  v_timbre := private.timbre_for(v_payment_method::text, greatest(0, v_subtotal - v_discount) + v_delivery_fee);
  v_total := round(greatest(0, v_subtotal - v_discount + v_delivery_fee) + v_timbre, 2);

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
    delivery_fee, subtotal, discount_total, timbre_amount, total, promo_code, promotion_id,
    status, payment_method, payment_status, notes, source, created_at, idempotency_key, fb_tracking
  ) values (
    v_order_number, v_customer_id, v_name, v_phone, v_email,
    v_wilaya.code, v_wilaya.name_fr, v_city_id, v_city_name, v_address, v_method,
    v_delivery_fee, v_subtotal, v_discount, v_timbre, v_total, case when v_has_promo then v_promo.code end,
    case when v_has_promo then v_promo.id end,
    'pending', v_payment_method, 'unpaid', v_notes, 'storefront', v_now, v_idem,
    case when v_fbp <> '' or v_fbc <> '' then jsonb_strip_nulls(jsonb_build_object(
      'fbp', nullif(v_fbp, ''), 'fbc', nullif(v_fbc, '')
    )) else '{}'::jsonb end
  ) returning id into v_order_id;

  perform private.insert_prepared_order_lines(v_order_id, v_order_number, v_lines, 'Storefront order', null);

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
    'timbre_amount', v_timbre,
    'total', v_total,
    'status', 'pending',
    'payment_method', v_payment_method,
    'payment_status', 'unpaid',
    'created_at', v_now,
    'capi_event_id', md5('purchase:' || v_order_number),
    'replayed', false
  );
end;
$function$;

revoke all on function public.place_order(jsonb) from public, authenticated;
grant execute on function public.place_order(jsonb) to anon, service_role;

CREATE OR REPLACE FUNCTION public.admin_create_order(p_order jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_source text := lower(coalesce(nullif(private.clean_text(p_order ->> 'source', 20), ''), 'phone'));
  v_status text := lower(coalesce(nullif(private.clean_text(p_order ->> 'status', 20), ''), 'confirmed'));
  v_payment_raw text;
  v_payment_method public.payment_method;
  v_payment_status public.payment_status;
  v_notes text;
  v_city_id bigint;
  v_city_name text;
  v_delivery_fee numeric;
  v_subtotal numeric := 0;
  v_discount numeric := 0;
  v_timbre numeric := 0;
  v_total numeric;
  v_customer_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_fee_override numeric;
  v_discount_override numeric;
  v_lines jsonb;
  v_is_pos boolean := false;
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  if p_order is null or jsonb_typeof(p_order) <> 'object' or pg_column_size(p_order) > 60000 then
    raise exception 'Invalid order request.';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_order) k
    where k not in ('customer', 'delivery', 'items', 'payment_method', 'payment_status', 'source', 'status', 'notes', 'delivery_fee_override', 'discount_override', 'is_pos', 'pos_shift_id')
  ) then
    raise exception 'Invalid order request.';
  end if;

  select * into v_settings from public.store_settings where id = 1;
  if not found then raise exception 'Store settings missing.'; end if;

  v_cust := p_order -> 'customer';
  v_del := p_order -> 'delivery';
  if v_cust is null or jsonb_typeof(v_cust) <> 'object' then raise exception 'Customer is required.'; end if;

  v_is_pos := coalesce((p_order ->> 'is_pos')::boolean, false);
  v_name := private.clean_text(v_cust ->> 'full_name', 120);
  if v_is_pos and v_name = '' then v_name := 'Client comptoir'; end if;
  v_phone := private.normalize_phone(v_cust ->> 'phone');
  if v_is_pos and v_phone = '' then v_phone := '0700000000'; end if;
  v_email := nullif(lower(private.clean_text(v_cust ->> 'email', 254)), '');
  v_address := private.clean_text(v_cust ->> 'address', 300);
  v_notes := private.clean_text(p_order ->> 'notes', 500);
  v_method := coalesce(nullif(private.clean_text(v_del ->> 'method', 10), ''), case when v_is_pos then 'pickup' else 'home' end);

  if v_source not in ('phone', 'walk-in', 'pos') then raise exception 'Invalid order source.'; end if;
  if v_status not in ('pending', 'confirmed', 'processing', 'delivered') then raise exception 'Invalid initial order status.'; end if;
  if length(v_name) < 2 then raise exception 'Please enter the customer full name.'; end if;
  if v_phone !~ '^0[5-7][0-9]{8}$' then raise exception 'Please enter a valid Algerian mobile number.'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Invalid customer email.'; end if;
  if v_method not in ('home', 'relay', 'pickup') then raise exception 'Invalid delivery method.'; end if;
  if v_method = 'pickup' and not v_settings.pickup_enabled and not v_is_pos then raise exception 'In-store pickup is not available right now.'; end if;
  if v_method = 'home' and length(v_address) < 5 then
    v_address := 'Commande ' || v_source;
  end if;

  select * into v_wilaya from public.wilayas
   where code = private.clean_text(coalesce(nullif(v_cust ->> 'wilaya_code', ''), '16'), 2) and is_active;
  if not found then
    select * into v_wilaya from public.wilayas where is_active order by sort_order asc limit 1;
  end if;
  if not found then raise exception 'Please choose an active wilaya.'; end if;

  if v_method = 'pickup' then
    v_delivery_fee := 0;
    v_address := 'Retrait en magasin — ' || v_settings.store_name;
  elsif v_method = 'relay' then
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

  v_lines := private.prepare_order_lines(p_order -> 'items', true, true);
  select coalesce(sum((l.value ->> 'line_total')::numeric), 0) into v_subtotal from jsonb_array_elements(v_lines) l;
  v_subtotal := round(v_subtotal, 2);

  v_discount := 0;
  if p_order ? 'discount_override' and jsonb_typeof(p_order -> 'discount_override') <> 'null' then
    v_discount_override := (p_order ->> 'discount_override')::numeric;
    if v_discount_override < 0 or v_discount_override > v_subtotal then raise exception 'Invalid discount amount.'; end if;
    v_discount := round(v_discount_override, 2);
  end if;

  if v_method <> 'pickup' and v_delivery_fee = v_wilaya.home_fee and v_settings.free_shipping_threshold > 0 and v_subtotal >= v_settings.free_shipping_threshold and not (p_order ? 'delivery_fee_override') then
    v_delivery_fee := 0;
  end if;
  v_timbre := private.timbre_for(v_payment_method::text, greatest(0, v_subtotal - v_discount) + v_delivery_fee);
  v_total := round(greatest(0, v_subtotal - v_discount + v_delivery_fee) + v_timbre, 2);

  insert into public.customers (full_name, phone, email, wilaya_code, city_id, city_name, address, status)
  values (case when v_phone = '0700000000' then 'Client comptoir' else v_name end, v_phone, v_email, v_wilaya.code, v_city_id, v_city_name, nullif(v_address, ''), 'active')
  on conflict (phone) do update set
    full_name = case when public.customers.phone = '0700000000' then 'Client comptoir' else excluded.full_name end,
    email = coalesce(excluded.email, public.customers.email),
    wilaya_code = case when public.customers.phone = '0700000000' then public.customers.wilaya_code else excluded.wilaya_code end,
    city_id = case when public.customers.phone = '0700000000' then public.customers.city_id else excluded.city_id end,
    city_name = case when public.customers.phone = '0700000000' then public.customers.city_name else excluded.city_name end,
    address = case when public.customers.phone = '0700000000' then public.customers.address else coalesce(excluded.address, public.customers.address) end,
    updated_at = now()
  returning id into v_customer_id;

  v_order_number := public.next_order_number();

  insert into public.orders (
    order_number, customer_id, customer_name, customer_phone, customer_email,
    wilaya_code, wilaya_name, city_id, city_name, address, delivery_method,
    delivery_fee, subtotal, discount_total, timbre_amount, total, status, payment_method, payment_status,
    notes, source, shipped_at, delivered_at, is_pos, pos_shift_id
  ) values (
    v_order_number, v_customer_id, v_name, v_phone, v_email,
    v_wilaya.code, v_wilaya.name_fr, v_city_id, v_city_name, v_address, v_method,
    v_delivery_fee, v_subtotal, v_discount, v_timbre, v_total, v_status::public.order_status, v_payment_method, v_payment_status,
    v_notes, case when v_is_pos then 'admin' else 'admin' end,
    case when v_status = 'delivered' then now() else null end,
    case when v_status = 'delivered' then now() else null end,
    v_is_pos,
    case when v_is_pos and private.is_uuid(coalesce(p_order ->> 'pos_shift_id', '')) then (p_order ->> 'pos_shift_id')::uuid else null end
  ) returning id into v_order_id;

  perform private.insert_prepared_order_lines(v_order_id, v_order_number, v_lines, 'Manual order', auth.uid());

  insert into public.order_events (order_id, status, note, customer_note, created_by)
  values (
    v_order_id, v_status::public.order_status,
    case when v_is_pos then 'Counter POS sale' else 'Order created manually by staff (' || v_source || ')' end,
    case when v_payment_status = 'paid' then 'Payment received. Thank you.' else 'Your order has been recorded by our team.' end,
    auth.uid()
  );

  return jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'customer_id', v_customer_id,
    'subtotal', v_subtotal,
    'discount_total', v_discount,
    'delivery_fee', v_delivery_fee,
    'timbre_amount', v_timbre,
    'total', v_total,
    'status', v_status,
    'payment_method', v_payment_method,
    'payment_status', v_payment_status,
    'source', 'admin',
    'channel', v_source,
    'created_at', now()
  );
end;
$function$;

revoke all on function public.admin_create_order(jsonb) from public, anon;
grant execute on function public.admin_create_order(jsonb) to authenticated, service_role;

-- Promo validation preview now prices variants and tiers identically to place_order.
CREATE OR REPLACE FUNCTION public.validate_promotion(p_code text, p_items jsonb, p_phone text default null::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_promo public.promotions;
  v_lines jsonb := '[]'::jsonb;
  v_subtotal numeric := 0;
  v_discount numeric := 0;
  v_phone text := case when coalesce(btrim(p_phone), '') = '' then null else private.normalize_phone(p_phone) end;
  v_code text := upper(private.clean_text(p_code, 24));
  v_invalid constant text := 'This promo code is invalid or not applicable.';
begin
  perform private.enforce_client_rate_limit('promo_validate', 20, 60);

  if v_code = '' or v_code !~ '^[A-Z0-9_-]{3,24}$' then
    return jsonb_build_object('valid', false, 'message', 'Enter a valid promo code.');
  end if;

  begin
    v_lines := private.prepare_order_lines(p_items, false, false);
  exception when others then
    return jsonb_build_object('valid', false, 'message', v_invalid);
  end;

  select coalesce(sum((l.value ->> 'line_total')::numeric), 0) into v_subtotal from jsonb_array_elements(v_lines) l;
  v_subtotal := round(v_subtotal, 2);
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
    return jsonb_build_object('valid', false, 'message', 'Minimum order for this code is ' || trim(to_char(v_promo.min_order_total, 'FM999999990')) || ' DZD.');
  end if;
  if v_phone is not null then
    if v_promo.first_order_only and exists (
      select 1 from public.orders o where private.normalize_phone(o.customer_phone) = v_phone and o.status <> 'cancelled'
    ) then
      return jsonb_build_object('valid', false, 'message', 'This code is only valid on a first order.');
    end if;
    if v_promo.max_uses_per_customer is not null and (
      select count(*) from public.orders o
       where o.promotion_id = v_promo.id and private.normalize_phone(o.customer_phone) = v_phone and o.status <> 'cancelled'
    ) >= v_promo.max_uses_per_customer then
      return jsonb_build_object('valid', false, 'message', 'You have already used this code.');
    end if;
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
    'subtotal', v_subtotal,
    'message', 'Promo code applied.'
  );
end;
$function$;

revoke all on function public.validate_promotion(text, jsonb, text) from public, authenticated;
grant execute on function public.validate_promotion(text, jsonb, text) to anon, service_role;

-- Status updates restore only non-restocked units and cover variants + bundle components.
CREATE OR REPLACE FUNCTION public.admin_update_order_status(p_order_id uuid, p_status order_status, p_note text DEFAULT ''::text, p_customer_note text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.orders;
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
    perform private.restore_order_stock(
      v_order.id,
      case when p_status = 'cancelled' then 'cancellation'::public.movement_reason else 'return'::public.movement_reason end,
      'Order ' || v_order.order_number || ' marked ' || p_status,
      auth.uid()
    );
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
$function$;

revoke all on function public.admin_update_order_status(uuid, public.order_status, text, text) from public, anon;
grant execute on function public.admin_update_order_status(uuid, public.order_status, text, text) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.cancel_guest_order(p_order_number text, p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.orders;
  v_number text := upper(private.clean_text(p_order_number, 32));
  v_phone text := private.normalize_phone(p_phone);
begin
  perform private.enforce_client_rate_limit('cancel_order_ip', 10, 60);
  if v_number !~ '^NP-[0-9]{4}-[A-Z0-9]{5,10}$' or v_phone !~ '^0[5-7][0-9]{8}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Check the order number and phone number.');
  end if;
  perform private.enforce_rate_limit('cancel_guest_order', md5(coalesce(private.request_ip(), 'local') || ':' || v_number), 6, 3600);

  select * into v_order from public.orders as o
   where o.order_number = v_number and private.normalize_phone(o.customer_phone) = v_phone
   limit 1 for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found', 'message', 'Order not found for this phone number.');
  end if;
  if v_order.status <> 'pending' then
    return jsonb_build_object('ok', false, 'code', 'not_pending', 'message', 'Only pending orders can be cancelled online. Please contact our team.');
  end if;
  if v_order.payment_status <> 'unpaid' then
    return jsonb_build_object('ok', false, 'code', 'paid', 'message', 'This order is already paid. Please contact our team for a refund.');
  end if;

  perform private.restore_order_stock(v_order.id, 'cancellation'::public.movement_reason, 'Order ' || v_order.order_number || ' cancelled online by customer', null);
  update public.orders set status = 'cancelled', updated_at = now() where id = v_order.id;
  insert into public.order_events (order_id, status, note, customer_note, created_by)
  values (v_order.id, 'cancelled', 'Cancelled online by customer from tracking page', 'Your order has been cancelled.', null);

  return jsonb_build_object('ok', true, 'order_number', v_order.order_number, 'status', 'cancelled');
end;
$function$;

revoke all on function public.cancel_guest_order(text, text) from public, authenticated;
grant execute on function public.cancel_guest_order(text, text) to anon, service_role;

CREATE OR REPLACE FUNCTION public.expire_stale_pending_orders_core(p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_hours integer;
  v_order record;
  v_count integer := 0;
begin
  select coalesce(pending_order_expiry_hours, 48) into v_hours from public.store_settings where id = 1;
  v_hours := greatest(1, least(coalesce(v_hours, 48), 720));
  for v_order in
    select id, order_number from public.orders
     where status = 'pending' and payment_status = 'unpaid'
       and created_at < now() - make_interval(hours => v_hours)
     order by created_at asc
     limit greatest(1, least(coalesce(p_limit, 200), 1000))
     for update skip locked
  loop
    perform private.restore_order_stock(v_order.id, 'cancellation'::public.movement_reason, 'Order ' || v_order.order_number || ' auto-expired after ' || v_hours || 'h pending', null);
    update public.orders set status = 'cancelled', updated_at = now() where id = v_order.id;
    insert into public.order_events (order_id, status, note, customer_note, created_by)
    values (v_order.id, 'cancelled', 'Auto-expired: not confirmed within ' || v_hours || ' hours', 'Your pending reservation expired before confirmation. Please place a new order if still needed.', null);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

revoke all on function public.expire_stale_pending_orders_core(integer) from public, anon, authenticated;
grant execute on function public.expire_stale_pending_orders_core(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Admin manager RPCs for saving variants, tiers and bundle compositions
-- ---------------------------------------------------------------------------
create or replace function public.admin_save_product_variants(p_product_id uuid, p_variants jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_label text;
  v_sku text;
  v_price numeric;
  v_cmp numeric;
  v_cost numeric;
  v_stock int;
  v_opts jsonb;
  v_id uuid;
  v_keep_ids uuid[] := '{}';
  v_order int := 0;
begin
  if not public.is_manager() then
    raise exception 'Manager permission required.' using errcode = '42501';
  end if;
  if p_product_id is null or not exists (select 1 from public.products where id = p_product_id) then
    raise exception 'Product not found.';
  end if;
  if exists (select 1 from public.products where id = p_product_id and is_bundle)
     or exists (select 1 from public.product_bundle_items where bundle_product_id = p_product_id) then
    raise exception 'Bundle products cannot have variants. Disable the bundle first.';
  end if;
  if p_variants is null or jsonb_typeof(p_variants) <> 'array' or jsonb_array_length(p_variants) > 100 then
    raise exception 'Invalid variants list (up to 100 variants).';
  end if;

  for v_item in select value from jsonb_array_elements(p_variants) loop
    if jsonb_typeof(v_item) <> 'object' then raise exception 'Invalid variant row.'; end if;
    v_label := private.clean_text(v_item ->> 'label', 140);
    v_sku := upper(btrim(coalesce(v_item ->> 'sku', '')));
    if length(v_label) < 1 then raise exception 'Each variant needs a label.'; end if;
    if v_sku = '' then
      v_sku := (select sku from public.products where id = p_product_id) || '-' || lpad((v_order + 1)::text, 2, '0');
    end if;
    if v_sku !~ '^[A-Z0-9._/-]{1,80}$' then raise exception 'Variant SKU must use letters, digits, . _ / or - (max 80 chars).'; end if;
    if exists (select 1 from public.products bp where lower(bp.sku) = lower(v_sku) and bp.id <> p_product_id)
       and not exists (select 1 from public.product_variants pv where lower(pv.sku) = lower(v_sku)) then
      raise exception 'Variant SKU % already belongs to another product.', v_sku;
    end if;

    begin
      v_price := round((v_item ->> 'price')::numeric, 2);
      v_cmp := case when nullif(coalesce(v_item ->> 'compare_at_price', ''), '') is null then null else round((v_item ->> 'compare_at_price')::numeric, 2) end;
      v_cost := coalesce(round(nullif(coalesce(v_item ->> 'cost_price', ''), '')::numeric, 2), 0);
      v_stock := coalesce((v_item ->> 'stock')::int, 0);
    exception when others then
      raise exception 'Invalid numeric value in variant %.', v_label;
    end;
    if v_price < 0 or v_stock < 0 or v_stock > 1000000 or v_cost < 0 or (v_cmp is not null and v_cmp < 0) then
      raise exception 'Variant prices and stock must be non-negative.';
    end if;
    v_opts := coalesce(v_item -> 'options', '{}'::jsonb);
    if jsonb_typeof(v_opts) <> 'object' then v_opts := '{}'::jsonb; end if;

    if nullif(coalesce(v_item ->> 'id', ''), '') is not null and private.is_uuid(v_item ->> 'id') then
      v_id := (v_item ->> 'id')::uuid;
      if exists (select 1 from public.product_variants where id = v_id and product_id <> p_product_id) then
        raise exception 'Variant does not belong to this product.';
      end if;
    else
      v_id := gen_random_uuid();
    end if;
    v_keep_ids := v_keep_ids || v_id;

    insert into public.product_variants (
      id, product_id, label, options, sku, barcode, gtin, price, compare_at_price, cost_price, stock, image_url, sort_order, is_active
    ) values (
      v_id, p_product_id, v_label, v_opts, v_sku,
      left(private.clean_text(coalesce(v_item ->> 'barcode', ''), 40), 40),
      left(private.clean_text(coalesce(v_item ->> 'gtin', ''), 20), 20),
      v_price, v_cmp, v_cost, v_stock,
      nullif(left(private.clean_text(coalesce(v_item ->> 'image_url', ''), 500), 500), ''),
      coalesce((v_item ->> 'sort_order')::int, v_order),
      coalesce((v_item ->> 'is_active')::boolean, true)
    )
    on conflict (id) do update set
      label = excluded.label, options = excluded.options, sku = excluded.sku,
      barcode = excluded.barcode, gtin = excluded.gtin, price = excluded.price,
      compare_at_price = excluded.compare_at_price, cost_price = excluded.cost_price,
      stock = excluded.stock, image_url = excluded.image_url,
      sort_order = excluded.sort_order, is_active = excluded.is_active, updated_at = now();
    v_order := v_order + 1;
  end loop;

  -- Archive variants referenced by orders/serials; delete unused ones.
  update public.product_variants pv
     set is_active = false
   where pv.product_id = p_product_id
     and not (pv.id = any(v_keep_ids))
     and (
       exists (select 1 from public.order_items oi where oi.variant_id = pv.id)
     );
  delete from public.product_variants pv
   where pv.product_id = p_product_id
     and not (pv.id = any(v_keep_ids))
     and not exists (select 1 from public.order_items oi where oi.variant_id = pv.id);

  perform private.recompute_variant_parent_stock(p_product_id);

  return jsonb_build_object(
    'ok', true,
    'stock', (select stock from public.products where id = p_product_id),
    'variants', coalesce((
      select jsonb_agg(to_jsonb(v) - 'cost_price' order by v.sort_order, v.label)
      from (
        select id, product_id, label, options, sku, barcode, gtin, price, compare_at_price, stock, image_url, sort_order, is_active
        from public.product_variants where product_id = p_product_id
      ) v
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_save_product_variants(uuid, jsonb) from public, anon;
grant execute on function public.admin_save_product_variants(uuid, jsonb) to authenticated, service_role;

-- Staff variant fetch including cost_price (never exposed to anon).
create or replace function public.admin_list_product_variants(p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', id, 'product_id', product_id, 'label', label, 'options', options, 'sku', sku,
      'barcode', barcode, 'gtin', gtin, 'price', price, 'compare_at_price', compare_at_price,
      'cost_price', cost_price, 'stock', stock, 'image_url', image_url, 'sort_order', sort_order, 'is_active', is_active
    ) order by sort_order, label)
    from public.product_variants where product_id = p_product_id
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_product_variants(uuid) from public, anon;
grant execute on function public.admin_list_product_variants(uuid) to authenticated, service_role;

create or replace function public.admin_save_price_tiers(p_product_id uuid, p_tiers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base numeric;
  v_item jsonb;
  v_qty int;
  v_price numeric;
  v_seen int[] := '{}';
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  select price into v_base from public.products where id = p_product_id for update;
  if not found then raise exception 'Product not found.'; end if;
  if p_tiers is null or jsonb_typeof(p_tiers) <> 'array' or jsonb_array_length(p_tiers) > 12 then
    raise exception 'Up to 12 price tiers are allowed.';
  end if;
  delete from public.product_price_tiers where product_id = p_product_id;
  for v_item in select value from jsonb_array_elements(p_tiers) loop
    begin
      v_qty := (v_item ->> 'min_qty')::int;
      v_price := round((v_item ->> 'unit_price')::numeric, 2);
    exception when others then
      raise exception 'Invalid tier quantity or price.';
    end;
    if v_qty < 2 or v_qty > 50 then raise exception 'Tier minimum quantity must be between 2 and 50.'; end if;
    if v_price < 0 or (v_base > 0 and v_price >= v_base) then
      raise exception 'Tier unit price must be below the base product price (% DZD).', v_base;
    end if;
    if v_qty = any(v_seen) then raise exception 'Duplicate minimum quantity %.', v_qty; end if;
    v_seen := v_seen || v_qty;
    insert into public.product_price_tiers (product_id, min_qty, unit_price) values (p_product_id, v_qty, v_price);
  end loop;
  return coalesce((
    select jsonb_agg(jsonb_build_object('min_qty', min_qty, 'unit_price', unit_price) order by min_qty)
    from public.product_price_tiers where product_id = p_product_id
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_save_price_tiers(uuid, jsonb) from public, anon;
grant execute on function public.admin_save_price_tiers(uuid, jsonb) to authenticated, service_role;

create or replace function public.admin_save_bundle_items(p_product_id uuid, p_items jsonb, p_is_bundle boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_cid uuid;
  v_qty int;
  v_seen uuid[] := '{}';
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  perform 1 from public.products where id = p_product_id for update;
  if not found then raise exception 'Product not found.'; end if;

  if not coalesce(p_is_bundle, true) then
    delete from public.product_bundle_items where bundle_product_id = p_product_id;
    update public.products set is_bundle = false where id = p_product_id;
    return jsonb_build_object('ok', true, 'is_bundle', false, 'stock', (select stock from public.products where id = p_product_id), 'items', '[]'::jsonb);
  end if;

  if exists (select 1 from public.product_variants where product_id = p_product_id) then
    raise exception 'Remove product variants before converting this product into a bundle.';
  end if;
  if exists (select 1 from public.product_bundle_items where component_product_id = p_product_id) then
    raise exception 'This product is already a component of another bundle.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 20 then
    raise exception 'A bundle needs between 1 and 20 components.';
  end if;

  delete from public.product_bundle_items where bundle_product_id = p_product_id;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if not private.is_uuid(v_item ->> 'product_id') then raise exception 'Invalid component product.'; end if;
    v_cid := (v_item ->> 'product_id')::uuid;
    begin
      v_qty := (v_item ->> 'quantity')::int;
    exception when others then
      raise exception 'Invalid component quantity.';
    end;
    if v_qty < 1 or v_qty > 50 then raise exception 'Component quantity must be between 1 and 50.'; end if;
    if v_cid = p_product_id or v_cid = any(v_seen) then raise exception 'Duplicate or self-referencing component.'; end if;
    if exists (select 1 from public.products where id = v_cid and (is_bundle or status <> 'active')) then
      raise exception 'Components must be active standalone products (not other bundles).';
    end if;
    if exists (select 1 from public.product_bundle_items where bundle_product_id = v_cid) then
      raise exception 'Nested bundles are not supported.';
    end if;
    v_seen := v_seen || v_cid;
    insert into public.product_bundle_items (bundle_product_id, component_product_id, quantity)
    values (p_product_id, v_cid, v_qty);
  end loop;

  update public.products set is_bundle = true where id = p_product_id;
  perform private.recompute_bundle_stock(p_product_id);

  return jsonb_build_object(
    'ok', true,
    'is_bundle', true,
    'stock', (select stock from public.products where id = p_product_id),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('product_id', component_product_id, 'quantity', quantity) order by component_product_id)
      from public.product_bundle_items where bundle_product_id = p_product_id
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_save_bundle_items(uuid, jsonb, boolean) from public, anon;
grant execute on function public.admin_save_bundle_items(uuid, jsonb, boolean) to authenticated, service_role;

-- Public bundle availability helper (also used by POS & server-side checks).
create or replace function public.get_bundle_component_map(p_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return coalesce((
    select jsonb_object_agg(bundle_product_id::text, items)
    from (
      select bi.bundle_product_id,
             jsonb_agg(jsonb_build_object(
               'product_id', c.id, 'quantity', bi.quantity, 'name', c.name, 'sku', c.sku,
               'price', c.price, 'stock', c.stock, 'image_url', c.image_url
             ) order by c.name) as items
        from public.product_bundle_items bi
        join public.products c on c.id = bi.component_product_id
       where bi.bundle_product_id = any(coalesce(p_ids, '{}'::uuid[]))
       group by bi.bundle_product_id
    ) s
  ), '{}'::jsonb);
end;
$$;
revoke all on function public.get_bundle_component_map(uuid[]) from public, authenticated;
grant execute on function public.get_bundle_component_map(uuid[]) to anon, authenticated, service_role;
