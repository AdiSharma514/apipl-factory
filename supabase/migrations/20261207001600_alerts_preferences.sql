-- =============================================================================
-- APIPL — Phase 5, part 4: rejection reasons, management alerts, dashboard
-- preferences and analytics refresh log.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Rejection reasons (optional breakdown of an entry's rejected quantity)
-- -----------------------------------------------------------------------------
create table public.production_entry_rejections (
  id                   uuid primary key default gen_random_uuid(),
  production_entry_id  uuid not null references public.production_entries (id) on delete restrict,
  reason               public.rejection_reason not null,
  quantity             numeric(14, 3) not null check (quantity > 0),
  remarks              text,
  recorded_at          timestamptz not null default now(),
  recorded_by          uuid references public.profiles (id) on delete set null,
  recorded_by_name     text
);
create unique index production_entry_rejections_key on public.production_entry_rejections (production_entry_id, reason);

-- reasons = [{reason, quantity}]; total may not exceed the entry's rejected quantity.
-- First classification: anyone who records production. Re-classification: production approvers.
create or replace function public.record_rejection_reasons(p_entry_id uuid, p_reasons jsonb, p_remarks text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e public.production_entries%rowtype;
  tot numeric;
begin
  perform app_private.require_permission('production.entry');
  select * into e from public.production_entries where id = p_entry_id for update;
  if not found or not public.can_access_plant(e.plant_id) then raise exception 'Production entry not found.'; end if;
  if e.entry_type <> 'production' then raise exception 'Reasons are recorded on the original production entry.'; end if;
  if e.rejected_quantity <= 0 then raise exception 'Entry % has no rejected quantity.', e.entry_number; end if;
  if jsonb_typeof(p_reasons) <> 'array' then raise exception 'Reasons must be a list.'; end if;
  select coalesce(sum((r->>'quantity')::numeric), 0) into tot from jsonb_array_elements(p_reasons) r where coalesce((r->>'quantity')::numeric, 0) > 0;
  if tot > e.rejected_quantity then
    raise exception 'Reasons add up to %, but only % was rejected on %.', app_private.fmt_qty(tot), app_private.fmt_qty(e.rejected_quantity), e.entry_number;
  end if;
  if exists (select 1 from public.production_entry_rejections where production_entry_id = e.id) then
    if not public.has_permission('production.approve') then
      raise exception 'Rejection reasons for % are already recorded. A manager can change them.', e.entry_number;
    end if;
    delete from public.production_entry_rejections where production_entry_id = e.id;
  end if;
  insert into public.production_entry_rejections (production_entry_id, reason, quantity, remarks, recorded_by, recorded_by_name)
  select e.id, (r->>'reason')::public.rejection_reason, sum((r->>'quantity')::numeric), nullif(trim(p_remarks), ''), auth.uid(), app_private.current_username()
    from jsonb_array_elements(p_reasons) r where coalesce((r->>'quantity')::numeric, 0) > 0
   group by (r->>'reason')::public.rejection_reason;
end;
$$;

create or replace function public.analytics_rejection_reasons(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (reason text, quantity numeric, entries bigint, rejected_total numeric, unclassified numeric)
language plpgsql stable security definer set search_path = '' as $$
declare f jsonb := coalesce(p_filters, '{}'::jsonb);
begin
  perform app_private.require_any(array['analytics.production', 'analytics.control_tower']);
  return query
  with es as (
    select e.id, e.rejected_quantity,
           -- net rejected after adjustments / reversals of this entry
           e.rejected_quantity + coalesce((select sum(c.rejected_quantity) from public.production_entries c
                                            where c.reference_entry_id = e.id and c.entry_status = 'posted'), 0) as net_rej
      from public.production_entries e
      join public.job_operations o on o.id = e.job_operation_id
      join public.production_jobs j on j.id = e.production_job_id
     where e.entry_type = 'production' and e.entry_status = 'posted' and e.entry_date between p_from and p_to and public.can_access_plant(e.plant_id)
       and (f->>'machine_id' is null or e.machine_id = (f->>'machine_id')::uuid)
       and (f->>'process_id' is null or o.process_id = (f->>'process_id')::uuid)
       and (f->>'shift_id' is null or e.shift_id = (f->>'shift_id')::uuid)
       and (f->>'customer_id' is null or j.customer_id = (f->>'customer_id')::uuid)
       and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)
       and (f->>'job_id' is null or j.id = (f->>'job_id')::uuid)
  ), cls as (
    select r.reason::text as reason, sum(least(r.quantity, greatest(es.net_rej, 0))) as q, count(distinct es.id) as n
      from public.production_entry_rejections r join es on es.id = r.production_entry_id group by r.reason
  ), tot as (
    select coalesce(sum(greatest(es.net_rej, 0)), 0) as t from es
  )
  select cls.reason, cls.q, cls.n, (select t from tot), greatest((select t from tot) - (select coalesce(sum(q), 0) from cls), 0)
    from cls
  union all
  select 'unclassified', greatest((select t from tot) - (select coalesce(sum(q), 0) from cls), 0), null::bigint, (select t from tot),
         greatest((select t from tot) - (select coalesce(sum(q), 0) from cls), 0)
   where (select t from tot) - (select coalesce(sum(q), 0) from cls) > 0
   order by 2 desc;
end;
$$;

-- -----------------------------------------------------------------------------
-- Management alerts
-- -----------------------------------------------------------------------------
create table public.management_alert_rules (
  alert_type      text primary key,
  label           text not null,
  description     text not null,
  is_enabled      boolean not null default true,
  threshold       numeric(14, 2) not null,
  threshold_unit  text not null,
  min_quantity    numeric(14, 2),
  severity        text not null default 'warning' check (severity in ('info', 'warning', 'critical')),
  assigned_to     uuid references public.profiles (id) on delete set null,
  sort_order      integer not null default 100,
  updated_at      timestamptz not null default now(),
  updated_by      uuid references public.profiles (id) on delete set null
);

insert into public.management_alert_rules (alert_type, label, description, threshold, threshold_unit, min_quantity, severity, sort_order) values
  ('production_below_target', 'Production below target', 'Previous production day: accepted output below this % of the scheduled quantity', 85, '% achievement', null, 'warning', 10),
  ('machine_breakdown', 'Machine breakdown', 'A breakdown has been open for at least this many minutes', 0, 'minutes open', null, 'critical', 20),
  ('excessive_downtime', 'Excessive machine downtime', 'Downtime on a machine today exceeds this many minutes (maintenance excluded)', 60, 'minutes per day', null, 'warning', 30),
  ('high_rejection', 'High rejection', 'Rejection on a machine today or yesterday above this % (only when gross output is at least the minimum quantity)', 3, '% rejection', 100, 'warning', 40),
  ('job_delayed', 'Job delayed', 'Job past its expected completion / delivery date or a machine schedule end', 0, 'days late', null, 'warning', 50),
  ('excessive_wip', 'Excessive WIP', 'WIP at one process above this quantity', 10000, 'pieces at a process', null, 'warning', 60),
  ('fg_ageing', 'Finished goods ageing', 'Finished goods lot in store longer than this many days', 30, 'days in store', null, 'info', 70),
  ('stock_shortage', 'Stock shortage for dispatch', 'Approved dispatch item without enough reserved / loaded stock', 0, 'pieces short', null, 'warning', 80),
  ('dispatch_overdue', 'Dispatch past planned date', 'Dispatch order not dispatched by its planned date', 0, 'days late', null, 'warning', 90),
  ('cost_overrun', 'Cost overrun', 'Actual cost per box above the estimate by more than this %', 10, '% over estimate', null, 'warning', 100),
  ('material_wastage', 'Paper wastage above threshold', 'Actual kraft paper used above the theoretical requirement by more than this % (last 30 days)', 8, '% wastage', null, 'warning', 110),
  ('loading_delay', 'Vehicle loading delay', 'Loading running (or loaded and not dispatched) for more than this many minutes', 180, 'minutes', null, 'warning', 120)
on conflict do nothing;

create table public.management_alerts (
  id                  uuid primary key default gen_random_uuid(),
  alert_number        text not null,
  plant_id            uuid not null references public.plants (id) on delete restrict,
  alert_type          text not null references public.management_alert_rules (alert_type) on delete restrict,
  severity            text not null check (severity in ('info', 'warning', 'critical')),
  title               text not null,
  description         text,
  dedupe_key          text not null,
  machine_id          uuid references public.machines (id) on delete set null,
  process_id          uuid references public.processes (id) on delete set null,
  production_job_id   uuid references public.production_jobs (id) on delete set null,
  sales_order_id      uuid references public.sales_orders (id) on delete set null,
  dispatch_order_id   uuid references public.dispatch_orders (id) on delete set null,
  loading_session_id  uuid references public.loading_sessions (id) on delete set null,
  related_label       text,
  link                text,
  metric_value        numeric(16, 2),
  threshold           numeric(14, 2),
  triggered_at        timestamptz not null default now(),
  last_seen_at        timestamptz not null default now(),
  status              public.alert_status not null default 'open',
  assigned_to         uuid references public.profiles (id) on delete set null,
  acknowledged_by     uuid references public.profiles (id) on delete set null,
  acknowledged_at     timestamptz,
  resolution_notes    text,
  resolved_by         uuid references public.profiles (id) on delete set null,
  resolved_at         timestamptz,
  auto_resolved       boolean not null default false,
  updated_at          timestamptz not null default now()
);
create unique index management_alerts_number_key on public.management_alerts (alert_number);
-- one active alert per condition
create unique index management_alerts_active_key on public.management_alerts (dedupe_key) where status in ('open', 'acknowledged', 'in_progress');
create index management_alerts_status_idx on public.management_alerts (plant_id, status, triggered_at desc);

create table public.analytics_refresh_logs (
  id            bigint generated always as identity primary key,
  plant_id      uuid references public.plants (id) on delete cascade,
  kind          text not null,
  started_at    timestamptz not null default clock_timestamp(),
  finished_at   timestamptz,
  details       jsonb,
  triggered_by  uuid
);
create index analytics_refresh_logs_kind_idx on public.analytics_refresh_logs (kind, started_at desc);

-- System evaluation runs the analytics queries for the whole plant regardless of
-- the caller's analytics rights (the alerts themselves are still filtered by RLS).
create or replace function app_private.require_any(codes text[])
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(current_setting('app.analytics_eval', true), '') = 'on' then return; end if;
  if auth.uid() is null or not exists (select 1 from unnest(codes) c where public.has_permission(c)) then
    raise exception 'You do not have permission to view this (%).', array_to_string(codes, ' or ') using errcode = '42501';
  end if;
end;
$$;

create or replace function public.raise_management_alerts(p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  pl uuid := app_private.my_plant();
  t0 time := app_private.day_start_time(app_private.my_plant());
  today date := ((now() at time zone 'Asia/Kolkata') - app_private.day_start_time(app_private.my_plant()))::date;
  last_run timestamptz;
  log_id bigint;
  created int := 0;
  resolved int := 0;
  rr record;
  rule jsonb;
begin
  perform app_private.require_permission('alerts.view');
  perform pg_advisory_xact_lock(hashtext('apipl.management_alerts'));
  select max(l.finished_at) into last_run from public.analytics_refresh_logs l where l.kind = 'alerts' and l.plant_id = pl;
  if not p_force and last_run > now() - interval '5 minutes' then
    return jsonb_build_object('skipped', true, 'last_run', last_run);
  end if;
  insert into public.analytics_refresh_logs (plant_id, kind, triggered_by) values (pl, 'alerts', auth.uid()) returning id into log_id;
  perform set_config('app.analytics_eval', 'on', true);
  select jsonb_object_agg(r.alert_type, to_jsonb(r)) into rule from public.management_alert_rules r;

  create temp table if not exists pg_temp.alert_candidates (
    alert_type text, dedupe_key text, title text, description text, machine_id uuid, process_id uuid, production_job_id uuid,
    sales_order_id uuid, dispatch_order_id uuid, loading_session_id uuid, related_label text, link text, metric_value numeric, threshold numeric
  ) on commit drop;
  delete from pg_temp.alert_candidates;

  -- 1 production below target (previous production day)
  if (rule->'production_below_target'->>'is_enabled')::boolean then
    insert into pg_temp.alert_candidates
    select 'production_below_target', 'prod_target:' || s.period_start, format('Production %s%% of target on %s', s.achievement_pct, to_char(s.period_start, 'DD-Mon')),
           format('Accepted %s against %s scheduled (gross %s, rejected %s).', trim(to_char(s.accepted, 'FM99,99,99,990')), trim(to_char(s.planned, 'FM99,99,99,990')),
                  trim(to_char(s.gross, 'FM99,99,99,990')), trim(to_char(s.rejected, 'FM99,99,99,990'))),
           null, null, null, null, null, null, to_char(s.period_start, 'DD-Mon-YYYY'),
           '/analytics/production?from=' || s.period_start || '&to=' || s.period_start, s.achievement_pct, (rule->'production_below_target'->>'threshold')::numeric
      from public.analytics_production_summary(today - 1, today - 1, '{}'::jsonb, 'day') s
     where s.planned > 0 and s.achievement_pct < (rule->'production_below_target'->>'threshold')::numeric;
  end if;

  -- 2 machine breakdown (open)
  if (rule->'machine_breakdown'->>'is_enabled')::boolean then
    insert into pg_temp.alert_candidates
    select 'machine_breakdown', 'breakdown:' || d.id, format('%s breakdown (%s)', m.machine_code, coalesce(d.category::text, 'other')),
           format('%s — %s. Open for %s min.', d.downtime_number, d.reason, round((extract(epoch from (now() - d.started_at)) / 60)::numeric)),
           d.machine_id, m.process_id, d.production_job_id, null, null, null, m.machine_code || ' — ' || m.machine_name,
           '/production/downtime', round((extract(epoch from (now() - d.started_at)) / 60)::numeric, 0), (rule->'machine_breakdown'->>'threshold')::numeric
      from public.downtime_entries d join public.machines m on m.id = d.machine_id
     where d.ended_at is null and d.kind = 'breakdown' and d.plant_id = pl
       and extract(epoch from (now() - d.started_at)) / 60 >= (rule->'machine_breakdown'->>'threshold')::numeric;
  end if;

  -- 3 excessive downtime today
  if (rule->'excessive_downtime'->>'is_enabled')::boolean then
    insert into pg_temp.alert_candidates
    select 'excessive_downtime', 'downtime:' || x.machine_id || ':' || today, format('%s down %s min today', x.machine_code, round(sum(x.minutes_in_period))),
           format('%s downtime events today (maintenance excluded).', count(*)), x.machine_id, max(x.process_id::text)::uuid, null, null, null, null,
           x.machine_code || ' — ' || x.machine_name, '/analytics/downtime?from=' || today || '&to=' || today || '&machine=' || x.machine_id,
           round(sum(x.minutes_in_period), 0), (rule->'excessive_downtime'->>'threshold')::numeric
      from public.analytics_downtime_events(today, today, '{}'::jsonb) x
     where x.kind <> 'maintenance'
     group by x.machine_id, x.machine_code, x.machine_name
    having sum(x.minutes_in_period) > (rule->'excessive_downtime'->>'threshold')::numeric;
  end if;

  -- 4 high rejection (today and yesterday)
  if (rule->'high_rejection'->>'is_enabled')::boolean then
    insert into pg_temp.alert_candidates
    select 'high_rejection', 'rejection:' || x.machine_id || ':' || x.entry_date,
           format('%s rejection %s%% on %s', x.machine_code, round(sum(x.rejected) / sum(x.gross) * 100, 1), to_char(x.entry_date, 'DD-Mon')),
           format('Rejected %s of %s gross.', trim(to_char(sum(x.rejected), 'FM99,99,99,990')), trim(to_char(sum(x.gross), 'FM99,99,99,990'))),
           x.machine_id, null, null, null, null, null, x.machine_code || ' — ' || x.machine_name,
           '/analytics/quality?from=' || x.entry_date || '&to=' || x.entry_date || '&machine=' || x.machine_id,
           round(sum(x.rejected) / sum(x.gross) * 100, 2), (rule->'high_rejection'->>'threshold')::numeric
      from public.analytics_production_facts(today - 1, today, '{}'::jsonb) x
     group by x.machine_id, x.machine_code, x.machine_name, x.entry_date
    having sum(x.gross) >= coalesce((rule->'high_rejection'->>'min_quantity')::numeric, 0) and sum(x.gross) > 0
       and sum(x.rejected) / sum(x.gross) * 100 > (rule->'high_rejection'->>'threshold')::numeric;
  end if;

  -- 5 job delayed
  if (rule->'job_delayed'->>'is_enabled')::boolean then
    insert into pg_temp.alert_candidates
    select 'job_delayed', 'job_delay:' || x.production_job_id, format('Job %s delayed %s day(s)', x.job_number, x.delay_days),
           format('%s · %s · at %s · %s%% done.', x.customer_name, x.product_name, x.current_operation, x.completion_pct),
           null, x.current_process_id, x.production_job_id, null, null, null, x.job_number, '/planning/jobs/' || x.production_job_id,
           x.delay_days, (rule->'job_delayed'->>'threshold')::numeric
      from public.analytics_job_progress(today, today, '{}'::jsonb) x
     where x.status <> 'completed' and x.is_delayed and x.delay_days >= (rule->'job_delayed'->>'threshold')::numeric;
  end if;

  -- 6 excessive WIP at a process
  if (rule->'excessive_wip'->>'is_enabled')::boolean then
    insert into pg_temp.alert_candidates
    select 'excessive_wip', 'wip:' || b.process_id, format('High WIP at %s: %s', b.process_name, trim(to_char(b.wip_total, 'FM99,99,99,990'))),
           coalesce(nullif(b.status_reason, ''), format('%s jobs waiting.', b.jobs_waiting)), null, b.process_id, null, null, null, null, b.process_name,
           '/analytics/bottlenecks', b.wip_total, (rule->'excessive_wip'->>'threshold')::numeric
      from public.analytics_bottlenecks(today, today, '{}'::jsonb) b
     where b.wip_total > (rule->'excessive_wip'->>'threshold')::numeric;
  end if;

  -- 7 FG ageing
  if (rule->'fg_ageing'->>'is_enabled')::boolean then
    insert into pg_temp.alert_candidates
    select 'fg_ageing', 'fg_age:' || r.id, format('FG %s in store %s days', r.receipt_number, floor(extract(epoch from (now() - r.received_at)) / 86400)),
           format('%s · job %s · %s pieces not dispatched.', c.customer_name, j.job_number, trim(to_char(q.on_hand, 'FM99,99,99,990'))),
           null, null, r.production_job_id, r.sales_order_id, null, null, r.receipt_number, '/fg/stock',
           floor(extract(epoch from (now() - r.received_at)) / 86400), (rule->'fg_ageing'->>'threshold')::numeric
      from public.fg_receipts r
      join public.production_jobs j on j.id = r.production_job_id
      join public.customers c on c.id = r.customer_id
      join lateral (select sum(t.quantity) as on_hand from public.fg_transactions t where t.fg_receipt_id = r.id and t.stock_status <> 'dispatched') q on true
     where r.receipt_status = 'received' and r.plant_id = pl and q.on_hand > 0
       and extract(epoch from (now() - r.received_at)) / 86400 > (rule->'fg_ageing'->>'threshold')::numeric;
  end if;

  -- 8 stock shortage for approved dispatches
  if (rule->'stock_shortage'->>'is_enabled')::boolean then
    insert into pg_temp.alert_candidates
    select 'stock_shortage', 'shortage:' || d.id, format('Short %s for %s', trim(to_char(sh.short, 'FM99,99,99,990')), o.dispatch_number),
           format('%s · line %s: planned %s, reserved %s, loaded %s, dispatched %s.', c.customer_name, d.line_no,
                  trim(to_char(d.planned_quantity, 'FM99,99,99,990')), trim(to_char(sh.res, 'FM99,99,99,990')), trim(to_char(sh.ld, 'FM99,99,99,990')),
                  trim(to_char(sh.dsp, 'FM99,99,99,990'))),
           null, null, d.production_job_id, o.sales_order_id, o.id, null, o.dispatch_number, '/dispatch/orders/' || o.id,
           sh.short, (rule->'stock_shortage'->>'threshold')::numeric
      from public.dispatch_items d
      join public.dispatch_orders o on o.id = d.dispatch_order_id
      join public.customers c on c.id = o.customer_id
      join lateral (select app_private.ditem_qty(d.id, 'reserved') as res, app_private.ditem_qty(d.id, 'loading') as ld, app_private.ditem_qty(d.id, 'dispatched') as dsp) q0 on true
      join lateral (select q0.res, q0.ld, q0.dsp, d.planned_quantity - q0.res - q0.ld - q0.dsp as short) sh on true
     where o.plant_id = pl and o.status in ('approved', 'loading', 'partially_dispatched')
       and sh.short > (rule->'stock_shortage'->>'threshold')::numeric;
  end if;

  -- 9 dispatch past planned date
  if (rule->'dispatch_overdue'->>'is_enabled')::boolean then
    insert into pg_temp.alert_candidates
    select 'dispatch_overdue', 'dsp_overdue:' || o.id, format('%s %s day(s) past planned date', o.dispatch_number, today - o.planned_dispatch_date),
           format('%s · planned %s · status %s.', c.customer_name, to_char(o.planned_dispatch_date, 'DD-Mon-YYYY'), replace(o.status::text, '_', ' ')),
           null, null, null, o.sales_order_id, o.id, null, o.dispatch_number, '/dispatch/orders/' || o.id,
           today - o.planned_dispatch_date, (rule->'dispatch_overdue'->>'threshold')::numeric
      from public.dispatch_orders o join public.customers c on c.id = o.customer_id
     where o.plant_id = pl and o.status in ('draft', 'approved', 'loading', 'partially_dispatched')
       and today - o.planned_dispatch_date > (rule->'dispatch_overdue'->>'threshold')::numeric;
  end if;

  -- 10 cost overrun (current actual vs current estimate per box)
  if (rule->'cost_overrun'->>'is_enabled')::boolean then
    insert into pg_temp.alert_candidates
    select 'cost_overrun', 'cost:' || j.id, format('Cost overrun %s%% on %s', round((ac.cost_per_box - es.cost_per_box) / es.cost_per_box * 100, 1), j.job_number),
           format('Actual ₹%s per box against estimate ₹%s%s.', round(ac.cost_per_box, 2), round(es.cost_per_box, 2),
                  case when not ac.is_complete then ' (actual has missing inputs)' else '' end),
           null, null, j.id, j.sales_order_id, null, null, j.job_number, '/costing/jobs/' || j.id,
           round((ac.cost_per_box - es.cost_per_box) / es.cost_per_box * 100, 2), (rule->'cost_overrun'->>'threshold')::numeric
      from public.production_jobs j
      join public.job_costing_versions es on es.production_job_id = j.id and es.cost_type = 'estimated' and es.is_current
      join public.job_costing_versions ac on ac.production_job_id = j.id and ac.cost_type = 'actual' and ac.is_current
     where j.plant_id = pl and es.cost_per_box > 0 and ac.cost_per_box is not null
       and (ac.cost_per_box - es.cost_per_box) / es.cost_per_box * 100 > (rule->'cost_overrun'->>'threshold')::numeric;
  end if;

  -- 11 paper wastage (last 30 days)
  if (rule->'material_wastage'->>'is_enabled')::boolean then
    insert into pg_temp.alert_candidates
    select 'material_wastage', 'wastage:' || x.production_job_id, format('Paper wastage %s%% on %s', x.wastage_pct, x.job_number),
           format('Actual %s kg against theoretical %s kg.', round(x.actual_kg, 1), round(x.theoretical_kg, 1)),
           null, null, x.production_job_id, null, null, null, x.job_number, '/analytics/materials?tab=paper',
           x.wastage_pct, (rule->'material_wastage'->>'threshold')::numeric
      from public.analytics_paper_consumption(today - 30, today, '{}'::jsonb) x
     where x.wastage_pct > (rule->'material_wastage'->>'threshold')::numeric;
  end if;

  -- 12 loading delay
  if (rule->'loading_delay'->>'is_enabled')::boolean then
    insert into pg_temp.alert_candidates
    select 'loading_delay', 'loading:' || s.id,
           case when s.status = 'in_progress' then format('%s loading for %s min', s.vehicle_number, round((extract(epoch from (now() - s.started_at)) / 60)::numeric))
                else format('%s loaded, not dispatched for %s min', s.vehicle_number, round((extract(epoch from (now() - s.completed_at)) / 60)::numeric)) end,
           format('%s · %s.', s.loading_number, replace(s.status::text, '_', ' ')), null, null, null, null, null, s.id, s.vehicle_number,
           '/dispatch/loading/' || s.id,
           round((extract(epoch from (now() - coalesce(case when s.status = 'in_progress' then s.started_at end, s.completed_at))) / 60)::numeric, 0),
           (rule->'loading_delay'->>'threshold')::numeric
      from public.loading_sessions s
     where s.plant_id = pl and ((s.status = 'in_progress' and s.started_at < now() - ((rule->'loading_delay'->>'threshold')::numeric * interval '1 minute'))
                             or (s.status = 'completed' and s.completed_at < now() - ((rule->'loading_delay'->>'threshold')::numeric * interval '1 minute')));
  end if;

  -- keep active alerts up to date; add new ones (never a second active alert for the same condition)
  update public.management_alerts a set last_seen_at = now(), metric_value = c.metric_value, title = c.title, description = c.description, updated_at = now()
    from pg_temp.alert_candidates c
   where a.dedupe_key = c.dedupe_key and a.status in ('open', 'acknowledged', 'in_progress');

  for rr in
    select c.* from pg_temp.alert_candidates c
     where not exists (select 1 from public.management_alerts a where a.dedupe_key = c.dedupe_key and a.status in ('open', 'acknowledged', 'in_progress'))
  loop
    insert into public.management_alerts (alert_number, plant_id, alert_type, severity, title, description, dedupe_key, machine_id, process_id,
        production_job_id, sales_order_id, dispatch_order_id, loading_session_id, related_label, link, metric_value, threshold, assigned_to)
    values (app_private.next_document_number('ALT'), pl, rr.alert_type, rule->rr.alert_type->>'severity', rr.title, rr.description, rr.dedupe_key,
        rr.machine_id, rr.process_id, rr.production_job_id, rr.sales_order_id, rr.dispatch_order_id, rr.loading_session_id, rr.related_label, rr.link,
        rr.metric_value, rr.threshold, nullif(rule->rr.alert_type->>'assigned_to', '')::uuid)
    on conflict (dedupe_key) where status in ('open', 'acknowledged', 'in_progress') do nothing;
    if found then
      created := created + 1;
      if rule->rr.alert_type->>'severity' = 'critical' or rr.alert_type = 'cost_overrun' then
        perform app_private.notify(pl, 'management_alert', rule->rr.alert_type->>'severity', rr.title, rr.description, '/alerts',
          case when rr.alert_type = 'cost_overrun' then 'costing.view' else 'alerts.view' end, 'management_alert', null);
      end if;
    end if;
  end loop;

  -- conditions that have cleared close themselves (day-based alerts stay for people to review)
  update public.management_alerts a set status = 'resolved', auto_resolved = true, resolved_at = now(),
         resolution_notes = coalesce(a.resolution_notes || ' · ', '') || 'Condition cleared (checked automatically)', updated_at = now()
   where a.plant_id = pl and a.status in ('open', 'acknowledged', 'in_progress')
     and a.alert_type not in ('production_below_target', 'excessive_downtime', 'high_rejection')
     and (rule->a.alert_type->>'is_enabled')::boolean
     and not exists (select 1 from pg_temp.alert_candidates c where c.dedupe_key = a.dedupe_key);
  get diagnostics resolved = row_count;

  perform set_config('app.analytics_eval', '', true);
  update public.analytics_refresh_logs set finished_at = clock_timestamp(),
         details = jsonb_build_object('created', created, 'auto_resolved', resolved, 'conditions', (select count(*) from pg_temp.alert_candidates))
   where id = log_id;
  return jsonb_build_object('skipped', false, 'created', created, 'auto_resolved', resolved, 'checked_at', now());
end;
$$;

create or replace function public.update_management_alert(p_id uuid, p_action text, p_notes text default null, p_assigned_to uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.management_alerts%rowtype;
begin
  perform app_private.require_permission('alerts.manage');
  select * into a from public.management_alerts where id = p_id for update;
  if not found or not public.can_access_plant(a.plant_id) then raise exception 'Alert not found.'; end if;
  if a.alert_type = 'cost_overrun' then perform app_private.require_permission('costing.view'); end if;
  if a.status in ('resolved', 'dismissed') and p_action <> 'note' then raise exception 'Alert % is already %.', a.alert_number, a.status; end if;
  case p_action
    when 'acknowledge' then
      update public.management_alerts set status = case when status = 'open' then 'acknowledged'::public.alert_status else status end,
             acknowledged_by = coalesce(acknowledged_by, auth.uid()), acknowledged_at = coalesce(acknowledged_at, now()),
             resolution_notes = coalesce(nullif(trim(p_notes), ''), resolution_notes), updated_at = now() where id = a.id;
    when 'start' then
      update public.management_alerts set status = 'in_progress', acknowledged_by = coalesce(acknowledged_by, auth.uid()),
             acknowledged_at = coalesce(acknowledged_at, now()), assigned_to = coalesce(p_assigned_to, assigned_to, auth.uid()),
             resolution_notes = coalesce(nullif(trim(p_notes), ''), resolution_notes), updated_at = now() where id = a.id;
    when 'assign' then
      if p_assigned_to is null or not exists (select 1 from public.profiles where id = p_assigned_to and is_active) then raise exception 'Select an active user.'; end if;
      update public.management_alerts set assigned_to = p_assigned_to, updated_at = now() where id = a.id;
    when 'resolve' then
      update public.management_alerts set status = 'resolved', resolution_notes = app_private.require_reason(p_notes, 'resolve an alert (what was done)'),
             resolved_by = auth.uid(), resolved_at = now(), acknowledged_by = coalesce(acknowledged_by, auth.uid()),
             acknowledged_at = coalesce(acknowledged_at, now()), updated_at = now() where id = a.id;
    when 'dismiss' then
      update public.management_alerts set status = 'dismissed', resolution_notes = app_private.require_reason(p_notes, 'dismiss an alert'),
             resolved_by = auth.uid(), resolved_at = now(), updated_at = now() where id = a.id;
    when 'note' then
      update public.management_alerts set resolution_notes = concat_ws(' · ', resolution_notes, app_private.require_reason(p_notes, 'add a note')), updated_at = now()
       where id = a.id;
    else raise exception 'Unknown action %.', p_action;
  end case;
end;
$$;

create or replace function public.save_alert_rule(p_alert_type text, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('alerts.manage');
  if p_alert_type = 'cost_overrun' then perform app_private.require_permission('costing.view'); end if;
  if nullif(p->>'threshold', '') is null or (p->>'threshold')::numeric < 0 then raise exception 'Enter a threshold of 0 or more.'; end if;
  update public.management_alert_rules set is_enabled = coalesce((p->>'is_enabled')::boolean, is_enabled), threshold = (p->>'threshold')::numeric,
         min_quantity = case when p ? 'min_quantity' then nullif(p->>'min_quantity', '')::numeric else min_quantity end,
         severity = coalesce(nullif(p->>'severity', ''), severity),
         assigned_to = case when p ? 'assigned_to' then nullif(p->>'assigned_to', '')::uuid else assigned_to end,
         updated_at = now(), updated_by = auth.uid()
   where alert_type = p_alert_type;
  if not found then raise exception 'Alert rule not found.'; end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Dashboard preferences (per user; widgets are still filtered by permissions)
-- -----------------------------------------------------------------------------
create table public.dashboard_preferences (
  user_id         uuid not null references public.profiles (id) on delete cascade,
  dashboard_key   text not null check (dashboard_key ~ '^[a-z_]{2,40}$'),
  layout          text not null default 'owner' check (layout in ('owner', 'production', 'planning', 'dispatch')),
  widgets         jsonb not null default '[]'::jsonb check (jsonb_typeof(widgets) = 'array'),
  default_period  text not null default 'today' check (default_period in ('today', 'yesterday', 'this_week', 'this_month', 'previous_month', 'this_fy')),
  updated_at      timestamptz not null default now(),
  primary key (user_id, dashboard_key)
);

create or replace function public.save_dashboard_preferences(p_dashboard_key text, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_permission('dashboard.configure');
  if coalesce((p->>'reset')::boolean, false) then
    delete from public.dashboard_preferences where user_id = auth.uid() and dashboard_key = p_dashboard_key;
    return;
  end if;
  if jsonb_typeof(p->'widgets') <> 'array' or jsonb_array_length(p->'widgets') > 60 then raise exception 'Invalid widget list.'; end if;
  insert into public.dashboard_preferences (user_id, dashboard_key, layout, widgets, default_period, updated_at)
  values (auth.uid(), p_dashboard_key, coalesce(nullif(p->>'layout', ''), 'owner'),
          (select coalesce(jsonb_agg(jsonb_build_object('id', w->>'id', 'visible', coalesce((w->>'visible')::boolean, true))), '[]'::jsonb)
             from jsonb_array_elements(p->'widgets') w where w->>'id' ~ '^[a-z_]{2,40}$'),
          coalesce(nullif(p->>'default_period', ''), 'today'), now())
  on conflict (user_id, dashboard_key) do update set layout = excluded.layout, widgets = excluded.widgets,
     default_period = excluded.default_period, updated_at = now();
end;
$$;

-- =============================================================================
-- Views, RLS, grants, audit, realtime
-- =============================================================================
create view public.v_management_alerts as
select a.*, r.label as type_label, m.machine_code, pr.process_name, j.job_number, so.order_number, o.dispatch_number, s.loading_number,
       asg.full_name as assigned_to_name, ack.full_name as acknowledged_by_name, res.full_name as resolved_by_name,
       round((extract(epoch from (coalesce(a.resolved_at, now()) - a.triggered_at)) / 3600)::numeric, 1) as age_hours
  from public.management_alerts a
  join public.management_alert_rules r on r.alert_type = a.alert_type
  left join public.machines m on m.id = a.machine_id
  left join public.processes pr on pr.id = a.process_id
  left join public.production_jobs j on j.id = a.production_job_id
  left join public.sales_orders so on so.id = a.sales_order_id
  left join public.dispatch_orders o on o.id = a.dispatch_order_id
  left join public.loading_sessions s on s.id = a.loading_session_id
  left join public.profiles asg on asg.id = a.assigned_to
  left join public.profiles ack on ack.id = a.acknowledged_by
  left join public.profiles res on res.id = a.resolved_by
 where public.has_permission('alerts.view') and (a.alert_type <> 'cost_overrun' or public.has_permission('costing.view'))
   and public.can_access_plant(a.plant_id);

create view public.v_production_entry_rejections as
select r.*, e.entry_number, e.entry_date, e.machine_id, e.production_job_id, e.rejected_quantity as entry_rejected
  from public.production_entry_rejections r join public.production_entries e on e.id = r.production_entry_id
 where app_private.can_view_production() and public.can_access_plant(e.plant_id);

do $$
declare t text;
begin
  foreach t in array array['production_entry_rejections', 'management_alert_rules', 'management_alerts', 'analytics_refresh_logs', 'dashboard_preferences'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create policy production_entry_rejections_select on public.production_entry_rejections for select to authenticated
  using (exists (select 1 from public.production_entries e where e.id = production_entry_id));
create policy management_alert_rules_select on public.management_alert_rules for select to authenticated
  using ((select public.has_permission('alerts.view')));
create policy management_alerts_select on public.management_alerts for select to authenticated
  using ((select public.has_permission('alerts.view')) and (alert_type <> 'cost_overrun' or (select public.has_permission('costing.view')))
         and public.can_access_plant(plant_id));
create policy analytics_refresh_logs_select on public.analytics_refresh_logs for select to authenticated
  using ((select public.has_permission('alerts.view') or public.has_permission('analytics.control_tower')));
create policy dashboard_preferences_select on public.dashboard_preferences for select to authenticated
  using (user_id = (select auth.uid()));

do $$
declare v text;
begin
  foreach v in array array['v_management_alerts', 'v_production_entry_rejections'] loop
    execute format('revoke all on public.%I from anon', v);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['production_entry_rejections', 'management_alert_rules', 'management_alerts', 'dashboard_preferences'] loop
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$I for each row execute function app_private.log_change()', t);
  end loop;
end $$;

grant execute on function
  public.record_rejection_reasons(uuid, jsonb, text), public.analytics_rejection_reasons(date, date, jsonb),
  public.raise_management_alerts(boolean), public.update_management_alert(uuid, text, text, uuid), public.save_alert_rule(text, jsonb),
  public.save_dashboard_preferences(text, jsonb)
to authenticated;
revoke execute on function
  public.record_rejection_reasons(uuid, jsonb, text), public.analytics_rejection_reasons(date, date, jsonb),
  public.raise_management_alerts(boolean), public.update_management_alert(uuid, text, text, uuid), public.save_alert_rule(text, jsonb),
  public.save_dashboard_preferences(text, jsonb)
from anon, public;
revoke execute on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.can_view_planning(), app_private.can_view_production(), app_private.can_view_fg(), app_private.ist_today(),
  app_private.op_tracks_input(public.job_operations), app_private.wip_balance(uuid, public.wip_bucket),
  app_private.ditem_qty(uuid, public.fg_stock_status, uuid), app_private.final_operation(uuid),
  app_private.can_view_materials(), app_private.can_see_rates()
to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.management_alerts;
  end if;
end $$;
