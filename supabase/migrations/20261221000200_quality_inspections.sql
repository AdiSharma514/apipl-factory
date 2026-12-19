-- =============================================================================
-- PHASE 8 (part 2): Quality inspections (incoming, in-process, finished goods),
-- their effect on reels and finished goods stock, deviation approval and dispositions.
-- Inspections are immutable once recorded; a correction is a new inspection.
-- =============================================================================

create table public.quality_inspections (
  id                   uuid primary key default gen_random_uuid(),
  inspection_number    text not null unique,
  plant_id             uuid not null references public.plants(id),
  stage                text not null check (stage in ('incoming_paper', 'incoming_consumable', 'corrugation', 'printing', 'conversion', 'stitching', 'pasting', 'finished_goods')),
  process_step         text,
  template_id          uuid references public.quality_templates(id),
  template_name        text,
  inspection_date      date not null,
  status               text not null default 'completed' check (status in ('completed', 'awaiting_approval')),
  result               text not null check (result in ('accepted', 'accepted_deviation', 'rejected', 'hold', 'rework', 'pending')),
  out_of_spec          boolean not null default false,
  deviation_reason     text,
  approved_by          uuid references public.profiles(id),
  approved_at          timestamptz,
  approval_decision    text check (approval_decision in ('approved', 'rejected')),
  approval_remarks     text,
  lot_id               uuid references public.material_lots(id),
  grn_id               uuid references public.goods_receipts(id),
  supplier_id          uuid references public.suppliers(id),
  material_id          uuid references public.materials(id),
  production_job_id    uuid references public.production_jobs(id),
  job_operation_id     uuid references public.job_operations(id),
  machine_id           uuid references public.machines(id),
  fg_receipt_id        uuid references public.fg_receipts(id),
  sales_order_id       uuid references public.sales_orders(id),
  order_item_id        uuid references public.order_items(id),
  product_id           uuid references public.products(id),
  customer_id          uuid references public.customers(id),
  spec_revision_id     uuid references public.product_spec_revisions(id),
  artwork_id           uuid references public.product_artworks(id),
  inspected_quantity   numeric(14, 3) check (inspected_quantity is null or inspected_quantity >= 0),
  sample_quantity      numeric(14, 3) check (sample_quantity is null or sample_quantity >= 0),
  passed_quantity      numeric(14, 3) check (passed_quantity is null or passed_quantity >= 0),
  rejected_quantity    numeric(14, 3) check (rejected_quantity is null or rejected_quantity >= 0),
  rework_quantity      numeric(14, 3) check (rework_quantity is null or rework_quantity >= 0),
  fg_location_id       uuid references public.fg_storage_locations(id),
  applied_at           timestamptz,
  effect               text,
  context              jsonb not null default '{}'::jsonb,
  remarks              text,
  previous_inspection_id uuid references public.quality_inspections(id),
  client_request_id    uuid unique,
  created_at           timestamptz not null default now(),
  created_by           uuid references public.profiles(id),
  created_by_name      text
);
create index quality_inspections_date_idx on public.quality_inspections (inspection_date desc);
create index quality_inspections_lot_idx on public.quality_inspections (lot_id);
create index quality_inspections_job_idx on public.quality_inspections (production_job_id);
create index quality_inspections_fg_idx on public.quality_inspections (fg_receipt_id);

create table public.quality_inspection_values (
  id              uuid primary key default gen_random_uuid(),
  inspection_id   uuid not null references public.quality_inspections(id),
  sort_order      integer not null,
  parameter_id    uuid,
  name            text not null,
  unit            text,
  value_type      text not null,
  target_value    numeric,
  min_value       numeric,
  max_value       numeric,
  mandatory       boolean not null,
  defect_category text,
  value_num       numeric,
  value_text      text,
  ok              boolean,
  within_limits   boolean,
  remarks         text
);
create index quality_inspection_values_idx on public.quality_inspection_values (inspection_id, sort_order);

create table public.quality_inspection_defects (
  id              uuid primary key default gen_random_uuid(),
  inspection_id   uuid not null references public.quality_inspections(id),
  defect_category text not null,
  quantity        numeric(14, 3) check (quantity is null or quantity >= 0),
  remarks         text
);
create index quality_inspection_defects_idx on public.quality_inspection_defects (inspection_id);

alter table public.fg_receipts add column if not exists inspection_id uuid references public.quality_inspections(id);

-- recorded inspections never change (approval fields are written only by the approval command)
create or replace function app_private.quality_inspections_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'Inspection records are permanent.'; end if;
  if coalesce(current_setting('app.qi_update', true), '') <> 'on' then raise exception 'Inspection records cannot be changed. Record a new inspection instead.'; end if;
  return new;
end $$;
create trigger b_quality_inspections_guard before update or delete on public.quality_inspections for each row execute function app_private.quality_inspections_guard();
create or replace function app_private.qi_children_guard()
returns trigger language plpgsql set search_path = '' as $$ begin raise exception 'Inspection records are permanent.'; end $$;
create trigger b_qi_values_guard before update or delete on public.quality_inspection_values for each row execute function app_private.qi_children_guard();
create trigger b_qi_defects_guard before update or delete on public.quality_inspection_defects for each row execute function app_private.qi_children_guard();
create trigger quality_inspections_audit after insert or update on public.quality_inspections for each row execute function app_private.log_change();

create or replace function app_private.result_label(p_stage text, p_result text)
returns text language sql immutable as $$
  select case p_result
    when 'accepted' then case when p_stage = 'finished_goods' then 'Approved' when p_stage like 'incoming%' then 'Accepted' else 'Passed' end
    when 'accepted_deviation' then case when p_stage = 'finished_goods' then 'Approved with deviation' else 'Accepted with deviation' end
    when 'rejected' then case when p_stage in ('finished_goods') or p_stage like 'incoming%' then 'Rejected' else 'Failed' end
    when 'hold' then 'Hold for further inspection' when 'rework' then 'Rework required' when 'pending' then 'Pending inspection' end
$$;

-- stock effect of a completed inspection
create or replace function app_private.apply_inspection(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare qi public.quality_inspections%rowtype; l public.material_lots%rowtype; fr public.fg_receipts%rowtype; v_avail numeric; v_hold numeric; eff text;
begin
  select * into qi from public.quality_inspections where id = p_id for update;
  if qi.status <> 'completed' or qi.applied_at is not null then return; end if;
  if qi.lot_id is not null and qi.stage like 'incoming%' then
    select * into l from public.material_lots where id = qi.lot_id for update;
    perform app_private.begin_command();
    if qi.result in ('accepted', 'accepted_deviation') then
      if l.quality_status = 'rejected' then
        eff := 'Reel stays rejected — only a quality disposition can release a rejected reel';
      else
        update public.material_lots set quality_status = 'accepted', hold_reason = null where id = l.id;
        eff := 'Reel accepted for production';
      end if;
    elsif qi.result = 'rejected' then
      update public.material_lots set quality_status = 'rejected', hold_reason = 'Rejected in incoming inspection ' || qi.inspection_number || coalesce(': ' || qi.remarks, '') where id = l.id;
      eff := 'Reel rejected — blocked from reservation and issue until a disposition is recorded';
    elsif qi.result = 'hold' then
      if l.quality_status <> 'rejected' then
        update public.material_lots set quality_status = 'on_hold', hold_reason = 'On hold — incoming inspection ' || qi.inspection_number || coalesce(': ' || qi.remarks, '') where id = l.id;
      end if;
      eff := 'Reel on quality hold — blocked from reservation and issue';
    end if;
  elsif qi.fg_receipt_id is not null and qi.result <> 'pending' then
    select * into fr from public.fg_receipts where id = qi.fg_receipt_id;
    if fr.receipt_status = 'pending_approval' then
      v_avail := case when qi.result in ('accepted', 'accepted_deviation', 'rework') then coalesce(qi.passed_quantity, 0) else 0 end;
      v_hold := coalesce(qi.inspected_quantity, 0) - v_avail;
      perform app_private.with_grant('fg.approve');
      perform public.approve_fg_receipt(fr.id, v_avail, v_hold, qi.fg_location_id,
        format('QC %s: %s%s', qi.inspection_number, app_private.result_label(qi.stage, qi.result), coalesce(' — ' || nullif(qi.remarks, ''), case when v_hold > 0 then ' — held for disposition' end)));
      perform app_private.with_grant(null);
      perform set_config('app.fg_qc_link', 'on', true);
      update public.fg_receipts set inspection_id = qi.id where id = fr.id;
      eff := format('%s moved to saleable stock; %s on quality hold', app_private.fmt_qty(v_avail), app_private.fmt_qty(v_hold));
    else
      eff := 'FG receipt was already ' || replace(fr.receipt_status::text, '_', ' ') || ' — no stock change';
    end if;
  end if;
  perform set_config('app.qi_update', 'on', true);
  update public.quality_inspections set applied_at = now(), effect = eff where id = qi.id;
  perform set_config('app.qi_update', '', true);
end $$;

create or replace function public.record_quality_inspection(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_stage text := p->>'stage'; req uuid := nullif(p->>'client_request_id', '')::uuid; form jsonb; ctx jsonb; prm jsonb; inp jsonb; v_id uuid;
  v_result text := p->>'result'; v_oos boolean := false; v_num numeric; v_ok boolean; v_within boolean; n integer := 0; bad text[] := '{}';
  v_status text := 'completed'; v_ins numeric; v_pass numeric; v_rej numeric; v_rew numeric; v_sample numeric; fr public.fg_receipts%rowtype; d jsonb;
  v_plant uuid; v_job public.production_jobs%rowtype; v_op public.job_operations%rowtype;
begin
  perform app_private.require_permission('quality.inspect');
  if req is not null then select id into v_id from public.quality_inspections where client_request_id = req; if found then return v_id; end if; end if;
  if v_stage not in ('incoming_paper', 'incoming_consumable', 'corrugation', 'printing', 'conversion', 'stitching', 'pasting', 'finished_goods') then raise exception 'Choose what is being inspected.'; end if;
  if v_stage = 'incoming_paper' and nullif(p->>'lot_id', '') is null then raise exception 'Choose the reel to inspect.'; end if;
  if v_stage = 'incoming_consumable' and nullif(p->>'lot_id', '') is null and nullif(p->>'material_id', '') is null then raise exception 'Choose the material (or the received batch) to inspect.'; end if;
  if v_stage in ('corrugation', 'printing', 'conversion', 'stitching', 'pasting') and nullif(p->>'production_job_id', '') is null then raise exception 'Choose the job being inspected.'; end if;
  if v_stage = 'finished_goods' and nullif(p->>'fg_receipt_id', '') is null and nullif(p->>'production_job_id', '') is null then raise exception 'Choose the FG receipt or job being inspected.'; end if;
  if nullif(p->>'job_operation_id', '') is not null then
    select * into v_op from public.job_operations where id = (p->>'job_operation_id')::uuid;
    if v_op.production_job_id is distinct from nullif(p->>'production_job_id', '')::uuid then raise exception 'The operation does not belong to this job.'; end if;
    if nullif(p->>'machine_id', '') is null then
      p := p || jsonb_build_object('machine_id', (select a.machine_id from public.machine_assignments a where a.job_operation_id = v_op.id
                                                   order by (a.assignment_status in ('in_progress', 'completed')) desc, a.created_at desc limit 1));
    end if;
  end if;
  form := public.quality_inspection_form(v_stage, p);
  ctx := form->'context';
  if form->'template' is null or form->'template' = 'null'::jsonb then raise exception 'There is no active inspection template for this. Ask the quality manager to set one up.'; end if;
  if v_stage = 'incoming_paper' and coalesce((select c.is_paper from public.material_categories c where c.id = (ctx->>'material_category_id')::uuid), false) = false then
    raise exception 'This reel is not paper.';
  end if;
  if v_stage = 'finished_goods' and nullif(ctx->>'fg_receipt_id', '') is not null then
    select * into fr from public.fg_receipts where id = (ctx->>'fg_receipt_id')::uuid;
    if fr.receipt_status <> 'pending_approval' then raise exception 'FG receipt % is already %.', fr.receipt_number, replace(fr.receipt_status::text, '_', ' '); end if;
  end if;

  -- allowed results per stage
  if v_result is null or not (v_result = any (case
       when v_stage like 'incoming%' then array['accepted', 'accepted_deviation', 'rejected', 'hold']
       when v_stage = 'finished_goods' then array['accepted', 'accepted_deviation', 'rejected', 'rework', 'pending']
       else array['accepted', 'accepted_deviation', 'rejected', 'rework', 'hold'] end)) then
    raise exception 'Choose the inspection result.';
  end if;

  -- measured values against the resolved limits
  for prm in select * from jsonb_array_elements(form->'parameters') loop
    inp := (select e from jsonb_array_elements(coalesce(p->'values', '[]'::jsonb)) e where e->>'parameter_id' = prm->>'parameter_id' limit 1);
    v_num := null; v_ok := null; v_within := null;
    if prm->>'value_type' = 'number' then
      v_num := nullif(inp->>'value', '')::numeric;
      if v_num is null and (prm->>'mandatory')::boolean then raise exception 'Enter the measured %.', prm->>'name'; end if;
      if v_num is not null and (prm->>'min' is not null or prm->>'max' is not null) then
        v_within := (prm->>'min' is null or v_num >= (prm->>'min')::numeric) and (prm->>'max' is null or v_num <= (prm->>'max')::numeric);
      end if;
    elsif prm->>'value_type' = 'pass_fail' then
      v_ok := nullif(inp->>'ok', '')::boolean;
      if v_ok is null and (prm->>'mandatory')::boolean then raise exception 'Mark % as OK or not OK.', prm->>'name'; end if;
      v_within := v_ok;
    else
      if nullif(trim(inp->>'value'), '') is null and (prm->>'mandatory')::boolean then raise exception 'Fill in %.', prm->>'name'; end if;
    end if;
    if v_within = false and (prm->>'mandatory')::boolean then v_oos := true; bad := bad || (prm->>'name'); end if;
    prm := prm || jsonb_build_object('_num', v_num, '_ok', v_ok, '_within', v_within, '_text', nullif(trim(inp->>'value'), ''), '_remarks', nullif(trim(inp->>'remarks'), ''));
    form := jsonb_set(form, array['parameters', n::text], prm);
    n := n + 1;
  end loop;

  if v_result = 'accepted' and v_oos then
    raise exception '% outside the limits. Record it as accepted with deviation (with a reason), or as rejected / hold / rework.', array_to_string(bad, ', ');
  end if;
  if v_result = 'accepted_deviation' then
    p := p || jsonb_build_object('deviation_reason', app_private.require_reason(p->>'deviation_reason', 'accept with deviation'));
    if not public.has_permission('quality.approve') then v_status := 'awaiting_approval'; end if;
  end if;
  if v_result in ('rejected', 'hold', 'rework') then p := p || jsonb_build_object('remarks', app_private.require_reason(p->>'remarks', 'record a ' || app_private.result_label(v_stage, v_result) || ' result')); end if;

  -- quantities (finished goods and in-process lots)
  v_ins := nullif(p->>'inspected_quantity', '')::numeric; v_sample := nullif(p->>'sample_quantity', '')::numeric;
  v_pass := nullif(p->>'passed_quantity', '')::numeric; v_rej := nullif(p->>'rejected_quantity', '')::numeric; v_rew := nullif(p->>'rework_quantity', '')::numeric;
  if v_stage = 'finished_goods' then
    v_ins := coalesce(v_ins, fr.receivable_quantity);
    if v_ins is null or v_ins <= 0 then raise exception 'Enter the inspected quantity.'; end if;
    if fr.id is not null and v_ins > fr.receivable_quantity then raise exception 'Only % can be received for this job.', app_private.fmt_qty(fr.receivable_quantity); end if;
    if v_result = 'pending' then v_pass := coalesce(v_pass, 0); v_rej := coalesce(v_rej, 0); v_rew := coalesce(v_rew, 0);
    else
      v_rej := coalesce(v_rej, 0); v_rew := coalesce(v_rew, 0); v_pass := coalesce(v_pass, v_ins - v_rej - v_rew);
      if v_pass + v_rej + v_rew <> v_ins then raise exception 'Passed + rejected + rework (%) must equal the inspected quantity (%).', app_private.fmt_qty(v_pass + v_rej + v_rew), app_private.fmt_qty(v_ins); end if;
      if v_result in ('accepted', 'accepted_deviation') and v_pass <= 0 then raise exception 'An approved inspection needs a passed quantity.'; end if;
      if fr.id is not null and nullif(p->>'fg_location_id', '') is null then raise exception 'Choose the FG storage location.'; end if;
    end if;
    if v_sample is not null and v_sample > v_ins then raise exception 'Sample quantity cannot exceed the inspected quantity.'; end if;
  elsif coalesce(v_pass, 0) + coalesce(v_rej, 0) + coalesce(v_rew, 0) > 0 and v_ins is not null and coalesce(v_pass, 0) + coalesce(v_rej, 0) + coalesce(v_rew, 0) > v_ins then
    raise exception 'Passed + rejected + rework cannot exceed the inspected quantity.';
  end if;

  if nullif(ctx->>'production_job_id', '') is not null then select * into v_job from public.production_jobs where id = (ctx->>'production_job_id')::uuid; end if;
  v_plant := coalesce(v_job.plant_id, fr.plant_id, (select plant_id from public.material_lots where id = nullif(ctx->>'lot_id', '')::uuid), app_private.my_plant());

  insert into public.quality_inspections (inspection_number, plant_id, stage, process_step, template_id, template_name, inspection_date, status, result, out_of_spec, deviation_reason,
      approved_by, approved_at, approval_decision, lot_id, grn_id, supplier_id, material_id, production_job_id, job_operation_id, machine_id, fg_receipt_id, sales_order_id,
      order_item_id, product_id, customer_id, spec_revision_id, artwork_id, inspected_quantity, sample_quantity, passed_quantity, rejected_quantity, rework_quantity,
      fg_location_id, context, remarks, previous_inspection_id, client_request_id, created_by, created_by_name)
  values (app_private.next_document_number('QI'), v_plant, v_stage, nullif(trim(p->>'process_step'), ''), (form->'template'->>'id')::uuid, form->'template'->>'name',
      coalesce(nullif(p->>'inspection_date', '')::date, app_private.ist_today()), v_status, v_result, v_oos, p->>'deviation_reason',
      case when v_result = 'accepted_deviation' and v_status = 'completed' then auth.uid() end, case when v_result = 'accepted_deviation' and v_status = 'completed' then now() end,
      case when v_result = 'accepted_deviation' and v_status = 'completed' then 'approved' end,
      nullif(ctx->>'lot_id', '')::uuid, nullif(ctx->>'grn_id', '')::uuid, nullif(ctx->>'supplier_id', '')::uuid, nullif(ctx->>'material_id', '')::uuid,
      nullif(ctx->>'production_job_id', '')::uuid, nullif(p->>'job_operation_id', '')::uuid, nullif(p->>'machine_id', '')::uuid, nullif(ctx->>'fg_receipt_id', '')::uuid,
      nullif(ctx->>'sales_order_id', '')::uuid, nullif(ctx->>'order_item_id', '')::uuid, nullif(ctx->>'product_id', '')::uuid, nullif(ctx->>'customer_id', '')::uuid,
      nullif(ctx->>'spec_revision_id', '')::uuid, nullif(ctx->>'artwork_id', '')::uuid, v_ins, v_sample, v_pass, v_rej, v_rew,
      nullif(p->>'fg_location_id', '')::uuid, ctx, nullif(trim(p->>'remarks'), ''), nullif(p->>'previous_inspection_id', '')::uuid, req, auth.uid(), app_private.current_username())
  returning id into v_id;

  n := 0;
  for prm in select * from jsonb_array_elements(form->'parameters') loop
    n := n + 1;
    insert into public.quality_inspection_values (inspection_id, sort_order, parameter_id, name, unit, value_type, target_value, min_value, max_value, mandatory, defect_category,
                                                  value_num, value_text, ok, within_limits, remarks)
    values (v_id, n, (prm->>'parameter_id')::uuid, prm->>'name', prm->>'unit', prm->>'value_type', (prm->>'target')::numeric, (prm->>'min')::numeric, (prm->>'max')::numeric,
            (prm->>'mandatory')::boolean, prm->>'defect_category', (prm->>'_num')::numeric, prm->>'_text', (prm->>'_ok')::boolean, (prm->>'_within')::boolean, prm->>'_remarks');
    if (prm->>'_within')::boolean = false and prm->>'defect_category' is not null then
      insert into public.quality_inspection_defects (inspection_id, defect_category, quantity, remarks) values (v_id, prm->>'defect_category', null, prm->>'name' || ' outside limits');
    end if;
  end loop;
  for d in select * from jsonb_array_elements(coalesce(p->'defects', '[]'::jsonb)) loop
    if nullif(trim(d->>'defect_category'), '') is not null then
      insert into public.quality_inspection_defects (inspection_id, defect_category, quantity, remarks)
      values (v_id, trim(d->>'defect_category'), nullif(d->>'quantity', '')::numeric, nullif(trim(d->>'remarks'), ''));
    end if;
  end loop;

  perform app_private.apply_inspection(v_id);
  if v_result in ('rejected', 'hold', 'rework') then
    perform app_private.notify(v_plant, 'inspection_failed', 'warning',
      format('%s inspection %s: %s', initcap(replace(v_stage, '_', ' ')), (select inspection_number from public.quality_inspections where id = v_id), app_private.result_label(v_stage, v_result)),
      coalesce(ctx->>'lot_number', ctx->>'job_number', ctx->>'receipt_number', '') || coalesce(' — ' || nullif(trim(p->>'remarks'), ''), ''),
      '/quality/inspections/' || v_id, 'quality.manage', 'quality_inspection', v_id);
  elsif v_status = 'awaiting_approval' then
    perform app_private.notify(v_plant, 'deviation_approval', 'warning', 'Quality deviation waiting for approval',
      coalesce(ctx->>'lot_number', ctx->>'job_number', ctx->>'receipt_number', '') || ': ' || (p->>'deviation_reason'), '/quality/inspections/' || v_id, 'quality.approve', 'quality_inspection', v_id);
  end if;
  return v_id;
end $$;

create or replace function public.decide_quality_deviation(p_id uuid, p_decision text, p_remarks text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare qi public.quality_inspections%rowtype;
begin
  perform app_private.require_permission('quality.approve');
  select * into qi from public.quality_inspections where id = p_id for update;
  if not found then raise exception 'Inspection not found.'; end if;
  if qi.status <> 'awaiting_approval' then raise exception 'This inspection is not waiting for approval.'; end if;
  if p_decision not in ('approved', 'rejected') then raise exception 'Approve or reject the deviation.'; end if;
  if p_decision = 'rejected' then p_remarks := app_private.require_reason(p_remarks, 'reject the deviation'); end if;
  perform set_config('app.qi_update', 'on', true);
  update public.quality_inspections set status = 'completed', approval_decision = p_decision, approved_by = auth.uid(), approved_at = now(),
         approval_remarks = nullif(trim(p_remarks), ''), result = case when p_decision = 'rejected' then 'rejected' else result end,
         remarks = case when p_decision = 'rejected' then coalesce(remarks || ' · ', '') || 'Deviation rejected: ' || trim(p_remarks) else remarks end,
         passed_quantity = case when p_decision = 'rejected' and stage = 'finished_goods' then 0 else passed_quantity end,
         rejected_quantity = case when p_decision = 'rejected' and stage = 'finished_goods' then coalesce(inspected_quantity, 0) - coalesce(rework_quantity, 0) else rejected_quantity end
   where id = p_id;
  perform set_config('app.qi_update', '', true);
  perform app_private.apply_inspection(p_id);
end $$;

-- FG receipts can require an inspection before approval (setting quality.fg_inspection_required)
do $$
declare src text; n0 text;
begin
  select pg_get_functiondef('public.approve_fg_receipt(uuid,numeric,numeric,uuid,text)'::regprocedure) into src;
  n0 := src;
  src := replace(src, E'  perform app_private.require_permission(''fg.approve'');\n  select * into r from public.fg_receipts where id = p_receipt_id for update;',
    E'  perform app_private.require_permission(''fg.approve'');\n  select * into r from public.fg_receipts where id = p_receipt_id for update;\n'
    || E'  if coalesce(current_setting(''app.grant_permission'', true), '''') <> ''fg.approve'' and r.receipt_status = ''pending_approval''\n'
    || E'     and coalesce((app_private.setting_json(''quality.fg_inspection_required'', ''false''::jsonb) #>> ''{}'')::boolean, false) then\n'
    || E'    raise exception ''Receipt % needs a finished goods quality inspection before it is approved (Quality → Inspections).'', r.receipt_number;\n  end if;');
  if src = n0 then raise exception 'approve_fg_receipt not patched'; end if;
  execute src;
end $$;

-- ---------------------------------------------------------------------------
-- Dispositions of rejected / held reels and finished goods
-- ---------------------------------------------------------------------------
create table public.quality_dispositions (
  id                 uuid primary key default gen_random_uuid(),
  disposition_number text not null unique,
  plant_id           uuid not null references public.plants(id),
  lot_id             uuid references public.material_lots(id),
  fg_receipt_id      uuid references public.fg_receipts(id),
  inspection_id      uuid references public.quality_inspections(id),
  action             text not null check (action in ('use_as_is', 'return_to_supplier', 'scrap', 'reinspect', 'release', 'scrap_fg', 'rework')),
  quantity           numeric(14, 3) check (quantity is null or quantity > 0),
  fg_location_id     uuid references public.fg_storage_locations(id),
  reason             text not null,
  created_at         timestamptz not null default now(),
  created_by         uuid references public.profiles(id),
  created_by_name    text,
  check ((lot_id is null) <> (fg_receipt_id is null))
);
create trigger quality_dispositions_audit after insert on public.quality_dispositions for each row execute function app_private.log_change();
create trigger b_quality_dispositions_guard before update or delete on public.quality_dispositions for each row execute function app_private.qi_children_guard();

create or replace function public.record_quality_disposition(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare l public.material_lots%rowtype; fr public.fg_receipts%rowtype; v_action text := p->>'action'; v_reason text; v_qty numeric := nullif(p->>'quantity', '')::numeric; v_id uuid;
        v_held numeric; v_plant uuid;
begin
  perform app_private.require_permission('quality.approve');
  v_reason := app_private.require_reason(p->>'reason', 'record a disposition');
  if nullif(p->>'lot_id', '') is not null then
    select * into l from public.material_lots where id = (p->>'lot_id')::uuid for update;
    if not found then raise exception 'Reel not found.'; end if;
    if l.quality_status = 'accepted' then raise exception 'Reel % is not on hold or rejected.', l.lot_number; end if;
    if v_action not in ('use_as_is', 'return_to_supplier', 'scrap', 'reinspect') then raise exception 'Choose use as is, return to supplier, scrap or re-inspect.'; end if;
    v_plant := l.plant_id;
    perform app_private.begin_command();
    update public.material_lots set quality_status = case v_action when 'use_as_is' then 'accepted' when 'reinspect' then 'on_hold' else 'rejected' end,
           hold_reason = case v_action when 'use_as_is' then null when 'reinspect' then 'Re-inspection: ' || v_reason
                                       when 'return_to_supplier' then 'Return to supplier: ' || v_reason else 'Scrapped: ' || v_reason end
     where id = l.id;
  elsif nullif(p->>'fg_receipt_id', '') is not null then
    select * into fr from public.fg_receipts where id = (p->>'fg_receipt_id')::uuid;
    if not found then raise exception 'FG receipt not found.'; end if;
    if v_action not in ('release', 'scrap_fg', 'rework') then raise exception 'Choose release to saleable stock, scrap (damaged) or keep for rework.'; end if;
    if v_qty is null or v_qty <= 0 then raise exception 'Enter the quantity.'; end if;
    select coalesce(sum(t.quantity), 0) into v_held from public.fg_transactions t where t.fg_receipt_id = fr.id and t.stock_status = 'quality_hold'
       and (nullif(p->>'fg_location_id', '') is null or t.storage_location_id = (p->>'fg_location_id')::uuid);
    if v_qty > v_held then raise exception 'Only % of % is on quality hold.', app_private.fmt_qty(v_held), fr.receipt_number; end if;
    v_plant := fr.plant_id;
    if v_action in ('release', 'scrap_fg') then
      perform app_private.with_grant('fg.approve');
      perform public.fg_release_hold(fr.id, coalesce(nullif(p->>'fg_location_id', '')::uuid, fr.storage_location_id), v_qty,
        case when v_action = 'release' then 'available' else 'damaged' end::public.fg_stock_status, 'Quality disposition: ' || v_reason, null);
      perform app_private.with_grant(null);
    end if;
  else
    raise exception 'Choose the reel or FG receipt.';
  end if;
  insert into public.quality_dispositions (disposition_number, plant_id, lot_id, fg_receipt_id, inspection_id, action, quantity, fg_location_id, reason, created_by, created_by_name)
  values (app_private.next_document_number('QD'), v_plant, l.id, fr.id, nullif(p->>'inspection_id', '')::uuid, v_action, v_qty,
          coalesce(nullif(p->>'fg_location_id', '')::uuid, fr.storage_location_id), v_reason, auth.uid(), app_private.current_username())
  returning id into v_id;
  return v_id;
end $$;
