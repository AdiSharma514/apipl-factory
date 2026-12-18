-- =============================================================================
-- PHASE 7 (part 3): Sales orders, approval, planning link, receipts, credit notes,
-- returns, customer communication, sales views
--  Sales order stage (shown to users) is worked out from real quantities:
--  Draft → Pending approval → Approved → Production planning → In production → Partially ready
--  → Ready for dispatch → Partially dispatched → Fully dispatched → Closed   (or Cancelled)
--  The existing order status (draft / confirmed / …) is kept: planning, production and dispatch use it.
-- =============================================================================

alter table public.sales_orders
  add column if not exists quotation_id uuid references public.quotations (id) on delete restrict,
  add column if not exists billing_address text,
  add column if not exists delivery_address text,
  add column if not exists freight_terms text,
  add column if not exists transport_instructions text,
  add column if not exists approval_status text not null default 'not_submitted' check (approval_status in ('not_submitted', 'pending', 'approved', 'rejected')),
  add column if not exists submitted_at timestamptz,
  add column if not exists submitted_by uuid references public.profiles (id) on delete set null,
  add column if not exists approval_remarks text,
  add column if not exists approval_check jsonb,
  add column if not exists price_override_reason text,
  add column if not exists credit_override_reason text,
  add column if not exists closed_at timestamptz,
  add column if not exists closed_by uuid references public.profiles (id) on delete set null,
  add column if not exists close_reason text,
  add column if not exists client_request_id uuid;
create unique index if not exists sales_orders_quotation_key on public.sales_orders (quotation_id) where quotation_id is not null and status <> 'cancelled';
create unique index if not exists sales_orders_request_key on public.sales_orders (client_request_id) where client_request_id is not null;
update public.sales_orders set approval_status = 'approved' where status <> 'draft' and approval_status = 'not_submitted';

alter table public.order_items
  add column if not exists rate numeric(14, 4) check (rate is null or rate >= 0),
  add column if not exists discount_pct numeric(5, 2) not null default 0 check (discount_pct between 0 and 100),
  add column if not exists gst_pct numeric(5, 2) check (gst_pct is null or gst_pct between 0 and 40),
  add column if not exists freight_amount numeric(14, 2) not null default 0 check (freight_amount >= 0),
  add column if not exists agreed_rate numeric(14, 4),
  add column if not exists hsn_code text,
  add column if not exists cancelled_quantity numeric(14, 3) not null default 0 check (cancelled_quantity >= 0),
  add column if not exists cancel_reason text,
  add column if not exists quotation_item_id uuid references public.quotation_items (id) on delete restrict;
alter table public.order_items drop constraint if exists order_items_cancelled_le_ordered;
alter table public.order_items add constraint order_items_cancelled_le_ordered check (cancelled_quantity <= ordered_quantity);

-- the quantity still wanted on a line
create or replace function app_private.net_ordered(p_item uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select i.ordered_quantity - i.cancelled_quantity from public.order_items i where i.id = p_item
$$;

-- ---------------------------------------------------------------------------
-- Planning uses the quantity net of cancellations
-- ---------------------------------------------------------------------------
do $$
declare src text; n0 text;
begin
  select pg_get_functiondef('public.create_production_jobs(uuid,jsonb,uuid,text)'::regprocedure) into src;
  n0 := src;
  src := replace(src, 'existing_qty + requested > item.ordered_quantity', 'existing_qty + requested > item.ordered_quantity - item.cancelled_quantity');
  src := replace(src, 'existing_qty + requested, item.ordered_quantity using', 'existing_qty + requested, item.ordered_quantity - item.cancelled_quantity using');
  if src = n0 then raise exception 'create_production_jobs not updated'; end if;
  execute src;
end $$;

create or replace view public.v_order_items as
 SELECT i.id, i.sales_order_id, i.line_no, i.product_id, i.description, i.length, i.width, i.height, i.dimension_unit, i.ply, i.gsm_config, i.bf_config,
    i.board_spec, i.ordered_quantity, i.unit_id, i.delivery_date, i.remarks, i.status, i.created_at, i.updated_at, i.created_by, i.updated_by, i.item_type,
    o.order_number, o.status AS order_status, o.customer_id, o.customer_po_number, o.plant_id, c.customer_code, c.customer_name,
    COALESCE(p.product_code, 'CUSTOM SHEET'::text) AS product_code, COALESCE(p.product_name, i.description) AS product_name, u.code AS unit_code,
    COALESCE(js.job_quantity, 0::numeric) AS job_quantity,
    GREATEST(i.ordered_quantity - i.cancelled_quantity - COALESCE(js.job_quantity, 0::numeric), 0::numeric) AS remaining_quantity,
    COALESCE(js.job_count, 0::bigint) AS job_count, COALESCE(js.completed_quantity, 0::numeric) AS completed_quantity,
    i.cancelled_quantity, i.spec_revision_id, (select r.revision_no from public.product_spec_revisions r where r.id = i.spec_revision_id) AS spec_revision_no,
    -- prices only for users who may see them
    case when pr.ok then i.rate end AS rate, case when pr.ok then i.discount_pct end AS discount_pct, case when pr.ok then i.gst_pct end AS gst_pct,
    case when pr.ok then i.freight_amount end AS freight_amount, i.hsn_code, case when pr.ok then i.agreed_rate end AS agreed_rate
   FROM order_items i
     CROSS JOIN LATERAL (select (public.has_permission('pricing.view') or public.has_permission('orders.approve') or public.has_permission('receipts.manage')) AS ok) pr
     JOIN sales_orders o ON o.id = i.sales_order_id
     JOIN customers c ON c.id = o.customer_id
     LEFT JOIN products p ON p.id = i.product_id
     LEFT JOIN units u ON u.id = i.unit_id
     LEFT JOIN LATERAL ( SELECT sum(j.planned_quantity) FILTER (WHERE j.status <> 'cancelled'::job_status) AS job_quantity,
            count(*) FILTER (WHERE j.status <> 'cancelled'::job_status) AS job_count,
            sum(j.planned_quantity) FILTER (WHERE j.status = 'completed'::job_status) AS completed_quantity
           FROM production_jobs j WHERE j.order_item_id = i.id) js ON true
  WHERE app_private.can_view_planning() AND can_access_plant(o.plant_id);

do $$
declare src text; n0 text;
begin
  select 'create or replace view public.v_order_item_dispatch as ' || pg_get_viewdef('public.v_order_item_dispatch'::regclass, true) into src;
  n0 := src;
  src := replace(src, 'GREATEST(oi.ordered_quantity - COALESCE(d.dispatched, 0::numeric), 0::numeric)', 'GREATEST(oi.ordered_quantity - oi.cancelled_quantity - COALESCE(d.dispatched, 0::numeric), 0::numeric)');
  src := replace(src, 'WHEN COALESCE(d.dispatched, 0::numeric) >= oi.ordered_quantity THEN', 'WHEN COALESCE(d.dispatched, 0::numeric) >= oi.ordered_quantity - oi.cancelled_quantity THEN');
  if src = n0 then raise exception 'v_order_item_dispatch not updated'; end if;
  execute src;
end $$;

-- ---------------------------------------------------------------------------
-- Sales order save (replaces the planning version; same rules, plus prices, addresses and duplicates guard)
-- ---------------------------------------------------------------------------
create or replace function public.save_sales_order(p_order_id uuid, p_header jsonb, p_items jsonb, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  ord public.sales_orders%rowtype; v_id uuid; item jsonb; keep_ids uuid[] := '{}'; next_line integer; old_snapshot jsonb;
  existing public.order_items%rowtype; cnt integer; req uuid := nullif(p_header->>'client_request_id', '')::uuid;
  cust public.customers%rowtype; prod public.products%rowtype; v_rate numeric; v_gst numeric; v_qty numeric; commercial_change boolean := false;
  v_date date;
begin
  perform app_private.require_permission('orders.manage');
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'An order needs at least one product.'; end if;
  if p_order_id is null and req is not null then
    select * into ord from public.sales_orders where client_request_id = req;
    if found then return ord.id; end if;   -- the same form submitted twice
  end if;
  select * into cust from public.customers where id = nullif(p_header->>'customer_id', '')::uuid;
  if not found then raise exception 'Select the customer.'; end if;
  v_date := coalesce(nullif(p_header->>'order_date', '')::date, app_private.ist_today());

  if p_order_id is null then
    begin
    insert into public.sales_orders (customer_id, customer_po_number, po_date, order_date, delivery_date, payment_terms, remarks, client_request_id,
                                     billing_address, delivery_address, freight_terms, transport_instructions)
    values (cust.id, trim(p_header->>'customer_po_number'), nullif(p_header->>'po_date', '')::date, v_date,
            nullif(p_header->>'delivery_date', '')::date, coalesce(nullif(trim(p_header->>'payment_terms'), ''), cust.payment_terms), nullif(trim(p_header->>'remarks'), ''), req,
            coalesce(nullif(trim(p_header->>'billing_address'), ''), cust.billing_address, cust.shipping_address), coalesce(nullif(trim(p_header->>'delivery_address'), ''), cust.shipping_address, cust.billing_address),
            coalesce(nullif(trim(p_header->>'freight_terms'), ''), cust.freight_terms), nullif(trim(p_header->>'transport_instructions'), ''))
    returning * into ord;
    exception when unique_violation then
      select * into ord from public.sales_orders where client_request_id = req;
      if found and req is not null then return ord.id; end if;
      raise;
    end;
    v_id := ord.id;
  else
    select * into ord from public.sales_orders where id = p_order_id for update;
    if not found or not public.can_access_plant(ord.plant_id) then raise exception 'Order not found.'; end if;
    if ord.status in ('completed', 'cancelled') or ord.closed_at is not null then raise exception 'A % order cannot be edited.', case when ord.closed_at is not null then 'closed' else ord.status::text end; end if;
    if ord.status <> 'draft' then p_reason := app_private.require_reason(p_reason, 'edit an approved order'); end if;
    v_id := ord.id;
    select jsonb_build_object('header', to_jsonb(o) - 'created_at' - 'updated_at' - 'created_by' - 'updated_by',
                              'items', (select jsonb_agg(to_jsonb(i) - 'created_at' - 'updated_at' - 'created_by' - 'updated_by' order by line_no)
                                          from public.order_items i where i.sales_order_id = o.id))
      into old_snapshot from public.sales_orders o where o.id = v_id;
    update public.sales_orders set
      customer_id = cust.id, customer_po_number = trim(p_header->>'customer_po_number'), po_date = nullif(p_header->>'po_date', '')::date,
      order_date = coalesce(nullif(p_header->>'order_date', '')::date, order_date), delivery_date = nullif(p_header->>'delivery_date', '')::date,
      payment_terms = nullif(trim(p_header->>'payment_terms'), ''), remarks = nullif(trim(p_header->>'remarks'), ''),
      billing_address = case when p_header ? 'billing_address' then nullif(trim(p_header->>'billing_address'), '') else billing_address end,
      delivery_address = case when p_header ? 'delivery_address' then nullif(trim(p_header->>'delivery_address'), '') else delivery_address end,
      freight_terms = case when p_header ? 'freight_terms' then nullif(trim(p_header->>'freight_terms'), '') else freight_terms end,
      transport_instructions = case when p_header ? 'transport_instructions' then nullif(trim(p_header->>'transport_instructions'), '') else transport_instructions end,
      -- a changed order waits for approval again
      approval_status = case when approval_status in ('pending', 'rejected') then 'not_submitted' else approval_status end
    where id = v_id;
  end if;

  select coalesce(max(line_no), 0) into next_line from public.order_items where sales_order_id = v_id;
  for item in select * from jsonb_array_elements(p_items) loop
    if nullif(item->>'product_id', '') is null and coalesce(item->>'item_type', '') <> 'sheet' then raise exception 'Every item needs a product (or mark it as a custom sheet).'; end if;
    v_qty := coalesce(nullif(item->>'ordered_quantity', '')::numeric, 0);
    if v_qty <= 0 then raise exception 'Ordered quantity must be greater than zero.'; end if;
    prod := null;
    if nullif(item->>'product_id', '') is not null then select * into prod from public.products where id = (item->>'product_id')::uuid; end if;
    -- price: as entered, else the customer's agreed price
    v_rate := coalesce(nullif(item->>'rate', '')::numeric, case when prod.id is not null then app_private.agreed_rate(cust.id, prod.id, v_qty, v_date, ord.plant_id) end);
    v_gst := coalesce(nullif(item->>'gst_pct', '')::numeric, app_private.default_gst(coalesce(prod.product_type::text, item->>'item_type', 'box'), cust.id));

    if nullif(item->>'id', '') is not null then
      select * into existing from public.order_items where id = (item->>'id')::uuid and sales_order_id = v_id;
      if not found then raise exception 'Item does not belong to this order.'; end if;
      -- a form that does not carry prices (e.g. the planning screen) keeps the line's commercial values
      if not (item ? 'rate') then v_rate := coalesce(existing.rate, v_rate); end if;
      if not (item ? 'gst_pct') then v_gst := coalesce(existing.gst_pct, v_gst); end if;
      if not (item ? 'discount_pct') then item := item || jsonb_build_object('discount_pct', existing.discount_pct); end if;
      if not (item ? 'freight_amount') then item := item || jsonb_build_object('freight_amount', existing.freight_amount); end if;
      if not (item ? 'hsn_code') then item := item || jsonb_build_object('hsn_code', existing.hsn_code); end if;
      if ord.status <> 'draft' and (v_rate is distinct from existing.rate or coalesce(nullif(item->>'discount_pct', '')::numeric, 0) <> existing.discount_pct) then commercial_change := true; end if;
      update public.order_items set
        product_id = prod.id, item_type = coalesce(nullif(item->>'item_type', '')::public.product_type, item_type),
        -- fields the form did not send are kept as they are
        description = case when item ? 'description' then nullif(trim(item->>'description'), '') else description end,
        length = case when item ? 'length' then nullif(item->>'length', '')::numeric else length end,
        width = case when item ? 'width' then nullif(item->>'width', '')::numeric else width end,
        height = case when item ? 'height' then nullif(item->>'height', '')::numeric else height end,
        dimension_unit = coalesce(nullif(item->>'dimension_unit', ''), dimension_unit, 'mm'), ply = coalesce(nullif(item->>'ply', '')::smallint, ply),
        gsm_config = case when item ? 'gsm_config' then nullif(trim(item->>'gsm_config'), '') else gsm_config end,
        bf_config = case when item ? 'bf_config' then nullif(trim(item->>'bf_config'), '') else bf_config end,
        board_spec = case when item ? 'board_spec' then nullif(trim(item->>'board_spec'), '') else board_spec end,
        ordered_quantity = v_qty, unit_id = case when item ? 'unit_id' then nullif(item->>'unit_id', '')::uuid else unit_id end,
        delivery_date = case when item ? 'delivery_date' then nullif(item->>'delivery_date', '')::date else delivery_date end,
        remarks = case when item ? 'remarks' then nullif(trim(item->>'remarks'), '') else remarks end, status = 'open',
        spec_revision_id = coalesce(nullif(item->>'spec_revision_id', '')::uuid, case when prod.id is distinct from existing.product_id then null else spec_revision_id end),
        rate = v_rate, discount_pct = coalesce(nullif(item->>'discount_pct', '')::numeric, 0), gst_pct = v_gst,
        freight_amount = coalesce(nullif(item->>'freight_amount', '')::numeric, 0), hsn_code = coalesce(nullif(trim(item->>'hsn_code'), ''), prod.hsn_code, hsn_code),
        agreed_rate = case when prod.id is not null then app_private.agreed_rate(cust.id, prod.id, v_qty, v_date, ord.plant_id) end
      where id = existing.id;
      keep_ids := keep_ids || existing.id;
    else
      next_line := next_line + 1;
      if ord.status <> 'draft' then commercial_change := true; end if;
      insert into public.order_items (sales_order_id, line_no, item_type, product_id, description, length, width, height, dimension_unit, ply, gsm_config, bf_config,
                                      board_spec, ordered_quantity, unit_id, delivery_date, remarks, spec_revision_id, rate, discount_pct, gst_pct, freight_amount,
                                      hsn_code, agreed_rate, quotation_item_id)
      values (v_id, next_line, coalesce(nullif(item->>'item_type', '')::public.product_type, 'box'), prod.id, nullif(trim(item->>'description'), ''),
              nullif(item->>'length', '')::numeric, nullif(item->>'width', '')::numeric, nullif(item->>'height', '')::numeric, nullif(item->>'dimension_unit', ''),
              nullif(item->>'ply', '')::smallint, nullif(trim(item->>'gsm_config'), ''), nullif(trim(item->>'bf_config'), ''), nullif(trim(item->>'board_spec'), ''),
              v_qty, nullif(item->>'unit_id', '')::uuid, nullif(item->>'delivery_date', '')::date, nullif(trim(item->>'remarks'), ''),
              nullif(item->>'spec_revision_id', '')::uuid, v_rate, coalesce(nullif(item->>'discount_pct', '')::numeric, 0), v_gst,
              coalesce(nullif(item->>'freight_amount', '')::numeric, 0),
              coalesce(nullif(trim(item->>'hsn_code'), ''), prod.hsn_code, app_private.setting_json('sales.hsn_defaults') ->> coalesce(item->>'item_type', 'box')),
              case when prod.id is not null then app_private.agreed_rate(cust.id, prod.id, v_qty, v_date, ord.plant_id) end,
              nullif(item->>'quotation_item_id', '')::uuid)
      returning id into existing.id;
      keep_ids := keep_ids || existing.id;
    end if;
  end loop;
  if commercial_change then perform app_private.require_permission('orders.approve'); end if;

  for existing in select * from public.order_items where sales_order_id = v_id and not (id = any(keep_ids)) and status = 'open' loop
    if exists (select 1 from public.production_jobs j where j.order_item_id = existing.id) then
      raise exception 'Item % (%) has production jobs and cannot be removed.', existing.line_no, existing.description;
    end if;
    if ord.status = 'draft' or p_order_id is null then delete from public.order_items where id = existing.id;
    else update public.order_items set status = 'cancelled' where id = existing.id; end if;
  end loop;
  select count(*) into cnt from public.order_items where sales_order_id = v_id and status = 'open';
  if cnt = 0 then raise exception 'An order needs at least one product.'; end if;

  perform app_private.log_planning_change('sales_order', v_id, case when p_order_id is null then 'created' else 'edited' end, old_snapshot,
    (select jsonb_build_object('header', to_jsonb(o) - 'created_at' - 'updated_at' - 'created_by' - 'updated_by',
                               'items', (select jsonb_agg(to_jsonb(i) - 'created_at' - 'updated_at' - 'created_by' - 'updated_by' order by line_no)
                                           from public.order_items i where i.sales_order_id = o.id))
       from public.sales_orders o where o.id = v_id),
    p_reason, null, v_id, ord.plant_id);
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Money: line amounts, dispatched sales, customer outstanding
-- ---------------------------------------------------------------------------
create or replace function app_private.line_taxable(p_qty numeric, p_rate numeric, p_disc numeric, p_freight numeric, p_ordered numeric)
returns numeric language sql immutable as $$
  select round(coalesce(p_qty, 0) * coalesce(p_rate, 0) * (1 - coalesce(p_disc, 0) / 100)
               + case when coalesce(p_ordered, 0) > 0 then coalesce(p_freight, 0) * coalesce(p_qty, 0) / p_ordered else 0 end, 2)
$$;

-- value of an order (quantity net of cancellations), incl. GST
create or replace function app_private.order_value(p_order uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(t + round(t * coalesce(i.gst_pct, 0) / 100, 2)), 0)
    from public.order_items i
    cross join lateral (select app_private.line_taxable(i.ordered_quantity - i.cancelled_quantity, i.rate, i.discount_pct, i.freight_amount, i.ordered_quantity) t) x
   where i.sales_order_id = p_order and i.status = 'open'
$$;

create table public.customer_receipts (
  id              uuid primary key default gen_random_uuid(),
  receipt_number  text not null,
  plant_id        uuid not null references public.plants (id) on delete restrict,
  customer_id     uuid not null references public.customers (id) on delete restrict,
  receipt_date    date not null,
  amount          numeric(14, 2) not null check (amount > 0),
  mode            text not null check (mode in ('bank_transfer', 'cheque', 'cash', 'upi', 'other')),
  reference       text,
  sales_order_id  uuid references public.sales_orders (id) on delete set null,
  remarks         text,
  status          text not null default 'recorded' check (status in ('recorded', 'cancelled')),
  cancel_reason   text,
  client_request_id uuid unique,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null, updated_by uuid references public.profiles (id) on delete set null
);
create unique index customer_receipts_number_key on public.customer_receipts (receipt_number);
create index customer_receipts_customer_idx on public.customer_receipts (customer_id, receipt_date);
create trigger customer_receipts_set_metadata before insert or update on public.customer_receipts for each row execute function app_private.set_row_metadata();

create table public.credit_notes (
  id               uuid primary key default gen_random_uuid(),
  credit_note_number text not null,
  plant_id         uuid not null references public.plants (id) on delete restrict,
  customer_id      uuid not null references public.customers (id) on delete restrict,
  return_id        uuid references public.customer_returns (id) on delete restrict,
  sales_order_id   uuid references public.sales_orders (id) on delete set null,
  note_date        date not null,
  taxable_value    numeric(14, 2) not null check (taxable_value > 0),
  gst_pct          numeric(5, 2) not null default 0 check (gst_pct between 0 and 40),
  gst_amount       numeric(14, 2) not null default 0,
  total_amount     numeric(14, 2) not null default 0,
  reason           text not null,
  status           text not null default 'pending_approval' check (status in ('pending_approval', 'approved', 'cancelled')),
  approved_by      uuid references public.profiles (id) on delete set null,
  approved_at      timestamptz,
  cancel_reason    text,
  client_request_id uuid unique,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null, updated_by uuid references public.profiles (id) on delete set null
);
create unique index credit_notes_number_key on public.credit_notes (credit_note_number);
create trigger credit_notes_set_metadata before insert or update on public.credit_notes for each row execute function app_private.set_row_metadata();

-- every dispatched (or reversed) quantity, valued at the order line price
create or replace view public.v_sales_dispatch_lines as
select t.id as transaction_id, t.transaction_number, t.plant_id, (t.transaction_date at time zone 'Asia/Kolkata')::date as sale_date,
       t.customer_id, c.customer_name, so.id as sales_order_id, so.order_number, i.id as order_item_id, i.line_no, i.product_id,
       coalesce(p.product_name, i.description) as product_name, p.product_category, i.item_type, t.loading_session_id, ls.loading_number,
       t.quantity, u.code as unit_code, i.rate, i.discount_pct, i.gst_pct,
       app_private.line_taxable(t.quantity, i.rate, i.discount_pct, i.freight_amount, i.ordered_quantity) as taxable_value,
       round(app_private.line_taxable(t.quantity, i.rate, i.discount_pct, i.freight_amount, i.ordered_quantity) * coalesce(i.gst_pct, 0) / 100, 2) as gst_amount,
       app_private.line_taxable(t.quantity, i.rate, i.discount_pct, i.freight_amount, i.ordered_quantity)
         + round(app_private.line_taxable(t.quantity, i.rate, i.discount_pct, i.freight_amount, i.ordered_quantity) * coalesce(i.gst_pct, 0) / 100, 2) as total_value
  from public.fg_transactions t
  join public.dispatch_items di on di.id = t.dispatch_item_id
  join public.order_items i on i.id = di.order_item_id
  join public.sales_orders so on so.id = i.sales_order_id
  join public.customers c on c.id = t.customer_id
  left join public.products p on p.id = i.product_id
  left join public.units u on u.id = i.unit_id
  left join public.loading_sessions ls on ls.id = t.loading_session_id
 where t.stock_status = 'dispatched' and t.transaction_type in ('DISPATCH', 'DISPATCH_REVERSAL')
   and (public.has_permission('pricing.view') or public.has_permission('receipts.manage')) and public.can_access_plant(t.plant_id);

-- customer balance from the base tables (used by approval checks whatever the approver may see)
-- outstanding = opening balance + dispatched value − receipts − approved credit notes
-- overdue: what is still unpaid out of sales older than the credit period (oldest first)
create or replace function app_private.customer_balance(p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.customers%rowtype; sales numeric; sales_due numeric; last_sale date; rec numeric; last_rec date; cred numeric; open_val numeric;
begin
  select * into c from public.customers where id = p_customer;
  select coalesce(sum(x.t + round(x.t * coalesce(i.gst_pct, 0) / 100, 2)), 0),
         coalesce(sum(x.t + round(x.t * coalesce(i.gst_pct, 0) / 100, 2)) filter (where (t.transaction_date at time zone 'Asia/Kolkata')::date < app_private.ist_today() - coalesce(c.credit_period_days, 0)), 0),
         max((t.transaction_date at time zone 'Asia/Kolkata')::date)
    into sales, sales_due, last_sale
    from public.fg_transactions t
    join public.dispatch_items di on di.id = t.dispatch_item_id
    join public.order_items i on i.id = di.order_item_id
    cross join lateral (select app_private.line_taxable(t.quantity, i.rate, i.discount_pct, i.freight_amount, i.ordered_quantity) t) x
   where t.customer_id = p_customer and t.stock_status = 'dispatched' and t.transaction_type in ('DISPATCH', 'DISPATCH_REVERSAL');  -- returns reach the balance only through a credit note
  select coalesce(sum(amount), 0), max(receipt_date) into rec, last_rec from public.customer_receipts where customer_id = p_customer and status = 'recorded';
  select coalesce(sum(total_amount), 0) into cred from public.credit_notes where customer_id = p_customer and status = 'approved';
  -- approved, not yet dispatched part of open orders (credit exposure)
  select coalesce(sum(app_private.order_value(o.id) * greatest(0, 1 - coalesce(dq.disp, 0) / nullif(dq.net, 0))), 0) into open_val
    from public.sales_orders o
    left join lateral (select sum(i.ordered_quantity - i.cancelled_quantity) net,
                              (select coalesce(sum(t.quantity), 0) from public.fg_transactions t join public.dispatch_items di on di.id = t.dispatch_item_id
                                 join public.order_items i2 on i2.id = di.order_item_id where i2.sales_order_id = o.id and t.stock_status = 'dispatched' and t.transaction_type in ('DISPATCH', 'DISPATCH_REVERSAL')) disp
                         from public.order_items i where i.sales_order_id = o.id and i.status = 'open') dq on true
   where o.customer_id = p_customer and o.status not in ('draft', 'cancelled') and o.closed_at is null;
  return jsonb_build_object('opening', c.opening_balance, 'sales', sales, 'receipts', rec, 'credit_notes', cred,
    'outstanding', c.opening_balance + sales - rec - cred, 'overdue', greatest(0, c.opening_balance + sales_due - rec - cred),
    'open_order_value', open_val, 'last_sale_date', last_sale, 'last_receipt_date', last_rec);
end $$;

create or replace view public.v_customer_outstanding as
select c.id as customer_id, c.customer_code, c.customer_name, c.customer_status, c.credit_limit, c.credit_period_days, c.opening_balance,
       (b->>'sales')::numeric as sales_value, (b->>'receipts')::numeric as receipts, (b->>'credit_notes')::numeric as credit_notes,
       (b->>'outstanding')::numeric as outstanding, (b->>'overdue')::numeric as overdue, (b->>'open_order_value')::numeric as open_order_value,
       (b->>'last_sale_date')::date as last_sale_date, (b->>'last_receipt_date')::date as last_receipt_date
  from public.customers c cross join lateral app_private.customer_balance(c.id) b
 where public.has_permission('pricing.view') or public.has_permission('receipts.manage') or public.has_permission('credit_notes.approve');

-- ---------------------------------------------------------------------------
-- Order checks and approval
-- ---------------------------------------------------------------------------
-- errors stop the order; warnings (price below agreement, credit limit) need an authorised person and a reason
create or replace function app_private.order_checks(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  o public.sales_orders%rowtype; c public.customers%rowtype; i record; errs jsonb := '[]'; warns jsonb := '[]';
  v_value numeric; v_out numeric := 0; v_open numeric := 0; agreed numeric; rev record; n integer := 0;
begin
  select * into o from public.sales_orders where id = p_order;
  select * into c from public.customers where id = o.customer_id;
  if c.customer_status = 'inactive' then errs := errs || jsonb_build_object('code', 'customer', 'message', format('%s is inactive.', c.customer_name)); end if;
  if c.customer_status = 'on_hold' then errs := errs || jsonb_build_object('code', 'customer', 'message', format('%s is on hold%s.', c.customer_name, coalesce(': ' || c.status_reason, ''))); end if;
  if nullif(trim(coalesce(o.billing_address, c.billing_address, c.shipping_address, '')), '') is null then errs := errs || jsonb_build_object('code', 'address', 'message', 'Billing address is missing.'); end if;
  if nullif(trim(coalesce(o.delivery_address, c.shipping_address, c.billing_address, '')), '') is null then errs := errs || jsonb_build_object('code', 'address', 'message', 'Delivery address is missing.'); end if;
  if nullif(trim(o.customer_po_number), '') is null then errs := errs || jsonb_build_object('code', 'po', 'message', 'Customer PO number is missing.'); end if;
  for i in select x.*, p.product_name, p.is_active as product_active from public.order_items x left join public.products p on p.id = x.product_id
            where x.sales_order_id = p_order and x.status = 'open' order by x.line_no loop
    n := n + 1;
    if i.product_id is not null then
      select r.status, r.revision_no into rev from public.product_spec_revisions r where r.id = i.spec_revision_id;
      if rev is null then errs := errs || jsonb_build_object('code', 'spec', 'message', format('Item %s (%s) has no product specification.', i.line_no, i.product_name));
      elsif rev.status = 'draft' then errs := errs || jsonb_build_object('code', 'spec', 'message', format('Item %s: specification revision %s is still a draft.', i.line_no, rev.revision_no)); end if;
    end if;
    if coalesce(i.length, 0) <= 0 or coalesce(i.width, 0) <= 0 or (i.item_type in ('box', 'tray', 'top', 'bottom') and coalesce(i.height, 0) <= 0) then
      errs := errs || jsonb_build_object('code', 'size', 'message', format('Item %s: size %s is not complete.', i.line_no,
                       concat_ws(' × ', coalesce(trim_scale(i.length)::text, '?'), coalesce(trim_scale(i.width)::text, '?'), case when i.item_type <> 'sheet' then coalesce(trim_scale(i.height)::text, '?') end)));
    end if;
    if i.rate is null or i.rate <= 0 then errs := errs || jsonb_build_object('code', 'price', 'message', format('Item %s (%s) has no price.', i.line_no, coalesce(i.product_name, i.description)));
    elsif i.product_id is not null then
      agreed := app_private.agreed_rate(o.customer_id, i.product_id, i.ordered_quantity, o.order_date, o.plant_id);
      if agreed is not null and round(i.rate * (1 - i.discount_pct / 100), 4) < agreed then
        warns := warns || jsonb_build_object('code', 'price', 'message', format('Item %s: ₹%s is below the agreed price ₹%s.', i.line_no,
                            to_char(round(i.rate * (1 - i.discount_pct / 100), 2), 'FM99,99,990.00'), to_char(agreed, 'FM99,99,990.00')));
      end if;
    end if;
    if coalesce(i.delivery_date, o.delivery_date) is null then errs := errs || jsonb_build_object('code', 'delivery', 'message', format('Item %s has no delivery date.', i.line_no));
    elsif coalesce(i.delivery_date, o.delivery_date) < o.order_date then errs := errs || jsonb_build_object('code', 'delivery', 'message', format('Item %s: delivery date is before the order date.', i.line_no)); end if;
    if i.product_id is not null and not i.product_active then errs := errs || jsonb_build_object('code', 'product', 'message', format('Item %s: %s is inactive.', i.line_no, i.product_name)); end if;
  end loop;
  if n = 0 then errs := errs || jsonb_build_object('code', 'items', 'message', 'The order has no items.'); end if;
  v_value := app_private.order_value(p_order);
  if c.credit_limit is not null then
    select (b->>'outstanding')::numeric, (b->>'open_order_value')::numeric into v_out, v_open from app_private.customer_balance(c.id) b;
    if o.status <> 'draft' then v_open := greatest(0, v_open - v_value); end if;
    if v_out + v_open + v_value > c.credit_limit then
      warns := warns || jsonb_build_object('code', 'credit', 'message', format('Credit limit ₹%s exceeded: outstanding ₹%s + open orders ₹%s + this order ₹%s = ₹%s.',
                         to_char(c.credit_limit, 'FM99,99,99,990'), to_char(v_out, 'FM99,99,99,990'), to_char(v_open, 'FM99,99,99,990'),
                         to_char(v_value, 'FM99,99,99,990'), to_char(v_out + v_open + v_value, 'FM99,99,99,990')));
    end if;
  end if;
  return jsonb_build_object('errors', errs, 'warnings', warns, 'order_value', v_value, 'outstanding', v_out, 'open_orders', v_open, 'credit_limit', c.credit_limit,
                            'checked_at', now());
end $$;

create or replace function public.check_sales_order(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app_private.require_any(array['orders.manage', 'orders.approve', 'sales.view']);
  if not exists (select 1 from public.sales_orders o where o.id = p_order and public.can_access_plant(o.plant_id)) then raise exception 'Order not found.'; end if;
  return app_private.order_checks(p_order) || jsonb_build_object('approval_limit', app_private.my_approval_limit());
end $$;

-- the highest order value the user's role may approve (null = no limit)
create or replace function app_private.my_approval_limit()
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare r text := public.current_role_code(); lim jsonb := app_private.setting_json('sales.approval_limits', '{}'::jsonb);
begin
  if r = 'super_admin' or r is null or not (lim ? r) or jsonb_typeof(lim->r) = 'null' then return null; end if;
  return (lim->>r)::numeric;
end $$;

create or replace function public.submit_sales_order(p_order uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.sales_orders%rowtype; chk jsonb;
begin
  perform app_private.require_permission('orders.manage');
  select * into o from public.sales_orders where id = p_order for update;
  if not found or not public.can_access_plant(o.plant_id) then raise exception 'Order not found.'; end if;
  if o.status <> 'draft' then raise exception 'Only a draft order can be sent for approval.'; end if;
  chk := app_private.order_checks(p_order);
  -- orders made by applying a corrugation plan (already an approver's action) are approved for production;
  -- missing prices and addresses stay on record as pending commercial details
  if coalesce(current_setting('app.plan_apply', true), '') = 'on' then
    chk := jsonb_build_object('errors', '[]'::jsonb, 'warnings', (chk->'warnings') || (chk->'errors'), 'order_value', chk->'order_value', 'plan_apply', true);
    update public.sales_orders set status = 'confirmed', confirmed_at = now(), confirmed_by = auth.uid(), approval_status = 'approved',
           approval_remarks = 'Approved from a corrugation plan' || case when jsonb_array_length(chk->'warnings') > 0 then ' — commercial details pending' else '' end,
           approval_check = chk, submitted_at = coalesce(submitted_at, now()), submitted_by = coalesce(submitted_by, auth.uid())
     where id = p_order;
    perform app_private.log_planning_change('sales_order', p_order, 'status', jsonb_build_object('status', o.status), jsonb_build_object('status', 'confirmed'),
      'Approved from a corrugation plan', null, p_order, o.plant_id);
    return chk;
  end if;
  if jsonb_array_length(chk->'errors') > 0 then
    raise exception 'Fix before sending for approval: %', (select string_agg(e->>'message', ' ') from jsonb_array_elements(chk->'errors') e);
  end if;
  update public.sales_orders set approval_status = 'pending', submitted_at = now(), submitted_by = auth.uid(), approval_check = chk where id = p_order;
  perform app_private.notify(o.plant_id, 'order_submitted', 'info', format('Sales order %s to approve', o.order_number),
    format('%s · ₹%s', (select customer_name from public.customers where id = o.customer_id), to_char((chk->>'order_value')::numeric, 'FM99,99,99,990')),
    '/sales/orders/' || o.id, 'orders.approve', 'sales_order', o.id);
  return chk;
end $$;

-- approval: checks, approval limit, overrides; the order becomes "confirmed" for planning
create or replace function app_private.approve_order(p_order uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.sales_orders%rowtype; chk jsonb; w jsonb; lim numeric; pr text; cr text;
begin
  perform app_private.require_permission('orders.approve');
  select * into o from public.sales_orders where id = p_order for update;
  if not found or not public.can_access_plant(o.plant_id) then raise exception 'Order not found.'; end if;
  if o.status <> 'draft' then raise exception 'Only a draft order can be approved.'; end if;
  chk := app_private.order_checks(p_order);
  -- orders made by applying a corrugation plan (already an approver's action) are approved for production;
  -- missing prices and addresses stay on record as pending commercial details
  if coalesce(current_setting('app.plan_apply', true), '') = 'on' then
    chk := jsonb_build_object('errors', '[]'::jsonb, 'warnings', (chk->'warnings') || (chk->'errors'), 'order_value', chk->'order_value', 'plan_apply', true);
    update public.sales_orders set status = 'confirmed', confirmed_at = now(), confirmed_by = auth.uid(), approval_status = 'approved',
           approval_remarks = 'Approved from a corrugation plan' || case when jsonb_array_length(chk->'warnings') > 0 then ' — commercial details pending' else '' end,
           approval_check = chk, submitted_at = coalesce(submitted_at, now()), submitted_by = coalesce(submitted_by, auth.uid())
     where id = p_order;
    perform app_private.log_planning_change('sales_order', p_order, 'status', jsonb_build_object('status', o.status), jsonb_build_object('status', 'confirmed'),
      'Approved from a corrugation plan', null, p_order, o.plant_id);
    return chk;
  end if;
  if jsonb_array_length(chk->'errors') > 0 then
    raise exception 'Cannot approve: %', (select string_agg(e->>'message', ' ') from jsonb_array_elements(chk->'errors') e);
  end if;
  lim := app_private.my_approval_limit();
  if lim is not null and (chk->>'order_value')::numeric > lim then
    raise exception 'This order is ₹% and your approval limit is ₹%. A user with a higher limit must approve it.',
      to_char((chk->>'order_value')::numeric, 'FM99,99,99,990'), to_char(lim, 'FM99,99,99,990') using errcode = '42501';
  end if;
  for w in select * from jsonb_array_elements(chk->'warnings') loop
    if w->>'code' = 'price' then
      if not public.has_permission('sales.price_override') then raise exception '% Only a user allowed to override prices can approve it.', w->>'message' using errcode = '42501'; end if;
      pr := app_private.require_reason(p->>'price_override_reason', 'approve a price below the agreed price');
    elsif w->>'code' = 'credit' then
      if not public.has_permission('sales.credit_override') then raise exception '% Only a user allowed to override the credit limit can approve it.', w->>'message' using errcode = '42501'; end if;
      cr := app_private.require_reason(p->>'credit_override_reason', 'approve above the credit limit');
    end if;
  end loop;
  update public.sales_orders set status = 'confirmed', confirmed_at = now(), confirmed_by = auth.uid(), approval_status = 'approved',
         approval_remarks = nullif(trim(p->>'remarks'), ''), approval_check = chk, price_override_reason = pr, credit_override_reason = cr,
         submitted_at = coalesce(submitted_at, now()), submitted_by = coalesce(submitted_by, auth.uid())
   where id = p_order;
  perform app_private.log_planning_change('sales_order', p_order, 'status', jsonb_build_object('status', o.status), jsonb_build_object('status', 'confirmed'),
    coalesce(cr, pr, nullif(trim(p->>'remarks'), '')), null, p_order, o.plant_id);
  perform app_private.log_comm(o.customer_id, 'order_confirmation', 'other', 'Sales order ' || o.order_number || ' approved',
    'Value ₹' || to_char((chk->>'order_value')::numeric, 'FM99,99,99,990.00'), null, p_order);
  perform app_private.notify(o.plant_id, 'order_approved', 'info', format('Sales order %s approved — ready for planning', o.order_number),
    (select customer_name from public.customers where id = o.customer_id), '/planning/jobs/new', 'planning.manage', 'sales_order', o.id);
  return chk;
end $$;

create or replace function public.approve_sales_order(p_order uuid, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return app_private.approve_order(p_order, coalesce(p, '{}'::jsonb));
end $$;

create or replace function public.reject_sales_order(p_order uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.sales_orders%rowtype;
begin
  perform app_private.require_permission('orders.approve');
  select * into o from public.sales_orders where id = p_order for update;
  if not found or not public.can_access_plant(o.plant_id) then raise exception 'Order not found.'; end if;
  if o.status <> 'draft' or o.approval_status <> 'pending' then raise exception 'Only an order waiting for approval can be sent back.'; end if;
  update public.sales_orders set approval_status = 'rejected', approval_remarks = app_private.require_reason(p_reason, 'send an order back') where id = p_order;
end $$;

-- applying a corrugation plan approves its orders through the plan path
do $$
declare src text; n0 text;
begin
  select pg_get_functiondef('public.apply_corrugation_plan(uuid,jsonb)'::regprocedure) into src;
  n0 := src;
  src := replace(src, 'perform public.set_order_status(ord_id, ''confirmed'');',
    'perform set_config(''app.plan_apply'', ''on'', true); perform public.set_order_status(ord_id, ''confirmed''); perform set_config(''app.plan_apply'', '''', true);');
  if src = n0 then raise exception 'apply_corrugation_plan not patched'; end if;
  execute src;
end $$;

-- the planning screen's Confirm button goes through the same approval
create or replace function public.set_order_status(p_order_id uuid, p_status public.order_status, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare ord public.sales_orders%rowtype;
begin
  perform app_private.require_permission('orders.approve');
  select * into ord from public.sales_orders where id = p_order_id for update;
  if not found or not public.can_access_plant(ord.plant_id) then raise exception 'Order not found.'; end if;
  if p_status = 'confirmed' then
    perform app_private.approve_order(p_order_id, jsonb_build_object('remarks', p_reason));
    return;
  elsif p_status = 'draft' then
    if ord.status <> 'confirmed' then raise exception 'Only confirmed orders can be returned to draft.'; end if;
    if exists (select 1 from public.production_jobs where sales_order_id = p_order_id and status <> 'cancelled') then
      raise exception 'This order has production jobs; cancel them first.';
    end if;
    p_reason := app_private.require_reason(p_reason, 'return an order to draft');
    update public.sales_orders set status = 'draft', confirmed_at = null, confirmed_by = null, approval_status = 'not_submitted' where id = p_order_id;
  elsif p_status = 'cancelled' then
    if ord.status in ('completed', 'cancelled') then raise exception 'Order is already %.', ord.status; end if;
    p_reason := app_private.require_reason(p_reason, 'cancel an order');
    if exists (select 1 from public.production_jobs where sales_order_id = p_order_id and status in ('partially_started', 'in_production', 'completed', 'on_hold')) then
      raise exception 'This order has jobs in production or completed and cannot be cancelled. Close it short instead.';
    end if;
    update public.machine_assignments a set assignment_status = 'cancelled', ended_reason = 'Order cancelled: ' || p_reason
      from public.job_operations o join public.production_jobs j on j.id = o.production_job_id
     where a.job_operation_id = o.id and j.sales_order_id = p_order_id and a.assignment_status = 'scheduled';
    update public.job_operations o set status = 'cancelled'
      from public.production_jobs j where j.id = o.production_job_id and j.sales_order_id = p_order_id and o.status in ('pending', 'ready');
    update public.production_jobs set status = 'cancelled', cancel_reason = 'Order cancelled: ' || p_reason where sales_order_id = p_order_id and status not in ('cancelled');
    update public.sales_orders set status = 'cancelled', cancelled_reason = p_reason where id = p_order_id;
  else
    raise exception 'Status % is set automatically from production progress.', p_status;
  end if;
  perform app_private.log_planning_change('sales_order', p_order_id, 'status', jsonb_build_object('status', ord.status), jsonb_build_object('status', p_status),
    p_reason, null, p_order_id, ord.plant_id);
end $$;

-- cancel part of a line (quantity no longer wanted); never below what is planned in jobs
create or replace function public.cancel_order_item_quantity(p_item uuid, p_quantity numeric, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.order_items%rowtype; o public.sales_orders%rowtype; planned numeric; disp numeric;
begin
  perform app_private.require_permission('orders.approve');
  select * into i from public.order_items where id = p_item for update;
  if not found then raise exception 'Item not found.'; end if;
  select * into o from public.sales_orders where id = i.sales_order_id for update;
  if not public.can_access_plant(o.plant_id) then raise exception 'Item not found.'; end if;
  if o.status = 'cancelled' or o.closed_at is not null then raise exception 'The order is closed.'; end if;
  p_reason := app_private.require_reason(p_reason, 'cancel part of an order');
  if p_quantity is null or p_quantity <= 0 then raise exception 'Enter the quantity to cancel.'; end if;
  select coalesce(sum(planned_quantity), 0) into planned from public.production_jobs where order_item_id = i.id and status <> 'cancelled';
  select coalesce(sum(t.quantity), 0) into disp from public.fg_transactions t join public.dispatch_items di on di.id = t.dispatch_item_id
   where di.order_item_id = i.id and t.stock_status = 'dispatched';
  if i.ordered_quantity - i.cancelled_quantity - p_quantity < greatest(planned, disp) then
    raise exception 'Only % can be cancelled: % is already planned in jobs or dispatched.', app_private.fmt_qty(greatest(0, i.ordered_quantity - i.cancelled_quantity - greatest(planned, disp))),
      app_private.fmt_qty(greatest(planned, disp));
  end if;
  update public.order_items set cancelled_quantity = cancelled_quantity + p_quantity,
         cancel_reason = concat_ws(E'\n', cancel_reason, app_private.fmt_qty(p_quantity) || ': ' || p_reason) where id = i.id;
  perform app_private.log_planning_change('sales_order', o.id, 'item_quantity_cancelled', jsonb_build_object('line', i.line_no, 'cancelled', i.cancelled_quantity),
    jsonb_build_object('line', i.line_no, 'cancelled', i.cancelled_quantity + p_quantity), p_reason, null, o.id, o.plant_id);
end $$;

-- close an order: when everything is dispatched, or short (the rest is cancelled, with a reason)
create or replace function public.close_sales_order(p_order uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.sales_orders%rowtype; i record; short boolean := false;
begin
  perform app_private.require_permission('orders.approve');
  select * into o from public.sales_orders where id = p_order for update;
  if not found or not public.can_access_plant(o.plant_id) then raise exception 'Order not found.'; end if;
  if o.status in ('draft', 'cancelled') or o.closed_at is not null then raise exception 'Only an approved, open order can be closed.'; end if;
  for i in select x.id, x.ordered_quantity - x.cancelled_quantity as net,
                  (select coalesce(sum(t.quantity), 0) from public.fg_transactions t join public.dispatch_items di on di.id = t.dispatch_item_id
                    where di.order_item_id = x.id and t.stock_status = 'dispatched') as disp
             from public.order_items x where x.sales_order_id = p_order and x.status = 'open' loop
    if i.disp < i.net then short := true; end if;
  end loop;
  if short then
    p_reason := app_private.require_reason(p_reason, 'close an order before everything is dispatched');
    if exists (select 1 from public.production_jobs j where j.sales_order_id = p_order and j.status in ('planned', 'partially_started', 'in_production', 'on_hold')) then
      raise exception 'Finish or cancel the open production jobs of this order first.';
    end if;
    update public.order_items x set cancelled_quantity = greatest(x.cancelled_quantity, x.ordered_quantity - (select coalesce(sum(t.quantity), 0) from public.fg_transactions t
             join public.dispatch_items di on di.id = t.dispatch_item_id where di.order_item_id = x.id and t.stock_status = 'dispatched')),
           cancel_reason = concat_ws(E'\n', x.cancel_reason, 'Closed short: ' || p_reason)
     where x.sales_order_id = p_order and x.status = 'open';
  end if;
  update public.sales_orders set closed_at = now(), closed_by = auth.uid(), close_reason = nullif(trim(p_reason), '') where id = p_order;
  perform app_private.log_planning_change('sales_order', p_order, 'closed', null, jsonb_build_object('short', short), p_reason, null, p_order, o.plant_id);
end $$;

-- accepted quotation → draft sales order, nothing typed twice
create or replace function public.convert_quotation_to_order(p_quotation uuid, p_header jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare q public.quotations%rowtype; v_order uuid; items jsonb;
begin
  perform app_private.require_permission('orders.manage');
  select * into q from public.quotations where id = p_quotation for update;
  if not found or not public.can_access_plant(q.plant_id) then raise exception 'Quotation not found.'; end if;
  if q.converted_order_id is not null then raise exception 'Quotation % is already sales order %.', q.quotation_number,
    (select order_number from public.sales_orders where id = q.converted_order_id); end if;
  if q.status <> 'accepted' then raise exception 'Only an accepted quotation can become a sales order.'; end if;
  if exists (select 1 from public.quotation_items where quotation_id = q.id and product_id is null) then
    raise exception 'Every item needs a product with a specification before it can be ordered. Revise the quotation and choose the products.';
  end if;
  if nullif(trim(p_header->>'customer_po_number'), '') is null then raise exception 'Enter the customer PO number.'; end if;
  select jsonb_agg(jsonb_build_object('product_id', i.product_id, 'spec_revision_id', i.spec_revision_id, 'ordered_quantity', i.quantity, 'unit_id', i.unit_id,
                                      'rate', i.basic_rate, 'discount_pct', i.discount_pct, 'gst_pct', i.gst_pct, 'freight_amount', round(i.freight_per_unit * i.quantity, 2),
                                      'hsn_code', i.hsn_code, 'remarks', i.remarks, 'quotation_item_id', i.id,
                                      'delivery_date', coalesce(p_header->'item_delivery_dates'->>(i.line_no::text), p_header->>'delivery_date')) order by i.line_no)
    into items from public.quotation_items i where i.quotation_id = q.id;
  v_order := public.save_sales_order(null, jsonb_build_object('customer_id', q.customer_id, 'customer_po_number', p_header->>'customer_po_number',
               'po_date', p_header->>'po_date', 'delivery_date', p_header->>'delivery_date', 'payment_terms', coalesce(nullif(p_header->>'payment_terms', ''), q.payment_terms),
               'billing_address', coalesce(nullif(p_header->>'billing_address', ''), q.billing_address),
               'delivery_address', coalesce(nullif(p_header->>'delivery_address', ''), q.shipping_address),
               'freight_terms', p_header->>'freight_terms', 'transport_instructions', p_header->>'transport_instructions',
               'remarks', coalesce(nullif(p_header->>'remarks', ''), 'From quotation ' || q.quotation_number || case when q.revision_no > 0 then ' R' || q.revision_no else '' end),
               'client_request_id', p_header->>'client_request_id'), items, null);
  update public.sales_orders set quotation_id = q.id where id = v_order;
  -- header freight / other charges of the quotation go on the first line
  if q.freight_charges + q.other_charges > 0 then
    update public.order_items set freight_amount = freight_amount + q.freight_charges + q.other_charges
     where id = (select id from public.order_items where sales_order_id = v_order order by line_no limit 1);
  end if;
  perform set_config('app.quotation_command', 'on', true);
  update public.quotations set converted_order_id = v_order where id = q.id;
  perform set_config('app.quotation_command', '', true);
  return v_order;
end $$;

-- ---------------------------------------------------------------------------
-- Receipts and credit notes
-- ---------------------------------------------------------------------------
create or replace function public.record_customer_receipt(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; req uuid := nullif(p->>'client_request_id', '')::uuid;
begin
  perform app_private.require_permission('receipts.manage');
  if req is not null then select id into v from public.customer_receipts where client_request_id = req; if v is not null then return v; end if; end if;
  if coalesce(nullif(p->>'amount', '')::numeric, 0) <= 0 then raise exception 'Enter the amount received.'; end if;
  insert into public.customer_receipts (receipt_number, plant_id, customer_id, receipt_date, amount, mode, reference, sales_order_id, remarks, client_request_id)
  values (app_private.next_document_number('RCP'), app_private.my_plant(), (p->>'customer_id')::uuid, coalesce(nullif(p->>'receipt_date', '')::date, app_private.ist_today()),
          (p->>'amount')::numeric, coalesce(nullif(p->>'mode', ''), 'bank_transfer'), nullif(trim(p->>'reference'), ''), nullif(p->>'sales_order_id', '')::uuid,
          nullif(trim(p->>'remarks'), ''), req)
  returning id into v;
  return v;
end $$;

create or replace function public.cancel_customer_receipt(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('receipts.manage');
  update public.customer_receipts set status = 'cancelled', cancel_reason = app_private.require_reason(p_reason, 'cancel a receipt')
   where id = p_id and status = 'recorded' and public.can_access_plant(plant_id);
  if not found then raise exception 'Receipt not found or already cancelled.'; end if;
end $$;

create or replace function public.create_credit_note(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; req uuid := nullif(p->>'client_request_id', '')::uuid; t numeric := nullif(p->>'taxable_value', '')::numeric; g numeric := coalesce(nullif(p->>'gst_pct', '')::numeric, 0);
begin
  perform app_private.require_permission('receipts.manage');
  if req is not null then select id into v from public.credit_notes where client_request_id = req; if v is not null then return v; end if; end if;
  if t is null or t <= 0 then raise exception 'Enter the credit note value.'; end if;
  insert into public.credit_notes (credit_note_number, plant_id, customer_id, return_id, sales_order_id, note_date, taxable_value, gst_pct, gst_amount, total_amount, reason, client_request_id)
  values (app_private.next_document_number('CN'), app_private.my_plant(), (p->>'customer_id')::uuid, nullif(p->>'return_id', '')::uuid, nullif(p->>'sales_order_id', '')::uuid,
          coalesce(nullif(p->>'note_date', '')::date, app_private.ist_today()), t, g, round(t * g / 100, 2), t + round(t * g / 100, 2),
          app_private.require_reason(p->>'reason', 'raise a credit note'), req)
  returning id into v;
  if nullif(p->>'return_id', '') is not null and not exists (select 1 from public.customer_returns r where r.id = (p->>'return_id')::uuid and r.customer_id = (p->>'customer_id')::uuid) then
    raise exception 'The return belongs to another customer.';
  end if;
  return v;
end $$;

create or replace function public.credit_note_action(p_id uuid, p_action text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.credit_notes%rowtype;
begin
  select * into n from public.credit_notes where id = p_id for update;
  if not found or not public.can_access_plant(n.plant_id) then raise exception 'Credit note not found.'; end if;
  if p_action = 'approve' then
    perform app_private.require_permission('credit_notes.approve');
    if n.status <> 'pending_approval' then raise exception 'Only a credit note waiting for approval can be approved.'; end if;
    if n.created_by = auth.uid() and public.current_role_code() <> 'super_admin' then raise exception 'A credit note must be approved by someone other than the person who raised it.'; end if;
    update public.credit_notes set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_id;
  elsif p_action = 'cancel' then
    perform app_private.require_any(array['receipts.manage', 'credit_notes.approve']);
    if n.status = 'cancelled' then raise exception 'Already cancelled.'; end if;
    if n.status = 'approved' then perform app_private.require_permission('credit_notes.approve'); end if;
    update public.credit_notes set status = 'cancelled', cancel_reason = app_private.require_reason(p_reason, 'cancel a credit note') where id = p_id;
  else raise exception 'Unknown action.'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- Returns: reason, condition and a third outcome "rejected" (not reusable)
-- ---------------------------------------------------------------------------
alter table public.customer_returns add column if not exists reason_code text;
alter table public.return_items
  add column if not exists rejected_quantity numeric(14, 3) not null default 0 check (rejected_quantity >= 0),
  add column if not exists item_condition text check (item_condition is null or item_condition in ('good', 'minor_damage', 'damaged', 'wet', 'crushed', 'print_defect', 'other'));

do $$
declare src text; n0 text;
begin
  select pg_get_functiondef('public.inspect_return_item(uuid,numeric,numeric,text)'::regprocedure) into src;
  n0 := src;
  src := replace(src, 'open_qty := ri.quantity - ri.good_quantity - ri.damaged_quantity;', 'open_qty := ri.quantity - ri.good_quantity - ri.damaged_quantity - ri.rejected_quantity;');
  src := replace(src, 'x.quantity > x.good_quantity + x.damaged_quantity', 'x.quantity > x.good_quantity + x.damaged_quantity + x.rejected_quantity');
  if src = n0 then raise exception 'inspect_return_item not updated'; end if;
  execute src;
end $$;

-- inspection with three outcomes: reusable → saleable stock, damaged / rejected → damaged stock (never saleable)
create or replace function public.inspect_return(p_return_item_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare good numeric := coalesce(nullif(p->>'reusable', '')::numeric, 0); dmg numeric := coalesce(nullif(p->>'damaged', '')::numeric, 0);
        rej numeric := coalesce(nullif(p->>'rejected', '')::numeric, 0);
begin
  if rej < 0 then raise exception 'Rejected quantity cannot be negative.'; end if;
  perform public.inspect_return_item(p_return_item_id, good, dmg + rej, nullif(concat_ws(' · ', nullif(trim(p->>'remarks'), ''),
                                     case when rej > 0 then 'rejected ' || app_private.fmt_qty(rej) end), ''));
  update public.return_items set damaged_quantity = damaged_quantity - rej, rejected_quantity = rejected_quantity + rej,
         item_condition = coalesce(nullif(p->>'condition', ''), item_condition)
   where id = p_return_item_id;
end $$;

-- ---------------------------------------------------------------------------
-- Customer communication and message templates
-- ---------------------------------------------------------------------------
create table public.customer_communications (
  id              uuid primary key default gen_random_uuid(),
  customer_id     uuid not null references public.customers (id) on delete cascade,
  quotation_id    uuid references public.quotations (id) on delete set null,
  sales_order_id  uuid references public.sales_orders (id) on delete set null,
  comm_type       text not null check (comm_type in ('quotation_sent', 'quotation_accepted', 'order_confirmation', 'delivery_commitment', 'dispatch_notification', 'payment_followup', 'remark', 'call', 'meeting')),
  channel         text not null default 'other' check (channel in ('email', 'whatsapp', 'phone', 'visit', 'letter', 'other')),
  subject         text,
  message         text,
  contact_name    text,
  follow_up_date  date,
  is_system       boolean not null default false,
  created_at      timestamptz not null default now(),
  created_by      uuid references public.profiles (id) on delete set null default auth.uid(),
  created_by_name text default app_private.current_username()
);
create index customer_communications_customer_idx on public.customer_communications (customer_id, created_at desc);

create table public.message_templates (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  channel     text not null check (channel in ('email', 'whatsapp')),
  comm_type   text not null,
  subject     text,
  body        text not null,
  is_active   boolean not null default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null, updated_by uuid references public.profiles (id) on delete set null
);
create trigger message_templates_set_metadata before insert or update on public.message_templates for each row execute function app_private.set_row_metadata();
insert into public.message_templates (code, name, channel, comm_type, subject, body) values
  ('quotation_email', 'Quotation — email', 'email', 'quotation_sent', 'Quotation {quotation_number} from {company}',
   'Dear {contact},' || chr(10) || chr(10) || 'Please find our quotation {quotation_number} dated {quotation_date} for {items}, valued at ₹{amount} (incl. GST), valid until {valid_until}.' || chr(10) || chr(10) ||
   'Payment terms: {payment_terms}' || chr(10) || 'Delivery: {delivery_terms}' || chr(10) || chr(10) || 'We look forward to your order.' || chr(10) || chr(10) || 'Regards,' || chr(10) || '{user}' || chr(10) || '{company}'),
  ('quotation_whatsapp', 'Quotation — WhatsApp', 'whatsapp', 'quotation_sent', null,
   'Namaste {contact} ji, our quotation {quotation_number} for {items} is ₹{amount} incl. GST, valid till {valid_until}. PDF attached. — {user}, {company}'),
  ('order_confirmation_email', 'Order confirmation — email', 'email', 'order_confirmation', 'Order confirmation {order_number} — your PO {customer_po}',
   'Dear {contact},' || chr(10) || chr(10) || 'Thank you for your purchase order {customer_po}. We confirm our sales order {order_number} for {items}.' || chr(10) ||
   'Order value: ₹{amount} (incl. GST)' || chr(10) || 'Delivery: {delivery_date}' || chr(10) || chr(10) || 'Regards,' || chr(10) || '{user}' || chr(10) || '{company}'),
  ('order_confirmation_whatsapp', 'Order confirmation — WhatsApp', 'whatsapp', 'order_confirmation', null,
   'Namaste {contact} ji, your PO {customer_po} is confirmed as our order {order_number} ({items}). Delivery by {delivery_date}. — {company}'),
  ('delivery_commitment_whatsapp', 'Delivery commitment — WhatsApp', 'whatsapp', 'delivery_commitment', null,
   'Namaste {contact} ji, order {order_number} (your PO {customer_po}): {ready} ready, balance will be dispatched by {delivery_date}. — {company}'),
  ('dispatch_whatsapp', 'Dispatch notification — WhatsApp', 'whatsapp', 'dispatch_notification', null,
   'Namaste {contact} ji, {dispatched} of your order {order_number} (PO {customer_po}) has been dispatched. Pending: {pending}. — {company}'),
  ('dispatch_email', 'Dispatch notification — email', 'email', 'dispatch_notification', 'Dispatch of order {order_number} — your PO {customer_po}',
   'Dear {contact},' || chr(10) || chr(10) || 'We have dispatched {dispatched} against your PO {customer_po} (our order {order_number}). Pending: {pending}.' || chr(10) || chr(10) || 'Regards,' || chr(10) || '{user}' || chr(10) || '{company}'),
  ('payment_followup_whatsapp', 'Payment follow-up — WhatsApp', 'whatsapp', 'payment_followup', null,
   'Namaste {contact} ji, a gentle reminder: ₹{outstanding} is outstanding on your account (₹{overdue} past the credit period). Kindly arrange payment. — {company}'),
  ('payment_followup_email', 'Payment follow-up — email', 'email', 'payment_followup', 'Payment reminder — {customer}',
   'Dear {contact},' || chr(10) || chr(10) || 'As per our records ₹{outstanding} is outstanding on your account, of which ₹{overdue} is past the agreed credit period. We request you to arrange the payment at the earliest.' || chr(10) || chr(10) || 'Regards,' || chr(10) || '{user}' || chr(10) || '{company}')
on conflict (code) do nothing;

create or replace function public.log_communication(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  perform app_private.require_any(array['customers.manage', 'quotations.manage', 'orders.manage', 'receipts.manage']);
  if nullif(p->>'customer_id', '') is null then raise exception 'Select the customer.'; end if;
  if nullif(trim(coalesce(p->>'message', p->>'subject')), '') is null then raise exception 'Write what was communicated.'; end if;
  insert into public.customer_communications (customer_id, quotation_id, sales_order_id, comm_type, channel, subject, message, contact_name, follow_up_date)
  values ((p->>'customer_id')::uuid, nullif(p->>'quotation_id', '')::uuid, nullif(p->>'sales_order_id', '')::uuid, coalesce(nullif(p->>'comm_type', ''), 'remark'),
          coalesce(nullif(p->>'channel', ''), 'other'), nullif(trim(p->>'subject'), ''), nullif(trim(p->>'message'), ''), nullif(trim(p->>'contact_name'), ''),
          nullif(p->>'follow_up_date', '')::date)
  returning id into v;
  return v;
end $$;

create or replace function public.save_message_template(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  perform app_private.require_permission('settings.manage');
  if nullif(trim(p->>'body'), '') is null then raise exception 'The message cannot be empty.'; end if;
  update public.message_templates set name = coalesce(nullif(trim(p->>'name'), ''), name), subject = nullif(trim(p->>'subject'), ''), body = p->>'body',
         is_active = coalesce((p->>'is_active')::boolean, is_active)
   where id = p_id returning id into v;
  if v is null then raise exception 'Template not found.'; end if;
  return v;
end $$;

create or replace function public.save_sales_settings(p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  perform app_private.require_permission('settings.manage');
  foreach k in array array['sales.gst_defaults', 'sales.hsn_defaults', 'sales.approval_limits', 'sales.quotation_validity_days', 'sales.quotation_terms'] loop
    if p ? k then
      update public.application_settings set value = p->k where key = k;
      if not found then insert into public.application_settings (key, value) values (k, p->k); end if;
    end if;
  end loop;
end $$;
