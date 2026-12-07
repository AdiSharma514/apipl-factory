-- =============================================================================
-- APIPL — Phase 2: Production Planning & Job Management
-- Migration 7: customer orders, production jobs, routing (job operations),
-- machine assignments, planning change log, attachments, read views, commands.
--
-- Design:
--  * Reads go through RLS-protected tables and permission-filtered views.
--  * ALL writes to planning tables go through SECURITY DEFINER command
--    functions (save_sales_order, create_production_jobs, save_job_route,
--    assign_operation, ...). Each checks permissions explicitly and runs in
--    one transaction. Direct INSERT/UPDATE/DELETE is not granted to API roles.
--  * Triggers enforce the invariants a second time (quantity limits, active
--    machines, no overlaps, completed operations immutable, WIP readiness).
--  * Calculated balances are never stored as editable values; they come from
--    views.
-- =============================================================================

create extension if not exists btree_gist with schema extensions;

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
create type public.order_status      as enum ('draft', 'confirmed', 'in_production', 'partially_completed', 'completed', 'cancelled');
create type public.order_item_status as enum ('open', 'cancelled');
create type public.job_status        as enum ('draft', 'ready_for_planning', 'planned', 'partially_started', 'in_production', 'on_hold', 'completed', 'cancelled');
create type public.job_priority      as enum ('low', 'normal', 'high', 'urgent');
create type public.operation_status  as enum ('pending', 'ready', 'in_progress', 'completed', 'skipped', 'cancelled');
create type public.operation_input   as enum ('previous_operation', 'independent', 'stock');
create type public.assignment_status as enum ('scheduled', 'in_progress', 'completed', 'reassigned', 'cancelled');

-- -----------------------------------------------------------------------------
-- New permissions (approval rights) + role matrix additions
-- -----------------------------------------------------------------------------
insert into public.permissions (code, module, description, sort_order) values
  ('orders.approve',   'Sales Orders',        'Confirm/cancel orders and approve quantity exceptions', 202),
  ('planning.approve', 'Production Planning', 'Approve restricted planning changes (route change after planning, reassignment, overlaps, job cancellation)', 213)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from (values
  ('manager', 'orders.approve'), ('manager', 'planning.approve'),
  ('dispatch_entry', 'orders.view'), ('dispatch_entry', 'planning.view')
) as m(role_code, perm_code)
join public.roles r on r.code = m.role_code
join public.permissions p on p.code = m.perm_code
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create or replace function app_private.require_permission(code text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.has_permission(code) then
    raise exception 'You do not have permission to perform this action (%).', code using errcode = '42501';
  end if;
end;
$$;

create or replace function app_private.require_reason(reason text, what text)
returns text language plpgsql immutable as $$
begin
  if reason is null or length(trim(reason)) < 3 then
    raise exception 'A reason is required to %.', what using errcode = '22023';
  end if;
  return trim(reason);
end;
$$;

create or replace function app_private.current_username()
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(full_name, ''), email) from public.profiles where id = auth.uid();
$$;

-- Indian financial year (April–March) in IST, e.g. 2627 for FY 2026-27
create or replace function app_private.fiscal_year_code(ts timestamptz default now())
returns text language sql stable as $$
  select case
           when extract(month from (ts at time zone 'Asia/Kolkata')) >= 4
             then lpad(((extract(year from (ts at time zone 'Asia/Kolkata'))::int) % 100)::text, 2, '0')
                  || lpad(((extract(year from (ts at time zone 'Asia/Kolkata'))::int + 1) % 100)::text, 2, '0')
           else lpad(((extract(year from (ts at time zone 'Asia/Kolkata'))::int - 1) % 100)::text, 2, '0')
                  || lpad(((extract(year from (ts at time zone 'Asia/Kolkata'))::int) % 100)::text, 2, '0')
         end;
$$;

create table public.document_counters (
  prefix       text not null,
  fiscal_year  text not null,
  last_value   integer not null default 0,
  primary key (prefix, fiscal_year)
);

-- Gap-free per-year numbering, safe under concurrency (row lock on counter)
create or replace function app_private.next_document_number(p_prefix text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  fy  text := app_private.fiscal_year_code();
  val integer;
begin
  insert into public.document_counters as c (prefix, fiscal_year, last_value)
  values (p_prefix, fy, 1)
  on conflict (prefix, fiscal_year) do update set last_value = c.last_value + 1
  returning last_value into val;
  return format('%s-%s-%s', p_prefix, fy, lpad(val::text, 4, '0'));
end;
$$;

-- =============================================================================
-- Tables
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Customer orders
-- -----------------------------------------------------------------------------
create table public.sales_orders (
  id                  uuid primary key default gen_random_uuid(),
  plant_id            uuid not null default public.current_plant_id() references public.plants (id) on delete restrict,
  order_number        text not null,
  customer_id         uuid not null references public.customers (id) on delete restrict,
  customer_po_number  text not null check (length(trim(customer_po_number)) between 1 and 60),
  po_date             date,
  order_date          date not null default ((now() at time zone 'Asia/Kolkata')::date),
  delivery_date       date,
  payment_terms       text,
  status              public.order_status not null default 'draft',
  remarks             text,
  confirmed_at        timestamptz,
  confirmed_by        uuid references public.profiles (id) on delete set null,
  cancelled_reason    text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,
  updated_by          uuid references public.profiles (id) on delete set null,
  check (po_date is null or po_date <= order_date + 30),
  check (delivery_date is null or delivery_date >= order_date)
);
create unique index sales_orders_number_key on public.sales_orders (order_number);
create unique index sales_orders_customer_po_key on public.sales_orders (customer_id, lower(customer_po_number)) where status <> 'cancelled';
create index sales_orders_customer_idx on public.sales_orders (customer_id);
create index sales_orders_status_idx on public.sales_orders (plant_id, status);
create index sales_orders_delivery_idx on public.sales_orders (delivery_date);
create index sales_orders_po_trgm on public.sales_orders using gin (customer_po_number extensions.gin_trgm_ops);

-- -----------------------------------------------------------------------------
-- Order items (specification is a snapshot taken from the product)
-- -----------------------------------------------------------------------------
create table public.order_items (
  id                uuid primary key default gen_random_uuid(),
  sales_order_id    uuid not null references public.sales_orders (id) on delete cascade,
  line_no           integer not null check (line_no > 0),
  product_id        uuid not null references public.products (id) on delete restrict,
  description       text,
  length            numeric(10, 2) check (length is null or length > 0),
  width             numeric(10, 2) check (width is null or width > 0),
  height            numeric(10, 2) check (height is null or height >= 0),
  dimension_unit    text not null default 'mm' check (dimension_unit in ('mm', 'cm', 'inch')),
  ply               smallint not null check (ply in (3, 5, 7)),
  gsm_config        text,
  bf_config         text,
  board_spec        text,
  ordered_quantity  numeric(14, 3) not null check (ordered_quantity > 0),
  unit_id           uuid references public.units (id) on delete restrict,
  delivery_date     date,
  remarks           text,
  status            public.order_item_status not null default 'open',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references public.profiles (id) on delete set null,
  updated_by        uuid references public.profiles (id) on delete set null
);
create unique index order_items_line_key on public.order_items (sales_order_id, line_no);
create index order_items_product_idx on public.order_items (product_id);

-- -----------------------------------------------------------------------------
-- Production jobs
-- -----------------------------------------------------------------------------
create table public.production_jobs (
  id                        uuid primary key default gen_random_uuid(),
  plant_id                  uuid not null references public.plants (id) on delete restrict,
  job_number                text not null,
  order_item_id             uuid not null references public.order_items (id) on delete restrict,
  sales_order_id            uuid not null references public.sales_orders (id) on delete restrict,  -- derived from item by trigger
  customer_id               uuid not null references public.customers (id) on delete restrict,     -- derived from order by trigger
  product_id                uuid not null references public.products (id) on delete restrict,      -- derived from item by trigger
  specification             jsonb not null,  -- immutable snapshot of the item/product spec at job creation
  planned_quantity          numeric(14, 3) not null check (planned_quantity > 0),
  unit_id                   uuid references public.units (id) on delete restrict,
  priority                  public.job_priority not null default 'normal',
  status                    public.job_status not null default 'draft',
  status_before_hold        public.job_status,
  planned_start_at          timestamptz,
  expected_completion_at    timestamptz,
  delivery_date             date,
  actual_start_at           timestamptz,   -- Phase 3
  actual_completion_at      timestamptz,   -- Phase 3
  remarks                   text,
  source_job_id             uuid references public.production_jobs (id) on delete set null,
  original_route            jsonb,         -- route as it was when first planned
  quantity_exception_reason text,
  exception_approved_by     uuid references public.profiles (id) on delete set null,
  exception_approved_at     timestamptz,
  hold_reason               text,
  cancel_reason             text,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  created_by                uuid references public.profiles (id) on delete set null,
  updated_by                uuid references public.profiles (id) on delete set null,
  check (expected_completion_at is null or planned_start_at is null or expected_completion_at >= planned_start_at)
);
create unique index production_jobs_number_key on public.production_jobs (job_number);
create index production_jobs_item_idx on public.production_jobs (order_item_id);
create index production_jobs_order_idx on public.production_jobs (sales_order_id);
create index production_jobs_customer_idx on public.production_jobs (customer_id);
create index production_jobs_product_idx on public.production_jobs (product_id);
create index production_jobs_status_idx on public.production_jobs (plant_id, status);
create index production_jobs_delivery_idx on public.production_jobs (delivery_date);

-- -----------------------------------------------------------------------------
-- Job operations (the production route)
-- -----------------------------------------------------------------------------
create table public.job_operations (
  id                 uuid primary key default gen_random_uuid(),
  production_job_id  uuid not null references public.production_jobs (id) on delete cascade,
  process_id         uuid not null references public.processes (id) on delete restrict,
  operation_sequence integer not null check (operation_sequence > 0),
  is_mandatory       boolean not null default true,
  input_source       public.operation_input not null default 'previous_operation',
  planned_quantity   numeric(14, 3) check (planned_quantity is null or planned_quantity > 0),
  planned_start_at   timestamptz,
  planned_end_at     timestamptz,
  actual_start_at    timestamptz,                         -- Phase 3
  actual_end_at      timestamptz,                         -- Phase 3
  accepted_quantity  numeric(14, 3) not null default 0 check (accepted_quantity >= 0),  -- Phase 3
  rejected_quantity  numeric(14, 3) not null default 0 check (rejected_quantity >= 0),  -- Phase 3
  status             public.operation_status not null default 'pending',
  instructions       text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references public.profiles (id) on delete set null,
  updated_by         uuid references public.profiles (id) on delete set null,
  check (planned_end_at is null or planned_start_at is null or planned_end_at >= planned_start_at)
);
-- sequence unique among active operations; cancelled operations keep their old number for history
create unique index job_operations_seq_key on public.job_operations (production_job_id, operation_sequence)
  where status not in ('cancelled');
create index job_operations_job_idx on public.job_operations (production_job_id);
create index job_operations_process_idx on public.job_operations (process_id);

-- -----------------------------------------------------------------------------
-- Machine assignments (schedule)
-- -----------------------------------------------------------------------------
create table public.machine_assignments (
  id                  uuid primary key default gen_random_uuid(),
  plant_id            uuid not null references public.plants (id) on delete restrict,
  job_operation_id    uuid not null references public.job_operations (id) on delete cascade,
  machine_id          uuid not null references public.machines (id) on delete restrict,
  operator_id         uuid references public.operators (id) on delete restrict,
  scheduled_start_at  timestamptz not null,
  scheduled_end_at    timestamptz not null,
  actual_start_at     timestamptz,   -- Phase 3
  actual_end_at       timestamptz,   -- Phase 3
  assignment_status   public.assignment_status not null default 'scheduled',
  allow_overlap       boolean not null default false,
  overlap_reason      text,
  remarks             text,
  ended_reason        text,          -- why it was reassigned / cancelled
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,   -- = assigned_by
  updated_by          uuid references public.profiles (id) on delete set null,
  check (scheduled_end_at > scheduled_start_at),
  check (not allow_overlap or overlap_reason is not null),
  -- No two active assignments on the same machine may overlap, unless explicitly permitted
  constraint machine_assignments_no_overlap exclude using gist (
    machine_id with =,
    tstzrange(scheduled_start_at, scheduled_end_at, '[)') with &&
  ) where (assignment_status in ('scheduled', 'in_progress') and not allow_overlap)
);
-- one active assignment per operation at a time
create unique index machine_assignments_active_op_key on public.machine_assignments (job_operation_id)
  where assignment_status in ('scheduled', 'in_progress');
create index machine_assignments_machine_time_idx on public.machine_assignments (machine_id, scheduled_start_at);
create index machine_assignments_plant_time_idx on public.machine_assignments (plant_id, scheduled_start_at);
create index machine_assignments_operator_idx on public.machine_assignments (operator_id);

-- -----------------------------------------------------------------------------
-- Planning change log (append-only, business-level history with reasons)
-- -----------------------------------------------------------------------------
create table public.planning_change_logs (
  id               bigint generated always as identity primary key,
  plant_id         uuid references public.plants (id) on delete set null,
  entity_type      text not null check (entity_type in ('sales_order', 'order_item', 'production_job', 'job_operation', 'machine_assignment')),
  entity_id        uuid not null,
  production_job_id uuid,  -- for fast job history
  sales_order_id    uuid,  -- for fast order history
  change_type      text not null,
  old_value        jsonb,
  new_value        jsonb,
  change_reason    text,
  changed_by       uuid,
  changed_by_name  text,
  changed_at       timestamptz not null default now()
);
create index planning_change_logs_entity_idx on public.planning_change_logs (entity_type, entity_id, changed_at desc);
create index planning_change_logs_job_idx on public.planning_change_logs (production_job_id, changed_at desc);
create index planning_change_logs_order_idx on public.planning_change_logs (sales_order_id, changed_at desc);

create trigger planning_change_logs_immutable
  before update or delete on public.planning_change_logs
  for each row execute function app_private.prevent_audit_modification();
create trigger planning_change_logs_no_truncate
  before truncate on public.planning_change_logs
  for each statement execute function app_private.prevent_audit_modification();

create or replace function app_private.log_planning_change(
  p_entity_type text, p_entity_id uuid, p_change_type text, p_old jsonb, p_new jsonb, p_reason text,
  p_job_id uuid default null, p_order_id uuid default null, p_plant_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.planning_change_logs
    (plant_id, entity_type, entity_id, production_job_id, sales_order_id, change_type, old_value, new_value, change_reason, changed_by, changed_by_name)
  values
    (coalesce(p_plant_id, public.current_plant_id()), p_entity_type, p_entity_id, p_job_id, p_order_id, p_change_type,
     p_old, p_new, p_reason, auth.uid(), coalesce(app_private.current_username(), 'system'));
end;
$$;

-- -----------------------------------------------------------------------------
-- Attachments (files live in Supabase Storage bucket "planning-documents")
-- -----------------------------------------------------------------------------
create table public.document_attachments (
  id            uuid primary key default gen_random_uuid(),
  plant_id      uuid not null default public.current_plant_id() references public.plants (id) on delete restrict,
  entity_type   text not null check (entity_type in ('sales_order', 'production_job')),
  entity_id     uuid not null,
  storage_path  text not null,
  file_name     text not null check (length(file_name) between 1 and 255),
  mime_type     text,
  size_bytes    bigint check (size_bytes is null or size_bytes between 0 and 26214400),
  description   text,
  created_at    timestamptz not null default now(),
  created_by    uuid references public.profiles (id) on delete set null
);
create unique index document_attachments_path_key on public.document_attachments (storage_path);
create index document_attachments_entity_idx on public.document_attachments (entity_type, entity_id);

-- =============================================================================
-- Trigger functions (invariants enforced for every write path)
-- =============================================================================

create or replace function app_private.sales_orders_before()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.order_number := app_private.next_document_number('SO');
    new.status := 'draft';
  else
    new.order_number := old.order_number;
    new.plant_id := old.plant_id;
    if old.status in ('confirmed', 'in_production', 'partially_completed', 'completed') and new.customer_id <> old.customer_id then
      raise exception 'The customer of a confirmed order cannot be changed.';
    end if;
  end if;
  if not exists (select 1 from public.customers c where c.id = new.customer_id and (c.is_active or (tg_op = 'UPDATE' and new.customer_id = old.customer_id))) then
    raise exception 'Customer is inactive or does not exist.';
  end if;
  return new;
end;
$$;

-- Fill specification snapshot from the product when not supplied; protect job-linked quantities
create or replace function app_private.order_items_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  p public.products%rowtype;
  job_qty numeric;
begin
  if tg_op = 'INSERT' or new.product_id <> old.product_id then
    select * into p from public.products where id = new.product_id;
    if not found or not p.is_active then
      raise exception 'Product is inactive or does not exist.';
    end if;
    if tg_op = 'UPDATE' and exists (select 1 from public.production_jobs j where j.order_item_id = old.id) then
      raise exception 'The product of an item that already has jobs cannot be changed.';
    end if;
    new.description    := coalesce(nullif(trim(new.description), ''), p.product_name);
    new.length         := coalesce(new.length, p.length);
    new.width          := coalesce(new.width, p.width);
    new.height         := coalesce(new.height, p.height);
    new.dimension_unit := coalesce(new.dimension_unit, p.dimension_unit);
    new.ply            := coalesce(new.ply, p.ply);
    new.gsm_config     := coalesce(new.gsm_config, p.gsm_config);
    new.bf_config      := coalesce(new.bf_config, p.bf_config);
    new.board_spec     := coalesce(new.board_spec, p.board_spec);
    new.unit_id        := coalesce(new.unit_id, p.unit_id);
  end if;

  if tg_op = 'UPDATE' then
    select coalesce(sum(planned_quantity), 0) into job_qty
      from public.production_jobs j where j.order_item_id = old.id and j.status <> 'cancelled';
    if new.status = 'cancelled' and job_qty > 0 then
      raise exception 'Item % has active production jobs and cannot be cancelled.', old.line_no;
    end if;
    if new.ordered_quantity < old.ordered_quantity and new.ordered_quantity < job_qty then
      raise exception 'Item % quantity cannot be reduced below the % already planned in jobs.', old.line_no, job_qty;
    end if;
  end if;
  return new;
end;
$$;

-- Jobs: number, derived links, quantity rule
create or replace function app_private.production_jobs_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  item   public.order_items%rowtype;
  ord    public.sales_orders%rowtype;
  total  numeric;
begin
  if tg_op = 'INSERT' then
    select * into item from public.order_items where id = new.order_item_id;
    if not found then raise exception 'Production job must belong to a valid order item.'; end if;
    select * into ord from public.sales_orders where id = item.sales_order_id;
    if ord.status not in ('confirmed', 'in_production', 'partially_completed') then
      raise exception 'Jobs can only be created for confirmed orders (order % is %).', ord.order_number, ord.status;
    end if;
    if item.status <> 'open' then raise exception 'Order item % is cancelled.', item.line_no; end if;
    new.job_number     := app_private.next_document_number('JOB');
    new.sales_order_id := item.sales_order_id;
    new.customer_id    := ord.customer_id;
    new.product_id     := item.product_id;
    new.plant_id       := ord.plant_id;
    new.unit_id        := coalesce(new.unit_id, item.unit_id);
    new.delivery_date  := coalesce(new.delivery_date, item.delivery_date, ord.delivery_date);
  else
    -- identity and snapshot are immutable
    new.job_number     := old.job_number;
    new.order_item_id  := old.order_item_id;
    new.sales_order_id := old.sales_order_id;
    new.customer_id    := old.customer_id;
    new.product_id     := old.product_id;
    new.plant_id       := old.plant_id;
    new.specification  := old.specification;
    if old.status in ('completed', 'cancelled') and row(new.planned_quantity, new.priority, new.status, new.planned_start_at, new.expected_completion_at, new.delivery_date)
         is distinct from row(old.planned_quantity, old.priority, old.status, old.planned_start_at, old.expected_completion_at, old.delivery_date) then
      raise exception 'Job % is % and cannot be modified.', old.job_number, old.status;
    end if;
  end if;

  -- Quantity rule: sum of non-cancelled jobs <= ordered quantity, unless an approved exception exists
  if new.status <> 'cancelled' and (tg_op = 'INSERT' or new.planned_quantity <> old.planned_quantity or old.status = 'cancelled') then
    select coalesce(sum(j.planned_quantity), 0) + new.planned_quantity into total
      from public.production_jobs j
     where j.order_item_id = new.order_item_id and j.status <> 'cancelled' and j.id <> new.id;
    if total > (select ordered_quantity from public.order_items where id = new.order_item_id)
       and new.exception_approved_by is null then
      raise exception 'Job quantity exceeds the remaining order quantity. A manager must approve an exception.' using errcode = 'P0001', hint = 'QUANTITY_EXCEEDS_ORDER';
    end if;
  end if;
  return new;
end;
$$;

-- Operations: completed are immutable; started cannot be removed; WIP readiness rule
create or replace function app_private.job_operations_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  prev public.job_operations%rowtype;
  job  public.production_jobs%rowtype;
begin
  if tg_op = 'DELETE' then
    if old.status not in ('pending', 'ready') or old.actual_start_at is not null then
      raise exception 'Operation % has started or finished and cannot be removed.', old.operation_sequence;
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and old.status = 'completed'
     and row(new.process_id, new.operation_sequence, new.is_mandatory, new.input_source, new.planned_quantity,
             new.status, new.instructions, new.accepted_quantity, new.rejected_quantity, new.actual_start_at, new.actual_end_at)
         is distinct from
         row(old.process_id, old.operation_sequence, old.is_mandatory, old.input_source, old.planned_quantity,
             old.status, old.instructions, old.accepted_quantity, old.rejected_quantity, old.actual_start_at, old.actual_end_at) then
    raise exception 'Completed operations cannot be modified.' using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' and old.status = 'in_progress' and new.process_id <> old.process_id then
    raise exception 'The process of an operation in progress cannot be changed.';
  end if;

  if tg_op = 'INSERT' or new.process_id <> old.process_id then
    if not exists (select 1 from public.processes p where p.id = new.process_id and p.is_active) then
      raise exception 'Process is inactive or does not exist.';
    end if;
  end if;

  -- Rule: a downstream operation is "ready" only if accepted WIP exists from the previous operation,
  -- unless it is independent or supplied from existing stock.
  if new.status = 'ready' and (tg_op = 'INSERT' or old.status <> 'ready') and new.input_source = 'previous_operation' then
    select * into prev from public.job_operations o
     where o.production_job_id = new.production_job_id and o.id <> new.id
       and o.operation_sequence < new.operation_sequence and o.status not in ('cancelled', 'skipped')
     order by o.operation_sequence desc limit 1;
    if found and prev.accepted_quantity <= 0 then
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

-- Assignments: active machine/operator, same plant, immutable once completed, readable conflict message
create or replace function app_private.machine_assignments_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  job_plant uuid;
  m public.machines%rowtype;
  clash record;
begin
  if tg_op = 'UPDATE' and old.assignment_status in ('completed', 'reassigned', 'cancelled')
     and row(new.machine_id, new.scheduled_start_at, new.scheduled_end_at, new.assignment_status, new.operator_id)
         is distinct from row(old.machine_id, old.scheduled_start_at, old.scheduled_end_at, old.assignment_status, old.operator_id) then
    raise exception 'A % assignment is history and cannot be changed.', old.assignment_status;
  end if;

  select j.plant_id into job_plant
    from public.job_operations o join public.production_jobs j on j.id = o.production_job_id
   where o.id = new.job_operation_id;
  new.plant_id := job_plant;

  if tg_op = 'INSERT' or new.machine_id <> old.machine_id then
    select * into m from public.machines where id = new.machine_id;
    if not found or not m.is_active then raise exception 'Machine is inactive or does not exist.'; end if;
    if m.plant_id <> job_plant then raise exception 'Machine belongs to a different plant.'; end if;
  end if;
  if new.operator_id is not null and (tg_op = 'INSERT' or new.operator_id is distinct from old.operator_id)
     and not exists (select 1 from public.operators o where o.id = new.operator_id and o.is_active and o.plant_id = job_plant) then
    raise exception 'Operator is inactive or belongs to a different plant.';
  end if;

  if new.assignment_status in ('scheduled', 'in_progress') and not new.allow_overlap then
    select a.scheduled_start_at, a.scheduled_end_at, j.job_number, p.process_name into clash
      from public.machine_assignments a
      join public.job_operations o on o.id = a.job_operation_id
      join public.production_jobs j on j.id = o.production_job_id
      join public.processes p on p.id = o.process_id
     where a.machine_id = new.machine_id and a.id <> new.id
       and a.assignment_status in ('scheduled', 'in_progress')
       and tstzrange(a.scheduled_start_at, a.scheduled_end_at, '[)') && tstzrange(new.scheduled_start_at, new.scheduled_end_at, '[)')
     order by a.scheduled_start_at limit 1;
    if found then
      raise exception 'Schedule conflict: % is already booked for % (%) from % to %.',
        (select machine_code from public.machines where id = new.machine_id), clash.job_number, clash.process_name,
        to_char(clash.scheduled_start_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI'),
        to_char(clash.scheduled_end_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')
        using errcode = '23P01', hint = 'SCHEDULE_CONFLICT';
    end if;
  end if;
  return new;
end;
$$;

create or replace function app_private.document_attachments_before()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.created_by := auth.uid();
  if new.entity_type = 'sales_order' and not exists (select 1 from public.sales_orders where id = new.entity_id) then
    raise exception 'Order not found';
  elsif new.entity_type = 'production_job' and not exists (select 1 from public.production_jobs where id = new.entity_id) then
    raise exception 'Job not found';
  end if;
  if new.storage_path not like (case new.entity_type when 'sales_order' then 'orders/' else 'jobs/' end) || new.entity_id::text || '/%' then
    raise exception 'Attachment path does not match its record.';
  end if;
  return new;
end;
$$;

-- Trigger wiring (metadata triggers fire first alphabetically: "a_" prefix keeps order explicit)
create trigger a_sales_orders_metadata before insert or update on public.sales_orders for each row execute function app_private.set_row_metadata();
create trigger b_sales_orders_rules    before insert or update on public.sales_orders for each row execute function app_private.sales_orders_before();
create trigger a_order_items_metadata  before insert or update on public.order_items for each row execute function app_private.set_row_metadata();
create trigger b_order_items_rules     before insert or update on public.order_items for each row execute function app_private.order_items_before();
create trigger a_production_jobs_metadata before insert or update on public.production_jobs for each row execute function app_private.set_row_metadata();
create trigger b_production_jobs_rules    before insert or update on public.production_jobs for each row execute function app_private.production_jobs_before();
create trigger a_job_operations_metadata  before insert or update on public.job_operations for each row execute function app_private.set_row_metadata();
create trigger b_job_operations_rules     before insert or update or delete on public.job_operations for each row execute function app_private.job_operations_before();
create trigger a_machine_assignments_metadata before insert or update on public.machine_assignments for each row execute function app_private.set_row_metadata();
create trigger b_machine_assignments_rules    before insert or update on public.machine_assignments for each row execute function app_private.machine_assignments_before();
create trigger document_attachments_rules before insert on public.document_attachments for each row execute function app_private.document_attachments_before();

do $$
declare t text;
begin
  foreach t in array array['sales_orders', 'order_items', 'production_jobs', 'job_operations', 'machine_assignments', 'document_attachments']
  loop
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$I
                    for each row execute function app_private.log_change()', t);
  end loop;
end $$;

-- =============================================================================
-- Derived status: order follows its jobs (Draft / Confirmed / Cancelled are manual)
-- =============================================================================
create or replace function app_private.refresh_order_status(p_order_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ord public.sales_orders%rowtype;
  new_status public.order_status;
  any_running boolean;
  any_completed boolean;
  all_items_done boolean;
begin
  select * into ord from public.sales_orders where id = p_order_id for update;
  if ord.status in ('draft', 'cancelled') then return; end if;

  select bool_or(status in ('partially_started', 'in_production', 'on_hold')),
         bool_or(status = 'completed')
    into any_running, any_completed
    from public.production_jobs where sales_order_id = p_order_id and status <> 'cancelled';

  select bool_and(coalesce((select sum(j.planned_quantity) from public.production_jobs j
                             where j.order_item_id = i.id and j.status = 'completed'), 0) >= i.ordered_quantity)
    into all_items_done
    from public.order_items i where i.sales_order_id = p_order_id and i.status = 'open';

  new_status := case
    when coalesce(all_items_done, false) then 'completed'
    when coalesce(any_running, false) then 'in_production'
    when coalesce(any_completed, false) then 'partially_completed'
    else 'confirmed'
  end;

  if new_status <> ord.status then
    update public.sales_orders set status = new_status where id = p_order_id;
    perform app_private.log_planning_change('sales_order', p_order_id, 'status_auto',
      jsonb_build_object('status', ord.status), jsonb_build_object('status', new_status), null, null, p_order_id, ord.plant_id);
  end if;
end;
$$;

create or replace function app_private.production_jobs_after()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    perform app_private.refresh_order_status(new.sales_order_id);
  end if;
  return null;
end;
$$;
create trigger c_production_jobs_order_status after insert or update on public.production_jobs
  for each row execute function app_private.production_jobs_after();

-- Route snapshot used for change history
create or replace function app_private.route_snapshot(p_job_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', o.id, 'seq', o.operation_sequence, 'process', p.process_name, 'process_id', o.process_id,
           'mandatory', o.is_mandatory, 'input', o.input_source, 'qty', o.planned_quantity,
           'status', o.status, 'instructions', o.instructions,
           'machine', (select m.machine_code from public.machine_assignments a join public.machines m on m.id = a.machine_id
                        where a.job_operation_id = o.id and a.assignment_status in ('scheduled', 'in_progress') limit 1))
         order by o.operation_sequence), '[]'::jsonb)
  from public.job_operations o join public.processes p on p.id = o.process_id
  where o.production_job_id = p_job_id and o.status not in ('cancelled');
$$;

-- Set operations to ready/pending according to the WIP rule (used when a job is planned)
create or replace function app_private.refresh_operation_readiness(p_job_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  op record;
  first_seq integer;
begin
  select min(operation_sequence) into first_seq from public.job_operations
   where production_job_id = p_job_id and status not in ('cancelled', 'skipped');
  for op in
    select * from public.job_operations
     where production_job_id = p_job_id and status in ('pending', 'ready') order by operation_sequence
  loop
    if op.operation_sequence = first_seq or op.input_source in ('independent', 'stock') then
      update public.job_operations set status = 'ready' where id = op.id and status <> 'ready';
    else
      begin
        update public.job_operations set status = 'ready' where id = op.id and status <> 'ready';
      exception when others then
        update public.job_operations set status = 'pending' where id = op.id and status <> 'pending';
      end;
    end if;
  end loop;
end;
$$;

-- If a planned job loses machine coverage for a mandatory operation, it goes back to Ready for Planning
create or replace function app_private.recheck_job_planned(p_job_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  j public.production_jobs%rowtype;
begin
  select * into j from public.production_jobs where id = p_job_id;
  if j.status = 'planned' and exists (
    select 1 from public.job_operations o
     where o.production_job_id = p_job_id and o.is_mandatory and o.status in ('pending', 'ready')
       and not exists (select 1 from public.machine_assignments a where a.job_operation_id = o.id and a.assignment_status in ('scheduled', 'in_progress'))) then
    update public.production_jobs set status = 'ready_for_planning' where id = p_job_id;
    perform app_private.log_planning_change('production_job', p_job_id, 'status_auto',
      jsonb_build_object('status', 'planned'), jsonb_build_object('status', 'ready_for_planning'),
      coalesce(p_reason, 'A mandatory operation has no machine assigned'), p_job_id, j.sales_order_id, j.plant_id);
  end if;
end;
$$;

-- =============================================================================
-- COMMANDS (the only write path for planning data)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Create / edit a customer order with its items in one transaction
-- p_header: {customer_id, customer_po_number, po_date, order_date, delivery_date, payment_terms, remarks}
-- p_items:  [{id?, product_id, description, length, width, height, dimension_unit, ply, gsm_config,
--             bf_config, board_spec, ordered_quantity, unit_id, delivery_date, remarks}]
-- Items missing from p_items are deleted (draft) or cancelled (confirmed) if they have no jobs.
-- -----------------------------------------------------------------------------
create or replace function public.save_sales_order(p_order_id uuid, p_header jsonb, p_items jsonb, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  ord      public.sales_orders%rowtype;
  v_id     uuid;
  item     jsonb;
  keep_ids uuid[] := '{}';
  next_line integer;
  old_snapshot jsonb;
  existing public.order_items%rowtype;
  cnt integer;
begin
  perform app_private.require_permission('orders.manage');
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'An order needs at least one product.';
  end if;

  if p_order_id is null then
    insert into public.sales_orders (customer_id, customer_po_number, po_date, order_date, delivery_date, payment_terms, remarks)
    values ((p_header->>'customer_id')::uuid, trim(p_header->>'customer_po_number'), nullif(p_header->>'po_date', '')::date,
            coalesce(nullif(p_header->>'order_date', '')::date, (now() at time zone 'Asia/Kolkata')::date),
            nullif(p_header->>'delivery_date', '')::date, nullif(trim(p_header->>'payment_terms'), ''), nullif(trim(p_header->>'remarks'), ''))
    returning * into ord;
    v_id := ord.id;
  else
    select * into ord from public.sales_orders where id = p_order_id for update;
    if not found or not public.can_access_plant(ord.plant_id) then raise exception 'Order not found.'; end if;
    if ord.status in ('completed', 'cancelled') then raise exception 'A % order cannot be edited.', ord.status; end if;
    if ord.status <> 'draft' then
      p_reason := app_private.require_reason(p_reason, 'edit a confirmed order');
    end if;
    v_id := ord.id;
    select jsonb_build_object('header', to_jsonb(o) - 'created_at' - 'updated_at' - 'created_by' - 'updated_by',
                              'items', (select jsonb_agg(to_jsonb(i) - 'created_at' - 'updated_at' - 'created_by' - 'updated_by' order by line_no)
                                          from public.order_items i where i.sales_order_id = o.id))
      into old_snapshot from public.sales_orders o where o.id = v_id;

    update public.sales_orders set
      customer_id        = (p_header->>'customer_id')::uuid,
      customer_po_number = trim(p_header->>'customer_po_number'),
      po_date            = nullif(p_header->>'po_date', '')::date,
      order_date         = coalesce(nullif(p_header->>'order_date', '')::date, order_date),
      delivery_date      = nullif(p_header->>'delivery_date', '')::date,
      payment_terms      = nullif(trim(p_header->>'payment_terms'), ''),
      remarks            = nullif(trim(p_header->>'remarks'), '')
    where id = v_id;
  end if;

  select coalesce(max(line_no), 0) into next_line from public.order_items where sales_order_id = v_id;

  for item in select * from jsonb_array_elements(p_items) loop
    if (item->>'product_id') is null then raise exception 'Every item needs a product.'; end if;
    if coalesce((item->>'ordered_quantity')::numeric, 0) <= 0 then raise exception 'Ordered quantity must be greater than zero.'; end if;

    if nullif(item->>'id', '') is not null then
      select * into existing from public.order_items where id = (item->>'id')::uuid and sales_order_id = v_id;
      if not found then raise exception 'Item does not belong to this order.'; end if;
      update public.order_items set
        product_id = (item->>'product_id')::uuid,
        description = nullif(trim(item->>'description'), ''),
        length = nullif(item->>'length', '')::numeric, width = nullif(item->>'width', '')::numeric,
        height = nullif(item->>'height', '')::numeric,
        dimension_unit = coalesce(nullif(item->>'dimension_unit', ''), 'mm'),
        ply = coalesce(nullif(item->>'ply', '')::smallint, ply),
        gsm_config = nullif(trim(item->>'gsm_config'), ''), bf_config = nullif(trim(item->>'bf_config'), ''),
        board_spec = nullif(trim(item->>'board_spec'), ''),
        ordered_quantity = (item->>'ordered_quantity')::numeric,
        unit_id = nullif(item->>'unit_id', '')::uuid,
        delivery_date = nullif(item->>'delivery_date', '')::date,
        remarks = nullif(trim(item->>'remarks'), ''),
        status = 'open'
      where id = existing.id;
      keep_ids := keep_ids || existing.id;
    else
      next_line := next_line + 1;
      insert into public.order_items (sales_order_id, line_no, product_id, description, length, width, height, dimension_unit,
                                      ply, gsm_config, bf_config, board_spec, ordered_quantity, unit_id, delivery_date, remarks)
      values (v_id, next_line, (item->>'product_id')::uuid, nullif(trim(item->>'description'), ''),
              nullif(item->>'length', '')::numeric, nullif(item->>'width', '')::numeric, nullif(item->>'height', '')::numeric,
              nullif(item->>'dimension_unit', ''), nullif(item->>'ply', '')::smallint,
              nullif(trim(item->>'gsm_config'), ''), nullif(trim(item->>'bf_config'), ''), nullif(trim(item->>'board_spec'), ''),
              (item->>'ordered_quantity')::numeric, nullif(item->>'unit_id', '')::uuid,
              nullif(item->>'delivery_date', '')::date, nullif(trim(item->>'remarks'), ''))
      returning id into existing.id;
      keep_ids := keep_ids || existing.id;
    end if;
  end loop;

  -- Items removed from the form
  for existing in select * from public.order_items where sales_order_id = v_id and not (id = any(keep_ids)) and status = 'open' loop
    if exists (select 1 from public.production_jobs j where j.order_item_id = existing.id) then
      raise exception 'Item % (%) has production jobs and cannot be removed.', existing.line_no, existing.description;
    end if;
    if ord.status = 'draft' or p_order_id is null then
      delete from public.order_items where id = existing.id;
    else
      update public.order_items set status = 'cancelled' where id = existing.id;
    end if;
  end loop;

  select count(*) into cnt from public.order_items where sales_order_id = v_id and status = 'open';
  if cnt = 0 then raise exception 'An order needs at least one product.'; end if;

  perform app_private.log_planning_change('sales_order', v_id, case when p_order_id is null then 'created' else 'edited' end,
    old_snapshot,
    (select jsonb_build_object('header', to_jsonb(o) - 'created_at' - 'updated_at' - 'created_by' - 'updated_by',
                               'items', (select jsonb_agg(to_jsonb(i) - 'created_at' - 'updated_at' - 'created_by' - 'updated_by' order by line_no)
                                           from public.order_items i where i.sales_order_id = o.id))
       from public.sales_orders o where o.id = v_id),
    p_reason, null, v_id, ord.plant_id);
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Manual order status changes: draft <-> confirmed, -> cancelled
-- -----------------------------------------------------------------------------
create or replace function public.set_order_status(p_order_id uuid, p_status public.order_status, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ord public.sales_orders%rowtype;
begin
  perform app_private.require_permission('orders.approve');
  select * into ord from public.sales_orders where id = p_order_id for update;
  if not found or not public.can_access_plant(ord.plant_id) then raise exception 'Order not found.'; end if;

  if p_status = 'confirmed' then
    if ord.status <> 'draft' then raise exception 'Only draft orders can be confirmed.'; end if;
    if not exists (select 1 from public.order_items where sales_order_id = p_order_id and status = 'open') then
      raise exception 'Add at least one product before confirming.';
    end if;
    update public.sales_orders set status = 'confirmed', confirmed_at = now(), confirmed_by = auth.uid() where id = p_order_id;
  elsif p_status = 'draft' then
    if ord.status <> 'confirmed' then raise exception 'Only confirmed orders can be returned to draft.'; end if;
    if exists (select 1 from public.production_jobs where sales_order_id = p_order_id and status <> 'cancelled') then
      raise exception 'This order has production jobs; cancel them first.';
    end if;
    p_reason := app_private.require_reason(p_reason, 'return an order to draft');
    update public.sales_orders set status = 'draft', confirmed_at = null, confirmed_by = null where id = p_order_id;
  elsif p_status = 'cancelled' then
    if ord.status in ('completed', 'cancelled') then raise exception 'Order is already %.', ord.status; end if;
    p_reason := app_private.require_reason(p_reason, 'cancel an order');
    if exists (select 1 from public.production_jobs where sales_order_id = p_order_id
               and status in ('partially_started', 'in_production', 'completed', 'on_hold')) then
      raise exception 'This order has jobs in production or completed and cannot be cancelled.';
    end if;
    -- cancel remaining jobs and their schedules
    update public.machine_assignments a set assignment_status = 'cancelled', ended_reason = 'Order cancelled: ' || p_reason
      from public.job_operations o join public.production_jobs j on j.id = o.production_job_id
     where a.job_operation_id = o.id and j.sales_order_id = p_order_id and a.assignment_status = 'scheduled';
    update public.job_operations o set status = 'cancelled'
      from public.production_jobs j where j.id = o.production_job_id and j.sales_order_id = p_order_id and o.status in ('pending', 'ready');
    update public.production_jobs set status = 'cancelled', cancel_reason = 'Order cancelled: ' || p_reason
     where sales_order_id = p_order_id and status not in ('cancelled');
    update public.sales_orders set status = 'cancelled', cancelled_reason = p_reason where id = p_order_id;
  else
    raise exception 'Status % is set automatically from production progress.', p_status;
  end if;

  perform app_private.log_planning_change('sales_order', p_order_id, 'status',
    jsonb_build_object('status', ord.status), jsonb_build_object('status', p_status), p_reason, null, p_order_id, ord.plant_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- Create one or more jobs (split) against an order item.
-- p_jobs: [{planned_quantity, priority, planned_start_at, expected_completion_at, delivery_date, remarks}]
-- p_source_job_id: duplicate the specification and route of an existing job (repeat orders)
-- p_exception_reason: required (with orders.approve) when total jobs exceed the ordered quantity
-- -----------------------------------------------------------------------------
create or replace function public.create_production_jobs(p_order_item_id uuid, p_jobs jsonb, p_source_job_id uuid default null, p_exception_reason text default null)
returns setof uuid language plpgsql security definer set search_path = '' as $$
declare
  item   public.order_items%rowtype;
  ord    public.sales_orders%rowtype;
  src    public.production_jobs%rowtype;
  j      jsonb;
  spec   jsonb;
  new_id uuid;
  existing_qty numeric;
  requested numeric;
  needs_exception boolean;
begin
  perform app_private.require_permission('planning.manage');
  if p_jobs is null or jsonb_typeof(p_jobs) <> 'array' or jsonb_array_length(p_jobs) = 0 then
    raise exception 'Specify at least one job quantity.';
  end if;

  select * into item from public.order_items where id = p_order_item_id for update;
  if not found then raise exception 'Production job must belong to a valid order item.'; end if;
  select * into ord from public.sales_orders where id = item.sales_order_id;
  if not public.can_access_plant(ord.plant_id) then raise exception 'Order item not found.'; end if;

  select coalesce(sum(planned_quantity), 0) into existing_qty
    from public.production_jobs where order_item_id = item.id and status <> 'cancelled';
  select coalesce(sum((x->>'planned_quantity')::numeric), 0) into requested from jsonb_array_elements(p_jobs) x;
  needs_exception := existing_qty + requested > item.ordered_quantity;

  if needs_exception then
    if not public.has_permission('orders.approve') then
      raise exception 'Total job quantity (%) exceeds the ordered quantity (%). Only a manager can approve this exception.',
        existing_qty + requested, item.ordered_quantity using errcode = '42501', hint = 'QUANTITY_EXCEEDS_ORDER';
    end if;
    p_exception_reason := app_private.require_reason(p_exception_reason, 'exceed the ordered quantity');
  end if;

  if p_source_job_id is not null then
    select * into src from public.production_jobs where id = p_source_job_id;
    if not found or not public.can_access_plant(src.plant_id) then raise exception 'Source job not found.'; end if;
    if src.product_id <> item.product_id then
      raise exception 'The source job is for a different product.';
    end if;
    spec := src.specification || jsonb_build_object('duplicated_from', src.job_number);
  else
    spec := jsonb_build_object(
      'product_id', item.product_id,
      'product_code', (select product_code from public.products where id = item.product_id),
      'product_name', (select product_name from public.products where id = item.product_id),
      'product_type', (select product_type from public.products where id = item.product_id),
      'description', item.description, 'length', item.length, 'width', item.width, 'height', item.height,
      'dimension_unit', item.dimension_unit, 'ply', item.ply, 'gsm_config', item.gsm_config,
      'bf_config', item.bf_config, 'board_spec', item.board_spec,
      'unit_code', (select code from public.units where id = item.unit_id),
      'customer_po_number', ord.customer_po_number, 'order_number', ord.order_number,
      'snapshot_at', now());
  end if;

  for j in select * from jsonb_array_elements(p_jobs) loop
    if coalesce((j->>'planned_quantity')::numeric, 0) <= 0 then raise exception 'Job quantity must be greater than zero.'; end if;
    insert into public.production_jobs (order_item_id, sales_order_id, customer_id, product_id, plant_id, job_number,
        specification, planned_quantity, unit_id, priority, planned_start_at, expected_completion_at, delivery_date, remarks,
        source_job_id, quantity_exception_reason, exception_approved_by, exception_approved_at)
    values (item.id, item.sales_order_id, ord.customer_id, item.product_id, ord.plant_id, 'pending',
        spec, (j->>'planned_quantity')::numeric, item.unit_id,
        coalesce(nullif(j->>'priority', '')::public.job_priority, 'normal'),
        nullif(j->>'planned_start_at', '')::timestamptz, nullif(j->>'expected_completion_at', '')::timestamptz,
        nullif(j->>'delivery_date', '')::date, nullif(trim(j->>'remarks'), ''),
        p_source_job_id,
        case when needs_exception then p_exception_reason end,
        case when needs_exception then auth.uid() end,
        case when needs_exception then now() end)
    returning id into new_id;

    if p_source_job_id is not null then
      insert into public.job_operations (production_job_id, process_id, operation_sequence, is_mandatory, input_source, planned_quantity, instructions)
      select new_id, o.process_id, row_number() over (order by o.operation_sequence), o.is_mandatory, o.input_source,
             (j->>'planned_quantity')::numeric, o.instructions
        from public.job_operations o join public.processes p on p.id = o.process_id and p.is_active
       where o.production_job_id = p_source_job_id and o.status not in ('cancelled', 'skipped');
    end if;

    perform app_private.log_planning_change('production_job', new_id, 'created', null,
      (select jsonb_build_object('job_number', job_number, 'planned_quantity', planned_quantity, 'priority', priority,
                                 'source_job', src.job_number, 'quantity_exception', quantity_exception_reason)
         from public.production_jobs where id = new_id),
      case when needs_exception then p_exception_reason end, new_id, ord.id, ord.plant_id);
    return next new_id;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Edit job planning fields. p_changes may contain: planned_quantity, priority,
-- planned_start_at, expected_completion_at, delivery_date, remarks
-- -----------------------------------------------------------------------------
create or replace function public.update_production_job(p_job_id uuid, p_changes jsonb, p_reason text default null, p_exception_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  j public.production_jobs%rowtype;
  item public.order_items%rowtype;
  new_qty numeric;
  other_qty numeric;
  old_vals jsonb;
  new_vals jsonb;
  max_accepted numeric;
begin
  perform app_private.require_permission('planning.manage');
  select * into j from public.production_jobs where id = p_job_id for update;
  if not found or not public.can_access_plant(j.plant_id) then raise exception 'Job not found.'; end if;
  if j.status in ('completed', 'cancelled') then raise exception 'Job % is % and cannot be modified.', j.job_number, j.status; end if;

  old_vals := jsonb_build_object('planned_quantity', j.planned_quantity, 'priority', j.priority, 'planned_start_at', j.planned_start_at,
                                 'expected_completion_at', j.expected_completion_at, 'delivery_date', j.delivery_date, 'remarks', j.remarks);

  new_qty := coalesce(nullif(p_changes->>'planned_quantity', '')::numeric, j.planned_quantity);
  if new_qty <> j.planned_quantity then
    select coalesce(max(accepted_quantity), 0) into max_accepted from public.job_operations where production_job_id = j.id;
    if new_qty < max_accepted then raise exception 'Quantity cannot be lower than the % already produced.', max_accepted; end if;
    select * into item from public.order_items where id = j.order_item_id;
    select coalesce(sum(planned_quantity), 0) into other_qty from public.production_jobs
     where order_item_id = j.order_item_id and status <> 'cancelled' and id <> j.id;
    if other_qty + new_qty > item.ordered_quantity and j.exception_approved_by is null then
      if not public.has_permission('orders.approve') then
        raise exception 'Total job quantity (%) exceeds the ordered quantity (%). Only a manager can approve this exception.',
          other_qty + new_qty, item.ordered_quantity using errcode = '42501', hint = 'QUANTITY_EXCEEDS_ORDER';
      end if;
      p_exception_reason := app_private.require_reason(p_exception_reason, 'exceed the ordered quantity');
      update public.production_jobs set quantity_exception_reason = p_exception_reason, exception_approved_by = auth.uid(),
             exception_approved_at = now() where id = j.id;
    end if;
  end if;

  if j.status not in ('draft', 'ready_for_planning') and (
       new_qty <> j.planned_quantity
       or (p_changes ? 'planned_start_at' and nullif(p_changes->>'planned_start_at', '')::timestamptz is distinct from j.planned_start_at)
       or (p_changes ? 'expected_completion_at' and nullif(p_changes->>'expected_completion_at', '')::timestamptz is distinct from j.expected_completion_at)
       or (p_changes ? 'delivery_date' and nullif(p_changes->>'delivery_date', '')::date is distinct from j.delivery_date)
       or (p_changes ? 'priority' and (p_changes->>'priority')::public.job_priority is distinct from j.priority)) then
    p_reason := app_private.require_reason(p_reason, 'change a planned job');
  end if;

  update public.production_jobs set
    planned_quantity       = new_qty,
    priority               = case when p_changes ? 'priority' then (p_changes->>'priority')::public.job_priority else priority end,
    planned_start_at       = case when p_changes ? 'planned_start_at' then nullif(p_changes->>'planned_start_at', '')::timestamptz else planned_start_at end,
    expected_completion_at = case when p_changes ? 'expected_completion_at' then nullif(p_changes->>'expected_completion_at', '')::timestamptz else expected_completion_at end,
    delivery_date          = case when p_changes ? 'delivery_date' then nullif(p_changes->>'delivery_date', '')::date else delivery_date end,
    remarks                = case when p_changes ? 'remarks' then nullif(trim(p_changes->>'remarks'), '') else remarks end
  where id = j.id
  returning jsonb_build_object('planned_quantity', planned_quantity, 'priority', priority, 'planned_start_at', planned_start_at,
                               'expected_completion_at', expected_completion_at, 'delivery_date', delivery_date, 'remarks', remarks)
  into new_vals;

  if new_vals is distinct from old_vals then
    perform app_private.log_planning_change('production_job', j.id,
      case when (new_vals->>'priority') is distinct from (old_vals->>'priority') and (new_vals - 'priority') = (old_vals - 'priority')
           then 'priority' else 'edited' end,
      old_vals, new_vals, p_reason, j.id, j.sales_order_id, j.plant_id);
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Job status transitions available in Phase 2
-- -----------------------------------------------------------------------------
create or replace function public.set_job_status(p_job_id uuid, p_status public.job_status, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  j public.production_jobs%rowtype;
  missing text;
begin
  select * into j from public.production_jobs where id = p_job_id for update;
  if not found or not public.can_access_plant(j.plant_id) then raise exception 'Job not found.'; end if;
  if j.status = p_status then return; end if;
  if j.status in ('completed', 'cancelled') then raise exception 'Job % is % and cannot change status.', j.job_number, j.status; end if;

  -- Resume from hold: back to the status the job had before
  if j.status = 'on_hold' and p_status <> 'cancelled' then
    perform app_private.require_permission('planning.manage');
    if p_status <> coalesce(j.status_before_hold, 'ready_for_planning') then
      raise exception 'Resuming returns the job to %.', replace(coalesce(j.status_before_hold, 'ready_for_planning')::text, '_', ' ');
    end if;
    update public.production_jobs set status = p_status, hold_reason = null, status_before_hold = null where id = j.id;
    perform app_private.recheck_job_planned(j.id, 'Resumed without full machine coverage');
    perform app_private.log_planning_change('production_job', j.id, 'status',
      jsonb_build_object('status', j.status), jsonb_build_object('status', p_status), p_reason, j.id, j.sales_order_id, j.plant_id);
    return;
  end if;

  case p_status
    when 'ready_for_planning' then
      perform app_private.require_permission('planning.manage');
      if j.status not in ('draft', 'planned') then raise exception 'Only draft or planned jobs can be set to Ready for Planning.'; end if;
      if j.status = 'planned' then
        perform app_private.require_permission('planning.approve');
        p_reason := app_private.require_reason(p_reason, 'un-plan a job');
      end if;
      if not exists (select 1 from public.job_operations where production_job_id = j.id and status not in ('cancelled', 'skipped')) then
        raise exception 'Add at least one production operation (route) first.';
      end if;
    when 'draft' then
      perform app_private.require_permission('planning.manage');
      if j.status <> 'ready_for_planning' then raise exception 'Only Ready for Planning jobs can go back to Draft.'; end if;
    when 'planned' then
      perform app_private.require_permission('planning.manage');
      if j.status not in ('ready_for_planning') then raise exception 'Only Ready for Planning jobs can be marked Planned.'; end if;
      if not exists (select 1 from public.job_operations where production_job_id = j.id and status not in ('cancelled', 'skipped')) then
        raise exception 'A job must have at least one production operation before it can be planned.';
      end if;
      select string_agg(o.operation_sequence || '. ' || p.process_name, ', ' order by o.operation_sequence) into missing
        from public.job_operations o join public.processes p on p.id = o.process_id
       where o.production_job_id = j.id and o.is_mandatory and o.status in ('pending', 'ready')
         and not exists (select 1 from public.machine_assignments a where a.job_operation_id = o.id and a.assignment_status in ('scheduled', 'in_progress'));
      if missing is not null then
        raise exception 'Assign a machine to every mandatory operation first: %.', missing;
      end if;
      update public.production_jobs set original_route = coalesce(original_route, app_private.route_snapshot(j.id)) where id = j.id;
      perform app_private.refresh_operation_readiness(j.id);
    when 'on_hold' then
      perform app_private.require_permission('planning.manage');
      p_reason := app_private.require_reason(p_reason, 'put a job on hold');
      update public.production_jobs set status_before_hold = j.status, hold_reason = p_reason where id = j.id;
    when 'cancelled' then
      perform app_private.require_permission('planning.approve');
      p_reason := app_private.require_reason(p_reason, 'cancel a job');
      if exists (select 1 from public.job_operations where production_job_id = j.id and (status in ('in_progress', 'completed') or accepted_quantity > 0)) then
        raise exception 'Job % has production recorded and cannot be cancelled.', j.job_number;
      end if;
      update public.machine_assignments a set assignment_status = 'cancelled', ended_reason = 'Job cancelled: ' || p_reason
        from public.job_operations o where a.job_operation_id = o.id and o.production_job_id = j.id and a.assignment_status = 'scheduled';
      update public.job_operations set status = 'cancelled' where production_job_id = j.id and status in ('pending', 'ready');
      update public.production_jobs set cancel_reason = p_reason where id = j.id;
    else
      raise exception 'Status % is set automatically when production is recorded (Phase 3).', p_status;
  end case;

  update public.production_jobs set status = p_status where id = j.id;
  perform app_private.log_planning_change('production_job', j.id, 'status',
    jsonb_build_object('status', j.status), jsonb_build_object('status', p_status), p_reason, j.id, j.sales_order_id, j.plant_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- Save the complete production route of a job (add / remove / reorder / edit)
-- p_operations (in route order): [{id?, process_id, is_mandatory, input_source, planned_quantity,
--                                  planned_start_at, planned_end_at, instructions}]
-- After planning, requires planning.approve + reason; removed operations are kept as Cancelled.
-- -----------------------------------------------------------------------------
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
   where o.status in ('completed', 'in_progress', 'skipped') and o.operation_sequence <> x.pos
   limit 1;
  if found then
    raise exception 'Operation % is % and must stay in position %.', existing.operation_sequence, existing.status, existing.operation_sequence;
  end if;
  if exists (select 1 from public.job_operations o where o.production_job_id = j.id and o.status in ('completed', 'in_progress', 'skipped')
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
      if existing.status in ('completed', 'in_progress', 'skipped') then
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
    if existing.status not in ('pending', 'ready') or existing.accepted_quantity > 0 then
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

-- -----------------------------------------------------------------------------
-- Assign an operation to a machine (scheduling)
-- -----------------------------------------------------------------------------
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
  if op.status not in ('pending', 'ready') then raise exception 'Operation is % and cannot be scheduled.', op.status; end if;
  return op;
end;
$$;

create or replace function public.assign_operation(
  p_operation_id uuid, p_machine_id uuid, p_operator_id uuid, p_start timestamptz, p_end timestamptz,
  p_allow_overlap boolean default false, p_overlap_reason text default null, p_remarks text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  op public.job_operations%rowtype;
  j public.production_jobs%rowtype;
  new_id uuid;
begin
  perform app_private.require_permission('machine_allocation.manage');
  op := app_private.check_assignable(p_operation_id);
  select * into j from public.production_jobs where id = op.production_job_id;
  if exists (select 1 from public.machine_assignments where job_operation_id = op.id and assignment_status in ('scheduled', 'in_progress')) then
    raise exception 'This operation is already assigned. Use Reassign or Reschedule.';
  end if;
  if p_allow_overlap then
    perform app_private.require_permission('planning.approve');
    p_overlap_reason := app_private.require_reason(p_overlap_reason, 'allow an overlapping schedule');
  end if;

  insert into public.machine_assignments (job_operation_id, machine_id, operator_id, scheduled_start_at, scheduled_end_at,
                                          allow_overlap, overlap_reason, remarks, plant_id)
  values (op.id, p_machine_id, p_operator_id, p_start, p_end, coalesce(p_allow_overlap, false),
          case when p_allow_overlap then p_overlap_reason end, nullif(trim(p_remarks), ''), j.plant_id)
  returning id into new_id;

  update public.job_operations set planned_start_at = p_start, planned_end_at = p_end where id = op.id;

  perform app_private.log_planning_change('machine_assignment', new_id, 'assigned', null,
    jsonb_build_object('operation', op.operation_sequence, 'machine', (select machine_code from public.machines where id = p_machine_id),
                       'operator', (select employee_name from public.operators where id = p_operator_id),
                       'start', p_start, 'end', p_end, 'allow_overlap', coalesce(p_allow_overlap, false)),
    case when p_allow_overlap then p_overlap_reason end, j.id, j.sales_order_id, j.plant_id);
  return new_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Reschedule (same machine, new time) — reason mandatory, history logged
-- -----------------------------------------------------------------------------
create or replace function public.reschedule_assignment(
  p_assignment_id uuid, p_start timestamptz, p_end timestamptz, p_reason text,
  p_operator_id uuid default null, p_allow_overlap boolean default null, p_overlap_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.machine_assignments%rowtype;
  j public.production_jobs%rowtype;
  allow boolean;
begin
  perform app_private.require_permission('machine_allocation.manage');
  p_reason := app_private.require_reason(p_reason, 'reschedule');
  select * into a from public.machine_assignments where id = p_assignment_id for update;
  if not found or not public.can_access_plant(a.plant_id) then raise exception 'Assignment not found.'; end if;
  if a.assignment_status <> 'scheduled' then raise exception 'Only scheduled (not started) assignments can be rescheduled.'; end if;
  select j2.* into j from public.production_jobs j2 join public.job_operations o on o.production_job_id = j2.id where o.id = a.job_operation_id;
  if j.status in ('completed', 'cancelled') then raise exception 'Job is %.', j.status; end if;

  allow := coalesce(p_allow_overlap, a.allow_overlap);
  if allow and not a.allow_overlap then
    perform app_private.require_permission('planning.approve');
    p_overlap_reason := app_private.require_reason(p_overlap_reason, 'allow an overlapping schedule');
  end if;

  update public.machine_assignments set scheduled_start_at = p_start, scheduled_end_at = p_end,
         operator_id = coalesce(p_operator_id, operator_id),
         allow_overlap = allow, overlap_reason = case when allow then coalesce(p_overlap_reason, overlap_reason) end
   where id = a.id;
  update public.job_operations set planned_start_at = p_start, planned_end_at = p_end where id = a.job_operation_id;

  perform app_private.log_planning_change('machine_assignment', a.id, 'rescheduled',
    jsonb_build_object('start', a.scheduled_start_at, 'end', a.scheduled_end_at, 'operator_id', a.operator_id),
    jsonb_build_object('start', p_start, 'end', p_end, 'operator_id', coalesce(p_operator_id, a.operator_id)),
    p_reason, j.id, j.sales_order_id, j.plant_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- Reassign to another machine — authorised (planning.approve), reason mandatory.
-- The old assignment is kept as "reassigned" so any recorded history is preserved.
-- -----------------------------------------------------------------------------
create or replace function public.reassign_operation(
  p_assignment_id uuid, p_machine_id uuid, p_operator_id uuid, p_start timestamptz, p_end timestamptz, p_reason text,
  p_allow_overlap boolean default false, p_overlap_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  a public.machine_assignments%rowtype;
  j public.production_jobs%rowtype;
  new_id uuid;
begin
  perform app_private.require_permission('machine_allocation.manage');
  perform app_private.require_permission('planning.approve');
  p_reason := app_private.require_reason(p_reason, 'reassign a job to another machine');
  select * into a from public.machine_assignments where id = p_assignment_id for update;
  if not found or not public.can_access_plant(a.plant_id) then raise exception 'Assignment not found.'; end if;
  if a.assignment_status not in ('scheduled', 'in_progress') then raise exception 'Only active assignments can be reassigned.'; end if;
  select j2.* into j from public.production_jobs j2 join public.job_operations o on o.production_job_id = j2.id where o.id = a.job_operation_id;
  if j.status in ('completed', 'cancelled') then raise exception 'Job is %.', j.status; end if;
  if p_allow_overlap then p_overlap_reason := app_private.require_reason(p_overlap_reason, 'allow an overlapping schedule'); end if;

  update public.machine_assignments set assignment_status = 'reassigned', ended_reason = p_reason,
         actual_end_at = case when actual_start_at is not null then coalesce(actual_end_at, now()) end
   where id = a.id;

  insert into public.machine_assignments (job_operation_id, machine_id, operator_id, scheduled_start_at, scheduled_end_at,
                                          assignment_status, allow_overlap, overlap_reason, remarks, plant_id)
  values (a.job_operation_id, p_machine_id, p_operator_id, p_start, p_end,
          case when a.assignment_status = 'in_progress' then 'scheduled'::public.assignment_status else 'scheduled' end,
          coalesce(p_allow_overlap, false), case when p_allow_overlap then p_overlap_reason end, 'Reassigned: ' || p_reason, j.plant_id)
  returning id into new_id;

  update public.job_operations set planned_start_at = p_start, planned_end_at = p_end where id = a.job_operation_id;

  perform app_private.log_planning_change('machine_assignment', new_id, 'reassigned',
    jsonb_build_object('machine', (select machine_code from public.machines where id = a.machine_id), 'start', a.scheduled_start_at, 'end', a.scheduled_end_at, 'assignment_id', a.id),
    jsonb_build_object('machine', (select machine_code from public.machines where id = p_machine_id), 'start', p_start, 'end', p_end, 'assignment_id', new_id),
    p_reason, j.id, j.sales_order_id, j.plant_id);
  return new_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Remove a scheduled assignment (not started). A planned job falls back to Ready for Planning.
-- -----------------------------------------------------------------------------
create or replace function public.unassign_operation(p_assignment_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.machine_assignments%rowtype;
  j public.production_jobs%rowtype;
begin
  perform app_private.require_permission('machine_allocation.manage');
  p_reason := app_private.require_reason(p_reason, 'remove a machine assignment');
  select * into a from public.machine_assignments where id = p_assignment_id for update;
  if not found or not public.can_access_plant(a.plant_id) then raise exception 'Assignment not found.'; end if;
  if a.assignment_status <> 'scheduled' then raise exception 'Only scheduled (not started) assignments can be removed.'; end if;
  select j2.* into j from public.production_jobs j2 join public.job_operations o on o.production_job_id = j2.id where o.id = a.job_operation_id;

  update public.machine_assignments set assignment_status = 'cancelled', ended_reason = p_reason where id = a.id;
  perform app_private.log_planning_change('machine_assignment', a.id, 'unassigned',
    jsonb_build_object('machine', (select machine_code from public.machines where id = a.machine_id), 'start', a.scheduled_start_at, 'end', a.scheduled_end_at),
    null, p_reason, j.id, j.sales_order_id, j.plant_id);
  perform app_private.recheck_job_planned(j.id, 'Machine assignment removed: ' || p_reason);
end;
$$;

-- =============================================================================
-- READ VIEWS (owner rights + explicit permission & plant filters)
-- =============================================================================
create or replace function app_private.can_view_planning()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('planning.view') or public.has_permission('orders.view');
$$;

create view public.v_order_items as
select i.*,
       o.order_number, o.status as order_status, o.customer_id, o.customer_po_number, o.plant_id,
       c.customer_code, c.customer_name,
       p.product_code, p.product_name,
       u.code as unit_code,
       coalesce(js.job_quantity, 0)                         as job_quantity,
       greatest(i.ordered_quantity - coalesce(js.job_quantity, 0), 0) as remaining_quantity,
       coalesce(js.job_count, 0)                            as job_count,
       coalesce(js.completed_quantity, 0)                   as completed_quantity
  from public.order_items i
  join public.sales_orders o on o.id = i.sales_order_id
  join public.customers c on c.id = o.customer_id
  join public.products p on p.id = i.product_id
  left join public.units u on u.id = i.unit_id
  left join lateral (
    select sum(j.planned_quantity) filter (where j.status <> 'cancelled') as job_quantity,
           count(*) filter (where j.status <> 'cancelled')                as job_count,
           sum(j.planned_quantity) filter (where j.status = 'completed')  as completed_quantity
      from public.production_jobs j where j.order_item_id = i.id
  ) js on true
 where app_private.can_view_planning() and public.can_access_plant(o.plant_id);

create view public.v_sales_orders as
select o.*,
       c.customer_code, c.customer_name,
       coalesce(t.item_count, 0)       as item_count,
       coalesce(t.ordered_quantity, 0) as ordered_quantity,
       coalesce(t.job_quantity, 0)     as job_quantity,
       coalesce(t.job_count, 0)        as job_count,
       greatest(coalesce(t.ordered_quantity, 0) - coalesce(t.job_quantity, 0), 0) as remaining_quantity,
       (o.delivery_date < (now() at time zone 'Asia/Kolkata')::date and o.status not in ('completed', 'cancelled')) as is_overdue,
       (select count(*) from public.document_attachments d where d.entity_type = 'sales_order' and d.entity_id = o.id) as attachment_count
  from public.sales_orders o
  join public.customers c on c.id = o.customer_id
  left join lateral (
    select count(*) filter (where i.status = 'open') as item_count,
           sum(i.ordered_quantity) filter (where i.status = 'open') as ordered_quantity,
           sum((select coalesce(sum(j.planned_quantity), 0) from public.production_jobs j where j.order_item_id = i.id and j.status <> 'cancelled'))
             filter (where i.status = 'open') as job_quantity,
           (select count(*) from public.production_jobs j where j.sales_order_id = o.id and j.status <> 'cancelled') as job_count
      from public.order_items i where i.sales_order_id = o.id
  ) t on true
 where app_private.can_view_planning() and public.can_access_plant(o.plant_id);

create view public.v_production_jobs as
select j.*,
       o.order_number, o.customer_po_number, o.status as order_status,
       c.customer_code, c.customer_name,
       p.product_code, p.product_name,
       u.code as unit_code,
       i.ordered_quantity as order_item_quantity, i.line_no as order_line_no,
       src.job_number as source_job_number,
       coalesce(ops.op_count, 0)        as operation_count,
       coalesce(ops.assigned_count, 0)  as assigned_operation_count,
       coalesce(ops.unassigned_mandatory, 0) as unassigned_mandatory_count,
       ops.route_summary,
       ops.schedule_start, ops.schedule_end,
       coalesce(ops.final_accepted, 0) as accepted_quantity,
       greatest(j.planned_quantity - coalesce(ops.final_accepted, 0), 0) as pending_quantity,
       (j.status not in ('completed', 'cancelled') and coalesce(j.expected_completion_at, ops.schedule_end) < now()) as is_delayed,
       (j.status not in ('completed', 'cancelled') and j.delivery_date < (now() at time zone 'Asia/Kolkata')::date) as is_overdue
  from public.production_jobs j
  join public.sales_orders o on o.id = j.sales_order_id
  join public.order_items i on i.id = j.order_item_id
  join public.customers c on c.id = j.customer_id
  join public.products p on p.id = j.product_id
  left join public.units u on u.id = j.unit_id
  left join public.production_jobs src on src.id = j.source_job_id
  left join lateral (
    select count(*) as op_count,
           count(*) filter (where exists (select 1 from public.machine_assignments a where a.job_operation_id = op.id and a.assignment_status in ('scheduled', 'in_progress'))) as assigned_count,
           count(*) filter (where op.is_mandatory and op.status in ('pending', 'ready')
                            and not exists (select 1 from public.machine_assignments a where a.job_operation_id = op.id and a.assignment_status in ('scheduled', 'in_progress'))) as unassigned_mandatory,
           string_agg(pr.process_name, ' → ' order by op.operation_sequence) as route_summary,
           (select min(a.scheduled_start_at) from public.machine_assignments a join public.job_operations o2 on o2.id = a.job_operation_id
             where o2.production_job_id = j.id and a.assignment_status in ('scheduled', 'in_progress', 'completed')) as schedule_start,
           (select max(a.scheduled_end_at) from public.machine_assignments a join public.job_operations o2 on o2.id = a.job_operation_id
             where o2.production_job_id = j.id and a.assignment_status in ('scheduled', 'in_progress', 'completed')) as schedule_end,
           (select o3.accepted_quantity from public.job_operations o3 where o3.production_job_id = j.id and o3.is_mandatory
             and o3.status not in ('cancelled', 'skipped') order by o3.operation_sequence desc limit 1) as final_accepted
      from public.job_operations op join public.processes pr on pr.id = op.process_id
     where op.production_job_id = j.id and op.status not in ('cancelled', 'skipped')
  ) ops on true
 where app_private.can_view_planning() and public.can_access_plant(j.plant_id);

create view public.v_job_operations as
select op.*,
       pr.process_code, pr.process_name,
       a.id as assignment_id, a.machine_id, m.machine_code, m.machine_name, m.current_status as machine_status,
       a.operator_id, opr.employee_name as operator_name,
       a.scheduled_start_at, a.scheduled_end_at, a.assignment_status, a.allow_overlap,
       j.plant_id, j.job_number, j.status as job_status,
       -- scheduled to start before an earlier route step it depends on
       (a.id is not null and op.input_source = 'previous_operation' and exists (
          select 1 from public.job_operations prev
            join public.machine_assignments pa on pa.job_operation_id = prev.id and pa.assignment_status in ('scheduled', 'in_progress', 'completed')
           where prev.production_job_id = op.production_job_id and prev.operation_sequence < op.operation_sequence
             and prev.status not in ('cancelled', 'skipped') and pa.scheduled_start_at > a.scheduled_start_at)) as sequence_issue
  from public.job_operations op
  join public.production_jobs j on j.id = op.production_job_id
  join public.processes pr on pr.id = op.process_id
  left join public.machine_assignments a on a.job_operation_id = op.id and a.assignment_status in ('scheduled', 'in_progress')
  left join public.machines m on m.id = a.machine_id
  left join public.operators opr on opr.id = a.operator_id
 where app_private.can_view_planning() and public.can_access_plant(j.plant_id);

create view public.v_schedule as
select a.id, a.plant_id, a.job_operation_id, a.machine_id, a.operator_id,
       a.scheduled_start_at, a.scheduled_end_at, a.actual_start_at, a.actual_end_at,
       a.assignment_status, a.allow_overlap, a.overlap_reason, a.remarks, a.created_at,
       m.machine_code, m.machine_name, m.current_status as machine_status,
       opr.employee_name as operator_name,
       op.operation_sequence, op.status as operation_status, op.planned_quantity as operation_quantity, op.instructions,
       pr.process_code, pr.process_name,
       j.id as production_job_id, j.job_number, j.status as job_status, j.priority, j.planned_quantity,
       j.delivery_date, j.expected_completion_at,
       c.id as customer_id, c.customer_code, c.customer_name,
       p.product_code, p.product_name,
       u.code as unit_code,
       o.order_number, o.customer_po_number,
       (a.assignment_status = 'scheduled' and a.scheduled_end_at < now()) as is_delayed,
       (j.status not in ('completed', 'cancelled') and j.delivery_date < (now() at time zone 'Asia/Kolkata')::date) as is_overdue,
       exists (select 1 from public.machine_assignments b
                where b.machine_id = a.machine_id and b.id <> a.id and b.assignment_status in ('scheduled', 'in_progress')
                  and tstzrange(b.scheduled_start_at, b.scheduled_end_at, '[)') && tstzrange(a.scheduled_start_at, a.scheduled_end_at, '[)')) as has_conflict,
       (op.input_source = 'previous_operation' and exists (
          select 1 from public.job_operations prev
            join public.machine_assignments pa on pa.job_operation_id = prev.id and pa.assignment_status in ('scheduled', 'in_progress', 'completed')
           where prev.production_job_id = op.production_job_id and prev.operation_sequence < op.operation_sequence
             and prev.status not in ('cancelled', 'skipped') and pa.scheduled_start_at > a.scheduled_start_at)) as sequence_issue
  from public.machine_assignments a
  join public.machines m on m.id = a.machine_id
  left join public.operators opr on opr.id = a.operator_id
  join public.job_operations op on op.id = a.job_operation_id
  join public.processes pr on pr.id = op.process_id
  join public.production_jobs j on j.id = op.production_job_id
  join public.sales_orders o on o.id = j.sales_order_id
  join public.customers c on c.id = j.customer_id
  join public.products p on p.id = j.product_id
  left join public.units u on u.id = j.unit_id
 where a.assignment_status in ('scheduled', 'in_progress', 'completed')
   and app_private.can_view_planning() and public.can_access_plant(a.plant_id);

-- =============================================================================
-- RLS, privileges
-- =============================================================================
do $$
declare t text;
begin
  foreach t in array array['sales_orders', 'order_items', 'production_jobs', 'job_operations', 'machine_assignments',
                           'planning_change_logs', 'document_attachments', 'document_counters']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
  end loop;
end $$;
revoke all on public.document_counters from authenticated;
grant insert on public.document_attachments to authenticated;

create policy sales_orders_select on public.sales_orders for select to authenticated
  using ((select app_private.can_view_planning()) and public.can_access_plant(plant_id));
create policy order_items_select on public.order_items for select to authenticated
  using ((select app_private.can_view_planning()) and exists (select 1 from public.sales_orders o where o.id = sales_order_id and public.can_access_plant(o.plant_id)));
create policy production_jobs_select on public.production_jobs for select to authenticated
  using ((select app_private.can_view_planning()) and public.can_access_plant(plant_id));
create policy job_operations_select on public.job_operations for select to authenticated
  using ((select app_private.can_view_planning()) and exists (select 1 from public.production_jobs j where j.id = production_job_id and public.can_access_plant(j.plant_id)));
create policy machine_assignments_select on public.machine_assignments for select to authenticated
  using ((select app_private.can_view_planning()) and public.can_access_plant(plant_id));
create policy planning_change_logs_select on public.planning_change_logs for select to authenticated
  using ((select app_private.can_view_planning()) and (plant_id is null or public.can_access_plant(plant_id)));
create policy document_attachments_select on public.document_attachments for select to authenticated
  using ((select app_private.can_view_planning()) and public.can_access_plant(plant_id));
create policy document_attachments_insert on public.document_attachments for insert to authenticated
  with check (public.can_access_plant(plant_id) and (
    (entity_type = 'sales_order' and (select public.has_permission('orders.manage')))
    or (entity_type = 'production_job' and (select public.has_permission('planning.manage')))));

revoke all on public.v_order_items, public.v_sales_orders, public.v_production_jobs, public.v_job_operations, public.v_schedule from anon;
revoke insert, update, delete, truncate on public.v_order_items, public.v_sales_orders, public.v_production_jobs, public.v_job_operations, public.v_schedule from authenticated;
grant select on public.v_order_items, public.v_sales_orders, public.v_production_jobs, public.v_job_operations, public.v_schedule to authenticated;

revoke execute on all functions in schema public from anon, public;
grant execute on function
  public.save_sales_order(uuid, jsonb, jsonb, text),
  public.set_order_status(uuid, public.order_status, text),
  public.create_production_jobs(uuid, jsonb, uuid, text),
  public.update_production_job(uuid, jsonb, text, text),
  public.set_job_status(uuid, public.job_status, text),
  public.save_job_route(uuid, jsonb, text),
  public.assign_operation(uuid, uuid, uuid, timestamptz, timestamptz, boolean, text, text),
  public.reschedule_assignment(uuid, timestamptz, timestamptz, text, uuid, boolean, text),
  public.reassign_operation(uuid, uuid, uuid, timestamptz, timestamptz, text, boolean, text),
  public.unassign_operation(uuid, text)
to authenticated;
-- Views and policies call app_private.can_view_planning() as the signed-in user.
-- Everything else in app_private stays non-executable for API roles.
revoke execute on all functions in schema app_private from public, anon, authenticated;
grant usage on schema app_private to authenticated;
grant execute on function app_private.can_view_planning() to authenticated;

-- =============================================================================
-- Realtime
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.sales_orders, public.order_items, public.production_jobs, public.job_operations, public.machine_assignments;
  end if;
end $$;

-- =============================================================================
-- Storage: private bucket for PO copies, drawings and specifications
-- (skipped automatically when the storage schema is not present, e.g. CI)
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage')
     and exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('planning-documents', 'planning-documents', false, 26214400,
            array['application/pdf', 'image/png', 'image/jpeg', 'image/webp',
                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel',
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword',
                  'application/dxf', 'image/vnd.dxf', 'application/acad', 'application/octet-stream'])
    on conflict (id) do nothing;

    execute $p$
      create policy "planning documents read" on storage.objects for select to authenticated
      using (bucket_id = 'planning-documents' and app_private.can_view_planning())
    $p$;
    execute $p$
      create policy "planning documents upload" on storage.objects for insert to authenticated
      with check (bucket_id = 'planning-documents' and (
        ((storage.foldername(name))[1] = 'orders' and public.has_permission('orders.manage'))
        or ((storage.foldername(name))[1] = 'jobs' and public.has_permission('planning.manage'))))
    $p$;
  end if;
end $$;
