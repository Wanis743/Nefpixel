-- Dashboard metrics include sensitive customer and revenue details: manager access only.
-- Use pg_get_functiondef so the migration preserves the complete existing metric query.
do $$
declare
  v_definition text;
  v_pattern text := 'if[[:space:]]+not[[:space:]]+public\.is_staff\(\)[[:space:]]+then';
begin
  v_definition := pg_get_functiondef('public.get_dashboard_metrics(integer)'::regprocedure);
  if position('if not public.is_staff() then' in lower(v_definition)) = 0 then
    raise exception 'Expected staff authorization guard was not found in get_dashboard_metrics.';
  end if;
  v_definition := regexp_replace(v_definition, v_pattern, 'if not public.is_manager() then', 'i');
  if position('if not public.is_manager() then' in lower(v_definition)) = 0 then
    raise exception 'Could not install the manager-only dashboard authorization guard.';
  end if;
  execute v_definition;
end;
$$;

-- Support staff can moderate reviews, but do not need the full product catalogue.
drop policy if exists "products_staff_read" on public.products;
create policy "products_staff_read" on public.products
for select to authenticated using (public.is_manager());

-- A narrow label-only lookup lets support identify reviewed products without access
-- to cost prices, inventory thresholds, stock levels, supplier data or full product rows.
create or replace function public.get_review_product_names()
returns table (id uuid, name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  return query
    select product.id, product.name
    from public.products as product
    order by product.sort_order, product.name;
end;
$$;

revoke all on function public.get_review_product_names() from public, anon, authenticated;
grant execute on function public.get_review_product_names() to authenticated, service_role;
