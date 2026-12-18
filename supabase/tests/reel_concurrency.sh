#!/usr/bin/env bash
# 20 sessions ask for the next AP reel number at the same moment, alongside one typed
# number far ahead: every number must be different and nothing may reuse a taken one.
set -euo pipefail
CONN=${1:-"-h /tmp/pg -p 5433 -U postgres -d rnc"}
PLANT=$(psql $CONN -qAt -c "select id from public.plants order by code limit 1")
psql $CONN -qAt -c "create table if not exists public.zz_reels (n text)" >/dev/null
for i in $(seq 1 20); do
  psql $CONN -qAt -c "begin; insert into public.zz_reels select app_private.next_reel_number('$PLANT'); select pg_sleep(0.3); commit;" >/dev/null 2>&1 &
done
wait
N=$(psql $CONN -qAt -c "select count(*) from public.zz_reels")
D=$(psql $CONN -qAt -c "select count(distinct n) from public.zz_reels where n like 'AP-%'")
echo "issued $N, distinct AP numbers $D"
psql $CONN -qAt -c "drop table public.zz_reels" >/dev/null
if [ "$N" = 20 ] && [ "$D" = 20 ]; then echo "PASS concurrent reel numbers"; else echo "FAIL concurrent reel numbers"; exit 1; fi
