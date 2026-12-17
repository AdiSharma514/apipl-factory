#!/usr/bin/env bash
# Phase 6 with real database sessions:
#  1. Two store keepers issue 400 kg each of the same 600 kg reel at the same moment.
#     Expected: one issue succeeds, the other is refused. Never 800 kg issued from 600.
#  2. Two store keepers receive two GRNs of 600 kg each on a PO line of 1,000 kg at once.
#     Expected: one is received, the other is refused for exceeding the PO quantity.
# Usage: inventory_concurrency.sh "<psql connection args>"  (scratch DB with shim + all migrations)
set -euo pipefail
CONN=${1:-"-h /tmp/pg -p 5433 -U postgres -d p6c"}
P="psql $CONN -v ON_ERROR_STOP=1 -qAt"
S1=00000000-0000-0000-0000-0000000000e1
S2=00000000-0000-0000-0000-0000000000e2
$P <<SQL
insert into auth.users (id, email, raw_user_meta_data) values ('$S1', 's1@c.test', '{"full_name":"S1"}'), ('$S2', 's2@c.test', '{"full_name":"S2"}');
update public.profiles set role_id = (select id from public.roles where code = 'manager'), plant_id = (select id from public.plants where code = 'P01') where id in ('$S1', '$S2');
insert into public.customers (customer_code, customer_name) values ('CC-6', 'Concurrency Co');
insert into public.products (product_code, product_name, customer_id, ply, product_type) select 'CC6-P', 'CC Box', id, 3, 'box' from public.customers where customer_code = 'CC-6';
insert into public.operators (plant_id, employee_id, employee_name) select id, 'CC6-OP', 'Op' from public.plants where code = 'P01';
set role authenticated;
select set_config('request.jwt.claim.sub', '$S1', false);
do \$\$
declare oid uuid; iid uuid; jid uuid; op uuid; sup uuid; mat uuid; po uuid;
begin
  oid := public.save_sales_order(null, jsonb_build_object('customer_id', (select id from public.customers where customer_code = 'CC-6'), 'customer_po_number', 'CC6'),
           jsonb_build_array(jsonb_build_object('product_id', (select id from public.products where product_code = 'CC6-P'), 'ordered_quantity', 1000)));
  perform public.set_order_status(oid, 'confirmed');
  select id into iid from public.order_items where sales_order_id = oid;
  perform public.create_production_jobs(iid, '[{"planned_quantity": 1000}]');
  select id into jid from public.production_jobs where order_item_id = iid;
  perform public.save_job_route(jid, (select jsonb_build_array(jsonb_build_object('process_id', id)) from public.processes where process_code = 'CORR'));
  perform public.set_job_status(jid, 'ready_for_planning');
  select id into op from public.job_operations where production_job_id = jid;
  perform public.assign_operation(op, (select id from public.machines where machine_code = 'CORR-01'), (select id from public.operators where employee_id = 'CC6-OP'), now() + interval '40 days', now() + interval '40 days 2 hours');
  perform public.set_job_status(jid, 'planned');
  mat := public.save_material(null, '{"material_code": "CC-KP", "material_name": "Kraft", "category": "kraft_paper", "gsm": 150}');
  perform public.receive_material(jsonb_build_object('material_id', mat, 'lot_number', 'CC-REEL', 'quantity', 600, 'rate', 40));
  sup := public.save_supplier(null, '{"supplier_name": "Concurrent Mill"}');
  po := public.save_purchase_order(null, jsonb_build_object('supplier_id', sup), jsonb_build_array(jsonb_build_object('material_id', mat, 'quantity', 1000, 'rate', 40, 'gsm', 150, 'reel_width_mm', 1000)));
  perform public.po_action(po, 'submit');
  perform public.po_action(po, 'approve');
  perform public.save_grn(null, jsonb_build_object('po_id', po, 'invoice_number', 'INV-A'),
    jsonb_build_array(jsonb_build_object('po_item_id', (select id from public.purchase_order_items where po_id = po), 'reels', '[{"gross_weight": 600}]'::jsonb)));
  perform public.save_grn(null, jsonb_build_object('po_id', po, 'invoice_number', 'INV-B'),
    jsonb_build_array(jsonb_build_object('po_item_id', (select id from public.purchase_order_items where po_id = po), 'reels', '[{"gross_weight": 600}]'::jsonb)));
end \$\$;
SQL
JOB=$($P -c "select id from public.production_jobs limit 1")
LOT=$($P -c "select id from public.material_lots where lot_number = 'CC-REEL'")
G1=$($P -c "select id from public.goods_receipts where invoice_number = 'INV-A'")
G2=$($P -c "select id from public.goods_receipts where invoice_number = 'INV-B'")

run() { psql $CONN -qAt -v ON_ERROR_STOP=1 2>&1 <<SQL || true
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', '$1', true);
select 'OK ' || ($2)::text;
select pg_sleep($3);
commit;
SQL
}
FAIL=0

ISSUE="public.issue_material(jsonb_build_object('production_job_id', '$JOB', 'items', jsonb_build_array(jsonb_build_object('lot_id', '$LOT', 'quantity', 400))))"
run $S1 "$ISSUE" 2 > /tmp/ic_a.out &
sleep 0.5
run $S2 "$ISSUE" 0 > /tmp/ic_b.out &
wait
echo "issue A: $(grep -oE '^OK|ERROR:.{0,90}' /tmp/ic_a.out | head -1)"
echo "issue B: $(grep -oE '^OK|ERROR:.{0,90}' /tmp/ic_b.out | head -1)"
ST=$($P -c "select sum(quantity) from public.material_transactions where lot_id = '$LOT' and bucket = 'store'")
FL=$($P -c "select sum(quantity) from public.material_transactions where lot_id = '$LOT' and bucket = 'floor'")
echo "reel in store $ST, on floor $FL"
if [ "$ST" = "200.000" ] && [ "$FL" = "400.000" ]; then echo "PASS concurrent issue: reel never oversold"; else echo "FAIL concurrent issue"; FAIL=1; fi

run $S1 "public.receive_grn('$G1')" 2 > /tmp/ic_c.out &
sleep 0.5
run $S2 "public.receive_grn('$G2')" 0 > /tmp/ic_d.out &
wait
echo "GRN A: $(grep -oE '^OK|ERROR:.{0,90}' /tmp/ic_c.out | head -1)"
echo "GRN B: $(grep -oE '^OK|ERROR:.{0,90}' /tmp/ic_d.out | head -1)"
RC=$($P -c "select count(*) from public.goods_receipts where status = 'received'")
if [ "$RC" = "1" ]; then echo "PASS concurrent GRN: PO quantity never exceeded"; else echo "FAIL concurrent GRN ($RC received)"; FAIL=1; fi
exit $FAIL
