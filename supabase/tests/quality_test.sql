-- =============================================================================
-- Phase 8 tests (quality): templates, incoming / in-process / FG inspection,
-- holds and dispositions, NCR, CAPA, complaints, documents, alerts, security.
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
create function pt.idt(key text) returns text language sql stable as $$ select id::text from pt.ids where k = key $$;
create function pt.j(t text) returns jsonb language sql as $$ select case when t like 'ERROR:%' or t is null then jsonb_build_object('error', t) else t::jsonb end $$;
create function pt.put(key text, v text) returns void language plpgsql as $$
begin
  if v is null or v like 'ERROR:%' then insert into pt.results(name, passed, detail) values ('store ' || key, false, v); return; end if;
  insert into pt.ids values (key, v::uuid) on conflict (k) do update set id = excluded.id;
end $$;

-- inspection payload: every parameter filled with a value inside its limits, then overrides by parameter name
-- (a number, true/false for pass/fail, or text)
create function pt.insp(uid uuid, stage text, ctx jsonb, overrides jsonb default '{}'::jsonb) returns jsonb language plpgsql as $$
declare form jsonb; prm jsonb; vals jsonb := '[]'::jsonb; o jsonb; v numeric;
begin
  -- runs as whoever is calling (pt.val / pt.ok switch the user)
  form := public.quality_inspection_form(stage, ctx);
  for prm in select * from jsonb_array_elements(form->'parameters') loop
    o := overrides->(prm->>'name');
    if prm->>'value_type' = 'number' then
      v := coalesce((prm->>'target')::numeric, ((prm->>'min')::numeric + (prm->>'max')::numeric) / 2, (prm->>'min')::numeric, (prm->>'max')::numeric, 1);
      vals := vals || jsonb_build_object('parameter_id', prm->>'parameter_id', 'value', coalesce(o #>> '{}', v::text));
    elsif prm->>'value_type' = 'pass_fail' then
      vals := vals || jsonb_build_object('parameter_id', prm->>'parameter_id', 'ok', coalesce(o #>> '{}', 'true'), 'remarks', case when o #>> '{}' = 'false' then 'seen' end);
    else
      vals := vals || jsonb_build_object('parameter_id', prm->>'parameter_id', 'value', coalesce(o #>> '{}', 'ok'));
    end if;
  end loop;
  return ctx || jsonb_build_object('stage', stage, 'values', vals);
end $$;
create function pt.form(uid uuid, stage text, ctx jsonb) returns jsonb language plpgsql as $$
declare f jsonb;
begin perform pt.as_user(uid); f := public.quality_inspection_form(stage, ctx); perform pt.reset(); return f; end $$;
create function pt.lim(f jsonb, pname text, k text) returns numeric language sql as $$
  select (e->>k)::numeric from jsonb_array_elements(f->'parameters') e where e->>'name' = pname limit 1 $$;
create function pt.store(lot uuid) returns numeric language sql as $$ select coalesce(sum(quantity), 0) from public.material_transactions where lot_id = lot and bucket = 'store' $$;
create function pt.fgst(rcpt uuid, s text) returns numeric language sql as $$ select coalesce(sum(quantity), 0) from public.fg_transactions where fg_receipt_id = rcpt and stock_status::text = s $$;
create function pt.loc(code text) returns uuid language sql as $$ select id from public.fg_storage_locations where location_code = code $$;

-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000f1', 'own8@t.test',  '{"full_name":"Owner"}'),
  ('00000000-0000-0000-0000-0000000000f2', 'mgr8@t.test',  '{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-0000000000f3', 'qm8@t.test',   '{"full_name":"Quality Manager"}'),
  ('00000000-0000-0000-0000-0000000000f4', 'qci8@t.test',  '{"full_name":"QC Inspector"}'),
  ('00000000-0000-0000-0000-0000000000f5', 'prd8@t.test',  '{"full_name":"Production Staff"}'),
  ('00000000-0000-0000-0000-0000000000f6', 'sk8@t.test',   '{"full_name":"Store Keeper"}'),
  ('00000000-0000-0000-0000-0000000000f7', 'se8@t.test',   '{"full_name":"Sales Executive"}'),
  ('00000000-0000-0000-0000-0000000000f8', 'mt8@t.test',   '{"full_name":"Technician"}');
update public.profiles p set role_id = r.id, plant_id = (select id from public.plants where code = 'P01') from (values
  ('00000000-0000-0000-0000-0000000000f1'::uuid, 'super_admin'), ('00000000-0000-0000-0000-0000000000f2', 'manager'),
  ('00000000-0000-0000-0000-0000000000f3', 'quality_manager'), ('00000000-0000-0000-0000-0000000000f4', 'qc_inspector'),
  ('00000000-0000-0000-0000-0000000000f5', 'production_entry'), ('00000000-0000-0000-0000-0000000000f6', 'store_keeper'),
  ('00000000-0000-0000-0000-0000000000f7', 'sales_executive'), ('00000000-0000-0000-0000-0000000000f8', 'maintenance_technician')) v(uid, code)
join public.roles r on r.code = v.code where p.id = v.uid;
\set OWN '''00000000-0000-0000-0000-0000000000f1'''
\set MGR '''00000000-0000-0000-0000-0000000000f2'''
\set QM  '''00000000-0000-0000-0000-0000000000f3'''
\set QCI '''00000000-0000-0000-0000-0000000000f4'''
\set PRD '''00000000-0000-0000-0000-0000000000f5'''
\set SK  '''00000000-0000-0000-0000-0000000000f6'''
\set SE  '''00000000-0000-0000-0000-0000000000f7'''
\set MT  '''00000000-0000-0000-0000-0000000000f8'''

select pt.check('quality roles exist with permissions',
  (select count(*) from public.roles where code in ('quality_manager', 'qc_inspector', 'maintenance_manager', 'maintenance_technician')) = 4
  and pt.val(:QCI::uuid, $q$select public.has_permission('quality.inspect') and not public.has_permission('quality.approve')$q$) = 'true'
  and pt.val(:QM::uuid, $q$select public.has_permission('quality.approve') and public.has_permission('quality.manage')$q$) = 'true'
  and pt.val(:PRD::uuid, $q$select public.has_permission('quality.raise') and not public.has_permission('quality.inspect')$q$) = 'true');

-- ---------------------------------------------------------------------------
-- Fixtures: reels from stock inward; a customer, product and finished job
-- ---------------------------------------------------------------------------
select pt.put('r1', pt.val(:SK::uuid, $q$select public.stock_inward('{"kind":"reel","paper_kind":"SK","gsm":120,"bf":18,"width_mm":1117.6,"weight_kg":500,"supplier_name":"Om Paper Mills","invoice_number":"OM/1"}')->>'id'$q$));
select pt.put('r2', pt.val(:SK::uuid, $q$select public.stock_inward('{"kind":"reel","paper_kind":"SK","gsm":120,"bf":18,"width_mm":1117.6,"weight_kg":480,"supplier_name":"Om Paper Mills","invoice_number":"OM/1"}')->>'id'$q$));
select pt.put('r3', pt.val(:SK::uuid, $q$select public.stock_inward('{"kind":"reel","paper_kind":"VK","gsm":150,"bf":20,"width_mm":1270,"weight_kg":610,"supplier_name":"Shree Kraft"}')->>'id'$q$));
select pt.put('ink', pt.val(:SK::uuid, $q$select public.stock_inward(jsonb_build_object('kind','item','new_material',jsonb_build_object('material_name','Blue flexo ink','category_id',(select id from public.material_categories where code = 'printing_ink'),'unit_id',(select id from public.units where code = 'KG')),'quantity',40,'rate',180,'supplier_name','Inkwell'))->>'id'$q$));

insert into public.customers (customer_code, customer_name, shipping_address, billing_address, contact_person, mobile) values
  ('', 'Q Solar Ltd', 'Plot 9, RIICO, Jaipur', 'Plot 9, RIICO, Jaipur', 'Mr Jain', '9800000091');
insert into public.products (product_code, product_name, customer_id, length, width, height, ply, product_type)
select '', 'Q Box 5 Ply', id, 400, 300, 200, 5, 'box' from public.customers where customer_name = 'Q Solar Ltd';
insert into pt.ids select 'cust', id from public.customers where customer_name = 'Q Solar Ltd';
insert into pt.ids select 'prod', id from public.products where product_name = 'Q Box 5 Ply';
insert into public.operators (plant_id, employee_id, employee_name) select id, 'QOP1', 'Q Op' from public.plants where code = 'P01';

create function pt.finished_job(qty numeric, gross numeric, rej numeric) returns uuid language plpgsql as $$
declare oid uuid; iid uuid; jid uuid; op uuid;
begin
  perform pt.as_user('00000000-0000-0000-0000-0000000000f2');
  oid := public.save_sales_order(null, jsonb_build_object('customer_id', pt.id('cust'), 'customer_po_number', 'QPO-' || qty || '-' || gross,
           'delivery_date', (now() + interval '10 days')::date),
           jsonb_build_array(jsonb_build_object('product_id', pt.id('prod'), 'ordered_quantity', qty, 'rate', 10)));
  perform public.set_order_status(oid, 'confirmed');
  select id into iid from public.order_items where sales_order_id = oid;
  perform public.create_production_jobs(iid, jsonb_build_array(jsonb_build_object('planned_quantity', qty)));
  select id into jid from public.production_jobs where order_item_id = iid;
  perform public.save_job_route(jid, (select jsonb_build_array(jsonb_build_object('process_id', id)) from public.processes where process_code = 'CORR'));
  perform public.set_job_status(jid, 'ready_for_planning');
  select id into op from public.job_operations where production_job_id = jid;
  perform public.assign_operation(op, (select id from public.machines where machine_code = 'CORR-01'), (select id from public.operators where employee_id = 'QOP1'),
    date_trunc('hour', now()) + (select count(*) from public.production_jobs) * interval '1 day',
    date_trunc('hour', now()) + (select count(*) from public.production_jobs) * interval '1 day' + interval '3 hours');
  perform public.set_job_status(jid, 'planned');
  perform public.submit_production_entry(jsonb_build_object('job_operation_id', op, 'gross_quantity', gross, 'rejected_quantity', rej,
    'overproduction_reason', 'test', 'allow_duplicate', true));
  perform public.complete_operation(op, 'Test short close');
  perform pt.reset();
  return jid;
end $$;
select pt.put('jobA', pt.finished_job(1000, 1000, 0)::text);
select pt.put('jobB', pt.finished_job(500, 500, 0)::text);
insert into pt.ids select 'fgA', id from public.fg_receipts where production_job_id = pt.id('jobA') and receipt_status = 'pending_approval';
insert into pt.ids select 'fgB', id from public.fg_receipts where production_job_id = pt.id('jobB') and receipt_status = 'pending_approval';
select pt.check('fixtures ready (3 reels accepted, ink, 2 FG receipts pending)',
  (select count(*) from public.material_lots where id in (pt.id('r1'), pt.id('r2'), pt.id('r3')) and quality_status = 'accepted') = 3
  and pt.id('ink') is not null and pt.id('fgA') is not null and pt.id('fgB') is not null);

-- ---------------------------------------------------------------------------
-- Q1. Templates: limits come from the reel / product specification, not universal constants
-- ---------------------------------------------------------------------------
select pt.check('14 starter templates seeded', (select count(*) from public.quality_templates where is_active) >= 14);
select pt.check('reel form: GSM 120 ±5% → 114–126, width 1117.6 ±5, weight 500 −1%/+5%',
  (select pt.lim(f, 'GSM', 'min') = 114 and pt.lim(f, 'GSM', 'max') = 126 and pt.lim(f, 'Reel width', 'min') = 1112.6 and pt.lim(f, 'Reel width', 'max') = 1122.6
          and pt.lim(f, 'Actual weight', 'min') = 495 and pt.lim(f, 'Actual weight', 'max') = 525 and pt.lim(f, 'BF', 'min') = 17
     from (select pt.form(:QCI::uuid, 'incoming_paper', jsonb_build_object('lot_id', pt.id('r1'))) f) x),
  (select (pt.form(:QCI::uuid, 'incoming_paper', jsonb_build_object('lot_id', pt.id('r1')))->'parameters')::text));
select pt.check('VK 150 reel gets its own limits (142.5–157.5)',
  (select pt.lim(f, 'GSM', 'min') = 142.5 and pt.lim(f, 'GSM', 'max') = 157.5 from (select pt.form(:QCI::uuid, 'incoming_paper', jsonb_build_object('lot_id', pt.id('r3'))) f) x));
select pt.check('FG form: length 400 ±3 from the product specification',
  (select pt.lim(f, 'Box length', 'min') = 397 and pt.lim(f, 'Box length', 'max') = 403 and pt.lim(f, 'Box height', 'max') = 203
     from (select pt.form(:QCI::uuid, 'finished_goods', jsonb_build_object('fg_receipt_id', pt.id('fgA'))) f) x));
select pt.fails('inspector cannot edit templates', :QCI::uuid, $q$select public.save_quality_template(null, '{"name":"X","stage":"printing"}'::jsonb, '[]'::jsonb)$q$, 'permission');
select pt.put('custtpl', pt.val(:QM::uuid, format($q$select public.save_quality_template(null, jsonb_build_object('name', 'Q Solar FG — tight', 'stage', 'finished_goods', 'customer_id', %L,
  'sampling_frequency', 'Every lot', 'sample_pct', 5, 'sample_min', 10),
  '[{"name":"Box length","unit":"mm","value_type":"number","limit_source":"spec_length","tol_type":"abs","tol_minus":1,"tol_plus":1,"mandatory":true,"defect_category":"Incorrect dimensions"},
    {"name":"Customer label present","value_type":"pass_fail","mandatory":true,"defect_category":"Packaging issues"}]'::jsonb)$q$, pt.id('cust'))));
select pt.check('customer-specific template wins for that customer (length 399–401)',
  (select f->'template'->>'name' = 'Q Solar FG — tight' and pt.lim(f, 'Box length', 'min') = 399 and pt.lim(f, 'Box length', 'max') = 401
     from (select pt.form(:QCI::uuid, 'finished_goods', jsonb_build_object('fg_receipt_id', pt.id('fgA'))) f) x));
select pt.check('template number assigned automatically', (select template_number is not null and template_number <> '' from public.quality_templates where id = pt.id('custtpl')));
-- keep the general FG template for the rest of the run
select pt.ok('customer template switched off', :QM::uuid, format($q$select public.save_quality_template(%L, '{"is_active":false}'::jsonb, null)$q$, pt.id('custtpl')));
select pt.check('general FG template used again', (pt.form(:QCI::uuid, 'finished_goods', jsonb_build_object('fg_receipt_id', pt.id('fgA')))->'template'->>'name') = 'Finished goods');

-- ---------------------------------------------------------------------------
-- Q2–Q3. Incoming paper inspection: accept within limits
-- ---------------------------------------------------------------------------
select pt.fails('store keeper cannot inspect', :SK::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'incoming_paper', jsonb_build_object('lot_id', %L)) || '{"result":"accepted"}')$q$,
  :QCI, pt.id('r1')), 'permission');
select pt.fails('mandatory value missing', :QCI::uuid, format($q$select public.record_quality_inspection(jsonb_build_object('stage', 'incoming_paper', 'lot_id', %L, 'result', 'accepted'))$q$, pt.id('r1')), 'Enter the measured');
select pt.put('qi1', pt.val(:QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'incoming_paper', jsonb_build_object('lot_id', %L),
  '{"GSM":121,"BF":18,"Reel width":1117,"Actual weight":502,"Moisture content":7.5}') || '{"result":"accepted","client_request_id":"b8000000-0000-0000-0000-000000000001"}')$q$, :QCI, pt.id('r1'))));
select pt.check('retry returns the same inspection', pt.val(:QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'incoming_paper', jsonb_build_object('lot_id', %L)) || '{"result":"accepted","client_request_id":"b8000000-0000-0000-0000-000000000001"}')$q$, :QCI, pt.id('r1'))) = pt.idt('qi1'));
select pt.check('inspection number, supplier, reel, values snapshot stored',
  (select inspection_number ~ '^QI' and result = 'accepted' and not out_of_spec and lot_id = pt.id('r1') and template_name like 'Kraft%' and applied_at is not null
     from public.quality_inspections where id = pt.id('qi1'))
  and (select count(*) = 11 and bool_and(within_limits is not false) from public.quality_inspection_values where inspection_id = pt.id('qi1'))
  and (select value_num = 121 and min_value = 114 and max_value = 126 from public.quality_inspection_values where inspection_id = pt.id('qi1') and name = 'GSM'),
  (select string_agg(name || '=' || coalesce(value_num::text, ok::text, value_text) || '[' || coalesce(within_limits::text, '-') || ']', ', ') from public.quality_inspection_values where inspection_id = pt.id('qi1')));
select pt.fails('out-of-limit value cannot be recorded as plain accepted', :QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'incoming_paper', jsonb_build_object('lot_id', %L), '{"GSM":108}') || '{"result":"accepted"}')$q$,
  :QCI, pt.id('r2')), 'outside the limits');

-- ---------------------------------------------------------------------------
-- Q4. Reject a reel: blocked from reservation / issue; only a disposition releases it
-- ---------------------------------------------------------------------------
select pt.fails('rejection needs remarks', :QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'incoming_paper', jsonb_build_object('lot_id', %L), '{"GSM":108}') || '{"result":"rejected"}')$q$,
  :QCI, pt.id('r2')), 'reason');
select pt.put('qi2', pt.val(:QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'incoming_paper', jsonb_build_object('lot_id', %L), '{"GSM":108,"Edge damage":false}') ||
  '{"result":"rejected","remarks":"GSM 108 against 120, edges crushed","defects":[{"defect_category":"Damaged reel","remarks":"crushed edge"}]}')$q$, :QCI, pt.id('r2'))));
select pt.check('reel rejected with hold reason; defects captured; out of spec flagged',
  (select quality_status = 'rejected' and hold_reason like 'Rejected in incoming inspection%' from public.material_lots where id = pt.id('r2'))
  and (select out_of_spec from public.quality_inspections where id = pt.id('qi2'))
  and (select count(*) >= 2 from public.quality_inspection_defects where inspection_id = pt.id('qi2')),
  (select quality_status || ' ' || coalesce(hold_reason, '') from public.material_lots where id = pt.id('r2')));
select pt.check('failed inspection notifies quality', exists (select 1 from public.notifications where kind = 'inspection_failed' and entity_id = pt.id('qi2')));
select pt.fails('rejected reel cannot be reserved', :PRD::uuid, format($q$select public.reserve_material(jsonb_build_object('lot_id', %L, 'production_job_id', %L, 'quantity', 10))$q$,
  pt.id('r2'), pt.id('jobA')), 'reject|not accepted|hold|quality|permission|not available');
select pt.check('rejected reel shown on the holds list', pt.val(:QCI::uuid, format('select count(*) from public.v_quality_holds_secure where lot_id = %L', pt.id('r2'))) = '1');
select pt.ok('inspector re-inspects and records accepted', :QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'incoming_paper', jsonb_build_object('lot_id', %L)) || jsonb_build_object('result', 'accepted', 'previous_inspection_id', %L))$q$,
  :QCI, pt.id('r2'), pt.id('qi2')));
select pt.check('an accepted re-inspection does NOT unblock a rejected reel', (select quality_status = 'rejected' from public.material_lots where id = pt.id('r2'))
  and (select effect like 'Reel stays rejected%' from public.quality_inspections where lot_id = pt.id('r2') order by inspection_number desc limit 1));
select pt.fails('inspector cannot record dispositions', :QCI::uuid, format($q$select public.record_quality_disposition(jsonb_build_object('lot_id', %L, 'action', 'use_as_is', 'reason', 'ok'))$q$, pt.id('r2')), 'permission');
select pt.fails('disposition needs a reason', :QM::uuid, format($q$select public.record_quality_disposition(jsonb_build_object('lot_id', %L, 'action', 'use_as_is'))$q$, pt.id('r2')), 'reason');
select pt.ok('quality manager returns the reel to the supplier', :QM::uuid, format($q$select public.record_quality_disposition(jsonb_build_object('lot_id', %L, 'action', 'return_to_supplier', 'reason', 'Low GSM, debit note raised', 'inspection_id', %L))$q$,
  pt.id('r2'), pt.id('qi2')));
select pt.check('reel stays blocked; disposition number recorded', (select quality_status = 'rejected' and hold_reason like 'Return to supplier%' from public.material_lots where id = pt.id('r2'))
  and exists (select 1 from public.quality_dispositions where lot_id = pt.id('r2') and disposition_number ~ '^QD'));

-- ---------------------------------------------------------------------------
-- Q5. Accepted with deviation: inspector's deviation waits for approval (reel on hold meanwhile)
-- ---------------------------------------------------------------------------
select pt.fails('deviation needs a reason', :QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'incoming_paper', jsonb_build_object('lot_id', %L), '{"GSM":141}') || '{"result":"accepted_deviation"}')$q$,
  :QCI, pt.id('r3')), 'reason');
select pt.put('qi3', pt.val(:QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'incoming_paper', jsonb_build_object('lot_id', %L), '{"GSM":141}') ||
  '{"result":"accepted_deviation","deviation_reason":"GSM 141 slightly low; fine for inner liner"}')$q$, :QCI, pt.id('r3'))));
select pt.check('awaiting approval; no stock effect yet', (select status = 'awaiting_approval' and applied_at is null from public.quality_inspections where id = pt.id('qi3'))
  and exists (select 1 from public.notifications where kind = 'deviation_approval' and entity_id = pt.id('qi3')));
select pt.fails('inspector cannot approve own deviation', :QCI::uuid, format($q$select public.decide_quality_deviation(%L, 'approved')$q$, pt.id('qi3')), 'permission');
select pt.ok('quality manager approves the deviation', :QM::uuid, format($q$select public.decide_quality_deviation(%L, 'approved', 'Use for inner liner only')$q$, pt.id('qi3')));
select pt.check('deviation approved; reel usable', (select status = 'completed' and approval_decision = 'approved' and approved_by = :QM::uuid and applied_at is not null from public.quality_inspections where id = pt.id('qi3'))
  and (select quality_status = 'accepted' from public.material_lots where id = pt.id('r3')));
select pt.fails('decision only once', :QM::uuid, format($q$select public.decide_quality_deviation(%L, 'approved')$q$, pt.id('qi3')), 'not waiting');

-- ---------------------------------------------------------------------------
-- Q6. Hold, then disposition "use as is"
-- ---------------------------------------------------------------------------
select pt.put('qi4', pt.val(:QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'incoming_paper', jsonb_build_object('lot_id', %L), '{"Moisture content":11}') ||
  '{"result":"hold","remarks":"Moisture high, recheck after 24 h"}')$q$, :QCI, pt.id('r1'))));
select pt.check('reel on hold', (select quality_status = 'on_hold' from public.material_lots where id = pt.id('r1')));
select pt.ok('quality manager releases: use as is', :QM::uuid, format($q$select public.record_quality_disposition(jsonb_build_object('lot_id', %L, 'action', 'use_as_is', 'reason', 'Moisture 8%% after drying'))$q$, pt.id('r1')));
select pt.check('reel accepted again', (select quality_status = 'accepted' and hold_reason is null from public.material_lots where id = pt.id('r1')));
select pt.fails('disposition on an accepted reel refused', :QM::uuid, format($q$select public.record_quality_disposition(jsonb_build_object('lot_id', %L, 'action', 'scrap', 'reason', 'x x x'))$q$, pt.id('r1')), 'not on hold');

-- ---------------------------------------------------------------------------
-- Q7. Consumable inspection
-- ---------------------------------------------------------------------------
select pt.ok('ink batch inspected and accepted', :QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'incoming_consumable', jsonb_build_object('lot_id', %L)) || '{"result":"accepted"}')$q$, :QCI, pt.id('ink')));
select pt.check('consumable template chosen by material category', (select template_name ilike '%ink%' from public.quality_inspections where lot_id = pt.id('ink')),
  (select template_name from public.quality_inspections where lot_id = pt.id('ink')));
select pt.fails('a consumable batch is not a paper reel', :QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'incoming_paper', jsonb_build_object('lot_id', %L)) || '{"result":"accepted"}')$q$, :QCI, pt.id('ink')), 'not paper|template');

-- ---------------------------------------------------------------------------
-- Q8–Q9. In-process inspection tied to job / machine; failure → NCR
-- ---------------------------------------------------------------------------
select pt.fails('in-process inspection needs a job', :QCI::uuid, $q$select public.record_quality_inspection('{"stage":"corrugation","result":"accepted"}'::jsonb)$q$, 'job');
select pt.put('qi5', pt.val(:QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'corrugation', jsonb_build_object('production_job_id', %L,
  'job_operation_id', (select id from public.job_operations where production_job_id = %L limit 1))) || '{"result":"accepted","inspected_quantity":50,"passed_quantity":50}')$q$,
  :QCI, pt.id('jobA'), pt.id('jobA'))));
select pt.check('corrugation inspection links job, product, customer and machine',
  (select production_job_id = pt.id('jobA') and product_id = pt.id('prod') and customer_id = pt.id('cust') and machine_id = (select id from public.machines where machine_code = 'CORR-01')
     from public.quality_inspections where id = pt.id('qi5')));
select pt.put('qi6', pt.val(:QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'printing', jsonb_build_object('production_job_id', %L, 'machine_id', (select id from public.machines where machine_code = 'CORR-01')),
  '{"Print registration":false,"No smudging":false}') || '{"result":"rework","remarks":"Registration out by 2 mm, smudging","inspected_quantity":200,"passed_quantity":150,"rework_quantity":50}')$q$,
  :QCI, pt.id('jobB'))));
select pt.check('printing failure recorded as rework with defects', (select result = 'rework' and out_of_spec from public.quality_inspections where id = pt.id('qi6'))
  and (select count(*) from public.quality_inspection_defects where inspection_id = pt.id('qi6')) >= 2);
select pt.fails('inspection records are permanent', :OWN::uuid, format($q$update public.quality_inspections set result = 'accepted' where id = %L$q$, pt.id('qi6')), 'permission|permanent');
select pt.fails('values cannot be changed even by the owner database role', null, format($q$set local role postgres; update public.quality_inspection_values set value_num = 1 where inspection_id = %L$q$, pt.id('qi6')), 'permanent');

-- ---------------------------------------------------------------------------
-- Q10–Q11. FG inspection: only approved quantity becomes saleable; the rest on quality hold
-- ---------------------------------------------------------------------------
select pt.ok('FG inspection required before approval (setting on)', null, $q$update public.application_settings set value = 'true'::jsonb where key = 'quality.fg_inspection_required'$q$);
select pt.fails('manager cannot approve FG without inspection', :MGR::uuid, format($q$select public.approve_fg_receipt(%L, 500, 0, %L)$q$, pt.id('fgB'), pt.loc('FG-AREA-01')), 'quality inspection');
select pt.fails('passed + rejected + rework must equal inspected', :QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'finished_goods', jsonb_build_object('fg_receipt_id', %L)) ||
  jsonb_build_object('result', 'accepted_deviation', 'deviation_reason', 'minor', 'inspected_quantity', 1000, 'passed_quantity', 900, 'rejected_quantity', 50, 'fg_location_id', %L))$q$,
  :QCI, pt.id('fgA'), pt.loc('FG-AREA-01')), 'must equal');
select pt.fails('cannot inspect more than produced', :QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'finished_goods', jsonb_build_object('fg_receipt_id', %L)) ||
  jsonb_build_object('result', 'accepted', 'inspected_quantity', 1200, 'fg_location_id', %L))$q$, :QCI, pt.id('fgA'), pt.loc('FG-AREA-01')), 'Only');
select pt.put('qi7', pt.val(:QM::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'finished_goods', jsonb_build_object('fg_receipt_id', %L), '{"No physical damage":false}') ||
  jsonb_build_object('result', 'accepted_deviation', 'deviation_reason', '60 boxes crushed in handling; balance fine', 'inspected_quantity', 1000, 'sample_quantity', 32,
                     'passed_quantity', 900, 'rejected_quantity', 60, 'rework_quantity', 40, 'fg_location_id', %L))$q$, :QM, pt.id('fgA'), pt.loc('FG-AREA-01'))));
select pt.check('FG: 900 saleable, 100 on quality hold, receipt received and linked',
  pt.fgst(pt.id('fgA'), 'available') = 900 and pt.fgst(pt.id('fgA'), 'quality_hold') = 100
  and (select receipt_status = 'received' and inspection_id = pt.id('qi7') from public.fg_receipts where id = pt.id('fgA')),
  format('avail %s hold %s', pt.fgst(pt.id('fgA'), 'available'), pt.fgst(pt.id('fgA'), 'quality_hold')));
select pt.fails('receipt cannot be inspected again once received', :QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'finished_goods', jsonb_build_object('fg_receipt_id', %L)) ||
  jsonb_build_object('result', 'accepted', 'fg_location_id', %L))$q$, :QCI, pt.id('fgA'), pt.loc('FG-AREA-01')), 'already');
select pt.fails('release more than held refused', :QM::uuid, format($q$select public.record_quality_disposition(jsonb_build_object('fg_receipt_id', %L, 'action', 'release', 'quantity', 150, 'reason', 'checked'))$q$, pt.id('fgA')), 'Only');
select pt.ok('rework done: 40 released to saleable stock', :QM::uuid, format($q$select public.record_quality_disposition(jsonb_build_object('fg_receipt_id', %L, 'action', 'release', 'quantity', 40, 'reason', 'Reworked and re-checked', 'inspection_id', %L))$q$,
  pt.id('fgA'), pt.id('qi7')));
select pt.ok('60 crushed boxes scrapped (damaged)', :QM::uuid, format($q$select public.record_quality_disposition(jsonb_build_object('fg_receipt_id', %L, 'action', 'scrap_fg', 'quantity', 60, 'reason', 'Crushed beyond repair'))$q$, pt.id('fgA')));
select pt.check('FG after dispositions: 940 saleable, 0 hold, 60 damaged',
  pt.fgst(pt.id('fgA'), 'available') = 940 and pt.fgst(pt.id('fgA'), 'quality_hold') = 0 and pt.fgst(pt.id('fgA'), 'damaged') = 60,
  format('%s/%s/%s', pt.fgst(pt.id('fgA'), 'available'), pt.fgst(pt.id('fgA'), 'quality_hold'), pt.fgst(pt.id('fgA'), 'damaged')));
select pt.put('qi8', pt.val(:QCI::uuid, format($q$select public.record_quality_inspection(pt.insp(%L, 'finished_goods', jsonb_build_object('fg_receipt_id', %L), '{"Box length":409}') ||
  jsonb_build_object('result', 'rejected', 'remarks', 'Length 409 mm against 400 — wrong die', 'inspected_quantity', 500, 'rejected_quantity', 500, 'passed_quantity', 0, 'fg_location_id', %L))$q$,
  :QCI, pt.id('fgB'), pt.loc('FG-AREA-01'))));
select pt.check('rejected FG lot: nothing saleable, all 500 on hold', pt.fgst(pt.id('fgB'), 'available') = 0 and pt.fgst(pt.id('fgB'), 'quality_hold') = 500);
select pt.ok('setting back off', null, $q$update public.application_settings set value = 'false'::jsonb where key = 'quality.fg_inspection_required'$q$);

-- ---------------------------------------------------------------------------
-- Q12–Q14. NCR workflow with CAPA (5 why / fishbone); closure rules
-- ---------------------------------------------------------------------------
select pt.fails('production staff cannot raise NCR', :PRD::uuid, format($q$select public.create_ncr(jsonb_build_object('inspection_id', %L))$q$, pt.id('qi8')), 'permission');
select pt.put('ncr', pt.val(:QCI::uuid, format($q$select public.create_ncr(jsonb_build_object('inspection_id', %L))$q$, pt.id('qi8'))));
select pt.check('NCR from failed inspection: number, product, customer, job, quantity, defect copied',
  (select ncr_number ~ '^NCR' and source = 'inspection' and product_id = pt.id('prod') and customer_id = pt.id('cust') and production_job_id = pt.id('jobB')
          and defective_quantity = 500 and status = 'open' and defect_description like '%409%' from public.quality_ncrs where id = pt.id('ncr')));
select pt.check('one NCR per inspection', pt.val(:QCI::uuid, format($q$select public.create_ncr(jsonb_build_object('inspection_id', %L))$q$, pt.id('qi8'))) = pt.idt('ncr'));
select pt.check('NCR shown on the inspection', pt.val(:QCI::uuid, format('select ncr_number from public.v_quality_inspections where id = %L', pt.id('qi8'))) like 'NCR%');
select pt.fails('investigation needs containment', :QCI::uuid, format($q$select public.ncr_transition(%L, 'investigation')$q$, pt.id('ncr')), 'containment');
select pt.ok('containment recorded → investigation', :QCI::uuid, format($q$select public.ncr_transition(%L, 'investigation', jsonb_build_object('containment_action', 'Lot held; die pulled', 'responsible_department', 'Production', 'responsible_person_id', %L))$q$,
  pt.id('ncr'), :PRD));
select pt.fails('corrective action step needs the root cause', :QCI::uuid, format($q$select public.ncr_transition(%L, 'corrective_action')$q$, pt.id('ncr')), 'root cause');
select pt.put('capa1', pt.val(:QM::uuid, format($q$select public.save_capa(null, jsonb_build_object('ncr_id', %L, 'action_type', 'corrective', 'action_description', 'Replace die and verify first piece',
  'target_date', app_private.ist_today() + 3, 'owner_id', %L, 'root_cause', 'Wrong die issued from die store',
  'five_whys', jsonb_build_array('Box too long', 'Die for 410 mm box used', 'Die labels similar', 'No die check at set-up', 'No first-piece check'),
  'fishbone', jsonb_build_object('method', jsonb_build_array('No first-piece approval'), 'material', jsonb_build_array('Die labels faded'))))$q$, pt.id('ncr'), :PRD)));
select pt.put('capa2', pt.val(:QM::uuid, format($q$select public.save_capa(null, jsonb_build_object('ncr_id', %L, 'action_type', 'preventive', 'action_description', 'Barcode die labels and set-up checklist',
  'target_date', app_private.ist_today() - 1, 'owner_id', %L))$q$, pt.id('ncr'), :QM)));
select pt.check('CAPA numbers, 5-why stored, status in progress', (select capa_number ~ '^CAPA' and jsonb_array_length(five_whys) = 5 and status = 'in_progress' and fishbone ? 'method'
  from public.quality_capas where id = pt.id('capa1')));
select pt.ok('root cause → corrective action', :QM::uuid, format($q$select public.ncr_transition(%L, 'corrective_action', '{"root_cause":"Wrong die issued; no first-piece check"}'::jsonb)$q$, pt.id('ncr')));
select pt.fails('verification blocked while CAPAs open', :QM::uuid, format($q$select public.ncr_transition(%L, 'verification', '{"corrective_action":"Die replaced"}'::jsonb)$q$, pt.id('ncr')), 'still open');
select pt.check('overdue CAPA flagged', pt.val(:QM::uuid, format('select is_overdue from public.v_quality_capas where id = %L', pt.id('capa2'))) = 'true');
select pt.ok('daily quality alerts run', :QM::uuid, 'select public.run_quality_alerts()');
select pt.check('daily alerts: overdue CAPA notified once', pt.val(:QM::uuid, 'select public.run_quality_alerts()')::int >= 1
  and pt.val(:QM::uuid, 'select public.run_quality_alerts()')::int >= 1
  and (select count(*) from public.notifications where kind = 'capa_overdue' and entity_id = pt.id('capa2')) = 1);
select pt.fails('someone else cannot complete the owner''s CAPA', :QCI::uuid, format($q$select public.capa_action(%L, 'complete', '{"notes":"done"}')$q$, pt.id('capa1')), 'owner');
select pt.ok('owner completes CAPA 1', :PRD::uuid, format($q$select public.capa_action(%L, 'complete', '{"notes":"Die replaced, first piece 400 mm"}')$q$, pt.id('capa1')));
select pt.ok('CAPA 2 completed', :QM::uuid, format($q$select public.capa_action(%L, 'complete', '{"notes":"Labels printed, checklist live"}')$q$, pt.id('capa2')));
select pt.ok('corrective action → verification', :QM::uuid, format($q$select public.ncr_transition(%L, 'verification', '{"corrective_action":"Die replaced; first-piece approval added"}'::jsonb)$q$, pt.id('ncr')));
select pt.ok('CAPA 1 verified effective', :QM::uuid, format($q$select public.capa_action(%L, 'verify', '{"effective":true,"notes":"3 lots OK"}')$q$, pt.id('capa1')));
select pt.fails('NCR cannot close with an unverified CAPA', :QM::uuid, format($q$select public.ncr_transition(%L, 'closed', '{"verification_status":"effective"}'::jsonb)$q$, pt.id('ncr')), 'verified');
select pt.fails('inspector cannot close by exception', :QCI::uuid, format($q$select public.ncr_transition(%L, 'closed', '{"closure_exception":"urgent"}'::jsonb)$q$, pt.id('ncr')), 'permission');
select pt.ok('CAPA 2 verified effective', :QM::uuid, format($q$select public.capa_action(%L, 'verify', '{"effective":true,"notes":"No mix-ups in 2 weeks"}')$q$, pt.id('capa2')));
select pt.ok('NCR closed after verification', :QM::uuid, format($q$select public.ncr_transition(%L, 'closed', '{"verification_status":"effective","verification_remarks":"Verified on 3 lots"}'::jsonb)$q$, pt.id('ncr')));
select pt.check('NCR closed with full history', (select status = 'closed' and closed_by = :QM::uuid and verification_status = 'effective' and closure_exception is null from public.quality_ncrs where id = pt.id('ncr'))
  and (select array_agg(to_status order by changed_at, id) from public.quality_ncr_history where ncr_id = pt.id('ncr'))::text = '{open,investigation,corrective_action,verification,closed}',
  (select array_agg(to_status order by changed_at, id)::text from public.quality_ncr_history where ncr_id = pt.id('ncr')));
select pt.fails('closed NCR cannot be edited', :QM::uuid, format($q$select public.update_ncr(%L, '{"root_cause":"x"}'::jsonb)$q$, pt.id('ncr')), 'closed');
-- manual NCR closed by authorised exception
select pt.put('ncr2', pt.val(:QM::uuid, $q$select public.create_ncr('{"defect_category":"Packaging issues","defect_description":"Strapping loose on 2 bundles","containment_action":"Re-strapped","responsible_department":"Dispatch"}'::jsonb)$q$));
select pt.ok('manual NCR moved through steps', :QM::uuid, format($q$select public.ncr_transition(%1$L, 'investigation'); select public.ncr_transition(%1$L, 'corrective_action', '{"root_cause":"Worn strapping tool"}'::jsonb);
  select public.ncr_transition(%1$L, 'verification', '{"corrective_action":"Tool replaced"}'::jsonb)$q$, pt.id('ncr2')));
select pt.fails('closing without verification needs an exception', :QM::uuid, format($q$select public.ncr_transition(%L, 'closed')$q$, pt.id('ncr2')), 'exception');
select pt.ok('closed by authorised exception (reason recorded)', :QM::uuid, format($q$select public.ncr_transition(%L, 'closed', '{"closure_exception":"One-off; tool replaced same day, no repeat possible"}'::jsonb)$q$, pt.id('ncr2')));
select pt.check('exception stored', (select closure_exception like 'One-off%' and status = 'closed' from public.quality_ncrs where id = pt.id('ncr2')));

-- ---------------------------------------------------------------------------
-- Q15. Customer complaint → NCR → CAPA → closure with customer response
-- ---------------------------------------------------------------------------
select pt.put('cmp', pt.val(:SE::uuid, format($q$select public.save_complaint(null, jsonb_build_object('customer_id', %L, 'product_id', %L, 'category', 'weak_board', 'severity', 'high',
  'description', 'Boxes collapsing in stack at 4 high', 'affected_quantity', 300, 'client_request_id', 'b8000000-0000-0000-0000-0000000000c1'))$q$, pt.id('cust'), pt.id('prod'))));
select pt.check('complaint number; critical notification to quality', (select complaint_number ~ '^CMP' and status = 'open' from public.customer_complaints where id = pt.id('cmp'))
  and exists (select 1 from public.notifications where kind = 'complaint_received' and entity_id = pt.id('cmp') and severity = 'critical'));
select pt.fails('sales cannot close complaints', :SE::uuid, format($q$select public.complaint_action(%L, 'close')$q$, pt.id('cmp')), 'permission');
select pt.put('ncr3', pt.val(:QM::uuid, format($q$select public.create_ncr(jsonb_build_object('complaint_id', %L))$q$, pt.id('cmp'))));
select pt.check('complaint linked to NCR', (select ncr_id = pt.id('ncr3') from public.customer_complaints where id = pt.id('cmp'))
  and (select source = 'complaint' and defective_quantity = 300 from public.quality_ncrs where id = pt.id('ncr3')));
select pt.fails('close needs root cause and corrective action', :QM::uuid, format($q$select public.complaint_action(%L, 'close', '{"customer_response":"ok"}')$q$, pt.id('cmp')), 'root cause');
select pt.ok('root cause and corrective action recorded', :QM::uuid, format($q$select public.save_complaint(%L, '{"root_cause":"Medium 100 GSM used instead of 120","corrective_action":"Replacement sent; paper check at issue","immediate_action":"Stock held"}'::jsonb)$q$, pt.id('cmp')));
select pt.fails('close needs the customer response', :QM::uuid, format($q$select public.complaint_action(%L, 'close')$q$, pt.id('cmp')), 'response');
select pt.ok('complaint closed', :QM::uuid, format($q$select public.complaint_action(%L, 'close', '{"customer_response":"Accepted replacement"}')$q$, pt.id('cmp')));
select pt.check('complaint ageing and status', pt.val(:QM::uuid, format('select status || ''|'' || age_days from public.v_customer_complaints where id = %L', pt.id('cmp'))) = 'closed|0');
select pt.ok('an old open complaint', null, format($q$insert into public.customer_complaints (complaint_number, plant_id, customer_id, complaint_date, category, description)
  values ('CMP-OLD', (select id from public.plants where code = 'P01'), %L, app_private.ist_today() - 10, 'quantity_shortage', 'Short by 20')$q$, pt.id('cust')));
select pt.ok('daily quality alerts run again', :QM::uuid, 'select public.run_quality_alerts()');
select pt.check('closure-pending alert after 7 days', pt.val(:QM::uuid, 'select public.run_quality_alerts()')::int >= 1
  and exists (select 1 from public.notifications n join public.customer_complaints c on c.id = n.entity_id where n.kind = 'complaint_closure_pending' and c.complaint_number = 'CMP-OLD'));

-- ---------------------------------------------------------------------------
-- Q16. Documents (versions, approval) and attachments
-- ---------------------------------------------------------------------------
select pt.put('doc', pt.val(:QM::uuid, format($q$select public.save_quality_document(null, jsonb_build_object('title', 'Om Paper Mills — mill test certificate', 'doc_type', 'certificate', 'supplier_id', null))$q$)));
select pt.fails('document cannot be approved without a file', :QM::uuid, format($q$select public.set_quality_document_status(%L, 'approved')$q$, pt.id('doc')), 'Upload');
insert into storage.objects (bucket_id, name) select 'qm-files', 'document/' || pt.id('doc') || v from (values ('/v1.pdf'), ('/v2.pdf')) x(v) where pt.id('doc') is not null;
select pt.ok('version 1 uploaded', :QM::uuid, format($q$select public.save_quality_document(%1$L, jsonb_build_object('storage_path', 'document/%1$s/v1.pdf', 'file_name', 'mtc.pdf', 'mime_type', 'application/pdf', 'size_bytes', 1000))$q$, pt.id('doc')));
select pt.ok('approved', :QM::uuid, format($q$select public.set_quality_document_status(%L, 'approved')$q$, pt.id('doc')));
select pt.ok('version 2 uploaded (back to draft)', :QM::uuid, format($q$select public.save_quality_document(%1$L, jsonb_build_object('storage_path', 'document/%1$s/v2.pdf', 'file_name', 'mtc-rev.pdf', 'notes', 'Corrected GSM'))$q$, pt.id('doc')));
select pt.check('two versions kept; current 2; status draft; uploader recorded',
  (select current_version = 2 and status = 'draft' from public.quality_documents where id = pt.id('doc'))
  and (select count(*) = 2 and bool_and(uploaded_by_name is not null) from public.quality_document_versions where document_id = pt.id('doc')));
select pt.fails('file outside the record folder refused', :QM::uuid, format($q$select public.save_quality_document(%L, '{"storage_path":"document/other/x.pdf"}'::jsonb)$q$, pt.id('doc')), 'folder');
select pt.fails('file not actually uploaded refused', :QM::uuid, format($q$select public.save_quality_document(%1$L, jsonb_build_object('storage_path', 'document/%1$s/missing.pdf'))$q$, pt.id('doc')), 'not found');
select pt.fails('inspector cannot manage documents', :QCI::uuid, format($q$select public.set_quality_document_status(%L, 'obsolete')$q$, pt.id('doc')), 'permission');
insert into storage.objects (bucket_id, name) select 'qm-files', 'inspection/' || pt.id('qi8') || '/photo.jpg' where pt.id('qi8') is not null;
select pt.ok('inspector attaches a photo to the inspection', :QCI::uuid, format($q$select public.add_qm_attachment(jsonb_build_object('entity_type', 'inspection', 'entity_id', %1$L, 'storage_path', 'inspection/%1$s/photo.jpg', 'file_name', 'photo.jpg', 'mime_type', 'image/jpeg'))$q$, pt.id('qi8')));
select pt.check('attachment visible to quality, not to a maintenance technician', pt.val(:QM::uuid, format('select count(*) from public.qm_attachments where entity_id = %L', pt.id('qi8'))) = '1'
  and pt.val(:MT::uuid, format('select count(*) from public.qm_attachments where entity_id = %L', pt.id('qi8'))) = '0');

-- ---------------------------------------------------------------------------
-- Q17. Dashboard, views, security
-- ---------------------------------------------------------------------------
select pt.check('dashboard figures', (select (d->>'total')::int >= 9 and (d->>'failed')::int >= 4 and (d->>'passed')::int >= 4 and (d->>'fg_rejection_pct')::numeric = round(560 / 1500.0 * 100, 2)
     and (d->>'supplier_issues')::int >= 3 and jsonb_array_length(d->'top_defects') > 0 and jsonb_array_length(d->'monthly') >= 1
     from (select pt.j(pt.val(:QM::uuid, $q$select public.quality_dashboard(app_private.ist_today() - 30, app_private.ist_today())::text$q$)) d) x),
  pt.val(:QM::uuid, $q$select public.quality_dashboard(app_private.ist_today() - 30, app_private.ist_today())::text$q$));
select pt.check('dashboard filter by customer', (select (d->>'total')::int between 1 and 6 from (select pt.j(pt.val(:QM::uuid, format($q$select public.quality_dashboard(app_private.ist_today() - 30, app_private.ist_today(), jsonb_build_object('customer_id', %L))::text$q$, pt.id('cust')))) d) x));
select pt.check('production staff and store keeper can view inspections; maintenance technician cannot', pt.val(:PRD::uuid, 'select count(*) > 0 from public.v_quality_inspections') = 'true'
  and pt.val(:SK::uuid, 'select count(*) > 0 from public.v_quality_inspections') = 'true'
  and pt.val(:MT::uuid, 'select count(*) from public.v_quality_inspections') = '0' and pt.val(:MT::uuid, 'select count(*) from public.quality_ncrs') = '0');
select pt.fails('no direct insert into inspections', :QM::uuid, $q$insert into public.quality_inspections (inspection_number, plant_id, stage, inspection_date, result) values ('X', (select id from public.plants limit 1), 'printing', current_date, 'accepted')$q$, 'permission denied');
select pt.fails('no direct NCR update', :QM::uuid, 'update public.quality_ncrs set status = ''closed''', 'permission denied');
select pt.fails('no direct reel status change', :QM::uuid, format($q$update public.material_lots set quality_status = 'accepted' where id = %L$q$, pt.id('r2')), 'permission denied');
select pt.fails('anon cannot call quality commands', null, 'set local role anon; select public.record_quality_inspection(''{}''::jsonb)', 'permission denied');
select pt.fails('clients cannot grant themselves permissions', :QCI::uuid, $q$select app_private.with_grant('quality.approve')$q$, 'permission denied');
select pt.fails('setting the grant variable directly does not help', :QCI::uuid, format($q$select set_config('app.grant_permission', 'quality.approve', true); select public.decide_quality_deviation(%L, 'approved')$q$, pt.id('qi3')), 'permission|set_config|not waiting');
select pt.check('inspections, NCRs, CAPAs, dispositions audited', (select count(distinct module) from public.audit_logs where module in ('quality_inspections', 'quality_ncrs', 'quality_capas', 'quality_dispositions', 'customer_complaints')) = 5);

select pt.ok('v_quality_inspections: every column readable by an ordinary user', :QCI::uuid, $q$select count(*) from (select * from public.v_quality_inspections) x$q$);
select pt.ok('v_quality_ncrs: every column readable by an ordinary user', :QCI::uuid, $q$select count(*) from (select * from public.v_quality_ncrs) x$q$);
select pt.ok('v_quality_capas: every column readable by an ordinary user', :QCI::uuid, $q$select count(*) from (select * from public.v_quality_capas) x$q$);
select pt.ok('v_customer_complaints: every column readable by an ordinary user', :QCI::uuid, $q$select count(*) from (select * from public.v_customer_complaints) x$q$);
select pt.ok('v_quality_documents: every column readable by an ordinary user', :QCI::uuid, $q$select count(*) from (select * from public.v_quality_documents) x$q$);
select pt.ok('v_quality_holds_secure: every column readable by an ordinary user', :QCI::uuid, $q$select count(*) from (select * from public.v_quality_holds_secure) x$q$);
-- ---------------------------------------------------------------------------
select n, name, case when passed then 'ok' else 'FAIL' end, detail from pt.results where not passed order by n;
select count(*) filter (where passed) || '|' || count(*) filter (where not passed) from pt.results;
rollback;
