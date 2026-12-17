-- =============================================================================
-- APIPL — Phase 6, part 1: raw material inventory on the Phase 5 ledger.
--
--  * A paper REEL is a material lot with its own Reel ID (lot_number), supplier
--    reel number, GSM / BF / width / layer, gross / core / net weight, storage
--    location and quality status. Paper stock is never kept as a combined
--    GSM- or width-wise figure: every movement names the reel.
--  * material_transactions stays the only source of stock. Buckets:
--      store     – in the store, free
--      reserved  – in the store, reserved for a production job (not consumed)
--      floor     – issued to production, not yet consumed / returned
--    Stock = store + reserved. Remaining in the reel = store + reserved + floor.
--    Every row records the reel's stock and remaining weight after it.
--  * Documents: reservations, material issues (job + operation), returns
--    (each line references the original issue line; also records consumption,
--    wastage and damaged material) and stock adjustments (request + approval).
--  * Material categories are a table, so new consumable categories need no code.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Permissions, roles, settings
-- -----------------------------------------------------------------------------
insert into public.permissions (code, module, description, sort_order) values
  ('purchase.view',      'Purchase', 'View suppliers, indents, purchase orders and goods receipts', 400),
  ('purchase.manage',    'Purchase', 'Manage suppliers, create indents and purchase orders, record supplier payments', 401),
  ('purchase.approve',   'Purchase', 'Approve indents and purchase orders; allow receipts above the PO quantity', 402),
  ('purchase.direct_po', 'Purchase', 'Create a purchase order without an approved indent', 403),
  ('indent.create',      'Purchase', 'Request materials (create and submit purchase indents)', 404),
  ('grn.manage',         'Purchase', 'Record goods receipts (GRN) and quality inspection', 405),
  ('materials.issue',    'Raw Materials', 'Reserve, issue and take back materials for production', 313),
  ('materials.confirm',  'Raw Materials', 'Confirm materials received on the floor; record consumption and returns', 314)
on conflict (code) do nothing;

insert into public.roles (code, name, description, is_system, rank) values
  ('purchase_staff', 'Purchase Staff', 'Suppliers, purchase indents, purchase orders and supplier deliveries', true, 32)
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from (values
  ('manager', 'purchase.view'), ('manager', 'purchase.manage'), ('manager', 'purchase.approve'), ('manager', 'purchase.direct_po'),
  ('manager', 'indent.create'), ('manager', 'grn.manage'), ('manager', 'materials.issue'), ('manager', 'materials.confirm'),
  ('purchase_staff', 'dashboard.view'), ('purchase_staff', 'purchase.view'), ('purchase_staff', 'purchase.manage'), ('purchase_staff', 'indent.create'),
  ('purchase_staff', 'materials.view'), ('purchase_staff', 'reports.view'), ('purchase_staff', 'products.view'), ('purchase_staff', 'units.view'),
  ('purchase_staff', 'analytics.materials'),
  ('store_keeper', 'purchase.view'), ('store_keeper', 'grn.manage'), ('store_keeper', 'materials.issue'), ('store_keeper', 'indent.create'),
  ('store_keeper', 'materials.confirm'), ('store_keeper', 'planning.view'),
  ('production_entry', 'materials.view'), ('production_entry', 'indent.create'), ('production_entry', 'materials.confirm'),
  ('production_manager', 'indent.create'), ('production_manager', 'materials.confirm'), ('production_manager', 'materials.issue'), ('production_manager', 'purchase.view'),
  ('planning_manager', 'indent.create')
) as m(role_code, perm_code)
join public.roles r on r.code = m.role_code
join public.permissions p on p.code = m.perm_code
on conflict do nothing;

insert into public.application_settings (plant_id, key, value, description) values
  (null, 'company.state', '"Rajasthan"', 'State of the factory (GST: same state = CGST + SGST, other state = IGST)'),
  (null, 'purchase.over_receipt_tolerance_pct', '0', 'Goods may be received above the PO quantity by this % without approval'),
  (null, 'inventory.reel_width_tolerance_mm', '150', 'Reels up to this many mm wider than the sheet deckle are offered for a job'),
  (null, 'inventory.slow_moving_days', '90', 'Stock older than this many days with no movement is slow-moving')
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Storage locations and material categories
-- -----------------------------------------------------------------------------
create table public.rm_storage_locations (
  id             uuid primary key default gen_random_uuid(),
  plant_id       uuid not null default public.current_plant_id() references public.plants (id) on delete restrict,
  location_code  text not null check (location_code ~ '^[A-Z0-9_./-]{2,30}$'),
  location_name  text not null,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references public.profiles (id) on delete set null,
  updated_by     uuid references public.profiles (id) on delete set null
);
create unique index rm_storage_locations_code_key on public.rm_storage_locations (plant_id, location_code);
create trigger rm_storage_locations_set_metadata before insert or update on public.rm_storage_locations for each row execute function app_private.set_row_metadata();
insert into public.rm_storage_locations (plant_id, location_code, location_name)
select p.id, v.c, v.n from public.plants p, (values ('PAPER-GODOWN', 'Paper reel godown'), ('CONSUMABLES', 'Consumables store'), ('QC-HOLD', 'Quality hold area')) v(c, n)
on conflict do nothing;

create table public.material_categories (
  id              uuid primary key default gen_random_uuid(),
  code            text not null check (code ~ '^[a-z0-9_]{2,30}$'),
  name            text not null check (length(trim(name)) > 0),
  base_kind       public.material_category not null,     -- used by costing (kraft paper, ink …); new categories are other_consumable
  is_paper        boolean not null default false,        -- reel-level stock
  default_unit_id uuid references public.units (id) on delete restrict,
  attribute_keys  text[] not null default '{}',           -- extra fields on materials of this category (shade, brand, gauge …)
  sort_order      integer not null default 100,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references public.profiles (id) on delete set null,
  updated_by      uuid references public.profiles (id) on delete set null
);
create unique index material_categories_code_key on public.material_categories (code);
create trigger material_categories_set_metadata before insert or update on public.material_categories for each row execute function app_private.set_row_metadata();
insert into public.material_categories (code, name, base_kind, is_paper, default_unit_id, attribute_keys, sort_order)
select v.code, v.name, v.code::public.material_category, v.paper, (select id from public.units where code = 'KG'), v.attrs, v.so
from (values ('kraft_paper', 'Kraft paper', true, array[]::text[], 10), ('printing_ink', 'Printing ink', false, array['shade', 'brand'], 20),
             ('stitching_wire', 'Stitching wire', false, array['gauge'], 30), ('starch', 'Starch', false, array[]::text[], 40),
             ('caustic_soda', 'Caustic soda', false, array[]::text[], 50), ('borax', 'Borax', false, array[]::text[], 60),
             ('gum', 'Gum', false, array['gum_type'], 70), ('other_consumable', 'Other consumables', false, array[]::text[], 90)) v(code, name, paper, attrs, so)
on conflict do nothing;

alter table public.materials
  add column if not exists category_id uuid references public.material_categories (id) on delete restrict,
  add column if not exists attributes  jsonb not null default '{}'::jsonb;
update public.materials m set category_id = c.id from public.material_categories c where c.code = m.category::text and m.category_id is null;
alter table public.materials alter column category_id set not null;

-- -----------------------------------------------------------------------------
-- Reel / lot details
-- -----------------------------------------------------------------------------
alter table public.material_lots
  add column if not exists supplier_id          uuid,
  add column if not exists supplier_reel_number text,
  add column if not exists paper_layer          text check (paper_layer is null or paper_layer in ('liner', 'fluting', 'any')),
  add column if not exists gross_weight         numeric(14, 3) check (gross_weight is null or gross_weight > 0),
  add column if not exists core_weight          numeric(14, 3) check (core_weight is null or core_weight >= 0),
  add column if not exists batch_number         text,
  add column if not exists storage_location_id  uuid references public.rm_storage_locations (id) on delete restrict,
  add column if not exists quality_status       text not null default 'accepted' check (quality_status in ('accepted', 'on_hold', 'rejected')),
  add column if not exists hold_reason          text,
  add column if not exists grn_id               uuid,
  add column if not exists grn_item_id          uuid,
  add column if not exists grn_reel_id          uuid;
create index if not exists material_lots_supplier_idx on public.material_lots (supplier_id);
create index if not exists material_lots_spec_idx on public.material_lots (gsm, bf, reel_size_mm);

-- lots are permanent; only the quality status and location change, inside commands
drop trigger if exists material_lots_immutable on public.material_lots;
create or replace function app_private.material_lot_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' or not app_private.in_command()
     or (to_jsonb(new) - array['quality_status', 'hold_reason', 'storage_location_id']) is distinct from
        (to_jsonb(old) - array['quality_status', 'hold_reason', 'storage_location_id']) then
    raise exception 'Reels and lots are permanent records. Use the inventory commands.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger material_lots_guard before update or delete on public.material_lots for each row execute function app_private.material_lot_guard();

-- -----------------------------------------------------------------------------
-- Documents
-- -----------------------------------------------------------------------------
create table public.material_reservations (
  id                 uuid primary key default gen_random_uuid(),
  reservation_number text not null,
  plant_id           uuid not null references public.plants (id) on delete restrict,
  lot_id             uuid not null references public.material_lots (id) on delete restrict,
  material_id        uuid not null references public.materials (id) on delete restrict,
  production_job_id  uuid not null references public.production_jobs (id) on delete restrict,
  quantity           numeric(14, 3) not null check (quantity > 0),
  layer_position     smallint check (layer_position between 1 and 5),
  status             text not null default 'active' check (status in ('active', 'issued', 'released')),
  remarks            text,
  created_at         timestamptz not null default now(),
  created_by         uuid references public.profiles (id) on delete set null,
  created_by_name    text,
  released_at        timestamptz,
  released_by        uuid references public.profiles (id) on delete set null,
  release_reason     text
);
create unique index material_reservations_number_key on public.material_reservations (reservation_number);
create index material_reservations_job_idx on public.material_reservations (production_job_id, status);
create index material_reservations_lot_idx on public.material_reservations (lot_id) where status = 'active';

create table public.material_issues (
  id                    uuid primary key default gen_random_uuid(),
  issue_number          text not null,
  plant_id              uuid not null references public.plants (id) on delete restrict,
  issue_date            timestamptz not null default now(),
  production_job_id     uuid references public.production_jobs (id) on delete restrict,
  job_operation_id      uuid references public.job_operations (id) on delete restrict,
  machine_id            uuid references public.machines (id) on delete restrict,
  issued_by             uuid references public.profiles (id) on delete set null,
  issued_by_name        text,
  received_by_name      text,
  received_confirmed_by uuid references public.profiles (id) on delete set null,
  received_confirmed_at timestamptz,
  remarks               text,
  client_request_id     uuid,
  created_at            timestamptz not null default now()
);
create unique index material_issues_number_key on public.material_issues (issue_number);
create unique index material_issues_request_key on public.material_issues (client_request_id) where client_request_id is not null;
create index material_issues_job_idx on public.material_issues (production_job_id);

create table public.material_issue_items (
  id              uuid primary key default gen_random_uuid(),
  issue_id        uuid not null references public.material_issues (id) on delete restrict,
  line_no         integer not null,
  lot_id          uuid not null references public.material_lots (id) on delete restrict,
  material_id     uuid not null references public.materials (id) on delete restrict,
  quantity        numeric(14, 3) not null check (quantity > 0),
  reservation_id  uuid references public.material_reservations (id) on delete restrict,
  layer_position  smallint check (layer_position between 1 and 5),
  unique (issue_id, line_no)
);
create index material_issue_items_lot_idx on public.material_issue_items (lot_id);

create table public.material_returns (
  id                 uuid primary key default gen_random_uuid(),
  return_number      text not null,
  plant_id           uuid not null references public.plants (id) on delete restrict,
  issue_id           uuid not null references public.material_issues (id) on delete restrict,
  return_date        timestamptz not null default now(),
  recorded_by        uuid references public.profiles (id) on delete set null,
  recorded_by_name   text,
  remarks            text,
  client_request_id  uuid,
  created_at         timestamptz not null default now()
);
create unique index material_returns_number_key on public.material_returns (return_number);
create unique index material_returns_request_key on public.material_returns (client_request_id) where client_request_id is not null;
create index material_returns_issue_idx on public.material_returns (issue_id);

create table public.material_return_items (
  id             uuid primary key default gen_random_uuid(),
  return_id      uuid not null references public.material_returns (id) on delete restrict,
  issue_item_id  uuid not null references public.material_issue_items (id) on delete restrict,
  lot_id         uuid not null references public.material_lots (id) on delete restrict,
  returned_qty   numeric(14, 3) not null default 0 check (returned_qty >= 0),
  consumed_qty   numeric(14, 3) not null default 0 check (consumed_qty >= 0),
  wastage_qty    numeric(14, 3) not null default 0 check (wastage_qty >= 0),
  damaged_qty    numeric(14, 3) not null default 0 check (damaged_qty >= 0),
  reason         text,
  check (returned_qty + consumed_qty + wastage_qty + damaged_qty > 0)
);
create index material_return_items_issue_item_idx on public.material_return_items (issue_item_id);

create table public.stock_adjustments (
  id                 uuid primary key default gen_random_uuid(),
  adjustment_number  text not null,
  plant_id           uuid not null references public.plants (id) on delete restrict,
  lot_id             uuid not null references public.material_lots (id) on delete restrict,
  material_id        uuid not null references public.materials (id) on delete restrict,
  quantity           numeric(14, 3) not null check (quantity <> 0),
  reason             text not null check (length(trim(reason)) >= 3),
  status             text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_by       uuid references public.profiles (id) on delete set null,
  requested_by_name  text,
  requested_at       timestamptz not null default now(),
  decided_by         uuid references public.profiles (id) on delete set null,
  decided_at         timestamptz,
  decision_remarks   text,
  client_request_id  uuid
);
create unique index stock_adjustments_number_key on public.stock_adjustments (adjustment_number);
create unique index stock_adjustments_request_key on public.stock_adjustments (client_request_id) where client_request_id is not null;

-- -----------------------------------------------------------------------------
-- Ledger: new movement types, references and balance-after columns
-- -----------------------------------------------------------------------------
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.material_transactions'::regclass and contype = 'c' loop
    execute format('alter table public.material_transactions drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.material_transactions
  add column if not exists job_operation_id  uuid references public.job_operations (id) on delete restrict,
  add column if not exists reservation_id    uuid references public.material_reservations (id) on delete restrict,
  add column if not exists issue_id          uuid references public.material_issues (id) on delete restrict,
  add column if not exists issue_item_id     uuid references public.material_issue_items (id) on delete restrict,
  add column if not exists return_id         uuid references public.material_returns (id) on delete restrict,
  add column if not exists adjustment_id     uuid references public.stock_adjustments (id) on delete restrict,
  add column if not exists grn_id            uuid,
  add column if not exists stock_after       numeric(14, 3),
  add column if not exists remaining_after   numeric(14, 3);

alter table public.material_transactions
  add constraint material_transactions_type_check check (txn_type in ('receipt', 'reservation', 'unreservation', 'issue', 'consumption', 'return', 'wastage', 'adjustment')),
  add constraint material_transactions_bucket_check check (bucket in ('store', 'reserved', 'floor')),
  add constraint material_transactions_qty_check check (quantity <> 0),
  add constraint material_transactions_consumption_job check (txn_type <> 'consumption' or production_job_id is not null),
  add constraint material_transactions_floor_out check (txn_type not in ('consumption', 'wastage') or (bucket = 'floor' and quantity < 0)),
  add constraint material_transactions_reserved_ref check (bucket <> 'reserved' or reservation_id is not null);
create index if not exists material_transactions_issue_item_idx on public.material_transactions (issue_item_id) where issue_item_id is not null;
create index if not exists material_transactions_reservation_idx on public.material_transactions (reservation_id) where reservation_id is not null;

-- stock (store + reserved) and remaining (all buckets) of the lot after each row
create or replace function app_private.material_txn_balances()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s numeric; r numeric;
begin
  select coalesce(sum(quantity) filter (where bucket in ('store', 'reserved')), 0), coalesce(sum(quantity), 0)
    into s, r from public.material_transactions where lot_id = new.lot_id;
  new.stock_after := s + case when new.bucket in ('store', 'reserved') then new.quantity else 0 end;
  new.remaining_after := r + new.quantity;
  return new;
end;
$$;
create trigger material_transactions_balances before insert on public.material_transactions for each row execute function app_private.material_txn_balances();

-- Backfill: Phase 5 rows get their balances, and floor movements get an issue document
alter table public.material_transactions disable trigger material_transactions_immutable;
with x as (
  select id, sum(quantity) filter (where bucket in ('store', 'reserved')) over w as s, sum(quantity) over w as r
    from public.material_transactions window w as (partition by lot_id order by id rows between unbounded preceding and current row))
update public.material_transactions t set stock_after = coalesce(x.s, 0), remaining_after = x.r from x where x.id = t.id and t.stock_after is null;

do $$
declare g record; iid uuid; item uuid;
begin
  for g in select t.transaction_number, t.lot_id, t.material_id, t.plant_id, max(t.production_job_id::text)::uuid as job, max(t.machine_id::text)::uuid as machine,
                  min(t.txn_date) as at, max(t.created_by_name) as issued_by, sum(t.quantity) filter (where t.bucket = 'floor') as qty, max(t.layer_position) as layer
             from public.material_transactions t
            where t.txn_type = 'issue' and t.issue_item_id is null
            group by t.transaction_number, t.lot_id, t.material_id, t.plant_id loop
    insert into public.material_issues (issue_number, plant_id, issue_date, production_job_id, machine_id, issued_by_name, remarks)
    values (app_private.next_document_number('ISS'), g.plant_id, g.at, g.job, g.machine, g.issued_by, 'Recorded before purchase & inventory (' || g.transaction_number || ')')
    returning id into iid;
    insert into public.material_issue_items (issue_id, line_no, lot_id, material_id, quantity, layer_position)
    values (iid, 1, g.lot_id, g.material_id, g.qty, g.layer) returning id into item;
    update public.material_transactions set issue_id = iid, issue_item_id = item where transaction_number = g.transaction_number and lot_id = g.lot_id;
  end loop;
  -- consumption / wastage / returns recorded before: attach to the lot's issue (same job first)
  update public.material_transactions t set issue_item_id = (
           select ii.id from public.material_issue_items ii join public.material_issues i on i.id = ii.issue_id
            where ii.lot_id = t.lot_id order by (i.production_job_id is not distinct from t.production_job_id) desc, i.issue_date limit 1)
   where t.bucket = 'floor' and t.issue_item_id is null;
  update public.material_transactions t set issue_id = ii.issue_id from public.material_issue_items ii where ii.id = t.issue_item_id and t.issue_id is null;
end $$;
alter table public.material_transactions enable trigger material_transactions_immutable;
-- every floor movement now belongs to an issue line
alter table public.material_transactions add constraint material_transactions_floor_ref check (bucket <> 'floor' or issue_item_id is not null);

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create or replace function app_private.bucket_balance(p_lot uuid, p_bucket text, p_ref uuid default null)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(quantity), 0) from public.material_transactions
   where lot_id = p_lot and bucket = p_bucket
     and (p_ref is null or (p_bucket = 'reserved' and reservation_id = p_ref) or (p_bucket = 'floor' and issue_item_id = p_ref));
$$;

-- one ledger row; refs: production_job_id, job_operation_id, machine_id, layer_position, reservation_id, issue_id, issue_item_id,
-- return_id, adjustment_id, grn_id, reason, txn_date, client_request_id
create or replace function app_private.mt_post(p_num text, p_lot public.material_lots, p_type text, p_bucket text, p_qty numeric, r jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.material_transactions (transaction_number, plant_id, material_id, lot_id, txn_type, bucket, quantity, production_job_id, job_operation_id,
      machine_id, layer_position, reservation_id, issue_id, issue_item_id, return_id, adjustment_id, grn_id, txn_date, reason, client_request_id, approved_by,
      created_by, created_by_name)
  values (p_num, p_lot.plant_id, p_lot.material_id, p_lot.id, p_type, p_bucket, p_qty, nullif(r->>'production_job_id', '')::uuid, nullif(r->>'job_operation_id', '')::uuid,
      nullif(r->>'machine_id', '')::uuid, nullif(r->>'layer_position', '')::smallint, nullif(r->>'reservation_id', '')::uuid, nullif(r->>'issue_id', '')::uuid,
      nullif(r->>'issue_item_id', '')::uuid, nullif(r->>'return_id', '')::uuid, nullif(r->>'adjustment_id', '')::uuid, nullif(r->>'grn_id', '')::uuid,
      coalesce(nullif(r->>'txn_date', '')::timestamptz, now()), nullif(r->>'reason', ''), nullif(r->>'client_request_id', '')::uuid, nullif(r->>'approved_by', '')::uuid,
      auth.uid(), app_private.current_username());
$$;

create or replace function app_private.lock_material_lot(p_lot uuid)
returns public.material_lots language plpgsql security definer set search_path = '' as $$
declare l public.material_lots%rowtype;
begin
  select * into l from public.material_lots where id = p_lot for update;
  if not found or not public.can_access_plant(l.plant_id) then raise exception 'Reel / lot not found.'; end if;
  return l;
end;
$$;

create or replace function app_private.job_for_issue(p_job uuid, p_plant uuid)
returns public.production_jobs language plpgsql stable security definer set search_path = '' as $$
declare j public.production_jobs%rowtype;
begin
  select * into j from public.production_jobs where id = p_job;
  if not found or j.plant_id <> p_plant then raise exception 'Select the production job the material is for.'; end if;
  if j.status in ('draft', 'ready_for_planning', 'cancelled') then raise exception 'Job % is % — material is issued to released (planned) jobs only.', j.job_number, replace(j.status::text, '_', ' '); end if;
  return j;
end;
$$;

-- -----------------------------------------------------------------------------
-- Masters
-- -----------------------------------------------------------------------------
create or replace function public.save_material_category(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id;
begin
  perform app_private.require_permission('materials.manage');
  if nullif(trim(p->>'name'), '') is null then raise exception 'Enter the category name.'; end if;
  if v_id is null then
    insert into public.material_categories (code, name, base_kind, is_paper, default_unit_id, attribute_keys, sort_order)
    values (lower(regexp_replace(trim(coalesce(nullif(p->>'code', ''), p->>'name')), '[^A-Za-z0-9]+', '_', 'g')), trim(p->>'name'),
            coalesce(nullif(p->>'base_kind', ''), 'other_consumable')::public.material_category, false,
            nullif(p->>'default_unit_id', '')::uuid,
            coalesce(array(select lower(regexp_replace(trim(x), '[^A-Za-z0-9]+', '_', 'g')) from jsonb_array_elements_text(coalesce(p->'attribute_keys', '[]'::jsonb)) x where trim(x) <> ''), '{}'),
            coalesce(nullif(p->>'sort_order', '')::int, 200))
    returning id into v_id;
  else
    update public.material_categories set name = trim(p->>'name'), default_unit_id = coalesce(nullif(p->>'default_unit_id', '')::uuid, default_unit_id),
           attribute_keys = coalesce(array(select lower(regexp_replace(trim(x), '[^A-Za-z0-9]+', '_', 'g')) from jsonb_array_elements_text(coalesce(p->'attribute_keys', '[]'::jsonb)) x where trim(x) <> ''), attribute_keys),
           is_active = coalesce((p->>'is_active')::boolean, is_active)
     where id = v_id;
    if not found then raise exception 'Category not found.'; end if;
  end if;
  return v_id;
exception when unique_violation then raise exception 'A category with this code already exists.';
end;
$$;

create or replace function public.save_rm_location(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id;
begin
  perform app_private.require_permission('materials.manage');
  if v_id is null then
    insert into public.rm_storage_locations (plant_id, location_code, location_name)
    values (app_private.my_plant(), upper(trim(p->>'location_code')), trim(p->>'location_name')) returning id into v_id;
  else
    update public.rm_storage_locations set location_name = trim(p->>'location_name'), is_active = coalesce((p->>'is_active')::boolean, is_active)
     where id = v_id and public.can_access_plant(plant_id);
    if not found then raise exception 'Location not found.'; end if;
  end if;
  return v_id;
exception when unique_violation then raise exception 'Location code % already exists.', upper(trim(p->>'location_code'));
end;
$$;

-- materials: category from the category table; attributes (shade, brand, gauge …)
create or replace function public.save_material(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_id;
  c public.material_categories%rowtype;
begin
  perform app_private.require_permission('materials.manage');
  if nullif(trim(p->>'material_name'), '') is null then raise exception 'Enter the material name.'; end if;
  select * into c from public.material_categories
   where id = nullif(p->>'category_id', '')::uuid or (nullif(p->>'category_id', '') is null and code = p->>'category') limit 1;
  if v_id is null then
    if c.id is null then raise exception 'Select the category.'; end if;
    insert into public.materials (plant_id, material_code, material_name, category, category_id, unit_id, gsm, bf, paper_grade, reel_size_mm, reorder_level, description, attributes, is_active)
    values (app_private.my_plant(), upper(trim(p->>'material_code')), trim(p->>'material_name'), c.base_kind, c.id,
            coalesce(nullif(p->>'unit_id', '')::uuid, c.default_unit_id, (select id from public.units where code = 'KG')),
            nullif(p->>'gsm', '')::numeric, nullif(p->>'bf', '')::numeric, nullif(trim(p->>'paper_grade'), ''),
            nullif(p->>'reel_size_mm', '')::numeric, nullif(p->>'reorder_level', '')::numeric, nullif(trim(p->>'description'), ''),
            case when jsonb_typeof(p->'attributes') = 'object' then p->'attributes' else '{}'::jsonb end,
            coalesce((p->>'is_active')::boolean, true))
    returning id into v_id;
  else
    update public.materials set material_name = trim(p->>'material_name'),
           unit_id = coalesce(nullif(p->>'unit_id', '')::uuid, unit_id),
           gsm = nullif(p->>'gsm', '')::numeric, bf = nullif(p->>'bf', '')::numeric, paper_grade = nullif(trim(p->>'paper_grade'), ''),
           reel_size_mm = nullif(p->>'reel_size_mm', '')::numeric, reorder_level = nullif(p->>'reorder_level', '')::numeric,
           description = nullif(trim(p->>'description'), ''), is_active = coalesce((p->>'is_active')::boolean, is_active),
           attributes = case when jsonb_typeof(p->'attributes') = 'object' then p->'attributes' else attributes end
     where id = v_id and public.can_access_plant(plant_id);
    if not found then raise exception 'Material not found.'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'Material code % already exists.', upper(trim(p->>'material_code'));
end;
$$;

-- opening stock / direct receipt (purchases come through GRN)
create or replace function public.receive_material(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  m public.materials%rowtype;
  v_qty numeric := nullif(p->>'quantity', '')::numeric;
  v_rate numeric := nullif(p->>'rate', '')::numeric;
  v_lot text := upper(trim(coalesce(p->>'lot_number', '')));
  lot public.material_lots%rowtype;
begin
  perform app_private.require_permission('materials.manage');
  if req is not null then
    select * into lot from public.material_lots where client_request_id = req;
    if found then return lot.id; end if;
  end if;
  select * into m from public.materials where id = nullif(p->>'material_id', '')::uuid;
  if not found or not public.can_access_plant(m.plant_id) then raise exception 'Material not found.'; end if;
  if not m.is_active then raise exception 'Material % is inactive.', m.material_code; end if;
  if v_qty is null or v_qty <= 0 then raise exception 'Enter the received quantity.'; end if;
  if v_rate is null or v_rate < 0 then raise exception 'Enter the purchase rate per unit (as on the invoice).'; end if;
  if v_lot = '' then
    v_lot := case when m.category = 'kraft_paper' then app_private.next_document_number('RL') else app_private.next_document_number('LOT') end;
  end if;
  if exists (select 1 from public.material_lots l where l.plant_id = m.plant_id and upper(l.lot_number) = v_lot) then
    raise exception 'Reel / lot number % is already in stock records.', v_lot;
  end if;
  insert into public.material_lots (plant_id, material_id, lot_number, supplier_name, supplier_id, invoice_number, received_date, received_quantity, rate,
      gsm, bf, reel_size_mm, paper_grade, paper_layer, supplier_reel_number, batch_number, storage_location_id, remarks, client_request_id, created_by, created_by_name)
  values (m.plant_id, m.id, v_lot, nullif(trim(p->>'supplier_name'), ''), nullif(p->>'supplier_id', '')::uuid, nullif(trim(p->>'invoice_number'), ''),
      coalesce(nullif(p->>'received_date', '')::date, app_private.ist_today()), v_qty, v_rate,
      coalesce(nullif(p->>'gsm', '')::numeric, m.gsm), coalesce(nullif(p->>'bf', '')::numeric, m.bf),
      coalesce(nullif(p->>'reel_size_mm', '')::numeric, m.reel_size_mm), coalesce(nullif(trim(p->>'paper_grade'), ''), m.paper_grade),
      nullif(p->>'paper_layer', ''), nullif(trim(p->>'supplier_reel_number'), ''), nullif(trim(p->>'batch_number'), ''),
      nullif(p->>'storage_location_id', '')::uuid, coalesce(nullif(trim(p->>'remarks'), ''), 'Opening stock / direct receipt'), req, auth.uid(), app_private.current_username())
  returning * into lot;
  perform app_private.mt_post(app_private.next_document_number('MAT'), lot, 'receipt', 'store', v_qty,
    jsonb_build_object('txn_date', ((coalesce(nullif(p->>'received_date', '')::date, app_private.ist_today()))::timestamp at time zone 'Asia/Kolkata'),
                       'client_request_id', req, 'reason', coalesce(nullif(trim(p->>'remarks'), ''), 'Opening stock / direct receipt')));
  return lot.id;
end;
$$;

-- hold / release / reject a reel already in stock (quality)
create or replace function public.set_lot_quality(p_lot_id uuid, p_status text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare l public.material_lots%rowtype;
begin
  if p_status = 'on_hold' then perform app_private.require_any(array['materials.manage', 'grn.manage']);
  else perform app_private.require_permission('materials.approve'); end if;
  if p_status not in ('accepted', 'on_hold', 'rejected') then raise exception 'Status must be accepted, on_hold or rejected.'; end if;
  l := app_private.lock_material_lot(p_lot_id);
  if p_status <> 'accepted' then perform app_private.require_reason(p_reason, 'put a reel on hold or reject it'); end if;
  if p_status = 'on_hold' and app_private.bucket_balance(l.id, 'reserved') > 0 then
    raise exception 'Reel % is reserved for production. Release the reservation first.', l.lot_number;
  end if;
  perform app_private.begin_command();
  update public.material_lots set quality_status = p_status, hold_reason = case when p_status = 'accepted' then null else trim(p_reason) end where id = l.id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Reservation (no stock is consumed: store → reserved)
-- p = {production_job_id, items: [{lot_id, quantity (blank = all free), layer_position}], remarks}
-- -----------------------------------------------------------------------------
create or replace function public.reserve_material(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j public.production_jobs%rowtype;
  it jsonb;
  l public.material_lots%rowtype;
  q numeric;
  free numeric;
  rid uuid;
  num text;
  out jsonb := '[]'::jsonb;
begin
  perform app_private.require_permission('materials.issue');
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Select at least one reel / lot to reserve.'; end if;
  j := app_private.job_for_issue(nullif(p->>'production_job_id', '')::uuid, app_private.my_plant());
  perform app_private.begin_command();
  for it in select x from jsonb_array_elements(p->'items') x order by x->>'lot_id' loop
    l := app_private.lock_material_lot(nullif(it->>'lot_id', '')::uuid);
    if l.quality_status <> 'accepted' then raise exception 'Reel % is % and cannot be reserved.', l.lot_number, replace(l.quality_status, '_', ' '); end if;
    free := app_private.bucket_balance(l.id, 'store');
    q := coalesce(nullif(it->>'quantity', '')::numeric, free);
    if q <= 0 then raise exception 'Nothing free to reserve on %.', l.lot_number; end if;
    if q > free then raise exception 'Only % is free on % (the rest is reserved or issued).', app_private.fmt_qty(free), l.lot_number; end if;
    num := app_private.next_document_number('RSV');
    insert into public.material_reservations (reservation_number, plant_id, lot_id, material_id, production_job_id, quantity, layer_position, remarks, created_by, created_by_name)
    values (num, l.plant_id, l.id, l.material_id, j.id, q, nullif(it->>'layer_position', '')::smallint, nullif(trim(p->>'remarks'), ''), auth.uid(), app_private.current_username())
    returning id into rid;
    perform app_private.mt_post(num, l, 'reservation', 'store', -q, jsonb_build_object('production_job_id', j.id, 'reservation_id', rid, 'reason', 'Reserved for ' || j.job_number));
    perform app_private.mt_post(num, l, 'reservation', 'reserved', q, jsonb_build_object('production_job_id', j.id, 'reservation_id', rid, 'reason', 'Reserved for ' || j.job_number));
    out := out || jsonb_build_object('reservation_id', rid, 'reservation_number', num, 'lot', l.lot_number, 'quantity', q);
  end loop;
  return out;
end;
$$;

create or replace function public.release_reservation(p_reservation_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.material_reservations%rowtype;
  l public.material_lots%rowtype;
  left_q numeric;
begin
  perform app_private.require_permission('materials.issue');
  select * into r from public.material_reservations where id = p_reservation_id;
  if not found or not public.can_access_plant(r.plant_id) then raise exception 'Reservation not found.'; end if;
  l := app_private.lock_material_lot(r.lot_id);
  select * into r from public.material_reservations where id = p_reservation_id for update;
  if r.status <> 'active' then raise exception 'Reservation % is already %.', r.reservation_number, r.status; end if;
  left_q := app_private.bucket_balance(l.id, 'reserved', r.id);
  perform app_private.begin_command();
  if left_q > 0 then
    perform app_private.mt_post(r.reservation_number || '-R', l, 'unreservation', 'reserved', -left_q, jsonb_build_object('production_job_id', r.production_job_id, 'reservation_id', r.id, 'reason', coalesce(nullif(trim(p_reason), ''), 'Reservation released')));
    perform app_private.mt_post(r.reservation_number || '-R', l, 'unreservation', 'store', left_q, jsonb_build_object('production_job_id', r.production_job_id, 'reservation_id', r.id, 'reason', coalesce(nullif(trim(p_reason), ''), 'Reservation released')));
  end if;
  update public.material_reservations set status = 'released', released_at = now(), released_by = auth.uid(), release_reason = nullif(trim(p_reason), '') where id = r.id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Issue to production (stock leaves the store here)
-- p = {production_job_id, job_operation_id, machine_id, received_by_name, remarks, issue_date, client_request_id,
--      items: [{lot_id, quantity, reservation_id, layer_position}]}
-- -----------------------------------------------------------------------------
create or replace function public.issue_material(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  j public.production_jobs%rowtype;
  v_op uuid := nullif(p->>'job_operation_id', '')::uuid;
  it jsonb;
  l public.material_lots%rowtype;
  r public.material_reservations%rowtype;
  q numeric;
  bal numeric;
  iid uuid;
  item uuid;
  num text;
  n int := 0;
  refs jsonb;
begin
  perform app_private.require_permission('materials.issue');
  if req is not null then
    select id into iid from public.material_issues where client_request_id = req;
    if found then return iid; end if;
  end if;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Select at least one reel / lot to issue.'; end if;
  j := app_private.job_for_issue(nullif(p->>'production_job_id', '')::uuid, app_private.my_plant());
  if v_op is not null and not exists (select 1 from public.job_operations o where o.id = v_op and o.production_job_id = j.id) then
    raise exception 'The operation does not belong to job %.', j.job_number;
  end if;
  num := app_private.next_document_number('ISS');
  perform app_private.begin_command();
  insert into public.material_issues (issue_number, plant_id, issue_date, production_job_id, job_operation_id, machine_id, issued_by, issued_by_name, received_by_name, remarks, client_request_id)
  values (num, j.plant_id, coalesce(nullif(p->>'issue_date', '')::timestamptz, now()), j.id, v_op, nullif(p->>'machine_id', '')::uuid, auth.uid(),
          app_private.current_username(), nullif(trim(p->>'received_by_name'), ''), nullif(trim(p->>'remarks'), ''), req)
  returning id into iid;
  for it in select x from jsonb_array_elements(p->'items') x order by x->>'lot_id' loop
    n := n + 1;
    l := app_private.lock_material_lot(nullif(it->>'lot_id', '')::uuid);
    q := nullif(it->>'quantity', '')::numeric;
    if q is null or q <= 0 then raise exception 'Enter the quantity to issue from %.', l.lot_number; end if;
    if l.quality_status <> 'accepted' then raise exception 'Reel % is % and cannot be issued.', l.lot_number, replace(l.quality_status, '_', ' '); end if;
    r := null;
    if nullif(it->>'reservation_id', '') is not null then
      select * into r from public.material_reservations where id = (it->>'reservation_id')::uuid for update;
      if not found or r.lot_id <> l.id then raise exception 'Reservation does not belong to %.', l.lot_number; end if;
      if r.status <> 'active' then raise exception 'Reservation % is %.', r.reservation_number, r.status; end if;
      if r.production_job_id <> j.id then raise exception '% is reserved for another job.', l.lot_number; end if;
      bal := app_private.bucket_balance(l.id, 'reserved', r.id);
      if q > bal then raise exception 'Only % is reserved on % for this job.', app_private.fmt_qty(bal), l.lot_number; end if;
    else
      bal := app_private.bucket_balance(l.id, 'store');
      if q > bal then
        raise exception 'Only % is available on % (the rest is reserved or already issued).', app_private.fmt_qty(bal), l.lot_number;
      end if;
    end if;
    insert into public.material_issue_items (issue_id, line_no, lot_id, material_id, quantity, reservation_id, layer_position)
    values (iid, n, l.id, l.material_id, q, r.id, nullif(it->>'layer_position', '')::smallint) returning id into item;
    refs := jsonb_build_object('production_job_id', j.id, 'job_operation_id', v_op, 'machine_id', nullif(p->>'machine_id', ''), 'issue_id', iid, 'issue_item_id', item,
              'layer_position', it->>'layer_position', 'txn_date', p->>'issue_date', 'client_request_id', req, 'reason', 'Issued to ' || j.job_number);
    if r.id is not null then
      perform app_private.mt_post(num, l, 'issue', 'reserved', -q, refs || jsonb_build_object('reservation_id', r.id));
      if bal - q <= 0 then update public.material_reservations set status = 'issued' where id = r.id; end if;
    else
      perform app_private.mt_post(num, l, 'issue', 'store', -q, refs);
    end if;
    perform app_private.mt_post(num, l, 'issue', 'floor', q, refs);
  end loop;
  return iid;
end;
$$;

-- production confirms the material reached the floor
create or replace function public.confirm_issue_receipt(p_issue_id uuid, p_received_by_name text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.material_issues%rowtype;
begin
  perform app_private.require_any(array['materials.confirm', 'materials.issue']);
  select * into i from public.material_issues where id = p_issue_id for update;
  if not found or not public.can_access_plant(i.plant_id) then raise exception 'Issue not found.'; end if;
  if i.received_confirmed_at is not null then return; end if;
  update public.material_issues set received_confirmed_by = auth.uid(), received_confirmed_at = now(),
         received_by_name = coalesce(nullif(trim(p_received_by_name), ''), received_by_name, app_private.current_username())
   where id = i.id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Return / consumption / wastage against the original issue
-- p = {issue_id, remarks, return_date, client_request_id,
--      items: [{issue_item_id, returned_qty, consumed_qty, wastage_qty, damaged_qty, reason, layer_position, machine_id}]}
-- -----------------------------------------------------------------------------
create or replace function public.record_material_return(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  i public.material_issues%rowtype;
  it jsonb;
  ii public.material_issue_items%rowtype;
  l public.material_lots%rowtype;
  rv numeric; cv numeric; wv numeric; dv numeric;
  open_q numeric;
  rid uuid;
  num text;
  refs jsonb;
begin
  perform app_private.require_any(array['materials.issue', 'materials.confirm']);
  if req is not null then
    select id into rid from public.material_returns where client_request_id = req;
    if found then return rid; end if;
  end if;
  select * into i from public.material_issues where id = nullif(p->>'issue_id', '')::uuid;
  if not found or not public.can_access_plant(i.plant_id) then raise exception 'Select the original issue.'; end if;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Enter at least one line.'; end if;
  if nullif(p->>'return_date', '')::timestamptz > now() + interval '10 minutes' then raise exception 'The date cannot be in the future.'; end if;
  num := app_private.next_document_number('MRN');
  perform app_private.begin_command();
  insert into public.material_returns (return_number, plant_id, issue_id, return_date, recorded_by, recorded_by_name, remarks, client_request_id)
  values (num, i.plant_id, i.id, coalesce(nullif(p->>'return_date', '')::timestamptz, now()), auth.uid(), app_private.current_username(), nullif(trim(p->>'remarks'), ''), req)
  returning id into rid;
  for it in select x from jsonb_array_elements(p->'items') x order by x->>'issue_item_id' loop
    select * into ii from public.material_issue_items where id = nullif(it->>'issue_item_id', '')::uuid;
    if not found or ii.issue_id <> i.id then raise exception 'Every line must belong to issue %.', i.issue_number; end if;
    l := app_private.lock_material_lot(ii.lot_id);
    rv := coalesce(nullif(it->>'returned_qty', '')::numeric, 0); cv := coalesce(nullif(it->>'consumed_qty', '')::numeric, 0);
    wv := coalesce(nullif(it->>'wastage_qty', '')::numeric, 0); dv := coalesce(nullif(it->>'damaged_qty', '')::numeric, 0);
    if rv < 0 or cv < 0 or wv < 0 or dv < 0 then raise exception 'Quantities cannot be negative.'; end if;
    if rv + cv + wv + dv = 0 then continue; end if;
    open_q := app_private.bucket_balance(l.id, 'floor', ii.id);
    if rv + cv + wv + dv > open_q then
      raise exception 'Only % of % from issue % is still with production (returned + used + wasted cannot exceed what was issued).',
        app_private.fmt_qty(open_q), l.lot_number, i.issue_number;
    end if;
    insert into public.material_return_items (return_id, issue_item_id, lot_id, returned_qty, consumed_qty, wastage_qty, damaged_qty, reason)
    values (rid, ii.id, l.id, rv, cv, wv, dv, nullif(trim(it->>'reason'), ''));
    refs := jsonb_build_object('production_job_id', i.production_job_id, 'job_operation_id', i.job_operation_id, 'machine_id', coalesce(nullif(it->>'machine_id', ''), i.machine_id::text),
              'issue_id', i.id, 'issue_item_id', ii.id, 'return_id', rid, 'layer_position', coalesce(nullif(it->>'layer_position', ''), ii.layer_position::text),
              'txn_date', p->>'return_date', 'client_request_id', req);
    if cv > 0 then
      if i.production_job_id is null then raise exception 'Consumption needs the job — issue % has none.', i.issue_number; end if;
      perform app_private.mt_post(num, l, 'consumption', 'floor', -cv, refs || jsonb_build_object('reason', coalesce(nullif(trim(it->>'reason'), ''), 'Consumed in production')));
    end if;
    if wv > 0 then perform app_private.mt_post(num, l, 'wastage', 'floor', -wv, refs || jsonb_build_object('reason', coalesce(nullif(trim(it->>'reason'), ''), 'Production wastage'))); end if;
    if dv > 0 then perform app_private.mt_post(num, l, 'wastage', 'floor', -dv, refs || jsonb_build_object('reason', 'Damaged / rejected' || coalesce(': ' || nullif(trim(it->>'reason'), ''), ''))); end if;
    if rv > 0 then
      perform app_private.mt_post(num, l, 'return', 'floor', -rv, refs || jsonb_build_object('reason', 'Returned to store'));
      perform app_private.mt_post(num, l, 'return', 'store', rv, refs - 'issue_item_id' || jsonb_build_object('reason', 'Returned to store'));
    end if;
  end loop;
  if not exists (select 1 from public.material_return_items where return_id = rid) then raise exception 'Enter at least one quantity.'; end if;
  return rid;
end;
$$;

-- -----------------------------------------------------------------------------
-- Stock adjustment: request (store) → approval posts it
-- -----------------------------------------------------------------------------
create or replace function public.request_stock_adjustment(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  l public.material_lots%rowtype;
  q numeric := nullif(p->>'quantity', '')::numeric;
  aid uuid;
begin
  perform app_private.require_permission('materials.manage');
  if req is not null then
    select id into aid from public.stock_adjustments where client_request_id = req;
    if found then return aid; end if;
  end if;
  select * into l from public.material_lots where id = nullif(p->>'lot_id', '')::uuid;
  if not found or not public.can_access_plant(l.plant_id) then raise exception 'Reel / lot not found.'; end if;
  if q is null or q = 0 then raise exception 'Enter the adjustment (+ found, − missing).'; end if;
  insert into public.stock_adjustments (adjustment_number, plant_id, lot_id, material_id, quantity, reason, requested_by, requested_by_name, client_request_id)
  values (app_private.next_document_number('ADJ'), l.plant_id, l.id, l.material_id, q, app_private.require_reason(p->>'reason', 'adjust stock'), auth.uid(),
          app_private.current_username(), req)
  returning id into aid;
  perform app_private.notify(l.plant_id, 'stock_adjustment', 'warning', format('Stock adjustment to approve: %s', l.lot_number),
    format('%s %s — %s', case when q > 0 then '+' else '' end, app_private.fmt_qty(q), p->>'reason'), '/materials?tab=adjustments', 'materials.approve', 'stock_adjustment', aid);
  return aid;
end;
$$;

create or replace function public.decide_stock_adjustment(p_id uuid, p_approve boolean, p_remarks text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.stock_adjustments%rowtype;
  l public.material_lots%rowtype;
  bal numeric;
begin
  perform app_private.require_permission('materials.approve');
  select * into a from public.stock_adjustments where id = p_id;
  if not found or not public.can_access_plant(a.plant_id) then raise exception 'Adjustment not found.'; end if;
  l := app_private.lock_material_lot(a.lot_id);
  select * into a from public.stock_adjustments where id = p_id for update;
  if a.status <> 'pending' then raise exception 'Adjustment % is already %.', a.adjustment_number, a.status; end if;
  if not p_approve then
    perform app_private.require_reason(p_remarks, 'reject an adjustment');
    update public.stock_adjustments set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_remarks = trim(p_remarks) where id = a.id;
    return;
  end if;
  bal := app_private.bucket_balance(l.id, 'store');
  if bal + a.quantity < 0 then
    raise exception 'Only % of % is free in the store; the adjustment would make stock negative.', app_private.fmt_qty(bal), l.lot_number;
  end if;
  perform app_private.begin_command();
  update public.stock_adjustments set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_remarks = nullif(trim(p_remarks), '') where id = a.id;
  perform app_private.mt_post(a.adjustment_number, l, 'adjustment', 'store', a.quantity,
    jsonb_build_object('adjustment_id', a.id, 'reason', a.reason, 'approved_by', auth.uid()));
end;
$$;

-- -----------------------------------------------------------------------------
-- Phase 5 command kept for existing screens / data entry; now builds documents.
--   issue  → issue document;  usage / return → lines against the open issues (oldest first)
--   adjustment → adjustment request approved at once (needs materials.approve)
-- -----------------------------------------------------------------------------
create or replace function public.move_material(p_kind text, p jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  l public.material_lots%rowtype;
  v_qty numeric := coalesce(nullif(p->>'quantity', '')::numeric, 0);
  v_waste numeric := coalesce(nullif(p->>'wastage_quantity', '')::numeric, 0);
  v_job uuid := nullif(p->>'production_job_id', '')::uuid;
  num text;
  iid uuid;
  aid uuid;
  remaining numeric;
  take numeric;
  c record;
  first_num text;
begin
  if p_kind not in ('issue', 'return', 'usage', 'adjustment') then raise exception 'Unknown material movement.'; end if;
  if req is not null then
    select transaction_number into num from public.material_transactions where client_request_id = req limit 1;
    if found then return num; end if;
  end if;
  select * into l from public.material_lots where id = nullif(p->>'lot_id', '')::uuid;
  if not found or not public.can_access_plant(l.plant_id) then raise exception 'Reel / lot not found.'; end if;

  if p_kind = 'adjustment' then
    perform app_private.require_permission('materials.approve');
    aid := public.request_stock_adjustment(jsonb_build_object('lot_id', l.id, 'quantity', p->>'quantity', 'reason', p->>'reason'));
    perform public.decide_stock_adjustment(aid, true, 'Recorded directly by an approver');
    return (select adjustment_number from public.stock_adjustments where id = aid);
  end if;

  if p_kind = 'issue' then
    if v_qty <= 0 then raise exception 'Enter the quantity to issue.'; end if;
    if v_qty > app_private.bucket_balance(l.id, 'store') then
      raise exception 'Only % is available on % (the rest is reserved or already issued).', app_private.fmt_qty(app_private.bucket_balance(l.id, 'store')), l.lot_number;
    end if;
    if v_job is null then raise exception 'Select the job the material is issued for.'; end if;
    iid := public.issue_material(jsonb_build_object('production_job_id', v_job, 'machine_id', p->>'machine_id', 'issue_date', p->>'txn_date', 'client_request_id', req,
             'items', jsonb_build_array(jsonb_build_object('lot_id', l.id, 'quantity', v_qty, 'layer_position', p->>'layer_position'))));
    return (select issue_number from public.material_issues where id = iid);
  end if;

  if p_kind = 'usage' then
    if v_qty < 0 or v_waste < 0 or v_qty + v_waste <= 0 then raise exception 'Enter the quantity consumed and / or wasted.'; end if;
    if v_qty > 0 and v_job is null then raise exception 'Select the job the material was consumed for.'; end if;
    if coalesce((p->>'from_store')::boolean, false) then
      if v_job is null then raise exception 'Select the job the material was used for.'; end if;
      iid := public.issue_material(jsonb_build_object('production_job_id', v_job, 'machine_id', p->>'machine_id', 'issue_date', p->>'txn_date',
               'items', jsonb_build_array(jsonb_build_object('lot_id', l.id, 'quantity', v_qty + v_waste, 'layer_position', p->>'layer_position'))));
      perform public.record_material_return(jsonb_build_object('issue_id', iid, 'return_date', p->>'txn_date', 'client_request_id', req,
        'items', jsonb_build_array(jsonb_build_object('issue_item_id', (select id from public.material_issue_items where issue_id = iid), 'consumed_qty', v_qty,
                                   'wastage_qty', v_waste, 'reason', p->>'reason', 'layer_position', p->>'layer_position', 'machine_id', p->>'machine_id'))));
      return (select issue_number from public.material_issues where id = iid);
    end if;
  end if;

  -- usage from the floor or a return: spread over the open issue lines of this lot (job first, oldest first)
  remaining := case when p_kind = 'return' then v_qty else v_qty + v_waste end;
  if remaining <= 0 then raise exception 'Enter the quantity.'; end if;
  if remaining > app_private.bucket_balance(l.id, 'floor') then
    raise exception 'Only % of % is on the floor (issued and not used). Issue it first, or tick "take from store".',
      app_private.fmt_qty(app_private.bucket_balance(l.id, 'floor')), l.lot_number;
  end if;
  for c in select ii.id as item_id, ii.issue_id, app_private.bucket_balance(l.id, 'floor', ii.id) as open_q
             from public.material_issue_items ii join public.material_issues i on i.id = ii.issue_id
            where ii.lot_id = l.id order by (v_job is not null and i.production_job_id = v_job) desc, i.issue_date, ii.line_no loop
    exit when remaining <= 0;
    continue when c.open_q <= 0;
    take := least(c.open_q, remaining);
    if p_kind = 'return' then
      perform public.record_material_return(jsonb_build_object('issue_id', c.issue_id, 'return_date', p->>'txn_date', 'remarks', p->>'reason',
        'items', jsonb_build_array(jsonb_build_object('issue_item_id', c.item_id, 'returned_qty', take))));
    else
      -- consumption first, then wastage, from each line
      perform public.record_material_return(jsonb_build_object('issue_id', c.issue_id, 'return_date', p->>'txn_date',
        'items', jsonb_build_array(jsonb_build_object('issue_item_id', c.item_id, 'consumed_qty', least(take, v_qty), 'wastage_qty', take - least(take, v_qty),
                                   'reason', p->>'reason', 'layer_position', p->>'layer_position', 'machine_id', p->>'machine_id'))));
      v_qty := v_qty - least(take, v_qty);
    end if;
    remaining := remaining - take;
    first_num := coalesce(first_num, (select return_number from public.material_returns where issue_id = c.issue_id order by created_at desc limit 1));
  end loop;
  return first_num;
end;
$$;

-- -----------------------------------------------------------------------------
-- What a job needs, and the reels that match (GSM, BF, width ≥ deckle)
-- -----------------------------------------------------------------------------
create or replace function public.job_material_requirement(p_job_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  j public.production_jobs%rowtype;
  pr jsonb;
  tol numeric := app_private.setting_num('inventory.reel_width_tolerance_mm', 150);
  layers jsonb := '[]'::jsonb;
  ly jsonb;
  deckle numeric;
begin
  perform app_private.require_any(array['materials.view', 'materials.issue', 'materials.confirm', 'planning.view']);
  select * into j from public.production_jobs where id = p_job_id;
  if not found or not public.can_access_plant(j.plant_id) then raise exception 'Job not found.'; end if;
  pr := app_private.paper_requirement(j.specification, coalesce((j.actual_start_at at time zone 'Asia/Kolkata')::date, app_private.ist_today()));
  deckle := nullif(pr->>'deckle_mm', '')::numeric;
  if coalesce((pr->>'available')::boolean, false) then
    for ly in select * from jsonb_array_elements(pr->'layers') loop
      layers := layers || (ly || jsonb_build_object(
        'required_kg', round((ly->>'kg_per_box')::numeric * j.planned_quantity * (1 + (pr->>'wastage_pct')::numeric / 100), 2),
        'reserved_kg', (select coalesce(sum(app_private.bucket_balance(r.lot_id, 'reserved', r.id)), 0) from public.material_reservations r
                         join public.material_lots l on l.id = r.lot_id
                        where r.production_job_id = j.id and r.status = 'active' and (r.layer_position = (ly->>'position')::int or (r.layer_position is null and l.gsm = (ly->>'gsm')::numeric))),
        'issued_kg', (select coalesce(sum(ii.quantity), 0) from public.material_issue_items ii join public.material_issues i on i.id = ii.issue_id
                       join public.material_lots l on l.id = ii.lot_id
                      where i.production_job_id = j.id and (ii.layer_position = (ly->>'position')::int or (ii.layer_position is null and l.gsm = (ly->>'gsm')::numeric))),
        'matching', coalesce((select jsonb_agg(x order by (x->>'width_ok')::boolean desc, (x->>'width')::numeric nulls last, (x->>'age_days')::numeric desc)
           from (select jsonb_build_object('lot_id', l.id, 'reel', l.lot_number, 'gsm', l.gsm, 'bf', l.bf, 'width', l.reel_size_mm,
                          'available', app_private.bucket_balance(l.id, 'store'), 'supplier', coalesce(s.supplier_name, l.supplier_name),
                          'location', loc.location_code, 'age_days', (app_private.ist_today() - l.received_date),
                          'width_ok', (deckle is null or l.reel_size_mm is null or (l.reel_size_mm >= deckle and l.reel_size_mm <= deckle + tol))) as x
                   from public.material_lots l
                   join public.materials m on m.id = l.material_id
                   left join public.suppliers s on s.id = l.supplier_id
                   left join public.rm_storage_locations loc on loc.id = l.storage_location_id
                  where m.category = 'kraft_paper' and l.plant_id = j.plant_id and l.quality_status = 'accepted'
                    and coalesce(l.gsm, m.gsm) = (ly->>'gsm')::numeric
                    and (nullif(ly->>'bf', '') is null or coalesce(l.bf, m.bf) is null or coalesce(l.bf, m.bf) = (ly->>'bf')::numeric)
                    and app_private.bucket_balance(l.id, 'store') > 0
                  limit 40) q), '[]'::jsonb)));
    end loop;
  end if;
  return jsonb_build_object('job_id', j.id, 'job_number', j.job_number, 'planned_quantity', j.planned_quantity, 'paper', pr, 'deckle_mm', deckle,
    'width_tolerance_mm', tol, 'layers', layers,
    'reservations', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'number', r.reservation_number, 'lot_id', r.lot_id, 'reel', l.lot_number,
          'material', m.material_code, 'gsm', l.gsm, 'width', l.reel_size_mm, 'quantity', r.quantity, 'open', app_private.bucket_balance(l.id, 'reserved', r.id),
          'layer_position', r.layer_position, 'status', r.status) order by r.created_at)
        from public.material_reservations r join public.material_lots l on l.id = r.lot_id join public.materials m on m.id = r.material_id
       where r.production_job_id = j.id and r.status = 'active'), '[]'::jsonb));
end;
$$;
