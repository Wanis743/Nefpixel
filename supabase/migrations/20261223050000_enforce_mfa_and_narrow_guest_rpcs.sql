-- Mandatory TOTP assurance for staff and least-privilege execution for public storefront RPCs.

create or replace function private.staff_mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    auth.uid() is not null
    and (auth.jwt() ->> 'aal') = 'aal2'
    and exists (
      select 1
      from auth.mfa_factors as factor
      where factor.user_id = auth.uid()
        and factor.factor_type = 'totp'
        and factor.status = 'verified'
    ),
    false
  );
$$;

revoke all on function private.staff_mfa_satisfied() from public, anon, authenticated, service_role;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.staff_mfa_satisfied() and exists (
    select 1 from public.profiles as profile
    where profile.id = auth.uid()
      and profile.is_active
      and profile.role in ('owner', 'admin', 'manager', 'support')
  );
$$;

create or replace function public.is_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.staff_mfa_satisfied() and exists (
    select 1 from public.profiles as profile
    where profile.id = auth.uid()
      and profile.is_active
      and profile.role in ('owner', 'admin', 'manager')
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.staff_mfa_satisfied() and exists (
    select 1 from public.profiles as profile
    where profile.id = auth.uid()
      and profile.is_active
      and profile.role in ('owner', 'admin')
  );
$$;

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.staff_mfa_satisfied() and exists (
    select 1 from public.profiles as profile
    where profile.id = auth.uid()
      and profile.is_active
      and profile.role = 'owner'
  );
$$;

revoke execute on function public.is_staff() from public, anon;
revoke execute on function public.is_manager() from public, anon;
revoke execute on function public.is_admin() from public, anon;
revoke execute on function public.is_owner() from public, anon;
grant execute on function public.is_staff() to authenticated;
grant execute on function public.is_manager() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_owner() to authenticated;

-- Storefront RPCs are deliberately available to guests through the anonymous client.
-- They are not needed by signed-in staff sessions and must not become a second API path.
revoke execute on function public.get_bestseller_ids(integer) from public, authenticated;
grant execute on function public.get_bestseller_ids(integer) to anon;
revoke execute on function public.place_order(jsonb) from public, authenticated;
grant execute on function public.place_order(jsonb) to anon;
revoke execute on function public.submit_review(uuid, text, integer, text, text) from public, authenticated;
grant execute on function public.submit_review(uuid, text, integer, text, text) to anon;
revoke execute on function public.subscribe_newsletter(text, text, text) from public, authenticated;
grant execute on function public.subscribe_newsletter(text, text, text) to anon;
revoke execute on function public.track_order(text, text) from public, authenticated;
grant execute on function public.track_order(text, text) to anon;
revoke execute on function public.validate_promotion(text, jsonb) from public, authenticated;
grant execute on function public.validate_promotion(text, jsonb) to anon;

-- The rate-limit table is only touched by tightly scoped SECURITY DEFINER routines.
-- No API role receives direct table access.
alter table private.rate_limits enable row level security;
alter table private.rate_limits force row level security;
revoke all on table private.rate_limits from public, anon, authenticated;

-- Generated order references use random identifiers, never calendar-derived prefixes.
create or replace function public.next_order_number()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_code text;
begin
  for i in 1..10 loop
    v_code := 'NP-' || lpad(floor(random() * 10000)::integer::text, 4, '0') || '-' ||
      upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
    if not exists (select 1 from public.orders where order_number = v_code) then
      return v_code;
    end if;
  end loop;
  raise exception 'Could not generate an order number.';
end;
$$;
