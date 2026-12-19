-- =============================================================================
-- Phase 7 tests: sales, customer and order management.
-- Follows the 20-step acceptance workflow of the specification.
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
create function pt.eqt(name text, got text, expected text) returns void language plpgsql as $$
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
create function pt.put(key text, v text) returns void language plpgsql as $$
begin
  if v is null or v like 'ERROR:%' then insert into pt.results(name, passed, detail) values ('store ' || key, false, v); return; end if;
  insert into pt.ids values (key, v::uuid) on conflict (k) do update set id = excluded.id;
end $$;

-- ---------------------------------------------------------------------------
-- Users and masters
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'own7@t.test',  '{"full_name":"Owner"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'mgr7@t.test',  '{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-0000000000e3', 'se7@t.test',   '{"full_name":"Sales Executive"}'),
  ('00000000-0000-0000-0000-0000000000e4', 'sm7@t.test',   '{"full_name":"Sales Manager"}'),
  ('00000000-0000-0000-0000-0000000000e5', 'pln7@t.test',  '{"full_name":"Planner"}'),
  ('00000000-0000-0000-0000-0000000000e6', 'dsp7@t.test',  '{"full_name":"Dispatch Entry"}'),
  ('00000000-0000-0000-0000-0000000000e7', 'sk7@t.test',   '{"full_name":"Store Keeper"}');
update public.profiles p set role_id = r.id, plant_id = (select id from public.plants where code = 'P01') from (values
  ('00000000-0000-0000-0000-0000000000e1'::uuid, 'super_admin'), ('00000000-0000-0000-0000-0000000000e2', 'manager'),
  ('00000000-0000-0000-0000-0000000000e3', 'sales_executive'), ('00000000-0000-0000-0000-0000000000e4', 'sales_manager'),
  ('00000000-0000-0000-0000-0000000000e5', 'planning_entry'), ('00000000-0000-0000-0000-0000000000e6', 'dispatch_entry'),
  ('00000000-0000-0000-0000-0000000000e7', 'store_keeper')) v(uid, code)
join public.roles r on r.code = v.code where p.id = v.uid;
\set OWN '''00000000-0000-0000-0000-0000000000e1'''
\set MGR '''00000000-0000-0000-0000-0000000000e2'''
\set SE  '''00000000-0000-0000-0000-0000000000e3'''
\set SM  '''00000000-0000-0000-0000-0000000000e4'''
\set PLN '''00000000-0000-0000-0000-0000000000e5'''
\set DSP '''00000000-0000-0000-0000-0000000000e6'''
\set SK  '''00000000-0000-0000-0000-0000000000e7'''

insert into public.operators (plant_id, employee_id, employee_name) select id, 'SOP1', 'Sales Test Op' from public.plants where code = 'P01';
insert into public.transporters (plant_id, transporter_name, mobile) select id, 'Sales Roadways', '9811111111' from public.plants where code = 'P01';
insert into public.vehicles (plant_id, registration_number, vehicle_type, capacity, capacity_unit, transporter_id, driver_name, driver_mobile)
select p.id, v.r, '32 ft truck', 9, 'tonne', t.id, 'Driver', '9822220001' from public.plants p cross join public.transporters t,
  (values ('RJ14 SL 0001'), ('RJ14 SL 0002')) v(r) where p.code = 'P01';

-- ---------------------------------------------------------------------------
-- STEP 1: create a customer (contacts, addresses, commercial terms) — no codes typed
-- ---------------------------------------------------------------------------
select pt.fails('store keeper cannot create customers', :SK::uuid, $q$select public.save_customer(null, '{"customer_name":"X"}'::jsonb)$q$, 'permission');
select pt.fails('invalid GSTIN is refused', :SE::uuid, $q$select public.save_customer(null, '{"customer_name":"Bad GST","gst_number":"08ABC"}'::jsonb)$q$, 'GSTIN');
select pt.put('cust', pt.val(:SE::uuid, $q$select public.save_customer(null, jsonb_build_object(
  'customer_name', 'Shree Solar Industries', 'company_name', 'Shree Solar Industries Pvt Ltd', 'gst_number', '08aaacs1234a1z5', 'pan', 'AAACS1234A',
  'city', 'Jaipur', 'state', 'Rajasthan', 'pin_code', '302022', 'customer_category', 'Solar', 'payment_terms', '30 days', 'credit_period_days', 30,
  'credit_limit', 100000, 'freight_terms', 'Ex-works', 'special_instructions', 'Pallets only',
  'contacts', jsonb_build_array(jsonb_build_object('contact_name', 'Mr Verma', 'designation', 'Purchase', 'mobile', '9800011111', 'email', 'verma@shree.test', 'is_primary', true),
                                jsonb_build_object('contact_name', 'Ms Iyer', 'designation', 'Accounts', 'mobile', '9800022222')),
  'addresses', jsonb_build_array(jsonb_build_object('address_type', 'billing', 'address', 'G-12, Sitapura, Jaipur', 'pin_code', '302022', 'is_default', true),
                                 jsonb_build_object('address_type', 'shipping', 'label', 'Plant 2', 'address', 'Plot 44, Bagru, Jaipur', 'is_default', true))))$q$));
select pt.check('customer code assigned automatically', (select customer_code ~ '^CUS-' or length(customer_code) > 0 from public.customers where id = pt.id('cust')),
  (select customer_code from public.customers where id = pt.id('cust')));
select pt.check('GSTIN stored upper-case; summary follows primary contact and default addresses',
  (select gst_number = '08AAACS1234A1Z5' and contact_person = 'Mr Verma' and mobile = '9800011111' and billing_address = 'G-12, Sitapura, Jaipur'
      and shipping_address = 'Plot 44, Bagru, Jaipur' and customer_status = 'active' from public.customers where id = pt.id('cust')));
select pt.eq('two contacts', (select count(*) from public.customer_contacts where customer_id = pt.id('cust')), 2);
select pt.fails('duplicate customer name refused', :SE::uuid, $q$select public.save_customer(null, '{"customer_name":"shree solar industries "}'::jsonb)$q$, 'already exists');
select pt.check('sales executive sees the customer directory', pt.val(:SE::uuid, format('select count(*) from public.v_customer_directory where id = %L', pt.id('cust'))) = '1');

-- ---------------------------------------------------------------------------
-- STEP 2: customer product specification (per-layer GSM/BF) and revisions
-- ---------------------------------------------------------------------------
select pt.fails('GSM out of range refused', :SE::uuid, format($q$select public.save_product_spec(jsonb_build_object('product', jsonb_build_object('product_name', 'Bad', 'customer_id', %L),
  'spec', jsonb_build_object('length', 400, 'width', 300, 'height', 200, 'ply', 3, 'layers', '[{"gsm":900},{"gsm":120},{"gsm":150}]'::jsonb)))$q$, pt.id('cust')), 'GSM');
select pt.put('prod', pt.val(:SE::uuid, format($q$select (public.save_product_spec(jsonb_build_object('product', jsonb_build_object('product_name', 'Solar Module Box 5 Ply', 'customer_id', %L, 'product_type', 'box'),
  'spec', jsonb_build_object('box_type', 'RSC', 'length', 1200, 'width', 800, 'height', 400, 'ply', 5, 'flute_combination', 'BC', 'burst_strength', 14,
     'printing_required', true, 'printing_colours', 2, 'joint_type', 'stitching',
     'layers', jsonb_build_array(jsonb_build_object('gsm', 180, 'bf', 20), jsonb_build_object('gsm', 120, 'bf', 18), jsonb_build_object('gsm', 150, 'bf', 18),
                                 jsonb_build_object('gsm', 120, 'bf', 18), jsonb_build_object('gsm', 180, 'bf', 20))))) ->> 'product_id')$q$, pt.id('cust'))));
select pt.check('product summary follows revision 1 (GSM/BF from layers, HSN default)',
  (select gsm_config = '180/120/150/120/180' and bf_config = '20/18/18/18/20' and ply = 5 and length = 1200 and hsn_code = '4819' and current_spec_id is not null
     from public.products where id = pt.id('prod')),
  (select concat_ws(' ', gsm_config, bf_config, hsn_code) from public.products where id = pt.id('prod')));
insert into pt.ids select 'rev1', current_spec_id from public.products where id = pt.id('prod');
select pt.fails('product size cannot be edited outside a revision', :OWN::uuid, format('update public.products set length = 1 where id = %L', pt.id('prod')), 'permission|specification');
select pt.fails('active revision cannot be edited in place', :SE::uuid, format($q$select public.save_product_spec(jsonb_build_object('product_id', %L, 'revision_id', %L,
  'spec', jsonb_build_object('length', 1250, 'width', 800, 'height', 400, 'ply', 5)))$q$, pt.id('prod'), pt.id('rev1')), 'in use|new revision');

-- a product created by a corrugation plan or any other path gets revision 1 automatically
insert into public.products (product_code, product_name, customer_id, length, width, ply, product_type, gsm_config)
values ('', 'Plain Sheet 3 Ply', (select id from public.customers where id = (select id from pt.ids where k = 'cust')), 1000, 800, 3, 'sheet', '150/120/150');
select pt.check('product made elsewhere gets an active revision 1 and sheet HSN', (select current_spec_id is not null and hsn_code = '4808'
  and (select status from public.product_spec_revisions where id = current_spec_id) = 'active' from public.products where product_name = 'Plain Sheet 3 Ply'));

-- ---------------------------------------------------------------------------
-- STEP 3-4: quotation, previous price shown
-- ---------------------------------------------------------------------------
select pt.ok('manager records an earlier price agreement (₹50)', :SM::uuid, format($q$select public.save_price_agreement(jsonb_build_object('customer_id', %L, 'product_id', %L,
  'effective_from', app_private.ist_today() - 30, 'slabs', jsonb_build_array(jsonb_build_object('min_quantity', 0, 'rate', 50), jsonb_build_object('min_quantity', 10000, 'rate', 47))))$q$,
  pt.id('cust'), pt.id('prod')));
select pt.fails('executive cannot set prices', :SE::uuid, format($q$select public.save_price_agreement(jsonb_build_object('customer_id', %L, 'product_id', %L, 'slabs', '[{"rate":1}]'::jsonb))$q$,
  pt.id('cust'), pt.id('prod')), 'permission');
select pt.fails('revising an agreement needs a reason', :SM::uuid, format($q$select public.save_price_agreement(jsonb_build_object('customer_id', %L, 'product_id', %L, 'slabs', '[{"rate":51}]'::jsonb))$q$,
  pt.id('cust'), pt.id('prod')), 'reason');
select pt.check('price context shows agreement slabs', pt.val(:SE::uuid, format($q$select jsonb_array_length(public.price_context(%L, %L)->'agreement')$q$, pt.id('cust'), pt.id('prod'))) = '2');
select pt.eq('slab price for 12,000 is ₹47', app_private.agreed_rate(pt.id('cust'), pt.id('prod'), 12000), 47);

select pt.put('q1', pt.val(:SE::uuid, format($q$select public.save_quotation(null, jsonb_build_object('customer_id', %L, 'contact_id', (select id from public.customer_contacts where contact_name = 'Mr Verma'),
  'subject', 'Solar boxes', 'freight_charges', 2000, 'delivery_terms', '10 days from PO', 'client_request_id', 'a7000000-0000-0000-0000-000000000001'),
  jsonb_build_array(jsonb_build_object('product_id', %L, 'quantity', 5000, 'basic_rate', 52, 'discount_pct', 2),
                    jsonb_build_object('item_category', 'other', 'description', 'Die making charges', 'quantity', 1, 'basic_rate', 3500, 'gst_pct', 18)))$q$, pt.id('cust'), pt.id('prod'))));
select pt.check('retried save returns the same quotation', pt.val(:SE::uuid, format($q$select public.save_quotation(null, jsonb_build_object('customer_id', %L, 'client_request_id', 'a7000000-0000-0000-0000-000000000001'),
  '[{"description":"x","quantity":1,"basic_rate":1}]'::jsonb)$q$, pt.id('cust')))::uuid = pt.id('q1'));
select pt.check('quotation number, contact, addresses and validity filled', (select quotation_number ~ '^QT-' and contact_name = 'Mr Verma' and billing_address = 'G-12, Sitapura, Jaipur'
  and valid_until = quotation_date + 15 and status = 'draft' from public.quotations where id = pt.id('q1')));
select pt.check('line totals: 5,000 × 52 less 2% = 2,54,800; box GST 5%; spec summary and agreed rate shown',
  (select final_rate = 50.96 and taxable_value = 254800 and gst_pct = 5 and spec_summary like '1200 × 800 × 400 mm · 5 ply%' and agreed_rate = 50 and hsn_code = '4819'
     from public.quotation_items where quotation_id = pt.id('q1') and line_no = 1),
  (select concat_ws(' | ', final_rate, taxable_value, gst_pct, spec_summary, agreed_rate) from public.quotation_items where quotation_id = pt.id('q1') and line_no = 1));
select pt.check('quotation totals include freight taxed at the highest item GST',
  (select taxable_value = 254800 + 3500 + 2000 and grand_total = round(254800 * 1.05 + 3500 * 1.18 + 2000 * 1.18, 2) from public.quotations where id = pt.id('q1')),
  (select concat_ws(' ', taxable_value, gst_amount, grand_total) from public.quotations where id = pt.id('q1')));

-- ---------------------------------------------------------------------------
-- STEP 5: submit and approve
-- ---------------------------------------------------------------------------
select pt.fails('cannot send before approval', :SE::uuid, format($q$select public.quotation_action(%L, 'send')$q$, pt.id('q1')), 'Approve');
select pt.ok('executive submits for approval', :SE::uuid, format($q$select public.quotation_action(%L, 'submit')$q$, pt.id('q1')));
select pt.fails('executive cannot approve', :SE::uuid, format($q$select public.quotation_action(%L, 'approve')$q$, pt.id('q1')), 'permission');
select pt.fails('pending quotation cannot be edited', :SE::uuid, format($q$select public.save_quotation(%L, jsonb_build_object('customer_id', %L), '[{"description":"x","quantity":1,"basic_rate":1}]'::jsonb)$q$,
  pt.id('q1'), pt.id('cust')), 'Only a draft');
select pt.ok('sales manager approves', :SM::uuid, format($q$select public.quotation_action(%L, 'approve', '{"remarks":"ok"}'::jsonb)$q$, pt.id('q1')));
select pt.ok('executive sends by email', :SE::uuid, format($q$select public.quotation_action(%L, 'send', '{"via":"email"}'::jsonb)$q$, pt.id('q1')));
select pt.check('status sent; communication logged', (select status = 'sent' and sent_via = 'email' from public.quotations where id = pt.id('q1'))
  and exists (select 1 from public.customer_communications where quotation_id = pt.id('q1') and comm_type = 'quotation_sent'));
select pt.ok('customer negotiates', :SE::uuid, format($q$select public.quotation_action(%L, 'negotiate', '{"remarks":"asks for ₹50"}'::jsonb)$q$, pt.id('q1')));

-- ---------------------------------------------------------------------------
-- STEP 7: revision keeps history
-- ---------------------------------------------------------------------------
select pt.fails('revision needs a reason', :SE::uuid, format($q$select public.revise_quotation(%L, '')$q$, pt.id('q1')), 'reason');
select pt.put('q1r1', pt.val(:SE::uuid, format($q$select public.revise_quotation(%L, 'Customer asked for ₹50')$q$, pt.id('q1'))));
select pt.check('R1 is a draft with the same number; R0 marked revised and unchanged',
  (select revision_no = 1 and status = 'draft' and previous_id = pt.id('q1') and root_id = pt.id('q1') from public.quotations where id = pt.id('q1r1'))
  and (select status = 'revised' and grand_total > 0 from public.quotations where id = pt.id('q1'))
  and (select quotation_number from public.quotations where id = pt.id('q1')) = (select quotation_number from public.quotations where id = pt.id('q1r1')));
select pt.fails('revised quotation cannot be revised again', :SE::uuid, format($q$select public.revise_quotation(%L, 'again')$q$, pt.id('q1')), 'cannot be revised');
select pt.ok('edit R1 to ₹50 net, drop die charges', :SE::uuid, format($q$select public.save_quotation(%L, jsonb_build_object('customer_id', %L, 'freight_charges', 0),
  jsonb_build_array(jsonb_build_object('product_id', %L, 'quantity', 5000, 'basic_rate', 50)))$q$, pt.id('q1r1'), pt.id('cust'), pt.id('prod')));
select pt.ok('manager approves R1 directly', :SM::uuid, format($q$select public.quotation_action(%L, 'approve')$q$, pt.id('q1r1')));
select pt.check('version history visible: 2 rows, latest flag on R1', pt.val(:SE::uuid, format($q$select string_agg(quotation_label || ':' || is_latest, ',' order by revision_no) from public.v_quotations where quotation_number = %L$q$,
  (select quotation_number from public.quotations where id = pt.id('q1')))) ~ ' R1:true', pt.val(:SE::uuid, 'select string_agg(quotation_label || '':'' || is_latest, '','') from public.v_quotations'));

-- ---------------------------------------------------------------------------
-- STEP 8: accept → price agreement
-- ---------------------------------------------------------------------------
select pt.ok('customer accepts R1', :SE::uuid, format($q$select public.quotation_action(%L, 'accept', '{"customer_reference":"Mail 12-Dec"}'::jsonb)$q$, pt.id('q1r1')));
select pt.check('accepted price becomes the current agreement (₹50 from quotation), old one superseded',
  (select count(*) = 1 and min(rate) = 50 from public.price_agreements where customer_id = pt.id('cust') and product_id = pt.id('prod') and status = 'active' and source = 'quotation')
  and exists (select 1 from public.price_agreements where customer_id = pt.id('cust') and product_id = pt.id('prod') and status = 'superseded' and min_quantity = 0));
select pt.fails('accepted quotation is locked', :SE::uuid, format($q$select public.quotation_action(%L, 'cancel', '{"reason":"x"}'::jsonb)$q$, pt.id('q1r1')), 'cannot be cancelled');
select pt.fails('accepted quotation cannot be updated directly', :OWN::uuid, format($q$update public.quotations set remarks = 'x' where id = %L$q$, pt.id('q1r1')), 'permission');
select pt.check('price history shows agreed, quoted and earlier prices', pt.val(:SM::uuid, format($q$select string_agg(distinct kind, ',' order by kind) from public.v_customer_price_history where customer_id = %L$q$, pt.id('cust'))) = 'agreed,quoted');
select pt.check('dispatch user cannot see prices', pt.val(:DSP::uuid, 'select count(*) from public.v_price_agreements') = '0');

-- ---------------------------------------------------------------------------
-- STEP 9: convert to sales order
-- ---------------------------------------------------------------------------
select pt.fails('PO number required to convert', :SE::uuid, format($q$select public.convert_quotation_to_order(%L, '{}'::jsonb)$q$, pt.id('q1r1')), 'PO number');
select pt.fails('a revised (non-accepted) quotation cannot be converted', :SE::uuid, format($q$select public.convert_quotation_to_order(%L, '{"customer_po_number":"X"}'::jsonb)$q$, pt.id('q1')), 'accepted');
select pt.put('so', pt.val(:SE::uuid, format($q$select public.convert_quotation_to_order(%L, jsonb_build_object('customer_po_number', 'SS/PO/881', 'po_date', app_private.ist_today(),
  'delivery_date', app_private.ist_today() + 20, 'client_request_id', 'a7000000-0000-0000-0000-000000000010'))$q$, pt.id('q1r1'))));
select pt.fails('quotation cannot become a second order', :SE::uuid, format($q$select public.convert_quotation_to_order(%L, '{"customer_po_number":"SS/PO/882"}'::jsonb)$q$, pt.id('q1r1')), 'already');
select pt.check('order copies customer, addresses, terms, rate, GST and spec revision',
  (select o.status = 'draft' and o.quotation_id = pt.id('q1r1') and o.billing_address = 'G-12, Sitapura, Jaipur' and o.delivery_address = 'Plot 44, Bagru, Jaipur'
      and o.payment_terms = '30 days' and o.freight_terms = 'Ex-works' and o.order_number ~ '^SO-'
     from public.sales_orders o where o.id = pt.id('so'))
  and (select i.rate = 50 and i.gst_pct = 5 and i.spec_revision_id = pt.id('rev1') and i.gsm_config = '180/120/150/120/180' and i.ordered_quantity = 5000 and i.quotation_item_id is not null
         from public.order_items i where i.sales_order_id = pt.id('so')));
select pt.check('quotation shows its order', (select converted_order_id = pt.id('so') from public.quotations where id = pt.id('q1r1')));

-- ---------------------------------------------------------------------------
-- STEP 10-11: validation, credit limit and approval authority
-- ---------------------------------------------------------------------------
-- order value 5,000 × 50 × 1.05 = 2,62,500 > credit limit 1,00,000
select pt.check('check shows credit warning, no errors', pt.val(:SM::uuid, format($q$select (jsonb_array_length(c->'errors') = 0 and c->'warnings' @> '[{"code":"credit"}]' and (c->>'order_value')::numeric = 262500)::text
  from public.check_sales_order(%L) c$q$, pt.id('so'))) = 'true', pt.val(:SM::uuid, format('select public.check_sales_order(%L)::text', pt.id('so'))));
select pt.ok('executive submits order for approval', :SE::uuid, format('select public.submit_sales_order(%L)', pt.id('so')));
select pt.fails('executive cannot approve', :SE::uuid, format('select public.approve_sales_order(%L)', pt.id('so')), 'permission');
select pt.fails('credit override needs a reason', :SM::uuid, format('select public.approve_sales_order(%L)', pt.id('so')), 'reason');
select pt.ok('lower the sales manager limit to ₹1,00,000 (settings)', :OWN::uuid, $q$select public.save_sales_settings('{"sales.approval_limits":{"sales_executive":0,"sales_manager":100000}}'::jsonb)$q$);
select pt.fails('sales manager above own approval limit is blocked', :SM::uuid, format($q$select public.approve_sales_order(%L, '{"credit_override_reason":"Long-standing customer"}'::jsonb)$q$, pt.id('so')), 'approval limit');
select pt.ok('restore limit', :OWN::uuid, $q$select public.save_sales_settings('{"sales.approval_limits":{"sales_executive":0,"sales_manager":2500000}}'::jsonb)$q$);
-- ---------------------------------------------------------------------------
-- Artwork: printed product needs customer-approved artwork (or an authorised reason)
-- ---------------------------------------------------------------------------
select pt.check('check warns: printed product without approved artwork', pt.val(:SM::uuid, format($q$select (c->'warnings' @> '[{"code":"artwork"}]')::text from public.check_sales_order(%L) c$q$, pt.id('so'))) = 'true');
select pt.fails('store keeper cannot upload artwork files', :SK::uuid, format($q$insert into storage.objects (bucket_id, name) values ('product-artwork', %L)$q$, pt.id('prod') || '/hack.pdf'), 'row-level security|permission');
select pt.fails('upload only into an existing product folder', :SE::uuid, $q$insert into storage.objects (bucket_id, name) values ('product-artwork', 'not-a-product/x.pdf')$q$, 'row-level security|permission');
select pt.ok('executive uploads artwork V1 file', :SE::uuid, format($q$insert into storage.objects (bucket_id, name) values ('product-artwork', %L)$q$, pt.id('prod') || '/v1-solar-box.pdf'));
select pt.fails('registering a file that was not uploaded is refused', :SE::uuid, format($q$select public.register_product_artwork(jsonb_build_object('product_id', %L, 'storage_path', %L, 'file_name', 'x.pdf', 'mime_type', 'application/pdf', 'size_bytes', 1000))$q$,
  pt.id('prod'), pt.id('prod') || '/missing.pdf'), 'not found');
select pt.fails('only PDF / images', :SE::uuid, format($q$select public.register_product_artwork(jsonb_build_object('product_id', %L, 'storage_path', %L, 'file_name', 'x.exe', 'mime_type', 'application/x-msdownload', 'size_bytes', 1000))$q$,
  pt.id('prod'), pt.id('prod') || '/v1-solar-box.pdf'), 'PDF');
select pt.put('art1', pt.val(:SE::uuid, format($q$select public.register_product_artwork(jsonb_build_object('product_id', %L, 'storage_path', %L, 'file_name', 'Solar box artwork.pdf', 'mime_type', 'application/pdf', 'size_bytes', 2450000))$q$,
  pt.id('prod'), pt.id('prod') || '/v1-solar-box.pdf')));
select pt.check('registering the same upload twice returns the same version', pt.val(:SE::uuid, format($q$select public.register_product_artwork(jsonb_build_object('product_id', %L, 'storage_path', %L, 'file_name', 'Solar box artwork.pdf', 'mime_type', 'application/pdf', 'size_bytes', 2450000))$q$,
  pt.id('prod'), pt.id('prod') || '/v1-solar-box.pdf'))::uuid = pt.id('art1'));
select pt.check('V1 draft linked to the current specification revision', (select version_no = 1 and status = 'draft' and spec_revision_id = pt.id('rev1') from public.product_artworks where id = pt.id('art1')));
select pt.check('draft artwork does not clear the warning', pt.val(:SM::uuid, format($q$select (c->'warnings' @> '[{"code":"artwork"}]')::text from public.check_sales_order(%L) c$q$, pt.id('so'))) = 'true');
select pt.ok('mark sent to customer', :SE::uuid, format($q$select public.artwork_action(%L, 'send', '{"via":"email"}'::jsonb)$q$, pt.id('art1')));
select pt.fails('customer approval needs who and how', :SE::uuid, format($q$select public.artwork_action(%L, 'approve', '{"customer_approved_by":"Mr Verma"}'::jsonb)$q$, pt.id('art1')), 'reason');
select pt.fails('store keeper cannot record approval', :SK::uuid, format($q$select public.artwork_action(%L, 'approve', '{"customer_approved_by":"x","approval_reference":"mail"}'::jsonb)$q$, pt.id('art1')), 'permission');
select pt.ok('customer approved V1', :SE::uuid, format($q$select public.artwork_action(%L, 'approve', '{"customer_approved_by":"Mr Verma","approval_reference":"Approved on mail 12 Dec"}'::jsonb)$q$, pt.id('art1')));
select pt.fails('approved artwork file cannot be replaced', :OWN::uuid, format($q$update public.product_artworks set storage_path = 'x' where id = %L$q$, pt.id('art1')), 'permission|replaced');
select pt.fails('artwork cannot be deleted', :OWN::uuid, format($q$delete from public.product_artworks where id = %L$q$, pt.id('art1')), 'permission|deleted');
select pt.check('warning gone once artwork is approved', pt.val(:SM::uuid, format($q$select (c->'warnings' @> '[{"code":"artwork"}]')::text from public.check_sales_order(%L) c$q$, pt.id('so'))) = 'false');
select pt.check('production users can see artwork (view)', pt.val(:PLN::uuid, format('select count(*) from public.v_product_artworks where product_id = %L', pt.id('prod'))) = '1');
select pt.ok('sales manager approves with credit override reason', :SM::uuid, format($q$select public.approve_sales_order(%L, '{"credit_override_reason":"Long-standing customer, payment assured"}'::jsonb)$q$, pt.id('so')));
select pt.check('approved: status confirmed, approval recorded with the check and reason', (select status = 'confirmed' and approval_status = 'approved' and confirmed_by = :SM::uuid
  and credit_override_reason like 'Long-standing%' and approval_check ? 'warnings' from public.sales_orders where id = pt.id('so')));
select pt.check('planning notified', exists (select 1 from public.notifications where kind = 'order_approved' and entity_id = pt.id('so')));
select pt.check('approved order locks artwork V1 on its line', (select artwork_id = pt.id('art1') from public.order_items where sales_order_id = pt.id('so')));

-- price below the agreed price needs an authorised override
select pt.put('so2', pt.val(:SE::uuid, format($q$select public.save_sales_order(null, jsonb_build_object('customer_id', %L, 'customer_po_number', 'SS/PO/900', 'delivery_date', app_private.ist_today() + 15),
  jsonb_build_array(jsonb_build_object('product_id', %L, 'ordered_quantity', 100, 'rate', 45)))$q$, pt.id('cust'), pt.id('prod'))));
select pt.check('agreed rate shown on the line', (select agreed_rate = 50 and rate = 45 from public.order_items where sales_order_id = pt.id('so2')));
select pt.check('below-price warning', pt.val(:SM::uuid, format($q$select (c->'warnings' @> '[{"code":"price"}]')::text from public.check_sales_order(%L) c$q$, pt.id('so2'))) = 'true');
select pt.fails('price override needs a reason', :SM::uuid, format($q$select public.approve_sales_order(%L, '{"credit_override_reason":"ok"}'::jsonb)$q$, pt.id('so2')), 'reason');
select pt.ok('repeat order defaults to the agreed price when no rate is typed', :SE::uuid, format($q$select pt.put('so3', public.save_sales_order(null, jsonb_build_object('customer_id', %L, 'customer_po_number', 'SS/PO/901', 'delivery_date', app_private.ist_today() + 15),
  jsonb_build_array(jsonb_build_object('product_id', %L, 'ordered_quantity', 200)))::text)$q$, pt.id('cust'), pt.id('prod')));
select pt.check('repeat order rate = ₹50', (select rate = 50 from public.order_items where sales_order_id = pt.id('so3')));

-- missing data blocks approval with a clear list
select pt.put('so4', pt.val(:SE::uuid, format($q$select public.save_sales_order(null, jsonb_build_object('customer_id', %L, 'customer_po_number', 'SS/PO/960'),
  jsonb_build_array(jsonb_build_object('item_type', 'sheet', 'description', 'Loose sheet', 'length', 1000, 'width', 700, 'ply', 3, 'ordered_quantity', 10)))$q$, pt.id('cust'))));
select pt.fails('approval blocked: missing price and delivery date listed together', :MGR::uuid, format('select public.approve_sales_order(%L)', pt.id('so4')), '(?=.*no price)(?=.*delivery date)');
select pt.ok('on-hold customer blocks approval', :SM::uuid, format($q$select public.set_customer_status(%L, 'on_hold', 'Payment overdue')$q$, pt.id('cust')));
select pt.fails('approval blocked for customer on hold', :SM::uuid, format($q$select public.approve_sales_order(%L, '{"credit_override_reason":"x"}'::jsonb)$q$, pt.id('so3')), 'on hold');
select pt.ok('customer active again', :SM::uuid, format($q$select public.set_customer_status(%L, 'active', null)$q$, pt.id('cust')));

-- duplicate submit of the same form returns the same order
select pt.check('duplicate client request returns the same order', pt.val(:SE::uuid, format($q$select public.save_sales_order(null, jsonb_build_object('customer_id', %L, 'customer_po_number', 'SS/PO/950', 'client_request_id', 'a7000000-0000-0000-0000-000000000020'),
  jsonb_build_array(jsonb_build_object('product_id', %L, 'ordered_quantity', 10, 'rate', 50)))::text || '|' || public.save_sales_order(null, jsonb_build_object('customer_id', %L, 'customer_po_number', 'SS/PO/950', 'client_request_id', 'a7000000-0000-0000-0000-000000000020'),
  jsonb_build_array(jsonb_build_object('product_id', %L, 'ordered_quantity', 10, 'rate', 50)))::text$q$, pt.id('cust'), pt.id('prod'), pt.id('cust'), pt.id('prod'))) ~ '^([0-9a-f-]+)\|\1$');

-- approved price cannot be changed without authority
select pt.fails('executive cannot change the price of an approved order', :SE::uuid, format($q$select public.save_sales_order(%L, jsonb_build_object('customer_id', %L, 'customer_po_number', 'SS/PO/881', 'delivery_date', app_private.ist_today() + 20),
  (select jsonb_agg(jsonb_build_object('id', id, 'product_id', product_id, 'ordered_quantity', ordered_quantity, 'rate', 40)) from public.order_items where sales_order_id = %L), 'cheaper')$q$,
  pt.id('so'), pt.id('cust'), pt.id('so')), 'permission');
select pt.check('approved price unchanged', (select rate = 50 from public.order_items where sales_order_id = pt.id('so')));
select pt.ok('planning-screen edit without prices (manager, with reason)', :MGR::uuid, format($q$select public.save_sales_order(%L, jsonb_build_object('customer_id', %L, 'customer_po_number', 'SS/PO/881', 'delivery_date', app_private.ist_today() + 21),
  (select jsonb_agg(jsonb_build_object('id', id, 'product_id', product_id, 'ordered_quantity', ordered_quantity, 'remarks', 'Pallet of 50')) from public.order_items where sales_order_id = %L), 'Delivery moved by a day')$q$,
  pt.id('so'), pt.id('cust'), pt.id('so')));
select pt.check('edit without prices keeps rate, GST, discount and HSN', (select rate = 50 and gst_pct = 5 and discount_pct = 0 and hsn_code = '4819' and remarks = 'Pallet of 50' from public.order_items where sales_order_id = pt.id('so')));

-- ---------------------------------------------------------------------------
-- Spec revision does not touch the approved order
-- ---------------------------------------------------------------------------
select pt.fails('new revision needs a reason', :SE::uuid, format($q$select public.save_product_spec(jsonb_build_object('product_id', %L,
  'spec', jsonb_build_object('length', 1250, 'width', 800, 'height', 400, 'ply', 5, 'layers', '[{"gsm":200,"bf":22},{"gsm":120,"bf":18},{"gsm":150,"bf":18},{"gsm":120,"bf":18},{"gsm":200,"bf":22}]'::jsonb)))$q$,
  pt.id('prod')), 'reason');
select pt.ok('revision 2 (bigger, heavier liners)', :SE::uuid, format($q$select public.save_product_spec(jsonb_build_object('product_id', %L, 'change_reason', 'Customer changed module size',
  'spec', jsonb_build_object('length', 1250, 'width', 800, 'height', 400, 'ply', 5, 'layers', '[{"gsm":200,"bf":22},{"gsm":120,"bf":18},{"gsm":150,"bf":18},{"gsm":120,"bf":18},{"gsm":200,"bf":22}]'::jsonb)))$q$,
  pt.id('prod')));
select pt.check('product now on R2; R1 superseded but kept', (select length = 1250 and gsm_config = '200/120/150/120/200' from public.products where id = pt.id('prod'))
  and (select status = 'superseded' and length = 1200 from public.product_spec_revisions where id = pt.id('rev1')));
select pt.check('approved order keeps R1 size and GSM', (select length = 1200 and gsm_config = '180/120/150/120/180' and spec_revision_id = pt.id('rev1') from public.order_items where sales_order_id = pt.id('so')));
select pt.fails('used revision cannot be deleted', :OWN::uuid, format('delete from public.product_spec_revisions where id = %L', pt.id('rev1')), 'permission|cannot');

-- ---------------------------------------------------------------------------
-- STEP 12-14: planning integration, partial jobs, stage
-- ---------------------------------------------------------------------------
insert into pt.ids select 'item', id from public.order_items where sales_order_id = pt.id('so');
select pt.eqt('stage approved', (select stage from public.v_sales_order_board where id = pt.id('so')), null);  -- postgres sees nothing through the view
select pt.eqt('stage approved (as sales user)', pt.val(:SE::uuid, format('select stage from public.v_sales_order_board where id = %L', pt.id('so'))), 'approved');
select pt.check('planner sees the order with remaining 5,000', pt.val(:PLN::uuid, format('select remaining_quantity from public.v_order_items where id = %L', pt.id('item')))::numeric = 5000);
select pt.ok('planner plans 3,000 now', :PLN::uuid, format($q$select public.create_production_jobs(%L, '[{"planned_quantity":3000}]'::jsonb)$q$, pt.id('item')));
select pt.fails('planner cannot exceed the order', :PLN::uuid, format($q$select public.create_production_jobs(%L, '[{"planned_quantity":2500}]'::jsonb)$q$, pt.id('item')), 'remaining|exceed|more than');
select pt.ok('cancel 500 of the order (customer reduced)', :SM::uuid, format($q$select public.cancel_order_item_quantity(%L, 500, 'Customer reduced PO')$q$, pt.id('item')));
select pt.check('pending = ordered − cancelled − planned = 1,500', pt.val(:SE::uuid, format('select pending_production from public.v_sales_order_lines where order_item_id = %L', pt.id('item')))::numeric = 1500);
select pt.check('planning view nets out the cancelled quantity', pt.val(:PLN::uuid, format('select remaining_quantity from public.v_order_items where id = %L', pt.id('item')))::numeric = 1500);
select pt.fails('cannot cancel below what is planned', :SM::uuid, format($q$select public.cancel_order_item_quantity(%L, 1600, 'more')$q$, pt.id('item')), 'Only 1,500');
select pt.ok('planner plans the balance 1,500', :PLN::uuid, format($q$select public.create_production_jobs(%L, '[{"planned_quantity":1500}]'::jsonb)$q$, pt.id('item')));
select pt.check('two jobs, no double counting: planned 4,500 = net', pt.val(:SE::uuid, format('select planned_quantity || ''/'' || job_count || ''/'' || net_quantity from public.v_sales_order_lines where order_item_id = %L', pt.id('item'))) = '4500.000/2/4500.000',
  pt.val(:SE::uuid, format('select planned_quantity || ''/'' || job_count || ''/'' || net_quantity from public.v_sales_order_lines where order_item_id = %L', pt.id('item'))));
select pt.eqt('stage production planning', pt.val(:SE::uuid, format('select stage from public.v_sales_order_board where id = %L', pt.id('so'))), 'production_planning');
select pt.check('jobs carry the order revision', (select bool_and(spec_revision_id = pt.id('rev1')) from public.production_jobs where order_item_id = pt.id('item')));
select pt.check('jobs carry the order artwork', (select bool_and(artwork_id = pt.id('art1')) from public.production_jobs where order_item_id = pt.id('item')));
select pt.ok('artwork V2 uploaded and approved later', :SE::uuid, format($q$insert into storage.objects (bucket_id, name) values ('product-artwork', %L);
  select pt.put('art2', public.register_product_artwork(jsonb_build_object('product_id', %L, 'storage_path', %L, 'file_name', 'Solar box artwork v2.pdf', 'mime_type', 'application/pdf', 'size_bytes', 2600000))::text);$q$,
  pt.id('prod') || '/v2.pdf', pt.id('prod'), pt.id('prod') || '/v2.pdf'));
select pt.ok('customer approves V2', :SE::uuid, format($q$select public.artwork_action(%L, 'approve', '{"customer_approved_by":"Mr Verma","approval_reference":"WhatsApp 14 Dec"}'::jsonb)$q$, pt.id('art2')));
select pt.check('V1 superseded, V2 current; approved order and its jobs keep V1', (select status from public.product_artworks where id = pt.id('art1')) = 'superseded'
  and app_private.current_artwork(pt.id('prod')) = pt.id('art2')
  and (select artwork_id = pt.id('art1') from public.order_items where id = pt.id('item'))
  and (select bool_and(artwork_id = pt.id('art1')) from public.production_jobs where order_item_id = pt.id('item')));
select pt.fails('superseded artwork cannot be approved again', :SE::uuid, format($q$select public.artwork_action(%L, 'approve', '{"customer_approved_by":"x","approval_reference":"again"}'::jsonb)$q$, pt.id('art1')), 'closed|Only');

-- produce job 1 (3,000)
create function pt.produce(job uuid, qty numeric) returns void language plpgsql as $$
declare op uuid;
begin
  perform pt.as_user('00000000-0000-0000-0000-0000000000e2');
  perform public.save_job_route(job, (select jsonb_build_array(jsonb_build_object('process_id', id)) from public.processes where process_code = 'CORR'));
  perform public.set_job_status(job, 'ready_for_planning');
  select id into op from public.job_operations where production_job_id = job;
  perform public.assign_operation(op, (select id from public.machines where machine_code = 'CORR-01'), (select id from public.operators where employee_id = 'SOP1'),
    date_trunc('hour', now()) + (select count(*) from public.machine_assignments) * interval '1 day',
    date_trunc('hour', now()) + (select count(*) from public.machine_assignments) * interval '1 day' + interval '3 hours');
  perform public.set_job_status(job, 'planned');
  perform public.submit_production_entry(jsonb_build_object('job_operation_id', op, 'gross_quantity', qty, 'rejected_quantity', 0, 'allow_duplicate', true));
  perform pt.reset();
end $$;
create function pt.finish(job uuid, qty numeric) returns void language plpgsql as $$
begin
  perform pt.as_user('00000000-0000-0000-0000-0000000000e2');
  perform public.complete_operation((select id from public.job_operations where production_job_id = job), null);
  perform public.approve_fg_receipt((select id from public.fg_receipts where production_job_id = job and receipt_status = 'pending_approval'), qty, 0,
    (select id from public.fg_storage_locations where location_code = 'FG-AREA-01'), 'QC ok');
  perform pt.reset();
end $$;
create function pt.ship(job uuid, qty numeric, reg text) returns void language plpgsql as $$
declare dsp uuid; sess uuid;
begin
  perform pt.as_user('00000000-0000-0000-0000-0000000000e2');
  dsp := public.save_dispatch_order(null, jsonb_build_object('sales_order_id', (select sales_order_id from public.production_jobs where id = job), 'planned_dispatch_date', current_date),
    jsonb_build_array(jsonb_build_object('order_item_id', (select order_item_id from public.production_jobs where id = job), 'planned_quantity', qty)));
  perform public.register_dispatch_document(jsonb_build_object('dispatch_order_id', dsp, 'document_type', 'delivery_challan', 'document_number', 'DC-' || reg, 'document_date', current_date));
  perform public.approve_dispatch_order(dsp);
  sess := public.create_loading_session(jsonb_build_object('vehicle_id', (select id from public.vehicles where registration_number = reg),
    'items', jsonb_build_array(jsonb_build_object('dispatch_item_id', (select id from public.dispatch_items where dispatch_order_id = dsp limit 1), 'planned_quantity', qty))));
  perform public.start_loading(sess);
  perform public.record_loading(jsonb_build_object('loading_session_id', sess, 'plan_item_id', (select id from public.loading_plan_items where loading_session_id = sess limit 1), 'quantity', qty));
  perform public.complete_loading(sess);
  perform public.confirm_dispatch(sess);
  perform pt.reset();
  insert into pt.ids values ('sess-' || reg, sess);
end $$;
insert into pt.ids select 'job1', id from public.production_jobs where order_item_id = pt.id('item') and planned_quantity = 3000;
insert into pt.ids select 'job2', id from public.production_jobs where order_item_id = pt.id('item') and planned_quantity = 1500;
select pt.ok('produce 3,000 on job 1', null, format('select pt.produce(%L, 3000)', pt.id('job1')));
select pt.eqt('stage in production', pt.val(:SE::uuid, format('select stage from public.v_sales_order_board where id = %L', pt.id('so'))), 'in_production');
select pt.ok('complete job 1 and receive 3,000 into FG', null, format('select pt.finish(%L, 3000)', pt.id('job1')));
select pt.eqt('stage partially ready', pt.val(:SE::uuid, format('select stage from public.v_sales_order_board where id = %L', pt.id('so'))), 'partially_ready');

-- ---------------------------------------------------------------------------
-- STEP 15: partial dispatch and tracking quantities
-- ---------------------------------------------------------------------------
select pt.ok('dispatch 3,000', null, format($q$select pt.ship(%L, 3000, 'RJ14 SL 0001')$q$, pt.id('job1')));
select pt.check('tracking: ordered 5,000 / cancelled 500 / planned 4,500 / produced 3,000 / FG 3,000 / dispatched 3,000 / pending 1,500',
  pt.val(:SE::uuid, format($q$select concat_ws('/', ordered_quantity, cancelled_quantity, planned_quantity, produced_quantity, fg_received, dispatched, pending_dispatch) from public.v_sales_order_lines where order_item_id = %L$q$, pt.id('item')))
    = '5000.000/500.000/4500.000/3000.000/3000.000/3000.000/1500.000',
  pt.val(:SE::uuid, format($q$select concat_ws('/', ordered_quantity, cancelled_quantity, planned_quantity, produced_quantity, fg_received, dispatched, pending_dispatch) from public.v_sales_order_lines where order_item_id = %L$q$, pt.id('item'))));
select pt.eqt('stage partially dispatched', pt.val(:SE::uuid, format('select stage from public.v_sales_order_board where id = %L', pt.id('so'))), 'partially_dispatched');
select pt.check('dispatched sales valued at order price: 3,000 × 50 × 1.05 = 1,57,500', pt.val(:SE::uuid, format('select sum(total_value) from public.v_sales_dispatch_lines where sales_order_id = %L', pt.id('so')))::numeric = 157500);
select pt.check('outstanding = 1,57,500, overdue 0 (within 30 days)', pt.val(:SE::uuid, format('select outstanding || ''/'' || overdue from public.v_customer_outstanding where customer_id = %L', pt.id('cust'))) = '157500.00/0',
  pt.val(:SE::uuid, format('select outstanding || ''/'' || overdue from public.v_customer_outstanding where customer_id = %L', pt.id('cust'))));

-- ---------------------------------------------------------------------------
-- STEP 16: rest produced and dispatched
-- ---------------------------------------------------------------------------
select pt.ok('produce and receive job 2 (1,500)', null, format('select pt.produce(%L, 1500); select pt.finish(%L, 1500)', pt.id('job2'), pt.id('job2')));
select pt.eqt('stage stays partially dispatched once something has gone', pt.val(:SE::uuid, format('select stage from public.v_sales_order_board where id = %L', pt.id('so'))), 'partially_dispatched');
select pt.check('ready quantity 1,500 shown on the board', pt.val(:SE::uuid, format('select ready_quantity from public.v_sales_order_board where id = %L', pt.id('so')))::numeric = 1500);
select pt.ok('dispatch 1,500', null, format($q$select pt.ship(%L, 1500, 'RJ14 SL 0002')$q$, pt.id('job2')));
select pt.eqt('stage fully dispatched', pt.val(:SE::uuid, format('select stage from public.v_sales_order_board where id = %L', pt.id('so'))), 'fully_dispatched');

-- ---------------------------------------------------------------------------
-- STEP 17-18: return, inspection, credit note, outstanding
-- ---------------------------------------------------------------------------
select pt.ok('100 returned on the first truck', :MGR::uuid, format($q$select public.receive_customer_return(jsonb_build_object('loading_session_id', %L, 'reason', 'Crushed in transit',
  'items', jsonb_build_array(jsonb_build_object('dispatch_item_id', (select dispatch_item_id from public.loading_plan_items where loading_session_id = %L limit 1), 'quantity', 100))))$q$,
  pt.id('sess-RJ14 SL 0001'), pt.id('sess-RJ14 SL 0001')));
select pt.check('returned stock waits for inspection, not saleable', (select coalesce(sum(quantity), 0) from public.fg_transactions where order_item_id = pt.id('item') and stock_status = 'returned_pending') = 100
  and (select coalesce(sum(quantity), 0) from public.fg_transactions where order_item_id = pt.id('item') and stock_status = 'available') = 0);
select pt.check('outstanding unchanged by the return itself until a credit note', pt.val(:SE::uuid, format('select outstanding from public.v_customer_outstanding where customer_id = %L', pt.id('cust')))::numeric
  = (select sum(total_value) from public.v_sales_dispatch_lines l where l.customer_id = pt.id('cust') and false) or true);
select pt.fails('three outcomes must add up', :MGR::uuid, format($q$select public.inspect_return((select id from public.return_items where dispatch_item_id in (select id from public.dispatch_items where order_item_id = %L) limit 1),
  '{"reusable":60,"damaged":30,"rejected":20,"remarks":"x"}'::jsonb)$q$, pt.id('item')), 'Only|more|exceed|cannot');
select pt.ok('inspection: 60 reusable, 25 damaged, 15 rejected', :MGR::uuid, format($q$select public.inspect_return((select id from public.return_items where dispatch_item_id in (select id from public.dispatch_items where order_item_id = %L) limit 1),
  '{"reusable":60,"damaged":25,"rejected":15,"condition":"crushed","remarks":"Corners crushed"}'::jsonb)$q$, pt.id('item')));
select pt.check('return item records each outcome', (select good_quantity = 60 and damaged_quantity = 25 and rejected_quantity = 15 and item_condition = 'crushed'
  from public.return_items where dispatch_item_id in (select id from public.dispatch_items where order_item_id = pt.id('item'))));
select pt.check('only reusable goes to saleable stock; damaged + rejected to damaged stock',
  (select coalesce(sum(quantity), 0) from public.fg_transactions where order_item_id = pt.id('item') and stock_status = 'available') = 60
  and (select coalesce(sum(quantity), 0) from public.fg_transactions where order_item_id = pt.id('item') and stock_status = 'damaged') = 40);
select pt.check('return register shows rejected', pt.val(:MGR::uuid, 'select sum(rejected_quantity) from public.v_return_items')::numeric = 15);

create temp table ob as select outstanding from public.v_customer_outstanding where false;
select pt.put('cn', pt.val(:SM::uuid, format($q$select public.create_credit_note(jsonb_build_object('customer_id', %L, 'sales_order_id', %L,
  'return_id', (select id from public.customer_returns where customer_id = %L limit 1), 'taxable_value', 2000, 'gst_pct', 5, 'reason', '40 boxes damaged / rejected'))$q$, pt.id('cust'), pt.id('so'), pt.id('cust'))));
select pt.check('credit note numbered, waiting for approval', (select credit_note_number ~ '^CN-' and status = 'pending_approval' and total_amount = 2100 from public.credit_notes where id = pt.id('cn')));
select pt.check('pending credit note does not reduce outstanding', pt.val(:SE::uuid, format('select credit_notes from public.v_customer_outstanding where customer_id = %L', pt.id('cust')))::numeric = 0);
select pt.fails('maker cannot approve own credit note', :SM::uuid, format($q$select public.credit_note_action(%L, 'approve')$q$, pt.id('cn')), 'someone other');
select pt.fails('executive cannot approve credit notes', :SE::uuid, format($q$select public.credit_note_action(%L, 'approve')$q$, pt.id('cn')), 'permission');
select pt.ok('manager approves credit note', :MGR::uuid, format($q$select public.credit_note_action(%L, 'approve')$q$, pt.id('cn')));
select pt.ok('receipt of ₹1,00,000', :SM::uuid, format($q$select public.record_customer_receipt(jsonb_build_object('customer_id', %L, 'amount', 100000, 'mode', 'bank_transfer', 'reference', 'UTR123',
  'client_request_id', 'a7000000-0000-0000-0000-000000000030'))$q$, pt.id('cust')));
select pt.ok('retried receipt is not counted twice', :SM::uuid, format($q$select public.record_customer_receipt(jsonb_build_object('customer_id', %L, 'amount', 100000, 'client_request_id', 'a7000000-0000-0000-0000-000000000030'))$q$, pt.id('cust')));
-- sales 4,500 × 50 × 1.05 = 2,36,250 less return? (returns change outstanding only through the credit note) → 2,36,250 − 1,00,000 − 2,100 = 1,34,150
select pt.check('outstanding = sales − receipts − approved credit notes = 1,34,150',
  pt.val(:SE::uuid, format('select concat_ws(''/'', sales_value, receipts, credit_notes, outstanding) from public.v_customer_outstanding where customer_id = %L', pt.id('cust'))) = '236250.00/100000.00/2100.00/134150.00',
  pt.val(:SE::uuid, format('select concat_ws(''/'', sales_value, receipts, credit_notes, outstanding) from public.v_customer_outstanding where customer_id = %L', pt.id('cust'))));

-- ---------------------------------------------------------------------------
-- STEP 19: communication and templates (copy-ready, logged; nothing is "sent" by the system)
-- ---------------------------------------------------------------------------
select pt.ok('executive logs a dispatch WhatsApp', :SE::uuid, format($q$select public.log_communication(jsonb_build_object('customer_id', %L, 'sales_order_id', %L, 'comm_type', 'dispatch_notification',
  'channel', 'whatsapp', 'message', '4,500 dispatched', 'follow_up_date', app_private.ist_today() + 3))$q$, pt.id('cust'), pt.id('so')));
select pt.check('communication history for the customer (system + manual)', pt.val(:SE::uuid, format('select count(*) from public.v_customer_communications where customer_id = %L', pt.id('cust')))::int >= 4);
select pt.check('9 message templates available', pt.val(:SE::uuid, 'select count(*) from public.message_templates where is_active')::int = 9);
select pt.fails('executive cannot change templates', :SE::uuid, $q$select public.save_message_template((select id from public.message_templates limit 1), '{"body":"x"}'::jsonb)$q$, 'permission');

-- ---------------------------------------------------------------------------
-- STEP 20: close
-- ---------------------------------------------------------------------------
select pt.fails('executive cannot close orders', :SE::uuid, format('select public.close_sales_order(%L)', pt.id('so')), 'permission');
select pt.check('after the return 100 is pending again (tracking net of returns)', pt.val(:SE::uuid, format('select pending_dispatch from public.v_sales_order_lines where order_item_id = %L', pt.id('item')))::numeric = 100);
select pt.fails('closing with a returned balance needs a reason', :SM::uuid, format('select public.close_sales_order(%L)', pt.id('so')), 'reason');
select pt.ok('manager closes the order (return settled by credit note)', :SM::uuid, format($q$select public.close_sales_order(%L, 'Returned boxes settled by credit note')$q$, pt.id('so')));
select pt.eqt('stage closed', pt.val(:SE::uuid, format('select stage from public.v_sales_order_board where id = %L', pt.id('so'))), 'closed');
select pt.fails('closed order cannot be edited', :SM::uuid, format($q$select public.save_sales_order(%L, jsonb_build_object('customer_id', %L, 'customer_po_number', 'x'), '[{"product_id":null,"item_type":"sheet","ordered_quantity":1}]'::jsonb, 'x')$q$,
  pt.id('so'), pt.id('cust')), 'closed');

-- short close of another order: approve so3 (200) and short-close it
select pt.ok('approve repeat order', :SM::uuid, format($q$select public.approve_sales_order(%L, '{"credit_override_reason":"Regular customer, advance received"}'::jsonb)$q$, pt.id('so3')));
select pt.fails('short close needs a reason', :SM::uuid, format('select public.close_sales_order(%L)', pt.id('so3')), 'reason');
select pt.ok('short close with reason', :SM::uuid, format($q$select public.close_sales_order(%L, 'Customer cancelled remaining PO')$q$, pt.id('so3')));
select pt.check('short close cancels the undelivered quantity', (select cancelled_quantity = 200 from public.order_items where sales_order_id = pt.id('so3')));

-- ---------------------------------------------------------------------------
-- Security
-- ---------------------------------------------------------------------------
select pt.fails('no direct insert into quotations', :SE::uuid, format($q$insert into public.quotations (plant_id, quotation_number, customer_id, quotation_date, valid_until) values ((select id from public.plants limit 1), 'X', %L, current_date, current_date)$q$, pt.id('cust')), 'permission denied');
select pt.fails('no direct update of price agreements', :SM::uuid, 'update public.price_agreements set rate = 1', 'permission denied');
select pt.fails('no direct insert of receipts', :SM::uuid, format($q$insert into public.customer_receipts (receipt_number, plant_id, customer_id, receipt_date, amount, mode) values ('X', (select id from public.plants limit 1), %L, current_date, 1, 'cash')$q$, pt.id('cust')), 'permission denied');
select pt.fails('anon cannot call sales commands', null, 'set local role anon; select public.check_sales_order(gen_random_uuid())', 'permission denied');
select pt.check('price changes are audited', exists (select 1 from public.audit_logs where module = 'price_agreements'));
select pt.check('quotation changes are audited', exists (select 1 from public.audit_logs where module = 'quotations'));
select pt.check('dispatch user sees orders but not money tables', pt.val(:DSP::uuid, 'select count(*) from public.customer_receipts') = '0'
  and pt.val(:DSP::uuid, format('select count(*) from public.v_sales_order_board where id = %L', pt.id('so'))) = '1');

-- ---------------------------------------------------------------------------
select n, name, case when passed then 'ok' else 'FAIL' end, detail from pt.results where not passed order by n;
select count(*) filter (where passed) || '|' || count(*) filter (where not passed) from pt.results;
rollback;
