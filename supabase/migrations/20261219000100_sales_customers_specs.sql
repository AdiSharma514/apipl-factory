-- =============================================================================
-- PHASE 7 (part 1): Sales roles, customer master, product specification revisions
--  * customers: full commercial details, many contacts, many billing / shipping addresses
--  * products keep their summary (size, ply, GSM / BF) for planning and costing;
--    the detail lives in specification revisions. A revision that is current or was
--    ever used is never edited: a change is a new revision.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Permissions and roles
-- ---------------------------------------------------------------------------
insert into public.permissions (code, module, description, sort_order) values
  ('sales.view',          'Sales', 'Sales dashboard, quotations, sales orders, order tracking and sales reports', 500),
  ('quotations.manage',   'Sales', 'Create, revise and send quotations; record customer acceptance or rejection', 501),
  ('quotations.approve',  'Sales', 'Approve quotations before they are sent', 502),
  ('pricing.view',        'Sales', 'See customer price agreements and price history', 503),
  ('pricing.manage',      'Sales', 'Create and revise customer price agreements', 504),
  ('sales.price_override','Sales', 'Approve a sales order priced below the customer''s agreed price', 505),
  ('sales.credit_override','Sales', 'Approve a sales order that takes the customer above the credit limit', 506),
  ('receipts.manage',     'Sales', 'Record customer payments and raise credit notes', 507),
  ('credit_notes.approve','Sales', 'Approve credit notes (reduces customer outstanding)', 508)
on conflict (code) do nothing;

insert into public.roles (code, name, description, is_system, rank)
select v.code, v.name, v.descr, false, v.rnk
  from (values ('sales_executive', 'Sales Executive', 'Customers, specifications, quotations and sales orders (no approvals)', 60::smallint),
               ('sales_manager', 'Sales Manager', 'Everything in sales including approvals, pricing and credit overrides', 30::smallint)) v(code, name, descr, rnk)
 where not exists (select 1 from public.roles r where r.code = v.code);

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from (values
  ('sales_executive', 'dashboard.view'), ('sales_executive', 'sales.view'), ('sales_executive', 'customers.view'), ('sales_executive', 'customers.manage'),
  ('sales_executive', 'products.view'), ('sales_executive', 'products.manage'), ('sales_executive', 'quotations.manage'), ('sales_executive', 'pricing.view'),
  ('sales_executive', 'orders.view'), ('sales_executive', 'orders.manage'), ('sales_executive', 'units.view'), ('sales_executive', 'dispatch.view'),
  ('sales_executive', 'fg.view'), ('sales_executive', 'reports.view'), ('sales_executive', 'transport.view'), ('sales_executive', 'analytics.orders'),
  ('sales_manager', 'dashboard.view'), ('sales_manager', 'sales.view'), ('sales_manager', 'customers.view'), ('sales_manager', 'customers.manage'),
  ('sales_manager', 'products.view'), ('sales_manager', 'products.manage'), ('sales_manager', 'quotations.manage'), ('sales_manager', 'quotations.approve'),
  ('sales_manager', 'pricing.view'), ('sales_manager', 'pricing.manage'), ('sales_manager', 'sales.price_override'), ('sales_manager', 'sales.credit_override'),
  ('sales_manager', 'orders.view'), ('sales_manager', 'orders.manage'), ('sales_manager', 'orders.approve'), ('sales_manager', 'receipts.manage'),
  ('sales_manager', 'credit_notes.approve'), ('sales_manager', 'units.view'), ('sales_manager', 'dispatch.view'), ('sales_manager', 'fg.view'),
  ('sales_manager', 'reports.view'), ('sales_manager', 'transport.view'), ('sales_manager', 'analytics.orders'),
  ('manager', 'sales.view'), ('manager', 'quotations.manage'), ('manager', 'quotations.approve'), ('manager', 'pricing.view'), ('manager', 'pricing.manage'),
  ('manager', 'sales.price_override'), ('manager', 'sales.credit_override'), ('manager', 'receipts.manage'), ('manager', 'credit_notes.approve'),
  ('planning_manager', 'sales.view'), ('planning_manager', 'pricing.view'), ('planning_entry', 'sales.view'),
  ('dispatch_manager', 'sales.view'), ('dispatch_entry', 'sales.view'), ('production_manager', 'sales.view')
) v(role_code, perm_code)
join public.roles r on r.code = v.role_code
join public.permissions p on p.code = v.perm_code
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
insert into public.application_settings (key, value, description)
select v.k, v.val, v.d from (values
  ('sales.gst_defaults', '{"box": 5, "tray": 5, "top": 5, "bottom": 5, "other": 5, "sheet": 18}'::jsonb,
     'Default GST % by product type (corrugated boxes / cartons HSN 4819: 5% from 22 Sep 2025; corrugated board in sheets: 18%)'),
  ('sales.hsn_defaults', '{"box": "4819", "tray": "4819", "top": "4819", "bottom": "4819", "other": "4819", "sheet": "4808"}'::jsonb, 'Default HSN code by product type'),
  ('sales.approval_limits', '{"sales_executive": 0, "sales_manager": 2500000}'::jsonb,
     'Highest sales order value (₹, incl. GST) each role may approve. A role that is not listed has no limit.'),
  ('sales.quotation_validity_days', '15'::jsonb, 'Days a quotation stays valid when no date is given'),
  ('sales.quotation_terms', to_jsonb('1. Prices are per unit, ex-works unless freight is shown.' || chr(10) || '2. GST extra as shown.' || chr(10) ||
     '3. Delivery as agreed after receipt of purchase order.' || chr(10) || '4. Tolerance in quantity +/- 10%.'::text), 'Terms printed on every quotation')
) v(k, val, d)
where not exists (select 1 from public.application_settings s where s.key = v.k);

create or replace function app_private.setting_json(p_key text, p_default jsonb default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((select s.value from public.application_settings s where s.key = p_key order by s.plant_id nulls last limit 1), p_default)
$$;

create or replace function app_private.default_gst(p_type text, p_customer uuid default null)
returns numeric language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((select c.default_gst_pct from public.customers c where c.id = p_customer),
                  (app_private.setting_json('sales.gst_defaults') ->> coalesce(p_type, 'box'))::numeric, 5);
end $$;

-- ---------------------------------------------------------------------------
-- Customer master
-- ---------------------------------------------------------------------------
alter table public.customers
  add column if not exists company_name text,
  add column if not exists alt_mobile text,
  add column if not exists city text,
  add column if not exists state text,
  add column if not exists pin_code text check (pin_code is null or pin_code ~ '^[1-9][0-9]{5}$'),
  add column if not exists pan text check (pan is null or pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  add column if not exists customer_category text,
  add column if not exists customer_status text not null default 'active' check (customer_status in ('active', 'on_hold', 'inactive')),
  add column if not exists credit_period_days integer check (credit_period_days is null or credit_period_days between 0 and 365),
  add column if not exists credit_limit numeric(14, 2) check (credit_limit is null or credit_limit >= 0),
  add column if not exists default_gst_pct numeric(5, 2) check (default_gst_pct is null or default_gst_pct between 0 and 40),
  add column if not exists freight_terms text,
  add column if not exists preferred_transporter_id uuid references public.transporters (id) on delete set null,
  add column if not exists special_instructions text,
  add column if not exists opening_balance numeric(14, 2) not null default 0,
  add column if not exists opening_balance_date date,
  add column if not exists status_reason text;
update public.customers set customer_status = 'inactive' where not is_active;

-- is_active follows the status (on hold = may not get new orders approved, still listed)
create or replace function app_private.customers_status_sync()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.is_active is distinct from old.is_active and new.customer_status is not distinct from old.customer_status then
    new.customer_status := case when new.is_active then 'active' else 'inactive' end;
  end if;
  new.is_active := new.customer_status <> 'inactive';
  new.gst_number := nullif(upper(trim(new.gst_number)), '');
  new.pan := nullif(upper(trim(new.pan)), '');
  return new;
end $$;
drop trigger if exists a_customers_status_sync on public.customers;
create trigger a_customers_status_sync before insert or update on public.customers for each row execute function app_private.customers_status_sync();

create table public.customer_contacts (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid not null references public.customers (id) on delete cascade,
  contact_name text not null check (length(trim(contact_name)) > 0),
  designation  text,
  mobile       text,
  email        text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  is_primary   boolean not null default false,
  remarks      text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  created_by   uuid references public.profiles (id) on delete set null,
  updated_by   uuid references public.profiles (id) on delete set null
);
create index customer_contacts_customer_idx on public.customer_contacts (customer_id);
create unique index customer_contacts_primary_key on public.customer_contacts (customer_id) where is_primary;

create table public.customer_addresses (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid not null references public.customers (id) on delete cascade,
  address_type text not null check (address_type in ('billing', 'shipping')),
  label        text,
  address      text not null check (length(trim(address)) > 0),
  city         text,
  state        text,
  pin_code     text check (pin_code is null or pin_code ~ '^[1-9][0-9]{5}$'),
  gstin        text,
  is_default   boolean not null default false,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  created_by   uuid references public.profiles (id) on delete set null,
  updated_by   uuid references public.profiles (id) on delete set null
);
create index customer_addresses_customer_idx on public.customer_addresses (customer_id, address_type);
create unique index customer_addresses_default_key on public.customer_addresses (customer_id, address_type) where is_default and is_active;

-- existing customers: their contact and addresses become the first contact / default addresses
insert into public.customer_contacts (customer_id, contact_name, mobile, email, is_primary)
select c.id, c.contact_person, c.mobile, nullif(c.email, ''), true from public.customers c
 where nullif(trim(c.contact_person), '') is not null and not exists (select 1 from public.customer_contacts x where x.customer_id = c.id);
insert into public.customer_addresses (customer_id, address_type, label, address, is_default)
select c.id, t.typ, 'Main', t.addr, true
  from public.customers c
  cross join lateral (values ('billing', c.billing_address), ('shipping', coalesce(nullif(trim(c.shipping_address), ''), c.billing_address))) t(typ, addr)
 where nullif(trim(t.addr), '') is not null and not exists (select 1 from public.customer_addresses x where x.customer_id = c.id);

-- ---------------------------------------------------------------------------
-- Products and specification revisions
-- ---------------------------------------------------------------------------
alter table public.products
  add column if not exists description text,
  add column if not exists product_category text,
  add column if not exists hsn_code text,
  add column if not exists current_spec_id uuid;

create table public.product_spec_revisions (
  id                  uuid primary key default gen_random_uuid(),
  product_id          uuid not null references public.products (id) on delete restrict,
  revision_no         integer not null check (revision_no > 0),
  status              text not null default 'draft' check (status in ('draft', 'active', 'superseded')),
  box_type            text,
  length              numeric(10, 2) check (length is null or length > 0),
  width               numeric(10, 2) check (width is null or width > 0),
  height              numeric(10, 2) check (height is null or height >= 0),
  dimension_unit      text not null default 'mm' check (dimension_unit in ('mm', 'cm', 'inch')),
  ply                 smallint check (ply is null or ply between 1 and 9),
  layers              jsonb not null default '[]'::jsonb check (jsonb_typeof(layers) = 'array'),
  gsm_config          text,
  bf_config           text,
  flute_combination   text,
  burst_strength      numeric(8, 2),
  board_weight_gsm    numeric(8, 2),
  board_thickness_mm  numeric(6, 2),
  deckle_mm           numeric(10, 2),
  cutting_length_mm   numeric(10, 2),
  printing_required   boolean not null default false,
  printing_colours    smallint check (printing_colours is null or printing_colours between 0 and 8),
  colour_details      text,
  design_reference    text,
  joint_type          text check (joint_type is null or joint_type in ('none', 'stitching', 'pasting', 'stitching_pasting')),
  die_cut             boolean not null default false,
  special_instructions text,
  change_reason       text,
  activated_at        timestamptz,
  activated_by        uuid references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,
  updated_by          uuid references public.profiles (id) on delete set null
);
create unique index product_spec_revisions_no_key on public.product_spec_revisions (product_id, revision_no);
create unique index product_spec_revisions_active_key on public.product_spec_revisions (product_id) where status = 'active';
alter table public.products add constraint products_current_spec_fkey foreign key (current_spec_id) references public.product_spec_revisions (id) on delete set null;

create or replace function app_private.layer_positions(p_ply integer)
returns text[] language sql immutable as $$
  select case p_ply
    when 2 then array['liner', 'flute']
    when 3 then array['top_liner', 'flute', 'bottom_liner']
    when 5 then array['top_liner', 'b_flute', 'middle_liner', 'a_flute', 'bottom_liner']
    when 7 then array['top_liner', 'c_flute', 'liner_2', 'b_flute', 'liner_3', 'a_flute', 'bottom_liner']
    else null end
$$;

-- "150/120/150" from the layers (all GSM needed); BF only when every layer has it
create or replace function app_private.spec_configs(p_layers jsonb, out gsm text, out bf text)
language plpgsql immutable as $$
declare l jsonb; g text[] := '{}'; b text[] := '{}'; all_bf boolean := true;
begin
  for l in select * from jsonb_array_elements(coalesce(p_layers, '[]'::jsonb)) loop
    if nullif(l->>'gsm', '') is null then gsm := null; bf := null; return; end if;
    g := g || trim_scale((l->>'gsm')::numeric)::text;
    if nullif(l->>'bf', '') is null then all_bf := false; else b := b || trim_scale((l->>'bf')::numeric)::text; end if;
  end loop;
  gsm := nullif(array_to_string(g, '/'), '');
  bf := case when all_bf then nullif(array_to_string(b, '/'), '') end;
end $$;

create or replace function app_private.spec_revisions_before()
returns trigger language plpgsql set search_path = '' as $$
declare c record;
begin
  if tg_op = 'UPDATE' then
    new.product_id := old.product_id; new.revision_no := old.revision_no;
    -- a revision that has been current is history: only its status may move on (active → superseded)
    if old.status <> 'draft' and coalesce(current_setting('app.spec_status_change', true), '') <> 'on' then
      raise exception 'Revision % is in use and cannot be changed. Create a new revision instead.', old.revision_no;
    end if;
    if old.status <> 'draft' and (to_jsonb(new) - 'status' - 'updated_at' - 'updated_by' - 'activated_at' - 'activated_by')
                                 is distinct from (to_jsonb(old) - 'status' - 'updated_at' - 'updated_by' - 'activated_at' - 'activated_by') then
      raise exception 'Revision % is in use and cannot be changed. Create a new revision instead.', old.revision_no;
    end if;
  end if;
  if new.status = 'draft' or tg_op = 'INSERT' then
    c := app_private.spec_configs(new.layers);
    new.gsm_config := c.gsm; new.bf_config := c.bf;
    if new.ply is null and jsonb_array_length(new.layers) > 0 then new.ply := jsonb_array_length(new.layers); end if;
  end if;
  return new;
end $$;
create trigger a_spec_revisions_before before insert or update on public.product_spec_revisions for each row execute function app_private.spec_revisions_before();
create trigger spec_revisions_set_metadata before insert or update on public.product_spec_revisions for each row execute function app_private.set_row_metadata();
create or replace function app_private.spec_revisions_no_delete()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status <> 'draft' then raise exception 'A revision that has been in use cannot be deleted.'; end if;
  return old;
end $$;
create trigger b_spec_revisions_no_delete before delete on public.product_spec_revisions for each row execute function app_private.spec_revisions_no_delete();

-- the product summary (used by planning, corrugation and costing) follows the current revision only
create or replace function app_private.products_spec_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.current_spec_id is not null and coalesce(current_setting('app.spec_status_change', true), '') <> 'on'
     and (new.length, new.width, new.height, new.dimension_unit, new.ply, new.gsm_config, new.bf_config, new.current_spec_id)
         is distinct from (old.length, old.width, old.height, old.dimension_unit, old.ply, old.gsm_config, old.bf_config, old.current_spec_id) then
    raise exception 'Size, ply and GSM / BF of % come from its specification. Make a new specification revision to change them.', old.product_name;
  end if;
  return new;
end $$;
drop trigger if exists a_products_spec_guard on public.products;
create trigger a_products_spec_guard before update on public.products for each row execute function app_private.products_spec_guard();

-- make a draft revision current: previous current revision is kept as history
create or replace function app_private.activate_spec_revision(p_rev uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.product_spec_revisions%rowtype;
begin
  select * into r from public.product_spec_revisions where id = p_rev for update;
  if r.status <> 'draft' then raise exception 'Only a draft revision can be made current.'; end if;
  if r.length is null or r.width is null then raise exception 'Enter the length and width before making the specification current.'; end if;
  if r.ply is null then raise exception 'Select the ply before making the specification current.'; end if;
  perform set_config('app.spec_status_change', 'on', true);
  update public.product_spec_revisions set status = 'superseded' where product_id = r.product_id and status = 'active';
  update public.product_spec_revisions set status = 'active', activated_at = now(), activated_by = auth.uid() where id = r.id;
  update public.products set length = r.length, width = r.width, height = r.height, dimension_unit = r.dimension_unit, ply = r.ply,
         gsm_config = r.gsm_config, bf_config = r.bf_config,
         board_spec = coalesce(nullif(concat_ws(' · ', r.ply || '-ply', nullif(r.flute_combination, '') || ' flute', r.box_type), ''), board_spec),
         current_spec_id = r.id
   where id = r.product_id;
  perform set_config('app.spec_status_change', '', true);
end $$;

-- a product's current details become its revision 1 (existing products now, products made elsewhere later)
create or replace function app_private.ensure_product_spec(p_product uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.product_spec_revisions (product_id, revision_no, status, length, width, height, dimension_unit, ply, layers, flute_combination, change_reason, activated_at)
  select p.id, 1, 'draft', p.length, p.width, p.height, coalesce(p.dimension_unit, 'mm'), p.ply,
         coalesce((select jsonb_agg(jsonb_build_object('position', pos.p, 'gsm', nullif(g.g, '')::numeric, 'bf', nullif(b.b, '')::numeric) order by pos.i)
                     from unnest(app_private.layer_positions(p.ply)) with ordinality pos(p, i)
                     left join lateral (select (string_to_array(regexp_replace(coalesce(p.gsm_config, ''), '\s', '', 'g'), '/'))[pos.i] g) g on true
                     left join lateral (select (string_to_array(regexp_replace(coalesce(p.bf_config, ''), '\s', '', 'g'), '/'))[pos.i] b) b on true
                    where p.gsm_config ~ '^\s*[0-9.]+(\s*/\s*[0-9.]+)*\s*$'
                      and array_length(string_to_array(p.gsm_config, '/'), 1) = array_length(app_private.layer_positions(p.ply), 1)), '[]'::jsonb),
         nullif(substring(p.board_spec from '([A-Z]{1,3})\s*flute'), ''), 'Specification at the start of the sales module', now()
    from public.products p
     where (p_product is null or p.id = p_product) and not exists (select 1 from public.product_spec_revisions r where r.product_id = p.id);
  update public.product_spec_revisions r set status = 'active', gsm_config = coalesce(r.gsm_config, p.gsm_config), bf_config = coalesce(r.bf_config, p.bf_config)
    from public.products p where p.id = r.product_id and r.revision_no = 1 and r.status = 'draft' and p.current_spec_id is null and (p_product is null or p.id = p_product);
  update public.products p set current_spec_id = r.id from public.product_spec_revisions r where r.product_id = p.id and r.status = 'active' and p.current_spec_id is null and (p_product is null or p.id = p_product);
end $$;
select app_private.ensure_product_spec(null);

-- products created outside the specification screen (e.g. from a corrugation plan) get revision 1 straight away
create or replace function app_private.products_initial_spec()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.current_spec_id is null and coalesce(current_setting('app.spec_command', true), '') <> 'on' then
    perform app_private.ensure_product_spec(new.id);
  end if;
  if new.hsn_code is null or new.product_category is null then
    update public.products set hsn_code = coalesce(hsn_code, app_private.setting_json('sales.hsn_defaults') ->> product_type::text),
           product_category = coalesce(product_category, case product_type when 'box' then 'Corrugated box' when 'sheet' then 'Corrugated sheet'
             when 'tray' then 'Tray' when 'top' then 'Top' when 'bottom' then 'Bottom' else 'Other' end)
     where id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists z_products_initial_spec on public.products;
create trigger z_products_initial_spec after insert on public.products for each row execute function app_private.products_initial_spec();

update public.products p set hsn_code = coalesce(p.hsn_code, app_private.setting_json('sales.hsn_defaults') ->> p.product_type::text),
       product_category = coalesce(p.product_category, case p.product_type when 'box' then 'Corrugated box' when 'sheet' then 'Corrugated sheet'
         when 'tray' then 'Tray' when 'top' then 'Top' when 'bottom' then 'Bottom' else 'Other' end);

-- order lines remember which revision they were taken from (the specification itself is already copied on the line)
alter table public.order_items add column if not exists spec_revision_id uuid references public.product_spec_revisions (id) on delete restrict;
update public.order_items i set spec_revision_id = p.current_spec_id from public.products p where p.id = i.product_id and i.spec_revision_id is null;
alter table public.production_jobs add column if not exists spec_revision_id uuid references public.product_spec_revisions (id) on delete restrict;
update public.production_jobs j set spec_revision_id = i.spec_revision_id from public.order_items i where i.id = j.order_item_id and j.spec_revision_id is null;

-- ---------------------------------------------------------------------------
-- Commands: customers
-- ---------------------------------------------------------------------------
-- p = {customer_name, company_name, gst_number, pan, city, state, pin_code, customer_category, payment_terms, credit_period_days,
--      credit_limit, default_gst_pct, freight_terms, preferred_transporter_id, special_instructions, opening_balance, opening_balance_date,
--      mobile, alt_mobile, email,
--      contacts: [{id?, contact_name, designation, mobile, email, is_primary, remarks}],
--      addresses: [{id?, address_type, label, address, city, state, pin_code, gstin, is_default, is_active}]}
create or replace function public.save_customer(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid; c jsonb; a jsonb; keep uuid[] := '{}'; keepa uuid[] := '{}'; x uuid;
  prim record; bill record; ship record;
  num numeric;
begin
  perform app_private.require_permission('customers.manage');
  if nullif(trim(p->>'customer_name'), '') is null then raise exception 'Enter the customer name.'; end if;
  if nullif(trim(p->>'gst_number'), '') is not null and upper(trim(p->>'gst_number')) !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    raise exception 'GSTIN % is not valid (15 characters, e.g. 08AAACA1234A1Z5).', upper(trim(p->>'gst_number'));
  end if;
  if nullif(trim(p->>'pan'), '') is not null and upper(trim(p->>'pan')) !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' then raise exception 'PAN % is not valid (e.g. AAACA1234A).', upper(trim(p->>'pan')); end if;
  if nullif(trim(p->>'pin_code'), '') is not null and trim(p->>'pin_code') !~ '^[1-9][0-9]{5}$' then raise exception 'PIN code must be 6 digits.'; end if;
  num := nullif(p->>'credit_limit', '')::numeric;
  if num < 0 then raise exception 'Credit limit cannot be negative.'; end if;
  if exists (select 1 from public.customers k where lower(trim(k.customer_name)) = lower(trim(p->>'customer_name')) and k.id is distinct from p_id) then
    raise exception 'A customer named % already exists.', trim(p->>'customer_name');
  end if;

  if p_id is null then
    insert into public.customers (customer_code, customer_name) values ('', trim(p->>'customer_name')) returning id into v_id;
  else
    select id into v_id from public.customers where id = p_id for update;
    if v_id is null then raise exception 'Customer not found.'; end if;
  end if;
  update public.customers set
    customer_name = trim(p->>'customer_name'), company_name = nullif(trim(p->>'company_name'), ''),
    gst_number = nullif(upper(trim(p->>'gst_number')), ''), pan = nullif(upper(trim(p->>'pan')), ''),
    city = nullif(trim(p->>'city'), ''), state = nullif(trim(p->>'state'), ''), pin_code = nullif(trim(p->>'pin_code'), ''),
    customer_category = nullif(trim(p->>'customer_category'), ''), payment_terms = nullif(trim(p->>'payment_terms'), ''),
    credit_period_days = nullif(p->>'credit_period_days', '')::integer, credit_limit = num,
    default_gst_pct = nullif(p->>'default_gst_pct', '')::numeric, freight_terms = nullif(trim(p->>'freight_terms'), ''),
    preferred_transporter_id = nullif(p->>'preferred_transporter_id', '')::uuid, special_instructions = nullif(trim(p->>'special_instructions'), ''),
    opening_balance = coalesce(nullif(p->>'opening_balance', '')::numeric, 0), opening_balance_date = nullif(p->>'opening_balance_date', '')::date,
    alt_mobile = nullif(trim(p->>'alt_mobile'), '')
  where id = v_id;

  -- contacts
  if jsonb_typeof(p->'contacts') = 'array' then
    update public.customer_contacts set is_primary = false where customer_id = v_id;
    for c in select * from jsonb_array_elements(p->'contacts') loop
      if nullif(trim(c->>'contact_name'), '') is null then continue; end if;
      if nullif(c->>'id', '') is not null then
        update public.customer_contacts set contact_name = trim(c->>'contact_name'), designation = nullif(trim(c->>'designation'), ''),
               mobile = nullif(trim(c->>'mobile'), ''), email = nullif(trim(c->>'email'), ''), remarks = nullif(trim(c->>'remarks'), '')
         where id = (c->>'id')::uuid and customer_id = v_id returning id into x;
        if x is null then raise exception 'Contact does not belong to this customer.'; end if;
      else
        insert into public.customer_contacts (customer_id, contact_name, designation, mobile, email, remarks)
        values (v_id, trim(c->>'contact_name'), nullif(trim(c->>'designation'), ''), nullif(trim(c->>'mobile'), ''), nullif(trim(c->>'email'), ''), nullif(trim(c->>'remarks'), ''))
        returning id into x;
      end if;
      keep := keep || x;
      if coalesce((c->>'is_primary')::boolean, false) and not exists (select 1 from public.customer_contacts where customer_id = v_id and is_primary) then
        update public.customer_contacts set is_primary = true where id = x;
      end if;
      x := null;
    end loop;
    delete from public.customer_contacts where customer_id = v_id and not (id = any(keep));
    if not exists (select 1 from public.customer_contacts where customer_id = v_id and is_primary) then
      update public.customer_contacts set is_primary = true where id = (select id from public.customer_contacts where customer_id = v_id order by created_at limit 1);
    end if;
  end if;

  -- addresses (kept, not deleted: orders and quotations copy the address text)
  if jsonb_typeof(p->'addresses') = 'array' then
    update public.customer_addresses set is_default = false where customer_id = v_id;
    for a in select * from jsonb_array_elements(p->'addresses') loop
      if nullif(trim(a->>'address'), '') is null then continue; end if;
      if coalesce(a->>'address_type', '') not in ('billing', 'shipping') then raise exception 'Address type must be billing or shipping.'; end if;
      if nullif(trim(a->>'pin_code'), '') is not null and trim(a->>'pin_code') !~ '^[1-9][0-9]{5}$' then raise exception 'PIN code % must be 6 digits.', trim(a->>'pin_code'); end if;
      if nullif(a->>'id', '') is not null then
        update public.customer_addresses set address_type = a->>'address_type', label = nullif(trim(a->>'label'), ''), address = trim(a->>'address'),
               city = nullif(trim(a->>'city'), ''), state = nullif(trim(a->>'state'), ''), pin_code = nullif(trim(a->>'pin_code'), ''),
               gstin = nullif(upper(trim(a->>'gstin')), ''), is_active = coalesce((a->>'is_active')::boolean, true)
         where id = (a->>'id')::uuid and customer_id = v_id returning id into x;
        if x is null then raise exception 'Address does not belong to this customer.'; end if;
      else
        insert into public.customer_addresses (customer_id, address_type, label, address, city, state, pin_code, gstin)
        values (v_id, a->>'address_type', nullif(trim(a->>'label'), ''), trim(a->>'address'), nullif(trim(a->>'city'), ''), nullif(trim(a->>'state'), ''),
                nullif(trim(a->>'pin_code'), ''), nullif(upper(trim(a->>'gstin')), ''))
        returning id into x;
      end if;
      keepa := keepa || x;
      if coalesce((a->>'is_default')::boolean, false) and coalesce((a->>'is_active')::boolean, true)
         and not exists (select 1 from public.customer_addresses where customer_id = v_id and address_type = a->>'address_type' and is_default and is_active) then
        update public.customer_addresses set is_default = true where id = x;
      end if;
      x := null;
    end loop;
    update public.customer_addresses set is_active = false where customer_id = v_id and not (id = any(keepa));
    for a in select to_jsonb(t) from (values ('billing'), ('shipping')) t(typ) loop
      if not exists (select 1 from public.customer_addresses where customer_id = v_id and address_type = a->>'typ' and is_default and is_active) then
        update public.customer_addresses set is_default = true
         where id = (select id from public.customer_addresses where customer_id = v_id and address_type = a->>'typ' and is_active order by created_at limit 1);
      end if;
    end loop;
  end if;

  -- the summary fields on the customer row follow the primary contact and default addresses (dispatch, reports and old screens read them)
  select * into prim from public.customer_contacts where customer_id = v_id and is_primary;
  select * into bill from public.customer_addresses where customer_id = v_id and address_type = 'billing' and is_default and is_active;
  select * into ship from public.customer_addresses where customer_id = v_id and address_type = 'shipping' and is_default and is_active;
  update public.customers set
    contact_person = coalesce(prim.contact_name, case when p ? 'contacts' then null else contact_person end),
    mobile = coalesce(nullif(trim(p->>'mobile'), ''), prim.mobile, case when p ? 'contacts' then null else mobile end),
    email = coalesce(nullif(trim(p->>'email'), ''), prim.email, case when p ? 'contacts' then null else email end),
    billing_address = coalesce(bill.address, case when p ? 'addresses' then null else billing_address end),
    shipping_address = coalesce(ship.address, bill.address, case when p ? 'addresses' then null else shipping_address end),
    city = coalesce(city, bill.city), state = coalesce(state, bill.state), pin_code = coalesce(pin_code, bill.pin_code)
  where id = v_id;
  return v_id;
end $$;

create or replace function public.set_customer_status(p_id uuid, p_status text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('customers.manage');
  if p_status not in ('active', 'on_hold', 'inactive') then raise exception 'Unknown status.'; end if;
  if p_status <> 'active' then p_reason := app_private.require_reason(p_reason, 'put a customer on hold or deactivate it'); end if;
  update public.customers set customer_status = p_status, status_reason = nullif(trim(p_reason), '') where id = p_id;
  if not found then raise exception 'Customer not found.'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- Commands: products and specification revisions
-- ---------------------------------------------------------------------------
-- p = {product_id?, revision_id?, activate (default true), change_reason,
--      product: {product_name, customer_id, product_type, product_category, unit_id, description, hsn_code, remarks, is_active},
--      spec: {box_type, length, width, height, dimension_unit, ply, layers: [{position, gsm, bf}], flute_combination, burst_strength,
--             board_weight_gsm, board_thickness_mm, deckle_mm, cutting_length_mm, printing_required, printing_colours, colour_details,
--             design_reference, joint_type, die_cut, special_instructions}}
create or replace function public.save_product_spec(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  pid uuid := nullif(p->>'product_id', '')::uuid;
  rid uuid := nullif(p->>'revision_id', '')::uuid;
  pr jsonb := coalesce(p->'product', '{}'::jsonb);
  s jsonb := p->'spec';
  act boolean := coalesce((p->>'activate')::boolean, true);
  prod public.products%rowtype;
  rev public.product_spec_revisions%rowtype;
  v_ply smallint;
  pos text[];
  l jsonb;
  i integer := 0;
begin
  perform set_config('app.spec_command', 'on', true);
  perform app_private.require_permission('products.manage');
  if s is not null then
    v_ply := nullif(s->>'ply', '')::smallint;
    if v_ply is not null and v_ply not in (3, 5, 7) then raise exception 'Ply must be 3, 5 or 7.'; end if;
    if nullif(s->>'length', '') is not null and (s->>'length')::numeric <= 0 then raise exception 'Length must be greater than zero.'; end if;
    if nullif(s->>'width', '') is not null and (s->>'width')::numeric <= 0 then raise exception 'Width must be greater than zero.'; end if;
    if nullif(s->>'height', '') is not null and (s->>'height')::numeric < 0 then raise exception 'Height cannot be negative.'; end if;
    pos := app_private.layer_positions(v_ply);
    if jsonb_typeof(s->'layers') = 'array' and jsonb_array_length(s->'layers') > 0 then
      if pos is not null and jsonb_array_length(s->'layers') <> array_length(pos, 1) then
        raise exception 'A %-ply board has % layers (% given).', v_ply, array_length(pos, 1), jsonb_array_length(s->'layers');
      end if;
      for l in select * from jsonb_array_elements(s->'layers') loop
        i := i + 1;
        if nullif(l->>'gsm', '') is not null and ((l->>'gsm')::numeric < 40 or (l->>'gsm')::numeric > 600) then raise exception 'Layer %: GSM % looks wrong (40 to 600).', i, l->>'gsm'; end if;
        if nullif(l->>'bf', '') is not null and ((l->>'bf')::numeric < 8 or (l->>'bf')::numeric > 60) then raise exception 'Layer %: BF % looks wrong (8 to 60).', i, l->>'bf'; end if;
      end loop;
    end if;
  end if;

  if pid is null then
    if nullif(trim(pr->>'product_name'), '') is null then raise exception 'Enter the product name.'; end if;
    if s is null then raise exception 'Enter the specification of the new product.'; end if;
    if v_ply is null then raise exception 'Select the ply.'; end if;
    insert into public.products (product_code, product_name, customer_id, product_type, product_category, unit_id, description, hsn_code, remarks,
                                 length, width, height, dimension_unit, ply)
    values ('', trim(pr->>'product_name'), nullif(pr->>'customer_id', '')::uuid, coalesce(nullif(pr->>'product_type', ''), 'box')::public.product_type,
            nullif(trim(pr->>'product_category'), ''), coalesce(nullif(pr->>'unit_id', '')::uuid, (select id from public.units where code = 'NOS')),
            nullif(trim(pr->>'description'), ''),
            coalesce(nullif(trim(pr->>'hsn_code'), ''), app_private.setting_json('sales.hsn_defaults') ->> coalesce(nullif(pr->>'product_type', ''), 'box')),
            nullif(trim(pr->>'remarks'), ''),
            nullif(s->>'length', '')::numeric, nullif(s->>'width', '')::numeric, nullif(s->>'height', '')::numeric, coalesce(nullif(s->>'dimension_unit', ''), 'mm'), v_ply)
    returning * into prod;
    perform set_config('app.spec_command', '', true);
  else
    select * into prod from public.products where id = pid for update;
    if not found then raise exception 'Product not found.'; end if;
    if pr <> '{}'::jsonb then
      update public.products set
        product_name = coalesce(nullif(trim(pr->>'product_name'), ''), product_name),
        customer_id = case when pr ? 'customer_id' then nullif(pr->>'customer_id', '')::uuid else customer_id end,
        product_type = coalesce(nullif(pr->>'product_type', '')::public.product_type, product_type),
        product_category = case when pr ? 'product_category' then nullif(trim(pr->>'product_category'), '') else product_category end,
        unit_id = coalesce(nullif(pr->>'unit_id', '')::uuid, unit_id),
        description = case when pr ? 'description' then nullif(trim(pr->>'description'), '') else description end,
        hsn_code = case when pr ? 'hsn_code' then nullif(trim(pr->>'hsn_code'), '') else hsn_code end,
        remarks = case when pr ? 'remarks' then nullif(trim(pr->>'remarks'), '') else remarks end,
        is_active = coalesce((pr->>'is_active')::boolean, is_active)
      where id = pid returning * into prod;
    end if;
  end if;

  if s is not null then
    if rid is not null then
      select * into rev from public.product_spec_revisions where id = rid and product_id = prod.id for update;
      if not found then raise exception 'Revision not found.'; end if;
      if rev.status <> 'draft' then raise exception 'Revision % is in use and cannot be changed. Save it as a new revision.', rev.revision_no; end if;
    else
      if prod.current_spec_id is not null then
        p := jsonb_set(p, '{change_reason}', to_jsonb(app_private.require_reason(p->>'change_reason', 'make a new specification revision')));
      end if;
      insert into public.product_spec_revisions (product_id, revision_no, layers)
      values (prod.id, coalesce((select max(revision_no) from public.product_spec_revisions where product_id = prod.id), 0) + 1, '[]')
      returning * into rev;
    end if;
    update public.product_spec_revisions set
      box_type = nullif(trim(s->>'box_type'), ''), length = nullif(s->>'length', '')::numeric, width = nullif(s->>'width', '')::numeric,
      height = nullif(s->>'height', '')::numeric, dimension_unit = coalesce(nullif(s->>'dimension_unit', ''), 'mm'), ply = v_ply,
      layers = coalesce(case when jsonb_typeof(s->'layers') = 'array' then s->'layers' end, '[]'::jsonb),
      flute_combination = nullif(upper(trim(s->>'flute_combination')), ''), burst_strength = nullif(s->>'burst_strength', '')::numeric,
      board_weight_gsm = nullif(s->>'board_weight_gsm', '')::numeric, board_thickness_mm = nullif(s->>'board_thickness_mm', '')::numeric,
      deckle_mm = nullif(s->>'deckle_mm', '')::numeric, cutting_length_mm = nullif(s->>'cutting_length_mm', '')::numeric,
      printing_required = coalesce((s->>'printing_required')::boolean, false), printing_colours = nullif(s->>'printing_colours', '')::smallint,
      colour_details = nullif(trim(s->>'colour_details'), ''), design_reference = nullif(trim(s->>'design_reference'), ''),
      joint_type = nullif(s->>'joint_type', ''), die_cut = coalesce((s->>'die_cut')::boolean, false),
      special_instructions = nullif(trim(s->>'special_instructions'), ''), change_reason = coalesce(nullif(trim(p->>'change_reason'), ''), change_reason)
    where id = rev.id returning * into rev;
    if act then perform app_private.activate_spec_revision(rev.id); select * into rev from public.product_spec_revisions where id = rev.id; end if;
  end if;
  return jsonb_build_object('product_id', prod.id, 'revision_id', rev.id, 'revision_no', rev.revision_no, 'status', rev.status);
end $$;

create or replace function public.activate_spec_revision(p_revision_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('products.manage');
  perform app_private.activate_spec_revision(p_revision_id);
end $$;

create or replace function public.delete_spec_draft(p_revision_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('products.manage');
  delete from public.product_spec_revisions where id = p_revision_id and status = 'draft';
  if not found then raise exception 'Only a draft revision can be deleted.'; end if;
end $$;

-- order lines take the product's current revision unless a revision is named (e.g. the one that was quoted);
-- a named revision also supplies the size and board on the line
create or replace function app_private.order_items_spec()
returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.product_spec_revisions%rowtype;
begin
  if new.product_id is null then new.spec_revision_id := null; return new; end if;
  if new.spec_revision_id is null then
    select current_spec_id into new.spec_revision_id from public.products where id = new.product_id;
    return new;
  end if;
  if tg_op = 'INSERT' or new.spec_revision_id is distinct from old.spec_revision_id then
    select * into r from public.product_spec_revisions where id = new.spec_revision_id;
    if not found or r.product_id <> new.product_id then raise exception 'Item %: the specification revision belongs to another product.', new.line_no; end if;
    if r.status = 'draft' then raise exception 'Item %: specification revision % is still a draft.', new.line_no, r.revision_no; end if;
    new.length := r.length; new.width := r.width; new.height := r.height; new.dimension_unit := r.dimension_unit; new.ply := r.ply;
    new.gsm_config := coalesce(r.gsm_config, new.gsm_config); new.bf_config := coalesce(r.bf_config, new.bf_config);
  end if;
  return new;
end $$;
drop trigger if exists c_order_items_spec on public.order_items;
create trigger c_order_items_spec before insert or update on public.order_items for each row execute function app_private.order_items_spec();

create or replace function app_private.jobs_spec_revision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.spec_revision_id is null and new.order_item_id is not null then
    select spec_revision_id into new.spec_revision_id from public.order_items where id = new.order_item_id;
  end if;
  return new;
end $$;
drop trigger if exists c_jobs_spec_revision on public.production_jobs;
create trigger c_jobs_spec_revision before insert on public.production_jobs for each row execute function app_private.jobs_spec_revision();

-- ---------------------------------------------------------------------------
-- Security
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['customer_contacts', 'customer_addresses', 'product_spec_revisions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$I for each row execute function app_private.log_change()', t);
  end loop;
end $$;
create trigger customer_contacts_set_metadata before insert or update on public.customer_contacts for each row execute function app_private.set_row_metadata();
create trigger customer_addresses_set_metadata before insert or update on public.customer_addresses for each row execute function app_private.set_row_metadata();
create policy customer_contacts_select on public.customer_contacts for select to authenticated
  using ((select public.has_permission('customers.view') or public.has_permission('sales.view') or public.has_permission('dispatch.view')));
create policy customer_addresses_select on public.customer_addresses for select to authenticated
  using ((select public.has_permission('customers.view') or public.has_permission('sales.view') or public.has_permission('dispatch.view')));
create policy product_spec_revisions_select on public.product_spec_revisions for select to authenticated
  using ((select public.has_permission('products.view') or public.has_permission('sales.view') or app_private.can_view_planning()));
-- sales people see customers and products through their own permission too
drop policy if exists customers_select_sales on public.customers;
create policy customers_select_sales on public.customers for select to authenticated using ((select public.has_permission('sales.view')));
drop policy if exists products_select_sales on public.products;
create policy products_select_sales on public.products for select to authenticated using ((select public.has_permission('sales.view')));
