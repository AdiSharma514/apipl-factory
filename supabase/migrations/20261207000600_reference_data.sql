-- =============================================================================
-- Migration 6: Reference data (real configuration, not demo data)
-- Roles, permission catalogue, default role matrix, the plant, standard units,
-- standard processes, initial machines listed in the project brief, and
-- application settings.
-- =============================================================================

insert into public.plants (code, name, address)
values ('P01', 'APIPL Main Plant', null);

insert into public.roles (code, name, description, is_system, rank) values
  ('super_admin',      'Super Admin',           'Full access to all modules, users and system settings', true, 10),
  ('manager',          'Manager / Admin',       'Manages operations, masters, reports and operational users', true, 20),
  ('planning_entry',   'Planning Data Entry',   'Creates customer orders, jobs and production plans', true, 30),
  ('production_entry', 'Production Data Entry', 'Updates machine status, production quantities and breakdowns', true, 40),
  ('dispatch_entry',   'Dispatch Data Entry',   'Records loading, vehicle and dispatch details', true, 50);

insert into public.permissions (code, module, description, sort_order) values
  ('dashboard.view',            'Dashboard',         'View dashboard', 10),
  ('customers.view',            'Customers',         'View customers', 20),
  ('customers.manage',          'Customers',         'Create, edit, activate/deactivate customers', 21),
  ('products.view',             'Products',          'View products', 30),
  ('products.manage',           'Products',          'Create, edit, activate/deactivate products', 31),
  ('machines.view',             'Machines',          'View machines', 40),
  ('machines.manage',           'Machines',          'Create, edit, activate/deactivate machines', 41),
  ('processes.view',            'Processes',         'View processes', 50),
  ('processes.manage',          'Processes',         'Create, edit, activate/deactivate processes', 51),
  ('operators.view',            'Operators',         'View operators', 60),
  ('operators.manage',          'Operators',         'Create, edit, activate/deactivate operators', 61),
  ('shifts.view',               'Shifts',            'View shifts', 70),
  ('shifts.manage',             'Shifts',            'Create, edit, activate/deactivate shifts', 71),
  ('units.view',                'Units',             'View units of measurement', 80),
  ('units.manage',              'Units',             'Create, edit, activate/deactivate units', 81),
  ('users.view',                'Users',             'View users', 90),
  ('users.manage',              'Users',             'Create users, assign roles, activate/deactivate', 91),
  ('audit.view',                'Audit Logs',        'View audit logs', 100),
  ('settings.view',             'Settings',          'View application settings', 110),
  ('settings.manage',           'Settings',          'Change application settings', 111),
  -- Phase 2 (seeded now so the role matrix is stable)
  ('orders.view',               'Sales Orders',      'View customer orders and jobs', 200),
  ('orders.manage',             'Sales Orders',      'Create customer orders and jobs', 201),
  ('planning.view',             'Production Planning','View production plans', 210),
  ('planning.manage',           'Production Planning','Create and edit production plans', 211),
  ('machine_allocation.manage', 'Production Planning','Allocate jobs to machines', 212),
  ('production.view',           'Production',        'View live machine monitoring', 220),
  ('production.entry',          'Production',        'Update machine status, quantities and breakdowns', 221),
  ('wip.view',                  'Work In Progress',  'View work in progress', 230),
  ('wip.manage',                'Work In Progress',  'Move WIP between processes', 231),
  ('fg.view',                   'Finished Goods',    'View finished goods stock', 240),
  ('fg.manage',                 'Finished Goods',    'Record finished goods transactions', 241),
  ('dispatch.view',             'Dispatch',          'View dispatch and loading', 250),
  ('dispatch.entry',            'Dispatch',          'Create loading entries and dispatch quantities', 251),
  ('reports.view',              'Reports',           'View reports and analytics', 260);

-- Default role matrix. super_admin implicitly has every permission.
with matrix(role_code, perm_code) as (
  values
  -- Manager: everything except settings.manage
  ('manager','dashboard.view'),('manager','customers.view'),('manager','customers.manage'),
  ('manager','products.view'),('manager','products.manage'),('manager','machines.view'),('manager','machines.manage'),
  ('manager','processes.view'),('manager','processes.manage'),('manager','operators.view'),('manager','operators.manage'),
  ('manager','shifts.view'),('manager','shifts.manage'),('manager','units.view'),('manager','units.manage'),
  ('manager','users.view'),('manager','users.manage'),('manager','audit.view'),('manager','settings.view'),
  ('manager','orders.view'),('manager','orders.manage'),('manager','planning.view'),('manager','planning.manage'),
  ('manager','machine_allocation.manage'),('manager','production.view'),('manager','production.entry'),
  ('manager','wip.view'),('manager','wip.manage'),('manager','fg.view'),('manager','fg.manage'),
  ('manager','dispatch.view'),('manager','dispatch.entry'),('manager','reports.view'),
  -- Planning data entry
  ('planning_entry','dashboard.view'),('planning_entry','customers.view'),('planning_entry','customers.manage'),
  ('planning_entry','products.view'),('planning_entry','products.manage'),('planning_entry','machines.view'),
  ('planning_entry','processes.view'),('planning_entry','operators.view'),('planning_entry','shifts.view'),
  ('planning_entry','units.view'),('planning_entry','orders.view'),('planning_entry','orders.manage'),
  ('planning_entry','planning.view'),('planning_entry','planning.manage'),('planning_entry','production.view'),
  ('planning_entry','wip.view'),
  -- Production data entry
  ('production_entry','dashboard.view'),('production_entry','products.view'),('production_entry','machines.view'),
  ('production_entry','processes.view'),('production_entry','operators.view'),('production_entry','shifts.view'),
  ('production_entry','units.view'),('production_entry','planning.view'),('production_entry','production.view'),
  ('production_entry','production.entry'),('production_entry','wip.view'),('production_entry','wip.manage'),
  -- Dispatch data entry
  ('dispatch_entry','dashboard.view'),('dispatch_entry','customers.view'),('dispatch_entry','products.view'),
  ('dispatch_entry','shifts.view'),('dispatch_entry','units.view'),('dispatch_entry','fg.view'),
  ('dispatch_entry','dispatch.view'),('dispatch_entry','dispatch.entry')
)
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from matrix m
join public.roles r on r.code = m.role_code
join public.permissions p on p.code = m.perm_code;

insert into public.units (code, name, unit_type) values
  ('NOS',  'Numbers',          'count'),
  ('PCS',  'Pieces',           'count'),
  ('BOX',  'Boxes',            'count'),
  ('SHEET','Sheets',           'count'),
  ('BDL',  'Bundles',          'count'),
  ('KG',   'Kilograms',        'weight'),
  ('TON',  'Metric Tonnes',    'weight'),
  ('MM',   'Millimetres',      'length'),
  ('M',    'Metres',           'length'),
  ('SQM',  'Square Metres',    'area'),
  ('RM',   'Running Metres',   'length');

insert into public.processes (process_code, process_name, sequence_no, description) values
  ('CORR', 'Corrugation',     10, 'Board making on the automatic 5-ply corrugation plant'),
  ('PRN',  'Printing',        20, 'Flexo printing'),
  ('SLT',  'Slotting',        30, 'Slotting / creasing'),
  ('DIE',  'Die Cutting',     40, 'Die cutting'),
  ('STC',  'Stitching',       50, 'Stitching'),
  ('PST',  'Pasting',         60, 'Pasting / gluing'),
  ('QC',   'Quality Check',   70, 'Quality inspection'),
  ('FG',   'Finished Goods',  80, 'Transfer to finished goods');

-- Initial machines from the project brief (configuration, editable by admins)
insert into public.machines (plant_id, machine_code, machine_name, department, machine_type, process_id, capacity_basis, current_status)
select pl.id, v.code, v.name, v.dept, v.mtype, pr.id, 'per_hour', 'idle'
from (values
  ('CORR-01', 'Automatic 5-Ply Corrugation Plant', 'Corrugation', 'Corrugator',  'CORR'),
  ('PRN-01',  'Printing Machine',                  'Converting',  'Printer',     'PRN'),
  ('SLT-01',  'Slotting Machine',                  'Converting',  'Slotter',     'SLT'),
  ('STC-01',  'Stitching Machine',                 'Converting',  'Stitcher',    'STC'),
  ('PST-01',  'Pasting Machine',                   'Converting',  'Paster',      'PST'),
  ('DIE-01',  'Die Cutting Machine',               'Converting',  'Die Cutter',  'DIE'),
  ('OTH-01',  'Other Machines',                    'General',     'Other',       null)
) as v(code, name, dept, mtype, proc)
cross join (select id from public.plants where code = 'P01') pl
left join public.processes pr on pr.process_code = v.proc;

insert into public.application_settings (plant_id, key, value, description) values
  (null, 'company.name',       '"Aditi Products (India) Private Limited"', 'Legal company name'),
  (null, 'company.short_name', '"APIPL"',                                  'Short name used in branding'),
  (null, 'company.gstin',      '""',                                       'Company GSTIN'),
  (null, 'company.address',    '""',                                       'Registered office address'),
  (null, 'app.timezone',       '"Asia/Kolkata"',                           'Display time zone'),
  (null, 'app.date_format',    '"dd-MM-yyyy"',                             'Display date format'),
  (null, 'app.environment',    '"production"',                             'production | demo — shown as a banner when demo');
