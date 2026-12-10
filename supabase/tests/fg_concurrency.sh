#!/usr/bin/env bash
# Phase 4 test 7 with two real database sessions: two managers approve two dispatch orders
# that both need 3,000 of the same 4,900 finished goods at the same moment.
# Expected: one reserves 3,000, the other is refused with the shortage. Never 6,000 reserved.
# Usage: fg_concurrency.sh "<psql connection args>"  (scratch DB with shim + all migrations)
set -euo pipefail
CONN=${1:-"-h /tmp/pg -p 5433 -U postgres -d p4c"}
P="psql $CONN -v ON_ERROR_STOP=1 -qAt"
M1=00000000-0000-0000-0000-0000000000d1
M2=00000000-0000-0000-0000-0000000000d2
$P <<SQL
insert into auth.users (id, email, raw_user_meta_data) values ('$M1', 'm1@c.test', '{"full_name":"M1"}'), ('$M2', 'm2@c.test', '{"full_name":"M2"}');
update public.profiles set role_id = (select id from public.roles where code = 'manager') where id in ('$M1', '$M2');
insert into public.customers (customer_code, customer_name) values ('CC-4', 'Concurrency Co');
insert into public.products (product_code, product_name, customer_id, ply, product_type) select 'CC4-P', 'CC Box', id, 3, 'box' from public.customers where customer_code = 'CC-4';
insert into public.operators (plant_id, employee_id, employee_name) select id, 'CC4-OP', 'Op' from public.plants where code = 'P01';
set role authenticated;
select set_config('request.jwt.claim.sub', '$M1', false);
do \$\$
declare oid uuid; iid uuid; jid uuid; op uuid; d1 uuid; d2 uuid;
begin
  oid := public.save_sales_order(null, jsonb_build_object('customer_id', (select id from public.customers where customer_code = 'CC-4'), 'customer_po_number', 'CC4'),
           jsonb_build_array(jsonb_build_object('product_id', (select id from public.products where product_code = 'CC4-P'), 'ordered_quantity', 6000)));
  perform public.set_order_status(oid, 'confirmed');
  select id into iid from public.order_items where sales_order_id = oid;
  perform public.create_production_jobs(iid, '[{"planned_quantity": 5000}]');
  select id into jid from public.production_jobs where order_item_id = iid;
  perform public.save_job_route(jid, (select jsonb_build_array(jsonb_build_object('process_id', id)) from public.processes where process_code = 'CORR'));
  perform public.set_job_status(jid, 'ready_for_planning');
  select id into op from public.job_operations where production_job_id = jid;
  perform public.assign_operation(op, (select id from public.machines where machine_code = 'CORR-01'), (select id from public.operators where employee_id = 'CC4-OP'), now() + interval '40 days', now() + interval '40 days 2 hours');
  perform public.set_job_status(jid, 'planned');
  perform public.submit_production_entry(jsonb_build_object('job_operation_id', op, 'gross_quantity', 5000, 'rejected_quantity', 100));
  perform public.complete_operation(op, 'done');
  perform public.approve_fg_receipt((select id from public.fg_receipts where production_job_id = jid), 4900, 0, (select id from public.fg_storage_locations where location_code = 'FG-AREA-01'));
  d1 := public.save_dispatch_order(null, jsonb_build_object('sales_order_id', oid, 'planned_dispatch_date', current_date), jsonb_build_array(jsonb_build_object('order_item_id', iid, 'planned_quantity', 3000)));
  d2 := public.save_dispatch_order(null, jsonb_build_object('sales_order_id', oid, 'planned_dispatch_date', current_date), jsonb_build_array(jsonb_build_object('order_item_id', iid, 'planned_quantity', 3000)));
end \$\$;
SQL
D1=$($P -c "select id from public.dispatch_orders order by dispatch_number limit 1")
D2=$($P -c "select id from public.dispatch_orders order by dispatch_number desc limit 1")
run() { psql $CONN -qAt -v ON_ERROR_STOP=1 2>&1 <<SQL || true
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '$1', true);
select 'OK ' || public.approve_dispatch_order('$2')::text;
select pg_sleep($3);
commit;
SQL
}
run $M1 $D1 2 > /tmp/fgc_a.out &
sleep 0.5
run $M2 $D2 0 > /tmp/fgc_b.out &
wait
echo "manager 1: $(grep -oE '^OK|ERROR:.{0,80}' /tmp/fgc_a.out | head -1)"
echo "manager 2: $(grep -oE '^OK|ERROR:.{0,80}' /tmp/fgc_b.out | head -1)"
RES=$($P -c "select sum(quantity) from public.fg_transactions where stock_status = 'reserved'")
AV=$($P -c "select sum(quantity) from public.fg_transactions where stock_status = 'available'")
echo "reserved $RES, available $AV"
if [ "$RES" = "3000.000" ] && [ "$AV" = "1900.000" ]; then echo "PASS concurrent reservation: no double reservation"; else echo FAIL; exit 1; fi
