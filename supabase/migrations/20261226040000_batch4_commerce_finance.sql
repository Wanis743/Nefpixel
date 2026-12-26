-- Batch 4: guides URLs/slugs, Q&A, Click & Collect pickup + contact info, pre-orders ("sur commande"),
-- price-drop alerts, saved-cart recovery, fiscal invoices + quotes + receipts with TVA/RC/NIF,
-- per-customer promo limits & first-order codes, operating expenses & P&L, courier COD remittances,
-- and public newsletter unsubscribe. Fully additive & PGlite-compatible.

-- ============================================================================
-- 1. Store settings: pickup, tax/TVA, quote validity, NIS
-- ============================================================================
alter table public.store_settings
  add column if not exists pickup_enabled boolean not null default true,
  add column if not exists pickup_instructions text not null default '',
  add column if not exists tax_enabled boolean not null default false,
  add column if not exists tax_rate_percent numeric(5,2) not null default 19,
  add column if not exists quote_validity_hours integer not null default 48,
  add column if not exists nis_number text not null default '';

do $s$
begin
  if not exists (select 1 from pg_constraint where conname = 'store_settings_tax_rate_check') then
    alter table public.store_settings add constraint store_settings_tax_rate_check check (tax_rate_percent >= 0 and tax_rate_percent <= 100);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'store_settings_quote_hours_check') then
    alter table public.store_settings add constraint store_settings_quote_hours_check check (quote_validity_hours between 1 and 720);
  end if;
end;
$s$;

grant select (pickup_enabled, pickup_instructions, tax_enabled, tax_rate_percent, quote_validity_hours, nis_number) on public.store_settings to anon, authenticated;
grant update (pickup_enabled, pickup_instructions, tax_enabled, tax_rate_percent, quote_validity_hours, nis_number) on public.store_settings to authenticated;

-- ============================================================================
-- 2. Pre-orders on products & order items; Click & Collect delivery method
-- ============================================================================
alter table public.products
  add column if not exists preorder_enabled boolean not null default false,
  add column if not exists preorder_eta_days integer not null default 10,
  add column if not exists preorder_deposit numeric(12,2) not null default 0;

do $s$
begin
  if not exists (select 1 from pg_constraint where conname = 'products_preorder_eta_check') then
    alter table public.products add constraint products_preorder_eta_check check (preorder_eta_days between 1 and 180);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'products_preorder_deposit_check') then
    alter table public.products add constraint products_preorder_deposit_check check (preorder_deposit >= 0);
  end if;
end;
$s$;

grant select (preorder_enabled, preorder_eta_days, preorder_deposit) on public.products to anon, authenticated;
grant insert (preorder_enabled, preorder_eta_days, preorder_deposit) on public.products to authenticated;
grant update (preorder_enabled, preorder_eta_days, preorder_deposit) on public.products to authenticated;

alter table public.order_items
  add column if not exists is_preorder boolean not null default false,
  add column if not exists preorder_eta_days integer;

alter table public.orders drop constraint if exists orders_delivery_method_check;
alter table public.orders add constraint orders_delivery_method_check check (delivery_method = any (array['home'::text, 'relay'::text, 'pickup'::text]));

-- Fiscal invoice numbering & remittance linkage columns on orders
alter table public.orders
  add column if not exists invoice_number text,
  add column if not exists invoice_issued_at timestamptz;

create sequence if not exists public.invoice_number_seq start with 1001 minvalue 1;
revoke all on sequence public.invoice_number_seq from public, anon, authenticated;

create unique index if not exists orders_invoice_number_uidx on public.orders (invoice_number) where invoice_number is not null;

create or replace function private.assign_invoice_number(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $f$
declare
  v_num text;
begin
  update public.orders
     set invoice_number = 'FA-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.invoice_number_seq')::text, 5, '0'),
         invoice_issued_at = coalesce(invoice_issued_at, now())
   where id = p_order_id and invoice_number is null
  returning invoice_number into v_num;
  if v_num is null then
    select invoice_number into v_num from public.orders where id = p_order_id;
  end if;
  return v_num;
end;
$f$;
revoke all on function private.assign_invoice_number(uuid) from public, anon, authenticated;

create or replace function public.order_invoice_guard()
returns trigger
language plpgsql
set search_path = ''
as $tg$
begin
  if old.invoice_number is not null and new.invoice_number is distinct from old.invoice_number then
    raise exception 'Issued invoice numbers are immutable.';
  end if;
  if new.invoice_number is null
     and (new.status in ('confirmed', 'processing', 'shipped', 'delivered') or new.payment_status = 'paid')
     and new.status <> 'cancelled' then
    new.invoice_number := 'FA-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.invoice_number_seq')::text, 5, '0');
    new.invoice_issued_at := coalesce(new.invoice_issued_at, now());
  end if;
  return new;
end;
$tg$;

drop trigger if exists orders_invoice_guard on public.orders;
create trigger orders_invoice_guard
before update on public.orders
for each row execute function public.order_invoice_guard();

-- ============================================================================
-- 3. Buying guides slugs (for /guides/:slug URLs)
-- ============================================================================
alter table public.buying_guides add column if not exists slug text;

update public.buying_guides
   set slug = trim(both '-' from regexp_replace(lower(coalesce(nullif(title->>'en', ''), nullif(title->>'fr', ''), 'guide-' || substr(id::text, 1, 8))), '[^a-z0-9]+', '-', 'g')) || '-' || substr(id::text, 1, 6)
 where slug is null or btrim(slug) = '';

create or replace function private.slugify_guide(p_text text)
returns text
language sql
immutable
set search_path = ''
as $f$
  select coalesce(nullif(trim(both '-' from regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9]+', '-', 'g')), ''), 'guide');
$f$;

create or replace function public.ensure_guide_slug()
returns trigger
language plpgsql
set search_path = ''
as $tg$
declare
  v_base text;
begin
  if new.id is null then new.id := gen_random_uuid(); end if;
  if new.slug is null or btrim(new.slug) = '' then
    new.slug := private.slugify_guide(coalesce(new.title->>'en', new.title->>'fr', '')) || '-' || substr(new.id::text, 1, 6);
  else
    new.slug := private.slugify_guide(new.slug);
    if exists (select 1 from public.buying_guides g where g.slug = new.slug and g.id <> new.id) then
      new.slug := new.slug || '-' || substr(new.id::text, 1, 6);
    end if;
  end if;
  return new;
end;
$tg$;

drop trigger if exists buying_guides_ensure_slug on public.buying_guides;
create trigger buying_guides_ensure_slug
before insert or update of slug on public.buying_guides
for each row execute function public.ensure_guide_slug();

alter table public.buying_guides alter column slug set default '';
alter table public.buying_guides alter column slug set not null;
create unique index if not exists buying_guides_slug_uidx on public.buying_guides (slug);
grant select (slug) on public.buying_guides to anon, authenticated;
grant insert (slug), update (slug) on public.buying_guides to authenticated;

-- ============================================================================
-- 4. Promo per-customer limits & first-order codes + redemption ledger
-- ============================================================================
alter table public.promotions
  add column if not exists max_uses_per_customer integer,
  add column if not exists first_order_only boolean not null default false;

do $s$
begin
  if not exists (select 1 from pg_constraint where conname = 'promotions_max_per_customer_check') then
    alter table public.promotions add constraint promotions_max_per_customer_check check (max_uses_per_customer is null or max_uses_per_customer > 0);
  end if;
end;
$s$;

grant select (max_uses_per_customer, first_order_only) on public.promotions to authenticated;
grant insert (max_uses_per_customer, first_order_only), update (max_uses_per_customer, first_order_only) on public.promotions to authenticated;

create table if not exists public.promotion_redemptions (
  id bigint generated always as identity primary key,
  promotion_id uuid not null references public.promotions(id) on delete cascade,
  order_id uuid not null unique references public.orders(id) on delete cascade,
  phone text not null,
  created_at timestamptz not null default now()
);
create index if not exists promotion_redemptions_promo_phone_idx on public.promotion_redemptions (promotion_id, phone);

alter table public.promotion_redemptions enable row level security;
drop policy if exists promotion_redemptions_staff_read on public.promotion_redemptions;
create policy promotion_redemptions_staff_read on public.promotion_redemptions
  for select to authenticated using (public.is_staff());
revoke all on public.promotion_redemptions from public, anon;
grant select on public.promotion_redemptions to authenticated;

insert into public.promotion_redemptions (promotion_id, order_id, phone, created_at)
select distinct on (o.id) o.promotion_id, o.id, private.normalize_phone(o.customer_phone), o.created_at
from public.orders o
where o.promotion_id is not null and o.status <> 'cancelled'
on conflict (order_id) do nothing;

create or replace function public.sync_promo_redemption()
returns trigger
language plpgsql
security definer
set search_path = ''
as $tg$
begin
  if tg_op = 'INSERT' then
    if new.promotion_id is not null and new.status <> 'cancelled' then
      insert into public.promotion_redemptions (promotion_id, order_id, phone)
      values (new.promotion_id, new.id, private.normalize_phone(new.customer_phone))
      on conflict (order_id) do nothing;
    end if;
    return new;
  end if;

  if old.promotion_id is not distinct from new.promotion_id then
    if old.status is distinct from 'cancelled' and new.status = 'cancelled' then
      delete from public.promotion_redemptions where order_id = new.id;
      if new.promotion_id is not null then
        update public.promotions set used_count = greatest(0, used_count - 1) where id = new.promotion_id;
      end if;
    elsif old.status = 'cancelled' and new.status <> 'cancelled' then
      insert into public.promotion_redemptions (promotion_id, order_id, phone)
      values (new.promotion_id, new.id, private.normalize_phone(new.customer_phone))
      on conflict (order_id) do nothing;
      if new.promotion_id is not null then
        update public.promotions set used_count = used_count + 1 where id = new.promotion_id;
      end if;
    end if;
  else
    -- Promotion changed on the order: release old, claim new.
    if old.promotion_id is not null and old.status <> 'cancelled' then
      delete from public.promotion_redemptions where order_id = new.id;
      update public.promotions set used_count = greatest(0, used_count - 1) where id = old.promotion_id;
    end if;
    if new.promotion_id is not null and new.status <> 'cancelled' then
      insert into public.promotion_redemptions (promotion_id, order_id, phone)
      values (new.promotion_id, new.id, private.normalize_phone(new.customer_phone))
      on conflict (order_id) do update set promotion_id = excluded.promotion_id, phone = excluded.phone;
      update public.promotions set used_count = used_count + 1 where id = new.promotion_id;
    end if;
  end if;
  return new;
end;
$tg$;

drop trigger if exists orders_promo_redemption_sync on public.orders;
create trigger orders_promo_redemption_sync
after insert or update of status, promotion_id on public.orders
for each row execute function public.sync_promo_redemption();

-- ============================================================================
-- 5. Product Q&A
-- ============================================================================
create table if not exists public.product_questions (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  author_name text not null,
  phone text not null default '',
  question text not null,
  answer text not null default '',
  status text not null default 'pending' check (status in ('pending', 'answered', 'hidden')),
  answered_by uuid,
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists product_questions_product_status_idx on public.product_questions (product_id, status, created_at desc);

alter table public.product_questions enable row level security;
drop policy if exists product_questions_staff_read on public.product_questions;
create policy product_questions_staff_read on public.product_questions
  for select to authenticated using (public.is_staff());
revoke all on public.product_questions from public, anon;
grant select on public.product_questions to authenticated;

create or replace function public.submit_product_question(p_product_id uuid, p_author_name text, p_question text, p_phone text default ''::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
declare
  v_name text := private.clean_text(p_author_name, 80);
  v_q text := private.clean_text(p_question, 600);
  v_phone text := case when coalesce(btrim(p_phone), '') = '' then '' else private.normalize_phone(p_phone) end;
  v_id uuid;
begin
  perform private.enforce_client_rate_limit('question_ip', 5, 600);
  if p_product_id is null or not exists (select 1 from public.products where id = p_product_id and status = 'active') then
    raise exception 'Product not found.';
  end if;
  if length(v_name) < 2 then raise exception 'Please enter your name.'; end if;
  if length(v_q) < 5 or length(v_q) > 600 then raise exception 'Question must be between 5 and 600 characters.'; end if;
  if v_phone <> '' and v_phone !~ '^0[5-7][0-9]{8}$' then raise exception 'Please enter a valid mobile number (or leave it empty).'; end if;

  insert into public.product_questions (product_id, author_name, phone, question)
  values (p_product_id, v_name, v_phone, v_q)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id);
end;
$f$;
revoke all on function public.submit_product_question(uuid, text, text, text) from public, authenticated;
grant execute on function public.submit_product_question(uuid, text, text, text) to anon;

create or replace function public.get_product_questions(p_product_id uuid, p_limit integer default 30)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $f$
begin
  if p_product_id is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', q.id, 'author_name', q.author_name, 'question', q.question,
      'answer', q.answer, 'answered_at', q.answered_at, 'created_at', q.created_at
    ) order by q.answered_at desc nulls last, q.created_at desc)
    from (
      select * from public.product_questions
      where product_id = p_product_id and status = 'answered' and btrim(answer) <> ''
      order by answered_at desc nulls last, created_at desc
      limit least(greatest(coalesce(p_limit, 30), 1), 50)
    ) q
  ), '[]'::jsonb);
end;
$f$;
revoke all on function public.get_product_questions(uuid, integer) from public;
grant execute on function public.get_product_questions(uuid, integer) to anon, authenticated;

create or replace function public.admin_list_questions(p_status text default 'pending', p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', q.id, 'product_id', q.product_id, 'product_name', p.name, 'product_slug', p.slug,
      'author_name', q.author_name, 'phone', q.phone, 'question', q.question, 'answer', q.answer,
      'status', q.status, 'created_at', q.created_at, 'answered_at', q.answered_at
    ) order by case q.status when 'pending' then 0 else 1 end, q.created_at desc)
    from (
      select * from public.product_questions
      where (p_status is null or p_status = 'all' or status = p_status)
      order by case when status = 'pending' then 0 else 1 end, created_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 300)
    ) q
    join public.products p on p.id = q.product_id
  ), '[]'::jsonb);
end;
$f$;
revoke all on function public.admin_list_questions(text, integer) from public, anon;
grant execute on function public.admin_list_questions(text, integer) to authenticated;

create or replace function public.admin_answer_question(p_question_id uuid, p_answer text, p_status text default 'answered')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
declare
  v_answer text := private.clean_text(p_answer, 1200);
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  if p_status not in ('pending', 'answered', 'hidden') then raise exception 'Invalid status.'; end if;
  if p_status = 'answered' and length(v_answer) < 2 then raise exception 'Please enter an answer.'; end if;

  update public.product_questions
     set answer = case when p_status = 'answered' then v_answer else coalesce(p_answer, answer) end,
         status = p_status,
         answered_by = case when p_status = 'answered' then auth.uid() else answered_by end,
         answered_at = case when p_status = 'answered' then coalesce(answered_at, now()) else answered_at end,
         updated_at = now()
   where id = p_question_id;
  if not found then raise exception 'Question not found.'; end if;
  return jsonb_build_object('ok', true);
end;
$f$;
revoke all on function public.admin_answer_question(uuid, text, text) from public, anon;
grant execute on function public.admin_answer_question(uuid, text, text) to authenticated;

-- ============================================================================
-- 6. Price-drop alerts
-- ============================================================================
create table if not exists public.price_alerts (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  phone text not null,
  target_price numeric(12,2),
  reference_price numeric(12,2) not null,
  status text not null default 'active' check (status in ('active', 'notified', 'cancelled')),
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists price_alerts_active_uniq on public.price_alerts (product_id, phone) where status = 'active';
create index if not exists price_alerts_product_status_idx on public.price_alerts (product_id, status);

alter table public.price_alerts enable row level security;
drop policy if exists price_alerts_staff_read on public.price_alerts;
create policy price_alerts_staff_read on public.price_alerts
  for select to authenticated using (public.is_staff());
revoke all on public.price_alerts from public, anon;
grant select on public.price_alerts to authenticated;

create or replace function public.request_price_alert(p_product_id uuid, p_phone text, p_target_price numeric default null::numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
declare
  v_phone text := private.normalize_phone(coalesce(p_phone, ''));
  v_price numeric;
  v_name text;
begin
  perform private.enforce_client_rate_limit('price_alert_ip', 10, 600);
  if v_phone !~ '^0[5-7][0-9]{8}$' then raise exception 'Please enter a valid Algerian mobile number.'; end if;

  select price, name into v_price, v_name from public.products where id = p_product_id and status = 'active';
  if not found then raise exception 'Product not found.'; end if;

  if p_target_price is not null then
    if p_target_price <= 0 or p_target_price >= v_price then
      raise exception 'Target price must be greater than 0 and below the current price (% DZD).', v_price;
    end if;
  end if;

  insert into public.price_alerts (product_id, phone, target_price, reference_price)
  values (p_product_id, v_phone, p_target_price, v_price)
  on conflict (product_id, phone) where status = 'active'
  do update set target_price = excluded.target_price, reference_price = excluded.reference_price, updated_at = now();

  return jsonb_build_object('ok', true, 'product_name', v_name, 'current_price', v_price);
end;
$f$;
revoke all on function public.request_price_alert(uuid, text, numeric) from public, authenticated;
grant execute on function public.request_price_alert(uuid, text, numeric) to anon;

create or replace function public.admin_list_price_alerts(p_status text default 'active', p_limit integer default 200)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'product_id', a.product_id, 'product_name', p.name, 'product_slug', p.slug,
      'phone', a.phone, 'target_price', a.target_price, 'reference_price', a.reference_price,
      'current_price', p.price, 'stock', p.stock,
      'is_target_reached', (p.price <= coalesce(a.target_price, a.reference_price) and p.price < a.reference_price),
      'status', a.status, 'created_at', a.created_at
    ) order by a.created_at desc)
    from (
      select * from public.price_alerts
      where (p_status is null or p_status = 'all' or status = p_status)
      order by created_at desc
      limit least(greatest(coalesce(p_limit, 200), 1), 500)
    ) a
    join public.products p on p.id = a.product_id
  ), '[]'::jsonb);
end;
$f$;
revoke all on function public.admin_list_price_alerts(text, integer) from public, anon;
grant execute on function public.admin_list_price_alerts(text, integer) to authenticated;

create or replace function public.admin_mark_price_alerts_notified(p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  update public.price_alerts set status = 'notified', notified_at = now(), updated_at = now()
   where id = any(coalesce(p_ids, '{}'::uuid[])) and status = 'active';
  return jsonb_build_object('ok', true);
end;
$f$;
revoke all on function public.admin_mark_price_alerts_notified(uuid[]) from public, anon;
grant execute on function public.admin_mark_price_alerts_notified(uuid[]) to authenticated;

-- ============================================================================
-- 7. Saved carts (abandoned-cart capture & recovery)
-- ============================================================================
create table if not exists public.saved_carts (
  id uuid primary key default gen_random_uuid(),
  token uuid not null unique default gen_random_uuid(),
  phone text not null,
  customer_name text not null default '',
  items jsonb not null,
  subtotal numeric(12,2) not null default 0,
  status text not null default 'open' check (status in ('open', 'converted', 'archived')),
  converted_order_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '14 days')
);
create index if not exists saved_carts_status_created_idx on public.saved_carts (status, created_at desc);
create index if not exists saved_carts_phone_idx on public.saved_carts (phone);

alter table public.saved_carts enable row level security;
drop policy if exists saved_carts_staff_read on public.saved_carts;
create policy saved_carts_staff_read on public.saved_carts
  for select to authenticated using (public.is_staff());
revoke all on public.saved_carts from public, anon;
grant select on public.saved_carts to authenticated;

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
  v_qty integer;
  v_price numeric;
  v_pname text;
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
    begin
      v_qty := (v_item ->> 'quantity')::integer;
    exception when others then
      raise exception 'Invalid quantity.';
    end;
    if v_qty < 1 or v_qty > 50 then raise exception 'Invalid quantity.'; end if;
    select price, name into v_price, v_pname from public.products where id = v_pid and status = 'active';
    if not found then raise exception 'A product in your bag is no longer available.'; end if;
    v_clean_items := v_clean_items || jsonb_build_array(jsonb_build_object('product_id', v_pid, 'quantity', v_qty, 'unit_price', v_price));
    v_subtotal := v_subtotal + v_price * v_qty;
  end loop;

  v_signature := (select string_agg((e ->> 'product_id') || ':' || (e ->> 'quantity'), ',' order by (e ->> 'product_id')) from jsonb_array_elements(v_clean_items) e);

  select id, token into v_existing_id, v_existing_token
    from public.saved_carts
   where phone = v_phone and status = 'open' and expires_at > now()
     and (select string_agg((e ->> 'product_id') || ':' || (e ->> 'quantity'), ',' order by (e ->> 'product_id')) from jsonb_array_elements(items) e) = v_signature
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
grant execute on function public.save_cart_snapshot(text, jsonb, text) to anon;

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
      select jsonb_agg(jsonb_build_object('id', (e ->> 'product_id')::uuid, 'quantity', (e ->> 'quantity')::integer))
      from jsonb_array_elements(r.items) e
    ), '[]'::jsonb)
  );
end;
$f$;
revoke all on function public.get_saved_cart(uuid) from public, authenticated;
grant execute on function public.get_saved_cart(uuid) to anon;

create or replace function public.admin_list_saved_carts(p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'phone', s.phone, 'customer_name', s.customer_name,
      'item_count', (select coalesce(sum((e ->> 'quantity')::int), 0) from jsonb_array_elements(s.items) e),
      'product_names', (select coalesce(jsonb_agg(p.name), '[]'::jsonb) from jsonb_array_elements(s.items) e join public.products p on p.id = (e ->> 'product_id')::uuid),
      'subtotal', s.subtotal, 'status', s.status, 'created_at', s.created_at, 'expires_at', s.expires_at,
      'cart_path', '/build?saved=' || s.token::text
    ) order by case s.status when 'open' then 0 else 1 end, s.created_at desc)
    from (
      select * from public.saved_carts
      where status <> 'archived'
      order by created_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 300)
    ) s
  ), '[]'::jsonb);
end;
$f$;
revoke all on function public.admin_list_saved_carts(integer) from public, anon;
grant execute on function public.admin_list_saved_carts(integer) to authenticated;

create or replace function public.admin_archive_saved_cart(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  update public.saved_carts set status = 'archived', updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end;
$f$;
revoke all on function public.admin_archive_saved_cart(uuid) from public, anon;
grant execute on function public.admin_archive_saved_cart(uuid) to authenticated;

-- Mark matching open saved carts as converted when the phone places an order
create or replace function public.mark_saved_carts_converted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $tg$
begin
  update public.saved_carts
     set status = 'converted', converted_order_id = new.id, updated_at = now()
   where phone = private.normalize_phone(new.customer_phone)
     and status = 'open'
     and created_at <= now() + interval '5 minutes';
  return new;
end;
$tg$;
drop trigger if exists orders_convert_saved_carts on public.orders;
create trigger orders_convert_saved_carts
after insert on public.orders
for each row execute function public.mark_saved_carts_converted();

-- ============================================================================
-- 8. Operating expenses & Net Profit / P&L
-- ============================================================================
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  expense_date date not null default current_date,
  category text not null check (category in ('rent', 'salaries', 'ads', 'packaging', 'shipping_subsidy', 'utilities', 'bank_fees', 'customs_transit', 'other')),
  label text not null,
  amount numeric(12,2) not null check (amount > 0 and amount <= 1000000000),
  notes text not null default '',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists expenses_date_idx on public.expenses (expense_date desc);

alter table public.expenses enable row level security;
drop policy if exists expenses_manager_all on public.expenses;
create policy expenses_manager_all on public.expenses
  for all to authenticated using (public.is_manager()) with check (public.is_manager());
revoke all on public.expenses from public, anon;
grant select, insert, update, delete on public.expenses to authenticated;

create or replace function public.get_finance_report(p_months integer default 6)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
declare
  v_months integer := least(greatest(coalesce(p_months, 6), 1), 24);
  v_start date;
begin
  v_start := (date_trunc('month', now())::date - ((v_months - 1) || ' months')::interval)::date;
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;

  return (
    with months as (
      select generate_series(v_start, date_trunc('month', now())::date, interval '1 month')::date as m
    ),
    rev as (
      select date_trunc('month', o.created_at)::date as m,
             coalesce(sum(o.total), 0) as revenue
      from public.orders o
      where o.status not in ('cancelled', 'returned') and o.created_at >= v_start
      group by 1
    ),
    prod_profit as (
      select date_trunc('month', o.created_at)::date as m,
             coalesce(sum(oi.line_total - (oi.quantity * coalesce(oi.unit_cost, 0))), 0) as gross_profit
      from public.orders o
      join public.order_items oi on oi.order_id = o.id
      where o.status not in ('cancelled', 'returned') and o.created_at >= v_start
      group by 1
    ),
    exp as (
      select date_trunc('month', e.expense_date)::date as m, e.category, sum(e.amount) as amount
      from public.expenses e
      where e.expense_date >= v_start
      group by 1, 2
    ),
    exp_tot as (
      select m, sum(amount) as total_expenses from exp group by 1
    )
    select jsonb_build_object(
      'months', v_months,
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'month', to_char(m.m, 'YYYY-MM'),
          'revenue', round(coalesce(r.revenue, 0)),
          'gross_profit', round(coalesce(pp.gross_profit, 0)),
          'expenses', round(coalesce(et.total_expenses, 0)),
          'net_profit', round(coalesce(pp.gross_profit, 0) - coalesce(et.total_expenses, 0)),
          'by_category', coalesce((
            select jsonb_object_agg(e2.category, round(e2.amount))
            from exp e2 where e2.m = m.m
          ), '{}'::jsonb)
        ) order by m.m)
        from months m
        left join rev r on r.m = m.m
        left join prod_profit pp on pp.m = m.m
        left join exp_tot et on et.m = m.m
      ), '[]'::jsonb),
      'totals', jsonb_build_object(
        'revenue', (select round(coalesce(sum(r.revenue), 0)) from rev r),
        'gross_profit', (select round(coalesce(sum(pp.gross_profit), 0)) from prod_profit pp),
        'expenses', (select round(coalesce(sum(e.amount), 0)) from public.expenses e where e.expense_date >= v_start),
        'net_profit',
          coalesce((select sum(pp.gross_profit) from prod_profit pp), 0) -
          coalesce((select sum(e.amount) from public.expenses e where e.expense_date >= v_start), 0)
      )
    )
  );
end;
$f$;

revoke all on function public.get_finance_report(integer) from public, anon;
grant execute on function public.get_finance_report(integer) to authenticated;

-- ============================================================================
-- 9. Courier COD remittance reconciliation
-- ============================================================================
create table if not exists public.cod_remittances (
  id uuid primary key default gen_random_uuid(),
  carrier text not null,
  reference text not null default '',
  expected_total numeric(12,2) not null default 0,
  received_amount numeric(12,2),
  fees_deducted numeric(12,2) not null default 0,
  status text not null default 'pending' check (status in ('pending', 'reconciled', 'discrepancy', 'cancelled')),
  notes text not null default '',
  received_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.cod_remittances add column if not exists fees_deducted numeric(12,2) not null default 0;

alter table public.orders add column if not exists remittance_id uuid references public.cod_remittances(id) on delete set null;
create index if not exists orders_remittance_id_idx on public.orders (remittance_id) where remittance_id is not null;
create index if not exists cod_remittances_carrier_status_idx on public.cod_remittances (carrier, status);

alter table public.cod_remittances enable row level security;
drop policy if exists cod_remittances_manager_all on public.cod_remittances;
create policy cod_remittances_manager_all on public.cod_remittances
  for all to authenticated using (public.is_manager()) with check (public.is_manager());
revoke all on public.cod_remittances from public, anon;
grant select, insert, update, delete on public.cod_remittances to authenticated;

create or replace function public.admin_cod_summary()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'by_carrier', coalesce((
      select jsonb_agg(jsonb_build_object(
        'carrier', c.carrier,
        'unremitted_orders', c.cnt,
        'unremitted_total', round(c.amount)
      ) order by c.amount desc)
      from (
        select coalesce(nullif(btrim(o.carrier), ''), 'Non assigné') as carrier, count(*)::integer as cnt, sum(o.total) as amount
        from public.orders o
        where o.status = 'delivered' and o.payment_method = 'cod' and o.remittance_id is null
        group by 1
      ) c
    ), '[]'::jsonb),
    'batches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'carrier', b.carrier, 'reference', b.reference,
        'expected_total', round(b.expected_total), 'received_amount', b.received_amount,
        'fees_deducted', round(b.fees_deducted), 'status', b.status, 'notes', b.notes,
        'received_at', b.received_at, 'created_at', b.created_at,
        'orders_count', (select count(*) from public.orders o where o.remittance_id = b.id),
        'order_numbers', coalesce((
          select jsonb_agg(o.order_number order by o.created_at)
          from public.orders o where o.remittance_id = b.id
        ), '[]'::jsonb)
      ) order by b.created_at desc)
      from (
        select * from public.cod_remittances order by created_at desc limit 100
      ) b
    ), '[]'::jsonb)
  );
end;
$f$;
revoke all on function public.admin_cod_summary() from public, anon;
grant execute on function public.admin_cod_summary() to authenticated;

create or replace function public.admin_create_remittance(p_carrier text, p_order_ids uuid[], p_reference text default '', p_fees numeric default 0, p_notes text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
declare
  v_expected numeric;
  v_id uuid;
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  if coalesce(btrim(p_carrier), '') = '' then raise exception 'Carrier is required.'; end if;
  if p_order_ids is null or cardinality(p_order_ids) = 0 then raise exception 'Select at least one delivered COD order.'; end if;
  if coalesce(p_fees, 0) < 0 then raise exception 'Invalid fees.'; end if;

  select coalesce(sum(total), 0) into v_expected
  from public.orders
  where id = any(p_order_ids)
    and status = 'delivered'
    and payment_method = 'cod'
    and remittance_id is null;

  insert into public.cod_remittances (carrier, reference, expected_total, fees_deducted, notes, created_by)
  values (left(btrim(p_carrier), 60), left(coalesce(p_reference, ''), 120), v_expected, coalesce(p_fees, 0), left(coalesce(p_notes, ''), 500), auth.uid())
  returning id into v_id;

  update public.orders set remittance_id = v_id
  where id = any(p_order_ids) and status = 'delivered' and payment_method = 'cod' and remittance_id is null;

  return jsonb_build_object('ok', true, 'id', v_id, 'expected_total', v_expected);
end;
$f$;
revoke all on function public.admin_create_remittance(text, uuid[], text, numeric, text) from public, anon;
grant execute on function public.admin_create_remittance(text, uuid[], text, numeric, text) to authenticated;

create or replace function public.admin_record_remittance_receipt(p_remittance_id uuid, p_received_amount numeric, p_fees numeric default 0, p_notes text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
declare
  r public.cod_remittances;
  v_status text;
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  select * into r from public.cod_remittances where id = p_remittance_id for update;
  if not found or r.status = 'cancelled' then raise exception 'Remittance batch not found.'; end if;
  if p_received_amount is null or p_received_amount < 0 then raise exception 'Invalid received amount.'; end if;
  if coalesce(p_fees, 0) < 0 then raise exception 'Invalid fees.'; end if;

  v_status := case when abs(p_received_amount - (r.expected_total - coalesce(p_fees, r.fees_deducted))) <= 1 then 'reconciled' else 'discrepancy' end;
  update public.cod_remittances
     set received_amount = p_received_amount,
         fees_deducted = coalesce(p_fees, r.fees_deducted),
         status = v_status,
         received_at = now(),
         notes = case when coalesce(p_notes, '') <> '' then left(p_notes, 500) else notes end,
         updated_at = now()
   where id = p_remittance_id;

  return jsonb_build_object('ok', true, 'status', v_status);
end;
$f$;
revoke all on function public.admin_record_remittance_receipt(uuid, numeric, numeric, text) from public, anon;
grant execute on function public.admin_record_remittance_receipt(uuid, numeric, numeric, text) to authenticated;

create or replace function public.admin_cancel_remittance(p_remittance_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  update public.orders set remittance_id = null where remittance_id = p_remittance_id;
  update public.cod_remittances set status = 'cancelled', updated_at = now() where id = p_remittance_id;
  return jsonb_build_object('ok', true);
end;
$f$;
revoke all on function public.admin_cancel_remittance(uuid) from public, anon;
grant execute on function public.admin_cancel_remittance(uuid) to authenticated;

-- Delivered orders available to attach to a remittance
create or replace function public.admin_unremitted_cod_orders(p_carrier text default null::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'order_number', order_number, 'total', total, 'carrier', coalesce(carrier, ''), 'delivered_at', delivered_at, 'customer_phone', customer_phone) order by delivered_at desc nulls last)
    from (
      select * from public.orders
      where status = 'delivered' and payment_method = 'cod' and remittance_id is null
        and (p_carrier is null or p_carrier = '' or coalesce(nullif(btrim(carrier), ''), 'Non assigné') = p_carrier)
      order by delivered_at desc nulls last
      limit 300
    ) o
  ), '[]'::jsonb);
end;
$f$;
revoke all on function public.admin_unremitted_cod_orders(text) from public, anon;
grant execute on function public.admin_unremitted_cod_orders(text) to authenticated;

-- ============================================================================
-- 10. Public newsletter unsubscribe (token-based, rate-limited)
-- ============================================================================
alter table public.newsletter_subscribers add column if not exists unsubscribe_token uuid not null default gen_random_uuid();
create unique index if not exists newsletter_unsubscribe_token_uidx on public.newsletter_subscribers (unsubscribe_token);

create or replace function public.unsubscribe_newsletter(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
begin
  perform private.enforce_client_rate_limit('unsub_ip', 20, 600);
  if p_token is null then return jsonb_build_object('ok', false); end if;
  update public.newsletter_subscribers
     set status = 'unsubscribed', unsubscribed_at = now()
   where unsubscribe_token = p_token;
  return jsonb_build_object('ok', found);
end;
$f$;
revoke all on function public.unsubscribe_newsletter(uuid) from public, authenticated;
grant execute on function public.unsubscribe_newsletter(uuid) to anon;

-- ============================================================================
-- 11. Spliced hardened order functions (pickup, pre-orders, promo limits, stock-safe restore)
-- ============================================================================
drop function if exists public.validate_promotion(text, jsonb);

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
  v_item jsonb;
  v_product record;
  v_qty integer;
  v_qty_map jsonb := '{}'::jsonb;
  v_existing integer;
  v_key text;
  v_code text := upper(private.clean_text(p_code, 24));
  v_invalid constant text := 'This promo code is invalid or not applicable.';
begin
  perform private.enforce_client_rate_limit('promo_validate', 20, 60);

  if v_code = '' then
    return jsonb_build_object('valid', false, 'message', 'Enter a promo code.');
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return jsonb_build_object('valid', false, 'message', 'Your bag is empty.');
  end if;
  if jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 25 then
    return jsonb_build_object('valid', false, 'message', 'Your bag is empty.');
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object' or not private.is_uuid(v_item ->> 'product_id') then
      return jsonb_build_object('valid', false, 'message', v_invalid);
    end if;
    begin
      v_qty := (v_item ->> 'quantity')::integer;
    exception when others then
      return jsonb_build_object('valid', false, 'message', 'Invalid quantity in bag.');
    end;
    if v_qty is null or v_qty < 1 or v_qty > 50 then
      return jsonb_build_object('valid', false, 'message', 'Invalid quantity in bag.');
    end if;
    v_key := lower(v_item ->> 'product_id');
    v_existing := coalesce((v_qty_map ->> v_key)::integer, 0) + v_qty;
    if v_existing > 50 then
      return jsonb_build_object('valid', false, 'message', 'Invalid quantity in bag.');
    end if;
    v_qty_map := jsonb_set(v_qty_map, array[v_key], to_jsonb(v_existing), true);
  end loop;

  for v_key, v_qty in select key, value::integer from jsonb_each_text(v_qty_map) loop
    select id, category_id, price, status into v_product
    from public.products where id = v_key::uuid;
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

  select * into v_promo from public.promotions where code = v_code;
  if not found
     or v_promo.status <> 'active'
     or v_promo.starts_at > now()
     or (v_promo.ends_at is not null and v_promo.ends_at <= now())
     or (v_promo.max_uses is not null and v_promo.used_count >= v_promo.max_uses) then
    return jsonb_build_object('valid', false, 'message', v_invalid);
  end if;
  if v_subtotal < v_promo.min_order_total then
    return jsonb_build_object('valid', false, 'message', v_invalid);
  end if;

  if v_promo.first_order_only and nullif(btrim(coalesce(p_phone, '')), '') is not null then
    if exists (
      select 1 from public.orders o
      where private.normalize_phone(o.customer_phone) = private.normalize_phone(p_phone) and o.status <> 'cancelled'
    ) then
      return jsonb_build_object('valid', false, 'message', 'This promo code is only valid for a first order.');
    end if;
  end if;
  if v_promo.max_uses_per_customer is not null and nullif(btrim(coalesce(p_phone, '')), '') is not null then
    if (
      select count(*) from public.orders o
      where o.promotion_id = v_promo.id
        and private.normalize_phone(o.customer_phone) = private.normalize_phone(p_phone)
        and o.status <> 'cancelled'
    ) >= v_promo.max_uses_per_customer then
      return jsonb_build_object('valid', false, 'message', 'You have already used this promo code the maximum number of times.');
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
    'message', 'Promo code applied.'
  );
end;
$function$;

revoke all on function public.validate_promotion(text, jsonb, text) from public, authenticated;
grant execute on function public.validate_promotion(text, jsonb, text) to anon;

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
  v_total numeric := 0;
  v_customer_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_now timestamptz := now();
  v_row record;
  v_product record;
  v_qty integer;
  v_total_units integer := 0;
  v_line_total numeric;
  v_lines jsonb := '[]'::jsonb;
  v_item jsonb;
begin
  perform private.enforce_client_rate_limit('order_ip', 20, 60);

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload) > 20000 then
    raise exception 'Invalid order request.';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_payload) k
    where k not in ('customer', 'delivery', 'items', 'promo_code', 'payment_method', 'notes', 'idempotency_key')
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

  -- Idempotent replay: return the original order instead of charging stock twice.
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
        'total', v_existing.total,
        'status', v_existing.status,
        'payment_method', v_existing.payment_method,
        'payment_status', v_existing.payment_status,
        'created_at', v_existing.created_at,
        'replayed', true
      );
    end if;
  end if;

  perform private.enforce_rate_limit(
    'order_phone',
    md5(private.request_ip() || ':' || v_phone),
    3,
    600
  );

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

  if p_payload -> 'items' is null or jsonb_typeof(p_payload -> 'items') <> 'array' then
    raise exception 'Your bag is empty.';
  end if;
  if jsonb_array_length(p_payload -> 'items') = 0 then
    raise exception 'Your bag is empty.';
  end if;
  if jsonb_array_length(p_payload -> 'items') > 25 then
    raise exception 'Invalid order request.';
  end if;

  for v_item in select value from jsonb_array_elements(p_payload -> 'items') loop
    if jsonb_typeof(v_item) <> 'object' or not private.is_uuid(v_item ->> 'product_id') then
      raise exception 'A product in your bag is no longer available.';
    end if;
    if exists (select 1 from jsonb_object_keys(v_item) k where k not in ('product_id', 'quantity')) then
      raise exception 'Invalid order request.';
    end if;
    begin
      v_qty := (v_item ->> 'quantity')::integer;
    exception when others then
      raise exception 'Invalid quantity in bag.';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 50 then
      raise exception 'Invalid quantity in bag.';
    end if;
  end loop;

  for v_row in
    select lower(item ->> 'product_id')::uuid as product_id,
           sum((item ->> 'quantity')::integer)::integer as quantity
    from jsonb_array_elements(p_payload -> 'items') item
    group by 1
    order by 1
  loop
    v_qty := v_row.quantity;
    if v_qty is null or v_qty < 1 or v_qty > 50 then
      raise exception 'Invalid quantity in bag.';
    end if;
    v_total_units := v_total_units + v_qty;
    if v_total_units > 50 then
      raise exception 'Invalid quantity in bag.';
    end if;

    select p.*, b.name as brand_name into v_product
    from public.products p
    join public.brands b on b.id = p.brand_id and b.is_active
    join public.categories c on c.id = p.category_id and c.is_active
    where p.id = v_row.product_id
    for update of p;
    if not found or v_product.status <> 'active' then
      raise exception 'A product in your bag is no longer available.';
    end if;
    if v_product.stock < v_qty and not v_product.preorder_enabled then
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
      'specs', v_product.specs,
      'is_preorder', (v_product.stock < v_qty),
      'preorder_eta_days', v_product.preorder_eta_days
    ));
  end loop;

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
    status, payment_method, payment_status, notes, source, created_at, idempotency_key
  ) values (
    v_order_number, v_customer_id, v_name, v_phone, v_email,
    v_wilaya.code, v_wilaya.name_fr, v_city_id, v_city_name, v_address, v_method,
    v_delivery_fee, v_subtotal, v_discount, v_total, case when v_has_promo then v_promo.code end,
    case when v_has_promo then v_promo.id end,
    'pending', v_payment_method, 'unpaid', v_notes, 'storefront', v_now, v_idem
  ) returning id into v_order_id;

  for v_item in select value from jsonb_array_elements(v_lines) loop
    insert into public.order_items (
      order_id, product_id, product_name, product_sku, product_brand, image_url,
      unit_price, quantity, line_total, specs, is_preorder, preorder_eta_days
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
      coalesce(v_item -> 'specs', '[]'::jsonb),
      coalesce((v_item ->> 'is_preorder')::boolean, false),
      case when coalesce((v_item ->> 'is_preorder')::boolean, false) then (v_item ->> 'preorder_eta_days')::integer else null end
    );

    if not coalesce((v_item ->> 'is_preorder')::boolean, false) then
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
    end if;
  end loop;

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
    'total', v_total,
    'status', 'pending',
    'payment_method', v_payment_method,
    'payment_status', 'unpaid',
    'created_at', v_now,
    'replayed', false
  );
end;
$function$;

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
  v_source text := lower(coalesce(coalesce(private.clean_text(p_order ->> 'source', 20), 'phone'), 'phone'));
  v_status text := lower(coalesce(coalesce(private.clean_text(p_order ->> 'status', 20), 'confirmed'), 'confirmed'));
  v_payment_raw text;
  v_payment_method public.payment_method;
  v_payment_status public.payment_status;
  v_notes text;
  v_city_id bigint;
  v_city_name text;
  v_delivery_fee numeric;
  v_subtotal numeric := 0;
  v_total numeric;
  v_customer_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_fee_override numeric;
  v_preorder_ids jsonb := '[]'::jsonb;
  v_line record;
  v_product public.products;
  v_qty integer;
begin
  if not public.is_staff() then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  if p_order is null or jsonb_typeof(p_order) <> 'object' or pg_column_size(p_order) > 30000 then
    raise exception 'Invalid order request.';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_order) k
    where k not in ('customer', 'delivery', 'items', 'payment_method', 'payment_status', 'source', 'status', 'notes', 'delivery_fee_override')
  ) then
    raise exception 'Invalid order request.';
  end if;

  select * into v_settings from public.store_settings where id = 1;
  if not found then raise exception 'Store settings missing.'; end if;

  v_cust := p_order -> 'customer';
  v_del := p_order -> 'delivery';
  if v_cust is null or jsonb_typeof(v_cust) <> 'object' then raise exception 'Customer is required.'; end if;

  v_name := private.clean_text(v_cust ->> 'full_name', 120);
  v_phone := private.normalize_phone(v_cust ->> 'phone');
  v_email := nullif(lower(private.clean_text(v_cust ->> 'email', 254)), '');
  v_address := private.clean_text(v_cust ->> 'address', 300);
  v_notes := private.clean_text(p_order ->> 'notes', 500);
  v_method := coalesce(nullif(private.clean_text(v_del ->> 'method', 10), ''), 'home');

  if v_source not in ('phone', 'walk-in') then raise exception 'Invalid order source.'; end if;
  if v_status not in ('pending', 'confirmed') then raise exception 'Invalid initial order status.'; end if;
  if length(v_name) < 2 then raise exception 'Please enter the customer full name.'; end if;
  if v_phone !~ '^0[5-7][0-9]{8}$' then raise exception 'Please enter a valid Algerian mobile number.'; end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Invalid customer email.'; end if;
  if v_method not in ('home', 'relay', 'pickup') then raise exception 'Invalid delivery method.'; end if;
  if v_method = 'pickup' and not v_settings.pickup_enabled then raise exception 'In-store pickup is not available right now.'; end if;
  if v_method = 'home' and length(v_address) < 5 then
    v_address := 'Commande ' || v_source;
  end if;

  select * into v_wilaya from public.wilayas
   where code = private.clean_text(v_cust ->> 'wilaya_code', 2) and is_active;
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

  if p_order -> 'items' is null or jsonb_typeof(p_order -> 'items') <> 'array' or jsonb_array_length(p_order -> 'items') = 0 or jsonb_array_length(p_order -> 'items') > 50 then
    raise exception 'Order must contain between 1 and 50 line items.';
  end if;

  -- Lock stock rows and verify availability so stock can never go negative.
  for v_line in
    select e.value ->> 'product_id' as pid_text, sum((e.value ->> 'quantity')::int)::int as qty
      from jsonb_array_elements(p_order -> 'items') as e
     group by 1
  loop
    if not private.is_uuid(v_line.pid_text) or v_line.qty < 1 then raise exception 'Invalid product or quantity.'; end if;
    select * into v_product from public.products where id = v_line.pid_text::uuid and status = 'active' for update;
    if not found then raise exception 'A selected product is no longer available.'; end if;
    if v_product.stock < v_line.qty then
      if not v_product.preorder_enabled then
        raise exception 'Insufficient stock for % (available: %, requested: %).', v_product.name, v_product.stock, v_line.qty;
      end if;
      v_preorder_ids := v_preorder_ids || to_jsonb(v_product.id::text);
    end if;
    v_subtotal := v_subtotal + (v_product.price * v_line.qty);
  end loop;

  if v_method <> 'pickup' and v_delivery_fee = v_wilaya.home_fee and v_settings.free_shipping_threshold > 0 and v_subtotal >= v_settings.free_shipping_threshold and not (p_order ? 'delivery_fee_override') then
    v_delivery_fee := 0;
  end if;
  v_total := round(v_subtotal + v_delivery_fee, 2);

  insert into public.customers (full_name, phone, email, wilaya_code, city_id, city_name, address, status)
  values (v_name, v_phone, v_email, v_wilaya.code, v_city_id, v_city_name, nullif(v_address, ''), 'active')
  on conflict (phone) do update set
    full_name = excluded.full_name,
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
    delivery_fee, subtotal, discount_total, total, status, payment_method, payment_status,
    notes, source
  ) values (
    v_order_number, v_customer_id, v_name, v_phone, v_email,
    v_wilaya.code, v_wilaya.name_fr, v_city_id, v_city_name, v_address, v_method,
    v_delivery_fee, v_subtotal, 0, v_total, v_status::public.order_status, v_payment_method, v_payment_status,
    v_notes, 'admin'
  ) returning id into v_order_id;

  for v_line in
    select e.value ->> 'product_id' as pid_text, sum((e.value ->> 'quantity')::int)::int as qty
      from jsonb_array_elements(p_order -> 'items') as e
     group by 1
  loop
    select * into v_product from public.products where id = v_line.pid_text::uuid for update;
    insert into public.order_items (
      order_id, product_id, product_name, product_sku, product_brand, image_url,
      unit_price, quantity, line_total, specs, is_preorder, preorder_eta_days
    ) values (
      v_order_id, v_product.id, v_product.name, v_product.sku, '', v_product.image_url,
      v_product.price, v_line.qty, round(v_product.price * v_line.qty, 2), v_product.specs,
      (v_preorder_ids ? v_product.id::text),
      case when (v_preorder_ids ? v_product.id::text) then v_product.preorder_eta_days else null end
    );
    if not (v_preorder_ids ? v_product.id::text) then
      update public.products set stock = stock - v_line.qty where id = v_product.id;
      insert into public.inventory_movements (product_id, delta, reason, note, order_id, created_by)
      values (v_product.id, -v_line.qty, 'sale', 'Manual order ' || v_order_number || ' (' || v_source || ')', v_order_id, auth.uid());
    end if;
  end loop;

  insert into public.order_events (order_id, status, note, customer_note, created_by)
  values (
    v_order_id, v_status::public.order_status,
    'Order created manually by staff (' || v_source || ')',
    'Your order has been recorded by our team.',
    auth.uid()
  );

  return jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'customer_id', v_customer_id,
    'subtotal', v_subtotal,
    'discount_total', 0,
    'delivery_fee', v_delivery_fee,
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

CREATE OR REPLACE FUNCTION public.admin_update_order_status(p_order_id uuid, p_status order_status, p_note text DEFAULT ''::text, p_customer_note text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.orders;
  v_item record;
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
    for v_item in select product_id, quantity from public.order_items where order_id = v_order.id and product_id is not null and coalesce(is_preorder, false) = false loop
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
  v_item record;
begin
  perform private.enforce_client_rate_limit('cancel_order_ip', 10, 60);

  if v_number !~ '^NP-[0-9]{4}-[A-Z0-9]{5,10}$' or v_phone !~ '^0[5-7][0-9]{8}$' then
    return jsonb_build_object('ok', false, 'code', 'invalid', 'message', 'Check the order number and phone number.');
  end if;

  perform private.enforce_rate_limit(
    'cancel_guest_order',
    md5(coalesce(private.request_ip(), 'local') || ':' || v_number),
    6,
    3600
  );

  select * into v_order from public.orders as o
   where o.order_number = v_number
     and private.normalize_phone(o.customer_phone) = v_phone
   limit 1
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found', 'message', 'Order not found for this phone number.');
  end if;

  if v_order.status <> 'pending' then
    return jsonb_build_object('ok', false, 'code', 'not_pending', 'message', 'Only pending orders can be cancelled online. Please contact our team.');
  end if;

  if v_order.payment_status <> 'unpaid' then
    return jsonb_build_object('ok', false, 'code', 'paid', 'message', 'This order is already paid. Please contact our team for a refund.');
  end if;

  for v_item in
    select product_id, quantity from public.order_items
     where order_id = v_order.id and product_id is not null and coalesce(is_preorder, false) = false
  loop
    update public.products set stock = stock + v_item.quantity where id = v_item.product_id;
    insert into public.inventory_movements (product_id, delta, reason, note, order_id, created_by)
    values (
      v_item.product_id,
      v_item.quantity,
      'cancellation'::public.movement_reason,
      'Order ' || v_order.order_number || ' cancelled online by customer',
      v_order.id,
      auth.uid()
    );
  end loop;

  update public.orders set status = 'cancelled', updated_at = now() where id = v_order.id;

  insert into public.order_events (order_id, status, note, customer_note, created_by)
  values (v_order.id, 'cancelled', 'Cancelled online by customer from tracking page', 'Your order has been cancelled.', null);

  return jsonb_build_object('ok', true, 'order_number', v_order.order_number, 'status', 'cancelled');
end;
$function$;

CREATE OR REPLACE FUNCTION public.expire_stale_pending_orders_core(p_limit integer DEFAULT 200)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_hours integer;
  v_order record;
  v_item record;
  v_count integer := 0;
begin
  select coalesce(pending_order_expiry_hours, 48) into v_hours from public.store_settings where id = 1;
  v_hours := greatest(1, least(coalesce(v_hours, 48), 720));

  for v_order in
    select id, order_number
      from public.orders
     where status = 'pending'
       and payment_status = 'unpaid'
       and created_at < now() - make_interval(hours => v_hours)
     order by created_at asc
     limit greatest(1, least(coalesce(p_limit, 200), 1000))
     for update skip locked
  loop
    for v_item in
      select product_id, quantity from public.order_items
       where order_id = v_order.id and product_id is not null and coalesce(is_preorder, false) = false
    loop
      update public.products set stock = stock + v_item.quantity where id = v_item.product_id;
      insert into public.inventory_movements (product_id, delta, reason, note, order_id, created_by)
      values (
        v_item.product_id,
        v_item.quantity,
        'cancellation'::public.movement_reason,
        'Order ' || v_order.order_number || ' auto-expired after ' || v_hours || 'h pending',
        v_order.id,
        null
      );
    end loop;

    update public.orders set status = 'cancelled', updated_at = now() where id = v_order.id;
    insert into public.order_events (order_id, status, note, customer_note, created_by)
    values (
      v_order.id, 'cancelled',
      'Auto-expired: not confirmed within ' || v_hours || ' hours',
      'Your pending reservation expired before confirmation. Please place a new order if still needed.',
      null
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$function$;

CREATE OR REPLACE FUNCTION public.track_order(p_order_number text, p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.orders;
  v_wilaya public.wilayas;
  v_number text := upper(private.clean_text(p_order_number, 32));
  v_phone text := private.normalize_phone(p_phone);
  v_result jsonb;
begin
  -- 40/min per IP and 20/10 min per order leave room for the 35-second auto-refresh on the tracking page while still blocking enumeration.
  perform private.enforce_client_rate_limit('track_ip', 40, 60);

  if v_number !~ '^NP-[0-9]{4}-[A-Z0-9]{5,10}$' or v_phone !~ '^0[5-7][0-9]{8}$' then
    return null;
  end if;

  perform private.enforce_rate_limit(
    'track_order',
    md5(private.request_ip() || ':' || v_number),
    20,
    600
  );

  select * into v_order from public.orders
  where order_number = v_number
    and private.normalize_phone(customer_phone) = v_phone
  limit 1;
  if not found then
    return null;
  end if;

  select * into v_wilaya from public.wilayas where code = v_order.wilaya_code;

  -- Deliberately omit the full address, customer name and internal staff notes:
  -- a tracking reference plus phone should not expose internal CRM notes.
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
      where e.order_id = v_order.id
        and (e.status is not null or e.customer_note <> '')
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$function$;


-- Safe invoice / quote / receipt builder (never exposes cost, profit, risk or internal notes).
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
  v_subtotal_after_discount numeric;
  v_tax_base numeric;
  v_tax_amount numeric;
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
      'qty', oi.quantity, 'unit_price', oi.unit_price, 'line_total', oi.line_total,
      'is_preorder', coalesce(oi.is_preorder, false), 'preorder_eta_days', oi.preorder_eta_days
    ) order by oi.id)
    from public.order_items oi where oi.order_id = p_order.id
  ), '[]'::jsonb);

  v_subtotal_after_discount := greatest(0, coalesce(p_order.subtotal, 0) - coalesce(p_order.discount_total, 0));
  if v_settings.tax_enabled and v_settings.tax_rate_percent > 0 then
    v_tax_base := round((v_subtotal_after_discount + coalesce(p_order.delivery_fee, 0)) / (1 + v_settings.tax_rate_percent / 100), 2);
    v_tax_amount := round((v_subtotal_after_discount + coalesce(p_order.delivery_fee, 0)) - v_tax_base, 2);
  else
    v_tax_base := round(v_subtotal_after_discount + coalesce(p_order.delivery_fee, 0), 2);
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
      'tax_base', v_tax_base, 'tax_amount', v_tax_amount
    ),
    'payment', jsonb_build_object('method', p_order.payment_method, 'status', p_order.payment_status),
    'carrier', p_order.carrier, 'tracking_number', p_order.tracking_number,
    'notes', p_order.notes
  );
end;
$f$;
revoke all on function private.build_order_document(public.orders, text) from public, anon, authenticated;

create or replace function public.get_guest_invoice(p_order_number text, p_phone text, p_doc_type text default 'auto')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
declare
  v_order public.orders;
  v_doc jsonb;
begin
  perform private.enforce_client_rate_limit('guest_invoice', 20, 600);
  select * into v_order from public.orders
   where upper(order_number) = upper(btrim(coalesce(p_order_number, '')))
     and private.normalize_phone(customer_phone) = private.normalize_phone(coalesce(p_phone, ''));
  if not found then
    raise exception 'Order not found. Check the order number and phone number.';
  end if;
  if v_order.status = 'cancelled' then
    raise exception 'This order was cancelled; no invoice is available.';
  end if;
  if p_doc_type not in ('auto', 'invoice', 'quote', 'receipt') then raise exception 'Invalid document type.'; end if;
  if p_doc_type = 'receipt' and v_order.payment_status <> 'paid' then
    raise exception 'A payment receipt is available once the order is marked paid.';
  end if;

  v_doc := private.build_order_document(v_order, p_doc_type);
  return v_doc;
end;
$f$;
revoke all on function public.get_guest_invoice(text, text, text) from public, authenticated;
grant execute on function public.get_guest_invoice(text, text, text) to anon;

create or replace function public.admin_get_order_document(p_order_id uuid, p_doc_type text default 'auto')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
declare
  v_order public.orders;
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  if p_doc_type not in ('auto', 'invoice', 'quote', 'receipt') then raise exception 'Invalid document type.'; end if;
  select * into v_order from public.orders where id = p_order_id;
  if not found then raise exception 'Order not found.'; end if;
  return private.build_order_document(v_order, p_doc_type);
end;
$f$;
revoke all on function public.admin_get_order_document(uuid, text) from public, anon;
grant execute on function public.admin_get_order_document(uuid, text) to authenticated;

-- Public phone digits lookup helper for staff filtering (manager+ finance helpers already exist)

