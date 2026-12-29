-- Preserve variants, tier unit prices and variant labels inside saved cart snapshots.

create or replace function public.save_cart_snapshot(p_phone text, p_items jsonb, p_customer_name text default ''::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
declare
  v_phone text := private.normalize_phone(coalesce(p_phone, ''));
  v_name text := private.clean_text(p_customer_name, 120);
  v_clean_items jsonb := '[]'::jsonb;
  v_subtotal numeric := 0;
  v_item jsonb;
  v_pid uuid;
  v_vid uuid;
  v_qty integer;
  v_price numeric;
  v_pname text;
  v_vlabel text;
  v_sku text;
  v_price_lines jsonb;
  v_existing_id uuid;
  v_existing_token uuid;
  v_token uuid;
  v_exp timestamptz;
  v_signature text;
begin
  perform private.enforce_client_rate_limit('save_cart_ip', 15, 600);
  if v_phone !~ '^0[5-7][0-9]{8}$' then raise exception 'Please enter a valid Algerian mobile number.'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 25 then
    raise exception 'Your bag is empty or too large.';
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' or not private.is_uuid(v_item ->> 'product_id') then
      raise exception 'Invalid product in bag.';
    end if;
    v_pid := (v_item ->> 'product_id')::uuid;
    v_vid := case when nullif(btrim(coalesce(v_item ->> 'variant_id', '')), '') is null then null
                  when private.is_uuid(v_item ->> 'variant_id') then (v_item ->> 'variant_id')::uuid
                  else null end;
    begin
      v_qty := (v_item ->> 'quantity')::integer;
    exception when others then
      raise exception 'Invalid quantity.';
    end;
    if v_qty < 1 or v_qty > 50 then raise exception 'Invalid quantity.'; end if;

    select p.price, p.name, p.sku into v_price, v_pname, v_sku from public.products p where p.id = v_pid and p.status = 'active';
    if not found then raise exception 'A product in your bag is no longer available.'; end if;
    v_vlabel := '';
    if v_vid is not null then
      select v.price, v.label, v.sku into v_price, v_vlabel, v_sku
        from public.product_variants v where v.id = v_vid and v.product_id = v_pid and v.is_active = true;
      if not found then raise exception 'Selected variant is no longer available.'; end if;
    end if;
    v_price := private.tier_unit_price(v_pid, (select price from public.products where id = v_pid), case when v_vid is not null then v_price else null end, v_qty);

    v_clean_items := v_clean_items || jsonb_build_array(jsonb_build_object(
      'product_id', v_pid, 'variant_id', v_vid, 'variant_label', v_vlabel, 'quantity', v_qty, 'unit_price', v_price, 'sku', v_sku
    ));
    v_subtotal := v_subtotal + v_price * v_qty;
  end loop;

  v_subtotal := round(v_subtotal, 2);
  v_signature := (select string_agg(coalesce(e ->> 'variant_id', '') || ':' || (e ->> 'product_id') || ':' || (e ->> 'quantity'), ',' order by (e ->> 'product_id'), (e ->> 'variant_id'))
                  from jsonb_array_elements(v_clean_items) e);

  select id, token into v_existing_id, v_existing_token
    from public.saved_carts
   where phone = v_phone and status = 'open' and expires_at > now()
     and (select string_agg(coalesce(e ->> 'variant_id', '') || ':' || (e ->> 'product_id') || ':' || (e ->> 'quantity'), ',' order by (e ->> 'product_id'), (e ->> 'variant_id'))
          from jsonb_array_elements(items) e) = v_signature
   order by created_at desc limit 1;

  if v_existing_id is not null then
    update public.saved_carts set updated_at = now(), subtotal = v_subtotal, customer_name = case when v_name <> '' then v_name else customer_name end
     where id = v_existing_id
    returning token, expires_at into v_token, v_exp;
  else
    insert into public.saved_carts (phone, customer_name, items, subtotal)
    values (v_phone, v_name, v_clean_items, v_subtotal)
    returning id, token, expires_at into v_existing_id, v_token, v_exp;
  end if;

  return jsonb_build_object(
    'ok', true,
    'token', v_token,
    'cart_path', '/build?saved=' || v_token::text,
    'subtotal', v_subtotal,
    'expires_at', v_exp
  );
end;
$f$;
revoke all on function public.save_cart_snapshot(text, jsonb, text) from public, authenticated;
grant execute on function public.save_cart_snapshot(text, jsonb, text) to anon, service_role;

create or replace function public.get_saved_cart(p_token uuid)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $f$
declare
  r public.saved_carts;
begin
  if p_token is null then return jsonb_build_object('found', false); end if;
  select * into r from public.saved_carts where token = p_token and status <> 'archived' and expires_at > now();
  if not found then return jsonb_build_object('found', false); end if;
  return jsonb_build_object(
    'found', true,
    'customer_name', r.customer_name,
    'subtotal', r.subtotal,
    'expires_at', r.expires_at,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', (e ->> 'product_id')::uuid,
        'quantity', (e ->> 'quantity')::integer,
        'variant_id', case when nullif(coalesce(e ->> 'variant_id', ''), '') is null then null else (e ->> 'variant_id')::uuid end,
        'variant_label', coalesce(e ->> 'variant_label', ''),
        'unit_price', (e ->> 'unit_price')::numeric
      ))
      from jsonb_array_elements(r.items) e
    ), '[]'::jsonb)
  );
end;
$f$;
revoke all on function public.get_saved_cart(uuid) from public, authenticated;
grant execute on function public.get_saved_cart(uuid) to anon, service_role;
