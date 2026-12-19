-- =============================================================================
-- PHASE 8 (part 4): Maintenance — machine master details, preventive maintenance
-- schedules and checklists, breakdowns (on top of the existing downtime records),
-- work orders, spare parts consumed through the stock ledger, costs and
-- machine availability / MTBF / MTTR.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Machine master (existing machines table, extended)
-- ---------------------------------------------------------------------------
alter table public.machines
  add column if not exists machine_category      text check (machine_category is null or machine_category in ('corrugation_line', 'printing', 'sheet_cutter', 'slotting', 'die_cutting',
                                                         'stitching', 'pasting', 'boiler', 'compressor', 'utility', 'other')),
  add column if not exists location              text,
  add column if not exists manufacturer          text,
  add column if not exists model                 text,
  add column if not exists serial_number         text,
  add column if not exists installation_date     date,
  add column if not exists commissioning_date    date,
  add column if not exists criticality           text check (criticality is null or criticality in ('critical', 'high', 'medium', 'low')),
  add column if not exists responsible_department text,
  add column if not exists maintenance_owner_id  uuid references public.profiles(id),
  add column if not exists is_production         boolean not null default true;

-- category from the existing process / type where it is obvious
update public.machines m set machine_category = case
    when coalesce(p.process_code, '') ilike '%CORR%' or m.machine_type ilike '%corrug%' then 'corrugation_line'
    when coalesce(p.process_code, '') ilike '%PRINT%' or m.machine_type ilike '%print%' then 'printing'
    when m.machine_type ilike '%slot%' or coalesce(p.process_code, '') ilike '%SLOT%' then 'slotting'
    when m.machine_type ilike '%die%' or coalesce(p.process_code, '') ilike '%DIE%' then 'die_cutting'
    when m.machine_type ilike '%stitch%' or coalesce(p.process_code, '') ilike '%STITCH%' then 'stitching'
    when m.machine_type ilike '%past%' or coalesce(p.process_code, '') ilike '%PAST%' or m.machine_type ilike '%glu%' then 'pasting'
    when m.machine_type ilike '%cut%' or coalesce(p.process_code, '') ilike '%CUT%' then 'sheet_cutter'
    else null end
  from public.processes p where p.id = m.process_id and m.machine_category is null;

create or replace function app_private.machines_utility_flag()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.machine_category in ('boiler', 'compressor', 'utility') then new.is_production := false; end if;
  return new;
end $$;
create trigger d_machines_utility_flag before insert or update of machine_category on public.machines for each row execute function app_private.machines_utility_flag();

create or replace function public.save_maintenance_machine(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := p_id;
begin
  perform app_private.require_permission('maintenance.manage');
  if v is null then
    if nullif(trim(p->>'machine_name'), '') is null then raise exception 'Enter the machine name.'; end if;
    insert into public.machines (plant_id, machine_code, machine_name, department, machine_type, capacity_basis, current_status, status_changed_at, is_active)
    values (app_private.my_plant(), '', trim(p->>'machine_name'), nullif(trim(p->>'responsible_department'), ''), nullif(trim(p->>'machine_type'), ''),
            'per_hour', 'idle', now(), true)
    returning id into v;
  elsif not exists (select 1 from public.machines where id = v and public.can_access_plant(plant_id)) then raise exception 'Machine not found.';
  end if;
  update public.machines set
    machine_name = coalesce(nullif(trim(p->>'machine_name'), ''), machine_name),
    machine_category = case when p ? 'machine_category' then nullif(p->>'machine_category', '') else machine_category end,
    location = case when p ? 'location' then nullif(trim(p->>'location'), '') else location end,
    manufacturer = case when p ? 'manufacturer' then nullif(trim(p->>'manufacturer'), '') else manufacturer end,
    model = case when p ? 'model' then nullif(trim(p->>'model'), '') else model end,
    serial_number = case when p ? 'serial_number' then nullif(trim(p->>'serial_number'), '') else serial_number end,
    installation_date = case when p ? 'installation_date' then nullif(p->>'installation_date', '')::date else installation_date end,
    commissioning_date = case when p ? 'commissioning_date' then nullif(p->>'commissioning_date', '')::date else commissioning_date end,
    criticality = case when p ? 'criticality' then nullif(p->>'criticality', '') else criticality end,
    responsible_department = case when p ? 'responsible_department' then nullif(trim(p->>'responsible_department'), '') else responsible_department end,
    maintenance_owner_id = case when p ? 'maintenance_owner_id' then nullif(p->>'maintenance_owner_id', '')::uuid else maintenance_owner_id end,
    default_operator_id = case when p ? 'default_operator_id' then nullif(p->>'default_operator_id', '')::uuid else default_operator_id end,
    is_production = case when p ? 'is_production' then coalesce((p->>'is_production')::boolean, true) else is_production end
  where id = v;
  return v;
end $$;

-- ---------------------------------------------------------------------------
-- Preventive maintenance plans
-- ---------------------------------------------------------------------------
create table public.maintenance_plans (
  id                   uuid primary key default gen_random_uuid(),
  plan_number          text not null unique,
  plant_id             uuid not null references public.plants(id),
  machine_id           uuid not null references public.machines(id),
  activity             text not null check (length(trim(activity)) > 0),
  frequency            text not null check (frequency in ('daily', 'weekly', 'monthly', 'quarterly', 'half_yearly', 'annual', 'running_hours')),
  running_hours_interval numeric(10, 1) check (running_hours_interval is null or running_hours_interval > 0),
  checklist            jsonb not null default '[]'::jsonb,
  responsible_id       uuid references public.profiles(id),
  estimated_hours      numeric(8, 2),
  stop_machine         boolean not null default true,
  next_due_date        date,
  last_done_at         timestamptz,
  last_done_running_hours numeric(12, 1),
  remarks              text,
  is_active            boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid references public.profiles(id),
  updated_by           uuid references public.profiles(id),
  check ((frequency = 'running_hours') = (running_hours_interval is not null))
);
create trigger a_maintenance_plans_metadata before insert or update on public.maintenance_plans for each row execute function app_private.set_row_metadata();
create trigger maintenance_plans_audit after insert or update or delete on public.maintenance_plans for each row execute function app_private.log_change();

create or replace function app_private.next_due(p_from date, p_freq text)
returns date language sql immutable as $$
  select case p_freq when 'daily' then p_from + 1 when 'weekly' then p_from + 7 when 'monthly' then (p_from + interval '1 month')::date
    when 'quarterly' then (p_from + interval '3 months')::date when 'half_yearly' then (p_from + interval '6 months')::date when 'annual' then (p_from + interval '1 year')::date end
$$;

-- running hours from the machine status history (time in Running)
create or replace function app_private.machine_running_hours(p_machine uuid, p_from timestamptz, p_to timestamptz default now())
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(round(sum(extract(epoch from (least(x.e, p_to) - greatest(x.s, p_from))) / 3600)::numeric, 1), 0)
    from (select l.changed_at as s, coalesce(lead(l.changed_at) over (order by l.changed_at, l.id), now()) as e, l.to_status
            from public.machine_status_logs l where l.machine_id = p_machine) x
   where x.to_status = 'running' and x.e > p_from and x.s < p_to
$$;

create or replace function public.save_maintenance_plan(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := p_id; m public.machines%rowtype; cl jsonb;
begin
  perform app_private.require_permission('maintenance.manage');
  select * into m from public.machines where id = coalesce(nullif(p->>'machine_id', '')::uuid, (select machine_id from public.maintenance_plans where id = p_id));
  if not found or not public.can_access_plant(m.plant_id) then raise exception 'Choose the machine.'; end if;
  if nullif(trim(p->>'activity'), '') is null then raise exception 'Describe the maintenance activity.'; end if;
  if coalesce(p->>'frequency', '') not in ('daily', 'weekly', 'monthly', 'quarterly', 'half_yearly', 'annual', 'running_hours') then raise exception 'Choose the frequency.'; end if;
  cl := (select coalesce(jsonb_agg(jsonb_build_object('item', trim(e #>> '{}'))), '[]'::jsonb) from jsonb_array_elements(coalesce(p->'checklist', '[]'::jsonb)) e
          where nullif(trim(case when jsonb_typeof(e) = 'object' then e->>'item' else e #>> '{}' end), '') is not null);
  cl := (select coalesce(jsonb_agg(jsonb_build_object('item', trim(case when jsonb_typeof(e) = 'object' then e->>'item' else e #>> '{}' end))), '[]'::jsonb)
           from jsonb_array_elements(coalesce(p->'checklist', '[]'::jsonb)) e where nullif(trim(case when jsonb_typeof(e) = 'object' then e->>'item' else e #>> '{}' end), '') is not null);
  if jsonb_array_length(cl) = 0 then raise exception 'Add at least one checklist item.'; end if;
  if v is null then
    insert into public.maintenance_plans (plan_number, plant_id, machine_id, activity, frequency, running_hours_interval, checklist, next_due_date)
    values (app_private.next_document_number('PM'), m.plant_id, m.id, trim(p->>'activity'), p->>'frequency',
            case when p->>'frequency' = 'running_hours' then nullif(p->>'running_hours_interval', '')::numeric end, cl,
            case when p->>'frequency' <> 'running_hours' then coalesce(nullif(p->>'next_due_date', '')::date, app_private.ist_today()) end)
    returning id into v;
    update public.maintenance_plans set last_done_running_hours = app_private.machine_running_hours(m.id, '-infinity'::timestamptz) where id = v and frequency = 'running_hours';
  end if;
  update public.maintenance_plans set machine_id = m.id, activity = trim(p->>'activity'), frequency = p->>'frequency',
         running_hours_interval = case when p->>'frequency' = 'running_hours' then nullif(p->>'running_hours_interval', '')::numeric end, checklist = cl,
         responsible_id = nullif(p->>'responsible_id', '')::uuid, estimated_hours = nullif(p->>'estimated_hours', '')::numeric,
         stop_machine = coalesce((p->>'stop_machine')::boolean, true),
         next_due_date = case when p->>'frequency' = 'running_hours' then null else coalesce(nullif(p->>'next_due_date', '')::date, next_due_date, app_private.ist_today()) end,
         remarks = nullif(trim(p->>'remarks'), ''), is_active = coalesce((p->>'is_active')::boolean, true)
   where id = v;
  return v;
end $$;

-- ---------------------------------------------------------------------------
-- Breakdowns (each one is a breakdown downtime of the machine)
-- ---------------------------------------------------------------------------
create table public.maintenance_breakdowns (
  id                  uuid primary key default gen_random_uuid(),
  breakdown_number    text not null unique,
  plant_id            uuid not null references public.plants(id),
  machine_id          uuid not null references public.machines(id),
  downtime_id         uuid not null unique references public.downtime_entries(id),
  reported_at         timestamptz not null,
  reported_by         uuid references public.profiles(id),
  problem_description text not null,
  category            public.downtime_category,
  severity            text not null default 'medium' check (severity in ('low', 'medium', 'high', 'critical')),
  production_impact   text,
  status              text not null default 'reported' check (status in ('reported', 'assigned', 'under_repair', 'trial_run', 'resolved', 'closed')),
  technician_id       uuid references public.profiles(id),
  assigned_at         timestamptz,
  repair_started_at   timestamptz,
  trial_started_at    timestamptz,
  repair_completed_at timestamptz,
  closed_at           timestamptz,
  closed_by           uuid references public.profiles(id),
  root_cause          text,
  action_taken        text,
  repair_notes        text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  updated_by          uuid references public.profiles(id)
);
create index maintenance_breakdowns_machine_idx on public.maintenance_breakdowns (machine_id, reported_at desc);
create trigger maintenance_breakdowns_audit after insert or update or delete on public.maintenance_breakdowns for each row execute function app_private.log_change();

-- every breakdown downtime (from the production screens or from maintenance) becomes a breakdown record
create or replace function app_private.downtime_to_breakdown()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'breakdown' and not exists (select 1 from public.maintenance_breakdowns where downtime_id = new.id) then
    insert into public.maintenance_breakdowns (breakdown_number, plant_id, machine_id, downtime_id, reported_at, reported_by, problem_description, category, status,
                                               repair_completed_at, action_taken)
    values (app_private.next_document_number('BD'), new.plant_id, new.machine_id, new.id, new.started_at, coalesce(new.reported_by, auth.uid()), new.reason, new.category,
            case when new.ended_at is not null then 'resolved' else 'reported' end, new.ended_at, new.resolution);
  end if;
  return null;
end $$;
create trigger z_downtime_to_breakdown after insert on public.downtime_entries for each row execute function app_private.downtime_to_breakdown();
-- the repair finished when the machine came back (closed downtime)
create or replace function app_private.downtime_end_to_breakdown()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.ended_at is not null and old.ended_at is null then
    update public.maintenance_breakdowns set repair_completed_at = coalesce(repair_completed_at, new.ended_at),
           action_taken = coalesce(action_taken, new.resolution), status = case when status in ('resolved', 'closed') then status else 'resolved' end
     where downtime_id = new.id;
  end if;
  return null;
end $$;
create trigger z_downtime_end_to_breakdown after update of ended_at on public.downtime_entries for each row execute function app_private.downtime_end_to_breakdown();
-- existing breakdown history
insert into public.maintenance_breakdowns (breakdown_number, plant_id, machine_id, downtime_id, reported_at, reported_by, problem_description, category, status,
                                           repair_completed_at, action_taken, closed_at)
select app_private.next_document_number('BD'), d.plant_id, d.machine_id, d.id, d.started_at, d.reported_by, d.reason, d.category,
       case when d.ended_at is not null then 'closed' else 'reported' end, d.ended_at, d.resolution, d.ended_at
  from public.downtime_entries d where d.kind = 'breakdown' and not exists (select 1 from public.maintenance_breakdowns b where b.downtime_id = d.id)
 order by d.started_at;

-- ---------------------------------------------------------------------------
-- Work orders
-- ---------------------------------------------------------------------------
create table public.maintenance_work_orders (
  id                  uuid primary key default gen_random_uuid(),
  work_order_number   text not null unique,
  plant_id            uuid not null references public.plants(id),
  machine_id          uuid not null references public.machines(id),
  source              text not null check (source in ('preventive', 'breakdown', 'operator_request', 'inspection')),
  plan_id             uuid references public.maintenance_plans(id),
  due_date            date,
  breakdown_id        uuid unique references public.maintenance_breakdowns(id),
  description         text not null,
  priority            text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  status              text not null default 'open' check (status in ('open', 'assigned', 'in_progress', 'on_hold', 'completed', 'closed', 'cancelled')),
  assigned_to         uuid references public.profiles(id),
  assigned_at         timestamptz,
  planned_start       timestamptz,
  planned_end         timestamptz,
  started_at          timestamptz,
  completed_at        timestamptz,
  closed_at           timestamptz,
  closed_by           uuid references public.profiles(id),
  checklist           jsonb not null default '[]'::jsonb,
  required_parts      text,
  labour_hours        numeric(8, 2) check (labour_hours is null or labour_hours >= 0),
  labour_cost         numeric(14, 2) check (labour_cost is null or labour_cost >= 0),
  external_cost       numeric(14, 2) not null default 0 check (external_cost >= 0),
  other_cost          numeric(14, 2) not null default 0 check (other_cost >= 0),
  stop_machine        boolean not null default false,
  downtime_id         uuid references public.downtime_entries(id),
  work_done           text,
  remarks             text,
  cost_approved_by    uuid references public.profiles(id),
  cancel_reason       text,
  client_request_id   uuid unique,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_by          uuid references public.profiles(id),
  updated_by          uuid references public.profiles(id)
);
-- one work order per preventive plan and due date
create unique index maintenance_wo_plan_due_key on public.maintenance_work_orders (plan_id, due_date) where plan_id is not null and status <> 'cancelled';
create index maintenance_wo_machine_idx on public.maintenance_work_orders (machine_id, created_at desc);
create trigger a_maintenance_wo_metadata before insert or update on public.maintenance_work_orders for each row execute function app_private.set_row_metadata();
create trigger maintenance_wo_audit after insert or update or delete on public.maintenance_work_orders for each row execute function app_private.log_change();

-- spare parts used on a work order (each line is a stock ledger issue)
alter table public.material_transactions add column if not exists maintenance_work_order_id uuid references public.maintenance_work_orders(id);
do $$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'public.material_transactions'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%txn_type = ANY%' and pg_get_constraintdef(oid) like '%wastage%' and pg_get_constraintdef(oid) not like '%bucket%';
  execute format('alter table public.material_transactions drop constraint %I', c);
  alter table public.material_transactions add constraint material_transactions_txn_type_check
    check (txn_type in ('receipt', 'reservation', 'unreservation', 'issue', 'consumption', 'return', 'wastage', 'adjustment', 'maintenance'));
  alter table public.material_transactions add constraint material_transactions_maintenance_check
    check (txn_type <> 'maintenance' or (bucket = 'store' and maintenance_work_order_id is not null));
end $$;

create table public.maintenance_spare_usage (
  id                 uuid primary key default gen_random_uuid(),
  work_order_id      uuid not null references public.maintenance_work_orders(id),
  material_id        uuid not null references public.materials(id),
  lot_id             uuid not null references public.material_lots(id),
  quantity           numeric(14, 3) not null check (quantity > 0),
  rate               numeric(14, 4),
  cost               numeric(14, 2),
  transaction_number text not null,
  negative_stock     boolean not null default false,
  created_at         timestamptz not null default now(),
  created_by         uuid references public.profiles(id),
  created_by_name    text
);
create index maintenance_spare_usage_wo_idx on public.maintenance_spare_usage (work_order_id);
create trigger maintenance_spare_usage_audit after insert on public.maintenance_spare_usage for each row execute function app_private.log_change();
create trigger b_spare_usage_guard before update or delete on public.maintenance_spare_usage for each row execute function app_private.qi_children_guard();

-- spare categories (the store items already used for stock inward)
alter table public.material_categories add column if not exists is_spare boolean not null default false;
insert into public.material_categories (code, name, base_kind, is_paper, attribute_keys, sort_order)
select v.code, v.name, 'other_consumable', false, '{}'::text[], v.s
  from (values ('bearings', 'Bearings', 200), ('belts', 'Belts', 201), ('motors', 'Motors', 202), ('sensors', 'Sensors', 203), ('chains', 'Chains', 204),
               ('gearboxes', 'Gearboxes', 205), ('lubricants', 'Lubricants', 206), ('pneumatic', 'Pneumatic components', 207), ('hydraulic', 'Hydraulic components', 208)) v(code, name, s)
 where not exists (select 1 from public.material_categories c where c.code = v.code);
update public.material_categories set is_spare = true
 where code in ('spare_parts', 'electrical', 'mechanical', 'hardware', 'bearings', 'belts', 'motors', 'sensors', 'chains', 'gearboxes', 'lubricants', 'pneumatic', 'hydraulic');

create or replace function app_private.wo_spare_cost(p_wo uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cost), 0) from public.maintenance_spare_usage where work_order_id = p_wo
$$;
create or replace function app_private.wo_labour_cost(w public.maintenance_work_orders) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(w.labour_cost, round(coalesce(w.labour_hours, 0) * coalesce((app_private.setting_json('maintenance.labour_rate', '0'::jsonb) #>> '{}')::numeric, 0), 2))
$$;
create or replace function app_private.wo_total_cost(w public.maintenance_work_orders) returns numeric language sql stable security definer set search_path = '' as $$
  select app_private.wo_spare_cost(w.id) + app_private.wo_labour_cost(w) + w.external_cost + w.other_cost
$$;

create or replace function app_private.can_work_on(w public.maintenance_work_orders) returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('maintenance.manage') or (public.has_permission('maintenance.execute') and (w.assigned_to = auth.uid() or w.assigned_to is null))
$$;

create or replace function public.save_work_order(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := p_id; w public.maintenance_work_orders%rowtype; m public.machines%rowtype; req uuid := nullif(p->>'client_request_id', '')::uuid; v_src text := coalesce(nullif(p->>'source', ''), 'operator_request');
begin
  if v is null then
    if v_src in ('operator_request') then
      if not (public.has_permission('maintenance.request') or public.has_permission('maintenance.manage')) then raise exception 'You do not have permission to request maintenance.' using errcode = '42501'; end if;
    else perform app_private.require_permission('maintenance.manage'); end if;
    if v_src not in ('operator_request', 'inspection') then raise exception 'Preventive and breakdown work orders are created from the schedule and the breakdown.'; end if;
    if req is not null then select id into v from public.maintenance_work_orders where client_request_id = req; if found then return v; end if; end if;
    select * into m from public.machines where id = nullif(p->>'machine_id', '')::uuid;
    if not found or not public.can_access_plant(m.plant_id) then raise exception 'Choose the machine.'; end if;
    if nullif(trim(p->>'description'), '') is null then raise exception 'Describe the work.'; end if;
    insert into public.maintenance_work_orders (work_order_number, plant_id, machine_id, source, description, priority, client_request_id)
    values (app_private.next_document_number('WO'), m.plant_id, m.id, v_src, trim(p->>'description'), coalesce(nullif(p->>'priority', ''), 'medium'), req)
    returning id into v;
    perform app_private.notify(m.plant_id, 'work_order_requested', 'info', format('Maintenance requested: %s', m.machine_name), left(trim(p->>'description'), 160),
      '/maintenance/work-orders/' || v, 'maintenance.manage', 'work_order', v);
    return v;
  end if;
  select * into w from public.maintenance_work_orders where id = v for update;
  if w.status in ('closed', 'cancelled') then raise exception 'Work order % is %.', w.work_order_number, w.status; end if;
  if not app_private.can_work_on(w) then raise exception 'This work order is assigned to someone else.' using errcode = '42501'; end if;
  update public.maintenance_work_orders set
    description = case when public.has_permission('maintenance.manage') then coalesce(nullif(trim(p->>'description'), ''), description) else description end,
    priority = case when public.has_permission('maintenance.manage') then coalesce(nullif(p->>'priority', ''), priority) else priority end,
    planned_start = case when p ? 'planned_start' and public.has_permission('maintenance.manage') then nullif(p->>'planned_start', '')::timestamptz else planned_start end,
    planned_end = case when p ? 'planned_end' and public.has_permission('maintenance.manage') then nullif(p->>'planned_end', '')::timestamptz else planned_end end,
    required_parts = case when p ? 'required_parts' then nullif(trim(p->>'required_parts'), '') else required_parts end,
    labour_hours = case when p ? 'labour_hours' then nullif(p->>'labour_hours', '')::numeric else labour_hours end,
    labour_cost = case when p ? 'labour_cost' then nullif(p->>'labour_cost', '')::numeric else labour_cost end,
    external_cost = case when p ? 'external_cost' then coalesce(nullif(p->>'external_cost', '')::numeric, 0) else external_cost end,
    other_cost = case when p ? 'other_cost' then coalesce(nullif(p->>'other_cost', '')::numeric, 0) else other_cost end,
    stop_machine = case when p ? 'stop_machine' and w.status in ('open', 'assigned') then coalesce((p->>'stop_machine')::boolean, false) else stop_machine end,
    checklist = case when jsonb_typeof(p->'checklist') = 'array' and jsonb_array_length(w.checklist) = jsonb_array_length(p->'checklist') then
                  (select jsonb_agg(jsonb_build_object('item', o->>'item', 'done', coalesce((n->>'done')::boolean, false), 'ok', (n->>'ok')::boolean, 'remarks', nullif(trim(n->>'remarks'), '')) order by i)
                     from jsonb_array_elements(w.checklist) with ordinality a(o, i) join jsonb_array_elements(p->'checklist') with ordinality b(n, k) on k = i)
                  else checklist end,
    work_done = case when p ? 'work_done' then nullif(trim(p->>'work_done'), '') else work_done end,
    remarks = case when p ? 'remarks' then nullif(trim(p->>'remarks'), '') else remarks end
  where id = v;
  return v;
end $$;

-- open → assigned → in progress → completed → closed (cancel with a reason)
create or replace function public.work_order_action(p_id uuid, p_action text, p jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare w public.maintenance_work_orders%rowtype; m public.machines%rowtype; v_total numeric; v_limit numeric; v_dt uuid; v_left integer; pl public.maintenance_plans%rowtype; v_date date;
begin
  select * into w from public.maintenance_work_orders where id = p_id for update;
  if not found or not public.can_access_plant(w.plant_id) then raise exception 'Work order not found.'; end if;
  select * into m from public.machines where id = w.machine_id;
  if p_action = 'assign' then
    perform app_private.require_permission('maintenance.manage');
    if w.status not in ('open', 'assigned', 'on_hold') then raise exception 'Work order % is %.', w.work_order_number, replace(w.status, '_', ' '); end if;
    if nullif(p->>'assigned_to', '') is null then raise exception 'Choose the technician.'; end if;
    update public.maintenance_work_orders set assigned_to = (p->>'assigned_to')::uuid, assigned_at = now(), status = 'assigned',
           planned_start = coalesce(nullif(p->>'planned_start', '')::timestamptz, planned_start), planned_end = coalesce(nullif(p->>'planned_end', '')::timestamptz, planned_end) where id = p_id;
    perform app_private.notify(w.plant_id, 'work_order_assigned', 'info', format('%s assigned to %s', w.work_order_number, (select full_name from public.profiles where id = (p->>'assigned_to')::uuid)),
      m.machine_name || ': ' || left(w.description, 140), '/maintenance/work-orders/' || p_id, 'maintenance.execute', 'work_order', p_id);
  elsif p_action = 'start' then
    if not app_private.can_work_on(w) then raise exception 'This work order is assigned to someone else.' using errcode = '42501'; end if;
    if w.status not in ('open', 'assigned', 'on_hold') then raise exception 'Work order % is %.', w.work_order_number, replace(w.status, '_', ' '); end if;
    -- planned maintenance that stops the machine is recorded as planned (maintenance) downtime
    if w.stop_machine and w.source <> 'breakdown' and m.current_status not in ('breakdown', 'maintenance') then
      perform app_private.with_grant('production.entry');
      perform public.set_machine_status(m.id, 'maintenance', jsonb_build_object('reason', w.work_order_number || ': ' || left(w.description, 150)));
      perform app_private.with_grant(null);
      select id into v_dt from public.downtime_entries where machine_id = m.id and ended_at is null and kind = 'maintenance' order by started_at desc limit 1;
    end if;
    update public.maintenance_work_orders set status = 'in_progress', started_at = coalesce(started_at, now()), assigned_to = coalesce(assigned_to, auth.uid()),
           assigned_at = coalesce(assigned_at, now()), downtime_id = coalesce(v_dt, downtime_id) where id = p_id;
  elsif p_action = 'hold' then
    if not app_private.can_work_on(w) then raise exception 'This work order is assigned to someone else.' using errcode = '42501'; end if;
    if w.status <> 'in_progress' then raise exception 'Only a work order in progress can be put on hold.'; end if;
    update public.maintenance_work_orders set status = 'on_hold', remarks = coalesce(remarks || ' · ', '') || 'On hold: ' || app_private.require_reason(p->>'reason', 'put the work order on hold') where id = p_id;
  elsif p_action = 'complete' then
    if not app_private.can_work_on(w) then raise exception 'This work order is assigned to someone else.' using errcode = '42501'; end if;
    if w.status not in ('in_progress', 'on_hold') then raise exception 'Start the work order first.'; end if;
    if p ? 'checklist' or p ? 'work_done' or p ? 'labour_hours' then perform public.save_work_order(p_id, p); select * into w from public.maintenance_work_orders where id = p_id; end if;
    select count(*) into v_left from jsonb_array_elements(w.checklist) e where not coalesce((e->>'done')::boolean, false);
    if v_left > 0 then raise exception '% checklist item(s) are not done yet.', v_left; end if;
    if exists (select 1 from jsonb_array_elements(w.checklist) e where (e->>'ok')::boolean = false and nullif(trim(e->>'remarks'), '') is null) then
      raise exception 'Add a remark for each checklist item found not OK.';
    end if;
    if w.work_done is null then raise exception 'Describe the work done.'; end if;
    if w.labour_hours is null then raise exception 'Enter the labour hours.'; end if;
    update public.maintenance_work_orders set status = 'completed', completed_at = now() where id = p_id;
    -- machine back to production after planned maintenance
    if w.downtime_id is not null and (select ended_at from public.downtime_entries where id = w.downtime_id) is null then
      perform app_private.with_grant('production.entry');
      perform public.set_machine_status(m.id, coalesce(nullif(p->>'next_status', '')::public.machine_status, 'idle'), jsonb_build_object('reason', w.work_order_number || ' completed', 'resolution', w.work_order_number || ' completed: ' || left(w.work_done, 150)));
      perform app_private.with_grant(null);
    end if;
    -- preventive schedule moves on
    if w.plan_id is not null then
      select * into pl from public.maintenance_plans where id = w.plan_id for update;
      v_date := app_private.ist_today();
      update public.maintenance_plans set last_done_at = now(),
             last_done_running_hours = case when frequency = 'running_hours' then app_private.machine_running_hours(m.id, '-infinity'::timestamptz) else last_done_running_hours end,
             next_due_date = case when frequency = 'running_hours' then null else app_private.next_due(greatest(v_date, coalesce(w.due_date, v_date)), frequency) end
       where id = pl.id;
    end if;
  elsif p_action = 'close' then
    perform app_private.require_permission('maintenance.manage');
    if w.status <> 'completed' then raise exception 'Only a completed work order can be closed.'; end if;
    v_total := app_private.wo_total_cost(w);
    v_limit := coalesce((app_private.setting_json('maintenance.cost_approval_limit', '25000'::jsonb) #>> '{}')::numeric, 25000);
    if v_total > v_limit and not public.has_permission('maintenance.cost_approve') then
      raise exception 'This work order cost ₹% (limit ₹%). A user allowed to approve maintenance costs must close it.', to_char(v_total, 'FM99,99,99,990'), to_char(v_limit, 'FM99,99,99,990') using errcode = '42501';
    end if;
    update public.maintenance_work_orders set status = 'closed', closed_at = now(), closed_by = auth.uid(),
           cost_approved_by = case when v_total > v_limit then auth.uid() end,
           labour_cost = coalesce(labour_cost, round(coalesce(labour_hours, 0) * coalesce((app_private.setting_json('maintenance.labour_rate', '0'::jsonb) #>> '{}')::numeric, 0), 2)) where id = p_id;
  elsif p_action = 'cancel' then
    perform app_private.require_permission('maintenance.manage');
    if w.status in ('completed', 'closed', 'cancelled') then raise exception 'Work order % is %.', w.work_order_number, w.status; end if;
    if w.source = 'breakdown' then raise exception 'A breakdown work order closes with its breakdown.'; end if;
    if exists (select 1 from public.maintenance_spare_usage where work_order_id = p_id) then raise exception 'Spare parts were used on this work order — complete it instead.'; end if;
    update public.maintenance_work_orders set status = 'cancelled', cancel_reason = app_private.require_reason(p->>'reason', 'cancel the work order') where id = p_id;
  else raise exception 'Unknown work order action %.', p_action;
  end if;
end $$;

create or replace function app_private.mt_post_maintenance(p_num text, p_lot public.material_lots, p_qty numeric, w public.maintenance_work_orders, p_reason text, p_approved uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.material_transactions (transaction_number, plant_id, material_id, lot_id, txn_type, bucket, quantity, machine_id, maintenance_work_order_id, txn_date, reason,
                                            approved_by, created_by, created_by_name)
  values (p_num, p_lot.plant_id, p_lot.material_id, p_lot.id, 'maintenance', 'store', p_qty, w.machine_id, w.id, now(), p_reason, p_approved, auth.uid(), app_private.current_username());
$$;
revoke execute on function app_private.mt_post_maintenance(text, public.material_lots, numeric, public.maintenance_work_orders, text, uuid) from public, anon, authenticated;

-- spare parts from store: first-in first-out over accepted batches; no negative stock unless allowed
create or replace function public.consume_spares(p_wo uuid, p_items jsonb, p_allow_negative boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare w public.maintenance_work_orders%rowtype; it jsonb; v_mat public.materials%rowtype; v_need numeric; l record; v_take numeric; num text; v_total numeric := 0;
        v_avail numeric; v_last public.material_lots%rowtype; lot public.material_lots%rowtype; n integer := 0; v_low text[] := '{}'; v_bal numeric;
begin
  select * into w from public.maintenance_work_orders where id = p_wo for update;
  if not found then raise exception 'Work order not found.'; end if;
  if not app_private.can_work_on(w) then raise exception 'This work order is assigned to someone else.' using errcode = '42501'; end if;
  if w.status not in ('in_progress', 'on_hold', 'assigned', 'open') then raise exception 'Work order % is %.', w.work_order_number, w.status; end if;
  if p_allow_negative and not public.has_permission('materials.approve') then raise exception 'Only a user allowed to approve stock can issue beyond the available stock.' using errcode = '42501'; end if;
  num := app_private.next_document_number('MAT');
  perform app_private.begin_command();
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    select * into v_mat from public.materials where id = nullif(it->>'material_id', '')::uuid;
    if not found then raise exception 'Choose the spare part.'; end if;
    if exists (select 1 from public.material_categories c where c.id = v_mat.category_id and c.is_paper) then raise exception 'Paper is not issued as a spare part.'; end if;
    v_need := nullif(it->>'quantity', '')::numeric;
    if v_need is null or v_need <= 0 then raise exception 'Enter the quantity of %.', v_mat.material_name; end if;
    select coalesce(sum(t.quantity), 0) into v_avail from public.material_transactions t join public.material_lots ml on ml.id = t.lot_id
     where t.material_id = v_mat.id and t.bucket = 'store' and ml.quality_status = 'accepted' and ml.plant_id = w.plant_id;
    if v_need > v_avail and not p_allow_negative then
      raise exception 'Only % % of % in stock.', app_private.fmt_qty(v_avail), coalesce((select code from public.units where id = v_mat.unit_id), ''), v_mat.material_name;
    end if;
    for l in select ml.*, b.qty from public.material_lots ml
               join lateral (select coalesce(sum(t.quantity), 0) as qty from public.material_transactions t where t.lot_id = ml.id and t.bucket = 'store') b on true
              where ml.material_id = v_mat.id and ml.plant_id = w.plant_id and ml.quality_status = 'accepted'
              order by ml.received_date, ml.created_at for update of ml loop
      v_last := (select x from public.material_lots x where x.id = l.id);
      exit when v_need <= 0;
      continue when l.qty <= 0;
      v_take := least(l.qty, v_need);
      select * into lot from public.material_lots where id = l.id;
      perform app_private.mt_post_maintenance(num, lot, -v_take, w, format('Maintenance %s', w.work_order_number), null);
      insert into public.maintenance_spare_usage (work_order_id, material_id, lot_id, quantity, rate, cost, transaction_number, created_by, created_by_name)
      values (w.id, v_mat.id, lot.id, v_take, lot.rate, round(v_take * coalesce(lot.rate, 0), 2), num, auth.uid(), app_private.current_username());
      v_total := v_total + round(v_take * coalesce(lot.rate, 0), 2);
      v_need := v_need - v_take;
    end loop;
    if v_need > 0 then
      -- authorised issue beyond stock goes against the latest batch (its balance goes negative)
      if v_last.id is null then raise exception '% has no stock batch to issue from. Receive it first.', v_mat.material_name; end if;
      perform app_private.mt_post_maintenance(num, v_last, -v_need, w, format('Maintenance %s — issued beyond available stock (authorised)', w.work_order_number), auth.uid());
      insert into public.maintenance_spare_usage (work_order_id, material_id, lot_id, quantity, rate, cost, transaction_number, negative_stock, created_by, created_by_name)
      values (w.id, v_mat.id, v_last.id, v_need, v_last.rate, round(v_need * coalesce(v_last.rate, 0), 2), num, true, auth.uid(), app_private.current_username());
      v_total := v_total + round(v_need * coalesce(v_last.rate, 0), 2);
    end if;
    n := n + 1;
    select coalesce(sum(t.quantity), 0) into v_bal from public.material_transactions t join public.material_lots ml on ml.id = t.lot_id
     where t.material_id = v_mat.id and t.bucket = 'store' and ml.quality_status = 'accepted' and ml.plant_id = w.plant_id;
    if v_mat.reorder_level is not null and v_bal < v_mat.reorder_level then
      v_low := v_low || v_mat.material_name;
      perform app_private.notify_once(w.plant_id, 'spare_low_stock', 'warning', format('%s below minimum stock', v_mat.material_name),
        format('%s left (minimum %s).', app_private.fmt_qty(v_bal), app_private.fmt_qty(v_mat.reorder_level)), '/inventory', 'maintenance.manage', 'material', v_mat.id);
    end if;
  end loop;
  if n = 0 then raise exception 'Add at least one spare part.'; end if;
  if w.status in ('open', 'assigned') then update public.maintenance_work_orders set status = 'in_progress', started_at = coalesce(started_at, now()) where id = w.id; end if;
  return jsonb_build_object('transaction_number', num, 'cost', v_total, 'below_minimum', to_jsonb(v_low));
end $$;

-- preventive work orders for plans falling due (once per plan and due date)
create or replace function public.generate_pm_work_orders(p_horizon integer default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare pl record; v_due date; n integer := 0; v_hrs numeric; h integer := coalesce(p_horizon, (app_private.setting_json('maintenance.pm_horizon_days', '7'::jsonb) #>> '{}')::integer, 7); v_id uuid;
begin
  if not (public.has_permission('maintenance.view') or public.has_permission('maintenance.manage')) then return 0; end if;
  for pl in select p.*, m.machine_name from public.maintenance_plans p join public.machines m on m.id = p.machine_id where p.is_active and m.is_active and public.can_access_plant(p.plant_id) loop
    if pl.frequency = 'running_hours' then
      v_hrs := app_private.machine_running_hours(pl.machine_id, '-infinity'::timestamptz) - coalesce(pl.last_done_running_hours, 0);
      continue when v_hrs < pl.running_hours_interval * 0.9;
      v_due := app_private.ist_today();
      continue when exists (select 1 from public.maintenance_work_orders w where w.plan_id = pl.id and w.status not in ('closed', 'cancelled', 'completed'));
    else
      v_due := pl.next_due_date;
      continue when v_due is null or v_due > app_private.ist_today() + h;
    end if;
    insert into public.maintenance_work_orders (work_order_number, plant_id, machine_id, source, plan_id, due_date, description, priority, assigned_to, assigned_at, status,
                                                planned_start, checklist, stop_machine)
    values (app_private.next_document_number('WO'), pl.plant_id, pl.machine_id, 'preventive', pl.id, v_due,
            pl.activity || case when pl.frequency = 'running_hours' then format(' (every %s running hours — %s run since last)', pl.running_hours_interval, round(v_hrs)) else '' end,
            case when v_due < app_private.ist_today() then 'high' else 'medium' end, pl.responsible_id, case when pl.responsible_id is not null then now() end,
            case when pl.responsible_id is not null then 'assigned' else 'open' end, (v_due::timestamp + interval '9 hours') at time zone 'Asia/Kolkata',
            (select jsonb_agg(jsonb_build_object('item', e->>'item', 'done', false, 'ok', null, 'remarks', null)) from jsonb_array_elements(pl.checklist) e), pl.stop_machine)
    on conflict do nothing
    returning id into v_id;
    if v_id is not null then n := n + 1; end if;
    v_id := null;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Breakdown commands
-- ---------------------------------------------------------------------------
create or replace function public.report_breakdown(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare m public.machines%rowtype; v_dt uuid; v_bd uuid;
begin
  if not (public.has_permission('maintenance.request') or public.has_permission('production.entry') or public.has_permission('maintenance.manage')) then
    raise exception 'You do not have permission to report breakdowns.' using errcode = '42501';
  end if;
  -- a retried request returns the breakdown it already created
  if nullif(p->>'client_request_id', '') is not null then
    select b.id into v_bd from public.machine_status_logs l join public.maintenance_breakdowns b on b.downtime_id = l.downtime_id
     where l.client_request_id = (p->>'client_request_id')::uuid limit 1;
    if v_bd is not null then return v_bd; end if;
  end if;
  select * into m from public.machines where id = nullif(p->>'machine_id', '')::uuid;
  if not found or not public.can_access_plant(m.plant_id) then raise exception 'Choose the machine.'; end if;
  if nullif(p->>'category', '') is null then raise exception 'Choose the breakdown category.'; end if;
  -- the machine may already have open downtime (reported from the production screens)
  select b.id into v_bd from public.maintenance_breakdowns b join public.downtime_entries d on d.id = b.downtime_id where b.machine_id = m.id and d.ended_at is null order by b.reported_at desc limit 1;
  if v_bd is not null then raise exception '% is already reported as broken down (%).', m.machine_name, (select breakdown_number from public.maintenance_breakdowns where id = v_bd); end if;
  if exists (select 1 from public.downtime_entries d where d.machine_id = m.id and d.ended_at is null) then
    raise exception '% already has open downtime (%). Close it on the Downtime screen first, or report it there as a breakdown.', m.machine_name,
      (select d.downtime_number || ': ' || d.reason from public.downtime_entries d where d.machine_id = m.id and d.ended_at is null limit 1);
  end if;
  perform app_private.with_grant('production.entry');
  perform public.set_machine_status(m.id, 'breakdown', jsonb_build_object('reason', app_private.require_reason(p->>'problem_description', 'report a breakdown (problem)'),
          'downtime_category', p->>'category', 'remarks', nullif(trim(p->>'production_impact'), ''), 'client_request_id', nullif(p->>'client_request_id', '')));
  perform app_private.with_grant(null);
  select id into v_dt from public.downtime_entries where machine_id = m.id and ended_at is null and kind = 'breakdown' order by started_at desc limit 1;
  update public.maintenance_breakdowns set severity = coalesce(nullif(p->>'severity', ''), severity), production_impact = nullif(trim(p->>'production_impact'), ''), reported_by = auth.uid()
   where downtime_id = v_dt returning id into v_bd;
  perform app_private.notify(m.plant_id, 'breakdown_reported', 'critical', format('Breakdown reported: %s', m.machine_name), left(trim(p->>'problem_description'), 160),
    '/maintenance/breakdowns/' || v_bd, 'maintenance.manage', 'breakdown', v_bd);
  return v_bd;
end $$;

create or replace function public.breakdown_action(p_id uuid, p_action text, p jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.maintenance_breakdowns%rowtype; m public.machines%rowtype; v_wo uuid; d public.downtime_entries%rowtype; w public.maintenance_work_orders%rowtype;
begin
  select * into b from public.maintenance_breakdowns where id = p_id for update;
  if not found or not public.can_access_plant(b.plant_id) then raise exception 'Breakdown not found.'; end if;
  select * into m from public.machines where id = b.machine_id;
  select * into d from public.downtime_entries where id = b.downtime_id;
  select * into w from public.maintenance_work_orders where breakdown_id = b.id;
  if b.status = 'closed' then raise exception 'Breakdown % is closed.', b.breakdown_number; end if;
  if p_action = 'assign' then
    perform app_private.require_permission('maintenance.manage');
    if b.status not in ('reported', 'assigned') then raise exception 'Breakdown % is already %.', b.breakdown_number, replace(b.status, '_', ' '); end if;
    if nullif(p->>'technician_id', '') is null then raise exception 'Choose the technician.'; end if;
    update public.maintenance_breakdowns set technician_id = (p->>'technician_id')::uuid, assigned_at = now(), status = 'assigned',
           severity = coalesce(nullif(p->>'severity', ''), severity) where id = p_id;
    if w.id is null then
      insert into public.maintenance_work_orders (work_order_number, plant_id, machine_id, source, breakdown_id, description, priority, status, assigned_to, assigned_at)
      values (app_private.next_document_number('WO'), b.plant_id, b.machine_id, 'breakdown', b.id, 'Breakdown ' || b.breakdown_number || ': ' || b.problem_description,
              case coalesce(nullif(p->>'severity', ''), b.severity) when 'critical' then 'urgent' when 'high' then 'high' when 'low' then 'low' else 'medium' end, 'assigned',
              (p->>'technician_id')::uuid, now())
      returning id into v_wo;
    else
      update public.maintenance_work_orders set assigned_to = (p->>'technician_id')::uuid, assigned_at = now(), status = case when status = 'open' then 'assigned' else status end where id = w.id;
      v_wo := w.id;
    end if;
    perform app_private.notify(b.plant_id, 'work_order_assigned', 'warning', format('Breakdown %s assigned to %s', b.breakdown_number, (select full_name from public.profiles where id = (p->>'technician_id')::uuid)),
      m.machine_name || ': ' || left(b.problem_description, 140), '/maintenance/breakdowns/' || p_id, 'maintenance.execute', 'breakdown', p_id);
    return;
  end if;
  if not (public.has_permission('maintenance.manage') or (public.has_permission('maintenance.execute') and b.technician_id = auth.uid())) then
    raise exception 'Only the assigned technician or the maintenance manager can update this breakdown.' using errcode = '42501';
  end if;
  if p_action = 'start_repair' then
    if b.status not in ('assigned', 'reported') then raise exception 'Breakdown % is %.', b.breakdown_number, replace(b.status, '_', ' '); end if;
    update public.maintenance_breakdowns set status = 'under_repair', repair_started_at = now(), technician_id = coalesce(technician_id, auth.uid()) where id = p_id;
    update public.maintenance_work_orders set status = 'in_progress', started_at = coalesce(started_at, now()) where breakdown_id = p_id;
  elsif p_action = 'trial_run' then
    if b.status <> 'under_repair' then raise exception 'Start the repair first.'; end if;
    update public.maintenance_breakdowns set status = 'trial_run', trial_started_at = now(), repair_notes = coalesce(nullif(trim(p->>'repair_notes'), ''), repair_notes) where id = p_id;
  elsif p_action = 'resolve' then
    if b.status not in ('under_repair', 'trial_run') then raise exception 'Start the repair first.'; end if;
    update public.maintenance_breakdowns set root_cause = app_private.require_reason(coalesce(nullif(trim(p->>'root_cause'), ''), root_cause), 'resolve the breakdown (root cause)'),
           action_taken = app_private.require_reason(coalesce(nullif(trim(p->>'action_taken'), ''), action_taken), 'resolve the breakdown (action taken)'),
           repair_notes = coalesce(nullif(trim(p->>'repair_notes'), ''), repair_notes), repair_completed_at = now(), status = 'resolved' where id = p_id;
    select * into b from public.maintenance_breakdowns where id = p_id;
    -- machine back to work: closes the downtime (downtime minutes are measured from the timestamps)
    if d.ended_at is null and m.current_status = 'breakdown' then
      perform app_private.with_grant('production.entry');
      perform public.set_machine_status(m.id, coalesce(nullif(p->>'next_status', '')::public.machine_status, 'idle'), jsonb_build_object('reason', b.breakdown_number || ' repaired', 'resolution', b.action_taken));
      perform app_private.with_grant(null);
    elsif d.ended_at is null then
      update public.downtime_entries set ended_at = now(), resolution = b.action_taken, resolved_by = auth.uid() where id = d.id;
    end if;
    update public.maintenance_work_orders set status = case when status in ('completed', 'closed') then status else 'completed' end, completed_at = coalesce(completed_at, now()),
           work_done = coalesce(work_done, b.action_taken), labour_hours = coalesce(nullif(p->>'labour_hours', '')::numeric, labour_hours,
             round(extract(epoch from (now() - coalesce(b.repair_started_at, now()))) / 3600, 2)),
           external_cost = coalesce(nullif(p->>'external_cost', '')::numeric, external_cost), other_cost = coalesce(nullif(p->>'other_cost', '')::numeric, other_cost)
     where breakdown_id = p_id;
  elsif p_action = 'close' then
    perform app_private.require_permission('maintenance.manage');
    if b.status <> 'resolved' then raise exception 'Resolve the breakdown before closing it.'; end if;
    update public.maintenance_breakdowns set status = 'closed', closed_at = now(), closed_by = auth.uid() where id = p_id;
    select * into w from public.maintenance_work_orders where breakdown_id = p_id;
    if w.id is not null and w.status = 'completed' then perform public.work_order_action(w.id, 'close', '{}'::jsonb); end if;
  else raise exception 'Unknown breakdown action %.', p_action;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Alerts: PM due / overdue, work orders overdue (generates due PM work orders first)
-- ---------------------------------------------------------------------------
create or replace function public.run_maintenance_alerts()
returns integer language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
  if not public.has_permission('maintenance.view') then return 0; end if;
  n := public.generate_pm_work_orders(null);
  for r in select w.*, m.machine_name from public.maintenance_work_orders w join public.machines m on m.id = w.machine_id
            where w.source = 'preventive' and w.status in ('open', 'assigned', 'on_hold') and w.due_date <= app_private.ist_today() and public.can_access_plant(w.plant_id) loop
    perform app_private.notify_once(r.plant_id, case when r.due_date < app_private.ist_today() then 'pm_overdue' else 'pm_due' end,
      case when r.due_date < app_private.ist_today() then 'critical' else 'warning' end,
      format('Preventive maintenance %s: %s', case when r.due_date < app_private.ist_today() then 'overdue' else 'due today' end, r.machine_name), left(r.description, 160),
      '/maintenance/work-orders/' || r.id, 'maintenance.manage', 'work_order', r.id);
    n := n + 1;
  end loop;
  for r in select w.*, m.machine_name from public.maintenance_work_orders w join public.machines m on m.id = w.machine_id
            where w.source <> 'preventive' and w.status in ('open', 'assigned', 'in_progress', 'on_hold') and w.planned_end < now() and public.can_access_plant(w.plant_id) loop
    perform app_private.notify_once(r.plant_id, 'work_order_overdue', 'warning', format('Work order %s is overdue', r.work_order_number), r.machine_name || ': ' || left(r.description, 140),
      '/maintenance/work-orders/' || r.id, 'maintenance.manage', 'work_order', r.id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Machine availability, MTBF, MTTR (planned maintenance kept apart from breakdowns)
-- ---------------------------------------------------------------------------
create or replace function public.maintenance_machine_stats(p_from date, p_to date, p jsonb default '{}'::jsonb)
returns table (machine_id uuid, machine_name text, machine_category text, is_production boolean, scheduled_hours numeric, running_hours numeric, breakdown_hours numeric,
               planned_maintenance_hours numeric, unplanned_downtime_hours numeric, breakdowns bigint, repaired_breakdowns bigint, available_hours numeric,
               availability_pct numeric, mtbf_hours numeric, mttr_hours numeric, oee_pct numeric, oee_note text)
language plpgsql stable security definer set search_path = '' as $$
declare w tstzmultirange; pl uuid := app_private.my_plant(); ext tstzrange; v_sched numeric;
begin
  if not (public.has_permission('maintenance.view') or public.has_permission('quality.view')) then raise exception 'You do not have permission to view maintenance.' using errcode = '42501'; end if;
  w := app_private.work_windows(pl, p_from, p_to, null);
  ext := tstzrange(lower(w), upper(w), '[)');
  v_sched := round(app_private.mr_minutes(w) / 60, 1);
  perform set_config('app.analytics_eval', 'on', true);
  return query
  with ms as (
    select m.* from public.machines m where m.is_active and public.can_access_plant(m.plant_id) and (nullif(p->>'machine_id', '') is null or m.id = (p->>'machine_id')::uuid)
  ), dt as (
    select d.machine_id, d.kind, app_private.mr_minutes(tstzmultirange(tstzrange(d.started_at, coalesce(d.ended_at, now()), '[)')) * w) as mins,
           d.started_at, d.ended_at
      from public.downtime_entries d where d.machine_id in (select id from ms) and ext is not null and tstzrange(d.started_at, coalesce(d.ended_at, now()), '[)') && ext
  ), agg as (
    select x.machine_id, coalesce(sum(x.mins) filter (where x.kind = 'breakdown'), 0) as bd, coalesce(sum(x.mins) filter (where x.kind = 'maintenance'), 0) as pm,
           coalesce(sum(x.mins) filter (where x.kind = 'other'), 0) as other_dt,
           count(*) filter (where x.kind = 'breakdown' and x.started_at::date between p_from and p_to) as n_bd,
           count(*) filter (where x.kind = 'breakdown' and x.ended_at is not null and x.started_at::date between p_from and p_to) as n_rep,
           avg(extract(epoch from (x.ended_at - x.started_at)) / 3600) filter (where x.kind = 'breakdown' and x.ended_at is not null and x.started_at::date between p_from and p_to) as mttr
      from dt x group by x.machine_id
  ), run as (
    select ms.id, round(app_private.mr_minutes(coalesce((
             select range_agg(tstzrange(l.changed_at, coalesce(l.nxt, now()), '[)')) from (
               select ll.changed_at, ll.to_status, lead(ll.changed_at) over (order by ll.changed_at, ll.id) as nxt from public.machine_status_logs ll where ll.machine_id = ms.id) l
              where l.to_status = 'running'), '{}'::tstzmultirange) * w) / 60, 1) as hrs
      from ms
  ), oee as (
    select a.machine_id, a.oee_pct, a.oee_note from public.analytics_machine_performance(p_from, p_to, '{}'::jsonb) a
  )
  select ms.id, ms.machine_name, ms.machine_category, ms.is_production, v_sched, coalesce(run.hrs, 0),
         round(coalesce(agg.bd, 0) / 60, 1), round(coalesce(agg.pm, 0) / 60, 1), round((coalesce(agg.bd, 0) + coalesce(agg.other_dt, 0)) / 60, 1),
         coalesce(agg.n_bd, 0), coalesce(agg.n_rep, 0), round(greatest(v_sched - coalesce(agg.pm, 0) / 60, 0), 1),
         case when v_sched - coalesce(agg.pm, 0) / 60 > 0 then round(greatest(v_sched - coalesce(agg.pm, 0) / 60 - (coalesce(agg.bd, 0) + coalesce(agg.other_dt, 0)) / 60, 0) / (v_sched - coalesce(agg.pm, 0) / 60) * 100, 1) end,
         case when coalesce(agg.n_bd, 0) > 0 then round(coalesce(run.hrs, 0) / agg.n_bd, 1) end,
         round(agg.mttr::numeric, 2),
         case when ms.is_production then oee.oee_pct end,
         case when not ms.is_production then 'Not a production machine' when oee.oee_pct is null then coalesce(oee.oee_note, 'Insufficient data') end
    from ms left join agg on agg.machine_id = ms.id left join run on run.id = ms.id left join oee on oee.machine_id = ms.id
   order by ms.is_production desc, ms.machine_name;
end $$;

create or replace function public.maintenance_dashboard(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not public.has_permission('maintenance.view') then raise exception 'You do not have permission to view maintenance.' using errcode = '42501'; end if;
  select jsonb_build_object(
    'machines', (select count(*) from public.machines m where m.is_active and public.can_access_plant(m.plant_id)),
    'machines_down', (select count(*) from public.machines m where m.is_active and m.current_status in ('breakdown', 'maintenance') and public.can_access_plant(m.plant_id)),
    'open_breakdowns', (select count(*) from public.maintenance_breakdowns b where b.status not in ('resolved', 'closed') and public.can_access_plant(b.plant_id)),
    'breakdowns_period', (select count(*) from public.maintenance_breakdowns b where b.reported_at::date between p_from and p_to and public.can_access_plant(b.plant_id)),
    'pm_due', (select count(*) from public.maintenance_work_orders w where w.source = 'preventive' and w.status in ('open', 'assigned', 'in_progress', 'on_hold') and w.due_date <= app_private.ist_today() + 1 and public.can_access_plant(w.plant_id)),
    'pm_overdue', (select count(*) from public.maintenance_work_orders w where w.source = 'preventive' and w.status in ('open', 'assigned', 'in_progress', 'on_hold') and w.due_date < app_private.ist_today() and public.can_access_plant(w.plant_id)),
    'pm_done_period', (select count(*) from public.maintenance_work_orders w where w.source = 'preventive' and w.status in ('completed', 'closed') and w.completed_at::date between p_from and p_to and public.can_access_plant(w.plant_id)),
    'open_work_orders', (select count(*) from public.maintenance_work_orders w where w.status in ('open', 'assigned', 'in_progress', 'on_hold') and public.can_access_plant(w.plant_id)),
    'overdue_work_orders', (select count(*) from public.maintenance_work_orders w where w.status in ('open', 'assigned', 'in_progress', 'on_hold')
                              and (w.planned_end < now() or (w.source = 'preventive' and w.due_date < app_private.ist_today())) and public.can_access_plant(w.plant_id)),
    'low_spares', (select count(*) from public.materials m join public.material_categories c on c.id = m.category_id
                    where c.is_spare and m.is_active and m.reorder_level is not null and public.can_access_plant(m.plant_id)
                      and coalesce((select sum(t.quantity) from public.material_transactions t join public.material_lots l on l.id = t.lot_id where t.material_id = m.id and t.bucket = 'store' and l.quality_status = 'accepted'), 0) < m.reorder_level),
    'cost_period', (select coalesce(sum(app_private.wo_total_cost(w)), 0) from public.maintenance_work_orders w where w.status in ('completed', 'closed') and w.completed_at::date between p_from and p_to and public.can_access_plant(w.plant_id)),
    'downtime_hours', (select coalesce(round(sum(extract(epoch from (coalesce(d.ended_at, now()) - d.started_at)) / 3600)::numeric, 1), 0) from public.downtime_entries d
                        where d.kind = 'breakdown' and d.started_at::date between p_from and p_to and public.can_access_plant(d.plant_id))
  ) into r;
  return r;
end $$;

-- ---------------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------------
create or replace view public.v_maintenance_machines as
select m.id, m.machine_code, m.machine_name, m.machine_type, m.department, m.machine_category, m.location, m.manufacturer, m.model, m.serial_number, m.installation_date,
       m.commissioning_date, m.criticality, m.responsible_department, m.maintenance_owner_id, mo.full_name as maintenance_owner_name, m.default_operator_id,
       op.employee_name as operator_name, m.current_status, m.status_changed_at, m.status_reason, m.is_active, m.is_production, pr.process_name, m.plant_id,
       (select count(*) from public.maintenance_plans p where p.machine_id = m.id and p.is_active) as active_plans,
       (select min(w.due_date) from public.maintenance_work_orders w where w.machine_id = m.id and w.source = 'preventive' and w.status in ('open', 'assigned', 'in_progress', 'on_hold')) as next_pm_due,
       (select count(*) from public.maintenance_breakdowns b where b.machine_id = m.id and b.reported_at > now() - interval '90 days') as breakdowns_90d,
       (select max(b.reported_at) from public.maintenance_breakdowns b where b.machine_id = m.id) as last_breakdown_at
  from public.machines m
  left join public.profiles mo on mo.id = m.maintenance_owner_id left join public.operators op on op.id = m.default_operator_id
  left join public.processes pr on pr.id = m.process_id
 where (public.has_permission('maintenance.view') or public.has_permission('machines.view')) and public.can_access_plant(m.plant_id);

create or replace view public.v_maintenance_plans as
select p.*, m.machine_name, m.machine_category, r.full_name as responsible_name,
       case when p.frequency = 'running_hours' then round(app_private.machine_running_hours(p.machine_id, '-infinity'::timestamptz) - coalesce(p.last_done_running_hours, 0), 1) end as running_hours_since,
       (p.frequency <> 'running_hours' and p.next_due_date < app_private.ist_today()) as is_overdue
  from public.maintenance_plans p join public.machines m on m.id = p.machine_id left join public.profiles r on r.id = p.responsible_id
 where public.has_permission('maintenance.view') and public.can_access_plant(p.plant_id);

create or replace view public.v_maintenance_breakdowns as
select b.*, m.machine_name, m.machine_category, m.criticality, t.full_name as technician_name, rb.full_name as reported_by_name, d.downtime_number, d.started_at as downtime_started_at,
       d.ended_at as downtime_ended_at,
       round(extract(epoch from (coalesce(d.ended_at, now()) - d.started_at)) / 60, 0) as downtime_minutes,
       round(extract(epoch from (b.repair_started_at - b.reported_at)) / 60, 0) as response_minutes,
       round(extract(epoch from (coalesce(b.repair_completed_at, case when b.repair_started_at is not null then now() end) - b.repair_started_at)) / 60, 0) as repair_minutes,
       w.id as work_order_id, w.work_order_number, (select coalesce(sum(u.cost), 0) from public.maintenance_spare_usage u where u.work_order_id = w.id) as spare_cost,
       case when w.id is not null then app_private.wo_total_cost(w) else 0 end as total_cost
  from public.maintenance_breakdowns b join public.machines m on m.id = b.machine_id join public.downtime_entries d on d.id = b.downtime_id
  left join public.profiles t on t.id = b.technician_id left join public.profiles rb on rb.id = b.reported_by
  left join public.maintenance_work_orders w on w.breakdown_id = b.id
 where public.has_permission('maintenance.view') and public.can_access_plant(b.plant_id);

create or replace view public.v_maintenance_work_orders as
select w.*, m.machine_name, m.machine_category, a.full_name as assigned_to_name, p.plan_number, p.frequency, b.breakdown_number,
       app_private.wo_spare_cost(w.id) as spare_cost,
       app_private.wo_labour_cost(w) as labour_cost_effective,
       app_private.wo_total_cost(w) as total_cost,
       (w.status in ('open', 'assigned', 'in_progress', 'on_hold') and (w.planned_end < now() or (w.source = 'preventive' and w.due_date < app_private.ist_today()))) as is_overdue,
       (select count(*) from jsonb_array_elements(w.checklist) e where coalesce((e->>'done')::boolean, false)) as checklist_done,
       jsonb_array_length(w.checklist) as checklist_total,
       case when w.downtime_id is not null then (select round(extract(epoch from (coalesce(d.ended_at, now()) - d.started_at)) / 60, 0) from public.downtime_entries d where d.id = w.downtime_id) end as planned_downtime_minutes
  from public.maintenance_work_orders w join public.machines m on m.id = w.machine_id left join public.profiles a on a.id = w.assigned_to
  left join public.maintenance_plans p on p.id = w.plan_id left join public.maintenance_breakdowns b on b.id = w.breakdown_id
 where public.has_permission('maintenance.view') and public.can_access_plant(w.plant_id);

create or replace view public.v_maintenance_spare_usage as
select u.*, w.work_order_number, w.machine_id, m.machine_name, w.source, mt.material_name, c.name as category_name, l.lot_number, un.code as unit_code
  from public.maintenance_spare_usage u join public.maintenance_work_orders w on w.id = u.work_order_id join public.machines m on m.id = w.machine_id
  join public.materials mt on mt.id = u.material_id left join public.material_categories c on c.id = mt.category_id left join public.material_lots l on l.id = u.lot_id
  left join public.units un on un.id = mt.unit_id
 where public.has_permission('maintenance.view') and public.can_access_plant(w.plant_id);

create or replace view public.v_spare_parts as
select m.id, m.material_name, m.description, c.name as category_name, c.code as category_code, u.code as unit_code, m.reorder_level as minimum_stock, m.attributes,
       coalesce(s.qty, 0) as available_quantity, s.last_rate, s.supplier_name, s.location, m.plant_id,
       (m.reorder_level is not null and coalesce(s.qty, 0) < m.reorder_level) as below_minimum
  from public.materials m join public.material_categories c on c.id = m.category_id left join public.units u on u.id = m.unit_id
  left join lateral (select sum(t.quantity) filter (where l.quality_status = 'accepted') as qty,
                            (array_agg(l.rate order by l.received_date desc, l.created_at desc, l.lot_number desc))[1] as last_rate,
                            (array_agg(l.supplier_name order by l.received_date desc, l.created_at desc, l.lot_number desc))[1] as supplier_name,
                            (array_agg(loc.location_name order by l.received_date desc, l.created_at desc, l.lot_number desc))[1] as location
                       from public.material_lots l left join public.material_transactions t on t.lot_id = l.id and t.bucket = 'store'
                       left join public.rm_storage_locations loc on loc.id = l.storage_location_id
                      where l.material_id = m.id) s on true
 where c.is_spare and m.is_active and (public.has_permission('maintenance.view') or public.has_permission('materials.view')) and public.can_access_plant(m.plant_id);

-- machine history: breakdowns, work orders and downtime in one list
create or replace view public.v_machine_maintenance_history as
select b.machine_id, b.reported_at as at, 'breakdown'::text as kind, b.breakdown_number as reference, b.problem_description as description, b.status,
       b.technician_name as person, b.downtime_minutes as minutes, b.total_cost as cost, b.id as record_id
  from public.v_maintenance_breakdowns b
union all
select w.machine_id, coalesce(w.completed_at, w.started_at, w.created_at), case when w.source = 'preventive' then 'preventive' else 'work_order' end, w.work_order_number, w.description, w.status,
       w.assigned_to_name, w.planned_downtime_minutes, w.total_cost, w.id
  from public.v_maintenance_work_orders w where w.source <> 'breakdown';

-- ---------------------------------------------------------------------------
-- Security
-- ---------------------------------------------------------------------------
do $$
declare t text; v text; f text;
begin
  foreach t in array array['maintenance_plans', 'maintenance_breakdowns', 'maintenance_work_orders', 'maintenance_spare_usage'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.has_permission(''maintenance.view'')) and public.can_access_plant(%s))',
                   t || '_select', t, case when t = 'maintenance_spare_usage' then '(select w.plant_id from public.maintenance_work_orders w where w.id = work_order_id)' else 'plant_id' end);
  end loop;
  foreach v in array array['v_maintenance_machines', 'v_maintenance_plans', 'v_maintenance_breakdowns', 'v_maintenance_work_orders', 'v_maintenance_spare_usage', 'v_spare_parts', 'v_machine_maintenance_history'] loop
    execute format('revoke all on public.%I from anon', v);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
  foreach f in array array['public.save_maintenance_machine(uuid, jsonb)', 'public.save_maintenance_plan(uuid, jsonb)', 'public.save_work_order(uuid, jsonb)',
      'public.work_order_action(uuid, text, jsonb)', 'public.consume_spares(uuid, jsonb, boolean)', 'public.generate_pm_work_orders(integer)', 'public.report_breakdown(jsonb)',
      'public.breakdown_action(uuid, text, jsonb)', 'public.run_maintenance_alerts()', 'public.maintenance_machine_stats(date, date, jsonb)', 'public.maintenance_dashboard(date, date)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['app_private.machines_utility_flag()', 'app_private.downtime_to_breakdown()', 'app_private.downtime_end_to_breakdown()', 'app_private.next_due(date, text)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['app_private.machine_running_hours(uuid, timestamptz, timestamptz)', 'app_private.wo_spare_cost(uuid)', 'app_private.wo_total_cost(public.maintenance_work_orders)', 'app_private.wo_labour_cost(public.maintenance_work_orders)',
      'app_private.can_work_on(public.maintenance_work_orders)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- People to choose as CAPA owner / responsible person / technician (names only)
-- ---------------------------------------------------------------------------
create or replace function public.qm_people(p_kind text default 'all')
returns table (id uuid, full_name text, role_name text)
language sql stable security definer set search_path = '' as $$
  select p.id, coalesce(nullif(trim(p.full_name), ''), p.email) as full_name, r.name as role_name
    from public.profiles p left join public.roles r on r.id = p.role_id
   where p.is_active
     and (public.has_permission('quality.view') or public.has_permission('quality.raise') or public.has_permission('maintenance.view') or public.has_permission('maintenance.request'))
     and (p.plant_id is null or public.can_access_plant(p.plant_id))
     and (p_kind = 'all'
          or r.code = 'super_admin'
          or exists (select 1 from public.role_permissions rp join public.permissions pm on pm.id = rp.permission_id
                      where rp.role_id = p.role_id and pm.code = case p_kind when 'technician' then 'maintenance.execute' when 'quality' then 'quality.inspect' else p_kind end))
   order by 2
$$;
revoke execute on function public.qm_people(text) from public, anon;
grant execute on function public.qm_people(text) to authenticated;
