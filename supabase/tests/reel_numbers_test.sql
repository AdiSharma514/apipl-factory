-- =============================================================================
-- Reel number tests: AP numbering, typed numbers, SK/VK, Excel import.
-- Reel numbers continue the factory AP series.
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

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000e1', 'own8@t.test', '{"full_name":"Owner"}'),
  ('00000000-0000-0000-0000-0000000000e4', 'sk8@t.test', '{"full_name":"Store Keeper"}'),
  ('00000000-0000-0000-0000-0000000000e5', 'pr8@t.test', '{"full_name":"Production"}');
update public.profiles p set role_id = r.id, plant_id = (select id from public.plants where code = 'P01') from (values
  ('00000000-0000-0000-0000-0000000000e1'::uuid, 'super_admin'), ('00000000-0000-0000-0000-0000000000e4', 'store_keeper'), ('00000000-0000-0000-0000-0000000000e5', 'production_entry')) v(uid, code)
join public.roles r on r.code = v.code where p.id = v.uid;
\set OWN '''00000000-0000-0000-0000-0000000000e1'''
\set SK  '''00000000-0000-0000-0000-0000000000e4'''
\set PROD '''00000000-0000-0000-0000-0000000000e5'''
create table pt.ids (tag text primary key, id uuid);
create function pt.id(t text) returns uuid language sql as $$ select id from pt.ids where tag = t $$;
create function pt.try(q text) returns text language plpgsql as $f$ begin execute q; return 'succeeded'; exception when others then return sqlerrm; end $f$;
grant all on all tables in schema pt to authenticated;
grant execute on all functions in schema pt to authenticated;

-- materials with paper type
select pt.ok('SK paper material', :SK::uuid, $q$select public.save_material(null, '{"material_name": "Kraft 120 GSM 18 BF SK", "category": "kraft_paper", "gsm": 120, "bf": 18, "paper_kind": "sk"}')$q$);
select pt.ok('VK paper material', :SK::uuid, $q$select public.save_material(null, '{"material_name": "Kraft 140 GSM 18 BF VK", "category": "kraft_paper", "gsm": 140, "bf": 18, "paper_kind": "VK"}')$q$);
select pt.check('paper type stored upper-case', (select string_agg(paper_kind, ',' order by gsm) from public.materials where material_name in ('Kraft 120 GSM 18 BF SK', 'Kraft 140 GSM 18 BF VK')) = 'SK,VK');
select pt.check('normalising reel numbers', app_private.normalize_reel_number('33519') = 'AP-33519' and app_private.normalize_reel_number(' ap 33520 ') = 'AP-33520'
  and app_private.normalize_reel_number('AP33521') = 'AP-33521' and app_private.normalize_reel_number('ap-27587') = 'AP-27587' and app_private.normalize_reel_number('MILL/77') = 'MILL/77');

-- opening stock with the number from the label
select pt.ok('opening stock with typed number 33519', :SK::uuid, $q$select public.receive_material(jsonb_build_object('material_id', (select id from public.materials where material_name = 'Kraft 120 GSM 18 BF SK'),
  'lot_number', '33519', 'quantity', 404, 'rate', 38, 'reel_size_mm', 812.8))$q$);
select pt.check('stored as AP-33519 with paper type from the material', (select lot_number = 'AP-33519' and paper_kind = 'SK' from public.material_lots where lot_number = 'AP-33519'));
select pt.fails('same number again is refused', :SK::uuid, $q$select public.receive_material(jsonb_build_object('material_id', (select id from public.materials where material_name = 'Kraft 120 GSM 18 BF SK'),
  'lot_number', 'AP-33519', 'quantity', 1, 'rate', 1))$q$, 'already in stock records');
select pt.ok('opening stock without a number', :SK::uuid, $q$select public.receive_material(jsonb_build_object('material_id', (select id from public.materials where material_name = 'Kraft 140 GSM 18 BF VK'),
  'quantity', 600, 'rate', 45))$q$);
select pt.check('next number continues the AP series (AP-33520)', exists (select 1 from public.material_lots where lot_number = 'AP-33520' and paper_kind = 'VK'));
select pt.check('consumables keep LOT numbers', app_private.next_document_number('LOT') like 'LOT-%');
select pt.check('preview of the next number', pt.val(:SK::uuid, 'select public.next_reel_number_preview()') = 'AP-33521');

-- GRN: typed + automatic numbers
insert into pt.ids values ('SUP', null), ('PO', null), ('GRN', null), ('GRN2', null);
select pt.ok('supplier', :OWN::uuid, $q$update pt.ids set id = public.save_supplier(null, '{"supplier_name": "Jay Somnath Paper Mills", "state": "Gujarat"}') where tag = 'SUP'$q$);
select pt.ok('direct PO for 2,000 kg SK', :OWN::uuid, $q$update pt.ids set id = public.save_purchase_order(null, jsonb_build_object('supplier_id', pt.id('SUP')),
  jsonb_build_array(jsonb_build_object('material_id', (select id from public.materials where material_name = 'Kraft 120 GSM 18 BF SK'), 'quantity', 2000, 'rate', 38, 'gst_pct', 12, 'reel_width_mm', 1117.6))) where tag = 'PO'$q$);
select pt.ok('PO submitted', :OWN::uuid, $q$select public.po_action(pt.id('PO'), 'submit')$q$);
select pt.ok('PO approved', :OWN::uuid, $q$select public.po_action(pt.id('PO'), 'approve')$q$);
create function pt.grn(reels jsonb, inv text) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('po_item_id', (select id from public.purchase_order_items where po_id = pt.id('PO')), 'reels', reels)) $$;
grant execute on function pt.grn(jsonb, text) to authenticated;
select pt.fails('same number twice on one GRN', :SK::uuid, $q$select public.save_grn(null, jsonb_build_object('po_id', pt.id('PO'), 'invoice_number', 'JS/1'),
  pt.grn('[{"reel_number": "40000", "gross_weight": 520, "core_weight": 10}, {"reel_number": "AP-40000", "gross_weight": 530, "core_weight": 10}]', 'x'))$q$, 'entered twice');
select pt.fails('number already in stock', :SK::uuid, $q$select public.save_grn(null, jsonb_build_object('po_id', pt.id('PO'), 'invoice_number', 'JS/1'),
  pt.grn('[{"reel_number": "33519", "gross_weight": 520, "core_weight": 10}]', 'x'))$q$, 'AP-33519 is already in stock');
select pt.ok('GRN: one reel typed AP-40000, one left blank', :SK::uuid, $q$update pt.ids set id = public.save_grn(null, jsonb_build_object('po_id', pt.id('PO'), 'invoice_number', 'JS/1'),
  pt.grn('[{"reel_number": "40000", "gross_weight": 520, "core_weight": 10}, {"gross_weight": 530, "core_weight": 10}]', 'x')) where tag = 'GRN'$q$);
select pt.fails('a second draft GRN cannot take AP-40000', :SK::uuid, $q$select public.save_grn(null, jsonb_build_object('po_id', pt.id('PO'), 'invoice_number', 'JS/2'),
  pt.grn('[{"reel_number": "AP-40000", "gross_weight": 520, "core_weight": 10}]', 'x'))$q$, 'is already on GRN-');
select pt.ok('GRN received', :SK::uuid, $q$select public.receive_grn(pt.id('GRN'))$q$);
select pt.check('typed number kept, blank one got the next number after it (AP-40001)',
  (select string_agg(reel_code, ',' order by reel_no) from public.grn_reels where grn_id = pt.id('GRN')) = 'AP-40000,AP-40001');
select pt.ok('inspection: both accepted', :SK::uuid, $q$select public.inspect_grn(pt.id('GRN'), jsonb_build_object('reels', (select jsonb_agg(jsonb_build_object('id', id, 'quality_status', 'accepted')) from public.grn_reels where grn_id = pt.id('GRN'))))$q$);
select pt.check('reels in stock as AP-40000 / AP-40001, type SK, width 1117.6 mm (44")',
  (select count(*) = 2 and bool_and(paper_kind = 'SK') and bool_and(reel_size_mm = 1117.6) from public.material_lots where lot_number in ('AP-40000', 'AP-40001')));
select pt.check('v_material_lots shows paper type', pt.val(:SK::uuid, $q$select string_agg(paper_type, ',' order by lot_number) from public.v_material_lots where lot_number like 'AP-4000_'$q$) = 'SK,SK');
select pt.check('v_materials shows paper type', pt.val(:SK::uuid, $q$select paper_kind from public.v_materials where material_name = 'Kraft 140 GSM 18 BF VK'$q$) = 'VK');
select pt.ok('cancelled draft GRN frees its typed number', :SK::uuid, $q$select public.cancel_grn((select public.save_grn(null, jsonb_build_object('po_id', pt.id('PO'), 'invoice_number', 'JS/3'),
  pt.grn('[{"reel_number": "50000", "gross_weight": 520, "core_weight": 10}]', 'x'))), 'wrong PO')$q$);
select pt.ok('AP-50000 can be used again', :SK::uuid, $q$update pt.ids set id = public.save_grn(null, jsonb_build_object('po_id', pt.id('PO'), 'invoice_number', 'JS/4'),
  pt.grn('[{"reel_number": "50000", "gross_weight": 520, "core_weight": 10}]', 'x')) where tag = 'GRN2'$q$);

-- owner correction of a reel number
select pt.fails('store keeper cannot correct a reel number', :SK::uuid, $q$select public.correct_reel_number((select id from public.material_lots where lot_number = 'AP-40001'), '40011', 'typo')$q$, 'Only the owner');
select pt.fails('correction to a used number refused', :OWN::uuid, $q$select public.correct_reel_number((select id from public.material_lots where lot_number = 'AP-40001'), '33519', 'typo')$q$, 'is already in stock');
select pt.ok('owner corrects AP-40001 → AP-40011', :OWN::uuid, $q$select public.correct_reel_number((select id from public.material_lots where lot_number = 'AP-40001'), '40011', 'Label read wrongly')$q$);
select pt.check('reel and GRN reel both corrected, logged', exists (select 1 from public.material_lots where lot_number = 'AP-40011')
  and exists (select 1 from public.grn_reels where reel_code = 'AP-40011') and exists (select 1 from public.reference_corrections where new_value = 'AP-40011' and old_value = 'AP-40001'));
select pt.check('reel numbers still cannot be edited directly', pt.try($q$update public.material_lots set lot_number = 'X' where lot_number = 'AP-40011'$q$) like '%permanent%');

-- Excel import
select pt.fails('production user cannot import', :PROD::uuid, $q$select public.import_opening_reels('{"rows": [{"reel_number": "1"}]}')$q$, 'permission');
insert into pt.ids values ('IMP', null);
create table pt.imp (r jsonb);
grant all on pt.imp to authenticated;
select pt.ok('import 6 rows from the register', :SK::uuid, $q$insert into pt.imp select public.import_opening_reels(jsonb_build_object('rates', '{"SK|16": 36.5, "VK|18": 47}'::jsonb, 'rows', jsonb_build_array(
  jsonb_build_object('sheet', '16 BF SK', 'reel_number', 'AP-33520', 'paper_kind', 'SK', 'gsm', 100, 'bf', 16, 'width_in', 32, 'received_date', '2026-10-08', 'mill', 'JAY SOMNATH', 'purchased_kg', 410, 'balance_kg', 410),
  jsonb_build_object('sheet', '16 BF SK', 'reel_number', 'AP-27588', 'paper_kind', 'SK', 'gsm', 100, 'bf', 16, 'width_in', 44, 'received_date', '2026-03-19', 'mill', 'JAY SOMNATH', 'purchased_kg', 539, 'balance_kg', 179),
  jsonb_build_object('sheet', '16 BF SK', 'reel_number', 'AP-27587', 'paper_kind', 'SK', 'gsm', 100, 'bf', 16, 'width_in', 44, 'received_date', '2026-03-19', 'mill', 'JAY SOMNATH', 'purchased_kg', 527, 'balance_kg', 0),
  jsonb_build_object('sheet', '18BF VK', 'reel_number', 'AP-30999', 'paper_kind', 'VK', 'gsm', 140, 'bf', 18, 'width_in', 44, 'received_date', '2026-06-24', 'mill', 'KRAFT PAPER INDIA', 'purchased_kg', 561, 'balance_kg', 117),
  jsonb_build_object('sheet', '18BF VK', 'reel_number', 'AP-34100', 'paper_kind', 'VK', 'gsm', 140, 'bf', 18, 'width_in', 44, 'received_date', '2026-12-01', 'mill', 'Jay Somnath Paper Mills', 'purchased_kg', 600, 'balance_kg', 600),
  jsonb_build_object('sheet', '18BF SK', 'reel_number', '', 'paper_kind', 'SK', 'gsm', 120, 'bf', 18, 'width_in', 44, 'balance_kg', 50)
)))$q$);
select pt.check('3 imported (179 + 117 + 600 kg); already-in-stock, zero balance and missing number skipped with reasons',
  (select (r->>'imported')::int = 3 and (r->>'kg')::numeric = 896 and jsonb_array_length(r->'skipped') = 3
     and r->'skipped' @> '[{"reel": "AP-33520", "reason": "already in the system"}, {"reel": "AP-27587", "reason": "no balance"}]' from pt.imp));
select pt.check('AP-33520 kept once with its original material (VK 140)',
  (select count(*) from public.material_lots where lot_number = 'AP-33520') = 1 and (select paper_kind from public.material_lots where lot_number = 'AP-33520') = 'VK');
select pt.check('materials created per GSM / BF / type; existing VK 140/18 reused',
  exists (select 1 from public.materials where material_name = 'Kraft 100 GSM 16 BF SK' and paper_kind = 'SK' and gsm = 100 and bf = 16)
  and (select count(*) from public.materials where gsm = 140 and bf = 18 and paper_kind = 'VK') = 1);
select pt.check('mills matched to suppliers ("JAY SOMNATH" = Jay Somnath Paper Mills); only KRAFT PAPER INDIA created',
  (select (r->>'suppliers_created')::int from pt.imp) = 1 and (select count(*) from public.suppliers) = 2
  and (select bool_and(supplier_id = pt.id('SUP')) from public.material_lots where lot_number in ('AP-34100', 'AP-27588')));
select pt.check('reel AP-27588: 179 kg in stock, bought 539 kg, width 44" = 1117.6 mm, rate from SK|16, received 19 Mar',
  (select received_quantity = 179 and reel_size_mm = 1117.6 and rate = 36.5 and received_date = '2026-03-19' and original_weight = 539 and remarks is null and paper_kind = 'SK'
     from public.material_lots where lot_number = 'AP-27588')
  and app_private.bucket_balance((select id from public.material_lots where lot_number = 'AP-27588'), 'store') = 179);
select pt.check('series continues after the highest number in use (AP-40011 → AP-40012 next)', pt.val(:SK::uuid, 'select public.next_reel_number_preview()') = 'AP-40012'
  and (select r->>'next_number' from pt.imp) = 'AP-40012');
select pt.check('running the same import again imports nothing', pt.val(:SK::uuid, $q$select public.import_opening_reels(jsonb_build_object('rows', jsonb_build_array(
  jsonb_build_object('reel_number', 'AP-27588', 'gsm', 100, 'bf', 16, 'balance_kg', 179)))) ->> 'imported'$q$) = '0');

select pt.check('importing AP-45000 moves the series to AP-45001', pt.val(:SK::uuid, $q$select public.import_opening_reels(jsonb_build_object('rows', jsonb_build_array(
  jsonb_build_object('reel_number', '45000', 'paper_kind', 'VK', 'gsm', 150, 'bf', 25, 'width_in', 36, 'balance_kg', 300, 'mill', 'Kraft Paper India')))) ->> 'next_number'$q$) = 'AP-45001');
select pt.check('36" stored as 914.4 mm', (select reel_size_mm = 914.4 from public.material_lots where lot_number = 'AP-45000'));

select pt.ok('import with confirmed mill decisions and a remark', :SK::uuid, $q$select public.import_opening_reels(jsonb_build_object('exact_mills', true, 'rows', jsonb_build_array(
  jsonb_build_object('reel_number', '46001', 'paper_kind', 'SK', 'gsm', 100, 'bf', 16, 'width_in', 44, 'balance_kg', 300, 'purchased_kg', 300, 'mill', 'Jay Somnath', 'remarks', '  wet  edge, keep aside '),
  jsonb_build_object('reel_number', '46002', 'paper_kind', 'SK', 'gsm', 100, 'bf', 16, 'width_in', 44, 'balance_kg', 300, 'mill', 'J.S. Papers'),
  jsonb_build_object('reel_number', '46003', 'paper_kind', 'SK', 'gsm', 100, 'bf', 16, 'width_in', 44, 'balance_kg', 300, 'mill', 'JS PAPER (ask)', 'supplier_id', pt.id('SUP')))))$q$);
select pt.check('remark kept exactly as written', (select remarks from public.material_lots where lot_number = 'AP-46001') = '  wet  edge, keep aside ');
select pt.check('confirmed import: "Jay Somnath" not fuzzy-merged, "J.S. Papers" new, chosen supplier used',
  (select supplier_id from public.material_lots where lot_number = 'AP-46001') is distinct from pt.id('SUP')
  and exists (select 1 from public.suppliers where supplier_name = 'J.S. Papers')
  and (select supplier_id from public.material_lots where lot_number = 'AP-46003') = pt.id('SUP'));
select pt.check('original weight: stored when given, otherwise the received weight in the view',
  (select original_weight from public.material_lots where lot_number = 'AP-46001') = 300 and (select original_weight from public.material_lots where lot_number = 'AP-46002') is null
  and pt.val(:SK::uuid, $q$select original_weight from public.v_material_lots where lot_number = 'AP-46002'$q$)::numeric = 300
  and pt.val(:SK::uuid, $q$select original_weight from public.v_material_lots where lot_number = 'AP-27588'$q$)::numeric = 539);
select pt.check('clashing label: reel imported under the next free number, clash noted in history',
  pt.val(:SK::uuid, $q$select public.import_opening_reels(jsonb_build_object('rows', jsonb_build_array(
    jsonb_build_object('reel_number', 'AP-27588', 'assign_new_number', true, 'gsm', 100, 'bf', 16, 'paper_kind', 'SK', 'balance_kg', 210, 'sheet', '16 BF SK')))) -> 'renumbered' -> 0 ->> 'reel'$q$) = 'AP-46004');
select pt.check('clash noted in the reel history', exists (select 1 from public.material_transactions t join public.material_lots l on l.id = t.lot_id where l.lot_number = 'AP-46004' and t.reason like '%label AP-27588 was already used%'));
select pt.check('LWC reel imported as LWC without BF, its own material, rate from "LWC|"',
  pt.val(:SK::uuid, $q$select public.import_opening_reels(jsonb_build_object('rates', '{"LWC|": 52}'::jsonb, 'rows', jsonb_build_array(
    jsonb_build_object('reel_number', 'AP-17940', 'paper_kind', 'LWC', 'gsm', 230, 'bf', 18, 'width_in', 46, 'balance_kg', 300, 'purchased_kg', 712, 'sheet', 'LWC')))) ->> 'imported'$q$) = '1');
select pt.check('LWC reel stored: type LWC, BF empty, rate 52', (select paper_kind = 'LWC' and bf is null and rate = 52 and original_weight = 712 from public.material_lots where lot_number = 'AP-17940')
  and exists (select 1 from public.materials where material_name = 'Kraft 230 GSM LWC' and paper_kind = 'LWC' and bf is null));
select pt.ok('material can be set to LWC', :SK::uuid, $q$select public.save_material(null, '{"material_name": "LWC 180", "category": "kraft_paper", "gsm": 180, "paper_kind": "lwc"}')$q$);
select pt.check('LWC material saved', (select paper_kind from public.materials where material_name = 'LWC 180') = 'LWC');
select pt.check('other paper types still refused', pt.try($q$update public.materials set paper_kind = 'XX' where material_name = 'LWC 180'$q$) like '%paper_kind_check%');

-- stock inward, one entry at a time
select pt.check('categories for every kind of store stock', (select count(*) from public.material_categories where code in ('bundling_strap', 'firewood', 'spare_parts', 'electrical', 'mechanical', 'hardware')) = 6
  and (select name from public.material_categories where code = 'gum') = 'Gum / glue'
  and (select attribute_keys from public.material_categories where code = 'stitching_wire') @> array['wire_type', 'gauge']
  and (select count(*) from public.units where code in ('LTR', 'ROLL', 'PKT', 'SET', 'BAG')) = 5);
create table pt.inw (tag text, r jsonb);
grant all on pt.inw to authenticated;
select pt.ok('reel inward with the label number 70001 (new mill name)', :SK::uuid, $q$insert into pt.inw select 'r1', public.stock_inward('{"kind": "reel", "lot_number": "70001", "paper_kind": "SK", "gsm": 120, "bf": 18, "width_mm": 1117.6, "weight_kg": 520, "supplier_name": "Om Paper Mills", "invoice_number": "OM/77", "supplier_reel_number": "M-55", "remarks": "wet core"}')$q$);
select pt.check('reel AP-70001 stored on the existing SK 120/18 material, new supplier created',
  (select l.paper_kind = 'SK' and l.received_quantity = 520 and l.reel_size_mm = 1117.6 and l.supplier_reel_number = 'M-55' and l.remarks = 'wet core' and m.material_name = 'Kraft 120 GSM 18 BF SK' and s.supplier_name = 'Om Paper Mills'
     from public.material_lots l join public.materials m on m.id = l.material_id join public.suppliers s on s.id = l.supplier_id where l.lot_number = 'AP-70001')
  and (select (r->>'supplier_created')::boolean and not (r->>'material_created')::boolean from pt.inw where tag = 'r1')
  and app_private.bucket_balance((select id from public.material_lots where lot_number = 'AP-70001'), 'store') = 520);
select pt.ok('next reel with blank number', :SK::uuid, $q$insert into pt.inw select 'r2', public.stock_inward('{"kind": "reel", "paper_kind": "VK", "gsm": 200, "bf": 22, "width_mm": 1270, "weight_kg": 610, "supplier_name": "om paper mills"}')$q$);
select pt.check('blank number → AP-70002; new VK 200/22 material; same supplier reused',
  (select r->>'lot_number' = 'AP-70002' and (r->>'material_created')::boolean and not (r->>'supplier_created')::boolean from pt.inw where tag = 'r2'));
select pt.ok('LWC reel (BF ignored)', :SK::uuid, $q$insert into pt.inw select 'r3', public.stock_inward('{"kind": "reel", "paper_kind": "LWC", "gsm": 180, "bf": 16, "width_mm": 1168.4, "weight_kg": 300}')$q$);
select pt.check('LWC reel stored without BF', (select bf is null and paper_kind = 'LWC' from public.material_lots where id = (select (r->>'id')::uuid from pt.inw where tag = 'r3')));
select pt.fails('same AP number again', :SK::uuid, $q$select public.stock_inward('{"kind": "reel", "lot_number": "AP-70001", "paper_kind": "SK", "gsm": 120, "bf": 18, "width_mm": 1117.6, "weight_kg": 500}')$q$, 'already');
select pt.fails('SK reel needs BF', :SK::uuid, $q$select public.stock_inward('{"kind": "reel", "paper_kind": "SK", "gsm": 120, "width_mm": 1117.6, "weight_kg": 500}')$q$, 'BF');
select pt.fails('reel needs a weight', :SK::uuid, $q$select public.stock_inward('{"kind": "reel", "paper_kind": "SK", "gsm": 120, "bf": 18, "width_mm": 1117.6}')$q$, 'weight');
select pt.fails('production user cannot enter stock', :PROD::uuid, $q$select public.stock_inward('{"kind": "reel", "paper_kind": "SK", "gsm": 120, "bf": 18, "width_mm": 1117.6, "weight_kg": 500}')$q$, 'permission');
select pt.ok('new item: stitching wire with its type', :SK::uuid, $q$insert into pt.inw select 'w', public.stock_inward(jsonb_build_object('kind', 'item', 'quantity', 25, 'rate', 92, 'batch_number', 'B-9',
  'new_material', jsonb_build_object('material_name', 'Stitching wire 18 G galvanised', 'category_id', (select id from public.material_categories where code = 'stitching_wire'),
     'unit_id', (select id from public.units where code = 'KG'), 'attributes', '{"wire_type": "Galvanised", "gauge": "18"}'::jsonb)))$q$);
select pt.check('stitching wire item created with its type and 25 kg in stock',
  (select m.attributes->>'wire_type' = 'Galvanised' and l.received_quantity = 25 and l.batch_number = 'B-9' and l.lot_number like 'LOT-%'
     from public.material_lots l join public.materials m on m.id = l.material_id where l.id = (select (r->>'id')::uuid from pt.inw where tag = 'w')));
select pt.ok('new item: firewood for the boiler, 2,000 kg', :SK::uuid, $q$select public.stock_inward(jsonb_build_object('kind', 'item', 'quantity', 2000, 'rate', 6.5, 'supplier_name', 'Shiv Timber',
  'new_material', jsonb_build_object('material_name', 'Firewood', 'category_id', (select id from public.material_categories where code = 'firewood'), 'unit_id', (select id from public.units where code = 'KG'))))$q$);
select pt.ok('existing item again (same wire), 10 kg more', :SK::uuid, $q$select public.stock_inward(jsonb_build_object('kind', 'item', 'quantity', 10,
  'material_id', (select id from public.materials where material_name = 'Stitching wire 18 G galvanised')))$q$);
select pt.check('wire stock 35 kg in two lots', (select sum(received_quantity) = 35 and count(*) = 2 from public.material_lots l join public.materials m on m.id = l.material_id where m.material_name = 'Stitching wire 18 G galvanised'));
select pt.fails('paper cannot come in as an item', :SK::uuid, $q$select public.stock_inward(jsonb_build_object('kind', 'item', 'quantity', 10, 'material_id', (select id from public.materials where material_name = 'Kraft 120 GSM 18 BF SK')))$q$, 'Paper reel tab');
select pt.check('same request twice saves once', pt.val(:SK::uuid, $q$select (public.stock_inward(('{"kind": "item", "quantity": 5, "client_request_id": "11111111-2222-3333-4444-555555555555", "material_id": "' || (select id from public.materials where material_name = 'Firewood') || '"}')::jsonb) ->> 'id')
  = (public.stock_inward(('{"kind": "item", "quantity": 5, "client_request_id": "11111111-2222-3333-4444-555555555555", "material_id": "' || (select id from public.materials where material_name = 'Firewood') || '"}')::jsonb) ->> 'id')$q$) = 'true');

-- GSM / BF only for paper
select pt.ok('starch saved with GSM / BF typed by mistake', :SK::uuid, $q$select public.save_material(null, jsonb_build_object('material_name', 'Maize starch', 'category_id', (select id from public.material_categories where code = 'starch'),
  'unit_id', (select id from public.units where code = 'KG'), 'gsm', 120, 'bf', 18, 'reel_size_mm', 1000, 'paper_kind', 'SK', 'paper_grade', 'A'))$q$);
select pt.check('starch keeps no GSM, BF, width, grade or type', (select m.gsm is null and m.bf is null and m.reel_size_mm is null and m.paper_kind is null and m.paper_grade is null from public.materials m where m.material_name = 'Maize starch'));
select pt.check('paper keeps its GSM / BF', (select m.gsm = 120 and m.bf = 18 from public.materials m where m.material_name = 'Kraft 120 GSM 18 BF SK'));
select pt.ok('starch on a PO line with GSM / BF', :OWN::uuid, $q$select public.save_purchase_order(null, jsonb_build_object('supplier_id', pt.id('SUP')),
  jsonb_build_array(jsonb_build_object('material_id', (select id from public.materials where material_name = 'Maize starch'), 'quantity', 500, 'rate', 30, 'gst_pct', 18, 'gsm', 120, 'bf', 18, 'reel_width_mm', 1000)))$q$);
select pt.check('PO line for starch has no GSM / BF / width', (select i.gsm is null and i.bf is null and i.reel_width_mm is null from public.purchase_order_items i join public.materials m on m.id = i.material_id where m.material_name = 'Maize starch'));
select pt.ok('starch stock entered with GSM / BF', :SK::uuid, $q$select public.receive_material(jsonb_build_object('material_id', (select id from public.materials where material_name = 'Maize starch'), 'quantity', 50, 'rate', 30, 'gsm', 120, 'bf', 18, 'reel_size_mm', 1000))$q$);
select pt.check('starch lot has no GSM / BF / width', (select bool_and(l.gsm is null and l.bf is null and l.reel_size_mm is null) from public.material_lots l join public.materials m on m.id = l.material_id where m.material_name = 'Maize starch'));
\set QUIET off
select n, case when passed then 'PASS' else 'FAIL' end as result, name, left(coalesce(detail, ''), 110) as detail from pt.results order by n;
select count(*) filter (where passed) as passed, count(*) filter (where not passed) as failed from pt.results;
rollback;
