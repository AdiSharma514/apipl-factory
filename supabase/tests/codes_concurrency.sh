#!/usr/bin/env bash
# 20 sessions create customers at the same moment without codes: every code must be different.
set -euo pipefail
CONN=${1:-"-h /tmp/pg -p 5433 -U postgres -d rcc"}
for i in $(seq 1 20); do
  psql $CONN -qAt -c "begin; insert into public.customers (customer_name) values ('Parallel $i'); select pg_sleep(0.3); commit;" >/dev/null 2>&1 &
done
wait
N=$(psql $CONN -qAt -c "select count(*) from public.customers where customer_name like 'Parallel %'")
D=$(psql $CONN -qAt -c "select count(distinct customer_code) from public.customers where customer_name like 'Parallel %'")
echo "created $N, distinct codes $D"
if [ "$N" = 20 ] && [ "$D" = 20 ]; then echo "PASS concurrent code generation"; else echo "FAIL concurrent code generation"; exit 1; fi
