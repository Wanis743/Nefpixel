-- NEFPIXEL platform rollout (2/4): unit-level serial tracking + guest warranty lookup,
-- counter POS orders & cash-drawer shifts, purchase orders + receiving + landed cost + cost history,
-- credit notes (Avoir) + partial refunds + stamp duty on documents + accounting export,
-- courier/COD delivery analytics, and search/zero-result analytics.

-- ---------------------------------------------------------------------------
-- 1. Serial units (tracked inventory units with warranty & RMA lifecycle)
-- ---------------------------------------------------------------------------
create table if not exists public.serial_units (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete restrict,
  variant_id uuid references public.product_variants (id) on delete set null,
  serial_number text not null check (char_length(serial_number) between 3 and 80),
  serial_norm text generated always as (upper(btrim(serial_number))) stored,
  status text not null default 'in_stock' check (status in ('in_stock', 'sold', 'in_rma', 'returned', 'scrapped')),
  order_id uuid references public.orders (id) on delete set null,
  order_item_id bigint references public.order_items (id) on delete set null,
  customer_id uuid references public.customers (id) on delete set null,
  customer_phone text not null default '',
  sold_at timestamptz,
  warranty_months integer not null default 0,
  warranty_expires_at timestamptz,
  rma_id uuid references public.rma_requests (id) on delete set null,
  notes text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists serial_units_serial_norm_key on public.serial_units (serial_norm);
create index if not exists serial_units_product_status_idx on public.serial_units (product_id, status);
create index if not exists serial_units_order_item_idx on public.serial_units (order_item_id) where order_item_id is not null;
create index if not exists serial_units_order_idx on public.serial_units (order_id) where order_id is not null;
create index if not exists serial_units_phone_idx on public.serial_units (customer_phone) where customer_phone <> '';

drop trigger if exists serial_units_touch on public.serial_units;
create trigger serial_units_touch before update on public.serial_units
for each row execute function public.set_updated_at();

alter table public.serial_units enable row level security;
drop policy if exists serial_units_staff_read on public.serial_units;
create policy serial_units_staff_read on public.serial_units
  for select to authenticated using (public.is_staff());
revoke all on public.serial_units from public, anon, authenticated;
grant select on public.serial_units to authenticated;

-- Internal helper to clean a list of serial strings (deduped, validated, max count).
create or replace function private.clean_serial_list(p_serials text[], p_max integer default 100)
returns text[]
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  v_s text;
  v_clean text;
  v_out text[] := '{}';
begin
  for v_s in select unnest(coalesce(p_serials, '{}'::text[])) loop
    v_clean := private.clean_text(v_s, 80);
    if v_clean = '' then continue; end if;
    if char_length(v_clean) < 3 then raise exception 'Each serial number must be at least 3 characters.'; end if;
    if v_clean ~ '\s' then raise exception 'Serial numbers cannot contain spaces: %', v_clean; end if;
    if not (v_clean = any(v_out)) then
      v_out := array_append(v_out, v_clean);
    end if;
  end loop;
  if cardinality(v_out) > least(greatest(coalesce(p_max, 100), 1), 500) then
    raise exception 'Too many serial numbers in one request (max %).', p_max;
  end if;
  return v_out;
end;
$$;
revoke all on function private.clean_serial_list(text[], integer) from public, anon, authenticated;

create or replace function public.admin_receive_serials(
  p_product_id uuid,
  p_variant_id uuid,
  p_serials text[],
  p_adjust_stock boolean default true,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_serials text[];
  v_count int;
  v_note text := left(private.clean_text(coalesce(p_note, ''), 160), 160);
  v_stock int;
  s text;
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  if not exists (select 1 from public.products where id = p_product_id) then raise exception 'Product not found.'; end if;
  if p_variant_id is not null and not exists (
    select 1 from public.product_variants where id = p_variant_id and product_id = p_product_id
  ) then raise exception 'Variant does not belong to this product.'; end if;
  if p_variant_id is null and exists (
    select 1 from public.product_variants where product_id = p_product_id and is_active
  ) then raise exception 'This product tracks stock by variant. Select a variant to receive serials.'; end if;

  v_serials := private.clean_serial_list(p_serials, 500);
  v_count := cardinality(v_serials);
  if v_count = 0 then raise exception 'Enter at least one serial number.'; end if;

  if exists (
    select 1 from public.serial_units su
    where su.serial_norm = any(select upper(unnest(v_serials)))
  ) then
    raise exception 'One or more serial numbers already exist in the serial registry.';
  end if;

  if coalesce(p_adjust_stock, true) then
    if p_variant_id is not null then
      update public.product_variants set stock = stock + v_count where id = p_variant_id returning stock into v_stock;
      insert into public.inventory_movements (product_id, variant_id, delta, reason, note, created_by)
      values (p_product_id, p_variant_id, v_count, 'restock', coalesce(nullif(v_note, '') || ' — ', '') || v_count || ' serialized units received', auth.uid());
    else
      update public.products set stock = stock + v_count where id = p_product_id returning stock into v_stock;
      insert into public.inventory_movements (product_id, delta, reason, note, created_by)
      values (p_product_id, v_count, 'restock', coalesce(nullif(v_note, '') || ' — ', '') || v_count || ' serialized units received', auth.uid());
    end if;
  else
    select stock into v_stock from public.products where id = p_product_id;
  end if;

  foreach s in array v_serials loop
    insert into public.serial_units (product_id, variant_id, serial_number, status, notes, created_by)
    values (p_product_id, p_variant_id, s, 'in_stock', v_note, auth.uid());
  end loop;

  return jsonb_build_object('ok', true, 'added', v_count, 'stock', v_stock);
end;
$$;
revoke all on function public.admin_receive_serials(uuid, uuid, text[], boolean, text) from public, anon;
grant execute on function public.admin_receive_serials(uuid, uuid, text[], boolean, text) to authenticated, service_role;

create or replace function public.admin_list_serial_units(
  p_search text default '',
  p_status text default '',
  p_product_id uuid default null,
  p_limit integer default 200
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'product_id', s.product_id, 'variant_id', s.variant_id,
      'serial_number', s.serial_number, 'status', s.status, 'order_id', s.order_id,
      'order_item_id', s.order_item_id, 'order_number', o.order_number,
      'customer_phone', case when public.is_manager() or public.is_staff() then s.customer_phone else '' end,
      'sold_at', s.sold_at, 'warranty_months', s.warranty_months, 'warranty_expires_at', s.warranty_expires_at,
      'rma_id', s.rma_id, 'notes', s.notes, 'created_at', s.created_at,
      'product_name', p.name, 'sku', coalesce(v.sku, p.sku), 'variant_label', coalesce(v.label, '')
    ) order by s.created_at desc, s.serial_number)
    from (
      select * from public.serial_units su
      where (p_product_id is null or su.product_id = p_product_id)
        and (coalesce(p_status, '') = '' or su.status = p_status)
        and (coalesce(p_search, '') = '' or su.serial_norm like '%' || upper(left(p_search, 60)) || '%')
      order by su.created_at desc
      limit greatest(1, least(coalesce(p_limit, 200), 1000))
    ) s
    join public.products p on p.id = s.product_id
    left join public.product_variants v on v.id = s.variant_id
    left join public.orders o on o.id = s.order_id
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_serial_units(text, text, uuid, integer) from public, anon;
grant execute on function public.admin_list_serial_units(text, text, uuid, integer) to authenticated, service_role;

-- Syncs order item serials with serial_units (linking pre-received stock or registering on the fly).
create or replace function public.admin_set_item_serials(p_order_item_id bigint, p_serials text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cleaned text[];
  v_item record;
  v_order public.orders;
  v_s text;
  v_norms text[] := '{}';
  v_existing public.serial_units;
  v_sold_at timestamptz;
  v_status text;
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  select oi.* into v_item from public.order_items oi where oi.id = p_order_item_id for update;
  if not found then raise exception 'Order item not found.'; end if;
  select * into v_order from public.orders where id = v_item.order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if v_order.status = 'cancelled' then raise exception 'Serial numbers cannot be edited on a cancelled order.'; end if;

  v_cleaned := private.clean_serial_list(p_serials, 100);
  if exists (select 1 from unnest(v_cleaned) s group by upper(s) having count(*) > 1) then
    raise exception 'Duplicate serial numbers differing only in letter case.';
  end if;
  v_norms := coalesce(array(select upper(x) from unnest(v_cleaned) x), '{}'::text[]);

  -- Unlink serials removed from this item (refuse if one is currently in an open RMA).
  if exists (
    select 1 from public.serial_units su
    where su.order_item_id = p_order_item_id and not (su.serial_norm = any(v_norms)) and su.status = 'in_rma'
  ) then
    raise exception 'A removed serial number has an open RMA ticket. Close the RMA first.';
  end if;
  delete from public.serial_units
   where order_item_id = p_order_item_id and not (serial_norm = any(v_norms));

  -- Claim pre-received serials for this order item (must match product & variant, in_stock status).
  if cardinality(v_norms) > 0 then
    perform 1 from public.serial_units su
     where su.serial_norm = any(v_norms) order by su.serial_norm for update;
    if exists (
      select 1 from public.serial_units su
      where su.serial_norm = any(v_norms)
        and (
          (su.order_item_id is not null and su.order_item_id <> p_order_item_id)
          or su.product_id is distinct from v_item.product_id
          or (su.order_item_id is null and su.status <> 'in_stock')
          or (su.variant_id is not null and su.variant_id is distinct from v_item.variant_id)
        )
    ) then
      raise exception 'A serial number is already assigned to another order or does not match this product.';
    end if;
  end if;

  v_sold_at := coalesce(v_order.delivered_at, v_order.shipped_at, v_order.created_at);
  v_status := case
    when v_order.status = 'returned' then 'returned'
    when exists (select 1 from public.rma_requests r where r.order_item_id = p_order_item_id and r.status in ('requested', 'received', 'inspecting')) then 'in_rma'
    else 'sold'
  end;

  -- Upsert each serial unit and link to order.
  for v_s in select unnest(v_cleaned) loop
    select * into v_existing from public.serial_units su where su.serial_norm = upper(v_s);
    if found then
      update public.serial_units set
        serial_number = v_s,
        variant_id = coalesce(v_item.variant_id, variant_id),
        status = v_status,
        order_id = v_order.id,
        order_item_id = p_order_item_id,
        customer_id = v_order.customer_id,
        customer_phone = private.normalize_phone(v_order.customer_phone),
        sold_at = coalesce(sold_at, v_sold_at),
        warranty_months = (select warranty_months from public.products where id = v_item.product_id),
        warranty_expires_at = case when (select warranty_months from public.products where id = v_item.product_id) > 0
          then v_sold_at + make_interval(months => (select warranty_months from public.products where id = v_item.product_id)) else null end
      where id = v_existing.id;
    else
      insert into public.serial_units (
        product_id, variant_id, serial_number, status, order_id, order_item_id,
        customer_id, customer_phone, sold_at, warranty_months, warranty_expires_at, created_by
      )
      select
        v_item.product_id, v_item.variant_id, v_s, v_status, v_order.id, p_order_item_id,
        v_order.customer_id, private.normalize_phone(v_order.customer_phone), v_sold_at,
        coalesce(p.warranty_months, 0),
        case when coalesce(p.warranty_months, 0) > 0 then v_sold_at + make_interval(months => p.warranty_months) else null end,
        auth.uid()
      from public.products p where p.id = v_item.product_id;
    end if;
  end loop;

  update public.order_items set serials = to_jsonb(v_cleaned) where id = p_order_item_id;

  return to_jsonb(v_cleaned);
end;
$$;
revoke all on function public.admin_set_item_serials(bigint, text[]) from public, anon, authenticated;
grant execute on function public.admin_set_item_serials(bigint, text[]) to authenticated, service_role;

-- RMA status changes reflect on serial units.
create or replace function public.sync_rma_serial_units()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.order_item_id is null then return new; end if;
  if new.status in ('requested', 'received', 'inspecting') then
    update public.serial_units
       set rma_id = new.id,
           status = case when status = 'sold' then 'in_rma' else status end
     where order_item_id = new.order_item_id and status in ('sold', 'in_rma');
  else
    update public.serial_units
       set status = case when new.status = 'refunded' then 'returned' else 'sold' end
     where rma_id = new.id and status = 'in_rma';
  end if;
  return new;
end;
$$;
drop trigger if exists rma_requests_sync_serials on public.rma_requests;
create trigger rma_requests_sync_serials
after insert or update of status on public.rma_requests
for each row execute function public.sync_rma_serial_units();

-- Guest warranty lookup by serial + purchase phone (rate-limited, anti-enumeration).
create or replace function public.lookup_serial_warranty(p_serial text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_serial text := upper(btrim(private.clean_text(coalesce(p_serial, ''), 80)));
  v_phone text := private.normalize_phone(coalesce(p_phone, ''));
  v_row record;
  v_warranty_status text;
  v_rma record;
  v_generic constant text := 'No warranty record was found for that serial number and phone number.';
begin
  perform private.enforce_client_rate_limit('serial_lookup_ip', 15, 600);
  perform private.enforce_rate_limit('serial_lookup_serial', md5(coalesce(private.request_ip(), 'local') || ':' || left(v_serial, 40)), 6, 3600);

  if v_serial = '' or v_phone !~ '^0[5-7][0-9]{8}$' then
    raise exception '%', v_generic;
  end if;

  select su.*, p.name as product_name, p.sku as product_sku, b.name as brand_name,
         o.order_number, o.delivered_at, o.created_at as order_created_at
    into v_row
    from public.serial_units su
    join public.products p on p.id = su.product_id
    left join public.brands b on b.id = p.brand_id
    left join public.orders o on o.id = su.order_id
   where su.serial_norm = v_serial
     and su.customer_phone = v_phone
     and su.order_id is not null
   limit 1;

  if not found then
    raise exception '%', v_generic;
  end if;

  v_warranty_status := case
    when v_row.status = 'in_rma' then 'in_rma'
    when coalesce(v_row.warranty_months, 0) = 0 or v_row.warranty_expires_at is null then 'none'
    when v_row.warranty_expires_at > now() then 'active'
    else 'expired'
  end;

  select r.reference, r.status, r.customer_note into v_rma
    from public.rma_requests r
   where (r.id = v_row.rma_id or (v_row.order_item_id is not null and r.order_item_id = v_row.order_item_id and r.order_id = v_row.order_id))
   order by r.created_at desc limit 1;

  return jsonb_build_object(
    'found', true,
    'serial_number', v_row.serial_number,
    'product_name', v_row.product_name,
    'sku', v_row.product_sku,
    'brand', coalesce(v_row.brand_name, ''),
    'order_number', v_row.order_number,
    'purchased_at', coalesce(v_row.delivered_at, v_row.order_created_at),
    'warranty_months', coalesce(v_row.warranty_months, 0),
    'warranty_expires_at', v_row.warranty_expires_at,
    'warranty_status', v_warranty_status,
    'unit_status', v_row.status,
    'rma', case when v_rma.reference is not null then jsonb_build_object(
      'reference', v_rma.reference, 'status', v_rma.status, 'customer_note', v_rma.customer_note
    ) else null end
  );
end;
$$;
revoke all on function public.lookup_serial_warranty(text, text) from public, authenticated;
grant execute on function public.lookup_serial_warranty(text, text) to anon, service_role;

-- ---------------------------------------------------------------------------
-- 2. POS cash-drawer shifts and counter sales
-- ---------------------------------------------------------------------------
create table if not exists public.pos_shifts (
  id uuid primary key default gen_random_uuid(),
  opened_by uuid references public.profiles (id) on delete set null,
  opened_at timestamptz not null default now(),
  opening_float numeric(12, 2) not null default 0 check (opening_float >= 0),
  status text not null default 'open' check (status in ('open', 'closed')),
  closed_by uuid references public.profiles (id) on delete set null,
  closed_at timestamptz,
  expected_cash numeric(12, 2),
  counted_cash numeric(12, 2),
  variance numeric(12, 2),
  notes text not null default ''
);

create unique index if not exists pos_shifts_one_open_per_user on public.pos_shifts (opened_by) where status = 'open';
create index if not exists pos_shifts_opened_at_idx on public.pos_shifts (opened_at desc);

alter table public.pos_shifts enable row level security;
drop policy if exists pos_shifts_staff_read on public.pos_shifts;
create policy pos_shifts_staff_read on public.pos_shifts
  for select to authenticated using (public.is_staff());
revoke all on public.pos_shifts from public, anon, authenticated;
grant select on public.pos_shifts to authenticated;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'orders_pos_shift_fk' and conrelid = 'public.orders'::regclass) then
    alter table public.orders add constraint orders_pos_shift_fk
      foreign key (pos_shift_id) references public.pos_shifts (id) on delete set null;
  end if;
end $$;
create index if not exists orders_pos_shift_idx on public.orders (pos_shift_id) where pos_shift_id is not null;

create or replace function private.pos_shift_summary_json(p_shift_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_shift public.pos_shifts;
  v_orders int := 0;
  v_cash numeric := 0;
  v_card numeric := 0;
  v_edahabia numeric := 0;
  v_transfer numeric := 0;
  v_total numeric := 0;
  v_expected numeric := 0;
  v_refunds numeric := 0;
begin
  select * into v_shift from public.pos_shifts where id = p_shift_id;
  if not found then return '{}'::jsonb; end if;

  select count(*)::int,
         coalesce(sum(o.total) filter (where o.payment_method = 'cod' and o.payment_status = 'paid'), 0),
         coalesce(sum(o.total) filter (where o.payment_method = 'cib' and o.payment_status = 'paid'), 0),
         coalesce(sum(o.total) filter (where o.payment_method = 'edahabia' and o.payment_status = 'paid'), 0),
         coalesce(sum(o.total) filter (where o.payment_method = 'bank_transfer' and o.payment_status = 'paid'), 0),
         coalesce(sum(o.total), 0)
    into v_orders, v_cash, v_card, v_edahabia, v_transfer, v_total
    from public.orders o
   where o.pos_shift_id = p_shift_id and o.status <> 'cancelled';

  select coalesce(sum(cn.amount_ttc), 0) into v_refunds
    from public.credit_notes cn
    join public.orders o on o.id = cn.order_id
   where o.pos_shift_id = p_shift_id
     and cn.created_at between v_shift.opened_at and coalesce(v_shift.closed_at, now());

  v_expected := round(v_shift.opening_float + v_cash - v_refunds, 2);

  return jsonb_build_object(
    'orders_count', v_orders,
    'cash_sales', round(v_cash, 2),
    'card_cib_sales', round(v_card, 2),
    'edahabia_sales', round(v_edahabia, 2),
    'transfer_sales', round(v_transfer, 2),
    'total_sales', round(v_total, 2),
    'cash_refunds', round(v_refunds, 2),
    'expected_cash', case when v_shift.status = 'closed' and v_shift.expected_cash is not null then v_shift.expected_cash else v_expected end
  );
end;
$$;
revoke all on function private.pos_shift_summary_json(uuid) from public, anon, authenticated;

create or replace function public.admin_get_current_shift()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shift public.pos_shifts;
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  select * into v_shift from public.pos_shifts where opened_by = auth.uid() and status = 'open' limit 1;
  if not found then
    return jsonb_build_object('open', false, 'shift', null, 'summary', null);
  end if;
  return jsonb_build_object('open', true, 'shift', to_jsonb(v_shift), 'summary', private.pos_shift_summary_json(v_shift.id));
end;
$$;
revoke all on function public.admin_get_current_shift() from public, anon;
grant execute on function public.admin_get_current_shift() to authenticated, service_role;

create or replace function public.admin_open_shift(p_opening_float numeric default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_float numeric := round(coalesce(p_opening_float, 0), 2);
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  if v_float < 0 or v_float > 100000000 then raise exception 'Opening float must be between 0 and 100,000,000 DZD.'; end if;
  if exists (select 1 from public.pos_shifts where opened_by = auth.uid() and status = 'open') then
    raise exception 'You already have an open shift. Close it before opening a new one.';
  end if;
  insert into public.pos_shifts (opened_by, opening_float) values (auth.uid(), v_float) returning id into v_id;
  return jsonb_build_object('open', true, 'shift', (select to_jsonb(s) from public.pos_shifts s where s.id = v_id), 'summary', private.pos_shift_summary_json(v_id));
end;
$$;
revoke all on function public.admin_open_shift(numeric) from public, anon;
grant execute on function public.admin_open_shift(numeric) to authenticated, service_role;

create or replace function public.admin_close_shift(p_shift_id uuid, p_counted_cash numeric, p_notes text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shift public.pos_shifts;
  v_summary jsonb;
  v_expected numeric;
  v_counted numeric := round(coalesce(p_counted_cash, -1), 2);
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  select * into v_shift from public.pos_shifts where id = p_shift_id for update;
  if not found then raise exception 'Shift not found.'; end if;
  if v_shift.opened_by <> auth.uid() and not public.is_manager() then
    raise exception 'You can only close your own shift.' using errcode = '42501';
  end if;
  if v_shift.status <> 'open' then raise exception 'This shift is already closed.'; end if;
  if v_counted < 0 or v_counted > 1000000000 then raise exception 'Enter a valid counted cash amount.'; end if;

  v_summary := private.pos_shift_summary_json(p_shift_id);
  v_expected := (v_summary ->> 'expected_cash')::numeric;

  update public.pos_shifts set
    status = 'closed', closed_by = auth.uid(), closed_at = now(),
    expected_cash = v_expected, counted_cash = v_counted,
    variance = round(v_counted - v_expected, 2),
    notes = left(private.clean_text(coalesce(p_notes, ''), 300), 300)
  where id = p_shift_id;

  return jsonb_build_object(
    'open', false,
    'shift', (select to_jsonb(s) from public.pos_shifts s where s.id = p_shift_id),
    'summary', private.pos_shift_summary_json(p_shift_id)
  );
end;
$$;
revoke all on function public.admin_close_shift(uuid, numeric, text) from public, anon;
grant execute on function public.admin_close_shift(uuid, numeric, text) to authenticated, service_role;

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
  if v_shift_id is not null then
    v_inner := v_inner || jsonb_build_object('pos_shift_id', v_shift_id);
  end if;

  v_result := public.admin_create_order(v_inner);
  return v_result || jsonb_build_object('is_pos', true, 'pos_shift_id', v_shift_id);
end;
$$;
revoke all on function public.admin_pos_create_order(jsonb) from public, anon;
grant execute on function public.admin_pos_create_order(jsonb) to authenticated, service_role;

-- Barcode / SKU instant lookup for POS scanning (staff only).
create or replace function public.admin_pos_scan(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text := upper(btrim(private.clean_text(coalesce(p_code, ''), 80)));
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  if v_code = '' then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(row_to_json(s)) from (
      select p.id as product_id, v.id as variant_id, coalesce(v.label, '') as variant_label,
             p.name as product_name, b.name as brand_name, coalesce(v.image_url, p.image_url) as image_url,
             coalesce(v.sku, p.sku) as sku, coalesce(v.price, p.price) as price,
             coalesce(v.stock, p.stock) as stock, p.preorder_enabled,
             case when v.id is not null then (v.barcode <> '' and v.barcode = v_code) or (v.gtin <> '' and v.gtin = v_code) or upper(v.sku) = v_code
                  else (p.barcode <> '' and p.barcode = v_code) or (coalesce(p.gtin, '') <> '' and p.gtin = v_code) or upper(p.sku) = v_code
             end as exact_code_match
      from public.products p
      left join public.brands b on b.id = p.brand_id
      left join public.product_variants v on v.product_id = p.id and v.is_active
      where p.status = 'active' and (
        (v.id is not null and (
          (v.barcode <> '' and upper(v.barcode) = v_code) or (v.gtin <> '' and upper(v.gtin) = v_code) or upper(v.sku) = v_code
        )) or (v.id is null and (
          (p.barcode <> '' and upper(p.barcode) = v_code) or (coalesce(p.gtin, '') <> '' and upper(p.gtin) = v_code) or upper(p.sku) = v_code
        ))
      )
      order by product_name
      limit 10
    ) s
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_pos_scan(text) from public, anon;
grant execute on function public.admin_pos_scan(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Purchase Orders, receiving with landed cost, and cost history
-- ---------------------------------------------------------------------------
create sequence if not exists public.po_number_seq start 1;
create sequence if not exists public.credit_note_seq start 1;

create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  po_number text not null unique,
  supplier_id uuid not null references public.suppliers (id) on delete restrict,
  status text not null default 'draft' check (status in ('draft', 'ordered', 'partially_received', 'received', 'cancelled')),
  currency text not null default 'DZD' check (currency in ('DZD', 'USD', 'EUR')),
  exchange_rate numeric(12, 4) not null default 1 check (exchange_rate > 0 and exchange_rate <= 10000),
  shipping_cost numeric(12, 2) not null default 0 check (shipping_cost >= 0),
  other_costs numeric(12, 2) not null default 0 check (other_costs >= 0),
  expected_date date,
  ordered_at timestamptz,
  received_at timestamptz,
  supplier_invoice_ref text not null default '',
  notes text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists purchase_orders_supplier_idx on public.purchase_orders (supplier_id, created_at desc);
create index if not exists purchase_orders_status_idx on public.purchase_orders (status, created_at desc);

drop trigger if exists purchase_orders_touch on public.purchase_orders;
create trigger purchase_orders_touch before update on public.purchase_orders
for each row execute function public.set_updated_at();

create table if not exists public.purchase_order_items (
  id bigint generated always as identity primary key,
  po_id uuid not null references public.purchase_orders (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete restrict,
  variant_id uuid references public.product_variants (id) on delete set null,
  quantity_ordered integer not null check (quantity_ordered between 1 and 100000),
  quantity_received integer not null default 0 check (quantity_received >= 0 and quantity_received <= quantity_ordered),
  unit_cost numeric(12, 2) not null check (unit_cost >= 0 and unit_cost <= 1000000000),
  received_cost_dzd numeric(14, 2) not null default 0
);

create unique index if not exists purchase_order_items_unique_line
  on public.purchase_order_items (po_id, product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists purchase_order_items_po_idx on public.purchase_order_items (po_id);

create table if not exists public.product_cost_history (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products (id) on delete cascade,
  variant_id uuid references public.product_variants (id) on delete set null,
  old_cost numeric(12, 2) not null default 0,
  new_cost numeric(12, 2) not null,
  currency text not null default 'DZD',
  exchange_rate numeric(12, 4) not null default 1,
  source text not null default 'po',
  reference text not null default '',
  po_id uuid references public.purchase_orders (id) on delete set null,
  created_by uuid,
  created_at timestamptz not null default now()
);

create index if not exists product_cost_history_product_idx on public.product_cost_history (product_id, created_at desc);

alter table public.purchase_orders enable row level security;
alter table public.purchase_order_items enable row level security;
alter table public.product_cost_history enable row level security;

drop policy if exists purchase_orders_manager_all on public.purchase_orders;
create policy purchase_orders_manager_all on public.purchase_orders
  for all to authenticated using (public.is_manager()) with check (public.is_manager());
drop policy if exists purchase_order_items_manager_all on public.purchase_order_items;
create policy purchase_order_items_manager_all on public.purchase_order_items
  for all to authenticated using (public.is_manager()) with check (public.is_manager());
drop policy if exists product_cost_history_manager_all on public.product_cost_history;
create policy product_cost_history_manager_all on public.product_cost_history
  for all to authenticated using (public.is_manager()) with check (public.is_manager());

revoke all on public.purchase_orders, public.purchase_order_items, public.product_cost_history from public, anon;
grant select, insert, update, delete on public.purchase_orders, public.purchase_order_items, public.product_cost_history to authenticated;

-- Tracks manual cost_price edits (PO updates set a local GUC to avoid double-logging).
create or replace function public.record_manual_cost_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('nefpixel.po_cost_update', true) is distinct from '1'
     and old.cost_price is distinct from new.cost_price then
    insert into public.product_cost_history (product_id, old_cost, new_cost, currency, exchange_rate, source, reference, created_by)
    values (new.id, old.cost_price, new.cost_price, 'DZD', 1, 'manual', 'Catalog cost edit', auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists products_record_manual_cost on public.products;
create trigger products_record_manual_cost
after update of cost_price on public.products
for each row execute function public.record_manual_cost_change();

create or replace function public.admin_save_purchase_order(p_po jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_existing public.purchase_orders;
  v_supplier uuid;
  v_currency text;
  v_rate numeric;
  v_ship numeric;
  v_other numeric;
  v_items jsonb;
  v_item jsonb;
  v_pid uuid;
  v_vid uuid;
  v_qty int;
  v_cost numeric;
  v_has_received boolean;
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  if p_po is null or jsonb_typeof(p_po) <> 'object' or pg_column_size(p_po) > 100000 then
    raise exception 'Invalid purchase order.';
  end if;

  v_id := case when private.is_uuid(coalesce(p_po ->> 'id', '')) then (p_po ->> 'id')::uuid else null end;
  v_currency := upper(coalesce(nullif(private.clean_text(p_po ->> 'currency', 5), ''), 'DZD'));
  if v_currency not in ('DZD', 'USD', 'EUR') then raise exception 'Currency must be DZD, USD or EUR.'; end if;
  v_rate := case when v_currency = 'DZD' then 1 else round(coalesce((p_po ->> 'exchange_rate')::numeric, 0), 4) end;
  if v_rate <= 0 then raise exception 'Exchange rate must be positive.'; end if;
  v_ship := round(coalesce((p_po ->> 'shipping_cost')::numeric, 0), 2);
  v_other := round(coalesce((p_po ->> 'other_costs')::numeric, 0), 2);
  if v_ship < 0 or v_other < 0 then raise exception 'Shipping and other costs cannot be negative.'; end if;

  if v_id is not null then
    select * into v_existing from public.purchase_orders where id = v_id for update;
    if not found then raise exception 'Purchase order not found.'; end if;
    if v_existing.status = 'cancelled' then raise exception 'A cancelled purchase order cannot be edited.'; end if;
    v_has_received := exists (select 1 from public.purchase_order_items where po_id = v_id and quantity_received > 0);
    if v_has_received then
      -- Receiving already started: only header metadata can change, items stay fixed.
      update public.purchase_orders set
        expected_date = case when coalesce(p_po ->> 'expected_date', '') = '' then null else (p_po ->> 'expected_date')::date end,
        notes = left(private.clean_text(coalesce(p_po ->> 'notes', ''), 1000), 1000),
        supplier_invoice_ref = left(private.clean_text(coalesce(p_po ->> 'supplier_invoice_ref', ''), 80), 80)
      where id = v_id;
      return v_id;
    end if;
  end if;

  v_supplier := (p_po ->> 'supplier_id')::uuid;
  if not exists (select 1 from public.suppliers where id = v_supplier) then
    raise exception 'Please choose a valid supplier.';
  end if;
  v_items := p_po -> 'items';
  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 or jsonb_array_length(v_items) > 200 then
    raise exception 'A purchase order needs between 1 and 200 line items.';
  end if;

  -- Validate items first (raises before any writes).
  for v_item in select value from jsonb_array_elements(v_items) loop
    if not private.is_uuid(v_item ->> 'product_id') then raise exception 'Invalid PO product.'; end if;
    v_pid := (v_item ->> 'product_id')::uuid;
    v_vid := case when nullif(coalesce(v_item ->> 'variant_id', ''), '') is null then null else (v_item ->> 'variant_id')::uuid end;
    v_qty := (v_item ->> 'quantity_ordered')::int;
    v_cost := round((v_item ->> 'unit_cost')::numeric, 2);
    if v_qty < 1 or v_qty > 100000 or v_cost < 0 then raise exception 'Invalid PO quantity or unit cost.'; end if;
    perform 1 from public.products where id = v_pid;
    if not found then raise exception 'PO product not found.'; end if;
    if v_vid is not null and not exists (select 1 from public.product_variants where id = v_vid and product_id = v_pid) then
      raise exception 'PO variant does not belong to the selected product.';
    end if;
    if v_vid is null and exists (select 1 from public.product_variants where product_id = v_pid and is_active) then
      raise exception 'Select a variant for each variant-tracked product on the PO.';
    end if;
  end loop;

  if v_id is null then
    insert into public.purchase_orders (
      po_number, supplier_id, status, currency, exchange_rate, shipping_cost, other_costs, expected_date, notes, supplier_invoice_ref, created_by
    ) values (
      'PO-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.po_number_seq')::text, 5, '0'),
      v_supplier, 'draft', v_currency, v_rate, v_ship, v_other,
      case when coalesce(p_po ->> 'expected_date', '') = '' then null else (p_po ->> 'expected_date')::date end,
      left(private.clean_text(coalesce(p_po ->> 'notes', ''), 1000), 1000),
      left(private.clean_text(coalesce(p_po ->> 'supplier_invoice_ref', ''), 80), 80),
      auth.uid()
    ) returning id into v_id;
  else
    update public.purchase_orders set
      supplier_id = v_supplier, currency = v_currency, exchange_rate = v_rate,
      shipping_cost = v_ship, other_costs = v_other,
      expected_date = case when coalesce(p_po ->> 'expected_date', '') = '' then null else (p_po ->> 'expected_date')::date end,
      notes = left(private.clean_text(coalesce(p_po ->> 'notes', ''), 1000), 1000),
      supplier_invoice_ref = left(private.clean_text(coalesce(p_po ->> 'supplier_invoice_ref', ''), 80), 80)
    where id = v_id;
    delete from public.purchase_order_items where po_id = v_id and quantity_received = 0;
  end if;

  for v_item in select value from jsonb_array_elements(v_items) loop
    v_pid := (v_item ->> 'product_id')::uuid;
    v_vid := case when nullif(coalesce(v_item ->> 'variant_id', ''), '') is null then null else (v_item ->> 'variant_id')::uuid end;
    insert into public.purchase_order_items (po_id, product_id, variant_id, quantity_ordered, unit_cost)
    values (v_id, v_pid, v_vid, (v_item ->> 'quantity_ordered')::int, round((v_item ->> 'unit_cost')::numeric, 2))
    on conflict (po_id, product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)) do nothing;
  end loop;

  return v_id;
end;
$$;
revoke all on function public.admin_save_purchase_order(jsonb) from public, anon;
grant execute on function public.admin_save_purchase_order(jsonb) to authenticated, service_role;

create or replace function public.admin_set_purchase_order_status(p_po_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_po public.purchase_orders;
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  select * into v_po from public.purchase_orders where id = p_po_id for update;
  if not found then raise exception 'Purchase order not found.'; end if;
  if p_status = 'ordered' and v_po.status = 'draft' then
    if not exists (select 1 from public.purchase_order_items where po_id = p_po_id) then raise exception 'PO has no items.'; end if;
    update public.purchase_orders set status = 'ordered', ordered_at = coalesce(ordered_at, now()) where id = p_po_id;
  elsif p_status = 'cancelled' and v_po.status in ('draft', 'ordered', 'partially_received') then
    if exists (select 1 from public.purchase_order_items where po_id = p_po_id and quantity_received > 0) then
      raise exception 'Cannot cancel a purchase order that already has received items.';
    end if;
    update public.purchase_orders set status = 'cancelled' where id = p_po_id;
  else
    raise exception 'Invalid purchase order status transition (% -> %).', v_po.status, p_status;
  end if;
  return jsonb_build_object('id', p_po_id, 'status', p_status);
end;
$$;
revoke all on function public.admin_set_purchase_order_status(uuid, text) from public, anon;
grant execute on function public.admin_set_purchase_order_status(uuid, text) to authenticated, service_role;

create or replace function public.admin_receive_purchase_order(
  p_po_id uuid,
  p_receipts jsonb,
  p_cost_mode text default 'weighted'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_po public.purchase_orders;
  v_r jsonb;
  v_item public.purchase_order_items;
  v_qty int;
  v_goods_total numeric;
  v_extra_ratio numeric;
  v_landed_dzd numeric;
  v_landed_exact numeric;
  v_old_stock int;
  v_old_cost numeric;
  v_new_cost numeric;
  v_serials text[];
  v_all_received boolean;
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  if p_cost_mode not in ('weighted', 'last') then raise exception 'Cost mode must be weighted or last.'; end if;
  select * into v_po from public.purchase_orders where id = p_po_id for update;
  if not found then raise exception 'Purchase order not found.'; end if;
  if v_po.status not in ('draft', 'ordered', 'partially_received') then
    raise exception 'Cannot receive against a % purchase order.', v_po.status;
  end if;
  if p_receipts is null or jsonb_typeof(p_receipts) <> 'array' or jsonb_array_length(p_receipts) = 0 then
    raise exception 'Enter at least one receipt line.';
  end if;

  select coalesce(sum(quantity_ordered * unit_cost), 0) into v_goods_total
    from public.purchase_order_items where po_id = p_po_id;
  v_extra_ratio := case when v_goods_total > 0 then (v_po.shipping_cost + v_po.other_costs) / v_goods_total else 0 end;

  for v_r in select value from jsonb_array_elements(p_receipts) loop
    select * into v_item from public.purchase_order_items
     where id = (v_r ->> 'po_item_id')::bigint and po_id = p_po_id for update;
    if not found then raise exception 'PO line not found on this purchase order.'; end if;
    v_qty := (v_r ->> 'qty')::int;
    if v_qty is null or v_qty < 1 then continue; end if;
    if v_item.quantity_received + v_qty > v_item.quantity_ordered then
      raise exception 'Receiving % units exceeds the remaining ordered quantity (%).', v_qty, (v_item.quantity_ordered - v_item.quantity_received);
    end if;

    v_landed_exact := v_item.unit_cost * (1 + v_extra_ratio) * v_po.exchange_rate;
    v_landed_dzd := round(v_landed_exact, 2);

    -- Lock product row & compute cost.
    select stock, cost_price into v_old_stock, v_old_cost from public.products where id = v_item.product_id for update;
    v_new_cost := case
      when p_cost_mode = 'last' or v_old_stock + v_qty <= 0 then v_landed_dzd
      else round((v_old_stock * v_old_cost + v_qty * v_landed_exact) / (v_old_stock + v_qty), 2)
    end;

    perform set_config('nefpixel.po_cost_update', '1', true);
    if v_item.variant_id is not null then
      update public.product_variants set stock = stock + v_qty, cost_price = v_landed_dzd
       where id = v_item.variant_id;
    else
      update public.products set stock = stock + v_qty where id = v_item.product_id;
    end if;
    update public.products set
      cost_price = v_new_cost,
      supplier_id = coalesce(supplier_id, v_po.supplier_id)
    where id = v_item.product_id;
    perform set_config('nefpixel.po_cost_update', '0', true);

    insert into public.inventory_movements (product_id, variant_id, delta, reason, note, created_by)
    values (v_item.product_id, v_item.variant_id, v_qty, 'restock', 'PO ' || v_po.po_number, auth.uid());

    update public.purchase_order_items
       set quantity_received = quantity_received + v_qty,
           received_cost_dzd = received_cost_dzd + round(v_landed_exact * v_qty, 2)
     where id = v_item.id;

    insert into public.product_cost_history (
      product_id, variant_id, old_cost, new_cost, currency, exchange_rate, source, reference, po_id, created_by
    ) values (
      v_item.product_id, v_item.variant_id, v_old_cost, v_new_cost, v_po.currency, v_po.exchange_rate,
      'po', v_po.po_number || ' (landed ' || trim(to_char(v_landed_dzd, 'FM999999990.00')) || ' DZD/u)', p_po_id, auth.uid()
    );

    -- Optional serial numbers for this receipt batch (1 per unit).
    if jsonb_typeof(v_r -> 'serials') = 'array' and jsonb_array_length(v_r -> 'serials') > 0 then
      select array_agg(x) into v_serials from jsonb_array_elements_text(v_r -> 'serials') x;
      if cardinality(v_serials) <> v_qty then
        raise exception 'Serial count (%) must match received quantity (%) on PO line %.', cardinality(v_serials), v_qty, v_item.id;
      end if;
      v_serials := private.clean_serial_list(v_serials, 500);
      if cardinality(v_serials) <> v_qty then
        raise exception 'Duplicate serial numbers in receipt for PO line %.', v_item.id;
      end if;
      if exists (select 1 from public.serial_units su where su.serial_norm = any(array(select upper(s) from unnest(v_serials) s))) then
        raise exception 'One or more serial numbers in this receipt already exist.';
      end if;
      insert into public.serial_units (product_id, variant_id, serial_number, status, notes, created_by)
      select v_item.product_id, v_item.variant_id, s, 'in_stock', 'Received on PO ' || v_po.po_number, auth.uid()
      from unnest(v_serials) s;
    end if;
  end loop;

  select bool_and(quantity_received >= quantity_ordered) into v_all_received
    from public.purchase_order_items where po_id = p_po_id;

  update public.purchase_orders set
    status = case when coalesce(v_all_received, false) then 'received' else 'partially_received' end,
    ordered_at = coalesce(ordered_at, now()),
    received_at = case when coalesce(v_all_received, false) then coalesce(received_at, now()) else received_at end
  where id = p_po_id;

  return public.admin_get_purchase_order(p_po_id);
end;
$$;
revoke all on function public.admin_receive_purchase_order(uuid, jsonb, text) from public, anon;
grant execute on function public.admin_receive_purchase_order(uuid, jsonb, text) to authenticated, service_role;

create or replace function public.admin_get_purchase_order(p_po_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_po jsonb;
  v_items jsonb;
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  select to_jsonb(po) || jsonb_build_object('supplier_name', s.name, 'supplier_phone', s.phone)
    into v_po
    from public.purchase_orders po
    left join public.suppliers s on s.id = po.supplier_id
   where po.id = p_po_id;
  if v_po is null then raise exception 'Purchase order not found.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id, 'po_id', i.po_id, 'product_id', i.product_id, 'variant_id', i.variant_id,
    'quantity_ordered', i.quantity_ordered, 'quantity_received', i.quantity_received, 'unit_cost', i.unit_cost,
    'received_cost_dzd', i.received_cost_dzd,
    'product_name', p.name, 'product_sku', p.sku, 'variant_label', coalesce(v.label, ''),
    'current_stock', p.stock, 'current_cost_price', p.cost_price, 'warranty_months', p.warranty_months
  ) order by i.id), '[]'::jsonb)
    into v_items
    from public.purchase_order_items i
    join public.products p on p.id = i.product_id
    left join public.product_variants v on v.id = i.variant_id
   where i.po_id = p_po_id;

  return jsonb_build_object('po', v_po, 'items', v_items);
end;
$$;
revoke all on function public.admin_get_purchase_order(uuid) from public, anon;
grant execute on function public.admin_get_purchase_order(uuid) to authenticated, service_role;

create or replace function public.admin_list_purchase_orders(
  p_status text default '',
  p_supplier_id uuid default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', po.id, 'po_number', po.po_number, 'supplier_id', po.supplier_id, 'supplier_name', s.name,
      'status', po.status, 'currency', po.currency, 'exchange_rate', po.exchange_rate,
      'shipping_cost', po.shipping_cost, 'other_costs', po.other_costs,
      'expected_date', po.expected_date, 'supplier_invoice_ref', po.supplier_invoice_ref, 'notes', po.notes,
      'created_at', po.created_at, 'updated_at', po.updated_at, 'ordered_at', po.ordered_at, 'received_at', po.received_at,
      'ordered_units', coalesce(x.ordered_units, 0), 'received_units', coalesce(x.received_units, 0),
      'total_goods', coalesce(x.total_goods, 0), 'total_goods_dzd', round(coalesce(x.total_goods, 0) * po.exchange_rate, 2),
      'match_status', case
        when po.status = 'cancelled' then 'cancelled'
        when coalesce(x.received_units, 0) > 0 and po.supplier_invoice_ref = '' then 'missing_invoice'
        when po.status = 'received' and po.supplier_invoice_ref <> '' then 'matched'
        else 'open'
      end
    ) order by po.created_at desc)
    from (
      select * from public.purchase_orders
      where (coalesce(p_status, '') = '' or status = p_status)
        and (p_supplier_id is null or supplier_id = p_supplier_id)
      order by created_at desc
      limit greatest(1, least(coalesce(p_limit, 100), 500))
    ) po
    left join public.suppliers s on s.id = po.supplier_id
    left join lateral (
      select sum(quantity_ordered)::int as ordered_units, sum(quantity_received)::int as received_units,
             sum(quantity_ordered * unit_cost) as total_goods
        from public.purchase_order_items where po_id = po.id
    ) x on true
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_purchase_orders(text, uuid, integer) from public, anon;
grant execute on function public.admin_list_purchase_orders(text, uuid, integer) to authenticated, service_role;

create or replace function public.admin_get_cost_history(p_product_id uuid, p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(h)) from (
      select h.id, h.product_id, h.variant_id, h.old_cost, h.new_cost, h.currency, h.exchange_rate, h.source, h.reference, h.po_id, h.created_at,
             v.label as variant_label
        from public.product_cost_history h
        left join public.product_variants v on v.id = h.variant_id
       where h.product_id = p_product_id
       order by h.created_at desc, h.id desc
       limit greatest(1, least(coalesce(p_limit, 20), 200))
    ) h
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_get_cost_history(uuid, integer) from public, anon;
grant execute on function public.admin_get_cost_history(uuid, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Credit notes (Avoir), partial refunds, documents & accounting export
-- ---------------------------------------------------------------------------
create table if not exists public.credit_notes (
  id uuid primary key default gen_random_uuid(),
  credit_note_number text not null unique,
  order_id uuid not null references public.orders (id) on delete restrict,
  amount_ttc numeric(12, 2) not null check (amount_ttc > 0),
  tax_base numeric(12, 2) not null default 0,
  tax_amount numeric(12, 2) not null default 0,
  timbre_amount numeric(12, 2) not null default 0,
  reason text not null default '',
  items jsonb not null default '[]'::jsonb,
  restock boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now()
);

create index if not exists credit_notes_order_idx on public.credit_notes (order_id, created_at desc);
create index if not exists credit_notes_created_idx on public.credit_notes (created_at desc);

alter table public.credit_notes enable row level security;
drop policy if exists credit_notes_staff_read on public.credit_notes;
create policy credit_notes_staff_read on public.credit_notes
  for select to authenticated using (public.is_staff());
revoke all on public.credit_notes from public, anon, authenticated;
grant select on public.credit_notes to authenticated;

create or replace function private.build_credit_note_document(p_cn public.credit_notes)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_s public.store_settings;
  v_items jsonb;
  v_timbre numeric := coalesce(p_cn.timbre_amount, 0);
begin
  select * into v_order from public.orders where id = p_cn.order_id;
  select * into v_s from public.store_settings where id = 1;

  v_items := case when jsonb_array_length(coalesce(p_cn.items, '[]'::jsonb)) > 0
    then p_cn.items
    else jsonb_build_array(jsonb_build_object(
      'name', 'Avoir — commande ' || v_order.order_number,
      'sku', '', 'brand', '', 'qty', 1, 'unit_price', p_cn.amount_ttc, 'line_total', p_cn.amount_ttc
    )) end;

  return jsonb_build_object(
    'doc_type', 'credit_note',
    'doc_number', p_cn.credit_note_number,
    'issued_at', p_cn.created_at,
    'valid_until', null,
    'order_number', v_order.order_number,
    'order_status', v_order.status,
    'created_at', v_order.created_at,
    'reason', p_cn.reason,
    'store', jsonb_build_object(
      'store_name', v_s.store_name, 'legal_name', v_s.legal_name,
      'address', v_s.address, 'contact_phone', coalesce(nullif(v_s.contact_phone, ''), v_s.legal_phone),
      'contact_email', coalesce(nullif(v_s.contact_email, ''), v_s.legal_email),
      'rc_number', v_s.rc_number, 'nif_number', v_s.nif_number,
      'nis_number', v_s.nis_number, 'ai_number', v_s.ai_number,
      'currency', v_s.currency, 'tax_enabled', v_s.tax_enabled, 'tax_rate_percent', v_s.tax_rate_percent
    ),
    'customer', jsonb_build_object(
      'full_name', v_order.customer_name, 'phone', v_order.customer_phone, 'email', v_order.customer_email,
      'wilaya_code', v_order.wilaya_code, 'wilaya_name', v_order.wilaya_name, 'city_name', v_order.city_name,
      'address', v_order.address, 'delivery_method', v_order.delivery_method
    ),
    'items', v_items,
    'totals', jsonb_build_object(
      'subtotal', p_cn.tax_base + p_cn.tax_amount,
      'discount_total', 0, 'promo_code', null,
      'delivery_fee', 0, 'total', p_cn.amount_ttc,
      'tax_enabled', v_s.tax_enabled and v_s.tax_rate_percent > 0,
      'tax_rate_percent', v_s.tax_rate_percent,
      'tax_base', p_cn.tax_base, 'tax_amount', p_cn.tax_amount,
      'timbre_amount', v_timbre,
      'refunded_amount', p_cn.amount_ttc
    ),
    'payment', jsonb_build_object('method', v_order.payment_method, 'status', v_order.payment_status, 'refunded_amount', v_order.refunded_amount),
    'carrier', v_order.carrier, 'tracking_number', v_order.tracking_number,
    'notes', nullif(p_cn.reason, '')
  );
end;
$$;
revoke all on function private.build_credit_note_document(public.credit_notes) from public, anon, authenticated;

create or replace function public.admin_create_credit_note(
  p_order_id uuid,
  p_amount_ttc numeric,
  p_reason text default '',
  p_restock boolean default false,
  p_items jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_s public.store_settings;
  v_amount numeric := round(coalesce(p_amount_ttc, 0), 2);
  v_timbre numeric := 0;
  v_goods numeric;
  v_base numeric;
  v_tax numeric;
  v_number text;
  v_id uuid;
  v_it jsonb;
  v_oi record;
  v_qty int;
  v_restore int;
  v_saved_items jsonb := '[]'::jsonb;
  v_cn public.credit_notes;
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if v_order.status = 'cancelled' then raise exception 'Cannot issue a credit note on a cancelled order.'; end if;

  if v_amount <= 0 then raise exception 'Refund amount must be greater than zero.'; end if;
  if v_amount > round(v_order.total - coalesce(v_order.refunded_amount, 0), 2) then
    raise exception 'Refund amount exceeds the remaining refundable balance (% DZD).', round(v_order.total - coalesce(v_order.refunded_amount, 0), 2);
  end if;

  select * into v_s from public.store_settings where id = 1;
  v_timbre := least(
    v_amount,
    case
      when coalesce(v_order.timbre_amount, 0) <= 0 then 0
      when v_amount >= round(v_order.total - coalesce(v_order.refunded_amount, 0), 2) then
        greatest(0, v_order.timbre_amount - coalesce((
          select sum(cn.timbre_amount) from public.credit_notes cn where cn.order_id = v_order.id
        ), 0))
      else round(v_order.timbre_amount * (v_amount / greatest(1, v_order.total)), 2)
    end
  );
  v_goods := round(v_amount - v_timbre, 2);
  if v_s.tax_enabled and v_s.tax_rate_percent > 0 then
    v_base := round(v_goods / (1 + v_s.tax_rate_percent / 100), 2);
    v_tax := round(v_goods - v_base, 2);
  else
    v_base := v_goods;
    v_tax := 0;
  end if;

  if p_restock and jsonb_typeof(coalesce(p_items, '[]'::jsonb)) = 'array' then
    for v_it in select value from jsonb_array_elements(p_items) loop
      begin
        v_qty := (v_it ->> 'quantity')::int;
      exception when others then
        raise exception 'Invalid return quantity.';
      end;
      if v_qty is null or v_qty <= 0 then continue; end if;
      select oi.*, (select order_number from public.orders where id = oi.order_id) as onum
        into v_oi from public.order_items oi
       where oi.id = (v_it ->> 'order_item_id')::bigint and oi.order_id = v_order.id
       for update;
      if not found then raise exception 'Order item does not belong to this order.'; end if;
      if coalesce(v_oi.is_preorder, false) then continue; end if;
      v_restore := least(v_qty, greatest(0, v_oi.quantity - coalesce(v_oi.restocked_qty, 0)));
      if v_restore <= 0 then continue; end if;
      perform private.apply_line_stock(
        jsonb_build_object(
          'product_id', v_oi.product_id, 'variant_id', v_oi.variant_id, 'quantity', v_restore,
          'stock_components', case
            when jsonb_typeof(v_oi.stock_components) = 'array' and jsonb_array_length(v_oi.stock_components) > 0 and v_oi.quantity > 0
            then coalesce((
              select jsonb_agg(jsonb_build_object(
                'product_id', c.value -> 'product_id',
                'quantity', greatest(1, floor((c.value ->> 'quantity')::numeric * v_restore / v_oi.quantity))::int
              )) from jsonb_array_elements(v_oi.stock_components) c
            ), '[]'::jsonb)
            else '[]'::jsonb end
        ),
        1, 'return'::public.movement_reason, 'Credit note partial return', v_order.id, auth.uid()
      );
      update public.order_items
         set restocked_qty = restocked_qty + v_restore, refunded_qty = coalesce(refunded_qty, 0) + v_restore
       where id = v_oi.id;
      update public.serial_units set status = 'returned'
       where order_item_id = v_oi.id and status in ('sold', 'returned') and v_oi.restocked_qty + v_restore >= v_oi.quantity;
      v_saved_items := v_saved_items || jsonb_build_array(jsonb_build_object(
        'order_item_id', v_oi.id, 'product_name', v_oi.product_name, 'sku', v_oi.product_sku,
        'variant_label', coalesce(v_oi.variant_label, ''),
        'quantity', v_restore, 'unit_price', v_oi.unit_price, 'line_total', round(v_oi.unit_price * v_restore, 2)
      ));
    end loop;
  end if;

  v_number := 'AV-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.credit_note_seq')::text, 5, '0');

  insert into public.credit_notes (
    credit_note_number, order_id, amount_ttc, tax_base, tax_amount, timbre_amount, reason, items, restock, created_by
  ) values (
    v_number, v_order.id, v_amount, v_base, v_tax, v_timbre,
    left(private.clean_text(coalesce(p_reason, ''), 500), 500), v_saved_items, coalesce(p_restock, false), auth.uid()
  ) returning id into v_id;

  update public.orders set
    refunded_amount = round(coalesce(refunded_amount, 0) + v_amount, 2),
    payment_status = case
      when round(coalesce(refunded_amount, 0) + v_amount, 2) >= total - 0.005 then 'refunded'::public.payment_status
      else payment_status end,
    updated_at = now()
  where id = v_order.id;

  insert into public.order_events (order_id, status, note, customer_note, created_by)
  values (
    v_order.id, null,
    'Credit note ' || v_number || ' for ' || trim(to_char(v_amount, 'FM999999990.00')) || ' DZD' || case when coalesce(p_reason, '') <> '' then ': ' || left(p_reason, 120) else '' end,
    'A refund of ' || trim(to_char(v_amount, 'FM999999990')) || ' DZD was issued on credit note ' || v_number || '.',
    auth.uid()
  );

  select * into v_cn from public.credit_notes where id = v_id;
  return private.build_credit_note_document(v_cn);
end;
$$;
revoke all on function public.admin_create_credit_note(uuid, numeric, text, boolean, jsonb) from public, anon;
grant execute on function public.admin_create_credit_note(uuid, numeric, text, boolean, jsonb) to authenticated, service_role;

create or replace function public.admin_list_credit_notes(p_order_id uuid default null, p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', cn.id, 'credit_note_number', cn.credit_note_number, 'order_id', cn.order_id,
      'order_number', o.order_number, 'amount_ttc', cn.amount_ttc, 'tax_base', cn.tax_base,
      'tax_amount', cn.tax_amount, 'timbre_amount', cn.timbre_amount, 'reason', cn.reason,
      'restock', cn.restock, 'created_at', cn.created_at
    ) order by cn.created_at desc)
    from public.credit_notes cn
    join public.orders o on o.id = cn.order_id
    where (p_order_id is null or cn.order_id = p_order_id)
    limit greatest(1, least(coalesce(p_limit, 100), 1000))
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_credit_notes(uuid, integer) from public, anon;
grant execute on function public.admin_list_credit_notes(uuid, integer) to authenticated, service_role;

create or replace function public.admin_get_credit_note_document(p_credit_note_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cn public.credit_notes;
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  select * into v_cn from public.credit_notes where id = p_credit_note_id;
  if not found then raise exception 'Credit note not found.'; end if;
  return private.build_credit_note_document(v_cn);
end;
$$;
revoke all on function public.admin_get_credit_note_document(uuid) from public, anon;
grant execute on function public.admin_get_credit_note_document(uuid) to authenticated, service_role;

create or replace function public.get_guest_credit_notes(p_order_number text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
begin
  perform private.enforce_client_rate_limit('guest_credit_notes', 20, 600);
  select * into v_order from public.orders
   where upper(order_number) = upper(btrim(coalesce(p_order_number, '')))
     and private.normalize_phone(customer_phone) = private.normalize_phone(coalesce(p_phone, ''));
  if not found then raise exception 'Order not found. Check the order number and phone number.'; end if;

  return coalesce((
    select jsonb_agg(private.build_credit_note_document(cn) order by cn.created_at desc)
    from public.credit_notes cn where cn.order_id = v_order.id
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.get_guest_credit_notes(text, text) from public, authenticated;
grant execute on function public.get_guest_credit_notes(text, text) to anon, service_role;

-- Keep manual payment status updates consistent with refunded_amount tracking.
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
  if not found then raise exception 'Order not found.'; end if;
  if v_order.payment_status = p_payment_status and not (p_payment_status = 'refunded' and coalesce(v_order.refunded_amount, 0) < v_order.total) then
    return jsonb_build_object('id', v_order.id, 'payment_status', v_order.payment_status);
  end if;
  if v_order.status in ('cancelled', 'returned') and p_payment_status = 'paid' then
    raise exception 'A cancelled or returned order cannot be marked as paid.';
  end if;

  update public.orders set
    payment_status = p_payment_status,
    refunded_amount = case
      when p_payment_status = 'refunded' then greatest(coalesce(refunded_amount, 0), total)
      else coalesce(refunded_amount, 0)
    end,
    updated_at = now()
  where id = v_order.id;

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

  return jsonb_build_object('id', v_order.id, 'payment_status', p_payment_status);
end;
$$;
revoke all on function public.admin_update_payment_status(uuid, public.payment_status) from public, anon;
grant execute on function public.admin_update_payment_status(uuid, public.payment_status) to authenticated, service_role;

-- Document builder now includes timbre fiscal, variant labels, and refunded amounts.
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
      'subtotal', p_order.subtotal, 'discount_total', p_order.discount_total, 'promo_code', p_order.promo_code,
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
revoke all on function private.build_order_document(public.orders, text) from public, anon, authenticated;

create or replace function public.admin_accounting_export(p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s public.store_settings;
  v_invoices jsonb;
  v_credits jsonb;
  v_expenses jsonb;
  v_summary jsonb;
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or (p_to - p_from) > 366 then
    raise exception 'Choose a valid date range of at most 366 days.';
  end if;
  select * into v_s from public.store_settings where id = 1;

  select coalesce(jsonb_agg(jsonb_build_object(
    'date', coalesce(o.invoice_issued_at, o.created_at)::date,
    'doc_number', coalesce(o.invoice_number, o.order_number),
    'order_number', o.order_number,
    'customer_name', o.customer_name,
    'customer_phone', o.customer_phone,
    'total_ht', case when v_s.tax_enabled and v_s.tax_rate_percent > 0 then round(greatest(0, o.total - coalesce(o.timbre_amount, 0)) / (1 + v_s.tax_rate_percent / 100), 2) else round(o.total - coalesce(o.timbre_amount, 0), 2) end,
    'vat_amount', case when v_s.tax_enabled and v_s.tax_rate_percent > 0 then round(greatest(0, o.total - coalesce(o.timbre_amount, 0)) - round(greatest(0, o.total - coalesce(o.timbre_amount, 0)) / (1 + v_s.tax_rate_percent / 100), 2), 2) else 0 end,
    'timbre_amount', coalesce(o.timbre_amount, 0),
    'total_ttc', o.total,
    'refunded_amount', coalesce(o.refunded_amount, 0),
    'net_ttc', round(o.total - coalesce(o.refunded_amount, 0), 2),
    'payment_method', o.payment_method,
    'payment_status', o.payment_status,
    'status', o.status,
    'wilaya', o.wilaya_name
  ) order by coalesce(o.invoice_issued_at, o.created_at), o.order_number), '[]'::jsonb)
    into v_invoices
    from (
      select * from public.orders
       where coalesce(invoice_issued_at, created_at)::date between p_from and p_to
         and status <> 'cancelled'
       order by coalesce(invoice_issued_at, created_at)
       limit 20000
    ) o;

  select coalesce(jsonb_agg(jsonb_build_object(
    'date', cn.created_at::date, 'credit_note_number', cn.credit_note_number, 'order_number', o.order_number,
    'customer_name', o.customer_name, 'tax_base', cn.tax_base, 'tax_amount', cn.tax_amount,
    'timbre_amount', cn.timbre_amount, 'amount_ttc', cn.amount_ttc, 'reason', cn.reason
  ) order by cn.created_at), '[]'::jsonb)
    into v_credits
    from (
      select * from public.credit_notes where created_at::date between p_from and p_to order by created_at limit 20000
    ) cn
    join public.orders o on o.id = cn.order_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'expense_date', e.expense_date, 'category', e.category, 'label', e.label, 'amount', e.amount, 'notes', e.notes
  ) order by e.expense_date, e.created_at), '[]'::jsonb)
    into v_expenses
    from (
      select * from public.expenses where expense_date between p_from and p_to order by expense_date limit 20000
    ) e;

  v_summary := jsonb_build_object(
    'invoice_count', jsonb_array_length(v_invoices),
    'sales_ht_total', (select coalesce(sum((r ->> 'total_ht')::numeric), 0) from jsonb_array_elements(v_invoices) r),
    'sales_vat_total', (select coalesce(sum((r ->> 'vat_amount')::numeric), 0) from jsonb_array_elements(v_invoices) r),
    'timbre_total', (select coalesce(sum((r ->> 'timbre_amount')::numeric), 0) from jsonb_array_elements(v_invoices) r),
    'sales_ttc_total', (select coalesce(sum((r ->> 'total_ttc')::numeric), 0) from jsonb_array_elements(v_invoices) r),
    'credit_count', jsonb_array_length(v_credits),
    'credit_vat_total', (select coalesce(sum((r ->> 'tax_amount')::numeric), 0) from jsonb_array_elements(v_credits) r),
    'credit_ttc_total', (select coalesce(sum((r ->> 'amount_ttc')::numeric), 0) from jsonb_array_elements(v_credits) r),
    'expense_total', (select coalesce(sum((r ->> 'amount')::numeric), 0) from jsonb_array_elements(v_expenses) r)
  );

  return jsonb_build_object('from', p_from, 'to', p_to, 'invoices', v_invoices, 'credit_notes', v_credits, 'expenses', v_expenses, 'summary', v_summary);
end;
$$;
revoke all on function public.admin_accounting_export(date, date) from public, anon;
grant execute on function public.admin_accounting_export(date, date) to authenticated, service_role;

-- Track_order adds variant_label, item id/product_id, timbre & refunded amounts (all customer-safe).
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
  perform private.enforce_client_rate_limit('track_ip', 40, 60);

  if v_number !~ '^NP-[0-9]{4}-[A-Z0-9]{5,10}$' or v_phone !~ '^0[5-7][0-9]{8}$' then
    return null;
  end if;

  perform private.enforce_rate_limit('track_order', md5(private.request_ip() || ':' || v_number), 20, 600);

  select * into v_order from public.orders
  where order_number = v_number and private.normalize_phone(customer_phone) = v_phone
  limit 1;
  if not found then return null; end if;

  select * into v_wilaya from public.wilayas where code = v_order.wilaya_code;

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
    'timbre_amount', coalesce(v_order.timbre_amount, 0),
    'refunded_amount', coalesce(v_order.refunded_amount, 0),
    'total', v_order.total,
    'promo_code', v_order.promo_code,
    'invoice_number', coalesce(v_order.invoice_number, ''),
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
        'is_preorder', coalesce(i.is_preorder, false),
        'preorder_eta_days', i.preorder_eta_days,
        'product_name', i.product_name,
        'product_brand', i.product_brand,
        'variant_label', coalesce(i.variant_label, ''),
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
      where e.order_id = v_order.id and (e.status is not null or e.customer_note <> '')
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;
revoke all on function public.track_order(text, text) from public, authenticated;
grant execute on function public.track_order(text, text) to anon, service_role;

-- ---------------------------------------------------------------------------
-- 5. Courier / COD delivery performance analytics (manager+)
-- ---------------------------------------------------------------------------
create or replace function public.get_delivery_analytics(p_days integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 30), 365));
  v_since timestamptz;
  v_summary jsonb;
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  v_since := now() - make_interval(days => v_days);

  select jsonb_build_object(
    'total_orders', count(*),
    'confirmed_orders', count(*) filter (where o.status in ('confirmed', 'processing', 'shipped', 'delivered')),
    'pending_orders', count(*) filter (where o.status = 'pending'),
    'shipped_orders', count(*) filter (where o.status in ('shipped', 'delivered', 'returned')),
    'delivered_orders', count(*) filter (where o.status = 'delivered'),
    'returned_orders', count(*) filter (where o.status = 'returned'),
    'cancelled_orders', count(*) filter (where o.status = 'cancelled'),
    'confirmation_rate_pct', round(100.0 * count(*) filter (where o.status in ('confirmed', 'processing', 'shipped', 'delivered')) / greatest(1, count(*) - count(*) filter (where o.status = 'pending')), 1),
    'delivery_success_rate_pct', round(100.0 * count(*) filter (where o.status = 'delivered') / greatest(1, count(*) filter (where o.status in ('delivered', 'returned'))), 1),
    'return_rate_pct', round(100.0 * count(*) filter (where o.status = 'returned') / greatest(1, count(*) filter (where o.status in ('delivered', 'returned'))), 1),
    'avg_delivery_days', round(coalesce(avg(extract(epoch from (o.delivered_at - o.shipped_at)) / 86400.0) filter (where o.shipped_at is not null and o.delivered_at is not null and o.delivered_at >= o.shipped_at), 0)::numeric, 2),
    'unremitted_cod_total', coalesce(sum(o.total) filter (where o.status = 'delivered' and o.payment_method = 'cod' and o.remittance_id is null), 0),
    'unremitted_cod_orders', count(*) filter (where o.status = 'delivered' and o.payment_method = 'cod' and o.remittance_id is null)
  ) into v_summary
  from public.orders o
  where o.created_at >= v_since;

  return jsonb_build_object(
    'days', v_days,
    'summary', v_summary,
    'by_carrier', coalesce((
      select jsonb_agg(jsonb_build_object(
        'carrier', c.carrier, 'orders', c.orders, 'shipped', c.shipped, 'delivered', c.delivered,
        'returned', c.returned, 'in_transit', c.in_transit,
        'success_rate_pct', round(100.0 * c.delivered / greatest(1, c.delivered + c.returned), 1),
        'return_rate_pct', round(100.0 * c.returned / greatest(1, c.delivered + c.returned), 1),
        'avg_delivery_days', round(coalesce(c.avg_days, 0), 2),
        'unremitted_cod', round(c.unremitted_cod)
      ) order by c.shipped desc, c.orders desc)
      from (
        select coalesce(nullif(btrim(o.carrier), ''), 'Unassigned') as carrier,
               count(*)::int as orders,
               count(*) filter (where o.status in ('shipped', 'delivered', 'returned'))::int as shipped,
               count(*) filter (where o.status = 'delivered')::int as delivered,
               count(*) filter (where o.status = 'returned')::int as returned,
               count(*) filter (where o.status = 'shipped')::int as in_transit,
               avg(extract(epoch from (o.delivered_at - o.shipped_at)) / 86400.0) filter (where o.shipped_at is not null and o.delivered_at is not null and o.delivered_at >= o.shipped_at) as avg_days,
               coalesce(sum(o.total) filter (where o.status = 'delivered' and o.payment_method = 'cod' and o.remittance_id is null), 0) as unremitted_cod
          from public.orders o
         where o.created_at >= v_since
         group by 1
      ) c
      where c.shipped > 0 or c.orders >= 1
    ), '[]'::jsonb),
    'by_wilaya', coalesce((
      select jsonb_agg(jsonb_build_object(
        'wilaya_code', w.wilaya_code, 'wilaya_name', w.wilaya_name,
        'orders', w.orders, 'confirmed', w.confirmed, 'cancelled', w.cancelled,
        'delivered', w.delivered, 'returned', w.returned,
        'cancel_rate_pct', round(100.0 * w.cancelled / greatest(1, w.orders), 1),
        'return_rate_pct', round(100.0 * w.returned / greatest(1, w.delivered + w.returned), 1)
      ) order by w.orders desc, w.wilaya_code)
      from (
        select o.wilaya_code, o.wilaya_name,
               count(*)::int as orders,
               count(*) filter (where o.status in ('confirmed', 'processing', 'shipped', 'delivered'))::int as confirmed,
               count(*) filter (where o.status = 'cancelled')::int as cancelled,
               count(*) filter (where o.status = 'delivered')::int as delivered,
               count(*) filter (where o.status = 'returned')::int as returned
          from public.orders o
         where o.created_at >= v_since
         group by o.wilaya_code, o.wilaya_name
      ) w
    ), '[]'::jsonb),
    'risk_breakdown', coalesce((
      select jsonb_agg(jsonb_build_object(
        'level', r.level, 'orders', r.orders,
        'confirmed_pct', round(100.0 * r.confirmed / greatest(1, r.orders), 1),
        'cancelled_pct', round(100.0 * r.cancelled / greatest(1, r.orders), 1)
      ) order by r.orders desc)
      from (
        select coalesce(nullif(o.cod_risk_level, ''), 'normal') as level,
               count(*)::int as orders,
               count(*) filter (where o.status in ('confirmed', 'processing', 'shipped', 'delivered'))::int as confirmed,
               count(*) filter (where o.status = 'cancelled')::int as cancelled
          from public.orders o where o.created_at >= v_since group by 1
      ) r
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.get_delivery_analytics(integer) from public, anon;
grant execute on function public.get_delivery_analytics(integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Search query logging and zero-result analytics
-- ---------------------------------------------------------------------------
create table if not exists public.search_logs (
  id bigint generated always as identity primary key,
  query text not null,
  normalized text not null,
  results_count integer not null default 0 check (results_count >= 0),
  lang text not null default 'en',
  created_at timestamptz not null default now()
);
create index if not exists search_logs_created_idx on public.search_logs (created_at desc);
create index if not exists search_logs_normalized_idx on public.search_logs (normalized);

alter table public.search_logs enable row level security;
alter table public.search_logs force row level security;
revoke all on public.search_logs from public, anon, authenticated;

create or replace function private.fold_accents(p_text text)
returns text
language sql
immutable
security definer
set search_path = ''
as $$
  select translate(
    replace(replace(lower(coalesce(p_text, '')), 'œ', 'oe'), 'æ', 'ae'),
    'àáâãäåçèéêëìíîïñòóôõöùúûüýÿ',
    'aaaaaaceeeeiiiinooooouuuuyy'
  );
$$;
revoke all on function private.fold_accents(text) from public, anon, authenticated;

create or replace function public.log_search_query(p_query text, p_results_count integer, p_lang text default 'en')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_q text := private.clean_text(coalesce(p_query, ''), 80);
  v_norm text;
begin
  perform private.enforce_client_rate_limit('search_log_ip', 40, 60);
  if char_length(v_q) < 2 then return jsonb_build_object('ok', false); end if;
  v_norm := private.fold_accents(v_q);

  insert into public.search_logs (query, normalized, results_count, lang)
  values (v_q, v_norm, greatest(0, least(coalesce(p_results_count, 0), 100000)), case when p_lang in ('fr', 'en', 'ar') then p_lang else 'en' end);

  if (mod(floor(extract(epoch from clock_timestamp()))::bigint, 53)) = 0 then
    delete from public.search_logs where created_at < now() - interval '90 days';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.log_search_query(text, integer, text) from public, authenticated;
grant execute on function public.log_search_query(text, integer, text) to anon, service_role;

create or replace function public.admin_search_analytics(p_days integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_since timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90)));
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'total_searches', (select count(*) from public.search_logs where created_at >= v_since),
    'zero_result_searches', (select count(*) from public.search_logs where created_at >= v_since and results_count = 0),
    'top_zero_queries', coalesce((
      select jsonb_agg(jsonb_build_object('query', q.sample_query, 'normalized', q.normalized, 'hits', q.hits, 'last_at', q.last_at) order by q.hits desc, q.last_at desc)
      from (
        select normalized, min(query) as sample_query, count(*)::int as hits, max(created_at) as last_at
          from public.search_logs
         where created_at >= v_since and results_count = 0
         group by normalized
         order by count(*) desc, max(created_at) desc
         limit 25
      ) q
    ), '[]'::jsonb),
    'top_queries', coalesce((
      select jsonb_agg(jsonb_build_object('query', q.sample_query, 'normalized', q.normalized, 'hits', q.hits, 'avg_results', round(q.avg_results, 1)) order by q.hits desc)
      from (
        select normalized, min(query) as sample_query, count(*)::int as hits, avg(results_count) as avg_results
          from public.search_logs
         where created_at >= v_since
         group by normalized
         order by count(*) desc
         limit 25
      ) q
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_search_analytics(integer) from public, anon;
grant execute on function public.admin_search_analytics(integer) to authenticated, service_role;
