-- Restrict operational inventory data to managers and make stock changes audited.
-- Stock is changed only through the stock/order workflow RPCs, never a direct REST UPDATE.

drop policy if exists "inventory_staff_read" on public.inventory_movements;
drop policy if exists "inventory_manager_read" on public.inventory_movements;
create policy "inventory_manager_read" on public.inventory_movements
for select to authenticated using (public.is_manager());

drop policy if exists "products_staff_read" on public.products;
create policy "products_staff_read" on public.products
for select to authenticated
using (public.is_manager() or (public.is_staff() and status = 'active'));

revoke update on public.products from authenticated;
grant update (
  sku,
  slug,
  name,
  brand_id,
  category_id,
  short_description,
  description,
  specs,
  price,
  compare_at_price,
  cost_price,
  low_stock_threshold,
  image_url,
  gallery,
  use_cases,
  status,
  is_featured,
  is_new,
  warranty_months,
  weight_grams,
  sort_order
) on public.products to authenticated;
