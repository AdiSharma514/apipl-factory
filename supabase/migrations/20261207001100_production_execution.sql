-- =============================================================================
-- APIPL — Phase 3, part 2: Live Machine Monitoring, Production Execution & WIP
--
-- Design:
--  * Machine status changes ONLY through set_machine_status / resolve_downtime /
--    complete_operation. Every change is written to machine_status_logs
--    (append-only). Direct edits of machines.current_status are rejected.
--  * Production entries are permanent. Corrections are new rows (adjustment or
--    reversal) that point at the original entry.
--  * WIP is a ledger (wip_transactions). Every job operation has two buckets:
--      input  = WIP received from the previous operation, waiting to be processed
--      output = accepted production not yet moved to the next operation
--    Balances are always SUM(quantity); nothing editable is stored.
--    job_operations.accepted_quantity / rejected_quantity are caches maintained
--    only by these functions (Phase 2 readiness and views read them).
--  * Every function that changes a bucket locks the job operation row
--    (SELECT … FOR UPDATE) first, so two people cannot consume the same WIP.
--  * client_request_id on entries / transfers / status changes makes retries
--    after a network failure safe: the same request is never recorded twice.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Permissions
-- -----------------------------------------------------------------------------
insert into public.permissions (code, module, description, sort_order) values
  ('production.approve', 'Production', 'Approve overproduction, corrections (adjust/reverse entries) and WIP transfer exceptions', 222)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from (values ('manager', 'production.approve'), ('manager', 'reports.view'), ('planning_entry', 'reports.view')) as m(role_code, perm_code)
join public.roles r on r.code = m.role_code
join public.permissions p on p.code = m.perm_code
on conflict do nothing;

insert into public.application_settings (plant_id, key, value, description) values
  (null, 'production.overproduction_tolerance_pct', '0', 'Accepted quantity may exceed the planned quantity by this % before manager approval is needed'),
  (null, 'production.backdate_days', '3', 'Production entries older than this many days need manager rights')
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create or replace function app_private.ist_today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

create or replace function app_private.setting_num(p_key text, p_default numeric)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select (s.value #>> '{}')::numeric from public.application_settings s
                    where s.key = p_key and s.plant_id is null), p_default);
$$;

create or replace function app_private.in_command()
returns boolean language sql stable as $$ select coalesce(current_setting('app.production_cmd', true), '') = 'on' $$;

create or replace function app_private.begin_command()
returns void language sql as $$ select set_config('app.production_cmd', 'on', true) $$;

-- Shift (and shift date) for a moment in time. Overnight shifts (end < start):
-- the part after midnight belongs to the previous day's shift date.
create or replace function app_private.shift_at(p_plant uuid, p_ts timestamptz, out shift_id uuid, out shift_date date)
language plpgsql stable security definer set search_path = '' as $$
declare
  lt timestamp := p_ts at time zone 'Asia/Kolkata';
  t  time := lt::time;
  d  date := lt::date;
  s  record;
begin
  for s in select * from public.shifts where plant_id = p_plant and is_active order by start_time loop
    if s.start_time < s.end_time then
      if t >= s.start_time and t < s.end_time then shift_id := s.id; shift_date := d; return; end if;
    else
      if t >= s.start_time then shift_id := s.id; shift_date := d; return;
      elsif t < s.end_time then shift_id := s.id; shift_date := d - 1; return; end if;
    end if;
  end loop;
  shift_id := null;
  shift_date := d;
end;
$$;

-- Date a given shift belongs to for a moment in time (when the user picks the shift)
create or replace function app_private.shift_date_for(p_shift_id uuid, p_ts timestamptz)
returns date language plpgsql stable security definer set search_path = '' as $$
declare
  s public.shifts%rowtype;
  lt timestamp := p_ts at time zone 'Asia/Kolkata';
begin
  select * into s from public.shifts where id = p_shift_id;
  if found and s.start_time > s.end_time and lt::time < s.end_time then
    return lt::date - 1;
  end if;
  return lt::date;
end;
$$;

-- -----------------------------------------------------------------------------
-- Machines: live status columns
-- -----------------------------------------------------------------------------
alter table public.machines
  add column if not exists current_assignment_id uuid references public.machine_assignments (id) on delete set null,
  add column if not exists current_operator_id   uuid references public.operators (id) on delete set null,
  add column if not exists status_reason         text,
  add column if not exists status_remarks        text,
  add column if not exists status_updated_by     uuid references public.profiles (id) on delete set null;

-- job operations: completion details
alter table public.job_operations
  add column if not exists completed_by      uuid references public.profiles (id) on delete set null,
  add column if not exists completion_reason text;

-- -----------------------------------------------------------------------------
-- Machine status history (append-only)
-- -----------------------------------------------------------------------------
create table public.machine_status_logs (
  id                 bigint generated always as identity primary key,
  plant_id           uuid not null references public.plants (id) on delete restrict,
  machine_id         uuid not null references public.machines (id) on delete restrict,
  from_status        public.machine_status,
  to_status          public.machine_status not null,
  reason             text,
  remarks            text,
  assignment_id      uuid references public.machine_assignments (id) on delete set null,
  job_operation_id   uuid references public.job_operations (id) on delete set null,
  production_job_id  uuid references public.production_jobs (id) on delete set null,
  operator_id        uuid references public.operators (id) on delete set null,
  downtime_id        uuid,
  client_request_id  uuid,
  changed_by         uuid,
  changed_by_name    text,
  changed_at         timestamptz not null default now()
);
create index machine_status_logs_machine_idx on public.machine_status_logs (machine_id, changed_at desc);
create index machine_status_logs_plant_idx on public.machine_status_logs (plant_id, changed_at desc);
create unique index machine_status_logs_request_key on public.machine_status_logs (client_request_id) where client_request_id is not null;

-- -----------------------------------------------------------------------------
-- Downtime
-- -----------------------------------------------------------------------------
create table public.downtime_entries (
  id                 uuid primary key default gen_random_uuid(),
  downtime_number    text not null,
  plant_id           uuid not null references public.plants (id) on delete restrict,
  machine_id         uuid not null references public.machines (id) on delete restrict,
  kind               public.downtime_kind not null default 'breakdown',
  category           public.downtime_category,
  reason             text not null check (length(trim(reason)) >= 3),
  started_at         timestamptz not null default now(),
  ended_at           timestamptz,
  duration_minutes   numeric(12, 2) generated always as (round((extract(epoch from (ended_at - started_at)) / 60)::numeric, 2)) stored,
  resolution         text,
  remarks            text,
  assignment_id      uuid references public.machine_assignments (id) on delete set null,
  production_job_id  uuid references public.production_jobs (id) on delete set null,
  job_operation_id   uuid references public.job_operations (id) on delete set null,
  operator_id        uuid references public.operators (id) on delete set null,
  shift_id           uuid references public.shifts (id) on delete set null,
  shift_date         date,
  client_request_id  uuid,
  reported_by        uuid references public.profiles (id) on delete set null,
  resolved_by        uuid references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (kind <> 'breakdown' or category is not null),
  check (ended_at is null or ended_at >= started_at),
  check (ended_at is null or length(trim(coalesce(resolution, ''))) >= 3)
);
create unique index downtime_entries_number_key on public.downtime_entries (downtime_number);
create unique index downtime_entries_open_key on public.downtime_entries (machine_id) where ended_at is null;
create unique index downtime_entries_request_key on public.downtime_entries (client_request_id) where client_request_id is not null;
create index downtime_entries_machine_idx on public.downtime_entries (machine_id, started_at desc);
create index downtime_entries_plant_idx on public.downtime_entries (plant_id, started_at desc);

alter table public.machine_status_logs
  add constraint machine_status_logs_downtime_fkey foreign key (downtime_id) references public.downtime_entries (id) on delete set null;

-- -----------------------------------------------------------------------------
-- Production entries (permanent)
-- -----------------------------------------------------------------------------
create table public.production_entries (
  id                    uuid primary key default gen_random_uuid(),
  entry_number          text not null,
  plant_id              uuid not null references public.plants (id) on delete restrict,
  entry_type            public.production_entry_type not null default 'production',
  entry_status          public.production_entry_status not null default 'posted',
  entry_date            date not null,              -- shift date
  shift_id              uuid references public.shifts (id) on delete restrict,
  machine_id            uuid not null references public.machines (id) on delete restrict,
  assignment_id         uuid references public.machine_assignments (id) on delete restrict,
  job_operation_id      uuid not null references public.job_operations (id) on delete restrict,
  production_job_id     uuid not null references public.production_jobs (id) on delete restrict,
  operator_id           uuid references public.operators (id) on delete restrict,
  start_time            timestamptz,
  end_time              timestamptz,
  gross_quantity        numeric(14, 3) not null,
  rejected_quantity     numeric(14, 3) not null default 0,
  accepted_quantity     numeric(14, 3) generated always as (gross_quantity - rejected_quantity) stored,
  rework_quantity       numeric(14, 3) not null default 0 check (rework_quantity >= 0),
  remarks               text,
  reference_entry_id    uuid references public.production_entries (id) on delete restrict,
  reason                text,             -- correction reason / overproduction reason
  overproduction        boolean not null default false,
  approved_by           uuid references public.profiles (id) on delete set null,
  approved_at           timestamptz,
  approval_remarks      text,
  client_request_id     uuid,
  created_at            timestamptz not null default now(),
  created_by            uuid references public.profiles (id) on delete set null,
  created_by_name       text,
  check (end_time is null or start_time is null or end_time >= start_time),
  check (entry_type <> 'production' or (gross_quantity > 0 and rejected_quantity >= 0 and rejected_quantity <= gross_quantity)),
  check (entry_type = 'production' or (reference_entry_id is not null and reason is not null)),
  check (not overproduction or reason is not null)
);
create unique index production_entries_number_key on public.production_entries (entry_number);
create unique index production_entries_request_key on public.production_entries (client_request_id) where client_request_id is not null;
create unique index production_entries_one_reversal on public.production_entries (reference_entry_id) where entry_type = 'reversal';
create index production_entries_op_idx on public.production_entries (job_operation_id, created_at);
create index production_entries_job_idx on public.production_entries (production_job_id);
create index production_entries_machine_idx on public.production_entries (machine_id, entry_date);
create index production_entries_date_idx on public.production_entries (plant_id, entry_date, shift_id);
create index production_entries_status_idx on public.production_entries (entry_status) where entry_status = 'pending_approval';

-- -----------------------------------------------------------------------------
-- WIP transfers between operations (permanent)
-- -----------------------------------------------------------------------------
create table public.job_operation_transfers (
  id                 uuid primary key default gen_random_uuid(),
  transfer_number    text not null,
  plant_id           uuid not null references public.plants (id) on delete restrict,
  production_job_id  uuid not null references public.production_jobs (id) on delete restrict,
  from_operation_id  uuid not null references public.job_operations (id) on delete restrict,
  to_operation_id    uuid not null references public.job_operations (id) on delete restrict,
  quantity           numeric(14, 3) not null check (quantity > 0),
  is_exception       boolean not null default false,
  exception_reason   text,
  approved_by        uuid references public.profiles (id) on delete set null,
  remarks            text,
  client_request_id  uuid,
  transferred_at     timestamptz not null default now(),
  created_by         uuid references public.profiles (id) on delete set null,
  created_by_name    text,
  check (from_operation_id <> to_operation_id),
  check (not is_exception or exception_reason is not null)
);
create unique index job_operation_transfers_number_key on public.job_operation_transfers (transfer_number);
create unique index job_operation_transfers_request_key on public.job_operation_transfers (client_request_id) where client_request_id is not null;
create index job_operation_transfers_job_idx on public.job_operation_transfers (production_job_id, transferred_at);
create index job_operation_transfers_from_idx on public.job_operation_transfers (from_operation_id);
create index job_operation_transfers_to_idx on public.job_operation_transfers (to_operation_id);

-- -----------------------------------------------------------------------------
-- WIP ledger (append-only). Balance of a bucket = SUM(quantity).
-- -----------------------------------------------------------------------------
create table public.wip_transactions (
  id                   bigint generated always as identity primary key,
  plant_id             uuid not null references public.plants (id) on delete restrict,
  production_job_id    uuid not null references public.production_jobs (id) on delete restrict,
  job_operation_id     uuid not null references public.job_operations (id) on delete restrict,
  bucket               public.wip_bucket not null,
  txn_type             text not null check (txn_type in ('production_accepted', 'production_consumed', 'transfer_in', 'transfer_out', 'adjustment', 'reversal')),
  quantity             numeric(14, 3) not null check (quantity <> 0),
  production_entry_id  uuid references public.production_entries (id) on delete restrict,
  transfer_id          uuid references public.job_operation_transfers (id) on delete restrict,
  created_at           timestamptz not null default now(),
  created_by           uuid
);
create index wip_transactions_op_idx on public.wip_transactions (job_operation_id, bucket);
create index wip_transactions_job_idx on public.wip_transactions (production_job_id);
create index wip_transactions_time_idx on public.wip_transactions (plant_id, created_at);

-- -----------------------------------------------------------------------------
-- In-app notifications (audience = everyone holding a permission in the plant)
-- -----------------------------------------------------------------------------
create table public.notifications (
  id                   uuid primary key default gen_random_uuid(),
  plant_id             uuid references public.plants (id) on delete cascade,
  kind                 text not null,
  severity             text not null default 'info' check (severity in ('info', 'warning', 'critical')),
  title                text not null,
  body                 text,
  link                 text,
  audience_permission  text not null,
  entity_type          text,
  entity_id            uuid,
  created_at           timestamptz not null default now(),
  created_by           uuid
);
create index notifications_plant_idx on public.notifications (plant_id, created_at desc);

create table public.notification_reads (
  notification_id  uuid not null references public.notifications (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  read_at          timestamptz not null default now(),
  primary key (notification_id, user_id)
);

create or replace function app_private.notify(
  p_plant uuid, p_kind text, p_severity text, p_title text, p_body text, p_link text,
  p_audience text, p_entity_type text default null, p_entity_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (plant_id, kind, severity, title, body, link, audience_permission, entity_type, entity_id, created_by)
  values (p_plant, p_kind, p_severity, p_title, p_body, p_link, p_audience, p_entity_type, p_entity_id, auth.uid());
end;
$$;

-- =============================================================================
-- Guards (second line of defence for every write path)
-- =============================================================================

-- machines: live status columns may only change inside a production command
create or replace function app_private.machines_status_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.current_status := 'idle';
    new.current_assignment_id := null;
    new.current_operator_id := null;
    return new;
  end if;
  if not app_private.in_command() and row(new.current_status, new.current_assignment_id, new.current_operator_id, new.status_reason, new.status_remarks)
       is distinct from row(old.current_status, old.current_assignment_id, old.current_operator_id, old.status_reason, old.status_remarks) then
    raise exception 'Machine status can only be changed from Live Machine Monitoring (status update).' using errcode = '42501';
  end if;
  if old.is_active and not new.is_active and old.current_status = 'running' then
    raise exception 'Machine % is running. Stop it before deactivating.', old.machine_code;
  end if;
  return new;
end;
$$;
create trigger c_machines_status_guard before insert or update on public.machines
  for each row execute function app_private.machines_status_guard();

-- append-only tables
create or replace function app_private.prevent_change()
returns trigger language plpgsql as $$
begin
  raise exception '% records are permanent and cannot be changed or deleted. Record a correction instead.', replace(tg_table_name, '_', ' ')
    using errcode = '42501';
end;
$$;

create trigger machine_status_logs_immutable before update or delete on public.machine_status_logs
  for each row execute function app_private.prevent_change();
create trigger wip_transactions_immutable before update or delete on public.wip_transactions
  for each row execute function app_private.prevent_change();
create trigger job_operation_transfers_immutable before update or delete on public.job_operation_transfers
  for each row execute function app_private.prevent_change();
do $$
declare t text;
begin
  foreach t in array array['machine_status_logs', 'wip_transactions', 'job_operation_transfers', 'production_entries', 'downtime_entries']
  loop
    execute format('create trigger %1$s_no_truncate before truncate on public.%1$I for each statement execute function app_private.prevent_change()', t);
  end loop;
end $$;

-- production entries: no deletes; the only update is approving / rejecting a pending entry
create or replace function app_private.production_entries_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Production entries are permanent. Record an adjustment or reversal instead.' using errcode = '42501';
  end if;
  if not app_private.in_command() or old.entry_status <> 'pending_approval'
     or row(new.entry_number, new.entry_type, new.entry_date, new.shift_id, new.machine_id, new.assignment_id, new.job_operation_id,
            new.production_job_id, new.operator_id, new.start_time, new.end_time, new.gross_quantity, new.rejected_quantity,
            new.rework_quantity, new.remarks, new.reference_entry_id, new.reason, new.created_at, new.created_by)
        is distinct from
        row(old.entry_number, old.entry_type, old.entry_date, old.shift_id, old.machine_id, old.assignment_id, old.job_operation_id,
            old.production_job_id, old.operator_id, old.start_time, old.end_time, old.gross_quantity, old.rejected_quantity,
            old.rework_quantity, old.remarks, old.reference_entry_id, old.reason, old.created_at, old.created_by) then
    raise exception 'Production entries are permanent. Record an adjustment or reversal instead.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger production_entries_guard before update or delete on public.production_entries
  for each row execute function app_private.production_entries_guard();

-- downtime: no deletes; only closing an open entry (inside a command)
create or replace function app_private.downtime_entries_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Downtime records are permanent.' using errcode = '42501';
  end if;
  if not app_private.in_command() then
    raise exception 'Downtime can only be changed through the downtime screen.' using errcode = '42501';
  end if;
  if old.ended_at is not null then
    raise exception 'Downtime % is closed and cannot be changed.', old.downtime_number using errcode = '42501';
  end if;
  new.downtime_number := old.downtime_number;
  new.machine_id := old.machine_id;
  new.plant_id := old.plant_id;
  new.updated_at := now();
  return new;
end;
$$;
create trigger downtime_entries_guard before update or delete on public.downtime_entries
  for each row execute function app_private.downtime_entries_guard();

-- Phase 2 operation rules, extended: production commands may update the
-- quantity caches of a completed operation (manager corrections).
create or replace function app_private.job_operations_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  prev public.job_operations%rowtype;
  job  public.production_jobs%rowtype;
begin
  if tg_op = 'DELETE' then
    if old.status not in ('pending', 'ready') or old.actual_start_at is not null
       or exists (select 1 from public.production_entries e where e.job_operation_id = old.id) then
      raise exception 'Operation % has started or finished and cannot be removed.', old.operation_sequence;
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and old.status = 'completed'
     and row(new.process_id, new.operation_sequence, new.is_mandatory, new.input_source, new.planned_quantity,
             new.status, new.instructions, new.actual_start_at, new.actual_end_at)
         is distinct from
         row(old.process_id, old.operation_sequence, old.is_mandatory, old.input_source, old.planned_quantity,
             old.status, old.instructions, old.actual_start_at, old.actual_end_at) then
    raise exception 'Completed operations cannot be modified.' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and row(new.accepted_quantity, new.rejected_quantity) is distinct from row(old.accepted_quantity, old.rejected_quantity)
     and not app_private.in_command() then
    raise exception 'Operation quantities are recorded through production entries only.' using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' and old.status in ('in_progress', 'partially_completed') and new.process_id <> old.process_id then
    raise exception 'The process of an operation in progress cannot be changed.';
  end if;

  if tg_op = 'INSERT' or new.process_id <> old.process_id then
    if not exists (select 1 from public.processes p where p.id = new.process_id and p.is_active) then
      raise exception 'Process is inactive or does not exist.';
    end if;
  end if;

  if new.status = 'ready' and (tg_op = 'INSERT' or old.status <> 'ready') and new.input_source = 'previous_operation' then
    select * into prev from public.job_operations o
     where o.production_job_id = new.production_job_id and o.id <> new.id
       and o.operation_sequence < new.operation_sequence and o.status not in ('cancelled', 'skipped')
     order by o.operation_sequence desc limit 1;
    if found and prev.accepted_quantity <= 0
       and not exists (select 1 from public.wip_transactions w where w.job_operation_id = new.id and w.bucket = 'input') then
      raise exception 'Operation % cannot be ready: no accepted WIP from the previous operation yet.', new.operation_sequence;
    end if;
  end if;

  if tg_op = 'INSERT' then
    select * into job from public.production_jobs where id = new.production_job_id;
    if job.status in ('completed', 'cancelled') then
      raise exception 'Cannot add operations to a % job.', job.status;
    end if;
  end if;
  return new;
end;
$$;

-- Jobs cannot be put on hold / cancelled while one of their operations is running on a machine
create or replace function app_private.production_jobs_running_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  mc text;
begin
  if new.status in ('on_hold', 'cancelled') and old.status is distinct from new.status then
    select m.machine_code into mc
      from public.machines m
      join public.machine_assignments a on a.id = m.current_assignment_id
      join public.job_operations o on o.id = a.job_operation_id
     where o.production_job_id = new.id and m.current_status = 'running'
     limit 1;
    if mc is not null then
      raise exception 'Job % is running on %. Change the machine status first.', old.job_number, mc;
    end if;
  end if;
  return new;
end;
$$;
create trigger d_production_jobs_running_guard before update on public.production_jobs
  for each row execute function app_private.production_jobs_running_guard();

-- Assignments that a machine is running cannot be reassigned / cancelled
create or replace function app_private.machine_assignments_running_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  mc text;
begin
  if old.assignment_status in ('scheduled', 'in_progress') and new.assignment_status in ('reassigned', 'cancelled') then
    select machine_code into mc from public.machines where current_assignment_id = old.id and current_status = 'running';
    if mc is not null then
      raise exception '% is running this job. Change the machine status before reassigning.', mc;
    end if;
  end if;
  return new;
end;
$$;
create trigger c_machine_assignments_running_guard before update on public.machine_assignments
  for each row execute function app_private.machine_assignments_running_guard();

-- Phase 2 functions: partially completed operations are locked like in-progress ones
create or replace function public.save_job_route(p_job_id uuid, p_operations jsonb, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  j public.production_jobs%rowtype;
  old_route jsonb;
  op jsonb;
  existing public.job_operations%rowtype;
  keep_ids uuid[] := '{}';
  seq integer := 0;
  after_planning boolean;
  new_id uuid;
begin
  perform app_private.require_permission('planning.manage');
  select * into j from public.production_jobs where id = p_job_id for update;
  if not found or not public.can_access_plant(j.plant_id) then raise exception 'Job not found.'; end if;
  if j.status in ('completed', 'cancelled') then raise exception 'The route of a % job cannot be changed.', j.status; end if;
  if p_operations is null or jsonb_typeof(p_operations) <> 'array' then raise exception 'Invalid route.'; end if;

  after_planning := j.status not in ('draft', 'ready_for_planning');
  if after_planning then
    perform app_private.require_permission('planning.approve');
    p_reason := app_private.require_reason(p_reason, 'change the route of a planned job');
  end if;
  if jsonb_array_length(p_operations) = 0 and j.status <> 'draft' then
    raise exception 'A job that is beyond Draft must keep at least one operation.';
  end if;

  old_route := app_private.route_snapshot(j.id);

  -- started / completed operations must keep their position
  select o.operation_sequence, o.status into existing.operation_sequence, existing.status
    from jsonb_array_elements(p_operations) with ordinality as x(op, pos)
    join public.job_operations o on o.id = nullif(x.op->>'id', '')::uuid and o.production_job_id = j.id
   where (o.status in ('completed', 'in_progress', 'skipped', 'partially_completed')
          or exists (select 1 from public.wip_transactions w where w.job_operation_id = o.id)) and o.operation_sequence <> x.pos
   limit 1;
  if found then
    raise exception 'Operation % is % and must stay in position %.', existing.operation_sequence, existing.status, existing.operation_sequence;
  end if;
  if exists (select 1 from public.job_operations o where o.production_job_id = j.id
             and (o.status in ('completed', 'in_progress', 'skipped', 'partially_completed')
                  or exists (select 1 from public.wip_transactions w where w.job_operation_id = o.id))
             and not exists (select 1 from jsonb_array_elements(p_operations) x where nullif(x->>'id', '')::uuid = o.id)) then
    raise exception 'Started or completed operations cannot be removed from the route.';
  end if;

  -- move editable operations out of the way so new sequence numbers do not collide
  update public.job_operations set operation_sequence = operation_sequence + 100000
   where production_job_id = j.id and status in ('pending', 'ready');

  for op in select * from jsonb_array_elements(p_operations) loop
    seq := seq + 1;
    if nullif(op->>'id', '') is not null then
      select * into existing from public.job_operations
       where id = (op->>'id')::uuid and production_job_id = j.id and status not in ('cancelled');
      if not found then raise exception 'Operation does not belong to this job.'; end if;
      if existing.status in ('completed', 'in_progress', 'skipped', 'partially_completed') then
        if existing.operation_sequence <> seq or existing.process_id <> (op->>'process_id')::uuid then
          raise exception 'Operation % is % and must stay in position %.', existing.operation_sequence, existing.status, existing.operation_sequence;
        end if;
      else
        update public.job_operations set
          process_id = (op->>'process_id')::uuid,
          operation_sequence = seq,
          is_mandatory = coalesce((op->>'is_mandatory')::boolean, true),
          input_source = coalesce(nullif(op->>'input_source', '')::public.operation_input, 'previous_operation'),
          planned_quantity = nullif(op->>'planned_quantity', '')::numeric,
          planned_start_at = nullif(op->>'planned_start_at', '')::timestamptz,
          planned_end_at = nullif(op->>'planned_end_at', '')::timestamptz,
          instructions = nullif(trim(op->>'instructions'), '')
        where id = existing.id;
      end if;
      keep_ids := keep_ids || existing.id;
    else
      insert into public.job_operations (production_job_id, process_id, operation_sequence, is_mandatory, input_source,
                                         planned_quantity, planned_start_at, planned_end_at, instructions)
      values (j.id, (op->>'process_id')::uuid, seq, coalesce((op->>'is_mandatory')::boolean, true),
              coalesce(nullif(op->>'input_source', '')::public.operation_input, 'previous_operation'),
              coalesce(nullif(op->>'planned_quantity', '')::numeric, j.planned_quantity),
              nullif(op->>'planned_start_at', '')::timestamptz, nullif(op->>'planned_end_at', '')::timestamptz,
              nullif(trim(op->>'instructions'), ''))
      returning id into new_id;
      keep_ids := keep_ids || new_id;
    end if;
  end loop;

  -- operations no longer in the route
  for existing in select * from public.job_operations
                   where production_job_id = j.id and status not in ('cancelled') and not (id = any(keep_ids)) loop
    if existing.status not in ('pending', 'ready') or existing.accepted_quantity > 0
       or exists (select 1 from public.wip_transactions w where w.job_operation_id = existing.id) then
      raise exception 'Operation % is % and cannot be removed.', existing.operation_sequence, existing.status;
    end if;
    if after_planning then
      update public.machine_assignments set assignment_status = 'cancelled', ended_reason = 'Removed from route: ' || p_reason
       where job_operation_id = existing.id and assignment_status = 'scheduled';
      update public.job_operations set status = 'cancelled' where id = existing.id;
    else
      delete from public.job_operations where id = existing.id;
    end if;
  end loop;

  if after_planning then
    perform app_private.refresh_operation_readiness(j.id);
    perform app_private.recheck_job_planned(j.id, 'Route changed: ' || p_reason);
  end if;

  if app_private.route_snapshot(j.id) is distinct from old_route then
    perform app_private.log_planning_change('production_job', j.id, 'route_changed', old_route, app_private.route_snapshot(j.id),
                                            p_reason, j.id, j.sales_order_id, j.plant_id);
  end if;
end;
$$;

create or replace function app_private.check_assignable(p_operation_id uuid)
returns public.job_operations language plpgsql security definer set search_path = '' as $$
declare
  op public.job_operations%rowtype;
  j  public.production_jobs%rowtype;
begin
  select * into op from public.job_operations where id = p_operation_id for update;
  if not found then raise exception 'Operation not found.'; end if;
  select * into j from public.production_jobs where id = op.production_job_id;
  if not public.can_access_plant(j.plant_id) then raise exception 'Operation not found.'; end if;
  if j.status in ('completed', 'cancelled', 'on_hold') then
    raise exception 'Job % is % — machines cannot be assigned.', j.job_number, replace(j.status::text, '_', ' ');
  end if;
  if op.status not in ('pending', 'ready', 'partially_completed') then raise exception 'Operation is % and cannot be scheduled.', op.status; end if;
  return op;
end;
$$;

-- =============================================================================
-- WIP / production helpers
-- =============================================================================
create or replace function app_private.wip_balance(p_op uuid, p_bucket public.wip_bucket)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(w.quantity), 0) from public.wip_transactions w where w.job_operation_id = p_op and w.bucket = p_bucket;
$$;

-- Does this operation consume WIP moved from an earlier operation of the route?
-- (No: the first operation, operations fed from stock, independent operations.)
create or replace function app_private.op_tracks_input(p_op public.job_operations)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_op.input_source = 'previous_operation' and exists (
    select 1 from public.job_operations o
     where o.production_job_id = p_op.production_job_id and o.operation_sequence < p_op.operation_sequence
       and o.status not in ('cancelled', 'skipped'));
$$;

create or replace function app_private.op_target(p_op public.job_operations)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(p_op.planned_quantity, (select j.planned_quantity from public.production_jobs j where j.id = p_op.production_job_id));
$$;

create or replace function app_private.op_label(p_op_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select o.operation_sequence || '. ' || p.process_name from public.job_operations o join public.processes p on p.id = o.process_id where o.id = p_op_id;
$$;

create or replace function app_private.fmt_qty(q numeric)
returns text language sql immutable as $$ select trim(to_char(q, 'FM999,999,999,990.###')) $$;

-- Append to the ledger; a bucket can never go below zero
create or replace function app_private.wip_post(
  p_op public.job_operations, p_bucket public.wip_bucket, p_type text, p_qty numeric,
  p_entry uuid default null, p_transfer uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  bal numeric;
begin
  if p_qty = 0 then return; end if;
  bal := app_private.wip_balance(p_op.id, p_bucket);
  if bal + p_qty < 0 then
    if p_bucket = 'input' then
      raise exception 'Only % is available at % from the previous operation. Transfer WIP first.',
        app_private.fmt_qty(bal), app_private.op_label(p_op.id) using errcode = 'P0001', hint = 'INSUFFICIENT_WIP';
    else
      raise exception 'Only % accepted WIP is still at %; the rest has already moved on.',
        app_private.fmt_qty(bal), app_private.op_label(p_op.id) using errcode = 'P0001', hint = 'INSUFFICIENT_WIP';
    end if;
  end if;
  insert into public.wip_transactions (plant_id, production_job_id, job_operation_id, bucket, txn_type, quantity, production_entry_id, transfer_id, created_by)
  select j.plant_id, p_op.production_job_id, p_op.id, p_bucket, p_type, p_qty, p_entry, p_transfer, auth.uid()
    from public.production_jobs j where j.id = p_op.production_job_id;
end;
$$;

-- Job status follows its operations (Planned → Partially Started / In Production → Completed)
create or replace function app_private.refresh_job_progress(p_job_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  j public.production_jobs%rowtype;
  new_status public.job_status;
  all_done boolean;
  any_running boolean;
  any_started boolean;
begin
  select * into j from public.production_jobs where id = p_job_id for update;
  if j.status not in ('planned', 'partially_started', 'in_production') then return; end if;
  select bool_and(o.status = 'completed') filter (where o.is_mandatory),
         bool_or(o.status = 'in_progress'),
         bool_or(o.status in ('in_progress', 'partially_completed', 'completed') or o.accepted_quantity > 0 or o.rejected_quantity > 0)
    into all_done, any_running, any_started
    from public.job_operations o
   where o.production_job_id = j.id and o.status not in ('cancelled', 'skipped');

  new_status := case
    when coalesce(all_done, false) then 'completed'
    when coalesce(any_running, false) then 'in_production'
    when coalesce(any_started, false) then 'partially_started'
    else j.status end;

  if new_status <> j.status then
    update public.production_jobs
       set status = new_status,
           actual_start_at = coalesce(actual_start_at, now()),
           actual_completion_at = case when new_status = 'completed' then now() else actual_completion_at end
     where id = j.id;
    perform app_private.log_planning_change('production_job', j.id, 'status_auto',
      jsonb_build_object('status', j.status), jsonb_build_object('status', new_status),
      case new_status when 'completed' then 'All mandatory operations completed' else 'Production recorded' end,
      j.id, j.sales_order_id, j.plant_id);
  end if;
end;
$$;

-- Machine leaves Running: the operation is paused
create or replace function app_private.pause_operation(p_assignment_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  op public.job_operations%rowtype;
begin
  select o.* into op from public.job_operations o join public.machine_assignments a on a.job_operation_id = o.id
   where a.id = p_assignment_id for update of o;
  if found and op.status = 'in_progress' then
    update public.job_operations
       set status = case when op.accepted_quantity > 0 or op.rejected_quantity > 0
                           or exists (select 1 from public.production_entries e where e.job_operation_id = op.id and e.entry_status = 'posted')
                         then 'partially_completed' else 'ready' end::public.operation_status
     where id = op.id;
    perform app_private.refresh_job_progress(op.production_job_id);
  end if;
end;
$$;

-- Machine starts Running an assignment: record actual start everywhere
create or replace function app_private.start_operation(p_assignment_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.machine_assignments%rowtype;
begin
  select * into a from public.machine_assignments where id = p_assignment_id for update;
  update public.machine_assignments
     set assignment_status = 'in_progress', actual_start_at = coalesce(actual_start_at, now())
   where id = a.id;
  update public.job_operations
     set status = 'in_progress', actual_start_at = coalesce(actual_start_at, now())
   where id = a.job_operation_id and status <> 'in_progress';
  perform app_private.refresh_job_progress((select production_job_id from public.job_operations where id = a.job_operation_id));
end;
$$;

-- Write the machine's new status + history row (callers have validated the change)
create or replace function app_private.apply_machine_status(
  p_machine_id uuid, p_to public.machine_status, p_reason text, p_remarks text,
  p_assignment_id uuid, p_operator_id uuid, p_downtime_id uuid, p_request uuid)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  m public.machines%rowtype;
  op_id uuid;
  job_id uuid;
  log_id bigint;
begin
  perform app_private.begin_command();
  select * into m from public.machines where id = p_machine_id for update;
  if m.current_status = 'running' and p_to <> 'running' and m.current_assignment_id is not null then
    perform app_private.pause_operation(m.current_assignment_id);
  end if;

  update public.machines
     set current_status = p_to, current_assignment_id = p_assignment_id, current_operator_id = p_operator_id,
         status_reason = p_reason, status_remarks = p_remarks, status_updated_by = auth.uid(), status_changed_at = now()
   where id = m.id;

  select a.job_operation_id, o.production_job_id into op_id, job_id
    from public.machine_assignments a join public.job_operations o on o.id = a.job_operation_id where a.id = p_assignment_id;

  insert into public.machine_status_logs (plant_id, machine_id, from_status, to_status, reason, remarks, assignment_id,
                                          job_operation_id, production_job_id, operator_id, downtime_id, client_request_id,
                                          changed_by, changed_by_name)
  values (m.plant_id, m.id, m.current_status, p_to, p_reason, p_remarks, p_assignment_id, op_id, job_id, p_operator_id,
          p_downtime_id, p_request, auth.uid(), coalesce(app_private.current_username(), 'system'))
  returning id into log_id;

  if p_to = 'running' then
    perform app_private.start_operation(p_assignment_id);
  end if;
  return log_id;
end;
$$;

-- =============================================================================
-- COMMAND: change machine status
-- p_details: {reason, remarks, assignment_id, operator_id, downtime_category,
--             next_assignment_id, resolution, client_request_id}
-- =============================================================================
create or replace function public.set_machine_status(p_machine_id uuid, p_status public.machine_status, p_details jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d          jsonb := coalesce(p_details, '{}'::jsonb);
  req        uuid := nullif(d->>'client_request_id', '')::uuid;
  v_reason   text := nullif(trim(d->>'reason'), '');
  v_remarks  text := nullif(trim(d->>'remarks'), '');
  v_resol    text := nullif(trim(d->>'resolution'), '');
  v_asg_id   uuid := nullif(d->>'assignment_id', '')::uuid;
  v_next_id  uuid := nullif(d->>'next_assignment_id', '')::uuid;
  v_opr_id   uuid := nullif(d->>'operator_id', '')::uuid;
  v_cat      public.downtime_category;
  m          public.machines%rowtype;
  a          public.machine_assignments%rowtype;
  op         public.job_operations%rowtype;
  j          public.production_jobs%rowtype;
  open_dt    public.downtime_entries%rowtype;
  dt_id      uuid;
  log_id     bigint;
  keep_asg   uuid;
  sh         record;
begin
  perform app_private.require_permission('production.entry');
  if req is not null then
    select l.id into log_id from public.machine_status_logs l where l.client_request_id = req;
    if found then return jsonb_build_object('log_id', log_id, 'duplicate_request', true); end if;
  end if;

  select * into m from public.machines where id = p_machine_id for update;
  if not found or not public.can_access_plant(m.plant_id) then raise exception 'Machine not found.'; end if;
  if not m.is_active then raise exception 'Machine % is inactive.', m.machine_code; end if;
  if p_status = m.current_status then
    raise exception '% is already %.', m.machine_code, replace(p_status::text, '_', ' ');
  end if;

  -- current assignment (if it is still active)
  select * into a from public.machine_assignments
   where id = m.current_assignment_id and assignment_status in ('scheduled', 'in_progress');
  keep_asg := case when found then a.id end;

  -- Leaving Breakdown / Maintenance requires the open downtime to be resolved
  select * into open_dt from public.downtime_entries where machine_id = m.id and ended_at is null for update;
  if m.current_status in ('breakdown', 'maintenance') and open_dt.id is not null then
    if v_resol is null or length(v_resol) < 3 then
      raise exception '% is under %. Record how it was resolved before changing the status.', m.machine_code, m.current_status
        using errcode = 'P0001', hint = 'RESOLUTION_REQUIRED';
    end if;
    perform app_private.begin_command();
    update public.downtime_entries set ended_at = now(), resolution = v_resol, resolved_by = auth.uid() where id = open_dt.id;
    perform app_private.notify(m.plant_id, 'downtime_resolved', 'info',
      format('%s back from %s', m.machine_code, replace(m.current_status::text, '_', ' ')),
      format('%s: %s. Resolution: %s', open_dt.downtime_number, open_dt.reason, v_resol),
      '/production/downtime', 'production.approve', 'downtime_entry', open_dt.id);
  end if;

  case p_status
    when 'running' then
      if v_asg_id is not null then
        select * into a from public.machine_assignments where id = v_asg_id;
        if not found or a.machine_id <> m.id or a.assignment_status not in ('scheduled', 'in_progress') then
          raise exception 'Select a job that is assigned to %.', m.machine_code;
        end if;
      elsif keep_asg is null then
        select a2.* into a from public.machine_assignments a2 join public.job_operations o2 on o2.id = a2.job_operation_id
         where a2.machine_id = m.id and a2.assignment_status in ('scheduled', 'in_progress')
           and o2.status in ('ready', 'in_progress', 'partially_completed')
         order by (a2.assignment_status = 'in_progress') desc, a2.scheduled_start_at limit 1;
        if not found then
          raise exception '% has no job assigned. A machine can only run a job that is assigned to it.', m.machine_code
            using errcode = 'P0001', hint = 'NO_ASSIGNMENT';
        end if;
      end if;
      select * into op from public.job_operations where id = a.job_operation_id for update;
      select * into j from public.production_jobs where id = op.production_job_id;
      if j.status not in ('planned', 'partially_started', 'in_production') then
        raise exception 'Job % is % — it cannot run.', j.job_number, replace(j.status::text, '_', ' ');
      end if;
      if op.status = 'pending' then
        raise exception 'Operation % of job % is waiting for WIP from the previous operation.', app_private.op_label(op.id), j.job_number
          using errcode = 'P0001', hint = 'WAITING_FOR_WIP';
      elsif op.status not in ('ready', 'in_progress', 'partially_completed') then
        raise exception 'Operation % is % and cannot run.', app_private.op_label(op.id), replace(op.status::text, '_', ' ');
      end if;
      v_opr_id := coalesce(v_opr_id, a.operator_id, case when m.current_assignment_id = a.id then m.current_operator_id end, m.default_operator_id);
      if v_opr_id is null then raise exception 'Select the operator running the machine.' using hint = 'OPERATOR_REQUIRED'; end if;
      if not exists (select 1 from public.operators o where o.id = v_opr_id and o.is_active and o.plant_id = m.plant_id) then
        raise exception 'Operator is inactive or belongs to another plant.';
      end if;
      log_id := app_private.apply_machine_status(m.id, 'running', v_reason, v_remarks, a.id, v_opr_id, null, req);

    when 'breakdown', 'maintenance' then
      v_reason := app_private.require_reason(v_reason, 'record a ' || p_status::text);
      v_cat := nullif(d->>'downtime_category', '')::public.downtime_category;
      if p_status = 'breakdown' and v_cat is null then
        raise exception 'Select the breakdown category.' using hint = 'CATEGORY_REQUIRED';
      end if;
      perform app_private.begin_command();
      select * into sh from app_private.shift_at(m.plant_id, now());
      insert into public.downtime_entries (downtime_number, plant_id, machine_id, kind, category, reason, remarks, assignment_id,
                                           production_job_id, job_operation_id, operator_id, shift_id, shift_date, reported_by)
      values (app_private.next_document_number('DT'), m.plant_id, m.id, p_status::text::public.downtime_kind, v_cat, v_reason, v_remarks, keep_asg,
              (select o.production_job_id from public.machine_assignments x join public.job_operations o on o.id = x.job_operation_id where x.id = keep_asg),
              (select x.job_operation_id from public.machine_assignments x where x.id = keep_asg),
              coalesce(v_opr_id, m.current_operator_id), sh.shift_id, sh.shift_date, auth.uid())
      returning id into dt_id;
      log_id := app_private.apply_machine_status(m.id, p_status, v_reason, v_remarks, keep_asg, coalesce(v_opr_id, m.current_operator_id), dt_id, req);
      perform app_private.notify(m.plant_id, p_status::text, case when p_status = 'breakdown' then 'critical' else 'warning' end,
        format('%s %s: %s', m.machine_code, case when p_status = 'breakdown' then 'BREAKDOWN' else 'under maintenance' end,
               case when v_cat is not null then initcap(replace(v_cat::text, '_', ' ')) else 'Maintenance' end),
        v_reason || coalesce(' — job ' || (select j2.job_number from public.machine_assignments x join public.job_operations o on o.id = x.job_operation_id
                                           join public.production_jobs j2 on j2.id = o.production_job_id where x.id = keep_asg), ''),
        '/production/machines/' || m.id, 'production.approve', 'downtime_entry', dt_id);

    when 'idle' then
      v_reason := app_private.require_reason(v_reason, 'set the machine idle');
      log_id := app_private.apply_machine_status(m.id, 'idle', v_reason, v_remarks, null, null, null, req);

    when 'stopped' then
      v_reason := app_private.require_reason(v_reason, 'stop the machine');
      log_id := app_private.apply_machine_status(m.id, 'stopped', v_reason, v_remarks, keep_asg, m.current_operator_id, null, req);

    when 'changeover' then
      if v_next_id is not null then
        if not exists (select 1 from public.machine_assignments x where x.id = v_next_id and x.machine_id = m.id
                         and x.assignment_status in ('scheduled', 'in_progress')) then
          raise exception 'The next job must be one assigned to %.', m.machine_code;
        end if;
      elsif v_reason is null then
        raise exception 'Give the changeover reason or select the next job.' using hint = 'REASON_REQUIRED';
      end if;
      log_id := app_private.apply_machine_status(m.id, 'changeover',
        coalesce(v_reason, 'Changeover to ' || (select j2.job_number from public.machine_assignments x join public.job_operations o on o.id = x.job_operation_id
                                                 join public.production_jobs j2 on j2.id = o.production_job_id where x.id = v_next_id)),
        v_remarks, coalesce(v_next_id, keep_asg), coalesce(v_opr_id, m.current_operator_id), null, req);

    when 'planned' then
      select x.* into a from public.machine_assignments x
       where x.machine_id = m.id and x.assignment_status in ('scheduled', 'in_progress') and (v_asg_id is null or x.id = v_asg_id)
       order by x.scheduled_start_at limit 1;
      if not found then raise exception '% has no job assigned.', m.machine_code using hint = 'NO_ASSIGNMENT'; end if;
      log_id := app_private.apply_machine_status(m.id, 'planned', v_reason, v_remarks, a.id, coalesce(v_opr_id, a.operator_id), null, req);
    else
      raise exception 'Unknown machine status %.', p_status;
  end case;

  return jsonb_build_object('log_id', log_id, 'status', p_status, 'downtime_id', dt_id, 'duplicate_request', false);
end;
$$;

-- Resolve the open breakdown / maintenance of a machine and set its next status
create or replace function public.resolve_downtime(p_downtime_id uuid, p_resolution text, p_next_status public.machine_status default 'idle', p_details jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  dt public.downtime_entries%rowtype;
  m public.machines%rowtype;
begin
  perform app_private.require_permission('production.entry');
  p_resolution := app_private.require_reason(p_resolution, 'close a downtime (resolution)');
  select * into dt from public.downtime_entries where id = p_downtime_id;
  if not found or not public.can_access_plant(dt.plant_id) then raise exception 'Downtime not found.'; end if;
  if dt.ended_at is not null then raise exception 'Downtime % is already closed.', dt.downtime_number; end if;
  select * into m from public.machines where id = dt.machine_id;
  if m.current_status in ('breakdown', 'maintenance') then
    if p_next_status in ('breakdown', 'maintenance') then raise exception 'Choose the status after the repair.'; end if;
    return public.set_machine_status(m.id, coalesce(p_next_status, 'idle'),
      coalesce(p_details, '{}'::jsonb) || jsonb_build_object('resolution', p_resolution,
        'reason', coalesce(nullif(trim(p_details->>'reason'), ''), 'Downtime resolved: ' || p_resolution)));
  end if;
  perform app_private.begin_command();
  update public.downtime_entries set ended_at = now(), resolution = p_resolution, resolved_by = auth.uid() where id = dt.id;
  return jsonb_build_object('downtime_id', dt.id);
end;
$$;

-- Record a past downtime that is already over (e.g. power cut noted at shift end)
create or replace function public.record_downtime(p_downtime jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  m public.machines%rowtype;
  v_start timestamptz := nullif(p_downtime->>'started_at', '')::timestamptz;
  v_end   timestamptz := nullif(p_downtime->>'ended_at', '')::timestamptz;
  req uuid := nullif(p_downtime->>'client_request_id', '')::uuid;
  new_id uuid;
  sh record;
  v_kind public.downtime_kind := coalesce(nullif(p_downtime->>'kind', '')::public.downtime_kind, 'breakdown');
begin
  perform app_private.require_permission('production.entry');
  if req is not null then
    select id into new_id from public.downtime_entries where client_request_id = req;
    if found then return new_id; end if;
  end if;
  select * into m from public.machines where id = nullif(p_downtime->>'machine_id', '')::uuid;
  if not found or not public.can_access_plant(m.plant_id) then raise exception 'Machine not found.'; end if;
  if v_start is null or v_end is null then raise exception 'Enter the start and end time.'; end if;
  if v_end <= v_start then raise exception 'End time must be after the start time.'; end if;
  if v_end > now() + interval '5 minutes' then raise exception 'A past downtime cannot end in the future. Use the machine status for ongoing breakdowns.'; end if;
  if exists (select 1 from public.downtime_entries x where x.machine_id = m.id
               and tstzrange(x.started_at, coalesce(x.ended_at, 'infinity'), '[)') && tstzrange(v_start, v_end, '[)')) then
    raise exception 'This period overlaps another downtime of %.', m.machine_code;
  end if;
  select * into sh from app_private.shift_at(m.plant_id, v_start);
  insert into public.downtime_entries (downtime_number, plant_id, machine_id, kind, category, reason, started_at, ended_at, resolution,
                                       remarks, operator_id, shift_id, shift_date, client_request_id, reported_by, resolved_by)
  values (app_private.next_document_number('DT'), m.plant_id, m.id, v_kind,
          nullif(p_downtime->>'category', '')::public.downtime_category,
          app_private.require_reason(p_downtime->>'reason', 'record a downtime'), v_start, v_end,
          app_private.require_reason(p_downtime->>'resolution', 'record a downtime (resolution)'),
          nullif(trim(p_downtime->>'remarks'), ''), nullif(p_downtime->>'operator_id', '')::uuid,
          sh.shift_id, sh.shift_date, req, auth.uid(), auth.uid())
  returning id into new_id;
  return new_id;
end;
$$;

-- =============================================================================
-- Production entries
-- =============================================================================
create or replace function app_private.entry_result(p_entry_id uuid, p_duplicate boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', e.id, 'entry_number', e.entry_number, 'entry_status', e.entry_status, 'entry_type', e.entry_type,
    'gross_quantity', e.gross_quantity, 'rejected_quantity', e.rejected_quantity, 'accepted_quantity', e.accepted_quantity,
    'entry_date', e.entry_date, 'duplicate_request', p_duplicate,
    'operation_accepted', o.accepted_quantity, 'operation_rejected', o.rejected_quantity,
    'target_quantity', app_private.op_target(o),
    'balance_quantity', greatest(app_private.op_target(o) - o.accepted_quantity, 0),
    'output_wip', app_private.wip_balance(o.id, 'output'),
    'input_wip', app_private.wip_balance(o.id, 'input'),
    'job_number', j.job_number, 'process_name', pr.process_name, 'operation_status', o.status)
  from public.production_entries e
  join public.job_operations o on o.id = e.job_operation_id
  join public.production_jobs j on j.id = e.production_job_id
  join public.processes pr on pr.id = o.process_id
  where e.id = p_entry_id;
$$;

-- Apply a posted entry to the ledger and the operation caches
create or replace function app_private.post_entry(p_entry_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e  public.production_entries%rowtype;
  op public.job_operations%rowtype;
  running boolean;
begin
  perform app_private.begin_command();
  select * into e from public.production_entries where id = p_entry_id;
  select * into op from public.job_operations where id = e.job_operation_id for update;

  if op.accepted_quantity + e.accepted_quantity < 0 or op.rejected_quantity + e.rejected_quantity < 0 then
    raise exception 'This correction would make the totals of % negative.', app_private.op_label(op.id);
  end if;
  if app_private.op_tracks_input(op) and e.gross_quantity <> 0 then
    perform app_private.wip_post(op, 'input',
      case e.entry_type when 'production' then 'production_consumed' else e.entry_type::text end, -e.gross_quantity, e.id, null);
  end if;
  if e.accepted_quantity <> 0 then
    perform app_private.wip_post(op, 'output',
      case e.entry_type when 'production' then 'production_accepted' else e.entry_type::text end, e.accepted_quantity, e.id, null);
  end if;

  update public.job_operations
     set accepted_quantity = accepted_quantity + e.accepted_quantity,
         rejected_quantity = rejected_quantity + e.rejected_quantity,
         actual_start_at = case when e.entry_type = 'production' then coalesce(actual_start_at, e.start_time, e.created_at) else actual_start_at end
   where id = op.id;

  if e.entry_type = 'production' and op.status <> 'completed' then
    running := exists (select 1 from public.machines m where m.current_assignment_id = e.assignment_id and m.current_status = 'running');
    update public.job_operations
       set status = case when running then 'in_progress' else 'partially_completed' end::public.operation_status
     where id = op.id;
    update public.machine_assignments
       set assignment_status = 'in_progress', actual_start_at = coalesce(actual_start_at, e.start_time, e.created_at)
     where id = e.assignment_id and assignment_status = 'scheduled';
  end if;
  perform app_private.refresh_job_progress(op.production_job_id);
end;
$$;

-- p_entry: {client_request_id, job_operation_id, machine_id, operator_id, shift_id, entry_date,
--           start_time, end_time, gross_quantity, rejected_quantity, rework_quantity, remarks,
--           overproduction_reason, request_approval, allow_duplicate}
create or replace function public.submit_production_entry(p_entry jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  req         uuid := nullif(p_entry->>'client_request_id', '')::uuid;
  v_machine   uuid := nullif(p_entry->>'machine_id', '')::uuid;
  v_operator  uuid := nullif(p_entry->>'operator_id', '')::uuid;
  v_shift     uuid := nullif(p_entry->>'shift_id', '')::uuid;
  v_date      date := nullif(p_entry->>'entry_date', '')::date;
  v_start     timestamptz := nullif(p_entry->>'start_time', '')::timestamptz;
  v_end       timestamptz := nullif(p_entry->>'end_time', '')::timestamptz;
  v_gross     numeric := nullif(p_entry->>'gross_quantity', '')::numeric;
  v_rej       numeric := coalesce(nullif(p_entry->>'rejected_quantity', '')::numeric, 0);
  v_rework    numeric := coalesce(nullif(p_entry->>'rework_quantity', '')::numeric, 0);
  v_remarks   text := nullif(trim(p_entry->>'remarks'), '');
  v_over      text := nullif(trim(p_entry->>'overproduction_reason'), '');
  v_ask       boolean := coalesce((p_entry->>'request_approval')::boolean, false);
  v_allow_dup boolean := coalesce((p_entry->>'allow_duplicate')::boolean, false);
  existing    uuid;
  op          public.job_operations%rowtype;
  j           public.production_jobs%rowtype;
  a           public.machine_assignments%rowtype;
  m           public.machines%rowtype;
  at_time     timestamptz;
  target      numeric;
  pending_qty numeric;
  is_over     boolean := false;
  v_status    public.production_entry_status := 'posted';
  input_bal   numeric;
  backdate    numeric;
  sh          record;
  new_id      uuid;
begin
  perform app_private.require_permission('production.entry');
  if req is not null then
    select id into existing from public.production_entries where client_request_id = req;
    if found then return app_private.entry_result(existing, true); end if;
  end if;
  if nullif(p_entry->>'job_operation_id', '') is null then raise exception 'Select the job and operation.'; end if;

  select * into op from public.job_operations where id = (p_entry->>'job_operation_id')::uuid for update;
  if not found then raise exception 'Operation not found.'; end if;
  select * into j from public.production_jobs where id = op.production_job_id;
  if not public.can_access_plant(j.plant_id) then raise exception 'Operation not found.'; end if;

  -- quantities
  if v_gross is null or v_gross <= 0 then raise exception 'Gross quantity must be greater than zero.' using errcode = '22023'; end if;
  if v_rej < 0 then raise exception 'Rejected quantity cannot be negative.' using errcode = '22023'; end if;
  if v_rej > v_gross then raise exception 'Rejected quantity cannot be more than the gross quantity.' using errcode = '22023'; end if;
  if v_rework < 0 then raise exception 'Rework quantity cannot be negative.' using errcode = '22023'; end if;

  -- job / operation state
  if j.status = 'on_hold' then
    raise exception 'Job % is on hold. Production cannot be recorded.', j.job_number;
  elsif j.status not in ('planned', 'partially_started', 'in_production') then
    raise exception 'Job % is % — production cannot be recorded.', j.job_number, replace(j.status::text, '_', ' ');
  end if;
  if op.status = 'completed' then
    raise exception 'Operation % is already completed. Ask a manager to record an adjustment if a correction is needed.', app_private.op_label(op.id);
  elsif op.status in ('cancelled', 'skipped') then
    raise exception 'Operation % is %.', app_private.op_label(op.id), op.status;
  end if;

  -- machine (from the operation's active assignment)
  select * into a from public.machine_assignments where job_operation_id = op.id and assignment_status in ('scheduled', 'in_progress');
  if not found then raise exception 'No machine is assigned to this operation. Ask planning to assign one.' using hint = 'NO_ASSIGNMENT'; end if;
  if v_machine is not null and v_machine <> a.machine_id then
    raise exception 'This operation is assigned to %, not to the selected machine.', (select machine_code from public.machines where id = a.machine_id);
  end if;
  select * into m from public.machines where id = a.machine_id;

  -- operator
  v_operator := coalesce(v_operator, case when m.current_assignment_id = a.id then m.current_operator_id end, a.operator_id, m.default_operator_id);
  if v_operator is null then raise exception 'Select the operator.' using hint = 'OPERATOR_REQUIRED'; end if;
  if not exists (select 1 from public.operators o where o.id = v_operator and o.is_active and o.plant_id = j.plant_id) then
    raise exception 'Operator is inactive or belongs to another plant.';
  end if;

  -- time, shift
  if v_start is not null and v_end is not null and v_end < v_start then raise exception 'End time cannot be before the start time.'; end if;
  at_time := coalesce(v_end, v_start, now());
  if at_time > now() + interval '10 minutes' then raise exception 'Production time cannot be in the future.'; end if;
  backdate := app_private.setting_num('production.backdate_days', 3);
  if at_time < now() - make_interval(days => backdate::int) and not public.has_permission('production.approve') then
    raise exception 'Entries older than % days can only be recorded by a manager.', backdate;
  end if;
  if v_shift is not null then
    if not exists (select 1 from public.shifts s where s.id = v_shift and s.plant_id = j.plant_id) then raise exception 'Shift not found.'; end if;
    v_date := coalesce(v_date, app_private.shift_date_for(v_shift, at_time));
  else
    select * into sh from app_private.shift_at(j.plant_id, at_time);
    v_shift := sh.shift_id;
    v_date := coalesce(v_date, sh.shift_date);
  end if;
  if v_date > app_private.ist_today() then raise exception 'Entry date cannot be in the future.'; end if;

  -- the same entry twice (double tap, resubmitted form)
  if not v_allow_dup and exists (
       select 1 from public.production_entries e
        where e.job_operation_id = op.id and e.entry_type = 'production' and e.entry_status <> 'rejected'
          and e.gross_quantity = v_gross and e.rejected_quantity = v_rej
          and e.entry_date = v_date and e.shift_id is not distinct from v_shift
          and e.start_time is not distinct from v_start and e.end_time is not distinct from v_end
          and e.created_at > now() - interval '12 hours'
          and not exists (select 1 from public.production_entries r where r.reference_entry_id = e.id and r.entry_type = 'reversal')) then
    raise exception 'An identical entry (same quantities, shift and times) is already recorded for this operation.'
      using errcode = 'P0001', hint = 'DUPLICATE_ENTRY';
  end if;

  -- WIP available at this operation
  if app_private.op_tracks_input(op) then
    input_bal := app_private.wip_balance(op.id, 'input');
    if v_gross > input_bal then
      raise exception 'Only % is available at % from the previous operation. Transfer WIP first.',
        app_private.fmt_qty(input_bal), app_private.op_label(op.id) using errcode = 'P0001', hint = 'INSUFFICIENT_WIP';
    end if;
  end if;

  -- overproduction
  target := app_private.op_target(op);
  select coalesce(sum(e.accepted_quantity), 0) into pending_qty
    from public.production_entries e where e.job_operation_id = op.id and e.entry_status = 'pending_approval';
  if op.accepted_quantity + pending_qty + (v_gross - v_rej) > target * (1 + app_private.setting_num('production.overproduction_tolerance_pct', 0) / 100) then
    is_over := true;
    if public.has_permission('production.approve') then
      v_over := app_private.require_reason(v_over, 'record more than the planned quantity');
    elsif v_ask then
      v_over := app_private.require_reason(v_over, 'request approval for overproduction');
      v_status := 'pending_approval';
    else
      raise exception 'Overproduction: this entry takes % to % accepted against % planned. A manager must approve it.',
        app_private.op_label(op.id), app_private.fmt_qty(op.accepted_quantity + pending_qty + v_gross - v_rej), app_private.fmt_qty(target)
        using errcode = 'P0001', hint = 'OVERPRODUCTION';
    end if;
  end if;

  perform app_private.begin_command();
  insert into public.production_entries (entry_number, plant_id, entry_type, entry_status, entry_date, shift_id, machine_id, assignment_id,
                                         job_operation_id, production_job_id, operator_id, start_time, end_time, gross_quantity,
                                         rejected_quantity, rework_quantity, remarks, reason, overproduction, approved_by, approved_at,
                                         client_request_id, created_by, created_by_name)
  values (app_private.next_document_number('PE'), j.plant_id, 'production', v_status, v_date, v_shift, a.machine_id, a.id,
          op.id, j.id, v_operator, v_start, v_end, v_gross, v_rej, v_rework, v_remarks, case when is_over then v_over end, is_over,
          case when is_over and v_status = 'posted' then auth.uid() end, case when is_over and v_status = 'posted' then now() end,
          req, auth.uid(), coalesce(app_private.current_username(), 'system'))
  returning id into new_id;

  if v_status = 'posted' then
    perform app_private.post_entry(new_id);
  else
    perform app_private.notify(j.plant_id, 'overproduction', 'warning',
      format('Approval needed: overproduction on %s', j.job_number),
      format('%s, %s accepted (planned %s). Reason: %s', app_private.op_label(op.id), app_private.fmt_qty(v_gross - v_rej), app_private.fmt_qty(target), v_over),
      '/production/entries?status=pending_approval', 'production.approve', 'production_entry', new_id);
  end if;
  return app_private.entry_result(new_id, false);
end;
$$;

create or replace function public.approve_production_entry(p_entry_id uuid, p_approve boolean, p_remarks text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e public.production_entries%rowtype;
  j public.production_jobs%rowtype;
  op public.job_operations%rowtype;
begin
  perform app_private.require_permission('production.approve');
  select * into e from public.production_entries where id = p_entry_id for update;
  if not found or not public.can_access_plant(e.plant_id) then raise exception 'Entry not found.'; end if;
  if e.entry_status <> 'pending_approval' then raise exception 'Entry % is not waiting for approval.', e.entry_number; end if;
  perform app_private.begin_command();
  if not coalesce(p_approve, false) then
    p_remarks := app_private.require_reason(p_remarks, 'reject an entry');
    update public.production_entries set entry_status = 'rejected', approved_by = auth.uid(), approved_at = now(), approval_remarks = p_remarks
     where id = e.id;
    return app_private.entry_result(e.id, false);
  end if;
  select * into op from public.job_operations where id = e.job_operation_id for update;
  select * into j from public.production_jobs where id = e.production_job_id;
  if j.status not in ('planned', 'partially_started', 'in_production') then
    raise exception 'Job % is % — the entry cannot be posted.', j.job_number, replace(j.status::text, '_', ' ');
  end if;
  if op.status in ('cancelled', 'skipped') then raise exception 'Operation is %.', op.status; end if;
  update public.production_entries set entry_status = 'posted', approved_by = auth.uid(), approved_at = now(),
         approval_remarks = nullif(trim(p_remarks), '')
   where id = e.id;
  perform app_private.post_entry(e.id);
  return app_private.entry_result(e.id, false);
end;
$$;

-- Correct a posted entry with a signed adjustment (manager). Totals of the original entry
-- (original + its adjustments) must stay valid; the original row never changes.
create or replace function public.adjust_production_entry(
  p_entry_id uuid, p_gross_delta numeric, p_rejected_delta numeric, p_reason text, p_client_request_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e public.production_entries%rowtype;
  existing uuid;
  tot_gross numeric;
  tot_rej numeric;
  new_id uuid;
begin
  perform app_private.require_permission('production.approve');
  p_reason := app_private.require_reason(p_reason, 'correct a production entry');
  if p_client_request_id is not null then
    select id into existing from public.production_entries where client_request_id = p_client_request_id;
    if found then return app_private.entry_result(existing, true); end if;
  end if;
  p_gross_delta := coalesce(p_gross_delta, 0);
  p_rejected_delta := coalesce(p_rejected_delta, 0);
  if p_gross_delta = 0 and p_rejected_delta = 0 then raise exception 'Enter the quantity to add or remove.'; end if;

  select * into e from public.production_entries where id = p_entry_id for update;
  if not found or not public.can_access_plant(e.plant_id) then raise exception 'Entry not found.'; end if;
  if e.entry_type <> 'production' or e.entry_status <> 'posted' then raise exception 'Only posted production entries can be corrected.'; end if;
  if exists (select 1 from public.production_entries r where r.reference_entry_id = e.id and r.entry_type = 'reversal') then
    raise exception 'Entry % has been reversed.', e.entry_number;
  end if;
  select e.gross_quantity + coalesce(sum(x.gross_quantity), 0) + p_gross_delta,
         e.rejected_quantity + coalesce(sum(x.rejected_quantity), 0) + p_rejected_delta
    into tot_gross, tot_rej
    from public.production_entries x where x.reference_entry_id = e.id and x.entry_status = 'posted';
  if tot_gross < 0 or tot_rej < 0 or tot_rej > tot_gross then
    raise exception 'After this correction entry % would have gross % and rejected % — not valid.', e.entry_number,
      app_private.fmt_qty(tot_gross), app_private.fmt_qty(tot_rej);
  end if;

  perform app_private.begin_command();
  insert into public.production_entries (entry_number, plant_id, entry_type, entry_status, entry_date, shift_id, machine_id, assignment_id,
                                         job_operation_id, production_job_id, operator_id, start_time, end_time, gross_quantity,
                                         rejected_quantity, rework_quantity, reference_entry_id, reason, client_request_id,
                                         approved_by, approved_at, created_by, created_by_name)
  values (app_private.next_document_number('PE'), e.plant_id, 'adjustment', 'posted', e.entry_date, e.shift_id, e.machine_id, e.assignment_id,
          e.job_operation_id, e.production_job_id, e.operator_id, e.start_time, e.end_time, p_gross_delta, p_rejected_delta, 0,
          e.id, p_reason, p_client_request_id, auth.uid(), now(), auth.uid(), coalesce(app_private.current_username(), 'system'))
  returning id into new_id;
  perform app_private.post_entry(new_id);
  return app_private.entry_result(new_id, false);
end;
$$;

-- Reverse an entry completely (with its adjustments). Managers any time; the person who
-- recorded it may reverse their own entry within 15 minutes (typing mistake).
create or replace function public.reverse_production_entry(p_entry_id uuid, p_reason text, p_client_request_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e public.production_entries%rowtype;
  op public.job_operations%rowtype;
  existing uuid;
  tot_gross numeric;
  tot_rej numeric;
  new_id uuid;
begin
  perform app_private.require_permission('production.entry');
  p_reason := app_private.require_reason(p_reason, 'reverse a production entry');
  if p_client_request_id is not null then
    select id into existing from public.production_entries where client_request_id = p_client_request_id;
    if found then return app_private.entry_result(existing, true); end if;
  end if;
  select * into e from public.production_entries where id = p_entry_id for update;
  if not found or not public.can_access_plant(e.plant_id) then raise exception 'Entry not found.'; end if;
  if e.entry_type <> 'production' or e.entry_status <> 'posted' then raise exception 'Only posted production entries can be reversed.'; end if;
  if exists (select 1 from public.production_entries r where r.reference_entry_id = e.id and r.entry_type = 'reversal') then
    raise exception 'Entry % is already reversed.', e.entry_number;
  end if;
  select * into op from public.job_operations where id = e.job_operation_id;
  if not public.has_permission('production.approve') then
    if e.created_by is distinct from auth.uid() or e.created_at < now() - interval '15 minutes' or op.status = 'completed' then
      raise exception 'Only a manager can reverse this entry (you can reverse your own entry within 15 minutes).' using errcode = '42501';
    end if;
  end if;
  select e.gross_quantity + coalesce(sum(x.gross_quantity), 0), e.rejected_quantity + coalesce(sum(x.rejected_quantity), 0)
    into tot_gross, tot_rej
    from public.production_entries x where x.reference_entry_id = e.id and x.entry_status = 'posted';

  perform app_private.begin_command();
  insert into public.production_entries (entry_number, plant_id, entry_type, entry_status, entry_date, shift_id, machine_id, assignment_id,
                                         job_operation_id, production_job_id, operator_id, start_time, end_time, gross_quantity,
                                         rejected_quantity, rework_quantity, reference_entry_id, reason, client_request_id,
                                         approved_by, approved_at, created_by, created_by_name)
  values (app_private.next_document_number('PE'), e.plant_id, 'reversal', 'posted', e.entry_date, e.shift_id, e.machine_id, e.assignment_id,
          e.job_operation_id, e.production_job_id, e.operator_id, e.start_time, e.end_time, -tot_gross, -tot_rej, 0,
          e.id, p_reason, p_client_request_id, auth.uid(), now(), auth.uid(), coalesce(app_private.current_username(), 'system'))
  returning id into new_id;
  perform app_private.post_entry(new_id);
  return app_private.entry_result(new_id, false);
end;
$$;

-- =============================================================================
-- WIP transfer between operations of the same job
-- p_transfer: {from_operation_id, to_operation_id?, quantity, remarks, exception_reason, client_request_id}
-- =============================================================================
create or replace function public.transfer_wip(p_transfer jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  req      uuid := nullif(p_transfer->>'client_request_id', '')::uuid;
  v_from   uuid := nullif(p_transfer->>'from_operation_id', '')::uuid;
  v_to     uuid := nullif(p_transfer->>'to_operation_id', '')::uuid;
  v_qty    numeric := nullif(p_transfer->>'quantity', '')::numeric;
  v_exc    text := nullif(trim(p_transfer->>'exception_reason'), '');
  src      public.job_operations%rowtype;
  dst      public.job_operations%rowtype;
  j        public.production_jobs%rowtype;
  skipped  text;
  avail    numeric;
  t_id     uuid;
  t_num    text;
  existing record;
begin
  perform app_private.require_permission('wip.manage');
  if req is not null then
    select t.id, t.transfer_number into existing from public.job_operation_transfers t where t.client_request_id = req;
    if found then
      return jsonb_build_object('id', existing.id, 'transfer_number', existing.transfer_number, 'duplicate_request', true);
    end if;
  end if;
  if v_qty is null or v_qty <= 0 then raise exception 'Transfer quantity must be greater than zero.' using errcode = '22023'; end if;

  select * into src from public.job_operations where id = v_from;
  if not found then raise exception 'Source operation not found.'; end if;
  if v_to is null then
    select o.id into v_to from public.job_operations o
     where o.production_job_id = src.production_job_id and o.operation_sequence > src.operation_sequence
       and o.status not in ('cancelled', 'skipped')
     order by o.operation_sequence limit 1;
    if v_to is null then raise exception '% is the last operation of the job; there is no next operation.', app_private.op_label(src.id); end if;
  end if;

  -- lock both operations in a fixed order (no deadlocks; concurrent transfers wait and re-check)
  perform 1 from public.job_operations where id in (v_from, v_to) order by id for update;
  select * into src from public.job_operations where id = v_from;
  select * into dst from public.job_operations where id = v_to;
  if not found or dst.production_job_id <> src.production_job_id then raise exception 'WIP can only move between operations of the same job.'; end if;
  select * into j from public.production_jobs where id = src.production_job_id;
  if not public.can_access_plant(j.plant_id) then raise exception 'Operation not found.'; end if;
  if j.status not in ('planned', 'partially_started', 'in_production') then
    raise exception 'Job % is % — WIP cannot be moved.', j.job_number, replace(j.status::text, '_', ' ');
  end if;
  if src.status in ('cancelled', 'skipped') then raise exception 'Source operation is %.', src.status; end if;
  if dst.operation_sequence <= src.operation_sequence then raise exception 'WIP can only move forward in the route.'; end if;
  if dst.status in ('completed', 'cancelled', 'skipped') then
    raise exception '% is % and cannot receive WIP.', app_private.op_label(dst.id), dst.status;
  end if;
  if dst.input_source <> 'previous_operation' then
    raise exception '% takes its input from %, not from earlier operations.', app_private.op_label(dst.id),
      case dst.input_source when 'stock' then 'stock' else 'an independent source' end;
  end if;

  -- mandatory stages in between cannot be skipped without a manager exception
  select string_agg(o.operation_sequence || '. ' || p.process_name, ', ' order by o.operation_sequence) into skipped
    from public.job_operations o join public.processes p on p.id = o.process_id
   where o.production_job_id = j.id and o.operation_sequence > src.operation_sequence and o.operation_sequence < dst.operation_sequence
     and o.is_mandatory and o.status not in ('cancelled', 'skipped');
  if skipped is not null then
    if not public.has_permission('production.approve') then
      raise exception 'Moving WIP to % would skip mandatory operation(s) %. Only a manager can approve this exception.',
        app_private.op_label(dst.id), skipped using errcode = '42501', hint = 'SKIPS_MANDATORY';
    end if;
    v_exc := app_private.require_reason(v_exc, 'skip mandatory operations');
  end if;

  avail := app_private.wip_balance(src.id, 'output');
  if v_qty > avail then
    raise exception 'Only % accepted WIP is available at % to transfer.', app_private.fmt_qty(avail), app_private.op_label(src.id)
      using errcode = 'P0001', hint = 'INSUFFICIENT_WIP';
  end if;

  perform app_private.begin_command();
  t_num := app_private.next_document_number('TR');
  insert into public.job_operation_transfers (transfer_number, plant_id, production_job_id, from_operation_id, to_operation_id, quantity,
                                              is_exception, exception_reason, approved_by, remarks, client_request_id, created_by, created_by_name)
  values (t_num, j.plant_id, j.id, src.id, dst.id, v_qty, skipped is not null, case when skipped is not null then v_exc end,
          case when skipped is not null then auth.uid() end, nullif(trim(p_transfer->>'remarks'), ''), req,
          auth.uid(), coalesce(app_private.current_username(), 'system'))
  returning id into t_id;
  perform app_private.wip_post(src, 'output', 'transfer_out', -v_qty, null, t_id);
  perform app_private.wip_post(dst, 'input', 'transfer_in', v_qty, null, t_id);
  if dst.status = 'pending' then
    update public.job_operations set status = 'ready' where id = dst.id;
  end if;

  return jsonb_build_object('id', t_id, 'transfer_number', t_num, 'duplicate_request', false,
    'from_label', app_private.op_label(src.id), 'to_label', app_private.op_label(dst.id), 'quantity', v_qty,
    'from_available', app_private.wip_balance(src.id, 'output'), 'to_input', app_private.wip_balance(dst.id, 'input'));
end;
$$;

-- =============================================================================
-- Explicit operation completion
-- =============================================================================
create or replace function public.complete_operation(p_operation_id uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  op public.job_operations%rowtype;
  j  public.production_jobs%rowtype;
  a  public.machine_assignments%rowtype;
  m  public.machines%rowtype;
  target numeric;
  input_left numeric := 0;
begin
  perform app_private.require_permission('production.entry');
  select * into op from public.job_operations where id = p_operation_id for update;
  if not found then raise exception 'Operation not found.'; end if;
  select * into j from public.production_jobs where id = op.production_job_id;
  if not public.can_access_plant(j.plant_id) then raise exception 'Operation not found.'; end if;
  if op.status = 'completed' then raise exception 'Operation % is already completed.', app_private.op_label(op.id); end if;
  if op.status in ('cancelled', 'skipped') then raise exception 'Operation is %.', op.status; end if;
  if j.status not in ('planned', 'partially_started', 'in_production') then
    raise exception 'Job % is %.', j.job_number, replace(j.status::text, '_', ' ');
  end if;
  if exists (select 1 from public.production_entries e where e.job_operation_id = op.id and e.entry_status = 'pending_approval') then
    raise exception 'Approve or reject the entries waiting for approval first.';
  end if;
  if op.accepted_quantity <= 0 then
    raise exception 'Nothing has been accepted at %. Record production first (or remove the operation from the route).', app_private.op_label(op.id);
  end if;
  target := app_private.op_target(op);
  if app_private.op_tracks_input(op) then input_left := app_private.wip_balance(op.id, 'input'); end if;
  if op.accepted_quantity < target or input_left > 0 then
    p_reason := app_private.require_reason(p_reason,
      format('complete with %s accepted of %s planned%s', app_private.fmt_qty(op.accepted_quantity), app_private.fmt_qty(target),
             case when input_left > 0 then ' and ' || app_private.fmt_qty(input_left) || ' unprocessed WIP' else '' end));
  end if;

  perform app_private.begin_command();
  select * into a from public.machine_assignments where job_operation_id = op.id and assignment_status in ('scheduled', 'in_progress');
  if found then
    select * into m from public.machines where id = a.machine_id for update;
    if m.current_assignment_id = a.id then
      if m.current_status in ('running', 'planned', 'changeover') then
        perform app_private.apply_machine_status(m.id, 'idle', 'Operation completed: ' || j.job_number, null, null, null, null, null);
      else
        update public.machines set current_assignment_id = null where id = m.id;
      end if;
    end if;
    update public.machine_assignments
       set assignment_status = 'completed', actual_start_at = coalesce(actual_start_at, op.actual_start_at, now()), actual_end_at = now()
     where id = a.id;
  end if;

  update public.job_operations
     set status = 'completed', actual_end_at = now(), actual_start_at = coalesce(actual_start_at, now()),
         completed_by = auth.uid(), completion_reason = p_reason
   where id = op.id;
  perform app_private.log_planning_change('job_operation', op.id, 'completed',
    jsonb_build_object('status', op.status), jsonb_build_object('status', 'completed', 'accepted', op.accepted_quantity, 'rejected', op.rejected_quantity),
    p_reason, j.id, j.sales_order_id, j.plant_id);
  perform app_private.refresh_job_progress(j.id);
  return jsonb_build_object('operation_id', op.id, 'job_status', (select status from public.production_jobs where id = j.id));
end;
$$;

-- =============================================================================
-- Notifications
-- =============================================================================
create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  if auth.uid() is null then raise exception 'Not signed in.'; end if;
  insert into public.notification_reads (notification_id, user_id)
  select x.id, auth.uid() from public.notifications x
   where (p_ids is null or x.id = any(p_ids))
     and public.has_permission(x.audience_permission) and (x.plant_id is null or public.can_access_plant(x.plant_id))
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- =============================================================================
-- READ VIEWS
-- =============================================================================
create or replace function app_private.can_view_production()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('production.view') or public.has_permission('wip.view') or public.has_permission('reports.view');
$$;

-- Live machine board: one row per machine with its current (or next) job
create view public.v_machine_live as
select m.id, m.plant_id, m.machine_code, m.machine_name, m.department, m.machine_type, m.process_id,
       mp.process_name as machine_process_name, m.capacity, m.capacity_basis, m.is_active,
       m.current_status,
       case when m.current_status = 'idle' and a.id is not null and op.status in ('ready', 'partially_completed', 'in_progress')
            then 'planned' else m.current_status::text end as display_status,
       m.status_changed_at, m.status_reason, m.status_remarks, su.full_name as status_updated_by_name,
       coalesce(m.current_operator_id, a.operator_id, m.default_operator_id) as operator_id,
       opr.employee_name as operator_name,
       a.id as assignment_id, a.assignment_status, a.scheduled_start_at, a.scheduled_end_at, a.actual_start_at,
       (a.id is not null and a.id = m.current_assignment_id) as is_current_assignment,
       op.id as operation_id, op.operation_sequence, op.status as operation_status, pr.process_code, pr.process_name,
       j.id as production_job_id, j.job_number, j.priority, j.status as job_status, j.delivery_date,
       c.customer_code, c.customer_name,
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code,
       coalesce(p.product_name, j.specification->>'description') as product_name,
       j.specification->>'item_type' as item_type,
       j.specification->>'ply' as ply,
       j.specification->>'length' as length, j.specification->>'width' as width, j.specification->>'height' as height,
       j.specification->>'dimension_unit' as dimension_unit,
       coalesce(op.planned_quantity, j.planned_quantity) as planned_quantity,
       coalesce(es.gross, 0) as gross_quantity,
       coalesce(op.rejected_quantity, 0) as rejected_quantity,
       coalesce(op.accepted_quantity, 0) as accepted_quantity,
       greatest(coalesce(op.planned_quantity, j.planned_quantity) - coalesce(op.accepted_quantity, 0), 0) as balance_quantity,
       case when coalesce(op.planned_quantity, j.planned_quantity) > 0
            then round(coalesce(op.accepted_quantity, 0) / coalesce(op.planned_quantity, j.planned_quantity) * 100, 1) end as progress_pct,
       a.scheduled_end_at as expected_completion_at,
       es.last_entry_at,
       greatest(m.status_changed_at, es.last_entry_at) as last_updated_at,
       dt.id as downtime_id, dt.downtime_number, dt.kind as downtime_kind, dt.category as downtime_category,
       dt.reason as downtime_reason, dt.started_at as downtime_started_at,
       nx.job_number as next_job_number, nx.scheduled_start_at as next_start_at, nx.process_name as next_process_name,
       coalesce(td.accepted_today, 0) as accepted_today, coalesce(td.rejected_today, 0) as rejected_today,
       (a.id is not null and a.scheduled_end_at < now() and op.status <> 'completed') as is_delayed
  from public.machines m
  left join public.processes mp on mp.id = m.process_id
  left join public.profiles su on su.id = m.status_updated_by
  left join lateral (
    select a2.* from public.machine_assignments a2
     where a2.machine_id = m.id and a2.assignment_status in ('scheduled', 'in_progress')
     order by (a2.id = m.current_assignment_id) desc nulls last, (a2.assignment_status = 'in_progress') desc,
              (select o2.status in ('ready', 'in_progress', 'partially_completed') from public.job_operations o2 where o2.id = a2.job_operation_id) desc,
              a2.scheduled_start_at
     limit 1) a on true
  left join public.job_operations op on op.id = a.job_operation_id
  left join public.processes pr on pr.id = op.process_id
  left join public.production_jobs j on j.id = op.production_job_id
  left join public.customers c on c.id = j.customer_id
  left join public.products p on p.id = j.product_id
  left join public.operators opr on opr.id = coalesce(m.current_operator_id, a.operator_id, m.default_operator_id)
  left join lateral (
    select sum(e.gross_quantity) as gross, max(e.created_at) as last_entry_at
      from public.production_entries e where e.job_operation_id = op.id and e.entry_status = 'posted') es on true
  left join public.downtime_entries dt on dt.machine_id = m.id and dt.ended_at is null
  left join lateral (
    select j3.job_number, a3.scheduled_start_at, p3.process_name
      from public.machine_assignments a3
      join public.job_operations o3 on o3.id = a3.job_operation_id
      join public.production_jobs j3 on j3.id = o3.production_job_id
      join public.processes p3 on p3.id = o3.process_id
     where a3.machine_id = m.id and a3.assignment_status in ('scheduled', 'in_progress') and a3.id is distinct from a.id
     order by a3.scheduled_start_at limit 1) nx on true
  left join lateral (
    select sum(e.accepted_quantity) as accepted_today, sum(e.rejected_quantity) as rejected_today
      from public.production_entries e
     where e.machine_id = m.id and e.entry_status = 'posted' and e.entry_date = app_private.ist_today()) td on true
 where m.is_active and public.has_permission('production.view') and public.can_access_plant(m.plant_id);

create view public.v_production_entries as
select e.*,
       m.machine_code, m.machine_name,
       j.job_number, j.status as job_status,
       o.operation_sequence, pr.process_code, pr.process_name,
       opr.employee_id as operator_code, opr.employee_name as operator_name,
       s.shift_code, s.shift_name,
       c.customer_code, c.customer_name,
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, j.specification->>'description') as product_name,
       ref.entry_number as reference_entry_number,
       ap.full_name as approved_by_name,
       exists (select 1 from public.production_entries r where r.reference_entry_id = e.id and r.entry_type = 'reversal') as is_reversed,
       (select count(*) from public.production_entries r where r.reference_entry_id = e.id and r.entry_type = 'adjustment') as adjustment_count
  from public.production_entries e
  join public.machines m on m.id = e.machine_id
  join public.production_jobs j on j.id = e.production_job_id
  join public.job_operations o on o.id = e.job_operation_id
  join public.processes pr on pr.id = o.process_id
  join public.customers c on c.id = j.customer_id
  left join public.products p on p.id = j.product_id
  left join public.operators opr on opr.id = e.operator_id
  left join public.shifts s on s.id = e.shift_id
  left join public.production_entries ref on ref.id = e.reference_entry_id
  left join public.profiles ap on ap.id = e.approved_by
 where app_private.can_view_production() and public.can_access_plant(e.plant_id);

create view public.v_downtime_entries as
select d.*,
       case when d.ended_at is null then 'open' else 'closed' end as downtime_status,
       round((extract(epoch from (coalesce(d.ended_at, now()) - d.started_at)) / 60)::numeric, 1) as elapsed_minutes,
       m.machine_code, m.machine_name, m.current_status as machine_status,
       j.job_number, pr.process_name,
       opr.employee_name as operator_name,
       s.shift_code,
       rp.full_name as reported_by_name, rs.full_name as resolved_by_name
  from public.downtime_entries d
  join public.machines m on m.id = d.machine_id
  left join public.production_jobs j on j.id = d.production_job_id
  left join public.job_operations o on o.id = d.job_operation_id
  left join public.processes pr on pr.id = o.process_id
  left join public.operators opr on opr.id = d.operator_id
  left join public.shifts s on s.id = d.shift_id
  left join public.profiles rp on rp.id = d.reported_by
  left join public.profiles rs on rs.id = d.resolved_by
 where app_private.can_view_production() and public.can_access_plant(d.plant_id);

-- WIP position of every operation (ledger sums; ageing from the oldest quantity still waiting, FIFO)
create view public.v_wip_balances as
select o.id as job_operation_id, o.production_job_id, j.plant_id, j.job_number, j.status as job_status, j.priority,
       j.delivery_date, c.customer_code, c.customer_name,
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, j.specification->>'description') as product_name,
       j.specification->>'item_type' as item_type,
       o.operation_sequence, o.status as operation_status, o.is_mandatory, o.input_source,
       pr.process_code, pr.process_name,
       coalesce(o.planned_quantity, j.planned_quantity) as planned_quantity,
       o.accepted_quantity, o.rejected_quantity,
       coalesce(w.input_received, 0) as input_received,
       coalesce(w.input_consumed, 0) as input_consumed,
       coalesce(w.input_balance, 0) as input_balance,
       coalesce(w.produced, 0) as output_produced,
       coalesce(w.transferred_out, 0) as transferred_out,
       coalesce(w.output_balance, 0) as output_balance,
       (coalesce(w.input_balance, 0) + coalesce(w.output_balance, 0)) as total_wip,
       nx.id as next_operation_id, nx.operation_sequence as next_operation_sequence, nxp.process_name as next_process_name,
       ma.machine_code,
       w.last_movement_at,
       least(fi.oldest_at, fo.oldest_at) as oldest_wip_at,
       round((extract(epoch from (now() - least(fi.oldest_at, fo.oldest_at))) / 86400)::numeric, 1) as age_days
  from public.job_operations o
  join public.production_jobs j on j.id = o.production_job_id
  join public.processes pr on pr.id = o.process_id
  join public.customers c on c.id = j.customer_id
  left join public.products p on p.id = j.product_id
  left join lateral (
    select sum(x.quantity) filter (where x.bucket = 'input' and x.quantity > 0) as input_received,
           -sum(x.quantity) filter (where x.bucket = 'input' and x.quantity < 0) as input_consumed,
           sum(x.quantity) filter (where x.bucket = 'input') as input_balance,
           sum(x.quantity) filter (where x.bucket = 'output' and x.txn_type <> 'transfer_out') as produced,
           -sum(x.quantity) filter (where x.bucket = 'output' and x.txn_type = 'transfer_out') as transferred_out,
           sum(x.quantity) filter (where x.bucket = 'output') as output_balance,
           max(x.created_at) as last_movement_at
      from public.wip_transactions x where x.job_operation_id = o.id) w on true
  left join lateral (
    select min(r.created_at) as oldest_at from (
      select x.created_at, sum(x.quantity) over (order by x.id) as rs
        from public.wip_transactions x where x.job_operation_id = o.id and x.bucket = 'input' and x.quantity > 0) r
     where r.rs > coalesce((select -sum(y.quantity) from public.wip_transactions y
                             where y.job_operation_id = o.id and y.bucket = 'input' and y.quantity < 0), 0)) fi on true
  left join lateral (
    select min(r.created_at) as oldest_at from (
      select x.created_at, sum(x.quantity) over (order by x.id) as rs
        from public.wip_transactions x where x.job_operation_id = o.id and x.bucket = 'output' and x.quantity > 0) r
     where r.rs > coalesce((select -sum(y.quantity) from public.wip_transactions y
                             where y.job_operation_id = o.id and y.bucket = 'output' and y.quantity < 0), 0)) fo on true
  left join lateral (
    select o2.id, o2.operation_sequence, o2.process_id from public.job_operations o2
     where o2.production_job_id = o.production_job_id and o2.operation_sequence > o.operation_sequence
       and o2.status not in ('cancelled', 'skipped')
     order by o2.operation_sequence limit 1) nx on true
  left join public.processes nxp on nxp.id = nx.process_id
  left join lateral (
    select m.machine_code from public.machine_assignments a join public.machines m on m.id = a.machine_id
     where a.job_operation_id = o.id order by (a.assignment_status in ('scheduled', 'in_progress')) desc, a.created_at desc limit 1) ma on true
 where o.status not in ('cancelled')
   and j.status not in ('cancelled', 'draft')
   and (public.has_permission('wip.view') or public.has_permission('production.view') or public.has_permission('reports.view'))
   and public.can_access_plant(j.plant_id);

create view public.v_job_operation_transfers as
select t.*,
       j.job_number,
       fo.operation_sequence as from_sequence, fp.process_name as from_process_name,
       tp_op.operation_sequence as to_sequence, tp.process_name as to_process_name,
       ap.full_name as approved_by_name
  from public.job_operation_transfers t
  join public.production_jobs j on j.id = t.production_job_id
  join public.job_operations fo on fo.id = t.from_operation_id
  join public.processes fp on fp.id = fo.process_id
  join public.job_operations tp_op on tp_op.id = t.to_operation_id
  join public.processes tp on tp.id = tp_op.process_id
  left join public.profiles ap on ap.id = t.approved_by
 where app_private.can_view_production() and public.can_access_plant(t.plant_id);

create view public.v_machine_status_history as
select l.*,
       lead(l.changed_at) over (partition by l.machine_id order by l.changed_at, l.id) as ended_at,
       round((extract(epoch from (coalesce(lead(l.changed_at) over (partition by l.machine_id order by l.changed_at, l.id), now()) - l.changed_at)) / 60)::numeric, 1) as duration_minutes,
       m.machine_code, m.machine_name,
       j.job_number, pr.process_name,
       opr.employee_name as operator_name,
       d.downtime_number, d.category as downtime_category
  from public.machine_status_logs l
  join public.machines m on m.id = l.machine_id
  left join public.production_jobs j on j.id = l.production_job_id
  left join public.job_operations o on o.id = l.job_operation_id
  left join public.processes pr on pr.id = o.process_id
  left join public.operators opr on opr.id = l.operator_id
  left join public.downtime_entries d on d.id = l.downtime_id
 where app_private.can_view_production() and public.can_access_plant(l.plant_id);

-- Operations view (Phase 2) + execution details
drop view if exists public.v_job_operations;
create view public.v_job_operations as
select op.*,
       pr.process_code, pr.process_name,
       a.id as assignment_id, a.machine_id, m.machine_code, m.machine_name, m.current_status as machine_status,
       a.operator_id, opr.employee_name as operator_name,
       a.scheduled_start_at, a.scheduled_end_at, a.assignment_status, a.allow_overlap,
       j.plant_id, j.job_number, j.status as job_status,
       (a.id is not null and op.input_source = 'previous_operation' and exists (
          select 1 from public.job_operations prev
            join public.machine_assignments pa on pa.job_operation_id = prev.id and pa.assignment_status in ('scheduled', 'in_progress', 'completed')
           where prev.production_job_id = op.production_job_id and prev.operation_sequence < op.operation_sequence
             and prev.status not in ('cancelled', 'skipped') and pa.scheduled_start_at > a.scheduled_start_at)) as sequence_issue,
       case
         when op.status in ('completed', 'cancelled', 'skipped') then op.status::text
         when j.status = 'on_hold' then 'on_hold'
         when op.status = 'in_progress' then 'running'
         when op.status in ('pending', 'ready') and a.id is not null and j.status not in ('draft', 'ready_for_planning') then 'planned'
         else op.status::text
       end as display_status,
       coalesce(op.planned_quantity, j.planned_quantity) as target_quantity,
       greatest(coalesce(op.planned_quantity, j.planned_quantity) - op.accepted_quantity, 0) as balance_quantity,
       (select coalesce(sum(e.gross_quantity), 0) from public.production_entries e where e.job_operation_id = op.id and e.entry_status = 'posted') as gross_quantity,
       (select count(*) from public.production_entries e where e.job_operation_id = op.id and e.entry_type = 'production' and e.entry_status = 'posted') as entry_count,
       (select coalesce(sum(w.quantity), 0) from public.wip_transactions w where w.job_operation_id = op.id and w.bucket = 'input') as input_wip,
       (select coalesce(sum(w.quantity), 0) from public.wip_transactions w where w.job_operation_id = op.id and w.bucket = 'output') as output_wip,
       (m.current_status = 'running' and m.current_assignment_id = a.id) as is_running
  from public.job_operations op
  join public.production_jobs j on j.id = op.production_job_id
  join public.processes pr on pr.id = op.process_id
  left join public.machine_assignments a on a.job_operation_id = op.id and a.assignment_status in ('scheduled', 'in_progress')
  left join public.machines m on m.id = a.machine_id
  left join public.operators opr on opr.id = a.operator_id
 where (app_private.can_view_planning() or app_private.can_view_production()) and public.can_access_plant(j.plant_id);

-- Production entry picker: operations a user can record production against right now
create view public.v_entry_targets as
select op.id as job_operation_id, op.operation_sequence, op.status as operation_status, op.input_source,
       pr.process_code, pr.process_name,
       j.id as production_job_id, j.job_number, j.status as job_status, j.priority, j.plant_id,
       c.customer_name,
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, j.specification->>'description') as product_name,
       j.specification->>'ply' as ply,
       j.specification->>'length' as length, j.specification->>'width' as width, j.specification->>'height' as height,
       a.id as assignment_id, a.machine_id, m.machine_code, m.machine_name, m.current_status as machine_status,
       coalesce(case when m.current_assignment_id = a.id then m.current_operator_id end, a.operator_id, m.default_operator_id) as default_operator_id,
       coalesce(op.planned_quantity, j.planned_quantity) as target_quantity,
       op.accepted_quantity, op.rejected_quantity,
       greatest(coalesce(op.planned_quantity, j.planned_quantity) - op.accepted_quantity, 0) as balance_quantity,
       app_private.op_tracks_input(op) as tracks_input,
       (select coalesce(sum(w.quantity), 0) from public.wip_transactions w where w.job_operation_id = op.id and w.bucket = 'input') as input_wip,
       (m.current_status = 'running' and m.current_assignment_id = a.id) as is_running,
       a.scheduled_start_at
  from public.job_operations op
  join public.production_jobs j on j.id = op.production_job_id
  join public.processes pr on pr.id = op.process_id
  join public.customers c on c.id = j.customer_id
  left join public.products p on p.id = j.product_id
  join public.machine_assignments a on a.job_operation_id = op.id and a.assignment_status in ('scheduled', 'in_progress')
  join public.machines m on m.id = a.machine_id
 where op.status in ('pending', 'ready', 'in_progress', 'partially_completed')
   and j.status in ('planned', 'partially_started', 'in_production')
   and public.has_permission('production.view') and public.can_access_plant(j.plant_id);

-- =============================================================================
-- Reports & dashboard
-- =============================================================================
create or replace function public.report_machine_utilisation(p_from timestamptz, p_to timestamptz)
returns table (
  machine_id uuid, machine_code text, machine_name text, department text,
  total_minutes numeric, running_minutes numeric, idle_minutes numeric, planned_minutes numeric,
  changeover_minutes numeric, breakdown_minutes numeric, maintenance_minutes numeric, stopped_minutes numeric,
  downtime_minutes numeric, utilisation_pct numeric,
  gross_quantity numeric, accepted_quantity numeric, rejected_quantity numeric, entry_count bigint, breakdown_count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.has_permission('reports.view') or public.has_permission('production.view')) then
    raise exception 'You do not have permission to view reports.' using errcode = '42501';
  end if;
  if p_to <= p_from then raise exception 'The report end must be after the start.'; end if;
  return query
  with ms as (
    select m.* from public.machines m where m.is_active and public.can_access_plant(m.plant_id)
  ), periods as (
    select l.machine_id, l.to_status::text as st, l.changed_at as s,
           coalesce(lead(l.changed_at) over (partition by l.machine_id order by l.changed_at, l.id), now()) as e
      from public.machine_status_logs l where l.machine_id in (select id from ms)
  ), clipped as (
    select pd.machine_id, pd.st,
           greatest(extract(epoch from (least(pd.e, p_to, now()) - greatest(pd.s, p_from))) / 60, 0)::numeric as mins
      from periods pd where pd.e > p_from and pd.s < p_to
  ), agg as (
    select c.machine_id,
           sum(c.mins) as total, sum(c.mins) filter (where c.st = 'running') as running,
           sum(c.mins) filter (where c.st = 'idle') as idle, sum(c.mins) filter (where c.st = 'planned') as planned,
           sum(c.mins) filter (where c.st = 'changeover') as changeover, sum(c.mins) filter (where c.st = 'breakdown') as breakdown,
           sum(c.mins) filter (where c.st = 'maintenance') as maintenance, sum(c.mins) filter (where c.st = 'stopped') as stopped
      from clipped c group by c.machine_id
  ), prod as (
    select e.machine_id, sum(e.gross_quantity) as gross, sum(e.accepted_quantity) as accepted, sum(e.rejected_quantity) as rejected,
           count(*) filter (where e.entry_type = 'production') as entries
      from public.production_entries e
     where e.entry_status = 'posted' and e.machine_id in (select id from ms)
       and coalesce(e.end_time, e.start_time, e.created_at) >= p_from and coalesce(e.end_time, e.start_time, e.created_at) < p_to
     group by e.machine_id
  ), bd as (
    select d.machine_id, count(*) as n from public.downtime_entries d
     where d.kind = 'breakdown' and d.started_at >= p_from and d.started_at < p_to group by d.machine_id
  )
  select ms.id, ms.machine_code, ms.machine_name, ms.department,
         round(coalesce(agg.total, 0), 1), round(coalesce(agg.running, 0), 1), round(coalesce(agg.idle, 0), 1), round(coalesce(agg.planned, 0), 1),
         round(coalesce(agg.changeover, 0), 1), round(coalesce(agg.breakdown, 0), 1), round(coalesce(agg.maintenance, 0), 1), round(coalesce(agg.stopped, 0), 1),
         round(coalesce(agg.breakdown, 0) + coalesce(agg.maintenance, 0), 1),
         case when coalesce(agg.total, 0) > 0 then round(coalesce(agg.running, 0) / agg.total * 100, 1) else 0 end,
         coalesce(prod.gross, 0), coalesce(prod.accepted, 0), coalesce(prod.rejected, 0), coalesce(prod.entries, 0), coalesce(bd.n, 0)
    from ms left join agg on agg.machine_id = ms.id left join prod on prod.machine_id = ms.id left join bd on bd.machine_id = ms.id
   order by ms.machine_code;
end;
$$;

create or replace function public.production_kpis()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r jsonb;
  today date := app_private.ist_today();
begin
  if not public.has_permission('production.view') then return null; end if;
  select jsonb_build_object(
    'machines_total',     (select count(*) from public.machines m where m.is_active and public.can_access_plant(m.plant_id)),
    'machines_running',   (select count(*) from public.machines m where m.is_active and public.can_access_plant(m.plant_id) and m.current_status = 'running'),
    'machines_idle',      (select count(*) from public.machines m where m.is_active and public.can_access_plant(m.plant_id) and m.current_status in ('idle', 'planned', 'stopped')),
    'machines_changeover',(select count(*) from public.machines m where m.is_active and public.can_access_plant(m.plant_id) and m.current_status = 'changeover'),
    'machines_breakdown', (select count(*) from public.machines m where m.is_active and public.can_access_plant(m.plant_id) and m.current_status = 'breakdown'),
    'machines_maintenance',(select count(*) from public.machines m where m.is_active and public.can_access_plant(m.plant_id) and m.current_status = 'maintenance'),
    'active_jobs',        (select count(*) from public.production_jobs j where public.can_access_plant(j.plant_id) and j.status in ('planned', 'partially_started', 'in_production')),
    'accepted_today',     (select coalesce(sum(e.accepted_quantity), 0) from public.production_entries e where public.can_access_plant(e.plant_id) and e.entry_status = 'posted' and e.entry_date = today),
    'gross_today',        (select coalesce(sum(e.gross_quantity), 0) from public.production_entries e where public.can_access_plant(e.plant_id) and e.entry_status = 'posted' and e.entry_date = today),
    'rejected_today',     (select coalesce(sum(e.rejected_quantity), 0) from public.production_entries e where public.can_access_plant(e.plant_id) and e.entry_status = 'posted' and e.entry_date = today),
    'total_wip',          (select coalesce(sum(w.quantity), 0) from public.wip_transactions w join public.production_jobs j on j.id = w.production_job_id
                            where public.can_access_plant(w.plant_id) and j.status not in ('cancelled')),
    'jobs_completed_today',(select count(*) from public.production_jobs j where public.can_access_plant(j.plant_id) and j.status = 'completed'
                            and (j.actual_completion_at at time zone 'Asia/Kolkata')::date = today),
    'delayed_jobs',       (select count(*) from public.production_jobs j
                            where public.can_access_plant(j.plant_id) and j.status not in ('completed', 'cancelled', 'draft')
                              and (j.expected_completion_at < now() or j.delivery_date < today
                                   or exists (select 1 from public.machine_assignments a join public.job_operations o on o.id = a.job_operation_id
                                               where o.production_job_id = j.id and a.assignment_status in ('scheduled', 'in_progress') and a.scheduled_end_at < now()))),
    'open_breakdowns',    (select count(*) from public.downtime_entries d where public.can_access_plant(d.plant_id) and d.ended_at is null),
    'pending_approvals',  (select count(*) from public.production_entries e where public.can_access_plant(e.plant_id) and e.entry_status = 'pending_approval'),
    'downtime_minutes_today', (select coalesce(round(sum(extract(epoch from (coalesce(d.ended_at, now()) - greatest(d.started_at, (today::timestamp at time zone 'Asia/Kolkata')))) / 60)::numeric, 0), 0)
                            from public.downtime_entries d where public.can_access_plant(d.plant_id)
                             and coalesce(d.ended_at, now()) > (today::timestamp at time zone 'Asia/Kolkata'))
  ) into r;
  return r;
end;
$$;

-- =============================================================================
-- RLS, privileges
-- =============================================================================
do $$
declare t text;
begin
  foreach t in array array['machine_status_logs', 'downtime_entries', 'production_entries', 'job_operation_transfers',
                           'wip_transactions', 'notifications', 'notification_reads']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  foreach t in array array['machine_status_logs', 'downtime_entries', 'production_entries', 'job_operation_transfers', 'wip_transactions']
  loop
    execute format('create policy %1$s_select on public.%1$I for select to authenticated
                    using ((select app_private.can_view_production()) and public.can_access_plant(plant_id))', t);
  end loop;
end $$;

create policy notifications_select on public.notifications for select to authenticated
  using (public.has_permission(audience_permission) and (plant_id is null or public.can_access_plant(plant_id)));
create policy notification_reads_select on public.notification_reads for select to authenticated
  using (user_id = (select auth.uid()));

do $$
declare v text;
begin
  foreach v in array array['v_machine_live', 'v_production_entries', 'v_downtime_entries', 'v_wip_balances', 'v_job_operation_transfers',
                           'v_machine_status_history', 'v_job_operations', 'v_entry_targets']
  loop
    execute format('revoke all on public.%I from anon', v);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end $$;

revoke execute on all functions in schema public from anon, public;
grant execute on function
  public.set_machine_status(uuid, public.machine_status, jsonb),
  public.resolve_downtime(uuid, text, public.machine_status, jsonb),
  public.record_downtime(jsonb),
  public.submit_production_entry(jsonb),
  public.approve_production_entry(uuid, boolean, text),
  public.adjust_production_entry(uuid, numeric, numeric, text, uuid),
  public.reverse_production_entry(uuid, text, uuid),
  public.transfer_wip(jsonb),
  public.complete_operation(uuid, text),
  public.mark_notifications_read(uuid[]),
  public.report_machine_utilisation(timestamptz, timestamptz),
  public.production_kpis()
to authenticated;
revoke execute on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.can_view_planning(), app_private.can_view_production(), app_private.ist_today(),
  app_private.op_tracks_input(public.job_operations)
to authenticated;

-- =============================================================================
-- Initial status history so utilisation reports have a starting point
-- =============================================================================
insert into public.machine_status_logs (plant_id, machine_id, from_status, to_status, reason, changed_by_name, changed_at)
select m.plant_id, m.id, null, m.current_status, 'Status history started', 'system', m.status_changed_at
  from public.machines m
 where not exists (select 1 from public.machine_status_logs l where l.machine_id = m.id);

-- New machines start their history when created
create or replace function app_private.machines_initial_log()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.machine_status_logs (plant_id, machine_id, from_status, to_status, reason, changed_by, changed_by_name)
  values (new.plant_id, new.id, null, new.current_status, 'Machine created', auth.uid(), coalesce(app_private.current_username(), 'system'));
  return null;
end;
$$;
create trigger machines_initial_log after insert on public.machines
  for each row execute function app_private.machines_initial_log();

-- =============================================================================
-- Audit trail for the new business tables
-- =============================================================================
do $$
declare t text;
begin
  foreach t in array array['production_entries', 'downtime_entries', 'job_operation_transfers']
  loop
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$I
                    for each row execute function app_private.log_change()', t);
  end loop;
end $$;

-- =============================================================================
-- Realtime
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.machine_status_logs, public.downtime_entries, public.production_entries,
      public.job_operation_transfers, public.wip_transactions, public.notifications;
  end if;
end $$;
