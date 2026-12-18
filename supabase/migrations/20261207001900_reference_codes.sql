-- =============================================================================
-- APIPL — automatic reference codes.
--
--  * Master codes (customers, products, materials, suppliers, machines,
--    processes, shifts, operators, storage locations, cost heads) are generated
--    by the database when a record is created without one. Users never type
--    them. Existing codes are kept unchanged (some, such as process CORR or
--    unit KG, are used by the system).
--  * Codes are generated from one counter per prefix (row-locked, so two users
--    saving at the same moment always get different codes) and skip any value
--    already taken by an older record.
--  * Business references — master codes and document numbers (orders, jobs,
--    POs, GRNs, reels, issues, receipts, dispatches …) — cannot be changed
--    after creation. The only way is public.correct_reference(), restricted to
--    the owner, which needs a reason and is logged in reference_corrections.
--  * Internal primary keys stay UUIDs; all relationships use them.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Generator
-- -----------------------------------------------------------------------------
create or replace function app_private.next_master_code(p_prefix text, p_pad integer default 4, p_sep text default '-')
returns text language plpgsql security definer set search_path = '' as $$
declare val integer;
begin
  insert into public.document_counters as c (prefix, fiscal_year, last_value)
  values (p_prefix, 'MASTER', 1)
  on conflict (prefix, fiscal_year) do update set last_value = c.last_value + 1
  returning last_value into val;
  return p_prefix || p_sep || lpad(val::text, p_pad, '0');
end;
$$;

-- BEFORE INSERT: fill the code column when it is empty.
-- args: column, prefix, pad, separator
create or replace function app_private.assign_reference_code()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  col text := tg_argv[0];
  pfx text := tg_argv[1];
  pad integer := coalesce(tg_argv[2], '4')::integer;
  sep text := coalesce(tg_argv[3], '-');
  cur text := nullif(trim(to_jsonb(new) ->> col), '');
  v text;
  taken boolean;
begin
  if cur is not null then
    return jsonb_populate_record(new, jsonb_build_object(col, upper(cur)));
  end if;
  loop
    v := app_private.next_master_code(pfx, pad, sep);
    execute format('select exists (select 1 from %I.%I where %I = $1)', tg_table_schema, tg_table_name, col) into taken using v;
    exit when not taken;
  end loop;
  return jsonb_populate_record(new, jsonb_build_object(col, v));
end;
$$;

-- BEFORE UPDATE: business references are permanent once set (a reference given later, such as a reel ID on GRN receipt, may be filled once).
create or replace function app_private.protect_reference()
returns trigger language plpgsql security definer set search_path = '' as $$
declare col text;
begin
  foreach col in array tg_argv loop
    if (to_jsonb(old) ->> col) is not null and (to_jsonb(new) ->> col) is distinct from (to_jsonb(old) ->> col)
       and coalesce(current_setting('app.reference_correction', true), '') <> 'on' then
      raise exception 'The reference % cannot be changed once created.', to_jsonb(old) ->> col
        using errcode = '42501', hint = 'REFERENCE_LOCKED';
    end if;
  end loop;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Masters: generated codes + protection
-- -----------------------------------------------------------------------------
do $$
declare
  m record;
  mx integer;
begin
  for m in select * from (values
      ('customers',            'customer_code', 'CUS', 4, '-'),
      ('products',             'product_code',  'PRD', 4, '-'),
      ('materials',            'material_code', 'RM',  4, '-'),
      ('suppliers',            'supplier_code', 'SUP', 4, '-'),
      ('machines',             'machine_code',  'MC',  3, '-'),
      ('processes',            'process_code',  'PR',  2, '-'),
      ('shifts',               'shift_code',    'SH',  2, '-'),
      ('operators',            'employee_id',   'EMP', 4, '-'),
      ('fg_storage_locations', 'location_code', 'FGL', 2, '-'),
      ('rm_storage_locations', 'location_code', 'RML', 2, '-'),
      ('cost_heads',           'code',          'CH',  3, '_')
    ) v(tbl, col, pfx, pad, sep) loop
    -- start each counter after the highest existing code in the same format
    execute format('select coalesce(max(substring(%1$I from %2$L)::integer), 0) from public.%3$I where %1$I ~ %4$L',
                   m.col, '^' || m.pfx || '\' || m.sep || '([0-9]+)$', m.tbl, '^' || m.pfx || '\' || m.sep || '[0-9]+$') into mx;
    insert into public.document_counters (prefix, fiscal_year, last_value) values (m.pfx, 'MASTER', mx)
    on conflict (prefix, fiscal_year) do update set last_value = greatest(public.document_counters.last_value, excluded.last_value);
    execute format('drop trigger if exists %1$s_assign_code on public.%1$I', m.tbl);
    execute format('create trigger %1$s_assign_code before insert on public.%1$I for each row execute function app_private.assign_reference_code(%2$L, %3$L, %4$L, %5$L)',
                   m.tbl, m.col, m.pfx, m.pad, m.sep);
    execute format('drop trigger if exists %1$s_protect_reference on public.%1$I', m.tbl);
    execute format('create trigger %1$s_protect_reference before update on public.%1$I for each row execute function app_private.protect_reference(%2$L)', m.tbl, m.col);
  end loop;
end $$;

-- unit symbols (KG, NOS …) and category codes are used by the system: entered once, then fixed
create trigger units_protect_reference before update on public.units for each row execute function app_private.protect_reference('code');
create trigger material_categories_protect_reference before update on public.material_categories for each row execute function app_private.protect_reference('code');

-- -----------------------------------------------------------------------------
-- Documents: generated numbers are permanent
-- -----------------------------------------------------------------------------
do $$
declare d record;
begin
  for d in select * from (values
      ('sales_orders', 'order_number'), ('production_jobs', 'job_number'), ('corrugation_plans', 'plan_number'),
      ('production_entries', 'entry_number'), ('downtime_entries', 'downtime_number'), ('job_operation_transfers', 'transfer_number'),
      ('fg_receipts', 'receipt_number'), ('fg_stock_transfers', 'transfer_number'), ('fg_transactions', 'transaction_number'),
      ('dispatch_orders', 'dispatch_number'), ('loading_sessions', 'loading_number'), ('customer_returns', 'return_number'),
      ('expense_entries', 'expense_number'), ('costing_adjustments', 'adjustment_number'), ('management_alerts', 'alert_number'),
      ('purchase_indents', 'indent_number'), ('purchase_orders', 'po_number'), ('goods_receipts', 'grn_number'), ('grn_reels', 'reel_code'),
      ('supplier_payments', 'payment_number'), ('material_reservations', 'reservation_number'), ('material_issues', 'issue_number'),
      ('material_returns', 'return_number'), ('stock_adjustments', 'adjustment_number')
    ) v(tbl, col) loop
    if to_regclass('public.' || d.tbl) is not null then
      execute format('drop trigger if exists %1$s_protect_reference on public.%1$I', d.tbl);
      execute format('create trigger %1$s_protect_reference before update on public.%1$I for each row execute function app_private.protect_reference(%2$L)', d.tbl, d.col);
    end if;
  end loop;
end $$;

-- Phase 6 commands no longer make their own codes
create or replace function public.save_supplier(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_id;
  v_gstin text := nullif(upper(regexp_replace(coalesce(p->>'gstin', ''), '\s', '', 'g')), '');
  v_pan text := nullif(upper(regexp_replace(coalesce(p->>'pan', ''), '\s', '', 'g')), '');
begin
  perform app_private.require_permission('purchase.manage');
  if nullif(trim(p->>'supplier_name'), '') is null then raise exception 'Enter the supplier name.'; end if;
  if v_gstin is not null and v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then raise exception 'GSTIN % is not valid (15 characters, e.g. 08AAACA1234A1Z5).', v_gstin; end if;
  if v_pan is not null and v_pan !~ '^[A-Z]{5}[0-9]{4}[A-Z]$' then raise exception 'PAN % is not valid (e.g. AAACA1234A).', v_pan; end if;
  if v_gstin is not null and v_pan is not null and substring(v_gstin from 3 for 10) <> v_pan then raise exception 'PAN does not match the GSTIN.'; end if;
  if v_id is null then
    insert into public.suppliers (plant_id, supplier_name, contact_person, mobile, email, address, gstin, pan, state, city, payment_terms,
        credit_days, supplier_category, is_active, remarks)
    values (app_private.my_plant(), trim(p->>'supplier_name'), nullif(trim(p->>'contact_person'), ''), nullif(regexp_replace(coalesce(p->>'mobile', ''), '\D', '', 'g'), ''),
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

-- duplicate messages now name the record, not the code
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
    if exists (select 1 from public.materials x where lower(x.material_name) = lower(trim(p->>'material_name')) and x.plant_id = app_private.my_plant()) then
      raise exception 'A material named "%" already exists.', trim(p->>'material_name');
    end if;
    insert into public.materials (plant_id, material_code, material_name, category, category_id, unit_id, gsm, bf, paper_grade, reel_size_mm, reorder_level, description, attributes, is_active)
    values (app_private.my_plant(), nullif(upper(trim(p->>'material_code')), ''), trim(p->>'material_name'), c.base_kind, c.id,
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
end;
$$;

create or replace function public.save_rm_location(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id;
begin
  perform app_private.require_permission('materials.manage');
  if nullif(trim(p->>'location_name'), '') is null then raise exception 'Enter the location name.'; end if;
  if v_id is null then
    insert into public.rm_storage_locations (plant_id, location_name) values (app_private.my_plant(), trim(p->>'location_name')) returning id into v_id;
  else
    update public.rm_storage_locations set location_name = trim(p->>'location_name'), is_active = coalesce((p->>'is_active')::boolean, is_active)
     where id = v_id and public.can_access_plant(plant_id);
    if not found then raise exception 'Location not found.'; end if;
  end if;
  return v_id;
end;
$$;

-- cost heads: code generated when not given (system heads keep theirs)
do $$
declare src text;
begin
  select pg_get_functiondef('public.save_cost_head(uuid, jsonb)'::regprocedure) into src;
  src := replace(src, 'values (upper(trim(p->>''code'')),', 'values (nullif(upper(trim(p->>''code'')), ''''),');
  src := replace(src, 'raise exception ''Cost head code % already exists.'', upper(trim(p->>''code''));', 'raise exception ''A cost head with this name or code already exists.'';');
  execute src;
end $$;

-- -----------------------------------------------------------------------------
-- Controlled correction (owner only, reason required, logged)
-- -----------------------------------------------------------------------------
create table public.reference_corrections (
  id            uuid primary key default gen_random_uuid(),
  table_name    text not null,
  record_id     uuid not null,
  column_name   text not null,
  old_value     text,
  new_value     text not null,
  reason        text not null,
  corrected_by  uuid references public.profiles (id) on delete set null,
  corrected_by_name text,
  corrected_at  timestamptz not null default now()
);
alter table public.reference_corrections enable row level security;
revoke all on public.reference_corrections from anon;
revoke insert, update, delete, truncate on public.reference_corrections from authenticated;
grant select on public.reference_corrections to authenticated;
create policy reference_corrections_select on public.reference_corrections for select to authenticated using ((select public.current_role_code()) = 'super_admin');

create or replace function public.correct_reference(p_table text, p_id uuid, p_new_value text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  col text;
  old_v text;
  v text := upper(trim(p_new_value));
begin
  if public.current_role_code() is distinct from 'super_admin' then
    raise exception 'Only the owner can correct a reference.' using errcode = '42501';
  end if;
  col := case p_table
    when 'customers' then 'customer_code' when 'products' then 'product_code' when 'materials' then 'material_code' when 'suppliers' then 'supplier_code'
    when 'machines' then 'machine_code' when 'processes' then 'process_code' when 'shifts' then 'shift_code' when 'operators' then 'employee_id'
    when 'fg_storage_locations' then 'location_code' when 'rm_storage_locations' then 'location_code' end;
  if col is null then raise exception 'References of % cannot be corrected here. Document numbers are permanent.', p_table; end if;
  if coalesce(v, '') = '' then raise exception 'Enter the corrected reference.'; end if;
  perform app_private.require_reason(p_reason, 'correct a reference');
  execute format('select %I from public.%I where id = $1 for update', col, p_table) into old_v using p_id;
  if old_v is null then raise exception 'Record not found.'; end if;
  if old_v = v then return; end if;
  perform set_config('app.reference_correction', 'on', true);
  execute format('update public.%I set %I = $1 where id = $2', p_table, col) using v, p_id;
  perform set_config('app.reference_correction', 'off', true);
  insert into public.reference_corrections (table_name, record_id, column_name, old_value, new_value, reason, corrected_by, corrected_by_name)
  values (p_table, p_id, col, old_v, v, trim(p_reason), auth.uid(), app_private.current_username());
exception when unique_violation then
  raise exception 'The reference % is already used by another record.', v;
end;
$$;

revoke execute on function public.correct_reference(text, uuid, text, text) from anon, public;
grant execute on function public.correct_reference(text, uuid, text, text) to authenticated;
revoke execute on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.can_view_planning(), app_private.can_view_production(), app_private.can_view_fg(), app_private.ist_today(),
  app_private.op_tracks_input(public.job_operations), app_private.wip_balance(uuid, public.wip_bucket),
  app_private.ditem_qty(uuid, public.fg_stock_status, uuid), app_private.final_operation(uuid),
  app_private.can_view_materials(), app_private.can_see_rates(), app_private.can_view_purchase(), app_private.bucket_balance(uuid, text, uuid),
  app_private.indent_item_ordered(uuid), app_private.po_item_accepted(uuid), app_private.po_item_awaiting(uuid)
to authenticated;

-- -----------------------------------------------------------------------------
-- "Today" on the raw material dashboard = the production day running now
-- (before the night shift ends, that is still yesterday's production day).
-- -----------------------------------------------------------------------------
create or replace function app_private.current_production_day(p_plant uuid)
returns date language sql stable security definer set search_path = '' as $$
  select ((now() at time zone 'Asia/Kolkata') - app_private.day_start_time(p_plant))::date;
$$;
revoke execute on function app_private.current_production_day(uuid) from public, anon, authenticated;

do $$
declare src text;
begin
  select pg_get_functiondef('public.inventory_dashboard()'::regprocedure) into src;
  src := replace(src, 'app_private.period_bounds(app_private.my_plant(), app_private.ist_today(), app_private.ist_today())',
                      'app_private.period_bounds(app_private.my_plant(), app_private.current_production_day(app_private.my_plant()), app_private.current_production_day(app_private.my_plant()))');
  if src not like '%current_production_day%' then raise exception 'inventory_dashboard was not updated'; end if;
  execute src;
end $$;

-- -----------------------------------------------------------------------------
-- Names alongside codes in Phase 6 views (columns added at the end)
-- -----------------------------------------------------------------------------
create or replace view public.v_grn_items as
select gi.*, g.grn_number, g.status as grn_status, g.grn_date, g.supplier_id, g.plant_id, m.material_code, m.material_name, mc.is_paper, u.code as unit_code, pi.quantity as po_quantity,
       pi.gsm as po_gsm, pi.bf as po_bf, pi.reel_width_mm as po_reel_width_mm, loc.location_code, loc.location_name
  from public.grn_items gi join public.goods_receipts g on g.id = gi.grn_id join public.materials m on m.id = gi.material_id
  join public.material_categories mc on mc.id = m.category_id left join public.units u on u.id = gi.unit_id
  join public.purchase_order_items pi on pi.id = gi.po_item_id left join public.rm_storage_locations loc on loc.id = gi.storage_location_id
 where app_private.can_view_purchase() and public.can_access_plant(g.plant_id);
create or replace view public.v_grn_reels as
select r.*, g.grn_number, g.plant_id, m.material_code, loc.location_code, m.material_name, loc.location_name
  from public.grn_reels r join public.goods_receipts g on g.id = r.grn_id join public.grn_items gi on gi.id = r.grn_item_id
  join public.materials m on m.id = gi.material_id left join public.rm_storage_locations loc on loc.id = r.storage_location_id
 where app_private.can_view_purchase() and public.can_access_plant(g.plant_id);
create or replace view public.v_material_issues as
select i.*, j.job_number, c.customer_name, o.operation_sequence, pr.process_name, mc.machine_code, cb.full_name as confirmed_by_name,
       (select count(*) from public.material_issue_items ii where ii.issue_id = i.id) as lines,
       (select coalesce(sum(ii.quantity), 0) from public.material_issue_items ii where ii.issue_id = i.id) as issued_qty,
       (select coalesce(sum(app_private.bucket_balance(ii.lot_id, 'floor', ii.id)), 0) from public.material_issue_items ii where ii.issue_id = i.id) as open_qty,
       (select string_agg(l.lot_number, ', ' order by ii.line_no) from public.material_issue_items ii join public.material_lots l on l.id = ii.lot_id where ii.issue_id = i.id) as reels,
       mc.machine_name
  from public.material_issues i
  left join public.production_jobs j on j.id = i.production_job_id
  left join public.customers c on c.id = j.customer_id
  left join public.job_operations o on o.id = i.job_operation_id
  left join public.processes pr on pr.id = o.process_id
  left join public.machines mc on mc.id = i.machine_id
  left join public.profiles cb on cb.id = i.received_confirmed_by
 where app_private.can_view_materials() and public.can_access_plant(i.plant_id);
grant select on public.v_grn_items, public.v_grn_reels, public.v_material_issues to authenticated;

-- FG lots list their locations by name
create or replace view public.v_fg_lots as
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
       (select string_agg(distinct l.location_name, ', ') from public.fg_transactions t2 join public.fg_storage_locations l on l.id = t2.storage_location_id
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

-- -----------------------------------------------------------------------------
-- Alerts and notifications name machines, not codes (texts created from now on)
-- -----------------------------------------------------------------------------
do $$
declare src text; n0 text;
begin
  select pg_get_functiondef('public.raise_management_alerts(boolean)'::regprocedure) into src;
  n0 := src;
  src := replace(src, 'format(''%s breakdown (%s)'', m.machine_code,', 'format(''%s breakdown (%s)'', m.machine_name,');
  src := replace(src, 'format(''%s down %s min today'', x.machine_code,', 'format(''%s down %s min today'', x.machine_name,');
  src := replace(src, 'format(''%s rejection %s%% on %s'', x.machine_code,', 'format(''%s rejection %s%% on %s'', x.machine_name,');
  src := replace(src, 'm.machine_code || '' — '' || m.machine_name', 'm.machine_name');
  src := replace(src, 'x.machine_code || '' — '' || x.machine_name', 'x.machine_name');
  if src = n0 or src like '%machine_code || '' — ''%' or src like '%breakdown (%s)'''', m.machine_code%' then
    raise exception 'raise_management_alerts texts were not updated';
  end if;
  execute src;

  select pg_get_functiondef('public.set_machine_status(uuid, public.machine_status, jsonb)'::regprocedure) into src;
  n0 := src;
  src := replace(src, 'format(''%s back from %s'', m.machine_code,', 'format(''%s back from %s'', m.machine_name,');
  src := replace(src, 'format(''%s %s: %s'', m.machine_code,', 'format(''%s %s: %s'', m.machine_name,');
  if src = n0 then raise exception 'set_machine_status texts were not updated'; end if;
  execute src;
end $$;

-- -----------------------------------------------------------------------------
-- Error messages name records instead of quoting their codes
-- (only the arguments of raise exception change; logic is untouched)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_machine_status(p_machine_id uuid, p_status machine_status, p_details jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d          jsonb := coalesce(p_details, '{}'::jsonb);
  req        uuid := nullif(d->>'client_request_id', '')::uuid;
  v_reason   text := nullif(trim(d->>'reason'), '');
  v_remarks  text := nullif(trim(d->>'remarks'), '');
  v_resol    text := nullif(trim(d->>'resolution'), '');
  v_asg_id   uuid := nullif(d->>'assignment_id', '')::uuid;
  v_next_id  uuid := nullif(d->>'next_assignment_id', '')::uuid;
  v_opr_id   uuid := nullif(d->>'operator_id', '')::uuid;
  v_cat      public.downtime_category;
  m          public.machines%rowtype;
  a          public.machine_assignments%rowtype;
  op         public.job_operations%rowtype;
  j          public.production_jobs%rowtype;
  open_dt    public.downtime_entries%rowtype;
  dt_id      uuid;
  log_id     bigint;
  keep_asg   uuid;
  sh         record;
begin
  perform app_private.require_permission('production.entry');
  if req is not null then
    select l.id into log_id from public.machine_status_logs l where l.client_request_id = req;
    if found then return jsonb_build_object('log_id', log_id, 'duplicate_request', true); end if;
  end if;

  select * into m from public.machines where id = p_machine_id for update;
  if not found or not public.can_access_plant(m.plant_id) then raise exception 'Machine not found.'; end if;
  if not m.is_active then raise exception 'Machine % is inactive.', m.machine_name; end if;
  if p_status = m.current_status then
    raise exception '% is already %.', m.machine_name, replace(p_status::text, '_', ' ');
  end if;

  -- current assignment (if it is still active)
  select * into a from public.machine_assignments
   where id = m.current_assignment_id and assignment_status in ('scheduled', 'in_progress');
  keep_asg := case when found then a.id end;

  -- Leaving Breakdown / Maintenance requires the open downtime to be resolved
  select * into open_dt from public.downtime_entries where machine_id = m.id and ended_at is null for update;
  if m.current_status in ('breakdown', 'maintenance') and open_dt.id is not null then
    if v_resol is null or length(v_resol) < 3 then
      raise exception '% is under %. Record how it was resolved before changing the status.', m.machine_name, m.current_status
        using errcode = 'P0001', hint = 'RESOLUTION_REQUIRED';
    end if;
    perform app_private.begin_command();
    update public.downtime_entries set ended_at = now(), resolution = v_resol, resolved_by = auth.uid() where id = open_dt.id;
    perform app_private.notify(m.plant_id, 'downtime_resolved', 'info',
      format('%s back from %s', m.machine_name, replace(m.current_status::text, '_', ' ')),
      format('%s: %s. Resolution: %s', open_dt.downtime_number, open_dt.reason, v_resol),
      '/production/downtime', 'production.approve', 'downtime_entry', open_dt.id);
  end if;

  case p_status
    when 'running' then
      if v_asg_id is not null then
        select * into a from public.machine_assignments where id = v_asg_id;
        if not found or a.machine_id <> m.id or a.assignment_status not in ('scheduled', 'in_progress') then
          raise exception 'Select a job that is assigned to %.', m.machine_name;
        end if;
      elsif keep_asg is null then
        select a2.* into a from public.machine_assignments a2 join public.job_operations o2 on o2.id = a2.job_operation_id
         where a2.machine_id = m.id and a2.assignment_status in ('scheduled', 'in_progress')
           and o2.status in ('ready', 'in_progress', 'partially_completed')
         order by (a2.assignment_status = 'in_progress') desc, a2.scheduled_start_at limit 1;
        if not found then
          raise exception '% has no job assigned. A machine can only run a job that is assigned to it.', m.machine_name
            using errcode = 'P0001', hint = 'NO_ASSIGNMENT';
        end if;
      end if;
      select * into op from public.job_operations where id = a.job_operation_id for update;
      select * into j from public.production_jobs where id = op.production_job_id;
      if j.status not in ('planned', 'partially_started', 'in_production') then
        raise exception 'Job % is % — it cannot run.', j.job_number, replace(j.status::text, '_', ' ');
      end if;
      if op.status = 'pending' then
        raise exception 'Operation % of job % is waiting for WIP from the previous operation.', app_private.op_label(op.id), j.job_number
          using errcode = 'P0001', hint = 'WAITING_FOR_WIP';
      elsif op.status not in ('ready', 'in_progress', 'partially_completed') then
        raise exception 'Operation % is % and cannot run.', app_private.op_label(op.id), replace(op.status::text, '_', ' ');
      end if;
      v_opr_id := coalesce(v_opr_id, a.operator_id, case when m.current_assignment_id = a.id then m.current_operator_id end, m.default_operator_id);
      if v_opr_id is null then raise exception 'Select the operator running the machine.' using hint = 'OPERATOR_REQUIRED'; end if;
      if not exists (select 1 from public.operators o where o.id = v_opr_id and o.is_active and o.plant_id = m.plant_id) then
        raise exception 'Operator is inactive or belongs to another plant.';
      end if;
      log_id := app_private.apply_machine_status(m.id, 'running', v_reason, v_remarks, a.id, v_opr_id, null, req);

    when 'breakdown', 'maintenance' then
      v_reason := app_private.require_reason(v_reason, 'record a ' || p_status::text);
      v_cat := nullif(d->>'downtime_category', '')::public.downtime_category;
      if p_status = 'breakdown' and v_cat is null then
        raise exception 'Select the breakdown category.' using hint = 'CATEGORY_REQUIRED';
      end if;
      perform app_private.begin_command();
      select * into sh from app_private.shift_at(m.plant_id, now());
      insert into public.downtime_entries (downtime_number, plant_id, machine_id, kind, category, reason, remarks, assignment_id,
                                           production_job_id, job_operation_id, operator_id, shift_id, shift_date, reported_by)
      values (app_private.next_document_number('DT'), m.plant_id, m.id, p_status::text::public.downtime_kind, v_cat, v_reason, v_remarks, keep_asg,
              (select o.production_job_id from public.machine_assignments x join public.job_operations o on o.id = x.job_operation_id where x.id = keep_asg),
              (select x.job_operation_id from public.machine_assignments x where x.id = keep_asg),
              coalesce(v_opr_id, m.current_operator_id), sh.shift_id, sh.shift_date, auth.uid())
      returning id into dt_id;
      log_id := app_private.apply_machine_status(m.id, p_status, v_reason, v_remarks, keep_asg, coalesce(v_opr_id, m.current_operator_id), dt_id, req);
      perform app_private.notify(m.plant_id, p_status::text, case when p_status = 'breakdown' then 'critical' else 'warning' end,
        format('%s %s: %s', m.machine_name, case when p_status = 'breakdown' then 'BREAKDOWN' else 'under maintenance' end,
               case when v_cat is not null then initcap(replace(v_cat::text, '_', ' ')) else 'Maintenance' end),
        v_reason || coalesce(' — job ' || (select j2.job_number from public.machine_assignments x join public.job_operations o on o.id = x.job_operation_id
                                           join public.production_jobs j2 on j2.id = o.production_job_id where x.id = keep_asg), ''),
        '/production/machines/' || m.id, 'production.approve', 'downtime_entry', dt_id);

    when 'idle' then
      v_reason := app_private.require_reason(v_reason, 'set the machine idle');
      log_id := app_private.apply_machine_status(m.id, 'idle', v_reason, v_remarks, null, null, null, req);

    when 'stopped' then
      v_reason := app_private.require_reason(v_reason, 'stop the machine');
      log_id := app_private.apply_machine_status(m.id, 'stopped', v_reason, v_remarks, keep_asg, m.current_operator_id, null, req);

    when 'changeover' then
      if v_next_id is not null then
        if not exists (select 1 from public.machine_assignments x where x.id = v_next_id and x.machine_id = m.id
                         and x.assignment_status in ('scheduled', 'in_progress')) then
          raise exception 'The next job must be one assigned to %.', m.machine_name;
        end if;
      elsif v_reason is null then
        raise exception 'Give the changeover reason or select the next job.' using hint = 'REASON_REQUIRED';
      end if;
      log_id := app_private.apply_machine_status(m.id, 'changeover',
        coalesce(v_reason, 'Changeover to ' || (select j2.job_number from public.machine_assignments x join public.job_operations o on o.id = x.job_operation_id
                                                 join public.production_jobs j2 on j2.id = o.production_job_id where x.id = v_next_id)),
        v_remarks, coalesce(v_next_id, keep_asg), coalesce(v_opr_id, m.current_operator_id), null, req);

    when 'planned' then
      select x.* into a from public.machine_assignments x
       where x.machine_id = m.id and x.assignment_status in ('scheduled', 'in_progress') and (v_asg_id is null or x.id = v_asg_id)
       order by x.scheduled_start_at limit 1;
      if not found then raise exception '% has no job assigned.', m.machine_name using hint = 'NO_ASSIGNMENT'; end if;
      log_id := app_private.apply_machine_status(m.id, 'planned', v_reason, v_remarks, a.id, coalesce(v_opr_id, a.operator_id), null, req);
    else
      raise exception 'Unknown machine status %.', p_status;
  end case;

  return jsonb_build_object('log_id', log_id, 'status', p_status, 'downtime_id', dt_id, 'duplicate_request', false);
end;
$function$;
CREATE OR REPLACE FUNCTION public.record_downtime(p_downtime jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m public.machines%rowtype;
  v_start timestamptz := nullif(p_downtime->>'started_at', '')::timestamptz;
  v_end   timestamptz := nullif(p_downtime->>'ended_at', '')::timestamptz;
  req uuid := nullif(p_downtime->>'client_request_id', '')::uuid;
  new_id uuid;
  sh record;
  v_kind public.downtime_kind := coalesce(nullif(p_downtime->>'kind', '')::public.downtime_kind, 'breakdown');
begin
  perform app_private.require_permission('production.entry');
  if req is not null then
    select id into new_id from public.downtime_entries where client_request_id = req;
    if found then return new_id; end if;
  end if;
  select * into m from public.machines where id = nullif(p_downtime->>'machine_id', '')::uuid;
  if not found or not public.can_access_plant(m.plant_id) then raise exception 'Machine not found.'; end if;
  if v_start is null or v_end is null then raise exception 'Enter the start and end time.'; end if;
  if v_end <= v_start then raise exception 'End time must be after the start time.'; end if;
  if v_end > now() + interval '5 minutes' then raise exception 'A past downtime cannot end in the future. Use the machine status for ongoing breakdowns.'; end if;
  if exists (select 1 from public.downtime_entries x where x.machine_id = m.id
               and tstzrange(x.started_at, coalesce(x.ended_at, 'infinity'), '[)') && tstzrange(v_start, v_end, '[)')) then
    raise exception 'This period overlaps another downtime of %.', m.machine_name;
  end if;
  select * into sh from app_private.shift_at(m.plant_id, v_start);
  insert into public.downtime_entries (downtime_number, plant_id, machine_id, kind, category, reason, started_at, ended_at, resolution,
                                       remarks, operator_id, shift_id, shift_date, client_request_id, reported_by, resolved_by)
  values (app_private.next_document_number('DT'), m.plant_id, m.id, v_kind,
          nullif(p_downtime->>'category', '')::public.downtime_category,
          app_private.require_reason(p_downtime->>'reason', 'record a downtime'), v_start, v_end,
          app_private.require_reason(p_downtime->>'resolution', 'record a downtime (resolution)'),
          nullif(trim(p_downtime->>'remarks'), ''), nullif(p_downtime->>'operator_id', '')::uuid,
          sh.shift_id, sh.shift_date, req, auth.uid(), auth.uid())
  returning id into new_id;
  return new_id;
end;
$function$;
CREATE OR REPLACE FUNCTION public.save_machine_target(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m public.machines%rowtype;
  v_from date := coalesce(nullif(p->>'effective_from', '')::date, app_private.ist_today());
  new_id uuid;
begin
  perform app_private.require_permission('analytics.configure');
  select * into m from public.machines where id = nullif(p->>'machine_id', '')::uuid;
  if not found or not public.can_access_plant(m.plant_id) then raise exception 'Machine not found.'; end if;
  if exists (select 1 from public.machine_performance_targets where machine_id = m.id and effective_from = v_from) then
    raise exception 'Targets for % from % already exist. Use a later effective date.', m.machine_name, to_char(v_from, 'DD-Mon-YYYY');
  end if;
  insert into public.machine_performance_targets (plant_id, machine_id, effective_from, target_availability_pct, target_performance_pct,
      target_quality_pct, target_oee_pct, target_rate_per_hour, remarks, created_by, created_by_name)
  values (m.plant_id, m.id, v_from, nullif(p->>'target_availability_pct', '')::numeric, nullif(p->>'target_performance_pct', '')::numeric,
      nullif(p->>'target_quality_pct', '')::numeric, nullif(p->>'target_oee_pct', '')::numeric, nullif(p->>'target_rate_per_hour', '')::numeric,
      nullif(trim(p->>'remarks'), ''), auth.uid(), app_private.current_username())
  returning id into new_id;
  return new_id;
end;
$function$;
CREATE OR REPLACE FUNCTION public.save_ideal_cycle_time(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  m public.machines%rowtype;
  v_from date := coalesce(nullif(p->>'effective_from', '')::date, app_private.ist_today());
  v_rate numeric := nullif(p->>'ideal_rate_per_hour', '')::numeric;
  new_id uuid;
begin
  perform app_private.require_permission('analytics.configure');
  select * into m from public.machines where id = nullif(p->>'machine_id', '')::uuid;
  if not found or not public.can_access_plant(m.plant_id) then raise exception 'Machine not found.'; end if;
  if v_rate is null or v_rate <= 0 then raise exception 'Enter the ideal output per running hour (pieces/hour).'; end if;
  if nullif(trim(p->>'basis'), '') is null then raise exception 'Say where the ideal rate comes from (maker''s rated speed, time study …).'; end if;
  if exists (select 1 from public.machine_ideal_cycle_times where machine_id = m.id and effective_from = v_from) then
    raise exception 'An ideal cycle time for % from % already exists. Use a later effective date.', m.machine_name, to_char(v_from, 'DD-Mon-YYYY');
  end if;
  insert into public.machine_ideal_cycle_times (plant_id, machine_id, effective_from, ideal_rate_per_hour, basis, created_by, created_by_name)
  values (m.plant_id, m.id, v_from, v_rate, trim(p->>'basis'), auth.uid(), app_private.current_username())
  returning id into new_id;
  return new_id;
end;
$function$;
CREATE OR REPLACE FUNCTION app_private.machines_status_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' then
    new.current_status := 'idle';
    new.current_assignment_id := null;
    new.current_operator_id := null;
    return new;
  end if;
  if not app_private.in_command() and row(new.current_status, new.current_assignment_id, new.current_operator_id, new.status_reason, new.status_remarks)
       is distinct from row(old.current_status, old.current_assignment_id, old.current_operator_id, old.status_reason, old.status_remarks) then
    raise exception 'Machine status can only be changed from Live Machine Monitoring (status update).' using errcode = '42501';
  end if;
  if old.is_active and not new.is_active and old.current_status = 'running' then
    raise exception 'Machine % is running. Stop it before deactivating.', old.machine_name;
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION public.receive_material(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if not m.is_active then raise exception 'Material % is inactive.', m.material_name; end if;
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
$function$;
CREATE OR REPLACE FUNCTION public.save_grn(p_id uuid, p jsonb, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        raise exception '%: enter every reel separately (gross and core weight).', m.material_name;
      end if;
      v_qty := 0;
      for rl in select * from jsonb_array_elements(it->'reels') loop
        if coalesce(nullif(rl->>'gross_weight', '')::numeric, 0) <= coalesce(nullif(rl->>'core_weight', '')::numeric, 0) then
          raise exception '%: gross weight must be more than core weight on every reel.', m.material_name;
        end if;
        v_qty := v_qty + (rl->>'gross_weight')::numeric - coalesce(nullif(rl->>'core_weight', '')::numeric, 0);
      end loop;
    else
      v_qty := nullif(it->>'received_qty', '')::numeric;
      if v_qty is null or v_qty <= 0 then raise exception '%: enter the received quantity.', m.material_name; end if;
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
$function$;
CREATE OR REPLACE FUNCTION public.save_purchase_order(p_id uuid, p jsonb, p_items jsonb, p_reason text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    if v_qty is null or v_qty <= 0 then raise exception '%: enter the quantity.', m.material_name; end if;
    if v_rate is null or v_rate < 0 then raise exception '%: enter the rate.', m.material_name; end if;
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
      if v_qty < received then raise exception '%: % has already been received; the quantity cannot be lower.', m.material_name, app_private.fmt_qty(received); end if;
      if received > 0 and (select material_id from public.purchase_order_items where id = v_line) <> m.id then
        raise exception '%: goods were received on this line — the material cannot change.', m.material_name;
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
$function$;
CREATE OR REPLACE FUNCTION public.receive_grn(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  for li in select gi.*, pi.quantity as ordered, pi.excess_allowed_qty, m.material_code, m.material_name
              from public.grn_items gi join public.purchase_order_items pi on pi.id = gi.po_item_id join public.materials m on m.id = gi.material_id
             where gi.grn_id = g.id loop
    if app_private.po_item_accepted(li.po_item_id) + app_private.po_item_awaiting(li.po_item_id) + li.received_qty
       > li.ordered * (1 + tol / 100) + li.excess_allowed_qty then
      raise exception '%: receiving % would exceed the PO quantity % (already received %). An approver must allow the extra quantity first.',
        li.material_name, app_private.fmt_qty(li.received_qty), app_private.fmt_qty(li.ordered),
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
$function$;
CREATE OR REPLACE FUNCTION public.inspect_grn(p_id uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        raise exception '%: accepted + rejected must equal the received % .', gi.material_name, app_private.fmt_qty(gi.received_qty);
      end if;
      if rej > 0 and nullif(trim(x->>'reason'), '') is null then raise exception '%: give the reason for the rejected quantity.', gi.material_name; end if;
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
$function$;
