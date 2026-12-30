-- POS barcode/SKU scan refinement:
--   - Scanning an exact variant SKU/barcode/GTIN returns that exact variant (exact_code_match = true).
--   - Scanning a variant product's base SKU/barcode/GTIN returns all its active variants for choice.
--   - Non-variant products keep returning single exact rows. Prefix/substring search stays in the grid.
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
    select jsonb_agg(row_to_json(s) order by s.exact_code_match desc, s.sort_order asc, s.variant_label asc) from (
      select p.id as product_id,
             v.id as variant_id,
             coalesce(v.label, '') as variant_label,
             p.name as product_name,
             b.name as brand_name,
             coalesce(v.image_url, p.image_url) as image_url,
             coalesce(v.sku, p.sku) as sku,
             coalesce(v.price, p.price) as price,
             coalesce(v.stock, p.stock) as stock,
             p.preorder_enabled,
             case
               when v.id is not null then ((coalesce(v.barcode, '') <> '' and upper(v.barcode) = v_code) or (coalesce(v.gtin, '') <> '' and upper(v.gtin) = v_code) or upper(v.sku) = v_code)
               else ((coalesce(p.barcode, '') <> '' and upper(p.barcode) = v_code) or (coalesce(p.gtin, '') <> '' and upper(p.gtin) = v_code) or upper(p.sku) = v_code)
             end as exact_code_match,
             p.sort_order,
             coalesce(v.sort_order, 0) as variant_sort
      from public.products p
      left join public.brands b on b.id = p.brand_id
      left join public.product_variants v on v.product_id = p.id and v.is_active
     where p.status = 'active'
       and (
         -- Base code (barcode / GTIN / SKU) matches product -> expand to all active variants (or single base row).
         (coalesce(p.barcode, '') <> '' and upper(p.barcode) = v_code)
         or (coalesce(p.gtin, '') <> '' and upper(p.gtin) = v_code)
         or upper(p.sku) = v_code
         -- Exact variant code matches this specific variant only.
         or (v.id is not null and (
           (coalesce(v.barcode, '') <> '' and upper(v.barcode) = v_code)
           or (coalesce(v.gtin, '') <> '' and upper(v.gtin) = v_code)
           or upper(v.sku) = v_code
         ))
       )
     order by exact_code_match desc, p.sort_order asc, v.sort_order asc
     limit 25
    ) s
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_pos_scan(text) from public, anon;
grant execute on function public.admin_pos_scan(text) to authenticated, service_role;
