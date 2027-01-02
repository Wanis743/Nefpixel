-- Restore owner-only temporary 2FA break-glass skip at the store owner's explicit request.
-- Off by default (expires_at is NULL until enabled). Owner-only role check in SQL, 1-24h clamp, audited.

-- Temporary, owner-only break-glass bypass for mandatory TOTP/AAL2 setup.
-- Off by default. Owner can enable it from the login screen for at most 24 hours (clamped server-side),
-- or end it early. Manager/admin/support roles are NEVER affected. Every toggle is audit-logged.

create table if not exists private.owner_mfa_skip (
  id boolean primary key default true check (id = true),
  expires_at timestamptz,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

insert into private.owner_mfa_skip (id, expires_at)
values (true, null)
on conflict (id) do nothing;

revoke all on private.owner_mfa_skip from public, anon, authenticated;

-- Single chokepoint used by is_staff / is_manager / is_admin / is_owner (and staff-admin RPC check).
create or replace function private.staff_mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    (
      auth.uid() is not null
      and (auth.jwt() ->> 'aal') = 'aal2'
      and exists (
        select 1
        from auth.mfa_factors as factor
        where factor.user_id = auth.uid()
          and factor.factor_type = 'totp'
          and factor.status = 'verified'
      )
    )
    or (
      auth.uid() is not null
      and exists (
        select 1
        from public.profiles as profile
        where profile.id = auth.uid()
          and profile.role = 'owner'
          and profile.is_active
      )
      and exists (
        select 1
        from private.owner_mfa_skip as skip_row
        where skip_row.id = true
          and skip_row.expires_at is not null
          and skip_row.expires_at > now()
      )
    ),
    false
  );
$function$;

create or replace function public.get_owner_mfa_skip()
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_exp timestamptz;
begin
  if auth.uid() is null then return null; end if;
  if not exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner' and p.is_active
  ) then
    return null;
  end if;
  select s.expires_at into v_exp from private.owner_mfa_skip s where s.id = true;
  if v_exp is null or v_exp <= now() then return null; end if;
  return v_exp;
end;
$function$;

revoke all on function public.get_owner_mfa_skip() from public, anon;
grant execute on function public.get_owner_mfa_skip() to authenticated;

create or replace function public.set_owner_mfa_skip(p_hours integer default 24)
returns timestamptz
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_hours integer;
  v_exp timestamptz;
  v_label text := coalesce(nullif(auth.jwt() ->> 'email', ''), 'owner');
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner' and p.is_active
  ) then
    raise exception 'Temporary 2FA skip is restricted to the owner account.' using errcode = '42501';
  end if;

  if coalesce(p_hours, 24) <= 0 then
    update private.owner_mfa_skip set expires_at = null, updated_by = auth.uid(), updated_at = now() where id = true;
    insert into public.admin_audit_log (actor_id, actor_label, action, entity_table, entity_id, summary, changes, severity)
    values (auth.uid(), v_label, 'update', 'security_policy', 'owner_mfa_skip',
            'Owner ended the temporary 2FA skip early',
            jsonb_build_object('mfa_bypass', jsonb_build_object('from', 'active', 'to', 'off')),
            'info');
    return null;
  end if;

  -- Strictly clamp between 1 and 24 hours measured from NOW (never stacks beyond 24h per activation).
  v_hours := least(greatest(coalesce(p_hours, 24), 1), 24);
  v_exp := now() + make_interval(hours => v_hours);

  update private.owner_mfa_skip set expires_at = v_exp, updated_by = auth.uid(), updated_at = now() where id = true;

  insert into public.admin_audit_log (actor_id, actor_label, action, entity_table, entity_id, summary, changes, severity)
  values (auth.uid(), v_label, 'update', 'security_policy', 'owner_mfa_skip',
          'Owner enabled temporary 2FA skip for ' || v_hours || ' hour(s)',
          jsonb_build_object('expires_at', jsonb_build_object('from', null, 'to', v_exp)),
          'warning');

  return v_exp;
end;
$function$;

revoke all on function public.set_owner_mfa_skip(integer) from public, anon;
grant execute on function public.set_owner_mfa_skip(integer) to authenticated;

notify pgrst, 'reload schema';
