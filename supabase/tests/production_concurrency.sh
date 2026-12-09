#!/usr/bin/env bash
# Scenario 3 with two real database sessions: both try to move the same WIP at
# the same moment. Exactly one may succeed; the ledger must never go negative.
# Usage: production_concurrency.sh "<psql connection args>"   (needs a scratch database
# with tests/supabase_shim.sql + all migrations applied; it is modified)
set -euo pipefail
CONN=${1:-"-h /tmp/pg -p 5433 -U postgres -d p3c"}
P="psql $CONN -v ON_ERROR_STOP=1 -qAt"

$P <<'SQL'
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000c1', 'mgr-c@t.test', '{"full_name":"Mgr C"}'),
  ('00000000-0000-0000-0000-0000000000c2', 'prod-c@t.test', '{"full_name":"Prod C"}'),
  ('00000000-0000-0000-0000-0000000000c3', 'prod-d@t.test', '{"full_name":"Prod D"}');
update public.profiles set role_id = (select id from public.roles where code = 'manager') where id = '00000000-0000-0000-0000-0000000000c1';
update public.profiles set role_id = (select id from public.roles where code = 'production_entry') where id in ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000c3');
insert into public.customers (customer_code, customer_name) values ('CC-1', 'Concurrency Customer');
insert into public.products (product_code, product_name, customer_id, ply, product_type) select 'CC-P', 'CC Box', id, 3, 'box' from public.customers where customer_code = 'CC-1';
insert into public.operators (plant_id, employee_id, employee_name) select id, 'CC-OP', 'CC Operator' from public.plants where code = 'P01';

set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', false);
do $$
declare oid uuid; iid uuid; jid uuid; o record;
begin
  oid := public.save_sales_order(null, jsonb_build_object('customer_id', (select id from public.customers where customer_code = 'CC-1'), 'customer_po_number', 'CC-PO'),
           jsonb_build_array(jsonb_build_object('product_id', (select id from public.products where product_code = 'CC-P'), 'ordered_quantity', 1000)));
  perform public.set_order_status(oid, 'confirmed');
  select id into iid from public.order_items where sales_order_id = oid;
  perform public.create_production_jobs(iid, '[{"planned_quantity": 1000}]');
  select id into jid from public.production_jobs where order_item_id = iid;
  perform public.save_job_route(jid, (select jsonb_agg(jsonb_build_object('process_id', id) order by sequence_no) from public.processes where process_code in ('CORR', 'PRN')));
  perform public.set_job_status(jid, 'ready_for_planning');
  for o in select x.id, x.operation_sequence from public.job_operations x where x.production_job_id = jid order by 2 loop
    perform public.assign_operation(o.id, (select id from public.machines where machine_code = case o.operation_sequence when 1 then 'CORR-01' else 'PRN-01' end),
      (select id from public.operators where employee_id = 'CC-OP'), now() + interval '30 days' + o.operation_sequence * interval '3 hours',
      now() + interval '30 days' + o.operation_sequence * interval '3 hours' + interval '2 hours');
  end loop;
  perform public.set_job_status(jid, 'planned');
  perform public.submit_production_entry(jsonb_build_object('job_operation_id', (select id from public.job_operations where production_job_id = jid and operation_sequence = 1), 'gross_quantity', 1000));
end $$;
SQL

SRC=$($P -c "select o.id from public.job_operations o join public.production_jobs j on j.id = o.production_job_id join public.sales_orders s on s.id = j.sales_order_id where s.customer_po_number = 'CC-PO' and o.operation_sequence = 1")
echo "source op: $SRC  (1000 accepted WIP available)"

run() { # user, sleep-before-commit
  psql $CONN -qAt -v ON_ERROR_STOP=1 2>&1 <<SQL || true
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '$1', true);
select 'OK ' || (public.transfer_wip(jsonb_build_object('from_operation_id', '$SRC', 'quantity', 800))->>'transfer_number');
select pg_sleep($2);
commit;
SQL
}
run 00000000-0000-0000-0000-0000000000c2 2 > /tmp/cc_a.out &
sleep 0.5
run 00000000-0000-0000-0000-0000000000c3 0 > /tmp/cc_b.out &
wait
echo "session A: $(grep -E 'OK|ERROR' /tmp/cc_a.out | head -1)"
echo "session B: $(grep -E 'OK|ERROR' /tmp/cc_b.out | head -1)"
OKS=$(cat /tmp/cc_a.out /tmp/cc_b.out | grep -c '^OK' || true)
BAL=$($P -c "select sum(quantity) from public.wip_transactions where job_operation_id = '$SRC' and bucket = 'output'")
echo "successful transfers: $OKS, remaining WIP at source: $BAL"
if [ "$OKS" = "1" ] && [ "$BAL" = "200.000" ]; then echo "PASS concurrent double transfer prevented"; else echo "FAIL"; exit 1; fi
