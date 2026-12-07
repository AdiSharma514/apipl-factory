-- =============================================================================
-- APIPL — Corrugation Line Planning (planning sheet API-PRD-F-01 import)
-- Migration 8 (requires migration 7 — Production Planning)
--
-- A corrugation plan is the daily planning sheet: items (customer product,
-- ply, reel, 5 paper positions) with one or more sizes (scorer, sheet size,
-- quantity, cuts, ups). Imported from PDF / Excel, reviewed, then APPLIED:
-- missing customers/products/orders are created, orders confirmed, production
-- jobs created with a Corrugation operation and (optionally) scheduled on the
-- corrugator — in ONE transaction using the existing planning commands.
-- =============================================================================

create table public.corrugation_plans (
  id                uuid primary key default gen_random_uuid(),
  plant_id          uuid not null default public.current_plant_id() references public.plants (id) on delete restrict,
  plan_number       text not null,
  plan_date         date not null,
  doc_no            text,
  source_type       text not null default 'manual' check (source_type in ('pdf', 'xlsx', 'manual')),
  source_file_name  text,
  source_path       text,
  status            text not null default 'draft' check (status in ('draft', 'applied', 'cancelled')),
  schedule_settings jsonb,
  apply_summary     jsonb,
  remarks           text,
  applied_at        timestamptz,
  applied_by        uuid references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references public.profiles (id) on delete set null,
  updated_by        uuid references public.profiles (id) on delete set null
);
create unique index corrugation_plans_number_key on public.corrugation_plans (plan_number);
create index corrugation_plans_date_idx on public.corrugation_plans (plant_id, plan_date desc);

create table public.corrugation_plan_items (
  id                  uuid primary key default gen_random_uuid(),
  plan_id             uuid not null references public.corrugation_plans (id) on delete cascade,
  serial_no           integer not null check (serial_no > 0),
  item_name           text not null check (length(trim(item_name)) > 0),
  ply                 smallint check (ply in (3, 5, 7)),
  reel_inch           numeric(8, 2) check (reel_inch is null or reel_inch > 0),
  layers              jsonb not null default '[]',   -- 5 × {gsm, bf, type}
  sheet_values        jsonb not null default '{}',   -- values printed on the sheet (for comparison)
  -- review decisions
  customer_id         uuid references public.customers (id) on delete restrict,
  new_customer_name   text,
  customer_po_number  text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,
  updated_by          uuid references public.profiles (id) on delete set null,
  check (jsonb_typeof(layers) = 'array')
);
create unique index corrugation_plan_items_serial_key on public.corrugation_plan_items (plan_id, serial_no);
create index corrugation_plan_items_customer_idx on public.corrugation_plan_items (customer_id);

create table public.corrugation_plan_sizes (
  id                 uuid primary key default gen_random_uuid(),
  item_id            uuid not null references public.corrugation_plan_items (id) on delete cascade,
  line_no            integer not null check (line_no > 0),
  size_text          text not null,
  length             numeric(10, 2),
  width              numeric(10, 2),
  height             numeric(10, 2),
  scorer_1           numeric(10, 2),
  scorer_2           numeric(10, 2),
  scorer_3           numeric(10, 2),
  deckle             numeric(10, 2) check (deckle is null or deckle > 0),
  cut_length         numeric(10, 2) check (cut_length is null or cut_length > 0),
  quantity           numeric(14, 3) check (quantity is null or quantity >= 0),
  actual_quantity    numeric(14, 3) check (actual_quantity is null or actual_quantity >= 0),
  cuts               numeric(14, 3),
  ups                integer check (ups is null or ups > 0),
  description        text,
  -- review decisions
  link_mode          text not null default 'create_job' check (link_mode in ('create_job', 'link_job', 'none')),
  product_id         uuid references public.products (id) on delete restrict,
  production_job_id  uuid references public.production_jobs (id) on delete set null,
  order_item_id      uuid references public.order_items (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references public.profiles (id) on delete set null,
  updated_by         uuid references public.profiles (id) on delete set null
);
create unique index corrugation_plan_sizes_line_key on public.corrugation_plan_sizes (item_id, line_no);
create index corrugation_plan_sizes_job_idx on public.corrugation_plan_sizes (production_job_id);

do $$
declare t text;
begin
  foreach t in array array['corrugation_plans', 'corrugation_plan_items', 'corrugation_plan_sizes'] loop
    execute format('create trigger a_%1$s_metadata before insert or update on public.%1$I for each row execute function app_private.set_row_metadata()', t);
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$I for each row execute function app_private.log_change()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
  end loop;
end $$;

-- Plans are editable only while draft (except by the apply command itself)
create or replace function app_private.corrugation_plan_number()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.plan_number := app_private.next_document_number('CP');
    new.status := 'draft';
  else
    new.plan_number := old.plan_number;
    new.plant_id := old.plant_id;
  end if;
  return new;
end;
$$;
create trigger b_corrugation_plans_number before insert or update on public.corrugation_plans
  for each row execute function app_private.corrugation_plan_number();

create policy corrugation_plans_select on public.corrugation_plans for select to authenticated
  using ((select app_private.can_view_planning()) and public.can_access_plant(plant_id));
create policy corrugation_plan_items_select on public.corrugation_plan_items for select to authenticated
  using ((select app_private.can_view_planning()) and exists (select 1 from public.corrugation_plans p where p.id = plan_id and public.can_access_plant(p.plant_id)));
create policy corrugation_plan_sizes_select on public.corrugation_plan_sizes for select to authenticated
  using ((select app_private.can_view_planning()) and exists (
    select 1 from public.corrugation_plan_items i join public.corrugation_plans p on p.id = i.plan_id
     where i.id = item_id and public.can_access_plant(p.plant_id)));

-- Calculation settings (match the planning sheet; editable by Super Admin)
insert into public.application_settings (plant_id, key, value, description) values
  (null, 'corrugation.flute_factor_1', '1.45', 'Take-up factor of flute 1 (paper position 2)'),
  (null, 'corrugation.flute_factor_2', '1.55', 'Take-up factor of flute 2 (paper position 4)'),
  (null, 'corrugation.glue_flap_mm',   '35',   'Glue flap added to sheet cut length: 2 × (L + W) + flap')
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Save an imported (or manually entered) plan as a draft.
-- p_plan: {plan_date, doc_no, source_type, source_file_name, remarks,
--          items: [{serial_no, item_name, ply, reel_inch, layers, sheet_values,
--                   customer_id, new_customer_name, customer_po_number,
--                   sizes: [{size_text, length, width, height, scorer_1..3, deckle, cut_length,
--                            quantity, actual_quantity, cuts, ups, description,
--                            link_mode, product_id, production_job_id}]}]}
-- -----------------------------------------------------------------------------
create or replace function public.save_corrugation_plan(p_plan_id uuid, p_plan jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  it jsonb;
  sz jsonb;
  item_id uuid;
  ln integer;
  pl public.corrugation_plans%rowtype;
begin
  perform app_private.require_permission('planning.manage');
  if p_plan is null or jsonb_typeof(p_plan->'items') <> 'array' or jsonb_array_length(p_plan->'items') = 0 then
    raise exception 'The plan has no lines.';
  end if;
  if nullif(p_plan->>'plan_date', '') is null then raise exception 'Set the plan date.'; end if;

  if p_plan_id is null then
    insert into public.corrugation_plans (plan_date, doc_no, source_type, source_file_name, remarks, plan_number)
    values ((p_plan->>'plan_date')::date, nullif(p_plan->>'doc_no', ''), coalesce(nullif(p_plan->>'source_type', ''), 'manual'),
            nullif(p_plan->>'source_file_name', ''), nullif(trim(p_plan->>'remarks'), ''), 'pending')
    returning id into v_id;
  else
    select * into pl from public.corrugation_plans where id = p_plan_id for update;
    if not found or not public.can_access_plant(pl.plant_id) then raise exception 'Plan not found.'; end if;
    if pl.status <> 'draft' then raise exception 'Only draft plans can be edited.'; end if;
    v_id := pl.id;
    update public.corrugation_plans set plan_date = (p_plan->>'plan_date')::date, remarks = nullif(trim(p_plan->>'remarks'), '') where id = v_id;
    delete from public.corrugation_plan_items where plan_id = v_id;
  end if;

  for it in select * from jsonb_array_elements(p_plan->'items') loop
    insert into public.corrugation_plan_items (plan_id, serial_no, item_name, ply, reel_inch, layers, sheet_values,
                                               customer_id, new_customer_name, customer_po_number)
    values (v_id, (it->>'serial_no')::int, trim(it->>'item_name'), nullif(it->>'ply', '')::smallint, nullif(it->>'reel_inch', '')::numeric,
            coalesce(it->'layers', '[]'), coalesce(it->'sheet_values', '{}'),
            nullif(it->>'customer_id', '')::uuid, nullif(trim(it->>'new_customer_name'), ''), nullif(trim(it->>'customer_po_number'), ''))
    returning id into item_id;
    ln := 0;
    for sz in select * from jsonb_array_elements(coalesce(it->'sizes', '[]')) loop
      ln := ln + 1;
      insert into public.corrugation_plan_sizes (item_id, line_no, size_text, length, width, height, scorer_1, scorer_2, scorer_3,
            deckle, cut_length, quantity, actual_quantity, cuts, ups, description, link_mode, product_id, production_job_id)
      values (item_id, ln, coalesce(nullif(trim(sz->>'size_text'), ''), '?'),
            nullif(sz->>'length', '')::numeric, nullif(sz->>'width', '')::numeric, nullif(sz->>'height', '')::numeric,
            nullif(sz->>'scorer_1', '')::numeric, nullif(sz->>'scorer_2', '')::numeric, nullif(sz->>'scorer_3', '')::numeric,
            nullif(sz->>'deckle', '')::numeric, nullif(sz->>'cut_length', '')::numeric,
            nullif(sz->>'quantity', '')::numeric, nullif(sz->>'actual_quantity', '')::numeric, nullif(sz->>'cuts', '')::numeric,
            nullif(sz->>'ups', '')::numeric::int, nullif(trim(sz->>'description'), ''),
            coalesce(nullif(sz->>'link_mode', ''), 'create_job'), nullif(sz->>'product_id', '')::uuid, nullif(sz->>'production_job_id', '')::uuid);
    end loop;
  end loop;
  return v_id;
end;
$$;

create or replace function public.set_corrugation_plan_source(p_plan_id uuid, p_path text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('planning.manage');
  if p_path not like 'corrugation/' || p_plan_id::text || '/%' then raise exception 'Invalid path'; end if;
  update public.corrugation_plans set source_path = p_path where id = p_plan_id and public.can_access_plant(plant_id);
end;
$$;

create or replace function public.cancel_corrugation_plan(p_plan_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('planning.manage');
  p_reason := app_private.require_reason(p_reason, 'cancel a corrugation plan');
  update public.corrugation_plans set status = 'cancelled', remarks = concat_ws(' · ', remarks, 'Cancelled: ' || p_reason)
   where id = p_plan_id and status = 'draft' and public.can_access_plant(plant_id);
  if not found then raise exception 'Only draft plans can be cancelled.'; end if;
end;
$$;

-- unique, valid master codes
create or replace function app_private.unique_code(p_base text, p_table text, p_col text, p_max int)
returns text language plpgsql security definer set search_path = '' as $$
declare
  base text := left(regexp_replace(upper(coalesce(p_base, 'X')), '[^A-Z0-9]+', '', 'g'), p_max - 4);
  cand text;
  n int := 0;
  hit boolean;
begin
  if length(base) < 2 then base := base || 'XX'; end if;
  loop
    cand := case when n = 0 then base else base || '-' || lpad(n::text, 3, '0') end;
    execute format('select exists (select 1 from public.%I where lower(%I) = lower($1))', p_table, p_col) into hit using cand;
    exit when not hit;
    n := n + 1;
  end loop;
  return cand;
end;
$$;

-- -----------------------------------------------------------------------------
-- APPLY a reviewed plan.
-- p_schedule (optional): {machine_id, start_at, cuts_per_hour, changeover_minutes}
-- -----------------------------------------------------------------------------
create or replace function public.apply_corrugation_plan(p_plan_id uuid, p_schedule jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  pl public.corrugation_plans%rowtype;
  it record;
  sz record;
  cust_id uuid;
  prod_id uuid;
  ord record;
  ord_id uuid;
  item_ids jsonb;
  oi_id uuid;
  job_id uuid;
  op_id uuid;
  corr_process uuid;
  new_customers jsonb := '{}'::jsonb;
  created_customers int := 0; created_products int := 0; created_orders int := 0; created_jobs int := 0; linked_jobs int := 0; scheduled int := 0;
  slot timestamptz;
  dur interval;
  qty numeric;
  gsm text; bf text; pos int[];
  po text;
  existing_items jsonb;
  ps record;
begin
  perform app_private.require_permission('planning.manage');
  perform app_private.require_permission('orders.manage');
  perform app_private.require_permission('orders.approve');
  select * into pl from public.corrugation_plans where id = p_plan_id for update;
  if not found or not public.can_access_plant(pl.plant_id) then raise exception 'Plan not found.'; end if;
  if pl.status <> 'draft' then raise exception 'This plan is already %.', pl.status; end if;

  select id into corr_process from public.processes where process_code = 'CORR' and is_active;
  if corr_process is null then raise exception 'Process CORR (Corrugation) is missing or inactive in the Process Master.'; end if;

  if p_schedule is not null and nullif(p_schedule->>'machine_id', '') is not null then
    perform app_private.require_permission('machine_allocation.manage');
    slot := (p_schedule->>'start_at')::timestamptz;
    if slot is null then raise exception 'Set the corrugator start time.'; end if;
    if coalesce((p_schedule->>'cuts_per_hour')::numeric, 0) <= 0 then raise exception 'Set the corrugator run rate (cuts per hour).'; end if;
  end if;

  -- 1. Customers
  for it in select * from public.corrugation_plan_items where plan_id = pl.id order by serial_no loop
    if not exists (select 1 from public.corrugation_plan_sizes where item_id = it.id and link_mode = 'create_job') then
      continue;
    end if;
    if it.customer_id is null then
      if it.new_customer_name is null then raise exception 'Line %: choose a customer.', it.serial_no; end if;
      if not (new_customers ? upper(it.new_customer_name)) then
        perform app_private.require_permission('customers.manage');
        insert into public.customers (customer_code, customer_name)
        values (app_private.unique_code(
                  (select string_agg(left(w, 4), '') from unnest(regexp_split_to_array(upper(it.new_customer_name), '[^A-Z0-9]+')) w where w <> ''),
                  'customers', 'customer_code', 20),
                it.new_customer_name)
        returning id into cust_id;
        new_customers := new_customers || jsonb_build_object(upper(it.new_customer_name), cust_id);
        created_customers := created_customers + 1;
      end if;
      update public.corrugation_plan_items set customer_id = (new_customers->>upper(it.new_customer_name))::uuid where id = it.id;
    end if;
  end loop;

  -- 2. Products + 3. Orders (one per customer & PO) + 4. Jobs
  for ord in
    select i.customer_id, coalesce(i.customer_po_number, 'PLAN ' || pl.plan_number) as po
      from public.corrugation_plan_items i
     where i.plan_id = pl.id and exists (select 1 from public.corrugation_plan_sizes s where s.item_id = i.id and s.link_mode = 'create_job')
     group by 1, 2
  loop
    item_ids := '[]'::jsonb;
    for sz in
      select s.*, i.item_name, i.ply, i.layers, i.reel_inch, i.serial_no
        from public.corrugation_plan_sizes s join public.corrugation_plan_items i on i.id = s.item_id
       where i.plan_id = pl.id and i.customer_id = ord.customer_id and coalesce(i.customer_po_number, 'PLAN ' || pl.plan_number) = ord.po
         and s.link_mode = 'create_job'
       order by i.serial_no, s.line_no
    loop
      prod_id := sz.product_id;
      if prod_id is null then
        perform app_private.require_permission('products.manage');
        pos := case when sz.ply = 3 then array[0, 3, 4] else array[0, 1, 2, 3, 4] end;
        select string_agg(coalesce(sz.layers->p->>'gsm', '0'), '/' order by o), string_agg(coalesce(sz.layers->p->>'bf', '0'), '/' order by o)
          into gsm, bf from unnest(pos) with ordinality as u(p, o);
        insert into public.products (product_code, product_name, customer_id, length, width, height, ply, gsm_config, bf_config, board_spec, product_type, unit_id, remarks)
        values (app_private.unique_code((select customer_code from public.customers where id = ord.customer_id), 'products', 'product_code', 30),
                case when (select count(*) from public.corrugation_plan_sizes x where x.item_id = sz.item_id) > 1
                     then sz.item_name || ' ' || sz.size_text else sz.item_name end,
                ord.customer_id, sz.length, sz.width, nullif(sz.height, 0), coalesce(sz.ply, 3),
                case when gsm ~ '(^|/)0(/|$)' then null else gsm end,
                case when bf ~ '(^|/)0(/|$)' then null else bf end,
                concat_ws(', ', sz.ply || '-ply', 'Reel ' || trim_scale(sz.reel_inch) || ' in',
                          case when sz.height is not null and sz.height > 0 then 'Scorer ' || concat_ws('/', trim_scale(sz.scorer_1), trim_scale(sz.scorer_2), trim_scale(sz.scorer_3)) end,
                          'Sheet ' || trim_scale(sz.deckle) || ' × ' || trim_scale(sz.cut_length) || ' mm', case when sz.ups > 1 then sz.ups || ' ups' end),
                case when sz.height is not null and sz.height > 0 then 'box'::public.product_type else 'sheet'::public.product_type end,
                (select id from public.units where code = case when sz.height is not null and sz.height > 0 then 'NOS' else 'SHEET' end),
                'Created from corrugation plan ' || pl.plan_number)
        returning id into prod_id;
        created_products := created_products + 1;
        update public.corrugation_plan_sizes set product_id = prod_id where id = sz.id;
      end if;
      item_ids := item_ids || jsonb_build_array(jsonb_build_object(
        'size_id', sz.id, 'product_id', prod_id, 'description', coalesce(sz.description, sz.item_name),
        'length', sz.length, 'width', sz.width, 'height', sz.height,
        'ordered_quantity', coalesce(sz.actual_quantity, sz.quantity), 'delivery_date', pl.plan_date));
    end loop;

    if jsonb_array_length(item_ids) = 0 then continue; end if;

    -- reuse an open order with the same customer + PO, else create
    select id into ord_id from public.sales_orders
     where customer_id = ord.customer_id and lower(customer_po_number) = lower(ord.po) and status not in ('cancelled', 'completed')
     limit 1;
    if ord_id is null then
      ord_id := public.save_sales_order(null,
        jsonb_build_object('customer_id', ord.customer_id, 'customer_po_number', ord.po, 'order_date', pl.plan_date,
                           'remarks', 'Created from corrugation plan ' || pl.plan_number),
        (select jsonb_agg(x - 'size_id') from jsonb_array_elements(item_ids) x));
      created_orders := created_orders + 1;
    else
      select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'product_id', i.product_id, 'description', i.description,
               'length', i.length, 'width', i.width, 'height', i.height, 'ply', i.ply, 'gsm_config', i.gsm_config, 'bf_config', i.bf_config,
               'board_spec', i.board_spec, 'ordered_quantity', i.ordered_quantity, 'unit_id', i.unit_id, 'delivery_date', i.delivery_date,
               'remarks', i.remarks, 'dimension_unit', i.dimension_unit) order by i.line_no), '[]'::jsonb)
        into existing_items from public.order_items i where i.sales_order_id = ord_id and i.status = 'open';
      perform public.save_sales_order(ord_id,
        (select jsonb_build_object('customer_id', customer_id, 'customer_po_number', customer_po_number, 'po_date', po_date,
                                   'order_date', order_date, 'delivery_date', delivery_date, 'payment_terms', payment_terms, 'remarks', remarks)
           from public.sales_orders where id = ord_id),
        existing_items || (select jsonb_agg(x - 'size_id') from jsonb_array_elements(item_ids) x),
        'Items added from corrugation plan ' || pl.plan_number);
    end if;
    if (select status from public.sales_orders where id = ord_id) = 'draft' then
      perform public.set_order_status(ord_id, 'confirmed');
    end if;

    -- map new order items back to plan sizes (newest lines, in the same order)
    for ps in
      select x.value->>'size_id' as size_id, x.ordinality as k
        from jsonb_array_elements(item_ids) with ordinality x
    loop
      select i.id into oi_id from public.order_items i
       where i.sales_order_id = ord_id and i.status = 'open'
       order by i.line_no desc offset (jsonb_array_length(item_ids) - ps.k) limit 1;
      update public.corrugation_plan_sizes set order_item_id = oi_id where id = ps.size_id::uuid;
      select coalesce(actual_quantity, quantity) into qty from public.corrugation_plan_sizes where id = ps.size_id::uuid;
      select x into job_id from public.create_production_jobs(oi_id,
        jsonb_build_array(jsonb_build_object('planned_quantity', qty, 'priority', 'normal', 'delivery_date', pl.plan_date,
                                             'remarks', 'Corrugation plan ' || pl.plan_number))) x;
      perform public.save_job_route(job_id, jsonb_build_array(jsonb_build_object('process_id', corr_process, 'input_source', 'independent',
        'instructions', (select concat_ws(' · ', 'Plan ' || pl.plan_number || ' line ' || i.serial_no,
                                 'Sheet ' || trim_scale(s.deckle) || '×' || trim_scale(s.cut_length), case when s.ups > 1 then s.ups || ' ups' end,
                                 'Reel ' || trim_scale(i.reel_inch) || '"', 'Cuts ' || round(s.cuts)) from public.corrugation_plan_sizes s
                           join public.corrugation_plan_items i on i.id = s.item_id where s.id = ps.size_id::uuid))));
      perform public.set_job_status(job_id, 'ready_for_planning');
      update public.corrugation_plan_sizes set production_job_id = job_id where id = ps.size_id::uuid;
      created_jobs := created_jobs + 1;
    end loop;
  end loop;

  -- 5. Linked existing jobs: make sure they have a corrugation step
  for sz in
    select s.* from public.corrugation_plan_sizes s join public.corrugation_plan_items i on i.id = s.item_id
     where i.plan_id = pl.id and s.link_mode = 'link_job'
  loop
    if sz.production_job_id is null then raise exception 'Choose the job to link for size %.', sz.size_text; end if;
    if not exists (select 1 from public.production_jobs where id = sz.production_job_id and status not in ('completed', 'cancelled')) then
      raise exception 'Linked job for size % is closed.', sz.size_text;
    end if;
    linked_jobs := linked_jobs + 1;
  end loop;

  -- 6. Optional: book the corrugation operations back-to-back on the corrugator, in plan order
  if slot is not null then
    for sz in
      select s.*, i.serial_no from public.corrugation_plan_sizes s join public.corrugation_plan_items i on i.id = s.item_id
       where i.plan_id = pl.id and s.link_mode in ('create_job', 'link_job') and s.production_job_id is not null
       order by i.serial_no, s.line_no
    loop
      select o.id into op_id from public.job_operations o
       where o.production_job_id = sz.production_job_id and o.process_id = corr_process and o.status in ('pending', 'ready')
         and not exists (select 1 from public.machine_assignments a where a.job_operation_id = o.id and a.assignment_status in ('scheduled', 'in_progress'))
       order by o.operation_sequence limit 1;
      continue when op_id is null;
      dur := make_interval(mins => greatest(15, ceil(coalesce(sz.cuts, coalesce(sz.actual_quantity, sz.quantity) / greatest(coalesce(sz.ups, 1), 1))
                                              / (p_schedule->>'cuts_per_hour')::numeric * 60)::int));
      perform public.assign_operation(op_id, (p_schedule->>'machine_id')::uuid, nullif(p_schedule->>'operator_id', '')::uuid,
                                      slot, slot + dur, false, null, 'Corrugation plan ' || pl.plan_number);
      scheduled := scheduled + 1;
      slot := slot + dur + make_interval(mins => coalesce((p_schedule->>'changeover_minutes')::int, 0));
      -- a job whose only mandatory step is now scheduled can be marked planned
      if (select status from public.production_jobs where id = sz.production_job_id) = 'ready_for_planning'
         and not exists (select 1 from public.job_operations o where o.production_job_id = sz.production_job_id and o.is_mandatory
                           and o.status in ('pending', 'ready')
                           and not exists (select 1 from public.machine_assignments a where a.job_operation_id = o.id and a.assignment_status in ('scheduled', 'in_progress'))) then
        perform public.set_job_status(sz.production_job_id, 'planned');
      end if;
    end loop;
  end if;

  update public.corrugation_plans set status = 'applied', applied_at = now(), applied_by = auth.uid(), schedule_settings = p_schedule,
         apply_summary = jsonb_build_object('customers', created_customers, 'products', created_products, 'orders', created_orders,
                                            'jobs', created_jobs, 'linked', linked_jobs, 'scheduled', scheduled)
   where id = pl.id;
  return (select apply_summary from public.corrugation_plans where id = pl.id);
end;
$$;

revoke execute on function public.save_corrugation_plan(uuid, jsonb), public.set_corrugation_plan_source(uuid, text),
  public.cancel_corrugation_plan(uuid, text), public.apply_corrugation_plan(uuid, jsonb) from public, anon;
grant execute on function public.save_corrugation_plan(uuid, jsonb), public.set_corrugation_plan_source(uuid, text),
  public.cancel_corrugation_plan(uuid, text), public.apply_corrugation_plan(uuid, jsonb) to authenticated;
revoke execute on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.can_view_planning() to authenticated;

-- Source files (PDF / Excel) are kept in the planning-documents bucket under corrugation/<plan id>/
do $$
begin
  if exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'objects') then
    execute $p$
      create policy "corrugation plan upload" on storage.objects for insert to authenticated
      with check (bucket_id = 'planning-documents' and (storage.foldername(name))[1] = 'corrugation' and public.has_permission('planning.manage'))
    $p$;
  end if;
end $$;
