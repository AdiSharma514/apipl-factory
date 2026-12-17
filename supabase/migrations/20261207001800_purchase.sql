-- =============================================================================
-- APIPL — Phase 6, part 2: purchase management.
--   Suppliers → purchase indents → purchase orders (approval, revisions) →
--   goods receipts (GRN, reel by reel) → quality inspection → stock.
--   Only accepted (or held) material enters inventory, as lots / reels with
--   a receipt in the material ledger, all inside one database transaction.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Suppliers
-- -----------------------------------------------------------------------------
create table public.suppliers (
  id                 uuid primary key default gen_random_uuid(),
  plant_id           uuid not null references public.plants (id) on delete restrict,
  supplier_code      text not null,
  supplier_name      text not null check (length(trim(supplier_name)) > 1),
  contact_person     text,
  mobile             text check (mobile is null or mobile ~ '^[6-9][0-9]{9}$'),
  email              text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  address            text,
  gstin              text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  pan                text check (pan is null or pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  state              text,
  city               text,
  payment_terms      text,
  credit_days        integer check (credit_days is null or credit_days between 0 and 365),
  supplier_category  text,
  is_active          boolean not null default true,
  remarks            text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references public.profiles (id) on delete set null,
  updated_by         uuid references public.profiles (id) on delete set null
);
create unique index suppliers_code_key on public.suppliers (plant_id, supplier_code);
create unique index suppliers_gstin_key on public.suppliers (gstin) where gstin is not null;
create index suppliers_name_idx on public.suppliers (lower(supplier_name));
create trigger suppliers_set_metadata before insert or update on public.suppliers for each row execute function app_private.set_row_metadata();
alter table public.material_lots add constraint material_lots_supplier_fkey foreign key (supplier_id) references public.suppliers (id) on delete restrict;

create table public.supplier_payments (
  id                uuid primary key default gen_random_uuid(),
  payment_number    text not null,
  plant_id          uuid not null references public.plants (id) on delete restrict,
  supplier_id       uuid not null references public.suppliers (id) on delete restrict,
  payment_date      date not null,
  amount            numeric(14, 2) not null check (amount > 0),
  mode              text not null check (mode in ('bank_transfer', 'cheque', 'cash', 'upi', 'other')),
  reference         text,
  remarks           text,
  status            text not null default 'recorded' check (status in ('recorded', 'cancelled')),
  cancel_reason     text,
  client_request_id uuid,
  created_at        timestamptz not null default now(),
  created_by        uuid references public.profiles (id) on delete set null,
  created_by_name   text
);
create unique index supplier_payments_number_key on public.supplier_payments (payment_number);
create unique index supplier_payments_request_key on public.supplier_payments (client_request_id) where client_request_id is not null;
create index supplier_payments_supplier_idx on public.supplier_payments (supplier_id) where status = 'recorded';

-- -----------------------------------------------------------------------------
-- Purchase indents
-- -----------------------------------------------------------------------------
create table public.purchase_indents (
  id                 uuid primary key default gen_random_uuid(),
  indent_number      text not null,
  plant_id           uuid not null references public.plants (id) on delete restrict,
  indent_date        date not null,
  requested_by       uuid references public.profiles (id) on delete set null,
  requested_by_name  text,
  required_date      date,
  priority           text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  reason             text,
  production_job_id  uuid references public.production_jobs (id) on delete restrict,
  status             text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected', 'converted', 'closed', 'cancelled')),
  submitted_at       timestamptz,
  decided_by         uuid references public.profiles (id) on delete set null,
  decided_at         timestamptz,
  decision_remarks   text,
  client_request_id  uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create unique index purchase_indents_number_key on public.purchase_indents (indent_number);
create unique index purchase_indents_request_key on public.purchase_indents (client_request_id) where client_request_id is not null;

create table public.purchase_indent_items (
  id                     uuid primary key default gen_random_uuid(),
  indent_id              uuid not null references public.purchase_indents (id) on delete cascade,
  line_no                integer not null,
  material_id            uuid references public.materials (id) on delete restrict,
  category_id            uuid not null references public.material_categories (id) on delete restrict,
  description            text not null check (length(trim(description)) > 0),
  gsm                    numeric(8, 2),
  bf                     numeric(6, 2),
  reel_width_mm          numeric(10, 2),
  quantity               numeric(14, 3) not null check (quantity > 0),
  unit_id                uuid not null references public.units (id) on delete restrict,
  preferred_supplier_id  uuid references public.suppliers (id) on delete restrict,
  remarks                text,
  unique (indent_id, line_no)
);

-- -----------------------------------------------------------------------------
-- Purchase orders
-- -----------------------------------------------------------------------------
create table public.purchase_orders (
  id                      uuid primary key default gen_random_uuid(),
  po_number               text not null,
  plant_id                uuid not null references public.plants (id) on delete restrict,
  po_date                 date not null,
  supplier_id             uuid not null references public.suppliers (id) on delete restrict,
  delivery_location       text not null,
  expected_delivery_date  date,
  payment_terms           text,
  gst_mode                text not null check (gst_mode in ('intra', 'inter')),
  freight_charges         numeric(14, 2) not null default 0 check (freight_charges >= 0),
  other_charges           numeric(14, 2) not null default 0 check (other_charges >= 0),
  taxable_total           numeric(16, 2) not null default 0,
  gst_total               numeric(16, 2) not null default 0,
  grand_total             numeric(16, 2) not null default 0,
  remarks                 text,
  status                  text not null default 'draft' check (status in ('draft', 'pending_approval', 'approved', 'partially_received', 'fully_received', 'closed', 'cancelled')),
  revision_no             integer not null default 0,
  submitted_at            timestamptz,
  approved_by             uuid references public.profiles (id) on delete set null,
  approved_at             timestamptz,
  decision_remarks        text,
  closed_reason           text,
  client_request_id       uuid,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  created_by              uuid references public.profiles (id) on delete set null,
  created_by_name         text
);
create unique index purchase_orders_number_key on public.purchase_orders (po_number);
create unique index purchase_orders_request_key on public.purchase_orders (client_request_id) where client_request_id is not null;
create index purchase_orders_supplier_idx on public.purchase_orders (supplier_id, status);

create table public.purchase_order_items (
  id                  uuid primary key default gen_random_uuid(),
  po_id               uuid not null references public.purchase_orders (id) on delete cascade,
  line_no             integer not null,
  indent_item_id      uuid references public.purchase_indent_items (id) on delete restrict,
  material_id         uuid not null references public.materials (id) on delete restrict,
  description         text,
  gsm                 numeric(8, 2),
  bf                  numeric(6, 2),
  reel_width_mm       numeric(10, 2),
  quantity            numeric(14, 3) not null check (quantity > 0),
  unit_id             uuid not null references public.units (id) on delete restrict,
  rate                numeric(14, 4) not null check (rate >= 0),
  gst_pct             numeric(5, 2) not null default 18 check (gst_pct between 0 and 40),
  discount_pct        numeric(5, 2) not null default 0 check (discount_pct between 0 and 100),
  taxable_amount      numeric(16, 2) not null,
  gst_amount          numeric(16, 2) not null,
  total_amount        numeric(16, 2) not null,
  excess_allowed_qty  numeric(14, 3) not null default 0 check (excess_allowed_qty >= 0),
  excess_reason       text,
  remarks             text,
  unique (po_id, line_no)
);
create index purchase_order_items_indent_idx on public.purchase_order_items (indent_item_id) where indent_item_id is not null;

create table public.purchase_order_revisions (
  id               uuid primary key default gen_random_uuid(),
  po_id            uuid not null references public.purchase_orders (id) on delete cascade,
  revision_no      integer not null,
  snapshot         jsonb not null,
  reason           text,
  changed_by       uuid references public.profiles (id) on delete set null,
  changed_by_name  text,
  changed_at       timestamptz not null default now(),
  unique (po_id, revision_no)
);

-- -----------------------------------------------------------------------------
-- Goods receipts
-- -----------------------------------------------------------------------------
create table public.goods_receipts (
  id                  uuid primary key default gen_random_uuid(),
  grn_number          text not null,
  plant_id            uuid not null references public.plants (id) on delete restrict,
  grn_date            date not null,
  supplier_id         uuid not null references public.suppliers (id) on delete restrict,
  po_id               uuid not null references public.purchase_orders (id) on delete restrict,
  invoice_number      text,
  invoice_date        date,
  vehicle_number      text,
  received_by         uuid references public.profiles (id) on delete set null,
  received_by_name    text,
  status              text not null default 'draft' check (status in ('draft', 'received', 'accepted', 'partially_accepted', 'rejected', 'cancelled')),
  received_at         timestamptz,
  inspected_by        uuid references public.profiles (id) on delete set null,
  inspected_by_name   text,
  inspected_at        timestamptz,
  inspection_remarks  text,
  stock_updated_at    timestamptz,
  cancel_reason       text,
  remarks             text,
  client_request_id   uuid,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,
  created_by_name     text
);
create unique index goods_receipts_number_key on public.goods_receipts (grn_number);
create unique index goods_receipts_request_key on public.goods_receipts (client_request_id) where client_request_id is not null;
-- the same supplier invoice cannot be received twice
create unique index goods_receipts_invoice_key on public.goods_receipts (supplier_id, upper(invoice_number)) where status <> 'cancelled' and invoice_number is not null;
create index goods_receipts_po_idx on public.goods_receipts (po_id);

create table public.grn_items (
  id                   uuid primary key default gen_random_uuid(),
  grn_id               uuid not null references public.goods_receipts (id) on delete cascade,
  line_no              integer not null,
  po_item_id           uuid not null references public.purchase_order_items (id) on delete restrict,
  material_id          uuid not null references public.materials (id) on delete restrict,
  received_qty         numeric(14, 3) not null check (received_qty > 0),
  accepted_qty         numeric(14, 3) check (accepted_qty is null or accepted_qty >= 0),
  rejected_qty         numeric(14, 3) check (rejected_qty is null or rejected_qty >= 0),
  unit_id              uuid not null references public.units (id) on delete restrict,
  batch_number         text,
  rate                 numeric(14, 4) not null,      -- effective rate after discount, before GST
  storage_location_id  uuid references public.rm_storage_locations (id) on delete restrict,
  rejection_reason     text,
  remarks              text,
  unique (grn_id, line_no)
);

create table public.grn_reels (
  id                    uuid primary key default gen_random_uuid(),
  grn_id                uuid not null references public.goods_receipts (id) on delete cascade,
  grn_item_id           uuid not null references public.grn_items (id) on delete cascade,
  reel_no               integer not null,                -- order of entry on the line
  reel_code             text,                          -- Reel ID, given when the GRN is received
  supplier_reel_number  text,
  paper_layer           text check (paper_layer is null or paper_layer in ('liner', 'fluting', 'any')),
  gsm                   numeric(8, 2) not null check (gsm > 0),
  bf                    numeric(6, 2),
  reel_width_mm         numeric(10, 2) not null check (reel_width_mm > 0),
  gross_weight          numeric(14, 3) not null check (gross_weight > 0),
  core_weight           numeric(14, 3) not null default 0 check (core_weight >= 0),
  net_weight            numeric(14, 3) generated always as (gross_weight - core_weight) stored,
  rate                  numeric(14, 4) not null,
  storage_location_id   uuid references public.rm_storage_locations (id) on delete restrict,
  quality_status        text not null default 'pending' check (quality_status in ('pending', 'accepted', 'rejected', 'on_hold')),
  rejection_reason      text,
  lot_id                uuid references public.material_lots (id) on delete restrict,
  check (gross_weight > core_weight)
);
create unique index grn_reels_code_key on public.grn_reels (reel_code) where reel_code is not null;
create index grn_reels_item_idx on public.grn_reels (grn_item_id);
alter table public.material_lots add constraint material_lots_grn_fkey foreign key (grn_id) references public.goods_receipts (id) on delete restrict;
alter table public.material_transactions add constraint material_transactions_grn_fkey foreign key (grn_id) references public.goods_receipts (id) on delete restrict;

-- -----------------------------------------------------------------------------
-- Quantities derived from documents
-- -----------------------------------------------------------------------------
create or replace function app_private.indent_item_ordered(p_item uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(pi.quantity), 0) from public.purchase_order_items pi join public.purchase_orders po on po.id = pi.po_id
   where pi.indent_item_id = p_item and po.status <> 'cancelled';
$$;
-- accepted into stock (inspected GRNs; held reels count as received)
create or replace function app_private.po_item_accepted(p_item uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(gi.accepted_qty), 0) from public.grn_items gi join public.goods_receipts g on g.id = gi.grn_id
   where gi.po_item_id = p_item and g.status in ('accepted', 'partially_accepted', 'rejected');
$$;
-- received and waiting for inspection
create or replace function app_private.po_item_awaiting(p_item uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(gi.received_qty), 0) from public.grn_items gi join public.goods_receipts g on g.id = gi.grn_id
   where gi.po_item_id = p_item and g.status = 'received';
$$;

create or replace function app_private.refresh_indent(p_indent uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare st text;
begin
  select status into st from public.purchase_indents where id = p_indent;
  if st = 'approved' and not exists (select 1 from public.purchase_indent_items it where it.indent_id = p_indent and app_private.indent_item_ordered(it.id) < it.quantity) then
    update public.purchase_indents set status = 'converted', updated_at = now() where id = p_indent;
  elsif st = 'converted' and exists (select 1 from public.purchase_indent_items it where it.indent_id = p_indent and app_private.indent_item_ordered(it.id) < it.quantity) then
    update public.purchase_indents set status = 'approved', updated_at = now() where id = p_indent;
  end if;
end;
$$;

create or replace function app_private.refresh_po_status(p_po uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare st text; all_in boolean; any_in boolean;
begin
  select status into st from public.purchase_orders where id = p_po;
  if st not in ('approved', 'partially_received', 'fully_received') then return; end if;
  select bool_and(app_private.po_item_accepted(i.id) >= i.quantity), bool_or(app_private.po_item_accepted(i.id) > 0) into all_in, any_in
    from public.purchase_order_items i where i.po_id = p_po;
  update public.purchase_orders set status = case when all_in then 'fully_received' when any_in then 'partially_received' else 'approved' end, updated_at = now()
   where id = p_po;
end;
$$;

create or replace function app_private.company_state()
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select value #>> '{}' from public.application_settings where key = 'company.state' and plant_id is null limit 1), 'Rajasthan');
$$;

create or replace function public.purchase_settings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('company_state', app_private.company_state(),
    'over_receipt_tolerance_pct', app_private.setting_num('purchase.over_receipt_tolerance_pct', 0),
    'reel_width_tolerance_mm', app_private.setting_num('inventory.reel_width_tolerance_mm', 150),
    'slow_moving_days', app_private.setting_num('inventory.slow_moving_days', 90))
  where public.current_role_code() is not null;
$$;

-- -----------------------------------------------------------------------------
-- Supplier commands
-- -----------------------------------------------------------------------------
create or replace function public.save_supplier(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_id;
  v_code text;
  v_gstin text := nullif(upper(regexp_replace(coalesce(p->>'gstin', ''), '\s', '', 'g')), '');
  v_pan text := nullif(upper(regexp_replace(coalesce(p->>'pan', ''), '\s', '', 'g')), '');
begin
  perform app_private.require_permission('purchase.manage');
  if nullif(trim(p->>'supplier_name'), '') is null then raise exception 'Enter the supplier name.'; end if;
  if v_gstin is not null and v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then raise exception 'GSTIN % is not valid (15 characters, e.g. 08AAACA1234A1Z5).', v_gstin; end if;
  if v_pan is not null and v_pan !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' then raise exception 'PAN % is not valid (e.g. AAACA1234A).', v_pan; end if;
  if v_gstin is not null and v_pan is not null and substring(v_gstin from 3 for 10) <> v_pan then raise exception 'PAN does not match the GSTIN.'; end if;
  if v_id is null then
    perform pg_advisory_xact_lock(hashtext('apipl.supplier_code'));
    select 'SUP-' || lpad((coalesce(max(substring(supplier_code from 5)::int), 0) + 1)::text, 4, '0') into v_code
      from public.suppliers where supplier_code ~ '^SUP-[0-9]+$';
    insert into public.suppliers (plant_id, supplier_code, supplier_name, contact_person, mobile, email, address, gstin, pan, state, city, payment_terms,
        credit_days, supplier_category, is_active, remarks)
    values (app_private.my_plant(), v_code, trim(p->>'supplier_name'), nullif(trim(p->>'contact_person'), ''), nullif(regexp_replace(coalesce(p->>'mobile', ''), '\D', '', 'g'), ''),
        nullif(lower(trim(p->>'email')), ''), nullif(trim(p->>'address'), ''), v_gstin, coalesce(v_pan, substring(v_gstin from 3 for 10)), nullif(trim(p->>'state'), ''),
        nullif(trim(p->>'city'), ''), nullif(trim(p->>'payment_terms'), ''), nullif(p->>'credit_days', '')::int, nullif(trim(p->>'supplier_category'), ''),
        coalesce((p->>'is_active')::boolean, true), nullif(trim(p->>'remarks'), ''))
    returning id into v_id;
  else
    update public.suppliers set supplier_name = trim(p->>'supplier_name'), contact_person = nullif(trim(p->>'contact_person'), ''),
           mobile = nullif(regexp_replace(coalesce(p->>'mobile', ''), '\D', '', 'g'), ''), email = nullif(lower(trim(p->>'email')), ''),
           address = nullif(trim(p->>'address'), ''), gstin = v_gstin, pan = coalesce(v_pan, substring(v_gstin from 3 for 10)), state = nullif(trim(p->>'state'), ''),
           city = nullif(trim(p->>'city'), ''), payment_terms = nullif(trim(p->>'payment_terms'), ''), credit_days = nullif(p->>'credit_days', '')::int,
           supplier_category = nullif(trim(p->>'supplier_category'), ''), is_active = coalesce((p->>'is_active')::boolean, is_active), remarks = nullif(trim(p->>'remarks'), '')
     where id = v_id and public.can_access_plant(plant_id);
    if not found then raise exception 'Supplier not found.'; end if;
  end if;
  return v_id;
exception
  when unique_violation then raise exception 'A supplier with GSTIN % already exists.', v_gstin;
  when check_violation then raise exception 'Check the mobile number (10 digits) and email address.';
end;
$$;

create or replace function public.record_supplier_payment(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  s public.suppliers%rowtype;
  v_id uuid;
begin
  perform app_private.require_permission('purchase.manage');
  if req is not null then
    select id into v_id from public.supplier_payments where client_request_id = req;
    if found then return v_id; end if;
  end if;
  select * into s from public.suppliers where id = nullif(p->>'supplier_id', '')::uuid;
  if not found or not public.can_access_plant(s.plant_id) then raise exception 'Supplier not found.'; end if;
  if nullif(p->>'amount', '')::numeric is null or (p->>'amount')::numeric <= 0 then raise exception 'Enter the amount paid.'; end if;
  insert into public.supplier_payments (payment_number, plant_id, supplier_id, payment_date, amount, mode, reference, remarks, client_request_id, created_by, created_by_name)
  values (app_private.next_document_number('PAY'), s.plant_id, s.id, coalesce(nullif(p->>'payment_date', '')::date, app_private.ist_today()), (p->>'amount')::numeric,
          coalesce(nullif(p->>'mode', ''), 'bank_transfer'), nullif(trim(p->>'reference'), ''), nullif(trim(p->>'remarks'), ''), req, auth.uid(), app_private.current_username())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.cancel_supplier_payment(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('purchase.approve');
  update public.supplier_payments set status = 'cancelled', cancel_reason = app_private.require_reason(p_reason, 'cancel a payment')
   where id = p_id and status = 'recorded' and public.can_access_plant(plant_id);
  if not found then raise exception 'Payment not found or already cancelled.'; end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Indent commands
-- p = {indent_date, required_date, priority, reason, production_job_id, client_request_id}
-- items = [{material_id | category_id + description, gsm, bf, reel_width_mm, quantity, unit_id, preferred_supplier_id, remarks}]
-- -----------------------------------------------------------------------------
create or replace function public.save_indent(p_id uuid, p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  v_id uuid := p_id;
  ind public.purchase_indents%rowtype;
  it jsonb;
  m public.materials%rowtype;
  v_cat uuid;
  n int := 0;
begin
  perform app_private.require_permission('indent.create');
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one material line.'; end if;
  if v_id is null then
    if req is not null then
      select id into v_id from public.purchase_indents where client_request_id = req;
      if found then return v_id; end if;
    end if;
    insert into public.purchase_indents (indent_number, plant_id, indent_date, requested_by, requested_by_name, required_date, priority, reason, production_job_id, client_request_id)
    values (app_private.next_document_number('IND'), app_private.my_plant(), coalesce(nullif(p->>'indent_date', '')::date, app_private.ist_today()), auth.uid(),
            app_private.current_username(), nullif(p->>'required_date', '')::date, coalesce(nullif(p->>'priority', ''), 'normal'), nullif(trim(p->>'reason'), ''),
            nullif(p->>'production_job_id', '')::uuid, req)
    returning id into v_id;
  else
    select * into ind from public.purchase_indents where id = v_id for update;
    if not found or not public.can_access_plant(ind.plant_id) then raise exception 'Indent not found.'; end if;
    if ind.status not in ('draft', 'rejected') then raise exception 'Indent % is % and cannot be edited.', ind.indent_number, ind.status; end if;
    if ind.requested_by is distinct from auth.uid() and not public.has_permission('purchase.manage') then raise exception 'Only the requester or purchase can edit this indent.'; end if;
    update public.purchase_indents set indent_date = coalesce(nullif(p->>'indent_date', '')::date, indent_date), required_date = nullif(p->>'required_date', '')::date,
           priority = coalesce(nullif(p->>'priority', ''), priority), reason = nullif(trim(p->>'reason'), ''), production_job_id = nullif(p->>'production_job_id', '')::uuid,
           status = 'draft', updated_at = now()
     where id = v_id;
    delete from public.purchase_indent_items where indent_id = v_id;
  end if;
  if nullif(p->>'required_date', '')::date < coalesce(nullif(p->>'indent_date', '')::date, app_private.ist_today()) then raise exception 'The required date cannot be before the indent date.'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    n := n + 1;
    m := null;
    if nullif(it->>'material_id', '') is not null then
      select * into m from public.materials where id = (it->>'material_id')::uuid;
      if not found then raise exception 'Line %: material not found.', n; end if;
    end if;
    v_cat := coalesce(m.category_id, nullif(it->>'category_id', '')::uuid);
    if v_cat is null then raise exception 'Line %: select the material or its category.', n; end if;
    if coalesce(nullif(it->>'quantity', '')::numeric, 0) <= 0 then raise exception 'Line %: enter the quantity.', n; end if;
    insert into public.purchase_indent_items (indent_id, line_no, material_id, category_id, description, gsm, bf, reel_width_mm, quantity, unit_id, preferred_supplier_id, remarks)
    values (v_id, n, m.id, v_cat, coalesce(nullif(trim(it->>'description'), ''), m.material_name, 'Material'),
            coalesce(nullif(it->>'gsm', '')::numeric, m.gsm), coalesce(nullif(it->>'bf', '')::numeric, m.bf), nullif(it->>'reel_width_mm', '')::numeric,
            (it->>'quantity')::numeric,
            coalesce(nullif(it->>'unit_id', '')::uuid, m.unit_id, (select default_unit_id from public.material_categories where id = v_cat), (select id from public.units where code = 'KG')),
            nullif(it->>'preferred_supplier_id', '')::uuid, nullif(trim(it->>'remarks'), ''));
  end loop;
  return v_id;
end;
$$;

create or replace function public.indent_action(p_id uuid, p_action text, p_remarks text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare ind public.purchase_indents%rowtype;
begin
  select * into ind from public.purchase_indents where id = p_id for update;
  if not found or not public.can_access_plant(ind.plant_id) then raise exception 'Indent not found.'; end if;
  case p_action
    when 'submit' then
      perform app_private.require_permission('indent.create');
      if ind.status not in ('draft', 'rejected') then raise exception 'Indent % is already %.', ind.indent_number, ind.status; end if;
      update public.purchase_indents set status = 'submitted', submitted_at = now(), updated_at = now() where id = ind.id;
      perform app_private.notify(ind.plant_id, 'indent_submitted', 'info', format('Indent %s to approve', ind.indent_number),
        format('Requested by %s%s', ind.requested_by_name, coalesce(' · needed by ' || to_char(ind.required_date, 'DD-Mon'), '')), '/purchase/indents/' || ind.id, 'purchase.approve', 'purchase_indent', ind.id);
    when 'approve', 'reject' then
      perform app_private.require_permission('purchase.approve');
      if ind.status <> 'submitted' then raise exception 'Only submitted indents can be approved or rejected (this one is %).', ind.status; end if;
      if p_action = 'reject' then perform app_private.require_reason(p_remarks, 'reject an indent'); end if;
      update public.purchase_indents set status = case when p_action = 'approve' then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(),
             decision_remarks = nullif(trim(p_remarks), ''), updated_at = now() where id = ind.id;
      perform app_private.notify(ind.plant_id, 'indent_decided', 'info', format('Indent %s %s', ind.indent_number, case when p_action = 'approve' then 'approved' else 'rejected' end),
        coalesce(p_remarks, ''), '/purchase/indents/' || ind.id, 'purchase.manage', 'purchase_indent', ind.id);
    when 'cancel' then
      if ind.requested_by is distinct from auth.uid() then perform app_private.require_permission('purchase.manage'); else perform app_private.require_permission('indent.create'); end if;
      if ind.status not in ('draft', 'submitted', 'approved', 'rejected') then raise exception 'Indent % is % and cannot be cancelled.', ind.indent_number, ind.status; end if;
      if exists (select 1 from public.purchase_indent_items it where it.indent_id = ind.id and app_private.indent_item_ordered(it.id) > 0) then
        raise exception 'Purchase orders exist for this indent. Close it instead.';
      end if;
      update public.purchase_indents set status = 'cancelled', decision_remarks = app_private.require_reason(p_remarks, 'cancel an indent'), updated_at = now() where id = ind.id;
    when 'close' then
      perform app_private.require_permission('purchase.manage');
      if ind.status not in ('approved', 'converted') then raise exception 'Only approved or converted indents can be closed.'; end if;
      update public.purchase_indents set status = 'closed', decision_remarks = coalesce(nullif(trim(p_remarks), ''), decision_remarks), updated_at = now() where id = ind.id;
    else raise exception 'Unknown action %.', p_action;
  end case;
end;
$$;

-- -----------------------------------------------------------------------------
-- Purchase order commands
-- p = {supplier_id, po_date, delivery_location, expected_delivery_date, payment_terms, freight_charges, other_charges, remarks, client_request_id}
-- items = [{id (existing line), indent_item_id, material_id, description, gsm, bf, reel_width_mm, quantity, unit_id, rate, gst_pct, discount_pct, remarks}]
-- -----------------------------------------------------------------------------
create or replace function app_private.po_snapshot(p_po uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(po) || jsonb_build_object('items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.line_no), '[]'::jsonb) from public.purchase_order_items i where i.po_id = po.id))
    from public.purchase_orders po where po.id = p_po;
$$;

create or replace function public.save_purchase_order(p_id uuid, p jsonb, p_items jsonb, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  v_id uuid := p_id;
  po public.purchase_orders%rowtype;
  s public.suppliers%rowtype;
  it jsonb;
  m public.materials%rowtype;
  ii public.purchase_indent_items%rowtype;
  ind_status text;
  v_line uuid;
  v_qty numeric; v_rate numeric; v_gst numeric; v_disc numeric; v_tax numeric;
  received numeric;
  n int;
  is_revision boolean := false;
  keep uuid[] := '{}';
  touched_indents uuid[] := '{}';
begin
  perform app_private.require_permission('purchase.manage');
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one item.'; end if;
  select * into s from public.suppliers where id = nullif(p->>'supplier_id', '')::uuid;
  if not found or not public.can_access_plant(s.plant_id) then raise exception 'Select the supplier.'; end if;
  if not s.is_active then raise exception 'Supplier % is inactive.', s.supplier_name; end if;

  if v_id is null then
    if req is not null then
      select id into v_id from public.purchase_orders where client_request_id = req;
      if found then return v_id; end if;
    end if;
    insert into public.purchase_orders (po_number, plant_id, po_date, supplier_id, delivery_location, expected_delivery_date, payment_terms, gst_mode,
        freight_charges, other_charges, remarks, client_request_id, created_by, created_by_name)
    values (app_private.next_document_number('PO'), s.plant_id, coalesce(nullif(p->>'po_date', '')::date, app_private.ist_today()), s.id,
        coalesce(nullif(trim(p->>'delivery_location'), ''), 'Factory — main store'), nullif(p->>'expected_delivery_date', '')::date,
        coalesce(nullif(trim(p->>'payment_terms'), ''), s.payment_terms), case when lower(coalesce(s.state, app_private.company_state())) = lower(app_private.company_state()) then 'intra' else 'inter' end,
        coalesce(nullif(p->>'freight_charges', '')::numeric, 0), coalesce(nullif(p->>'other_charges', '')::numeric, 0), nullif(trim(p->>'remarks'), ''), req,
        auth.uid(), app_private.current_username())
    returning * into po;
    v_id := po.id;
  else
    select * into po from public.purchase_orders where id = v_id for update;
    if not found or not public.can_access_plant(po.plant_id) then raise exception 'Purchase order not found.'; end if;
    if po.status in ('closed', 'cancelled', 'fully_received') then raise exception 'PO % is % and cannot be changed.', po.po_number, replace(po.status, '_', ' '); end if;
    if po.status in ('approved', 'partially_received') then
      is_revision := true;
      perform app_private.require_reason(p_reason, 'revise an approved purchase order');
      if po.supplier_id <> s.id and exists (select 1 from public.goods_receipts g where g.po_id = po.id and g.status <> 'cancelled') then
        raise exception 'Goods have been received on this PO — the supplier cannot change.';
      end if;
      insert into public.purchase_order_revisions (po_id, revision_no, snapshot, reason, changed_by, changed_by_name)
      values (po.id, po.revision_no, app_private.po_snapshot(po.id), trim(p_reason), auth.uid(), app_private.current_username());
    end if;
    update public.purchase_orders set supplier_id = s.id, po_date = coalesce(nullif(p->>'po_date', '')::date, po_date),
           delivery_location = coalesce(nullif(trim(p->>'delivery_location'), ''), delivery_location), expected_delivery_date = nullif(p->>'expected_delivery_date', '')::date,
           payment_terms = nullif(trim(p->>'payment_terms'), ''),
           gst_mode = case when lower(coalesce(s.state, app_private.company_state())) = lower(app_private.company_state()) then 'intra' else 'inter' end,
           freight_charges = coalesce(nullif(p->>'freight_charges', '')::numeric, 0), other_charges = coalesce(nullif(p->>'other_charges', '')::numeric, 0),
           remarks = nullif(trim(p->>'remarks'), ''),
           status = case when is_revision then 'pending_approval' else status end,
           revision_no = revision_no + case when is_revision then 1 else 0 end,
           approved_by = case when is_revision then null else approved_by end, approved_at = case when is_revision then null else approved_at end,
           updated_at = now()
     where id = po.id;
  end if;

  select coalesce(max(line_no), 0) into n from public.purchase_order_items where po_id = v_id;
  for it in select * from jsonb_array_elements(p_items) loop
    select * into m from public.materials where id = nullif(it->>'material_id', '')::uuid;
    if not found then raise exception 'Select the material on every line.'; end if;
    v_qty := nullif(it->>'quantity', '')::numeric; v_rate := nullif(it->>'rate', '')::numeric;
    v_gst := coalesce(nullif(it->>'gst_pct', '')::numeric, 18); v_disc := coalesce(nullif(it->>'discount_pct', '')::numeric, 0);
    if v_qty is null or v_qty <= 0 then raise exception '%: enter the quantity.', m.material_code; end if;
    if v_rate is null or v_rate < 0 then raise exception '%: enter the rate.', m.material_code; end if;
    v_tax := round(v_qty * v_rate * (1 - v_disc / 100), 2);
    if nullif(it->>'indent_item_id', '') is not null then
      select * into ii from public.purchase_indent_items where id = (it->>'indent_item_id')::uuid;
      select status into ind_status from public.purchase_indents where id = ii.indent_id;
      if ind_status not in ('approved', 'converted') then raise exception 'Indent line for % is not approved.', ii.description; end if;
      touched_indents := touched_indents || ii.indent_id;
    elsif not public.has_permission('purchase.direct_po') then
      raise exception 'Lines without an approved indent need permission for direct purchase orders.';
    end if;
    v_line := nullif(it->>'id', '')::uuid;
    if v_line is not null and exists (select 1 from public.purchase_order_items where id = v_line and po_id = v_id) then
      received := app_private.po_item_accepted(v_line) + app_private.po_item_awaiting(v_line);
      if v_qty < received then raise exception '%: % has already been received; the quantity cannot be lower.', m.material_code, app_private.fmt_qty(received); end if;
      if received > 0 and (select material_id from public.purchase_order_items where id = v_line) <> m.id then
        raise exception '%: goods were received on this line — the material cannot change.', m.material_code;
      end if;
      update public.purchase_order_items set indent_item_id = nullif(it->>'indent_item_id', '')::uuid, material_id = m.id, description = coalesce(nullif(trim(it->>'description'), ''), m.material_name),
             gsm = coalesce(nullif(it->>'gsm', '')::numeric, m.gsm), bf = coalesce(nullif(it->>'bf', '')::numeric, m.bf), reel_width_mm = nullif(it->>'reel_width_mm', '')::numeric,
             quantity = v_qty, unit_id = coalesce(nullif(it->>'unit_id', '')::uuid, m.unit_id), rate = v_rate, gst_pct = v_gst, discount_pct = v_disc,
             taxable_amount = v_tax, gst_amount = round(v_tax * v_gst / 100, 2), total_amount = v_tax + round(v_tax * v_gst / 100, 2), remarks = nullif(trim(it->>'remarks'), '')
       where id = v_line;
    else
      n := n + 1;
      insert into public.purchase_order_items (po_id, line_no, indent_item_id, material_id, description, gsm, bf, reel_width_mm, quantity, unit_id, rate, gst_pct, discount_pct,
          taxable_amount, gst_amount, total_amount, remarks)
      values (v_id, n, nullif(it->>'indent_item_id', '')::uuid, m.id, coalesce(nullif(trim(it->>'description'), ''), m.material_name),
          coalesce(nullif(it->>'gsm', '')::numeric, m.gsm), coalesce(nullif(it->>'bf', '')::numeric, m.bf), nullif(it->>'reel_width_mm', '')::numeric,
          v_qty, coalesce(nullif(it->>'unit_id', '')::uuid, m.unit_id), v_rate, v_gst, v_disc, v_tax, round(v_tax * v_gst / 100, 2), v_tax + round(v_tax * v_gst / 100, 2),
          nullif(trim(it->>'remarks'), ''))
      returning id into v_line;
    end if;
    keep := keep || v_line;
  end loop;
  -- lines left out are removed (only if nothing was received on them)
  if exists (select 1 from public.purchase_order_items i where i.po_id = v_id and not (i.id = any (keep))
               and app_private.po_item_accepted(i.id) + app_private.po_item_awaiting(i.id) > 0) then
    raise exception 'A line with received goods cannot be removed.';
  end if;
  delete from public.purchase_order_items i where i.po_id = v_id and not (i.id = any (keep));
  -- indent lines may not be over-ordered without approval rights
  if exists (select 1 from public.purchase_indent_items ix where ix.indent_id = any (touched_indents) and app_private.indent_item_ordered(ix.id) > ix.quantity)
     and not public.has_permission('purchase.approve') then
    raise exception 'The ordered quantity is more than the indent requested. An approver must place this order.';
  end if;
  update public.purchase_orders o set
    taxable_total = coalesce((select sum(x.taxable_amount) from public.purchase_order_items x where x.po_id = v_id), 0),
    gst_total = coalesce((select sum(x.gst_amount) from public.purchase_order_items x where x.po_id = v_id), 0),
    grand_total = coalesce((select sum(x.total_amount) from public.purchase_order_items x where x.po_id = v_id), 0) + o.freight_charges + o.other_charges
   where o.id = v_id;
  perform app_private.refresh_indent(x) from unnest(touched_indents) x;
  return v_id;
end;
$$;

create or replace function public.po_action(p_id uuid, p_action text, p_remarks text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare po public.purchase_orders%rowtype; x uuid;
begin
  select * into po from public.purchase_orders where id = p_id for update;
  if not found or not public.can_access_plant(po.plant_id) then raise exception 'Purchase order not found.'; end if;
  case p_action
    when 'submit' then
      perform app_private.require_permission('purchase.manage');
      if po.status <> 'draft' then raise exception 'PO % is already %.', po.po_number, replace(po.status, '_', ' '); end if;
      update public.purchase_orders set status = 'pending_approval', submitted_at = now(), updated_at = now() where id = po.id;
      perform app_private.notify(po.plant_id, 'po_submitted', 'info', format('Purchase order %s to approve', po.po_number),
        format('₹%s', trim(to_char(po.grand_total, 'FM99,99,99,990.00'))), '/purchase/orders/' || po.id, 'purchase.approve', 'purchase_order', po.id);
    when 'approve' then
      perform app_private.require_permission('purchase.approve');
      if po.status <> 'pending_approval' then raise exception 'Only POs pending approval can be approved (this one is %).', replace(po.status, '_', ' '); end if;
      update public.purchase_orders set status = 'approved', approved_by = auth.uid(), approved_at = now(), decision_remarks = nullif(trim(p_remarks), ''), updated_at = now() where id = po.id;
      perform app_private.refresh_po_status(po.id);
      for x in select distinct ii.indent_id from public.purchase_order_items pi join public.purchase_indent_items ii on ii.id = pi.indent_item_id where pi.po_id = po.id loop
        perform app_private.refresh_indent(x);
      end loop;
    when 'reject' then
      perform app_private.require_permission('purchase.approve');
      if po.status <> 'pending_approval' then raise exception 'Only POs pending approval can be sent back.'; end if;
      update public.purchase_orders set status = 'draft', decision_remarks = app_private.require_reason(p_remarks, 'send a PO back'), updated_at = now() where id = po.id;
    when 'cancel' then
      perform app_private.require_permission('purchase.manage');
      if po.status in ('closed', 'cancelled', 'fully_received') then raise exception 'PO % is already %.', po.po_number, replace(po.status, '_', ' '); end if;
      if po.status not in ('draft', 'pending_approval') then perform app_private.require_permission('purchase.approve'); end if;
      if exists (select 1 from public.goods_receipts g where g.po_id = po.id and g.status <> 'cancelled') then
        raise exception 'Goods have been received on PO %. Close it instead of cancelling.', po.po_number;
      end if;
      update public.purchase_orders set status = 'cancelled', closed_reason = app_private.require_reason(p_remarks, 'cancel a PO'), updated_at = now() where id = po.id;
      for x in select distinct ii.indent_id from public.purchase_order_items pi join public.purchase_indent_items ii on ii.id = pi.indent_item_id where pi.po_id = po.id loop
        perform app_private.refresh_indent(x);
      end loop;
    when 'close' then
      perform app_private.require_permission('purchase.approve');
      if po.status not in ('approved', 'partially_received', 'fully_received') then raise exception 'Only approved POs can be closed.'; end if;
      if exists (select 1 from public.goods_receipts g where g.po_id = po.id and g.status in ('draft', 'received')) then
        raise exception 'A GRN on this PO is still open. Finish or cancel it first.';
      end if;
      update public.purchase_orders set status = 'closed', closed_reason = app_private.require_reason(p_remarks, 'close a PO (pending quantity will not be received)'), updated_at = now() where id = po.id;
    else raise exception 'Unknown action %.', p_action;
  end case;
end;
$$;

-- allow more than the PO quantity on one line (approval)
create or replace function public.approve_excess_receipt(p_po_item_id uuid, p_extra_qty numeric, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('purchase.approve');
  if p_extra_qty is null or p_extra_qty <= 0 then raise exception 'Enter the extra quantity allowed.'; end if;
  update public.purchase_order_items i set excess_allowed_qty = i.excess_allowed_qty + p_extra_qty,
         excess_reason = concat_ws(' · ', i.excess_reason, app_private.require_reason(p_reason, 'allow receipt above the PO quantity'))
   where i.id = p_po_item_id and exists (select 1 from public.purchase_orders po where po.id = i.po_id and public.can_access_plant(po.plant_id)
                                         and po.status in ('approved', 'partially_received', 'fully_received'));
  if not found then raise exception 'PO line not found, or the PO is not approved.'; end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- GRN commands
-- p = {po_id, grn_date, invoice_number, invoice_date, vehicle_number, received_by_name, remarks, client_request_id}
-- items = [{po_item_id, received_qty, batch_number, storage_location_id, remarks,
--           reels: [{supplier_reel_number, paper_layer, gsm, bf, reel_width_mm, gross_weight, core_weight, storage_location_id}]}]
-- -----------------------------------------------------------------------------
create or replace function public.save_grn(p_id uuid, p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  v_id uuid := p_id;
  g public.goods_receipts%rowtype;
  po public.purchase_orders%rowtype;
  it jsonb;
  rl jsonb;
  pi public.purchase_order_items%rowtype;
  m public.materials%rowtype;
  paper boolean;
  item uuid;
  n int := 0;
  v_qty numeric;
  v_rate numeric;
  dup text;
begin
  perform app_private.require_permission('grn.manage');
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one received line.'; end if;
  select * into po from public.purchase_orders where id = nullif(p->>'po_id', '')::uuid;
  if not found or not public.can_access_plant(po.plant_id) then raise exception 'Select the purchase order.'; end if;
  if po.status not in ('approved', 'partially_received') then raise exception 'PO % is % — goods can be received only on approved POs.', po.po_number, replace(po.status, '_', ' '); end if;
  if nullif(trim(p->>'invoice_number'), '') is not null then
    select grn_number into dup from public.goods_receipts
     where supplier_id = po.supplier_id and upper(invoice_number) = upper(trim(p->>'invoice_number')) and status <> 'cancelled' and id is distinct from v_id limit 1;
    if dup is not null then raise exception 'Invoice % from this supplier is already recorded on %.', trim(p->>'invoice_number'), dup; end if;
  end if;
  if v_id is null then
    if req is not null then
      select id into v_id from public.goods_receipts where client_request_id = req;
      if found then return v_id; end if;
    end if;
    insert into public.goods_receipts (grn_number, plant_id, grn_date, supplier_id, po_id, invoice_number, invoice_date, vehicle_number, received_by, received_by_name,
        remarks, client_request_id, created_by, created_by_name)
    values (app_private.next_document_number('GRN'), po.plant_id, coalesce(nullif(p->>'grn_date', '')::date, app_private.ist_today()), po.supplier_id, po.id,
        nullif(trim(p->>'invoice_number'), ''), nullif(p->>'invoice_date', '')::date, nullif(upper(trim(p->>'vehicle_number')), ''), auth.uid(),
        coalesce(nullif(trim(p->>'received_by_name'), ''), app_private.current_username()), nullif(trim(p->>'remarks'), ''), req, auth.uid(), app_private.current_username())
    returning id into v_id;
  else
    select * into g from public.goods_receipts where id = v_id for update;
    if not found or not public.can_access_plant(g.plant_id) then raise exception 'GRN not found.'; end if;
    if g.status <> 'draft' then raise exception 'GRN % is % and cannot be edited.', g.grn_number, g.status; end if;
    if g.po_id <> po.id then raise exception 'The purchase order of a GRN cannot change.'; end if;
    update public.goods_receipts set grn_date = coalesce(nullif(p->>'grn_date', '')::date, grn_date), invoice_number = nullif(trim(p->>'invoice_number'), ''),
           invoice_date = nullif(p->>'invoice_date', '')::date, vehicle_number = nullif(upper(trim(p->>'vehicle_number')), ''),
           received_by_name = coalesce(nullif(trim(p->>'received_by_name'), ''), received_by_name), remarks = nullif(trim(p->>'remarks'), ''), updated_at = now()
     where id = v_id;
    delete from public.grn_items where grn_id = v_id;
  end if;
  if nullif(p->>'invoice_date', '')::date > coalesce(nullif(p->>'grn_date', '')::date, app_private.ist_today()) then raise exception 'The invoice date cannot be after the GRN date.'; end if;

  for it in select * from jsonb_array_elements(p_items) loop
    select * into pi from public.purchase_order_items where id = nullif(it->>'po_item_id', '')::uuid and po_id = po.id;
    if not found then raise exception 'Every line must be a line of PO %.', po.po_number; end if;
    select * into m from public.materials where id = pi.material_id;
    paper := exists (select 1 from public.material_categories c where c.id = m.category_id and c.is_paper);
    v_rate := round(pi.rate * (1 - pi.discount_pct / 100), 4);
    if paper then
      if jsonb_typeof(it->'reels') <> 'array' or jsonb_array_length(it->'reels') = 0 then
        raise exception '%: enter every reel separately (gross and core weight).', m.material_code;
      end if;
      v_qty := 0;
      for rl in select * from jsonb_array_elements(it->'reels') loop
        if coalesce(nullif(rl->>'gross_weight', '')::numeric, 0) <= coalesce(nullif(rl->>'core_weight', '')::numeric, 0) then
          raise exception '%: gross weight must be more than core weight on every reel.', m.material_code;
        end if;
        v_qty := v_qty + (rl->>'gross_weight')::numeric - coalesce(nullif(rl->>'core_weight', '')::numeric, 0);
      end loop;
    else
      v_qty := nullif(it->>'received_qty', '')::numeric;
      if v_qty is null or v_qty <= 0 then raise exception '%: enter the received quantity.', m.material_code; end if;
    end if;
    n := n + 1;
    insert into public.grn_items (grn_id, line_no, po_item_id, material_id, received_qty, unit_id, batch_number, rate, storage_location_id, remarks)
    values (v_id, n, pi.id, m.id, v_qty, pi.unit_id, nullif(trim(it->>'batch_number'), ''), v_rate, nullif(it->>'storage_location_id', '')::uuid, nullif(trim(it->>'remarks'), ''))
    returning id into item;
    if paper then
      insert into public.grn_reels (grn_id, grn_item_id, reel_no, supplier_reel_number, paper_layer, gsm, bf, reel_width_mm, gross_weight, core_weight, rate, storage_location_id)
      select v_id, item, e.n::int, nullif(trim(r->>'supplier_reel_number'), ''), nullif(r->>'paper_layer', ''),
             coalesce(nullif(r->>'gsm', '')::numeric, pi.gsm, m.gsm), coalesce(nullif(r->>'bf', '')::numeric, pi.bf, m.bf),
             coalesce(nullif(r->>'reel_width_mm', '')::numeric, pi.reel_width_mm, m.reel_size_mm),
             (r->>'gross_weight')::numeric, coalesce(nullif(r->>'core_weight', '')::numeric, 0), v_rate,
             coalesce(nullif(r->>'storage_location_id', '')::uuid, nullif(it->>'storage_location_id', '')::uuid)
        from jsonb_array_elements(it->'reels') with ordinality as e(r, n);
    end if;
  end loop;
  return v_id;
exception
  when not_null_violation then raise exception 'Enter GSM and reel width for every reel (or on the PO line).';
end;
$$;

-- draft → received: reel IDs are given; quantity checked against the PO
create or replace function public.receive_grn(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.goods_receipts%rowtype;
  po public.purchase_orders%rowtype;
  li record;
  tol numeric := app_private.setting_num('purchase.over_receipt_tolerance_pct', 0);
  r record;
begin
  perform app_private.require_permission('grn.manage');
  select * into g from public.goods_receipts where id = p_id;
  if not found or not public.can_access_plant(g.plant_id) then raise exception 'GRN not found.'; end if;
  select * into po from public.purchase_orders where id = g.po_id for update;      -- serialises receipts on one PO
  select * into g from public.goods_receipts where id = p_id for update;
  if g.status <> 'draft' then raise exception 'GRN % is already %.', g.grn_number, g.status; end if;
  if po.status not in ('approved', 'partially_received') then raise exception 'PO % is % — goods cannot be received.', po.po_number, replace(po.status, '_', ' '); end if;
  if not exists (select 1 from public.grn_items where grn_id = g.id) then raise exception 'Add the received lines first.'; end if;
  for li in select gi.*, pi.quantity as ordered, pi.excess_allowed_qty, m.material_code
              from public.grn_items gi join public.purchase_order_items pi on pi.id = gi.po_item_id join public.materials m on m.id = gi.material_id
             where gi.grn_id = g.id loop
    if app_private.po_item_accepted(li.po_item_id) + app_private.po_item_awaiting(li.po_item_id) + li.received_qty
       > li.ordered * (1 + tol / 100) + li.excess_allowed_qty then
      raise exception '%: receiving % would exceed the PO quantity % (already received %). An approver must allow the extra quantity first.',
        li.material_code, app_private.fmt_qty(li.received_qty), app_private.fmt_qty(li.ordered),
        app_private.fmt_qty(app_private.po_item_accepted(li.po_item_id) + app_private.po_item_awaiting(li.po_item_id))
        using hint = 'OVER_RECEIPT';
    end if;
  end loop;
  for r in select x.id from public.grn_reels x join public.grn_items i on i.id = x.grn_item_id
             where x.grn_id = g.id and x.reel_code is null order by i.line_no, x.reel_no loop
    update public.grn_reels set reel_code = app_private.next_document_number('RL') where id = r.id;
  end loop;
  update public.goods_receipts set status = 'received', received_at = now(), received_by = auth.uid(), updated_at = now() where id = g.id;
  perform app_private.notify(g.plant_id, 'grn_received', 'info', format('GRN %s waiting for quality inspection', g.grn_number),
    format('PO %s', po.po_number), '/purchase/grn/' || g.id, 'grn.manage', 'goods_receipt', g.id);
end;
$$;

-- quality inspection; accepted (and held) material goes into stock in the same transaction
-- p = {remarks, reels: [{id, quality_status, reason}], items: [{id, accepted_qty, rejected_qty, reason}]}
create or replace function public.inspect_grn(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.goods_receipts%rowtype;
  po public.purchase_orders%rowtype;
  s public.suppliers%rowtype;
  gi record;
  rr record;
  x jsonb;
  st text;
  acc numeric; rej numeric;
  lot public.material_lots%rowtype;
  num text;
  any_acc boolean := false;
  any_rej boolean := false;
begin
  perform app_private.require_permission('grn.manage');
  select * into g from public.goods_receipts where id = p_id;
  if not found or not public.can_access_plant(g.plant_id) then raise exception 'GRN not found.'; end if;
  select * into po from public.purchase_orders where id = g.po_id for update;
  select * into g from public.goods_receipts where id = p_id for update;
  if g.status <> 'received' then raise exception 'GRN % is % — inspection is done on received GRNs.', g.grn_number, g.status; end if;
  select * into s from public.suppliers where id = g.supplier_id;
  num := app_private.next_document_number('MAT');
  perform app_private.begin_command();

  for gi in select i.*, m.material_code, m.material_name, exists (select 1 from public.material_categories c where c.id = m.category_id and c.is_paper) as paper
              from public.grn_items i join public.materials m on m.id = i.material_id where i.grn_id = g.id order by i.line_no loop
    if gi.paper then
      for rr in select * from public.grn_reels where grn_item_id = gi.id order by reel_no loop
        x := (select e from jsonb_array_elements(coalesce(p->'reels', '[]'::jsonb)) e where e->>'id' = rr.id::text limit 1);
        st := coalesce(x->>'quality_status', 'pending');
        if st not in ('accepted', 'rejected', 'on_hold') then raise exception 'Give a result (accepted, rejected or on hold) for reel %.', rr.reel_code; end if;
        if st <> 'accepted' and nullif(trim(x->>'reason'), '') is null then raise exception 'Give the reason for reel % (%).', rr.reel_code, replace(st, '_', ' '); end if;
        update public.grn_reels set quality_status = st, rejection_reason = nullif(trim(x->>'reason'), '') where id = rr.id;
        if st in ('accepted', 'on_hold') then
          insert into public.material_lots (plant_id, material_id, lot_number, supplier_name, supplier_id, invoice_number, received_date, received_quantity, rate,
              gsm, bf, reel_size_mm, paper_layer, supplier_reel_number, gross_weight, core_weight, storage_location_id, quality_status, hold_reason,
              grn_id, grn_item_id, grn_reel_id, remarks, created_by, created_by_name)
          values (g.plant_id, gi.material_id, rr.reel_code, s.supplier_name, s.id, g.invoice_number, g.grn_date, rr.net_weight, rr.rate,
              rr.gsm, rr.bf, rr.reel_width_mm, rr.paper_layer, rr.supplier_reel_number, rr.gross_weight, rr.core_weight, coalesce(rr.storage_location_id, gi.storage_location_id),
              case when st = 'on_hold' then 'on_hold' else 'accepted' end, case when st = 'on_hold' then trim(x->>'reason') end,
              g.id, gi.id, rr.id, 'GRN ' || g.grn_number, auth.uid(), app_private.current_username())
          returning * into lot;
          update public.grn_reels set lot_id = lot.id where id = rr.id;
          perform app_private.mt_post(num, lot, 'receipt', 'store', rr.net_weight,
            jsonb_build_object('grn_id', g.id, 'reason', format('GRN %s · PO %s · invoice %s', g.grn_number, po.po_number, coalesce(g.invoice_number, '—'))));
        end if;
      end loop;
      select coalesce(sum(net_weight) filter (where quality_status in ('accepted', 'on_hold')), 0), coalesce(sum(net_weight) filter (where quality_status = 'rejected'), 0)
        into acc, rej from public.grn_reels where grn_item_id = gi.id;
      update public.grn_items set accepted_qty = acc, rejected_qty = rej,
             rejection_reason = (select string_agg(reel_code || ': ' || rejection_reason, '; ') from public.grn_reels where grn_item_id = gi.id and quality_status = 'rejected')
       where id = gi.id;
    else
      x := (select e from jsonb_array_elements(coalesce(p->'items', '[]'::jsonb)) e where e->>'id' = gi.id::text limit 1);
      acc := nullif(x->>'accepted_qty', '')::numeric;
      rej := coalesce(nullif(x->>'rejected_qty', '')::numeric, 0);
      if acc is null then acc := gi.received_qty - rej; end if;
      if acc < 0 or rej < 0 or acc + rej <> gi.received_qty then
        raise exception '%: accepted + rejected must equal the received % .', gi.material_code, app_private.fmt_qty(gi.received_qty);
      end if;
      if rej > 0 and nullif(trim(x->>'reason'), '') is null then raise exception '%: give the reason for the rejected quantity.', gi.material_code; end if;
      update public.grn_items set accepted_qty = acc, rejected_qty = rej, rejection_reason = nullif(trim(x->>'reason'), '') where id = gi.id;
      if acc > 0 then
        insert into public.material_lots (plant_id, material_id, lot_number, supplier_name, supplier_id, invoice_number, received_date, received_quantity, rate,
            batch_number, storage_location_id, grn_id, grn_item_id, remarks, created_by, created_by_name)
        values (g.plant_id, gi.material_id, app_private.next_document_number('LOT'), s.supplier_name, s.id, g.invoice_number, g.grn_date, acc, gi.rate,
            gi.batch_number, gi.storage_location_id, g.id, gi.id, 'GRN ' || g.grn_number || coalesce(' · batch ' || gi.batch_number, ''), auth.uid(), app_private.current_username())
        returning * into lot;
        perform app_private.mt_post(num, lot, 'receipt', 'store', acc,
          jsonb_build_object('grn_id', g.id, 'reason', format('GRN %s · PO %s · invoice %s', g.grn_number, po.po_number, coalesce(g.invoice_number, '—'))));
      end if;
    end if;
    any_acc := any_acc or acc > 0;
    any_rej := any_rej or rej > 0;
  end loop;

  update public.goods_receipts set status = case when any_acc and any_rej then 'partially_accepted' when any_acc then 'accepted' else 'rejected' end,
         inspected_by = auth.uid(), inspected_by_name = app_private.current_username(), inspected_at = now(), inspection_remarks = nullif(trim(p->>'remarks'), ''),
         stock_updated_at = case when any_acc then now() end, updated_at = now()
   where id = g.id;
  perform app_private.refresh_po_status(po.id);
end;
$$;

create or replace function public.cancel_grn(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.goods_receipts%rowtype;
begin
  perform app_private.require_permission('grn.manage');
  select * into g from public.goods_receipts where id = p_id for update;
  if not found or not public.can_access_plant(g.plant_id) then raise exception 'GRN not found.'; end if;
  if g.status not in ('draft', 'received') then raise exception 'GRN % is % — stock has been updated; use a stock adjustment or return instead.', g.grn_number, g.status; end if;
  update public.goods_receipts set status = 'cancelled', cancel_reason = app_private.require_reason(p_reason, 'cancel a GRN'), updated_at = now() where id = g.id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Dashboard figures
-- -----------------------------------------------------------------------------
create or replace function public.inventory_dashboard()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  rates boolean := app_private.can_see_rates() or public.has_permission('purchase.view');
  today date := app_private.ist_today();
  b tstzrange := app_private.period_bounds(app_private.my_plant(), app_private.ist_today(), app_private.ist_today());
  fy date := make_date(case when extract(month from app_private.ist_today()) >= 4 then extract(year from app_private.ist_today())::int else extract(year from app_private.ist_today())::int - 1 end, 4, 1);
begin
  perform app_private.require_any(array['materials.view', 'materials.manage', 'purchase.view', 'analytics.materials']);
  return jsonb_build_object(
    'stock_value', case when rates then (select round(coalesce(sum(t.quantity * l.rate), 0), 2) from public.material_transactions t join public.material_lots l on l.id = t.lot_id
                                          where t.bucket in ('store', 'reserved') and public.can_access_plant(t.plant_id)) end,
    'paper_kg', (select coalesce(sum(t.quantity), 0) from public.material_transactions t join public.materials m on m.id = t.material_id
                  where m.category = 'kraft_paper' and t.bucket in ('store', 'reserved') and public.can_access_plant(t.plant_id)),
    'available_reels', (select count(*) from public.material_lots l join public.materials m on m.id = l.material_id
                         where m.category = 'kraft_paper' and l.quality_status = 'accepted' and public.can_access_plant(l.plant_id)
                           and app_private.bucket_balance(l.id, 'store') > 0),
    'low_stock', (select count(*) from public.materials m where m.is_active and m.reorder_level is not null and public.can_access_plant(m.plant_id)
                   and coalesce((select sum(t.quantity) from public.material_transactions t join public.material_lots l on l.id = t.lot_id
                                  where t.material_id = m.id and t.bucket = 'store' and l.quality_status = 'accepted'), 0) < m.reorder_level),
    'pending_pos', (select count(*) from public.purchase_orders po where po.status in ('pending_approval', 'approved', 'partially_received') and public.can_access_plant(po.plant_id)),
    'pending_grns', (select count(*) from public.goods_receipts g where g.status in ('draft', 'received') and public.can_access_plant(g.plant_id)),
    'issued_today', (select coalesce(sum(t.quantity), 0) from public.material_transactions t where t.txn_type = 'issue' and t.bucket = 'floor' and t.txn_date <@ b and public.can_access_plant(t.plant_id)),
    'consumed_today', (select coalesce(-sum(t.quantity), 0) from public.material_transactions t where t.txn_type = 'consumption' and t.txn_date <@ b and public.can_access_plant(t.plant_id)),
    'wastage_today', (select coalesce(-sum(t.quantity), 0) from public.material_transactions t where t.txn_type = 'wastage' and t.txn_date <@ b and public.can_access_plant(t.plant_id)),
    'wastage_month', (select coalesce(-sum(t.quantity), 0) from public.material_transactions t where t.txn_type = 'wastage' and public.can_access_plant(t.plant_id)
                       and t.txn_date >= (date_trunc('month', today::timestamp) at time zone 'Asia/Kolkata')),
    'top_suppliers', case when rates then (select coalesce(jsonb_agg(x order by x->>'value' desc), '[]'::jsonb) from (
        select jsonb_build_object('supplier_id', s.id, 'name', s.supplier_name, 'value', round(sum(gi.accepted_qty * gi.rate * (1 + pi.gst_pct / 100)), 2)) as x
          from public.grn_items gi join public.goods_receipts g on g.id = gi.grn_id join public.purchase_order_items pi on pi.id = gi.po_item_id
          join public.suppliers s on s.id = g.supplier_id
         where g.status in ('accepted', 'partially_accepted') and g.grn_date >= fy and public.can_access_plant(g.plant_id)
         group by s.id, s.supplier_name order by sum(gi.accepted_qty * gi.rate) desc limit 5) q) end,
    'generated_at', now());
end;
$$;

-- -----------------------------------------------------------------------------
-- Views
-- -----------------------------------------------------------------------------
create or replace function app_private.can_see_rates()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('costing.view') or public.has_permission('materials.manage') or public.has_permission('purchase.view');
$$;
create or replace function app_private.can_view_purchase()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('purchase.view') or public.has_permission('purchase.manage') or public.has_permission('grn.manage') or public.has_permission('purchase.approve');
$$;
create or replace function app_private.can_view_materials()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('materials.view') or public.has_permission('analytics.materials') or public.has_permission('costing.view')
      or public.has_permission('materials.issue') or public.has_permission('materials.confirm') or public.has_permission('grn.manage');
$$;

drop view if exists public.v_material_ledger;
drop view if exists public.v_material_lots;
drop view if exists public.v_materials;

create view public.v_material_lots as
select l.id, l.plant_id, l.material_id, l.lot_number, l.supplier_reel_number, l.supplier_id, coalesce(s.supplier_name, l.supplier_name) as supplier_name,
       l.invoice_number, l.received_date, l.received_quantity, l.gross_weight, l.core_weight,
       case when app_private.can_see_rates() then l.rate end as rate,
       coalesce(l.gsm, m.gsm) as gsm, coalesce(l.bf, m.bf) as bf, coalesce(l.reel_size_mm, m.reel_size_mm) as reel_size_mm,
       coalesce(l.paper_grade, m.paper_grade) as paper_grade, l.paper_layer, l.batch_number, l.storage_location_id, loc.location_code, loc.location_name,
       l.quality_status, l.hold_reason, l.grn_id, g.grn_number, l.remarks, l.created_at, l.created_by_name,
       m.material_code, m.material_name, m.category, m.category_id, c.name as category_name, c.is_paper, m.attributes, u.code as unit_code,
       b.store as store_balance, b.reserved as reserved_balance, b.floor as floor_balance,
       case when l.quality_status = 'accepted' then b.store else 0 end as available,
       b.store + b.reserved as stock_balance, b.store + b.reserved + b.floor as remaining,
       b.issued, b.returned, b.consumed, b.wastage, b.adjusted, b.last_movement_at,
       (app_private.ist_today() - l.received_date) as age_days,
       case when l.quality_status = 'rejected' then 'rejected'
            when l.quality_status = 'on_hold' then 'on_hold'
            when b.store + b.reserved + b.floor <= 0 then 'consumed'
            when b.reserved > 0 then 'reserved'
            when b.store <= 0 and b.floor > 0 then 'issued'
            when b.consumed + b.wastage > 0 or b.store + b.reserved + b.floor < l.received_quantity then 'partially_consumed'
            else 'available' end as status,
       case when app_private.can_see_rates() then round((b.store + b.reserved) * l.rate, 2) end as stock_value
  from public.material_lots l
  join public.materials m on m.id = l.material_id
  join public.material_categories c on c.id = m.category_id
  left join public.units u on u.id = m.unit_id
  left join public.suppliers s on s.id = l.supplier_id
  left join public.rm_storage_locations loc on loc.id = l.storage_location_id
  left join public.goods_receipts g on g.id = l.grn_id
  cross join lateral (
    select coalesce(sum(t.quantity) filter (where t.bucket = 'store'), 0) as store,
           coalesce(sum(t.quantity) filter (where t.bucket = 'reserved'), 0) as reserved,
           coalesce(sum(t.quantity) filter (where t.bucket = 'floor'), 0) as floor,
           coalesce(sum(t.quantity) filter (where t.txn_type = 'issue' and t.bucket = 'floor'), 0) as issued,
           coalesce(sum(t.quantity) filter (where t.txn_type = 'return' and t.bucket = 'store'), 0) as returned,
           coalesce(-sum(t.quantity) filter (where t.txn_type = 'consumption'), 0) as consumed,
           coalesce(-sum(t.quantity) filter (where t.txn_type = 'wastage'), 0) as wastage,
           coalesce(sum(t.quantity) filter (where t.txn_type = 'adjustment'), 0) as adjusted,
           max(t.txn_date) as last_movement_at
      from public.material_transactions t where t.lot_id = l.id) b
 where app_private.can_view_materials() and public.can_access_plant(l.plant_id);

create view public.v_materials as
select m.*, c.name as category_name, c.code as category_code, c.is_paper, c.attribute_keys, u.code as unit_code,
       coalesce(s.store, 0) as store_stock, coalesce(s.reserved, 0) as reserved_stock, coalesce(s.floor, 0) as floor_stock,
       coalesce(s.store, 0) + coalesce(s.reserved, 0) as stock_qty,
       coalesce(s.store, 0) + coalesce(s.reserved, 0) + coalesce(s.floor, 0) as total_stock,
       coalesce(s.available, 0) as available_stock, coalesce(s.lots, 0) as open_lots,
       (m.reorder_level is not null and coalesce(s.available, 0) < m.reorder_level) as below_reorder,
       case when app_private.can_see_rates() then coalesce(s.value, 0) end as stock_value
  from public.materials m
  join public.material_categories c on c.id = m.category_id
  left join public.units u on u.id = m.unit_id
  left join lateral (
    select sum(t.quantity) filter (where t.bucket = 'store') as store, sum(t.quantity) filter (where t.bucket = 'reserved') as reserved,
           sum(t.quantity) filter (where t.bucket = 'floor') as floor,
           sum(t.quantity) filter (where t.bucket = 'store' and l.quality_status = 'accepted') as available,
           round(sum(t.quantity * l.rate) filter (where t.bucket in ('store', 'reserved')), 2) as value,
           count(distinct t.lot_id) filter (where t.bucket in ('store', 'reserved', 'floor')) as lots
      from public.material_transactions t join public.material_lots l on l.id = t.lot_id where t.material_id = m.id) s on true
 where app_private.can_view_materials() and public.can_access_plant(m.plant_id);

create view public.v_material_ledger as
select t.id, t.transaction_number, t.plant_id, t.material_id, t.lot_id, t.txn_type, t.bucket, t.quantity, t.production_job_id, t.machine_id,
       t.layer_position, t.txn_date, t.reason, t.created_at, t.created_by_name, t.stock_after, t.remaining_after,
       t.issue_id, t.issue_item_id, t.return_id, t.reservation_id, t.adjustment_id, t.grn_id,
       l.lot_number, m.material_code, m.material_name, m.category, u.code as unit_code, j.job_number, c.customer_name, mc.machine_code,
       case when app_private.can_see_rates() then l.rate end as rate
  from public.material_transactions t
  join public.material_lots l on l.id = t.lot_id
  join public.materials m on m.id = t.material_id
  left join public.units u on u.id = m.unit_id
  left join public.production_jobs j on j.id = t.production_job_id
  left join public.customers c on c.id = j.customer_id
  left join public.machines mc on mc.id = t.machine_id
 where app_private.can_view_materials() and public.can_access_plant(t.plant_id);

-- one line per movement and reel: in / out of stock (store + reserved), floor change, balance after
create view public.v_inventory_ledger as
select min(t.id) as transaction_id, t.transaction_number, t.plant_id, t.lot_id, l.lot_number, t.material_id, m.material_code, m.material_name, m.category,
       u.code as unit_code, min(t.txn_date) as txn_date, min(t.created_at) as created_at,
       case t.txn_type when 'receipt' then 'Purchase receipt' when 'reservation' then 'Reservation' when 'unreservation' then 'Reservation released'
            when 'issue' then 'Material issue' when 'consumption' then 'Consumption' when 'return' then 'Material return' when 'wastage' then 'Wastage'
            when 'adjustment' then 'Stock adjustment' end as transaction_type,
       t.txn_type,
       coalesce(max(g.grn_number), max(i.issue_number), max(r.return_number), max(a.adjustment_number), max(rs.reservation_number), t.transaction_number) as reference_document,
       greatest(coalesce(sum(t.quantity) filter (where t.bucket in ('store', 'reserved')), 0), 0::numeric)::numeric(14, 3) as qty_in,
       greatest(-coalesce(sum(t.quantity) filter (where t.bucket in ('store', 'reserved')), 0), 0::numeric)::numeric(14, 3) as qty_out,
       coalesce(sum(t.quantity) filter (where t.bucket = 'floor'), 0) as floor_change,
       (array_agg(t.stock_after order by t.id desc))[1] as balance_after,
       (array_agg(t.remaining_after order by t.id desc))[1] as remaining_after,
       max(t.created_by_name) as user_name, max(t.reason) as remarks, max(j.job_number) as job_number,
       max(t.production_job_id::text)::uuid as production_job_id
  from public.material_transactions t
  join public.material_lots l on l.id = t.lot_id
  join public.materials m on m.id = t.material_id
  left join public.units u on u.id = m.unit_id
  left join public.goods_receipts g on g.id = t.grn_id
  left join public.material_issues i on i.id = t.issue_id and t.txn_type = 'issue'
  left join public.material_returns r on r.id = t.return_id
  left join public.stock_adjustments a on a.id = t.adjustment_id
  left join public.material_reservations rs on rs.id = t.reservation_id and t.txn_type in ('reservation', 'unreservation')
  left join public.production_jobs j on j.id = t.production_job_id
 where app_private.can_view_materials() and public.can_access_plant(t.plant_id)
 group by t.transaction_number, t.txn_type, t.plant_id, t.lot_id, l.lot_number, t.material_id, m.material_code, m.material_name, m.category, u.code;

create view public.v_material_reservations as
select r.*, l.lot_number, l.gsm, l.bf, l.reel_size_mm, m.material_code, m.material_name, j.job_number,
       app_private.bucket_balance(r.lot_id, 'reserved', r.id) as open_quantity
  from public.material_reservations r join public.material_lots l on l.id = r.lot_id join public.materials m on m.id = r.material_id
  join public.production_jobs j on j.id = r.production_job_id
 where app_private.can_view_materials() and public.can_access_plant(r.plant_id);

create view public.v_material_issue_items as
select ii.*, i.issue_number, i.issue_date, i.production_job_id, l.lot_number, l.gsm, l.bf, l.reel_size_mm, m.material_code, m.material_name, u.code as unit_code,
       coalesce(x.returned, 0) as returned_qty, coalesce(x.consumed, 0) as consumed_qty, coalesce(x.wastage, 0) as wastage_qty, coalesce(x.damaged, 0) as damaged_qty,
       app_private.bucket_balance(ii.lot_id, 'floor', ii.id) as open_qty
  from public.material_issue_items ii
  join public.material_issues i on i.id = ii.issue_id
  join public.material_lots l on l.id = ii.lot_id
  join public.materials m on m.id = ii.material_id
  left join public.units u on u.id = m.unit_id
  left join lateral (select sum(ri.returned_qty) as returned, sum(ri.consumed_qty) as consumed, sum(ri.wastage_qty) as wastage, sum(ri.damaged_qty) as damaged
                       from public.material_return_items ri where ri.issue_item_id = ii.id) x on true
 where app_private.can_view_materials() and public.can_access_plant(i.plant_id);

create view public.v_material_issues as
select i.*, j.job_number, c.customer_name, o.operation_sequence, pr.process_name, mc.machine_code, cb.full_name as confirmed_by_name,
       (select count(*) from public.material_issue_items ii where ii.issue_id = i.id) as lines,
       (select coalesce(sum(ii.quantity), 0) from public.material_issue_items ii where ii.issue_id = i.id) as issued_qty,
       (select coalesce(sum(app_private.bucket_balance(ii.lot_id, 'floor', ii.id)), 0) from public.material_issue_items ii where ii.issue_id = i.id) as open_qty,
       (select string_agg(l.lot_number, ', ' order by ii.line_no) from public.material_issue_items ii join public.material_lots l on l.id = ii.lot_id where ii.issue_id = i.id) as reels
  from public.material_issues i
  left join public.production_jobs j on j.id = i.production_job_id
  left join public.customers c on c.id = j.customer_id
  left join public.job_operations o on o.id = i.job_operation_id
  left join public.processes pr on pr.id = o.process_id
  left join public.machines mc on mc.id = i.machine_id
  left join public.profiles cb on cb.id = i.received_confirmed_by
 where app_private.can_view_materials() and public.can_access_plant(i.plant_id);

create view public.v_material_returns as
select r.*, i.issue_number, j.job_number,
       (select coalesce(sum(ri.returned_qty), 0) from public.material_return_items ri where ri.return_id = r.id) as returned_qty,
       (select coalesce(sum(ri.consumed_qty), 0) from public.material_return_items ri where ri.return_id = r.id) as consumed_qty,
       (select coalesce(sum(ri.wastage_qty), 0) from public.material_return_items ri where ri.return_id = r.id) as wastage_qty,
       (select coalesce(sum(ri.damaged_qty), 0) from public.material_return_items ri where ri.return_id = r.id) as damaged_qty,
       (select string_agg(distinct l.lot_number, ', ') from public.material_return_items ri join public.material_lots l on l.id = ri.lot_id where ri.return_id = r.id) as reels
  from public.material_returns r join public.material_issues i on i.id = r.issue_id left join public.production_jobs j on j.id = i.production_job_id
 where app_private.can_view_materials() and public.can_access_plant(r.plant_id);

create view public.v_stock_adjustments as
select a.*, l.lot_number, m.material_code, m.material_name, u.code as unit_code, d.full_name as decided_by_name
  from public.stock_adjustments a join public.material_lots l on l.id = a.lot_id join public.materials m on m.id = a.material_id
  left join public.units u on u.id = m.unit_id left join public.profiles d on d.id = a.decided_by
 where app_private.can_view_materials() and public.can_access_plant(a.plant_id);

create view public.v_suppliers as
select s.*,
       coalesce(x.po_count, 0) as po_count, coalesce(x.open_po_value, 0) as open_po_value,
       coalesce(y.purchase_value, 0) as purchase_value, coalesce(y.last_grn_date, null) as last_purchase_date,
       coalesce(z.paid, 0) as paid_amount, coalesce(y.purchase_value, 0) - coalesce(z.paid, 0) as outstanding_amount
  from public.suppliers s
  left join lateral (
    select count(*) as po_count,
           round(sum((select coalesce(sum(greatest(i.quantity - app_private.po_item_accepted(i.id), 0) * i.rate * (1 - i.discount_pct / 100) * (1 + i.gst_pct / 100)), 0)
                        from public.purchase_order_items i where i.po_id = po.id)) filter (where po.status in ('approved', 'partially_received', 'pending_approval')), 2) as open_po_value
      from public.purchase_orders po where po.supplier_id = s.id and po.status <> 'cancelled') x on true
  left join lateral (
    select round(sum(gi.accepted_qty * gi.rate * (1 + pi.gst_pct / 100)), 2) as purchase_value, max(g.grn_date) as last_grn_date
      from public.goods_receipts g join public.grn_items gi on gi.grn_id = g.id join public.purchase_order_items pi on pi.id = gi.po_item_id
     where g.supplier_id = s.id and g.status in ('accepted', 'partially_accepted')) y on true
  left join lateral (select sum(amount) as paid from public.supplier_payments p where p.supplier_id = s.id and p.status = 'recorded') z on true
 where app_private.can_view_purchase() and public.can_access_plant(s.plant_id);

create view public.v_indent_items as
select it.*, ind.indent_number, ind.status as indent_status, ind.required_date, ind.priority, ind.plant_id,
       m.material_code, c.name as category_name, u.code as unit_code, s.supplier_name as preferred_supplier_name,
       app_private.indent_item_ordered(it.id) as ordered_qty, greatest(it.quantity - app_private.indent_item_ordered(it.id), 0) as pending_qty
  from public.purchase_indent_items it join public.purchase_indents ind on ind.id = it.indent_id
  join public.material_categories c on c.id = it.category_id left join public.materials m on m.id = it.material_id
  left join public.units u on u.id = it.unit_id left join public.suppliers s on s.id = it.preferred_supplier_id
 where (app_private.can_view_purchase() or public.has_permission('indent.create')) and public.can_access_plant(ind.plant_id);

create view public.v_purchase_indents as
select ind.*, j.job_number, d.full_name as decided_by_name,
       (select count(*) from public.purchase_indent_items it where it.indent_id = ind.id) as lines,
       (select string_agg(it.description, ', ' order by it.line_no) from public.purchase_indent_items it where it.indent_id = ind.id) as materials
  from public.purchase_indents ind left join public.production_jobs j on j.id = ind.production_job_id left join public.profiles d on d.id = ind.decided_by
 where (app_private.can_view_purchase() or public.has_permission('indent.create')) and public.can_access_plant(ind.plant_id);

create view public.v_po_items as
select i.*, po.po_number, po.status as po_status, po.supplier_id, po.plant_id, po.expected_delivery_date, m.material_code, m.material_name, m.category,
       mc.is_paper, u.code as unit_code, ind.indent_number,
       app_private.po_item_accepted(i.id) as accepted_qty, app_private.po_item_awaiting(i.id) as awaiting_qty,
       case when po.status in ('closed', 'cancelled') then 0 else greatest(i.quantity - app_private.po_item_accepted(i.id) - app_private.po_item_awaiting(i.id), 0) end as pending_qty,
       (select coalesce(sum(gi.rejected_qty), 0) from public.grn_items gi join public.goods_receipts g on g.id = gi.grn_id
         where gi.po_item_id = i.id and g.status <> 'cancelled') as rejected_qty
  from public.purchase_order_items i join public.purchase_orders po on po.id = i.po_id join public.materials m on m.id = i.material_id
  join public.material_categories mc on mc.id = m.category_id left join public.units u on u.id = i.unit_id
  left join public.purchase_indent_items it on it.id = i.indent_item_id left join public.purchase_indents ind on ind.id = it.indent_id
 where app_private.can_view_purchase() and public.can_access_plant(po.plant_id);

create view public.v_purchase_orders as
select po.*, s.supplier_code, s.supplier_name, s.gstin as supplier_gstin, s.state as supplier_state, ap.full_name as approved_by_name,
       q.lines, q.ordered_qty, q.accepted_qty, q.pending_qty, q.awaiting_qty,
       (select count(*) from public.goods_receipts g where g.po_id = po.id and g.status <> 'cancelled') as grn_count,
       (po.status in ('approved', 'partially_received') and po.expected_delivery_date < app_private.ist_today() and q.pending_qty > 0) as is_overdue
  from public.purchase_orders po join public.suppliers s on s.id = po.supplier_id left join public.profiles ap on ap.id = po.approved_by
  cross join lateral (select count(*) as lines, coalesce(sum(i.quantity), 0) as ordered_qty, coalesce(sum(app_private.po_item_accepted(i.id)), 0) as accepted_qty,
                             coalesce(sum(app_private.po_item_awaiting(i.id)), 0) as awaiting_qty,
                             coalesce(sum(case when po.status in ('closed', 'cancelled') then 0 else greatest(i.quantity - app_private.po_item_accepted(i.id) - app_private.po_item_awaiting(i.id), 0) end), 0) as pending_qty
                        from public.purchase_order_items i where i.po_id = po.id) q
 where app_private.can_view_purchase() and public.can_access_plant(po.plant_id);

create view public.v_goods_receipts as
select g.*, s.supplier_name, s.supplier_code, po.po_number,
       (select count(*) from public.grn_items gi where gi.grn_id = g.id) as lines,
       (select count(*) from public.grn_reels r where r.grn_id = g.id) as reels,
       (select coalesce(sum(gi.received_qty), 0) from public.grn_items gi where gi.grn_id = g.id) as received_qty,
       (select coalesce(sum(gi.accepted_qty), 0) from public.grn_items gi where gi.grn_id = g.id) as accepted_qty,
       (select coalesce(sum(gi.rejected_qty), 0) from public.grn_items gi where gi.grn_id = g.id) as rejected_qty,
       case when app_private.can_see_rates() then (select round(coalesce(sum(coalesce(gi.accepted_qty, gi.received_qty) * gi.rate * (1 + pi.gst_pct / 100)), 0), 2)
          from public.grn_items gi join public.purchase_order_items pi on pi.id = gi.po_item_id where gi.grn_id = g.id) end as invoice_value
  from public.goods_receipts g join public.suppliers s on s.id = g.supplier_id join public.purchase_orders po on po.id = g.po_id
 where app_private.can_view_purchase() and public.can_access_plant(g.plant_id);

create view public.v_grn_items as
select gi.*, g.grn_number, g.status as grn_status, g.grn_date, g.supplier_id, g.plant_id, m.material_code, m.material_name, mc.is_paper, u.code as unit_code, pi.quantity as po_quantity,
       pi.gsm as po_gsm, pi.bf as po_bf, pi.reel_width_mm as po_reel_width_mm, loc.location_code
  from public.grn_items gi join public.goods_receipts g on g.id = gi.grn_id join public.materials m on m.id = gi.material_id
  join public.material_categories mc on mc.id = m.category_id left join public.units u on u.id = gi.unit_id
  join public.purchase_order_items pi on pi.id = gi.po_item_id left join public.rm_storage_locations loc on loc.id = gi.storage_location_id
 where app_private.can_view_purchase() and public.can_access_plant(g.plant_id);

create view public.v_grn_reels as
select r.*, g.grn_number, g.plant_id, m.material_code, loc.location_code
  from public.grn_reels r join public.goods_receipts g on g.id = r.grn_id join public.grn_items gi on gi.id = r.grn_item_id
  join public.materials m on m.id = gi.material_id left join public.rm_storage_locations loc on loc.id = r.storage_location_id
 where app_private.can_view_purchase() and public.can_access_plant(g.plant_id);

-- -----------------------------------------------------------------------------
-- RLS, grants, audit
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['rm_storage_locations', 'material_categories', 'material_reservations', 'material_issues', 'material_issue_items', 'material_returns',
                           'material_return_items', 'stock_adjustments', 'suppliers', 'supplier_payments', 'purchase_indents', 'purchase_indent_items',
                           'purchase_orders', 'purchase_order_items', 'purchase_order_revisions', 'goods_receipts', 'grn_items', 'grn_reels'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create policy rm_storage_locations_select on public.rm_storage_locations for select to authenticated using ((select app_private.can_view_materials() or app_private.can_view_purchase()) and public.can_access_plant(plant_id));
create policy material_categories_select on public.material_categories for select to authenticated using ((select app_private.can_view_materials() or app_private.can_view_purchase() or public.has_permission('indent.create')));
do $$
declare t text;
begin
  foreach t in array array['material_reservations', 'material_issues', 'material_returns', 'stock_adjustments'] loop
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using ((select app_private.can_view_materials()) and public.can_access_plant(plant_id))', t);
  end loop;
  foreach t in array array['suppliers', 'purchase_orders', 'goods_receipts'] loop
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using ((select app_private.can_view_purchase()) and public.can_access_plant(plant_id))', t);
  end loop;
end $$;
create policy material_issue_items_select on public.material_issue_items for select to authenticated using (exists (select 1 from public.material_issues i where i.id = issue_id));
create policy material_return_items_select on public.material_return_items for select to authenticated using (exists (select 1 from public.material_returns r where r.id = return_id));
create policy supplier_payments_select on public.supplier_payments for select to authenticated
  using ((select public.has_permission('purchase.view') or public.has_permission('purchase.manage')) and public.can_access_plant(plant_id));
create policy purchase_indents_select on public.purchase_indents for select to authenticated
  using ((select app_private.can_view_purchase() or public.has_permission('indent.create')) and public.can_access_plant(plant_id));
create policy purchase_indent_items_select on public.purchase_indent_items for select to authenticated using (exists (select 1 from public.purchase_indents i where i.id = indent_id));
create policy purchase_order_items_select on public.purchase_order_items for select to authenticated using (exists (select 1 from public.purchase_orders p where p.id = po_id));
create policy purchase_order_revisions_select on public.purchase_order_revisions for select to authenticated using (exists (select 1 from public.purchase_orders p where p.id = po_id));
create policy grn_items_select on public.grn_items for select to authenticated using (exists (select 1 from public.goods_receipts g where g.id = grn_id));
create policy grn_reels_select on public.grn_reels for select to authenticated using (exists (select 1 from public.goods_receipts g where g.id = grn_id));

do $$
declare v text;
begin
  foreach v in array array['v_material_lots', 'v_materials', 'v_material_ledger', 'v_inventory_ledger', 'v_material_reservations', 'v_material_issue_items',
                           'v_material_issues', 'v_material_returns', 'v_stock_adjustments', 'v_suppliers', 'v_indent_items', 'v_purchase_indents', 'v_po_items',
                           'v_purchase_orders', 'v_goods_receipts', 'v_grn_items', 'v_grn_reels'] loop
    execute format('revoke all on public.%I from anon', v);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['rm_storage_locations', 'material_categories', 'material_reservations', 'material_issues', 'material_issue_items', 'material_returns',
                           'material_return_items', 'stock_adjustments', 'suppliers', 'supplier_payments', 'purchase_indents', 'purchase_indent_items',
                           'purchase_orders', 'purchase_order_items', 'goods_receipts', 'grn_items', 'grn_reels'] loop
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$I for each row execute function app_private.log_change()', t);
  end loop;
end $$;

grant execute on function
  public.save_material_category(uuid, jsonb), public.save_rm_location(uuid, jsonb), public.set_lot_quality(uuid, text, text),
  public.reserve_material(jsonb), public.release_reservation(uuid, text), public.issue_material(jsonb), public.confirm_issue_receipt(uuid, text),
  public.record_material_return(jsonb), public.request_stock_adjustment(jsonb), public.decide_stock_adjustment(uuid, boolean, text),
  public.job_material_requirement(uuid), public.save_supplier(uuid, jsonb), public.record_supplier_payment(jsonb), public.cancel_supplier_payment(uuid, text),
  public.save_indent(uuid, jsonb, jsonb), public.indent_action(uuid, text, text), public.save_purchase_order(uuid, jsonb, jsonb, text), public.po_action(uuid, text, text),
  public.approve_excess_receipt(uuid, numeric, text), public.save_grn(uuid, jsonb, jsonb), public.receive_grn(uuid), public.inspect_grn(uuid, jsonb),
  public.cancel_grn(uuid, text), public.inventory_dashboard(), public.purchase_settings()
to authenticated;
revoke execute on function
  public.save_material_category(uuid, jsonb), public.save_rm_location(uuid, jsonb), public.set_lot_quality(uuid, text, text),
  public.reserve_material(jsonb), public.release_reservation(uuid, text), public.issue_material(jsonb), public.confirm_issue_receipt(uuid, text),
  public.record_material_return(jsonb), public.request_stock_adjustment(jsonb), public.decide_stock_adjustment(uuid, boolean, text),
  public.job_material_requirement(uuid), public.save_supplier(uuid, jsonb), public.record_supplier_payment(jsonb), public.cancel_supplier_payment(uuid, text),
  public.save_indent(uuid, jsonb, jsonb), public.indent_action(uuid, text, text), public.save_purchase_order(uuid, jsonb, jsonb, text), public.po_action(uuid, text, text),
  public.approve_excess_receipt(uuid, numeric, text), public.save_grn(uuid, jsonb, jsonb), public.receive_grn(uuid), public.inspect_grn(uuid, jsonb),
  public.cancel_grn(uuid, text), public.inventory_dashboard(), public.purchase_settings()
from anon, public;
revoke execute on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.can_view_planning(), app_private.can_view_production(), app_private.can_view_fg(), app_private.ist_today(),
  app_private.op_tracks_input(public.job_operations), app_private.wip_balance(uuid, public.wip_bucket),
  app_private.ditem_qty(uuid, public.fg_stock_status, uuid), app_private.final_operation(uuid),
  app_private.can_view_materials(), app_private.can_see_rates(), app_private.can_view_purchase(), app_private.bucket_balance(uuid, text, uuid),
  app_private.indent_item_ordered(uuid), app_private.po_item_accepted(uuid), app_private.po_item_awaiting(uuid)
to authenticated;
