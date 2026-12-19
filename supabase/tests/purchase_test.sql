-- =============================================================================
-- Phase 6 tests: purchase management and raw material inventory.
-- Follows the 15-step acceptance workflow of the specification.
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
-- Users and masters
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'own6@t.test',  '{"full_name":"Owner"}'),
  ('00000000-0000-0000-0000-0000000000d2', 'mgr6@t.test',  '{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-0000000000d3', 'pur6@t.test',  '{"full_name":"Purchase Staff"}'),
  ('00000000-0000-0000-0000-0000000000d4', 'sk6@t.test',   '{"full_name":"Store Keeper"}'),
  ('00000000-0000-0000-0000-0000000000d5', 'prod6@t.test', '{"full_name":"Production User"}'),
  ('00000000-0000-0000-0000-0000000000d6', 'dm6@t.test',   '{"full_name":"Dispatch Manager"}');
update public.profiles p set role_id = r.id, plant_id = (select id from public.plants where code = 'P01') from (values
  ('00000000-0000-0000-0000-0000000000d1'::uuid, 'super_admin'), ('00000000-0000-0000-0000-0000000000d2', 'manager'),
  ('00000000-0000-0000-0000-0000000000d3', 'purchase_staff'), ('00000000-0000-0000-0000-0000000000d4', 'store_keeper'),
  ('00000000-0000-0000-0000-0000000000d5', 'production_entry'), ('00000000-0000-0000-0000-0000000000d6', 'dispatch_manager')) v(uid, code)
join public.roles r on r.code = v.code where p.id = v.uid;
\set OWN  '''00000000-0000-0000-0000-0000000000d1'''
\set MGR  '''00000000-0000-0000-0000-0000000000d2'''
\set PUR  '''00000000-0000-0000-0000-0000000000d3'''
\set SK   '''00000000-0000-0000-0000-0000000000d4'''
\set PROD '''00000000-0000-0000-0000-0000000000d5'''
\set DM   '''00000000-0000-0000-0000-0000000000d6'''

insert into public.shifts (plant_id, shift_code, shift_name, start_time, end_time)
select id, v.c, v.n, v.s::time, v.e::time from public.plants, (values ('DAY', 'Day shift', '08:00', '20:00'), ('NIGHT', 'Night shift', '20:00', '08:00')) v(c, n, s, e)
where code = 'P01';
insert into public.customers (customer_code, customer_name, shipping_address) values ('P-CUST', 'Purchase Test Customer', 'Jaipur');
insert into public.products (product_code, product_name, customer_id, length, width, height, ply, product_type, gsm_config, bf_config)
select 'P-BOX', 'Five Ply Box', id, 400, 300, 200, 5, 'box', '180/120/150/120/180', '20/18/18/18/20' from public.customers where customer_code = 'P-CUST';
insert into public.operators (plant_id, employee_id, employee_name) select id, 'POP1', 'Purchase Op' from public.plants where code = 'P01';

create table pt.ids (tag text primary key, id uuid);
grant all on pt.ids to authenticated;
grant execute on all functions in schema pt to authenticated;
create function pt.id(t text) returns uuid language sql as $$ select id from pt.ids where tag = t $$;
create function pt.mat(code text) returns uuid language sql as $$ select id from public.materials where material_code = code $$;
create function pt.reel(n int) returns uuid language sql as $$
  select r.lot_id from public.grn_reels r where r.grn_id = pt.id('GRN1') order by r.reel_code offset n - 1 limit 1 $$;
create function pt.stock(lot uuid, b text) returns numeric language sql as $$ select app_private.bucket_balance(lot, b) $$;
create function pt.pr(code text) returns uuid language sql as $$ select id from public.processes where process_code = code $$;
create function pt.op(job uuid, seq int) returns uuid language sql as $$ select id from public.job_operations where production_job_id = job and operation_sequence = seq and status <> 'cancelled' $$;
create function pt.mkjob(qty numeric) returns uuid language plpgsql as $$
declare oid uuid; iid uuid; jid uuid;
begin
  perform pt.as_user('00000000-0000-0000-0000-0000000000d2');
  oid := public.save_sales_order(null, jsonb_build_object('customer_id', (select id from public.customers where customer_code = 'P-CUST'),
           'customer_po_number', 'CPO-' || (select count(*) from public.sales_orders), 'delivery_date', (now() + interval '10 days')::date),
           jsonb_build_array(jsonb_build_object('product_id', (select id from public.products where product_code = 'P-BOX'), 'ordered_quantity', qty, 'rate', 10)));
  perform public.set_order_status(oid, 'confirmed');
  select id into iid from public.order_items where sales_order_id = oid;
  perform public.create_production_jobs(iid, jsonb_build_array(jsonb_build_object('planned_quantity', qty)));
  select id into jid from public.production_jobs where order_item_id = iid;
  perform public.save_job_route(jid, jsonb_build_array(jsonb_build_object('process_id', pt.pr('CORR'))));
  perform public.set_job_status(jid, 'ready_for_planning');
  perform public.assign_operation(pt.op(jid, 1), (select id from public.machines where machine_code = 'CORR-01'), (select id from public.operators where employee_id = 'POP1'),
                                  now() + interval '1 hour', now() + interval '9 hours');
  perform public.set_job_status(jid, 'planned');
  perform pt.reset();
  return jid;
end $$;

grant execute on all functions in schema pt to authenticated;

select pt.ok('store keeper adds kraft 180 GSM 20 BF', :SK::uuid, $q$select public.save_material(null, jsonb_build_object('material_code', 'KP-180-20', 'material_name', 'Kraft 180 GSM 20 BF',
  'category', 'kraft_paper', 'gsm', 180, 'bf', 20, 'reorder_level', 1500))$q$);
select pt.ok('ink with shade and brand (category attributes)', :SK::uuid, $q$select public.save_material(null, jsonb_build_object('material_code', 'INK-BLU', 'material_name', 'Flexo ink blue',
  'category_id', (select id from public.material_categories where code = 'printing_ink'), 'attributes', jsonb_build_object('shade', 'Reflex blue', 'brand', 'Siegwerk')))$q$);
select pt.ok('new consumable category without code change (packing tape)', :SK::uuid, $q$select public.save_material_category(null, jsonb_build_object('name', 'Packing tape', 'attribute_keys', jsonb_build_array('Width mm')))$q$);
select pt.check('category attribute keys normalised', (select attribute_keys from public.material_categories where code = 'packing_tape') = array['width_mm']);
select pt.ok('material in the new category', :SK::uuid, $q$select public.save_material(null, jsonb_build_object('material_code', 'TAPE-48', 'material_name', 'BOPP tape 48 mm',
  'category_id', (select id from public.material_categories where code = 'packing_tape'), 'unit_id', (select id from public.units where code = 'NOS'), 'attributes', '{"width_mm": 48}'))$q$);

-- ---------------------------------------------------------------------------
-- 1. Supplier
-- ---------------------------------------------------------------------------
insert into pt.ids values ('S1', null);
select pt.ok('1. purchase staff creates supplier', :PUR::uuid, $q$update pt.ids set id = public.save_supplier(null, jsonb_build_object('supplier_name', 'Shree Paper Mills',
  'contact_person', 'Mahesh', 'mobile', '98290 12345', 'email', 'sales@shreepaper.test', 'gstin', '08aabcs1234a1z5', 'state', 'Rajasthan', 'city', 'Jaipur',
  'payment_terms', '30 days', 'credit_days', 30, 'supplier_category', 'Kraft paper')) where tag = 'S1'$q$);
select pt.check('supplier code auto-generated, GSTIN upper-cased, PAN from GSTIN, mobile digits only',
  (select supplier_code = 'SUP-0001' and gstin = '08AABCS1234A1Z5' and pan = 'AABCS1234A' and mobile = '9829012345' from public.suppliers where id = pt.id('S1')));
select pt.fails('invalid GSTIN rejected', :PUR::uuid, $q$select public.save_supplier(null, jsonb_build_object('supplier_name', 'Bad', 'gstin', '08ABC'))$q$, 'GSTIN');
select pt.fails('same GSTIN twice rejected', :PUR::uuid, $q$select public.save_supplier(null, jsonb_build_object('supplier_name', 'Copy', 'gstin', '08AABCS1234A1Z5'))$q$, 'already exists');
select pt.fails('production user cannot add suppliers', :PROD::uuid, $q$select public.save_supplier(null, jsonb_build_object('supplier_name', 'X'))$q$, 'permission');
select pt.eq('production user cannot see suppliers', pt.val(:PROD::uuid, 'select count(*) from public.v_suppliers'), 0);
insert into pt.ids values ('S2', null);
select pt.ok('second supplier (other state → IGST)', :PUR::uuid, $q$update pt.ids set id = public.save_supplier(null, jsonb_build_object('supplier_name', 'Delhi Inks', 'state', 'Delhi')) where tag = 'S2'$q$);
select pt.check('second supplier code SUP-0002', (select supplier_code from public.suppliers where id = pt.id('S2')) = 'SUP-0002');

-- ---------------------------------------------------------------------------
-- 2. Purchase indent
-- ---------------------------------------------------------------------------
insert into pt.ids values ('IND', null);
select pt.ok('2. production user raises an indent (paper + ink)', :PROD::uuid, $q$update pt.ids set id = public.save_indent(null,
  jsonb_build_object('required_date', current_date + 7, 'priority', 'high', 'reason', 'Stock for five-ply orders'),
  jsonb_build_array(jsonb_build_object('material_id', pt.mat('KP-180-20'), 'quantity', 2000, 'reel_width_mm', 1100, 'preferred_supplier_id', pt.id('S1')),
                    jsonb_build_object('material_id', pt.mat('INK-BLU'), 'quantity', 50))) where tag = 'IND'$q$);
select pt.check('indent number and draft status', (select indent_number like 'IND-%' and status = 'draft' from public.purchase_indents where id = pt.id('IND')));
select pt.ok('indent submitted', :PROD::uuid, format($q$select public.indent_action(%L, 'submit')$q$, pt.id('IND')));
select pt.fails('purchase staff cannot approve indents', :PUR::uuid, format($q$select public.indent_action(%L, 'approve')$q$, pt.id('IND')), 'permission');
select pt.fails('PO cannot use an indent that is not approved', :PUR::uuid, format($q$select public.save_purchase_order(null, jsonb_build_object('supplier_id', %L),
  jsonb_build_array(jsonb_build_object('indent_item_id', (select id from public.purchase_indent_items where indent_id = %L and line_no = 1), 'material_id', %L, 'quantity', 10, 'rate', 1)))$q$,
  pt.id('S1'), pt.id('IND'), pt.mat('KP-180-20')), 'not approved');

-- 3. Approve the indent
select pt.ok('3. owner approves the indent', :OWN::uuid, format($q$select public.indent_action(%L, 'approve', 'OK')$q$, pt.id('IND')));
select pt.check('indent approved', (select status from public.purchase_indents where id = pt.id('IND')) = 'approved');

-- ---------------------------------------------------------------------------
-- 4. Purchase order from the indent
-- ---------------------------------------------------------------------------
select pt.fails('purchase staff cannot place a direct PO (no indent)', :PUR::uuid, format($q$select public.save_purchase_order(null, jsonb_build_object('supplier_id', %L),
  jsonb_build_array(jsonb_build_object('material_id', %L, 'quantity', 10, 'rate', 1)))$q$, pt.id('S1'), pt.mat('KP-180-20')), 'direct');
insert into pt.ids values ('PO', null);
select pt.ok('4. PO from the approved indent (paper 2,000 kg @ ₹40, 12% GST; ink 50 kg @ ₹500, 18%; freight ₹1,000)', :PUR::uuid, format($q$update pt.ids set id = public.save_purchase_order(null,
  jsonb_build_object('supplier_id', %1$L, 'expected_delivery_date', current_date + 5, 'freight_charges', 1000, 'client_request_id', '70000000-0000-0000-0000-000000000001'),
  jsonb_build_array(jsonb_build_object('indent_item_id', (select id from public.purchase_indent_items where indent_id = %2$L and line_no = 1), 'material_id', %3$L, 'quantity', 2000, 'rate', 40, 'gst_pct', 12, 'gsm', 180, 'bf', 20, 'reel_width_mm', 1100),
                    jsonb_build_object('indent_item_id', (select id from public.purchase_indent_items where indent_id = %2$L and line_no = 2), 'material_id', %4$L, 'quantity', 50, 'rate', 500, 'gst_pct', 18))) where tag = 'PO'$q$,
  pt.id('S1'), pt.id('IND'), pt.mat('KP-180-20'), pt.mat('INK-BLU')));
select pt.check('retried PO save returns the same PO', pt.val(:PUR::uuid, format($q$select public.save_purchase_order(null, jsonb_build_object('supplier_id', %L, 'client_request_id', '70000000-0000-0000-0000-000000000001'),
  jsonb_build_array(jsonb_build_object('material_id', %L, 'quantity', 1, 'rate', 1)))$q$, pt.id('S1'), pt.mat('KP-180-20'))) = pt.id('PO')::text and (select count(*) from public.purchase_orders) = 1);
select pt.check('PO totals: taxable 1,05,000, GST 14,100, grand 1,20,100 (CGST+SGST, same state)',
  (select taxable_total = 105000 and gst_total = 14100 and grand_total = 120100 and gst_mode = 'intra' and status = 'draft' from public.purchase_orders where id = pt.id('PO')));
select pt.check('indent converted (all lines ordered)', (select status from public.purchase_indents where id = pt.id('IND')) = 'converted');
select pt.fails('GRN on an unapproved PO is refused', :SK::uuid, format($q$select public.save_grn(null, jsonb_build_object('po_id', %L), '[{"po_item_id": null}]')$q$, pt.id('PO')), 'approved POs');
select pt.ok('PO submitted', :PUR::uuid, format($q$select public.po_action(%L, 'submit')$q$, pt.id('PO')));
select pt.fails('store keeper cannot approve POs', :SK::uuid, format($q$select public.po_action(%L, 'approve')$q$, pt.id('PO')), 'permission');
select pt.ok('owner approves the PO', :OWN::uuid, format($q$select public.po_action(%L, 'approve')$q$, pt.id('PO')));
-- revision of an approved PO
select pt.fails('revising an approved PO needs a reason', :PUR::uuid, format($q$select public.save_purchase_order(%1$L, jsonb_build_object('supplier_id', %2$L, 'freight_charges', 1500),
  (select jsonb_agg(jsonb_build_object('id', id, 'indent_item_id', indent_item_id, 'material_id', material_id, 'quantity', quantity, 'rate', rate, 'gst_pct', gst_pct, 'gsm', gsm, 'bf', bf, 'reel_width_mm', reel_width_mm)) from public.purchase_order_items where po_id = %1$L))$q$,
  pt.id('PO'), pt.id('S1')), 'reason');
select pt.ok('PO revised (freight ₹1,500)', :PUR::uuid, format($q$select public.save_purchase_order(%1$L, jsonb_build_object('supplier_id', %2$L, 'freight_charges', 1500, 'expected_delivery_date', current_date + 5),
  (select jsonb_agg(jsonb_build_object('id', id, 'indent_item_id', indent_item_id, 'material_id', material_id, 'quantity', quantity, 'rate', rate, 'gst_pct', gst_pct, 'gsm', gsm, 'bf', bf, 'reel_width_mm', reel_width_mm)) from public.purchase_order_items where po_id = %1$L),
  'Freight revised by transporter')$q$, pt.id('PO'), pt.id('S1')));
select pt.check('revision kept, PO back to approval, revision no 1',
  (select status = 'pending_approval' and revision_no = 1 and grand_total = 120600 from public.purchase_orders where id = pt.id('PO'))
  and (select (snapshot->>'freight_charges')::numeric = 1000 and jsonb_array_length(snapshot->'items') = 2 from public.purchase_order_revisions where po_id = pt.id('PO') and revision_no = 0));
select pt.ok('owner approves revision 1', :OWN::uuid, format($q$select public.po_action(%L, 'approve')$q$, pt.id('PO')));
select pt.check('PO approved, pending 2,050', pt.val(:PUR::uuid, format($q$select status = 'approved' and pending_qty = 2050 from public.v_purchase_orders where id = %L$q$, pt.id('PO'))) = 'true');

-- ---------------------------------------------------------------------------
-- 5–6. Receive reels: GRN with reel details
-- ---------------------------------------------------------------------------
create function pt.grn_items(paper_reels jsonb, ink numeric) returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('po_item_id', (select id from public.purchase_order_items where po_id = pt.id('PO') and line_no = 1), 'reels', paper_reels,
                       'storage_location_id', (select id from public.rm_storage_locations where location_code = 'PAPER-GODOWN')),
    jsonb_build_object('po_item_id', (select id from public.purchase_order_items where po_id = pt.id('PO') and line_no = 2), 'received_qty', ink, 'batch_number', 'B-77',
                       'storage_location_id', (select id from public.rm_storage_locations where location_code = 'CONSUMABLES'))) $$;
insert into pt.ids values ('GRN1', null);
select pt.fails('purchase staff cannot record GRNs', :PUR::uuid, format($q$select public.save_grn(null, jsonb_build_object('po_id', %L), pt.grn_items('[]', 1))$q$, pt.id('PO')), 'permission');
select pt.fails('paper must be entered reel by reel', :SK::uuid, format($q$select public.save_grn(null, jsonb_build_object('po_id', %L), pt.grn_items('[]', 50))$q$, pt.id('PO')), 'every reel');
select pt.fails('gross must exceed core weight', :SK::uuid, format($q$select public.save_grn(null, jsonb_build_object('po_id', %L), pt.grn_items('[{"gross_weight": 10, "core_weight": 12}]', 50))$q$, pt.id('PO')), 'gross weight');
select pt.ok('5–6. store keeper records GRN: 3 reels (610/10 kg each) + 50 kg ink', :SK::uuid, format($q$update pt.ids set id = public.save_grn(null,
  jsonb_build_object('po_id', %L, 'invoice_number', 'spm/1001', 'invoice_date', current_date, 'vehicle_number', 'rj14 gb 1234', 'client_request_id', '70000000-0000-0000-0000-000000000002'),
  pt.grn_items('[{"supplier_reel_number": "S-1", "paper_layer": "liner", "gross_weight": 610, "core_weight": 10, "reel_width_mm": 1100},
                 {"supplier_reel_number": "S-2", "paper_layer": "liner", "gross_weight": 610, "core_weight": 10, "reel_width_mm": 1100},
                 {"supplier_reel_number": "S-3", "paper_layer": "liner", "gross_weight": 610, "core_weight": 10, "reel_width_mm": 1100}]', 50)) where tag = 'GRN1'$q$, pt.id('PO')));
select pt.check('net weight 600 per reel, line received 1,800 kg; GSM/BF from the PO',
  (select bool_and(net_weight = 600 and gsm = 180 and bf = 20) and count(*) = 3 from public.grn_reels where grn_id = pt.id('GRN1'))
  and (select received_qty from public.grn_items where grn_id = pt.id('GRN1') and line_no = 1) = 1800);
select pt.check('nothing in stock before inspection', (select count(*) from public.material_lots where grn_id = pt.id('GRN1')) = 0);
select pt.fails('same supplier invoice cannot be used twice', :SK::uuid, format($q$select public.save_grn(null, jsonb_build_object('po_id', %L, 'invoice_number', 'SPM/1001'), pt.grn_items('[{"gross_weight": 100}]', 1))$q$, pt.id('PO')), 'already recorded');
select pt.ok('GRN received (reel IDs given)', :SK::uuid, format($q$select public.receive_grn(%L)$q$, pt.id('GRN1')));
select pt.check('every reel has a unique Reel ID', (select count(distinct reel_code) = 3 and bool_and(reel_code like 'AP-%') from public.grn_reels where grn_id = pt.id('GRN1')));
-- over-receipt
insert into pt.ids values ('GRN2', null);
select pt.ok('second GRN: 2 more reels (1,200 kg) on the same PO', :SK::uuid, format($q$update pt.ids set id = public.save_grn(null, jsonb_build_object('po_id', %L, 'invoice_number', 'SPM/1002'),
  jsonb_build_array(jsonb_build_object('po_item_id', (select id from public.purchase_order_items where po_id = %L and line_no = 1),
    'reels', '[{"gross_weight": 610, "core_weight": 10}, {"gross_weight": 610, "core_weight": 10}]'::jsonb))) where tag = 'GRN2'$q$, pt.id('PO'), pt.id('PO')));
select pt.fails('receiving above the PO quantity is blocked', :SK::uuid, format($q$select public.receive_grn(%L)$q$, pt.id('GRN2')), 'exceed the PO quantity');
select pt.fails('store keeper cannot allow the excess', :SK::uuid, format($q$select public.approve_excess_receipt((select id from public.purchase_order_items where po_id = %L and line_no = 1), 1000, 'ok')$q$, pt.id('PO')), 'permission');
select pt.ok('GRN 2 cancelled instead', :SK::uuid, format($q$select public.cancel_grn(%L, 'Supplier sent extra reels by mistake')$q$, pt.id('GRN2')));

-- ---------------------------------------------------------------------------
-- 7. Quality inspection: reels 1–2 accepted, reel 3 rejected; ink 48 accepted, 2 rejected
-- ---------------------------------------------------------------------------
select pt.fails('every reel needs a result', :SK::uuid, format($q$select public.inspect_grn(%L, '{}')$q$, pt.id('GRN1')), 'Give a result');
select pt.fails('rejection needs a reason', :SK::uuid, format($q$select public.inspect_grn(%L, jsonb_build_object('reels', (select jsonb_agg(jsonb_build_object('id', id, 'quality_status', 'rejected')) from public.grn_reels where grn_id = %L)))$q$,
  pt.id('GRN1'), pt.id('GRN1')), 'reason');
select pt.ok('7. inspection recorded', :SK::uuid, format($q$select public.inspect_grn(%1$L, jsonb_build_object('remarks', 'Moisture checked',
  'reels', (select jsonb_agg(jsonb_build_object('id', id, 'quality_status', case when rn = 3 then 'rejected' else 'accepted' end, 'reason', case when rn = 3 then 'Wet edges' end))
              from (select id, row_number() over (order by reel_code) rn from public.grn_reels where grn_id = %1$L) x),
  'items', jsonb_build_array(jsonb_build_object('id', (select id from public.grn_items where grn_id = %1$L and line_no = 2), 'accepted_qty', 48, 'rejected_qty', 2, 'reason', 'Two tins leaking'))))$q$, pt.id('GRN1')));
select pt.check('GRN partially accepted; paper 1,200 accepted / 600 rejected; ink 48 / 2',
  (select status = 'partially_accepted' and stock_updated_at is not null from public.goods_receipts where id = pt.id('GRN1'))
  and (select accepted_qty = 1200 and rejected_qty = 600 from public.grn_items where grn_id = pt.id('GRN1') and line_no = 1)
  and (select accepted_qty = 48 and rejected_qty = 2 from public.grn_items where grn_id = pt.id('GRN1') and line_no = 2));

-- ---------------------------------------------------------------------------
-- 8. Inventory
-- ---------------------------------------------------------------------------
select pt.check('8. only accepted material in stock: 2 reel lots + 1 ink lot; rejected reel has no lot',
  (select count(*) from public.material_lots where grn_id = pt.id('GRN1')) = 3
  and (select lot_id is null from public.grn_reels where grn_id = pt.id('GRN1') order by reel_code offset 2 limit 1));
select pt.check('reel keeps Reel ID, supplier reel no, weights, rate, location, supplier',
  (select l.lot_number = r.reel_code and l.supplier_reel_number = 'S-1' and l.gross_weight = 610 and l.core_weight = 10 and l.received_quantity = 600
          and l.rate = 40 and l.supplier_id = pt.id('S1') and l.reel_size_mm = 1100
          and l.storage_location_id = (select id from public.rm_storage_locations where location_code = 'PAPER-GODOWN')
     from public.material_lots l join public.grn_reels r on r.lot_id = l.id where l.id = pt.reel(1)));
select pt.eq('store keeper sees 1,200 kg kraft available', pt.val(:SK::uuid, $q$select available_stock from public.v_materials where material_code = 'KP-180-20'$q$), 1200);
select pt.check('kraft below reorder level (1,200 < 1,500)', pt.val(:SK::uuid, $q$select below_reorder from public.v_materials where material_code = 'KP-180-20'$q$) = 'true');
select pt.eq('ink stock 48 kg', pt.val(:SK::uuid, $q$select stock_qty from public.v_materials where material_code = 'INK-BLU'$q$), 48);
select pt.check('PO partially received; pending paper 800, ink 2', (select status from public.purchase_orders where id = pt.id('PO')) = 'partially_received'
  and pt.val(:PUR::uuid, format($q$select string_agg(pending_qty::text, ',' order by line_no) from public.v_po_items where po_id = %L$q$, pt.id('PO'))) = '800.000,2.000');
select pt.check('reel statuses: available', pt.val(:SK::uuid, format($q$select string_agg(status, ',') from public.v_material_lots where id in (%L, %L)$q$, pt.reel(1), pt.reel(2))) = 'available,available');
select pt.check('search by GSM / width', pt.val(:SK::uuid, $q$select count(*) from public.v_material_lots where gsm = 180 and reel_size_mm = 1100 and available > 0$q$)::int = 2);
select pt.check('dashboard: paper 1,200 kg, 2 reels, stock value ₹73,200 (1,200×40 + 48×500 + …), 1 pending PO',
  pt.val(:OWN::uuid, $q$select (d->>'paper_kg')::numeric = 1200 and (d->>'available_reels')::int = 2 and (d->>'stock_value')::numeric = 72000
                          and (d->>'pending_pos')::int = 1 and (d->>'low_stock')::int >= 1 from (select public.inventory_dashboard() d) x$q$) = 'true');
select pt.check('supplier outstanding = accepted value with GST (1,200×40×1.12 + 48×500×1.18 = 82,080)',
  pt.val(:PUR::uuid, format($q$select outstanding_amount from public.v_suppliers where id = %L$q$, pt.id('S1')))::numeric = 82080);
select pt.ok('payment ₹30,000 recorded', :PUR::uuid, format($q$select public.record_supplier_payment(jsonb_build_object('supplier_id', %L, 'amount', 30000, 'mode', 'bank_transfer', 'reference', 'UTR123'))$q$, pt.id('S1')));
select pt.eq('outstanding after payment', pt.val(:PUR::uuid, format($q$select outstanding_amount from public.v_suppliers where id = %L$q$, pt.id('S1'))), 52080);

-- ---------------------------------------------------------------------------
-- 9. Production order released → required materials and matching reels
-- ---------------------------------------------------------------------------
insert into pt.ids values ('JOB', pt.mkjob(1000));
select pt.check('9. requirement lists 5 layers; the two 180 GSM liners are offered both reels',
  pt.val(:SK::uuid, format($q$select jsonb_array_length(r->'layers') = 5
     and (select jsonb_array_length(l->'matching') from jsonb_array_elements(r->'layers') l where (l->>'position')::int = 1) = 2
     and (select jsonb_array_length(l->'matching') from jsonb_array_elements(r->'layers') l where (l->>'position')::int = 2) = 0
     and (select (l->>'required_kg')::numeric > 0 from jsonb_array_elements(r->'layers') l where (l->>'position')::int = 1)
   from (select public.job_material_requirement(%L) r) x$q$, pt.id('JOB'))) = 'true');

-- 10. Reserve and issue reels
select pt.fails('production user cannot reserve', :PROD::uuid, format($q$select public.reserve_material(jsonb_build_object('production_job_id', %L, 'items', jsonb_build_array(jsonb_build_object('lot_id', %L))))$q$, pt.id('JOB'), pt.reel(1)), 'permission');
insert into pt.ids values ('RSV', null);
select pt.ok('10. reel 1 reserved for the job (top liner)', :SK::uuid, format($q$update pt.ids set id = ((public.reserve_material(jsonb_build_object('production_job_id', %L,
  'items', jsonb_build_array(jsonb_build_object('lot_id', %L, 'layer_position', 1)))))->0->>'reservation_id')::uuid where tag = 'RSV'$q$, pt.id('JOB'), pt.reel(1)));
select pt.check('reservation does not reduce stock (stock 600, free 0, reserved 600)',
  pt.val(:SK::uuid, format($q$select stock_balance = 600 and available = 0 and reserved_balance = 600 and status = 'reserved' from public.v_material_lots where id = %L$q$, pt.reel(1))) = 'true');
select pt.fails('a reserved reel cannot be issued to another job / without the reservation', :SK::uuid, format($q$select public.issue_material(jsonb_build_object('production_job_id', %L,
  'items', jsonb_build_array(jsonb_build_object('lot_id', %L, 'quantity', 10))))$q$, pt.id('JOB'), pt.reel(1)), 'Only 0');
select pt.fails('reserved reel cannot be put on hold', :SK::uuid, format($q$select public.set_lot_quality(%L, 'on_hold', 'check')$q$, pt.reel(1)), 'reserved');
insert into pt.ids values ('ISS1', null), ('ISS2', null);
select pt.ok('reel 1 issued from the reservation (600 kg)', :SK::uuid, format($q$update pt.ids set id = public.issue_material(jsonb_build_object('production_job_id', %L,
  'job_operation_id', %L, 'received_by_name', 'Ramesh (corrugator)', 'client_request_id', '70000000-0000-0000-0000-000000000003',
  'items', jsonb_build_array(jsonb_build_object('lot_id', %L, 'quantity', 600, 'reservation_id', %L, 'layer_position', 1)))) where tag = 'ISS1'$q$,
  pt.id('JOB'), pt.op(pt.id('JOB'), 1), pt.reel(1), pt.id('RSV')));
select pt.check('retried issue is not doubled', pt.val(:SK::uuid, format($q$select public.issue_material(jsonb_build_object('production_job_id', %L, 'client_request_id', '70000000-0000-0000-0000-000000000003',
  'items', jsonb_build_array(jsonb_build_object('lot_id', %L, 'quantity', 600))))$q$, pt.id('JOB'), pt.reel(1))) = pt.id('ISS1')::text);
select pt.check('reservation closed; reel stock 0, on floor 600', (select status from public.material_reservations where id = pt.id('RSV')) = 'issued'
  and pt.stock(pt.reel(1), 'store') = 0 and pt.stock(pt.reel(1), 'reserved') = 0 and pt.stock(pt.reel(1), 'floor') = 600);
select pt.fails('cannot issue more than the reel holds', :SK::uuid, format($q$select public.issue_material(jsonb_build_object('production_job_id', %L,
  'items', jsonb_build_array(jsonb_build_object('lot_id', %L, 'quantity', 601))))$q$, pt.id('JOB'), pt.reel(2)), 'Only 600');
select pt.ok('partial issue: 200 kg of reel 2 (bottom liner)', :SK::uuid, format($q$update pt.ids set id = public.issue_material(jsonb_build_object('production_job_id', %L,
  'items', jsonb_build_array(jsonb_build_object('lot_id', %L, 'quantity', 200, 'layer_position', 5)))) where tag = 'ISS2'$q$, pt.id('JOB'), pt.reel(2)));
select pt.ok('production confirms receipt of the issue', :PROD::uuid, format($q$select public.confirm_issue_receipt(%L)$q$, pt.id('ISS1')));
select pt.check('issue records number, job, operation, issued by, received by, confirmation',
  (select issue_number like 'ISS-%' and production_job_id = pt.id('JOB') and job_operation_id is not null and issued_by_name = 'Store Keeper'
          and received_by_name = 'Ramesh (corrugator)' and received_confirmed_at is not null from public.material_issues where id = pt.id('ISS1')));
select pt.check('dashboard: issued today 800', pt.val(:OWN::uuid, $q$select (public.inventory_dashboard()->>'issued_today')::numeric$q$)::numeric = 800);

-- ---------------------------------------------------------------------------
-- 11–12. Consumption, wastage and return against the original issue
-- ---------------------------------------------------------------------------
select pt.fails('cannot return + use more than was issued', :PROD::uuid, format($q$select public.record_material_return(jsonb_build_object('issue_id', %L,
  'items', jsonb_build_array(jsonb_build_object('issue_item_id', (select id from public.material_issue_items where issue_id = %L), 'consumed_qty', 590, 'returned_qty', 20))))$q$,
  pt.id('ISS1'), pt.id('ISS1')), 'Only 600');
select pt.fails('a line must belong to the chosen issue', :PROD::uuid, format($q$select public.record_material_return(jsonb_build_object('issue_id', %L,
  'items', jsonb_build_array(jsonb_build_object('issue_item_id', (select id from public.material_issue_items where issue_id = %L), 'returned_qty', 1))))$q$,
  pt.id('ISS1'), pt.id('ISS2')), 'belong');
select pt.ok('11. reel 1: 500 consumed, 15 wastage, 5 damaged, 80 returned', :PROD::uuid, format($q$select public.record_material_return(jsonb_build_object('issue_id', %L,
  'items', jsonb_build_array(jsonb_build_object('issue_item_id', (select id from public.material_issue_items where issue_id = %L), 'consumed_qty', 500, 'wastage_qty', 15,
  'damaged_qty', 5, 'returned_qty', 80, 'reason', 'Edge trim'))))$q$, pt.id('ISS1'), pt.id('ISS1')));
select pt.ok('12. reel 2: 150 consumed, 50 returned', :SK::uuid, format($q$select public.record_material_return(jsonb_build_object('issue_id', %L,
  'items', jsonb_build_array(jsonb_build_object('issue_item_id', (select id from public.material_issue_items where issue_id = %L), 'consumed_qty', 150, 'returned_qty', 50))))$q$,
  pt.id('ISS2'), pt.id('ISS2')));
select pt.fails('nothing more to return on issue 2', :SK::uuid, format($q$select public.record_material_return(jsonb_build_object('issue_id', %L,
  'items', jsonb_build_array(jsonb_build_object('issue_item_id', (select id from public.material_issue_items where issue_id = %L), 'returned_qty', 1))))$q$,
  pt.id('ISS2'), pt.id('ISS2')), 'Only 0');
select pt.check('return references the original issue; totals recorded',
  pt.val(:SK::uuid, $q$select count(*) = 2 and sum(returned_qty) = 130 and sum(consumed_qty) = 650 and sum(wastage_qty) = 15 and sum(damaged_qty) = 5
     and bool_and(issue_number like 'ISS-%') from public.v_material_returns$q$) = 'true');

-- ---------------------------------------------------------------------------
-- 13. Final reel balances
-- ---------------------------------------------------------------------------
select pt.check('13. reel 1: received 600 → stock 80, partially consumed', pt.val(:SK::uuid, format($q$select stock_balance = 80 and remaining = 80 and consumed = 500 and wastage = 20
   and status = 'partially_consumed' from public.v_material_lots where id = %L$q$, pt.reel(1))) = 'true');
select pt.check('reel 2: 600 − 150 consumed = 450 in stock', pt.val(:SK::uuid, format($q$select stock_balance = 450 and floor_balance = 0 from public.v_material_lots where id = %L$q$, pt.reel(2))) = 'true');
select pt.eq('kraft stock 530 kg', pt.val(:SK::uuid, $q$select stock_qty from public.v_materials where material_code = 'KP-180-20'$q$), 530);
select pt.check('material analytics: consumption 650, wastage 20 (Phase 5 functions)',
  pt.val(:OWN::uuid, $q$select sum(consumed) = 650 and sum(wastage) = 20 from public.analytics_material_usage(current_date - 1, current_date + 1)$q$) = 'true');

-- adjustment with approval
insert into pt.ids values ('ADJ', null);
select pt.fails('adjustment needs a reason', :SK::uuid, format($q$select public.request_stock_adjustment(jsonb_build_object('lot_id', %L, 'quantity', -5))$q$, pt.reel(2)), 'reason');
select pt.ok('store keeper requests −5 kg (weighbridge difference)', :SK::uuid, format($q$update pt.ids set id = public.request_stock_adjustment(jsonb_build_object('lot_id', %L,
  'quantity', -5, 'reason', 'Re-weighed on weighbridge')) where tag = 'ADJ'$q$, pt.reel(2)));
select pt.check('pending adjustment does not change stock', pt.stock(pt.reel(2), 'store') = 450);
select pt.fails('store keeper cannot approve adjustments', :SK::uuid, format($q$select public.decide_stock_adjustment(%L, true)$q$, pt.id('ADJ')), 'permission');
select pt.ok('owner approves the adjustment', :OWN::uuid, format($q$select public.decide_stock_adjustment(%L, true, 'OK')$q$, pt.id('ADJ')));
select pt.check('reel 2 stock 445 after adjustment', pt.stock(pt.reel(2), 'store') = 445);
insert into pt.ids values ('ADJ2', null);
select pt.ok('request −1,000 kg', :SK::uuid, format($q$update pt.ids set id = public.request_stock_adjustment(jsonb_build_object('lot_id', %L, 'quantity', -1000, 'reason', 'test negative')) where tag = 'ADJ2'$q$, pt.reel(2)));
select pt.fails('approval refused: stock cannot go negative', :OWN::uuid, format($q$select public.decide_stock_adjustment(%L, true)$q$, pt.id('ADJ2')), 'negative');

-- ---------------------------------------------------------------------------
-- 14. Every movement in the inventory ledger
-- ---------------------------------------------------------------------------
select pt.check('14. reel 1 ledger: receipt → reservation → issue → return/consumption/wastage, in/out and balance after',
  pt.val(:SK::uuid, format($q$select string_agg(transaction_type || ':' || qty_in || '/' || qty_out || '=' || balance_after, ' | ' order by transaction_id)
     from public.v_inventory_ledger where lot_id = %L$q$, pt.reel(1)))
  = 'Purchase receipt:600.000/0.000=600.000 | Reservation:0.000/0.000=600.000 | Material issue:0.000/600.000=0.000 | Consumption:0.000/0.000=0.000 | Wastage:0.000/0.000=0.000 | Material return:80.000/0.000=80.000');
select pt.check('ledger references: GRN, reservation, issue and return numbers',
  pt.val(:SK::uuid, format($q$select bool_and(reference_document ~ '^(GRN|RSV|ISS|MRN)-') from public.v_inventory_ledger where lot_id = %L$q$, pt.reel(1))) = 'true');
select pt.check('balance after = running sum of in − out for every reel',
  pt.val(:OWN::uuid, $q$select bool_and(ok) and count(*) >= 12 from (select balance_after = sum(qty_in - qty_out) over (partition by lot_id order by transaction_id) as ok from public.v_inventory_ledger) x$q$) = 'true');
select pt.check('every material transaction stores the stock after it, and it matches the running stock',
  (select bool_and(stock_after = s) from (select stock_after, sum(quantity) filter (where bucket in ('store', 'reserved')) over (partition by lot_id order by id) as s
                                            from public.material_transactions) x));
select pt.check('ledger has user and type for every movement', pt.val(:OWN::uuid, $q$select bool_and(user_name is not null and transaction_type is not null) from public.v_inventory_ledger$q$) = 'true');
select pt.fails('ledger rows cannot be inserted directly', :OWN::uuid, format($q$insert into public.material_transactions (transaction_number, plant_id, material_id, lot_id, txn_type, bucket, quantity)
  select 'X', plant_id, material_id, id, 'receipt', 'store', 1 from public.material_lots where id = %L$q$, pt.reel(1)), 'permission|denied');
select pt.fails('ledger rows cannot be changed', :OWN::uuid, $q$update public.material_transactions set quantity = 1$q$, 'permission|denied');
select pt.fails('reel weights cannot be changed', :OWN::uuid, format($q$update public.material_lots set received_quantity = 1 where id = %L$q$, pt.reel(1)), 'permission|denied');
select pt.check('audit log records the PO and GRN', (select count(*) > 0 from public.audit_logs where module = 'purchase_orders')
  and (select count(*) > 0 from public.audit_logs where module = 'goods_receipts'));

-- quality hold / rejection of stock
select pt.ok('reel 2 put on hold', :SK::uuid, format($q$select public.set_lot_quality(%L, 'on_hold', 'Moisture check')$q$, pt.reel(2)));
select pt.check('held reel is not available but stays in stock', pt.val(:SK::uuid, format($q$select status = 'on_hold' and available = 0 and stock_balance = 445 from public.v_material_lots where id = %L$q$, pt.reel(2))) = 'true');
select pt.fails('held reel cannot be issued', :SK::uuid, format($q$select public.issue_material(jsonb_build_object('production_job_id', %L, 'items', jsonb_build_array(jsonb_build_object('lot_id', %L, 'quantity', 1))))$q$, pt.id('JOB'), pt.reel(2)), 'on hold');
select pt.fails('store keeper cannot release a hold', :SK::uuid, format($q$select public.set_lot_quality(%L, 'accepted')$q$, pt.reel(2)), 'permission');
select pt.ok('owner releases the hold', :OWN::uuid, format($q$select public.set_lot_quality(%L, 'accepted')$q$, pt.reel(2)));

-- remaining receipt closes the PO; reservation release
insert into pt.ids values ('GRN3', null);
select pt.ok('GRN 3: last 800 kg (one reel 810/10) and 2 kg ink', :SK::uuid, format($q$update pt.ids set id = public.save_grn(null, jsonb_build_object('po_id', %L, 'invoice_number', 'SPM/1003'),
  pt.grn_items('[{"gross_weight": 810, "core_weight": 10}]', 2)) where tag = 'GRN3'$q$, pt.id('PO')));
select pt.ok('GRN 3 received', :SK::uuid, format($q$select public.receive_grn(%L)$q$, pt.id('GRN3')));
select pt.ok('GRN 3 accepted (default: all accepted for consumables)', :SK::uuid, format($q$select public.inspect_grn(%1$L, jsonb_build_object(
  'reels', (select jsonb_agg(jsonb_build_object('id', id, 'quality_status', 'accepted')) from public.grn_reels where grn_id = %1$L)))$q$, pt.id('GRN3')));
select pt.check('PO fully received; pending 0', pt.val(:PUR::uuid, format($q$select status = 'fully_received' and pending_qty = 0 from public.v_purchase_orders where id = %L$q$, pt.id('PO'))) = 'true');
insert into pt.ids values ('RSV2', null);
select pt.ok('reserve 300 kg of the new reel', :SK::uuid, format($q$update pt.ids set id = ((public.reserve_material(jsonb_build_object('production_job_id', %L,
  'items', jsonb_build_array(jsonb_build_object('lot_id', (select lot_id from public.grn_reels where grn_id = %L), 'quantity', 300)))))->0->>'reservation_id')::uuid where tag = 'RSV2'$q$, pt.id('JOB'), pt.id('GRN3')));
select pt.ok('release the reservation', :SK::uuid, format($q$select public.release_reservation(%L, 'Plan changed')$q$, pt.id('RSV2')));
select pt.check('released: 800 free again', pt.stock((select lot_id from public.grn_reels where grn_id = pt.id('GRN3')), 'store') = 800
  and pt.stock((select lot_id from public.grn_reels where grn_id = pt.id('GRN3')), 'reserved') = 0);
select pt.ok('owner closes the PO', :OWN::uuid, format($q$select public.po_action(%L, 'close', 'Complete')$q$, pt.id('PO')));
select pt.ok('indent closed', :PUR::uuid, format($q$select public.indent_action(%L, 'close')$q$, pt.id('IND')));
select pt.check('indent status closed', (select status from public.purchase_indents where id = pt.id('IND')) = 'closed');

-- Phase 5 command still works and creates documents
select pt.ok('Phase 5 quick usage from store (move_material) → issue + consumption documents', :SK::uuid, format($q$select public.move_material('usage', jsonb_build_object('lot_id', %L,
  'quantity', 40, 'wastage_quantity', 2, 'from_store', true, 'production_job_id', %L))$q$, pt.reel(1), pt.id('JOB')));
select pt.check('reel 1 stock 38 after quick usage', pt.stock(pt.reel(1), 'store') = 38 and pt.stock(pt.reel(1), 'floor') = 0);

-- ---------------------------------------------------------------------------
-- Permissions in the database
-- ---------------------------------------------------------------------------
select pt.eq('dispatch manager sees no purchase orders', pt.val(:DM::uuid, 'select count(*) from public.v_purchase_orders'), 0);
select pt.eq('production user sees materials, not POs', pt.val(:PROD::uuid, 'select (select count(*) from public.v_purchase_orders) + (select count(*) from public.purchase_orders)'), 0);
select pt.check('production user sees reels but not rates', pt.val(:PROD::uuid, format($q$select rate is null and stock_balance = 38 from public.v_material_lots where id = %L$q$, pt.reel(1))) = 'true');
select pt.check('purchase staff see POs and rates', pt.val(:PUR::uuid, 'select count(*) from public.v_purchase_orders')::int = 1
  and pt.val(:PUR::uuid, format($q$select rate from public.v_material_lots where id = %L$q$, pt.reel(1)))::numeric = 40);
select pt.fails('purchase staff cannot issue material', :PUR::uuid, format($q$select public.issue_material(jsonb_build_object('production_job_id', %L, 'items', jsonb_build_array(jsonb_build_object('lot_id', %L, 'quantity', 1))))$q$, pt.id('JOB'), pt.reel(1)), 'permission');
select pt.fails('production user cannot adjust stock', :PROD::uuid, format($q$select public.request_stock_adjustment(jsonb_build_object('lot_id', %L, 'quantity', 1, 'reason', 'xyz'))$q$, pt.reel(1)), 'permission');
select pt.fails('anonymous users get nothing', null, $q$set local role anon; select count(*) from public.suppliers$q$, 'permission|denied');

\set QUIET off
select n, case when passed then 'PASS' else 'FAIL' end as result, name, left(coalesce(detail, ''), 110) as detail from pt.results order by n;
select count(*) filter (where passed) as passed, count(*) filter (where not passed) as failed from pt.results;
rollback;
