-- =============================================================================
-- Migration 5: Row Level Security and privileges
-- Permissions are enforced HERE. The frontend only mirrors them for UX.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Privileges: nothing for anonymous users; no DELETE on business tables
-- (deactivate instead); audit log is read-only for API roles.
-- -----------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant execute on function
  public.has_permission(text),
  public.get_my_permissions(),
  public.current_role_code(),
  public.is_super_admin(),
  public.current_plant_id(),
  public.can_access_plant(uuid),
  public.log_user_admin_event(uuid, text)
to authenticated;

revoke delete, truncate on all tables in schema public from authenticated;
grant delete on public.role_permissions to authenticated;  -- matrix toggles (Super Admin only via RLS)

revoke insert, update, references, trigger on public.audit_logs from authenticated;
revoke insert, update, delete on public.permissions from authenticated;
revoke insert, delete on public.profiles from authenticated;  -- profiles come from auth trigger

-- Future tables created by migrations should not silently become anon-readable
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from anon, public;

-- -----------------------------------------------------------------------------
-- Enable RLS everywhere
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'plants','roles','permissions','role_permissions','profiles',
    'units','customers','products','processes','shifts','machines','operators',
    'application_settings','audit_logs'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Plants
-- -----------------------------------------------------------------------------
create policy plants_select on public.plants for select to authenticated
  using ((select public.can_access_plant(id)));
create policy plants_insert on public.plants for insert to authenticated
  with check ((select public.is_super_admin()));
create policy plants_update on public.plants for update to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

-- -----------------------------------------------------------------------------
-- Roles / permissions / matrix
-- -----------------------------------------------------------------------------
create policy roles_select on public.roles for select to authenticated using (true);
create policy roles_insert on public.roles for insert to authenticated
  with check ((select public.is_super_admin()));
create policy roles_update on public.roles for update to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));

create policy permissions_select on public.permissions for select to authenticated using (true);

create policy role_permissions_select on public.role_permissions for select to authenticated using (true);
create policy role_permissions_insert on public.role_permissions for insert to authenticated
  with check ((select public.is_super_admin()));
create policy role_permissions_delete on public.role_permissions for delete to authenticated
  using ((select public.is_super_admin()));

-- -----------------------------------------------------------------------------
-- Profiles (finer rules enforced by app_private.guard_profile_update trigger)
-- -----------------------------------------------------------------------------
create policy profiles_select on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or ((select public.has_permission('users.view'))
        and (plant_id is null or (select public.can_access_plant(plant_id))))
  );
create policy profiles_update on public.profiles for update to authenticated
  using (
    id = (select auth.uid())
    or ((select public.has_permission('users.manage'))
        and (plant_id is null or (select public.can_access_plant(plant_id))))
  )
  with check (
    id = (select auth.uid())
    or ((select public.has_permission('users.manage'))
        and (plant_id is null or (select public.can_access_plant(plant_id))))
  );

-- -----------------------------------------------------------------------------
-- Company-wide masters: <module>.view to read, <module>.manage to write
-- -----------------------------------------------------------------------------
do $$
declare
  rec record;
begin
  for rec in
    select * from (values
      ('units', 'units'),
      ('customers', 'customers'),
      ('products', 'products'),
      ('processes', 'processes')
    ) as v(tbl, perm)
  loop
    execute format($f$
      create policy %1$s_select on public.%1$I for select to authenticated
        using ((select public.has_permission(%2$L)));
      create policy %1$s_insert on public.%1$I for insert to authenticated
        with check ((select public.has_permission(%3$L)));
      create policy %1$s_update on public.%1$I for update to authenticated
        using ((select public.has_permission(%3$L)))
        with check ((select public.has_permission(%3$L)));
    $f$, rec.tbl, rec.perm || '.view', rec.perm || '.manage');
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Plant-scoped masters: permission AND same plant (Super Admin: all plants)
-- -----------------------------------------------------------------------------
do $$
declare
  rec record;
begin
  for rec in
    select * from (values
      ('shifts', 'shifts'),
      ('machines', 'machines'),
      ('operators', 'operators')
    ) as v(tbl, perm)
  loop
    execute format($f$
      create policy %1$s_select on public.%1$I for select to authenticated
        using ((select public.has_permission(%2$L)) and public.can_access_plant(plant_id));
      create policy %1$s_insert on public.%1$I for insert to authenticated
        with check ((select public.has_permission(%3$L)) and public.can_access_plant(plant_id));
      create policy %1$s_update on public.%1$I for update to authenticated
        using ((select public.has_permission(%3$L)) and public.can_access_plant(plant_id))
        with check ((select public.has_permission(%3$L)) and public.can_access_plant(plant_id));
    $f$, rec.tbl, rec.perm || '.view', rec.perm || '.manage');
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Application settings
-- -----------------------------------------------------------------------------
create policy settings_select on public.application_settings for select to authenticated
  using (
    -- branding + environment flag are needed by every screen (e.g. DEMO banner)
    (plant_id is null and key in ('app.environment', 'company.name', 'company.short_name')
       and (select public.current_role_code()) is not null)
    or ((select public.has_permission('settings.view'))
        and (plant_id is null or public.can_access_plant(plant_id)))
  );
create policy settings_insert on public.application_settings for insert to authenticated
  with check ((select public.has_permission('settings.manage'))
              and (plant_id is null or public.can_access_plant(plant_id)));
create policy settings_update on public.application_settings for update to authenticated
  using ((select public.has_permission('settings.manage'))
         and (plant_id is null or public.can_access_plant(plant_id)))
  with check ((select public.has_permission('settings.manage'))
              and (plant_id is null or public.can_access_plant(plant_id)));

-- -----------------------------------------------------------------------------
-- Audit logs: read-only, and only with audit.view
-- -----------------------------------------------------------------------------
create policy audit_logs_select on public.audit_logs for select to authenticated
  using ((select public.has_permission('audit.view')));

-- -----------------------------------------------------------------------------
-- Realtime: broadcast changes on master tables (RLS still applies to subscribers)
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.customers, public.products, public.machines, public.processes,
      public.operators, public.shifts, public.units, public.profiles;
  end if;
end $$;
