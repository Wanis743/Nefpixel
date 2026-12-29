-- NEFPIXEL security follow-up: remove the temporary owner 24h MFA skip once EVERY active staff
-- account has a verified TOTP factor (enforced by the deployment script and safe on fresh installs).
-- Staff must authenticate with AAL2 and a verified TOTP factor for all privileged roles.

create or replace function private.staff_mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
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
$function$;

drop function if exists public.get_owner_mfa_skip();
drop function if exists public.set_owner_mfa_skip(integer);
drop table if exists private.owner_mfa_skip;
