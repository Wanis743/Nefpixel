-- NEFPIXEL platform rollout (4/4): catalog bulk operations (status/category/flags/price)
-- and ledger-consistent bulk stock adjustments + transactional per-row CSV product import.

create or replace function public.admin_bulk_update_products(p_ids uuid[], p_patch jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
  v_keys text[];
  v_price_count int := 0;
  v_pct numeric;
  v_fixed numeric;
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  if p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 500 then
    raise exception 'Select between 1 and 500 products.';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or pg_column_size(p_patch) > 10000 then
    raise exception 'Invalid bulk patch.';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_patch) k
    where k not in ('status', 'category_id', 'is_featured', 'is_new', 'price_percent_delta', 'price_delta', 'supplier_id')
  ) then
    raise exception 'Unsupported field in bulk update.';
  end if;
  if (p_patch ? 'price_percent_delta') and (p_patch ? 'price_delta') then
    raise exception 'Choose either percentage or fixed price adjustment, not both.';
  end if;

  if p_patch ? 'status' and coalesce(p_patch ->> 'status', '') not in ('active', 'draft', 'archived') then
    raise exception 'Invalid status.';
  end if;
  if p_patch ? 'category_id' and not exists (select 1 from public.categories where id = (p_patch ->> 'category_id')::uuid) then
    raise exception 'Category not found.';
  end if;
  if p_patch ? 'supplier_id' and nullif(coalesce(p_patch ->> 'supplier_id', ''), '') is not null
     and not exists (select 1 from public.suppliers where id = (p_patch ->> 'supplier_id')::uuid) then
    raise exception 'Supplier not found.';
  end if;
  if p_patch ? 'price_percent_delta' then
    v_pct := (p_patch ->> 'price_percent_delta')::numeric;
    if v_pct < -90 or v_pct > 200 then raise exception 'Percentage change must be between -90%% and +200%%.'; end if;
    v_price_count := v_price_count + 1;
  end if;
  if p_patch ? 'price_delta' then
    v_fixed := (p_patch ->> 'price_delta')::numeric;
    if abs(v_fixed) > 100000000 then raise exception 'Price adjustment out of range.'; end if;
    v_price_count := v_price_count + 1;
  end if;

  update public.products p set
    status = case when p_patch ? 'status' then (p_patch ->> 'status')::public.product_status else p.status end,
    category_id = case when p_patch ? 'category_id' then (p_patch ->> 'category_id')::uuid else p.category_id end,
    is_featured = case when p_patch ? 'is_featured' then (p_patch ->> 'is_featured')::boolean else p.is_featured end,
    is_new = case when p_patch ? 'is_new' then (p_patch ->> 'is_new')::boolean else p.is_new end,
    supplier_id = case when p_patch ? 'supplier_id'
      then case when nullif(coalesce(p_patch ->> 'supplier_id', ''), '') is null then null else (p_patch ->> 'supplier_id')::uuid end
      else p.supplier_id end,
    price = case
      when p_patch ? 'price_percent_delta' then greatest(1, round(p.price * (1 + v_pct / 100.0), 0))
      when p_patch ? 'price_delta' then greatest(0, round(p.price + v_fixed, 2))
      else p.price end,
    updated_at = now()
  where p.id = any(p_ids);

  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'updated', v_n);
end;
$$;
revoke all on function public.admin_bulk_update_products(uuid[], jsonb) from public, anon;
grant execute on function public.admin_bulk_update_products(uuid[], jsonb) to authenticated, service_role;

create or replace function public.admin_bulk_adjust_stock(
  p_adjustments jsonb,
  p_reason text default 'correction',
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason public.movement_reason;
  v_note text := left(private.clean_text(coalesce(p_note, ''), 160), 160);
  v_item jsonb;
  v_pid uuid;
  v_vid uuid;
  v_old int;
  v_new int;
  v_delta int;
  v_count int := 0;
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  v_reason := case when coalesce(p_reason, '') in ('restock', 'damage', 'correction', 'return') then p_reason::public.movement_reason else 'correction'::public.movement_reason end;

  if p_adjustments is null or jsonb_typeof(p_adjustments) <> 'array' or jsonb_array_length(p_adjustments) = 0 or jsonb_array_length(p_adjustments) > 500 then
    raise exception 'Provide between 1 and 500 stock adjustments.';
  end if;

  for v_item in select value from jsonb_array_elements(p_adjustments) loop
    if not private.is_uuid(v_item ->> 'product_id') then raise exception 'Invalid product id in stock adjustment.'; end if;
    v_pid := (v_item ->> 'product_id')::uuid;
    v_vid := case when nullif(coalesce(v_item ->> 'variant_id', ''), '') is null then null else (v_item ->> 'variant_id')::uuid end;

    if v_vid is not null then
      select stock into v_old from public.product_variants where id = v_vid and product_id = v_pid for update;
      if not found then raise exception 'Variant not found for selected product.'; end if;
      if v_item ? 'set_to' and nullif(coalesce(v_item ->> 'set_to', ''), '') is not null then
        v_new := (v_item ->> 'set_to')::int;
      else
        v_new := v_old + coalesce((v_item ->> 'delta')::int, 0);
      end if;
      if v_new < 0 or v_new > 1000000 then raise exception 'Stock cannot be negative or exceed 1,000,000.'; end if;
      update public.product_variants set stock = v_new where id = v_vid;
      v_delta := v_new - v_old;
    else
      select stock into v_old from public.products where id = v_pid for update;
      if not found then raise exception 'Product not found for stock adjustment.'; end if;
      if exists (select 1 from public.product_variants where product_id = v_pid and is_active) then
        raise exception 'Adjust stock per variant for variant-tracked products.';
      end if;
      if v_item ? 'set_to' and nullif(coalesce(v_item ->> 'set_to', ''), '') is not null then
        v_new := (v_item ->> 'set_to')::int;
      else
        v_new := v_old + coalesce((v_item ->> 'delta')::int, 0);
      end if;
      if v_new < 0 or v_new > 1000000 then raise exception 'Stock cannot be negative or exceed 1,000,000.'; end if;
      update public.products set stock = v_new where id = v_pid;
      v_delta := v_new - v_old;
    end if;

    if v_delta <> 0 then
      insert into public.inventory_movements (product_id, variant_id, delta, reason, note, created_by)
      values (v_pid, v_vid, v_delta, v_reason, coalesce(nullif(v_note, ''), 'Bulk stock adjustment'), auth.uid());
    end if;
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('ok', true, 'adjusted', v_count);
end;
$$;
revoke all on function public.admin_bulk_adjust_stock(jsonb, text, text) from public, anon;
grant execute on function public.admin_bulk_adjust_stock(jsonb, text, text) to authenticated, service_role;

-- Per-row atomic CSV import: valid rows commit, failing rows roll back individually and report error.
create or replace function public.admin_import_products(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_idx int := 0;
  v_sku text;
  v_name text;
  v_brand_id uuid;
  v_cat_id uuid;
  v_price numeric;
  v_cmp numeric;
  v_cost numeric;
  v_stock int;
  v_status public.product_status;
  v_slug text;
  v_base_slug text;
  v_gtin text;
  v_existing_id uuid;
  v_old_stock int;
  v_delta int;
  v_created int := 0;
  v_updated int := 0;
  v_failed int := 0;
  v_errors jsonb := '[]'::jsonb;
  v_sd text;
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 500 then
    raise exception 'Import between 1 and 500 rows per batch.';
  end if;

  for v_row in select value from jsonb_array_elements(p_rows) loop
    v_idx := v_idx + 1;
    v_sku := '';
    begin
      if jsonb_typeof(v_row) <> 'object' then raise exception 'Row is not an object.'; end if;
      v_sku := upper(left(btrim(coalesce(v_row ->> 'sku', '')), 80));
      v_name := left(private.clean_text(coalesce(v_row ->> 'name', ''), 200), 200);
      if v_sku = '' or v_sku !~ '^[A-Za-z0-9._/-]{1,80}$' then raise exception 'Invalid or missing SKU.'; end if;
      if char_length(v_name) < 2 then raise exception 'Product name is required (min 2 characters).'; end if;

      -- Brand by UUID, name or slug.
      v_brand_id := null;
      if private.is_uuid(coalesce(v_row ->> 'brand_id', '')) then
        select id into v_brand_id from public.brands where id = (v_row ->> 'brand_id')::uuid;
      end if;
      if v_brand_id is null then
        select id into v_brand_id from public.brands
         where lower(name) = lower(left(btrim(coalesce(v_row ->> 'brand', '')), 100))
            or lower(slug) = lower(left(btrim(coalesce(v_row ->> 'brand', '')), 100))
         limit 1;
      end if;
      if v_brand_id is null then raise exception 'Brand not found: %', left(coalesce(v_row ->> 'brand', ''), 40); end if;

      -- Category by UUID, slug or localized name.
      v_cat_id := null;
      if private.is_uuid(coalesce(v_row ->> 'category_id', '')) then
        select id into v_cat_id from public.categories where id = (v_row ->> 'category_id')::uuid;
      end if;
      if v_cat_id is null then
        select id into v_cat_id from public.categories
         where lower(slug) = lower(btrim(coalesce(v_row ->> 'category', '')))
            or lower(coalesce(name ->> 'fr', '')) = lower(btrim(coalesce(v_row ->> 'category', '')))
            or lower(coalesce(name ->> 'en', '')) = lower(btrim(coalesce(v_row ->> 'category', '')))
         limit 1;
      end if;
      if v_cat_id is null then raise exception 'Category not found: %', left(coalesce(v_row ->> 'category', ''), 40); end if;

      v_price := round((v_row ->> 'price')::numeric, 2);
      if v_price <= 0 or v_price > 1000000000 then raise exception 'Price must be greater than 0.'; end if;
      v_cmp := case when nullif(coalesce(v_row ->> 'compare_at_price', ''), '') is null then null else round((v_row ->> 'compare_at_price')::numeric, 2) end;
      if v_cmp is not null and v_cmp < 0 then raise exception 'compare_at_price cannot be negative.'; end if;
      v_cost := case when nullif(coalesce(v_row ->> 'cost_price', ''), '') is null then 0 else round((v_row ->> 'cost_price')::numeric, 2) end;
      if v_cost < 0 then raise exception 'cost_price cannot be negative.'; end if;
      v_stock := case when nullif(coalesce(v_row ->> 'stock', ''), '') is null then null else (v_row ->> 'stock')::int end;
      if v_stock is not null and (v_stock < 0 or v_stock > 1000000) then raise exception 'Invalid stock quantity.'; end if;

      v_status := case
        when lower(coalesce(v_row ->> 'status', '')) = 'active' then 'active'
        when lower(coalesce(v_row ->> 'status', '')) = 'archived' then 'archived'
        else 'draft'::public.product_status
      end;
      v_gtin := nullif(btrim(coalesce(v_row ->> 'gtin', '')), '');
      if v_gtin is not null and v_gtin !~ '^([0-9]{8}|[0-9]{12,14})$' then raise exception 'GTIN must be 8 or 12–14 digits.'; end if;

      if v_row ? 'image_url' and coalesce(v_row ->> 'image_url', '') <> ''
         and v_row ->> 'image_url' !~ '^https?://[^[:space:]]+$' and v_row ->> 'image_url' !~ '^/[A-Za-z0-9/_.-]+$' then
        raise exception 'image_url must be an http(s) URL or local / path.';
      end if;

      v_sd := left(private.clean_text(coalesce(v_row ->> 'short_description', ''), 300), 300);

      select id into v_existing_id from public.products where lower(sku) = lower(v_sku) limit 1;
      v_base_slug := trim(both '-' from regexp_replace(lower(translate(
        replace(v_name, 'é', 'e'), 'àèìòùç', 'aeiouc'
      )), '[^a-z0-9]+', '-', 'g'));
      v_base_slug := left(v_base_slug, 60);
      v_slug := case when v_base_slug = '' then 'product' else v_base_slug end || '-' || substr(md5(lower(v_sku)), 1, 6);

      if v_existing_id is not null then
        select stock into v_old_stock from public.products where id = v_existing_id for update;
        if v_stock is null then v_stock := v_old_stock; end if;
        v_delta := v_stock - v_old_stock;

        update public.products set
          name = v_name,
          brand_id = v_brand_id,
          category_id = v_cat_id,
          price = v_price,
          compare_at_price = v_cmp,
          cost_price = case when v_cost > 0 then v_cost else cost_price end,
          stock = v_stock,
          status = v_status,
          gtin = coalesce(v_gtin, gtin),
          mpn = case when nullif(coalesce(v_row ->> 'mpn', ''), '') is not null then left(coalesce(v_row ->> 'mpn', ''), 80) else mpn end,
          barcode = case when nullif(coalesce(v_row ->> 'barcode', ''), '') is not null then left(coalesce(v_row ->> 'barcode', ''), 40) else barcode end,
          image_url = case when nullif(coalesce(v_row ->> 'image_url', ''), '') is not null then v_row ->> 'image_url' else image_url end,
          short_description = case when v_sd <> '' then jsonb_build_object('en', v_sd, 'fr', v_sd, 'ar', v_sd) else short_description end,
          warranty_months = case when coalesce(v_row ->> 'warranty_months', '') ~ '^[0-9]{1,3}$' then least(120, (v_row ->> 'warranty_months')::int) else warranty_months end,
          updated_at = now()
        where id = v_existing_id;

        if v_delta <> 0 then
          insert into public.inventory_movements (product_id, delta, reason, note, created_by)
          values (v_existing_id, v_delta, 'correction', 'CSV import stock sync', auth.uid());
        end if;
        v_updated := v_updated + 1;
      else
        v_stock := coalesce(v_stock, 0);
        insert into public.products (
          sku, slug, name, brand_id, category_id, price, compare_at_price, cost_price, stock, status,
          short_description, description, gtin, mpn, barcode, image_url, warranty_months, specs
        ) values (
          v_sku, v_slug, v_name, v_brand_id, v_cat_id, v_price, v_cmp, v_cost, v_stock, v_status,
          jsonb_build_object('en', v_sd, 'fr', v_sd, 'ar', v_sd),
          jsonb_build_object('en', v_sd, 'fr', v_sd, 'ar', v_sd),
          v_gtin, left(coalesce(v_row ->> 'mpn', ''), 80), left(coalesce(v_row ->> 'barcode', ''), 40),
          nullif(coalesce(v_row ->> 'image_url', ''), ''),
          case when coalesce(v_row ->> 'warranty_months', '') ~ '^[0-9]{1,3}$' then least(120, (v_row ->> 'warranty_months')::int) else 12 end,
          '[]'::jsonb
        ) returning id into v_existing_id;

        if v_stock <> 0 and not exists (select 1 from public.inventory_movements where product_id = v_existing_id and reason = 'initial') then
          insert into public.inventory_movements (product_id, delta, reason, note, created_by)
          values (v_existing_id, v_stock, 'initial', 'CSV import opening stock', auth.uid());
        end if;
        v_created := v_created + 1;
      end if;
    exception when others then
      v_failed := v_failed + 1;
      if jsonb_array_length(v_errors) < 200 then
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', v_idx, 'sku', v_sku, 'message', sqlerrm));
      end if;
    end;
  end loop;

  return jsonb_build_object(
    'ok', true, 'total', v_idx, 'created', v_created, 'updated', v_updated, 'failed', v_failed, 'errors', v_errors
  );
end;
$$;
revoke all on function public.admin_import_products(jsonb) from public, anon;
grant execute on function public.admin_import_products(jsonb) to authenticated, service_role;
