-- =============================================================================
-- Migration 4: Central, append-only audit log
-- =============================================================================

create table public.audit_logs (
  id              bigint generated always as identity primary key,
  occurred_at     timestamptz not null default now(),
  user_id         uuid,           -- no FK: log must survive user removal
  username        text,           -- snapshot at time of change
  action          text not null check (action in ('INSERT', 'UPDATE', 'DELETE', 'PASSWORD_RESET')),
  module          text not null,  -- table name
  record_id       text,
  old_values      jsonb,
  new_values      jsonb,
  changed_fields  text[]
);
create index audit_logs_occurred_idx on public.audit_logs (occurred_at desc);
create index audit_logs_module_idx   on public.audit_logs (module, occurred_at desc);
create index audit_logs_user_idx     on public.audit_logs (user_id, occurred_at desc);
create index audit_logs_record_idx   on public.audit_logs (module, record_id);

-- Generic row-change logger. SECURITY DEFINER so it can write to audit_logs
-- even though API roles have no INSERT privilege on it.
create or replace function app_private.log_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_name     text;
  v_old      jsonb;
  v_new      jsonb;
  v_changed  text[];
  v_id       text;
begin
  if tg_op in ('UPDATE', 'DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then v_new := to_jsonb(new); end if;

  if tg_op = 'UPDATE' then
    select array_agg(n.key order by n.key)
      into v_changed
      from jsonb_each(v_new) n
     where n.key not in ('updated_at', 'updated_by')
       and (v_old -> n.key) is distinct from n.value;
    if v_changed is null then
      return null;  -- no meaningful change, don't log
    end if;
  end if;

  v_id := coalesce(v_new ->> 'id', v_old ->> 'id',
                   concat_ws(':', coalesce(v_new, v_old) ->> 'role_id', coalesce(v_new, v_old) ->> 'permission_id'));

  if v_uid is not null then
    select coalesce(nullif(p.full_name, ''), p.email) into v_name from public.profiles p where p.id = v_uid;
  else
    v_name := 'system';
  end if;

  insert into public.audit_logs (user_id, username, action, module, record_id, old_values, new_values, changed_fields)
  values (v_uid, v_name, tg_op, tg_table_name, v_id, v_old, v_new, v_changed);

  return null;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'plants', 'roles', 'role_permissions', 'profiles',
    'units', 'customers', 'products', 'processes', 'shifts', 'machines', 'operators',
    'application_settings'
  ]
  loop
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$I
                    for each row execute function app_private.log_change()', t);
  end loop;
end $$;

-- Immutability: block UPDATE / DELETE / TRUNCATE for everyone, including the
-- table owner, unless a superuser deliberately disables this trigger.
create or replace function app_private.prevent_audit_modification()
returns trigger language plpgsql as $$
begin
  raise exception 'Audit logs are immutable' using errcode = '42501';
end;
$$;

create trigger audit_logs_immutable
  before update or delete on public.audit_logs
  for each row execute function app_private.prevent_audit_modification();

create trigger audit_logs_no_truncate
  before truncate on public.audit_logs
  for each statement execute function app_private.prevent_audit_modification();

-- -----------------------------------------------------------------------------
-- Auth events that do not change a table row (password reset by an admin).
-- Callable only by users with users.manage; identity comes from auth.uid().
-- -----------------------------------------------------------------------------
create or replace function public.log_user_admin_event(target_user uuid, event text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if not public.has_permission('users.manage') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if event not in ('PASSWORD_RESET') then
    raise exception 'Unsupported event %', event;
  end if;
  select coalesce(nullif(full_name, ''), email) into v_name from public.profiles where id = auth.uid();
  insert into public.audit_logs (user_id, username, action, module, record_id, new_values)
  values (auth.uid(), v_name, event, 'profiles', target_user::text,
          jsonb_build_object('target_email', (select email from public.profiles where id = target_user)));
end;
$$;
