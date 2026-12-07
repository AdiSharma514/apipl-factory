-- =============================================================================
-- APIPL — Migration 9: product types (Sheet, Box, Tray, Top, Bottom) and
-- custom sheets without Product Master entries.
--
-- * product_type gains tray / top / bottom.
-- * Order lines and jobs may be CUSTOM SHEETS: no product, the specification
--   (size, ply, GSM, BF, board spec) is stored on the order line and frozen in
--   the job. Boxes, trays, tops and bottoms still require a product.
-- * Corrugation plans: sheet lines become custom sheet lines (no product is
--   created); other types create products with the right type.
-- * New process: Folder Gluing (sheets can go to converting or straight to FG).
-- =============================================================================

alter type public.product_type add value if not exists 'tray';
alter type public.product_type add value if not exists 'top';
alter type public.product_type add value if not exists 'bottom';

-- (the new enum values are not used by statements in this migration, so it can run in one transaction)

alter table public.order_items add column if not exists item_type public.product_type not null default 'box';
update public.order_items i set item_type = p.product_type from public.products p where p.id = i.product_id;
alter table public.order_items alter column product_id drop not null;
alter table public.order_items add constraint order_items_product_or_sheet check (product_id is not null or item_type = 'sheet');
alter table public.production_jobs alter column product_id drop not null;
alter table public.corrugation_plan_sizes add column if not exists item_type public.product_type not null default 'box';
update public.corrugation_plan_sizes set item_type = case when coalesce(height, 0) > 0 then 'box' else 'sheet' end::public.product_type;

insert into public.processes (process_code, process_name, sequence_no, description)
values ('FGL', 'Folder Gluing', 65, 'Folder gluer machine (sheets / boxes)')
on conflict do nothing;

create or replace function app_private.order_items_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  p public.products%rowtype;
  job_qty numeric;
begin
  if new.product_id is null then
    -- custom item (sheets): no Product Master entry, specification lives on the order line
    if new.item_type <> 'sheet' then
      raise exception 'Item %: only sheets can be ordered without a product from the Product Master.', new.line_no;
    end if;
    if new.length is null or new.width is null then
      raise exception 'Item %: enter the sheet size (length × width).', new.line_no;
    end if;
    if new.ply is null then raise exception 'Item %: select the ply.', new.line_no; end if;
    if tg_op = 'UPDATE' and old.product_id is not null and exists (select 1 from public.production_jobs j where j.order_item_id = old.id) then
      raise exception 'The product of an item that already has jobs cannot be changed.';
    end if;
    new.description := coalesce(nullif(trim(new.description), ''), 'Sheet ' || trim_scale(new.length) || ' × ' || trim_scale(new.width) || ' mm');
    new.dimension_unit := coalesce(new.dimension_unit, 'mm');
    new.unit_id := coalesce(new.unit_id, (select id from public.units where code = 'SHEET'));
  elsif tg_op = 'INSERT' or new.product_id is distinct from old.product_id then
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
    new.item_type      := p.product_type;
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
    if nullif(item->>'product_id', '') is null and coalesce(item->>'item_type', '') <> 'sheet' then
      raise exception 'Every item needs a product (or mark it as a custom sheet).';
    end if;
    if coalesce((item->>'ordered_quantity')::numeric, 0) <= 0 then raise exception 'Ordered quantity must be greater than zero.'; end if;

    if nullif(item->>'id', '') is not null then
      select * into existing from public.order_items where id = (item->>'id')::uuid and sales_order_id = v_id;
      if not found then raise exception 'Item does not belong to this order.'; end if;
      update public.order_items set
        product_id = nullif(item->>'product_id', '')::uuid,
        item_type = coalesce(nullif(item->>'item_type', '')::public.product_type, item_type),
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
      insert into public.order_items (sales_order_id, line_no, item_type, product_id, description, length, width, height, dimension_unit,
                                      ply, gsm_config, bf_config, board_spec, ordered_quantity, unit_id, delivery_date, remarks)
      values (v_id, next_line, coalesce(nullif(item->>'item_type', '')::public.product_type, 'box'), nullif(item->>'product_id', '')::uuid, nullif(trim(item->>'description'), ''),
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
    if item.product_id is not null and src.product_id is distinct from item.product_id then
      raise exception 'The source job is for a different product.';
    end if;
  end if;
  if p_source_job_id is not null and item.product_id is not null then
    spec := src.specification || jsonb_build_object('duplicated_from', src.job_number);
  else
    -- new specification from the order line (custom sheets always use their own size; only the route is copied)
    spec := jsonb_build_object(
      'item_type', item.item_type,
      'product_id', item.product_id,
      'product_code', (select product_code from public.products where id = item.product_id),
      'product_name', coalesce((select product_name from public.products where id = item.product_id), item.description),
      'product_type', item.item_type,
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

drop view if exists public.v_order_items, public.v_production_jobs, public.v_schedule;

create view public.v_order_items as
select i.*,
       o.order_number, o.status as order_status, o.customer_id, o.customer_po_number, o.plant_id,
       c.customer_code, c.customer_name,
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, i.description) as product_name,
       u.code as unit_code,
       coalesce(js.job_quantity, 0)                         as job_quantity,
       greatest(i.ordered_quantity - coalesce(js.job_quantity, 0), 0) as remaining_quantity,
       coalesce(js.job_count, 0)                            as job_count,
       coalesce(js.completed_quantity, 0)                   as completed_quantity
  from public.order_items i
  join public.sales_orders o on o.id = i.sales_order_id
  join public.customers c on c.id = o.customer_id
  left join public.products p on p.id = i.product_id
  left join public.units u on u.id = i.unit_id
  left join lateral (
    select sum(j.planned_quantity) filter (where j.status <> 'cancelled') as job_quantity,
           count(*) filter (where j.status <> 'cancelled')                as job_count,
           sum(j.planned_quantity) filter (where j.status = 'completed')  as completed_quantity
      from public.production_jobs j where j.order_item_id = i.id
  ) js on true
 where app_private.can_view_planning() and public.can_access_plant(o.plant_id);

create view public.v_production_jobs as
select j.*,
       o.order_number, o.customer_po_number, o.status as order_status,
       c.customer_code, c.customer_name,
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, j.specification->>'description') as product_name,
       i.item_type,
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
  left join public.products p on p.id = j.product_id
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
       coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, j.specification->>'description') as product_name,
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
  left join public.products p on p.id = j.product_id
  left join public.units u on u.id = j.unit_id
 where a.assignment_status in ('scheduled', 'in_progress', 'completed')
   and app_private.can_view_planning() and public.can_access_plant(a.plant_id);

revoke all on public.v_order_items, public.v_production_jobs, public.v_schedule from anon;
revoke insert, update, delete, truncate on public.v_order_items, public.v_production_jobs, public.v_schedule from authenticated;
grant select on public.v_order_items, public.v_production_jobs, public.v_schedule to authenticated;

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
            deckle, cut_length, quantity, actual_quantity, cuts, ups, description, link_mode, product_id, production_job_id, item_type)
      values (item_id, ln, coalesce(nullif(trim(sz->>'size_text'), ''), '?'),
            nullif(sz->>'length', '')::numeric, nullif(sz->>'width', '')::numeric, nullif(sz->>'height', '')::numeric,
            nullif(sz->>'scorer_1', '')::numeric, nullif(sz->>'scorer_2', '')::numeric, nullif(sz->>'scorer_3', '')::numeric,
            nullif(sz->>'deckle', '')::numeric, nullif(sz->>'cut_length', '')::numeric,
            nullif(sz->>'quantity', '')::numeric, nullif(sz->>'actual_quantity', '')::numeric, nullif(sz->>'cuts', '')::numeric,
            nullif(sz->>'ups', '')::numeric::int, nullif(trim(sz->>'description'), ''),
            coalesce(nullif(sz->>'link_mode', ''), 'create_job'), nullif(sz->>'product_id', '')::uuid, nullif(sz->>'production_job_id', '')::uuid,
            coalesce(nullif(sz->>'item_type', '')::public.product_type,
                     case when coalesce(nullif(sz->>'height', '')::numeric, 0) > 0 then 'box' else 'sheet' end::public.product_type));
    end loop;
  end loop;
  return v_id;
end;
$$;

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
  created_customers int := 0; created_products int := 0; created_custom int := 0; created_orders int := 0; created_jobs int := 0; linked_jobs int := 0; scheduled int := 0;
  slot timestamptz;
  dur interval;
  qty numeric;
  gsm text; bf text; pos int[]; spec text;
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
      pos := case when sz.ply = 3 then array[0, 3, 4] else array[0, 1, 2, 3, 4] end;
      select string_agg(coalesce(sz.layers->p->>'gsm', '0'), '/' order by o), string_agg(coalesce(sz.layers->p->>'bf', '0'), '/' order by o)
        into gsm, bf from unnest(pos) with ordinality as u(p, o);
      if gsm ~ '(^|/)0(/|$)' then gsm := null; end if;
      if bf ~ '(^|/)0(/|$)' then bf := null; end if;
      spec := concat_ws(', ', sz.ply || '-ply', 'Reel ' || trim_scale(sz.reel_inch) || ' in',
                case when sz.height is not null and sz.height > 0 then 'Scorer ' || concat_ws('/', trim_scale(sz.scorer_1), trim_scale(sz.scorer_2), trim_scale(sz.scorer_3)) end,
                'Sheet ' || trim_scale(sz.deckle) || ' × ' || trim_scale(sz.cut_length) || ' mm', case when sz.ups > 1 then sz.ups || ' ups' end);
      if prod_id is null and sz.item_type <> 'sheet' then
        -- boxes / trays / tops / bottoms are repeat items: create them in the Product Master
        perform app_private.require_permission('products.manage');
        insert into public.products (product_code, product_name, customer_id, length, width, height, ply, gsm_config, bf_config, board_spec, product_type, unit_id, remarks)
        values (app_private.unique_code((select customer_code from public.customers where id = ord.customer_id), 'products', 'product_code', 30),
                case when (select count(*) from public.corrugation_plan_sizes x where x.item_id = sz.item_id) > 1
                     then sz.item_name || ' ' || sz.size_text else sz.item_name end,
                ord.customer_id, sz.length, sz.width, nullif(sz.height, 0), coalesce(sz.ply, 3), gsm, bf, spec, sz.item_type,
                (select id from public.units where code = 'NOS'),
                'Created from corrugation plan ' || pl.plan_number)
        returning id into prod_id;
        created_products := created_products + 1;
        update public.corrugation_plan_sizes set product_id = prod_id where id = sz.id;
      end if;
      -- sheets without a product become custom sheet lines carrying their own specification
      item_ids := item_ids || jsonb_build_array(jsonb_build_object(
        'size_id', sz.id, 'product_id', prod_id, 'item_type', sz.item_type,
        'description', case when prod_id is null then concat_ws(' — ', sz.item_name, coalesce(sz.description, 'Sheet ' || trim_scale(sz.deckle) || ' × ' || trim_scale(sz.cut_length)))
                            else coalesce(sz.description, sz.item_name) end,
        'length', coalesce(sz.length, sz.deckle), 'width', coalesce(sz.width, sz.cut_length), 'height', nullif(sz.height, 0),
        'ply', sz.ply, 'gsm_config', gsm, 'bf_config', bf, 'board_spec', spec,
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
      select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'product_id', i.product_id, 'item_type', i.item_type, 'description', i.description,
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
    created_custom := created_custom + (select count(*) from jsonb_array_elements(item_ids) x where x->>'product_id' is null);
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
         apply_summary = jsonb_build_object('customers', created_customers, 'products', created_products, 'custom_sheets', created_custom, 'orders', created_orders,
                                            'jobs', created_jobs, 'linked', linked_jobs, 'scheduled', scheduled)
   where id = pl.id;
  return (select apply_summary from public.corrugation_plans where id = pl.id);
end;
$$;

revoke execute on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.can_view_planning() to authenticated;
