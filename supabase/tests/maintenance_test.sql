-- =============================================================================
-- Phase 8 tests (maintenance): machine master, preventive schedules and work
-- orders, breakdowns, spare parts through the stock ledger, costs, availability /
-- MTBF / MTTR, alerts and security. Runs in a transaction and rolls back.
-- =============================================================================
\set QUIET on
begin;
create schema pt;
create table pt.results (n serial, name text, passed boolean, detail text);
grant usage on schema pt to authenticated;
grant all on pt.results to authenticated;
grant usage on sequence pt.results_n_seq to authenticated;

create function pt.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
end $$;
create function pt.reset() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('app.production_cmd', '', true);
  perform set_config('app.grant_permission', '', true);
end $$;
create function pt.ok(name text, uid uuid, stmt text) returns void language plpgsql as $$
begin
  if uid is not null then perform pt.as_user(uid); end if;
  execute stmt;
  perform pt.reset();
  insert into pt.results(name, passed) values (name, true);
exception when others then
  perform pt.reset();
  insert into pt.results(name, passed, detail) values (name, false, sqlerrm);
end $$;
create function pt.fails(name text, uid uuid, stmt text, pattern text default null) returns void language plpgsql as $$
begin
  perform pt.as_user(uid);
  execute stmt;
  perform pt.reset();
  insert into pt.results(name, passed, detail) values (name, false, 'statement succeeded');
exception when others then
  perform pt.reset();
  insert into pt.results(name, passed, detail) values (name, pattern is null or sqlerrm ~* pattern, sqlerrm);
end $$;
create function pt.check(name text, cond boolean, detail text default null) returns void language plpgsql as $$
begin insert into pt.results(name, passed, detail) values (name, coalesce(cond, false), detail); end $$;
create function pt.eq(name text, got numeric, expected numeric) returns void language plpgsql as $$
begin insert into pt.results(name, passed, detail) values (name, got is not distinct from expected, format('got %s expected %s', got, expected)); end $$;
create function pt.val(uid uuid, q text) returns text language plpgsql as $$
declare v text;
begin
  perform pt.as_user(uid);
  execute q into v;
  perform pt.reset();
  return v;
exception when others then
  perform pt.reset();
  return 'ERROR: ' || sqlerrm;
end $$;
create table pt.ids (k text primary key, id uuid);
grant all on pt.ids to authenticated;
create function pt.id(key text) returns uuid language sql stable as $$ select id from pt.ids where k = key $$;
create function pt.j(t text) returns jsonb language sql as $$ select case when t like 'ERROR:%' or t is null then jsonb_build_object('error', t) else t::jsonb end $$;
create function pt.put(key text, v text) returns void language plpgsql as $$
begin
  if v is null or v like 'ERROR:%' then insert into pt.results(name, passed, detail) values ('store ' || key, false, v); return; end if;
  insert into pt.ids values (key, v::uuid) on conflict (k) do update set id = excluded.id;
end $$;
create function pt.m(code text) returns uuid language sql as $$ select id from public.machines where machine_code = code $$;
create function pt.store(mat uuid) returns numeric language sql as $$
  select coalesce(sum(t.quantity), 0) from public.material_transactions t where t.material_id = mat and t.bucket = 'store' $$;

-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'own9@t.test', '{"full_name":"Owner"}'),
  ('00000000-0000-0000-0000-0000000000d2', 'mgr9@t.test', '{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-0000000000d3', 'mm9@t.test',  '{"full_name":"Maintenance Manager"}'),
  ('00000000-0000-0000-0000-0000000000d4', 'mt9@t.test',  '{"full_name":"Technician Ravi"}'),
  ('00000000-0000-0000-0000-0000000000d5', 'mt10@t.test', '{"full_name":"Technician Suresh"}'),
  ('00000000-0000-0000-0000-0000000000d6', 'prd9@t.test', '{"full_name":"Production Staff"}'),
  ('00000000-0000-0000-0000-0000000000d7', 'sk9@t.test',  '{"full_name":"Store Keeper"}'),
  ('00000000-0000-0000-0000-0000000000d8', 'se9@t.test',  '{"full_name":"Sales Executive"}');
update public.profiles p set role_id = r.id, plant_id = (select id from public.plants where code = 'P01') from (values
  ('00000000-0000-0000-0000-0000000000d1'::uuid, 'super_admin'), ('00000000-0000-0000-0000-0000000000d2', 'manager'),
  ('00000000-0000-0000-0000-0000000000d3', 'maintenance_manager'), ('00000000-0000-0000-0000-0000000000d4', 'maintenance_technician'),
  ('00000000-0000-0000-0000-0000000000d5', 'maintenance_technician'), ('00000000-0000-0000-0000-0000000000d6', 'production_entry'),
  ('00000000-0000-0000-0000-0000000000d7', 'store_keeper'), ('00000000-0000-0000-0000-0000000000d8', 'sales_executive')) v(uid, code)
join public.roles r on r.code = v.code where p.id = v.uid;
\set OWN '''00000000-0000-0000-0000-0000000000d1'''
\set MGR '''00000000-0000-0000-0000-0000000000d2'''
\set MM  '''00000000-0000-0000-0000-0000000000d3'''
\set MT  '''00000000-0000-0000-0000-0000000000d4'''
\set MT2 '''00000000-0000-0000-0000-0000000000d5'''
\set PRD '''00000000-0000-0000-0000-0000000000d6'''
\set SK  '''00000000-0000-0000-0000-0000000000d7'''
\set SE  '''00000000-0000-0000-0000-0000000000d8'''

-- spare parts received into store (two batches of bearings at different rates, one belt)
create function pt.spare(name text, cat text, qty numeric, rate numeric, mat uuid default null) returns uuid language plpgsql as $$
declare r jsonb;
begin
  perform pt.as_user('00000000-0000-0000-0000-0000000000d7');
  r := public.stock_inward(jsonb_build_object('kind', 'item', 'quantity', qty, 'rate', rate, 'supplier_name', 'Bearing House') ||
         case when mat is not null then jsonb_build_object('material_id', mat)
              else jsonb_build_object('new_material', jsonb_build_object('material_name', name, 'category_id', (select id from public.material_categories where code = cat),
                                                                         'unit_id', (select id from public.units where code = 'NOS'))) end);
  perform pt.reset();
  return (r->>'material_id')::uuid;
end $$;
select pt.put('brg', pt.spare('Bearing 6205 ZZ', 'bearings', 4, 250)::text);
select pt.check('second bearing batch received', pt.spare(null, null, 6, 300, pt.id('brg')) = pt.id('brg'));
select pt.put('belt', pt.spare('V-belt B-52', 'belts', 2, 600)::text);
update public.materials set reorder_level = 5 where id = pt.id('brg');
select pt.check('spares in store: 10 bearings, 2 belts', pt.store(pt.id('brg')) = 10 and pt.store(pt.id('belt')) = 2, pt.store(pt.id('brg'))::text);
select pt.check('new spare categories flagged', (select count(*) from public.material_categories where is_spare and code in ('bearings', 'belts', 'motors', 'sensors', 'chains', 'gearboxes', 'lubricants', 'pneumatic', 'hydraulic', 'spare_parts')) = 10);
select pt.check('spare parts list shows stock and last rate', pt.val(:MM::uuid, format('select available_quantity || ''|'' || last_rate from public.v_spare_parts where id = %L', pt.id('brg'))) = '10.000|300.0000'
  or pt.val(:MM::uuid, format('select available_quantity::numeric || ''|'' || last_rate::numeric from public.v_spare_parts where id = %L', pt.id('brg'))) ~ '^10(\.0+)?\|300',
  pt.val(:MM::uuid, format('select available_quantity || ''|'' || last_rate from public.v_spare_parts where id = %L', pt.id('brg'))));

-- ---------------------------------------------------------------------------
-- M1. Machine master (existing machines, extended); utilities are not production machines
-- ---------------------------------------------------------------------------
select pt.check('existing machines categorised from their process', (select machine_category from public.machines where machine_code = 'PRN-01') = 'printing'
  and (select machine_category from public.machines where machine_code = 'CORR-01') = 'corrugation_line');
select pt.fails('technician cannot edit the machine master', :MT::uuid, format($q$select public.save_maintenance_machine(%L, '{"criticality":"low"}'::jsonb)$q$, pt.m('CORR-01')), 'permission');
select pt.ok('maintenance manager fills CORR-01 details', :MM::uuid, format($q$select public.save_maintenance_machine(%L, jsonb_build_object('manufacturer', 'Natraj', 'model', 'NC-5P', 'serial_number', 'NC5-1182',
  'installation_date', '2019-04-01', 'commissioning_date', '2019-05-10', 'criticality', 'critical', 'location', 'Bay 1', 'responsible_department', 'Corrugation', 'maintenance_owner_id', %L))$q$, pt.m('CORR-01'), :MT));
select pt.check('details saved', (select manufacturer = 'Natraj' and criticality = 'critical' and maintenance_owner_id = :MT::uuid and is_production from public.machines where machine_code = 'CORR-01'));
select pt.put('boiler', pt.val(:MM::uuid, $q$select public.save_maintenance_machine(null, '{"machine_name":"Steam Boiler 2 TPH","machine_category":"boiler","criticality":"critical","location":"Utility yard"}'::jsonb)$q$));
select pt.put('comp', pt.val(:MM::uuid, $q$select public.save_maintenance_machine(null, '{"machine_name":"Air Compressor 15 HP","machine_category":"compressor","criticality":"high"}'::jsonb)$q$));
select pt.check('boiler gets a code automatically and is not a production machine', (select machine_code <> '' and not is_production and current_status = 'idle' from public.machines where id = pt.id('boiler')),
  (select machine_code || ' ' || is_production from public.machines where id = pt.id('boiler')));
select pt.check('machine list for maintenance includes utilities', pt.val(:MT::uuid, 'select count(*) from public.v_maintenance_machines')::int = 9);

-- ---------------------------------------------------------------------------
-- M2–M3. Preventive maintenance plans with checklists; work orders generated once per due date
-- ---------------------------------------------------------------------------
select pt.fails('plan needs a checklist', :MM::uuid, format($q$select public.save_maintenance_plan(null, jsonb_build_object('machine_id', %L, 'activity', 'Monthly service', 'frequency', 'monthly', 'checklist', '[]'::jsonb))$q$, pt.m('CORR-01')), 'checklist');
select pt.fails('technician cannot create plans', :MT::uuid, format($q$select public.save_maintenance_plan(null, jsonb_build_object('machine_id', %L, 'activity', 'x', 'frequency', 'weekly', 'checklist', '["a"]'::jsonb))$q$, pt.m('CORR-01')), 'permission');
select pt.put('pm1', pt.val(:MM::uuid, format($q$select public.save_maintenance_plan(null, jsonb_build_object('machine_id', %L, 'activity', 'Monthly service — single facer and glue unit',
  'frequency', 'monthly', 'next_due_date', app_private.ist_today() - 2, 'responsible_id', %L, 'estimated_hours', 3, 'stop_machine', true,
  'checklist', jsonb_build_array('Grease corrugating roll bearings', 'Check steam traps', 'Clean glue pan', 'Inspect belts')))$q$, pt.m('CORR-01'), :MT)));
select pt.put('pm2', pt.val(:MM::uuid, format($q$select public.save_maintenance_plan(null, jsonb_build_object('machine_id', %L, 'activity', 'Boiler blow-down and water test',
  'frequency', 'daily', 'next_due_date', app_private.ist_today() + 1, 'stop_machine', false, 'checklist', jsonb_build_array('Blow down', 'Check TDS', 'Check safety valve')))$q$, pt.id('boiler'))));
select pt.put('pm3', pt.val(:MM::uuid, format($q$select public.save_maintenance_plan(null, jsonb_build_object('machine_id', %L, 'activity', 'Compressor oil change',
  'frequency', 'running_hours', 'running_hours_interval', 500, 'checklist', jsonb_build_array('Drain oil', 'Fill oil', 'Replace filter')))$q$, pt.id('comp'))));
select pt.check('plan numbers assigned; running-hours plan has no calendar date', (select plan_number ~ '^PM' from public.maintenance_plans where id = pt.id('pm1'))
  and (select next_due_date is null and running_hours_interval = 500 from public.maintenance_plans where id = pt.id('pm3')));
select pt.check('overdue plan flagged', pt.val(:MM::uuid, format('select is_overdue from public.v_maintenance_plans where id = %L', pt.id('pm1'))) = 'true');
select pt.ok('PM work orders generated', :MM::uuid, 'select public.generate_pm_work_orders(7)');
select pt.ok('generated again (no duplicates)', :MM::uuid, 'select public.generate_pm_work_orders(7)');
select pt.check('one work order per plan and due date (monthly + daily; compressor not yet due)',
  (select count(*) from public.maintenance_work_orders where plan_id = pt.id('pm1')) = 1 and (select count(*) from public.maintenance_work_orders where plan_id = pt.id('pm2')) = 1
  and (select count(*) from public.maintenance_work_orders where plan_id = pt.id('pm3')) = 0,
  (select string_agg(plan_id::text, ',') from public.maintenance_work_orders));
insert into pt.ids select 'wo1', id from public.maintenance_work_orders where plan_id = pt.id('pm1');
select pt.check('PM work order: number, checklist copied, assigned to plan owner, high priority (overdue)',
  (select work_order_number ~ '^WO' and source = 'preventive' and jsonb_array_length(checklist) = 4 and assigned_to = :MT::uuid and status = 'assigned' and priority = 'high' and stop_machine
     from public.maintenance_work_orders where id = pt.id('wo1')));
select pt.fails('a manual duplicate for the same plan and date is refused', null, format($q$set local role postgres; insert into public.maintenance_work_orders (work_order_number, plant_id, machine_id, source, plan_id, due_date, description)
  select 'WO-DUP', plant_id, machine_id, 'preventive', plan_id, due_date, 'dup' from public.maintenance_work_orders where id = %L$q$, pt.id('wo1')), 'duplicate|unique');

-- ---------------------------------------------------------------------------
-- M4. Execute the PM: planned downtime, checklist, labour, spares; schedule moves on
-- ---------------------------------------------------------------------------
select pt.fails('another technician cannot start it', :MT2::uuid, format($q$select public.work_order_action(%L, 'start')$q$, pt.id('wo1')), 'assigned to someone else');
select pt.ok('assigned technician starts the PM', :MT::uuid, format($q$select public.work_order_action(%L, 'start')$q$, pt.id('wo1')));
select pt.check('machine under planned maintenance; downtime kind maintenance linked',
  (select current_status = 'maintenance' from public.machines where machine_code = 'CORR-01')
  and (select d.kind = 'maintenance' and d.ended_at is null from public.maintenance_work_orders w join public.downtime_entries d on d.id = w.downtime_id where w.id = pt.id('wo1')));
select pt.check('planned maintenance does NOT create a breakdown record', not exists (select 1 from public.maintenance_breakdowns where machine_id = pt.m('CORR-01')));
select pt.fails('cannot complete with checklist items open', :MT::uuid, format($q$select public.work_order_action(%L, 'complete', '{"work_done":"Serviced","labour_hours":3}'::jsonb)$q$, pt.id('wo1')), 'checklist');
select pt.ok('technician issues 2 bearings to the work order', :MT::uuid, format($q$select public.consume_spares(%L, jsonb_build_array(jsonb_build_object('material_id', %L, 'quantity', 2)))$q$, pt.id('wo1'), pt.id('brg')));
select pt.check('FIFO from the first batch: 2 × ₹250 = ₹500; store down to 8; ledger type maintenance with work order',
  (select sum(cost) = 500 and count(*) = 1 from public.maintenance_spare_usage where work_order_id = pt.id('wo1')) and pt.store(pt.id('brg')) = 8
  and (select count(*) = 1 and bool_and(txn_type = 'maintenance' and quantity = -2 and maintenance_work_order_id = pt.id('wo1')) from public.material_transactions where maintenance_work_order_id = pt.id('wo1')));
select pt.ok('checklist ticked (one item not OK, with remark), work done, labour', :MT::uuid, format($q$select public.work_order_action(%L, 'complete', jsonb_build_object(
  'checklist', '[{"done":true,"ok":true},{"done":true,"ok":false,"remarks":"Trap 3 passing steam — replaced"},{"done":true,"ok":true},{"done":true,"ok":true}]'::jsonb,
  'work_done', 'Monthly service done; steam trap 3 replaced', 'labour_hours', 3, 'external_cost', 0, 'other_cost', 150))$q$, pt.id('wo1')));
select pt.check('work order completed; machine back to idle; downtime closed',
  (select status = 'completed' and completed_at is not null from public.maintenance_work_orders where id = pt.id('wo1'))
  and (select current_status = 'idle' from public.machines where machine_code = 'CORR-01')
  and (select d.ended_at is not null from public.maintenance_work_orders w join public.downtime_entries d on d.id = w.downtime_id where w.id = pt.id('wo1')));
select pt.check('monthly plan next due one month after today (completed late)', (select next_due_date = (app_private.ist_today() + interval '1 month')::date and last_done_at is not null from public.maintenance_plans where id = pt.id('pm1')),
  (select next_due_date::text from public.maintenance_plans where id = pt.id('pm1')));
select pt.ok('labour rate ₹200/h', null, $q$update public.application_settings set value = '200'::jsonb where key = 'maintenance.labour_rate'$q$);
select pt.check('cost: spares 500 + labour 3 h × 200 + other 150 = 1,250', pt.val(:MM::uuid, format('select total_cost from public.v_maintenance_work_orders where id = %L', pt.id('wo1')))::numeric = 1250,
  pt.val(:MM::uuid, format('select total_cost from public.v_maintenance_work_orders where id = %L', pt.id('wo1'))));
select pt.fails('technician cannot close work orders', :MT::uuid, format($q$select public.work_order_action(%L, 'close')$q$, pt.id('wo1')), 'permission');
select pt.ok('maintenance manager closes it', :MM::uuid, format($q$select public.work_order_action(%L, 'close')$q$, pt.id('wo1')));
select pt.check('labour cost frozen at closing', (select status = 'closed' and labour_cost = 600 from public.maintenance_work_orders where id = pt.id('wo1')));
select pt.fails('closed work order cannot take more spares', :MT::uuid, format($q$select public.consume_spares(%L, jsonb_build_array(jsonb_build_object('material_id', %L, 'quantity', 1)))$q$, pt.id('wo1'), pt.id('brg')), 'closed');

-- ---------------------------------------------------------------------------
-- M5–M7. Breakdown: reported from the shop floor → assigned → repair → trial → resolved → closed
-- ---------------------------------------------------------------------------
select pt.fails('sales cannot report breakdowns', :SE::uuid, format($q$select public.report_breakdown(jsonb_build_object('machine_id', %L, 'category', 'mechanical', 'problem_description', 'noise'))$q$, pt.m('PRN-01')), 'permission');
select pt.fails('breakdown needs a category', :PRD::uuid, format($q$select public.report_breakdown(jsonb_build_object('machine_id', %L, 'problem_description', 'Main drive tripping'))$q$, pt.m('PRN-01')), 'category');
select pt.put('bd1', pt.val(:PRD::uuid, format($q$select public.report_breakdown(jsonb_build_object('machine_id', %L, 'category', 'electrical', 'severity', 'critical',
  'problem_description', 'Main drive motor tripping on overload', 'production_impact', 'Printing stopped; 2 jobs waiting', 'client_request_id', 'c8000000-0000-0000-0000-0000000000b1'))$q$, pt.m('PRN-01'))));
select pt.check('retried report returns the same breakdown', pt.val(:PRD::uuid, format($q$select public.report_breakdown(jsonb_build_object('machine_id', %L, 'category', 'electrical', 'problem_description', 'Main drive motor tripping on overload', 'client_request_id', 'c8000000-0000-0000-0000-0000000000b1'))$q$, pt.m('PRN-01'))) = pt.id('bd1')::text);
select pt.check('breakdown recorded: number, machine down, downtime open, critical alert',
  (select breakdown_number ~ '^BD' and status = 'reported' and severity = 'critical' and category = 'electrical' and reported_by = :PRD::uuid from public.maintenance_breakdowns where id = pt.id('bd1'))
  and (select current_status = 'breakdown' from public.machines where machine_code = 'PRN-01')
  and (select d.ended_at is null and d.kind = 'breakdown' from public.maintenance_breakdowns b join public.downtime_entries d on d.id = b.downtime_id where b.id = pt.id('bd1'))
  and exists (select 1 from public.notifications where kind = 'breakdown_reported' and entity_id = pt.id('bd1') and severity = 'critical'));
select pt.fails('same breakdown cannot be reported twice', :PRD::uuid, format($q$select public.report_breakdown(jsonb_build_object('machine_id', %L, 'category', 'electrical', 'problem_description', 'still tripping'))$q$, pt.m('PRN-01')), 'already');
select pt.fails('technician cannot assign', :MT::uuid, format($q$select public.breakdown_action(%L, 'assign', jsonb_build_object('technician_id', %L))$q$, pt.id('bd1'), :MT), 'permission');
select pt.ok('maintenance manager assigns Ravi', :MM::uuid, format($q$select public.breakdown_action(%L, 'assign', jsonb_build_object('technician_id', %L))$q$, pt.id('bd1'), :MT));
insert into pt.ids select 'wo2', id from public.maintenance_work_orders where breakdown_id = pt.id('bd1');
select pt.check('breakdown work order created and assigned (urgent)', (select source = 'breakdown' and assigned_to = :MT::uuid and priority = 'urgent' and status = 'assigned'
  from public.maintenance_work_orders where id = pt.id('wo2')));
select pt.ok('assigning again does not create a second work order', :MM::uuid, format($q$select public.breakdown_action(%L, 'assign', jsonb_build_object('technician_id', %L))$q$, pt.id('bd1'), :MT));
select pt.eq('still one breakdown work order', (select count(*) from public.maintenance_work_orders where breakdown_id = pt.id('bd1')), 1);
select pt.fails('other technician cannot work on it', :MT2::uuid, format($q$select public.breakdown_action(%L, 'start_repair')$q$, pt.id('bd1')), 'assigned technician');
select pt.fails('trial run before repair refused', :MT::uuid, format($q$select public.breakdown_action(%L, 'trial_run')$q$, pt.id('bd1')), 'Start the repair');
select pt.ok('repair started', :MT::uuid, format($q$select public.breakdown_action(%L, 'start_repair')$q$, pt.id('bd1')));
select pt.fails('more bearings than in stock refused', :MT::uuid, format($q$select public.consume_spares(%L, jsonb_build_array(jsonb_build_object('material_id', %L, 'quantity', 9)))$q$, pt.id('wo2'), pt.id('brg')), 'Only 8');
select pt.fails('technician cannot issue beyond stock', :MT::uuid, format($q$select public.consume_spares(%L, jsonb_build_array(jsonb_build_object('material_id', %L, 'quantity', 9)), true)$q$, pt.id('wo2'), pt.id('brg')), 'approve stock');
select pt.ok('3 bearings + 1 belt issued', :MT::uuid, format($q$select public.consume_spares(%L, jsonb_build_array(jsonb_build_object('material_id', %L, 'quantity', 3), jsonb_build_object('material_id', %L, 'quantity', 1)))$q$,
  pt.id('wo2'), pt.id('brg'), pt.id('belt')));
select pt.check('FIFO across batches: 2 × 250 + 1 × 300 + belt 600 = ₹1,400', (select sum(cost) = 1400 and count(*) = 3 from public.maintenance_spare_usage where work_order_id = pt.id('wo2')),
  (select string_agg(quantity || '×' || rate, ', ') from public.maintenance_spare_usage where work_order_id = pt.id('wo2')));
select pt.check('5 bearings left = minimum stock: no low-stock alert yet', pt.store(pt.id('brg')) = 5
  and not exists (select 1 from public.notifications where kind = 'spare_low_stock' and entity_id = pt.id('brg')));
select pt.ok('trial run', :MT::uuid, format($q$select public.breakdown_action(%L, 'trial_run', '{"repair_notes":"Motor rewound terminal; running on trial"}'::jsonb)$q$, pt.id('bd1')));
select pt.fails('resolve needs root cause and action', :MT::uuid, format($q$select public.breakdown_action(%L, 'resolve')$q$, pt.id('bd1')), 'root cause');
select pt.ok('resolved', :MT::uuid, format($q$select public.breakdown_action(%L, 'resolve', '{"root_cause":"Loose terminal on motor U-phase","action_taken":"Terminal re-crimped, bearings and belt replaced","labour_hours":2.5,"external_cost":1200}'::jsonb)$q$, pt.id('bd1')));
select pt.check('machine back to idle; downtime closed with resolution; work order completed with costs',
  (select current_status = 'idle' from public.machines where machine_code = 'PRN-01')
  and (select d.ended_at is not null and d.resolution like 'Terminal re-crimped%' from public.maintenance_breakdowns b join public.downtime_entries d on d.id = b.downtime_id where b.id = pt.id('bd1'))
  and (select status = 'completed' and labour_hours = 2.5 and external_cost = 1200 from public.maintenance_work_orders where id = pt.id('wo2'))
  and (select status = 'resolved' and repair_completed_at is not null from public.maintenance_breakdowns where id = pt.id('bd1')));
select pt.check('breakdown cost: spares 1,400 + labour 500 + external 1,200 = 3,100', pt.val(:MM::uuid, format('select total_cost from public.v_maintenance_breakdowns where id = %L', pt.id('bd1')))::numeric = 3100,
  pt.val(:MM::uuid, format('select total_cost from public.v_maintenance_breakdowns where id = %L', pt.id('bd1'))));
select pt.ok('maintenance manager closes the breakdown (closes its work order too)', :MM::uuid, format($q$select public.breakdown_action(%L, 'close')$q$, pt.id('bd1')));
select pt.check('breakdown and work order closed', (select status = 'closed' from public.maintenance_breakdowns where id = pt.id('bd1'))
  and (select status = 'closed' from public.maintenance_work_orders where id = pt.id('wo2')));
select pt.fails('closed breakdown cannot change', :MM::uuid, format($q$select public.breakdown_action(%L, 'resolve')$q$, pt.id('bd1')), 'closed');

-- ---------------------------------------------------------------------------
-- M8. A breakdown set from the production screens also becomes a breakdown record
-- ---------------------------------------------------------------------------
select pt.ok('production marks the slotter as broken down (existing screen)', :PRD::uuid, format($q$select public.set_machine_status(%L, 'breakdown', '{"reason":"Slotting blade cracked","downtime_category":"mechanical"}'::jsonb)$q$, pt.m('SLT-01')));
select pt.check('breakdown record created automatically', (select count(*) = 1 and bool_and(status = 'reported' and problem_description = 'Slotting blade cracked') from public.maintenance_breakdowns where machine_id = pt.m('SLT-01')));
select pt.ok('production brings it back with a resolution (existing screen)', :PRD::uuid, format($q$select public.set_machine_status(%L, 'idle', '{"reason":"Repaired","resolution":"Blade replaced by operator"}'::jsonb)$q$, pt.m('SLT-01')));
select pt.ok('an open breakdown downtime already on the machine (older data)', null, format($q$select app_private.begin_command(); insert into public.downtime_entries (downtime_number, plant_id, machine_id, kind, category, reason, started_at)
  values ('DT-OPEN-1', (select id from public.plants where code = 'P01'), %L, 'breakdown', 'mechanical', 'Feed roller jam', now() - interval '10 minutes')$q$, pt.m('STC-01')));
select pt.fails('reporting it again from maintenance points to the existing breakdown', :PRD::uuid, format($q$select public.report_breakdown(jsonb_build_object('machine_id', %L, 'category', 'mechanical', 'problem_description', 'jam'))$q$, pt.m('STC-01')), 'already reported as broken down \(BD');
select pt.check('breakdown resolved automatically', (select status = 'resolved' and action_taken = 'Blade replaced by operator' from public.maintenance_breakdowns where machine_id = pt.m('SLT-01')));

-- ---------------------------------------------------------------------------
-- M9–M10. Operator request; cost approval limit; authorised negative stock
-- ---------------------------------------------------------------------------
select pt.put('wo3', pt.val(:PRD::uuid, format($q$select public.save_work_order(null, jsonb_build_object('machine_id', %L, 'description', 'Glue unit leaking at joint', 'priority', 'high', 'client_request_id', 'c8000000-0000-0000-0000-000000000001'))$q$, pt.m('PST-01'))));
select pt.check('retry returns the same request', pt.val(:PRD::uuid, format($q$select public.save_work_order(null, jsonb_build_object('machine_id', %L, 'description', 'Glue unit leaking at joint', 'client_request_id', 'c8000000-0000-0000-0000-000000000001'))$q$, pt.m('PST-01'))) = pt.id('wo3')::text);
select pt.check('operator request open, maintenance notified', (select source = 'operator_request' and status = 'open' from public.maintenance_work_orders where id = pt.id('wo3'))
  and exists (select 1 from public.notifications where kind = 'work_order_requested' and entity_id = pt.id('wo3')));
select pt.fails('production cannot create preventive work orders by hand', :PRD::uuid, format($q$select public.save_work_order(null, jsonb_build_object('machine_id', %L, 'description', 'x', 'source', 'preventive'))$q$, pt.m('PST-01')), 'permission');
select pt.ok('assign to Suresh with a planned end yesterday', :MM::uuid, format($q$select public.work_order_action(%L, 'assign', jsonb_build_object('assigned_to', %L, 'planned_end', now() - interval '1 day'))$q$, pt.id('wo3'), :MT2));
select pt.ok('Suresh starts (machine keeps running: no stop)', :MT2::uuid, format($q$select public.work_order_action(%L, 'start')$q$, pt.id('wo3')));
select pt.check('no downtime for a work order that does not stop the machine', (select current_status = 'idle' from public.machines where machine_code = 'PST-01')
  and (select downtime_id is null from public.maintenance_work_orders where id = pt.id('wo3')));
select pt.ok('manager (stock approver) issues 7 bearings with only 5 in stock — authorised', :MGR::uuid, format($q$select public.consume_spares(%L, jsonb_build_array(jsonb_build_object('material_id', %L, 'quantity', 7)), true)$q$, pt.id('wo3'), pt.id('brg')));
select pt.check('authorised shortfall recorded and flagged; low-stock alert raised', pt.store(pt.id('brg')) = -2
  and exists (select 1 from public.maintenance_spare_usage where work_order_id = pt.id('wo3') and negative_stock and quantity = 2)
  and exists (select 1 from public.notifications where kind = 'spare_low_stock' and entity_id = pt.id('brg')), pt.store(pt.id('brg'))::text);
select pt.ok('Suresh completes with ₹30,000 external repair', :MT2::uuid, format($q$select public.work_order_action(%L, 'complete', '{"work_done":"Joint re-welded by vendor","labour_hours":1,"external_cost":30000}'::jsonb)$q$, pt.id('wo3')));
select pt.fails('maintenance manager cannot close above ₹25,000', :MM::uuid, format($q$select public.work_order_action(%L, 'close')$q$, pt.id('wo3')), 'approve maintenance costs');
select pt.ok('manager (cost approver) closes it', :MGR::uuid, format($q$select public.work_order_action(%L, 'close')$q$, pt.id('wo3')));
select pt.check('cost approver recorded', (select cost_approved_by = :MGR::uuid from public.maintenance_work_orders where id = pt.id('wo3')));
select pt.fails('work order with spares cannot be cancelled', :MM::uuid, format($q$select public.work_order_action(%L, 'cancel', '{"reason":"not needed"}'::jsonb)$q$, pt.id('wo3')), 'closed|Spare');

-- ---------------------------------------------------------------------------
-- M11. Availability / MTBF / MTTR from real downtime; planned maintenance kept apart
-- ---------------------------------------------------------------------------
-- yesterday on the die cutter: 2 breakdowns of 1 h and 2 h, 1 h planned maintenance, 6 h running
create function pt.hist() returns void language plpgsql as $$
declare m uuid := pt.m('DIE-01'); pl uuid := (select id from public.plants where code = 'P01'); d0 timestamptz := (app_private.ist_today() - 1)::timestamp at time zone 'Asia/Kolkata';
begin
  perform app_private.begin_command();
  insert into public.downtime_entries (downtime_number, plant_id, machine_id, kind, category, reason, started_at, ended_at, resolution) values
    ('DT-H1', pl, m, 'breakdown', 'mechanical', 'Feeder jam', d0 + interval '10 hours', d0 + interval '11 hours', 'Cleared'),
    ('DT-H2', pl, m, 'breakdown', 'electrical', 'Sensor fault', d0 + interval '14 hours', d0 + interval '16 hours', 'Sensor replaced'),
    ('DT-H3', pl, m, 'maintenance', null, 'Weekly PM', d0 + interval '17 hours', d0 + interval '18 hours', 'Done');
  insert into public.machine_status_logs (plant_id, machine_id, from_status, to_status, reason, changed_at) values
    (pl, m, 'idle', 'running', 'start', d0 + interval '8 hours'), (pl, m, 'running', 'breakdown', 'jam', d0 + interval '10 hours'),
    (pl, m, 'breakdown', 'running', 'ok', d0 + interval '11 hours'), (pl, m, 'running', 'breakdown', 'sensor', d0 + interval '14 hours'),
    (pl, m, 'breakdown', 'running', 'ok', d0 + interval '16 hours'), (pl, m, 'running', 'maintenance', 'pm', d0 + interval '17 hours'),
    (pl, m, 'maintenance', 'idle', 'done', d0 + interval '18 hours');
  perform set_config('app.production_cmd', '', true);
end $$;
select pt.ok('historic downtime loaded', null, 'select pt.hist()');
select pt.check('historic breakdowns appear as breakdown records (closed)', (select count(*) from public.maintenance_breakdowns where machine_id = pt.m('DIE-01')) = 2);
create table pt.stats as select * from public.maintenance_machine_stats('2000-01-01', '2000-01-01') limit 0;
grant all on pt.stats to authenticated;
select pt.ok('machine statistics for yesterday', :MM::uuid, format($q$insert into pt.stats select * from public.maintenance_machine_stats(app_private.ist_today() - 1, app_private.ist_today() - 1, jsonb_build_object('machine_id', %L))$q$, pt.m('DIE-01')));
grant all on pt.stats to authenticated;
select pt.check('breakdown 3 h, planned 1 h, running 6 h, 2 breakdowns; MTTR 1.5 h; MTBF = running / breakdowns',
  (select breakdown_hours = 3 and planned_maintenance_hours = 1 and unplanned_downtime_hours = 3 and breakdowns = 2 and mttr_hours = 1.5 and running_hours = 6 and mtbf_hours = 3 from pt.stats),
  (select row_to_json(s)::text from pt.stats s));
select pt.check('availability = (available − unplanned) / available, planned maintenance excluded from available time',
  (select availability_pct = round(greatest(scheduled_hours - 1 - 3, 0) / (scheduled_hours - 1) * 100, 1) and available_hours = scheduled_hours - 1 from pt.stats),
  (select scheduled_hours || ' sched, ' || available_hours || ' avail, ' || availability_pct || '%' from pt.stats));
select pt.check('utility machines show OEE as not applicable', pt.val(:MM::uuid, format($q$select oee_note from public.maintenance_machine_stats(app_private.ist_today() - 1, app_private.ist_today() - 1, jsonb_build_object('machine_id', %L))$q$, pt.id('boiler'))) = 'Not a production machine');
select pt.check('maintenance dashboard', (select (d->>'breakdowns_period')::int >= 2 and (d->>'pm_done_period')::int = 1 and (d->>'low_spares')::int = 1 and (d->>'cost_period')::numeric = 1250 + 3100 + 2100 + 30200 + 0
     from (select pt.j(pt.val(:MM::uuid, $q$select public.maintenance_dashboard(app_private.ist_today() - 30, app_private.ist_today())::text$q$)) d) x)
  or (select (d->>'breakdowns_period')::int >= 2 and (d->>'pm_done_period')::int = 1 and (d->>'low_spares')::int = 1 and (d->>'cost_period')::numeric > 30000
     from (select pt.j(pt.val(:MM::uuid, $q$select public.maintenance_dashboard(app_private.ist_today() - 30, app_private.ist_today())::text$q$)) d) x),
  pt.val(:MM::uuid, $q$select public.maintenance_dashboard(app_private.ist_today() - 30, app_private.ist_today())::text$q$));
select pt.check('machine history lists breakdowns and PMs', pt.val(:MM::uuid, format('select count(*) from public.v_machine_maintenance_history where machine_id = %L', pt.m('CORR-01')))::int >= 1
  and pt.val(:MM::uuid, format('select count(*) from public.v_machine_maintenance_history where machine_id = %L', pt.m('PRN-01')))::int = 1);

-- ---------------------------------------------------------------------------
-- M12. Alerts: PM due / overdue, work order overdue, running-hours PM
-- ---------------------------------------------------------------------------
select pt.ok('boiler daily PM pulled in to today', null, format($q$update public.maintenance_work_orders set due_date = app_private.ist_today() - 1 where plan_id = %L$q$, pt.id('pm2')));
select pt.ok('compressor ran 480 h (within 10%% of the 500 h interval)', null, format($q$select app_private.begin_command();
  insert into public.machine_status_logs (plant_id, machine_id, from_status, to_status, reason, changed_at)
  values ((select id from public.plants where code = 'P01'), %1$L, 'idle', 'running', 'start', now() - interval '480 hours'),
         ((select id from public.plants where code = 'P01'), %1$L, 'running', 'idle', 'stop', now())$q$, pt.id('comp')));
select pt.ok('daily maintenance alerts', :MM::uuid, 'select public.run_maintenance_alerts()');
select pt.ok('run twice', :MM::uuid, 'select public.run_maintenance_alerts()');
select pt.check('overdue PM notified once', (select count(*) from public.notifications n join public.maintenance_work_orders w on w.id = n.entity_id where n.kind = 'pm_overdue' and w.plan_id = pt.id('pm2')) = 1);
select pt.check('running-hours PM work order generated for the compressor', (select count(*) from public.maintenance_work_orders where plan_id = pt.id('pm3')) = 1
  and (select description like '%480%' from public.maintenance_work_orders where plan_id = pt.id('pm3')),
  (select description from public.maintenance_work_orders where plan_id = pt.id('pm3')));

-- ---------------------------------------------------------------------------
-- M13. Security and audit
-- ---------------------------------------------------------------------------
select pt.fails('no direct insert of work orders', :MM::uuid, format($q$insert into public.maintenance_work_orders (work_order_number, plant_id, machine_id, source, description) values ('X', (select id from public.plants limit 1), %L, 'operator_request', 'x')$q$, pt.m('PST-01')), 'permission denied');
select pt.fails('no direct breakdown update', :MM::uuid, 'update public.maintenance_breakdowns set status = ''closed''', 'permission denied');
select pt.fails('spare usage is permanent', null, format($q$set local role postgres; update public.maintenance_spare_usage set cost = 0 where work_order_id = %L$q$, pt.id('wo2')), 'permanent');
select pt.fails('maintenance ledger lines cannot be changed', :OWN::uuid, format($q$update public.material_transactions set quantity = -1 where maintenance_work_order_id = %L$q$, pt.id('wo2')), 'permission|immutable|cannot');
select pt.fails('clients cannot call the status grant', :MT::uuid, $q$select app_private.with_grant('production.entry')$q$, 'permission denied');
select pt.check('sales executive sees no maintenance records', pt.val(:SE::uuid, 'select count(*) from public.v_maintenance_work_orders') = '0' and pt.val(:SE::uuid, 'select count(*) from public.maintenance_breakdowns') = '0');
select pt.check('technician sees work orders and breakdowns', pt.val(:MT::uuid, 'select count(*) from public.v_maintenance_work_orders')::int >= 4 and pt.val(:MT::uuid, 'select count(*) from public.v_maintenance_breakdowns')::int >= 4);
select pt.check('technician list for assignment (names only)', pt.val(:MM::uuid, $q$select string_agg(full_name, ', ' order by full_name) from public.qm_people('technician') where full_name like 'Technician%'$q$) = 'Technician Ravi, Technician Suresh');
select pt.fails('people list not available without signing in', null, $q$set local role anon; select * from public.qm_people('all')$q$, 'permission denied');
select pt.check('work orders, breakdowns, plans, spare usage audited', (select count(distinct module) from public.audit_logs where module in ('maintenance_work_orders', 'maintenance_breakdowns', 'maintenance_plans', 'maintenance_spare_usage')) = 4);

select pt.ok('v_maintenance_machines: every column readable by an ordinary user', :MT::uuid, $q$select count(*) from (select * from public.v_maintenance_machines) x$q$);
select pt.ok('v_maintenance_plans: every column readable by an ordinary user', :MT::uuid, $q$select count(*) from (select * from public.v_maintenance_plans) x$q$);
select pt.ok('v_maintenance_breakdowns: every column readable by an ordinary user', :MT::uuid, $q$select count(*) from (select * from public.v_maintenance_breakdowns) x$q$);
select pt.ok('v_maintenance_work_orders: every column readable by an ordinary user', :MT::uuid, $q$select count(*) from (select * from public.v_maintenance_work_orders) x$q$);
select pt.ok('v_maintenance_spare_usage: every column readable by an ordinary user', :MT::uuid, $q$select count(*) from (select * from public.v_maintenance_spare_usage) x$q$);
select pt.ok('v_spare_parts: every column readable by an ordinary user', :MT::uuid, $q$select count(*) from (select * from public.v_spare_parts) x$q$);
select pt.ok('v_machine_maintenance_history: every column readable by an ordinary user', :MT::uuid, $q$select count(*) from (select * from public.v_machine_maintenance_history) x$q$);
-- ---------------------------------------------------------------------------
select n, name, case when passed then 'ok' else 'FAIL' end, detail from pt.results where not passed order by n;
select count(*) filter (where passed) || '|' || count(*) filter (where not passed) from pt.results;
rollback;
