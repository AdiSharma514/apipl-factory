-- =============================================================================
-- PHASE 7 (part 2): Quotations and customer price agreements
--  Quotation: Draft → Pending approval → Approved → Sent → Under negotiation → Accepted / Rejected / Expired
--  A revision is a new row with the same number and the next revision number; the old one is kept as "revised".
--  Accepting a quotation records its rates as price agreements. Agreements never change existing orders.
-- =============================================================================

create table public.price_agreements (
  id                 uuid primary key default gen_random_uuid(),
  customer_id        uuid not null references public.customers (id) on delete restrict,
  product_id         uuid not null references public.products (id) on delete restrict,
  plant_id           uuid references public.plants (id) on delete restrict,
  min_quantity       numeric(14, 3) not null default 0 check (min_quantity >= 0),
  rate               numeric(14, 4) not null check (rate > 0),
  effective_from     date not null,
  effective_to       date,
  status             text not null default 'active' check (status in ('active', 'superseded', 'cancelled')),
  source             text not null default 'manual' check (source in ('manual', 'quotation')),
  quotation_id       uuid,
  quotation_item_id  uuid,
  previous_id        uuid references public.price_agreements (id) on delete set null,
  remarks            text,
  change_reason      text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references public.profiles (id) on delete set null,
  updated_by         uuid references public.profiles (id) on delete set null,
  check (effective_to is null or effective_to >= effective_from)
);
create index price_agreements_lookup_idx on public.price_agreements (customer_id, product_id, status, effective_from desc);
create trigger price_agreements_set_metadata before insert or update on public.price_agreements for each row execute function app_private.set_row_metadata();

create table public.quotations (
  id                  uuid primary key default gen_random_uuid(),
  plant_id            uuid not null references public.plants (id) on delete restrict,
  quotation_number    text not null,
  revision_no         integer not null default 0 check (revision_no >= 0),
  root_id             uuid references public.quotations (id) on delete restrict,
  previous_id         uuid references public.quotations (id) on delete restrict,
  customer_id         uuid not null references public.customers (id) on delete restrict,
  contact_id          uuid references public.customer_contacts (id) on delete set null,
  contact_name        text,
  quotation_date      date not null,
  valid_until         date not null,
  subject             text,
  billing_address     text,
  shipping_address    text,
  payment_terms       text,
  delivery_terms      text,
  freight_charges     numeric(14, 2) not null default 0 check (freight_charges >= 0),
  other_charges       numeric(14, 2) not null default 0 check (other_charges >= 0),
  other_charges_label text,
  discount_amount     numeric(14, 2) not null default 0 check (discount_amount >= 0),
  remarks             text,
  terms               text,
  status              text not null default 'draft' check (status in ('draft', 'pending_approval', 'approved', 'sent', 'under_negotiation', 'accepted', 'rejected', 'expired', 'revised', 'cancelled')),
  taxable_value       numeric(14, 2) not null default 0,
  gst_amount          numeric(14, 2) not null default 0,
  grand_total         numeric(14, 2) not null default 0,
  submitted_at        timestamptz, submitted_by uuid references public.profiles (id) on delete set null,
  approved_at         timestamptz, approved_by uuid references public.profiles (id) on delete set null,
  approval_remarks    text,
  sent_at             timestamptz, sent_by uuid references public.profiles (id) on delete set null, sent_via text,
  negotiation_note    text,
  accepted_at         timestamptz, accepted_by uuid references public.profiles (id) on delete set null,
  customer_reference  text,
  rejected_at         timestamptz,
  rejection_reason    text,
  revision_reason     text,
  cancel_reason       text,
  converted_order_id  uuid references public.sales_orders (id) on delete restrict,
  client_request_id   uuid unique,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,
  updated_by          uuid references public.profiles (id) on delete set null,
  check (valid_until >= quotation_date)
);
create unique index quotations_number_key on public.quotations (quotation_number, revision_no);
create unique index quotations_order_key on public.quotations (converted_order_id) where converted_order_id is not null;
create index quotations_customer_idx on public.quotations (customer_id, quotation_date desc);
create trigger quotations_set_metadata before insert or update on public.quotations for each row execute function app_private.set_row_metadata();

create table public.quotation_items (
  id                uuid primary key default gen_random_uuid(),
  quotation_id      uuid not null references public.quotations (id) on delete cascade,
  line_no           integer not null,
  item_category     text not null default 'corrugated_box' check (item_category in ('corrugated_box', 'corrugated_sheet', 'bottom_sheet', 'die_cut_box', 'custom', 'other')),
  product_id        uuid references public.products (id) on delete restrict,
  spec_revision_id  uuid references public.product_spec_revisions (id) on delete restrict,
  description       text not null,
  spec_summary      text,
  hsn_code          text,
  quantity          numeric(14, 3) not null check (quantity > 0),
  unit_id           uuid references public.units (id) on delete restrict,
  basic_rate        numeric(14, 4) not null check (basic_rate >= 0),
  discount_pct      numeric(5, 2) not null default 0 check (discount_pct between 0 and 100),
  freight_per_unit  numeric(14, 4) not null default 0 check (freight_per_unit >= 0),
  final_rate        numeric(14, 4) not null default 0,
  gst_pct           numeric(5, 2) not null check (gst_pct between 0 and 40),
  taxable_value     numeric(14, 2) not null default 0,
  gst_amount        numeric(14, 2) not null default 0,
  total_amount      numeric(14, 2) not null default 0,
  previous_rate     numeric(14, 4),
  agreed_rate       numeric(14, 4),
  remarks           text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references public.profiles (id) on delete set null,
  updated_by        uuid references public.profiles (id) on delete set null
);
create unique index quotation_items_line_key on public.quotation_items (quotation_id, line_no);
create trigger quotation_items_set_metadata before insert or update on public.quotation_items for each row execute function app_private.set_row_metadata();
alter table public.price_agreements add constraint price_agreements_quotation_fkey foreign key (quotation_id) references public.quotations (id) on delete set null;
alter table public.price_agreements add constraint price_agreements_quotation_item_fkey foreign key (quotation_item_id) references public.quotation_items (id) on delete set null;

-- line maths: final rate = basic − discount + freight per unit; taxable = qty × final rate
create or replace function app_private.quotation_items_calc()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.final_rate := round(new.basic_rate * (1 - new.discount_pct / 100) + new.freight_per_unit, 4);
  new.taxable_value := round(new.quantity * new.final_rate, 2);
  new.gst_amount := round(new.taxable_value * new.gst_pct / 100, 2);
  new.total_amount := new.taxable_value + new.gst_amount;
  return new;
end $$;
create trigger a_quotation_items_calc before insert or update on public.quotation_items for each row execute function app_private.quotation_items_calc();

-- totals: lines + freight + other charges − discount; charges are taxed at the highest GST rate on the quotation
create or replace function app_private.quotation_totals(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare q public.quotations%rowtype; lines_taxable numeric; lines_gst numeric; top_gst numeric; extra numeric;
begin
  select * into q from public.quotations where id = p_id;
  select coalesce(sum(taxable_value), 0), coalesce(sum(gst_amount), 0), coalesce(max(gst_pct), 0) into lines_taxable, lines_gst, top_gst
    from public.quotation_items where quotation_id = p_id;
  extra := q.freight_charges + q.other_charges - q.discount_amount;
  if lines_taxable + extra < 0 then raise exception 'The discount is larger than the quotation value.'; end if;
  update public.quotations set taxable_value = round(lines_taxable + extra, 2), gst_amount = round(lines_gst + extra * top_gst / 100, 2),
         grand_total = round(lines_taxable + extra, 2) + round(lines_gst + extra * top_gst / 100, 2)
   where id = p_id;
end $$;

-- a quotation is edited only as a draft; after that it changes status or becomes a new revision
create or replace function app_private.quotations_before()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.quotation_number := old.quotation_number; new.revision_no := old.revision_no; new.plant_id := old.plant_id; new.root_id := old.root_id;
    if old.status in ('accepted', 'rejected', 'revised', 'cancelled', 'expired') and coalesce(current_setting('app.quotation_command', true), '') <> 'on' then
      raise exception 'Quotation % is % and cannot be changed.', old.quotation_number, old.status;
    end if;
  end if;
  if not exists (select 1 from public.customers c where c.id = new.customer_id and (c.customer_status <> 'inactive' or (tg_op = 'UPDATE' and new.customer_id = old.customer_id))) then
    raise exception 'Customer is inactive or does not exist.';
  end if;
  return new;
end $$;
create trigger b_quotations_before before insert or update on public.quotations for each row execute function app_private.quotations_before();

-- ---------------------------------------------------------------------------
-- Price lookups
-- ---------------------------------------------------------------------------
create or replace function app_private.agreed_rate(p_customer uuid, p_product uuid, p_qty numeric, p_date date default null, p_plant uuid default null)
returns numeric language sql stable security definer set search_path = '' as $$
  select a.rate from public.price_agreements a
   where a.customer_id = p_customer and a.product_id = p_product and a.status in ('active', 'superseded')
     and a.effective_from <= coalesce(p_date, app_private.ist_today()) and (a.effective_to is null or a.effective_to >= coalesce(p_date, app_private.ist_today()))
     and a.min_quantity <= coalesce(p_qty, 0) and (a.plant_id is null or a.plant_id = p_plant)
     and a.status <> 'cancelled'
   order by (a.plant_id is not null) desc, a.min_quantity desc, a.effective_from desc, a.created_at desc
   limit 1
$$;

-- what the user needs to see when quoting or ordering: current agreement slabs, last quoted and last ordered rates
create or replace function public.price_context(p_customer uuid, p_product uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.has_permission('quotations.manage') or public.has_permission('orders.manage') or public.has_permission('pricing.view')) then
    raise exception 'You do not have permission to see prices.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'agreement', coalesce((select jsonb_agg(jsonb_build_object('min_quantity', a.min_quantity, 'rate', a.rate, 'effective_from', a.effective_from, 'effective_to', a.effective_to) order by a.min_quantity)
                             from public.price_agreements a
                            where a.customer_id = p_customer and a.product_id = p_product and a.status = 'active'
                              and a.effective_from <= app_private.ist_today() and (a.effective_to is null or a.effective_to >= app_private.ist_today())), '[]'::jsonb),
    'last_quoted', (select jsonb_build_object('rate', i.basic_rate, 'final_rate', i.final_rate, 'discount_pct', i.discount_pct, 'date', q.quotation_date,
                                              'number', q.quotation_number || case when q.revision_no > 0 then ' R' || q.revision_no else '' end, 'status', q.status, 'quantity', i.quantity)
                      from public.quotation_items i join public.quotations q on q.id = i.quotation_id
                     where q.customer_id = p_customer and i.product_id = p_product and q.status not in ('draft', 'cancelled')
                     order by q.quotation_date desc, q.revision_no desc, q.created_at desc limit 1),
    'last_ordered', (select jsonb_build_object('rate', i.rate, 'discount_pct', i.discount_pct, 'date', o.order_date, 'number', o.order_number, 'quantity', i.ordered_quantity)
                       from public.order_items i join public.sales_orders o on o.id = i.sales_order_id
                      where o.customer_id = p_customer and i.product_id = p_product and o.status <> 'cancelled' and i.rate is not null
                      order by o.order_date desc, o.created_at desc limit 1));
end $$;

-- ---------------------------------------------------------------------------
-- Commands: price agreements
-- ---------------------------------------------------------------------------
-- p = {customer_id, product_id, plant_id?, effective_from, effective_to?, remarks, change_reason, slabs: [{min_quantity, rate}]}
create or replace function public.save_price_agreement(p jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  s jsonb; v_from date := coalesce(nullif(p->>'effective_from', '')::date, app_private.ist_today()); v_to date := nullif(p->>'effective_to', '')::date;
  v_cust uuid := (p->>'customer_id')::uuid; v_prod uuid := (p->>'product_id')::uuid; v_plant uuid := nullif(p->>'plant_id', '')::uuid;
  old public.price_agreements%rowtype; n integer := 0; v_min numeric; v_rate numeric; had_old boolean;
begin
  perform app_private.require_permission('pricing.manage');
  if jsonb_typeof(p->'slabs') <> 'array' or jsonb_array_length(p->'slabs') = 0 then raise exception 'Enter at least one rate.'; end if;
  if v_to is not null and v_to < v_from then raise exception 'Effective to is before effective from.'; end if;
  if not exists (select 1 from public.products where id = v_prod) then raise exception 'Product not found.'; end if;
  if not exists (select 1 from public.customers where id = v_cust) then raise exception 'Customer not found.'; end if;
  had_old := exists (select 1 from public.price_agreements a where a.customer_id = v_cust and a.product_id = v_prod and a.status = 'active');
  if had_old then p := jsonb_set(p, '{change_reason}', to_jsonb(app_private.require_reason(p->>'change_reason', 'revise a customer price'))); end if;
  for s in select * from jsonb_array_elements(p->'slabs') loop
    v_min := coalesce(nullif(s->>'min_quantity', '')::numeric, 0); v_rate := nullif(s->>'rate', '')::numeric;
    if v_rate is null or v_rate <= 0 then raise exception 'Each rate must be greater than zero.'; end if;
    perform app_private.supersede_agreement(v_cust, v_prod, v_plant, v_min, v_from);
    insert into public.price_agreements (customer_id, product_id, plant_id, min_quantity, rate, effective_from, effective_to, source, remarks, change_reason, previous_id)
    values (v_cust, v_prod, v_plant, v_min, v_rate, v_from, v_to, 'manual', nullif(trim(p->>'remarks'), ''), nullif(trim(p->>'change_reason'), ''),
            (select a.id from public.price_agreements a where a.customer_id = v_cust and a.product_id = v_prod and a.plant_id is not distinct from v_plant
                and a.min_quantity = v_min and a.status = 'superseded' order by a.updated_at desc limit 1));
    n := n + 1;
  end loop;
  return n;
end $$;

-- the agreement for the same customer / product / plant / slab that is running ends the day before the new one starts
create or replace function app_private.supersede_agreement(p_cust uuid, p_prod uuid, p_plant uuid, p_min numeric, p_from date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.price_agreements a set
    status = 'superseded',
    effective_to = case when a.effective_from >= p_from then a.effective_from else least(coalesce(a.effective_to, p_from - 1), p_from - 1) end
   where a.customer_id = p_cust and a.product_id = p_prod and a.plant_id is not distinct from p_plant and a.min_quantity = p_min and a.status = 'active';
end $$;

create or replace function public.cancel_price_agreement(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('pricing.manage');
  p_reason := app_private.require_reason(p_reason, 'cancel a price agreement');
  update public.price_agreements set status = 'cancelled', change_reason = p_reason where id = p_id and status = 'active';
  if not found then raise exception 'Only a running agreement can be cancelled.'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- Commands: quotations
-- ---------------------------------------------------------------------------
create or replace function app_private.spec_summary(p_rev uuid)
returns text language sql stable security definer set search_path = '' as $$
  select concat_ws(' · ',
    nullif(concat_ws(' × ', trim_scale(r.length)::text, trim_scale(r.width)::text, nullif(trim_scale(r.height)::text, '0')) || ' ' || r.dimension_unit, ' mm'),
    r.ply || ' ply', nullif(r.flute_combination, '') || ' flute', r.box_type,
    'GSM ' || r.gsm_config, 'BF ' || r.bf_config,
    case when r.printing_required then coalesce(r.printing_colours::text || ' colour print', 'printed') end,
    case r.joint_type when 'stitching' then 'stitched' when 'pasting' then 'pasted' when 'stitching_pasting' then 'stitched + pasted' end,
    case when r.die_cut then 'die-cut' end)
  from public.product_spec_revisions r where r.id = p_rev
$$;

-- p_header = {customer_id, contact_id, quotation_date, valid_until, subject, billing_address, shipping_address, payment_terms, delivery_terms,
--             freight_charges, other_charges, other_charges_label, discount_amount, remarks, client_request_id}
-- p_items  = [{item_category, product_id, spec_revision_id, description, quantity, unit_id, basic_rate, discount_pct, freight_per_unit, gst_pct, hsn_code, remarks}]
create or replace function public.save_quotation(p_id uuid, p_header jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  q public.quotations%rowtype; it jsonb; n integer := 0; req uuid := nullif(p_header->>'client_request_id', '')::uuid;
  v_date date := coalesce(nullif(p_header->>'quotation_date', '')::date, app_private.ist_today());
  v_cust uuid := nullif(p_header->>'customer_id', '')::uuid;
  prod public.products%rowtype; rev uuid; v_gst numeric; cust public.customers%rowtype; contact public.customer_contacts%rowtype;
begin
  perform app_private.require_permission('quotations.manage');
  if v_cust is null then raise exception 'Select the customer.'; end if;
  select * into cust from public.customers where id = v_cust;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one item.'; end if;
  if p_id is null and req is not null then
    select * into q from public.quotations where client_request_id = req;
    if found then return q.id; end if;
  end if;
  select * into contact from public.customer_contacts where id = nullif(p_header->>'contact_id', '')::uuid and customer_id = v_cust;

  if p_id is null then
    begin
      insert into public.quotations (plant_id, quotation_number, customer_id, quotation_date, valid_until, client_request_id, terms)
      values (app_private.my_plant(), app_private.next_document_number('QT'), v_cust, v_date,
              coalesce(nullif(p_header->>'valid_until', '')::date, v_date + coalesce((app_private.setting_json('sales.quotation_validity_days') #>> '{}')::integer, 15)),
              req, app_private.setting_json('sales.quotation_terms') #>> '{}')
      returning * into q;
    exception when unique_violation then
      -- the same form submitted twice at the same moment: return the one that won
      select * into q from public.quotations where client_request_id = req;
      if found then return q.id; end if;
      raise;
    end;
    update public.quotations set root_id = q.id where id = q.id;
  else
    select * into q from public.quotations where id = p_id for update;
    if not found or not public.can_access_plant(q.plant_id) then raise exception 'Quotation not found.'; end if;
    if q.status <> 'draft' then raise exception 'Only a draft quotation can be edited. Make a revision to change a % quotation.', replace(q.status, '_', ' '); end if;
  end if;

  update public.quotations set
    customer_id = v_cust, contact_id = contact.id, contact_name = coalesce(contact.contact_name, nullif(trim(p_header->>'contact_name'), ''), cust.contact_person),
    quotation_date = v_date,
    valid_until = coalesce(nullif(p_header->>'valid_until', '')::date, valid_until),
    subject = nullif(trim(p_header->>'subject'), ''),
    billing_address = coalesce(nullif(trim(p_header->>'billing_address'), ''), cust.billing_address),
    shipping_address = coalesce(nullif(trim(p_header->>'shipping_address'), ''), cust.shipping_address),
    payment_terms = coalesce(nullif(trim(p_header->>'payment_terms'), ''), cust.payment_terms),
    delivery_terms = nullif(trim(p_header->>'delivery_terms'), ''),
    freight_charges = coalesce(nullif(p_header->>'freight_charges', '')::numeric, 0), other_charges = coalesce(nullif(p_header->>'other_charges', '')::numeric, 0),
    other_charges_label = nullif(trim(p_header->>'other_charges_label'), ''), discount_amount = coalesce(nullif(p_header->>'discount_amount', '')::numeric, 0),
    remarks = nullif(trim(p_header->>'remarks'), ''),
    terms = coalesce(nullif(trim(p_header->>'terms'), ''), terms)
  where id = q.id;

  delete from public.quotation_items where quotation_id = q.id;
  for it in select * from jsonb_array_elements(p_items) loop
    n := n + 1;
    prod := null; rev := null;
    if nullif(it->>'product_id', '') is not null then
      select * into prod from public.products where id = (it->>'product_id')::uuid;
      if not found then raise exception 'Item %: product not found.', n; end if;
      if prod.customer_id is not null and prod.customer_id <> v_cust then raise exception 'Item %: % belongs to another customer.', n, prod.product_name; end if;
      rev := coalesce(nullif(it->>'spec_revision_id', '')::uuid, prod.current_spec_id);
      if rev is not null and not exists (select 1 from public.product_spec_revisions r where r.id = rev and r.product_id = prod.id and r.status <> 'draft') then
        raise exception 'Item %: choose a current or earlier specification revision of %.', n, prod.product_name;
      end if;
    elsif nullif(trim(it->>'description'), '') is null then
      raise exception 'Item %: choose a product or describe the item.', n;
    end if;
    if coalesce(nullif(it->>'quantity', '')::numeric, 0) <= 0 then raise exception 'Item %: enter the quantity.', n; end if;
    if nullif(it->>'basic_rate', '') is null or (it->>'basic_rate')::numeric < 0 then raise exception 'Item %: enter the basic rate.', n; end if;
    v_gst := coalesce(nullif(it->>'gst_pct', '')::numeric, app_private.default_gst(prod.product_type::text, v_cust));
    insert into public.quotation_items (quotation_id, line_no, item_category, product_id, spec_revision_id, description, spec_summary, hsn_code, quantity, unit_id,
                                        basic_rate, discount_pct, freight_per_unit, gst_pct, previous_rate, agreed_rate, remarks)
    values (q.id, n, coalesce(nullif(it->>'item_category', ''),
                              case prod.product_type when 'sheet' then 'corrugated_sheet' when 'box' then 'corrugated_box' when 'other' then 'other' else 'custom' end),
            prod.id, rev, coalesce(nullif(trim(it->>'description'), ''), prod.product_name),
            coalesce(app_private.spec_summary(rev), nullif(trim(it->>'spec_summary'), '')),
            coalesce(nullif(trim(it->>'hsn_code'), ''), prod.hsn_code, app_private.setting_json('sales.hsn_defaults') ->> coalesce(prod.product_type::text, 'box')),
            (it->>'quantity')::numeric, coalesce(nullif(it->>'unit_id', '')::uuid, prod.unit_id, (select id from public.units where code = 'NOS')),
            (it->>'basic_rate')::numeric, coalesce(nullif(it->>'discount_pct', '')::numeric, 0), coalesce(nullif(it->>'freight_per_unit', '')::numeric, 0), v_gst,
            (public.price_context(v_cust, prod.id) #>> '{last_ordered,rate}')::numeric,
            case when prod.id is not null then app_private.agreed_rate(v_cust, prod.id, (it->>'quantity')::numeric, v_date) end,
            nullif(trim(it->>'remarks'), ''));
  end loop;
  perform app_private.quotation_totals(q.id);
  return q.id;
end $$;

create or replace function app_private.log_comm(p_customer uuid, p_type text, p_channel text, p_subject text, p_message text,
                                                p_quotation uuid default null, p_order uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if to_regclass('public.customer_communications') is null then return; end if;
  execute 'insert into public.customer_communications (customer_id, quotation_id, sales_order_id, comm_type, channel, subject, message, is_system)
           values ($1, $2, $3, $4, $5, $6, $7, true)' using p_customer, p_quotation, p_order, p_type, p_channel, p_subject, p_message;
end $$;

-- p_action: submit | approve | return | send | negotiate | accept | reject | cancel | expire
create or replace function public.quotation_action(p_id uuid, p_action text, p jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  q public.quotations%rowtype; it public.quotation_items%rowtype; today date := app_private.ist_today();
  label text;
begin
  select * into q from public.quotations where id = p_id for update;
  if not found or not public.can_access_plant(q.plant_id) then raise exception 'Quotation not found.'; end if;
  label := q.quotation_number || case when q.revision_no > 0 then ' R' || q.revision_no else '' end;
  perform set_config('app.quotation_command', 'on', true);
  if p_action = 'submit' then
    perform app_private.require_permission('quotations.manage');
    if q.status <> 'draft' then raise exception 'Only a draft can be submitted.'; end if;
    if not exists (select 1 from public.quotation_items where quotation_id = q.id) then raise exception 'Add at least one item.'; end if;
    if q.valid_until < today then raise exception 'Valid until is already past.'; end if;
    update public.quotations set status = 'pending_approval', submitted_at = now(), submitted_by = auth.uid() where id = q.id;
    perform app_private.notify(q.plant_id, 'quotation', 'info', 'Quotation waiting for approval', label || ' · ₹' || to_char(q.grand_total, 'FM99,99,99,990.00'),
                               '/sales/quotations/' || q.id, 'quotations.approve', 'quotation', q.id);
  elsif p_action = 'approve' then
    perform app_private.require_permission('quotations.approve');
    if q.status not in ('pending_approval', 'draft') then raise exception 'Only a quotation waiting for approval can be approved.'; end if;
    if q.valid_until < today then raise exception 'Valid until is already past. Make a revision with a new date.'; end if;
    update public.quotations set status = 'approved', approved_at = now(), approved_by = auth.uid(), approval_remarks = nullif(trim(p->>'remarks'), ''),
           submitted_at = coalesce(submitted_at, now()), submitted_by = coalesce(submitted_by, auth.uid()) where id = q.id;
  elsif p_action = 'return' then
    perform app_private.require_permission('quotations.approve');
    if q.status <> 'pending_approval' then raise exception 'Only a quotation waiting for approval can be sent back.'; end if;
    update public.quotations set status = 'draft', approval_remarks = app_private.require_reason(p->>'remarks', 'send a quotation back') where id = q.id;
  elsif p_action = 'send' then
    perform app_private.require_permission('quotations.manage');
    if q.status not in ('approved', 'sent', 'under_negotiation') then raise exception 'Approve the quotation before sending it.'; end if;
    if q.valid_until < today then raise exception 'This quotation has expired. Make a revision with a new date.'; end if;
    update public.quotations set status = case when q.status = 'under_negotiation' then 'under_negotiation' else 'sent' end,
           sent_at = now(), sent_by = auth.uid(), sent_via = coalesce(nullif(p->>'via', ''), 'other') where id = q.id;
    perform app_private.log_comm(q.customer_id, 'quotation_sent', coalesce(nullif(p->>'via', ''), 'other'), 'Quotation ' || label || ' sent',
                                 nullif(trim(p->>'remarks'), ''), q.id, null);
  elsif p_action = 'negotiate' then
    perform app_private.require_permission('quotations.manage');
    if q.status not in ('sent', 'under_negotiation') then raise exception 'Only a sent quotation can be under negotiation.'; end if;
    update public.quotations set status = 'under_negotiation', negotiation_note = concat_ws(E'\n', negotiation_note, to_char(now() at time zone 'Asia/Kolkata', 'DD-Mon HH24:MI') || ' ' || nullif(trim(p->>'remarks'), '')) where id = q.id;
    perform app_private.log_comm(q.customer_id, 'remark', 'other', 'Negotiation on ' || label, nullif(trim(p->>'remarks'), ''), q.id, null);
  elsif p_action = 'accept' then
    perform app_private.require_permission('quotations.manage');
    if q.status not in ('approved', 'sent', 'under_negotiation') then raise exception 'Only an approved or sent quotation can be accepted.'; end if;
    if q.valid_until < today then raise exception 'This quotation expired on %. Make a revision with a new date.', to_char(q.valid_until, 'DD-Mon-YYYY'); end if;
    update public.quotations set status = 'accepted', accepted_at = now(), accepted_by = auth.uid(), customer_reference = nullif(trim(p->>'customer_reference'), '') where id = q.id;
    -- accepted rates become the customer's agreed price from today
    for it in select * from public.quotation_items where quotation_id = q.id and product_id is not null loop
      perform app_private.supersede_agreement(q.customer_id, it.product_id, null, 0, today);
      insert into public.price_agreements (customer_id, product_id, min_quantity, rate, effective_from, source, quotation_id, quotation_item_id, remarks, previous_id)
      values (q.customer_id, it.product_id, 0, round(it.basic_rate * (1 - it.discount_pct / 100), 4), today, 'quotation', q.id, it.id, 'Accepted on ' || label,
              (select a.id from public.price_agreements a where a.customer_id = q.customer_id and a.product_id = it.product_id and a.plant_id is null and a.min_quantity = 0
                  and a.status = 'superseded' order by a.updated_at desc limit 1));
    end loop;
    perform app_private.log_comm(q.customer_id, 'quotation_accepted', 'other', 'Quotation ' || label || ' accepted',
                                 concat_ws(' · ', 'Customer reference: ' || nullif(trim(p->>'customer_reference'), ''), nullif(trim(p->>'remarks'), '')), q.id, null);
  elsif p_action = 'reject' then
    perform app_private.require_permission('quotations.manage');
    if q.status not in ('approved', 'sent', 'under_negotiation', 'pending_approval') then raise exception 'This quotation cannot be marked rejected.'; end if;
    update public.quotations set status = 'rejected', rejected_at = now(), rejection_reason = app_private.require_reason(p->>'reason', 'record why the customer rejected the quotation') where id = q.id;
    perform app_private.log_comm(q.customer_id, 'remark', 'other', 'Quotation ' || label || ' rejected', p->>'reason', q.id, null);
  elsif p_action = 'cancel' then
    perform app_private.require_permission('quotations.manage');
    if q.status in ('accepted', 'revised', 'cancelled') then raise exception 'A % quotation cannot be cancelled.', q.status; end if;
    update public.quotations set status = 'cancelled', cancel_reason = app_private.require_reason(p->>'reason', 'cancel a quotation') where id = q.id;
  else
    raise exception 'Unknown action %.', p_action;
  end if;
  perform set_config('app.quotation_command', '', true);
end $$;

-- quotations past their date are marked expired (run when quotation lists load)
create or replace function public.expire_quotations()
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not (public.has_permission('sales.view') or public.has_permission('quotations.manage')) then return 0; end if;
  perform set_config('app.quotation_command', 'on', true);
  update public.quotations set status = 'expired'
   where status in ('approved', 'sent', 'under_negotiation', 'pending_approval') and valid_until < app_private.ist_today() and public.can_access_plant(plant_id);
  get diagnostics n = row_count;
  perform set_config('app.quotation_command', '', true);
  return n;
end $$;

-- a revision copies the quotation into a new draft with the next revision number; the old one stays as history
create or replace function public.revise_quotation(p_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare q public.quotations%rowtype; nq uuid; today date := app_private.ist_today();
begin
  perform app_private.require_permission('quotations.manage');
  select * into q from public.quotations where id = p_id for update;
  if not found or not public.can_access_plant(q.plant_id) then raise exception 'Quotation not found.'; end if;
  if q.status in ('draft', 'accepted', 'revised', 'cancelled') then
    raise exception '% quotation cannot be revised.', initcap(q.status);
  end if;
  if exists (select 1 from public.quotations x where x.quotation_number = q.quotation_number and x.revision_no > q.revision_no) then
    raise exception 'A newer revision of % already exists.', q.quotation_number;
  end if;
  p_reason := app_private.require_reason(p_reason, 'revise a quotation');
  insert into public.quotations (plant_id, quotation_number, revision_no, root_id, previous_id, customer_id, contact_id, contact_name, quotation_date, valid_until, subject,
                                 billing_address, shipping_address, payment_terms, delivery_terms, freight_charges, other_charges, other_charges_label, discount_amount,
                                 remarks, terms, revision_reason)
  select plant_id, quotation_number, revision_no + 1, coalesce(root_id, id), id, customer_id, contact_id, contact_name, today,
         greatest(valid_until, today + coalesce((app_private.setting_json('sales.quotation_validity_days') #>> '{}')::integer, 15)), subject,
         billing_address, shipping_address, payment_terms, delivery_terms, freight_charges, other_charges, other_charges_label, discount_amount, remarks, terms, p_reason
    from public.quotations where id = q.id
  returning id into nq;
  insert into public.quotation_items (quotation_id, line_no, item_category, product_id, spec_revision_id, description, spec_summary, hsn_code, quantity, unit_id,
                                      basic_rate, discount_pct, freight_per_unit, gst_pct, previous_rate, agreed_rate, remarks)
  select nq, line_no, item_category, product_id, spec_revision_id, description, spec_summary, hsn_code, quantity, unit_id,
         basic_rate, discount_pct, freight_per_unit, gst_pct, previous_rate, agreed_rate, remarks
    from public.quotation_items where quotation_id = q.id;
  perform app_private.quotation_totals(nq);
  perform set_config('app.quotation_command', 'on', true);
  update public.quotations set status = 'revised' where id = q.id;
  perform set_config('app.quotation_command', '', true);
  return nq;
end $$;
