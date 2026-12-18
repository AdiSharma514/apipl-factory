-- =============================================================================
-- Phase 4 tests: FG receipts, ledger, reservations, loading, dispatch, returns.
-- Covers the 11 test cases of the specification (concurrency with two real
-- sessions is in fg_concurrency.sh). Runs in a transaction and rolls back.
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
  if uid is not null then perform pt.as_user(uid); end if;  -- null: run as the test owner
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
-- Users, masters
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000b1', 'mgr4@t.test',   '{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'disp4@t.test',  '{"full_name":"Dispatch One"}'),
  ('00000000-0000-0000-0000-0000000000b3', 'disp5@t.test',  '{"full_name":"Dispatch Two"}'),
  ('00000000-0000-0000-0000-0000000000b4', 'store4@t.test', '{"full_name":"Store Keeper"}'),
  ('00000000-0000-0000-0000-0000000000b5', 'prod4@t.test',  '{"full_name":"Production"}');
update public.profiles p set role_id = r.id from (values
  ('00000000-0000-0000-0000-0000000000b1'::uuid, 'manager'), ('00000000-0000-0000-0000-0000000000b2', 'dispatch_entry'),
  ('00000000-0000-0000-0000-0000000000b3', 'dispatch_entry'), ('00000000-0000-0000-0000-0000000000b4', 'store_keeper'),
  ('00000000-0000-0000-0000-0000000000b5', 'production_entry')) v(uid, code)
join public.roles r on r.code = v.code where p.id = v.uid;
\set MGR   '''00000000-0000-0000-0000-0000000000b1'''
\set DISP  '''00000000-0000-0000-0000-0000000000b2'''
\set DISP2 '''00000000-0000-0000-0000-0000000000b3'''
\set STORE '''00000000-0000-0000-0000-0000000000b4'''
\set PROD  '''00000000-0000-0000-0000-0000000000b5'''

insert into public.customers (customer_code, customer_name, shipping_address, contact_person, mobile) values
  ('F-ABC', 'ABC Solar', 'Plot 1, RIICO, Jaipur', 'Mr Sharma', '9800000001'), ('F-XYZ', 'XYZ Foods', 'Sitapura, Jaipur', 'Ms Rao', '9800000002');
insert into public.products (product_code, product_name, customer_id, length, width, height, ply, product_type)
select v.pc, v.pn, c.id, 400, 300, 200, 5, 'box' from (values ('F-ABC', 'FBOX-A', 'Box A'), ('F-XYZ', 'FBOX-C', 'Box C')) v(cc, pc, pn)
join public.customers c on c.customer_code = v.cc;
insert into public.operators (plant_id, employee_id, employee_name) select id, 'FOP1', 'Loader Op' from public.plants where code = 'P01';
insert into public.transporters (plant_id, transporter_name, mobile) select id, 'Shree Roadways', '9811111111' from public.plants where code = 'P01';
insert into public.vehicles (plant_id, registration_number, vehicle_type, capacity, capacity_unit, transporter_id, driver_name, driver_mobile)
select p.id, v.r, '32 ft truck', 9, 'tonne', t.id, v.d, '98' || v.m from public.plants p cross join public.transporters t,
  (values ('RJ14 XX 1234', 'Ramlal', '22220001'), ('RJ14 XX 2001', 'Mohan', '22220002'), ('RJ14 XX 2002', 'Sohan', '22220003'),
          ('RJ14 XX 2003', 'Kishan', '22220004'), ('RJ14 XX 2004', 'Gopal', '22220005')) v(r, d, m)
where p.code = 'P01';

create function pt.v(reg text) returns uuid language sql as $$ select id from public.vehicles where registration_number = reg $$;
create function pt.loc(code text) returns uuid language sql as $$ select id from public.fg_storage_locations where location_code = code $$;
create function pt.lot(job uuid) returns uuid language sql as $$ select id from public.fg_receipts where production_job_id = job and receipt_status = 'received' order by created_at limit 1 $$;
create function pt.avail(job uuid) returns numeric language sql as $$ select coalesce(sum(quantity), 0) from public.fg_transactions where production_job_id = job and stock_status = 'available' $$;
create function pt.st(job uuid, s text) returns numeric language sql as $$ select coalesce(sum(quantity), 0) from public.fg_transactions where production_job_id = job and stock_status::text = s $$;
create function pt.oi(job uuid) returns uuid language sql as $$ select order_item_id from public.production_jobs where id = job $$;
create function pt.oidsp(job uuid) returns numeric language sql as $$ select app_private.order_item_dispatched(pt.oi(job)) $$;
create function pt.ditem(dsp uuid) returns uuid language sql as $$ select id from public.dispatch_items where dispatch_order_id = dsp order by line_no limit 1 $$;
create function pt.plan(sess uuid) returns uuid language sql as $$ select id from public.loading_plan_items where loading_session_id = sess order by created_at limit 1 $$;

-- planned job (single corrugation step), produced and completed: gross / rejected as given
create function pt.finished_job(cust text, prod text, qty numeric, gross numeric, rej numeric) returns uuid language plpgsql as $$
declare oid uuid; iid uuid; jid uuid; op uuid;
begin
  perform pt.as_user('00000000-0000-0000-0000-0000000000b1');
  oid := public.save_sales_order(null, jsonb_build_object('customer_id', (select id from public.customers where customer_code = cust), 'customer_po_number', 'PO-' || prod || qty,
           'delivery_date', (now() + interval '10 days')::date),
           jsonb_build_array(jsonb_build_object('product_id', (select id from public.products where product_code = prod), 'ordered_quantity', qty, 'rate', 10)));
  perform public.set_order_status(oid, 'confirmed');
  select id into iid from public.order_items where sales_order_id = oid;
  perform public.create_production_jobs(iid, jsonb_build_array(jsonb_build_object('planned_quantity', qty)));
  select id into jid from public.production_jobs where order_item_id = iid;
  perform public.save_job_route(jid, (select jsonb_build_array(jsonb_build_object('process_id', id)) from public.processes where process_code = 'CORR'));
  perform public.set_job_status(jid, 'ready_for_planning');
  select id into op from public.job_operations where production_job_id = jid;
  perform public.assign_operation(op, (select id from public.machines where machine_code = 'CORR-01'), (select id from public.operators where employee_id = 'FOP1'),
    date_trunc('hour', now()) + (select count(*) from public.production_jobs) * interval '1 day',
    date_trunc('hour', now()) + (select count(*) from public.production_jobs) * interval '1 day' + interval '3 hours');
  perform public.set_job_status(jid, 'planned');
  perform public.submit_production_entry(jsonb_build_object('job_operation_id', op, 'gross_quantity', gross, 'rejected_quantity', rej,
    'overproduction_reason', 'test', 'allow_duplicate', true));
  perform public.complete_operation(op, 'Test short close');
  perform pt.reset();
  return jid;
end $$;

create table pt.jobs (tag text primary key, id uuid);
create function pt.j(tag text) returns uuid language sql as $$ select id from pt.jobs where jobs.tag = j.tag $$;
create table pt.d (tag text primary key, id uuid);
create function pt.d(tag text) returns uuid language sql as $$ select id from pt.d where d.tag = d.tag limit 1 $$;
drop function pt.d(text);
create function pt.dd(t text) returns uuid language sql as $$ select id from pt.d where tag = t $$;

-- ---------------------------------------------------------------------------
-- TEST 1: FG receipt = quality-approved quantity only (rejected never enters)
-- ---------------------------------------------------------------------------
insert into pt.jobs values ('A', pt.finished_job('F-ABC', 'FBOX-A', 5000, 5000, 100));
select pt.check('job completed → receipt waiting for quality approval (automatic)', (select receipt_status = 'pending_approval' and is_auto and receivable_quantity = 4900
  and accepted_quantity = 4900 and rejected_quantity = 100 and production_quantity = 5000 from public.fg_receipts where production_job_id = pt.j('A')));
select pt.check('no stock before quality approval', pt.avail(pt.j('A')) = 0);
select pt.check('managers notified of pending approval', pt.val(:MGR::uuid, $q$select count(*) from public.notifications where kind = 'fg_quality_pending'$q$)::int >= 1);
select pt.fails('production user cannot approve FG', :PROD::uuid, format($q$select public.approve_fg_receipt(%L, 4900, 0, %L)$q$,
  (select id from public.fg_receipts where production_job_id = pt.j('A')), pt.loc('FG-AREA-01')), 'permission');
select pt.fails('store keeper cannot quality-approve', :STORE::uuid, format($q$select public.approve_fg_receipt(%L, 4900, 0, %L)$q$,
  (select id from public.fg_receipts where production_job_id = pt.j('A')), pt.loc('FG-AREA-01')), 'permission');
select pt.fails('cannot receive more than accepted', :MGR::uuid, format($q$select public.approve_fg_receipt(%L, 4901, 0, %L)$q$,
  (select id from public.fg_receipts where production_job_id = pt.j('A')), pt.loc('FG-AREA-01')), 'Only 4,900');
select pt.ok('test 1: manager approves 4,900', :MGR::uuid, format($q$select public.approve_fg_receipt(%L, 4900, 0, %L, 'QC ok')$q$,
  (select id from public.fg_receipts where production_job_id = pt.j('A')), pt.loc('FG-AREA-01')));
select pt.eq('test 1: available 4,900', pt.avail(pt.j('A')), 4900);
select pt.check('test 1: receipt figures', (select received_quantity = 4900 and quality_approved_quantity = 4900 and receipt_number ~ '^FGR-' from public.fg_receipts where production_job_id = pt.j('A')));
select pt.eq('final operation WIP moved into FG', app_private.wip_balance(app_private.final_operation(pt.j('A')), 'output'), 0);
select pt.ok('approving twice is harmless', :MGR::uuid, format($q$select public.approve_fg_receipt(%L, 4900, 0, %L)$q$,
  (select id from public.fg_receipts where production_job_id = pt.j('A')), pt.loc('FG-AREA-01')));
select pt.eq('still 4,900 after repeat', pt.avail(pt.j('A')), 4900);
select pt.fails('manual receipt needs something left to receive', :STORE::uuid, format($q$select public.initiate_fg_receipt(%L)$q$, pt.j('A')), 'Nothing left');
select pt.fails('ledger cannot be edited', :MGR::uuid, 'update public.fg_transactions set quantity = 1', 'permission denied');
select pt.fails('stock balances cannot be inserted directly', :MGR::uuid, format($q$insert into public.fg_transactions (transaction_number, transaction_type, plant_id, fg_receipt_id, customer_id, sales_order_id, order_item_id, production_job_id, storage_location_id, stock_status, quantity)
  select 'X', 'FG_RECEIPT', plant_id, id, customer_id, sales_order_id, order_item_id, production_job_id, %L, 'available', 1 from public.fg_receipts limit 1$q$, pt.loc('FG-AREA-01')), 'permission denied');
select pt.check('production user can see FG receipt status', pt.val(:PROD::uuid, 'select count(*) from public.v_fg_receipts')::int = 1);

-- store keeper: location transfer and hold keep the total
select pt.ok('store keeper moves 100 to FG-AREA-02', :STORE::uuid, format($q$select public.transfer_fg_stock(jsonb_build_object('fg_receipt_id', %L, 'from_location_id', %L, 'to_location_id', %L, 'quantity', 100))$q$,
  pt.lot(pt.j('A')), pt.loc('FG-AREA-01'), pt.loc('FG-AREA-02')));
select pt.check('location transfer keeps the total', pt.avail(pt.j('A')) = 4900 and app_private.fg_balance(pt.lot(pt.j('A')), pt.loc('FG-AREA-02'), 'available') = 100);
select pt.ok('store keeper puts 50 on quality hold', :STORE::uuid, format($q$select public.fg_hold_stock(%L, %L, 50, 'Wet corner')$q$, pt.lot(pt.j('A')), pt.loc('FG-AREA-02')));
select pt.fails('store keeper cannot release hold', :STORE::uuid, format($q$select public.fg_release_hold(%L, %L, 50, 'available', 'Dried')$q$, pt.lot(pt.j('A')), pt.loc('FG-AREA-02')), 'permission');
select pt.ok('manager releases hold', :MGR::uuid, format($q$select public.fg_release_hold(%L, %L, 50, 'available', 'Dried and checked')$q$, pt.lot(pt.j('A')), pt.loc('FG-AREA-02')));
select pt.ok('move it back', :STORE::uuid, format($q$select public.transfer_fg_stock(jsonb_build_object('fg_receipt_id', %L, 'from_location_id', %L, 'to_location_id', %L, 'quantity', 100))$q$,
  pt.lot(pt.j('A')), pt.loc('FG-AREA-02'), pt.loc('FG-AREA-01')));
select pt.fails('stock cannot go negative', :MGR::uuid, format($q$select public.adjust_fg_stock(%L, %L, 'available', -5000, 'count')$q$, pt.lot(pt.j('A')), pt.loc('FG-AREA-01')), 'Not enough');

-- ---------------------------------------------------------------------------
-- TEST 2: reservation (dispatch 3,000 of 4,900)
-- ---------------------------------------------------------------------------
select pt.fails('dispatch user cannot plan more than the order', :DISP::uuid, format($q$select public.save_dispatch_order(null, jsonb_build_object('sales_order_id', %L, 'planned_dispatch_date', current_date),
  jsonb_build_array(jsonb_build_object('order_item_id', %L, 'planned_quantity', 5001)))$q$, (select sales_order_id from public.production_jobs where id = pt.j('A')), pt.oi(pt.j('A'))), 'pending');
insert into pt.d select 'A1', pt.val(:DISP::uuid, format($q$select public.save_dispatch_order(null, jsonb_build_object('sales_order_id', %L, 'planned_dispatch_date', current_date, 'client_request_id', '40000000-0000-0000-0000-000000000001'),
  jsonb_build_array(jsonb_build_object('order_item_id', %L, 'planned_quantity', 3000)))$q$, (select sales_order_id from public.production_jobs where id = pt.j('A')), pt.oi(pt.j('A'))))::uuid;
select pt.check('dispatch order created with customer address', (select status = 'draft' and delivery_address = 'Plot 1, RIICO, Jaipur' and dispatch_number ~ '^DSP-' from public.dispatch_orders where id = pt.dd('A1')));
select pt.check('retried create returns the same order', pt.val(:DISP::uuid, format($q$select public.save_dispatch_order(null, jsonb_build_object('sales_order_id', %L, 'planned_dispatch_date', current_date, 'client_request_id', '40000000-0000-0000-0000-000000000001'),
  jsonb_build_array(jsonb_build_object('order_item_id', %L, 'planned_quantity', 3000)))$q$, (select sales_order_id from public.production_jobs where id = pt.j('A')), pt.oi(pt.j('A'))))::uuid = pt.dd('A1'));
select pt.fails('dispatch user cannot approve / reserve', :DISP::uuid, format('select public.approve_dispatch_order(%L)', pt.dd('A1')), 'permission');
select pt.ok('test 2: manager approves → reserves 3,000', :MGR::uuid, format('select public.approve_dispatch_order(%L)', pt.dd('A1')));
select pt.eq('test 2: available 1,900', pt.avail(pt.j('A')), 1900);
select pt.eq('test 2: reserved 3,000', pt.st(pt.j('A'), 'reserved'), 3000);
select pt.check('reservation linked to dispatch item, order, job and lot', (select bool_and(dispatch_item_id = pt.ditem(pt.dd('A1')) and dispatch_order_id = pt.dd('A1') and production_job_id = pt.j('A'))
  from public.fg_transactions where stock_status = 'reserved'));

-- ---------------------------------------------------------------------------
-- TEST 6: reserving more than available is blocked with the shortage
-- ---------------------------------------------------------------------------
insert into pt.jobs values ('C', pt.finished_job('F-ABC', 'FBOX-A', 3000, 3000, 0));
select pt.ok('receive job C (only 2,000 approved, 1,000 kept as WIP for later)', :MGR::uuid, format($q$select public.approve_fg_receipt(%L, 2000, 0, %L)$q$,
  (select id from public.fg_receipts where production_job_id = pt.j('C')), pt.loc('FG-AREA-01')));
insert into pt.d select 'C1', pt.val(:DISP::uuid, format($q$select public.save_dispatch_order(null, jsonb_build_object('sales_order_id', %L, 'planned_dispatch_date', current_date),
  jsonb_build_array(jsonb_build_object('order_item_id', %L, 'planned_quantity', 2500)))$q$, (select sales_order_id from public.production_jobs where id = pt.j('C')), pt.oi(pt.j('C'))))::uuid;
select pt.check('stock check shows the shortage', pt.val(:MGR::uuid, format('select required = 2500 and available_same_order = 2000 and shortage = 500 from public.dispatch_stock_check(%L)', pt.dd('C1'))) = 'true');
select pt.fails('test 6: backend blocks over-reservation and shows the shortage', :MGR::uuid, format('select public.approve_dispatch_order(%L)', pt.dd('C1')), 'required 2,500, available 2,000, shortage 500');
select pt.eq('nothing reserved after the block', pt.st(pt.j('C'), 'reserved'), 0);
select pt.ok('manager reserves partially', :MGR::uuid, format('select public.approve_dispatch_order(%L, null, true)', pt.dd('C1')));
select pt.check('partial: 2,000 reserved, 0 available, stock shortage notified', pt.st(pt.j('C'), 'reserved') = 2000 and pt.avail(pt.j('C')) = 0
  and pt.val(:MGR::uuid, $q$select count(*) from public.notifications where kind = 'stock_shortage'$q$)::int = 1);
select pt.ok('remaining WIP received later (manual receipt + approval)', :STORE::uuid, format($q$select public.initiate_fg_receipt(%L, 'Balance')$q$, pt.j('C')));
select pt.ok('approve balance 1,000', :MGR::uuid, format($q$select public.approve_fg_receipt((select id from public.fg_receipts where production_job_id = %L and receipt_status = 'pending_approval'), 1000, 0, %L)$q$, pt.j('C'), pt.loc('FG-AREA-02')));
select pt.ok('top-up reservation of the shortage', :MGR::uuid, format('select public.reserve_dispatch_stock(%L)', pt.dd('C1')));
select pt.eq('job C reserved 2,500 across two lots', pt.st(pt.j('C'), 'reserved'), 2500);
select pt.ok('cancel C1 → reservation released', :MGR::uuid, format($q$select public.cancel_dispatch_order(%L, 'Customer postponed')$q$, pt.dd('C1')));
select pt.check('cancelled: all 3,000 available again, history kept', pt.avail(pt.j('C')) = 3000 and pt.st(pt.j('C'), 'reserved') = 0
  and (select count(*) from public.fg_transactions where production_job_id = pt.j('C') and transaction_type = 'RESERVATION_RELEASE') > 0
  and (select count(*) from public.fg_transactions where production_job_id = pt.j('C') and transaction_type = 'STOCK_RESERVATION') > 0);

-- ---------------------------------------------------------------------------
-- TEST 8 + 3 + 9: loading, confirmation, partial dispatch, duplicate confirmation
-- ---------------------------------------------------------------------------
insert into pt.d select 'S1', pt.val(:DISP::uuid, format($q$select public.create_loading_session(jsonb_build_object('vehicle_id', %L, 'items', jsonb_build_array(jsonb_build_object('dispatch_item_id', %L, 'planned_quantity', 3000))))$q$,
  pt.v('RJ14 XX 1234'), pt.ditem(pt.dd('A1'))))::uuid;
select pt.check('session takes driver/transporter from vehicle', (select status = 'pending' and driver_name = 'Ramlal' and transporter_id is not null and loading_number ~ '^LDS-' from public.loading_sessions where id = pt.dd('S1')));
select pt.fails('same vehicle cannot get a second open loading', :DISP2::uuid, format($q$select public.create_loading_session(jsonb_build_object('vehicle_id', %L, 'items', jsonb_build_array(jsonb_build_object('dispatch_item_id', %L, 'planned_quantity', 1))))$q$,
  pt.v('RJ14 XX 1234'), pt.ditem(pt.dd('A1'))), 'already has an open loading|cannot be assigned');
select pt.fails('cannot plan more than reserved', :DISP2::uuid, format($q$select public.create_loading_session(jsonb_build_object('vehicle_id', %L, 'items', jsonb_build_array(jsonb_build_object('dispatch_item_id', %L, 'planned_quantity', 1))))$q$,
  pt.v('RJ14 XX 2001'), pt.ditem(pt.dd('A1'))), 'reserved stock is free');
select pt.fails('loading before start is blocked', :DISP::uuid, format($q$select public.record_loading(jsonb_build_object('loading_session_id', %L, 'plan_item_id', %L, 'quantity', 10))$q$, pt.dd('S1'), pt.plan(pt.dd('S1'))), 'start loading');
select pt.ok('start loading', :DISP::uuid, format('select public.start_loading(%L)', pt.dd('S1')));
select pt.check('vehicle status Loading', (select vehicle_status = 'loading' from public.vehicles where id = pt.v('RJ14 XX 1234')));
select pt.ok('batch 1: 1,500 loaded', :DISP::uuid, format($q$select public.record_loading(jsonb_build_object('loading_session_id', %L, 'plan_item_id', %L, 'quantity', 1500, 'client_request_id', '50000000-0000-0000-0000-000000000001'))$q$, pt.dd('S1'), pt.plan(pt.dd('S1'))));
select pt.ok('retried batch is not loaded twice', :DISP::uuid, format($q$select public.record_loading(jsonb_build_object('loading_session_id', %L, 'plan_item_id', %L, 'quantity', 1500, 'client_request_id', '50000000-0000-0000-0000-000000000001'))$q$, pt.dd('S1'), pt.plan(pt.dd('S1'))));
select pt.ok('batch 2: 1,200 loaded', :DISP2::uuid, format($q$select public.record_loading(jsonb_build_object('loading_session_id', %L, 'plan_item_id', %L, 'quantity', 1200))$q$, pt.dd('S1'), pt.plan(pt.dd('S1'))));
select pt.ok('unload 200 (correction)', :DISP::uuid, format($q$select public.record_loading(jsonb_build_object('loading_session_id', %L, 'plan_item_id', %L, 'quantity', -200, 'remarks', 'damaged carton'))$q$, pt.dd('S1'), pt.plan(pt.dd('S1'))));
select pt.eq('loaded 2,500 in batches', pt.st(pt.j('A'), 'loading'), 2500);
select pt.eq('reserved now 500', pt.st(pt.j('A'), 'reserved'), 500);
select pt.fails('cannot load beyond reserved', :DISP::uuid, format($q$select public.record_loading(jsonb_build_object('loading_session_id', %L, 'plan_item_id', %L, 'quantity', 600))$q$, pt.dd('S1'), pt.plan(pt.dd('S1'))), 'Only 500 is reserved');
select pt.fails('test 8: dispatch before loading completion is blocked', :MGR::uuid, format('select public.confirm_dispatch(%L)', pt.dd('S1')), 'not completed');
select pt.fails('variance needs manager approval', :DISP::uuid, format('select public.complete_loading(%L)', pt.dd('S1')), 'manager must approve the variance');
select pt.fails('other dispatch user is not the supervisor', :DISP2::uuid, format('select public.complete_loading(%L)', pt.dd('S1')), 'supervisor');
select pt.ok('manager approves variance and completes loading', :MGR::uuid, format($q$select public.complete_loading(%L, 'Customer accepts 2,500 on this truck')$q$, pt.dd('S1')));
select pt.check('loading completed ≠ dispatched; stock still in Loading', (select status = 'completed' from public.loading_sessions where id = pt.dd('S1')) and pt.st(pt.j('A'), 'dispatched') = 0);
select pt.fails('dispatch needs the delivery challan', :MGR::uuid, format('select public.confirm_dispatch(%L)', pt.dd('S1')), 'delivery challan');
select pt.ok('dispatch user records the delivery challan', :DISP::uuid, format($q$select public.register_dispatch_document(jsonb_build_object('dispatch_order_id', %L, 'document_type', 'delivery_challan', 'document_number', 'DC-101', 'document_date', current_date))$q$, pt.dd('A1')));
select pt.fails('dispatch user cannot confirm dispatch', :DISP::uuid, format('select public.confirm_dispatch(%L)', pt.dd('S1')), 'permission');
select pt.ok('manager confirms dispatch', :MGR::uuid, format('select public.confirm_dispatch(%L)', pt.dd('S1')));
select pt.eq('test 3: dispatched 2,500', pt.st(pt.j('A'), 'dispatched'), 2500);
select pt.eq('test 3: unconsumed reservation 500', pt.st(pt.j('A'), 'reserved'), 500);
select pt.eq('test 3: available still 1,900', pt.avail(pt.j('A')), 1900);
select pt.eq('order item dispatched 2,500', pt.oidsp(pt.j('A')), 2500);
select pt.check('statuses: session dispatched, order partially dispatched, vehicle dispatched', (select status = 'dispatched' and dispatched_at is not null and dispatch_confirmed_by = :MGR::uuid from public.loading_sessions where id = pt.dd('S1'))
  and (select status = 'partially_dispatched' and dispatch_date is not null from public.dispatch_orders where id = pt.dd('A1'))
  and (select vehicle_status = 'dispatched' from public.vehicles where id = pt.v('RJ14 XX 1234')));
select pt.check('test 9: confirming again changes nothing', (pt.val(:MGR::uuid, format('select public.confirm_dispatch(%L)', pt.dd('S1')))::jsonb ->> 'already_dispatched') = 'true');
select pt.eq('test 9: one dispatch transaction', (select count(distinct transaction_number) from public.fg_transactions where loading_session_id = pt.dd('S1') and transaction_type = 'DISPATCH'), 1);
select pt.eq('test 9: still 2,500 dispatched', pt.st(pt.j('A'), 'dispatched'), 2500);
select pt.ok('release the remaining 500 reservation', :MGR::uuid, format($q$select public.release_dispatch_reservation(%L, null, 'Balance not needed on this trip')$q$, pt.ditem(pt.dd('A1'))));
select pt.eq('released: available 2,400', pt.avail(pt.j('A')), 2400);
select pt.ok('close A1', :MGR::uuid, format($q$select public.close_dispatch_order(%L, 'Remaining goes on next dispatch')$q$, pt.dd('A1')));
select pt.ok('vehicle back → available', :DISP::uuid, format($q$select public.set_vehicle_status(%L, 'available')$q$, pt.v('RJ14 XX 1234')));

-- ---------------------------------------------------------------------------
-- TEST 4: one order of 10,000 sent on three vehicles
-- ---------------------------------------------------------------------------
insert into pt.jobs values ('B', pt.finished_job('F-XYZ', 'FBOX-C', 10000, 10000, 0));
select pt.ok('receive 10,000', :MGR::uuid, format($q$select public.approve_fg_receipt(%L, 10000, 0, %L)$q$, (select id from public.fg_receipts where production_job_id = pt.j('B')), pt.loc('FG-WAREHOUSE-01')));
create function pt.ship(tag text, job uuid, qty numeric, reg text) returns void language plpgsql as $$
declare dsp uuid; sess uuid;
begin
  perform pt.as_user('00000000-0000-0000-0000-0000000000b2');
  dsp := public.save_dispatch_order(null, jsonb_build_object('sales_order_id', (select sales_order_id from public.production_jobs where id = job), 'planned_dispatch_date', current_date),
    jsonb_build_array(jsonb_build_object('order_item_id', pt.oi(job), 'planned_quantity', qty)));
  perform public.register_dispatch_document(jsonb_build_object('dispatch_order_id', dsp, 'document_type', 'delivery_challan', 'document_number', 'DC-' || tag, 'document_date', current_date));
  perform pt.as_user('00000000-0000-0000-0000-0000000000b1');
  perform public.approve_dispatch_order(dsp);
  sess := public.create_loading_session(jsonb_build_object('vehicle_id', pt.v(reg), 'items', jsonb_build_array(jsonb_build_object('dispatch_item_id', pt.ditem(dsp), 'planned_quantity', qty))));
  perform public.start_loading(sess);
  perform public.record_loading(jsonb_build_object('loading_session_id', sess, 'plan_item_id', pt.plan(sess), 'quantity', qty));
  perform public.complete_loading(sess);
  perform public.confirm_dispatch(sess);
  perform pt.reset();
  insert into pt.d values (tag, dsp), (tag || '-S', sess);
end $$;
select pt.ok('vehicle 1: 3,000', null, $q$select pt.ship('B1', pt.j('B'), 3000, 'RJ14 XX 2001')$q$);
select pt.ok('vehicle 2: 4,000', null, $q$select pt.ship('B2', pt.j('B'), 4000, 'RJ14 XX 2002')$q$);
select pt.eq('after two vehicles: 7,000 dispatched', pt.oidsp(pt.j('B')), 7000);
select pt.check('pending dispatch 3,000', pt.val(:MGR::uuid, format('select pending_dispatch from public.v_order_item_dispatch where order_item_id = %L', pt.oi(pt.j('B'))))::numeric = 3000);
select pt.ok('vehicle 3: 3,000', null, $q$select pt.ship('B3', pt.j('B'), 3000, 'RJ14 XX 2003')$q$);
select pt.eq('test 4: total dispatched 10,000', pt.oidsp(pt.j('B')), 10000);
select pt.check('test 4: order fully dispatched', pt.val(:MGR::uuid, format('select dispatch_state from public.v_order_item_dispatch where order_item_id = %L', pt.oi(pt.j('B')))) = 'dispatched');
select pt.fails('a 4th dispatch over the order is blocked', :DISP::uuid, format($q$select public.save_dispatch_order(null, jsonb_build_object('sales_order_id', %L, 'planned_dispatch_date', current_date),
  jsonb_build_array(jsonb_build_object('order_item_id', %L, 'planned_quantity', 1)))$q$, (select sales_order_id from public.production_jobs where id = pt.j('B')), pt.oi(pt.j('B'))), 'pending');

-- ---------------------------------------------------------------------------
-- TEST 5: two customers' orders in one vehicle
-- ---------------------------------------------------------------------------
insert into pt.jobs values ('D', pt.finished_job('F-XYZ', 'FBOX-C', 750, 750, 0));
select pt.ok('receive job D', :MGR::uuid, format($q$select public.approve_fg_receipt(%L, 750, 0, %L)$q$, (select id from public.fg_receipts where production_job_id = pt.j('D')), pt.loc('FG-AREA-01')));
insert into pt.d select 'A2', pt.val(:DISP::uuid, format($q$select public.save_dispatch_order(null, jsonb_build_object('sales_order_id', %L, 'planned_dispatch_date', current_date),
  jsonb_build_array(jsonb_build_object('order_item_id', %L, 'planned_quantity', 1000)))$q$, (select sales_order_id from public.production_jobs where id = pt.j('A')), pt.oi(pt.j('A'))))::uuid;
insert into pt.d select 'D1', pt.val(:DISP::uuid, format($q$select public.save_dispatch_order(null, jsonb_build_object('sales_order_id', %L, 'planned_dispatch_date', current_date),
  jsonb_build_array(jsonb_build_object('order_item_id', %L, 'planned_quantity', 750)))$q$, (select sales_order_id from public.production_jobs where id = pt.j('D')), pt.oi(pt.j('D'))))::uuid;
select pt.ok('approve both', :MGR::uuid, format('select public.approve_dispatch_order(%L); select public.approve_dispatch_order(%L)', pt.dd('A2'), pt.dd('D1')));
insert into pt.d select 'S5', pt.val(:DISP::uuid, format($q$select public.create_loading_session(jsonb_build_object('vehicle_id', %L, 'items', jsonb_build_array(
  jsonb_build_object('dispatch_item_id', %L, 'planned_quantity', 1000), jsonb_build_object('dispatch_item_id', %L, 'planned_quantity', 750))))$q$,
  pt.v('RJ14 XX 2004'), pt.ditem(pt.dd('A2')), pt.ditem(pt.dd('D1'))))::uuid;
select pt.ok('load both', :DISP::uuid, format($q$select public.start_loading(%1$L);
  select public.record_loading(jsonb_build_object('loading_session_id', %1$L, 'plan_item_id', (select id from public.loading_plan_items where loading_session_id = %1$L and dispatch_item_id = %2$L), 'quantity', 1000));
  select public.record_loading(jsonb_build_object('loading_session_id', %1$L, 'plan_item_id', (select id from public.loading_plan_items where loading_session_id = %1$L and dispatch_item_id = %3$L), 'quantity', 750));
  select public.complete_loading(%1$L)$q$, pt.dd('S5'), pt.ditem(pt.dd('A2')), pt.ditem(pt.dd('D1'))));
select pt.check('vehicle carries 1,750 for two customers', (select loading_quantity = 1750 and order_count = 2 from public.v_loading_sessions where id = pt.dd('S5'))
  or pt.val(:MGR::uuid, format('select loading_quantity from public.v_loading_sessions where id = %L', pt.dd('S5')))::numeric = 1750);
select pt.fails('each dispatch order needs its own challan', :MGR::uuid, format('select public.confirm_dispatch(%L)', pt.dd('S5')), 'delivery challan');
select pt.ok('challans for both', :DISP::uuid, format($q$select public.register_dispatch_document(jsonb_build_object('dispatch_order_id', %L, 'document_type', 'delivery_challan', 'document_number', 'DC-A2', 'document_date', current_date));
  select public.register_dispatch_document(jsonb_build_object('dispatch_order_id', %L, 'document_type', 'delivery_challan', 'document_number', 'DC-D1', 'document_date', current_date))$q$, pt.dd('A2'), pt.dd('D1')));
select pt.ok('confirm the shared vehicle', :MGR::uuid, format('select public.confirm_dispatch(%L)', pt.dd('S5')));
select pt.eq('test 5: ABC order dispatched 2,500 + 1,000', pt.oidsp(pt.j('A')), 3500);
select pt.eq('test 5: XYZ order dispatched 750', pt.oidsp(pt.j('D')), 750);
select pt.check('test 5: both dispatch orders dispatched', (select bool_and(status = 'dispatched') from public.dispatch_orders where id in (pt.dd('A2'), pt.dd('D1'))));

-- ---------------------------------------------------------------------------
-- TEST 10: returns wait for inspection; reversal references the original
-- ---------------------------------------------------------------------------
select pt.fails('dispatch user cannot receive returns', :DISP::uuid, format($q$select public.receive_customer_return(jsonb_build_object('loading_session_id', %L, 'reason', 'Damaged in transit', 'items', jsonb_build_array(jsonb_build_object('dispatch_item_id', %L, 'quantity', 200))))$q$,
  pt.dd('S1'), pt.ditem(pt.dd('A1'))), 'permission');
select pt.fails('cannot return more than dispatched', :MGR::uuid, format($q$select public.receive_customer_return(jsonb_build_object('loading_session_id', %L, 'reason', 'Damaged in transit', 'items', jsonb_build_array(jsonb_build_object('dispatch_item_id', %L, 'quantity', 2501))))$q$,
  pt.dd('S1'), pt.ditem(pt.dd('A1'))), 'Only 2,500');
select pt.ok('test 10: 200 returned', :MGR::uuid, format($q$select public.receive_customer_return(jsonb_build_object('loading_session_id', %L, 'reason', 'Crushed cartons', 'items', jsonb_build_array(jsonb_build_object('dispatch_item_id', %L, 'quantity', 200))))$q$,
  pt.dd('S1'), pt.ditem(pt.dd('A1'))));
select pt.eq('test 10: 200 waiting for inspection', pt.st(pt.j('A'), 'returned_pending'), 200);
select pt.eq('test 10: not added to available', pt.avail(pt.j('A')), 1400);
select pt.eq('order dispatched reduced to 3,300', pt.oidsp(pt.j('A')), 3300);
select pt.check('return references the original dispatch transaction', (select original_transaction_number = (select transaction_number from public.fg_transactions where loading_session_id = pt.dd('S1') and transaction_type = 'DISPATCH' limit 1)
  from public.customer_returns where loading_session_id = pt.dd('S1')));
select pt.fails('store keeper cannot pass inspection', :STORE::uuid, $q$select public.inspect_return_item((select id from public.return_items limit 1), 150, 50, 'checked')$q$, 'permission');
select pt.fails('damaged needs a remark', :MGR::uuid, $q$select public.inspect_return_item((select id from public.return_items limit 1), 150, 50)$q$, 'reason');
select pt.ok('inspection: 150 good, 50 damaged', :MGR::uuid, $q$select public.inspect_return_item((select id from public.return_items limit 1), 150, 50, 'Outer cartons torn')$q$);
select pt.check('test 10: available only after inspection; damaged separate', pt.avail(pt.j('A')) = 1550 and pt.st(pt.j('A'), 'damaged') = 50 and pt.st(pt.j('A'), 'returned_pending') = 0
  and (select status = 'inspected' from public.customer_returns limit 1));
select pt.fails('reversal is for managers', :DISP::uuid, format($q$select public.reverse_dispatch(%L, 'Wrong vehicle')$q$, pt.dd('S5')), 'permission');
select pt.ok('manager reverses the shared-vehicle dispatch', :MGR::uuid, format($q$select public.reverse_dispatch(%L, 'Vehicle broke down, goods returned')$q$, pt.dd('S5')));
select pt.check('reversal: goods pending inspection, orders reopened', pt.st(pt.j('D'), 'returned_pending') = 750 and pt.oidsp(pt.j('D')) = 0
  and (select status = 'approved' from public.dispatch_orders where id = pt.dd('D1'))
  and (select count(*) from public.fg_transactions where transaction_type = 'DISPATCH_REVERSAL') > 0);

-- ---------------------------------------------------------------------------
-- Integrity, visibility, KPIs
-- ---------------------------------------------------------------------------
select pt.check('ledger conserves stock: everything received is somewhere',
  (select sum(quantity) from public.fg_transactions) = (select sum(received_quantity) from public.fg_receipts where receipt_status = 'received'));
select pt.check('no bucket is negative', not exists (select 1 from public.fg_transactions group by fg_receipt_id, storage_location_id, stock_status, dispatch_item_id, loading_session_id having sum(quantity) < 0));
select pt.check('every FG transaction is audited', (select count(*) from public.audit_logs where module = 'fg_receipts') > 0 and (select count(*) from public.dispatch_status_logs) > 10);
select pt.check('dispatch KPIs from records', (pt.val(:MGR::uuid, 'select public.dispatch_kpis()'))::jsonb ->> 'dispatched_today' = '5');
select pt.check('customer tracking: ABC ordered 5,000, net dispatched 2,300 → pending 2,700', pt.val(:MGR::uuid, format('select pending_dispatch from public.v_order_item_dispatch where order_item_id = %L', pt.oi(pt.j('A'))))::numeric = 2700);
select pt.check('production user sees no dispatch orders', pt.val(:PROD::uuid, 'select count(*) from public.v_dispatch_orders')::int = 0);
select pt.check('store keeper sees stock and ledger', pt.val(:STORE::uuid, 'select count(*) from public.v_fg_ledger')::int > 0 and pt.val(:STORE::uuid, 'select count(*) from public.v_fg_lots')::int = 5);
select pt.ok('overdue / loading alerts run', :DISP::uuid, 'select public.raise_dispatch_alerts()');
select pt.fails('vehicle status cannot be edited directly', :MGR::uuid, format($q$update public.vehicles set vehicle_status = 'available' where id = %L$q$, pt.v('RJ14 XX 2004')), 'Vehicle status');

\set QUIET off
select n, case when passed then 'PASS' else 'FAIL' end as result, name, left(coalesce(detail, ''), 110) as detail from pt.results order by n;
select count(*) filter (where passed) as passed, count(*) filter (where not passed) as failed from pt.results;
rollback;
