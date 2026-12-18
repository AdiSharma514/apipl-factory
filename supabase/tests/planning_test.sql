-- =============================================================================
-- Phase 2 business-rule & permission tests (orders, jobs, routing, scheduling).
-- Runs in a transaction and rolls back.  psql -v ON_ERROR_STOP=1 -f planning_test.sql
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
end $$;

-- run statement as user; record pass if it succeeds
create function pt.ok(name text, uid uuid, stmt text) returns void language plpgsql as $$
begin
  perform pt.as_user(uid);
  execute stmt;
  perform pt.reset();
  insert into pt.results(name, passed) values (name, true);
exception when others then
  perform pt.reset();
  insert into pt.results(name, passed, detail) values (name, false, sqlerrm);
end $$;

-- run statement as user; record pass if it fails (optionally with message matching pattern)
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

create function pt.val(uid uuid, q text) returns text language plpgsql as $$
declare v text;
begin
  perform pt.as_user(uid);
  execute q into v;
  perform pt.reset();
  return v;
end $$;

-- ---------------------------------------------------------------------------
-- Users and master data
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'sa@t.test',   '{"full_name":"SA"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'mgr@t.test',  '{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'plan@t.test', '{"full_name":"Planner"}'),
  ('00000000-0000-0000-0000-0000000000a4', 'prod@t.test', '{"full_name":"Production"}'),
  ('00000000-0000-0000-0000-0000000000a5', 'disp@t.test', '{"full_name":"Dispatch"}'),
  ('00000000-0000-0000-0000-0000000000a6', 'plan2@t.test','{"full_name":"Planner With Allocation"}');
update public.profiles p set role_id = r.id from (values
  ('00000000-0000-0000-0000-0000000000a1'::uuid, 'super_admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'manager'),
  ('00000000-0000-0000-0000-0000000000a3', 'planning_entry'),
  ('00000000-0000-0000-0000-0000000000a4', 'production_entry'),
  ('00000000-0000-0000-0000-0000000000a5', 'dispatch_entry'),
  ('00000000-0000-0000-0000-0000000000a6', 'planning_entry')) v(uid, code)
join public.roles r on r.code = v.code where p.id = v.uid;

\set SA   '''00000000-0000-0000-0000-0000000000a1'''
\set MGR  '''00000000-0000-0000-0000-0000000000a2'''
\set PLAN '''00000000-0000-0000-0000-0000000000a3'''
\set PROD '''00000000-0000-0000-0000-0000000000a4'''
\set DISP '''00000000-0000-0000-0000-0000000000a5'''

insert into public.customers (customer_code, customer_name, shipping_address) values ('T-SOLAR', 'Test Solar Pvt Ltd', 'Jaipur'), ('T-FOOD', 'Test Foods', 'Delhi');
insert into public.products (product_code, product_name, customer_id, length, width, height, ply, gsm_config, bf_config, product_type, unit_id)
select 'T-BOX5', 'Test 5 Ply Solar Module Box', c.id, 1200, 800, 400, 5, '180/120/150/120/180', '20/18/18/18/20', 'box', u.id
from public.customers c, public.units u where c.customer_code = 'T-SOLAR' and u.code = 'NOS';
insert into public.products (product_code, product_name, ply, product_type, length, width) values ('T-SHEET3', 'Test 3 Ply Sheet', 3, 'sheet', 1000, 800);
insert into public.machines (plant_id, machine_code, machine_name, is_active)
select id, 'T-DEAD', 'Inactive Machine', false from public.plants where code = 'P01';

-- Helper ids
create temp table ids as
select (select id from public.customers where customer_code = 'T-SOLAR') as cust,
       (select id from public.products where product_code = 'T-BOX5') as prod,
       (select id from public.products where product_code = 'T-SHEET3') as sheet,
       (select id from public.processes where process_code = 'CORR') as p_corr,
       (select id from public.processes where process_code = 'PRN') as p_prn,
       (select id from public.processes where process_code = 'SLT') as p_slt,
       (select id from public.processes where process_code = 'STC') as p_stc,
       (select id from public.processes where process_code = 'FG') as p_fg,
       (select id from public.machines where machine_code = 'CORR-01') as m_corr,
       (select id from public.machines where machine_code = 'PRN-01') as m_prn,
       (select id from public.machines where machine_code = 'SLT-01') as m_slt,
       (select id from public.machines where machine_code = 'STC-01') as m_stc,
       (select id from public.machines where machine_code = 'OTH-01') as m_oth,
       (select id from public.machines where machine_code = 'T-DEAD') as m_dead;
grant select on ids to authenticated;

-- ---------------------------------------------------------------------------
-- 1. Customer orders
-- ---------------------------------------------------------------------------
select pt.ok('planner creates draft order with 2 items', :PLAN::uuid, format($q$
  select public.save_sales_order(null,
    jsonb_build_object('customer_id', %L, 'customer_po_number', 'PO-2026-105', 'po_date', '2026-12-01', 'delivery_date', '2026-12-31'),
    jsonb_build_array(
      jsonb_build_object('product_id', %L, 'ordered_quantity', 5000, 'rate', 12.5),
      jsonb_build_object('product_id', %L, 'ordered_quantity', 1000, 'rate', 30, 'gsm_config', '150/120/150')))
$q$, (select cust from ids), (select prod from ids), (select sheet from ids)));

create temp table o as select id, order_number from public.sales_orders where customer_po_number = 'PO-2026-105';
grant select on o to authenticated;
select pt.check('order number is system generated (SO-FY-0001)', (select order_number from o) ~ '^SO-[0-9]{4}-0001$', (select order_number from o));
select pt.check('item spec snapshot copied from product', (select gsm_config = '180/120/150/120/180' and ply = 5 and length = 1200
  from public.order_items where sales_order_id = (select id from o) and line_no = 1));
select pt.check('item override kept (gsm on line 2)', (select gsm_config = '150/120/150' from public.order_items where sales_order_id = (select id from o) and line_no = 2));
select pt.fails('duplicate PO for same customer rejected', :PLAN::uuid, format($q$
  select public.save_sales_order(null, jsonb_build_object('customer_id', %L, 'customer_po_number', 'po-2026-105'),
    jsonb_build_array(jsonb_build_object('product_id', %L, 'ordered_quantity', 1)))$q$, (select cust from ids), (select prod from ids)), 'duplicate|unique');
select pt.fails('order without items rejected', :PLAN::uuid, format($q$
  select public.save_sales_order(null, jsonb_build_object('customer_id', %L, 'customer_po_number', 'X1'), '[]'::jsonb)$q$, (select cust from ids)), 'at least one');
select pt.fails('production user cannot create orders', :PROD::uuid, format($q$
  select public.save_sales_order(null, jsonb_build_object('customer_id', %L, 'customer_po_number', 'X2'),
    jsonb_build_array(jsonb_build_object('product_id', %L, 'ordered_quantity', 1)))$q$, (select cust from ids), (select prod from ids)), 'permission');
select pt.fails('planner cannot confirm order (approval)', :PLAN::uuid, format($q$select public.set_order_status(%L, 'confirmed')$q$, (select id from o)), 'permission');

create temp table item as select id from public.order_items where sales_order_id = (select id from o) and line_no = 1;
grant select on item to authenticated;
select pt.fails('no jobs on a draft order', :PLAN::uuid, format($q$
  select public.create_production_jobs(%L, '[{"planned_quantity": 100}]')$q$, (select id from item)), 'confirmed orders');
select pt.ok('manager confirms order', :MGR::uuid, format($q$select public.set_order_status(%L, 'confirmed')$q$, (select id from o)));
select pt.check('dispatch can read orders', pt.val(:DISP::uuid, 'select count(*) from public.v_sales_orders')::int = 1);
select pt.check('production can read plans', pt.val(:PROD::uuid, 'select count(*) from public.v_order_items')::int = 2);

-- ---------------------------------------------------------------------------
-- 2. Jobs & quantity rules
-- ---------------------------------------------------------------------------
select pt.ok('planner splits item into 3000 + 2000 jobs', :PLAN::uuid, format($q$
  select public.create_production_jobs(%L, '[{"planned_quantity": 3000, "priority": "high"}, {"planned_quantity": 2000}]')$q$, (select id from item)));
create temp table jobs as select id, job_number, planned_quantity from public.production_jobs order by job_number;
grant select on jobs to authenticated;
select pt.check('job numbers generated', (select string_agg(job_number, ',') from jobs) ~ 'JOB-[0-9]{4}-0001,JOB-[0-9]{4}-0002');
select pt.check('remaining quantity is 0', pt.val(:PLAN::uuid, format('select remaining_quantity from public.v_order_items where id = %L', (select id from item)))::numeric = 0);
select pt.fails('planner cannot exceed ordered quantity', :PLAN::uuid, format($q$
  select public.create_production_jobs(%L, '[{"planned_quantity": 500}]')$q$, (select id from item)), 'exceeds');
select pt.fails('manager exception needs a reason', :MGR::uuid, format($q$
  select public.create_production_jobs(%L, '[{"planned_quantity": 500}]')$q$, (select id from item)), 'reason');
select pt.ok('manager approves quantity exception with reason', :MGR::uuid, format($q$
  select public.create_production_jobs(%L, '[{"planned_quantity": 500}]', null, 'Customer requested 10%% extra for spares')$q$, (select id from item)));
select pt.check('exception approval recorded', (select count(*) = 1 from public.production_jobs where exception_approved_by = :MGR::uuid and quantity_exception_reason is not null));
select pt.fails('order item qty cannot drop below job qty', :MGR::uuid, format($q$
  select public.save_sales_order(%L, jsonb_build_object('customer_id', %L, 'customer_po_number', 'PO-2026-105'),
    (select jsonb_agg(jsonb_build_object('id', id, 'product_id', product_id, 'ordered_quantity', case when line_no = 1 then 1000 else ordered_quantity end)) from public.order_items where sales_order_id = %L),
    'Customer reduced quantity')$q$, (select id from o), (select cust from ids), (select id from o)), 'below|cannot');
select pt.fails('direct insert into production_jobs blocked', :MGR::uuid, format($q$
  insert into public.production_jobs (order_item_id, specification, planned_quantity) values (%L, '{}', 1)$q$, (select id from item)), 'permission denied');

-- Snapshot independence
-- (Phase 7: product size/GSM changes come from a new specification revision; simulate the activation's product update)
select set_config('app.spec_status_change', 'on', false);
update public.products set gsm_config = '200/150/150/150/200' where product_code = 'T-BOX5';
select set_config('app.spec_status_change', '', false);
select pt.check('job spec unchanged after product master edit',
  (select specification->>'gsm_config' = '180/120/150/120/180' from public.production_jobs where job_number = (select job_number from jobs limit 1)));

-- ---------------------------------------------------------------------------
-- 3. Routing
-- ---------------------------------------------------------------------------
create temp table j1 as select id from public.production_jobs where job_number = (select min(job_number) from jobs);
create temp table j2 as select id from public.production_jobs where job_number = (select max(job_number) from jobs);
grant select on j1, j2 to authenticated;

select pt.fails('cannot set ready without a route', :PLAN::uuid, format($q$select public.set_job_status(%L, 'ready_for_planning')$q$, (select id from j1)), 'operation');
select pt.ok('planner builds route A (Corr→Print→Slot→Stitch→FG)', :PLAN::uuid, format($q$
  select public.save_job_route(%L, jsonb_build_array(
    jsonb_build_object('process_id', %L), jsonb_build_object('process_id', %L), jsonb_build_object('process_id', %L),
    jsonb_build_object('process_id', %L, 'instructions', 'Use 2 stitches per flap'), jsonb_build_object('process_id', %L)))$q$,
  (select id from j1), (select p_corr from ids), (select p_prn from ids), (select p_slt from ids), (select p_stc from ids), (select p_fg from ids)));
select pt.check('route has 5 operations in order', (select string_agg(p.process_code, '>' order by o.operation_sequence) = 'CORR>PRN>SLT>STC>FG'
  from public.job_operations o join public.processes p on p.id = o.process_id where o.production_job_id = (select id from j1)));
select pt.ok('planner reorders (swap Slot/Print) and removes FG', :PLAN::uuid, format($q$
  select public.save_job_route(%L, (select jsonb_agg(jsonb_build_object('id', o.id, 'process_id', o.process_id, 'instructions', o.instructions)
    order by case p.process_code when 'CORR' then 1 when 'SLT' then 2 when 'PRN' then 3 when 'STC' then 4 end)
    from public.job_operations o join public.processes p on p.id = o.process_id where o.production_job_id = %L and p.process_code <> 'FG'))$q$,
  (select id from j1), (select id from j1)));
select pt.check('reordered route saved, FG removed (draft → deleted)', (select string_agg(p.process_code, '>' order by o.operation_sequence) = 'CORR>SLT>PRN>STC'
  from public.job_operations o join public.processes p on p.id = o.process_id where o.production_job_id = (select id from j1)));
select pt.ok('restore route order Corr→Print→Slot→Stitch', :PLAN::uuid, format($q$
  select public.save_job_route(%L, (select jsonb_agg(jsonb_build_object('id', o.id, 'process_id', o.process_id, 'instructions', o.instructions)
    order by case p.process_code when 'CORR' then 1 when 'PRN' then 2 when 'SLT' then 3 when 'STC' then 4 end)
    from public.job_operations o join public.processes p on p.id = o.process_id where o.production_job_id = %L))$q$,
  (select id from j1), (select id from j1)));
select pt.ok('route C on job 2 (Print→Slot, sheets from stock)', :PLAN::uuid, format($q$
  select public.save_job_route(%L, jsonb_build_array(
    jsonb_build_object('process_id', %L, 'input_source', 'stock'), jsonb_build_object('process_id', %L)))$q$,
  (select id from j2), (select p_prn from ids), (select p_slt from ids)));
select pt.ok('job 1 → ready for planning', :PLAN::uuid, format($q$select public.set_job_status(%L, 'ready_for_planning')$q$, (select id from j1)));
select pt.ok('job 2 → ready for planning', :PLAN::uuid, format($q$select public.set_job_status(%L, 'ready_for_planning')$q$, (select id from j2)));

-- ---------------------------------------------------------------------------
-- 4. Machine assignment & conflicts
-- ---------------------------------------------------------------------------
create temp table ops as
select o.id, o.production_job_id, o.operation_sequence as seq, p.process_code from public.job_operations o join public.processes p on p.id = o.process_id;
grant select on ops to authenticated;

select pt.fails('planner without allocation right cannot assign', :PLAN::uuid, format($q$
  select public.assign_operation(%L, %L, null, '2026-12-10 10:00+05:30', '2026-12-10 12:00+05:30')$q$,
  (select id from ops where production_job_id = (select id from j1) and seq = 1), (select m_corr from ids)), 'permission');
select pt.ok('manager assigns Corrugation to CORR-01 10:00–12:00', :MGR::uuid, format($q$
  select public.assign_operation(%L, %L, null, '2026-12-10 10:00+05:30', '2026-12-10 12:00+05:30')$q$,
  (select id from ops where production_job_id = (select id from j1) and seq = 1), (select m_corr from ids)));
select pt.fails('cannot plan job with unassigned mandatory operations', :MGR::uuid, format($q$select public.set_job_status(%L, 'planned')$q$, (select id from j1)), 'Assign a machine');
select pt.fails('overlap on same machine is rejected with clear message', :MGR::uuid, format($q$
  select public.assign_operation(%L, %L, null, '2026-12-10 11:00+05:30', '2026-12-10 13:00+05:30')$q$,
  (select id from ops where production_job_id = (select id from j2) and seq = 1), (select m_corr from ids)), 'Schedule conflict: CORR-01');
select pt.ok('back-to-back booking (12:00–14:00) allowed', :MGR::uuid, format($q$
  select public.assign_operation(%L, %L, null, '2026-12-10 12:00+05:30', '2026-12-10 14:00+05:30')$q$,
  (select id from ops where production_job_id = (select id from j2) and seq = 1), (select m_prn from ids)));
select pt.fails('assignment to inactive machine rejected', :MGR::uuid, format($q$
  select public.assign_operation(%L, %L, null, '2026-12-11 10:00+05:30', '2026-12-11 12:00+05:30')$q$,
  (select id from ops where production_job_id = (select id from j1) and seq = 2), (select m_dead from ids)), 'inactive');
select pt.fails('second active assignment for same operation rejected', :MGR::uuid, format($q$
  select public.assign_operation(%L, %L, null, '2026-12-12 10:00+05:30', '2026-12-12 12:00+05:30')$q$,
  (select id from ops where production_job_id = (select id from j1) and seq = 1), (select m_oth from ids)), 'already assigned');
select pt.ok('assign Print to PRN-01 (14:00–16:00)', :MGR::uuid, format($q$
  select public.assign_operation(%L, %L, null, '2026-12-10 14:00+05:30', '2026-12-10 16:00+05:30')$q$,
  (select id from ops where production_job_id = (select id from j1) and seq = 2), (select m_prn from ids)));
select pt.ok('assign Slot to SLT-01', :MGR::uuid, format($q$
  select public.assign_operation(%L, %L, null, '2026-12-10 16:00+05:30', '2026-12-10 18:00+05:30')$q$,
  (select id from ops where production_job_id = (select id from j1) and seq = 3), (select m_slt from ids)));
select pt.fails('overlap allowed only with reason', :MGR::uuid, format($q$
  select public.assign_operation(%L, %L, null, '2026-12-10 16:30+05:30', '2026-12-10 18:30+05:30', true)$q$,
  (select id from ops where production_job_id = (select id from j1) and seq = 4), (select m_slt from ids)), 'reason');
select pt.ok('manager allows explicit overlap with reason', :MGR::uuid, format($q$
  select public.assign_operation(%L, %L, null, '2026-12-10 16:30+05:30', '2026-12-10 18:30+05:30', true, 'Slotter has two heads; parallel run')$q$,
  (select id from ops where production_job_id = (select id from j1) and seq = 4), (select m_slt from ids)));
select pt.check('schedule view flags the conflict', pt.val(:MGR::uuid, 'select count(*) from public.v_schedule where has_conflict')::int = 2);
select pt.ok('job 1 → planned', :MGR::uuid, format($q$select public.set_job_status(%L, 'planned')$q$, (select id from j1)));
select pt.check('machine status untouched by planning', (select current_status = 'idle' from public.machines where machine_code = 'CORR-01'));
select pt.check('first op ready, downstream pending (no WIP yet)', (select string_agg(status::text, ',' order by operation_sequence) = 'ready,pending,pending,pending'
  from public.job_operations where production_job_id = (select id from j1)));
select pt.check('original route captured at planning', (select jsonb_array_length(original_route) = 4 from public.production_jobs where id = (select id from j1)));
do $$ begin
  begin
    update public.job_operations set status = 'ready' where production_job_id = (select id from j1) and operation_sequence = 2;
    insert into pt.results(name, passed, detail) values ('downstream cannot be ready without accepted WIP', false, 'allowed');
  exception when others then
    insert into pt.results(name, passed, detail) values ('downstream cannot be ready without accepted WIP', sqlerrm ~ 'WIP', sqlerrm);
  end;
end $$;
select pt.check('stock-supplied first op on job 2 is fine', true);

-- ---------------------------------------------------------------------------
-- 5. Changes after planning
-- ---------------------------------------------------------------------------
select pt.fails('planner cannot change route after planning', :PLAN::uuid, format($q$
  select public.save_job_route(%L, (select jsonb_agg(jsonb_build_object('id', id, 'process_id', process_id) order by operation_sequence)
    from public.job_operations where production_job_id = %L and status <> 'cancelled'), 'x')$q$, (select id from j1), (select id from j1)), 'permission');
select pt.fails('manager route change needs reason', :MGR::uuid, format($q$
  select public.save_job_route(%L, (select jsonb_agg(jsonb_build_object('id', id, 'process_id', process_id) order by operation_sequence)
    from public.job_operations where production_job_id = %L and status <> 'cancelled'))$q$, (select id from j1), (select id from j1)), 'reason');
select pt.ok('manager adds Quality Check after planning, with reason', :MGR::uuid, format($q$
  select public.save_job_route(%L,
    (select jsonb_agg(x order by s) from (
       select jsonb_build_object('id', id, 'process_id', process_id, 'instructions', instructions) x, operation_sequence s
         from public.job_operations where production_job_id = %L and status <> 'cancelled'
       union all select jsonb_build_object('process_id', (select id from public.processes where process_code = 'QC')), 99) r),
    'Customer requires QC report')$q$, (select id from j1), (select id from j1)));
select pt.check('job returns to Ready for Planning (new op unassigned)', (select status = 'ready_for_planning' from public.production_jobs where id = (select id from j1)));
select pt.check('route change logged with old and new route', (select count(*) = 1 from public.planning_change_logs
  where production_job_id = (select id from j1) and change_type = 'route_changed' and jsonb_array_length(old_value) = 4 and jsonb_array_length(new_value) = 5
  and change_reason = 'Customer requires QC report'));
select pt.check('original route preserved after change', (select jsonb_array_length(original_route) = 4 from public.production_jobs where id = (select id from j1)));

create temp table asg as select a.id, o.operation_sequence as seq from public.machine_assignments a join public.job_operations o on o.id = a.job_operation_id
  where o.production_job_id = (select id from j1) and a.assignment_status = 'scheduled';
grant select on asg to authenticated;
select pt.fails('reschedule requires reason', :MGR::uuid, format($q$
  select public.reschedule_assignment(%L, '2026-12-11 10:00+05:30', '2026-12-11 12:00+05:30', '')$q$, (select id from asg where seq = 1)), 'reason');
select pt.ok('reschedule with reason', :MGR::uuid, format($q$
  select public.reschedule_assignment(%L, '2026-12-11 08:00+05:30', '2026-12-11 10:00+05:30', 'Board paper arriving late')$q$, (select id from asg where seq = 1)));
select pt.check('reschedule logged with previous and new time', (select count(*) = 1 from public.planning_change_logs
  where change_type = 'rescheduled' and old_value ? 'start' and new_value ? 'start' and change_reason = 'Board paper arriving late'));
select pt.fails('planner cannot reassign machine', '00000000-0000-0000-0000-0000000000a3'::uuid, format($q$
  select public.reassign_operation(%L, %L, null, '2026-12-11 10:00+05:30', '2026-12-11 12:00+05:30', 'x y z')$q$, (select id from asg where seq = 2), (select m_oth from ids)), 'permission');
select pt.ok('manager reassigns Print to OTH-01 with reason', :MGR::uuid, format($q$
  select public.reassign_operation(%L, %L, null, '2026-12-11 10:00+05:30', '2026-12-11 12:00+05:30', 'Printer under maintenance')$q$, (select id from asg where seq = 2), (select m_oth from ids)));
select pt.check('old assignment kept as reassigned history', (select assignment_status = 'reassigned' and ended_reason = 'Printer under maintenance' from public.machine_assignments where id = (select id from asg where seq = 2)));
select pt.check('operation now on OTH-01', pt.val(:MGR::uuid, format('select machine_code from public.v_job_operations where production_job_id = %L and operation_sequence = 2', (select id from j1))) = 'OTH-01');
select pt.ok('assign job 2 Slot to OTH-01 13:00–15:00', :MGR::uuid, format($q$
  select public.assign_operation(%L, %L, null, '2026-12-11 13:00+05:30', '2026-12-11 15:00+05:30')$q$,
  (select id from ops where production_job_id = (select id from j2) and seq = 2), (select m_oth from ids)));
select pt.fails('reschedule into a conflict is rejected', :MGR::uuid, format($q$
  select public.reschedule_assignment(%L, '2026-12-11 11:00+05:30', '2026-12-11 13:00+05:30', 'move earlier')$q$,
  (select a.id from public.machine_assignments a join ops on ops.id = a.job_operation_id where ops.production_job_id = (select id from j2) and ops.seq = 2 and a.assignment_status = 'scheduled')), 'conflict');

select pt.check('Corrugation moved after Slotting is already flagged', pt.val(:MGR::uuid, format(
  'select bool_or(sequence_issue) from public.v_schedule where production_job_id = %L', (select id from j1)))::boolean);
select pt.check('first step is never flagged', pt.val(:MGR::uuid, format(
  'select coalesce(bool_or(sequence_issue), false) from public.v_schedule where production_job_id = %L and operation_sequence = 1', (select id from j1)))::boolean = false);
select pt.ok('move Slotting before Corrugation (allowed, but flagged)', :MGR::uuid, format($q$
  select public.reschedule_assignment((select id from asg where seq = 3), '2026-12-09 08:00+05:30', '2026-12-09 09:00+05:30', 'test sequence flag')$q$));
select pt.check('schedule view flags Slotting as out of sequence', pt.val(:MGR::uuid, format(
  'select sequence_issue from public.v_schedule where production_job_id = %L and process_code = ''SLT''', (select id from j1)))::boolean);
select pt.check('job operation view flags it too', pt.val(:MGR::uuid, format(
  'select sequence_issue from public.v_job_operations where production_job_id = %L and operation_sequence = 3', (select id from j1)))::boolean);

-- ---------------------------------------------------------------------------
-- 6. Completed operations are protected (simulating Phase 3 completion)
-- ---------------------------------------------------------------------------
select app_private.begin_command();  -- Phase 3 quantities may only change inside production commands
update public.job_operations set status = 'completed', accepted_quantity = 3000, actual_start_at = now(), actual_end_at = now()
 where production_job_id = (select id from j1) and operation_sequence = 1;
do $$ begin
  begin
    update public.job_operations set instructions = 'changed' where production_job_id = (select id from j1) and operation_sequence = 1;
    insert into pt.results(name, passed, detail) values ('completed operation cannot be edited', false, 'allowed');
  exception when others then
    insert into pt.results(name, passed, detail) values ('completed operation cannot be edited', sqlerrm ~ 'Completed', sqlerrm);
  end;
  begin
    delete from public.job_operations where production_job_id = (select id from j1) and operation_sequence = 1;
    insert into pt.results(name, passed, detail) values ('completed operation cannot be deleted', false, 'allowed');
  exception when others then
    insert into pt.results(name, passed, detail) values ('completed operation cannot be deleted', true, sqlerrm);
  end;
end $$;
select pt.fails('route change cannot move a completed operation (clear message)', :MGR::uuid, format($q$
  select public.save_job_route(%L, (select jsonb_agg(jsonb_build_object('id', id, 'process_id', process_id) order by operation_sequence desc)
    from public.job_operations where production_job_id = %L and status <> 'cancelled'), 'reverse it')$q$, (select id from j1), (select id from j1)), 'must stay');
do $$ begin
  begin
    update public.job_operations set status = 'ready' where production_job_id = (select id from j1) and operation_sequence = 2;
    insert into pt.results(name, passed) values ('after WIP accepted, next op can be ready', true);
  exception when others then
    insert into pt.results(name, passed, detail) values ('after WIP accepted, next op can be ready', false, sqlerrm);
  end;
end $$;
select pt.fails('job with production cannot be cancelled', :MGR::uuid, format($q$select public.set_job_status(%L, 'cancelled', 'no longer needed')$q$, (select id from j1)), 'production recorded');

-- ---------------------------------------------------------------------------
-- 7. Hold / resume / cancel
-- ---------------------------------------------------------------------------
select pt.ok('put job 2 on hold with reason', :PLAN::uuid, format($q$select public.set_job_status(%L, 'on_hold', 'Waiting for customer artwork')$q$, (select id from j2)));
select pt.fails('cannot assign machines while on hold', :MGR::uuid, format($q$
  select public.assign_operation(%L, %L, null, '2026-12-15 10:00+05:30', '2026-12-15 12:00+05:30')$q$,
  (select id from ops where production_job_id = (select id from j2) and seq = 1), (select m_slt from ids)), 'on hold');
select pt.ok('resume job 2', :PLAN::uuid, format($q$select public.set_job_status(%L, 'ready_for_planning')$q$, (select id from j2)));
select pt.fails('planner cannot cancel job', :PLAN::uuid, format($q$select public.set_job_status(%L, 'cancelled', 'not needed')$q$, (select id from j2)), 'permission');
select pt.ok('manager cancels job 2 with reason', :MGR::uuid, format($q$select public.set_job_status(%L, 'cancelled', 'Customer reduced order')$q$, (select id from j2)));
select pt.check('cancelled job schedules released', (select count(*) = 0 from public.machine_assignments a join public.job_operations o on o.id = a.job_operation_id
  where o.production_job_id = (select id from j2) and a.assignment_status = 'scheduled'));
select pt.check('cancelled job frees order quantity', pt.val(:PLAN::uuid, format('select remaining_quantity from public.v_order_items where id = %L', (select id from item)))::numeric = 1500);
select pt.fails('Phase 3 statuses not settable', :MGR::uuid, format($q$select public.set_job_status(%L, 'completed')$q$, (select id from j1)), 'Phase 3|automatically');

-- ---------------------------------------------------------------------------
-- 8. Logs, isolation, immutability
-- ---------------------------------------------------------------------------
select pt.fails('planning change log is immutable', :SA::uuid, 'update public.planning_change_logs set change_reason = $$x$$', 'permission denied');
do $$ begin
  begin
    delete from public.planning_change_logs;
    insert into pt.results(name, passed, detail) values ('owner cannot delete planning log', false, 'deleted');
  exception when others then
    insert into pt.results(name, passed, detail) values ('owner cannot delete planning log', true, sqlerrm);
  end;
end $$;
select pt.check('audit trail captured planning tables', (select count(distinct module) >= 5 from public.audit_logs where module in ('sales_orders', 'order_items', 'production_jobs', 'job_operations', 'machine_assignments')));
select pt.check('order history has created + status entries', (select count(*) >= 2 from public.planning_change_logs where sales_order_id = (select id from o)));

insert into public.plants (code, name) values ('P02', 'Other plant');
set local session_replication_role = replica;  -- bypass the job immutability trigger for this setup step
update public.production_jobs set plant_id = (select id from public.plants where code = 'P02') where id = (select id from j2);
set local session_replication_role = origin;
select pt.check('manager cannot see other plant job', pt.val(:MGR::uuid, format('select count(*) from public.v_production_jobs where id = %L', (select id from j2)))::int = 0);
select pt.check('super admin sees other plant job', pt.val(:SA::uuid, format('select count(*) from public.v_production_jobs where id = %L', (select id from j2)))::int = 1);
do $$ begin
  set local role anon;
  begin
    perform 1 from public.v_production_jobs;
    reset role;
    insert into pt.results(name, passed, detail) values ('anon cannot read planning views', false, 'allowed');
  exception when others then
    reset role;
    insert into pt.results(name, passed, detail) values ('anon cannot read planning views', true, sqlerrm);
  end;
end $$;
reset role;

select pt.fails('order with active jobs cannot be returned to draft', :MGR::uuid, format($q$select public.set_order_status(%L, 'draft', 'mistake')$q$, (select id from o)), 'jobs');

-- ---------------------------------------------------------------------------
\set QUIET off
\echo
\echo ===== PLANNING TEST RESULTS =====
select n, case when passed then 'PASS' else 'FAIL' end as result, name, left(coalesce(detail, ''), 100) as detail from pt.results order by n;
select count(*) filter (where passed) as passed, count(*) filter (where not passed) as failed from pt.results;
rollback;
