-- =============================================================================
-- Phase 3 tests: machine status, production entries, downtime, WIP ledger,
-- transfers, completion, corrections, permissions. Includes the 8 critical
-- scenarios of the specification. Runs in a transaction and rolls back.
--   psql -v ON_ERROR_STOP=1 -f production_test.sql
-- (Concurrent double transfer is also tested with two real sessions in
--  production_concurrency.sh.)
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
end $$;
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
  ('00000000-0000-0000-0000-0000000000a6', 'prod2@t.test','{"full_name":"Production 2"}');
update public.profiles p set role_id = r.id from (values
  ('00000000-0000-0000-0000-0000000000a1'::uuid, 'super_admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'manager'),
  ('00000000-0000-0000-0000-0000000000a3', 'planning_entry'),
  ('00000000-0000-0000-0000-0000000000a4', 'production_entry'),
  ('00000000-0000-0000-0000-0000000000a5', 'dispatch_entry'),
  ('00000000-0000-0000-0000-0000000000a6', 'production_entry')) v(uid, code)
join public.roles r on r.code = v.code where p.id = v.uid;

\set SA    '''00000000-0000-0000-0000-0000000000a1'''
\set MGR   '''00000000-0000-0000-0000-0000000000a2'''
\set PLAN  '''00000000-0000-0000-0000-0000000000a3'''
\set PROD  '''00000000-0000-0000-0000-0000000000a4'''
\set DISP  '''00000000-0000-0000-0000-0000000000a5'''
\set PROD2 '''00000000-0000-0000-0000-0000000000a6'''

insert into public.customers (customer_code, customer_name, shipping_address) values ('T-SOLAR', 'Test Solar Pvt Ltd', 'Jaipur');
insert into public.products (product_code, product_name, customer_id, length, width, height, ply, product_type)
select 'T-BOX5', 'Test 5 Ply Box', c.id, 1200, 800, 400, 5, 'box' from public.customers c where c.customer_code = 'T-SOLAR';
insert into public.shifts (plant_id, shift_code, shift_name, start_time, end_time)
select id, v.c, v.n, v.s::time, v.e::time from public.plants, (values ('A', 'Shift A', '06:00', '14:00'), ('B', 'Shift B', '14:00', '22:00'), ('C', 'Night', '22:00', '06:00')) v(c, n, s, e)
where code = 'P01';
insert into public.operators (plant_id, employee_id, employee_name)
select id, v.e, v.n from public.plants, (values ('OP1', 'Ramesh'), ('OP2', 'Suresh')) v(e, n) where code = 'P01';

create table pt.ref as
select (select id from public.customers where customer_code = 'T-SOLAR') as cust,
       (select id from public.products where product_code = 'T-BOX5') as prod,
       (select id from public.operators where employee_id = 'OP1') as op1,
       (select id from public.operators where employee_id = 'OP2') as op2,
       (select id from public.machines where machine_code = 'CORR-01') as m_corr,
       (select id from public.machines where machine_code = 'PRN-01') as m_prn,
       (select id from public.machines where machine_code = 'SLT-01') as m_slt,
       (select id from public.machines where machine_code = 'DIE-01') as m_die;
grant select on pt.ref to authenticated;

create function pt.m(code text) returns uuid language sql as $$ select id from public.machines where machine_code = code $$;
create function pt.op(job uuid, seq int) returns uuid language sql as $$
  select id from public.job_operations where production_job_id = job and operation_sequence = seq and status <> 'cancelled' $$;
create function pt.opq(job uuid, seq int, col text) returns numeric language plpgsql as $$
declare v numeric;
begin execute format('select %I from public.job_operations where id = %L', col, pt.op(job, seq)) into v; return v; end $$;
create function pt.wip(job uuid, seq int, bucket text) returns numeric language sql as $$
  select coalesce(sum(quantity), 0) from public.wip_transactions where job_operation_id = pt.op(job, seq) and wip_transactions.bucket::text = wip.bucket $$;
create function pt.asg(job uuid, seq int) returns uuid language sql as $$
  select id from public.machine_assignments where job_operation_id = pt.op(job, seq) and assignment_status in ('scheduled', 'in_progress') $$;
create function pt.status(code text) returns text language sql as $$ select current_status::text from public.machines where machine_code = code $$;

-- Build a planned job: order → confirm → job → route → assign every op → planned
create function pt.make_job(tag text, qty numeric, procs text[], inputs text[] default null) returns uuid language plpgsql as $$
declare
  r pt.ref;
  oid uuid; iid uuid; jid uuid; ops jsonb; o record; base timestamptz;
begin
  select * into r from pt.ref;
  perform pt.as_user('00000000-0000-0000-0000-0000000000a2');
  oid := public.save_sales_order(null, jsonb_build_object('customer_id', r.cust, 'customer_po_number', 'PO-' || tag, 'delivery_date', (now() + interval '10 days')::date),
           jsonb_build_array(jsonb_build_object('product_id', r.prod, 'ordered_quantity', qty, 'rate', 10)));
  perform public.set_order_status(oid, 'confirmed');
  select id into iid from public.order_items where sales_order_id = oid;
  perform public.create_production_jobs(iid, jsonb_build_array(jsonb_build_object('planned_quantity', qty)));
  select id into jid from public.production_jobs where order_item_id = iid;
  select jsonb_agg(jsonb_build_object('process_id', p.id, 'input_source', coalesce(inputs[u.i], 'previous_operation')) order by u.i) into ops
    from unnest(procs) with ordinality u(code, i) join public.processes p on p.process_code = u.code;
  perform public.save_job_route(jid, ops);
  perform public.set_job_status(jid, 'ready_for_planning');
  base := date_trunc('hour', now()) + ((select count(*) from public.production_jobs) * interval '1 day');
  for o in select x.id, x.operation_sequence, p.process_code from public.job_operations x join public.processes p on p.id = x.process_id
            where x.production_job_id = jid order by x.operation_sequence loop
    perform public.assign_operation(o.id,
      (select id from public.machines where machine_code = case o.process_code when 'CORR' then 'CORR-01' when 'PRN' then 'PRN-01'
         when 'SLT' then 'SLT-01' when 'DIE' then 'DIE-01' when 'STC' then 'STC-01' when 'PST' then 'PST-01' else 'OTH-01' end),
      null, base + (o.operation_sequence - 1) * interval '2 hours', base + o.operation_sequence * interval '2 hours');
  end loop;
  perform public.set_job_status(jid, 'planned');
  perform pt.reset();
  return jid;
end $$;

create table pt.jobs (tag text primary key, id uuid);
insert into pt.jobs values ('A', pt.make_job('A', 5000, array['CORR', 'PRN', 'SLT']));
insert into pt.jobs values ('B', pt.make_job('B', 3000, array['CORR', 'DIE']));
insert into pt.jobs values ('C', pt.make_job('C', 2000, array['PRN', 'SLT'], array['stock', 'previous_operation']));
create function pt.j(tag text) returns uuid language sql as $$ select id from pt.jobs where jobs.tag = j.tag $$;

select pt.check('setup: three planned jobs', (select count(*) = 3 from public.production_jobs where status = 'planned'));
select pt.check('setup: first op ready, later ops pending', (select status = 'ready' from public.job_operations where id = pt.op(pt.j('A'), 1))
  and (select status = 'pending' from public.job_operations where id = pt.op(pt.j('A'), 2)));
select pt.check('every machine has a starting status log', (select bool_and(exists (select 1 from public.machine_status_logs l where l.machine_id = m.id)) from public.machines m));

-- ---------------------------------------------------------------------------
-- Shifts across midnight
-- ---------------------------------------------------------------------------
select pt.check('10:00 IST is shift A, same day', (select s.shift_code = 'A' and x.shift_date = '2026-12-09'
  from app_private.shift_at((select id from public.plants where code = 'P01'), '2026-12-09 10:00+05:30') x join public.shifts s on s.id = x.shift_id));
select pt.check('23:30 IST is night shift, same day', (select s.shift_code = 'C' and x.shift_date = '2026-12-09'
  from app_private.shift_at((select id from public.plants where code = 'P01'), '2026-12-09 23:30+05:30') x join public.shifts s on s.id = x.shift_id));
select pt.check('02:00 IST is night shift of the previous day', (select s.shift_code = 'C' and x.shift_date = '2026-12-08'
  from app_private.shift_at((select id from public.plants where code = 'P01'), '2026-12-09 02:00+05:30') x join public.shifts s on s.id = x.shift_id));

-- ---------------------------------------------------------------------------
-- Machine status rules
-- ---------------------------------------------------------------------------
select pt.check('assignment did not make the machine Running', pt.status('CORR-01') = 'idle');
select pt.check('live board shows CORR-01 as Planned', pt.val(:PROD::uuid,
  format('select display_status from public.v_machine_live where id = %L', pt.m('CORR-01'))) = 'planned');
select pt.fails('direct status edit is blocked (even for machine admins)', :MGR::uuid, format(
  $q$update public.machines set current_status = 'running' where id = %L$q$, pt.m('CORR-01')), 'Live Machine Monitoring');
select pt.fails('planner cannot change machine status', :PLAN::uuid, format(
  $q$select public.set_machine_status(%L, 'running', '{}')$q$, pt.m('CORR-01')), 'permission');
select pt.fails('Running needs an operator', :PROD::uuid, format(
  $q$select public.set_machine_status(%L, 'running', '{}')$q$, pt.m('CORR-01')), 'operator');
select pt.fails('machine without a job cannot run', :PROD::uuid, format(
  $q$select public.set_machine_status(%L, 'running', jsonb_build_object('operator_id', %L))$q$, pt.m('STC-01'), (select op1 from pt.ref)), 'no job assigned');
select pt.fails('printing cannot run before WIP arrives', :PROD::uuid, format(
  $q$select public.set_machine_status(%L, 'running', jsonb_build_object('operator_id', %L, 'assignment_id', %L))$q$,
  pt.m('PRN-01'), (select op1 from pt.ref), pt.asg(pt.j('A'), 2)), 'waiting for WIP');
select pt.ok('CORR-01 Running on job A with operator', :PROD::uuid, format(
  $q$select public.set_machine_status(%L, 'running', jsonb_build_object('operator_id', %L, 'assignment_id', %L, 'client_request_id', '10000000-0000-0000-0000-000000000001'))$q$,
  pt.m('CORR-01'), (select op1 from pt.ref), pt.asg(pt.j('A'), 1)));
select pt.ok('retrying the same status request is harmless', :PROD::uuid, format(
  $q$select public.set_machine_status(%L, 'running', jsonb_build_object('operator_id', %L, 'client_request_id', '10000000-0000-0000-0000-000000000001'))$q$,
  pt.m('CORR-01'), (select op1 from pt.ref)));
select pt.check('machine running, actual start recorded on op/assignment/job',
  pt.status('CORR-01') = 'running'
  and (select status = 'in_progress' and actual_start_at is not null from public.job_operations where id = pt.op(pt.j('A'), 1))
  and (select assignment_status = 'in_progress' and actual_start_at is not null from public.machine_assignments where id = pt.asg(pt.j('A'), 1))
  and (select status = 'in_production' and actual_start_at is not null from public.production_jobs where id = pt.j('A')));
select pt.eq('one status log for that request', (select count(*) from public.machine_status_logs where client_request_id = '10000000-0000-0000-0000-000000000001'), 1);
select pt.fails('Running → Running is rejected', :PROD::uuid, format(
  $q$select public.set_machine_status(%L, 'running', jsonb_build_object('operator_id', %L))$q$, pt.m('CORR-01'), (select op1 from pt.ref)), 'already');
select pt.fails('Idle needs a reason', :PROD::uuid, format($q$select public.set_machine_status(%L, 'idle', '{}')$q$, pt.m('CORR-01')), 'reason');
select pt.check('order follows job (in production)', (select o.status = 'in_production' from public.sales_orders o join public.production_jobs j on j.sales_order_id = o.id where j.id = pt.j('A')));

-- ---------------------------------------------------------------------------
-- SCENARIO 1: cumulative entries 1000 + 1500 + 2500 = 5000
-- ---------------------------------------------------------------------------
select pt.fails('gross must be > 0', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 0))$q$, pt.op(pt.j('A'), 1)), 'greater than zero');
select pt.fails('rejected cannot exceed gross', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 10, 'rejected_quantity', 11))$q$, pt.op(pt.j('A'), 1)), 'more than the gross');
select pt.fails('planner cannot record production', :PLAN::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 10))$q$, pt.op(pt.j('A'), 1)), 'permission');
select pt.fails('wrong machine rejected', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'machine_id', %L, 'gross_quantity', 10))$q$, pt.op(pt.j('A'), 1), pt.m('PRN-01')), 'assigned to CORR-01');
select pt.ok('entry 1: 1000', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object(
  'job_operation_id', %L, 'gross_quantity', 1020, 'rejected_quantity', 20, 'client_request_id', '20000000-0000-0000-0000-000000000001',
  'start_time', now() - interval '3 hours', 'end_time', now() - interval '2 hours'))$q$, pt.op(pt.j('A'), 1)));
select pt.ok('network retry of entry 1 does not duplicate', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object(
  'job_operation_id', %L, 'gross_quantity', 1020, 'rejected_quantity', 20, 'client_request_id', '20000000-0000-0000-0000-000000000001'))$q$, pt.op(pt.j('A'), 1)));
select pt.eq('only one row for the retried request', (select count(*) from public.production_entries where client_request_id = '20000000-0000-0000-0000-000000000001'), 1);
select pt.fails('identical entry (new request id) is flagged as duplicate', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object(
  'job_operation_id', %L, 'gross_quantity', 1020, 'rejected_quantity', 20,
  'start_time', (select start_time from public.production_entries where client_request_id = '20000000-0000-0000-0000-000000000001'),
  'end_time', (select end_time from public.production_entries where client_request_id = '20000000-0000-0000-0000-000000000001')))$q$, pt.op(pt.j('A'), 1)), 'identical');
select pt.ok('entry 2: 1500', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 1500, 'operator_id', %L))$q$, pt.op(pt.j('A'), 1), (select op2 from pt.ref)));
select pt.check('entry result shows updated balance', (pt.val(:PROD2::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 2500))->>'balance_quantity'$q$, pt.op(pt.j('A'), 1))))::numeric = 0);
select pt.eq('scenario 1: accepted total 5000', pt.opq(pt.j('A'), 1, 'accepted_quantity'), 5000);
select pt.eq('scenario 1: rejected total 20', pt.opq(pt.j('A'), 1, 'rejected_quantity'), 20);
select pt.eq('scenario 1: output WIP 5000', pt.wip(pt.j('A'), 1, 'output'), 5000);
select pt.eq('scenario 1: three posted entries', (select count(*) from public.production_entries where job_operation_id = pt.op(pt.j('A'), 1) and entry_status = 'posted'), 3);
select pt.check('entry numbers PE-FY-nnnn and shift auto-filled', (select bool_and(entry_number ~ '^PE-[0-9]{4}-[0-9]{4}$' and shift_id is not null) from public.production_entries));
select pt.check('live board: progress 100%', pt.val(:PROD::uuid, format('select progress_pct from public.v_machine_live where id = %L', pt.m('CORR-01')))::numeric = 100);

-- ---------------------------------------------------------------------------
-- SCENARIO 6: overproduction blocked without approval
-- ---------------------------------------------------------------------------
select pt.fails('scenario 6: overproduction blocked for data entry', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 100))$q$, pt.op(pt.j('A'), 1)), 'Overproduction');
select pt.fails('approval request needs a reason', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 100, 'request_approval', true))$q$, pt.op(pt.j('A'), 1)), 'reason');
select pt.ok('data entry sends overproduction for approval', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 100, 'request_approval', true, 'overproduction_reason', 'Extra sheets for trimming'))$q$, pt.op(pt.j('A'), 1)));
select pt.eq('pending entry not counted', pt.opq(pt.j('A'), 1, 'accepted_quantity'), 5000);
select pt.check('manager notified about approval', pt.val(:MGR::uuid, $q$select count(*) from public.notifications where kind = 'overproduction'$q$)::int = 1
  and pt.val(:PROD::uuid, $q$select count(*) from public.notifications where kind = 'overproduction'$q$)::int = 0);
select pt.fails('data entry cannot approve', :PROD::uuid, $q$select public.approve_production_entry((select id from public.production_entries where entry_status = 'pending_approval'), true)$q$, 'permission');
select pt.ok('manager approves', :MGR::uuid, $q$select public.approve_production_entry((select id from public.production_entries where entry_status = 'pending_approval'), true, 'OK')$q$);
select pt.eq('approved overproduction posted: 5100', pt.opq(pt.j('A'), 1, 'accepted_quantity'), 5100);
select pt.check('approval recorded on the entry', (select approved_by = :MGR::uuid and overproduction from public.production_entries where reason = 'Extra sheets for trimming'));

-- ---------------------------------------------------------------------------
-- SCENARIO 2: printing 5000, transfer 3000 onward, 2000 remain
-- ---------------------------------------------------------------------------
select pt.fails('printing entry before WIP is transferred', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 10, 'operator_id', %L))$q$, pt.op(pt.j('A'), 2), (select op1 from pt.ref)), 'Transfer WIP first');
select pt.fails('planner cannot transfer WIP', :PLAN::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'quantity', 10))$q$, pt.op(pt.j('A'), 1)), 'permission');
select pt.fails('transfer more than available', :PROD::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'quantity', 5101))$q$, pt.op(pt.j('A'), 1)), 'Only 5,100');
select pt.fails('cannot skip mandatory Printing', :PROD::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'to_operation_id', %L, 'quantity', 100))$q$, pt.op(pt.j('A'), 1), pt.op(pt.j('A'), 3)), 'skip mandatory');
select pt.fails('manager exception still needs a reason', :MGR::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'to_operation_id', %L, 'quantity', 100))$q$, pt.op(pt.j('A'), 1), pt.op(pt.j('A'), 3)), 'reason');
select pt.ok('manager exception: 100 straight to slotting', :MGR::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'to_operation_id', %L, 'quantity', 100, 'exception_reason', 'Plain sheets, no print needed'))$q$, pt.op(pt.j('A'), 1), pt.op(pt.j('A'), 3)));
select pt.check('exception transfer flagged', (select is_exception and approved_by = :MGR::uuid from public.job_operation_transfers where to_operation_id = pt.op(pt.j('A'), 3)));
select pt.fails('cannot move WIP backwards', :PROD::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'to_operation_id', %L, 'quantity', 1))$q$, pt.op(pt.j('A'), 3), pt.op(pt.j('A'), 1)), 'forward');
select pt.ok('transfer 5000 corrugation → printing (default next op)', :PROD::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'quantity', 5000, 'client_request_id', '30000000-0000-0000-0000-000000000001'))$q$, pt.op(pt.j('A'), 1)));
select pt.ok('retried transfer is not repeated', :PROD::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'quantity', 5000, 'client_request_id', '30000000-0000-0000-0000-000000000001'))$q$, pt.op(pt.j('A'), 1)));
select pt.eq('corrugation output after transfers', pt.wip(pt.j('A'), 1, 'output'), 0);
select pt.eq('printing input received', pt.wip(pt.j('A'), 2, 'input'), 5000);
select pt.check('printing became ready', (select status = 'ready' from public.job_operations where id = pt.op(pt.j('A'), 2)));
select pt.ok('PRN-01 running job A', :PROD::uuid, format($q$select public.set_machine_status(%L, 'running', jsonb_build_object('operator_id', %L, 'assignment_id', %L))$q$, pt.m('PRN-01'), (select op2 from pt.ref), pt.asg(pt.j('A'), 2)));
select pt.fails('printing cannot consume more than received', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 5001))$q$, pt.op(pt.j('A'), 2)), 'Only 5,000');
select pt.ok('printing records 5000', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 5000))$q$, pt.op(pt.j('A'), 2)));
select pt.eq('printing input consumed', pt.wip(pt.j('A'), 2, 'input'), 0);
select pt.ok('transfer 3000 printing → slotting', :PROD::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'quantity', 3000))$q$, pt.op(pt.j('A'), 2)));
select pt.eq('scenario 2: 2000 remain at printing', pt.wip(pt.j('A'), 2, 'output'), 2000);
select pt.eq('scenario 2: slotting received 3000 (+100 exception)', pt.wip(pt.j('A'), 3, 'input'), 3100);
select pt.check('WIP view agrees', pt.val(:PROD::uuid, format('select output_balance from public.v_wip_balances where job_operation_id = %L', pt.op(pt.j('A'), 2)))::numeric = 2000
  and pt.val(:PROD::uuid, format('select transferred_out from public.v_wip_balances where job_operation_id = %L', pt.op(pt.j('A'), 2)))::numeric = 3000);

-- ---------------------------------------------------------------------------
-- SCENARIO 3: the same WIP cannot be transferred twice
-- ---------------------------------------------------------------------------
select pt.ok('transfer remaining 2000', :PROD::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'quantity', 2000))$q$, pt.op(pt.j('A'), 2)));
select pt.fails('scenario 3: second transfer of the same 2000 fails', :PROD2::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'quantity', 2000))$q$, pt.op(pt.j('A'), 2)), 'Only 0');
select pt.eq('printing output never negative', pt.wip(pt.j('A'), 2, 'output'), 0);
select pt.fails('ledger rows are permanent', :SA::uuid, 'delete from public.wip_transactions', 'permission denied|permanent');
do $$ begin
  update public.wip_transactions set quantity = 1;
  insert into pt.results(name, passed, detail) values ('ledger cannot be edited even by owner', false, 'allowed');
exception when others then
  insert into pt.results(name, passed, detail) values ('ledger cannot be edited even by owner', sqlerrm ~ 'permanent', sqlerrm);
end $$;

-- ---------------------------------------------------------------------------
-- SCENARIO 4: breakdown → status, downtime, notification
-- ---------------------------------------------------------------------------
select pt.fails('breakdown needs a category', :PROD::uuid, format($q$select public.set_machine_status(%L, 'breakdown', '{"reason": "Ink pump failed"}')$q$, pt.m('PRN-01')), 'category');
select pt.fails('breakdown needs a reason', :PROD::uuid, format($q$select public.set_machine_status(%L, 'breakdown', '{"downtime_category": "mechanical"}')$q$, pt.m('PRN-01')), 'reason');
select pt.ok('scenario 4: report breakdown on PRN-01', :PROD::uuid, format($q$select public.set_machine_status(%L, 'breakdown', '{"reason": "Ink pump failed", "downtime_category": "mechanical"}')$q$, pt.m('PRN-01')));
select pt.check('scenario 4: machine status is breakdown', pt.status('PRN-01') = 'breakdown');
select pt.check('scenario 4: open downtime linked to job', (select ended_at is null and category = 'mechanical' and production_job_id = pt.j('A') and downtime_number ~ '^DT-'
  from public.downtime_entries where machine_id = pt.m('PRN-01')));
select pt.check('scenario 4: managers notified (critical)', pt.val(:MGR::uuid, $q$select count(*) from public.notifications where kind = 'breakdown' and severity = 'critical'$q$)::int = 1);
select pt.check('printing paused (partially completed)', (select status = 'partially_completed' from public.job_operations where id = pt.op(pt.j('A'), 2)));
select pt.check('live board shows the breakdown', pt.val(:PROD::uuid, format('select downtime_reason from public.v_machine_live where id = %L', pt.m('PRN-01'))) = 'Ink pump failed');
select pt.fails('Breakdown → Running without resolution is blocked', :PROD::uuid, format($q$select public.set_machine_status(%L, 'running', '{}')$q$, pt.m('PRN-01')), 'resolved');
select pt.fails('only one open downtime per machine', :PROD::uuid, format($q$select public.record_downtime(jsonb_build_object('machine_id', %L, 'started_at', now() - interval '10 minutes', 'ended_at', now() + interval '1 minute', 'reason', 'x power', 'resolution', 'back', 'category', 'electrical'))$q$, pt.m('PRN-01')), 'overlaps');
select pt.ok('resolve breakdown → idle', :PROD::uuid, format($q$select public.resolve_downtime((select id from public.downtime_entries where machine_id = %L and ended_at is null), 'Pump replaced')$q$, pt.m('PRN-01')));
select pt.check('downtime closed with duration', (select ended_at is not null and duration_minutes >= 0 and resolution = 'Pump replaced' from public.downtime_entries where machine_id = pt.m('PRN-01')));
select pt.check('machine idle after repair', pt.status('PRN-01') = 'idle');
select pt.check('status history kept (running → breakdown → idle)', (select string_agg(to_status::text, '>' order by id) from public.machine_status_logs where machine_id = pt.m('PRN-01')) = 'idle>running>breakdown>idle');
select pt.ok('past downtime can be recorded', :PROD::uuid, format($q$select public.record_downtime(jsonb_build_object('machine_id', %L, 'started_at', now() - interval '5 hours', 'ended_at', now() - interval '4 hours', 'reason', 'Power cut', 'resolution', 'Grid restored', 'category', 'electrical'))$q$, pt.m('SLT-01')));
select pt.fails('downtime cannot be edited directly', :MGR::uuid, 'update public.downtime_entries set reason = ''x''', 'permission denied');
select pt.fails('maintenance needs a reason', :PROD::uuid, format($q$select public.set_machine_status(%L, 'maintenance', '{}')$q$, pt.m('DIE-01')), 'reason');
select pt.ok('maintenance', :PROD::uuid, format($q$select public.set_machine_status(%L, 'maintenance', '{"reason": "Weekly greasing"}')$q$, pt.m('DIE-01')));
select pt.ok('maintenance done → idle with resolution', :PROD::uuid, format($q$select public.set_machine_status(%L, 'idle', '{"reason": "Maintenance over", "resolution": "Greased and tested"}')$q$, pt.m('DIE-01')));

-- ---------------------------------------------------------------------------
-- SCENARIO 5: two jobs with different routes are tracked independently
-- ---------------------------------------------------------------------------
select pt.fails('CORR-01 cannot run job B while running job A (needs changeover/idle)', :PROD::uuid, format($q$select public.set_machine_status(%L, 'running', jsonb_build_object('assignment_id', %L))$q$, pt.m('CORR-01'), pt.asg(pt.j('B'), 1)), 'already');
select pt.ok('CORR-01 changeover to job B', :PROD::uuid, format($q$select public.set_machine_status(%L, 'changeover', jsonb_build_object('next_assignment_id', %L))$q$, pt.m('CORR-01'), pt.asg(pt.j('B'), 1)));
select pt.check('job A corrugation paused', (select status = 'partially_completed' from public.job_operations where id = pt.op(pt.j('A'), 1)));
select pt.ok('CORR-01 running job B', :PROD::uuid, format($q$select public.set_machine_status(%L, 'running', jsonb_build_object('operator_id', %L))$q$, pt.m('CORR-01'), (select op1 from pt.ref)));
select pt.check('running on job B', pt.val(:PROD::uuid, format('select job_number from public.v_machine_live where id = %L', pt.m('CORR-01')))
  = (select job_number from public.production_jobs where id = pt.j('B')));
select pt.ok('job B corrugation 3000', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 3000))$q$, pt.op(pt.j('B'), 1)));
select pt.ok('job B transfer 1200 to die cutting', :PROD::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'quantity', 1200))$q$, pt.op(pt.j('B'), 1)));
select pt.eq('scenario 5: job B corrugation WIP 1800', pt.wip(pt.j('B'), 1, 'output'), 1800);
select pt.eq('scenario 5: job B die input 1200', pt.wip(pt.j('B'), 2, 'input'), 1200);
select pt.eq('scenario 5: job A corrugation unaffected', pt.wip(pt.j('A'), 1, 'output'), 0);
select pt.eq('scenario 5: job A slotting unaffected', pt.wip(pt.j('A'), 3, 'input'), 5100);
select pt.fails('WIP cannot cross jobs', :PROD::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'to_operation_id', %L, 'quantity', 1))$q$, pt.op(pt.j('B'), 1), pt.op(pt.j('A'), 2)), 'same job');

-- ---------------------------------------------------------------------------
-- SCENARIO 8: job from stock enters printing without corrugation
-- ---------------------------------------------------------------------------
select pt.ok('PRN-01 running job C (stock route)', :PROD::uuid, format($q$select public.set_machine_status(%L, 'running', jsonb_build_object('operator_id', %L, 'assignment_id', %L))$q$, pt.m('PRN-01'), (select op2 from pt.ref), pt.asg(pt.j('C'), 1)));
select pt.ok('scenario 8: printing from stock records 2000', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 2000))$q$, pt.op(pt.j('C'), 1)));
select pt.check('scenario 8: no corrugation in route, no input WIP needed', (select count(*) = 0 from public.job_operations o join public.processes p on p.id = o.process_id where o.production_job_id = pt.j('C') and p.process_code = 'CORR')
  and pt.opq(pt.j('C'), 1, 'accepted_quantity') = 2000);
select pt.fails('stock-fed operation cannot receive transfers', :PROD::uuid, format($q$select public.transfer_wip(jsonb_build_object('from_operation_id', %L, 'to_operation_id', %L, 'quantity', 1))$q$, pt.op(pt.j('C'), 1), pt.op(pt.j('C'), 1)), 'forward|stock');
select pt.fails('job running on a machine cannot be put on hold', :MGR::uuid, format($q$select public.set_job_status(%L, 'on_hold', 'Customer asked to wait')$q$, pt.j('C')), 'running on PRN-01');

-- ---------------------------------------------------------------------------
-- SCENARIO 7: old entries are corrected only by adjustment / reversal (audited)
-- ---------------------------------------------------------------------------
create table pt.e1 as select id, gross_quantity, rejected_quantity from public.production_entries where client_request_id = '20000000-0000-0000-0000-000000000001';
grant select on pt.e1 to authenticated;
select pt.fails('scenario 7: entries cannot be edited', :MGR::uuid, 'update public.production_entries set gross_quantity = 1', 'permission denied');
select pt.fails('scenario 7: entries cannot be deleted', :SA::uuid, 'delete from public.production_entries', 'permission denied');
do $$ begin
  update public.production_entries set gross_quantity = 1 where id = (select id from pt.e1);
  insert into pt.results(name, passed, detail) values ('scenario 7: not even by the database owner', false, 'allowed');
exception when others then
  insert into pt.results(name, passed, detail) values ('scenario 7: not even by the database owner', sqlerrm ~ 'permanent', sqlerrm);
end $$;
select pt.fails('data entry cannot adjust', :PROD::uuid, format($q$select public.adjust_production_entry(%L, -10, 0, 'typo')$q$, (select id from pt.e1)), 'permission');
select pt.fails('adjustment cannot remove WIP that already moved on', :MGR::uuid, format($q$select public.adjust_production_entry(%L, -100, 0, 'Counted wrongly')$q$, (select id from pt.e1)), 'already moved on');
select pt.ok('slotting runs and records 3100 with 100 rejected', :PROD::uuid, format($q$
  select public.set_machine_status(%L, 'running', jsonb_build_object('operator_id', %L, 'assignment_id', %L));
  select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 3100, 'rejected_quantity', 100, 'client_request_id', '20000000-0000-0000-0000-000000000009'))$q$,
  pt.m('SLT-01'), (select op1 from pt.ref), pt.asg(pt.j('A'), 3), pt.op(pt.j('A'), 3)));
select pt.check('rejected quantity never becomes WIP', pt.wip(pt.j('A'), 3, 'output') = 3000);
select pt.fails('adjustment needs a reason', :MGR::uuid, $q$select public.adjust_production_entry((select id from public.production_entries where client_request_id = '20000000-0000-0000-0000-000000000009'), 0, 50, null)$q$, 'reason');
select pt.ok('scenario 7: manager adjusts (+50 rejected)', :MGR::uuid, $q$select public.adjust_production_entry((select id from public.production_entries where client_request_id = '20000000-0000-0000-0000-000000000009'), 0, 50, 'QC found 50 more damaged')$q$);
select pt.check('original entry untouched', (select gross_quantity = 3100 and rejected_quantity = 100 from public.production_entries where client_request_id = '20000000-0000-0000-0000-000000000009'));
select pt.check('adjustment row points at the original', (select count(*) = 1 from public.production_entries a join public.production_entries o on o.id = a.reference_entry_id
  where a.entry_type = 'adjustment' and o.client_request_id = '20000000-0000-0000-0000-000000000009' and a.reason = 'QC found 50 more damaged'));
select pt.eq('totals corrected: accepted 2950', pt.opq(pt.j('A'), 3, 'accepted_quantity'), 2950);
select pt.eq('totals corrected: rejected 150', pt.opq(pt.j('A'), 3, 'rejected_quantity'), 150);
select pt.eq('WIP corrected: 2950', pt.wip(pt.j('A'), 3, 'output'), 2950);
select pt.check('scenario 7: correction is in the audit log', (select count(*) >= 1 from public.audit_logs where module = 'production_entries' and action = 'INSERT'
  and new_values->>'entry_type' = 'adjustment' and user_id = :MGR::uuid));
select pt.ok('operator records 500 on job B by mistake', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 500, 'operator_id', (select op1 from pt.ref), 'client_request_id', '20000000-0000-0000-0000-000000000010'))$q$, pt.op(pt.j('B'), 2)));
select pt.fails('another user cannot reverse it', :PROD2::uuid, $q$select public.reverse_production_entry((select id from public.production_entries where client_request_id = '20000000-0000-0000-0000-000000000010'), 'wrong job')$q$, 'manager');
select pt.ok('operator reverses own entry within 15 minutes', :PROD::uuid, $q$select public.reverse_production_entry((select id from public.production_entries where client_request_id = '20000000-0000-0000-0000-000000000010'), 'Wrong job selected')$q$);
select pt.fails('cannot reverse twice', :MGR::uuid, $q$select public.reverse_production_entry((select id from public.production_entries where client_request_id = '20000000-0000-0000-0000-000000000010'), 'again')$q$, 'already reversed');
select pt.eq('reversal restored the total', pt.opq(pt.j('B'), 2, 'accepted_quantity'), 0);
select pt.eq('reversal returned the input WIP', pt.wip(pt.j('B'), 2, 'input'), 1200);

-- ---------------------------------------------------------------------------
-- Completion
-- ---------------------------------------------------------------------------
select pt.ok('complete job A corrugation (5100 ≥ 5000)', :PROD::uuid, format($q$select public.complete_operation(%L)$q$, pt.op(pt.j('A'), 1)));
select pt.check('assignment completed with actual end', (select assignment_status = 'completed' and actual_end_at is not null from public.machine_assignments where job_operation_id = pt.op(pt.j('A'), 1)));
select pt.check('CORR-01 keeps running job B', pt.status('CORR-01') = 'running');
select pt.fails('no entries on a completed operation', :PROD::uuid, format($q$select public.submit_production_entry(jsonb_build_object('job_operation_id', %L, 'gross_quantity', 1))$q$, pt.op(pt.j('A'), 1)), 'already completed');
select pt.ok('complete printing', :PROD::uuid, format($q$select public.complete_operation(%L)$q$, pt.op(pt.j('A'), 2)));
select pt.check('PRN-01 (running job C) unaffected', pt.status('PRN-01') = 'running');
select pt.fails('short close needs a reason', :PROD::uuid, format($q$select public.complete_operation(%L)$q$, pt.op(pt.j('A'), 3)), 'reason');
select pt.ok('short close slotting with reason', :PROD::uuid, format($q$select public.complete_operation(%L, 'Balance cancelled by customer')$q$, pt.op(pt.j('A'), 3)));
select pt.check('SLT-01 set idle automatically with a log', pt.status('SLT-01') = 'idle'
  and (select reason like 'Operation completed%' from public.machine_status_logs where machine_id = pt.m('SLT-01') order by id desc limit 1));
select pt.check('job A completed', (select status = 'completed' and actual_completion_at is not null from public.production_jobs where id = pt.j('A')));
select pt.check('order A completed', (select o.status = 'completed' from public.sales_orders o join public.production_jobs j on j.sales_order_id = o.id where j.id = pt.j('A')));
select pt.ok('manager can still correct a completed operation', :MGR::uuid, $q$select public.adjust_production_entry((select id from public.production_entries where client_request_id = '20000000-0000-0000-0000-000000000009'), 0, -10, 'Recount')$q$);
select pt.check('completed op stays completed after correction', (select status = 'completed' and accepted_quantity = 2960 from public.job_operations where id = pt.op(pt.j('A'), 3)));

-- ---------------------------------------------------------------------------
-- Visibility, reports, dashboard
-- ---------------------------------------------------------------------------
select pt.check('dispatch sees no production data', pt.val(:DISP::uuid, 'select count(*) from public.production_entries')::int = 0
  and pt.val(:DISP::uuid, 'select count(*) from public.v_machine_live')::int = 0);
select pt.check('planner can watch the live board', pt.val(:PLAN::uuid, 'select count(*) from public.v_machine_live')::int >= 7);
select pt.check('production user reads entries', pt.val(:PROD::uuid, 'select count(*) from public.v_production_entries')::int >= 8);
select pt.check('KPIs: production today and running machines', (pt.val(:MGR::uuid, 'select public.production_kpis()'))::jsonb ->> 'machines_running' = '2'
  and ((pt.val(:MGR::uuid, 'select public.production_kpis()'))::jsonb ->> 'accepted_today')::numeric > 0);
select pt.check('KPIs hidden from dispatch', pt.val(:DISP::uuid, 'select public.production_kpis()') is null);
select pt.check('utilisation report returns every machine', pt.val(:MGR::uuid, $q$select count(*) from public.report_machine_utilisation(now() - interval '1 day', now() + interval '1 hour')$q$)::int >= 7);
select pt.fails('dispatch cannot run utilisation report', :DISP::uuid, $q$select * from public.report_machine_utilisation(now() - interval '1 day', now())$q$, 'permission');
select pt.ok('notifications can be marked read', :MGR::uuid, 'select public.mark_notifications_read(null)');
select pt.check('read receipts are per user', pt.val(:MGR::uuid, 'select count(*) from public.notification_reads')::int >= 1
  and pt.val(:PROD::uuid, 'select count(*) from public.notification_reads')::int = 0);
select pt.check('operation view shows display status and WIP', pt.val(:PROD::uuid, format('select display_status from public.v_job_operations where id = %L', pt.op(pt.j('C'), 1))) = 'running');

\set QUIET off
select n, case when passed then 'PASS' else 'FAIL' end as result, name, left(coalesce(detail, ''), 90) as detail from pt.results order by n;
select count(*) filter (where passed) as passed, count(*) filter (where not passed) as failed from pt.results;
rollback;
