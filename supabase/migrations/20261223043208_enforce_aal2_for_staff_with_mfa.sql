-- Staff accounts that have enrolled a verified factor must use AAL2.
-- Accounts without a verified factor remain on the staged rollout path so existing
-- production staff are not locked out before they have enrolled their authenticator.

create or replace function private.staff_mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    not exists (
      select 1
      from auth.mfa_factors as factor
      where factor.user_id = auth.uid()
        and factor.status = 'verified'
    )
    or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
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
