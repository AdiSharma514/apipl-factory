-- =============================================================================
-- Phase 5 tests: analytics, OEE, materials, costing, alerts, permissions.
-- Covers the 11 test cases of the specification with controlled data.
-- Runs in a transaction and rolls back.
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
create function pt.eq(name text, got text, expected numeric) returns void language plpgsql as $$
declare v numeric;
begin
  begin v := got::numeric; exception when others then
    insert into pt.results(name, passed, detail) values (name, false, got); return;
  end;
  insert into pt.results(name, passed, detail) values (name, v is not distinct from expected, format('got %s expected %s', v, expected));
end $$;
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

-- ---------------------------------------------------------------------------
-- Users, shifts (day 08–20, night 20–08 → production day starts 08:00), masters
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000c1', 'own5@t.test',  '{"full_name":"Owner"}'),
  ('00000000-0000-0000-0000-0000000000c2', 'mgr5@t.test',  '{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-0000000000c3', 'pm5@t.test',   '{"full_name":"Production Manager"}'),
  ('00000000-0000-0000-0000-0000000000c4', 'plm5@t.test',  '{"full_name":"Planning Manager"}'),
  ('00000000-0000-0000-0000-0000000000c5', 'dm5@t.test',   '{"full_name":"Dispatch Manager"}'),
  ('00000000-0000-0000-0000-0000000000c6', 'sk5@t.test',   '{"full_name":"Store Keeper"}'),
  ('00000000-0000-0000-0000-0000000000c7', 'prod5@t.test', '{"full_name":"Production User"}');
update public.profiles p set role_id = r.id, plant_id = (select id from public.plants where code = 'P01') from (values
  ('00000000-0000-0000-0000-0000000000c1'::uuid, 'super_admin'), ('00000000-0000-0000-0000-0000000000c2', 'manager'),
  ('00000000-0000-0000-0000-0000000000c3', 'production_manager'), ('00000000-0000-0000-0000-0000000000c4', 'planning_manager'),
  ('00000000-0000-0000-0000-0000000000c5', 'dispatch_manager'), ('00000000-0000-0000-0000-0000000000c6', 'store_keeper'),
  ('00000000-0000-0000-0000-0000000000c7', 'production_entry')) v(uid, code)
join public.roles r on r.code = v.code where p.id = v.uid;
\set OWN  '''00000000-0000-0000-0000-0000000000c1'''
\set MGR  '''00000000-0000-0000-0000-0000000000c2'''
\set PM   '''00000000-0000-0000-0000-0000000000c3'''
\set PLM  '''00000000-0000-0000-0000-0000000000c4'''
\set DM   '''00000000-0000-0000-0000-0000000000c5'''
\set SK   '''00000000-0000-0000-0000-0000000000c6'''
\set PROD '''00000000-0000-0000-0000-0000000000c7'''

insert into public.shifts (plant_id, shift_code, shift_name, start_time, end_time)
select id, v.c, v.n, v.s::time, v.e::time from public.plants, (values ('DAY', 'Day shift', '08:00', '20:00'), ('NIGHT', 'Night shift', '20:00', '08:00')) v(c, n, s, e)
where code = 'P01';
insert into public.customers (customer_code, customer_name, shipping_address) values ('A-CUST', 'Analytics Customer', 'Jaipur'), ('B-CUST', 'Second Customer', 'Delhi');
insert into public.products (product_code, product_name, customer_id, length, width, height, ply, product_type, gsm_config, bf_config)
select 'A-BOX', 'Analytics Box', id, 400, 300, 200, 5, 'box', '180/120/150/120/180', '20/18/18/18/20' from public.customers where customer_code = 'A-CUST';
insert into public.products (product_code, product_name, customer_id, length, width, height, ply, product_type, gsm_config)
select 'B-BOX', 'Second Box', id, 300, 200, 150, 3, 'box', '150/120/150' from public.customers where customer_code = 'B-CUST';
insert into public.operators (plant_id, employee_id, employee_name) select id, 'AOP1', 'Analytics Op' from public.plants where code = 'P01';
insert into public.machines (plant_id, machine_code, machine_name, process_id, capacity, capacity_basis)
select pl.id, 'AV-01', 'Availability Test Slotter', pr.id, 800, 'per_hour' from public.plants pl, public.processes pr where pl.code = 'P01' and pr.process_code = 'SLT';
insert into public.transporters (plant_id, transporter_name) select id, 'Analytics Roadways' from public.plants where code = 'P01';
insert into public.vehicles (plant_id, registration_number, vehicle_type, capacity, capacity_unit, transporter_id, driver_name, driver_mobile)
select p.id, 'RJ14 AN 0001', 'Truck', 9, 'tonne', t.id, 'Ramesh', '9822222222' from public.plants p, public.transporters t where p.code = 'P01';

create function pt.m(code text) returns uuid language sql as $$ select id from public.machines where machine_code = code $$;
create function pt.pr(code text) returns uuid language sql as $$ select id from public.processes where process_code = code $$;
create function pt.sh(code text) returns uuid language sql as $$ select id from public.shifts where shift_code = code $$;
-- production day n days ago (day starts 08:00 IST)
create function pt.pd(n int) returns date language sql as $$ select ((now() at time zone 'Asia/Kolkata') - time '08:00')::date - n $$;
create function pt.ts(d date, t text) returns timestamptz language sql as $$ select (d + t::time) at time zone 'Asia/Kolkata' $$;
create function pt.op(job uuid, seq int) returns uuid language sql as $$ select id from public.job_operations where production_job_id = job and operation_sequence = seq and status <> 'cancelled' $$;
create table pt.jobs (tag text primary key, id uuid);
create function pt.j(t text) returns uuid language sql as $$ select id from pt.jobs where tag = t $$;
create table pt.ids (tag text primary key, id uuid);
create function pt.id(t text) returns uuid language sql as $$ select id from pt.ids where tag = t $$;

-- planned job: route of processes, each operation scheduled on a machine (times given as [start,end] pairs)
create function pt.mkjob(cust text, prod text, qty numeric, procs text[], machines text[], starts timestamptz[], ends timestamptz[]) returns uuid language plpgsql as $$
declare oid uuid; iid uuid; jid uuid; i int;
begin
  perform pt.as_user('00000000-0000-0000-0000-0000000000c2');
  oid := public.save_sales_order(null, jsonb_build_object('customer_id', (select id from public.customers where customer_code = cust),
           'customer_po_number', 'PO-' || prod || '-' || qty || '-' || (select count(*) from public.sales_orders), 'delivery_date', (now() + interval '10 days')::date),
           jsonb_build_array(jsonb_build_object('product_id', (select id from public.products where product_code = prod), 'ordered_quantity', qty, 'rate', 10)));
  perform public.set_order_status(oid, 'confirmed');
  select id into iid from public.order_items where sales_order_id = oid;
  perform public.create_production_jobs(iid, jsonb_build_array(jsonb_build_object('planned_quantity', qty)));
  select id into jid from public.production_jobs where order_item_id = iid;
  perform public.save_job_route(jid, (select jsonb_agg(jsonb_build_object('process_id', pt.pr(p)) order by o) from unnest(procs) with ordinality as x(p, o)));
  perform public.set_job_status(jid, 'ready_for_planning');
  for i in 1 .. array_length(procs, 1) loop
    perform public.assign_operation(pt.op(jid, i), pt.m(machines[i]), (select id from public.operators where employee_id = 'AOP1'), starts[i], ends[i]);
  end loop;
  perform public.set_job_status(jid, 'planned');
  perform pt.reset();
  return jid;
end $$;
create function pt.entry(job uuid, seq int, gross numeric, rej numeric, st timestamptz, en timestamptz) returns uuid language plpgsql as $$
declare r jsonb;
begin
  perform pt.as_user('00000000-0000-0000-0000-0000000000c2');
  r := public.submit_production_entry(jsonb_build_object('job_operation_id', pt.op(job, seq), 'gross_quantity', gross, 'rejected_quantity', rej,
         'start_time', st, 'end_time', en, 'allow_duplicate', true, 'overproduction_reason', 'test'));
  perform pt.reset();
  return (r->>'id')::uuid;
end $$;
create function pt.xfer(job uuid, seq int, qty numeric) returns void language plpgsql as $$
begin
  perform pt.as_user('00000000-0000-0000-0000-0000000000c2');
  perform public.transfer_wip(jsonb_build_object('from_operation_id', pt.op(job, seq), 'quantity', qty));
  perform pt.reset();
end $$;
create function pt.log(machine text, status text, at timestamptz, job uuid default null, seq int default null) returns void language sql as $$
  insert into public.machine_status_logs (plant_id, machine_id, to_status, job_operation_id, production_job_id, changed_at, changed_by_name)
  values ((select plant_id from public.machines where machine_code = machine), pt.m(machine), status::public.machine_status,
          case when job is not null then pt.op(job, seq) end, job, at, 'test');
$$;

select pt.eq('production day starts at the end of the night shift (08:00)', extract(hour from app_private.day_start_time((select id from public.plants where code = 'P01'))), 8);

-- ---------------------------------------------------------------------------
-- TEST 1 & 2: production quantities, rejection % and achievement %
-- ---------------------------------------------------------------------------
insert into pt.jobs values ('P1', pt.mkjob('A-CUST', 'A-BOX', 5000, array['CORR'], array['CORR-01'], array[pt.ts(pt.pd(2), '09:00')], array[pt.ts(pt.pd(2), '17:00')]));
insert into pt.ids values ('E1', pt.entry(pt.j('P1'), 1, 5000, 100, pt.ts(pt.pd(2), '09:00'), pt.ts(pt.pd(2), '16:00')));
select pt.check('test 1: planned 5,000 / gross 5,000 / rejected 100 / accepted 4,900', pt.val(:PM::uuid, format($q$select planned = 5000 and gross = 5000 and rejected = 100 and accepted = 4900
  from public.analytics_production_summary(%L, %L, jsonb_build_object('job_id', %L), 'day')$q$, pt.pd(2), pt.pd(2), pt.j('P1'))) = 'true');
select pt.eq('test 1: rejection % = 100 / 5,000 = 2%', pt.val(:PM::uuid, format($q$select rejection_pct from public.analytics_production_summary(%L, %L, jsonb_build_object('job_id', %L), 'day')$q$,
  pt.pd(2), pt.pd(2), pt.j('P1'))), 2.00);
insert into pt.jobs values ('P2', pt.mkjob('A-CUST', 'A-BOX', 5000, array['PRN'], array['PRN-01'], array[pt.ts(pt.pd(2), '09:00')], array[pt.ts(pt.pd(2), '17:00')]));
select pt.entry(pt.j('P2'), 1, 4600, 100, pt.ts(pt.pd(2), '09:00'), pt.ts(pt.pd(2), '16:00'));
select pt.eq('test 2: achievement = accepted 4,500 / planned 5,000 = 90%', pt.val(:PM::uuid, format($q$select achievement_pct from public.analytics_production_summary(%L, %L, jsonb_build_object('job_id', %L), 'day')$q$,
  pt.pd(2), pt.pd(2), pt.j('P2'))), 90.0);
select pt.check('test 2: achievement uses accepted, rejection uses gross (definitions)', pt.val(:PM::uuid, format($q$select accepted = 4500 and gross = 4600 and rejection_pct = 2.17
  from public.analytics_production_summary(%L, %L, jsonb_build_object('job_id', %L), 'day')$q$, pt.pd(2), pt.pd(2), pt.j('P2'))) = 'true');
select pt.check('weekly and monthly views total the same as daily', pt.val(:PM::uuid, format($q$select
  (select sum(gross) from public.analytics_production_summary(%1$L, %2$L, '{}', 'day')) = (select sum(gross) from public.analytics_production_summary(%1$L, %2$L, '{}', 'week'))
  and (select sum(accepted) from public.analytics_production_summary(%1$L, %2$L, '{}', 'day')) = (select sum(accepted) from public.analytics_production_summary(%1$L, %2$L, '{}', 'month'))$q$,
  pt.pd(20), pt.pd(0))) = 'true');

-- reversal nets out on the original date
select pt.ok('reverse P2 entry', :MGR::uuid, format($q$select public.reverse_production_entry((select id from public.production_entries where production_job_id = %L and entry_type = 'production'), 'Wrong job')$q$, pt.j('P2')));
select pt.check('reversed entry no longer counted (net 0 on its date)', pt.val(:PM::uuid, format($q$select gross = 0 and accepted = 0
  from public.analytics_production_summary(%L, %L, jsonb_build_object('job_id', %L), 'day')$q$, pt.pd(2), pt.pd(2), pt.j('P2'))) = 'true');
select pt.entry(pt.j('P2'), 1, 4600, 100, pt.ts(pt.pd(2), '10:00'), pt.ts(pt.pd(2), '16:30'));

-- ---------------------------------------------------------------------------
-- TEST 8: date filter and a shift crossing midnight
-- ---------------------------------------------------------------------------
insert into pt.jobs values ('N1', pt.mkjob('B-CUST', 'B-BOX', 600, array['PRN'], array['PRN-01'], array[pt.ts(pt.pd(2), '22:00')], array[pt.ts(pt.pd(1), '04:00')]));
select pt.entry(pt.j('N1'), 1, 600, 0, pt.ts(pt.pd(1), '01:00'), pt.ts(pt.pd(1), '02:00'));
select pt.check('test 8: 02:00 night output belongs to the night shift of the previous day', (select entry_date = pt.pd(2) and shift_id = pt.sh('NIGHT')
  from public.production_entries where production_job_id = pt.j('N1')));
select pt.check('test 8: counted on the shift date, not the calendar date', pt.val(:PM::uuid, format($q$select
  (select coalesce(sum(gross), 0) from public.analytics_production_facts(%1$L, %1$L, jsonb_build_object('job_id', %3$L))) = 600
  and (select coalesce(sum(gross), 0) from public.analytics_production_facts(%2$L, %2$L, jsonb_build_object('job_id', %3$L))) = 0$q$, pt.pd(2), pt.pd(1), pt.j('N1'))) = 'true');
select pt.check('test 8: shift filter (night) keeps it, day shift excludes it', pt.val(:PM::uuid, format($q$select
  (select coalesce(sum(gross), 0) from public.analytics_production_facts(%1$L, %1$L, jsonb_build_object('job_id', %2$L, 'shift_id', %3$L))) = 600
  and (select coalesce(sum(gross), 0) from public.analytics_production_facts(%1$L, %1$L, jsonb_build_object('job_id', %2$L, 'shift_id', %4$L))) = 0$q$,
  pt.pd(2), pt.j('N1'), pt.sh('NIGHT'), pt.sh('DAY'))) = 'true');
select pt.check('test 8: night schedule over midnight is planned on its production day', pt.val(:PM::uuid, format($q$select
  (select coalesce(sum(planned), 0) from public.analytics_planned_by_day(%1$L, %1$L, jsonb_build_object('job_id', %2$L, 'shift_id', %3$L))) = 600
  and (select coalesce(sum(planned), 0) from public.analytics_planned_by_day(%1$L, %1$L, jsonb_build_object('job_id', %2$L, 'shift_id', %4$L))) = 0
  and (select coalesce(sum(planned), 0) from public.analytics_planned_by_day(%5$L, %5$L, jsonb_build_object('job_id', %2$L))) = 0$q$,
  pt.pd(2), pt.j('N1'), pt.sh('NIGHT'), pt.sh('DAY'), pt.pd(1))) = 'true');
select pt.check('test 8: night window runs 20:00 → 08:00 next day', app_private.day_windows((select id from public.plants where code = 'P01'), pt.pd(2), pt.pd(2), pt.sh('NIGHT'))
  = tstzmultirange(tstzrange(pt.ts(pt.pd(2), '20:00'), pt.ts(pt.pd(1), '08:00'), '[)')));

-- ---------------------------------------------------------------------------
-- TEST 3: machine availability (8 h planned, 1 h breakdown → 87.5%)
-- ---------------------------------------------------------------------------
insert into pt.jobs values ('O1', pt.mkjob('A-CUST', 'A-BOX', 7000, array['SLT'], array['AV-01'], array[pt.ts(pt.pd(4), '08:00')], array[pt.ts(pt.pd(4), '20:00')]));
select pt.log('AV-01', 'running', pt.ts(pt.pd(4), '08:00'), pt.j('O1'), 1);
select pt.log('AV-01', 'breakdown', pt.ts(pt.pd(4), '12:00'));
select pt.log('AV-01', 'running', pt.ts(pt.pd(4), '13:00'), pt.j('O1'), 1);
select pt.log('AV-01', 'idle', pt.ts(pt.pd(4), '16:00'));
insert into public.downtime_entries (downtime_number, plant_id, machine_id, kind, category, reason, started_at, ended_at, resolution, shift_id, shift_date)
select 'DT-TEST-1', plant_id, id, 'breakdown', 'mechanical', 'Feed roller jam', pt.ts(pt.pd(4), '12:00'), pt.ts(pt.pd(4), '13:00'), 'Roller cleaned', pt.sh('DAY'), pt.pd(4)
  from public.machines where machine_code = 'AV-01';
select pt.check('test 3: day shift — planned 480 min, breakdown 60, operating 420', pt.val(:PM::uuid, format($q$select planned_minutes = 480 and breakdown_minutes = 60 and operating_minutes = 420 and no_work_minutes = 240
  from public.analytics_machine_performance(%L, %L, jsonb_build_object('machine_id', %L, 'shift_id', %L))$q$, pt.pd(4), pt.pd(4), pt.m('AV-01'), pt.sh('DAY'))) = 'true');
select pt.eq('test 3: availability 87.5%', pt.val(:PM::uuid, format($q$select availability_pct from public.analytics_machine_performance(%L, %L, jsonb_build_object('machine_id', %L, 'shift_id', %L))$q$,
  pt.pd(4), pt.pd(4), pt.m('AV-01'), pt.sh('DAY'))), 87.5);
select pt.eq('test 3: whole production day gives the same (idle time is not planned time)', pt.val(:PM::uuid, format($q$select availability_pct from public.analytics_machine_performance(%L, %L, jsonb_build_object('machine_id', %L))$q$,
  pt.pd(4), pt.pd(4), pt.m('AV-01'))), 87.5);
select pt.ok('planned break 12:00–12:30 on the day shift', :MGR::uuid, format($q$select public.save_planned_break(null, jsonb_build_object('shift_id', %L, 'break_name', 'Lunch', 'start_time', '12:00', 'end_time', '12:30'))$q$, pt.sh('DAY')));
select pt.eq('planned break is excluded from planned time (420 / 450 = 93.3%)', pt.val(:PM::uuid, format($q$select availability_pct from public.analytics_machine_performance(%L, %L, jsonb_build_object('machine_id', %L, 'shift_id', %L))$q$,
  pt.pd(4), pt.pd(4), pt.m('AV-01'), pt.sh('DAY'))), 93.3);
select pt.eq('downtime inside the break is not counted (30 of 60 min)', pt.val(:PM::uuid, format($q$select minutes_in_period from public.analytics_downtime_events(%L, %L, jsonb_build_object('machine_id', %L))$q$,
  pt.pd(4), pt.pd(4), pt.m('AV-01'))), 30);
select pt.ok('break switched off', :MGR::uuid, $q$select public.save_planned_break((select id from public.planned_breaks limit 1), jsonb_build_object('break_name', 'Lunch', 'start_time', '12:00', 'end_time', '12:30', 'is_active', false, 'shift_id', (select id from public.shifts where shift_code = 'DAY')))$q$);
select pt.eq('downtime event 60 min, repair time 60 min', pt.val(:PM::uuid, format($q$select minutes_in_period + total_minutes from public.analytics_downtime_events(%L, %L, jsonb_build_object('machine_id', %L))$q$,
  pt.pd(4), pt.pd(4), pt.m('AV-01'))), 120);

-- ---------------------------------------------------------------------------
-- TEST 4: OEE with an ideal cycle time
-- ---------------------------------------------------------------------------
select pt.entry(pt.j('O1'), 1, 6300, 63, pt.ts(pt.pd(4), '08:00'), pt.ts(pt.pd(4), '16:00'));
select pt.check('test 4: no ideal cycle time → OEE "Insufficient Data", never a guess', pt.val(:PM::uuid, format($q$select oee_pct is null and performance_pct is null and oee_note ~* 'ideal cycle'
  and rate_per_hour = 900 and target_rate_per_hour = 800 and rate_vs_target_pct = 112.5
  from public.analytics_machine_performance(%L, %L, jsonb_build_object('machine_id', %L))$q$, pt.pd(4), pt.pd(4), pt.m('AV-01'))) = 'true');
select pt.fails('production user cannot set ideal cycle times', :PROD::uuid, format($q$select public.save_ideal_cycle_time(jsonb_build_object('machine_id', %L, 'ideal_rate_per_hour', 1000, 'basis', 'x'))$q$, pt.m('AV-01')), 'permission');
select pt.fails('ideal rate needs its basis', :PM::uuid, format($q$select public.save_ideal_cycle_time(jsonb_build_object('machine_id', %L, 'ideal_rate_per_hour', 1000))$q$, pt.m('AV-01')), 'where the ideal rate comes from');
select pt.ok('production manager sets ideal rate 1,000 / h', :PM::uuid, format($q$select public.save_ideal_cycle_time(jsonb_build_object('machine_id', %L, 'ideal_rate_per_hour', 1000,
  'basis', 'Maker rated speed', 'effective_from', %L))$q$, pt.m('AV-01'), pt.pd(30)));
select pt.check('test 4: availability 87.5 · performance 90 (6,300 / 7 h × 1,000) · quality 99 (6,237 / 6,300)', pt.val(:PM::uuid, format($q$select availability_pct = 87.5 and performance_pct = 90.0 and quality_pct = 99.0
  from public.analytics_machine_performance(%L, %L, jsonb_build_object('machine_id', %L))$q$, pt.pd(4), pt.pd(4), pt.m('AV-01'))) = 'true');
select pt.eq('test 4: OEE = 0.875 × 0.90 × 0.99 = 78.0%', pt.val(:PM::uuid, format($q$select oee_pct from public.analytics_machine_performance(%L, %L, jsonb_build_object('machine_id', %L))$q$,
  pt.pd(4), pt.pd(4), pt.m('AV-01'))), 78.0);
select pt.check('OEE not shown when filtered by customer / job', pt.val(:PM::uuid, format($q$select oee_pct is null and oee_note ~* 'remove the customer'
  from public.analytics_machine_performance(%L, %L, jsonb_build_object('machine_id', %L, 'job_id', %L))$q$, pt.pd(4), pt.pd(4), pt.m('AV-01'), pt.j('O1'))) = 'true');
select pt.fails('ideal cycle history cannot be edited', :PM::uuid, 'update public.machine_ideal_cycle_times set ideal_rate_per_hour = 1', 'permission denied');
select pt.check('cycle seconds derived (3.6 s / piece)', (select ideal_cycle_seconds = 3.6 from public.machine_ideal_cycle_times limit 1));

-- ---------------------------------------------------------------------------
-- TEST 5: WIP reconciles with entries and transfers (no double counting)
-- ---------------------------------------------------------------------------
insert into pt.jobs values ('W1', pt.mkjob('A-CUST', 'A-BOX', 1000, array['CORR', 'PRN', 'SLT'], array['CORR-01', 'PRN-01', 'SLT-01'],
  array[pt.ts(pt.pd(2), '17:00'), pt.ts(pt.pd(2), '17:00'), pt.ts(pt.pd(2), '20:00')], array[pt.ts(pt.pd(2), '20:00'), pt.ts(pt.pd(2), '20:00'), pt.ts(pt.pd(2), '22:00')]));
select pt.entry(pt.j('W1'), 1, 1000, 0, pt.ts(pt.pd(2), '17:00'), pt.ts(pt.pd(2), '18:00'));
select pt.xfer(pt.j('W1'), 1, 600);
select pt.entry(pt.j('W1'), 2, 400, 0, pt.ts(pt.pd(2), '18:00'), pt.ts(pt.pd(2), '19:00'));
select pt.xfer(pt.j('W1'), 2, 300);
select pt.check('test 5: WIP per process = ledger (CORR 400 · PRN 200 waiting + 100 ready · SLT 300)', pt.val(:PM::uuid, format($q$select
  (select wip_total from public.analytics_bottlenecks(%1$L, %1$L, jsonb_build_object('job_id', %2$L)) where process_code = 'CORR') = 400
  and (select wip_waiting = 200 and wip_ready = 100 from public.analytics_bottlenecks(%1$L, %1$L, jsonb_build_object('job_id', %2$L)) where process_code = 'PRN')
  and (select wip_waiting from public.analytics_bottlenecks(%1$L, %1$L, jsonb_build_object('job_id', %2$L)) where process_code = 'SLT') = 300$q$, pt.pd(0), pt.j('W1'))) = 'true');
select pt.eq('test 5: total WIP 1,000 = the job''s 1,000 good pieces in process', pt.val(:PM::uuid, format($q$select sum(wip_total) from public.analytics_bottlenecks(%L, %L, jsonb_build_object('job_id', %L))$q$,
  pt.pd(0), pt.pd(0), pt.j('W1'))), 1000);
select pt.eq('test 5: matches the WIP ledger', (select sum(quantity) from public.wip_transactions where production_job_id = pt.j('W1')), 1000);
select pt.check('test 5: operation output 1,400 is not reported as unique production — finished output 0', pt.val(:PM::uuid, format($q$select accepted = 1400 and finished_output = 0
  from public.analytics_production_summary(%L, %L, jsonb_build_object('job_id', %L), 'day')$q$, pt.pd(2), pt.pd(2), pt.j('W1'))) = 'true');
select pt.check('test 5: job progress counts only the last operation (0 of 1,000)', pt.val(:PM::uuid, format($q$select accepted_quantity = 0 and completion_pct = 0 and current_operation = '3. Slotting'
  from public.analytics_job_progress(%L, %L, jsonb_build_object('job_id', %L))$q$, pt.pd(2), pt.pd(0), pt.j('W1'))) = 'true');

-- ---------------------------------------------------------------------------
-- TEST 6: order fulfilment 7,000 of 10,000 = 70%
-- ---------------------------------------------------------------------------
insert into pt.jobs values ('D1', pt.mkjob('B-CUST', 'B-BOX', 10000, array['CORR'], array['CORR-01'], array[pt.ts(pt.pd(6), '08:00')], array[pt.ts(pt.pd(6), '20:00')]));
select pt.entry(pt.j('D1'), 1, 10000, 0, pt.ts(pt.pd(1), '09:00'), pt.ts(pt.pd(1), '18:00'));
select pt.ok('complete D1', :MGR::uuid, format($q$select public.complete_operation(%L, 'done')$q$, pt.op(pt.j('D1'), 1)));
select pt.ok('receive D1 into FG', :MGR::uuid, format($q$select public.approve_fg_receipt((select id from public.fg_receipts where production_job_id = %L), 10000, 0,
  (select id from public.fg_storage_locations where location_code = 'FG-AREA-01'), 'QC ok')$q$, pt.j('D1')));
insert into pt.ids select 'DSP', pt.val(:DM::uuid, format($q$select public.save_dispatch_order(null, jsonb_build_object('sales_order_id', %L, 'planned_dispatch_date', current_date),
  jsonb_build_array(jsonb_build_object('order_item_id', %L, 'planned_quantity', 7000)))$q$, (select sales_order_id from public.production_jobs where id = pt.j('D1')),
  (select order_item_id from public.production_jobs where id = pt.j('D1'))))::uuid;
select pt.ok('dispatch manager approves', :DM::uuid, format('select public.approve_dispatch_order(%L)', pt.id('DSP')));
insert into pt.ids select 'LS', pt.val(:DM::uuid, format($q$select public.create_loading_session(jsonb_build_object('vehicle_id', (select id from public.vehicles where registration_number = 'RJ14 AN 0001'),
  'items', jsonb_build_array(jsonb_build_object('dispatch_item_id', (select id from public.dispatch_items where dispatch_order_id = %L), 'planned_quantity', 7000))))$q$, pt.id('DSP')))::uuid;
select pt.ok('start loading', :DM::uuid, format('select public.start_loading(%L)', pt.id('LS')));
select pt.ok('load 7,000', :DM::uuid, format($q$select public.record_loading(jsonb_build_object('loading_session_id', %L, 'plan_item_id', (select id from public.loading_plan_items where loading_session_id = %L), 'quantity', 7000))$q$, pt.id('LS'), pt.id('LS')));
select pt.ok('complete loading', :DM::uuid, format('select public.complete_loading(%L)', pt.id('LS')));
select pt.check('loaded is not dispatched before confirmation', pt.val(:DM::uuid, format($q$select (analytics_control_tower(%L, %L, '{}')->'inventory'->>'loading')::numeric = 7000
  and (analytics_control_tower(%L, %L, '{}')->'inventory'->>'dispatched_in_period')::numeric = 0 from (select 1) x$q$, pt.pd(0), pt.pd(0), pt.pd(0), pt.pd(0))) = 'true');
select pt.ok('challan', :DM::uuid, format($q$select public.register_dispatch_document(jsonb_build_object('dispatch_order_id', %L, 'document_type', 'delivery_challan', 'document_number', 'DC-9', 'document_date', current_date))$q$, pt.id('DSP')));
select pt.ok('weighbridge weight 6,300 kg', :DM::uuid, format($q$select public.record_loaded_weight(%L, 6300, 'WB-77')$q$, pt.id('LS')));
select pt.ok('confirm dispatch', :DM::uuid, format('select public.confirm_dispatch(%L)', pt.id('LS')));
select pt.eq('test 6: fulfilment 7,000 / 10,000 = 70%', pt.val(:DM::uuid, format($q$select fulfilment_pct from public.analytics_order_fulfilment(%L, %L, jsonb_build_object('customer_id', (select id from public.customers where customer_code = 'B-CUST')))
  where ordered_quantity = 10000$q$, pt.pd(30), pt.pd(0))), 70.0);
select pt.check('test 6: partially fulfilled, pending dispatch 3,000', pt.val(:DM::uuid, format($q$select fulfilment_state = 'partially_fulfilled' and stage = 'pending_dispatch' and pending_dispatch = 3000
  from public.analytics_order_fulfilment(%L, %L, '{}') where ordered_quantity = 10000$q$, pt.pd(30), pt.pd(0))) = 'true');
select pt.check('vehicle utilisation 6,300 kg / 9 t = 70% (weight vs weight only)', pt.val(:DM::uuid, format($q$select capacity_kg = 9000 and utilisation_pct = 70.0 and dispatched_quantity = 7000
  from public.analytics_dispatch_trips(%L, %L, '{}')$q$, pt.pd(0), pt.pd(0))) = 'true');
select pt.check('no utilisation without a weight-unit capacity', app_private.capacity_kg(500, 'boxes') is null and app_private.capacity_kg(9, 'tonne') = 9000);
select pt.check('customer view: 7,000 dispatched in the period', pt.val(:DM::uuid, format($q$select dispatched_quantity = 7000 and pending_order_quantity >= 3000
  from public.analytics_customers(%L, %L, '{}') where customer_code = 'B-CUST'$q$, pt.pd(0), pt.pd(0))) = 'true');
select pt.eq('daily dispatch series = 7,000 today', pt.val(:DM::uuid, format($q$select sum(dispatched) from public.analytics_dispatch_daily(%L, %L, '{}')$q$, pt.pd(0), pt.pd(0))), 7000);

-- ---------------------------------------------------------------------------
-- Raw materials
-- ---------------------------------------------------------------------------
select pt.ok('store keeper adds kraft 180 GSM', :SK::uuid, $q$select public.save_material(null, jsonb_build_object('material_code', 'KP-180-20', 'material_name', 'Kraft 180 GSM 20 BF', 'category', 'kraft_paper', 'gsm', 180, 'bf', 20))$q$);
select pt.ok('store keeper adds kraft 120 GSM', :SK::uuid, $q$select public.save_material(null, jsonb_build_object('material_code', 'KP-120-18', 'material_name', 'Kraft 120 GSM 18 BF', 'category', 'kraft_paper', 'gsm', 120, 'bf', 18))$q$);
select pt.ok('receive reel R-1001 (400 kg @ ₹38)', :SK::uuid, $q$select public.receive_material(jsonb_build_object('material_id', (select id from public.materials where material_code = 'KP-180-20'),
  'lot_number', 'R-1001', 'supplier_name', 'Paper Mill', 'quantity', 400, 'rate', 38, 'client_request_id', '60000000-0000-0000-0000-000000000001'))$q$);
select pt.check('retried receipt is not doubled', pt.val(:SK::uuid, $q$select public.receive_material(jsonb_build_object('material_id', (select id from public.materials where material_code = 'KP-180-20'),
  'lot_number', 'R-1001', 'quantity', 400, 'rate', 38, 'client_request_id', '60000000-0000-0000-0000-000000000001'))$q$)::uuid = (select id from public.material_lots where lot_number = 'R-1001')
  and (select count(*) from public.material_transactions where txn_type = 'receipt') = 1);
select pt.ok('receive reel R-2001 (400 kg @ ₹36)', :SK::uuid, $q$select public.receive_material(jsonb_build_object('material_id', (select id from public.materials where material_code = 'KP-120-18'),
  'lot_number', 'R-2001', 'quantity', 400, 'rate', 36))$q$);
select pt.fails('same reel number twice', :SK::uuid, $q$select public.receive_material(jsonb_build_object('material_id', (select id from public.materials where material_code = 'KP-120-18'), 'lot_number', 'r-2001', 'quantity', 1, 'rate', 1))$q$, 'already');
select pt.fails('cannot issue more than in store', :SK::uuid, $q$select public.move_material('issue', jsonb_build_object('lot_id', (select id from public.material_lots where lot_number = 'R-1001'), 'quantity', 401))$q$, 'Only 400');
select pt.fails('stock adjustment needs approval rights', :SK::uuid, $q$select public.move_material('adjustment', jsonb_build_object('lot_id', (select id from public.material_lots where lot_number = 'R-1001'), 'quantity', -5, 'reason', 'count'))$q$, 'permission');
select pt.fails('material ledger cannot be edited', :MGR::uuid, 'update public.material_transactions set quantity = 1', 'permission denied');

-- ---------------------------------------------------------------------------
-- TEST 7: costing — estimated and actual independent; history kept
-- ---------------------------------------------------------------------------
insert into pt.jobs values ('C1', pt.mkjob('A-CUST', 'A-BOX', 1000, array['CORR', 'PRN'], array['CORR-01', 'PRN-01'],
  array[pt.ts(pt.pd(3), '08:00'), pt.ts(pt.pd(3), '11:00')], array[pt.ts(pt.pd(3), '11:00'), pt.ts(pt.pd(3), '13:00')]));
select pt.check('paper per box: deckle 500 × cut 1,435 mm, board 870 GSM, 0.624225 kg', pt.val(:OWN::uuid, format($q$select (p->>'deckle_mm')::numeric = 500 and (p->>'cut_mm')::numeric = 1435
  and (p->>'board_gsm')::numeric = 870 and (p->>'kg_per_box')::numeric = 0.624225 and jsonb_array_length(p->'layers') = 5 and p->'layers'->1->>'name' = 'B-flute'
  from (select public.paper_requirement_for_job(%L) as p) x$q$, pt.j('C1'))) = 'true');
select pt.check('3-ply paper uses top liner, flute, bottom liner', (app_private.paper_requirement('{"item_type":"box","ply":3,"length":300,"width":200,"height":150,"gsm_config":"150/120/150"}'::jsonb)->'layers'->1->>'name') = 'Flute');
select pt.check('7-ply is reported as not configured (no guess)', (app_private.paper_requirement('{"item_type":"box","ply":7,"length":300,"width":200,"height":150,"gsm_config":"1/2/3/4/5/6/7"}'::jsonb)->>'available') = 'false');

do $$ begin perform pt.as_user('00000000-0000-0000-0000-0000000000c1');
  perform public.save_cost_rate(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'KRAFT'), 'rate', 40, 'effective_from', pt.pd(60)));
  perform public.save_cost_rate(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'KRAFT'), 'rate', 42, 'gsm', 180, 'effective_from', pt.pd(60)));
  perform public.save_cost_rate(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'CORR_CHG'), 'rate', 2, 'effective_from', pt.pd(60)));
  perform public.save_cost_rate(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'PRN_CHG'), 'rate', 0.5, 'effective_from', pt.pd(60)));
  perform public.save_cost_rate(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'INK'), 'rate', 0.2, 'effective_from', pt.pd(60)));
  perform public.save_cost_rate(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'STARCH'), 'rate', 0.1, 'effective_from', pt.pd(60)));
  perform public.save_cost_rate(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'ELEC'), 'rate', 300, 'effective_from', pt.pd(60)));
  perform public.save_cost_rate(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'FUEL'), 'rate', 200, 'effective_from', pt.pd(60)));
  perform public.save_cost_rate(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'LABOUR'), 'rate', 250, 'effective_from', pt.pd(60)));
  perform pt.reset(); end $$;
select pt.fails('manager (no costing rights) cannot set rates', :MGR::uuid, $q$select public.save_cost_rate(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'KRAFT'), 'rate', 1))$q$, 'permission');
insert into pt.ids select 'EST1', pt.val(:OWN::uuid, format($q$select public.calculate_job_cost(%L, 'estimated', 'Quote')$q$, pt.j('C1')))::uuid;
select pt.check('estimate: 180 GSM layer uses the 180 GSM rate (₹42), others the general ₹40', (select bool_and(case when layer_position in (1, 5) then rate = 42 else rate = 40 end)
  from public.job_costing_details where version_id = pt.id('EST1') and cost_head_id = (select id from public.cost_heads where code = 'KRAFT')));
select pt.eq('estimate: top liner kg = 0.7175 m² × 180 g × 1,000 × 1.03', (select basis_quantity from public.job_costing_details where version_id = pt.id('EST1') and layer_position = 1), 133.0245);
select pt.check('estimate: scheduled hours (CORR 3 h + PRN 2 h) × rates; fuel on corrugator only', (select
  (select amount from public.job_costing_details where version_id = pt.id('EST1') and cost_head_id = (select id from public.cost_heads where code = 'ELEC')) = 1500
  and (select amount from public.job_costing_details where version_id = pt.id('EST1') and cost_head_id = (select id from public.cost_heads where code = 'FUEL')) = 600
  and (select amount from public.job_costing_details where version_id = pt.id('EST1') and cost_head_id = (select id from public.cost_heads where code = 'CORR_CHG')) = 1435));
select pt.check('estimate is complete and uses rate masters only', (select is_complete and quantity_basis = 1000 and cost_per_box = round(total_cost / 1000, 4)
  from public.job_costing_versions where id = pt.id('EST1')) and not exists (select 1 from public.job_costing_details where version_id = pt.id('EST1') and source <> 'rate_master'));
select pt.fails('actual cost needs recorded production', :OWN::uuid, format($q$select public.calculate_job_cost(%L, 'actual')$q$, pt.j('C1')), 'No production');

-- rate change: new rate row, old estimate untouched
select pt.ok('kraft rate rises to ₹45 from today', :OWN::uuid, format($q$select public.save_cost_rate(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'KRAFT'), 'rate', 45, 'effective_from', %L))$q$, pt.pd(0)));
select pt.check('old rate closed the day before, not overwritten', (select rate = 40 and effective_to = pt.pd(0) - 1 from public.cost_rate_masters
  where cost_head_id = (select id from public.cost_heads where code = 'KRAFT') and gsm is null and effective_from = pt.pd(60)));
select pt.fails('rates cannot be edited', :OWN::uuid, 'update public.cost_rate_masters set rate = 1', 'permission denied');
insert into pt.ids select 'EST2', pt.val(:OWN::uuid, format($q$select public.calculate_job_cost(%L, 'estimated', 'Rate change')$q$, pt.j('C1')))::uuid;
select pt.check('test 7: version 1 keeps ₹40 and its total; version 2 uses ₹45', (select v1.total_cost < v2.total_cost and not v1.is_current and v2.is_current and v2.version_no = 2
  and exists (select 1 from public.job_costing_details where version_id = pt.id('EST1') and rate = 40)
  and exists (select 1 from public.job_costing_details where version_id = pt.id('EST2') and rate = 45)
  from public.job_costing_versions v1, public.job_costing_versions v2 where v1.id = pt.id('EST1') and v2.id = pt.id('EST2')));
select pt.fails('costing versions cannot be edited', :OWN::uuid, format($q$update public.job_costing_versions set total_cost = 1 where id = %L$q$, pt.id('EST1')), 'permission denied');

-- production of C1 (corrugation 1,000; printing 1,000 with 20 rejected) and running time on day -3
select pt.entry(pt.j('C1'), 1, 1000, 0, pt.ts(pt.pd(3), '08:00'), pt.ts(pt.pd(3), '11:00'));
select pt.xfer(pt.j('C1'), 1, 1000);
select pt.entry(pt.j('C1'), 2, 1000, 20, pt.ts(pt.pd(3), '11:00'), pt.ts(pt.pd(3), '13:00'));
select pt.log('CORR-01', 'running', pt.ts(pt.pd(3), '08:00'), pt.j('C1'), 1);
select pt.log('CORR-01', 'idle', pt.ts(pt.pd(3), '11:00'));
select pt.log('PRN-01', 'running', pt.ts(pt.pd(3), '11:00'), pt.j('C1'), 2);
select pt.log('PRN-01', 'idle', pt.ts(pt.pd(3), '13:00'));
select pt.log('SLT-01', 'running', pt.ts(pt.pd(3), '09:00'), pt.j('W1'), 3);
select pt.log('SLT-01', 'idle', pt.ts(pt.pd(3), '10:00'));
select pt.ok('complete C1 printing', :MGR::uuid, format($q$select public.complete_operation(%L, 'done')$q$, pt.op(pt.j('C1'), 1)));
select pt.ok('complete C1', :MGR::uuid, format($q$select public.complete_operation(%L, 'done')$q$, pt.op(pt.j('C1'), 2)));
select pt.ok('receive 980 into FG', :MGR::uuid, format($q$select public.approve_fg_receipt((select id from public.fg_receipts where production_job_id = %L), 980, 0,
  (select id from public.fg_storage_locations where location_code = 'FG-AREA-01'), 'QC ok')$q$, pt.j('C1')));
-- kraft used: R-1001 260 kg + 10 kg wasted (top liner), R-2001 250 kg (B-flute)
select pt.fails('consumption needs a job', :SK::uuid, $q$select public.move_material('usage', jsonb_build_object('lot_id', (select id from public.material_lots where lot_number = 'R-1001'), 'quantity', 5, 'from_store', true))$q$, 'job');
select pt.ok('issue 300 kg of R-1001 to C1', :SK::uuid, format($q$select public.move_material('issue', jsonb_build_object('lot_id', (select id from public.material_lots where lot_number = 'R-1001'),
  'quantity', 300, 'production_job_id', %L, 'machine_id', %L))$q$, pt.j('C1'), pt.m('CORR-01')));
select pt.ok('260 used + 10 wasted (top liner)', :SK::uuid, format($q$select public.move_material('usage', jsonb_build_object('lot_id', (select id from public.material_lots where lot_number = 'R-1001'),
  'quantity', 260, 'wastage_quantity', 10, 'production_job_id', %L, 'machine_id', %L, 'layer_position', 1, 'txn_date', %L))$q$, pt.j('C1'), pt.m('CORR-01'), pt.ts(pt.pd(3), '10:00')));
select pt.ok('30 kg returned to store', :SK::uuid, format($q$select public.move_material('return', jsonb_build_object('lot_id', (select id from public.material_lots where lot_number = 'R-1001'), 'quantity', 30, 'production_job_id', %L))$q$, pt.j('C1')));
select pt.ok('250 kg of R-2001 used straight from store (B-flute)', :SK::uuid, format($q$select public.move_material('usage', jsonb_build_object('lot_id', (select id from public.material_lots where lot_number = 'R-2001'),
  'quantity', 250, 'production_job_id', %L, 'layer_position', 2, 'from_store', true, 'txn_date', %L))$q$, pt.j('C1'), pt.ts(pt.pd(3), '10:00')));
select pt.check('reel balances: R-1001 store 130 floor 0; R-2001 store 150', pt.val(:SK::uuid, $q$select (select store_balance = 130 and floor_balance = 0 and issued = 300 and consumed = 260 and wastage = 10 and returned = 30
  from public.v_material_lots where lot_number = 'R-1001') and (select store_balance = 150 from public.v_material_lots where lot_number = 'R-2001')$q$) = 'true');
-- electricity bill for day -3 shared by running hours (C1: 5 h, W1: 1 h)
insert into pt.ids select 'EXP', pt.val(:OWN::uuid, format($q$select public.record_expense(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'ELEC'),
  'period_from', %L, 'period_to', %L, 'amount', 10000, 'reference', 'EB-55'))$q$, pt.pd(3), pt.pd(3)))::uuid;
select pt.fails('the same bill twice is caught', :OWN::uuid, format($q$select public.record_expense(jsonb_build_object('cost_head_id', (select id from public.cost_heads where code = 'ELEC'),
  'period_from', %L, 'period_to', %L, 'amount', 10000, 'reference', 'EB-55'))$q$, pt.pd(3), pt.pd(3)), 'duplicate');
select pt.ok('owner approves the bill', :OWN::uuid, format($q$select public.decide_expense(%L, 'approve')$q$, pt.id('EXP')));
insert into pt.ids select 'ACT1', pt.val(:OWN::uuid, format($q$select public.calculate_job_cost(%L, 'actual', 'After FG')$q$, pt.j('C1')))::uuid;
select pt.eq('actual kraft = 270 × ₹38 + 250 × ₹36 = 19,260 (reel purchase rates)', (select sum(amount) from public.job_costing_details where version_id = pt.id('ACT1')
  and cost_head_id = (select id from public.cost_heads where code = 'KRAFT')), 19260);
select pt.eq('electricity: 5 of 6 running hours of ₹10,000', (select amount from public.job_costing_details where version_id = pt.id('ACT1')
  and expense_entry_id = pt.id('EXP')), 8333.33);
select pt.check('actual conversion: corrugation 717.5 m² × ₹2, printing 980 accepted × ₹0.5', (select
  (select amount from public.job_costing_details where version_id = pt.id('ACT1') and cost_head_id = (select id from public.cost_heads where code = 'CORR_CHG')) = 1435
  and (select amount from public.job_costing_details where version_id = pt.id('ACT1') and cost_head_id = (select id from public.cost_heads where code = 'PRN_CHG')) = 490));
select pt.check('labour / fuel fall back to configured rate × running hours (5 h, 3 h corrugator)', (select
  (select amount from public.job_costing_details where version_id = pt.id('ACT1') and cost_head_id = (select id from public.cost_heads where code = 'LABOUR') and source = 'configured_rate') = 1250
  and (select amount from public.job_costing_details where version_id = pt.id('ACT1') and cost_head_id = (select id from public.cost_heads where code = 'FUEL')) = 600));
select pt.check('test 7: missing actual inputs listed (ink, starch); no estimate used for them', (select not is_complete
  and missing_inputs @> '[{"head":"INK"}]' and missing_inputs @> '[{"head":"STARCH"}]' and quantity_basis = 980
  from public.job_costing_versions where id = pt.id('ACT1'))
  and not exists (select 1 from public.job_costing_details where version_id = pt.id('ACT1') and cost_head_id in (select id from public.cost_heads where code in ('INK', 'STARCH'))));
select pt.check('cost per box uses accepted finished quantity (980)', (select cost_per_box = round(total_cost / 980, 4) and total_cost = 31368.33 from public.job_costing_versions where id = pt.id('ACT1')));
select pt.check('test 7: estimate unchanged by the actual calculation', (select v.is_current and v.total_cost = (select total_cost from public.job_costing_versions where id = pt.id('EST2'))
  from public.job_costing_versions v where v.id = pt.id('EST2')));
insert into pt.ids select 'ACTW', pt.val(:OWN::uuid, format($q$select public.calculate_job_cost(%L, 'actual')$q$, pt.j('W1')))::uuid;
select pt.eq('no duplicate allocation: the bill is split 8,333.33 + 1,666.67 = 10,000', (select sum(d.amount) from public.job_costing_details d
  join public.job_costing_versions v on v.id = d.version_id where v.is_current and d.expense_entry_id = pt.id('EXP')), 10000);
select pt.check('W1 has no FG yet → no cost per box', (select cost_per_box is null and missing_inputs @> '[{"head":"FG"}]' from public.job_costing_versions where id = pt.id('ACTW')));
-- a later reel with another price does not change the calculated version
select pt.ok('receive R-1002 at ₹50', :SK::uuid, $q$select public.receive_material(jsonb_build_object('material_id', (select id from public.materials where material_code = 'KP-180-20'), 'lot_number', 'R-1002', 'quantity', 100, 'rate', 50))$q$);
select pt.eq('test 7: actual version 1 unchanged after a new purchase rate', (select total_cost from public.job_costing_versions where id = pt.id('ACT1')), 31368.33);
-- adjustment with approval
select pt.ok('request packing adjustment ₹500', :OWN::uuid, format($q$select public.request_cost_adjustment(%L, (select id from public.cost_heads where code = 'PACKING'), 500, 'Extra pallet wrap')$q$, pt.j('C1')));
select pt.fails('manager cannot approve costing adjustments', :MGR::uuid, $q$select public.decide_cost_adjustment((select id from public.costing_adjustments limit 1), true)$q$, 'permission');
select pt.ok('owner approves', :OWN::uuid, $q$select public.decide_cost_adjustment((select id from public.costing_adjustments limit 1), true, 'ok')$q$);
insert into pt.ids select 'ACT2', pt.val(:OWN::uuid, format($q$select public.calculate_job_cost(%L, 'actual', 'Adjustment approved')$q$, pt.j('C1')))::uuid;
select pt.check('recalculation = version 2 with the adjustment; version 1 kept', (select v2.total_cost = v1.total_cost + 500 and v2.adjustment_cost = 500 and v2.version_no = 2 and not v1.is_current
  from public.job_costing_versions v1, public.job_costing_versions v2 where v1.id = pt.id('ACT1') and v2.id = pt.id('ACT2')));
select pt.fails('finalising with missing inputs needs a reason', :OWN::uuid, format('select public.finalise_job_cost(%L)', pt.id('ACT2')), 'reason');
select pt.ok('owner finalises with reason', :OWN::uuid, format($q$select public.finalise_job_cost(%L, 'Ink and starch are booked in overheads this month')$q$, pt.id('ACT2')));
select pt.check('variance view: estimate vs actual per box with component variances', pt.val(:OWN::uuid, format($q$select estimated_per_box > 0 and actual_per_box > 0 and actual_status = 'final'
  and cost_variance = round((actual_per_box - estimated_per_box) * actual_quantity, 2) and material_variance is not null and overhead_variance is not null
  from public.v_job_costing where production_job_id = %L$q$, pt.j('C1'))) = 'true');

-- paper consumption: theoretical vs actual
select pt.check('paper: theoretical 624.23 kg (0.624225 × 1,000 corrugated) vs actual 520 kg', pt.val(:SK::uuid, format($q$select theoretical_kg = 624.23 and actual_kg = 520 and actual_wastage_kg = 10
  and status = 'compared' and wastage_pct = round((520 - 624.225) / 624.225 * 100, 2)
  from public.analytics_paper_consumption(%L, %L, jsonb_build_object('job_id', %L))$q$, pt.pd(5), pt.pd(0), pt.j('C1'))) = 'true');
select pt.check('paper: jobs without recorded consumption say "Not available", no invented actual', pt.val(:SK::uuid, format($q$select actual_kg is null and wastage_pct is null and status = 'no_actual'
  from public.analytics_paper_consumption(%L, %L, jsonb_build_object('job_id', %L))$q$, pt.pd(5), pt.pd(0), pt.j('W1'))) = 'true');
select pt.check('material usage by layer / job', pt.val(:SK::uuid, format($q$select sum(consumed) = 510 and sum(wastage) = 10 and sum(issued) = 550 and sum(returned) = 30 and bool_and(cost is null)
  from public.analytics_material_usage(%L, %L, jsonb_build_object('job_id', %L))$q$, pt.pd(5), pt.pd(0), pt.j('C1'))) = 'true');
select pt.check('owner sees material cost', pt.val(:OWN::uuid, format($q$select sum(cost) = 19260 from public.analytics_material_usage(%L, %L, jsonb_build_object('job_id', %L))$q$, pt.pd(5), pt.pd(0), pt.j('C1'))) = 'true');

-- ---------------------------------------------------------------------------
-- Quality: rejection reasons
-- ---------------------------------------------------------------------------
select pt.fails('reasons cannot exceed the rejected quantity', :PROD::uuid, format($q$select public.record_rejection_reasons(%L, '[{"reason":"printing_defect","quantity":101}]')$q$, pt.id('E1')), 'only 100');
select pt.ok('production user classifies 60 printing + 40 board damage', :PROD::uuid, format($q$select public.record_rejection_reasons(%L, '[{"reason":"printing_defect","quantity":60},{"reason":"board_damage","quantity":40}]')$q$, pt.id('E1')));
select pt.fails('re-classification needs a manager', :PROD::uuid, format($q$select public.record_rejection_reasons(%L, '[{"reason":"other","quantity":10}]')$q$, pt.id('E1')), 'manager');
select pt.check('reason-wise analysis (others unclassified, not assumed scrap)', pt.val(:PM::uuid, format($q$select
  (select quantity from public.analytics_rejection_reasons(%1$L, %1$L, '{}') where reason = 'printing_defect') = 60
  and (select quantity from public.analytics_rejection_reasons(%1$L, %1$L, '{}') where reason = 'board_damage') = 40
  and (select quantity from public.analytics_rejection_reasons(%1$L, %1$L, '{}') where reason = 'unclassified') = 100$q$, pt.pd(2))) = 'true');

-- ---------------------------------------------------------------------------
-- Alerts: generated once per condition, auto-resolved when cleared
-- ---------------------------------------------------------------------------
select pt.ok('extra ₹15,000 freight adjustment approved', :OWN::uuid, format($q$select public.decide_cost_adjustment(public.request_cost_adjustment(%L, (select id from public.cost_heads where code = 'TRANSPORT'), 15000, 'Urgent freight'), true, 'ok')$q$, pt.j('C1')));
select pt.ok('actual recalculated (version 3)', :OWN::uuid, format($q$select public.calculate_job_cost(%L, 'actual', 'Freight')$q$, pt.j('C1')));
insert into public.downtime_entries (downtime_number, plant_id, machine_id, kind, category, reason, started_at)
select 'DT-TEST-2', plant_id, id, 'breakdown', 'electrical', 'Motor tripped', now() - interval '30 minutes' from public.machines where machine_code = 'DIE-01';
select pt.ok('owner sets cost overrun threshold to 0%', :OWN::uuid, $q$select public.save_alert_rule('cost_overrun', '{"threshold": 0}')$q$);
select pt.ok('alerts evaluated', :MGR::uuid, 'select public.raise_management_alerts(true)');
select pt.check('breakdown alert raised (critical)', (select count(*) = 1 and bool_and(severity = 'critical') from public.management_alerts where alert_type = 'machine_breakdown'));
select pt.check('delayed jobs raised', (select count(*) >= 3 from public.management_alerts where alert_type = 'job_delayed'));
select pt.check('production below target raised for yesterday when applicable or none', (select count(*) <= 1 from public.management_alerts where alert_type = 'production_below_target'));
select pt.eq('second run adds no duplicates', (pt.val(:MGR::uuid, 'select public.raise_management_alerts(true)')::jsonb->>'created'), 0);
select pt.check('one active alert per condition', (select count(*) = count(distinct dedupe_key) from public.management_alerts where status in ('open', 'acknowledged', 'in_progress')));
select pt.check('throttled when run again within 5 minutes', (pt.val(:MGR::uuid, 'select public.raise_management_alerts()')::jsonb->>'skipped')::boolean);
select pt.check('cost overrun hidden from users without costing rights', pt.val(:PM::uuid, $q$select count(*) from public.v_management_alerts where alert_type = 'cost_overrun'$q$)::int = 0
  and pt.val(:OWN::uuid, $q$select count(*) from public.v_management_alerts where alert_type = 'cost_overrun'$q$)::int >= 1);
select pt.fails('planning manager can view but not act on alerts', :PLM::uuid, $q$select public.update_management_alert((select id from public.management_alerts where alert_type = 'machine_breakdown'), 'acknowledge')$q$, 'permission');
select pt.ok('production manager acknowledges the breakdown', :PM::uuid, $q$select public.update_management_alert((select id from public.management_alerts where alert_type = 'machine_breakdown'), 'acknowledge', 'Electrician called')$q$);
select pt.fails('resolving needs notes', :PM::uuid, $q$select public.update_management_alert((select id from public.management_alerts where alert_type = 'job_delayed' limit 1), 'resolve')$q$, 'reason');
do $$ begin perform app_private.begin_command();
  update public.downtime_entries set ended_at = now(), resolution = 'Motor reset' where downtime_number = 'DT-TEST-2';
  perform pt.reset(); end $$;
select pt.ok('re-evaluate', :MGR::uuid, 'select public.raise_management_alerts(true)');
select pt.check('cleared breakdown resolves itself', (select status = 'resolved' and auto_resolved and acknowledged_by is not null from public.management_alerts where alert_type = 'machine_breakdown'));

-- ---------------------------------------------------------------------------
-- Dashboard preferences
-- ---------------------------------------------------------------------------
select pt.ok('production manager saves widgets', :PM::uuid, $q$select public.save_dashboard_preferences('control_tower', '{"layout":"production","default_period":"this_week","widgets":[{"id":"production_kpis","visible":true},{"id":"costing","visible":true}]}')$q$);
select pt.check('preferences stored per user', pt.val(:PM::uuid, $q$select default_period || ':' || jsonb_array_length(widgets) from public.dashboard_preferences$q$) = 'this_week:2'
  and pt.val(:OWN::uuid, $q$select count(*) from public.dashboard_preferences$q$)::int = 0);
select pt.fails('production user cannot configure dashboards', :PROD::uuid, $q$select public.save_dashboard_preferences('control_tower', '{"widgets":[]}')$q$, 'permission');

-- ---------------------------------------------------------------------------
-- TEST 9: permissions
-- ---------------------------------------------------------------------------
select pt.fails('test 9: production user cannot open the control tower', :PROD::uuid, $q$select public.analytics_control_tower(current_date, current_date)$q$, 'permission');
select pt.eq('test 9: production user sees no costing', pt.val(:PROD::uuid, 'select (select count(*) from public.v_job_costing) + (select count(*) from public.job_costing_versions) + (select count(*) from public.cost_rate_masters) + (select count(*) from public.expense_entries)'), 0);
select pt.fails('test 9: production user cannot calculate costs', :PROD::uuid, format($q$select public.calculate_job_cost(%L, 'estimated')$q$, pt.j('C1')), 'permission');
select pt.eq('production manager sees no costing', pt.val(:PM::uuid, 'select (select count(*) from public.v_job_costing) + (select count(*) from public.job_costing_details) + (select count(*) from public.cost_heads)'), 0);
select pt.eq('store keeper sees no job costing', pt.val(:SK::uuid, 'select count(*) from public.v_job_costing'), 0);
select pt.check('store keeper sees reel rates (enters invoices); planning manager does not', pt.val(:SK::uuid, $q$select rate from public.v_material_lots where lot_number = 'R-1001'$q$) = '38.0000'
  and pt.val(:PLM::uuid, $q$select count(*) from public.v_material_lots$q$)::int = 0);
select pt.check('dispatch manager control tower: dispatch / inventory sections only', pt.val(:DM::uuid, $q$select (r ? 'inventory') and (r ? 'dispatch') and not (r ? 'production') and not (r ? 'machines')
  from (select public.analytics_control_tower(current_date, current_date) as r) x$q$) = 'true');
select pt.fails('dispatch manager cannot read machine OEE', :DM::uuid, 'select * from public.analytics_machine_performance(current_date, current_date)', 'permission');
select pt.fails('store keeper cannot read the control tower', :SK::uuid, 'select public.analytics_control_tower(current_date, current_date)', 'permission');
select pt.fails('anonymous cannot call analytics', null, 'select public.analytics_customers(current_date, current_date)', 'permission');

-- ---------------------------------------------------------------------------
-- TEST 10: reconciliation with the source records
-- ---------------------------------------------------------------------------
select pt.check('test 10: control tower production = sum of posted entries', pt.val(:OWN::uuid, format($q$select
  (r->'production'->>'gross')::numeric = (select sum(gross_quantity) from public.production_entries where entry_status = 'posted' and entry_date between %1$L and %2$L)
  and (r->'production'->>'accepted')::numeric = (select sum(accepted_quantity) from public.production_entries where entry_status = 'posted' and entry_date between %1$L and %2$L)
  and (r->'production'->>'rejected')::numeric = (select sum(rejected_quantity) from public.production_entries where entry_status = 'posted' and entry_date between %1$L and %2$L)
  from (select public.analytics_control_tower(%1$L, %2$L) as r) x$q$, pt.pd(10), pt.pd(0))) = 'true');
select pt.check('test 10: WIP = WIP ledger; FG = FG ledger; dispatched = dispatch transactions', pt.val(:OWN::uuid, format($q$select
  (r->'wip'->>'total')::numeric = (select sum(quantity) from public.wip_transactions)
  and (r->'inventory'->>'fg_available')::numeric = (select sum(quantity) from public.fg_transactions where stock_status = 'available')
  and (r->'inventory'->>'fg_reserved')::numeric = (select coalesce(sum(quantity), 0) from public.fg_transactions where stock_status = 'reserved')
  and (r->'inventory'->>'dispatched_in_period')::numeric = 7000
  from (select public.analytics_control_tower(%1$L, %2$L) as r) x$q$, pt.pd(10), pt.pd(0))) = 'true');
select pt.check('test 10: summary = facts = machine-wise totals', pt.val(:OWN::uuid, format($q$select
  (select sum(gross) from public.analytics_production_summary(%1$L, %2$L, '{}', 'day')) = (select sum(gross) from public.analytics_production_facts(%1$L, %2$L))
  and (select sum(gross) from public.analytics_production_facts(%1$L, %2$L)) = (select sum(gross) from public.analytics_machine_performance(%1$L, %2$L))$q$, pt.pd(10), pt.pd(0))) = 'true');
select pt.check('test 10: availability in the control tower = machine-wise operating / planned', pt.val(:OWN::uuid, format($q$select
  (r->'machines'->>'availability_pct')::numeric = (select round(sum(operating_minutes) / sum(planned_minutes) * 100, 1) from public.analytics_machine_performance(%1$L, %2$L))
  from (select public.analytics_control_tower(%1$L, %2$L) as r) x$q$, pt.pd(10), pt.pd(0))) = 'true');
select pt.check('control tower: delayed jobs and active orders present', pt.val(:OWN::uuid, $q$select (r->'orders'->>'delayed_jobs')::int >= 3 and (r->'orders'->>'active_orders')::int >= 1
  from (select public.analytics_control_tower(current_date, current_date) as r) x$q$) = 'true');
select pt.check('bottleneck status for every process with WIP', pt.val(:PM::uuid, format($q$select bool_and(status in ('normal', 'high_wip', 'delayed', 'high_wip_delayed'))
  from public.analytics_bottlenecks(%L, %L)$q$, pt.pd(10), pt.pd(0))) = 'true');
select pt.check('customer analytics lists both customers', pt.val(:OWN::uuid, format($q$select count(*) = 2 from public.analytics_customers(%L, %L)$q$, pt.pd(10), pt.pd(0))) = 'true');

\set QUIET off
select n, case when passed then 'PASS' else 'FAIL' end as result, name, left(coalesce(detail, ''), 110) as detail from pt.results order by n;
select count(*) filter (where passed) as passed, count(*) filter (where not passed) as failed from pt.results;
rollback;
