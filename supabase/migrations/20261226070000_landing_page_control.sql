alter table public.store_settings add column if not exists landing_config jsonb not null default '{}'::jsonb;
do $s$
begin
  if not exists (select 1 from pg_constraint where conname = 'store_settings_landing_config_object') then
    alter table public.store_settings add constraint store_settings_landing_config_object check (jsonb_typeof(landing_config) = 'object');
  end if;
end;
$s$;
grant select (landing_config) on public.store_settings to anon, authenticated;
grant update (landing_config) on public.store_settings to authenticated;
