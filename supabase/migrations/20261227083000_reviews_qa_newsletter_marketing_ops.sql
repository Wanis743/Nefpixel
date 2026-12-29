-- NEFPIXEL platform rollout (3/4): photo reviews with one-time Storage upload tickets,
-- on-site Q&A answer notifications (no email/SMS), newsletter campaigns + double opt-in +
-- Resend integration with log-mode outbox, marketing tracking config + Meta Conversions API
-- server webhook (deduplicated), client error logs, and service-role backup export helpers.
--
-- Secrets are stored ONLY in private.* tables with forced RLS and zero grants to anon/authenticated.
-- Edge Functions read them through service_role-only RPCs guarded by auth.role().

-- ---------------------------------------------------------------------------
-- 1. Secret stores (private schema, forced RLS, service_role only)
-- ---------------------------------------------------------------------------
create table if not exists private.newsletter_config (
  key text primary key,
  value text not null default ''
);
alter table private.newsletter_config enable row level security;
alter table private.newsletter_config force row level security;
revoke all on private.newsletter_config from public, anon, authenticated;

insert into private.newsletter_config (key, value) values
  ('enabled', 'false'),
  ('resend_api_key', ''),
  ('from_email', ''),
  ('from_name', 'NEFPIXEL'),
  ('reply_to', ''),
  ('site_origin', 'https://nefpixel.vercel.app'),
  ('function_url', 'https://zclwdwelaoyzkmdrsygk.supabase.co/functions/v1/newsletter-send')
on conflict (key) do nothing;

create table if not exists private.integration_secrets (
  key text primary key,
  value text not null default ''
);
alter table private.integration_secrets enable row level security;
alter table private.integration_secrets force row level security;
revoke all on private.integration_secrets from public, anon, authenticated;

insert into private.integration_secrets (key, value) values
  ('meta_capi_token', ''),
  ('internal_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')),
  ('capi_webhook_url', 'https://zclwdwelaoyzkmdrsygk.supabase.co/functions/v1/capi-events')
on conflict (key) do nothing;

create table if not exists private.backup_runs (
  id uuid primary key default gen_random_uuid(),
  status text not null check (status in ('success', 'failed')),
  file_name text not null default '',
  size_bytes bigint not null default 0,
  tables_count integer not null default 0,
  total_rows bigint not null default 0,
  sha256 text not null default '',
  error text not null default '',
  created_at timestamptz not null default now()
);
alter table private.backup_runs enable row level security;
alter table private.backup_runs force row level security;
revoke all on private.backup_runs from public, anon, authenticated;
create index if not exists backup_runs_created_idx on private.backup_runs (created_at desc);

create or replace function private.require_service_role()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required.' using errcode = '42501';
  end if;
end;
$$;
revoke all on function private.require_service_role() from public, anon, authenticated;

create or replace function private.config_value(p_key text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select value from private.newsletter_config where key = p_key), '');
$$;

create or replace function private.secret_value(p_key text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select value from private.integration_secrets where key = p_key), '');
$$;
revoke all on function private.config_value(text) from public, anon, authenticated;
revoke all on function private.secret_value(text) from public, anon, authenticated;

-- Service-role-only config readers for Edge Functions.
create or replace function public.edge_get_email_config()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_service_role();
  return jsonb_build_object(
    'enabled', private.config_value('enabled') = 'true',
    'resend_api_key', private.config_value('resend_api_key'),
    'from_email', private.config_value('from_email'),
    'from_name', private.config_value('from_name'),
    'reply_to', private.config_value('reply_to'),
    'site_origin', private.config_value('site_origin'),
    'internal_secret', private.secret_value('internal_secret')
  );
end;
$$;
revoke all on function public.edge_get_email_config() from public, anon, authenticated;
grant execute on function public.edge_get_email_config() to service_role;

create or replace function public.edge_get_capi_config()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mc jsonb;
begin
  perform private.require_service_role();
  select coalesce(marketing_config, '{}'::jsonb) into v_mc from public.store_settings where id = 1;
  return jsonb_build_object(
    'enabled', coalesce((v_mc ->> 'meta_capi_enabled')::boolean, false),
    'pixel_id', coalesce(v_mc ->> 'meta_pixel_id', ''),
    'access_token', private.secret_value('meta_capi_token'),
    'internal_secret', private.secret_value('internal_secret')
  );
end;
$$;
revoke all on function public.edge_get_capi_config() from public, anon, authenticated;
grant execute on function public.edge_get_capi_config() to service_role;

create or replace function public.edge_get_order_for_capi(p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_o public.orders;
begin
  perform private.require_service_role();
  select * into v_o from public.orders where id = p_order_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'order_number', v_o.order_number,
    'event_id', md5('purchase:' || v_o.order_number),
    'created_at', v_o.created_at,
    'total', v_o.total,
    'delivery_fee', v_o.delivery_fee,
    'phone', private.normalize_phone(v_o.customer_phone),
    'email', coalesce(v_o.customer_email, ''),
    'fbp', coalesce(v_o.fb_tracking ->> 'fbp', ''),
    'fbc', coalesce(v_o.fb_tracking ->> 'fbc', ''),
    'num_items', (select coalesce(sum(quantity), 0)::int from public.order_items where order_id = v_o.id),
    'content_ids', coalesce((select jsonb_agg(distinct product_sku) from public.order_items where order_id = v_o.id and product_sku <> ''), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.edge_get_order_for_capi(uuid) from public, anon, authenticated;
grant execute on function public.edge_get_order_for_capi(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Marketing & integration settings RPCs (manager+; never return raw secrets)
-- ---------------------------------------------------------------------------
alter table public.store_settings add column if not exists marketing_config jsonb not null default '{}'::jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'store_settings_marketing_config_object' and conrelid = 'public.store_settings'::regclass) then
    alter table public.store_settings add constraint store_settings_marketing_config_object check (jsonb_typeof(marketing_config) = 'object');
  end if;
end $$;

alter table public.store_settings add column if not exists newsletter_double_opt_in boolean not null default false;
grant select (marketing_config, newsletter_double_opt_in) on public.store_settings to anon, authenticated;
grant update (marketing_config, newsletter_double_opt_in) on public.store_settings to authenticated;

create or replace function public.admin_save_marketing_config(
  p_config jsonb,
  p_capi_token text default null,
  p_clear_capi_token boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean jsonb := '{}'::jsonb;
  v_s public.store_settings;
  v_key text;
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  if p_config is null or jsonb_typeof(p_config) <> 'object' then raise exception 'Invalid marketing configuration.'; end if;

  -- Whitelist public tracking IDs only; access tokens never enter store_settings.
  v_clean := jsonb_strip_nulls(jsonb_build_object(
    'meta_pixel_id', case when coalesce(p_config ->> 'meta_pixel_id', '') ~ '^\d{5,25}$' then p_config ->> 'meta_pixel_id' else '' end,
    'meta_capi_enabled', coalesce((p_config ->> 'meta_capi_enabled')::boolean, false),
    'ga4_id', case when coalesce(p_config ->> 'ga4_id', '') ~ '^G-[A-Z0-9]{4,20}$' then upper(p_config ->> 'ga4_id') else '' end,
    'google_ads_id', case when coalesce(p_config ->> 'google_ads_id', '') ~ '^AW-[0-9]{6,20}$' then upper(p_config ->> 'google_ads_id') else '' end,
    'google_ads_purchase_label', left(private.clean_text(coalesce(p_config ->> 'google_ads_purchase_label', ''), 40), 40),
    'tiktok_pixel_id', case when coalesce(p_config ->> 'tiktok_pixel_id', '') ~ '^[A-Z0-9]{10,30}$' then upper(p_config ->> 'tiktok_pixel_id') else '' end,
    'snapchat_pixel_id', case when coalesce(p_config ->> 'snapchat_pixel_id', '') ~ '^[0-9a-fA-F-]{20,40}$' then lower(p_config ->> 'snapchat_pixel_id') else '' end
  ));
  v_key := null;

  update public.store_settings set marketing_config = v_clean where id = 1;

  if coalesce(p_clear_capi_token, false) then
    update private.integration_secrets set value = '' where key = 'meta_capi_token';
  elsif nullif(btrim(coalesce(p_capi_token, '')), '') is not null then
    if length(p_capi_token) < 20 or length(p_capi_token) > 500 then
      raise exception 'Meta CAPI token looks invalid (expected 20–500 characters).';
    end if;
    update private.integration_secrets set value = btrim(p_capi_token) where key = 'meta_capi_token';
  end if;

  return jsonb_build_object(
    'marketing_config', v_clean,
    'has_capi_token', private.secret_value('meta_capi_token') <> '',
    'internal_secret_configured', private.secret_value('internal_secret') <> ''
  );
end;
$$;
revoke all on function public.admin_save_marketing_config(jsonb, text, boolean) from public, anon;
grant execute on function public.admin_save_marketing_config(jsonb, text, boolean) to authenticated, service_role;

create or replace function public.admin_get_integration_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mc jsonb;
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  select coalesce(marketing_config, '{}'::jsonb) into v_mc from public.store_settings where id = 1;
  return jsonb_build_object(
    'marketing_config', v_mc,
    'has_capi_token', private.secret_value('meta_capi_token') <> '',
    'internal_secret_configured', private.secret_value('internal_secret') <> '',
    'capi_last_status', case
      when coalesce((select value from private.notification_config where key = 'capi_last_status'), '') like '{%'
      then (select value from private.notification_config where key = 'capi_last_status')::jsonb
      else null end
  );
end;
$$;
revoke all on function public.admin_get_integration_status() from public, anon;
grant execute on function public.admin_get_integration_status() to authenticated, service_role;

-- Server-side CAPI Purchase webhook on storefront orders (opt-in, best-effort pg_net).
create or replace function public.notify_order_capi_purchase()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_token text;
  v_mc jsonb;
  v_req bigint;
begin
  if coalesce(NEW.source, '') <> 'storefront' then return NEW; end if;
  select coalesce(marketing_config, '{}'::jsonb) into v_mc from public.store_settings where id = 1;
  if coalesce((v_mc ->> 'meta_capi_enabled')::boolean, false) is not true then return NEW; end if;

  v_token := private.secret_value('meta_capi_token');
  v_secret := private.secret_value('internal_secret');
  v_url := private.secret_value('capi_webhook_url');
  if v_token = '' or v_secret = '' or v_url = '' then return NEW; end if;
  if v_url !~ '^https://[a-z0-9-]+\.supabase\.co/functions/v1/capi-events$' and v_url !~ '^https://[a-z0-9-]+\.supabase\.co/functions/v1/capi-events\?' then
    return NEW;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'net' and p.proname = 'http_post'
  ) then
    return NEW;
  end if;

  begin
    execute 'select net.http_post($1, $2, $3, $4, $5)'
      into v_req
      using v_url,
            jsonb_build_object(
              'event_name', 'Purchase',
              'event_id', md5('purchase:' || NEW.order_number),
              'event_time', extract(epoch from now())::bigint,
              'order_id', NEW.id,
              'source', 'server_order'
            ),
            '{}'::jsonb,
            jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', v_secret),
            4000;
  exception when others then
    null;
  end;
  return NEW;
end;
$$;

drop trigger if exists orders_notify_capi_purchase on public.orders;
create trigger orders_notify_capi_purchase
after insert on public.orders
for each row execute function public.notify_order_capi_purchase();

-- Client CAPI event authorization (rate-limited; never lets browser read secrets).
create or replace function public.authorize_capi_client_event(p_event_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mc jsonb;
  v_name text := btrim(coalesce(p_event_name, ''));
begin
  perform private.enforce_client_rate_limit('capi_event_ip', 60, 60);
  if v_name not in ('PageView', 'ViewContent', 'Search', 'AddToCart', 'AddToWishlist', 'InitiateCheckout', 'Purchase', 'Lead') then
    raise exception 'Event name not allowed.';
  end if;
  select coalesce(marketing_config, '{}'::jsonb) into v_mc from public.store_settings where id = 1;
  return jsonb_build_object(
    'enabled', coalesce((v_mc ->> 'meta_capi_enabled')::boolean, false)
               and private.secret_value('meta_capi_token') <> ''
               and coalesce(v_mc ->> 'meta_pixel_id', '') ~ '^\d{5,25}$',
    'pixel_id', coalesce(v_mc ->> 'meta_pixel_id', '')
  );
end;
$$;
revoke all on function public.authorize_capi_client_event(text) from public, authenticated;
grant execute on function public.authorize_capi_client_event(text) to anon, service_role;

-- Service-role RPC so Edge Function logs non-Purchase / server CAPI deliveries if needed (rate limiting server-side).
create or replace function public.edge_record_capi_log(p_event_name text, p_success boolean, p_detail text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_service_role();
  -- Store latest CAPI status summary in private.notification_config (key-value, non-secret metadata).
  insert into private.notification_config (key, value)
  values ('capi_last_status', jsonb_build_object(
    'event', left(coalesce(p_event_name, ''), 30), 'success', coalesce(p_success, false),
    'detail', left(coalesce(p_detail, ''), 200), 'at', now()
  )::text)
  on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.edge_record_capi_log(text, boolean, text) from public, anon, authenticated;
grant execute on function public.edge_record_capi_log(text, boolean, text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Photo reviews + one-time media upload tickets (RLS-backed on Storage)
-- ---------------------------------------------------------------------------
alter table public.product_reviews add column if not exists images jsonb not null default '[]'::jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'product_reviews_images_array_check' and conrelid = 'public.product_reviews'::regclass) then
    alter table public.product_reviews add constraint product_reviews_images_array_check check (jsonb_typeof(images) = 'array');
  end if;
end $$;
grant select (images) on public.product_reviews to anon, authenticated;

create table if not exists private.media_upload_tickets (
  path text primary key,
  expires_at timestamptz not null,
  used boolean not null default false,
  created_at timestamptz not null default now()
);
alter table private.media_upload_tickets enable row level security;
alter table private.media_upload_tickets force row level security;
revoke all on private.media_upload_tickets from public, anon, authenticated;
create index if not exists media_upload_tickets_expires_idx on private.media_upload_tickets (expires_at);

create or replace function public.request_review_upload_tickets(p_files jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_type text;
  v_size int;
  v_ext text;
  v_path text;
  v_paths jsonb := '[]'::jsonb;
begin
  perform private.enforce_client_rate_limit('review_upload_ticket', 20, 3600);

  if p_files is null or jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) = 0 or jsonb_array_length(p_files) > 4 then
    raise exception 'Attach between 1 and 4 photos.';
  end if;

  for v_item in select value from jsonb_array_elements(p_files) loop
    if jsonb_typeof(v_item) <> 'object' then raise exception 'Invalid file descriptor.'; end if;
    v_type := lower(btrim(coalesce(v_item ->> 'type', '')));
    begin
      v_size := (v_item ->> 'size')::int;
    exception when others then
      raise exception 'Invalid file size.';
    end;
    if v_type not in ('image/webp', 'image/jpeg', 'image/png', 'image/avif') then
      raise exception 'Only WebP, JPEG, PNG or AVIF photos are accepted.';
    end if;
    if v_size is null or v_size <= 0 or v_size > 2097152 then
      raise exception 'Each photo must be 2 MB or smaller.';
    end if;
    v_ext := case v_type when 'image/webp' then 'webp' when 'image/jpeg' then 'jpg' when 'image/png' then 'png' else 'avif' end;
    v_path := 'reviews/' || to_char(now(), 'YYYYMM') || '/' || gen_random_uuid()::text || '.' || v_ext;
    insert into private.media_upload_tickets (path, expires_at) values (v_path, now() + interval '20 minutes');
    v_paths := v_paths || jsonb_build_array(v_path);
  end loop;

  delete from private.media_upload_tickets where expires_at < now() - interval '1 day';
  return jsonb_build_object('ok', true, 'paths', v_paths, 'expires_in_seconds', 1200);
end;
$$;
revoke all on function public.request_review_upload_tickets(jsonb) from public, authenticated;
grant execute on function public.request_review_upload_tickets(jsonb) to anon, service_role;

-- Called by Storage RLS WITH CHECK on hosted Supabase and by local runtime storage handler.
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
  if p_name !~ '^reviews/[0-9]{6}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png|avif)$' then
    return false;
  end if;
  update private.media_upload_tickets
     set used = true
   where path = p_name and used = false and expires_at > now();
  v_ok := found;
  return v_ok;
end;
$$;
revoke all on function public.consume_upload_ticket(text, text) from public, authenticated;
grant execute on function public.consume_upload_ticket(text, text) to anon, service_role;

-- Hosted Storage RLS policy so anonymous guests can ONLY upload ticketed review photo paths.
do $outer$
begin
  if to_regclass('storage.objects') is not null then
    execute $sql$
      drop policy if exists media_review_ticket_insert on storage.objects
    $sql$;
    execute $sql$
      create policy media_review_ticket_insert on storage.objects
      for insert to anon
      with check (bucket_id = 'media' and public.consume_upload_ticket(bucket_id, name))
    $sql$;
    execute $sql$
      grant insert on storage.objects to anon
    $sql$;
  end if;
  if to_regclass('storage.buckets') is not null then
    execute $sql$
      update storage.buckets
         set file_size_limit = 2097152,
             allowed_mime_types = array['image/webp', 'image/png', 'image/jpeg', 'image/avif']::text[]
       where id = 'media'
    $sql$;
  end if;
exception when others then
  -- Never block schema rollout if storage schema is locked down differently; review RPC still validates URLs.
  null;
end;
$outer$;

-- Validate that review image URLs point to our media bucket's reviews/ prefix.
create or replace function private.clean_review_images(p_urls text[])
returns jsonb
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  v_u text;
  v_clean text;
  v_out jsonb := '[]'::jsonb;
begin
  if p_urls is null then return '[]'::jsonb; end if;
  if cardinality(p_urls) > 4 then raise exception 'A review can include up to 4 photos.'; end if;
  foreach v_u in array p_urls loop
    v_clean := btrim(coalesce(v_u, ''));
    continue when v_clean = '';
    if v_clean !~ '^https?://[A-Za-z0-9.:-]+/storage/v1/object/public/media/reviews/[0-9]{6}/[0-9a-f-]{36}\.(webp|jpg|png|avif)$'
       and v_clean !~ '^/storage/v1/object/public/media/reviews/[0-9]{6}/[0-9a-f-]{36}\.(webp|jpg|png|avif)$' then
      raise exception 'Review photos must be uploaded through the review photo uploader.';
    end if;
    if not (v_out @> to_jsonb(v_clean)) then
      v_out := v_out || jsonb_build_array(v_clean);
    end if;
  end loop;
  return v_out;
end;
$$;
revoke all on function private.clean_review_images(text[]) from public, anon, authenticated;

drop function if exists public.submit_review(uuid, text, integer, text, text, text, text);

create or replace function public.submit_review(
  p_product_id uuid,
  p_author_name text,
  p_rating integer,
  p_title text,
  p_body text,
  p_order_number text default null,
  p_phone text default null,
  p_images text[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_name text := private.clean_text(p_author_name, 80);
  v_title text := private.clean_text(p_title, 120);
  v_body text := private.clean_text(p_body, 1500);
  v_number text := upper(private.clean_text(p_order_number, 32));
  v_phone text := private.normalize_phone(coalesce(p_phone, ''));
  v_order_id uuid;
  v_verified boolean := false;
  v_images jsonb := '[]'::jsonb;
begin
  perform private.enforce_client_rate_limit('review_ip', 3, 600);

  if p_product_id is null or not exists (
    select 1 from public.products where id = p_product_id and status = 'active'
  ) then
    raise exception 'Product not found.';
  end if;
  if length(v_name) < 2 then raise exception 'Please enter your name.'; end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then raise exception 'Please choose a rating from 1 to 5.'; end if;
  if length(coalesce(p_body, '')) > 1500 or length(v_body) < 5 then
    raise exception 'Please write a review between 5 and 1500 characters.';
  end if;

  v_images := private.clean_review_images(p_images);

  if v_number <> '' or v_phone <> '' then
    if v_number !~ '^NP-[0-9]{4}-[A-Z0-9]{5,10}$' or v_phone !~ '^0[5-7][0-9]{8}$' then
      raise exception 'Enter a valid order number and phone to verify your purchase.';
    end if;
    select o.id into v_order_id from public.orders as o
     where o.order_number = v_number
       and private.normalize_phone(o.customer_phone) = v_phone
       and o.status = 'delivered'
       and exists (
         select 1 from public.order_items oi
          where oi.order_id = o.id and oi.product_id = p_product_id
       )
     limit 1;
    if not found then
      raise exception 'We could not verify a delivered order with that reference and phone containing this product.';
    end if;
    v_verified := true;
  end if;

  insert into public.product_reviews (product_id, author_name, rating, title, body, status, is_verified, order_id, images)
  values (p_product_id, v_name, p_rating, v_title, v_body, 'pending', v_verified, v_order_id, v_images)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'status', 'pending', 'is_verified', v_verified);
end;
$$;
revoke all on function public.submit_review(uuid, text, integer, text, text, text, text, text[]) from public, authenticated;
grant execute on function public.submit_review(uuid, text, integer, text, text, text, text, text[]) to anon, service_role;

-- Admin review moderation list includes image URLs (staff can review photos before approving).
create or replace function public.admin_list_reviews_with_images(p_status text default 'pending', p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(row_to_json(r)) from (
      select pr.id, pr.product_id, pr.author_name, pr.rating, pr.title, pr.body, pr.status::text as status,
             pr.is_verified, pr.created_at, pr.moderated_at, pr.moderated_by, pr.images, p.name as product_name
        from public.product_reviews pr
        join public.products p on p.id = pr.product_id
       where (p_status = 'all' or pr.status::text = p_status)
       order by pr.created_at desc
       limit greatest(1, least(coalesce(p_limit, 100), 500))
    ) r
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_reviews_with_images(text, integer) from public, anon;
grant execute on function public.admin_list_reviews_with_images(text, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. On-site Q&A answer notifications (by stored IDs or verified phone)
-- ---------------------------------------------------------------------------
create or replace function public.get_questions_by_ids(p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  perform private.enforce_client_rate_limit('qa_by_ids', 40, 60);
  if p_ids is null or cardinality(p_ids) = 0 then return '[]'::jsonb; end if;
  if cardinality(p_ids) > 30 then
    select array(select unnest(p_ids) limit 30) into v_ids;
  else
    v_ids := p_ids;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', q.id, 'product_id', q.product_id, 'product_slug', p.slug, 'product_name', p.name,
      'question', q.question, 'answer', q.answer, 'status', q.status,
      'answered_at', q.answered_at, 'created_at', q.created_at
    ) order by q.created_at desc)
    from public.product_questions q
    join public.products p on p.id = q.product_id
    where q.id = any(v_ids) and q.status <> 'hidden'
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.get_questions_by_ids(uuid[]) from public, authenticated;
grant execute on function public.get_questions_by_ids(uuid[]) to anon, service_role;

create or replace function public.get_my_questions_by_phone(p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text := private.normalize_phone(coalesce(p_phone, ''));
begin
  perform private.enforce_client_rate_limit('qa_phone_ip', 20, 600);
  if v_phone !~ '^0[5-7][0-9]{8}$' then
    raise exception 'Please enter a valid Algerian mobile number.';
  end if;
  perform private.enforce_rate_limit('qa_phone_lookup', md5(private.request_ip() || ':' || v_phone), 10, 3600);

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', q.id, 'product_id', q.product_id, 'product_slug', p.slug, 'product_name', p.name,
      'question', q.question, 'answer', q.answer, 'status', q.status,
      'answered_at', q.answered_at, 'created_at', q.created_at
    ) order by q.created_at desc)
    from (
      select * from public.product_questions where phone = v_phone and status <> 'hidden' order by created_at desc limit 25
    ) q
    join public.products p on p.id = q.product_id
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.get_my_questions_by_phone(text) from public, authenticated;
grant execute on function public.get_my_questions_by_phone(text) to anon, service_role;

-- Also expose variant_label on order_items for guest track; (already added in Migration 2 track_order).

-- ---------------------------------------------------------------------------
-- 5. Newsletter campaigns, double opt-in, deliveries & email config
-- ---------------------------------------------------------------------------
alter table public.newsletter_subscribers add column if not exists confirmed boolean not null default true;
alter table public.newsletter_subscribers add column if not exists confirm_token uuid not null default gen_random_uuid();
alter table public.newsletter_subscribers add column if not exists tags text[] not null default '{}'::text[];

create unique index if not exists newsletter_subscribers_confirm_token_key on public.newsletter_subscribers (confirm_token);

create table if not exists public.newsletter_campaigns (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 160),
  subjects jsonb not null default '{}'::jsonb,
  bodies jsonb not null default '{}'::jsonb,
  cta_labels jsonb not null default '{}'::jsonb,
  cta_url text not null default '',
  segment jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'sending', 'sent', 'cancelled')),
  scheduled_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  total_recipients integer not null default 0,
  sent_count integer not null default 0,
  failed_count integer not null default 0,
  mode text not null default 'log',
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists newsletter_campaigns_status_idx on public.newsletter_campaigns (status, scheduled_at);

drop trigger if exists newsletter_campaigns_touch on public.newsletter_campaigns;
create trigger newsletter_campaigns_touch before update on public.newsletter_campaigns
for each row execute function public.set_updated_at();

create table if not exists public.newsletter_deliveries (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid references public.newsletter_campaigns (id) on delete cascade,
  kind text not null default 'campaign' check (kind in ('campaign', 'test', 'confirm')),
  subscriber_id uuid references public.newsletter_subscribers (id) on delete cascade,
  email text not null,
  locale text not null default 'fr',
  subject text not null default '',
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  provider_message_id text not null default '',
  error text not null default '',
  attempts integer not null default 0,
  body_html text not null default '',
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists newsletter_deliveries_unique_sub
  on public.newsletter_deliveries (campaign_id, subscriber_id)
  where campaign_id is not null and kind = 'campaign' and subscriber_id is not null;
create index if not exists newsletter_deliveries_campaign_status_idx on public.newsletter_deliveries (campaign_id, status);
create index if not exists newsletter_deliveries_status_created_idx on public.newsletter_deliveries (status, created_at desc);

alter table public.newsletter_campaigns enable row level security;
alter table public.newsletter_deliveries enable row level security;

drop policy if exists newsletter_campaigns_staff_read on public.newsletter_campaigns;
create policy newsletter_campaigns_staff_read on public.newsletter_campaigns
  for select to authenticated using (public.is_staff());
drop policy if exists newsletter_deliveries_staff_read on public.newsletter_deliveries;
create policy newsletter_deliveries_staff_read on public.newsletter_deliveries
  for select to authenticated using (public.is_staff());

revoke all on public.newsletter_campaigns, public.newsletter_deliveries from public, anon, authenticated;
grant select on public.newsletter_campaigns, public.newsletter_deliveries to authenticated;

-- Branded, XSS-safe HTML email renderer (localized plain text with **bold** + CTA + unsubscribe link).
create or replace function private.render_newsletter_html(
  p_subject text,
  p_body_text text,
  p_cta_label text,
  p_cta_url text,
  p_unsubscribe_url text,
  p_locale text,
  p_store_name text,
  p_site_origin text
)
returns text
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  v_esc text;
  v_paras text := '';
  v_part text;
  v_dir text := case when p_locale = 'ar' then 'rtl' else 'ltr' end;
  v_font text := case when p_locale = 'ar' then 'Tahoma, Arial, sans-serif' else 'Arial, Helvetica, sans-serif' end;
  v_footer text;
begin
  v_esc := replace(replace(replace(coalesce(p_body_text, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;');
  v_esc := regexp_replace(v_esc, '\*\*([^*]{1,200})\*\*', '<strong>\1</strong>', 'g');

  for v_part in select unnest(string_to_array(v_esc, E'\n\n')) loop
    v_paras := v_paras || '<p style="margin:0 0 14px;line-height:1.7;color:#222">' || replace(v_part, E'\n', '<br>') || '</p>';
  end loop;

  if coalesce(p_cta_label, '') <> '' and coalesce(p_cta_url, '') <> '' then
    v_paras := v_paras || '<p style="margin:22px 0;text-align:center"><a href="' || p_cta_url || '" style="display:inline-block;background:#ee2367;color:#ffffff;text-decoration:none;padding:13px 28px;border-radius:8px;font-weight:700">' || p_cta_label || '</a></p>';
  end if;

  v_footer := case when p_locale = 'ar'
    then 'لإلغاء الاشتراك في هذه الرسائل انقر هنا'
    when p_locale = 'fr' then 'Pour vous désabonner de cette newsletter, cliquez ici'
    else 'To unsubscribe from this newsletter, click here' end;

  return '<!doctype html><html dir="' || v_dir || '"><head><meta charset="utf-8"></head>' ||
    '<body style="margin:0;padding:0;background:#f6f6f8;font-family:' || v_font || '">' ||
    '<div style="max-width:600px;margin:0 auto;padding:24px 12px">' ||
    '<div style="background:#ffffff;border:1px solid #e8e8ec;border-radius:12px;padding:28px">' ||
    '<div style="font-size:20px;font-weight:800;color:#ee2367;margin-bottom:18px">' || replace(replace(p_store_name, '&', '&amp;'), '<', '&lt;') || '</div>' ||
    '<h1 style="font-size:20px;color:#101014;margin:0 0 18px">' || replace(replace(p_subject, '&', '&amp;'), '<', '&lt;') || '</h1>' ||
    v_paras ||
    '<hr style="border:none;border-top:1px solid #eee;margin:24px 0">' ||
    case when coalesce(p_unsubscribe_url, '') <> ''
      then '<p style="font-size:12px;color:#777;margin:0"><a href="' || p_unsubscribe_url || '" style="color:#777;text-decoration:underline">' || v_footer || '</a></p>'
      else '' end ||
    '</div>' ||
    '<p style="font-size:11px;color:#999;text-align:center;margin-top:12px"><a href="' || p_site_origin || '" style="color:#999">' || p_site_origin || '</a></p>' ||
    '</div></body></html>';
end;
$$;
revoke all on function private.render_newsletter_html(text, text, text, text, text, text, text, text) from public, anon, authenticated;

create or replace function private.resolve_localized(p_map jsonb, p_locale text, p_max integer)
returns text
language sql
immutable
security definer
set search_path = ''
as $$
  select left(
    coalesce(
      nullif(btrim(coalesce(p_map ->> (case when p_locale in ('fr','en','ar') then p_locale else 'fr' end), '')), ''),
      nullif(btrim(coalesce(p_map ->> 'en', '')), ''),
      nullif(btrim(coalesce(p_map ->> 'fr', '')), ''),
      nullif(btrim(coalesce(p_map ->> 'ar', '')), ''),
      ''
    ),
    greatest(1, p_max)
  );
$$;
revoke all on function private.resolve_localized(jsonb, text, integer) from public, anon, authenticated;

-- Campaign recipient filter SQL fragment logic shared via helper boolean.
create or replace function private.subscriber_in_segment(p_sub public.newsletter_subscribers, p_segment jsonb)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $$
  select p_sub.status = 'subscribed'
     and p_sub.confirmed = true
     and (
       coalesce(p_segment ->> 'locale', 'all') in ('', 'all')
       or p_sub.locale = p_segment ->> 'locale'
     )
     and (
       coalesce(p_segment ->> 'source', 'all') in ('', 'all')
       or p_sub.source = p_segment ->> 'source'
     );
$$;
revoke all on function private.subscriber_in_segment(public.newsletter_subscribers, jsonb) from public, anon, authenticated;

create or replace function private.campaign_delivery_subject(p_camp public.newsletter_campaigns, p_locale text)
returns text
language sql
immutable
security definer
set search_path = ''
as $$
  select private.resolve_localized(p_camp.subjects, p_locale, 200);
$$;

create or replace function public.subscribe_newsletter(
  p_email text,
  p_locale text default 'fr',
  p_source text default 'footer'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_locale text := case when p_locale in ('fr', 'en', 'ar') then p_locale else 'fr' end;
  v_source text := lower(private.clean_text(p_source, 20));
  v_doi boolean := false;
  v_existing public.newsletter_subscribers;
begin
  perform private.enforce_client_rate_limit('newsletter_ip', 6, 60);

  if length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Please enter a valid email address.';
  end if;
  if v_source not in ('footer', 'checkout', 'admin') then
    v_source := 'footer';
  end if;

  perform private.enforce_rate_limit('newsletter_email', md5(private.request_ip() || ':' || v_email), 2, 600);

  select newsletter_double_opt_in into v_doi from public.store_settings where id = 1;
  select * into v_existing from public.newsletter_subscribers where lower(email) = v_email limit 1;

  if not v_doi then
    insert into public.newsletter_subscribers (email, locale, source, status, confirmed, unsubscribed_at)
    values (v_email, v_locale, v_source, 'subscribed', true, null)
    on conflict (lower(email)) do update set
      locale = excluded.locale, source = excluded.source, status = 'subscribed',
      confirmed = true, unsubscribed_at = null;
    return jsonb_build_object('subscribed', true, 'requires_confirmation', false, 'email', v_email);
  end if;

  -- Double opt-in enabled: already-confirmed subscribers stay subscribed immediately.
  if found and v_existing.confirmed then
    update public.newsletter_subscribers
       set status = 'subscribed', unsubscribed_at = null, locale = v_locale
     where id = v_existing.id;
    return jsonb_build_object('subscribed', true, 'requires_confirmation', false, 'email', v_email);
  end if;

  insert into public.newsletter_subscribers (email, locale, source, status, confirmed, unsubscribed_at)
  values (v_email, v_locale, v_source, 'unsubscribed', false, now())
  on conflict (lower(email)) do update set
    locale = excluded.locale, source = excluded.source, status = 'unsubscribed',
    confirmed = false, confirm_token = gen_random_uuid();

  -- Best-effort automatic confirmation email via pg_net to newsletter-send Edge Function.
  begin
    perform private.trigger_newsletter_confirm_email(v_email);
  exception when others then
    null;
  end;

  return jsonb_build_object('subscribed', false, 'requires_confirmation', true, 'email', v_email);
end;
$$;
revoke all on function public.subscribe_newsletter(text, text, text) from public, authenticated;
grant execute on function public.subscribe_newsletter(text, text, text) to anon, service_role;

create or replace function private.trigger_newsletter_confirm_email(p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text := private.config_value('function_url');
  v_secret text := private.secret_value('internal_secret');
  v_req bigint;
begin
  if v_url = '' or v_secret = '' then return; end if;
  if not exists (
    select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'net' and p.proname = 'http_post'
  ) then
    return;
  end if;
  execute 'select net.http_post($1, $2, $3, $4, $5)'
    into v_req
    using v_url,
          jsonb_build_object('mode', 'confirm', 'email', p_email),
          '{}'::jsonb,
          jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', v_secret),
          4000;
end;
$$;
revoke all on function private.trigger_newsletter_confirm_email(text) from public, anon, authenticated;

create or replace function public.confirm_newsletter(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  perform private.enforce_client_rate_limit('newsletter_confirm', 20, 600);
  if p_token is null then return jsonb_build_object('ok', false); end if;
  update public.newsletter_subscribers
     set confirmed = true, status = 'subscribed', unsubscribed_at = null
   where confirm_token = p_token
  returning email into v_email;
  if not found then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'email', v_email);
end;
$$;
revoke all on function public.confirm_newsletter(uuid) from public, authenticated;
grant execute on function public.confirm_newsletter(uuid) to anon, service_role;

create or replace function public.unsubscribe_newsletter(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $f$
declare
  v_doi boolean := false;
begin
  perform private.enforce_client_rate_limit('unsub_ip', 20, 600);
  if p_token is null then return jsonb_build_object('ok', false); end if;
  select newsletter_double_opt_in into v_doi from public.store_settings where id = 1;
  update public.newsletter_subscribers
     set status = 'unsubscribed', unsubscribed_at = now(),
         confirmed = case when v_doi then false else confirmed end
   where unsubscribe_token = p_token;
  return jsonb_build_object('ok', found);
end;
$f$;
revoke all on function public.unsubscribe_newsletter(uuid) from public, authenticated;
grant execute on function public.unsubscribe_newsletter(uuid) to anon, service_role;

-- Email settings RPCs (manager+; never expose Resend API key back to browser).
create or replace function public.admin_get_email_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_enabled text := private.config_value('enabled');
  v_key text := private.config_value('resend_api_key');
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'enabled', v_enabled = 'true',
    'has_api_key', v_key <> '',
    'from_email', private.config_value('from_email'),
    'from_name', private.config_value('from_name'),
    'reply_to', private.config_value('reply_to'),
    'site_origin', private.config_value('site_origin'),
    'mode', case when v_enabled = 'true' and v_key <> '' then 'live' else 'log' end,
    'double_opt_in', (select newsletter_double_opt_in from public.store_settings where id = 1)
  );
end;
$$;
revoke all on function public.admin_get_email_settings() from public, anon;
grant execute on function public.admin_get_email_settings() to authenticated, service_role;

create or replace function public.admin_save_email_settings(p_settings jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from_email text;
  v_reply_to text;
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then raise exception 'Invalid settings.'; end if;

  v_from_email := lower(btrim(private.clean_text(coalesce(p_settings ->> 'from_email', ''), 254)));
  v_reply_to := lower(btrim(private.clean_text(coalesce(p_settings ->> 'reply_to', ''), 254)));
  if v_from_email <> '' and v_from_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Invalid From email address.'; end if;
  if v_reply_to <> '' and v_reply_to !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Invalid Reply-to email address.'; end if;

  update private.newsletter_config set value = case when p_settings ->> 'enabled' = 'true' then 'true' else 'false' end where key = 'enabled';
  update private.newsletter_config set value = left(private.clean_text(coalesce(p_settings ->> 'from_name', 'NEFPIXEL'), 80), 80) where key = 'from_name';
  update private.newsletter_config set value = v_from_email where key = 'from_email';
  update private.newsletter_config set value = v_reply_to where key = 'reply_to';

  if p_settings ? 'site_origin' then
    declare v_site text := rtrim(btrim(coalesce(p_settings ->> 'site_origin', '')), '/');
    begin
      if v_site <> '' and v_site !~ '^https?://[A-Za-z0-9.:-]+$' then raise exception 'Site origin must be an http(s) origin without a path.'; end if;
      if v_site <> '' then update private.newsletter_config set value = v_site where key = 'site_origin'; end if;
    end;
  end if;

  if coalesce((p_settings ->> 'clear_api_key')::boolean, false) then
    update private.newsletter_config set value = '' where key = 'resend_api_key';
  elsif nullif(btrim(coalesce(p_settings ->> 'api_key', '')), '') is not null then
    if length(btrim(p_settings ->> 'api_key')) < 10 or length(btrim(p_settings ->> 'api_key')) > 200 then
      raise exception 'Resend API key looks invalid.';
    end if;
    update private.newsletter_config set value = btrim(p_settings ->> 'api_key') where key = 'resend_api_key';
  end if;

  update public.store_settings
     set newsletter_double_opt_in = coalesce((p_settings ->> 'double_opt_in')::boolean, newsletter_double_opt_in)
   where id = 1;

  return public.admin_get_email_settings();
end;
$$;
revoke all on function public.admin_save_email_settings(jsonb) from public, anon;
grant execute on function public.admin_save_email_settings(jsonb) to authenticated, service_role;

-- Subscriber confirm link helper for admin (copy link manually in log mode).
create or replace function public.admin_get_subscriber_confirm_links(p_limit integer default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_origin text := private.config_value('site_origin');
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', id, 'email', email, 'confirm_url', v_origin || '/newsletter-confirm?token=' || confirm_token::text
    )) from (
      select id, email, confirm_token from public.newsletter_subscribers
      where confirmed = false and status <> 'subscribed'
      order by created_at desc limit greatest(1, least(coalesce(p_limit, 100), 500))
    ) s
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_get_subscriber_confirm_links(integer) from public, anon;
grant execute on function public.admin_get_subscriber_confirm_links(integer) to authenticated, service_role;

create or replace function public.admin_count_campaign_recipients(p_segment jsonb)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_seg jsonb := case when jsonb_typeof(p_segment) = 'object' then p_segment else '{}'::jsonb end;
  v_n int;
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  select count(*) into v_n
    from public.newsletter_subscribers s
   where s.status = 'subscribed' and s.confirmed = true
     and (coalesce(v_seg ->> 'locale', 'all') in ('', 'all') or s.locale = v_seg ->> 'locale')
     and (coalesce(v_seg ->> 'source', 'all') in ('', 'all') or s.source = v_seg ->> 'source');
  return coalesce(v_n, 0);
end;
$$;
revoke all on function public.admin_count_campaign_recipients(jsonb) from public, anon;
grant execute on function public.admin_count_campaign_recipients(jsonb) to authenticated, service_role;

create or replace function public.admin_list_campaigns(p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  -- Opportunistically start due scheduled campaigns for manager+ visitors.
  if public.is_manager() then
    perform private.start_due_campaigns_core(5);
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(c) order by c.created_at desc) from (
      select * from public.newsletter_campaigns order by created_at desc
      limit greatest(1, least(coalesce(p_limit, 50), 200))
    ) c
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_campaigns(integer) from public, anon;
grant execute on function public.admin_list_campaigns(integer) to authenticated, service_role;

create or replace function public.admin_save_campaign(p_campaign jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_existing public.newsletter_campaigns;
  v_title text := private.clean_text(coalesce(p_campaign ->> 'title', ''), 160);
  v_subjects jsonb := coalesce(p_campaign -> 'subjects', '{}'::jsonb);
  v_bodies jsonb := coalesce(p_campaign -> 'bodies', '{}'::jsonb);
  v_cta_labels jsonb := coalesce(p_campaign -> 'cta_labels', '{}'::jsonb);
  v_cta_url text := btrim(coalesce(p_campaign ->> 'cta_url', ''));
  v_seg jsonb := coalesce(p_campaign -> 'segment', '{}'::jsonb);
  v_sched timestamptz;
  v_status text;
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  if p_campaign is null or jsonb_typeof(p_campaign) <> 'object' or pg_column_size(p_campaign) > 250000 then
    raise exception 'Invalid campaign payload.';
  end if;
  if char_length(v_title) < 2 then raise exception 'Campaign title must be at least 2 characters.'; end if;
  if jsonb_typeof(v_subjects) <> 'object' or jsonb_typeof(v_bodies) <> 'object' then raise exception 'Subjects and bodies must be objects.';
  end if;
  if char_length(private.resolve_localized(v_subjects, 'en', 200)) < 2 then raise exception 'Enter at least one email subject (2+ characters).'; end if;
  if char_length(private.resolve_localized(v_bodies, 'en', 60000)) < 5 then raise exception 'Enter email body text (at least 5 characters).'; end if;

  -- Normalize fallback chains so every locale resolves cleanly.
  v_subjects := jsonb_build_object(
    'fr', private.resolve_localized(v_subjects, 'fr', 200),
    'en', private.resolve_localized(v_subjects, 'en', 200),
    'ar', private.resolve_localized(v_subjects, 'ar', 200)
  );
  v_bodies := jsonb_build_object(
    'fr', private.resolve_localized(v_bodies, 'fr', 60000),
    'en', private.resolve_localized(v_bodies, 'en', 60000),
    'ar', private.resolve_localized(v_bodies, 'ar', 60000)
  );
  v_cta_labels := jsonb_build_object(
    'fr', private.resolve_localized(v_cta_labels, 'fr', 80),
    'en', private.resolve_localized(v_cta_labels, 'en', 80),
    'ar', private.resolve_localized(v_cta_labels, 'ar', 80)
  );
  if v_cta_url <> '' and v_cta_url !~ '^https?://[^[:space:]]+$' and v_cta_url !~ '^/[A-Za-z0-9/_?=&%.-]*$' then
    raise exception 'CTA link must be an https URL or a site path starting with /.';
  end if;
  v_cta_url := left(v_cta_url, 400);

  if jsonb_typeof(v_seg) <> 'object' then raise exception 'Invalid audience segment.'; end if;
  v_seg := jsonb_build_object(
    'locale', case when coalesce(v_seg ->> 'locale', 'all') in ('fr', 'en', 'ar') then v_seg ->> 'locale' else 'all' end,
    'source', case when coalesce(v_seg ->> 'source', 'all') in ('footer', 'checkout', 'admin') then v_seg ->> 'source' else 'all' end
  );

  if nullif(coalesce(p_campaign ->> 'scheduled_at', ''), '') is not null then
    begin
      v_sched := (p_campaign ->> 'scheduled_at')::timestamptz;
    exception when others then
      raise exception 'Invalid scheduled date/time.';
    end;
    v_status := 'scheduled';
  else
    v_sched := null;
    v_status := 'draft';
  end if;

  if private.is_uuid(coalesce(p_campaign ->> 'id', '')) then
    v_id := (p_campaign ->> 'id')::uuid;
    select * into v_existing from public.newsletter_campaigns where id = v_id for update;
    if not found then raise exception 'Campaign not found.'; end if;
    if v_existing.status in ('sending', 'sent') then
      raise exception 'A campaign that is sending or already sent cannot be edited.';
    end if;
    update public.newsletter_campaigns set
      title = v_title, subjects = v_subjects, bodies = v_bodies, cta_labels = v_cta_labels,
      cta_url = v_cta_url, segment = v_seg, status = v_status, scheduled_at = v_sched
    where id = v_id;
  else
    insert into public.newsletter_campaigns (
      title, subjects, bodies, cta_labels, cta_url, segment, status, scheduled_at, created_by
    ) values (
      v_title, v_subjects, v_bodies, v_cta_labels, v_cta_url, v_seg, v_status, v_sched, auth.uid()
    ) returning id into v_id;
  end if;

  return to_jsonb((select c from public.newsletter_campaigns c where c.id = v_id));
end;
$$;
revoke all on function public.admin_save_campaign(jsonb) from public, anon;
grant execute on function public.admin_save_campaign(jsonb) to authenticated, service_role;

create or replace function public.admin_delete_campaign(p_campaign_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  delete from public.newsletter_campaigns where id = p_campaign_id and status in ('draft', 'scheduled', 'cancelled');
  return jsonb_build_object('ok', found);
end;
$$;
revoke all on function public.admin_delete_campaign(uuid) from public, anon;
grant execute on function public.admin_delete_campaign(uuid) to authenticated, service_role;

create or replace function private.start_campaign_core(p_campaign_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.newsletter_campaigns;
  v_mode text;
  v_queued int;
begin
  select * into v_c from public.newsletter_campaigns where id = p_campaign_id for update;
  if not found then raise exception 'Campaign not found.'; end if;
  if v_c.status not in ('draft', 'scheduled') then
    raise exception 'Only draft or scheduled campaigns can be started (current: %).', v_c.status;
  end if;

  v_mode := case when private.config_value('enabled') = 'true' and private.config_value('resend_api_key') <> '' then 'live' else 'log' end;

  insert into public.newsletter_deliveries (campaign_id, kind, subscriber_id, email, locale, subject, status)
  select v_c.id, 'campaign', s.id, s.email, s.locale, private.campaign_delivery_subject(v_c, s.locale), 'queued'
    from public.newsletter_subscribers s
   where s.status = 'subscribed' and s.confirmed = true
     and (coalesce(v_c.segment ->> 'locale', 'all') in ('', 'all') or s.locale = v_c.segment ->> 'locale')
     and (coalesce(v_c.segment ->> 'source', 'all') in ('', 'all') or s.source = v_c.segment ->> 'source')
  on conflict do nothing;

  select count(*) into v_queued from public.newsletter_deliveries d where d.campaign_id = v_c.id and d.status in ('queued', 'sending');

  update public.newsletter_campaigns set
    status = case when v_queued = 0 then 'sent' else 'sending' end,
    mode = v_mode,
    started_at = now(),
    finished_at = case when v_queued = 0 then now() else null end,
    total_recipients = v_queued
  where id = v_c.id;

  return jsonb_build_object('ok', true, 'mode', v_mode, 'queued', v_queued, 'status', case when v_queued = 0 then 'sent' else 'sending' end);
end;
$$;
revoke all on function private.start_campaign_core(uuid) from public, anon, authenticated;

create or replace function private.start_due_campaigns_core(p_limit integer default 5)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_n int := 0;
begin
  for r in
    select id from public.newsletter_campaigns
     where status = 'scheduled' and scheduled_at is not null and scheduled_at <= now()
     order by scheduled_at asc
     limit greatest(1, least(coalesce(p_limit, 5), 20))
     for update skip locked
  loop
    begin
      perform private.start_campaign_core(r.id);
      v_n := v_n + 1;
    exception when others then
      null;
    end;
  end loop;
  return v_n;
end;
$$;
revoke all on function private.start_due_campaigns_core(integer) from public, anon, authenticated;

create or replace function public.admin_start_campaign(p_campaign_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  return private.start_campaign_core(p_campaign_id);
end;
$$;
revoke all on function public.admin_start_campaign(uuid) from public, anon;
grant execute on function public.admin_start_campaign(uuid) to authenticated, service_role;

create or replace function public.admin_cancel_campaign(p_campaign_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  update public.newsletter_campaigns set status = 'cancelled', finished_at = now()
   where id = p_campaign_id and status in ('draft', 'scheduled', 'sending');
  if not found then raise exception 'Campaign cannot be cancelled in its current state.'; end if;
  update public.newsletter_deliveries set status = 'skipped', error = 'Campaign cancelled'
   where campaign_id = p_campaign_id and status in ('queued', 'sending');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_cancel_campaign(uuid) from public, anon;
grant execute on function public.admin_cancel_campaign(uuid) to authenticated, service_role;

-- Used by both staff-manager JWT calls (via Edge Function) and internal service_role/cron pump.
create or replace function private.assert_pump_permission()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') = 'service_role' then return; end if;
  if public.is_manager() then return; end if;
  raise exception 'Manager permission or internal service role required.' using errcode = '42501';
end;
$$;
revoke all on function private.assert_pump_permission() from public, anon, authenticated;

create or replace function public.admin_pump_tick(p_limit integer default 25)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign record;
  v_results jsonb := '[]'::jsonb;
begin
  perform private.assert_pump_permission();
  perform private.start_due_campaigns_core(3);

  for v_campaign in
    select id from public.newsletter_campaigns where status = 'sending' order by started_at asc nulls first limit 3
  loop
    v_results := v_results || jsonb_build_array(public.admin_claim_campaign_batch(v_campaign.id, greatest(1, least(coalesce(p_limit, 25), 50))));
  end loop;
  return jsonb_build_object('batches', v_results);
end;
$$;
revoke all on function public.admin_pump_tick(integer) from public, anon;
grant execute on function public.admin_pump_tick(integer) to authenticated, service_role;

alter table public.newsletter_deliveries add column if not exists claimed_at timestamptz;

create or replace function public.admin_claim_campaign_batch(p_campaign_id uuid, p_limit integer default 25)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.newsletter_campaigns;
  v_rows jsonb;
  v_remaining int;
  v_store_name text;
  v_origin text;
begin
  perform private.assert_pump_permission();
  select * into v_c from public.newsletter_campaigns where id = p_campaign_id;
  if not found then raise exception 'Campaign not found.'; end if;
  if v_c.status <> 'sending' then
    return jsonb_build_object('campaign_id', p_campaign_id, 'status', v_c.status, 'deliveries', '[]'::jsonb, 'remaining', 0);
  end if;

  v_store_name := coalesce((select store_name from public.store_settings where id = 1), 'NEFPIXEL');
  v_origin := private.config_value('site_origin');

  with picked as (
    select d.id from public.newsletter_deliveries d
     where d.campaign_id = p_campaign_id and (
       (d.status = 'queued' and d.attempts < 3)
       or (d.status = 'sending' and d.claimed_at < now() - interval '10 minutes' and d.attempts < 3)
     )
     order by d.created_at asc
     limit greatest(1, least(coalesce(p_limit, 25), 50))
     for update skip locked
  ), upd as (
    update public.newsletter_deliveries d
       set status = 'sending', attempts = d.attempts + 1, claimed_at = now()
      from picked where d.id = picked.id
    returning d.id, d.email, d.subject, d.locale, d.subscriber_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', u.id, 'email', u.email, 'subject', u.subject, 'locale', u.locale,
    'body_html', private.render_newsletter_html(
      u.subject,
      private.resolve_localized(v_c.bodies, u.locale, 60000),
      private.resolve_localized(v_c.cta_labels, u.locale, 80),
      case when coalesce(v_c.cta_url, '') = '' then ''
           when v_c.cta_url ~ '^https?://' then v_c.cta_url
           else v_origin || v_c.cta_url end,
      v_origin || '/unsubscribe?token=' || coalesce((select s.unsubscribe_token::text from public.newsletter_subscribers s where s.id = u.subscriber_id), ''),
      u.locale, v_store_name, v_origin
    )
  )), '[]'::jsonb) into v_rows
  from upd u;

  select count(*) into v_remaining
    from public.newsletter_deliveries d
   where d.campaign_id = p_campaign_id and d.status = 'queued' and d.attempts < 3;

  return jsonb_build_object('campaign_id', p_campaign_id, 'status', 'sending', 'deliveries', v_rows, 'remaining', coalesce(v_remaining, 0));
end;
$$;
revoke all on function public.admin_claim_campaign_batch(uuid, integer) from public, anon;
grant execute on function public.admin_claim_campaign_batch(uuid, integer) to authenticated, service_role;

create or replace function public.admin_complete_campaign_delivery(
  p_delivery_id uuid,
  p_success boolean,
  p_provider_id text default '',
  p_error text default '',
  p_body_html text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_d public.newsletter_deliveries;
  v_new_status text;
  v_remaining int;
begin
  perform private.assert_pump_permission();
  select * into v_d from public.newsletter_deliveries where id = p_delivery_id for update;
  if not found then raise exception 'Delivery not found.'; end if;

  v_new_status := case
    when p_success then 'sent'
    when v_d.attempts >= 3 then 'failed'
    else 'queued'
  end;

  update public.newsletter_deliveries set
    status = v_new_status,
    provider_message_id = case when p_success then left(coalesce(p_provider_id, ''), 120) else provider_message_id end,
    error = case when p_success then '' else left(private.clean_text(coalesce(p_error, ''), 400), 400) end,
    sent_at = case when p_success then coalesce(sent_at, now()) else sent_at end,
    body_html = case when coalesce(p_body_html, '') <> '' then left(p_body_html, 120000) else body_html end,
    claimed_at = case when v_new_status = 'queued' then null else claimed_at end
  where id = p_delivery_id;

  if v_d.campaign_id is not null then
    update public.newsletter_campaigns c set
      sent_count = sub.sent_n,
      failed_count = sub.failed_n,
      status = case
        when c.status = 'sending' and sub.active_n = 0 then 'sent'
        else c.status end,
      finished_at = case
        when c.status = 'sending' and sub.active_n = 0 then now()
        else c.finished_at end
      from (
        select
          count(*) filter (where status = 'sent')::int as sent_n,
          count(*) filter (where status = 'failed')::int as failed_n,
          count(*) filter (where status in ('queued', 'sending'))::int as active_n
          from public.newsletter_deliveries where campaign_id = v_d.campaign_id
      ) sub
    where c.id = v_d.campaign_id;
  end if;

  return jsonb_build_object('ok', true, 'status', v_new_status);
end;
$$;
revoke all on function public.admin_complete_campaign_delivery(uuid, boolean, text, text, text) from public, anon;
grant execute on function public.admin_complete_campaign_delivery(uuid, boolean, text, text, text) to authenticated, service_role;

create or replace function public.admin_get_delivery_payload(p_delivery_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_d public.newsletter_deliveries;
  v_c public.newsletter_campaigns;
  v_body text;
  v_origin text := private.config_value('site_origin');
  v_store_name text;
begin
  perform private.assert_pump_permission();
  select * into v_d from public.newsletter_deliveries where id = p_delivery_id for update;
  if not found then raise exception 'Delivery not found.'; end if;

  select coalesce(store_name, 'NEFPIXEL') into v_store_name from public.store_settings where id = 1;
  v_body := coalesce(v_d.body_html, '');
  if v_body = '' and v_d.campaign_id is not null then
    select * into v_c from public.newsletter_campaigns where id = v_d.campaign_id;
    if found then
      v_body := private.render_newsletter_html(
        v_d.subject,
        private.resolve_localized(v_c.bodies, v_d.locale, 60000),
        private.resolve_localized(v_c.cta_labels, v_d.locale, 80),
        case when coalesce(v_c.cta_url, '') = '' then ''
             when v_c.cta_url ~ '^https?://' then v_c.cta_url else v_origin || v_c.cta_url end,
        v_origin || '/unsubscribe?token=' || coalesce((select s.unsubscribe_token::text from public.newsletter_subscribers s where s.id = v_d.subscriber_id), ''),
        v_d.locale, v_store_name, v_origin
      );
    end if;
  end if;

  if v_d.status = 'queued' then
    update public.newsletter_deliveries set status = 'sending', attempts = attempts + 1, claimed_at = now() where id = p_delivery_id;
  end if;

  return jsonb_build_object(
    'id', v_d.id, 'email', v_d.email, 'subject', v_d.subject, 'locale', v_d.locale,
    'body_html', v_body, 'mode', case when private.config_value('enabled') = 'true' and private.config_value('resend_api_key') <> '' then 'live' else 'log' end,
    'kind', v_d.kind, 'campaign_id', v_d.campaign_id
  );
end;
$$;
revoke all on function public.admin_get_delivery_payload(uuid) from public, anon;
grant execute on function public.admin_get_delivery_payload(uuid) to authenticated, service_role;

create or replace function public.admin_create_test_delivery(
  p_email text,
  p_subject text,
  p_body text,
  p_locale text default 'fr'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(private.clean_text(coalesce(p_email, ''), 254)));
  v_sub text := left(private.clean_text(coalesce(p_subject, ''), 200), 200);
  v_locale text := case when p_locale in ('fr', 'en', 'ar') then p_locale else 'fr' end;
  v_id uuid;
  v_origin text := private.config_value('site_origin');
  v_html text;
begin
  if not public.is_manager() then raise exception 'Manager permission required.' using errcode = '42501'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid recipient email.'; end if;
  if v_sub = '' then v_sub := 'NEFPIXEL test email'; end if;
  if char_length(coalesce(p_body, '')) < 2 then raise exception 'Enter test email body text.'; end if;
  if char_length(p_body) > 20000 then raise exception 'Test email body too long.'; end if;

  v_html := private.render_newsletter_html(
    v_sub, left(p_body, 20000), '', '', '', v_locale,
    coalesce((select store_name from public.store_settings where id = 1), 'NEFPIXEL'), v_origin
  );

  insert into public.newsletter_deliveries (kind, email, locale, subject, status, body_html, attempts)
  values ('test', v_email, v_locale, v_sub, 'queued', v_html, 0)
  returning id into v_id;

  return public.admin_get_delivery_payload(v_id);
end;
$$;
revoke all on function public.admin_create_test_delivery(text, text, text, text) from public, anon;
grant execute on function public.admin_create_test_delivery(text, text, text, text) to authenticated, service_role;

-- Confirmation email payload for double opt-in (service_role / pump permission only; no raw tokens leaked to guests).
create or replace function public.admin_prepare_confirm_delivery(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(private.clean_text(coalesce(p_email, ''), 254)));
  v_s public.newsletter_subscribers;
  v_origin text := private.config_value('site_origin');
  v_url text;
  v_subject text;
  v_body text;
  v_html text;
  v_id uuid;
begin
  perform private.assert_pump_permission();
  select * into v_s from public.newsletter_subscribers where lower(email) = v_email limit 1;
  if not found or v_s.confirmed then return jsonb_build_object('skip', true, 'reason', 'Already confirmed or unknown email.'); end if;

  v_url := v_origin || '/newsletter-confirm?token=' || v_s.confirm_token::text;
  v_subject := case v_s.locale
    when 'ar' then 'أكّد اشتراكك في نشرة ' || coalesce((select store_name from public.store_settings where id = 1), 'NEFPIXEL')
    when 'en' then 'Confirm your NEFPIXEL newsletter subscription'
    else 'Confirmez votre inscription à la newsletter NEFPIXEL' end;
  v_body := case v_s.locale
    when 'ar' then 'مرحباً،' || E'\n\n' || 'اضغط على الزر أدناه لتأكيد اشتراكك واستقبال عروضنا ومنتجاتنا الجديدة عبر البريد الإلكتروني.'
    when 'en' then 'Hello,' || E'\n\n' || 'Please click the button below to confirm your subscription and receive our latest PC hardware deals and restock news.'
    else 'Bonjour,' || E'\n\n' || 'Cliquez sur le bouton ci-dessous pour confirmer votre inscription et recevoir nos offres matériel PC et nouveautés par e-mail.' end;

  v_html := private.render_newsletter_html(
    v_subject, v_body,
    case when v_s.locale = 'ar' then 'تأكيد الاشتراك' when v_s.locale = 'en' then 'Confirm subscription' else 'Confirmer mon inscription' end,
    v_url, '', v_s.locale,
    coalesce((select store_name from public.store_settings where id = 1), 'NEFPIXEL'), v_origin
  );

  insert into public.newsletter_deliveries (kind, subscriber_id, email, locale, subject, status, body_html)
  values ('confirm', v_s.id, v_s.email, v_s.locale, v_subject, 'sending', v_html)
  returning id into v_id;

  return jsonb_build_object(
    'skip', false, 'id', v_id, 'email', v_s.email, 'subject', v_subject, 'locale', v_s.locale,
    'body_html', v_html,
    'mode', case when private.config_value('enabled') = 'true' and private.config_value('resend_api_key') <> '' then 'live' else 'log' end,
    'confirm_url', v_url
  );
end;
$$;
revoke all on function public.admin_prepare_confirm_delivery(text) from public, anon;
grant execute on function public.admin_prepare_confirm_delivery(text) to authenticated, service_role;

create or replace function public.admin_list_campaign_deliveries(p_campaign_id uuid, p_status text default '', p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id, 'email', d.email, 'locale', d.locale, 'subject', d.subject, 'status', d.status,
      'attempts', d.attempts, 'error', d.error, 'provider_message_id', d.provider_message_id,
      'sent_at', d.sent_at, 'created_at', d.created_at
    ) order by d.created_at desc)
    from (
      select * from public.newsletter_deliveries
      where campaign_id = p_campaign_id and (coalesce(p_status, '') = '' or status = p_status)
      order by created_at desc
      limit greatest(1, least(coalesce(p_limit, 100), 500))
    ) d
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_campaign_deliveries(uuid, text, integer) from public, anon;
grant execute on function public.admin_list_campaign_deliveries(uuid, text, integer) to authenticated, service_role;

create or replace function public.admin_list_email_outbox(p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id, 'kind', d.kind, 'campaign_id', d.campaign_id, 'email', d.email, 'subject', d.subject,
      'status', d.status, 'error', d.error, 'body_html', d.body_html, 'sent_at', d.sent_at, 'created_at', d.created_at
    ) order by d.created_at desc)
    from (
      select * from public.newsletter_deliveries
      where kind <> 'campaign' or body_html <> ''
      order by created_at desc
      limit greatest(1, least(coalesce(p_limit, 50), 200))
    ) d
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_email_outbox(integer) from public, anon;
grant execute on function public.admin_list_email_outbox(integer) to authenticated, service_role;

-- Guarded pg_cron schedule (no-op when pg_cron or pg_net is not installed).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (
       select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'net' and p.proname = 'http_post'
     ) then
    begin
      perform cron.unschedule('nefpixel-newsletter-pump');
    exception when others then null;
    end;
    perform cron.schedule(
      'nefpixel-newsletter-pump',
      '*/2 * * * *',
      $job$
      select net.http_post(
        (select value from private.newsletter_config where key = 'function_url'),
        '{"mode":"auto"}'::jsonb,
        '{}'::jsonb,
        jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', (select value from private.integration_secrets where key = 'internal_secret')),
        15000
      )
      $job$
    );
  end if;
exception when others then
  null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Client error reporting (DB-backed error monitoring, PII-redacted, deduplicated)
-- ---------------------------------------------------------------------------
create table if not exists public.client_error_logs (
  id bigint generated always as identity primary key,
  fingerprint text not null unique,
  message text not null,
  stack text not null default '',
  route text not null default '',
  release text not null default '',
  kind text not null default 'error',
  user_agent text not null default '',
  occurrences integer not null default 1,
  resolved boolean not null default false,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

alter table public.client_error_logs enable row level security;
drop policy if exists client_error_manager_read on public.client_error_logs;
create policy client_error_manager_read on public.client_error_logs
  for select to authenticated using (public.is_manager());
revoke all on public.client_error_logs from public, anon, authenticated;
grant select on public.client_error_logs to authenticated;

create or replace function public.report_client_error(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_msg text;
  v_stack text;
  v_route text;
  v_kind text;
  v_rel text;
  v_ua text;
  v_fp text;
begin
  perform private.enforce_client_rate_limit('client_error_report', 30, 600);
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload) > 10000 then
    return jsonb_build_object('ok', false);
  end if;

  v_msg := left(private.clean_text(coalesce(p_payload ->> 'message', ''), 300), 300);
  if v_msg = '' then return jsonb_build_object('ok', false); end if;
  v_msg := regexp_replace(v_msg, '(password|token|authorization)[=:]\S+', '\1=[redacted]', 'gi');

  v_stack := left(coalesce(p_payload ->> 'stack', ''), 1500);
  v_stack := regexp_replace(v_stack, '\?[^\s)]+', '', 'g');
  v_route := left(split_part(coalesce(p_payload ->> 'route', ''), '?', 1), 120);
  v_rel := left(private.clean_text(coalesce(p_payload ->> 'release', ''), 40), 40);
  v_kind := case when coalesce(p_payload ->> 'kind', '') in ('error', 'unhandledrejection', 'react_boundary') then p_payload ->> 'kind' else 'error' end;
  v_ua := left(coalesce(p_payload ->> 'user_agent', ''), 200);
  v_fp := md5(v_kind || ':' || left(v_msg, 120) || ':' || v_route || ':' || coalesce(split_part(v_stack, E'\n', 2), ''));

  insert into public.client_error_logs (fingerprint, message, stack, route, release, kind, user_agent)
  values (v_fp, v_msg, v_stack, v_route, v_rel, v_kind, v_ua)
  on conflict (fingerprint) do update set
    occurrences = public.client_error_logs.occurrences + 1,
    last_seen_at = now(),
    stack = excluded.stack,
    release = excluded.release,
    resolved = false;

  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.report_client_error(jsonb) from public, authenticated;
grant execute on function public.report_client_error(jsonb) to anon, service_role;

create or replace function public.admin_list_client_errors(p_unresolved_only boolean default false, p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(e) order by e.last_seen_at desc) from (
      select * from public.client_error_logs
      where (not coalesce(p_unresolved_only, false) or resolved = false)
      order by last_seen_at desc
      limit greatest(1, least(coalesce(p_limit, 50), 200))
    ) e
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_client_errors(boolean, integer) from public, anon;
grant execute on function public.admin_list_client_errors(boolean, integer) to authenticated, service_role;

create or replace function public.admin_resolve_client_error(p_id bigint, p_resolved boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  update public.client_error_logs set resolved = coalesce(p_resolved, true) where id = p_id;
  return jsonb_build_object('ok', found);
end;
$$;
revoke all on function public.admin_resolve_client_error(bigint, boolean) from public, anon;
grant execute on function public.admin_resolve_client_error(bigint, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Backups (service_role export with FK topological ordering) & System Health
-- ---------------------------------------------------------------------------
create or replace function public.admin_backup_manifest()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tables jsonb := '[]'::jsonb;
  r record;
  v_cnt bigint;
  v_pks text[];
  v_total bigint := 0;
begin
  perform private.require_service_role();

  -- True topological order (imperative Kahn's algorithm) of public base tables:
  -- referenced (parent) tables always precede referencing (child) tables.
  declare
    v_remaining text[];
    v_ready text[];
    v_next text[];
    v_tbl text;
    v_dep text;
    v_has_dep boolean;
  begin
    select array_agg(tablename order by tablename) into v_remaining
      from pg_catalog.pg_tables where schemaname = 'public';
    v_remaining := coalesce(v_remaining, array[]::text[]);

    while cardinality(v_remaining) > 0 loop
      v_ready := array[]::text[];
      foreach v_tbl in array v_remaining loop
        v_has_dep := false;
        for v_dep in
          select distinct pref.relname
            from pg_catalog.pg_constraint c
            join pg_catalog.pg_class pc on pc.oid = c.conrelid and pc.relkind = 'r'
            join pg_catalog.pg_namespace ns on ns.oid = pc.relnamespace and ns.nspname = 'public'
            join pg_catalog.pg_class pref on pref.oid = c.confrelid
            join pg_catalog.pg_namespace nref on nref.oid = pref.relnamespace and nref.nspname = 'public'
           where c.contype = 'f' and pc.relname = v_tbl and pc.relname <> pref.relname
        loop
          if v_dep = any(v_remaining) then v_has_dep := true; exit; end if;
        end loop;
        if not v_has_dep then v_ready := array_append(v_ready, v_tbl); end if;
      end loop;
      if cardinality(v_ready) = 0 then
        -- Cyclic FKs (if any): emit remaining tables deterministically.
        v_ready := v_remaining;
      end if;
      v_next := array[]::text[];
      foreach v_tbl in array v_remaining loop
        if not (v_tbl = any(v_ready)) then v_next := array_append(v_next, v_tbl); end if;
      end loop;
      v_remaining := v_next;
      for r in select unnest(v_ready) as tablename loop
        select array_agg(a.attname order by u.ord) into v_pks
          from pg_catalog.pg_index i
          join pg_catalog.pg_class cl on cl.oid = i.indrelid
          join pg_catalog.pg_namespace ns on ns.oid = cl.relnamespace
          join unnest(i.indkey) with ordinality as u(attnum, ord) on true
          join pg_catalog.pg_attribute a on a.attrelid = cl.oid and a.attnum = u.attnum
         where ns.nspname = 'public' and cl.relname = r.tablename and i.indisprimary;
        execute format('select count(*) from public.%I', r.tablename) into v_cnt;
        v_total := v_total + v_cnt;
        v_tables := v_tables || jsonb_build_array(jsonb_build_object(
          'name', r.tablename, 'count', v_cnt, 'pk', coalesce(to_jsonb(v_pks), '[]'::jsonb)
        ));
      end loop;
    end loop;
  end;

  return jsonb_build_object('generated_at', now(), 'tables', v_tables, 'total_rows', v_total);
end;
$$;
revoke all on function public.admin_backup_manifest() from public, anon, authenticated;
grant execute on function public.admin_backup_manifest() to service_role;

create or replace function public.admin_backup_export_table(p_table text, p_offset integer default 0, p_limit integer default 1000)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pks text[];
  v_order text;
  v_rows jsonb;
begin
  perform private.require_service_role();
  if not exists (select 1 from pg_catalog.pg_tables where schemaname = 'public' and tablename = p_table) then
    raise exception 'Unknown public table for backup.';
  end if;

  select array_agg(a.attname order by u.ord) into v_pks
    from pg_catalog.pg_index i
    join pg_catalog.pg_class cl on cl.oid = i.indrelid
    join pg_catalog.pg_namespace ns on ns.oid = cl.relnamespace
    join unnest(i.indkey) with ordinality as u(attnum, ord) on true
    join pg_catalog.pg_attribute a on a.attrelid = cl.oid and a.attnum = u.attnum
   where ns.nspname = 'public' and cl.relname = p_table and i.indisprimary;

  if v_pks is null or cardinality(v_pks) = 0 then
    v_order := 'ctid';
  else
    select string_agg(format('%I', col), ', ') into v_order from unnest(v_pks) col;
  end if;

  execute format(
    'select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from (select * from public.%I order by %s limit %s offset %s) t',
    p_table, v_order, greatest(1, least(coalesce(p_limit, 1000), 2000)), greatest(0, coalesce(p_offset, 0))
  ) into v_rows;

  return v_rows;
end;
$$;
revoke all on function public.admin_backup_export_table(text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_backup_export_table(text, integer, integer) to service_role;

create or replace function public.admin_record_backup_run(
  p_status text,
  p_file_name text default '',
  p_size_bytes bigint default 0,
  p_tables_count integer default 0,
  p_total_rows bigint default 0,
  p_sha256 text default '',
  p_error text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_service_role();
  if p_status not in ('success', 'failed') then raise exception 'Invalid backup status.'; end if;
  insert into private.backup_runs (status, file_name, size_bytes, tables_count, total_rows, sha256, error)
  values (
    p_status, left(coalesce(p_file_name, ''), 200), greatest(0, coalesce(p_size_bytes, 0)),
    greatest(0, coalesce(p_tables_count, 0)), greatest(0, coalesce(p_total_rows, 0)),
    left(coalesce(p_sha256, ''), 80), left(private.clean_text(coalesce(p_error, ''), 400), 400)
  );
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_record_backup_run(text, text, bigint, integer, bigint, text, text) from public, anon, authenticated;
grant execute on function public.admin_record_backup_run(text, text, bigint, integer, bigint, text, text) to service_role;

create or replace function public.admin_get_system_health()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then raise exception 'Not authorized.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'checked_at', now(),
    'postgres_version', current_setting('server_version'),
    'products_count', (select count(*) from public.products),
    'orders_total', (select count(*) from public.orders),
    'pending_orders', (select count(*) from public.orders where status = 'pending'),
    'active_serials_in_stock', (select count(*) from public.serial_units where status = 'in_stock'),
    'open_purchase_orders', (select count(*) from public.purchase_orders where status in ('draft', 'ordered', 'partially_received')),
    'unresolved_errors', (select count(*) from public.client_error_logs where resolved = false),
    'last_backup', coalesce((
      select to_jsonb(b) from (select created_at, status, file_name, size_bytes, tables_count, total_rows from private.backup_runs order by created_at desc limit 1) b
    ), null),
    'email_mode', case when private.config_value('enabled') = 'true' and private.config_value('resend_api_key') <> '' then 'live' else 'log' end,
    'capi_enabled', coalesce((select (marketing_config ->> 'meta_capi_enabled')::boolean from public.store_settings where id = 1), false),
    'has_capi_token', private.secret_value('meta_capi_token') <> '',
    'scheduled_campaigns', (select count(*) from public.newsletter_campaigns where status = 'scheduled'),
    'sending_campaigns', (select count(*) from public.newsletter_campaigns where status = 'sending'),
    'schema_features', jsonb_build_object(
      'product_variants', to_regclass('public.product_variants') is not null,
      'purchase_orders', to_regclass('public.purchase_orders') is not null,
      'serial_units', to_regclass('public.serial_units') is not null,
      'credit_notes', to_regclass('public.credit_notes') is not null,
      'newsletter_campaigns', to_regclass('public.newsletter_campaigns') is not null
    ),
    'cron_scheduled', exists (select 1 from pg_extension where extname = 'pg_cron')
  );
end;
$$;
revoke all on function public.admin_get_system_health() from public, anon;
grant execute on function public.admin_get_system_health() to authenticated, service_role;
