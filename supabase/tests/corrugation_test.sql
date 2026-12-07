-- =============================================================================
-- Corrugation plan import/apply test, using the real 20.07.2026 planning sheet
-- (payload produced by the app's PDF parser). Rolls back at the end.
--   psql -v plan="$(cat payload.json)" -f corrugation_test.sql
-- =============================================================================
\set QUIET on
begin;
create temp table r (n serial, name text, passed boolean, detail text);
grant all on r to authenticated; grant usage on sequence r_n_seq to authenticated;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000c1', 'mgr@c.test', '{"full_name":"Plant Manager"}'),
  ('00000000-0000-0000-0000-0000000000c2', 'plan@c.test', '{"full_name":"Planner"}');
update public.profiles p set role_id = r.id from public.roles r
 where (p.id = '00000000-0000-0000-0000-0000000000c1' and r.code = 'manager') or (p.id = '00000000-0000-0000-0000-0000000000c2' and r.code = 'planning_entry');

create function pg_temp.as_user(uid text) returns void language sql as $$
  select set_config('role', 'authenticated', true), set_config('request.jwt.claim.sub', uid, true); $$;
create function pg_temp.reset() returns void language sql as $$
  select set_config('role', 'postgres', true), set_config('request.jwt.claim.sub', '', true); $$;

-- 1. Planner saves the imported plan as draft
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
create temp table pl as select public.save_corrugation_plan(null, :'plan'::jsonb) as id;
select pg_temp.reset();
insert into r(name, passed, detail) select 'planner saves imported plan (draft)', count(*) = 1, max(plan_number) from public.corrugation_plans where status = 'draft' and plan_date = '2026-07-20';
insert into r(name, passed, detail) select '12 items, 24 sizes stored', (select count(*) from public.corrugation_plan_items) = 12 and (select count(*) from public.corrugation_plan_sizes) = 24,
  (select count(*) from public.corrugation_plan_items) || ' / ' || (select count(*) from public.corrugation_plan_sizes);

-- 2. Planner cannot apply (needs order approval)
do $$ begin
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000000c2');
  begin
    perform public.apply_corrugation_plan((select id from pl), null);
    perform pg_temp.reset();
    insert into r(name, passed, detail) values ('planner cannot apply plan', false, 'applied');
  exception when others then
    perform pg_temp.reset();
    insert into r(name, passed, detail) values ('planner cannot apply plan', sqlerrm ~ 'permission', sqlerrm);
  end;
end $$;

-- 3. Manager applies with corrugator scheduling: 1800 cuts/h, 10 min changeover from 08:00
do $$ begin
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
  begin
    perform public.apply_corrugation_plan((select id from pl), jsonb_build_object(
      'machine_id', (select id from public.machines where machine_code = 'CORR-01'),
      'start_at', '2026-07-20 08:00+05:30', 'cuts_per_hour', 1800, 'changeover_minutes', 10));
    perform pg_temp.reset();
    insert into r(name, passed) values ('manager applies plan with corrugator schedule', true);
  exception when others then
    perform pg_temp.reset();
    insert into r(name, passed, detail) values ('manager applies plan with corrugator schedule', false, sqlerrm);
  end;
end $$;

insert into r(name, passed, detail) select 'plan marked applied with summary', status = 'applied', apply_summary::text from public.corrugation_plans where id = (select id from pl);
insert into r(name, passed, detail) select '5 customers created (ACME merged)', count(*) = 5, string_agg(customer_code || '=' || customer_name, ', ' order by customer_name)
  from public.customers where customer_name in ('DEEP JYOTI', 'JYOTI KIRAN', 'ACME', 'HARSHA PRODUCTS', 'SATKAR PACKAGING');
insert into r(name, passed, detail) select 'only the 7 box lines create products (with GSM/BF)', count(*) = 7 and count(*) filter (where gsm_config is not null and bf_config is not null) = 7
  and bool_and(product_type = 'box'), count(*) || ' (with gsm ' || count(*) filter (where gsm_config is not null) || ')' from public.products where remarks like 'Created from corrugation plan%';
insert into r(name, passed, detail) select '17 sheet lines are custom sheets (no product) with full spec', count(*) = 17
  and bool_and(product_id is null and length is not null and width is not null and gsm_config is not null and board_spec like '%Sheet%'), count(*)::text || ' e.g. ' || min(description)
  from public.order_items where item_type = 'sheet';
insert into r(name, passed, detail) select 'custom sheet jobs carry frozen spec', count(*) = 17 and bool_and(specification->>'item_type' = 'sheet' and specification->>'gsm_config' is not null),
  count(*)::text from public.production_jobs where product_id is null;
insert into r(name, passed, detail) select 'apply summary counts custom sheets', (apply_summary->>'custom_sheets')::int = 17 and (apply_summary->>'products')::int = 7, apply_summary::text
  from public.corrugation_plans where id = (select id from pl);
insert into r(name, passed, detail) select '3-ply product GSM in master format', gsm_config = '220/180/140' and bf_config = '20/20/18', gsm_config || ' ' || bf_config
  from public.products where product_name = 'DEEP JYOTI- 500ML X 24POUCH';
insert into r(name, passed, detail) select '6 orders (Satkar split by PO-428 / plan)', count(*) = 6, string_agg(customer_po_number || ':' || status, ', ') from public.sales_orders;
insert into r(name, passed, detail) select 'all orders confirmed', bool_and(status = 'confirmed'), null from public.sales_orders;
insert into r(name, passed, detail) select '24 jobs, all planned', count(*) = 24 and bool_and(status = 'planned'), count(*) || ' ' || string_agg(distinct status::text, ',') from public.production_jobs;
insert into r(name, passed, detail) select 'job quantity = actual qty (DEEP JYOTI 8000)', planned_quantity = 8000, planned_quantity::text
  from public.production_jobs j join public.products p on p.id = j.product_id where p.product_name = 'DEEP JYOTI- 500ML X 24POUCH';
insert into r(name, passed, detail) select 'every job has a Corrugation step with sheet instructions', count(*) = 24 and bool_and(o.instructions like 'Plan CP-%Sheet%'), min(o.instructions)
  from public.job_operations o join public.processes p on p.id = o.process_id where p.process_code = 'CORR';
insert into r(name, passed, detail) select 'corrugator bookings back-to-back, no overlaps', count(*) = 24
  and not exists (select 1 from public.machine_assignments a, public.machine_assignments b where a.id <> b.id and a.machine_id = b.machine_id
                   and tstzrange(a.scheduled_start_at, a.scheduled_end_at) && tstzrange(b.scheduled_start_at, b.scheduled_end_at)),
  to_char(min(scheduled_start_at) at time zone 'Asia/Kolkata', 'HH24:MI') || ' → ' || to_char(max(scheduled_end_at) at time zone 'Asia/Kolkata', 'DD HH24:MI')
  from public.machine_assignments where assignment_status = 'scheduled';
insert into r(name, passed, detail) select 'line 1 duration = 2000 cuts / 1800 per h ≈ 67 min', extract(epoch from scheduled_end_at - scheduled_start_at) / 60 = 67,
  (extract(epoch from scheduled_end_at - scheduled_start_at) / 60)::text
  from public.machine_assignments a join public.job_operations o on o.id = a.job_operation_id where o.instructions like '%line 1 ·%';
insert into r(name, passed, detail) select 'every plan size linked to its job & order item', bool_and(production_job_id is not null and order_item_id is not null), null from public.corrugation_plan_sizes;
insert into r(name, passed, detail) select 'machine status still idle', current_status = 'idle', null from public.machines where machine_code = 'CORR-01';

do $$ begin
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
  begin
    perform public.apply_corrugation_plan((select id from pl), null);
    perform pg_temp.reset();
    insert into r(name, passed) values ('plan cannot be applied twice', false);
  exception when others then
    perform pg_temp.reset();
    insert into r(name, passed, detail) values ('plan cannot be applied twice', sqlerrm ~ 'already', sqlerrm);
  end;
end $$;

-- 4. A second plan for an already-existing Satkar PO-428 order adds items to it
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
create temp table pl2 as select public.save_corrugation_plan(null, jsonb_build_object('plan_date', '2026-07-21', 'source_type', 'manual',
  'items', jsonb_build_array(jsonb_build_object('serial_no', 1, 'item_name', 'SATKAR PACKAGING', 'ply', 5, 'reel_inch', 72,
     'layers', (select layers from public.corrugation_plan_items where serial_no = 9),
     'customer_id', (select id from public.customers where customer_name = 'SATKAR PACKAGING'), 'customer_po_number', 'PO-428',
     'sizes', jsonb_build_array(jsonb_build_object('size_text', '1829 X 2600', 'length', 1829, 'width', 2600, 'deckle', 1829, 'cut_length', 2600,
        'quantity', 50, 'actual_quantity', 50, 'cuts', 50, 'ups', 1)))))) as id;
select public.apply_corrugation_plan((select id from pl2), null);
select pg_temp.reset();
insert into r(name, passed, detail) select 'repeat PO reuses existing order (no duplicate)', count(*) = 1, count(*)::text
  from public.sales_orders o join public.customers c on c.id = o.customer_id where c.customer_name = 'SATKAR PACKAGING' and o.customer_po_number = 'PO-428';
insert into r(name, passed, detail) select 'existing order now has 16 items', count(*) = 16, count(*)::text
  from public.order_items i join public.sales_orders o on o.id = i.sales_order_id where o.customer_po_number = 'PO-428';

-- 5. Order entry rules for item types
do $$
declare cust uuid := (select id from public.customers where customer_name = 'ACME');
begin
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
  begin
    perform public.save_sales_order(null, jsonb_build_object('customer_id', cust, 'customer_po_number', 'T-BOX-NOPROD'),
      jsonb_build_array(jsonb_build_object('item_type', 'box', 'ordered_quantity', 10, 'ply', 3, 'length', 100, 'width', 100)));
    insert into r(name, passed, detail) values ('box without a product is rejected', false, 'saved');
  exception when others then insert into r(name, passed, detail) values ('box without a product is rejected', sqlerrm ~ 'product', sqlerrm);
  end;
  begin
    perform public.save_sales_order(null, jsonb_build_object('customer_id', cust, 'customer_po_number', 'T-SHEET-NOSIZE'),
      jsonb_build_array(jsonb_build_object('item_type', 'sheet', 'ordered_quantity', 10, 'ply', 3)));
    insert into r(name, passed, detail) values ('custom sheet without size is rejected', false, 'saved');
  exception when others then insert into r(name, passed, detail) values ('custom sheet without size is rejected', sqlerrm ~ 'size', sqlerrm);
  end;
  begin
    perform public.save_sales_order(null, jsonb_build_object('customer_id', cust, 'customer_po_number', 'T-SHEET-OK'),
      jsonb_build_array(jsonb_build_object('item_type', 'sheet', 'ordered_quantity', 500, 'ply', 5, 'length', 1200, 'width', 900, 'gsm_config', '180/120/150/120/180')));
    insert into r(name, passed, detail) select 'manual custom sheet order line saved', true, description from public.order_items i join public.sales_orders o on o.id = i.sales_order_id where o.customer_po_number = 'T-SHEET-OK';
  exception when others then insert into r(name, passed, detail) values ('manual custom sheet order line saved', false, sqlerrm);
  end;
  perform pg_temp.reset();
end $$;
insert into public.products (product_code, product_name, ply, product_type) values ('T-TRAY-1', 'Test tray', 3, 'tray'), ('T-TOP-1', 'Test top', 3, 'top'), ('T-BOT-1', 'Test bottom', 5, 'bottom');
insert into r(name, passed, detail) select 'tray / top / bottom product types available', count(*) = 3, string_agg(product_type::text, ',') from public.products where product_code like 'T-%-1';
insert into r(name, passed, detail) select 'Folder Gluing process added', count(*) = 1, null from public.processes where process_code = 'FGL';

\set QUIET off
\echo ===== CORRUGATION PLAN TEST =====
select n, case when passed then 'PASS' else 'FAIL' end result, name, left(coalesce(detail, ''), 110) detail from r order by n;
select count(*) filter (where passed) passed, count(*) filter (where not passed) failed from r;
rollback;
