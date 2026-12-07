-- =============================================================================
-- DEMO / DEVELOPMENT DATA ONLY
-- Loaded automatically by `supabase db reset` on a LOCAL or DEMO project.
-- Never run this against the production project. It marks the environment as
-- "demo" so the application shows a DEMO banner.
-- All demo codes are prefixed with DEMO- so they are easy to identify.
-- =============================================================================

update public.application_settings set value = '"demo"' where key = 'app.environment' and plant_id is null;

insert into public.shifts (plant_id, shift_code, shift_name, start_time, end_time)
select id, v.code, v.name, v.st::time, v.et::time
from public.plants, (values
  ('DEMO-A', 'Demo Day Shift',   '08:00', '20:00'),
  ('DEMO-B', 'Demo Night Shift', '20:00', '08:00')
) as v(code, name, st, et)
where plants.code = 'P01';

insert into public.customers (customer_code, customer_name, gst_number, billing_address, shipping_address, contact_person, mobile, email, payment_terms) values
  ('DEMO-C001', 'Demo Foods Pvt Ltd',       '27AAAAA0000A1Z5', 'Demo billing address 1', 'Demo shipping address 1', 'Demo Contact A', '9000000001', 'demo-a@example.com', '30 days'),
  ('DEMO-C002', 'Demo Pharma Industries',   '24BBBBB1111B1Z3', 'Demo billing address 2', 'Demo shipping address 2', 'Demo Contact B', '9000000002', 'demo-b@example.com', '45 days'),
  ('DEMO-C003', 'Demo Electronics Limited', null,              'Demo billing address 3', 'Demo shipping address 3', 'Demo Contact C', '9000000003', 'demo-c@example.com', 'Advance');

insert into public.products (product_code, product_name, customer_id, length, width, height, ply, gsm_config, bf_config, board_spec, product_type, unit_id)
select v.code, v.name, c.id, v.l, v.w, v.h, v.ply, v.gsm, v.bf, v.spec, v.ptype::public.product_type, u.id
from (values
  ('DEMO-P001', 'Demo RSC Box 400x300x250', 'DEMO-C001', 400, 300, 250, 5, '180/120/150/120/180', '20/18/18/18/20', 'Demo 5-ply BC flute', 'box', 'NOS'),
  ('DEMO-P002', 'Demo Carton 300x200x150',  'DEMO-C002', 300, 200, 150, 3, '150/120/150',         '18/16/18',       'Demo 3-ply B flute',  'box', 'NOS'),
  ('DEMO-P003', 'Demo Sheet 1200x1000',     null,        1200, 1000, null, 5, '150/120/120/120/150', '18/16/16/16/18', 'Demo 5-ply sheet',   'sheet', 'SHEET')
) as v(code, name, cust, l, w, h, ply, gsm, bf, spec, ptype, unit)
left join public.customers c on c.customer_code = v.cust
left join public.units u on u.code = v.unit;

insert into public.operators (plant_id, employee_id, employee_name, department, designation, mobile, assigned_machine_id, shift_id)
select pl.id, v.emp, v.name, v.dept, v.desig, v.mob, m.id, s.id
from (values
  ('DEMO-E001', 'Demo Operator One',   'Corrugation', 'Machine Operator', '9100000001', 'CORR-01', 'DEMO-A'),
  ('DEMO-E002', 'Demo Operator Two',   'Converting',  'Machine Operator', '9100000002', 'PRN-01',  'DEMO-A'),
  ('DEMO-E003', 'Demo Operator Three', 'Converting',  'Helper',           '9100000003', 'SLT-01',  'DEMO-B')
) as v(emp, name, dept, desig, mob, mcode, scode)
cross join (select id from public.plants where code = 'P01') pl
left join public.machines m on m.machine_code = v.mcode and m.plant_id = pl.id
left join public.shifts s on s.shift_code = v.scode and s.plant_id = pl.id;
