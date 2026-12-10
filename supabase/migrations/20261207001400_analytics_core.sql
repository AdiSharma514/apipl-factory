-- =============================================================================
-- APIPL — Phase 5, part 2: Management analytics (production, machines / OEE,
-- downtime, quality, WIP & bottlenecks, customers & orders, dispatch).
--
-- Principles
--  * Every figure is calculated from the operational records (production
--    entries, machine status history, downtime, WIP ledger, FG ledger,
--    dispatch records). Nothing here stores a production / WIP / stock /
--    dispatch / downtime number of its own.
--  * Production days follow the shift calendar: a night shift that runs past
--    midnight belongs to the day it started (same rule as production entries).
--    The production day starts at the end of the overnight shift (00:00 when
--    there is no overnight shift).
--  * Planned production time = shift time − planned breaks − scheduled
--    maintenance − time with no work (configurable). Operating time = time in
--    the "running" status. OEE is only returned when availability, performance
--    (needs an ideal cycle time) and quality can all be calculated.
--  * Reversals and adjustments are separate posted entries with negative
--    quantities on the original entry date, so sums are always net.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Permissions & roles
-- -----------------------------------------------------------------------------
insert into public.permissions (code, module, description, sort_order) values
  ('analytics.control_tower', 'Management Analytics', 'Management Control Tower (consolidated owner dashboard)', 300),
  ('analytics.production',    'Management Analytics', 'Production, machine efficiency (OEE), downtime, quality, WIP and bottleneck analytics', 301),
  ('analytics.orders',        'Management Analytics', 'Customer, order fulfilment and job delay analytics', 302),
  ('analytics.dispatch',      'Management Analytics', 'FG inventory, dispatch and vehicle loading analytics', 303),
  ('analytics.materials',     'Management Analytics', 'Raw material stock and consumption analytics', 304),
  ('analytics.configure',     'Management Analytics', 'Machine targets, ideal cycle times and planned breaks', 305),
  ('materials.view',          'Raw Materials',        'View raw material stock and movements', 310),
  ('materials.manage',        'Raw Materials',        'Receive, issue, return and record material usage', 311),
  ('materials.approve',       'Raw Materials',        'Approve raw material stock adjustments', 312),
  ('costing.view',            'Costing',              'View confidential manufacturing costs', 320),
  ('costing.manage',          'Costing',              'Cost heads, rates, formulas and expenses; calculate job costs', 321),
  ('costing.approve',         'Costing',              'Approve expenses and costing adjustments; finalise actual job costs', 322),
  ('alerts.view',             'Management Alerts',    'View management alerts', 330),
  ('alerts.manage',           'Management Alerts',    'Acknowledge, assign and resolve alerts; alert thresholds', 331),
  ('dashboard.configure',     'Dashboard',            'Customise own dashboard widgets and default period', 340)
on conflict (code) do nothing;

insert into public.roles (code, name, description, is_system, rank) values
  ('production_manager', 'Production Manager', 'Production, machine efficiency, downtime, quality, WIP and bottleneck analytics', true, 25),
  ('planning_manager',   'Planning Manager',   'Orders, planning, job delays, order fulfilment and machine utilisation', true, 26),
  ('dispatch_manager',   'Dispatch Manager',   'FG inventory, dispatch, vehicle loading and customer delivery analytics', true, 27)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from (values
  -- Manager / Admin: all analytics, materials and alerts; costing stays with the owner unless granted
  ('manager', 'analytics.control_tower'), ('manager', 'analytics.production'), ('manager', 'analytics.orders'), ('manager', 'analytics.dispatch'),
  ('manager', 'analytics.materials'), ('manager', 'analytics.configure'), ('manager', 'materials.view'), ('manager', 'materials.manage'),
  ('manager', 'materials.approve'), ('manager', 'alerts.view'), ('manager', 'alerts.manage'), ('manager', 'dashboard.configure'),
  -- Production manager
  ('production_manager', 'dashboard.view'), ('production_manager', 'analytics.production'), ('production_manager', 'analytics.configure'),
  ('production_manager', 'alerts.view'), ('production_manager', 'alerts.manage'), ('production_manager', 'dashboard.configure'),
  ('production_manager', 'reports.view'), ('production_manager', 'production.view'), ('production_manager', 'production.entry'),
  ('production_manager', 'production.approve'), ('production_manager', 'wip.view'), ('production_manager', 'wip.manage'),
  ('production_manager', 'planning.view'), ('production_manager', 'orders.view'), ('production_manager', 'machines.view'),
  ('production_manager', 'processes.view'), ('production_manager', 'operators.view'), ('production_manager', 'shifts.view'),
  ('production_manager', 'units.view'), ('production_manager', 'products.view'), ('production_manager', 'customers.view'),
  ('production_manager', 'fg.view'), ('production_manager', 'materials.view'),
  -- Planning manager
  ('planning_manager', 'dashboard.view'), ('planning_manager', 'analytics.orders'), ('planning_manager', 'analytics.production'),
  ('planning_manager', 'alerts.view'), ('planning_manager', 'dashboard.configure'), ('planning_manager', 'reports.view'),
  ('planning_manager', 'orders.view'), ('planning_manager', 'orders.manage'), ('planning_manager', 'orders.approve'),
  ('planning_manager', 'planning.view'), ('planning_manager', 'planning.manage'), ('planning_manager', 'planning.approve'),
  ('planning_manager', 'machine_allocation.manage'), ('planning_manager', 'production.view'), ('planning_manager', 'wip.view'),
  ('planning_manager', 'customers.view'), ('planning_manager', 'customers.manage'), ('planning_manager', 'products.view'),
  ('planning_manager', 'products.manage'), ('planning_manager', 'machines.view'), ('planning_manager', 'processes.view'),
  ('planning_manager', 'operators.view'), ('planning_manager', 'shifts.view'), ('planning_manager', 'units.view'), ('planning_manager', 'fg.view'),
  -- Dispatch manager
  ('dispatch_manager', 'dashboard.view'), ('dispatch_manager', 'analytics.dispatch'), ('dispatch_manager', 'alerts.view'),
  ('dispatch_manager', 'alerts.manage'), ('dispatch_manager', 'dashboard.configure'), ('dispatch_manager', 'reports.view'),
  ('dispatch_manager', 'dispatch.view'), ('dispatch_manager', 'dispatch.entry'), ('dispatch_manager', 'dispatch.approve'),
  ('dispatch_manager', 'fg.view'), ('dispatch_manager', 'fg.manage'), ('dispatch_manager', 'transport.view'), ('dispatch_manager', 'transport.manage'),
  ('dispatch_manager', 'customers.view'), ('dispatch_manager', 'products.view'), ('dispatch_manager', 'orders.view'),
  ('dispatch_manager', 'units.view'), ('dispatch_manager', 'shifts.view'),
  -- Store keeper: raw materials and stock reports
  ('store_keeper', 'materials.view'), ('store_keeper', 'materials.manage'), ('store_keeper', 'analytics.materials'), ('store_keeper', 'reports.view')
) as m(role_code, perm_code)
join public.roles r on r.code = m.role_code
join public.permissions p on p.code = m.perm_code
on conflict do nothing;

insert into public.application_settings (plant_id, key, value, description) values
  (null, 'analytics.availability_exclude_idle', '1', 'Availability: 1 = time with no job on the machine (Idle) is not planned production time; 0 = counted as lost time'),
  (null, 'analytics.target_availability_pct', '85', 'Default machine availability target % (machines without their own target)'),
  (null, 'analytics.target_performance_pct', '85', 'Default machine performance target %'),
  (null, 'analytics.target_quality_pct', '98', 'Default quality target %'),
  (null, 'analytics.target_oee_pct', '65', 'Default OEE target %'),
  (null, 'analytics.bottleneck_wip_factor', '1.5', 'A process is "High WIP" when its WIP is this many times the average WIP of processes holding WIP'),
  (null, 'analytics.repeat_breakdown_count', '3', 'Machines with at least this many breakdowns in the period are listed as repeated breakdowns')
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create or replace function app_private.require_any(codes text[])
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (select 1 from unnest(codes) c where public.has_permission(c)) then
    raise exception 'You do not have permission to view this (%).', array_to_string(codes, ' or ') using errcode = '42501';
  end if;
end;
$$;

create or replace function app_private.my_plant()
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(public.current_plant_id(), (select id from public.plants where is_active order by created_at limit 1));
$$;

-- Production day start: end of the overnight shift (its after-midnight part belongs to the previous day)
create or replace function app_private.day_start_time(p_plant uuid)
returns time language sql stable security definer set search_path = '' as $$
  select coalesce((select max(s.end_time) from public.shifts s where s.plant_id = p_plant and s.is_active and s.start_time > s.end_time), time '00:00');
$$;

-- Bounds of production days p_from..p_to
create or replace function app_private.period_bounds(p_plant uuid, p_from date, p_to date)
returns tstzrange language sql stable security definer set search_path = '' as $$
  select tstzrange(((p_from + app_private.day_start_time(p_plant)) at time zone 'Asia/Kolkata'),
                   (((p_to + 1) + app_private.day_start_time(p_plant)) at time zone 'Asia/Kolkata'), '[)');
$$;

-- Whole production days, or only the chosen shift on each day
create or replace function app_private.day_windows(p_plant uuid, p_from date, p_to date, p_shift uuid default null)
returns tstzmultirange language sql stable security definer set search_path = '' as $$
  with days as (select d::date as d from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d),
       t0 as (select app_private.day_start_time(p_plant) as t)
  select coalesce(range_agg(x.r), '{}'::tstzmultirange) from (
    select tstzrange(((dd.d + t0.t) at time zone 'Asia/Kolkata'), (((dd.d + 1) + t0.t) at time zone 'Asia/Kolkata'), '[)') as r
      from days dd, t0 where p_shift is null
    union all
    select tstzrange(((dd.d + s.start_time) at time zone 'Asia/Kolkata'),
                     (((dd.d + case when s.end_time > s.start_time then 0 else 1 end) + s.end_time) at time zone 'Asia/Kolkata'), '[)')
      from days dd join public.shifts s on s.id = p_shift
  ) x;
$$;

-- -----------------------------------------------------------------------------
-- Planned breaks (per shift, or for every shift)
-- -----------------------------------------------------------------------------
create table public.planned_breaks (
  id          uuid primary key default gen_random_uuid(),
  plant_id    uuid not null default public.current_plant_id() references public.plants (id) on delete restrict,
  shift_id    uuid references public.shifts (id) on delete restrict,
  break_name  text not null check (length(trim(break_name)) between 2 and 60),
  start_time  time not null,
  end_time    time not null,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid references public.profiles (id) on delete set null,
  updated_by  uuid references public.profiles (id) on delete set null,
  check (start_time <> end_time)
);
create index planned_breaks_plant_idx on public.planned_breaks (plant_id) where is_active;

create or replace function app_private.break_windows(p_plant uuid, p_from date, p_to date, p_shift uuid default null)
returns tstzmultirange language sql stable security definer set search_path = '' as $$
  with days as (select d::date as d from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d),
       t0 as (select app_private.day_start_time(p_plant) as t),
       b as (
         select pb.start_time, pb.end_time,
                coalesce(s.start_time, (select t from t0)) as anchor
           from public.planned_breaks pb
           left join public.shifts s on s.id = pb.shift_id
          where pb.plant_id = p_plant and pb.is_active
            and (pb.shift_id is null or p_shift is null or pb.shift_id = p_shift))
  select coalesce(range_agg(tstzrange(st, st + dur, '[)')), '{}'::tstzmultirange) from (
    select ((dd.d + case when b.start_time < b.anchor then 1 else 0 end) + b.start_time) at time zone 'Asia/Kolkata' as st,
           case when b.end_time > b.start_time then b.end_time - b.start_time else (b.end_time - b.start_time) + interval '24 hours' end as dur
      from days dd cross join b
  ) x;
$$;

-- Production time to analyse: shift windows − planned breaks, up to now
create or replace function app_private.work_windows(p_plant uuid, p_from date, p_to date, p_shift uuid default null)
returns tstzmultirange language sql stable security definer set search_path = '' as $$
  select (app_private.day_windows(p_plant, p_from, p_to, p_shift) - app_private.break_windows(p_plant, p_from, p_to, p_shift))
         * tstzmultirange(tstzrange(null, now(), '[)'));
$$;

create or replace function app_private.mr_minutes(m tstzmultirange)
returns numeric language sql immutable as $$
  select coalesce(sum(extract(epoch from (upper(r) - lower(r))) / 60), 0)::numeric from unnest(m) r;
$$;

-- -----------------------------------------------------------------------------
-- Machine targets & ideal cycle times (history kept: new rows, never edited)
-- -----------------------------------------------------------------------------
create table public.machine_performance_targets (
  id                       uuid primary key default gen_random_uuid(),
  plant_id                 uuid not null references public.plants (id) on delete restrict,
  machine_id               uuid not null references public.machines (id) on delete restrict,
  effective_from           date not null,
  target_availability_pct  numeric(5, 2) check (target_availability_pct between 0 and 100),
  target_performance_pct   numeric(5, 2) check (target_performance_pct between 0 and 200),
  target_quality_pct       numeric(5, 2) check (target_quality_pct between 0 and 100),
  target_oee_pct           numeric(5, 2) check (target_oee_pct between 0 and 100),
  target_rate_per_hour     numeric(12, 2) check (target_rate_per_hour > 0),
  remarks                  text,
  created_at               timestamptz not null default now(),
  created_by               uuid references public.profiles (id) on delete set null,
  created_by_name          text
);
create unique index machine_performance_targets_key on public.machine_performance_targets (machine_id, effective_from);

create table public.machine_ideal_cycle_times (
  id                   uuid primary key default gen_random_uuid(),
  plant_id             uuid not null references public.plants (id) on delete restrict,
  machine_id           uuid not null references public.machines (id) on delete restrict,
  effective_from       date not null,
  ideal_rate_per_hour  numeric(12, 2) not null check (ideal_rate_per_hour > 0),   -- pieces per running hour at rated speed
  ideal_cycle_seconds  numeric(12, 4) generated always as (round(3600 / ideal_rate_per_hour, 4)) stored,
  basis                text,           -- how the figure was obtained (maker's rating, time study …)
  created_at           timestamptz not null default now(),
  created_by           uuid references public.profiles (id) on delete set null,
  created_by_name      text
);
create unique index machine_ideal_cycle_times_key on public.machine_ideal_cycle_times (machine_id, effective_from);

create or replace function app_private.history_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'History rows cannot be changed or deleted. Add a new row with a new effective date.' using errcode = '42501';
end;
$$;
create trigger machine_performance_targets_immutable before update or delete on public.machine_performance_targets
  for each row execute function app_private.history_immutable();
create trigger machine_ideal_cycle_times_immutable before update or delete on public.machine_ideal_cycle_times
  for each row execute function app_private.history_immutable();

create or replace function public.save_machine_target(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  m public.machines%rowtype;
  v_from date := coalesce(nullif(p->>'effective_from', '')::date, app_private.ist_today());
  new_id uuid;
begin
  perform app_private.require_permission('analytics.configure');
  select * into m from public.machines where id = nullif(p->>'machine_id', '')::uuid;
  if not found or not public.can_access_plant(m.plant_id) then raise exception 'Machine not found.'; end if;
  if exists (select 1 from public.machine_performance_targets where machine_id = m.id and effective_from = v_from) then
    raise exception 'Targets for % from % already exist. Use a later effective date.', m.machine_code, to_char(v_from, 'DD-Mon-YYYY');
  end if;
  insert into public.machine_performance_targets (plant_id, machine_id, effective_from, target_availability_pct, target_performance_pct,
      target_quality_pct, target_oee_pct, target_rate_per_hour, remarks, created_by, created_by_name)
  values (m.plant_id, m.id, v_from, nullif(p->>'target_availability_pct', '')::numeric, nullif(p->>'target_performance_pct', '')::numeric,
      nullif(p->>'target_quality_pct', '')::numeric, nullif(p->>'target_oee_pct', '')::numeric, nullif(p->>'target_rate_per_hour', '')::numeric,
      nullif(trim(p->>'remarks'), ''), auth.uid(), app_private.current_username())
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.save_ideal_cycle_time(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  m public.machines%rowtype;
  v_from date := coalesce(nullif(p->>'effective_from', '')::date, app_private.ist_today());
  v_rate numeric := nullif(p->>'ideal_rate_per_hour', '')::numeric;
  new_id uuid;
begin
  perform app_private.require_permission('analytics.configure');
  select * into m from public.machines where id = nullif(p->>'machine_id', '')::uuid;
  if not found or not public.can_access_plant(m.plant_id) then raise exception 'Machine not found.'; end if;
  if v_rate is null or v_rate <= 0 then raise exception 'Enter the ideal output per running hour (pieces/hour).'; end if;
  if nullif(trim(p->>'basis'), '') is null then raise exception 'Say where the ideal rate comes from (maker''s rated speed, time study …).'; end if;
  if exists (select 1 from public.machine_ideal_cycle_times where machine_id = m.id and effective_from = v_from) then
    raise exception 'An ideal cycle time for % from % already exists. Use a later effective date.', m.machine_code, to_char(v_from, 'DD-Mon-YYYY');
  end if;
  insert into public.machine_ideal_cycle_times (plant_id, machine_id, effective_from, ideal_rate_per_hour, basis, created_by, created_by_name)
  values (m.plant_id, m.id, v_from, v_rate, trim(p->>'basis'), auth.uid(), app_private.current_username())
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.save_planned_break(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_id;
  v_shift uuid := nullif(p->>'shift_id', '')::uuid;
begin
  perform app_private.require_permission('analytics.configure');
  if v_shift is not null and not exists (select 1 from public.shifts where id = v_shift and public.can_access_plant(plant_id)) then
    raise exception 'Shift not found.';
  end if;
  if nullif(p->>'start_time', '') is null or nullif(p->>'end_time', '') is null then raise exception 'Enter the break start and end time.'; end if;
  if v_id is null then
    insert into public.planned_breaks (plant_id, shift_id, break_name, start_time, end_time, is_active)
    values (app_private.my_plant(), v_shift, trim(p->>'break_name'), (p->>'start_time')::time, (p->>'end_time')::time, coalesce((p->>'is_active')::boolean, true))
    returning id into v_id;
  else
    update public.planned_breaks set shift_id = v_shift, break_name = trim(p->>'break_name'), start_time = (p->>'start_time')::time,
           end_time = (p->>'end_time')::time, is_active = coalesce((p->>'is_active')::boolean, is_active)
     where id = v_id and public.can_access_plant(plant_id);
    if not found then raise exception 'Break not found.'; end if;
  end if;
  return v_id;
end;
$$;

create trigger planned_breaks_set_metadata before insert or update on public.planned_breaks
  for each row execute function app_private.set_row_metadata();

-- Loaded weight from the weighbridge (vehicle utilisation needs a real weight)
alter table public.loading_sessions
  add column if not exists loaded_weight_kg     numeric(12, 2) check (loaded_weight_kg is null or loaded_weight_kg > 0),
  add column if not exists weighbridge_ref      text,
  add column if not exists weight_recorded_by   uuid references public.profiles (id) on delete set null,
  add column if not exists weight_recorded_at   timestamptz;

create or replace function public.record_loaded_weight(p_session_id uuid, p_weight_kg numeric, p_reference text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.loading_sessions%rowtype;
begin
  perform app_private.require_permission('dispatch.entry');
  select * into s from public.loading_sessions where id = p_session_id for update;
  if not found or not public.can_access_plant(s.plant_id) then raise exception 'Loading session not found.'; end if;
  if s.status = 'cancelled' then raise exception 'Loading % is cancelled.', s.loading_number; end if;
  if p_weight_kg is null or p_weight_kg <= 0 then raise exception 'Enter the net loaded weight in kg.'; end if;
  perform app_private.begin_command();
  update public.loading_sessions set loaded_weight_kg = p_weight_kg, weighbridge_ref = nullif(trim(p_reference), ''),
         weight_recorded_by = auth.uid(), weight_recorded_at = now()
   where id = s.id;
end;
$$;

-- vehicle capacity in kg when the unit is a weight unit; null otherwise (never compared with box counts)
create or replace function app_private.capacity_kg(p_capacity numeric, p_unit text)
returns numeric language sql immutable as $$
  select case
    when p_capacity is null then null
    when lower(trim(coalesce(p_unit, ''))) in ('kg', 'kgs', 'kilogram', 'kilograms') then p_capacity
    when lower(trim(coalesce(p_unit, ''))) in ('t', 'mt', 'ton', 'tons', 'tonne', 'tonnes', 'metric tonne', 'metric tonnes') then p_capacity * 1000
    when lower(trim(coalesce(p_unit, ''))) in ('quintal', 'quintals', 'qtl') then p_capacity * 100
    else null end;
$$;

-- =============================================================================
-- Analytics functions. Filters (jsonb, all optional):
--   machine_id, process_id, shift_id, customer_id, product_id, job_id,
--   vehicle_id, transporter_id
-- =============================================================================

-- Production facts grouped by day × machine × process × shift × job (posted entries, by shift date)
create or replace function public.analytics_production_facts(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (
  entry_date date, machine_id uuid, machine_code text, machine_name text, process_id uuid, process_code text, process_name text,
  shift_id uuid, shift_code text, customer_id uuid, customer_code text, customer_name text,
  product_id uuid, product_code text, product_name text, production_job_id uuid, job_number text, is_final_operation boolean,
  entries bigint, gross numeric, accepted numeric, rejected numeric, rework numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
begin
  perform app_private.require_any(array['analytics.production', 'analytics.orders', 'analytics.control_tower']);
  if p_to < p_from then raise exception 'The end date must be on or after the start date.'; end if;
  return query
  select e.entry_date, e.machine_id, m.machine_code, m.machine_name, o.process_id, pr.process_code, pr.process_name,
         e.shift_id, s.shift_code, j.customer_id, c.customer_code, c.customer_name,
         j.product_id, coalesce(p.product_code, 'CUSTOM SHEET'), coalesce(p.product_name, j.specification->>'description'),
         j.id, j.job_number, (o.id = app_private.final_operation(j.id)),
         count(*) filter (where e.entry_type = 'production'),
         sum(e.gross_quantity), sum(e.accepted_quantity), sum(e.rejected_quantity), sum(e.rework_quantity)
    from public.production_entries e
    join public.job_operations o on o.id = e.job_operation_id
    join public.processes pr on pr.id = o.process_id
    join public.machines m on m.id = e.machine_id
    join public.production_jobs j on j.id = e.production_job_id
    join public.customers c on c.id = j.customer_id
    left join public.products p on p.id = j.product_id
    left join public.shifts s on s.id = e.shift_id
   where e.entry_status = 'posted' and e.entry_date between p_from and p_to and public.can_access_plant(e.plant_id)
     and (f->>'machine_id' is null or e.machine_id = (f->>'machine_id')::uuid)
     and (f->>'process_id' is null or o.process_id = (f->>'process_id')::uuid)
     and (f->>'shift_id' is null or e.shift_id = (f->>'shift_id')::uuid)
     and (f->>'customer_id' is null or j.customer_id = (f->>'customer_id')::uuid)
     and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)
     and (f->>'job_id' is null or j.id = (f->>'job_id')::uuid)
   group by e.entry_date, e.machine_id, m.machine_code, m.machine_name, o.process_id, pr.process_code, pr.process_name,
            e.shift_id, s.shift_code, j.customer_id, c.customer_code, c.customer_name, j.product_id, p.product_code, p.product_name,
            j.specification->>'description', j.id, j.job_number, o.id;
end;
$$;

-- Planned quantity per production day: each machine schedule's quantity spread over its scheduled time
create or replace function public.analytics_planned_by_day(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (day date, machine_id uuid, production_job_id uuid, planned numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  pl uuid := app_private.my_plant();
  v_shift uuid := nullif(f->>'shift_id', '')::uuid;
begin
  perform app_private.require_any(array['analytics.production', 'analytics.orders', 'analytics.control_tower']);
  return query
  with days as (
    select d::date as day, app_private.day_windows(pl, d::date, d::date, v_shift) as w
      from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
  ), asg as (
    select a.machine_id, o.production_job_id, coalesce(o.planned_quantity, j.planned_quantity) as qty,
           tstzrange(a.scheduled_start_at, a.scheduled_end_at, '[)') as r
      from public.machine_assignments a
      join public.job_operations o on o.id = a.job_operation_id
      join public.production_jobs j on j.id = o.production_job_id
     where a.assignment_status in ('scheduled', 'in_progress', 'completed')
       and o.status not in ('cancelled', 'skipped') and j.status not in ('cancelled', 'draft')
       and public.can_access_plant(a.plant_id)
       and a.scheduled_end_at > (lower(app_private.period_bounds(pl, p_from, p_to)) - interval '1 day')
       and a.scheduled_start_at < (upper(app_private.period_bounds(pl, p_from, p_to)) + interval '1 day')
       and (f->>'machine_id' is null or a.machine_id = (f->>'machine_id')::uuid)
       and (f->>'process_id' is null or o.process_id = (f->>'process_id')::uuid)
       and (f->>'customer_id' is null or j.customer_id = (f->>'customer_id')::uuid)
       and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)
       and (f->>'job_id' is null or j.id = (f->>'job_id')::uuid)
  )
  select dd.day, asg.machine_id, asg.production_job_id,
         round(sum(asg.qty * app_private.mr_minutes(tstzmultirange(asg.r) * dd.w)
                   / nullif(extract(epoch from (upper(asg.r) - lower(asg.r))) / 60, 0)), 3)
    from days dd join asg on tstzmultirange(asg.r) && dd.w
   group by dd.day, asg.machine_id, asg.production_job_id;
end;
$$;

-- Daily / weekly / monthly production summary
create or replace function public.analytics_production_summary(p_from date, p_to date, p_filters jsonb default '{}'::jsonb, p_grain text default 'day')
returns table (period_start date, period_end date, planned numeric, gross numeric, accepted numeric, rejected numeric, rework numeric,
               finished_output numeric, entries bigint, achievement_pct numeric, rejection_pct numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_grain not in ('day', 'week', 'month') then raise exception 'Grain must be day, week or month.'; end if;
  return query
  with fa as (select * from public.analytics_production_facts(p_from, p_to, p_filters)),
       pl as (select * from public.analytics_planned_by_day(p_from, p_to, p_filters)),
       days as (select d::date as day from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d),
       per_day as (
         select dd.day,
                coalesce((select sum(x.planned) from pl x where x.day = dd.day), 0) as planned,
                coalesce((select sum(x.gross) from fa x where x.entry_date = dd.day), 0) as gross,
                coalesce((select sum(x.accepted) from fa x where x.entry_date = dd.day), 0) as accepted,
                coalesce((select sum(x.rejected) from fa x where x.entry_date = dd.day), 0) as rejected,
                coalesce((select sum(x.rework) from fa x where x.entry_date = dd.day), 0) as rework,
                coalesce((select sum(x.accepted) from fa x where x.entry_date = dd.day and x.is_final_operation), 0) as finished,
                coalesce((select sum(x.entries) from fa x where x.entry_date = dd.day), 0)::bigint as n
           from days dd),
       g as (
         select greatest(date_trunc(p_grain, pd.day::timestamp)::date, p_from) as ps,
                least((date_trunc(p_grain, pd.day::timestamp) + ('1 ' || p_grain)::interval - interval '1 day')::date, p_to) as pe,
                sum(pd.planned) as planned, sum(pd.gross) as gross, sum(pd.accepted) as accepted, sum(pd.rejected) as rejected,
                sum(pd.rework) as rework, sum(pd.finished) as finished, sum(pd.n)::bigint as n
           from per_day pd group by 1, 2)
  select g.ps, g.pe, round(g.planned, 0), g.gross, g.accepted, g.rejected, g.rework, g.finished, g.n,
         case when g.planned > 0 then round(g.accepted / g.planned * 100, 1) end,
         case when g.gross > 0 then round(g.rejected / g.gross * 100, 2) end
    from g order by g.ps;
end;
$$;

-- Machine availability, performance, quality and OEE
create or replace function public.analytics_machine_performance(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (
  machine_id uuid, machine_code text, machine_name text, process_id uuid, process_name text, machine_type text,
  window_minutes numeric, planned_minutes numeric, operating_minutes numeric, no_work_minutes numeric, waiting_minutes numeric,
  changeover_minutes numeric, stopped_minutes numeric, breakdown_minutes numeric, maintenance_minutes numeric,
  breakdown_count bigint, downtime_minutes numeric,
  planned_quantity numeric, gross numeric, accepted numeric, rejected numeric, rework numeric, active_jobs bigint,
  availability_pct numeric, quality_pct numeric, ideal_rate_per_hour numeric, ideal_cycle_seconds numeric, performance_pct numeric, oee_pct numeric,
  oee_note text, rate_per_hour numeric, target_rate_per_hour numeric, rate_vs_target_pct numeric,
  target_availability_pct numeric, target_performance_pct numeric, target_quality_pct numeric, target_oee_pct numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  pl uuid := app_private.my_plant();
  v_shift uuid := nullif(f->>'shift_id', '')::uuid;
  w tstzmultirange;
  ext tstzrange;
  excl_idle boolean := app_private.setting_num('analytics.availability_exclude_idle', 1) = 1;
  job_filtered boolean := f->>'customer_id' is not null or f->>'product_id' is not null or f->>'job_id' is not null;
begin
  perform app_private.require_any(array['analytics.production', 'analytics.control_tower']);
  w := app_private.work_windows(pl, p_from, p_to, v_shift);
  ext := tstzrange(lower(w), upper(w), '[)');
  return query
  with ms as (
    select m.* from public.machines m
     where m.is_active and public.can_access_plant(m.plant_id)
       and (f->>'machine_id' is null or m.id = (f->>'machine_id')::uuid)
       and (f->>'process_id' is null or m.process_id = (f->>'process_id')::uuid)
  ), periods as (
    select l.machine_id, l.to_status::text as st,
           tstzrange(l.changed_at, coalesce(lead(l.changed_at) over (partition by l.machine_id order by l.changed_at, l.id), now()), '[)') as r
      from public.machine_status_logs l
     where l.machine_id in (select id from ms) and l.changed_at < coalesce(upper(ext), now())
  ), st as (
    select pd.machine_id,
           sum(app_private.mr_minutes(tstzmultirange(pd.r) * w)) as total,
           sum(app_private.mr_minutes(tstzmultirange(pd.r) * w)) filter (where pd.st = 'running') as running,
           sum(app_private.mr_minutes(tstzmultirange(pd.r) * w)) filter (where pd.st = 'idle') as idle,
           sum(app_private.mr_minutes(tstzmultirange(pd.r) * w)) filter (where pd.st = 'planned') as waiting,
           sum(app_private.mr_minutes(tstzmultirange(pd.r) * w)) filter (where pd.st = 'changeover') as changeover,
           sum(app_private.mr_minutes(tstzmultirange(pd.r) * w)) filter (where pd.st = 'stopped') as stopped,
           sum(app_private.mr_minutes(tstzmultirange(pd.r) * w)) filter (where pd.st = 'breakdown') as breakdown,
           sum(app_private.mr_minutes(tstzmultirange(pd.r) * w)) filter (where pd.st = 'maintenance') as maintenance
      from periods pd where ext is not null and pd.r && ext group by pd.machine_id
  ), prod as (
    select x.machine_id, sum(x.gross) as gross, sum(x.accepted) as accepted, sum(x.rejected) as rejected, sum(x.rework) as rework,
           count(distinct x.production_job_id) filter (where x.entries > 0) as jobs
      from public.analytics_production_facts(p_from, p_to, f) x group by x.machine_id
  ), plan as (
    select x.machine_id, sum(x.planned) as planned from public.analytics_planned_by_day(p_from, p_to, f) x group by x.machine_id
  ), bd as (
    select d.machine_id, count(*) filter (where d.kind = 'breakdown') as n,
           sum(app_private.mr_minutes(tstzmultirange(tstzrange(d.started_at, coalesce(d.ended_at, now()), '[)')) * w))
             filter (where d.kind <> 'maintenance') as mins
      from public.downtime_entries d
     where d.machine_id in (select id from ms) and ext is not null
       and tstzrange(d.started_at, coalesce(d.ended_at, now()), '[)') && ext
       and (v_shift is null or d.shift_id = v_shift or tstzmultirange(tstzrange(d.started_at, coalesce(d.ended_at, now()), '[)')) && w)
     group by d.machine_id
  ), ideal as (
    select distinct on (c.machine_id) c.machine_id, c.ideal_rate_per_hour, c.ideal_cycle_seconds
      from public.machine_ideal_cycle_times c where c.effective_from <= p_to order by c.machine_id, c.effective_from desc
  ), tgt as (
    select distinct on (t.machine_id) t.* from public.machine_performance_targets t where t.effective_from <= p_to order by t.machine_id, t.effective_from desc
  ), calc as (
    select ms.id, ms.machine_code, ms.machine_name, ms.process_id, pr.process_name, ms.machine_type, ms.capacity, ms.capacity_basis,
           round(coalesce(st.total, 0), 1) as total, round(coalesce(st.running, 0), 1) as running, round(coalesce(st.idle, 0), 1) as idle,
           round(coalesce(st.waiting, 0), 1) as waiting, round(coalesce(st.changeover, 0), 1) as changeover,
           round(coalesce(st.stopped, 0), 1) as stopped, round(coalesce(st.breakdown, 0), 1) as breakdown,
           round(coalesce(st.maintenance, 0), 1) as maintenance,
           round(coalesce(st.total, 0) - coalesce(st.maintenance, 0) - case when excl_idle then coalesce(st.idle, 0) else 0 end, 1) as planned_t,
           coalesce(bd.n, 0) as bd_n, round(coalesce(bd.mins, 0), 1) as bd_mins,
           coalesce(plan.planned, 0) as planned_q, coalesce(prod.gross, 0) as gross, coalesce(prod.accepted, 0) as accepted,
           coalesce(prod.rejected, 0) as rejected, coalesce(prod.rework, 0) as rework, coalesce(prod.jobs, 0) as jobs,
           ideal.ideal_rate_per_hour as ideal_rate, ideal.ideal_cycle_seconds as ideal_cycle,
           tgt.target_rate_per_hour as tgt_rate, tgt.target_availability_pct as t_a, tgt.target_performance_pct as t_p,
           tgt.target_quality_pct as t_q, tgt.target_oee_pct as t_oee
      from ms
      left join public.processes pr on pr.id = ms.process_id
      left join st on st.machine_id = ms.id left join prod on prod.machine_id = ms.id left join plan on plan.machine_id = ms.id
      left join bd on bd.machine_id = ms.id left join ideal on ideal.machine_id = ms.id left join tgt on tgt.machine_id = ms.id
  ), kpi as (
    select c.*,
           case when c.planned_t > 0 then round(c.running / c.planned_t * 100, 1) end as a,
           case when c.gross > 0 then round(c.accepted / c.gross * 100, 1) end as q,
           case when c.ideal_rate is not null and c.running > 0 and not job_filtered
                then round(c.gross / (c.ideal_rate * c.running / 60) * 100, 1) end as p
      from calc c
  )
  select k.id, k.machine_code, k.machine_name, k.process_id, k.process_name, k.machine_type,
         k.total, k.planned_t, k.running, case when excl_idle then k.idle else 0 end, k.waiting + case when excl_idle then 0 else k.idle end,
         k.changeover, k.stopped, k.breakdown, k.maintenance, k.bd_n, k.bd_mins,
         round(k.planned_q, 0), k.gross, k.accepted, k.rejected, k.rework, k.jobs,
         k.a, k.q, k.ideal_rate, k.ideal_cycle, k.p,
         case when k.a is not null and k.p is not null and k.q is not null then round(k.a * k.p * k.q / 10000, 1) end,
         case
           when k.a is not null and k.p is not null and k.q is not null then null
           when job_filtered then 'Insufficient data: OEE is for the whole machine — remove the customer, product and job filters'
           when k.planned_t <= 0 then 'Insufficient data: no machine status history in planned production time'
           when k.ideal_rate is null then 'Insufficient data: no ideal cycle time configured for this machine'
           when k.running <= 0 then 'Insufficient data: no running time in the period'
           when k.gross <= 0 then 'Insufficient data: no production recorded in the period'
           else 'Insufficient data' end,
         case when k.running > 0 then round(k.gross / (k.running / 60), 1) end,
         coalesce(k.tgt_rate, case when k.capacity_basis = 'per_hour' then k.capacity end),
         case when k.running > 0 and coalesce(k.tgt_rate, case when k.capacity_basis = 'per_hour' then k.capacity end) > 0
              then round(k.gross / (k.running / 60) / coalesce(k.tgt_rate, case when k.capacity_basis = 'per_hour' then k.capacity end) * 100, 1) end,
         coalesce(k.t_a, app_private.setting_num('analytics.target_availability_pct', 85)),
         coalesce(k.t_p, app_private.setting_num('analytics.target_performance_pct', 85)),
         coalesce(k.t_q, app_private.setting_num('analytics.target_quality_pct', 98)),
         coalesce(k.t_oee, app_private.setting_num('analytics.target_oee_pct', 65))
    from kpi k
   order by k.process_name nulls last, k.machine_code;
end;
$$;

-- Downtime events overlapping the period (minutes counted inside production time only)
create or replace function public.analytics_downtime_events(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (
  downtime_id uuid, downtime_number text, machine_id uuid, machine_code text, machine_name text, process_id uuid, process_name text,
  kind text, category text, reason text, resolution text, started_at timestamptz, ended_at timestamptz, is_open boolean,
  total_minutes numeric, minutes_in_period numeric, shift_id uuid, shift_code text, shift_date date,
  production_job_id uuid, job_number text, reported_by_name text)
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  pl uuid := app_private.my_plant();
  w tstzmultirange;
begin
  perform app_private.require_any(array['analytics.production', 'analytics.control_tower']);
  w := app_private.work_windows(pl, p_from, p_to, nullif(f->>'shift_id', '')::uuid);
  return query
  select d.id, d.downtime_number, d.machine_id, m.machine_code, m.machine_name, m.process_id, pr.process_name,
         d.kind::text, d.category::text, d.reason, d.resolution, d.started_at, d.ended_at, d.ended_at is null,
         round((extract(epoch from (coalesce(d.ended_at, now()) - d.started_at)) / 60)::numeric, 1),
         round(app_private.mr_minutes(tstzmultirange(tstzrange(d.started_at, coalesce(d.ended_at, now()), '[)')) * w), 1),
         d.shift_id, s.shift_code, d.shift_date, d.production_job_id, j.job_number, rp.full_name
    from public.downtime_entries d
    join public.machines m on m.id = d.machine_id
    left join public.processes pr on pr.id = m.process_id
    left join public.shifts s on s.id = d.shift_id
    left join public.production_jobs j on j.id = d.production_job_id
    left join public.profiles rp on rp.id = d.reported_by
   where public.can_access_plant(d.plant_id)
     and tstzmultirange(tstzrange(d.started_at, coalesce(d.ended_at, now()), '[)')) && w
     and (f->>'machine_id' is null or d.machine_id = (f->>'machine_id')::uuid)
     and (f->>'process_id' is null or m.process_id = (f->>'process_id')::uuid)
     and (f->>'job_id' is null or d.production_job_id = (f->>'job_id')::uuid)
     and (f->>'customer_id' is null or j.customer_id = (f->>'customer_id')::uuid)
     and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)
   order by d.started_at;
end;
$$;

-- Job-wise progress and delay
create or replace function public.analytics_job_progress(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (
  production_job_id uuid, job_number text, status text, priority text, order_number text, customer_id uuid, customer_name text,
  product_id uuid, product_code text, product_name text, planned_quantity numeric, accepted_quantity numeric, rejected_quantity numeric,
  rework_quantity numeric, current_operation text, current_process_id uuid, completion_pct numeric,
  planned_start_at timestamptz, expected_completion_at timestamptz, delivery_date date, actual_start_at timestamptz, actual_completion_at timestamptz,
  delay_days integer, is_delayed boolean, accepted_in_period numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  pl uuid := app_private.my_plant();
  b tstzrange := app_private.period_bounds(app_private.my_plant(), p_from, p_to);
  today date := app_private.ist_today();
begin
  perform app_private.require_any(array['analytics.production', 'analytics.orders', 'analytics.control_tower']);
  return query
  with jobs as (
    select j.*, so.order_number as ord_no, c.customer_name as cust, coalesce(p.product_code, 'CUSTOM SHEET') as pcode,
           coalesce(p.product_name, j.specification->>'description') as pname
      from public.production_jobs j
      join public.sales_orders so on so.id = j.sales_order_id
      join public.customers c on c.id = j.customer_id
      left join public.products p on p.id = j.product_id
     where public.can_access_plant(j.plant_id) and j.status not in ('draft', 'cancelled')
       and (j.status <> 'completed' or j.actual_completion_at <@ b
            or exists (select 1 from public.production_entries e where e.production_job_id = j.id and e.entry_status = 'posted' and e.entry_date between p_from and p_to))
       and (f->>'customer_id' is null or j.customer_id = (f->>'customer_id')::uuid)
       and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)
       and (f->>'job_id' is null or j.id = (f->>'job_id')::uuid)
       and (f->>'machine_id' is null or exists (select 1 from public.machine_assignments a join public.job_operations o on o.id = a.job_operation_id
             where o.production_job_id = j.id and a.machine_id = (f->>'machine_id')::uuid and a.assignment_status <> 'cancelled'))
       and (f->>'process_id' is null or exists (select 1 from public.job_operations o where o.production_job_id = j.id and o.process_id = (f->>'process_id')::uuid))
  ), x as (
    select jb.*,
           fo.accepted_quantity as fin_acc,
           (select coalesce(sum(o.rejected_quantity), 0) from public.job_operations o where o.production_job_id = jb.id) as rej,
           (select coalesce(sum(e.rework_quantity), 0) from public.production_entries e where e.production_job_id = jb.id and e.entry_status = 'posted') as rwk,
           cur.process_name as cur_proc, cur.process_id as cur_pid, cur.operation_sequence as cur_seq,
           (select coalesce(sum(e.accepted_quantity), 0) from public.production_entries e
             where e.job_operation_id = fo.id and e.entry_status = 'posted' and e.entry_date between p_from and p_to) as acc_period,
           coalesce((jb.expected_completion_at at time zone 'Asia/Kolkata')::date, jb.delivery_date) as ref_date,
           (jb.expected_completion_at < now() or jb.delivery_date < today
             or exists (select 1 from public.machine_assignments a join public.job_operations o on o.id = a.job_operation_id
                         where o.production_job_id = jb.id and a.assignment_status in ('scheduled', 'in_progress') and a.scheduled_end_at < now())) as late_now
      from jobs jb
      left join public.job_operations fo on fo.id = app_private.final_operation(jb.id)
      left join lateral (
        select o.process_id, pr.process_name, o.operation_sequence from public.job_operations o join public.processes pr on pr.id = o.process_id
         where o.production_job_id = jb.id and o.status not in ('completed', 'cancelled', 'skipped')
         order by (o.status in ('ready', 'in_progress', 'partially_completed')) desc,
                  case when o.status in ('ready', 'in_progress', 'partially_completed') then -o.operation_sequence else o.operation_sequence end
         limit 1) cur on true
  )
  select x.id, x.job_number, x.status::text, x.priority::text, x.ord_no, x.customer_id, x.cust, x.product_id, x.pcode, x.pname,
         x.planned_quantity, coalesce(x.fin_acc, 0), x.rej, x.rwk,
         case when x.status = 'completed' then 'Completed' when x.cur_proc is null then '—' else x.cur_seq || '. ' || x.cur_proc end,
         x.cur_pid,
         round(coalesce(x.fin_acc, 0) / x.planned_quantity * 100, 1),
         x.planned_start_at, x.expected_completion_at, x.delivery_date, x.actual_start_at, x.actual_completion_at,
         case when x.status = 'completed' then greatest(((x.actual_completion_at at time zone 'Asia/Kolkata')::date - x.ref_date), 0)
              when x.ref_date is not null and x.ref_date < today then today - x.ref_date
              else 0 end,
         case when x.status = 'completed' then coalesce((x.actual_completion_at at time zone 'Asia/Kolkata')::date > x.ref_date, false)
              else coalesce(x.late_now, false) end,
         x.acc_period
    from x
   order by (case when x.status = 'completed' then 1 else 0 end), x.delivery_date nulls last, x.job_number;
end;
$$;

-- Process bottlenecks: WIP, waiting, processing time, availability and delays per process (current WIP + history in the period)
create or replace function public.analytics_bottlenecks(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (
  process_id uuid, process_code text, process_name text, sequence_no integer,
  wip_waiting numeric, wip_ready numeric, wip_total numeric, jobs_waiting bigint,
  avg_current_wait_hours numeric, max_current_wait_hours numeric, avg_wait_hours numeric, avg_processing_hours numeric, ops_completed bigint,
  machines bigint, availability_pct numeric, rate_per_hour numeric,
  delayed_operations bigint, waiting_assignment bigint, waiting_material bigint, waiting_quality bigint,
  status text, status_reason text)
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  b tstzrange := app_private.period_bounds(app_private.my_plant(), p_from, p_to);
  factor numeric := app_private.setting_num('analytics.bottleneck_wip_factor', 1.5);
begin
  perform app_private.require_any(array['analytics.production', 'analytics.control_tower']);
  return query
  with jf as (
    select j.id from public.production_jobs j
     where public.can_access_plant(j.plant_id) and j.status not in ('draft', 'cancelled')
       and (f->>'customer_id' is null or j.customer_id = (f->>'customer_id')::uuid)
       and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)
       and (f->>'job_id' is null or j.id = (f->>'job_id')::uuid)
  ), bal as (
    select w.job_operation_id, sum(w.quantity) filter (where w.bucket = 'input') as inp, sum(w.quantity) filter (where w.bucket = 'output') as outp
      from public.wip_transactions w where w.production_job_id in (select id from jf) group by w.job_operation_id
  ), firstin as (
    -- when the oldest quantity still waiting arrived (FIFO over the input bucket)
    select w.job_operation_id, min(w.created_at) as since
      from (select t.job_operation_id, t.created_at, t.quantity,
                   sum(t.quantity) over (partition by t.job_operation_id order by t.created_at, t.id rows between current row and unbounded following) as remaining_from_here
              from public.wip_transactions t where t.bucket = 'input' and t.quantity > 0 and t.production_job_id in (select id from jf)) w
     where w.remaining_from_here > 0 group by w.job_operation_id
  ), cur as (
    select o.process_id, sum(coalesce(bal.inp, 0)) as waiting, sum(coalesce(bal.outp, 0)) as ready,
           count(distinct o.production_job_id) filter (where coalesce(bal.inp, 0) > 0) as jobs,
           avg(extract(epoch from (now() - fi.since)) / 3600) filter (where coalesce(bal.inp, 0) > 0 and fi.since is not null) as avg_age,
           max(extract(epoch from (now() - fi.since)) / 3600) filter (where coalesce(bal.inp, 0) > 0 and fi.since is not null) as max_age
      from public.job_operations o
      join bal on bal.job_operation_id = o.id
      left join firstin fi on fi.job_operation_id = o.id
     where o.status not in ('cancelled', 'skipped') group by o.process_id
  ), hist as (
    select o.process_id,
           avg(extract(epoch from (o.actual_start_at - tr.first_in)) / 3600) filter (where tr.first_in is not null and o.actual_start_at >= tr.first_in) as wait_h,
           avg(extract(epoch from (o.actual_end_at - o.actual_start_at)) / 3600) filter (where o.actual_end_at is not null and o.actual_end_at <@ b) as proc_h,
           count(*) filter (where o.actual_end_at <@ b) as done
      from public.job_operations o
      left join lateral (select min(t.transferred_at) as first_in from public.job_operation_transfers t where t.to_operation_id = o.id) tr on true
     where o.production_job_id in (select id from jf) and (o.actual_start_at <@ b or o.actual_end_at <@ b)
     group by o.process_id
  ), mp as (
    select x.process_id, count(*) as n,
           case when sum(x.planned_minutes) > 0 then round(sum(x.operating_minutes) / sum(x.planned_minutes) * 100, 1) end as avail,
           case when sum(x.operating_minutes) > 0 then round(sum(x.gross) / (sum(x.operating_minutes) / 60), 1) end as rate
      from public.analytics_machine_performance(p_from, p_to, f - 'customer_id' - 'product_id' - 'job_id') x group by x.process_id
  ), ops as (
    select o.process_id,
           count(*) filter (where a.id is not null and a.scheduled_end_at < now() and o.status not in ('completed', 'cancelled', 'skipped')) as delayed,
           count(*) filter (where a.id is null and o.status in ('pending', 'ready', 'partially_completed', 'in_progress')
                              and j.status in ('planned', 'partially_started', 'in_production')) as unassigned,
           count(*) filter (where exists (select 1 from public.production_entries e where e.job_operation_id = o.id and e.entry_status = 'pending_approval')) as quality
      from public.job_operations o
      join public.production_jobs j on j.id = o.production_job_id
      left join public.machine_assignments a on a.job_operation_id = o.id and a.assignment_status in ('scheduled', 'in_progress')
     where o.production_job_id in (select id from jf) group by o.process_id
  ), mat as (
    select m.process_id, count(*) as n from public.downtime_entries d join public.machines m on m.id = d.machine_id
     where d.ended_at is null and d.category::text = 'raw_material' and public.can_access_plant(d.plant_id) group by m.process_id
  ), fgq as (
    -- quality approval of finished goods happens after the last process
    select count(*) as n from public.fg_receipts r where r.receipt_status = 'pending_approval' and r.production_job_id in (select id from jf)
  ), base as (
    select pr.id, pr.process_code, pr.process_name, pr.sequence_no,
           coalesce(cur.waiting, 0) as waiting, coalesce(cur.ready, 0) as ready, coalesce(cur.waiting, 0) + coalesce(cur.ready, 0) as total,
           coalesce(cur.jobs, 0) as jobs, round(cur.avg_age::numeric, 1) as avg_age, round(cur.max_age::numeric, 1) as max_age,
           round(hist.wait_h::numeric, 1) as wait_h, round(hist.proc_h::numeric, 1) as proc_h, coalesce(hist.done, 0) as done,
           coalesce(mp.n, 0) as machines, mp.avail, mp.rate,
           coalesce(ops.delayed, 0) as delayed, coalesce(ops.unassigned, 0) as unassigned, coalesce(mat.n, 0) as material,
           coalesce(ops.quality, 0) + case when pr.process_code = 'FG' or pr.sequence_no = (select max(px.sequence_no) from public.processes px where px.is_active)
                                           then (select n from fgq) else 0 end as quality
      from public.processes pr
      left join cur on cur.process_id = pr.id left join hist on hist.process_id = pr.id left join mp on mp.process_id = pr.id
      left join ops on ops.process_id = pr.id left join mat on mat.process_id = pr.id
     where pr.is_active and (f->>'process_id' is null or pr.id = (f->>'process_id')::uuid)
       and (cur.process_id is not null or hist.process_id is not null or mp.process_id is not null or ops.process_id is not null)
  ), avgwip as (select avg(total) as a from base where total > 0)
  select bs.id, bs.process_code, bs.process_name, bs.sequence_no, bs.waiting, bs.ready, bs.total, bs.jobs,
         bs.avg_age, bs.max_age, bs.wait_h, bs.proc_h, bs.done, bs.machines, bs.avail, bs.rate,
         bs.delayed, bs.unassigned, bs.material, bs.quality,
         case when bs.total > 0 and (select a from avgwip) > 0 and bs.total >= factor * (select a from avgwip) and bs.delayed > 0 then 'high_wip_delayed'
              when bs.total > 0 and (select a from avgwip) > 0 and bs.total >= factor * (select a from avgwip) then 'high_wip'
              when bs.delayed > 0 then 'delayed'
              else 'normal' end,
         concat_ws('; ',
           case when bs.total > 0 and (select a from avgwip) > 0 and bs.total >= factor * (select a from avgwip)
                then format('WIP %s is %s× the average of processes holding WIP', trim(to_char(bs.total, 'FM99,99,99,990')), round(bs.total / (select a from avgwip), 1)) end,
           case when bs.delayed > 0 then format('%s operation(s) past their scheduled end', bs.delayed) end,
           case when bs.unassigned > 0 then format('%s operation(s) without a machine', bs.unassigned) end,
           case when bs.material > 0 then format('%s machine(s) stopped for raw material', bs.material) end,
           case when bs.quality > 0 then format('%s waiting for quality approval', bs.quality) end)
    from base bs order by bs.sequence_no, bs.process_name;
end;
$$;

-- Customer performance for the period
create or replace function public.analytics_customers(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (
  customer_id uuid, customer_code text, customer_name text, orders_in_period bigint, ordered_quantity numeric,
  production_quantity numeric, gross numeric, rejected numeric, rejection_pct numeric, dispatched_quantity numeric,
  pending_order_quantity numeric, open_orders bigint, overdue_orders bigint, overdue_quantity numeric,
  avg_lead_time_days numeric, items_due bigint, items_on_time bigint, on_time_pct numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  b tstzrange := app_private.period_bounds(app_private.my_plant(), p_from, p_to);
  today date := app_private.ist_today();
begin
  perform app_private.require_any(array['analytics.orders', 'analytics.dispatch', 'analytics.control_tower']);
  return query
  with cs as (
    select c.* from public.customers c where (f->>'customer_id' is null or c.id = (f->>'customer_id')::uuid)
  ), items as (
    select oi.id, so.customer_id, so.id as order_id, so.order_date, oi.ordered_quantity, oi.product_id,
           coalesce(oi.delivery_date, so.delivery_date) as due,
           coalesce((select sum(t.quantity) from public.fg_transactions t join public.dispatch_items di on di.id = t.dispatch_item_id
                      where di.order_item_id = oi.id and t.stock_status = 'dispatched'), 0) as dispatched
      from public.order_items oi join public.sales_orders so on so.id = oi.sales_order_id
     where oi.status = 'open' and so.status not in ('draft', 'cancelled') and public.can_access_plant(so.plant_id)
       and so.customer_id in (select id from cs)
       and (f->>'product_id' is null or oi.product_id = (f->>'product_id')::uuid)
  ), full_at as (
    -- moment the item became fully dispatched (cumulative dispatched reached the ordered quantity)
    select i.id, min(x.transaction_date) as at
      from items i
      join lateral (select t.transaction_date,
                           sum(t.quantity) over (order by t.transaction_date, t.id) as cum
                      from public.fg_transactions t join public.dispatch_items di on di.id = t.dispatch_item_id
                     where di.order_item_id = i.id and t.stock_status = 'dispatched') x on x.cum >= i.ordered_quantity
     where i.dispatched >= i.ordered_quantity group by i.id
  ), ord as (
    select i.customer_id,
           count(distinct i.order_id) filter (where i.order_date between p_from and p_to) as n_orders,
           sum(i.ordered_quantity) filter (where i.order_date between p_from and p_to) as ordered,
           sum(greatest(i.ordered_quantity - i.dispatched, 0)) as pending,
           count(distinct i.order_id) filter (where i.ordered_quantity > i.dispatched) as open_n,
           count(distinct i.order_id) filter (where i.ordered_quantity > i.dispatched and i.due < today) as overdue_n,
           sum(greatest(i.ordered_quantity - i.dispatched, 0)) filter (where i.due < today) as overdue_q,
           count(*) filter (where i.due between p_from and least(p_to, today)) as due_n,
           count(*) filter (where i.due between p_from and least(p_to, today) and fa.at is not null
                              and (fa.at at time zone 'Asia/Kolkata')::date <= i.due) as ontime_n
      from items i left join full_at fa on fa.id = i.id group by i.customer_id
  ), prod as (
    select j.customer_id, sum(e.accepted_quantity) filter (where e.job_operation_id = app_private.final_operation(j.id)) as fin,
           sum(e.gross_quantity) as gross, sum(e.rejected_quantity) as rej
      from public.production_entries e join public.production_jobs j on j.id = e.production_job_id
     where e.entry_status = 'posted' and e.entry_date between p_from and p_to and public.can_access_plant(e.plant_id)
       and j.customer_id in (select id from cs) and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)
     group by j.customer_id
  ), dsp as (
    select t.customer_id, sum(t.quantity) as q from public.fg_transactions t
     where t.stock_status = 'dispatched' and t.transaction_date <@ b and public.can_access_plant(t.plant_id)
       and (f->>'product_id' is null or t.product_id = (f->>'product_id')::uuid)
     group by t.customer_id
  ), lead as (
    select j.customer_id,
           avg(extract(epoch from (j.actual_completion_at - coalesce(so.confirmed_at, (so.order_date::timestamp at time zone 'Asia/Kolkata')))) / 86400) as days
      from public.production_jobs j join public.sales_orders so on so.id = j.sales_order_id
     where j.status = 'completed' and j.actual_completion_at <@ b and public.can_access_plant(j.plant_id)
       and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)
     group by j.customer_id
  )
  select cs.id, cs.customer_code, cs.customer_name, coalesce(ord.n_orders, 0), coalesce(ord.ordered, 0),
         coalesce(prod.fin, 0), coalesce(prod.gross, 0), coalesce(prod.rej, 0),
         case when coalesce(prod.gross, 0) > 0 then round(prod.rej / prod.gross * 100, 2) end,
         coalesce(dsp.q, 0), coalesce(ord.pending, 0), coalesce(ord.open_n, 0), coalesce(ord.overdue_n, 0), coalesce(ord.overdue_q, 0),
         round(lead.days::numeric, 1), coalesce(ord.due_n, 0), coalesce(ord.ontime_n, 0),
         case when coalesce(ord.due_n, 0) > 0 then round(ord.ontime_n::numeric / ord.due_n * 100, 1) end
    from cs
    left join ord on ord.customer_id = cs.id left join prod on prod.customer_id = cs.id
    left join dsp on dsp.customer_id = cs.id left join lead on lead.customer_id = cs.id
   where ord.customer_id is not null or prod.customer_id is not null or dsp.customer_id is not null or lead.customer_id is not null
   order by coalesce(ord.ordered, 0) desc, cs.customer_name;
end;
$$;

-- Order fulfilment per order item (orders placed in the period, plus every order still pending)
create or replace function public.analytics_order_fulfilment(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (
  order_item_id uuid, sales_order_id uuid, order_number text, customer_po_number text, order_date date, customer_id uuid, customer_name text,
  product_id uuid, product_code text, product_name text, delivery_date date,
  ordered_quantity numeric, produced_quantity numeric, fg_received numeric, fg_available numeric, reserved numeric, loaded numeric,
  dispatched numeric, pending_dispatch numeric, fulfilment_pct numeric, fulfilment_state text, stage text, is_overdue boolean, days_overdue integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  today date := app_private.ist_today();
begin
  perform app_private.require_any(array['analytics.orders', 'analytics.dispatch', 'analytics.control_tower']);
  return query
  with x as (
    select oi.id, oi.sales_order_id, so.order_number, so.customer_po_number, so.order_date, so.customer_id, c.customer_name,
           oi.product_id, coalesce(p.product_code, 'CUSTOM SHEET') as pcode, coalesce(p.product_name, oi.description) as pname,
           coalesce(oi.delivery_date, so.delivery_date) as due, oi.ordered_quantity as ordered,
           coalesce((select sum(fo.accepted_quantity) from public.production_jobs j2 join public.job_operations fo on fo.id = app_private.final_operation(j2.id)
                      where j2.order_item_id = oi.id and j2.status <> 'cancelled'), 0) as produced,
           coalesce((select sum(r.received_quantity) from public.fg_receipts r where r.order_item_id = oi.id and r.receipt_status = 'received'), 0) as fg_recv,
           coalesce((select sum(t.quantity) from public.fg_transactions t where t.order_item_id = oi.id and t.stock_status = 'available'), 0) as avail,
           coalesce((select sum(t.quantity) from public.fg_transactions t join public.dispatch_items di on di.id = t.dispatch_item_id
                      where di.order_item_id = oi.id and t.stock_status = 'reserved'), 0) as resv,
           coalesce((select sum(t.quantity) from public.fg_transactions t join public.dispatch_items di on di.id = t.dispatch_item_id
                      where di.order_item_id = oi.id and t.stock_status = 'loading'), 0) as load,
           coalesce((select sum(t.quantity) from public.fg_transactions t join public.dispatch_items di on di.id = t.dispatch_item_id
                      where di.order_item_id = oi.id and t.stock_status = 'dispatched'), 0) as disp
      from public.order_items oi
      join public.sales_orders so on so.id = oi.sales_order_id
      join public.customers c on c.id = so.customer_id
      left join public.products p on p.id = oi.product_id
     where oi.status = 'open' and so.status not in ('draft', 'cancelled') and public.can_access_plant(so.plant_id)
       and (f->>'customer_id' is null or so.customer_id = (f->>'customer_id')::uuid)
       and (f->>'product_id' is null or oi.product_id = (f->>'product_id')::uuid)
  )
  select x.id, x.sales_order_id, x.order_number, x.customer_po_number, x.order_date, x.customer_id, x.customer_name,
         x.product_id, x.pcode, x.pname, x.due, x.ordered, x.produced, x.fg_recv, x.avail, x.resv, x.load, x.disp,
         greatest(x.ordered - x.disp, 0),
         round(least(x.disp / x.ordered * 100, 100), 1),
         case when x.disp >= x.ordered then 'completed' when x.disp > 0 then 'partially_fulfilled' else 'not_started' end,
         case when x.disp >= x.ordered then 'completed'
              when x.produced + 0 < x.ordered and x.fg_recv < x.ordered then 'pending_production'
              else 'pending_dispatch' end,
         (x.disp < x.ordered and x.due < today),
         case when x.disp < x.ordered and x.due < today then today - x.due else 0 end
    from x
   where x.order_date between p_from and p_to or x.disp < x.ordered
   order by x.due nulls last, x.order_number;
end;
$$;

-- Vehicle trips dispatched in the period
create or replace function public.analytics_dispatch_trips(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (
  loading_session_id uuid, loading_number text, vehicle_id uuid, vehicle_number text, vehicle_type text, transporter_id uuid, transporter_name text,
  supervisor_name text, confirmed_by_name text, loading_date date, planned_quantity numeric, loaded_quantity numeric, dispatched_quantity numeric,
  started_at timestamptz, completed_at timestamptz, dispatched_at timestamptz, loading_minutes numeric, wait_minutes numeric,
  is_delayed_loading boolean, capacity numeric, capacity_unit text, capacity_kg numeric, loaded_weight_kg numeric, utilisation_pct numeric,
  customers text, dispatch_numbers text)
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  b tstzrange := app_private.period_bounds(app_private.my_plant(), p_from, p_to);
  alert_min numeric := app_private.setting_num('dispatch.loading_alert_minutes', 180);
begin
  perform app_private.require_any(array['analytics.dispatch', 'analytics.control_tower']);
  return query
  select s.id, s.loading_number, s.vehicle_id, s.vehicle_number, v.vehicle_type, s.transporter_id, t.transporter_name,
         sp.full_name, cb.full_name, s.loading_date,
         coalesce((select sum(pi.planned_quantity) from public.loading_plan_items pi where pi.loading_session_id = s.id), 0),
         coalesce((select sum(x.quantity) from public.fg_transactions x where x.loading_session_id = s.id and x.transaction_type = 'DISPATCH' and x.stock_status = 'dispatched'), 0),
         coalesce((select sum(x.quantity) from public.fg_transactions x where x.loading_session_id = s.id and x.stock_status = 'dispatched'), 0),
         s.started_at, s.completed_at, s.dispatched_at,
         case when s.started_at is not null and s.completed_at is not null then round((extract(epoch from (s.completed_at - s.started_at)) / 60)::numeric, 1) end,
         case when s.completed_at is not null then round((extract(epoch from (s.dispatched_at - s.completed_at)) / 60)::numeric, 1) end,
         coalesce(s.started_at is not null and s.completed_at is not null and extract(epoch from (s.completed_at - s.started_at)) / 60 > alert_min, false),
         v.capacity, v.capacity_unit, app_private.capacity_kg(v.capacity, v.capacity_unit), s.loaded_weight_kg,
         case when s.loaded_weight_kg is not null and app_private.capacity_kg(v.capacity, v.capacity_unit) > 0
              then round(s.loaded_weight_kg / app_private.capacity_kg(v.capacity, v.capacity_unit) * 100, 1) end,
         (select string_agg(distinct c.customer_name, ', ') from public.loading_plan_items pi join public.dispatch_items di on di.id = pi.dispatch_item_id
            join public.dispatch_orders o on o.id = di.dispatch_order_id join public.customers c on c.id = o.customer_id where pi.loading_session_id = s.id),
         (select string_agg(distinct o.dispatch_number, ', ') from public.loading_plan_items pi join public.dispatch_items di on di.id = pi.dispatch_item_id
            join public.dispatch_orders o on o.id = di.dispatch_order_id where pi.loading_session_id = s.id)
    from public.loading_sessions s
    join public.vehicles v on v.id = s.vehicle_id
    left join public.transporters t on t.id = s.transporter_id
    left join public.profiles sp on sp.id = s.supervisor_id
    left join public.profiles cb on cb.id = s.dispatch_confirmed_by
   where s.status = 'dispatched' and s.dispatched_at <@ b and public.can_access_plant(s.plant_id)
     and (f->>'vehicle_id' is null or s.vehicle_id = (f->>'vehicle_id')::uuid)
     and (f->>'transporter_id' is null or s.transporter_id = (f->>'transporter_id')::uuid)
     and (f->>'customer_id' is null or exists (select 1 from public.loading_plan_items pi join public.dispatch_items di on di.id = pi.dispatch_item_id
            join public.dispatch_orders o on o.id = di.dispatch_order_id where pi.loading_session_id = s.id and o.customer_id = (f->>'customer_id')::uuid))
     and (f->>'product_id' is null or exists (select 1 from public.loading_plan_items pi join public.dispatch_items di on di.id = pi.dispatch_item_id
            join public.order_items oi on oi.id = di.order_item_id where pi.loading_session_id = s.id and oi.product_id = (f->>'product_id')::uuid))
   order by s.dispatched_at;
end;
$$;

-- Net dispatched quantity per production day (dispatches minus reversals)
create or replace function public.analytics_dispatch_daily(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (day date, dispatched numeric, trips bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  pl uuid := app_private.my_plant();
  t0 time := app_private.day_start_time(app_private.my_plant());
  b tstzrange := app_private.period_bounds(app_private.my_plant(), p_from, p_to);
begin
  perform app_private.require_any(array['analytics.dispatch', 'analytics.control_tower']);
  return query
  select ((t.transaction_date at time zone 'Asia/Kolkata') - t0)::date, sum(t.quantity), count(distinct t.loading_session_id) filter (where t.transaction_type = 'DISPATCH')
    from public.fg_transactions t
   where t.stock_status = 'dispatched' and t.transaction_date <@ b and public.can_access_plant(t.plant_id)
     and (f->>'customer_id' is null or t.customer_id = (f->>'customer_id')::uuid)
     and (f->>'product_id' is null or t.product_id = (f->>'product_id')::uuid)
     and (f->>'job_id' is null or t.production_job_id = (f->>'job_id')::uuid)
     and (f->>'vehicle_id' is null or exists (select 1 from public.loading_sessions s where s.id = t.loading_session_id and s.vehicle_id = (f->>'vehicle_id')::uuid))
     and (f->>'transporter_id' is null or exists (select 1 from public.loading_sessions s where s.id = t.loading_session_id and s.transporter_id = (f->>'transporter_id')::uuid))
   group by 1 order by 1;
end;
$$;

-- -----------------------------------------------------------------------------
-- Management Control Tower: every KPI in one call (sections the caller may see)
-- -----------------------------------------------------------------------------
create or replace function public.analytics_control_tower(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  ct boolean := public.has_permission('analytics.control_tower');
  can_prod boolean := ct or public.has_permission('analytics.production');
  can_ord boolean := ct or public.has_permission('analytics.orders');
  can_dsp boolean := ct or public.has_permission('analytics.dispatch');
  today date := app_private.ist_today();
  b tstzrange := app_private.period_bounds(app_private.my_plant(), p_from, p_to);
  r jsonb := jsonb_build_object('from', p_from, 'to', p_to, 'generated_at', now());
  v_p record;
  v_m record;
begin
  perform app_private.require_any(array['analytics.control_tower', 'analytics.production', 'analytics.orders', 'analytics.dispatch']);
  if p_to < p_from then raise exception 'The end date must be on or after the start date.'; end if;

  if can_prod then
    select coalesce(sum(x.planned), 0) as planned, coalesce(sum(x.gross), 0) as gross, coalesce(sum(x.accepted), 0) as accepted,
           coalesce(sum(x.rejected), 0) as rejected, coalesce(sum(x.rework), 0) as rework, coalesce(sum(x.finished_output), 0) as finished
      into v_p from public.analytics_production_summary(p_from, p_to, f, 'day') x;
    r := r || jsonb_build_object('production', jsonb_build_object(
      'planned', v_p.planned, 'gross', v_p.gross, 'accepted', v_p.accepted, 'rejected', v_p.rejected, 'rework', v_p.rework,
      'finished_output', v_p.finished,
      'achievement_pct', case when v_p.planned > 0 then round(v_p.accepted / v_p.planned * 100, 1) end,
      'rejection_pct', case when v_p.gross > 0 then round(v_p.rejected / v_p.gross * 100, 2) end));

    select count(*) as n, sum(x.planned_minutes) as planned_m, sum(x.operating_minutes) as op_m,
           sum(x.breakdown_count) as bd_n, sum(x.downtime_minutes) as dt_m
      into v_m from public.analytics_machine_performance(p_from, p_to, f - 'customer_id' - 'product_id' - 'job_id') x;
    r := r || jsonb_build_object('machines', jsonb_build_object(
      'active', (select count(*) from public.machines mm where mm.is_active and public.can_access_plant(mm.plant_id)
                  and (f->>'machine_id' is null or mm.id = (f->>'machine_id')::uuid) and (f->>'process_id' is null or mm.process_id = (f->>'process_id')::uuid)),
      'running', (select count(*) from public.machines mm where mm.is_active and public.can_access_plant(mm.plant_id) and mm.current_status = 'running'
                  and (f->>'machine_id' is null or mm.id = (f->>'machine_id')::uuid) and (f->>'process_id' is null or mm.process_id = (f->>'process_id')::uuid)),
      'idle', (select count(*) from public.machines mm where mm.is_active and public.can_access_plant(mm.plant_id) and mm.current_status::text in ('idle', 'planned', 'stopped', 'changeover')
                  and (f->>'machine_id' is null or mm.id = (f->>'machine_id')::uuid) and (f->>'process_id' is null or mm.process_id = (f->>'process_id')::uuid)),
      'breakdown', (select count(*) from public.machines mm where mm.is_active and public.can_access_plant(mm.plant_id) and mm.current_status::text in ('breakdown', 'maintenance')
                  and (f->>'machine_id' is null or mm.id = (f->>'machine_id')::uuid) and (f->>'process_id' is null or mm.process_id = (f->>'process_id')::uuid)),
      'availability_pct', case when coalesce(v_m.planned_m, 0) > 0 then round(v_m.op_m / v_m.planned_m * 100, 1) end,
      'operating_hours', round(coalesce(v_m.op_m, 0) / 60, 1),
      'downtime_minutes', coalesce(v_m.dt_m, 0),
      'breakdowns', coalesce(v_m.bd_n, 0),
      'avg_downtime_minutes', case when coalesce(v_m.bd_n, 0) > 0 then round(v_m.dt_m / v_m.bd_n, 1) end));

    r := r || jsonb_build_object('wip', jsonb_build_object(
      'total', (select coalesce(sum(w.quantity), 0) from public.wip_transactions w join public.production_jobs j on j.id = w.production_job_id
                 where public.can_access_plant(w.plant_id) and j.status not in ('cancelled')
                   and (f->>'customer_id' is null or j.customer_id = (f->>'customer_id')::uuid)
                   and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)
                   and (f->>'job_id' is null or j.id = (f->>'job_id')::uuid))));
  end if;

  if can_dsp then
    r := r || jsonb_build_object('inventory', (
      select jsonb_build_object(
        'fg_available', coalesce(sum(t.quantity) filter (where t.stock_status = 'available'), 0),
        'fg_reserved', coalesce(sum(t.quantity) filter (where t.stock_status = 'reserved'), 0),
        'loading', coalesce(sum(t.quantity) filter (where t.stock_status = 'loading'), 0),
        'quality_hold', coalesce(sum(t.quantity) filter (where t.stock_status = 'quality_hold'), 0),
        'dispatched_in_period', coalesce(sum(t.quantity) filter (where t.stock_status = 'dispatched' and t.transaction_date <@ b), 0))
        from public.fg_transactions t
       where public.can_access_plant(t.plant_id)
         and (f->>'customer_id' is null or t.customer_id = (f->>'customer_id')::uuid)
         and (f->>'product_id' is null or t.product_id = (f->>'product_id')::uuid)
         and (f->>'job_id' is null or t.production_job_id = (f->>'job_id')::uuid)));
    r := r || jsonb_build_object('dispatch', jsonb_build_object(
      'pending_dispatch_orders', (select count(*) from public.dispatch_orders o where public.can_access_plant(o.plant_id)
          and o.status in ('draft', 'approved', 'loading', 'partially_dispatched') and (f->>'customer_id' is null or o.customer_id = (f->>'customer_id')::uuid)),
      'delayed_dispatch_orders', (select count(*) from public.dispatch_orders o where public.can_access_plant(o.plant_id)
          and o.status in ('draft', 'approved', 'loading', 'partially_dispatched') and o.planned_dispatch_date < today
          and (f->>'customer_id' is null or o.customer_id = (f->>'customer_id')::uuid)),
      'trips_in_period', (select count(*) from public.loading_sessions s where public.can_access_plant(s.plant_id) and s.status = 'dispatched' and s.dispatched_at <@ b),
      'loading_now', (select count(*) from public.loading_sessions s where public.can_access_plant(s.plant_id) and s.status in ('pending', 'in_progress', 'completed'))));
  end if;

  if can_ord or can_prod then
    r := r || jsonb_build_object('orders', jsonb_build_object(
      'active_orders', (select count(*) from public.sales_orders so where public.can_access_plant(so.plant_id)
          and so.status in ('confirmed', 'in_production', 'partially_completed') and (f->>'customer_id' is null or so.customer_id = (f->>'customer_id')::uuid)),
      'active_jobs', (select count(*) from public.production_jobs j where public.can_access_plant(j.plant_id)
          and j.status in ('planned', 'partially_started', 'in_production', 'on_hold')
          and (f->>'customer_id' is null or j.customer_id = (f->>'customer_id')::uuid) and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)),
      'delayed_jobs', (select count(*) from public.production_jobs j
          where public.can_access_plant(j.plant_id) and j.status not in ('completed', 'cancelled', 'draft')
            and (f->>'customer_id' is null or j.customer_id = (f->>'customer_id')::uuid) and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)
            and (j.expected_completion_at < now() or j.delivery_date < today
                 or exists (select 1 from public.machine_assignments a join public.job_operations o on o.id = a.job_operation_id
                             where o.production_job_id = j.id and a.assignment_status in ('scheduled', 'in_progress') and a.scheduled_end_at < now()))),
      'overdue_deliveries', (select count(distinct oi.sales_order_id) from public.order_items oi join public.sales_orders so on so.id = oi.sales_order_id
          where oi.status = 'open' and so.status not in ('draft', 'cancelled', 'completed') and public.can_access_plant(so.plant_id)
            and coalesce(oi.delivery_date, so.delivery_date) < today
            and (f->>'customer_id' is null or so.customer_id = (f->>'customer_id')::uuid)
            and (f->>'product_id' is null or oi.product_id = (f->>'product_id')::uuid)
            and oi.ordered_quantity > coalesce((select sum(t.quantity) from public.fg_transactions t join public.dispatch_items di on di.id = t.dispatch_item_id
                                                 where di.order_item_id = oi.id and t.stock_status = 'dispatched'), 0))));
  end if;
  return r;
end;
$$;

-- =============================================================================
-- RLS, grants, audit
-- =============================================================================
do $$
declare t text;
begin
  foreach t in array array['planned_breaks', 'machine_performance_targets', 'machine_ideal_cycle_times'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using ((select public.has_permission(''analytics.production'') or public.has_permission(''analytics.configure'') or public.has_permission(''analytics.control_tower'') or public.has_permission(''production.view'')) and public.can_access_plant(plant_id))', t);
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$I for each row execute function app_private.log_change()', t);
  end loop;
end $$;

grant execute on function
  public.save_machine_target(jsonb), public.save_ideal_cycle_time(jsonb), public.save_planned_break(uuid, jsonb),
  public.record_loaded_weight(uuid, numeric, text),
  public.analytics_production_facts(date, date, jsonb), public.analytics_planned_by_day(date, date, jsonb),
  public.analytics_production_summary(date, date, jsonb, text), public.analytics_machine_performance(date, date, jsonb),
  public.analytics_downtime_events(date, date, jsonb), public.analytics_job_progress(date, date, jsonb),
  public.analytics_bottlenecks(date, date, jsonb), public.analytics_customers(date, date, jsonb),
  public.analytics_order_fulfilment(date, date, jsonb), public.analytics_dispatch_trips(date, date, jsonb),
  public.analytics_dispatch_daily(date, date, jsonb), public.analytics_control_tower(date, date, jsonb)
to authenticated;
revoke execute on function
  public.save_machine_target(jsonb), public.save_ideal_cycle_time(jsonb), public.save_planned_break(uuid, jsonb),
  public.record_loaded_weight(uuid, numeric, text),
  public.analytics_production_facts(date, date, jsonb), public.analytics_planned_by_day(date, date, jsonb),
  public.analytics_production_summary(date, date, jsonb, text), public.analytics_machine_performance(date, date, jsonb),
  public.analytics_downtime_events(date, date, jsonb), public.analytics_job_progress(date, date, jsonb),
  public.analytics_bottlenecks(date, date, jsonb), public.analytics_customers(date, date, jsonb),
  public.analytics_order_fulfilment(date, date, jsonb), public.analytics_dispatch_trips(date, date, jsonb),
  public.analytics_dispatch_daily(date, date, jsonb), public.analytics_control_tower(date, date, jsonb)
from anon, public;

-- indexes used by the analytics queries
create index if not exists production_entries_posted_date_idx on public.production_entries (entry_date, machine_id) where entry_status = 'posted';
create index if not exists machine_assignments_window_idx on public.machine_assignments (scheduled_start_at, scheduled_end_at)
  where assignment_status in ('scheduled', 'in_progress', 'completed');
create index if not exists fg_transactions_dispatched_idx on public.fg_transactions (transaction_date) where stock_status = 'dispatched';
create index if not exists downtime_entries_open_idx on public.downtime_entries (machine_id) where ended_at is null;
create index if not exists sales_orders_order_date_idx on public.sales_orders (order_date);
create index if not exists production_jobs_completion_idx on public.production_jobs (actual_completion_at) where status = 'completed';
create index if not exists loading_sessions_dispatched_idx on public.loading_sessions (dispatched_at) where status = 'dispatched';
