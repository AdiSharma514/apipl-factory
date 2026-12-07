-- =============================================================================
-- Migration 2: Access control — roles, permissions, profiles, auth helpers
-- =============================================================================

create table public.roles (
  id           uuid primary key default gen_random_uuid(),
  code         text not null check (code ~ '^[a-z_]{3,40}$'),
  name         text not null,
  description  text,
  is_system    boolean not null default false,  -- system roles cannot be renamed/removed
  rank         smallint not null default 100,   -- lower = more privileged
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  created_by   uuid,
  updated_by   uuid
);
create unique index roles_code_key on public.roles (code);

create table public.permissions (
  id           uuid primary key default gen_random_uuid(),
  code         text not null check (code ~ '^[a-z_]+\.[a-z_]+$'),
  module       text not null,
  description  text not null,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now()
);
create unique index permissions_code_key on public.permissions (code);

create table public.role_permissions (
  role_id        uuid not null references public.roles (id) on delete cascade,
  permission_id  uuid not null references public.permissions (id) on delete cascade,
  created_at     timestamptz not null default now(),
  created_by     uuid,
  primary key (role_id, permission_id)
);
create index role_permissions_permission_idx on public.role_permissions (permission_id);

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text not null,
  full_name   text not null default '',
  phone       text,
  role_id     uuid references public.roles (id) on delete restrict,
  plant_id    uuid references public.plants (id) on delete restrict,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid references public.profiles (id) on delete set null,
  updated_by  uuid references public.profiles (id) on delete set null
);
create unique index profiles_email_key on public.profiles (lower(email));
create index profiles_role_idx  on public.profiles (role_id);
create index profiles_plant_idx on public.profiles (plant_id);

-- Now that profiles exists, link audit columns of earlier tables
alter table public.plants
  add constraint plants_created_by_fkey foreign key (created_by) references public.profiles (id) on delete set null,
  add constraint plants_updated_by_fkey foreign key (updated_by) references public.profiles (id) on delete set null;
alter table public.roles
  add constraint roles_created_by_fkey foreign key (created_by) references public.profiles (id) on delete set null,
  add constraint roles_updated_by_fkey foreign key (updated_by) references public.profiles (id) on delete set null;
alter table public.role_permissions
  add constraint role_permissions_created_by_fkey foreign key (created_by) references public.profiles (id) on delete set null;

create trigger roles_set_metadata
  before insert or update on public.roles
  for each row execute function app_private.set_row_metadata();

create trigger profiles_set_metadata
  before insert or update on public.profiles
  for each row execute function app_private.set_row_metadata();

create or replace function app_private.set_created_by()
returns trigger language plpgsql as $$
begin
  new.created_by := auth.uid();
  return new;
end;
$$;
create trigger role_permissions_set_created_by
  before insert on public.role_permissions
  for each row execute function app_private.set_created_by();

-- -----------------------------------------------------------------------------
-- Authorisation helpers. SECURITY DEFINER so they can read profiles/roles
-- regardless of the caller's RLS; they only ever answer about auth.uid().
-- -----------------------------------------------------------------------------
create or replace function public.current_role_code()
returns text
language sql stable security definer
set search_path = ''
as $$
  select r.code
  from public.profiles p
  join public.roles r on r.id = p.role_id
  where p.id = auth.uid() and p.is_active;
$$;

create or replace function public.is_super_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(public.current_role_code() = 'super_admin', false);
$$;

create or replace function public.current_plant_id()
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select p.plant_id from public.profiles p where p.id = auth.uid() and p.is_active;
$$;

create or replace function public.has_permission(permission_code text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.roles r on r.id = p.role_id
    where p.id = auth.uid()
      and p.is_active
      and (
        r.code = 'super_admin'
        or exists (
          select 1
          from public.role_permissions rp
          join public.permissions pm on pm.id = rp.permission_id
          where rp.role_id = r.id and pm.code = permission_code
        )
      )
  );
$$;

-- Used by the frontend once per request to drive navigation/buttons.
create or replace function public.get_my_permissions()
returns setof text
language sql stable security definer
set search_path = ''
as $$
  select pm.code
  from public.permissions pm
  where public.has_permission(pm.code)
  order by pm.code;
$$;

-- Can the caller access rows of the given plant?
create or replace function public.can_access_plant(target_plant uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_super_admin() or target_plant = public.current_plant_id();
$$;

-- -----------------------------------------------------------------------------
-- New auth user → profile with NO role (no access until an admin assigns one).
-- Role is never taken from user-supplied metadata.
-- -----------------------------------------------------------------------------
create or replace function app_private.handle_new_auth_user()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, plant_id)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(coalesce(new.email, ''), '@', 1)),
    (select id from public.plants where is_active order by created_at limit 1)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function app_private.handle_new_auth_user();

-- Keep profile email in sync if changed in Auth
create or replace function app_private.handle_auth_user_email_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = coalesce(new.email, '') where id = new.id;
  end if;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row execute function app_private.handle_auth_user_email_change();

-- -----------------------------------------------------------------------------
-- Privilege-escalation guard on profiles.
-- Runs for every UPDATE from the API. Direct SQL by the database owner /
-- service role (auth.uid() is null) is allowed, e.g. for bootstrapping the
-- first Super Admin.
-- -----------------------------------------------------------------------------
create or replace function app_private.guard_profile_update()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  caller      uuid := auth.uid();
  caller_role text := public.current_role_code();
  old_role    text;
  new_role    text;
begin
  if caller is null then
    return new;  -- trusted server-side / SQL editor context
  end if;

  new.email := old.email;  -- email is managed by Supabase Auth only

  if new.role_id is distinct from old.role_id
     or new.plant_id is distinct from old.plant_id
     or new.is_active is distinct from old.is_active then

    if not public.has_permission('users.manage') then
      raise exception 'Not allowed to change role, plant or status' using errcode = '42501';
    end if;

    if new.id = caller then
      raise exception 'You cannot change your own role, plant or active status' using errcode = '42501';
    end if;
  end if;

  if new.id <> caller and not public.has_permission('users.manage') then
    raise exception 'Not allowed to edit other users' using errcode = '42501';
  end if;

  if caller_role is distinct from 'super_admin' and new.id <> caller then
    select code into old_role from public.roles where id = old.role_id;
    select code into new_role from public.roles where id = new.role_id;
    if old_role in ('super_admin', 'manager') or new_role in ('super_admin', 'manager') then
      raise exception 'Only a Super Admin can manage Super Admin or Manager accounts' using errcode = '42501';
    end if;
  end if;

  if caller_role is distinct from 'super_admin'
     and new.plant_id is distinct from old.plant_id
     and new.plant_id is distinct from public.current_plant_id() then
    raise exception 'You can only assign users to your own plant' using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger profiles_guard_update
  before update on public.profiles
  for each row execute function app_private.guard_profile_update();

-- System roles: protect code / is_system from changes through the API
create or replace function app_private.guard_role_update()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is not null and old.is_system and (new.code <> old.code or new.is_system <> old.is_system) then
    raise exception 'System role code cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger roles_guard_update
  before update on public.roles
  for each row execute function app_private.guard_role_update();

-- Super Admin always has every permission implicitly; the matrix rows for
-- super_admin are informational. Prevent editing them to avoid confusion.
create or replace function app_private.guard_role_permissions()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  rc text;
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;
  select code into rc from public.roles where id = coalesce(new.role_id, old.role_id);
  if rc = 'super_admin' then
    raise exception 'Super Admin permissions are fixed' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger role_permissions_guard
  before insert or delete on public.role_permissions
  for each row execute function app_private.guard_role_permissions();
