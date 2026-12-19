-- =============================================================================
-- RLS / permission test-suite. Run against a fresh database with migrations
-- applied (no seed needed). Everything happens inside a transaction that is
-- rolled back at the end, so it leaves no trace.
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
-- =============================================================================
\set QUIET on
begin;

create schema rls_test;
create table rls_test.results (n serial, name text, passed boolean, detail text);

-- Run `stmt` as user `uid` (role authenticated). Returns null on success or the error message.
create function rls_test.run_as(uid uuid, stmt text) returns text language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
  execute stmt;
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return null;
exception when others then
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return sqlerrm;
end $$;

create function rls_test.count_as(uid uuid, q text) returns bigint language plpgsql as $$
declare c bigint;
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', uid::text, true);
  execute format('select count(*) from (%s) s', q) into c;
  perform set_config('role', 'postgres', true);
  return c;
end $$;

create function rls_test.ok(name text, uid uuid, stmt text) returns void language plpgsql as $$
declare e text := rls_test.run_as(uid, stmt);
begin insert into rls_test.results(name, passed, detail) values (name, e is null, e); end $$;

-- Expect failure: either an error, or an UPDATE that silently affected 0 rows (RLS filter)
create function rls_test.denied(name text, uid uuid, stmt text) returns void language plpgsql as $$
declare e text; rc bigint;
begin
  if stmt ~* '^\s*select' then
    -- non-DML: must raise an error to count as denied
    e := rls_test.run_as(uid, stmt);
    insert into rls_test.results(name, passed, detail) values (name, e is not null and e !~* 'syntax', coalesce(e, 'allowed'));
    return;
  end if;
  e := rls_test.run_as(uid, stmt || ' returning 1');
  if e is null then
    -- statement succeeded; check whether it touched any rows
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claim.sub', uid::text, true);
    begin
      execute format('with x as (%s returning 1) select count(*) from x', stmt) into rc;
    exception when others then rc := 0;
    end;
    perform set_config('role', 'postgres', true);
    insert into rls_test.results(name, passed, detail) values (name, rc = 0, 'rows affected: ' || rc);
  else
    insert into rls_test.results(name, passed, detail) values (name, true, e);
  end if;
end $$;

create function rls_test.eq(name text, got bigint, expected bigint) returns void language plpgsql as $$
begin insert into rls_test.results(name, passed, detail) values (name, got = expected, format('got %s expected %s', got, expected)); end $$;

grant usage on schema rls_test to authenticated;

-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000001', 'super@apipl.test',  '{"full_name":"Super Admin"}'),
  ('00000000-0000-0000-0000-000000000002', 'manager@apipl.test','{"full_name":"Manager"}'),
  ('00000000-0000-0000-0000-000000000003', 'plan@apipl.test',   '{"full_name":"Planner"}'),
  ('00000000-0000-0000-0000-000000000004', 'prod@apipl.test',   '{"full_name":"Production"}'),
  ('00000000-0000-0000-0000-000000000005', 'disp@apipl.test',   '{"full_name":"Dispatch"}'),
  ('00000000-0000-0000-0000-000000000006', 'norole@apipl.test', '{"full_name":"No Role"}'),
  ('00000000-0000-0000-0000-000000000007', 'gone@apipl.test',   '{"full_name":"Inactive Manager","role":"super_admin"}'),
  ('00000000-0000-0000-0000-000000000008', 'mgr2@apipl.test',   '{"full_name":"Manager Two"}');

update public.profiles p set role_id = r.id
from (values
  ('00000000-0000-0000-0000-000000000001'::uuid, 'super_admin'),
  ('00000000-0000-0000-0000-000000000002', 'manager'),
  ('00000000-0000-0000-0000-000000000003', 'planning_entry'),
  ('00000000-0000-0000-0000-000000000004', 'production_entry'),
  ('00000000-0000-0000-0000-000000000005', 'dispatch_entry'),
  ('00000000-0000-0000-0000-000000000007', 'manager'),
  ('00000000-0000-0000-0000-000000000008', 'manager')
) v(uid, code)
join public.roles r on r.code = v.code
where p.id = v.uid;
update public.profiles set is_active = false where id = '00000000-0000-0000-0000-000000000007';

\set SA   '''00000000-0000-0000-0000-000000000001'''
\set MGR  '''00000000-0000-0000-0000-000000000002'''
\set PLAN '''00000000-0000-0000-0000-000000000003'''
\set PROD '''00000000-0000-0000-0000-000000000004'''
\set DISP '''00000000-0000-0000-0000-000000000005'''
\set NONE '''00000000-0000-0000-0000-000000000006'''
\set GONE '''00000000-0000-0000-0000-000000000007'''
\set MGR2 '''00000000-0000-0000-0000-000000000008'''

-- ---------------------------------------------------------------------------
-- Sign-up metadata cannot grant a role
-- ---------------------------------------------------------------------------
select rls_test.eq('new auth user gets no role', (select count(*) from public.profiles where email='norole@apipl.test' and role_id is null), 1);

-- ---------------------------------------------------------------------------
-- Anonymous: nothing
-- ---------------------------------------------------------------------------
do $$ begin
  set local role anon;
  begin
    perform 1 from public.customers;
    reset role;
    insert into rls_test.results(name, passed, detail) values ('anon cannot read customers', false, 'read allowed');
  exception when others then
    reset role;
    insert into rls_test.results(name, passed, detail) values ('anon cannot read customers', true, sqlerrm);
  end;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- Customers
-- ---------------------------------------------------------------------------
select rls_test.ok('planner creates customer', :PLAN::uuid,
  $$insert into public.customers (customer_code, customer_name) values ('t-c001', 'Test Customer')$$);
select rls_test.eq('customer code upper-cased', (select count(*) from public.customers where customer_code='T-C001'), 1);
select rls_test.eq('created_by set from session', (select count(*) from public.customers where customer_code='T-C001' and created_by=:PLAN::uuid), 1);
select rls_test.ok('manager edits customer', :MGR::uuid,
  $$update public.customers set payment_terms='30 days' where customer_code='T-C001'$$);
select rls_test.denied('dispatch cannot edit customer', :DISP::uuid,
  $$update public.customers set payment_terms='x' where customer_code='T-C001'$$);
select rls_test.eq('dispatch can read customers', rls_test.count_as(:DISP::uuid, $$select 1 from public.customers where customer_code like 'T-%'$$), 1);
select rls_test.eq('production cannot read customers', rls_test.count_as(:PROD::uuid, 'select 1 from public.customers'), 0);
select rls_test.denied('production cannot insert customer', :PROD::uuid,
  $$insert into public.customers (customer_code, customer_name) values ('T-C002', 'X')$$);
select rls_test.denied('nobody can delete customer (manager)', :MGR::uuid,
  $$delete from public.customers where customer_code='T-C001'$$);
select rls_test.denied('super admin cannot hard-delete customer', :SA::uuid,
  $$delete from public.customers where customer_code='T-C001'$$);
select rls_test.denied('invalid GST rejected', :MGR::uuid,
  $$insert into public.customers (customer_code, customer_name, gst_number) values ('T-C003','X','12345')$$);
select rls_test.eq('no-role user sees no customers', rls_test.count_as(:NONE::uuid, 'select 1 from public.customers'), 0);
select rls_test.eq('inactive user sees no customers', rls_test.count_as(:GONE::uuid, 'select 1 from public.customers'), 0);
select rls_test.denied('inactive manager cannot insert', :GONE::uuid,
  $$insert into public.customers (customer_code, customer_name) values ('T-C004', 'X')$$);
select rls_test.ok('update with spoofed created_by is accepted but neutralised', :PLAN::uuid,
  $$update public.customers set created_by = '00000000-0000-0000-0000-000000000001' where customer_code='T-C001'$$);
select rls_test.eq('created_by unchanged after spoof attempt', (select count(*) from public.customers where customer_code='T-C001' and created_by=:PLAN::uuid), 1);

-- ---------------------------------------------------------------------------
-- Machines (plant scoped)
-- ---------------------------------------------------------------------------
select rls_test.eq('production sees 7 machines', rls_test.count_as(:PROD::uuid, 'select 1 from public.machines'), 7);
select rls_test.denied('production cannot edit machine master', :PROD::uuid,
  $$update public.machines set machine_name='X' where machine_code='PRN-01'$$);
select rls_test.ok('manager adds machine (plant defaulted)', :MGR::uuid,
  $$insert into public.machines (machine_code, machine_name) values ('LAM-01', 'Laminator')$$);
select rls_test.eq('new machine got manager plant', (select count(*) from public.machines m join public.plants p on p.id=m.plant_id where machine_code='LAM-01' and p.code='P01'), 1);
select rls_test.eq('dispatch sees no machines', rls_test.count_as(:DISP::uuid, 'select 1 from public.machines'), 0);

-- Second plant: manager of P01 must not see/write it; super admin can
insert into public.plants (code, name) values ('P02', 'Second Plant');
insert into public.machines (plant_id, machine_code, machine_name) select id, 'P2-M1', 'Plant 2 machine' from public.plants where code='P02';
select rls_test.eq('manager does not see other plant machines', rls_test.count_as(:MGR::uuid, $$select 1 from public.machines where machine_code='P2-M1'$$), 0);
select rls_test.eq('super admin sees other plant machines', rls_test.count_as(:SA::uuid, $$select 1 from public.machines where machine_code='P2-M1'$$), 1);
select rls_test.denied('manager cannot insert into other plant', :MGR::uuid,
  $$insert into public.machines (plant_id, machine_code, machine_name) select id, 'P2-M2', 'x' from public.plants where code='P02'$$);
select rls_test.eq('manager cannot see plant P02', rls_test.count_as(:MGR::uuid, $$select 1 from public.plants where code='P02'$$), 0);

-- Operators: cross-plant link rejected
select rls_test.denied('operator cannot link machine of another plant', :SA::uuid,
  $$insert into public.operators (plant_id, employee_id, employee_name, assigned_machine_id)
    select (select id from public.plants where code='P01'), 'E-X', 'X', (select id from public.machines where machine_code='P2-M1')$$);
select rls_test.ok('manager adds operator', :MGR::uuid,
  $$insert into public.operators (employee_id, employee_name, assigned_machine_id)
    values ('e-100', 'Test Operator', (select id from public.machines where machine_code='CORR-01'))$$);

-- ---------------------------------------------------------------------------
-- Users / profiles: privilege escalation
-- ---------------------------------------------------------------------------
select rls_test.denied('planner cannot make self manager', :PLAN::uuid,
  $$update public.profiles set role_id=(select id from public.roles where code='manager') where id='00000000-0000-0000-0000-000000000003'$$);
select rls_test.ok('planner can edit own name', :PLAN::uuid,
  $$update public.profiles set full_name='Planner Renamed' where id='00000000-0000-0000-0000-000000000003'$$);
select rls_test.eq('planner sees only own profile', rls_test.count_as(:PLAN::uuid, 'select 1 from public.profiles'), 1);
select rls_test.denied('planner cannot rename another user', :PLAN::uuid,
  $$update public.profiles set full_name='x' where id='00000000-0000-0000-0000-000000000004'$$);
select rls_test.ok('manager assigns production role to no-role user', :MGR::uuid,
  $$update public.profiles set role_id=(select id from public.roles where code='production_entry') where id='00000000-0000-0000-0000-000000000006'$$);
select rls_test.denied('manager cannot grant manager role', :MGR::uuid,
  $$update public.profiles set role_id=(select id from public.roles where code='manager') where id='00000000-0000-0000-0000-000000000006'$$);
select rls_test.denied('manager cannot grant super_admin', :MGR::uuid,
  $$update public.profiles set role_id=(select id from public.roles where code='super_admin') where id='00000000-0000-0000-0000-000000000006'$$);
select rls_test.denied('manager cannot deactivate another manager', :MGR::uuid,
  $$update public.profiles set is_active=false where id='00000000-0000-0000-0000-000000000008'$$);
select rls_test.denied('manager cannot deactivate super admin', :MGR::uuid,
  $$update public.profiles set is_active=false where id='00000000-0000-0000-0000-000000000001'$$);
select rls_test.denied('super admin cannot deactivate self', :SA::uuid,
  $$update public.profiles set is_active=false where id='00000000-0000-0000-0000-000000000001'$$);
select rls_test.ok('super admin promotes user to manager', :SA::uuid,
  $$update public.profiles set role_id=(select id from public.roles where code='manager') where id='00000000-0000-0000-0000-000000000006'$$);
select rls_test.denied('nobody inserts profiles via API', :SA::uuid,
  $$insert into public.profiles (id, email) values (gen_random_uuid(), 'x@y.z')$$);

-- ---------------------------------------------------------------------------
-- Role matrix
-- ---------------------------------------------------------------------------
select rls_test.denied('manager cannot change role matrix', :MGR::uuid,
  $$insert into public.role_permissions (role_id, permission_id)
    select r.id, p.id from public.roles r, public.permissions p where r.code='dispatch_entry' and p.code='users.manage'$$);
select rls_test.ok('super admin grants permission', :SA::uuid,
  $$insert into public.role_permissions (role_id, permission_id)
    select r.id, p.id from public.roles r, public.permissions p where r.code='dispatch_entry' and p.code='machines.view'$$);
select rls_test.eq('dispatch now sees machines', rls_test.count_as(:DISP::uuid, 'select 1 from public.machines'), 8);
select rls_test.ok('super admin revokes permission', :SA::uuid,
  $$delete from public.role_permissions where role_id=(select id from public.roles where code='dispatch_entry') and permission_id=(select id from public.permissions where code='machines.view')$$);
select rls_test.eq('dispatch no longer sees machines', rls_test.count_as(:DISP::uuid, 'select 1 from public.machines'), 0);

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
select rls_test.denied('manager cannot change settings', :MGR::uuid,
  $$update public.application_settings set value='"x"' where key='company.gstin'$$);
select rls_test.ok('super admin changes settings', :SA::uuid,
  $$update public.application_settings set value='"27ABCDE1234F1Z5"' where key='company.gstin'$$);

select rls_test.eq('production user can read environment flag', rls_test.count_as(:PROD::uuid, $$select 1 from public.application_settings where key='app.environment'$$), 1);
select rls_test.eq('production user cannot read other settings', rls_test.count_as(:PROD::uuid, $$select 1 from public.application_settings where key='company.gstin'$$), 0);
select rls_test.eq('no-role user cannot read environment flag', rls_test.count_as('00000000-0000-0000-0000-000000000099'::uuid, $$select 1 from public.application_settings$$), 0);

-- ---------------------------------------------------------------------------
-- Audit logs
-- ---------------------------------------------------------------------------
select rls_test.eq('audit has customer insert by planner',
  (select count(*) from public.audit_logs where module='customers' and action='INSERT' and user_id=:PLAN::uuid and username='Planner'), 1);
select rls_test.eq('audit update records changed field',
  (select count(*) from public.audit_logs where module='customers' and action='UPDATE' and changed_fields = array['payment_terms']), 1);
select rls_test.eq('planner cannot read audit', rls_test.count_as(:PLAN::uuid, 'select 1 from public.audit_logs'), 0);
select rls_test.eq('manager can read audit', (rls_test.count_as(:MGR::uuid, 'select 1 from public.audit_logs') > 0)::int, 1);
select rls_test.denied('super admin cannot update audit', :SA::uuid,
  $$update public.audit_logs set username='x'$$);
select rls_test.denied('super admin cannot delete audit', :SA::uuid,
  $$delete from public.audit_logs$$);
select rls_test.denied('super admin cannot insert audit', :SA::uuid,
  $$insert into public.audit_logs (action, module) values ('INSERT','fake')$$);
select rls_test.ok('manager logs password reset event', :MGR::uuid,
  $$select public.log_user_admin_event('00000000-0000-0000-0000-000000000004', 'PASSWORD_RESET')$$);
select rls_test.eq('password reset recorded', (select count(*) from public.audit_logs where action='PASSWORD_RESET' and record_id='00000000-0000-0000-0000-000000000004' and user_id=:MGR::uuid), 1);
select rls_test.denied('planner cannot log admin event', :PLAN::uuid,
  $$select public.log_user_admin_event('00000000-0000-0000-0000-000000000004', 'PASSWORD_RESET')$$);
do $$ begin
  begin
    delete from public.audit_logs;  -- even as owner
    insert into rls_test.results(name, passed, detail) values ('owner cannot delete audit', false, 'deleted');
  exception when others then
    insert into rls_test.results(name, passed, detail) values ('owner cannot delete audit', true, sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Helper RPC
-- ---------------------------------------------------------------------------
select rls_test.eq('dispatch permission count', rls_test.count_as(:DISP::uuid, 'select public.get_my_permissions()'), 13);  -- Phase 4 adds transport.view and transport.manage; Phase 7 adds sales.view
select rls_test.eq('super admin has all permissions', rls_test.count_as(:SA::uuid, 'select public.get_my_permissions()'), (select count(*) from public.permissions));

-- ---------------------------------------------------------------------------
\set QUIET off
\echo
\echo ===== RLS TEST RESULTS =====
select n, case when passed then 'PASS' else 'FAIL' end as result, name, left(detail, 90) as detail
from rls_test.results order by n;
select count(*) filter (where passed) as passed, count(*) filter (where not passed) as failed from rls_test.results;
rollback;
