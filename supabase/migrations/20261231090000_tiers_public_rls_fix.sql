-- Fix public price-tier RLS for anonymous shoppers:
-- A combined "to anon, authenticated using (... or public.is_staff())" policy is evaluated with
-- is_staff() for anon too, and anon has EXECUTE revoked on is_staff (42501). Split by role.
drop policy if exists product_price_tiers_public_read on public.product_price_tiers;
create policy product_price_tiers_public_read on public.product_price_tiers
  for select to anon
  using (exists (select 1 from public.products p where p.id = product_id and p.status = 'active'));

drop policy if exists product_price_tiers_authenticated_read on public.product_price_tiers;
create policy product_price_tiers_authenticated_read on public.product_price_tiers
  for select to authenticated
  using (exists (select 1 from public.products p where p.id = product_id and p.status = 'active') or public.is_staff());
