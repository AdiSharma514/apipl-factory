-- =============================================================================
-- APIPL — Phase 4: Finished Goods inventory, dispatch planning, vehicle loading
--
-- Design
--  * A finished-goods LOT is one approved FG receipt (fg_receipts). Every lot
--    belongs to one production job → order item → customer order.
--  * fg_transactions is the ledger and the only source of stock figures.
--    Each row moves a signed quantity into or out of a bucket:
--        (lot, storage location, stock status, dispatch item, loading session)
--    status: available · reserved · loading · dispatched · quality_hold ·
--            damaged · returned_pending
--    A movement (reserve, load, dispatch …) is two rows with the same
--    transaction_number (-q out of one bucket, +q into another), so totals
--    are conserved. No balance column exists anywhere.
--  * Every stock command locks the lots it touches (SELECT … FOR UPDATE, in id
--    order) before reading balances: two people cannot reserve, load or
--    dispatch the same stock. A bucket can never go below zero.
--  * Commands take a client_request_id where a double click could repeat them;
--    dispatch confirmation is idempotent by its own state.
--  * Receiving FG moves the final operation's accepted output out of the
--    Phase 3 WIP ledger (new rows only; no production record is changed).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Types
-- -----------------------------------------------------------------------------
create type public.fg_stock_status as enum ('available', 'reserved', 'loading', 'dispatched', 'quality_hold', 'damaged', 'returned_pending');
create type public.fg_receipt_status as enum ('pending_approval', 'received', 'rejected');
create type public.dispatch_status as enum ('draft', 'approved', 'loading', 'partially_dispatched', 'dispatched', 'closed', 'cancelled');
create type public.loading_status as enum ('pending', 'in_progress', 'completed', 'dispatched', 'cancelled');
create type public.vehicle_status as enum ('available', 'loading', 'dispatched', 'maintenance', 'inactive');
create type public.dispatch_document_type as enum ('delivery_challan', 'tax_invoice', 'eway_bill', 'lorry_receipt', 'transport_copy', 'packing_list', 'other');

-- -----------------------------------------------------------------------------
-- Permissions and roles
-- -----------------------------------------------------------------------------
insert into public.permissions (code, module, description, sort_order) values
  ('fg.approve',       'Finished Goods', 'Quality-approve FG receipts, release holds, stock adjustments, inspect returns', 242),
  ('dispatch.approve', 'Dispatch',       'Approve dispatch orders (reserve stock), approve loading variance, confirm dispatch, reversals and returns', 252),
  ('transport.view',   'Dispatch',       'View vehicles and transporters', 253),
  ('transport.manage', 'Dispatch',       'Create and edit vehicles and transporters', 254)
on conflict (code) do nothing;

insert into public.roles (code, name, description, is_system, rank) values
  ('store_keeper', 'Store Keeper', 'Finished goods store: receipts, storage locations, stock transfers, stock ledger', true, 45)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from (values
  ('manager', 'fg.approve'), ('manager', 'dispatch.approve'), ('manager', 'transport.view'), ('manager', 'transport.manage'),
  ('dispatch_entry', 'transport.view'), ('dispatch_entry', 'transport.manage'), ('dispatch_entry', 'customers.view'), ('dispatch_entry', 'products.view'),
  ('production_entry', 'fg.view'),
  ('store_keeper', 'dashboard.view'), ('store_keeper', 'fg.view'), ('store_keeper', 'fg.manage'), ('store_keeper', 'products.view'),
  ('store_keeper', 'customers.view'), ('store_keeper', 'units.view'), ('store_keeper', 'orders.view'), ('store_keeper', 'wip.view')
) as m(role_code, perm_code)
join public.roles r on r.code = m.role_code
join public.permissions p on p.code = m.perm_code
on conflict do nothing;

insert into public.application_settings (plant_id, key, value, description) values
  (null, 'dispatch.required_documents', '["delivery_challan"]', 'Document types that must be recorded for every dispatch order before dispatch can be confirmed'),
  (null, 'dispatch.loading_alert_minutes', '180', 'Alert when a vehicle has been loading longer than this (minutes) without a planned end time')
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Masters: storage locations, transporters, vehicles
-- -----------------------------------------------------------------------------
create table public.fg_storage_locations (
  id             uuid primary key default gen_random_uuid(),
  plant_id       uuid not null default public.current_plant_id() references public.plants (id) on delete restrict,
  location_code  text not null check (location_code ~ '^[A-Z0-9_-]{1,30}$'),
  location_name  text not null check (length(trim(location_name)) > 0),
  description    text,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references public.profiles (id) on delete set null,
  updated_by     uuid references public.profiles (id) on delete set null
);
create unique index fg_storage_locations_code_key on public.fg_storage_locations (plant_id, lower(location_code));

create table public.transporters (
  id               uuid primary key default gen_random_uuid(),
  plant_id         uuid not null default public.current_plant_id() references public.plants (id) on delete restrict,
  transporter_name text not null check (length(trim(transporter_name)) > 0),
  contact_person   text,
  mobile           text check (mobile is null or mobile ~ '^\+?[0-9 -]{7,15}$'),
  email            text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  address          text,
  gst_number       text check (gst_number is null or gst_number ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  created_by       uuid references public.profiles (id) on delete set null,
  updated_by       uuid references public.profiles (id) on delete set null
);
create unique index transporters_name_key on public.transporters (plant_id, lower(transporter_name));

create table public.vehicles (
  id                   uuid primary key default gen_random_uuid(),
  plant_id             uuid not null default public.current_plant_id() references public.plants (id) on delete restrict,
  registration_number  text not null check (registration_number ~ '^[A-Z0-9 -]{4,15}$'),
  vehicle_type         text,
  capacity             numeric(12, 2) check (capacity is null or capacity > 0),
  capacity_unit        text,
  transporter_id       uuid references public.transporters (id) on delete restrict,
  driver_name          text,
  driver_mobile        text check (driver_mobile is null or driver_mobile ~ '^\+?[0-9 -]{7,15}$'),
  vehicle_status       public.vehicle_status not null default 'available',
  is_active            boolean not null default true,
  remarks              text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid references public.profiles (id) on delete set null,
  updated_by           uuid references public.profiles (id) on delete set null
);
create unique index vehicles_registration_key on public.vehicles (plant_id, upper(replace(registration_number, ' ', '')));

create or replace function app_private.fg_masters_normalise()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  case tg_table_name
    when 'fg_storage_locations' then new.location_code := upper(trim(new.location_code));
    when 'vehicles' then
      new.registration_number := upper(regexp_replace(trim(new.registration_number), '\s+', ' ', 'g'));
      if tg_op = 'INSERT' then new.vehicle_status := case when new.is_active then 'available' else 'inactive' end;
      elsif new.vehicle_status is distinct from old.vehicle_status and not app_private.in_command() then
        raise exception 'Vehicle status is changed from Dispatch (status button), not by editing the vehicle.' using errcode = '42501';
      end if;
      if tg_op = 'UPDATE' and old.is_active and not new.is_active and old.vehicle_status in ('loading', 'dispatched') then
        raise exception 'Vehicle % is %; it cannot be deactivated now.', old.registration_number, old.vehicle_status;
      end if;
    when 'transporters' then new.gst_number := nullif(upper(trim(coalesce(new.gst_number, ''))), '');
    else null;
  end case;
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['fg_storage_locations', 'transporters', 'vehicles'] loop
    execute format('create trigger %1$s_set_metadata before insert or update on public.%1$I for each row execute function app_private.set_row_metadata()', t);
    execute format('create trigger %1$s_normalise before insert or update on public.%1$I for each row execute function app_private.fg_masters_normalise()', t);
  end loop;
end $$;

insert into public.fg_storage_locations (plant_id, location_code, location_name, description)
select p.id, v.c, v.n, v.d from public.plants p,
  (values ('FG-AREA-01', 'FG Area 01', 'Finished goods floor area 1'),
          ('FG-AREA-02', 'FG Area 02', 'Finished goods floor area 2'),
          ('FG-WAREHOUSE-01', 'FG Warehouse 01', 'Finished goods warehouse'),
          ('DISPATCH-STAGING', 'Dispatch Staging Area', 'Goods staged for loading')) v(c, n, d)
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- FG receipts (one approved receipt = one stock lot)
-- -----------------------------------------------------------------------------
create table public.fg_receipts (
  id                         uuid primary key default gen_random_uuid(),
  receipt_number             text not null,
  plant_id                   uuid not null references public.plants (id) on delete restrict,
  receipt_status             public.fg_receipt_status not null default 'pending_approval',
  production_job_id          uuid not null references public.production_jobs (id) on delete restrict,
  final_operation_id         uuid not null references public.job_operations (id) on delete restrict,
  sales_order_id             uuid not null references public.sales_orders (id) on delete restrict,
  order_item_id              uuid not null references public.order_items (id) on delete restrict,
  customer_id                uuid not null references public.customers (id) on delete restrict,
  product_id                 uuid references public.products (id) on delete restrict,
  specification              jsonb not null,
  spec_key                   text not null,
  production_quantity        numeric(14, 3) not null,   -- job planned quantity
  accepted_quantity          numeric(14, 3) not null,   -- accepted at the final operation
  rejected_quantity          numeric(14, 3) not null,   -- rejected across all operations (never stock)
  receivable_quantity        numeric(14, 3) not null check (receivable_quantity > 0),
  quality_approved_quantity  numeric(14, 3) check (quality_approved_quantity >= 0),
  hold_quantity              numeric(14, 3) check (hold_quantity >= 0),
  received_quantity          numeric(14, 3) check (received_quantity >= 0),
  storage_location_id        uuid references public.fg_storage_locations (id) on delete restrict,
  received_at                timestamptz,
  received_by                uuid references public.profiles (id) on delete set null,
  approved_by                uuid references public.profiles (id) on delete set null,
  approved_at                timestamptz,
  rejection_reason           text,
  remarks                    text,
  is_auto                    boolean not null default false,
  client_request_id          uuid,
  created_at                 timestamptz not null default now(),
  created_by                 uuid references public.profiles (id) on delete set null,
  updated_at                 timestamptz not null default now(),
  updated_by                 uuid references public.profiles (id) on delete set null,
  check (receipt_status <> 'received' or (received_quantity > 0 and storage_location_id is not null and approved_by is not null)),
  check (received_quantity is null or received_quantity <= receivable_quantity)
);
create unique index fg_receipts_number_key on public.fg_receipts (receipt_number);
create unique index fg_receipts_one_pending on public.fg_receipts (production_job_id) where receipt_status = 'pending_approval';
create unique index fg_receipts_request_key on public.fg_receipts (client_request_id) where client_request_id is not null;
create index fg_receipts_item_idx on public.fg_receipts (order_item_id, received_at);
create index fg_receipts_spec_idx on public.fg_receipts (spec_key);
create index fg_receipts_status_idx on public.fg_receipts (receipt_status);

-- -----------------------------------------------------------------------------
-- Dispatch orders & items
-- -----------------------------------------------------------------------------
create table public.dispatch_orders (
  id                     uuid primary key default gen_random_uuid(),
  dispatch_number        text not null,
  plant_id               uuid not null references public.plants (id) on delete restrict,
  customer_id            uuid not null references public.customers (id) on delete restrict,
  sales_order_id         uuid not null references public.sales_orders (id) on delete restrict,
  customer_po_number     text,
  planned_dispatch_date  date not null,
  dispatch_date          timestamptz,
  delivery_address       text,
  contact_person         text,
  contact_number         text,
  transporter_id         uuid references public.transporters (id) on delete restrict,
  priority               public.job_priority not null default 'normal',
  status                 public.dispatch_status not null default 'draft',
  approval_status        text not null default 'pending' check (approval_status in ('pending', 'approved', 'rejected')),
  approved_by            uuid references public.profiles (id) on delete set null,
  approved_at            timestamptz,
  remarks                text,
  cancelled_reason       text,
  client_request_id      uuid,
  created_at             timestamptz not null default now(),
  created_by             uuid references public.profiles (id) on delete set null,
  updated_at             timestamptz not null default now(),
  updated_by             uuid references public.profiles (id) on delete set null
);
create unique index dispatch_orders_number_key on public.dispatch_orders (dispatch_number);
create unique index dispatch_orders_request_key on public.dispatch_orders (client_request_id) where client_request_id is not null;
create index dispatch_orders_order_idx on public.dispatch_orders (sales_order_id);
create index dispatch_orders_date_idx on public.dispatch_orders (plant_id, planned_dispatch_date);
create index dispatch_orders_status_idx on public.dispatch_orders (status);

create table public.dispatch_items (
  id                  uuid primary key default gen_random_uuid(),
  dispatch_order_id   uuid not null references public.dispatch_orders (id) on delete cascade,
  line_no             integer not null,
  order_item_id       uuid not null references public.order_items (id) on delete restrict,
  production_job_id   uuid references public.production_jobs (id) on delete restrict,
  planned_quantity    numeric(14, 3) not null check (planned_quantity > 0),
  excess_approved     boolean not null default false,
  excess_reason       text,
  excess_approved_by  uuid references public.profiles (id) on delete set null,
  remarks             text,
  created_at          timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,
  updated_at          timestamptz not null default now(),
  updated_by          uuid references public.profiles (id) on delete set null,
  check (not excess_approved or excess_reason is not null)
);
create unique index dispatch_items_line_key on public.dispatch_items (dispatch_order_id, line_no);
create unique index dispatch_items_item_key on public.dispatch_items (dispatch_order_id, order_item_id);
create index dispatch_items_order_item_idx on public.dispatch_items (order_item_id);

-- -----------------------------------------------------------------------------
-- Loading sessions (one vehicle trip; may carry several dispatch orders)
-- -----------------------------------------------------------------------------
create table public.loading_sessions (
  id                     uuid primary key default gen_random_uuid(),
  loading_number         text not null,
  plant_id               uuid not null references public.plants (id) on delete restrict,
  vehicle_id             uuid not null references public.vehicles (id) on delete restrict,
  vehicle_number         text not null,
  transporter_id         uuid references public.transporters (id) on delete restrict,
  driver_name            text,
  driver_mobile          text,
  supervisor_id          uuid references public.profiles (id) on delete set null,
  loading_date           date not null,
  planned_start_at       timestamptz,
  planned_end_at         timestamptz,
  status                 public.loading_status not null default 'pending',
  started_at             timestamptz,
  completed_at           timestamptz,
  completed_by           uuid references public.profiles (id) on delete set null,
  variance_reason        text,
  variance_approved_by   uuid references public.profiles (id) on delete set null,
  dispatched_at          timestamptz,
  dispatch_confirmed_by  uuid references public.profiles (id) on delete set null,
  remarks                text,
  cancel_reason          text,
  client_request_id      uuid,
  created_at             timestamptz not null default now(),
  created_by             uuid references public.profiles (id) on delete set null,
  updated_at             timestamptz not null default now(),
  updated_by             uuid references public.profiles (id) on delete set null,
  check (planned_end_at is null or planned_start_at is null or planned_end_at > planned_start_at)
);
create unique index loading_sessions_number_key on public.loading_sessions (loading_number);
create unique index loading_sessions_request_key on public.loading_sessions (client_request_id) where client_request_id is not null;
create unique index loading_sessions_vehicle_active on public.loading_sessions (vehicle_id) where status in ('pending', 'in_progress', 'completed');
create index loading_sessions_date_idx on public.loading_sessions (plant_id, loading_date);

create table public.loading_plan_items (
  id                  uuid primary key default gen_random_uuid(),
  loading_session_id  uuid not null references public.loading_sessions (id) on delete cascade,
  dispatch_item_id    uuid not null references public.dispatch_items (id) on delete restrict,
  planned_quantity    numeric(14, 3) not null check (planned_quantity >= 0),
  created_at          timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,
  updated_at          timestamptz not null default now()
);
create unique index loading_plan_items_key on public.loading_plan_items (loading_session_id, dispatch_item_id);
create index loading_plan_items_ditem_idx on public.loading_plan_items (dispatch_item_id);

-- every loading batch (negative = unloaded correction); permanent
create table public.loading_items (
  id                  uuid primary key default gen_random_uuid(),
  loading_session_id  uuid not null references public.loading_sessions (id) on delete restrict,
  plan_item_id        uuid not null references public.loading_plan_items (id) on delete restrict,
  dispatch_item_id    uuid not null references public.dispatch_items (id) on delete restrict,
  fg_receipt_id       uuid not null references public.fg_receipts (id) on delete restrict,
  storage_location_id uuid not null references public.fg_storage_locations (id) on delete restrict,
  quantity            numeric(14, 3) not null check (quantity <> 0),
  batch_no            integer not null,
  remarks             text,
  client_request_id   uuid,
  created_at          timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,
  created_by_name     text
);
create index loading_items_session_idx on public.loading_items (loading_session_id, created_at);
create index loading_items_request_idx on public.loading_items (client_request_id) where client_request_id is not null;

-- -----------------------------------------------------------------------------
-- Returns
-- -----------------------------------------------------------------------------
create table public.customer_returns (
  id                  uuid primary key default gen_random_uuid(),
  return_number       text not null,
  plant_id            uuid not null references public.plants (id) on delete restrict,
  return_type         text not null check (return_type in ('customer_return', 'dispatch_reversal')),
  customer_id         uuid not null references public.customers (id) on delete restrict,
  loading_session_id  uuid not null references public.loading_sessions (id) on delete restrict,
  return_date         date not null,
  reason              text not null check (length(trim(reason)) >= 3),
  status              text not null default 'pending_inspection' check (status in ('pending_inspection', 'inspected')),
  original_transaction_number text,
  approved_by         uuid references public.profiles (id) on delete set null,
  remarks             text,
  client_request_id   uuid,
  created_at          timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,
  updated_at          timestamptz not null default now(),
  updated_by          uuid references public.profiles (id) on delete set null
);
create unique index customer_returns_number_key on public.customer_returns (return_number);
create unique index customer_returns_request_key on public.customer_returns (client_request_id) where client_request_id is not null;

create table public.return_items (
  id                   uuid primary key default gen_random_uuid(),
  return_id            uuid not null references public.customer_returns (id) on delete restrict,
  dispatch_item_id     uuid not null references public.dispatch_items (id) on delete restrict,
  fg_receipt_id        uuid not null references public.fg_receipts (id) on delete restrict,
  storage_location_id  uuid not null references public.fg_storage_locations (id) on delete restrict,
  quantity             numeric(14, 3) not null check (quantity > 0),
  good_quantity        numeric(14, 3) not null default 0 check (good_quantity >= 0),
  damaged_quantity     numeric(14, 3) not null default 0 check (damaged_quantity >= 0),
  inspection_remarks   text,
  inspected_by         uuid references public.profiles (id) on delete set null,
  inspected_at         timestamptz,
  created_at           timestamptz not null default now(),
  check (good_quantity + damaged_quantity <= quantity)
);
create index return_items_return_idx on public.return_items (return_id);

-- -----------------------------------------------------------------------------
-- Location transfers (headers; the movement itself is in the ledger)
-- -----------------------------------------------------------------------------
create table public.fg_stock_transfers (
  id                 uuid primary key default gen_random_uuid(),
  transfer_number    text not null,
  plant_id           uuid not null references public.plants (id) on delete restrict,
  fg_receipt_id      uuid not null references public.fg_receipts (id) on delete restrict,
  from_location_id   uuid not null references public.fg_storage_locations (id) on delete restrict,
  to_location_id     uuid not null references public.fg_storage_locations (id) on delete restrict,
  stock_status       public.fg_stock_status not null,
  dispatch_item_id   uuid references public.dispatch_items (id) on delete restrict,
  quantity           numeric(14, 3) not null check (quantity > 0),
  remarks            text,
  client_request_id  uuid,
  created_at         timestamptz not null default now(),
  created_by         uuid references public.profiles (id) on delete set null,
  check (from_location_id <> to_location_id)
);
create unique index fg_stock_transfers_number_key on public.fg_stock_transfers (transfer_number);
create unique index fg_stock_transfers_request_key on public.fg_stock_transfers (client_request_id) where client_request_id is not null;

-- -----------------------------------------------------------------------------
-- FG ledger
-- -----------------------------------------------------------------------------
create table public.fg_transactions (
  id                   bigint generated always as identity primary key,
  transaction_number   text not null,
  transaction_type     text not null check (transaction_type in (
                         'FG_RECEIPT', 'STOCK_RESERVATION', 'RESERVATION_RELEASE', 'LOADING_START', 'LOADING_REVERSAL',
                         'LOADING_COMPLETED', 'DISPATCH', 'STOCK_ADJUSTMENT', 'QUALITY_HOLD', 'QUALITY_RELEASE',
                         'DISPATCH_REVERSAL', 'RETURN_RECEIPT', 'RETURN_INSPECTION', 'STOCK_TRANSFER')),
  plant_id             uuid not null references public.plants (id) on delete restrict,
  fg_receipt_id        uuid not null references public.fg_receipts (id) on delete restrict,
  customer_id          uuid not null references public.customers (id) on delete restrict,
  sales_order_id       uuid not null references public.sales_orders (id) on delete restrict,
  order_item_id        uuid not null references public.order_items (id) on delete restrict,
  production_job_id    uuid not null references public.production_jobs (id) on delete restrict,
  product_id           uuid references public.products (id) on delete restrict,
  storage_location_id  uuid not null references public.fg_storage_locations (id) on delete restrict,
  stock_status         public.fg_stock_status not null,
  quantity             numeric(14, 3) not null check (quantity <> 0),
  dispatch_order_id    uuid references public.dispatch_orders (id) on delete restrict,
  dispatch_item_id     uuid references public.dispatch_items (id) on delete restrict,
  loading_session_id   uuid references public.loading_sessions (id) on delete restrict,
  return_id            uuid references public.customer_returns (id) on delete restrict,
  reference_type       text,
  reference_id         uuid,
  transaction_date     timestamptz not null default now(),
  created_by           uuid,
  created_by_name      text,
  approved_by          uuid,
  remarks              text,
  created_at           timestamptz not null default now(),
  check ((stock_status in ('reserved', 'loading', 'dispatched')) = (dispatch_item_id is not null)),
  check ((stock_status in ('loading', 'dispatched')) = (loading_session_id is not null))
);
create index fg_transactions_bucket_idx on public.fg_transactions (fg_receipt_id, storage_location_id, stock_status);
create index fg_transactions_ditem_idx on public.fg_transactions (dispatch_item_id, stock_status) where dispatch_item_id is not null;
create index fg_transactions_session_idx on public.fg_transactions (loading_session_id) where loading_session_id is not null;
create index fg_transactions_item_idx on public.fg_transactions (order_item_id, stock_status);
create index fg_transactions_date_idx on public.fg_transactions (plant_id, transaction_date);
create index fg_transactions_number_idx on public.fg_transactions (transaction_number);

-- -----------------------------------------------------------------------------
-- Dispatch documents & status history
-- -----------------------------------------------------------------------------
create table public.dispatch_documents (
  id                  uuid primary key default gen_random_uuid(),
  plant_id            uuid not null references public.plants (id) on delete restrict,
  dispatch_order_id   uuid not null references public.dispatch_orders (id) on delete restrict,
  loading_session_id  uuid references public.loading_sessions (id) on delete restrict,
  document_type       public.dispatch_document_type not null,
  document_number     text not null check (length(trim(document_number)) between 1 and 60),
  document_date       date not null,
  validity_date       date,
  storage_path        text,
  file_name           text,
  mime_type           text,
  size_bytes          bigint,
  remarks             text,
  uploaded_by         uuid references public.profiles (id) on delete set null,
  uploaded_by_name    text,
  uploaded_at         timestamptz not null default now(),
  check (validity_date is null or validity_date >= document_date)
);
create index dispatch_documents_order_idx on public.dispatch_documents (dispatch_order_id);
create unique index dispatch_documents_path_key on public.dispatch_documents (storage_path) where storage_path is not null;

create table public.dispatch_status_logs (
  id               bigint generated always as identity primary key,
  plant_id         uuid not null references public.plants (id) on delete restrict,
  entity_type      text not null check (entity_type in ('dispatch_order', 'loading_session', 'vehicle', 'fg_receipt')),
  entity_id        uuid not null,
  action           text not null,
  from_status      text,
  to_status        text,
  reason           text,
  details          jsonb,
  changed_by       uuid,
  changed_by_name  text,
  changed_at       timestamptz not null default now()
);
create index dispatch_status_logs_entity_idx on public.dispatch_status_logs (entity_type, entity_id, changed_at);

-- -----------------------------------------------------------------------------
-- Write guards: commands only
-- -----------------------------------------------------------------------------
create or replace function app_private.fg_command_only()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not app_private.in_command() then
    raise exception '% can only be changed through the Finished Goods / Dispatch screens.', replace(tg_table_name, '_', ' ') using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger fg_transactions_immutable before update or delete on public.fg_transactions for each row execute function app_private.prevent_change();
create trigger loading_items_immutable before update or delete on public.loading_items for each row execute function app_private.prevent_change();
create trigger fg_stock_transfers_immutable before update or delete on public.fg_stock_transfers for each row execute function app_private.prevent_change();
create trigger dispatch_status_logs_immutable before update or delete on public.dispatch_status_logs for each row execute function app_private.prevent_change();
do $$
declare t text;
begin
  foreach t in array array['fg_transactions', 'loading_items', 'fg_stock_transfers', 'dispatch_status_logs', 'fg_receipts', 'dispatch_orders', 'customer_returns'] loop
    execute format('create trigger %1$s_no_truncate before truncate on public.%1$I for each statement execute function app_private.prevent_change()', t);
  end loop;
  foreach t in array array['fg_receipts', 'dispatch_orders', 'dispatch_items', 'loading_sessions', 'loading_plan_items', 'customer_returns', 'return_items', 'dispatch_documents'] loop
    execute format('create trigger %1$s_command_only before insert or update or delete on public.%1$I for each row execute function app_private.fg_command_only()', t);
  end loop;
end $$;

-- Phase 3 WIP ledger: receiving FG takes the final operation's accepted output out of WIP
alter table public.wip_transactions drop constraint if exists wip_transactions_txn_type_check;
alter table public.wip_transactions add constraint wip_transactions_txn_type_check
  check (txn_type in ('production_accepted', 'production_consumed', 'transfer_in', 'transfer_out', 'adjustment', 'reversal', 'fg_receipt'));
alter table public.wip_transactions add column if not exists fg_receipt_id uuid references public.fg_receipts (id) on delete restrict;

-- =============================================================================
-- Helpers
-- =============================================================================
-- Specification signature used to decide whether stock of two jobs can be combined
create or replace function app_private.fg_spec_key(p_spec jsonb, p_product uuid)
returns text language sql immutable as $$
  select concat_ws('|',
    coalesce(p_product::text, 'SHEET'),
    coalesce(trim_scale(nullif(p_spec->>'length', '')::numeric)::text, ''),
    coalesce(trim_scale(nullif(p_spec->>'width', '')::numeric)::text, ''),
    coalesce(trim_scale(nullif(p_spec->>'height', '')::numeric)::text, ''),
    coalesce(p_spec->>'ply', ''),
    lower(regexp_replace(coalesce(p_spec->>'board_spec', ''), '\s+', '', 'g')));
$$;

create or replace function app_private.order_item_spec_key(p_item uuid)
returns text language sql stable security definer set search_path = '' as $$
  select app_private.fg_spec_key(jsonb_build_object('length', i.length, 'width', i.width, 'height', i.height, 'ply', i.ply, 'board_spec', i.board_spec), i.product_id)
    from public.order_items i where i.id = p_item;
$$;

create or replace function app_private.fg_balance(p_lot uuid, p_loc uuid, p_status public.fg_stock_status, p_ditem uuid default null, p_session uuid default null)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(t.quantity), 0) from public.fg_transactions t
   where t.fg_receipt_id = p_lot and (p_loc is null or t.storage_location_id = p_loc) and t.stock_status = p_status
     and t.dispatch_item_id is not distinct from p_ditem and t.loading_session_id is not distinct from p_session;
$$;

-- quantity of a dispatch item in a status (all lots, all sessions unless given)
create or replace function app_private.ditem_qty(p_ditem uuid, p_status public.fg_stock_status, p_session uuid default null)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(t.quantity), 0) from public.fg_transactions t
   where t.dispatch_item_id = p_ditem and t.stock_status = p_status and (p_session is null or t.loading_session_id = p_session);
$$;

-- net dispatched quantity against an order item (returns reduce it)
create or replace function app_private.order_item_dispatched(p_item uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(t.quantity), 0) from public.fg_transactions t join public.dispatch_items d on d.id = t.dispatch_item_id
   where d.order_item_id = p_item and t.stock_status = 'dispatched';
$$;

-- what other open dispatch orders still intend to send for an order item
create or replace function app_private.order_item_open_commitment(p_item uuid, p_exclude_order uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(greatest(d.planned_quantity - app_private.ditem_qty(d.id, 'dispatched'), 0)), 0)
    from public.dispatch_items d join public.dispatch_orders o on o.id = d.dispatch_order_id
   where d.order_item_id = p_item and o.id is distinct from p_exclude_order
     and o.status in ('draft', 'approved', 'loading', 'partially_dispatched');
$$;

create or replace function app_private.lock_lots(p_lots uuid[])
returns void language sql security definer set search_path = '' as $$
  select null from (select id from public.fg_receipts where id = any(p_lots) order by id for update) x;
$$;

-- one ledger row
create or replace function app_private.fg_post(
  p_lot uuid, p_loc uuid, p_status public.fg_stock_status, p_qty numeric, p_type text, p_txn text,
  p_ditem uuid default null, p_session uuid default null, p_return uuid default null,
  p_ref_type text default null, p_ref_id uuid default null, p_remarks text default null, p_approved uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  bal numeric;
  r public.fg_receipts%rowtype;
  loc text;
begin
  if p_qty = 0 then return; end if;
  if p_qty < 0 then
    bal := app_private.fg_balance(p_lot, p_loc, p_status, p_ditem, p_session);
    if bal + p_qty < 0 then
      select location_code into loc from public.fg_storage_locations where id = p_loc;
      raise exception 'Not enough % stock: only % at % for lot %.', replace(p_status::text, '_', ' '), app_private.fmt_qty(bal), loc,
        (select receipt_number from public.fg_receipts where id = p_lot) using errcode = 'P0001', hint = 'INSUFFICIENT_STOCK';
    end if;
  end if;
  select * into r from public.fg_receipts where id = p_lot;
  insert into public.fg_transactions (transaction_number, transaction_type, plant_id, fg_receipt_id, customer_id, sales_order_id, order_item_id,
                                      production_job_id, product_id, storage_location_id, stock_status, quantity, dispatch_order_id,
                                      dispatch_item_id, loading_session_id, return_id, reference_type, reference_id, created_by,
                                      created_by_name, approved_by, remarks)
  values (p_txn, p_type, r.plant_id, r.id, r.customer_id, r.sales_order_id, r.order_item_id, r.production_job_id, r.product_id, p_loc,
          p_status, p_qty, (select d.dispatch_order_id from public.dispatch_items d where d.id = p_ditem), p_ditem, p_session, p_return,
          p_ref_type, p_ref_id, auth.uid(), coalesce(app_private.current_username(), 'system'), p_approved, p_remarks);
end;
$$;

-- move between two buckets (same transaction number, totals conserved)
create or replace function app_private.fg_move(
  p_lot uuid, p_qty numeric, p_type text, p_txn text,
  p_from_loc uuid, p_from_status public.fg_stock_status, p_from_ditem uuid, p_from_session uuid,
  p_to_loc uuid, p_to_status public.fg_stock_status, p_to_ditem uuid, p_to_session uuid,
  p_return uuid default null, p_ref_type text default null, p_ref_id uuid default null, p_remarks text default null, p_approved uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_qty <= 0 then raise exception 'Quantity must be greater than zero.'; end if;
  perform app_private.fg_post(p_lot, p_from_loc, p_from_status, -p_qty, p_type, p_txn, p_from_ditem, p_from_session, p_return, p_ref_type, p_ref_id, p_remarks, p_approved);
  perform app_private.fg_post(p_lot, p_to_loc, p_to_status, p_qty, p_type, p_txn, p_to_ditem, p_to_session, p_return, p_ref_type, p_ref_id, p_remarks, p_approved);
end;
$$;

create or replace function app_private.dlog(p_plant uuid, p_entity text, p_id uuid, p_action text, p_from text, p_to text, p_reason text, p_details jsonb default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.dispatch_status_logs (plant_id, entity_type, entity_id, action, from_status, to_status, reason, details, changed_by, changed_by_name)
  values (p_plant, p_entity, p_id, p_action, p_from, p_to, p_reason, p_details, auth.uid(), coalesce(app_private.current_username(), 'system'));
$$;

-- final (last active) operation of a job
create or replace function app_private.final_operation(p_job uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select o.id from public.job_operations o
   where o.production_job_id = p_job and o.status not in ('cancelled', 'skipped')
   order by o.operation_sequence desc limit 1;
$$;

-- dispatch order status follows its quantities
create or replace function app_private.refresh_dispatch_order(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.dispatch_orders%rowtype;
  all_sent boolean;
  any_sent boolean;
  any_loading boolean;
  new_status public.dispatch_status;
begin
  select * into o from public.dispatch_orders where id = p_id for update;
  if o.status in ('cancelled', 'closed') then return; end if;
  select bool_and(app_private.ditem_qty(d.id, 'dispatched') >= d.planned_quantity),
         bool_or(app_private.ditem_qty(d.id, 'dispatched') > 0)
    into all_sent, any_sent
    from public.dispatch_items d where d.dispatch_order_id = o.id;
  any_loading := exists (
    select 1 from public.loading_plan_items p join public.loading_sessions s on s.id = p.loading_session_id
      join public.dispatch_items d on d.id = p.dispatch_item_id
     where d.dispatch_order_id = o.id and s.status in ('in_progress', 'completed') and p.planned_quantity > 0);
  new_status := case
    when coalesce(all_sent, false) then 'dispatched'
    when coalesce(any_sent, false) then 'partially_dispatched'
    when any_loading then 'loading'
    when o.approval_status = 'approved' then 'approved'
    else 'draft' end;
  if new_status <> o.status then
    perform app_private.begin_command();
    update public.dispatch_orders set status = new_status, updated_at = now() where id = o.id;
    perform app_private.dlog(o.plant_id, 'dispatch_order', o.id, 'status', o.status::text, new_status::text, null);
  end if;
end;
$$;

-- =============================================================================
-- FG RECEIPTS
-- =============================================================================
create or replace function app_private.create_fg_receipt(p_job uuid, p_auto boolean, p_request uuid, p_remarks text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  j public.production_jobs%rowtype;
  fop public.job_operations%rowtype;
  receivable numeric;
  new_id uuid;
  num text;
begin
  select * into j from public.production_jobs where id = p_job;
  if not found then raise exception 'Job not found.'; end if;
  if j.status <> 'completed' then
    if p_auto then return null; end if;
    raise exception 'Job % is % — only completed jobs (all mandatory operations completed) can be received into finished goods.', j.job_number, replace(j.status::text, '_', ' ');
  end if;
  if exists (select 1 from public.fg_receipts r where r.production_job_id = j.id and r.receipt_status = 'pending_approval') then
    if p_auto then return null; end if;
    raise exception 'Job % already has a receipt waiting for quality approval.', j.job_number;
  end if;
  select * into fop from public.job_operations where id = app_private.final_operation(j.id);
  receivable := app_private.wip_balance(fop.id, 'output');
  if receivable <= 0 then
    if p_auto then return null; end if;
    raise exception 'Nothing left to receive for job %: all accepted output of the final operation is already in finished goods.', j.job_number;
  end if;
  perform app_private.begin_command();
  num := app_private.next_document_number('FGR');
  insert into public.fg_receipts (receipt_number, plant_id, production_job_id, final_operation_id, sales_order_id, order_item_id, customer_id,
                                  product_id, specification, spec_key, production_quantity, accepted_quantity, rejected_quantity,
                                  receivable_quantity, remarks, is_auto, client_request_id, created_by, updated_by)
  values (num, j.plant_id, j.id, fop.id, j.sales_order_id, j.order_item_id, j.customer_id, j.product_id, j.specification,
          app_private.fg_spec_key(j.specification, j.product_id), j.planned_quantity, fop.accepted_quantity,
          (select coalesce(sum(o.rejected_quantity), 0) from public.job_operations o where o.production_job_id = j.id),
          receivable, nullif(trim(p_remarks), ''), p_auto, p_request, auth.uid(), auth.uid())
  returning id into new_id;
  perform app_private.dlog(j.plant_id, 'fg_receipt', new_id, case when p_auto then 'auto_created' else 'created' end, null, 'pending_approval', p_remarks);
  perform app_private.notify(j.plant_id, 'fg_quality_pending', 'warning', format('FG quality approval pending: %s', j.job_number),
    format('%s: %s ready to receive into finished goods.', num, app_private.fmt_qty(receivable)), '/fg/receipts', 'fg.approve', 'fg_receipt', new_id);
  return new_id;
end;
$$;

-- Job completed (Phase 3) → receipt waiting for quality approval
create or replace function app_private.production_jobs_fg_receipt()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    perform app_private.create_fg_receipt(new.id, true, null, 'Created when the job was completed');
  end if;
  return null;
end;
$$;
create trigger production_jobs_fg_receipt after update of status on public.production_jobs
  for each row execute function app_private.production_jobs_fg_receipt();

create or replace function public.initiate_fg_receipt(p_job_id uuid, p_remarks text default null, p_client_request_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  existing uuid;
  j public.production_jobs%rowtype;
begin
  perform app_private.require_permission('fg.manage');
  if p_client_request_id is not null then
    select id into existing from public.fg_receipts where client_request_id = p_client_request_id;
    if found then return existing; end if;
  end if;
  select * into j from public.production_jobs where id = p_job_id;
  if not found or not public.can_access_plant(j.plant_id) then raise exception 'Job not found.'; end if;
  return app_private.create_fg_receipt(p_job_id, false, p_client_request_id, p_remarks);
end;
$$;

-- Quality approval: approved → available stock, held → quality hold. Rejected production never gets here.
create or replace function public.approve_fg_receipt(p_receipt_id uuid, p_approved_quantity numeric, p_hold_quantity numeric, p_location_id uuid, p_remarks text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r public.fg_receipts%rowtype;
  fop public.job_operations%rowtype;
  avail numeric;
  total numeric;
  txn text;
begin
  perform app_private.require_permission('fg.approve');
  select * into r from public.fg_receipts where id = p_receipt_id for update;
  if not found or not public.can_access_plant(r.plant_id) then raise exception 'Receipt not found.'; end if;
  if r.receipt_status <> 'pending_approval' then
    return jsonb_build_object('id', r.id, 'receipt_number', r.receipt_number, 'already_done', true, 'status', r.receipt_status);
  end if;
  p_approved_quantity := coalesce(p_approved_quantity, 0);
  p_hold_quantity := coalesce(p_hold_quantity, 0);
  if p_approved_quantity < 0 or p_hold_quantity < 0 then raise exception 'Quantities cannot be negative.'; end if;
  total := p_approved_quantity + p_hold_quantity;
  if total <= 0 then raise exception 'Enter the quality-approved quantity (or reject the receipt).'; end if;
  if total > r.receivable_quantity then
    raise exception 'Only % can be received for this job (accepted at the final operation and not yet in FG).', app_private.fmt_qty(r.receivable_quantity);
  end if;
  if p_hold_quantity > 0 then p_remarks := app_private.require_reason(p_remarks, 'put stock on quality hold'); end if;
  if not exists (select 1 from public.fg_storage_locations l where l.id = p_location_id and l.is_active and l.plant_id = r.plant_id) then
    raise exception 'Select an active storage location.';
  end if;
  select * into fop from public.job_operations where id = r.final_operation_id for update;
  avail := app_private.wip_balance(fop.id, 'output');
  if total > avail then
    raise exception 'Only % accepted output is still waiting at the final operation.', app_private.fmt_qty(avail);
  end if;

  perform app_private.begin_command();
  insert into public.wip_transactions (plant_id, production_job_id, job_operation_id, bucket, txn_type, quantity, fg_receipt_id, created_by)
  values (r.plant_id, r.production_job_id, fop.id, 'output', 'fg_receipt', -total, r.id, auth.uid());
  update public.fg_receipts
     set receipt_status = 'received', quality_approved_quantity = p_approved_quantity, hold_quantity = p_hold_quantity,
         received_quantity = total, storage_location_id = p_location_id, received_at = now(), received_by = auth.uid(),
         approved_by = auth.uid(), approved_at = now(), remarks = coalesce(nullif(trim(p_remarks), ''), remarks),
         updated_at = now(), updated_by = auth.uid()
   where id = r.id;
  txn := app_private.next_document_number('FGT');
  if p_approved_quantity > 0 then
    perform app_private.fg_post(r.id, p_location_id, 'available', p_approved_quantity, 'FG_RECEIPT', txn, p_ref_type => 'fg_receipt', p_ref_id => r.id, p_approved => auth.uid());
  end if;
  if p_hold_quantity > 0 then
    perform app_private.fg_post(r.id, p_location_id, 'quality_hold', p_hold_quantity, 'QUALITY_HOLD', txn, p_ref_type => 'fg_receipt', p_ref_id => r.id, p_remarks => p_remarks, p_approved => auth.uid());
  end if;
  perform app_private.dlog(r.plant_id, 'fg_receipt', r.id, 'received', 'pending_approval', 'received', p_remarks,
    jsonb_build_object('approved', p_approved_quantity, 'hold', p_hold_quantity));
  perform app_private.notify(r.plant_id, 'fg_received', 'info',
    format('FG received: %s', (select job_number from public.production_jobs where id = r.production_job_id)),
    format('%s: %s available%s.', r.receipt_number, app_private.fmt_qty(p_approved_quantity),
           case when p_hold_quantity > 0 then ', ' || app_private.fmt_qty(p_hold_quantity) || ' on quality hold' else '' end),
    '/fg/stock', 'dispatch.view', 'fg_receipt', r.id);
  return jsonb_build_object('id', r.id, 'receipt_number', r.receipt_number, 'available', p_approved_quantity, 'hold', p_hold_quantity, 'already_done', false);
end;
$$;

create or replace function public.reject_fg_receipt(p_receipt_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.fg_receipts%rowtype;
begin
  perform app_private.require_permission('fg.approve');
  p_reason := app_private.require_reason(p_reason, 'reject a finished goods receipt');
  select * into r from public.fg_receipts where id = p_receipt_id for update;
  if not found or not public.can_access_plant(r.plant_id) then raise exception 'Receipt not found.'; end if;
  if r.receipt_status <> 'pending_approval' then raise exception 'Receipt % is already %.', r.receipt_number, r.receipt_status; end if;
  perform app_private.begin_command();
  update public.fg_receipts set receipt_status = 'rejected', rejection_reason = p_reason, approved_by = auth.uid(), approved_at = now(),
         updated_at = now(), updated_by = auth.uid() where id = r.id;
  perform app_private.dlog(r.plant_id, 'fg_receipt', r.id, 'rejected', 'pending_approval', 'rejected', p_reason);
end;
$$;

-- =============================================================================
-- STOCK COMMANDS: hold, release, transfer, adjustment
-- =============================================================================
create or replace function app_private.check_lot(p_lot uuid)
returns public.fg_receipts language plpgsql security definer set search_path = '' as $$
declare r public.fg_receipts%rowtype;
begin
  select * into r from public.fg_receipts where id = p_lot;
  if not found or not public.can_access_plant(r.plant_id) or r.receipt_status <> 'received' then raise exception 'Stock lot not found.'; end if;
  return r;
end;
$$;

create or replace function app_private.fg_request_done(p_req uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_req is not null and exists (select 1 from public.fg_transactions t where t.reference_type = 'request' and t.reference_id = p_req);
$$;

create or replace function public.fg_hold_stock(p_lot uuid, p_location_id uuid, p_quantity numeric, p_reason text, p_client_request_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('fg.manage');
  if app_private.fg_request_done(p_client_request_id) then return; end if;
  p_reason := app_private.require_reason(p_reason, 'put stock on quality hold');
  perform app_private.check_lot(p_lot);
  perform app_private.lock_lots(array[p_lot]);
  perform app_private.begin_command();
  perform app_private.fg_move(p_lot, p_quantity, 'QUALITY_HOLD', app_private.next_document_number('FGT'),
    p_location_id, 'available', null, null, p_location_id, 'quality_hold', null, null,
    p_ref_type => 'request', p_ref_id => p_client_request_id, p_remarks => p_reason);
end;
$$;

create or replace function public.fg_release_hold(p_lot uuid, p_location_id uuid, p_quantity numeric, p_to_status public.fg_stock_status, p_reason text, p_client_request_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('fg.approve');
  if app_private.fg_request_done(p_client_request_id) then return; end if;
  if p_to_status not in ('available', 'damaged') then raise exception 'Held stock is released to Available or written down as Damaged.'; end if;
  p_reason := app_private.require_reason(p_reason, 'release quality hold');
  perform app_private.check_lot(p_lot);
  perform app_private.lock_lots(array[p_lot]);
  perform app_private.begin_command();
  perform app_private.fg_move(p_lot, p_quantity, 'QUALITY_RELEASE', app_private.next_document_number('FGT'),
    p_location_id, 'quality_hold', null, null, p_location_id, p_to_status, null, null,
    p_ref_type => 'request', p_ref_id => p_client_request_id, p_remarks => p_reason, p_approved => auth.uid());
end;
$$;

-- Move stock between storage locations (company total unchanged)
create or replace function public.transfer_fg_stock(p_transfer jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_lot   uuid := nullif(p_transfer->>'fg_receipt_id', '')::uuid;
  v_from  uuid := nullif(p_transfer->>'from_location_id', '')::uuid;
  v_to    uuid := nullif(p_transfer->>'to_location_id', '')::uuid;
  v_qty   numeric := nullif(p_transfer->>'quantity', '')::numeric;
  v_st    public.fg_stock_status := coalesce(nullif(p_transfer->>'stock_status', ''), 'available')::public.fg_stock_status;
  v_ditem uuid := nullif(p_transfer->>'dispatch_item_id', '')::uuid;
  req     uuid := nullif(p_transfer->>'client_request_id', '')::uuid;
  r       public.fg_receipts%rowtype;
  num     text;
  existing record;
begin
  if not (public.has_permission('fg.manage') or (v_st = 'reserved' and public.has_permission('dispatch.entry'))) then
    raise exception 'You do not have permission to move finished goods.' using errcode = '42501';
  end if;
  if req is not null then
    select id, transfer_number into existing from public.fg_stock_transfers where client_request_id = req;
    if found then return jsonb_build_object('id', existing.id, 'transfer_number', existing.transfer_number, 'duplicate_request', true); end if;
  end if;
  if v_st not in ('available', 'reserved', 'quality_hold', 'damaged', 'returned_pending') then
    raise exception 'Stock that is % cannot be moved between locations.', v_st;
  end if;
  if (v_st = 'reserved') <> (v_ditem is not null) then raise exception 'Reserved stock is moved per dispatch item.'; end if;
  if v_qty is null or v_qty <= 0 then raise exception 'Quantity must be greater than zero.'; end if;
  if v_from = v_to then raise exception 'Choose a different destination location.'; end if;
  r := app_private.check_lot(v_lot);
  if not exists (select 1 from public.fg_storage_locations l where l.id = v_to and l.is_active and l.plant_id = r.plant_id) then
    raise exception 'Destination location is inactive or not found.';
  end if;
  perform app_private.lock_lots(array[v_lot]);
  perform app_private.begin_command();
  num := app_private.next_document_number('FST');
  insert into public.fg_stock_transfers (transfer_number, plant_id, fg_receipt_id, from_location_id, to_location_id, stock_status, dispatch_item_id,
                                         quantity, remarks, client_request_id, created_by)
  values (num, r.plant_id, v_lot, v_from, v_to, v_st, v_ditem, v_qty, nullif(trim(p_transfer->>'remarks'), ''), req, auth.uid())
  returning id into existing;
  perform app_private.fg_move(v_lot, v_qty, 'STOCK_TRANSFER', num, v_from, v_st, v_ditem, null, v_to, v_st, v_ditem, null,
    p_ref_type => 'fg_stock_transfer', p_ref_id => existing.id, p_remarks => nullif(trim(p_transfer->>'remarks'), ''));
  return jsonb_build_object('id', existing.id, 'transfer_number', num, 'duplicate_request', false);
end;
$$;

-- Physical count corrections (manager); never on reserved / loading / dispatched stock
create or replace function public.adjust_fg_stock(p_lot uuid, p_location_id uuid, p_status public.fg_stock_status, p_delta numeric, p_reason text, p_client_request_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('fg.approve');
  if app_private.fg_request_done(p_client_request_id) then return; end if;
  if p_status not in ('available', 'quality_hold', 'damaged') then raise exception 'Only available, held or damaged stock can be adjusted.'; end if;
  if coalesce(p_delta, 0) = 0 then raise exception 'Enter the quantity to add (+) or remove (−).'; end if;
  p_reason := app_private.require_reason(p_reason, 'adjust stock');
  perform app_private.check_lot(p_lot);
  if not exists (select 1 from public.fg_storage_locations where id = p_location_id) then raise exception 'Location not found.'; end if;
  perform app_private.lock_lots(array[p_lot]);
  perform app_private.begin_command();
  perform app_private.fg_post(p_lot, p_location_id, p_status, p_delta, 'STOCK_ADJUSTMENT', app_private.next_document_number('FGT'),
    p_ref_type => 'request', p_ref_id => p_client_request_id, p_remarks => p_reason, p_approved => auth.uid());
end;
$$;

-- =============================================================================
-- DISPATCH ORDERS
-- p_header: {sales_order_id, planned_dispatch_date, delivery_address, contact_person, contact_number,
--            transporter_id, priority, remarks, client_request_id}
-- p_items:  [{order_item_id, planned_quantity, production_job_id?, excess_reason?, remarks?}]
-- =============================================================================
create or replace function public.save_dispatch_order(p_id uuid, p_header jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req   uuid := nullif(p_header->>'client_request_id', '')::uuid;
  o     public.dispatch_orders%rowtype;
  so    public.sales_orders%rowtype;
  c     public.customers%rowtype;
  it    jsonb;
  oi    public.order_items%rowtype;
  n     int := 0;
  v_qty numeric;
  room  numeric;
  v_exc text;
  v_job uuid;
  new_id uuid;
begin
  perform app_private.require_permission('dispatch.entry');
  if p_id is null and req is not null then
    select id into new_id from public.dispatch_orders where client_request_id = req;
    if found then return new_id; end if;
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one item to dispatch.';
  end if;

  if p_id is null then
    select * into so from public.sales_orders where id = nullif(p_header->>'sales_order_id', '')::uuid;
  else
    select * into o from public.dispatch_orders where id = p_id for update;
    if not found or not public.can_access_plant(o.plant_id) then raise exception 'Dispatch order not found.'; end if;
    if o.status <> 'draft' then raise exception 'Dispatch % is %; only orders waiting for approval can be edited.', o.dispatch_number, o.status; end if;
    select * into so from public.sales_orders where id = o.sales_order_id;
  end if;
  if so.id is null or not public.can_access_plant(so.plant_id) then raise exception 'Customer order not found.'; end if;
  if so.status in ('draft', 'cancelled') then raise exception 'Order % is % — it cannot be dispatched.', so.order_number, so.status; end if;
  select * into c from public.customers where id = so.customer_id;
  if nullif(p_header->>'planned_dispatch_date', '') is null then raise exception 'Enter the planned dispatch date.'; end if;

  perform app_private.begin_command();
  if p_id is null then
    insert into public.dispatch_orders (dispatch_number, plant_id, customer_id, sales_order_id, customer_po_number, planned_dispatch_date,
                                        delivery_address, contact_person, contact_number, transporter_id, priority, remarks,
                                        client_request_id, created_by, updated_by)
    values (app_private.next_document_number('DSP'), so.plant_id, so.customer_id, so.id, so.customer_po_number,
            (p_header->>'planned_dispatch_date')::date,
            coalesce(nullif(trim(p_header->>'delivery_address'), ''), c.shipping_address, c.billing_address),
            coalesce(nullif(trim(p_header->>'contact_person'), ''), c.contact_person),
            coalesce(nullif(trim(p_header->>'contact_number'), ''), c.mobile),
            nullif(p_header->>'transporter_id', '')::uuid,
            coalesce(nullif(p_header->>'priority', ''), 'normal')::public.job_priority,
            nullif(trim(p_header->>'remarks'), ''), req, auth.uid(), auth.uid())
    returning * into o;
  else
    update public.dispatch_orders
       set planned_dispatch_date = (p_header->>'planned_dispatch_date')::date,
           delivery_address = nullif(trim(p_header->>'delivery_address'), ''),
           contact_person = nullif(trim(p_header->>'contact_person'), ''),
           contact_number = nullif(trim(p_header->>'contact_number'), ''),
           transporter_id = nullif(p_header->>'transporter_id', '')::uuid,
           priority = coalesce(nullif(p_header->>'priority', ''), 'normal')::public.job_priority,
           remarks = nullif(trim(p_header->>'remarks'), ''), updated_at = now(), updated_by = auth.uid()
     where id = o.id returning * into o;
    delete from public.dispatch_items where dispatch_order_id = o.id;
  end if;
  if o.transporter_id is not null and not exists (select 1 from public.transporters t where t.id = o.transporter_id and t.plant_id = o.plant_id) then
    raise exception 'Transporter not found.';
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    n := n + 1;
    select * into oi from public.order_items where id = nullif(it->>'order_item_id', '')::uuid;
    if not found or oi.sales_order_id <> so.id then raise exception 'Line %: item does not belong to order %.', n, so.order_number; end if;
    if oi.status = 'cancelled' then raise exception 'Line %: order item is cancelled.', n; end if;
    v_qty := nullif(it->>'planned_quantity', '')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Line %: enter the quantity to dispatch.', n; end if;
    room := oi.ordered_quantity - app_private.order_item_dispatched(oi.id) - app_private.order_item_open_commitment(oi.id, o.id);
    v_exc := nullif(trim(it->>'excess_reason'), '');
    if v_qty > room then
      if v_exc is null or not public.has_permission('dispatch.approve') then
        raise exception 'Line %: % planned but only % of the order is still pending (ordered %, dispatched or planned elsewhere %). A manager must approve sending more.',
          n, app_private.fmt_qty(v_qty), app_private.fmt_qty(greatest(room, 0)), app_private.fmt_qty(oi.ordered_quantity),
          app_private.fmt_qty(oi.ordered_quantity - greatest(room, 0)) using errcode = 'P0001', hint = 'EXCESS_ORDER_QTY';
      end if;
    else
      v_exc := null;
    end if;
    v_job := nullif(it->>'production_job_id', '')::uuid;
    if v_job is not null and not exists (select 1 from public.production_jobs j where j.id = v_job and j.order_item_id = oi.id) then
      raise exception 'Line %: the selected job is not for this order item.', n;
    end if;
    insert into public.dispatch_items (dispatch_order_id, line_no, order_item_id, production_job_id, planned_quantity, excess_approved,
                                       excess_reason, excess_approved_by, remarks, created_by, updated_by)
    values (o.id, n, oi.id, v_job, v_qty, v_exc is not null, v_exc, case when v_exc is not null then auth.uid() end,
            nullif(trim(it->>'remarks'), ''), auth.uid(), auth.uid());
  end loop;

  perform app_private.dlog(o.plant_id, 'dispatch_order', o.id, case when p_id is null then 'created' else 'edited' end, null, 'draft', null,
    jsonb_build_object('items', n, 'planned_date', o.planned_dispatch_date));
  if p_id is null then
    perform app_private.notify(o.plant_id, 'dispatch_created', 'info', format('Dispatch %s created — approval pending', o.dispatch_number),
      format('%s · order %s · planned %s', c.customer_name, so.order_number, to_char(o.planned_dispatch_date, 'DD Mon')),
      '/dispatch/orders/' || o.id, 'dispatch.approve', 'dispatch_order', o.id);
  end if;
  return o.id;
end;
$$;

-- What each item still needs and what stock could cover it (used before approval)
create or replace function public.dispatch_stock_check(p_dispatch_order_id uuid)
returns table (dispatch_item_id uuid, line_no integer, item_label text, planned numeric, reserved numeric, loading numeric, dispatched numeric,
               required numeric, available_same_order numeric, available_matching_other numeric, shortage numeric, jobs_in_progress text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.has_permission('dispatch.view') or public.has_permission('fg.view')) then
    raise exception 'You do not have permission to view dispatch.' using errcode = '42501';
  end if;
  return query
  with items as (
    select d.*, oi.ordered_quantity, app_private.order_item_spec_key(oi.id) as skey,
           coalesce(p.product_code || ' ' || p.product_name, oi.description, 'Custom sheet') as lbl
      from public.dispatch_items d join public.order_items oi on oi.id = d.order_item_id
      left join public.products p on p.id = oi.product_id
      join public.dispatch_orders o on o.id = d.dispatch_order_id
     where d.dispatch_order_id = p_dispatch_order_id and public.can_access_plant(o.plant_id)
  ), fig as (
    select i.*, app_private.ditem_qty(i.id, 'reserved') as res, app_private.ditem_qty(i.id, 'loading') as ld, app_private.ditem_qty(i.id, 'dispatched') as dsp
      from items i
  )
  select f.id, f.line_no, f.lbl, f.planned_quantity, f.res, f.ld, f.dsp,
         greatest(f.planned_quantity - f.res - f.ld - f.dsp, 0),
         coalesce((select sum(t.quantity) from public.fg_transactions t where t.order_item_id = f.order_item_id and t.stock_status = 'available'), 0),
         coalesce((select sum(t.quantity) from public.fg_transactions t join public.fg_receipts r on r.id = t.fg_receipt_id
                    where r.spec_key = f.skey and t.order_item_id <> f.order_item_id and t.stock_status = 'available'), 0),
         greatest(greatest(f.planned_quantity - f.res - f.ld - f.dsp, 0)
                  - coalesce((select sum(t.quantity) from public.fg_transactions t where t.order_item_id = f.order_item_id and t.stock_status = 'available'), 0), 0),
         (select string_agg(j.job_number || ' (' || replace(j.status::text, '_', ' ') || ')', ', ' order by j.job_number)
            from public.production_jobs j where j.order_item_id = f.order_item_id and j.status not in ('completed', 'cancelled'))
    from fig f order by f.line_no;
end;
$$;

-- Reserve stock for one dispatch item. p_lots (optional): [{fg_receipt_id, storage_location_id, quantity}]
create or replace function app_private.reserve_item(p_ditem uuid, p_qty numeric, p_lots jsonb, p_allow_partial boolean, p_txn text)
returns numeric language plpgsql security definer set search_path = '' as $$
declare
  d    public.dispatch_items%rowtype;
  skey text;
  ids  uuid[];
  rec  record;
  l    jsonb;
  bal  numeric;
  take numeric;
  left_qty numeric := p_qty;
  done numeric := 0;
  lr   public.fg_receipts%rowtype;
begin
  if p_qty <= 0 then return 0; end if;
  select * into d from public.dispatch_items where id = p_ditem;
  skey := app_private.order_item_spec_key(d.order_item_id);

  if p_lots is not null and jsonb_typeof(p_lots) = 'array' and jsonb_array_length(p_lots) > 0 then
    select array_agg(distinct (x->>'fg_receipt_id')::uuid) into ids from jsonb_array_elements(p_lots) x;
    perform app_private.lock_lots(ids);
    for l in select * from jsonb_array_elements(p_lots) loop
      select * into lr from public.fg_receipts where id = (l->>'fg_receipt_id')::uuid;
      if lr.id is null or lr.receipt_status <> 'received' then raise exception 'Stock lot not found.'; end if;
      if lr.order_item_id <> d.order_item_id and lr.spec_key <> skey then
        raise exception 'Lot % does not match this item (product, size, ply and board must be the same).', lr.receipt_number;
      end if;
      take := least(nullif(l->>'quantity', '')::numeric, left_qty);
      if take is null or take <= 0 then continue; end if;
      perform app_private.fg_move(lr.id, take, 'STOCK_RESERVATION', p_txn,
        (l->>'storage_location_id')::uuid, 'available', null, null, (l->>'storage_location_id')::uuid, 'reserved', d.id, null,
        p_ref_type => 'dispatch_item', p_ref_id => d.id, p_approved => auth.uid());
      left_qty := left_qty - take; done := done + take;
      exit when left_qty <= 0;
    end loop;
  else
    -- FIFO from this order item's own stock
    select array_agg(r.id) into ids from public.fg_receipts r where r.order_item_id = d.order_item_id and r.receipt_status = 'received';
    if ids is not null then perform app_private.lock_lots(ids); end if;
    for rec in
      select t.fg_receipt_id, t.storage_location_id, sum(t.quantity) as bal
        from public.fg_transactions t join public.fg_receipts r on r.id = t.fg_receipt_id
        join public.fg_storage_locations sl on sl.id = t.storage_location_id
       where t.order_item_id = d.order_item_id and t.stock_status = 'available'
       group by t.fg_receipt_id, t.storage_location_id, r.received_at, sl.location_code
      having sum(t.quantity) > 0
       order by r.received_at, sl.location_code
    loop
      take := least(rec.bal, left_qty);
      perform app_private.fg_move(rec.fg_receipt_id, take, 'STOCK_RESERVATION', p_txn,
        rec.storage_location_id, 'available', null, null, rec.storage_location_id, 'reserved', d.id, null,
        p_ref_type => 'dispatch_item', p_ref_id => d.id, p_approved => auth.uid());
      left_qty := left_qty - take; done := done + take;
      exit when left_qty <= 0;
    end loop;
  end if;
  if left_qty > 0 and not p_allow_partial then
    raise exception 'Not enough stock: required %, available %, shortage %.', app_private.fmt_qty(p_qty), app_private.fmt_qty(done), app_private.fmt_qty(left_qty)
      using errcode = 'P0001', hint = 'SHORTAGE';
  end if;
  return done;
end;
$$;

-- shared by approve / top-up. p_lines: [{dispatch_item_id, reserve_quantity?, lots?}]
create or replace function app_private.reserve_order(p_order public.dispatch_orders, p_lines jsonb, p_allow_partial boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d      record;
  line   jsonb;
  want   numeric;
  got    numeric;
  txn    text := app_private.next_document_number('FGT');
  res    jsonb := '[]'::jsonb;
  short_msg text := '';
  chk    record;
begin
  -- shortage message first (complete picture for the user)
  if not p_allow_partial then
    for chk in select * from public.dispatch_stock_check(p_order.id) loop
      line := (select x from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) x where (x->>'dispatch_item_id')::uuid = chk.dispatch_item_id limit 1);
      want := coalesce(nullif(line->>'reserve_quantity', '')::numeric, chk.required);
      if line ? 'lots' then continue; end if;
      if want > chk.available_same_order then
        short_msg := short_msg || format(E'\n• Line %s %s: required %s, available %s, shortage %s%s', chk.line_no, chk.item_label,
          app_private.fmt_qty(want), app_private.fmt_qty(chk.available_same_order), app_private.fmt_qty(want - chk.available_same_order),
          case when chk.jobs_in_progress is not null then ' — in production: ' || chk.jobs_in_progress else '' end);
      end if;
    end loop;
    if short_msg <> '' then
      raise exception 'Not enough finished goods to reserve:%', short_msg using errcode = 'P0001', hint = 'SHORTAGE';
    end if;
  end if;
  perform app_private.begin_command();
  for d in select * from public.dispatch_items where dispatch_order_id = p_order.id order by line_no loop
    line := (select x from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) x where (x->>'dispatch_item_id')::uuid = d.id limit 1);
    want := coalesce(nullif(line->>'reserve_quantity', '')::numeric,
                     greatest(d.planned_quantity - app_private.ditem_qty(d.id, 'reserved') - app_private.ditem_qty(d.id, 'loading') - app_private.ditem_qty(d.id, 'dispatched'), 0));
    if want < 0 then raise exception 'Reserve quantity cannot be negative.'; end if;
    got := app_private.reserve_item(d.id, want, line->'lots', p_allow_partial, txn);
    res := res || jsonb_build_object('dispatch_item_id', d.id, 'line_no', d.line_no, 'requested', want, 'reserved', got, 'shortage', want - got);
  end loop;
  return res;
end;
$$;

create or replace function public.approve_dispatch_order(p_id uuid, p_lines jsonb default null, p_allow_partial boolean default false, p_remarks text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o public.dispatch_orders%rowtype;
  res jsonb;
  short numeric;
begin
  perform app_private.require_permission('dispatch.approve');
  select * into o from public.dispatch_orders where id = p_id for update;
  if not found or not public.can_access_plant(o.plant_id) then raise exception 'Dispatch order not found.'; end if;
  if o.status <> 'draft' then raise exception 'Dispatch % is already %.', o.dispatch_number, o.status; end if;
  res := app_private.reserve_order(o, p_lines, p_allow_partial);
  update public.dispatch_orders set approval_status = 'approved', status = 'approved', approved_by = auth.uid(), approved_at = now(),
         updated_at = now(), updated_by = auth.uid() where id = o.id;
  perform app_private.dlog(o.plant_id, 'dispatch_order', o.id, 'approved', 'draft', 'approved', p_remarks, jsonb_build_object('reservation', res));
  select coalesce(sum((x->>'shortage')::numeric), 0) into short from jsonb_array_elements(res) x;
  perform app_private.notify(o.plant_id, case when short > 0 then 'stock_shortage' else 'reservation_completed' end,
    case when short > 0 then 'warning' else 'info' end,
    format('%s approved — %s', o.dispatch_number, case when short > 0 then 'stock short by ' || app_private.fmt_qty(short) else 'stock reserved' end),
    (select customer_name from public.customers where id = o.customer_id), '/dispatch/orders/' || o.id, 'dispatch.view', 'dispatch_order', o.id);
  return jsonb_build_object('items', res, 'shortage', short);
end;
$$;

create or replace function public.reserve_dispatch_stock(p_id uuid, p_lines jsonb default null, p_allow_partial boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o public.dispatch_orders%rowtype;
  res jsonb;
begin
  perform app_private.require_permission('dispatch.approve');
  select * into o from public.dispatch_orders where id = p_id for update;
  if not found or not public.can_access_plant(o.plant_id) then raise exception 'Dispatch order not found.'; end if;
  if o.status not in ('approved', 'loading', 'partially_dispatched') then raise exception 'Dispatch % is %; stock cannot be reserved.', o.dispatch_number, o.status; end if;
  res := app_private.reserve_order(o, p_lines, p_allow_partial);
  perform app_private.dlog(o.plant_id, 'dispatch_order', o.id, 'reserved', o.status::text, o.status::text, null, jsonb_build_object('reservation', res));
  return jsonb_build_object('items', res);
end;
$$;

-- Give back unconsumed reservation of one item (all if p_qty is null)
create or replace function app_private.release_item(p_ditem uuid, p_qty numeric, p_reason text, p_txn text)
returns numeric language plpgsql security definer set search_path = '' as $$
declare
  total numeric := app_private.ditem_qty(p_ditem, 'reserved');
  want numeric := coalesce(p_qty, total);
  rec record;
  take numeric;
  done numeric := 0;
  ids uuid[];
begin
  if want <= 0 then return 0; end if;
  if want > total then raise exception 'Only % is reserved for this item.', app_private.fmt_qty(total); end if;
  select array_agg(distinct fg_receipt_id) into ids from public.fg_transactions where dispatch_item_id = p_ditem and stock_status = 'reserved';
  perform app_private.lock_lots(ids);
  for rec in
    select t.fg_receipt_id, t.storage_location_id, sum(t.quantity) as bal from public.fg_transactions t join public.fg_receipts r on r.id = t.fg_receipt_id
     where t.dispatch_item_id = p_ditem and t.stock_status = 'reserved'
     group by t.fg_receipt_id, t.storage_location_id, r.received_at having sum(t.quantity) > 0
     order by r.received_at desc
  loop
    take := least(rec.bal, want - done);
    perform app_private.fg_move(rec.fg_receipt_id, take, 'RESERVATION_RELEASE', p_txn,
      rec.storage_location_id, 'reserved', p_ditem, null, rec.storage_location_id, 'available', null, null,
      p_ref_type => 'dispatch_item', p_ref_id => p_ditem, p_remarks => p_reason);
    done := done + take;
    exit when done >= want;
  end loop;
  return done;
end;
$$;

create or replace function public.release_dispatch_reservation(p_dispatch_item_id uuid, p_quantity numeric, p_reason text)
returns numeric language plpgsql security definer set search_path = '' as $$
declare
  o public.dispatch_orders%rowtype;
  n numeric;
begin
  perform app_private.require_permission('dispatch.approve');
  p_reason := app_private.require_reason(p_reason, 'release reserved stock');
  select o2.* into o from public.dispatch_orders o2 join public.dispatch_items d on d.dispatch_order_id = o2.id where d.id = p_dispatch_item_id for update of o2;
  if not found or not public.can_access_plant(o.plant_id) then raise exception 'Dispatch item not found.'; end if;
  perform app_private.begin_command();
  n := app_private.release_item(p_dispatch_item_id, p_quantity, p_reason, app_private.next_document_number('FGT'));
  perform app_private.dlog(o.plant_id, 'dispatch_order', o.id, 'reservation_released', o.status::text, o.status::text, p_reason, jsonb_build_object('quantity', n));
  return n;
end;
$$;

create or replace function public.cancel_dispatch_order(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.dispatch_orders%rowtype;
  d record;
  txn text;
begin
  perform app_private.require_permission('dispatch.entry');
  p_reason := app_private.require_reason(p_reason, 'cancel a dispatch order');
  select * into o from public.dispatch_orders where id = p_id for update;
  if not found or not public.can_access_plant(o.plant_id) then raise exception 'Dispatch order not found.'; end if;
  if o.status in ('cancelled', 'closed', 'dispatched') then raise exception 'Dispatch % is already %.', o.dispatch_number, o.status; end if;
  if o.status <> 'draft' and not public.has_permission('dispatch.approve') then
    raise exception 'Only a manager can cancel an approved dispatch order.' using errcode = '42501';
  end if;
  if exists (select 1 from public.dispatch_items x where x.dispatch_order_id = o.id and app_private.ditem_qty(x.id, 'dispatched') > 0) then
    raise exception 'Part of % is already dispatched. Close it instead of cancelling.', o.dispatch_number;
  end if;
  if exists (select 1 from public.dispatch_items x where x.dispatch_order_id = o.id and app_private.ditem_qty(x.id, 'loading') > 0) then
    raise exception 'Goods of % are on a vehicle. Unload them (or cancel the loading) first.', o.dispatch_number;
  end if;
  perform app_private.begin_command();
  -- take it off vehicles that have not loaded it
  delete from public.loading_plan_items p using public.dispatch_items x
   where p.dispatch_item_id = x.id and x.dispatch_order_id = o.id
     and not exists (select 1 from public.loading_items li where li.plan_item_id = p.id);
  update public.loading_plan_items p set planned_quantity = 0, updated_at = now() from public.dispatch_items x
   where p.dispatch_item_id = x.id and x.dispatch_order_id = o.id;
  txn := app_private.next_document_number('FGT');
  for d in select * from public.dispatch_items where dispatch_order_id = o.id loop
    perform app_private.release_item(d.id, null, 'Dispatch cancelled: ' || p_reason, txn);
  end loop;
  update public.dispatch_orders set status = 'cancelled', cancelled_reason = p_reason, updated_at = now(), updated_by = auth.uid() where id = o.id;
  perform app_private.dlog(o.plant_id, 'dispatch_order', o.id, 'cancelled', o.status::text, 'cancelled', p_reason);
  perform app_private.notify(o.plant_id, 'dispatch_cancelled', 'warning', format('Dispatch %s cancelled', o.dispatch_number), p_reason,
    '/dispatch/orders/' || o.id, 'dispatch.view', 'dispatch_order', o.id);
end;
$$;

-- Finish a partly dispatched order: remaining reservations go back to stock
create or replace function public.close_dispatch_order(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.dispatch_orders%rowtype;
  d record;
  txn text;
begin
  perform app_private.require_permission('dispatch.approve');
  p_reason := app_private.require_reason(p_reason, 'close a dispatch order');
  select * into o from public.dispatch_orders where id = p_id for update;
  if not found or not public.can_access_plant(o.plant_id) then raise exception 'Dispatch order not found.'; end if;
  if o.status in ('cancelled', 'closed', 'draft') then raise exception 'Dispatch % is %.', o.dispatch_number, o.status; end if;
  if exists (select 1 from public.dispatch_items x where x.dispatch_order_id = o.id and app_private.ditem_qty(x.id, 'loading') > 0) then
    raise exception 'Goods of % are still on a vehicle. Confirm or cancel that loading first.', o.dispatch_number;
  end if;
  perform app_private.begin_command();
  delete from public.loading_plan_items p using public.dispatch_items x, public.loading_sessions s
   where p.dispatch_item_id = x.id and x.dispatch_order_id = o.id and s.id = p.loading_session_id and s.status in ('pending', 'in_progress', 'completed')
     and not exists (select 1 from public.loading_items li where li.plan_item_id = p.id);
  txn := app_private.next_document_number('FGT');
  for d in select * from public.dispatch_items where dispatch_order_id = o.id loop
    perform app_private.release_item(d.id, null, 'Dispatch closed: ' || p_reason, txn);
  end loop;
  update public.dispatch_orders set status = 'closed', remarks = concat_ws(E'\n', remarks, 'Closed: ' || p_reason), updated_at = now(), updated_by = auth.uid() where id = o.id;
  perform app_private.dlog(o.plant_id, 'dispatch_order', o.id, 'closed', o.status::text, 'closed', p_reason);
end;
$$;

create or replace function public.reschedule_dispatch(p_id uuid, p_date date, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.dispatch_orders%rowtype;
begin
  perform app_private.require_permission('dispatch.approve');
  p_reason := app_private.require_reason(p_reason, 'reschedule a dispatch');
  select * into o from public.dispatch_orders where id = p_id for update;
  if not found or not public.can_access_plant(o.plant_id) then raise exception 'Dispatch order not found.'; end if;
  if o.status in ('dispatched', 'closed', 'cancelled') then raise exception 'Dispatch % is %.', o.dispatch_number, o.status; end if;
  if p_date is null or p_date = o.planned_dispatch_date then raise exception 'Choose a different date.'; end if;
  perform app_private.begin_command();
  update public.dispatch_orders set planned_dispatch_date = p_date, updated_at = now(), updated_by = auth.uid() where id = o.id;
  perform app_private.dlog(o.plant_id, 'dispatch_order', o.id, 'rescheduled', o.planned_dispatch_date::text, p_date::text, p_reason);
end;
$$;

-- =============================================================================
-- VEHICLES
-- =============================================================================
create or replace function public.set_vehicle_status(p_vehicle_id uuid, p_status public.vehicle_status, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.vehicles%rowtype;
begin
  perform app_private.require_permission('transport.manage');
  select * into v from public.vehicles where id = p_vehicle_id for update;
  if not found or not public.can_access_plant(v.plant_id) then raise exception 'Vehicle not found.'; end if;
  if p_status not in ('available', 'maintenance', 'inactive') then raise exception 'Loading and Dispatched are set automatically.'; end if;
  if exists (select 1 from public.loading_sessions s where s.vehicle_id = v.id and s.status in ('in_progress', 'completed')) then
    raise exception 'Vehicle % is being loaded. Finish or cancel the loading first.', v.registration_number;
  end if;
  if p_status <> 'available' then p_reason := app_private.require_reason(p_reason, 'change the vehicle status'); end if;
  perform app_private.begin_command();
  update public.vehicles set vehicle_status = p_status, is_active = (p_status <> 'inactive'), updated_at = now() where id = v.id;
  perform app_private.dlog(v.plant_id, 'vehicle', v.id, 'status', v.vehicle_status::text, p_status::text, p_reason);
end;
$$;

-- =============================================================================
-- LOADING
-- =============================================================================
-- reserved stock of a dispatch item not yet planned on another active vehicle
create or replace function app_private.ditem_free_reserved(p_ditem uuid, p_exclude_session uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select app_private.ditem_qty(p_ditem, 'reserved')
       - coalesce((select sum(greatest(p.planned_quantity - app_private.ditem_qty(p_ditem, 'loading', s.id), 0))
                     from public.loading_plan_items p join public.loading_sessions s on s.id = p.loading_session_id
                    where p.dispatch_item_id = p_ditem and s.id is distinct from p_exclude_session
                      and s.status in ('pending', 'in_progress', 'completed')), 0);
$$;

create or replace function app_private.upsert_plan_items(p_session public.loading_sessions, p_items jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  it jsonb;
  d public.dispatch_items%rowtype;
  o public.dispatch_orders%rowtype;
  v_qty numeric;
  free numeric;
  loaded numeric;
begin
  for it in select * from jsonb_array_elements(p_items) loop
    select * into d from public.dispatch_items where id = nullif(it->>'dispatch_item_id', '')::uuid;
    if not found then raise exception 'Dispatch item not found.'; end if;
    select * into o from public.dispatch_orders where id = d.dispatch_order_id;
    if o.plant_id <> p_session.plant_id then raise exception 'Dispatch item belongs to another plant.'; end if;
    if o.status not in ('approved', 'loading', 'partially_dispatched') then
      raise exception 'Dispatch % is % — only approved dispatch orders can be loaded.', o.dispatch_number, o.status;
    end if;
    v_qty := coalesce(nullif(it->>'planned_quantity', '')::numeric, 0);
    if v_qty < 0 then raise exception 'Planned quantity cannot be negative.'; end if;
    loaded := app_private.ditem_qty(d.id, 'loading', p_session.id);
    if v_qty < loaded then raise exception 'Planned quantity cannot be less than what is already loaded (%).', app_private.fmt_qty(loaded); end if;
    free := app_private.ditem_free_reserved(d.id, p_session.id) + loaded;
    if v_qty > free then
      raise exception '% line %: only % reserved stock is free to load (planned %). Ask a manager to reserve more.',
        o.dispatch_number, d.line_no, app_private.fmt_qty(free), app_private.fmt_qty(v_qty) using errcode = 'P0001', hint = 'NOT_RESERVED';
    end if;
    insert into public.loading_plan_items (loading_session_id, dispatch_item_id, planned_quantity, created_by)
    values (p_session.id, d.id, v_qty, auth.uid())
    on conflict (loading_session_id, dispatch_item_id) do update set planned_quantity = excluded.planned_quantity, updated_at = now();
  end loop;
end;
$$;

-- p_session: {vehicle_id, transporter_id, driver_name, driver_mobile, supervisor_id, loading_date, planned_start_at,
--             planned_end_at, remarks, client_request_id, items: [{dispatch_item_id, planned_quantity}]}
create or replace function public.create_loading_session(p_session jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p_session->>'client_request_id', '')::uuid;
  v public.vehicles%rowtype;
  s public.loading_sessions%rowtype;
  existing uuid;
begin
  perform app_private.require_permission('dispatch.entry');
  if req is not null then
    select id into existing from public.loading_sessions where client_request_id = req;
    if found then return existing; end if;
  end if;
  select * into v from public.vehicles where id = nullif(p_session->>'vehicle_id', '')::uuid for update;
  if not found or not public.can_access_plant(v.plant_id) then raise exception 'Select a vehicle.'; end if;
  if not v.is_active or v.vehicle_status <> 'available' then
    raise exception 'Vehicle % is % — it cannot be assigned.', v.registration_number, replace(v.vehicle_status::text, '_', ' ');
  end if;
  if exists (select 1 from public.loading_sessions x where x.vehicle_id = v.id and x.status in ('pending', 'in_progress', 'completed')) then
    raise exception 'Vehicle % already has an open loading.', v.registration_number;
  end if;
  if coalesce(jsonb_array_length(p_session->'items'), 0) = 0 then raise exception 'Add at least one dispatch item to load.'; end if;
  perform app_private.begin_command();
  insert into public.loading_sessions (loading_number, plant_id, vehicle_id, vehicle_number, transporter_id, driver_name, driver_mobile,
                                       supervisor_id, loading_date, planned_start_at, planned_end_at, remarks, client_request_id, created_by, updated_by)
  values (app_private.next_document_number('LDS'), v.plant_id, v.id, v.registration_number,
          coalesce(nullif(p_session->>'transporter_id', '')::uuid, v.transporter_id),
          coalesce(nullif(trim(p_session->>'driver_name'), ''), v.driver_name),
          coalesce(nullif(trim(p_session->>'driver_mobile'), ''), v.driver_mobile),
          coalesce(nullif(p_session->>'supervisor_id', '')::uuid, auth.uid()),
          coalesce(nullif(p_session->>'loading_date', '')::date, app_private.ist_today()),
          nullif(p_session->>'planned_start_at', '')::timestamptz, nullif(p_session->>'planned_end_at', '')::timestamptz,
          nullif(trim(p_session->>'remarks'), ''), req, auth.uid(), auth.uid())
  returning * into s;
  perform app_private.upsert_plan_items(s, p_session->'items');
  perform app_private.dlog(s.plant_id, 'loading_session', s.id, 'vehicle_assigned', null, 'pending', null,
    jsonb_build_object('vehicle', v.registration_number, 'items', jsonb_array_length(p_session->'items')));
  perform app_private.notify(s.plant_id, 'vehicle_assigned', 'info', format('Vehicle %s assigned — %s', v.registration_number, s.loading_number),
    (select string_agg(distinct o.dispatch_number, ', ') from public.loading_plan_items p join public.dispatch_items d on d.id = p.dispatch_item_id
       join public.dispatch_orders o on o.id = d.dispatch_order_id where p.loading_session_id = s.id),
    '/dispatch/loading/' || s.id, 'dispatch.view', 'loading_session', s.id);
  return s.id;
end;
$$;

create or replace function public.update_loading_plan(p_session_id uuid, p_items jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.loading_sessions%rowtype;
begin
  perform app_private.require_permission('dispatch.entry');
  select * into s from public.loading_sessions where id = p_session_id for update;
  if not found or not public.can_access_plant(s.plant_id) then raise exception 'Loading not found.'; end if;
  if s.status not in ('pending', 'in_progress') then raise exception 'Loading % is %; the plan cannot change.', s.loading_number, s.status; end if;
  perform app_private.begin_command();
  perform app_private.upsert_plan_items(s, p_items);
  perform app_private.dlog(s.plant_id, 'loading_session', s.id, 'plan_changed', s.status::text, s.status::text, null, jsonb_build_object('items', p_items));
end;
$$;

create or replace function public.start_loading(p_session_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.loading_sessions%rowtype;
  o uuid;
begin
  perform app_private.require_permission('dispatch.entry');
  select * into s from public.loading_sessions where id = p_session_id for update;
  if not found or not public.can_access_plant(s.plant_id) then raise exception 'Loading not found.'; end if;
  if s.status = 'in_progress' then return; end if;
  if s.status <> 'pending' then raise exception 'Loading % is %.', s.loading_number, s.status; end if;
  perform app_private.begin_command();
  update public.loading_sessions set status = 'in_progress', started_at = now(), updated_at = now(), updated_by = auth.uid() where id = s.id;
  update public.vehicles set vehicle_status = 'loading', updated_at = now() where id = s.vehicle_id;
  for o in select distinct d.dispatch_order_id from public.loading_plan_items p join public.dispatch_items d on d.id = p.dispatch_item_id where p.loading_session_id = s.id loop
    perform app_private.refresh_dispatch_order(o);
  end loop;
  perform app_private.dlog(s.plant_id, 'loading_session', s.id, 'loading_started', 'pending', 'in_progress', null);
  perform app_private.notify(s.plant_id, 'loading_started', 'info', format('Loading started: %s', s.vehicle_number), s.loading_number,
    '/dispatch/loading/' || s.id, 'dispatch.view', 'loading_session', s.id);
end;
$$;

-- one loading batch. p_entry: {loading_session_id, plan_item_id, quantity (negative = unload), fg_receipt_id?, storage_location_id?, remarks, client_request_id}
create or replace function public.record_loading(p_entry jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  req   uuid := nullif(p_entry->>'client_request_id', '')::uuid;
  v_qty numeric := nullif(p_entry->>'quantity', '')::numeric;
  v_lot uuid := nullif(p_entry->>'fg_receipt_id', '')::uuid;
  v_loc uuid := nullif(p_entry->>'storage_location_id', '')::uuid;
  s     public.loading_sessions%rowtype;
  p     public.loading_plan_items%rowtype;
  ids   uuid[];
  rec   record;
  avail numeric;
  take  numeric;
  left_qty numeric;
  txn   text;
  batch int;
  dup   boolean := false;
begin
  perform app_private.require_permission('dispatch.entry');
  select * into s from public.loading_sessions where id = nullif(p_entry->>'loading_session_id', '')::uuid for update;
  if not found or not public.can_access_plant(s.plant_id) then raise exception 'Loading not found.'; end if;
  select * into p from public.loading_plan_items where id = nullif(p_entry->>'plan_item_id', '')::uuid and loading_session_id = s.id;
  if not found then raise exception 'Item is not on this vehicle''s loading plan.'; end if;
  if req is not null and exists (select 1 from public.loading_items where client_request_id = req) then
    dup := true;
  else
    if s.status <> 'in_progress' then
      raise exception 'Loading % is % — start loading first.', s.loading_number, replace(s.status::text, '_', ' ') using hint = 'NOT_STARTED';
    end if;
    if v_qty is null or v_qty = 0 then raise exception 'Enter the quantity loaded.'; end if;
    perform app_private.begin_command();
    txn := app_private.next_document_number('FGT');
    select coalesce(max(batch_no), 0) + 1 into batch from public.loading_items where plan_item_id = p.id;
    if v_qty > 0 then
      select array_agg(distinct t.fg_receipt_id) into ids from public.fg_transactions t where t.dispatch_item_id = p.dispatch_item_id and t.stock_status = 'reserved';
      if ids is not null then perform app_private.lock_lots(ids); end if;
      avail := app_private.ditem_qty(p.dispatch_item_id, 'reserved');
      if v_qty > avail then
        raise exception 'Only % is reserved for this item. Loading more needs a manager to reserve more stock first.', app_private.fmt_qty(avail)
          using errcode = 'P0001', hint = 'NOT_RESERVED';
      end if;
      left_qty := v_qty;
      for rec in
        select t.fg_receipt_id, t.storage_location_id, sum(t.quantity) as bal from public.fg_transactions t join public.fg_receipts r on r.id = t.fg_receipt_id
         where t.dispatch_item_id = p.dispatch_item_id and t.stock_status = 'reserved'
           and (v_lot is null or t.fg_receipt_id = v_lot) and (v_loc is null or t.storage_location_id = v_loc)
         group by t.fg_receipt_id, t.storage_location_id, r.received_at having sum(t.quantity) > 0
         order by r.received_at
      loop
        take := least(rec.bal, left_qty);
        perform app_private.fg_move(rec.fg_receipt_id, take, 'LOADING_START', txn,
          rec.storage_location_id, 'reserved', p.dispatch_item_id, null, rec.storage_location_id, 'loading', p.dispatch_item_id, s.id,
          p_ref_type => 'loading_session', p_ref_id => s.id, p_remarks => nullif(trim(p_entry->>'remarks'), ''));
        insert into public.loading_items (loading_session_id, plan_item_id, dispatch_item_id, fg_receipt_id, storage_location_id, quantity, batch_no,
                                          remarks, client_request_id, created_by, created_by_name)
        values (s.id, p.id, p.dispatch_item_id, rec.fg_receipt_id, rec.storage_location_id, take, batch, nullif(trim(p_entry->>'remarks'), ''),
                req, auth.uid(), coalesce(app_private.current_username(), 'system'));
        left_qty := left_qty - take;
        exit when left_qty <= 0;
      end loop;
      if left_qty > 0 then raise exception 'Only % of the reserved stock is in the selected lot / location.', app_private.fmt_qty(v_qty - left_qty); end if;
    else
      -- unload (correction): back to reservation, newest first
      avail := app_private.ditem_qty(p.dispatch_item_id, 'loading', s.id);
      if -v_qty > avail then raise exception 'Only % is loaded for this item.', app_private.fmt_qty(avail); end if;
      select array_agg(distinct t.fg_receipt_id) into ids from public.fg_transactions t where t.loading_session_id = s.id and t.dispatch_item_id = p.dispatch_item_id;
      perform app_private.lock_lots(ids);
      left_qty := -v_qty;
      for rec in
        select t.fg_receipt_id, t.storage_location_id, sum(t.quantity) as bal from public.fg_transactions t join public.fg_receipts r on r.id = t.fg_receipt_id
         where t.dispatch_item_id = p.dispatch_item_id and t.loading_session_id = s.id and t.stock_status = 'loading'
         group by t.fg_receipt_id, t.storage_location_id, r.received_at having sum(t.quantity) > 0
         order by r.received_at desc
      loop
        take := least(rec.bal, left_qty);
        perform app_private.fg_move(rec.fg_receipt_id, take, 'LOADING_REVERSAL', txn,
          rec.storage_location_id, 'loading', p.dispatch_item_id, s.id, rec.storage_location_id, 'reserved', p.dispatch_item_id, null,
          p_ref_type => 'loading_session', p_ref_id => s.id, p_remarks => coalesce(nullif(trim(p_entry->>'remarks'), ''), 'Unloaded'));
        insert into public.loading_items (loading_session_id, plan_item_id, dispatch_item_id, fg_receipt_id, storage_location_id, quantity, batch_no,
                                          remarks, client_request_id, created_by, created_by_name)
        values (s.id, p.id, p.dispatch_item_id, rec.fg_receipt_id, rec.storage_location_id, -take, batch,
                coalesce(nullif(trim(p_entry->>'remarks'), ''), 'Unloaded'), req, auth.uid(), coalesce(app_private.current_username(), 'system'));
        left_qty := left_qty - take;
        exit when left_qty <= 0;
      end loop;
    end if;
  end if;
  return jsonb_build_object('duplicate_request', dup, 'planned', p.planned_quantity,
    'loaded', app_private.ditem_qty(p.dispatch_item_id, 'loading', s.id),
    'pending', greatest(p.planned_quantity - app_private.ditem_qty(p.dispatch_item_id, 'loading', s.id), 0),
    'reserved_left', app_private.ditem_qty(p.dispatch_item_id, 'reserved'),
    'vehicle_total', (select coalesce(sum(quantity), 0) from public.fg_transactions where loading_session_id = s.id and stock_status = 'loading'));
end;
$$;

create or replace function public.complete_loading(p_session_id uuid, p_variance_reason text default null, p_remarks text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.loading_sessions%rowtype;
  total numeric;
  variance text;
begin
  perform app_private.require_permission('dispatch.entry');
  select * into s from public.loading_sessions where id = p_session_id for update;
  if not found or not public.can_access_plant(s.plant_id) then raise exception 'Loading not found.'; end if;
  if s.status = 'completed' then return jsonb_build_object('already_done', true); end if;
  if s.status <> 'in_progress' then raise exception 'Loading % is %.', s.loading_number, s.status; end if;
  if s.supervisor_id is not null and s.supervisor_id <> auth.uid() and not public.has_permission('dispatch.approve') then
    raise exception 'Only the loading supervisor (%) or a manager can confirm loading completion.',
      (select full_name from public.profiles where id = s.supervisor_id) using errcode = '42501', hint = 'SUPERVISOR_REQUIRED';
  end if;
  select coalesce(sum(quantity), 0) into total from public.fg_transactions where loading_session_id = s.id and stock_status = 'loading';
  if total <= 0 then raise exception 'Nothing has been loaded on %.', s.vehicle_number; end if;
  select string_agg(format('%s line %s: planned %s, loaded %s', o.dispatch_number, d.line_no, app_private.fmt_qty(p.planned_quantity),
                           app_private.fmt_qty(app_private.ditem_qty(d.id, 'loading', s.id))), '; ')
    into variance
    from public.loading_plan_items p join public.dispatch_items d on d.id = p.dispatch_item_id join public.dispatch_orders o on o.id = d.dispatch_order_id
   where p.loading_session_id = s.id and p.planned_quantity <> app_private.ditem_qty(d.id, 'loading', s.id);
  if variance is not null then
    if not public.has_permission('dispatch.approve') then
      raise exception 'Loaded quantities differ from the plan (%). A manager must approve the variance.', variance
        using errcode = 'P0001', hint = 'VARIANCE_APPROVAL';
    end if;
    p_variance_reason := app_private.require_reason(p_variance_reason, 'approve a loading variance');
  end if;
  perform app_private.begin_command();
  update public.loading_sessions set status = 'completed', completed_at = now(), completed_by = auth.uid(),
         variance_reason = case when variance is not null then p_variance_reason end,
         variance_approved_by = case when variance is not null then auth.uid() end,
         remarks = coalesce(nullif(trim(p_remarks), ''), remarks), updated_at = now(), updated_by = auth.uid()
   where id = s.id;
  perform app_private.dlog(s.plant_id, 'loading_session', s.id, 'loading_completed', 'in_progress', 'completed', p_variance_reason,
    jsonb_build_object('loaded', total, 'variance', variance));
  perform app_private.notify(s.plant_id, 'loading_completed', 'info', format('Loading completed: %s — confirm dispatch', s.vehicle_number),
    format('%s · %s loaded%s', s.loading_number, app_private.fmt_qty(total), case when variance is not null then ' (variance approved)' else '' end),
    '/dispatch/loading/' || s.id, 'dispatch.approve', 'loading_session', s.id);
  return jsonb_build_object('already_done', false, 'loaded', total, 'variance', variance);
end;
$$;

create or replace function public.cancel_loading_session(p_session_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.loading_sessions%rowtype;
  rec record;
  ids uuid[];
  txn text;
  o uuid;
begin
  perform app_private.require_permission('dispatch.entry');
  p_reason := app_private.require_reason(p_reason, 'cancel a loading');
  select * into s from public.loading_sessions where id = p_session_id for update;
  if not found or not public.can_access_plant(s.plant_id) then raise exception 'Loading not found.'; end if;
  if s.status in ('dispatched', 'cancelled') then raise exception 'Loading % is already %.', s.loading_number, s.status; end if;
  if s.status <> 'pending' and not public.has_permission('dispatch.approve') then
    raise exception 'Only a manager can cancel a loading that has started.' using errcode = '42501';
  end if;
  perform app_private.begin_command();
  select array_agg(distinct fg_receipt_id) into ids from public.fg_transactions where loading_session_id = s.id;
  if ids is not null then perform app_private.lock_lots(ids); end if;
  txn := app_private.next_document_number('FGT');
  for rec in
    select t.fg_receipt_id, t.storage_location_id, t.dispatch_item_id, sum(t.quantity) as bal from public.fg_transactions t
     where t.loading_session_id = s.id and t.stock_status = 'loading'
     group by t.fg_receipt_id, t.storage_location_id, t.dispatch_item_id having sum(t.quantity) > 0
  loop
    perform app_private.fg_move(rec.fg_receipt_id, rec.bal, 'LOADING_REVERSAL', txn,
      rec.storage_location_id, 'loading', rec.dispatch_item_id, s.id, rec.storage_location_id, 'reserved', rec.dispatch_item_id, null,
      p_ref_type => 'loading_session', p_ref_id => s.id, p_remarks => 'Loading cancelled: ' || p_reason);
  end loop;
  update public.loading_sessions set status = 'cancelled', cancel_reason = p_reason, updated_at = now(), updated_by = auth.uid() where id = s.id;
  update public.vehicles set vehicle_status = 'available', updated_at = now() where id = s.vehicle_id and vehicle_status = 'loading';
  for o in select distinct d.dispatch_order_id from public.loading_plan_items p join public.dispatch_items d on d.id = p.dispatch_item_id where p.loading_session_id = s.id loop
    perform app_private.refresh_dispatch_order(o);
  end loop;
  perform app_private.dlog(s.plant_id, 'loading_session', s.id, 'cancelled', s.status::text, 'cancelled', p_reason);
end;
$$;

-- =============================================================================
-- DISPATCH CONFIRMATION (atomic, idempotent)
-- =============================================================================
create or replace function public.confirm_dispatch(p_session_id uuid, p_remarks text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.loading_sessions%rowtype;
  missing text[] := '{}';
  req_docs text[];
  rec record;
  ids uuid[];
  txn text;
  total numeric := 0;
  pending numeric;
  o uuid;
  room jsonb := '{}'::jsonb;
begin
  perform app_private.require_permission('dispatch.approve');
  select * into s from public.loading_sessions where id = p_session_id for update;
  if not found or not public.can_access_plant(s.plant_id) then raise exception 'Loading not found.'; end if;
  if s.status = 'dispatched' then
    return jsonb_build_object('already_dispatched', true, 'loading_number', s.loading_number, 'dispatched_at', s.dispatched_at);
  end if;
  if s.status <> 'completed' then
    raise exception 'Loading of % is not completed (%). Complete and reconcile the loading first.', s.vehicle_number, replace(s.status::text, '_', ' ')
      using errcode = 'P0001', hint = 'LOADING_NOT_COMPLETED';
  end if;
  if nullif(trim(s.vehicle_number), '') is null then missing := missing || 'vehicle number'::text; end if;
  if nullif(trim(s.driver_name), '') is null then missing := missing || 'driver name'::text; end if;
  if nullif(trim(s.driver_mobile), '') is null then missing := missing || 'driver mobile'::text; end if;
  if s.transporter_id is null then missing := missing || 'transporter'::text; end if;
  select array(select jsonb_array_elements_text(coalesce((select value from public.application_settings where key = 'dispatch.required_documents' and plant_id is null), '[]'::jsonb)))
    into req_docs;
  for rec in
    select distinct o2.id, o2.dispatch_number from public.loading_plan_items p join public.dispatch_items d on d.id = p.dispatch_item_id
      join public.dispatch_orders o2 on o2.id = d.dispatch_order_id
     where p.loading_session_id = s.id and app_private.ditem_qty(d.id, 'loading', s.id) > 0
  loop
    missing := missing || array(
      select rec.dispatch_number || ' ' || replace(t, '_', ' ') from unnest(req_docs) t
       where not exists (select 1 from public.dispatch_documents x where x.dispatch_order_id = rec.id and x.document_type::text = t));
  end loop;
  if cardinality(missing) > 0 then
    raise exception 'Cannot confirm dispatch — missing: %.', array_to_string(missing, ', ') using errcode = 'P0001', hint = 'MISSING_DETAILS';
  end if;

  -- quantities against the customer order (unless an approved excess)
  for rec in
    select d.id, d.order_item_id, d.excess_approved, o2.dispatch_number, d.line_no, app_private.ditem_qty(d.id, 'loading', s.id) as qty
      from public.loading_plan_items p join public.dispatch_items d on d.id = p.dispatch_item_id join public.dispatch_orders o2 on o2.id = d.dispatch_order_id
     where p.loading_session_id = s.id
  loop
    continue when rec.qty <= 0;
    pending := coalesce((room->>rec.order_item_id::text)::numeric,
                        (select ordered_quantity from public.order_items where id = rec.order_item_id) - app_private.order_item_dispatched(rec.order_item_id));
    if rec.qty > pending and not rec.excess_approved then
      raise exception '% line %: loaded % but only % of the customer order is pending. A manager must approve the excess on the dispatch order.',
        rec.dispatch_number, rec.line_no, app_private.fmt_qty(rec.qty), app_private.fmt_qty(greatest(pending, 0)) using errcode = 'P0001', hint = 'EXCESS_ORDER_QTY';
    end if;
    room := room || jsonb_build_object(rec.order_item_id::text, pending - rec.qty);
  end loop;

  perform app_private.begin_command();
  select array_agg(distinct fg_receipt_id) into ids from public.fg_transactions where loading_session_id = s.id;
  perform app_private.lock_lots(ids);
  txn := app_private.next_document_number('FGT');
  for rec in
    select t.fg_receipt_id, t.storage_location_id, t.dispatch_item_id, sum(t.quantity) as bal from public.fg_transactions t
     where t.loading_session_id = s.id and t.stock_status = 'loading'
     group by t.fg_receipt_id, t.storage_location_id, t.dispatch_item_id having sum(t.quantity) > 0
  loop
    perform app_private.fg_move(rec.fg_receipt_id, rec.bal, 'DISPATCH', txn,
      rec.storage_location_id, 'loading', rec.dispatch_item_id, s.id, rec.storage_location_id, 'dispatched', rec.dispatch_item_id, s.id,
      p_ref_type => 'loading_session', p_ref_id => s.id, p_remarks => p_remarks, p_approved => auth.uid());
    total := total + rec.bal;
  end loop;
  update public.loading_sessions set status = 'dispatched', dispatched_at = now(), dispatch_confirmed_by = auth.uid(),
         remarks = coalesce(nullif(trim(p_remarks), ''), remarks), updated_at = now(), updated_by = auth.uid() where id = s.id;
  update public.vehicles set vehicle_status = 'dispatched', updated_at = now() where id = s.vehicle_id;
  for o in select distinct d.dispatch_order_id from public.loading_plan_items p join public.dispatch_items d on d.id = p.dispatch_item_id where p.loading_session_id = s.id loop
    update public.dispatch_orders set dispatch_date = coalesce(dispatch_date, now()), updated_at = now() where id = o;
    perform app_private.refresh_dispatch_order(o);
  end loop;
  perform app_private.dlog(s.plant_id, 'loading_session', s.id, 'dispatched', 'completed', 'dispatched', p_remarks,
    jsonb_build_object('quantity', total, 'transaction', txn));
  perform app_private.notify(s.plant_id, 'dispatched', 'info', format('Dispatched: %s', s.vehicle_number),
    format('%s · %s · %s', s.loading_number, app_private.fmt_qty(total),
           (select string_agg(distinct c.customer_name, ', ') from public.fg_transactions t join public.customers c on c.id = t.customer_id where t.transaction_number = txn)),
    '/dispatch/loading/' || s.id, 'dispatch.view', 'loading_session', s.id);
  return jsonb_build_object('already_dispatched', false, 'loading_number', s.loading_number, 'quantity', total, 'transaction_number', txn);
end;
$$;

-- =============================================================================
-- RETURNS & REVERSALS (returned goods wait for inspection; never straight to stock)
-- p_return: {loading_session_id, return_date, reason, items: [{dispatch_item_id, quantity}], client_request_id}
-- =============================================================================
create or replace function app_private.receive_return(p_return jsonb, p_type text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p_return->>'client_request_id', '')::uuid;
  s public.loading_sessions%rowtype;
  existing uuid;
  ret public.customer_returns%rowtype;
  it jsonb;
  rec record;
  ids uuid[];
  want numeric;
  have numeric;
  take numeric;
  txn text;
  orig text;
  o uuid;
begin
  if req is not null then
    select id into existing from public.customer_returns where client_request_id = req;
    if found then return existing; end if;
  end if;
  select * into s from public.loading_sessions where id = nullif(p_return->>'loading_session_id', '')::uuid for update;
  if not found or not public.can_access_plant(s.plant_id) then raise exception 'Dispatch (loading) not found.'; end if;
  if s.status <> 'dispatched' then raise exception 'Only dispatched loads can be returned or reversed.'; end if;
  if coalesce(jsonb_array_length(p_return->'items'), 0) = 0 then raise exception 'Enter the returned quantities.'; end if;
  select transaction_number into orig from public.fg_transactions where loading_session_id = s.id and transaction_type = 'DISPATCH' limit 1;
  perform app_private.begin_command();
  insert into public.customer_returns (return_number, plant_id, return_type, customer_id, loading_session_id, return_date, reason,
                                       original_transaction_number, approved_by, remarks, client_request_id, created_by, updated_by)
  values (app_private.next_document_number('RTN'), s.plant_id, p_type,
          (select o2.customer_id from public.dispatch_items d join public.dispatch_orders o2 on o2.id = d.dispatch_order_id
            where d.id = ((p_return->'items')->0->>'dispatch_item_id')::uuid),
          s.id, coalesce(nullif(p_return->>'return_date', '')::date, app_private.ist_today()),
          app_private.require_reason(p_return->>'reason', 'record a return'), orig, auth.uid(), nullif(trim(p_return->>'remarks'), ''), req, auth.uid(), auth.uid())
  returning * into ret;
  select array_agg(distinct fg_receipt_id) into ids from public.fg_transactions where loading_session_id = s.id;
  perform app_private.lock_lots(ids);
  txn := app_private.next_document_number('FGT');
  for it in select * from jsonb_array_elements(p_return->'items') loop
    want := nullif(it->>'quantity', '')::numeric;
    continue when want is null or want = 0;
    if want < 0 then raise exception 'Returned quantity cannot be negative.'; end if;
    have := app_private.ditem_qty((it->>'dispatch_item_id')::uuid, 'dispatched', s.id);
    if want > have then raise exception 'Only % of that item was dispatched on this vehicle (net of earlier returns).', app_private.fmt_qty(have); end if;
    for rec in
      select t.fg_receipt_id, t.storage_location_id, sum(t.quantity) as bal from public.fg_transactions t join public.fg_receipts r on r.id = t.fg_receipt_id
       where t.dispatch_item_id = (it->>'dispatch_item_id')::uuid and t.loading_session_id = s.id and t.stock_status = 'dispatched'
       group by t.fg_receipt_id, t.storage_location_id, r.received_at having sum(t.quantity) > 0
       order by r.received_at desc
    loop
      take := least(rec.bal, want);
      perform app_private.fg_move(rec.fg_receipt_id, take, case p_type when 'dispatch_reversal' then 'DISPATCH_REVERSAL' else 'RETURN_RECEIPT' end, txn,
        rec.storage_location_id, 'dispatched', (it->>'dispatch_item_id')::uuid, s.id, rec.storage_location_id, 'returned_pending', null, null,
        p_return => ret.id, p_ref_type => 'dispatch_transaction', p_remarks => 'Original dispatch ' || coalesce(orig, s.loading_number) || ': ' || ret.reason,
        p_approved => auth.uid());
      insert into public.return_items (return_id, dispatch_item_id, fg_receipt_id, storage_location_id, quantity)
      values (ret.id, (it->>'dispatch_item_id')::uuid, rec.fg_receipt_id, rec.storage_location_id, take);
      want := want - take;
      exit when want <= 0;
    end loop;
  end loop;
  if not exists (select 1 from public.return_items where return_id = ret.id) then raise exception 'Enter the returned quantities.'; end if;
  for o in select distinct d.dispatch_order_id from public.return_items ri join public.dispatch_items d on d.id = ri.dispatch_item_id where ri.return_id = ret.id loop
    perform app_private.refresh_dispatch_order(o);
  end loop;
  perform app_private.dlog(s.plant_id, 'loading_session', s.id, p_type, 'dispatched', 'dispatched', ret.reason, jsonb_build_object('return', ret.return_number));
  perform app_private.notify(s.plant_id, 'return_pending_inspection', 'warning', format('%s: goods back from %s — inspection needed', ret.return_number, s.vehicle_number),
    ret.reason, '/dispatch/returns', 'fg.approve', 'customer_return', ret.id);
  return ret.id;
end;
$$;

create or replace function public.receive_customer_return(p_return jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('dispatch.approve');
  return app_private.receive_return(p_return, 'customer_return');
end;
$$;

-- full reversal of a confirmed dispatch (manager)
create or replace function public.reverse_dispatch(p_session_id uuid, p_reason text, p_client_request_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare items jsonb;
begin
  perform app_private.require_permission('dispatch.approve');
  p_reason := app_private.require_reason(p_reason, 'reverse a dispatch');
  select jsonb_agg(jsonb_build_object('dispatch_item_id', x.dispatch_item_id, 'quantity', x.q)) into items
    from (select t.dispatch_item_id, sum(t.quantity) as q from public.fg_transactions t
           where t.loading_session_id = p_session_id and t.stock_status = 'dispatched' group by t.dispatch_item_id having sum(t.quantity) > 0) x;
  if items is null then raise exception 'Nothing left to reverse on this dispatch.'; end if;
  return app_private.receive_return(jsonb_build_object('loading_session_id', p_session_id, 'reason', p_reason, 'items', items,
    'client_request_id', p_client_request_id), 'dispatch_reversal');
end;
$$;

-- inspection: good → available, damaged → damaged
create or replace function public.inspect_return_item(p_return_item_id uuid, p_good numeric, p_damaged numeric, p_remarks text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ri public.return_items%rowtype;
  ret public.customer_returns%rowtype;
  open_qty numeric;
  txn text;
begin
  perform app_private.require_permission('fg.approve');
  select * into ri from public.return_items where id = p_return_item_id for update;
  if not found then raise exception 'Return item not found.'; end if;
  select * into ret from public.customer_returns where id = ri.return_id for update;
  if not public.can_access_plant(ret.plant_id) then raise exception 'Return item not found.'; end if;
  p_good := coalesce(p_good, 0); p_damaged := coalesce(p_damaged, 0);
  if p_good < 0 or p_damaged < 0 or p_good + p_damaged = 0 then raise exception 'Enter the good and/or damaged quantity.'; end if;
  open_qty := ri.quantity - ri.good_quantity - ri.damaged_quantity;
  if p_good + p_damaged > open_qty then raise exception 'Only % of this item is still waiting for inspection.', app_private.fmt_qty(open_qty); end if;
  if p_damaged > 0 then p_remarks := app_private.require_reason(p_remarks, 'record damaged goods'); end if;
  perform app_private.lock_lots(array[ri.fg_receipt_id]);
  perform app_private.begin_command();
  txn := app_private.next_document_number('FGT');
  if p_good > 0 then
    perform app_private.fg_move(ri.fg_receipt_id, p_good, 'RETURN_INSPECTION', txn, ri.storage_location_id, 'returned_pending', null, null,
      ri.storage_location_id, 'available', null, null, p_return => ret.id, p_ref_type => 'return_item', p_ref_id => ri.id, p_remarks => p_remarks, p_approved => auth.uid());
  end if;
  if p_damaged > 0 then
    perform app_private.fg_move(ri.fg_receipt_id, p_damaged, 'RETURN_INSPECTION', txn, ri.storage_location_id, 'returned_pending', null, null,
      ri.storage_location_id, 'damaged', null, null, p_return => ret.id, p_ref_type => 'return_item', p_ref_id => ri.id, p_remarks => p_remarks, p_approved => auth.uid());
  end if;
  update public.return_items set good_quantity = good_quantity + p_good, damaged_quantity = damaged_quantity + p_damaged,
         inspection_remarks = concat_ws(E'\n', inspection_remarks, nullif(trim(p_remarks), '')), inspected_by = auth.uid(), inspected_at = now()
   where id = ri.id;
  if not exists (select 1 from public.return_items x where x.return_id = ret.id and x.quantity > x.good_quantity + x.damaged_quantity) then
    update public.customer_returns set status = 'inspected', updated_at = now(), updated_by = auth.uid() where id = ret.id;
  end if;
end;
$$;

-- =============================================================================
-- DOCUMENTS (files in the private "dispatch-documents" bucket)
-- =============================================================================
create or replace function public.register_dispatch_document(p_doc jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  o public.dispatch_orders%rowtype;
  v_path text := nullif(p_doc->>'storage_path', '');
  new_id uuid;
begin
  perform app_private.require_permission('dispatch.entry');
  select * into o from public.dispatch_orders where id = nullif(p_doc->>'dispatch_order_id', '')::uuid;
  if not found or not public.can_access_plant(o.plant_id) then raise exception 'Dispatch order not found.'; end if;
  if o.status = 'cancelled' then raise exception 'Dispatch % is cancelled.', o.dispatch_number; end if;
  if v_path is not null and v_path not like 'dispatch/' || o.id::text || '/%' then raise exception 'Invalid file path.'; end if;
  if nullif(p_doc->>'document_date', '') is null then raise exception 'Enter the document date.'; end if;
  perform app_private.begin_command();
  insert into public.dispatch_documents (plant_id, dispatch_order_id, loading_session_id, document_type, document_number, document_date, validity_date,
                                         storage_path, file_name, mime_type, size_bytes, remarks, uploaded_by, uploaded_by_name)
  values (o.plant_id, o.id, nullif(p_doc->>'loading_session_id', '')::uuid, (p_doc->>'document_type')::public.dispatch_document_type,
          trim(p_doc->>'document_number'), (p_doc->>'document_date')::date, nullif(p_doc->>'validity_date', '')::date, v_path,
          nullif(p_doc->>'file_name', ''), nullif(p_doc->>'mime_type', ''), nullif(p_doc->>'size_bytes', '')::bigint,
          nullif(trim(p_doc->>'remarks'), ''), auth.uid(), coalesce(app_private.current_username(), 'system'))
  returning id into new_id;
  perform app_private.dlog(o.plant_id, 'dispatch_order', o.id, 'document_added', null, null, null,
    jsonb_build_object('type', p_doc->>'document_type', 'number', p_doc->>'document_number'));
  return new_id;
end;
$$;

create or replace function public.delete_dispatch_document(p_document_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  d public.dispatch_documents%rowtype;
  o public.dispatch_orders%rowtype;
begin
  perform app_private.require_permission('dispatch.entry');
  select * into d from public.dispatch_documents where id = p_document_id;
  if not found then raise exception 'Document not found.'; end if;
  select * into o from public.dispatch_orders where id = d.dispatch_order_id;
  if not public.can_access_plant(o.plant_id) then raise exception 'Document not found.'; end if;
  if o.status in ('dispatched', 'partially_dispatched', 'closed') and not public.has_permission('dispatch.approve') then
    raise exception 'Documents of a dispatched order can only be removed by a manager.' using errcode = '42501';
  end if;
  perform app_private.begin_command();
  delete from public.dispatch_documents where id = d.id;
  perform app_private.dlog(o.plant_id, 'dispatch_order', o.id, 'document_removed', null, null, null,
    jsonb_build_object('type', d.document_type, 'number', d.document_number));
  return d.storage_path;
end;
$$;

-- =============================================================================
-- ALERTS & KPIs
-- =============================================================================
-- Turns time-based conditions into notifications (once per day per order / once per loading).
-- Called when the dispatch screens load, so no scheduler is needed.
create or replace function public.raise_dispatch_alerts()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  n integer := 0;
  rec record;
  mins numeric := app_private.setting_num('dispatch.loading_alert_minutes', 180);
begin
  if not (public.has_permission('dispatch.view') or public.has_permission('fg.view')) then return 0; end if;
  for rec in
    select so.id, so.plant_id, so.order_number, c.customer_name, min(coalesce(oi.delivery_date, so.delivery_date)) as due,
           sum(oi.ordered_quantity - app_private.order_item_dispatched(oi.id)) as pending
      from public.sales_orders so join public.order_items oi on oi.sales_order_id = so.id join public.customers c on c.id = so.customer_id
     where so.status in ('confirmed', 'in_production', 'partially_completed', 'completed') and oi.status = 'open'
       and coalesce(oi.delivery_date, so.delivery_date) < app_private.ist_today() and public.can_access_plant(so.plant_id)
     group by so.id, so.plant_id, so.order_number, c.customer_name
    having sum(oi.ordered_quantity - app_private.order_item_dispatched(oi.id)) > 0
  loop
    if not exists (select 1 from public.notifications x where x.kind = 'order_overdue' and x.entity_id = rec.id
                     and (x.created_at at time zone 'Asia/Kolkata')::date = app_private.ist_today()) then
      perform app_private.notify(rec.plant_id, 'order_overdue', 'warning', format('Order %s overdue', rec.order_number),
        format('%s · %s still to dispatch · due %s', rec.customer_name, app_private.fmt_qty(rec.pending), to_char(rec.due, 'DD Mon')),
        '/dispatch/customers', 'dispatch.approve', 'sales_order', rec.id);
      n := n + 1;
    end if;
  end loop;
  for rec in
    select s.* from public.loading_sessions s
     where s.status = 'in_progress' and public.can_access_plant(s.plant_id)
       and now() > coalesce(s.planned_end_at, s.started_at + make_interval(mins => mins::int))
  loop
    if not exists (select 1 from public.notifications x where x.kind = 'loading_overtime' and x.entity_id = rec.id) then
      perform app_private.notify(rec.plant_id, 'loading_overtime', 'warning', format('%s still loading', rec.vehicle_number),
        format('%s started %s', rec.loading_number, to_char(rec.started_at at time zone 'Asia/Kolkata', 'HH24:MI')),
        '/dispatch/loading/' || rec.id, 'dispatch.approve', 'loading_session', rec.id);
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

create or replace function public.dispatch_kpis()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  today date := app_private.ist_today();
  start_ts timestamptz := (app_private.ist_today()::timestamp at time zone 'Asia/Kolkata');
begin
  if not (public.has_permission('dispatch.view') or public.has_permission('fg.view')) then return null; end if;
  return jsonb_build_object(
    'pending_dispatch_orders', (select count(*) from public.dispatch_orders o where public.can_access_plant(o.plant_id) and o.status in ('draft', 'approved')),
    'awaiting_approval',       (select count(*) from public.dispatch_orders o where public.can_access_plant(o.plant_id) and o.status = 'draft'),
    'ready_for_dispatch',      (select count(*) from public.loading_sessions s where public.can_access_plant(s.plant_id) and s.status = 'completed'),
    'vehicles_loading',        (select count(*) from public.loading_sessions s where public.can_access_plant(s.plant_id) and s.status = 'in_progress'),
    'vehicles_waiting',        (select count(*) from public.loading_sessions s where public.can_access_plant(s.plant_id) and s.status = 'pending'),
    'dispatched_today',        (select count(*) from public.loading_sessions s where public.can_access_plant(s.plant_id) and s.status = 'dispatched' and s.dispatched_at >= start_ts),
    'qty_dispatched_today',    (select coalesce(sum(t.quantity), 0) from public.fg_transactions t where public.can_access_plant(t.plant_id)
                                  and t.transaction_type = 'DISPATCH' and t.stock_status = 'dispatched' and t.transaction_date >= start_ts),
    'pending_order_qty',       (select coalesce(sum(greatest(oi.ordered_quantity - app_private.order_item_dispatched(oi.id), 0)), 0)
                                  from public.order_items oi join public.sales_orders so on so.id = oi.sales_order_id
                                 where public.can_access_plant(so.plant_id) and oi.status = 'open'
                                   and so.status in ('confirmed', 'in_production', 'partially_completed', 'completed')),
    'overdue_order_qty',       (select coalesce(sum(greatest(oi.ordered_quantity - app_private.order_item_dispatched(oi.id), 0)), 0)
                                  from public.order_items oi join public.sales_orders so on so.id = oi.sales_order_id
                                 where public.can_access_plant(so.plant_id) and oi.status = 'open' and coalesce(oi.delivery_date, so.delivery_date) < today
                                   and so.status in ('confirmed', 'in_production', 'partially_completed', 'completed')),
    'fg_available',            (select coalesce(sum(t.quantity), 0) from public.fg_transactions t where public.can_access_plant(t.plant_id) and t.stock_status = 'available'),
    'fg_reserved',             (select coalesce(sum(t.quantity), 0) from public.fg_transactions t where public.can_access_plant(t.plant_id) and t.stock_status = 'reserved'),
    'fg_loading',              (select coalesce(sum(t.quantity), 0) from public.fg_transactions t where public.can_access_plant(t.plant_id) and t.stock_status = 'loading'),
    'fg_quality_hold',         (select coalesce(sum(t.quantity), 0) from public.fg_transactions t where public.can_access_plant(t.plant_id) and t.stock_status = 'quality_hold'),
    'fg_damaged',              (select coalesce(sum(t.quantity), 0) from public.fg_transactions t where public.can_access_plant(t.plant_id) and t.stock_status = 'damaged'),
    'fg_returned_pending',     (select coalesce(sum(t.quantity), 0) from public.fg_transactions t where public.can_access_plant(t.plant_id) and t.stock_status = 'returned_pending'),
    'fg_dispatched_total',     (select coalesce(sum(t.quantity), 0) from public.fg_transactions t where public.can_access_plant(t.plant_id) and t.stock_status = 'dispatched'),
    'fg_received_today',       (select coalesce(sum(r.received_quantity), 0) from public.fg_receipts r where public.can_access_plant(r.plant_id) and r.received_at >= start_ts),
    'pending_fg_approvals',    (select count(*) from public.fg_receipts r where public.can_access_plant(r.plant_id) and r.receipt_status = 'pending_approval'),
    'returns_pending_inspection', (select count(*) from public.customer_returns r where public.can_access_plant(r.plant_id) and r.status = 'pending_inspection')
  );
end;
$$;

-- =============================================================================
-- READ VIEWS
-- =============================================================================
create or replace function app_private.can_view_fg()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('fg.view') or public.has_permission('dispatch.view') or public.has_permission('reports.view');
$$;

create view public.v_fg_receipts as
select r.*,
       j.job_number, j.status as job_status, so.order_number, c.customer_code, c.customer_name,
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, r.specification->>'description') as product_name,
       r.specification->>'item_type' as item_type, r.specification->>'ply' as ply,
       r.specification->>'length' as length, r.specification->>'width' as width, r.specification->>'height' as height,
       r.specification->>'dimension_unit' as dimension_unit, r.specification->>'board_spec' as board_spec,
       l.location_code, l.location_name,
       ap.full_name as approved_by_name, rb.full_name as received_by_name,
       fo.operation_sequence as final_operation_sequence, fp.process_name as final_process_name,
       app_private.wip_balance(r.final_operation_id, 'output') as receivable_now
  from public.fg_receipts r
  join public.production_jobs j on j.id = r.production_job_id
  join public.sales_orders so on so.id = r.sales_order_id
  join public.customers c on c.id = r.customer_id
  left join public.products p on p.id = r.product_id
  left join public.fg_storage_locations l on l.id = r.storage_location_id
  left join public.profiles ap on ap.id = r.approved_by
  left join public.profiles rb on rb.id = r.received_by
  join public.job_operations fo on fo.id = r.final_operation_id
  join public.processes fp on fp.id = fo.process_id
 where (app_private.can_view_fg() or public.has_permission('production.view')) and public.can_access_plant(r.plant_id);

-- stock by lot × location × status (reserved also by dispatch item); non-zero only
create view public.v_fg_stock as
select b.fg_receipt_id, b.storage_location_id, b.stock_status, b.dispatch_item_id, b.quantity,
       r.receipt_number, r.received_at, r.plant_id, r.production_job_id, r.sales_order_id, r.order_item_id, r.customer_id, r.product_id, r.spec_key,
       j.job_number, so.order_number, so.customer_po_number, c.customer_code, c.customer_name,
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, r.specification->>'description') as product_name,
       r.specification->>'item_type' as item_type, r.specification->>'ply' as ply,
       r.specification->>'length' as length, r.specification->>'width' as width, r.specification->>'height' as height,
       r.specification->>'dimension_unit' as dimension_unit, r.specification->>'board_spec' as board_spec,
       l.location_code, l.location_name,
       dor.dispatch_number, dor.id as dispatch_order_id,
       round((extract(epoch from (now() - r.received_at)) / 86400)::numeric, 1) as age_days
  from (select t.fg_receipt_id, t.storage_location_id, t.stock_status, t.dispatch_item_id, sum(t.quantity) as quantity
          from public.fg_transactions t
         where t.stock_status not in ('dispatched', 'loading')
         group by t.fg_receipt_id, t.storage_location_id, t.stock_status, t.dispatch_item_id
        having sum(t.quantity) <> 0
        union all
        select t.fg_receipt_id, t.storage_location_id, t.stock_status, t.dispatch_item_id, sum(t.quantity)
          from public.fg_transactions t where t.stock_status = 'loading'
         group by t.fg_receipt_id, t.storage_location_id, t.stock_status, t.dispatch_item_id having sum(t.quantity) <> 0) b
  join public.fg_receipts r on r.id = b.fg_receipt_id
  join public.production_jobs j on j.id = r.production_job_id
  join public.sales_orders so on so.id = r.sales_order_id
  join public.customers c on c.id = r.customer_id
  left join public.products p on p.id = r.product_id
  join public.fg_storage_locations l on l.id = b.storage_location_id
  left join public.dispatch_items di on di.id = b.dispatch_item_id
  left join public.dispatch_orders dor on dor.id = di.dispatch_order_id
 where app_private.can_view_fg() and public.can_access_plant(r.plant_id);

-- one row per lot with every status total
create view public.v_fg_lots as
select r.id as fg_receipt_id, r.receipt_number, r.plant_id, r.received_at, r.received_quantity, r.production_job_id, r.sales_order_id, r.order_item_id,
       r.customer_id, r.product_id, r.spec_key, j.job_number, so.order_number, c.customer_code, c.customer_name,
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, r.specification->>'description') as product_name,
       r.specification->>'item_type' as item_type, r.specification->>'ply' as ply,
       r.specification->>'length' as length, r.specification->>'width' as width, r.specification->>'height' as height,
       r.specification->>'dimension_unit' as dimension_unit, r.specification->>'board_spec' as board_spec,
       coalesce(sum(t.quantity) filter (where t.stock_status = 'available'), 0) as available,
       coalesce(sum(t.quantity) filter (where t.stock_status = 'reserved'), 0) as reserved,
       coalesce(sum(t.quantity) filter (where t.stock_status = 'loading'), 0) as loading,
       coalesce(sum(t.quantity) filter (where t.stock_status = 'dispatched'), 0) as dispatched,
       coalesce(sum(t.quantity) filter (where t.stock_status = 'quality_hold'), 0) as quality_hold,
       coalesce(sum(t.quantity) filter (where t.stock_status = 'damaged'), 0) as damaged,
       coalesce(sum(t.quantity) filter (where t.stock_status = 'returned_pending'), 0) as returned_pending,
       coalesce(sum(t.quantity) filter (where t.stock_status not in ('dispatched')), 0) as on_hand,
       (select string_agg(distinct l.location_code, ', ') from public.fg_transactions t2 join public.fg_storage_locations l on l.id = t2.storage_location_id
         where t2.fg_receipt_id = r.id and t2.stock_status not in ('dispatched') group by t2.fg_receipt_id having sum(t2.quantity) <> 0) as locations,
       round((extract(epoch from (now() - r.received_at)) / 86400)::numeric, 1) as age_days
  from public.fg_receipts r
  join public.production_jobs j on j.id = r.production_job_id
  join public.sales_orders so on so.id = r.sales_order_id
  join public.customers c on c.id = r.customer_id
  left join public.products p on p.id = r.product_id
  left join public.fg_transactions t on t.fg_receipt_id = r.id
 where r.receipt_status = 'received' and app_private.can_view_fg() and public.can_access_plant(r.plant_id)
 group by r.id, j.job_number, so.order_number, c.customer_code, c.customer_name, p.product_code, p.product_name;

create view public.v_fg_ledger as
select t.*, r.receipt_number, j.job_number, so.order_number, c.customer_name,
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, r.specification->>'description') as product_name,
       l.location_code, dor.dispatch_number, s.loading_number, s.vehicle_number, ret.return_number, ap.full_name as approved_by_name
  from public.fg_transactions t
  join public.fg_receipts r on r.id = t.fg_receipt_id
  join public.production_jobs j on j.id = t.production_job_id
  join public.sales_orders so on so.id = t.sales_order_id
  join public.customers c on c.id = t.customer_id
  left join public.products p on p.id = t.product_id
  join public.fg_storage_locations l on l.id = t.storage_location_id
  left join public.dispatch_orders dor on dor.id = t.dispatch_order_id
  left join public.loading_sessions s on s.id = t.loading_session_id
  left join public.customer_returns ret on ret.id = t.return_id
  left join public.profiles ap on ap.id = t.approved_by
 where app_private.can_view_fg() and public.can_access_plant(t.plant_id);

-- order item delivery position (ordered → produced → FG → reserved → loaded → dispatched)
create view public.v_order_item_dispatch as
select oi.id as order_item_id, oi.sales_order_id, oi.line_no, so.plant_id, so.order_number, so.customer_po_number, so.status as order_status,
       so.customer_id, c.customer_code, c.customer_name,
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, oi.description) as product_name, oi.item_type, oi.ply,
       oi.length, oi.width, oi.height, oi.dimension_unit, oi.board_spec,
       coalesce(oi.delivery_date, so.delivery_date) as delivery_date,
       oi.ordered_quantity,
       coalesce((select sum(fo.accepted_quantity) from public.production_jobs j2
                  join public.job_operations fo on fo.id = app_private.final_operation(j2.id)
                 where j2.order_item_id = oi.id and j2.status <> 'cancelled'), 0) as production_completed,
       coalesce((select sum(r.received_quantity) from public.fg_receipts r where r.order_item_id = oi.id and r.receipt_status = 'received'), 0) as fg_received,
       coalesce(f.available, 0) as fg_available,
       coalesce(f.quality_hold, 0) as fg_quality_hold,
       coalesce(d.reserved, 0) as reserved,
       coalesce(d.loading, 0) as loaded,
       coalesce(d.dispatched, 0) as dispatched,
       greatest(oi.ordered_quantity - coalesce(d.dispatched, 0), 0) as pending_dispatch,
       case when coalesce(oi.delivery_date, so.delivery_date) < app_private.ist_today()
            then greatest(oi.ordered_quantity - coalesce(d.dispatched, 0), 0) else 0 end as overdue_quantity,
       case when coalesce(d.dispatched, 0) <= 0 then 'not_dispatched'
            when coalesce(d.dispatched, 0) >= oi.ordered_quantity then 'dispatched' else 'partially_dispatched' end as dispatch_state
  from public.order_items oi
  join public.sales_orders so on so.id = oi.sales_order_id
  join public.customers c on c.id = so.customer_id
  left join public.products p on p.id = oi.product_id
  left join lateral (
    select sum(t.quantity) filter (where t.stock_status = 'available') as available,
           sum(t.quantity) filter (where t.stock_status = 'quality_hold') as quality_hold
      from public.fg_transactions t where t.order_item_id = oi.id) f on true
  left join lateral (
    select sum(t.quantity) filter (where t.stock_status = 'reserved') as reserved,
           sum(t.quantity) filter (where t.stock_status = 'loading') as loading,
           sum(t.quantity) filter (where t.stock_status = 'dispatched') as dispatched
      from public.fg_transactions t join public.dispatch_items di on di.id = t.dispatch_item_id where di.order_item_id = oi.id) d on true
 where oi.status = 'open' and so.status not in ('draft', 'cancelled')
   and (app_private.can_view_fg() or public.has_permission('orders.view')) and public.can_access_plant(so.plant_id);

create view public.v_dispatch_items as
select d.*, o.dispatch_number, o.status as dispatch_status, o.plant_id, o.customer_id, o.sales_order_id,
       x.order_number, x.customer_name, x.product_code, x.product_name, x.item_type, x.ply, x.length, x.width, x.height, x.dimension_unit, x.board_spec,
       x.ordered_quantity, x.delivery_date,
       x.dispatched - app_private.ditem_qty(d.id, 'dispatched') as previously_dispatched,
       x.pending_dispatch as order_pending,
       x.fg_available as available_quantity,
       app_private.ditem_qty(d.id, 'reserved') as reserved_quantity,
       app_private.ditem_qty(d.id, 'loading') as loaded_quantity,
       app_private.ditem_qty(d.id, 'dispatched') as dispatched_quantity,
       greatest(d.planned_quantity - app_private.ditem_qty(d.id, 'dispatched'), 0) as balance_quantity,
       j.job_number as preferred_job_number,
       (select string_agg(distinct l.location_code, ', ') from public.fg_transactions t join public.fg_storage_locations l on l.id = t.storage_location_id
         where t.dispatch_item_id = d.id and t.stock_status = 'reserved' group by t.dispatch_item_id having sum(t.quantity) > 0) as reserved_locations
  from public.dispatch_items d
  join public.dispatch_orders o on o.id = d.dispatch_order_id
  join public.v_order_item_dispatch x on x.order_item_id = d.order_item_id
  left join public.production_jobs j on j.id = d.production_job_id
 where (public.has_permission('dispatch.view') or public.has_permission('reports.view')) and public.can_access_plant(o.plant_id);

create view public.v_dispatch_orders as
select o.*, c.customer_code, c.customer_name, so.order_number, t.transporter_name,
       cb.full_name as created_by_name, ab.full_name as approved_by_name,
       coalesce(q.items, 0) as item_count, coalesce(q.planned, 0) as planned_quantity, coalesce(q.reserved, 0) as reserved_quantity,
       coalesce(q.loaded, 0) as loaded_quantity, coalesce(q.dispatched, 0) as dispatched_quantity,
       (select string_agg(distinct s.vehicle_number, ', ') from public.loading_plan_items p join public.dispatch_items d on d.id = p.dispatch_item_id
          join public.loading_sessions s on s.id = p.loading_session_id where d.dispatch_order_id = o.id and s.status <> 'cancelled') as vehicles,
       (select count(*) from public.dispatch_documents x where x.dispatch_order_id = o.id) as document_count
  from public.dispatch_orders o
  join public.customers c on c.id = o.customer_id
  join public.sales_orders so on so.id = o.sales_order_id
  left join public.transporters t on t.id = o.transporter_id
  left join public.profiles cb on cb.id = o.created_by
  left join public.profiles ab on ab.id = o.approved_by
  left join lateral (
    select count(*) as items, sum(d.planned_quantity) as planned,
           sum(app_private.ditem_qty(d.id, 'reserved')) as reserved, sum(app_private.ditem_qty(d.id, 'loading')) as loaded,
           sum(app_private.ditem_qty(d.id, 'dispatched')) as dispatched
      from public.dispatch_items d where d.dispatch_order_id = o.id) q on true
 where (public.has_permission('dispatch.view') or public.has_permission('reports.view')) and public.can_access_plant(o.plant_id);

create view public.v_loading_sessions as
select s.*, v.vehicle_type, v.capacity, v.capacity_unit, t.transporter_name, sp.full_name as supervisor_name,
       cb.full_name as confirmed_by_name, coalesce(q.planned, 0) as planned_quantity,
       coalesce((select sum(x.quantity) from public.fg_transactions x where x.loading_session_id = s.id and x.stock_status = 'loading'), 0) as loading_quantity,
       coalesce((select sum(x.quantity) from public.fg_transactions x where x.loading_session_id = s.id and x.stock_status = 'dispatched'), 0) as dispatched_quantity,
       coalesce((select sum(x.quantity) from public.fg_transactions x where x.loading_session_id = s.id and x.transaction_type = 'DISPATCH' and x.stock_status = 'dispatched'), 0) as dispatched_gross,
       q.dispatch_numbers, q.customers, q.order_count
  from public.loading_sessions s
  join public.vehicles v on v.id = s.vehicle_id
  left join public.transporters t on t.id = s.transporter_id
  left join public.profiles sp on sp.id = s.supervisor_id
  left join public.profiles cb on cb.id = s.dispatch_confirmed_by
  left join lateral (
    select sum(p.planned_quantity) as planned, string_agg(distinct o.dispatch_number, ', ') as dispatch_numbers,
           string_agg(distinct c.customer_name, ', ') as customers, count(distinct o.id) as order_count
      from public.loading_plan_items p join public.dispatch_items d on d.id = p.dispatch_item_id
      join public.dispatch_orders o on o.id = d.dispatch_order_id join public.customers c on c.id = o.customer_id
     where p.loading_session_id = s.id) q on true
 where (public.has_permission('dispatch.view') or public.has_permission('reports.view')) and public.can_access_plant(s.plant_id);

create view public.v_loading_plan_items as
select p.*, s.status as session_status, s.plant_id, d.dispatch_order_id, d.order_item_id, d.line_no, d.planned_quantity as dispatch_planned,
       o.dispatch_number, x.order_number, x.customer_name, x.product_code, x.product_name, x.ply, x.length, x.width, x.height, x.dimension_unit,
       app_private.ditem_qty(d.id, 'reserved') as reserved_quantity,
       app_private.ditem_qty(d.id, 'loading', s.id) as loaded_quantity,
       app_private.ditem_qty(d.id, 'dispatched', s.id) as dispatched_quantity,
       greatest(p.planned_quantity - app_private.ditem_qty(d.id, 'loading', s.id) - app_private.ditem_qty(d.id, 'dispatched', s.id), 0) as pending_quantity,
       (select count(*) from public.loading_items li where li.plan_item_id = p.id) as batch_count,
       (select string_agg(distinct j.job_number, ', ') from public.fg_transactions t join public.production_jobs j on j.id = t.production_job_id
         where t.dispatch_item_id = d.id and t.stock_status in ('reserved', 'loading')) as jobs,
       (select string_agg(distinct l.location_code, ', ') from public.fg_transactions t join public.fg_storage_locations l on l.id = t.storage_location_id
         where t.dispatch_item_id = d.id and t.stock_status = 'reserved' group by t.dispatch_item_id having sum(t.quantity) > 0) as reserved_locations
  from public.loading_plan_items p
  join public.loading_sessions s on s.id = p.loading_session_id
  join public.dispatch_items d on d.id = p.dispatch_item_id
  join public.dispatch_orders o on o.id = d.dispatch_order_id
  join public.v_order_item_dispatch x on x.order_item_id = d.order_item_id
 where (public.has_permission('dispatch.view') or public.has_permission('reports.view')) and public.can_access_plant(s.plant_id);

create view public.v_loading_items as
select li.*, r.receipt_number, j.job_number, l.location_code, o.dispatch_number, d.line_no
  from public.loading_items li
  join public.fg_receipts r on r.id = li.fg_receipt_id
  join public.production_jobs j on j.id = r.production_job_id
  join public.fg_storage_locations l on l.id = li.storage_location_id
  join public.dispatch_items d on d.id = li.dispatch_item_id
  join public.dispatch_orders o on o.id = d.dispatch_order_id
  join public.loading_sessions s on s.id = li.loading_session_id
 where (public.has_permission('dispatch.view') or public.has_permission('reports.view')) and public.can_access_plant(s.plant_id);

create view public.v_customer_returns as
select ret.*, c.customer_name, s.loading_number, s.vehicle_number, s.dispatched_at,
       (select sum(ri.quantity) from public.return_items ri where ri.return_id = ret.id) as quantity,
       (select sum(ri.good_quantity) from public.return_items ri where ri.return_id = ret.id) as good_quantity,
       (select sum(ri.damaged_quantity) from public.return_items ri where ri.return_id = ret.id) as damaged_quantity,
       cb.full_name as created_by_name
  from public.customer_returns ret
  join public.customers c on c.id = ret.customer_id
  join public.loading_sessions s on s.id = ret.loading_session_id
  left join public.profiles cb on cb.id = ret.created_by
 where app_private.can_view_fg() and public.can_access_plant(ret.plant_id);

create view public.v_return_items as
select ri.*, ret.return_number, ret.plant_id, r.receipt_number, j.job_number, l.location_code, o.dispatch_number,
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, r.specification->>'description') as product_name,
       ri.quantity - ri.good_quantity - ri.damaged_quantity as pending_inspection, ib.full_name as inspected_by_name
  from public.return_items ri
  join public.customer_returns ret on ret.id = ri.return_id
  join public.fg_receipts r on r.id = ri.fg_receipt_id
  join public.production_jobs j on j.id = r.production_job_id
  join public.fg_storage_locations l on l.id = ri.storage_location_id
  join public.dispatch_items d on d.id = ri.dispatch_item_id
  join public.dispatch_orders o on o.id = d.dispatch_order_id
  left join public.products p on p.id = r.product_id
  left join public.profiles ib on ib.id = ri.inspected_by
 where app_private.can_view_fg() and public.can_access_plant(ret.plant_id);

-- =============================================================================
-- RLS, privileges, storage, audit, realtime
-- =============================================================================
do $$
declare t text;
begin
  foreach t in array array['fg_storage_locations', 'transporters', 'vehicles', 'fg_receipts', 'fg_transactions', 'dispatch_orders', 'dispatch_items',
                           'loading_sessions', 'loading_plan_items', 'loading_items', 'customer_returns', 'return_items', 'fg_stock_transfers',
                           'dispatch_documents', 'dispatch_status_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  -- ledger & operational tables: read-only to users (writes go through the commands)
  foreach t in array array['fg_receipts', 'fg_transactions', 'dispatch_orders', 'dispatch_items', 'loading_sessions', 'loading_plan_items',
                           'loading_items', 'customer_returns', 'return_items', 'fg_stock_transfers', 'dispatch_documents', 'dispatch_status_logs'] loop
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
  end loop;
end $$;

grant insert, update on public.fg_storage_locations, public.transporters, public.vehicles to authenticated;

create policy fg_storage_locations_select on public.fg_storage_locations for select to authenticated
  using ((select app_private.can_view_fg()) and public.can_access_plant(plant_id));
create policy fg_storage_locations_insert on public.fg_storage_locations for insert to authenticated
  with check ((select public.has_permission('fg.manage')) and public.can_access_plant(plant_id));
create policy fg_storage_locations_update on public.fg_storage_locations for update to authenticated
  using ((select public.has_permission('fg.manage')) and public.can_access_plant(plant_id))
  with check ((select public.has_permission('fg.manage')) and public.can_access_plant(plant_id));
do $$
declare t text;
begin
  foreach t in array array['transporters', 'vehicles'] loop
    execute format($f$
      create policy %1$s_select on public.%1$I for select to authenticated
        using ((select public.has_permission('transport.view') or public.has_permission('dispatch.view')) and public.can_access_plant(plant_id));
      create policy %1$s_insert on public.%1$I for insert to authenticated
        with check ((select public.has_permission('transport.manage')) and public.can_access_plant(plant_id));
      create policy %1$s_update on public.%1$I for update to authenticated
        using ((select public.has_permission('transport.manage')) and public.can_access_plant(plant_id))
        with check ((select public.has_permission('transport.manage')) and public.can_access_plant(plant_id));
    $f$, t);
  end loop;
  foreach t in array array['fg_receipts', 'fg_transactions', 'fg_stock_transfers', 'customer_returns'] loop
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using ((select app_private.can_view_fg() or public.has_permission(''production.view'')) and public.can_access_plant(plant_id))', t);
  end loop;
  foreach t in array array['dispatch_orders', 'loading_sessions', 'dispatch_documents', 'dispatch_status_logs'] loop
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using ((select public.has_permission(''dispatch.view'') or public.has_permission(''reports.view'') or public.has_permission(''fg.view'')) and public.can_access_plant(plant_id))', t);
  end loop;
end $$;
create policy dispatch_items_select on public.dispatch_items for select to authenticated
  using (exists (select 1 from public.dispatch_orders o where o.id = dispatch_order_id));
create policy loading_plan_items_select on public.loading_plan_items for select to authenticated
  using (exists (select 1 from public.loading_sessions s where s.id = loading_session_id));
create policy loading_items_select on public.loading_items for select to authenticated
  using (exists (select 1 from public.loading_sessions s where s.id = loading_session_id));
create policy return_items_select on public.return_items for select to authenticated
  using (exists (select 1 from public.customer_returns r where r.id = return_id));

do $$
declare v text;
begin
  foreach v in array array['v_fg_receipts', 'v_fg_stock', 'v_fg_lots', 'v_fg_ledger', 'v_order_item_dispatch', 'v_dispatch_items', 'v_dispatch_orders',
                           'v_loading_sessions', 'v_loading_plan_items', 'v_loading_items', 'v_customer_returns', 'v_return_items'] loop
    execute format('revoke all on public.%I from anon', v);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end $$;

revoke execute on all functions in schema public from anon, public;
grant execute on function
  public.initiate_fg_receipt(uuid, text, uuid), public.approve_fg_receipt(uuid, numeric, numeric, uuid, text), public.reject_fg_receipt(uuid, text),
  public.fg_hold_stock(uuid, uuid, numeric, text, uuid), public.fg_release_hold(uuid, uuid, numeric, public.fg_stock_status, text, uuid),
  public.transfer_fg_stock(jsonb), public.adjust_fg_stock(uuid, uuid, public.fg_stock_status, numeric, text, uuid),
  public.save_dispatch_order(uuid, jsonb, jsonb), public.dispatch_stock_check(uuid), public.approve_dispatch_order(uuid, jsonb, boolean, text),
  public.reserve_dispatch_stock(uuid, jsonb, boolean), public.release_dispatch_reservation(uuid, numeric, text),
  public.cancel_dispatch_order(uuid, text), public.close_dispatch_order(uuid, text), public.reschedule_dispatch(uuid, date, text),
  public.set_vehicle_status(uuid, public.vehicle_status, text),
  public.create_loading_session(jsonb), public.update_loading_plan(uuid, jsonb), public.start_loading(uuid), public.record_loading(jsonb),
  public.complete_loading(uuid, text, text), public.cancel_loading_session(uuid, text), public.confirm_dispatch(uuid, text),
  public.receive_customer_return(jsonb), public.reverse_dispatch(uuid, text, uuid), public.inspect_return_item(uuid, numeric, numeric, text),
  public.register_dispatch_document(jsonb), public.delete_dispatch_document(uuid),
  public.raise_dispatch_alerts(), public.dispatch_kpis()
to authenticated;
-- Phase 1-3 commands keep their grants
grant execute on function
  public.set_machine_status(uuid, public.machine_status, jsonb), public.resolve_downtime(uuid, text, public.machine_status, jsonb),
  public.record_downtime(jsonb), public.submit_production_entry(jsonb), public.approve_production_entry(uuid, boolean, text),
  public.adjust_production_entry(uuid, numeric, numeric, text, uuid), public.reverse_production_entry(uuid, text, uuid),
  public.transfer_wip(jsonb), public.complete_operation(uuid, text), public.mark_notifications_read(uuid[]),
  public.report_machine_utilisation(timestamptz, timestamptz), public.production_kpis()
to authenticated;
revoke execute on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.can_view_planning(), app_private.can_view_production(), app_private.can_view_fg(), app_private.ist_today(),
  app_private.op_tracks_input(public.job_operations), app_private.wip_balance(uuid, public.wip_bucket),
  app_private.ditem_qty(uuid, public.fg_stock_status, uuid), app_private.final_operation(uuid)
to authenticated;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage')
     and exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('dispatch-documents', 'dispatch-documents', false, 26214400, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic'])
    on conflict (id) do nothing;
    execute $p$
      create policy "dispatch documents read" on storage.objects for select to authenticated
      using (bucket_id = 'dispatch-documents' and (public.has_permission('dispatch.view') or public.has_permission('fg.view')))
    $p$;
    execute $p$
      create policy "dispatch documents upload" on storage.objects for insert to authenticated
      with check (bucket_id = 'dispatch-documents' and (storage.foldername(name))[1] = 'dispatch' and public.has_permission('dispatch.entry'))
    $p$;
    execute $p$
      create policy "dispatch documents delete" on storage.objects for delete to authenticated
      using (bucket_id = 'dispatch-documents' and public.has_permission('dispatch.entry'))
    $p$;
  end if;
end $$;

do $$
declare t text;
begin
  foreach t in array array['fg_storage_locations', 'transporters', 'vehicles', 'fg_receipts', 'dispatch_orders', 'dispatch_items', 'loading_sessions',
                           'loading_plan_items', 'loading_items', 'customer_returns', 'return_items', 'fg_stock_transfers', 'dispatch_documents'] loop
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$I for each row execute function app_private.log_change()', t);
  end loop;
end $$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.fg_receipts, public.fg_transactions, public.dispatch_orders, public.loading_sessions, public.loading_items, public.customer_returns, public.vehicles;
  end if;
end $$;

-- Jobs completed before Phase 4 with output still waiting → receipts for quality approval
do $$
declare j record;
begin
  for j in select id from public.production_jobs where status = 'completed' loop
    perform app_private.create_fg_receipt(j.id, true, null, 'Created when finished goods were installed');
  end loop;
end $$;
