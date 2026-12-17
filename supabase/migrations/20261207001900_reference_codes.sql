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
