-- Batch 2 (part 2): condition grades, prebuilt upgrades, paid services, delivery micro-fields,
-- trade-in with ticketed photos, credit-conso finance tags, reservations, review votes & gallery,
-- guest on-site alert lookup and stock velocity forecast.

grant update (gtin, mpn, barcode) on public.products to authenticated;

alter table public.products add column if not exists condition_grade text not null default 'new';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'products_condition_grade_check') then
    alter table public.products add constraint products_condition_grade_check check (condition_grade in ('new', 'open_box', 'refurbished', 'used'));
  end if;
end $$;
grant select (condition_grade) on public.products to anon, authenticated;
grant update (condition_grade) on public.products to authenticated;

create table if not exists public.product_upgrade_options (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  slot_label text not null check (char_length(btrim(slot_label)) between 1 and 60),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  component_product_id uuid references public.products (id) on delete set null,
  price_delta numeric(12, 2) not null default 0 check (price_delta >= 0 and price_delta <= 100000000),
  is_default boolean not null default false,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists product_upgrade_options_pid_idx on public.product_upgrade_options (product_id, sort_order);
alter table public.product_upgrade_options enable row level security;
drop policy if exists prebuilt_upgrades_anon_read on public.product_upgrade_options;
create policy prebuilt_upgrades_anon_read on public.product_upgrade_options for select to anon
  using (is_active and exists (select 1 from public.products p where p.id = product_id and p.status = 'active'));
drop policy if exists prebuilt_upgrades_staff_read on public.product_upgrade_options;
create policy prebuilt_upgrades_staff_read on public.product_upgrade_options for select to authenticated using (true);
drop policy if exists prebuilt_upgrades_manager_write on public.product_upgrade_options;
create policy prebuilt_upgrades_manager_write on public.product_upgrade_options for all to authenticated using (public.is_manager()) with check (public.is_manager());
grant select on public.product_upgrade_options to anon, authenticated;

create table if not exists public.service_catalog (
  code text primary key check (code ~ '^[a-z0-9_]{2,30}$'),
  name jsonb not null,
  price numeric(12, 2) not null check (price >= 0 and price <= 10000000),
  is_active boolean not null default true,
  sort_order integer not null default 0
);
insert into public.service_catalog (code, name, price, sort_order) values
  ('assembly', '{"fr":"Montage PC + gestion des câbles","en":"PC assembly & cable management","ar":"تركيب تجميعة مع تنظيم الكوابل"}', 2500, 1),
  ('windows_install', '{"fr":"Installation Windows 11 + pilotes","en":"Windows 11 install + drivers","ar":"تثبيت ويندوز 11 والتعريفات"}', 1500, 2),
  ('bios', '{"fr":"Mise à jour BIOS","en":"BIOS firmware update","ar":"تحديث BIOS"}', 1000, 3),
  ('stress_test', '{"fr":"Test de stabilité + rapport températures","en":"Stability & thermal report","ar":"اختبار استقرار مع تقرير حرارة"}', 1000, 4),
  ('warranty_plus', '{"fr":"Extension garantie boutique (+12 mois)","en":"Extended store warranty (+12 months)","ar":"تمديد ضمان المحل (+12 شهرًا)"}', 5000, 5)
on conflict (code) do nothing;
alter table public.service_catalog enable row level security;
drop policy if exists service_catalog_public_read on public.service_catalog;
create policy service_catalog_public_read on public.service_catalog for select to anon, authenticated using (true);
grant select on public.service_catalog to anon, authenticated;

alter table public.orders add column if not exists services_total numeric(12, 2) not null default 0;
alter table public.orders add column if not exists delivery_landmark text not null default '';
alter table public.orders add column if not exists delivery_time_slot text not null default '';
alter table public.orders add column if not exists cash_tendered numeric(12, 2);
alter table public.orders add column if not exists parcel_count integer not null default 1;
alter table public.orders add column if not exists is_fragile boolean not null default false;
alter table public.orders add column if not exists is_reservation boolean not null default false;
alter table public.orders add column if not exists reservation_expires_at timestamptz;
alter table public.orders add column if not exists finance_bank text not null default '';
alter table public.orders add column if not exists finance_dossier_ref text not null default '';
alter table public.orders add column if not exists assembly_photos text[] not null default '{}'::text[];

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_delivery_time_slot_check') then
    alter table public.orders add constraint orders_delivery_time_slot_check check (delivery_time_slot in ('', 'morning', 'afternoon', 'call_before'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'orders_parcel_count_check') then
    alter table public.orders add constraint orders_parcel_count_check check (parcel_count between 1 and 20);
  end if;
end $$;

alter table public.order_items add column if not exists selected_upgrades jsonb not null default '[]'::jsonb;

create table if not exists public.order_service_lines (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  service_code text not null,
  label text not null,
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  quantity integer not null default 1 check (quantity > 0),
  line_total numeric(12, 2) not null check (line_total >= 0),
  created_at timestamptz not null default now()
);
create index if not exists order_service_lines_order_idx on public.order_service_lines (order_id);
alter table public.order_service_lines enable row level security;
drop policy if exists order_service_lines_staff_read on public.order_service_lines;
create policy order_service_lines_staff_read on public.order_service_lines for select to authenticated using (public.is_staff());
grant select on public.order_service_lines to authenticated;
revoke insert, update, delete on public.order_service_lines from public, anon, authenticated;

-- =====================================================================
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
  v_uids uuid[];
  v_upg_delta numeric := 0;
  v_upg_labels text := '';
  v_upg_snapshot jsonb := '[]'::jsonb;
  v_upg_cnt int := 0;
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
      where k not in ('product_id', 'variant_id', 'quantity', 'unit_price_override', 'upgrade_option_ids')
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
    if v_item ? 'upgrade_option_ids' and jsonb_typeof(v_item -> 'upgrade_option_ids') <> 'null' then
      if jsonb_typeof(v_item -> 'upgrade_option_ids') <> 'array' or jsonb_array_length(v_item -> 'upgrade_option_ids') > 10 then
        raise exception 'Invalid upgrade selection.';
      end if;
      if exists (select 1 from jsonb_array_elements_text(v_item -> 'upgrade_option_ids') u where not private.is_uuid(u)) then
        raise exception 'Invalid upgrade selection.';
      end if;
    end if;
  end loop;

  for v_row in
    select lower(e.value ->> 'product_id')::uuid as pid,
           case when nullif(btrim(coalesce(e.value ->> 'variant_id', '')), '') is null
                then null else lower(e.value ->> 'variant_id')::uuid end as vid,
           (select coalesce(string_agg(lower(x), ',' order by lower(x)), '') from jsonb_array_elements_text(coalesce(e.value -> 'upgrade_option_ids', '[]'::jsonb)) x) as ukey,
           sum((e.value ->> 'quantity')::int)::int as qty
      from jsonb_array_elements(p_items) e
     group by 1, 2, 3
     order by 1, 2 nulls first, 3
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
    v_uids := '{}'::uuid[];
    v_upg_delta := 0;
    v_upg_labels := '';
    v_upg_snapshot := '[]'::jsonb;
    if v_row.ukey <> '' then
      select array_agg(x::uuid order by x::uuid) into v_uids from unnest(string_to_array(v_row.ukey, ',')) x;
      select coalesce(sum(u.price_delta), 0),
             coalesce(string_agg(u.slot_label || ': ' || u.label, ' · ' order by u.sort_order, u.id), ''),
             count(*)::int
        into v_upg_delta, v_upg_labels, v_upg_cnt
        from public.product_upgrade_options u
       where u.product_id = v_pid and u.is_active and u.id = any(v_uids);
      if v_upg_cnt <> cardinality(v_uids) then
        raise exception 'A selected upgrade option is no longer available for this product.';
      end if;
      select coalesce(jsonb_agg(jsonb_build_object(
        'option_id', u.id, 'slot', u.slot_label, 'label', u.label,
        'price_delta', u.price_delta, 'component_sku', c.sku
      ) order by u.sort_order, u.id), '[]'::jsonb)
        into v_upg_snapshot
        from public.product_upgrade_options u
        left join public.products c on c.id = u.component_product_id
       where u.product_id = v_pid and u.is_active and u.id = any(v_uids);
    end if;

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
    if v_is_bundle and cardinality(v_uids) > 0 then
      raise exception 'Prebuilt upgrades cannot be applied to bundles.';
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
      v_unit := round(greatest(0, least(100000000, v_unit)) + v_upg_delta, 2);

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
        'variant_label', v_upg_labels,
        'selected_upgrades', v_upg_snapshot,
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
      v_unit := round(greatest(0, least(100000000, v_unit)) + v_upg_delta, 2);
      v_unit_cost := case when coalesce(v_var.cost_price, 0) > 0 then v_var.cost_price else coalesce(v_p.cost_price, 0) end;
      v_line_total := round(v_unit * v_row.qty, 2);
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'product_id', v_pid,
        'variant_id', v_var.id,
        'variant_label', private.join_label_parts(v_var.label, v_upg_labels),
        'selected_upgrades', v_upg_snapshot,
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
      v_unit := round(greatest(0, least(100000000, v_unit)) + v_upg_delta, 2);
      v_unit_cost := coalesce(v_p.cost_price, 0);
      v_line_total := round(v_unit * v_row.qty, 2);
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'product_id', v_pid,
        'variant_id', null,
        'variant_label', v_upg_labels,
        'selected_upgrades', v_upg_snapshot,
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

-- =====================================================================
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
      order_id, product_id, variant_id, variant_label, selected_upgrades, stock_components, unit_cost,
      product_name, product_sku, product_brand, image_url,
      unit_price, quantity, line_total, specs, is_preorder, preorder_eta_days, restocked_qty
    ) values (
      p_order_id,
      (v_item ->> 'product_id')::uuid,
      case when nullif(coalesce(v_item ->> 'variant_id', ''), '') is null then null else (v_item ->> 'variant_id')::uuid end,
      coalesce(v_item ->> 'variant_label', ''),
      coalesce(v_item -> 'selected_upgrades', '[]'::jsonb),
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

-- =====================================================================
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
  v_services_total numeric := 0;
  v_extras jsonb;
begin
  perform private.enforce_client_rate_limit('order_ip', 20, 60);

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload) > 20000 then
    raise exception 'Invalid order request.';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_payload) k
    where k not in ('customer', 'delivery', 'items', 'promo_code', 'payment_method', 'notes', 'idempotency_key', 'fbp', 'fbc', 'services')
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
  if exists (select 1 from jsonb_object_keys(v_delivery) k where k not in ('method', 'landmark', 'time_slot', 'cash_tendered', 'parcel_count', 'fragile')) then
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
        'services_total', coalesce(v_existing.services_total, 0),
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
  v_services_total := private.service_total_for(p_payload -> 'services');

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

  v_timbre := private.timbre_for(v_payment_method::text, greatest(0, v_subtotal - v_discount) + v_delivery_fee + v_services_total);
  v_total := round(greatest(0, v_subtotal - v_discount + v_delivery_fee + v_services_total) + v_timbre, 2);
  v_extras := private.apply_delivery_extras(v_delivery, v_payment_method, v_total, false);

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
    delivery_fee, subtotal, discount_total, timbre_amount, services_total, delivery_landmark, delivery_time_slot, cash_tendered, parcel_count, is_fragile, total, promo_code, promotion_id,
    status, payment_method, payment_status, notes, source, created_at, idempotency_key, fb_tracking
  ) values (
    v_order_number, v_customer_id, v_name, v_phone, v_email,
    v_wilaya.code, v_wilaya.name_fr, v_city_id, v_city_name, v_address, v_method,
    v_delivery_fee, v_subtotal, v_discount, v_timbre, v_services_total,
    coalesce(v_extras ->> 'landmark', ''), coalesce(v_extras ->> 'time_slot', ''),
    (v_extras ->> 'cash_tendered')::numeric, coalesce((v_extras ->> 'parcel_count')::int, 1), coalesce((v_extras ->> 'is_fragile')::boolean, false),
    v_total, case when v_has_promo then v_promo.code end,
    case when v_has_promo then v_promo.id end,
    'pending', v_payment_method, 'unpaid', v_notes, 'storefront', v_now, v_idem,
    case when v_fbp <> '' or v_fbc <> '' then jsonb_strip_nulls(jsonb_build_object(
      'fbp', nullif(v_fbp, ''), 'fbc', nullif(v_fbc, '')
    )) else '{}'::jsonb end
  ) returning id into v_order_id;

  perform private.insert_prepared_order_lines(v_order_id, v_order_number, v_lines, 'Storefront order', null);
  perform private.insert_order_services(v_order_id, p_payload -> 'services');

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
    'services_total', v_services_total,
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

-- =====================================================================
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
  v_services_total numeric := 0;
  v_extras jsonb;
  v_is_res boolean := false;
  v_res_exp timestamptz;
  v_res_h int := 48;
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  if p_order is null or jsonb_typeof(p_order) <> 'object' or pg_column_size(p_order) > 60000 then
    raise exception 'Invalid order request.';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_order) k
    where k not in ('customer', 'delivery', 'items', 'payment_method', 'payment_status', 'source', 'status', 'notes', 'delivery_fee_override', 'discount_override', 'is_pos', 'pos_shift_id', 'services', 'is_reservation', 'reservation_hours', 'finance_bank', 'finance_dossier_ref')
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
  if v_payment_raw not in ('cod', 'cib', 'edahabia', 'bank_transfer', 'credit_conso') then raise exception 'Invalid payment method.'; end if;
  v_payment_method := v_payment_raw::public.payment_method;
  v_payment_status := case when lower(coalesce(p_order ->> 'payment_status', 'unpaid')) = 'paid' then 'paid' else 'unpaid' end;

  v_lines := private.prepare_order_lines(p_order -> 'items', true, true);
  select coalesce(sum((l.value ->> 'line_total')::numeric), 0) into v_subtotal from jsonb_array_elements(v_lines) l;
  v_subtotal := round(v_subtotal, 2);
  v_services_total := private.service_total_for(p_order -> 'services');

  v_discount := 0;
  if p_order ? 'discount_override' and jsonb_typeof(p_order -> 'discount_override') <> 'null' then
    v_discount_override := (p_order ->> 'discount_override')::numeric;
    if v_discount_override < 0 or v_discount_override > v_subtotal then raise exception 'Invalid discount amount.'; end if;
    v_discount := round(v_discount_override, 2);
  end if;

  if v_method <> 'pickup' and v_delivery_fee = v_wilaya.home_fee and v_settings.free_shipping_threshold > 0 and v_subtotal >= v_settings.free_shipping_threshold and not (p_order ? 'delivery_fee_override') then
    v_delivery_fee := 0;
  end if;
  v_timbre := private.timbre_for(v_payment_method::text, greatest(0, v_subtotal - v_discount) + v_delivery_fee + v_services_total);
  v_total := round(greatest(0, v_subtotal - v_discount + v_delivery_fee + v_services_total) + v_timbre, 2);
  v_extras := private.apply_delivery_extras(v_del, v_payment_method, v_total, true);
  v_is_res := coalesce((p_order ->> 'is_reservation')::boolean, false);
  if v_is_res then
    v_status := 'pending';
    v_res_h := least(greatest(coalesce(nullif(p_order ->> 'reservation_hours', '')::int, 48), 1), 168);
    v_res_exp := now() + make_interval(hours => v_res_h);
  end if;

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
    delivery_fee, subtotal, discount_total, timbre_amount, services_total, delivery_landmark, delivery_time_slot, cash_tendered, parcel_count, is_fragile, is_reservation, reservation_expires_at, finance_bank, finance_dossier_ref, total, status, payment_method, payment_status,
    notes, source, shipped_at, delivered_at, is_pos, pos_shift_id
  ) values (
    v_order_number, v_customer_id, v_name, v_phone, v_email,
    v_wilaya.code, v_wilaya.name_fr, v_city_id, v_city_name, v_address, v_method,
    v_delivery_fee, v_subtotal, v_discount, v_timbre, v_services_total,
    coalesce(v_extras ->> 'landmark', ''), coalesce(v_extras ->> 'time_slot', ''), (v_extras ->> 'cash_tendered')::numeric,
    coalesce((v_extras ->> 'parcel_count')::int, 1), coalesce((v_extras ->> 'is_fragile')::boolean, false),
    v_is_res, v_res_exp, private.clean_text(p_order ->> 'finance_bank', 80), private.clean_text(p_order ->> 'finance_dossier_ref', 60),
    v_total, v_status::public.order_status, v_payment_method, v_payment_status,
    v_notes, case when v_is_pos then 'admin' else 'admin' end,
    case when v_status = 'delivered' then now() else null end,
    case when v_status = 'delivered' then now() else null end,
    v_is_pos,
    case when v_is_pos and private.is_uuid(coalesce(p_order ->> 'pos_shift_id', '')) then (p_order ->> 'pos_shift_id')::uuid else null end
  ) returning id into v_order_id;

  perform private.insert_prepared_order_lines(v_order_id, v_order_number, v_lines, 'Manual order', auth.uid());
  perform private.insert_order_services(v_order_id, p_order -> 'services');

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
    'services_total', v_services_total,
    'is_reservation', v_is_res,
    'reservation_expires_at', v_res_exp,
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

-- =====================================================================
create or replace function public.admin_pos_create_order(p_order jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inner jsonb := '{}'::jsonb;
  v_shift_id uuid;
  v_result jsonb;
  v_status text;
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  if p_order is null or jsonb_typeof(p_order) <> 'object' or pg_column_size(p_order) > 60000 then
    raise exception 'Invalid POS order request.';
  end if;

  select id into v_shift_id from public.pos_shifts where opened_by = auth.uid() and status = 'open' limit 1;
  v_status := lower(coalesce(nullif(p_order ->> 'status', ''), 'delivered'));
  if v_status not in ('pending', 'confirmed', 'processing', 'delivered') then v_status := 'delivered'; end if;

  v_inner := jsonb_build_object(
    'customer', case when jsonb_typeof(p_order -> 'customer') = 'object' then p_order -> 'customer'
                     else jsonb_build_object('full_name', 'Client comptoir', 'phone', '', 'wilaya_code', '16') end,
    'delivery', case when jsonb_typeof(p_order -> 'delivery') = 'object' then p_order -> 'delivery'
                     else jsonb_build_object('method', 'pickup') end,
    'items', p_order -> 'items',
    'payment_method', coalesce(nullif(p_order ->> 'payment_method', ''), 'cod'),
    'payment_status', case when lower(coalesce(p_order ->> 'payment_status', 'paid')) = 'unpaid' then 'unpaid' else 'paid' end,
    'source', 'walk-in',
    'status', v_status,
    'notes', coalesce(p_order ->> 'notes', ''),
    'is_pos', true
  );
  if p_order ? 'discount_override' and jsonb_typeof(p_order -> 'discount_override') <> 'null' then
    v_inner := v_inner || jsonb_build_object('discount_override', (p_order ->> 'discount_override')::numeric);
  end if;
  if p_order ? 'delivery_fee_override' and jsonb_typeof(p_order -> 'delivery_fee_override') <> 'null' then
    v_inner := v_inner || jsonb_build_object('delivery_fee_override', (p_order ->> 'delivery_fee_override')::numeric);
  end if;
  if p_order ? 'services' then
    v_inner := v_inner || jsonb_build_object('services', p_order -> 'services');
  end if;
  if v_shift_id is not null then
    v_inner := v_inner || jsonb_build_object('pos_shift_id', v_shift_id);
  end if;

  v_result := public.admin_create_order(v_inner);
  return v_result || jsonb_build_object('is_pos', true, 'pos_shift_id', v_shift_id);
end;
$$;

-- =====================================================================
create or replace function private.build_order_document(p_order public.orders, p_force_type text default 'auto')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
declare
  v_settings public.store_settings;
  v_type text;
  v_number text;
  v_issued timestamptz;
  v_items jsonb;
  v_goods_ttc numeric;
  v_tax_base numeric;
  v_tax_amount numeric;
  v_timbre numeric := coalesce(p_order.timbre_amount, 0);
begin
  select * into v_settings from public.store_settings where id = 1;

  if p_force_type = 'receipt' then
    v_type := 'receipt';
  elsif p_force_type = 'quote' or (p_force_type = 'auto' and p_order.status = 'pending') then
    v_type := 'quote';
  else
    v_type := 'invoice';
  end if;

  if v_type = 'quote' then
    v_number := 'DEV-' || p_order.order_number;
    v_issued := p_order.created_at;
  else
    if p_order.invoice_number is null then
      perform private.assign_invoice_number(p_order.id);
      select * into p_order from public.orders where id = p_order.id;
    end if;
    v_number := case when v_type = 'receipt' then 'REC-' || p_order.invoice_number else p_order.invoice_number end;
    v_issued := coalesce(p_order.invoice_issued_at, p_order.created_at);
  end if;

  v_items := coalesce((
    select jsonb_agg(jsonb_build_object(
      'name', oi.product_name, 'sku', oi.product_sku, 'brand', oi.product_brand,
      'variant_label', coalesce(oi.variant_label, ''),
      'qty', oi.quantity, 'unit_price', oi.unit_price, 'line_total', oi.line_total,
      'is_preorder', coalesce(oi.is_preorder, false), 'preorder_eta_days', oi.preorder_eta_days
    ) order by oi.id)
    from public.order_items oi where oi.order_id = p_order.id
  ), '[]'::jsonb) || coalesce((
    select jsonb_agg(jsonb_build_object(
      'name', sl.label, 'sku', 'SERVICE', 'brand', 'Prestation',
      'variant_label', '', 'qty', sl.quantity, 'unit_price', sl.unit_price, 'line_total', sl.line_total,
      'is_preorder', false, 'preorder_eta_days', null, 'is_service', true
    ) order by sl.id)
    from public.order_service_lines sl where sl.order_id = p_order.id
  ), '[]'::jsonb);

  v_goods_ttc := greatest(0, coalesce(p_order.total, 0) - v_timbre);
  if v_settings.tax_enabled and v_settings.tax_rate_percent > 0 then
    v_tax_base := round(v_goods_ttc / (1 + v_settings.tax_rate_percent / 100), 2);
    v_tax_amount := round(v_goods_ttc - v_tax_base, 2);
  else
    v_tax_base := round(v_goods_ttc, 2);
    v_tax_amount := 0;
  end if;

  return jsonb_build_object(
    'doc_type', v_type,
    'doc_number', v_number,
    'issued_at', v_issued,
    'valid_until', case when v_type = 'quote' then v_issued + make_interval(hours => v_settings.quote_validity_hours) else null end,
    'order_number', p_order.order_number,
    'order_status', p_order.status,
    'created_at', p_order.created_at,
    'store', jsonb_build_object(
      'store_name', v_settings.store_name, 'legal_name', v_settings.legal_name,
      'address', v_settings.address, 'contact_phone', coalesce(nullif(v_settings.contact_phone, ''), v_settings.legal_phone),
      'contact_email', coalesce(nullif(v_settings.contact_email, ''), v_settings.legal_email),
      'rc_number', v_settings.rc_number, 'nif_number', v_settings.nif_number,
      'nis_number', v_settings.nis_number, 'ai_number', v_settings.ai_number,
      'currency', v_settings.currency, 'tax_enabled', v_settings.tax_enabled, 'tax_rate_percent', v_settings.tax_rate_percent
    ),
    'customer', jsonb_build_object(
      'full_name', p_order.customer_name, 'phone', p_order.customer_phone, 'email', p_order.customer_email,
      'wilaya_code', p_order.wilaya_code, 'wilaya_name', p_order.wilaya_name, 'city_name', p_order.city_name,
      'address', p_order.address, 'delivery_method', p_order.delivery_method
    ),
    'items', v_items,
    'totals', jsonb_build_object(
      'subtotal', p_order.subtotal, 'services_total', coalesce(p_order.services_total, 0), 'discount_total', p_order.discount_total, 'promo_code', p_order.promo_code,
      'delivery_fee', p_order.delivery_fee, 'total', p_order.total,
      'tax_enabled', v_settings.tax_enabled and v_settings.tax_rate_percent > 0,
      'tax_rate_percent', v_settings.tax_rate_percent,
      'tax_base', v_tax_base, 'tax_amount', v_tax_amount,
      'timbre_amount', v_timbre,
      'refunded_amount', coalesce(p_order.refunded_amount, 0)
    ),
    'payment', jsonb_build_object('method', p_order.payment_method, 'status', p_order.payment_status, 'refunded_amount', coalesce(p_order.refunded_amount, 0), 'timbre_amount', v_timbre),
    'carrier', p_order.carrier, 'tracking_number', p_order.tracking_number,
    'notes', p_order.notes
  );
end;
$f$;

-- =====================================================================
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
       and case when coalesce(is_reservation, false)
                then reservation_expires_at is not null and reservation_expires_at <= now()
                else created_at < now() - make_interval(hours => v_hours) end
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

-- =====================================================================
create or replace function public.consume_upload_ticket(p_bucket text, p_name text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ok boolean := false;
begin
  if p_bucket <> 'media' then return false; end if;
  if p_name !~ '^(reviews|tradein)/[0-9]{6}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png|avif)$' then
    return false;
  end if;
  update private.media_upload_tickets
     set used = true
   where path = p_name and used = false and expires_at > now();
  v_ok := found;
  return v_ok;
end;
$$;

-- =====================================================================

create or replace function private.join_label_parts(a text, b text)
returns text language sql immutable set search_path = ''
as $$
  select case when coalesce(a, '') = '' then coalesce(b, '')
              when coalesce(b, '') = '' then coalesce(a, '')
              else a || ' · ' || b end;
$$;

create or replace function private.service_total_for(p_codes jsonb)
returns numeric language plpgsql stable security definer set search_path = ''
as $$
declare v_codes text[]; v_total numeric := 0; v_cnt int := 0;
begin
  if p_codes is null or jsonb_typeof(p_codes) = 'null' then return 0; end if;
  if jsonb_typeof(p_codes) <> 'array' or jsonb_array_length(p_codes) > 10 then raise exception 'Invalid services selection.'; end if;
  select coalesce(array_agg(distinct lower(btrim(x))), '{}'::text[]) into v_codes from jsonb_array_elements_text(p_codes) x where btrim(x) <> '';
  if cardinality(v_codes) = 0 then return 0; end if;
  if exists (select 1 from unnest(v_codes) c where c !~ '^[a-z0-9_]{2,30}$') then raise exception 'Invalid services selection.'; end if;
  select coalesce(sum(s.price), 0), count(*)::int into v_total, v_cnt from public.service_catalog s where s.code = any(v_codes) and s.is_active;
  if v_cnt <> cardinality(v_codes) then raise exception 'A selected service is no longer available.'; end if;
  return round(v_total, 2);
end;
$$;

create or replace function private.insert_order_services(p_order_id uuid, p_codes jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_codes text[];
begin
  if p_codes is null or jsonb_typeof(p_codes) = 'null' then return; end if;
  select coalesce(array_agg(distinct lower(btrim(x))), '{}'::text[]) into v_codes from jsonb_array_elements_text(p_codes) x where btrim(x) <> '';
  if cardinality(v_codes) = 0 then return; end if;
  insert into public.order_service_lines (order_id, service_code, label, unit_price, quantity, line_total)
  select p_order_id, s.code, coalesce(nullif(s.name ->> 'fr', ''), nullif(s.name ->> 'en', ''), s.code), s.price, 1, s.price
    from public.service_catalog s where s.code = any(v_codes) and s.is_active order by s.sort_order, s.code;
end;
$$;

create or replace function private.apply_delivery_extras(p_delivery jsonb, p_payment_method public.payment_method, p_total numeric, p_staff boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_landmark text := private.clean_text(p_delivery ->> 'landmark', 160);
  v_slot text := lower(private.clean_text(p_delivery ->> 'time_slot', 20));
  v_pc_raw text := btrim(coalesce(p_delivery ->> 'parcel_count', ''));
  v_pc int := 1;
  v_fragile boolean := false;
  v_cash numeric;
begin
  if p_delivery is null or jsonb_typeof(p_delivery) <> 'object' then
    return jsonb_build_object('landmark', '', 'time_slot', '', 'parcel_count', 1, 'is_fragile', false);
  end if;
  if v_slot not in ('', 'morning', 'afternoon', 'call_before') then raise exception 'Invalid delivery time slot.'; end if;
  if v_pc_raw <> '' then
    if v_pc_raw !~ '^[0-9]{1,2}$' then raise exception 'Invalid parcel count.'; end if;
    v_pc := v_pc_raw::int;
    if v_pc < 1 or v_pc > 20 then raise exception 'Invalid parcel count.'; end if;
  end if;
  begin
    v_fragile := coalesce((p_delivery ->> 'fragile')::boolean, false);
  exception when others then raise exception 'Invalid delivery flags.';
  end;
  if nullif(btrim(coalesce(p_delivery ->> 'cash_tendered', '')), '') is not null then
    begin v_cash := (p_delivery ->> 'cash_tendered')::numeric;
    exception when others then raise exception 'Invalid cash tendered amount.'; end;
    if v_cash < 0 or v_cash > 100000000 then raise exception 'Invalid cash tendered amount.'; end if;
    if not p_staff and p_payment_method = 'cod' and v_cash < p_total then raise exception 'Cash tendered must be at least the order total.'; end if;
    if p_payment_method <> 'cod' then v_cash := null; end if;
  end if;
  return jsonb_build_object('landmark', v_landmark, 'time_slot', v_slot, 'cash_tendered', v_cash, 'parcel_count', v_pc, 'is_fragile', v_fragile);
end;
$$;

create or replace function public.admin_update_order_delivery_extras(p_order_id uuid, p_delivery jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_o public.orders; v_ex jsonb;
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  v_ex := private.apply_delivery_extras(p_delivery, v_o.payment_method, v_o.total, true);
  update public.orders set
    delivery_landmark = coalesce(v_ex ->> 'landmark', ''),
    delivery_time_slot = coalesce(v_ex ->> 'time_slot', ''),
    cash_tendered = (v_ex ->> 'cash_tendered')::numeric,
    parcel_count = coalesce((v_ex ->> 'parcel_count')::int, 1),
    is_fragile = coalesce((v_ex ->> 'is_fragile')::boolean, false),
    updated_at = now()
  where id = p_order_id returning * into v_o;
  return jsonb_build_object('landmark', v_o.delivery_landmark, 'time_slot', v_o.delivery_time_slot,
    'cash_tendered', v_o.cash_tendered, 'parcel_count', v_o.parcel_count, 'is_fragile', v_o.is_fragile);
end;
$$;
revoke all on function public.admin_update_order_delivery_extras(uuid, jsonb) from public, anon;
grant execute on function public.admin_update_order_delivery_extras(uuid, jsonb) to authenticated, service_role;

create or replace function public.admin_set_order_finance_details(p_order_id uuid, p_payment_method text, p_bank text, p_dossier_ref text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_pm public.payment_method; v_old text; v_label text := coalesce(nullif(auth.jwt() ->> 'email', ''), 'manager');
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  if p_payment_method is not null and btrim(p_payment_method) <> '' then
    if lower(p_payment_method) not in ('cod', 'cib', 'edahabia', 'bank_transfer', 'credit_conso') then raise exception 'Invalid payment method.'; end if;
    v_pm := lower(p_payment_method)::public.payment_method;
  end if;
  select payment_method::text into v_old from public.orders where id = p_order_id for update;
  if v_old is null then raise exception 'Order not found.'; end if;
  update public.orders set
    payment_method = coalesce(v_pm, payment_method),
    finance_bank = case when p_bank is null then finance_bank else private.clean_text(p_bank, 80) end,
    finance_dossier_ref = case when p_dossier_ref is null then finance_dossier_ref else private.clean_text(p_dossier_ref, 60) end,
    updated_at = now()
  where id = p_order_id;
  insert into public.admin_audit_log (actor_id, actor_label, action, entity_table, entity_id, summary, changes, severity)
  values (auth.uid(), v_label, 'update', 'orders', p_order_id::text, 'Updated payment/finance details on order',
    jsonb_build_object('payment_method', jsonb_build_object('from', v_old, 'to', coalesce(p_payment_method, v_old)), 'bank', p_bank, 'dossier_ref', p_dossier_ref), 'info');
  return (select jsonb_build_object('payment_method', payment_method, 'finance_bank', finance_bank, 'finance_dossier_ref', finance_dossier_ref) from public.orders where id = p_order_id);
end;
$$;
revoke all on function public.admin_set_order_finance_details(uuid, text, text, text) from public, anon;
grant execute on function public.admin_set_order_finance_details(uuid, text, text, text) to authenticated, service_role;

create or replace function public.admin_set_order_assembly_photos(p_order_id uuid, p_urls text[])
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_u text; v_clean text[] := '{}';
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  if not exists (select 1 from public.orders where id = p_order_id) then raise exception 'Order not found.'; end if;
  if p_urls is null then p_urls := '{}'::text[]; end if;
  if cardinality(p_urls) > 6 then raise exception 'Up to 6 assembly photos are allowed.'; end if;
  foreach v_u in array p_urls loop
    v_clean := v_clean || btrim(coalesce(v_u, ''));
  end loop;
  foreach v_u in array v_clean loop
    if v_u !~ '/storage/v1/object/public/media/assembly/[A-Za-z0-9/._-]+\.(webp|jpg|png|avif)$' then
      raise exception 'Invalid assembly photo URL.';
    end if;
  end loop;
  update public.orders set assembly_photos = v_clean, updated_at = now() where id = p_order_id;
  return jsonb_build_object('ok', true, 'assembly_photos', to_jsonb(v_clean));
end;
$$;
revoke all on function public.admin_set_order_assembly_photos(uuid, text[]) from public, anon;
grant execute on function public.admin_set_order_assembly_photos(uuid, text[]) to authenticated, service_role;

do $outer$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists media_staff_assembly_insert on storage.objects';
    execute 'create policy media_staff_assembly_insert on storage.objects for insert to authenticated with check (bucket_id = ''media'' and (storage.foldername(name))[1] = ''assembly'' and public.is_staff())';
    execute 'grant insert on storage.objects to authenticated';
  end if;
end $outer$;

-- Trade-in requests
create table if not exists public.trade_in_requests (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  full_name text not null,
  phone text not null,
  item_type text not null check (item_type in ('gpu', 'cpu', 'motherboard', 'ram', 'ssd', 'laptop', 'pc', 'console', 'other')),
  brand_model text not null,
  condition_grade text not null check (condition_grade in ('used_working', 'used_cosmetic', 'faulty')),
  age_text text not null default '',
  defects text not null default '',
  images jsonb not null default '[]'::jsonb,
  status text not null default 'submitted' check (status in ('submitted', 'reviewing', 'offered', 'accepted', 'completed', 'rejected')),
  offer_amount numeric(12, 2),
  offer_promo_code text,
  customer_note text not null default '',
  internal_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists trade_in_requests_phone_idx on public.trade_in_requests (phone);
create index if not exists trade_in_requests_status_idx on public.trade_in_requests (status, created_at desc);
create trigger trade_in_requests_touch before update on public.trade_in_requests for each row execute function public.set_updated_at();
alter table public.trade_in_requests enable row level security;
drop policy if exists trade_in_staff_read on public.trade_in_requests;
create policy trade_in_staff_read on public.trade_in_requests for select to authenticated using (public.is_staff());
drop policy if exists trade_in_manager_update on public.trade_in_requests;
create policy trade_in_manager_update on public.trade_in_requests for update to authenticated using (public.is_manager()) with check (public.is_manager());
grant select on public.trade_in_requests to authenticated;
revoke insert, update, delete on public.trade_in_requests from public, anon, authenticated;

create or replace function public.request_tradein_upload_tickets(p_files jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_item jsonb; v_type text; v_size int; v_ext text; v_path text; v_paths jsonb := '[]'::jsonb;
begin
  perform private.enforce_client_rate_limit('tradein_upload_ticket', 15, 3600);
  if p_files is null or jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) = 0 or jsonb_array_length(p_files) > 4 then
    raise exception 'Attach between 1 and 4 photos.';
  end if;
  for v_item in select value from jsonb_array_elements(p_files) loop
    if jsonb_typeof(v_item) <> 'object' then raise exception 'Invalid file descriptor.'; end if;
    v_type := lower(btrim(coalesce(v_item ->> 'type', '')));
    begin v_size := (v_item ->> 'size')::int;
    exception when others then raise exception 'Invalid file size.'; end;
    if v_type not in ('image/webp', 'image/jpeg', 'image/png', 'image/avif') then raise exception 'Only WebP, JPEG, PNG or AVIF photos are accepted.'; end if;
    if v_size is null or v_size <= 0 or v_size > 2097152 then raise exception 'Each photo must be 2 MB or smaller.'; end if;
    v_ext := case v_type when 'image/webp' then 'webp' when 'image/jpeg' then 'jpg' when 'image/png' then 'png' else 'avif' end;
    v_path := 'tradein/' || to_char(now(), 'YYYYMM') || '/' || gen_random_uuid()::text || '.' || v_ext;
    insert into private.media_upload_tickets (path, expires_at) values (v_path, now() + interval '20 minutes');
    v_paths := v_paths || jsonb_build_array(v_path);
  end loop;
  delete from private.media_upload_tickets where expires_at < now() - interval '1 day';
  return jsonb_build_object('ok', true, 'paths', v_paths, 'expires_in_seconds', 1200);
end;
$$;
revoke all on function public.request_tradein_upload_tickets(jsonb) from public, authenticated;
grant execute on function public.request_tradein_upload_tickets(jsonb) to anon, service_role;

create or replace function private.clean_tradein_images(p_urls text[])
returns jsonb language plpgsql immutable security definer set search_path = ''
as $$
declare v_u text; v_clean text; v_out jsonb := '[]'::jsonb;
begin
  if p_urls is null then return '[]'::jsonb; end if;
  if cardinality(p_urls) > 4 then raise exception 'Up to 4 photos.'; end if;
  foreach v_u in array p_urls loop
    v_clean := btrim(coalesce(v_u, ''));
    continue when v_clean = '';
    if v_clean !~ '^https?://[A-Za-z0-9.:-]+/storage/v1/object/public/media/tradein/[0-9]{6}/[0-9a-f-]{36}\.(webp|jpg|png|avif)$'
       and v_clean !~ '^/storage/v1/object/public/media/tradein/[0-9]{6}/[0-9a-f-]{36}\.(webp|jpg|png|avif)$' then
      raise exception 'Trade-in photos must be uploaded through the photo uploader.';
    end if;
    if not (v_out @> to_jsonb(v_clean)) then v_out := v_out || jsonb_build_array(v_clean); end if;
  end loop;
  return v_out;
end;
$$;
revoke all on function private.clean_tradein_images(text[]) from public, anon, authenticated;

create or replace function public.submit_trade_in_request(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_name text; v_phone text; v_type text; v_model text; v_cond text; v_age text; v_def text;
  v_imgs jsonb; v_ref text; v_id uuid; v_cnt int;
begin
  perform private.enforce_client_rate_limit('tradein_submit_ip', 8, 3600);
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload) > 12000 then
    raise exception 'Invalid trade-in request.';
  end if;
  v_name := private.clean_text(p_payload ->> 'full_name', 80);
  v_phone := private.normalize_phone(coalesce(p_payload ->> 'phone', ''));
  v_type := lower(private.clean_text(p_payload ->> 'item_type', 20));
  v_model := private.clean_text(p_payload ->> 'brand_model', 140);
  v_cond := lower(private.clean_text(p_payload ->> 'condition_grade', 30));
  v_age := private.clean_text(p_payload ->> 'age_text', 60);
  v_def := private.clean_text(p_payload ->> 'defects', 800);
  v_imgs := private.clean_tradein_images(coalesce(array(select jsonb_array_elements_text(coalesce(p_payload -> 'images', '[]'::jsonb))), '{}'::text[]));

  if length(v_name) < 2 then raise exception 'Please enter your full name.'; end if;
  if v_phone !~ '^0[5-7][0-9]{8}$' then raise exception 'Please enter a valid Algerian mobile number.'; end if;
  if v_type not in ('gpu', 'cpu', 'motherboard', 'ram', 'ssd', 'laptop', 'pc', 'console', 'other') then raise exception 'Invalid item category.'; end if;
  if length(v_model) < 2 then raise exception 'Please enter the brand and model of your item.'; end if;
  if v_cond not in ('used_working', 'used_cosmetic', 'faulty') then raise exception 'Invalid condition.'; end if;

  perform pg_advisory_xact_lock(hashtext('tradein:' || v_phone));
  select count(*) into v_cnt from public.trade_in_requests t where t.phone = v_phone and t.created_at > now() - interval '1 day';
  if v_cnt >= 5 then raise exception 'Too many trade-in requests today. Please contact us directly.'; end if;

  v_ref := 'TRD-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  insert into public.trade_in_requests (reference, full_name, phone, item_type, brand_model, condition_grade, age_text, defects, images, status)
  values (v_ref, v_name, v_phone, v_type, v_model, v_cond, v_age, v_def, v_imgs, 'submitted')
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'reference', v_ref, 'status', 'submitted');
end;
$$;
revoke all on function public.submit_trade_in_request(jsonb) from public, authenticated;
grant execute on function public.submit_trade_in_request(jsonb) to anon, service_role;

create or replace function public.lookup_trade_in(p_reference text, p_phone text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_ref text := upper(private.clean_text(p_reference, 30)); v_phone text := private.normalize_phone(coalesce(p_phone, '')); v_t public.trade_in_requests;
begin
  perform private.enforce_client_rate_limit('tradein_lookup', 20, 3600);
  if v_ref = '' or v_phone !~ '^0[5-7][0-9]{8}$' then raise exception 'Invalid reference or phone number.'; end if;
  select * into v_t from public.trade_in_requests t where t.reference = v_ref and t.phone = v_phone;
  if not found then raise exception 'No trade-in request was found for that reference and phone number.'; end if;
  return jsonb_build_object(
    'reference', v_t.reference, 'item_type', v_t.item_type, 'brand_model', v_t.brand_model,
    'status', v_t.status, 'offer_amount', v_t.offer_amount, 'offer_promo_code', v_t.offer_promo_code,
    'customer_note', v_t.customer_note, 'images', v_t.images, 'created_at', v_t.created_at, 'updated_at', v_t.updated_at
  );
end;
$$;
revoke all on function public.lookup_trade_in(text, text) from public, authenticated;
grant execute on function public.lookup_trade_in(text, text) to anon, service_role;

create or replace function public.admin_list_trade_ins(p_status text default '', p_limit integer default 100)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(row_to_json(t) order by t.created_at desc) from (
      select * from public.trade_in_requests r
       where p_status = '' or r.status = p_status
       order by r.created_at desc limit greatest(1, least(coalesce(p_limit, 100), 300))
    ) t
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_trade_ins(text, integer) from public, anon;
grant execute on function public.admin_list_trade_ins(text, integer) to authenticated, service_role;

create or replace function public.admin_update_trade_in(
  p_id uuid, p_status text default null, p_offer_amount numeric default null,
  p_customer_note text default null, p_internal_note text default null, p_issue_promo boolean default false
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_t public.trade_in_requests;
  v_offer numeric;
  v_code text;
  v_label text := coalesce(nullif(auth.jwt() ->> 'email', ''), 'staff');
begin
  if p_offer_amount is not null or coalesce(p_issue_promo, false) then
    if not public.is_manager() then raise exception 'Manager permissions required to set offers.' using errcode = '42501'; end if;
  else
    if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  end if;
  select * into v_t from public.trade_in_requests where id = p_id for update;
  if not found then raise exception 'Trade-in request not found.'; end if;
  if p_status is not null and p_status <> '' and p_status not in ('submitted', 'reviewing', 'offered', 'accepted', 'completed', 'rejected') then
    raise exception 'Invalid status.';
  end if;
  v_offer := case when p_offer_amount is not null then p_offer_amount else v_t.offer_amount end;
  if v_offer is not null and (v_offer < 0 or v_offer > 100000000) then raise exception 'Invalid offer amount.'; end if;

  if coalesce(p_issue_promo, false) then
    if not public.is_manager() then raise exception 'Manager permissions required to issue promo codes.' using errcode = '42501'; end if;
    if v_offer is null or v_offer <= 0 then raise exception 'Set a positive offer amount before generating a promo code.'; end if;
    v_code := upper('TRD-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    insert into public.promotions (code, name, description, discount_type, discount_value, min_order_total, max_uses, scope, status)
    values (v_code, 'Reprise ' || left(v_t.brand_model, 80), 'Bon de reprise échange ' || v_t.reference, 'fixed', v_offer, 0, 1, 'all', 'active');
    insert into public.admin_audit_log (actor_id, actor_label, action, entity_table, entity_id, summary, changes, severity)
    values (auth.uid(), v_label, 'insert', 'promotions', v_code, 'Generated single-use trade-in promo code ' || v_code || ' from request ' || v_t.reference,
      jsonb_build_object('offer_amount', v_offer, 'trade_in_id', v_t.id), 'info');
    p_status := coalesce(nullif(p_status, ''), 'offered');
  end if;

  update public.trade_in_requests set
    status = coalesce(nullif(p_status, ''), status),
    offer_amount = v_offer,
    offer_promo_code = coalesce(v_code, offer_promo_code),
    customer_note = case when p_customer_note is null then customer_note else private.clean_text(p_customer_note, 800) end,
    internal_note = case when p_internal_note is null then internal_note else private.clean_text(p_internal_note, 1000) end,
    updated_at = now()
  where id = p_id returning * into v_t;

  return to_jsonb(v_t);
end;
$$;
revoke all on function public.admin_update_trade_in(uuid, text, numeric, text, text, boolean) from public, anon;
grant execute on function public.admin_update_trade_in(uuid, text, numeric, text, text, boolean) to authenticated, service_role;

-- Review helpful votes, verified badge grant & customer gallery flag
alter table public.product_reviews add column if not exists helpful_count integer not null default 0;
alter table public.product_reviews add column if not exists featured_in_gallery boolean not null default false;
grant select (is_verified, helpful_count, featured_in_gallery) on public.product_reviews to anon, authenticated;

create table if not exists private.review_helpful_votes (
  review_id uuid not null references public.product_reviews (id) on delete cascade,
  voter_key text not null,
  created_at timestamptz not null default now(),
  primary key (review_id, voter_key)
);
alter table private.review_helpful_votes enable row level security;
alter table private.review_helpful_votes force row level security;
revoke all on private.review_helpful_votes from public, anon, authenticated;

create or replace function public.vote_review_helpful(p_review_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_key text; v_count int; v_inserted boolean := false;
begin
  perform private.enforce_client_rate_limit('review_vote_ip', 30, 3600);
  if p_review_id is null or not exists (select 1 from public.product_reviews where id = p_review_id and status = 'approved') then
    raise exception 'Review not found.';
  end if;
  v_key := md5(private.request_ip());
  insert into private.review_helpful_votes (review_id, voter_key) values (p_review_id, v_key) on conflict do nothing;
  v_inserted := found;
  if v_inserted then
    update public.product_reviews set helpful_count = helpful_count + 1 where id = p_review_id returning helpful_count into v_count;
  else
    select helpful_count into v_count from public.product_reviews where id = p_review_id;
  end if;
  return jsonb_build_object('helpful_count', coalesce(v_count, 0), 'voted', v_inserted);
end;
$$;
revoke all on function public.vote_review_helpful(uuid) from public, authenticated;
grant execute on function public.vote_review_helpful(uuid) to anon, service_role;

create or replace function public.admin_set_review_gallery_featured(p_review_id uuid, p_featured boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  if p_featured and not exists (select 1 from public.product_reviews where id = p_review_id and jsonb_array_length(coalesce(images, '[]'::jsonb)) > 0) then
    raise exception 'Only reviews with photos can be featured in the builds gallery.';
  end if;
  update public.product_reviews set featured_in_gallery = coalesce(p_featured, false) where id = p_review_id;
  return jsonb_build_object('id', p_review_id, 'featured_in_gallery', coalesce(p_featured, false));
end;
$$;
revoke all on function public.admin_set_review_gallery_featured(uuid, boolean) from public, anon;
grant execute on function public.admin_set_review_gallery_featured(uuid, boolean) to authenticated, service_role;

-- On-site guest alerts lookup (restock + price drop) by Algerian phone.
create or replace function public.get_my_alerts(p_phone text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_phone text := private.normalize_phone(coalesce(p_phone, ''));
begin
  perform private.enforce_client_rate_limit('my_alerts_ip', 12, 3600);
  if v_phone !~ '^0[5-7][0-9]{8}$' then raise exception 'Please enter a valid Algerian mobile number.'; end if;
  return coalesce((
    with items as (
      select r.product_id, 'restock'::text as kind, r.status, r.created_at, null::numeric as target_price, null::numeric as reference_price
        from public.restock_notifications r
       where (r.phone = v_phone or private.normalize_phone(r.phone) = v_phone) and r.status <> 'cancelled'
      union all
      select a.product_id, 'price_drop'::text as kind, a.status, a.created_at, a.target_price, a.reference_price
        from public.price_alerts a
       where (a.phone = v_phone or private.normalize_phone(a.phone) = v_phone) and a.status <> 'cancelled'
    )
    select jsonb_agg(jsonb_build_object(
      'kind', i.kind, 'status', i.status, 'created_at', i.created_at,
      'product_id', p.id, 'product_name', p.name, 'slug', p.slug, 'brand_name', coalesce(b.name, ''),
      'image_url', p.image_url, 'price', p.price, 'compare_at_price', p.compare_at_price, 'stock', p.stock,
      'preorder_enabled', p.preorder_enabled,
      'target_price', i.target_price, 'reference_price', i.reference_price,
      'is_ready', case when i.kind = 'restock' then (p.stock > 0 or p.preorder_enabled)
                       else (p.price < coalesce(i.target_price, i.reference_price) or p.price < i.reference_price) end
    ) order by case when i.kind = 'restock' and p.stock > 0 then 0 when i.kind = 'price_drop' and (p.price < coalesce(i.target_price, i.reference_price) or p.price < i.reference_price) then 1 else 2 end, p.price)
    from items i
    join public.products p on p.id = i.product_id and p.status = 'active'
    left join public.brands b on b.id = p.brand_id
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.get_my_alerts(text) from public, authenticated;
grant execute on function public.get_my_alerts(text) to anon, service_role;

-- Stock velocity stockout forecast (manager-only).
create or replace function public.get_stock_velocity_forecast(p_days integer default 30, p_horizon_days integer default 14)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_days int := greatest(7, least(coalesce(p_days, 30), 180)); v_hor int := greatest(1, least(coalesce(p_horizon_days, 14), 90));
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'days', v_days, 'horizon_days', v_hor,
    'items', coalesce((
      with sold as (
        select oi.product_id, sum(oi.quantity)::numeric as qty
          from public.order_items oi
          join public.orders o on o.id = oi.order_id
         where o.status::text in ('confirmed', 'processing', 'shipped', 'delivered')
           and o.created_at >= now() - make_interval(days => v_days)
         group by oi.product_id
      ),
      calc as (
        select p.id as product_id, p.name, p.sku, p.stock, p.low_stock_threshold, p.price,
               coalesce(s.qty, 0) as units_sold, round(coalesce(s.qty, 0) / v_days::numeric, 2) as avg_daily
          from public.products p left join sold s on s.product_id = p.id
         where p.status = 'active' and coalesce(s.qty, 0) > 0
      )
      select jsonb_agg(jsonb_build_object(
        'product_id', c.product_id, 'name', c.name, 'sku', c.sku, 'stock', c.stock, 'low_stock_threshold', c.low_stock_threshold,
        'units_sold', c.units_sold::int, 'avg_daily', c.avg_daily,
        'days_of_stock', case when c.avg_daily > 0 then round(c.stock / c.avg_daily, 1) else null end,
        'stockout_within_horizon', (c.avg_daily * v_hor > c.stock),
        'suggested_order_qty', greatest(0, ceil(c.avg_daily * (v_hor + 14)) - c.stock)::int
      ) order by case when c.stock = 0 then 0 when c.avg_daily * v_hor > c.stock then 1 else 2 end,
                 case when c.avg_daily > 0 then c.stock / c.avg_daily else 999999 end asc, c.units_sold desc)
      from (select * from calc order by case when stock = 0 then 0 else 1 end limit 60) c
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.get_stock_velocity_forecast(integer, integer) from public, anon;
grant execute on function public.get_stock_velocity_forecast(integer, integer) to authenticated, service_role;

-- Finance credit-conso default margin / insurance settings (public non-secret rates, manager updatable via saveSettings).
alter table public.store_settings add column if not exists finance_margin_percent numeric(6, 3) not null default 8.5;
alter table public.store_settings add column if not exists finance_insurance_percent numeric(6, 3) not null default 0.5;
grant select (finance_margin_percent, finance_insurance_percent) on public.store_settings to anon, authenticated;
grant update (finance_margin_percent, finance_insurance_percent) on public.store_settings to authenticated;



create or replace function public.admin_save_prebuilt_upgrades(p_product_id uuid, p_options jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_opt jsonb; v_out jsonb := '[]'::jsonb; v_id uuid; v_slot text; v_label text; v_price numeric; v_comp text;
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  if not exists (select 1 from public.products where id = p_product_id) then raise exception 'Product not found.'; end if;
  if p_options is null or jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) > 120 then raise exception 'Invalid upgrade options.'; end if;
  delete from public.product_upgrade_options where product_id = p_product_id;
  for v_opt in select value from jsonb_array_elements(p_options) loop
    v_slot := private.clean_text(v_opt ->> 'slot_label', 60);
    v_label := private.clean_text(v_opt ->> 'label', 120);
    begin v_price := coalesce((v_opt ->> 'price_delta')::numeric, 0);
    exception when others then raise exception 'Invalid price delta.'; end;
    if v_slot = '' or v_label = '' or v_price < 0 or v_price > 100000000 then
      raise exception 'Each upgrade option needs a slot label, label and non-negative price delta.';
    end if;
    v_comp := btrim(coalesce(v_opt ->> 'component_product_id', ''));
    if v_comp <> '' and not private.is_uuid(v_comp) then raise exception 'Invalid linked component product.'; end if;
    v_id := gen_random_uuid();
    insert into public.product_upgrade_options (id, product_id, slot_label, label, component_product_id, price_delta, is_default, sort_order, is_active)
    values (v_id, p_product_id, v_slot, v_label, case when v_comp = '' then null else v_comp::uuid end,
      v_price, coalesce((v_opt ->> 'is_default')::boolean, false), coalesce((v_opt ->> 'sort_order')::int, 0), coalesce((v_opt ->> 'is_active')::boolean, true));
  end loop;
  select coalesce(jsonb_agg(row_to_json(t) order by t.sort_order, t.id), '[]'::jsonb) into v_out
    from (select * from public.product_upgrade_options where product_id = p_product_id) t;
  return v_out;
end;
$$;
revoke all on function public.admin_save_prebuilt_upgrades(uuid, jsonb) from public, anon;
grant execute on function public.admin_save_prebuilt_upgrades(uuid, jsonb) to authenticated;

create or replace function public.admin_save_service_catalog(p_services jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_s jsonb; v_code text; v_price numeric;
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  if p_services is null or jsonb_typeof(p_services) <> 'array' or jsonb_array_length(p_services) > 30 then raise exception 'Invalid service catalog.'; end if;
  for v_s in select value from jsonb_array_elements(p_services) loop
    v_code := lower(private.clean_text(v_s ->> 'code', 30));
    if v_code !~ '^[a-z0-9_]{2,30}$' then raise exception 'Invalid service code.'; end if;
    begin v_price := (v_s ->> 'price')::numeric; exception when others then raise exception 'Invalid service price.'; end;
    if v_price is null or v_price < 0 or v_price > 10000000 then raise exception 'Service price must be non-negative.'; end if;
    insert into public.service_catalog (code, name, price, is_active, sort_order)
    values (v_code, coalesce(v_s -> 'name', '{}'::jsonb), v_price, coalesce((v_s ->> 'is_active')::boolean, true), coalesce((v_s ->> 'sort_order')::int, 0))
    on conflict (code) do update set name = excluded.name, price = excluded.price, is_active = excluded.is_active, sort_order = excluded.sort_order;
  end loop;
  return coalesce((select jsonb_agg(row_to_json(t) order by t.sort_order, t.code) from (select * from public.service_catalog) t), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_save_service_catalog(jsonb) from public, anon;
grant execute on function public.admin_save_service_catalog(jsonb) to authenticated;

notify pgrst, 'reload schema';

revoke all on function private.join_label_parts(text, text) from public, anon, authenticated;
revoke all on function private.service_total_for(jsonb) from public, anon, authenticated;
revoke all on function private.insert_order_services(uuid, jsonb) from public, anon, authenticated;
revoke all on function private.apply_delivery_extras(jsonb, public.payment_method, numeric, boolean) from public, anon, authenticated;
