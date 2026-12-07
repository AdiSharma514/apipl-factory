-- =============================================================================
-- Migration 3: Master data tables
-- =============================================================================

-- Common audit columns are declared explicitly on each table for clarity.

-- -----------------------------------------------------------------------------
-- Units of measurement
-- -----------------------------------------------------------------------------
create table public.units (
  id          uuid primary key default gen_random_uuid(),
  code        text not null check (code ~ '^[A-Za-z0-9_./-]{1,15}$'),
  name        text not null check (length(trim(name)) > 0),
  unit_type   public.unit_type not null default 'count',
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid references public.profiles (id) on delete set null,
  updated_by  uuid references public.profiles (id) on delete set null
);
create unique index units_code_key on public.units (lower(code));

-- -----------------------------------------------------------------------------
-- Customers
-- -----------------------------------------------------------------------------
create table public.customers (
  id                uuid primary key default gen_random_uuid(),
  customer_code     text not null check (customer_code ~ '^[A-Z0-9_/-]{2,20}$'),
  customer_name     text not null check (length(trim(customer_name)) > 0),
  gst_number        text check (gst_number is null or gst_number ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  billing_address   text,
  shipping_address  text,
  contact_person    text,
  mobile            text check (mobile is null or mobile ~ '^\+?[0-9 -]{7,15}$'),
  email             text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  payment_terms     text,
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references public.profiles (id) on delete set null,
  updated_by        uuid references public.profiles (id) on delete set null
);
create unique index customers_code_key on public.customers (lower(customer_code));
create unique index customers_gst_key on public.customers (gst_number) where gst_number is not null;
create index customers_name_trgm on public.customers using gin (customer_name extensions.gin_trgm_ops);
create index customers_active_idx on public.customers (is_active);

-- -----------------------------------------------------------------------------
-- Products (reusable box/sheet specifications)
-- -----------------------------------------------------------------------------
create table public.products (
  id              uuid primary key default gen_random_uuid(),
  product_code    text not null check (product_code ~ '^[A-Z0-9_/-]{2,30}$'),
  product_name    text not null check (length(trim(product_name)) > 0),
  customer_id     uuid references public.customers (id) on delete restrict,
  length          numeric(10, 2) check (length is null or length > 0),
  width           numeric(10, 2) check (width is null or width > 0),
  height          numeric(10, 2) check (height is null or height >= 0),
  dimension_unit  text not null default 'mm' check (dimension_unit in ('mm', 'cm', 'inch')),
  ply             smallint not null check (ply in (3, 5, 7)),
  gsm_config      text,   -- e.g. 180/120/150/120/180 (one value per layer)
  bf_config       text,   -- e.g. 20/18/18/18/20
  board_spec      text,
  product_type    public.product_type not null default 'box',
  unit_id         uuid references public.units (id) on delete restrict,
  remarks         text,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references public.profiles (id) on delete set null,
  updated_by      uuid references public.profiles (id) on delete set null
);
create unique index products_code_key on public.products (lower(product_code));
create index products_customer_idx on public.products (customer_id);
create index products_unit_idx on public.products (unit_id);
create index products_name_trgm on public.products using gin (product_name extensions.gin_trgm_ops);
create index products_active_idx on public.products (is_active);

-- -----------------------------------------------------------------------------
-- Processes
-- -----------------------------------------------------------------------------
create table public.processes (
  id            uuid primary key default gen_random_uuid(),
  process_code  text not null check (process_code ~ '^[A-Z0-9_-]{2,20}$'),
  process_name  text not null check (length(trim(process_name)) > 0),
  sequence_no   integer not null default 0 check (sequence_no >= 0),
  description   text,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  created_by    uuid references public.profiles (id) on delete set null,
  updated_by    uuid references public.profiles (id) on delete set null
);
create unique index processes_code_key on public.processes (lower(process_code));
create index processes_seq_idx on public.processes (sequence_no);

-- -----------------------------------------------------------------------------
-- Shifts (plant-scoped)
-- -----------------------------------------------------------------------------
create table public.shifts (
  id          uuid primary key default gen_random_uuid(),
  plant_id    uuid not null default public.current_plant_id() references public.plants (id) on delete restrict,
  shift_code  text not null check (shift_code ~ '^[A-Z0-9_-]{1,10}$'),
  shift_name  text not null check (length(trim(shift_name)) > 0),
  start_time  time not null,
  end_time    time not null,   -- may be earlier than start_time for overnight shifts
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid references public.profiles (id) on delete set null,
  updated_by  uuid references public.profiles (id) on delete set null,
  check (start_time <> end_time)
);
create unique index shifts_plant_code_key on public.shifts (plant_id, lower(shift_code));

-- -----------------------------------------------------------------------------
-- Machines (plant-scoped). default_operator_id FK added after operators.
-- -----------------------------------------------------------------------------
create table public.machines (
  id                   uuid primary key default gen_random_uuid(),
  plant_id             uuid not null default public.current_plant_id() references public.plants (id) on delete restrict,
  machine_code         text not null check (machine_code ~ '^[A-Z0-9_-]{2,20}$'),
  machine_name         text not null check (length(trim(machine_name)) > 0),
  department           text,
  machine_type         text,
  process_id           uuid references public.processes (id) on delete restrict,
  capacity             numeric(12, 2) check (capacity is null or capacity >= 0),
  capacity_unit_id     uuid references public.units (id) on delete restrict,
  capacity_basis       public.capacity_basis not null default 'per_hour',
  default_operator_id  uuid,
  current_status       public.machine_status not null default 'idle',
  status_changed_at    timestamptz not null default now(),
  remarks              text,
  is_active            boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid references public.profiles (id) on delete set null,
  updated_by           uuid references public.profiles (id) on delete set null
);
create unique index machines_plant_code_key on public.machines (plant_id, lower(machine_code));
create index machines_process_idx on public.machines (process_id);
create index machines_status_idx on public.machines (plant_id, current_status) where is_active;
create index machines_operator_idx on public.machines (default_operator_id);

create or replace function app_private.track_machine_status_change()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.current_status is distinct from old.current_status then
    new.status_changed_at := now();
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Operators (plant-scoped)
-- -----------------------------------------------------------------------------
create table public.operators (
  id                   uuid primary key default gen_random_uuid(),
  plant_id             uuid not null default public.current_plant_id() references public.plants (id) on delete restrict,
  employee_id          text not null check (employee_id ~ '^[A-Z0-9_/-]{1,20}$'),
  employee_name        text not null check (length(trim(employee_name)) > 0),
  department           text,
  designation          text,
  mobile               text check (mobile is null or mobile ~ '^\+?[0-9 -]{7,15}$'),
  assigned_machine_id  uuid references public.machines (id) on delete restrict,
  shift_id             uuid references public.shifts (id) on delete restrict,
  is_active            boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid references public.profiles (id) on delete set null,
  updated_by           uuid references public.profiles (id) on delete set null
);
create unique index operators_plant_emp_key on public.operators (plant_id, lower(employee_id));
create index operators_machine_idx on public.operators (assigned_machine_id);
create index operators_shift_idx on public.operators (shift_id);
create index operators_name_trgm on public.operators using gin (employee_name extensions.gin_trgm_ops);

alter table public.machines
  add constraint machines_default_operator_fkey
  foreign key (default_operator_id) references public.operators (id) on delete restrict;

-- Cross-plant integrity: linked machine/operator/shift must belong to the same plant
create or replace function app_private.check_same_plant()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'operators' then
    if new.assigned_machine_id is not null and not exists (
      select 1 from public.machines m where m.id = new.assigned_machine_id and m.plant_id = new.plant_id) then
      raise exception 'Assigned machine belongs to a different plant';
    end if;
    if new.shift_id is not null and not exists (
      select 1 from public.shifts s where s.id = new.shift_id and s.plant_id = new.plant_id) then
      raise exception 'Shift belongs to a different plant';
    end if;
  elsif tg_table_name = 'machines' then
    if new.default_operator_id is not null and not exists (
      select 1 from public.operators o where o.id = new.default_operator_id and o.plant_id = new.plant_id) then
      raise exception 'Default operator belongs to a different plant';
    end if;
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Application settings (key/value, optional plant scope)
-- -----------------------------------------------------------------------------
create table public.application_settings (
  id           uuid primary key default gen_random_uuid(),
  plant_id     uuid references public.plants (id) on delete cascade,
  key          text not null check (key ~ '^[a-z0-9_.]{2,60}$'),
  value        jsonb not null,
  description  text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  created_by   uuid references public.profiles (id) on delete set null,
  updated_by   uuid references public.profiles (id) on delete set null
);
create unique index application_settings_key on public.application_settings (plant_id, key) nulls not distinct;

-- -----------------------------------------------------------------------------
-- Metadata triggers
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['units','customers','products','processes','shifts','machines','operators','application_settings']
  loop
    execute format('create trigger %1$s_set_metadata before insert or update on public.%1$I
                    for each row execute function app_private.set_row_metadata()', t);
  end loop;
end $$;

create trigger machines_status_change
  before update on public.machines
  for each row execute function app_private.track_machine_status_change();

create trigger operators_same_plant
  before insert or update on public.operators
  for each row execute function app_private.check_same_plant();

create trigger machines_same_plant
  before insert or update on public.machines
  for each row execute function app_private.check_same_plant();

-- Normalise codes to upper case so "cust-001" and "CUST-001" are the same record
create or replace function app_private.uppercase_codes()
returns trigger language plpgsql as $$
begin
  case tg_table_name
    when 'customers' then new.customer_code := upper(trim(new.customer_code));
                          new.gst_number := nullif(upper(trim(coalesce(new.gst_number, ''))), '');
    when 'products'  then new.product_code := upper(trim(new.product_code));
    when 'processes' then new.process_code := upper(trim(new.process_code));
    when 'machines'  then new.machine_code := upper(trim(new.machine_code));
    when 'operators' then new.employee_id := upper(trim(new.employee_id));
    when 'shifts'    then new.shift_code := upper(trim(new.shift_code));
    else null;
  end case;
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['customers','products','processes','machines','operators','shifts']
  loop
    execute format('create trigger %1$s_uppercase_codes before insert or update on public.%1$I
                    for each row execute function app_private.uppercase_codes()', t);
  end loop;
end $$;
