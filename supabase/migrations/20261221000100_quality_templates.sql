-- =============================================================================
-- PHASE 8 (part 1): Quality & maintenance — permissions, roles, settings, file
-- storage and configurable quality inspection templates.
-- Limits are never hard-coded: each template parameter takes its target from the
-- customer / product specification or the reel, or from a value the quality team
-- sets, with a configurable tolerance.
-- =============================================================================

insert into public.permissions (code, module, description, sort_order) values
  ('quality.view',        'Quality', 'Quality dashboard, inspections, NCRs, CAPAs, complaints, documents and quality reports', 600),
  ('quality.inspect',     'Quality', 'Perform inspections, record measurements, upload evidence and raise NCRs', 601),
  ('quality.approve',     'Quality', 'Approve deviations and record dispositions of rejected / held material and finished goods', 602),
  ('quality.manage',      'Quality', 'Manage inspection templates, NCRs, CAPAs, complaints and quality documents', 603),
  ('quality.raise',       'Quality', 'Raise quality issues and customer complaints; see inspection status', 604),
  ('maintenance.view',    'Maintenance', 'Maintenance dashboard, machines, schedules, breakdowns, work orders and reports', 650),
  ('maintenance.request', 'Maintenance', 'Report machine breakdowns and request maintenance', 651),
  ('maintenance.execute', 'Maintenance', 'Work on assigned work orders and breakdowns: checklists, repairs, spare parts', 652),
  ('maintenance.manage',  'Maintenance', 'Manage machines, maintenance schedules, technicians and work orders', 653),
  ('maintenance.cost_approve', 'Maintenance', 'Approve maintenance work above the cost approval limit', 654)
on conflict (code) do nothing;

insert into public.roles (code, name, description, is_system, rank)
select v.code, v.name, v.descr, false, v.rnk
  from (values ('quality_manager', 'Quality Manager', 'Inspection templates, approvals and dispositions, NCR / CAPA, complaints and quality documents', 32::smallint),
               ('qc_inspector', 'QC Inspector', 'Incoming, in-process and finished goods inspections; raises NCRs', 62::smallint),
               ('maintenance_manager', 'Maintenance Manager', 'Machines, maintenance schedules, technicians, work orders and breakdown analytics', 34::smallint),
               ('maintenance_technician', 'Maintenance Technician', 'Assigned work orders, repairs, checklists and spare parts', 64::smallint)) v(code, name, descr, rnk)
 where not exists (select 1 from public.roles r where r.code = v.code);

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from (values
  ('quality_manager', 'dashboard.view'), ('quality_manager', 'quality.view'), ('quality_manager', 'quality.inspect'), ('quality_manager', 'quality.approve'),
  ('quality_manager', 'quality.manage'), ('quality_manager', 'quality.raise'), ('quality_manager', 'products.view'), ('quality_manager', 'customers.view'),
  ('quality_manager', 'orders.view'), ('quality_manager', 'planning.view'), ('quality_manager', 'production.view'), ('quality_manager', 'materials.view'),
  ('quality_manager', 'fg.view'), ('quality_manager', 'dispatch.view'), ('quality_manager', 'purchase.view'), ('quality_manager', 'machines.view'),
  ('quality_manager', 'reports.view'), ('quality_manager', 'units.view'), ('quality_manager', 'maintenance.view'), ('quality_manager', 'maintenance.request'),
  ('qc_inspector', 'dashboard.view'), ('qc_inspector', 'quality.view'), ('qc_inspector', 'quality.inspect'), ('qc_inspector', 'quality.raise'),
  ('qc_inspector', 'products.view'), ('qc_inspector', 'orders.view'), ('qc_inspector', 'planning.view'), ('qc_inspector', 'production.view'),
  ('qc_inspector', 'materials.view'), ('qc_inspector', 'fg.view'), ('qc_inspector', 'machines.view'), ('qc_inspector', 'units.view'),
  ('qc_inspector', 'maintenance.request'),
  ('maintenance_manager', 'dashboard.view'), ('maintenance_manager', 'maintenance.view'), ('maintenance_manager', 'maintenance.request'),
  ('maintenance_manager', 'maintenance.execute'), ('maintenance_manager', 'maintenance.manage'), ('maintenance_manager', 'machines.view'),
  ('maintenance_manager', 'machines.manage'), ('maintenance_manager', 'materials.view'), ('maintenance_manager', 'production.view'),
  ('maintenance_manager', 'reports.view'), ('maintenance_manager', 'units.view'), ('maintenance_manager', 'operators.view'), ('maintenance_manager', 'quality.raise'),
  ('maintenance_technician', 'dashboard.view'), ('maintenance_technician', 'maintenance.view'), ('maintenance_technician', 'maintenance.request'),
  ('maintenance_technician', 'maintenance.execute'), ('maintenance_technician', 'machines.view'), ('maintenance_technician', 'materials.view'),
  ('maintenance_technician', 'units.view'),
  ('manager', 'quality.view'), ('manager', 'quality.inspect'), ('manager', 'quality.approve'), ('manager', 'quality.manage'), ('manager', 'quality.raise'),
  ('manager', 'maintenance.view'), ('manager', 'maintenance.request'), ('manager', 'maintenance.execute'), ('manager', 'maintenance.manage'),
  ('manager', 'maintenance.cost_approve'),
  ('production_manager', 'quality.view'), ('production_manager', 'quality.raise'), ('production_manager', 'maintenance.view'), ('production_manager', 'maintenance.request'),
  ('production_entry', 'quality.view'), ('production_entry', 'quality.raise'), ('production_entry', 'maintenance.view'), ('production_entry', 'maintenance.request'),
  ('planning_manager', 'quality.view'), ('planning_manager', 'maintenance.view'), ('planning_entry', 'quality.view'), ('planning_entry', 'maintenance.view'),
  ('sales_manager', 'quality.view'), ('sales_manager', 'quality.raise'), ('sales_executive', 'quality.view'), ('sales_executive', 'quality.raise'),
  ('dispatch_manager', 'quality.view'), ('dispatch_manager', 'quality.raise'), ('store_keeper', 'quality.view'), ('store_keeper', 'maintenance.view'),
  ('purchase_staff', 'quality.view')
) v(role_code, perm_code)
join public.roles r on r.code = v.role_code
join public.permissions p on p.code = v.perm_code
on conflict do nothing;

insert into public.application_settings (plant_id, key, value, description) values
  (null, 'quality.fg_inspection_required', 'false'::jsonb, 'Finished goods: require a QC inspection before an FG receipt can be approved'),
  (null, 'quality.complaint_closure_days', '7'::jsonb, 'Customer complaints open longer than this many days raise a "closure pending" alert'),
  (null, 'quality.capa_due_days', '2'::jsonb, 'CAPA "due soon" alert this many days before the target date'),
  (null, 'maintenance.labour_rate', '0'::jsonb, 'Technician labour cost per hour (₹) used when a work order has no labour cost entered'),
  (null, 'maintenance.cost_approval_limit', '25000'::jsonb, 'Work orders costing more than this (₹) need a user allowed to approve maintenance costs'),
  (null, 'maintenance.pm_horizon_days', '7'::jsonb, 'Preventive maintenance work orders are generated this many days before they fall due')
on conflict do nothing;

-- server-side permission grant used by quality / maintenance commands that reuse existing commands
-- (a transaction-local setting that only database functions can set; clients cannot reach set_config)
create or replace function app_private.require_permission(code text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is not null and coalesce(current_setting('app.grant_permission', true), '') = code then return; end if;
  if auth.uid() is null or not public.has_permission(code) then
    raise exception 'You do not have permission to perform this action (%).', code using errcode = '42501';
  end if;
end;
$$;
create or replace function app_private.with_grant(p_code text)
returns void language sql security definer set search_path = '' as $$ select set_config('app.grant_permission', coalesce(p_code, ''), true); $$;
revoke execute on function app_private.with_grant(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- File storage for quality and maintenance evidence (photos, PDFs, Excel)
-- ---------------------------------------------------------------------------
create or replace function app_private.qm_folder_ok(p_folder text, p_write boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when p_folder in ('inspection', 'ncr', 'capa', 'document') then
      case when p_write then public.has_permission('quality.inspect') or public.has_permission('quality.manage') else public.has_permission('quality.view') end
    when p_folder = 'complaint' then
      case when p_write then public.has_permission('quality.raise') or public.has_permission('quality.manage') else public.has_permission('quality.view') end
    when p_folder in ('breakdown', 'work_order', 'machine') then
      case when p_write then public.has_permission('maintenance.request') or public.has_permission('maintenance.execute') or public.has_permission('maintenance.manage')
           else public.has_permission('maintenance.view') end
    else false end
$$;

do $$
begin
  if exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('qm-files', 'qm-files', false, 26214400, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel'])
    on conflict (id) do nothing;
    execute $p$ drop policy if exists "qm files read" on storage.objects $p$;
    execute $p$ drop policy if exists "qm files upload" on storage.objects $p$;
    execute $p$ create policy "qm files read" on storage.objects for select to authenticated
      using (bucket_id = 'qm-files' and app_private.qm_folder_ok((storage.foldername(name))[1], false)) $p$;
    execute $p$ create policy "qm files upload" on storage.objects for insert to authenticated
      with check (bucket_id = 'qm-files' and app_private.qm_folder_ok((storage.foldername(name))[1], true)) $p$;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Inspection templates
-- ---------------------------------------------------------------------------
create table public.quality_templates (
  id                   uuid primary key default gen_random_uuid(),
  template_number      text not null unique,
  name                 text not null check (length(trim(name)) > 0),
  stage                text not null check (stage in ('incoming_paper', 'incoming_consumable', 'corrugation', 'printing', 'conversion', 'stitching', 'pasting', 'finished_goods')),
  material_category_id uuid references public.material_categories(id),
  product_category     text,
  ply                  smallint check (ply is null or ply in (3, 5, 7)),
  customer_id          uuid references public.customers(id),
  product_id           uuid references public.products(id),
  sampling_frequency   text,
  sample_pct           numeric(6, 2) check (sample_pct is null or sample_pct between 0 and 100),
  sample_min           integer check (sample_min is null or sample_min >= 0),
  sample_max           integer check (sample_max is null or sample_max >= 0),
  accept_defects       integer check (accept_defects is null or accept_defects >= 0),
  instructions         text,
  is_active            boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid references public.profiles(id),
  updated_by           uuid references public.profiles(id)
);
create table public.quality_template_parameters (
  id              uuid primary key default gen_random_uuid(),
  template_id     uuid not null references public.quality_templates(id) on delete cascade,
  sort_order      integer not null default 0,
  name            text not null check (length(trim(name)) > 0),
  unit            text,
  value_type      text not null default 'number' check (value_type in ('number', 'pass_fail', 'text', 'choice')),
  choices         text[],
  limit_source    text not null default 'fixed' check (limit_source in ('fixed', 'spec_gsm', 'spec_bf', 'spec_reel_width', 'lot_weight', 'spec_length', 'spec_width',
                                                                         'spec_height', 'spec_burst', 'spec_thickness', 'spec_board_weight', 'spec_deckle', 'spec_cutting_length')),
  min_value       numeric,
  max_value       numeric,
  target_value    numeric,
  tol_type        text not null default 'abs' check (tol_type in ('abs', 'pct')),
  tol_minus       numeric check (tol_minus is null or tol_minus >= 0),
  tol_plus        numeric check (tol_plus is null or tol_plus >= 0),
  mandatory       boolean not null default true,
  defect_category text,
  frequency       text,
  instructions    text,
  created_at      timestamptz not null default now()
);
create index quality_template_parameters_idx on public.quality_template_parameters (template_id, sort_order);
create trigger a_quality_templates_metadata before insert or update on public.quality_templates for each row execute function app_private.set_row_metadata();
create trigger quality_templates_audit after insert or update or delete on public.quality_templates for each row execute function app_private.log_change();
create trigger quality_template_parameters_audit after insert or update or delete on public.quality_template_parameters for each row execute function app_private.log_change();

-- seed starting templates (targets from the specification / reel; tolerances are starting points to adjust)
create or replace function app_private.seed_template(p_name text, p_stage text, p_category text, p jsonb, p_extra jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; x jsonb; n integer := 0;
begin
  insert into public.quality_templates (template_number, name, stage, material_category_id, sampling_frequency, sample_pct, sample_min, sample_max, accept_defects, instructions)
  values (app_private.next_document_number('QT8'), p_name, p_stage, (select id from public.material_categories where code = p_category),
          p_extra->>'frequency', nullif(p_extra->>'sample_pct', '')::numeric, nullif(p_extra->>'sample_min', '')::integer, nullif(p_extra->>'sample_max', '')::integer,
          nullif(p_extra->>'accept', '')::integer, p_extra->>'instructions')
  returning id into v;
  for x in select * from jsonb_array_elements(p) loop
    n := n + 1;
    insert into public.quality_template_parameters (template_id, sort_order, name, unit, value_type, limit_source, min_value, max_value, target_value, tol_type, tol_minus, tol_plus, mandatory, defect_category, instructions)
    values (v, n * 10, x->>'name', x->>'unit', coalesce(x->>'type', 'pass_fail'), coalesce(x->>'source', 'fixed'), nullif(x->>'min', '')::numeric, nullif(x->>'max', '')::numeric,
            nullif(x->>'target', '')::numeric, coalesce(x->>'tol_type', 'abs'), nullif(x->>'minus', '')::numeric, nullif(x->>'plus', '')::numeric,
            coalesce((x->>'mandatory')::boolean, true), x->>'defect', x->>'note');
  end loop;
  return v;
end $$;

do $$
begin
  perform app_private.seed_template('Kraft paper reel — incoming', 'incoming_paper', 'kraft_paper', '[
    {"name":"GSM","unit":"GSM","type":"number","source":"spec_gsm","tol_type":"pct","minus":"5","plus":"5","defect":"GSM variation","note":"Weigh a 10 × 10 cm sample × 100"},
    {"name":"BF","unit":"BF","type":"number","source":"spec_bf","minus":"1","defect":"Low BF"},
    {"name":"Reel width","unit":"mm","type":"number","source":"spec_reel_width","minus":"5","plus":"5","defect":"Width variation"},
    {"name":"Actual weight","unit":"kg","type":"number","source":"lot_weight","tol_type":"pct","minus":"1","plus":"5","defect":"Weight shortage"},
    {"name":"Moisture content","unit":"%","type":"number","mandatory":false,"defect":"High moisture","note":"Set your accepted moisture range in the template"},
    {"name":"Paper appearance","defect":"Appearance"},
    {"name":"Surface quality","defect":"Surface defect"},
    {"name":"Edge damage","defect":"Edge damage"},
    {"name":"Reel damage","defect":"Reel damage"},
    {"name":"Colour variation","defect":"Colour variation","mandatory":false},
    {"name":"Other observations","type":"text","mandatory":false}]'::jsonb, '{"frequency":"Every reel received"}'::jsonb);
  perform app_private.seed_template('Printing ink — incoming', 'incoming_consumable', 'printing_ink', '[
    {"name":"Shade match against standard","defect":"Shade variation"},{"name":"Viscosity","unit":"sec (Ford cup)","type":"number","mandatory":false},
    {"name":"pH","unit":"pH","type":"number","mandatory":false},{"name":"Container / label condition","defect":"Packaging"},{"name":"Observations","type":"text","mandatory":false}]'::jsonb);
  perform app_private.seed_template('Stitching wire — incoming', 'incoming_consumable', 'stitching_wire', '[
    {"name":"Wire gauge / thickness","unit":"mm","type":"number","mandatory":false},{"name":"Coating / finish","defect":"Coating defect"},
    {"name":"Rust free","defect":"Rust"},{"name":"Coil winding","defect":"Coil defect"},{"name":"Observations","type":"text","mandatory":false}]'::jsonb);
  perform app_private.seed_template('Starch — incoming', 'incoming_consumable', 'starch', '[
    {"name":"Moisture","unit":"%","type":"number","mandatory":false},{"name":"Viscosity","unit":"sec","type":"number","mandatory":false},
    {"name":"Colour / foreign matter","defect":"Contamination"},{"name":"Bag condition","defect":"Packaging"},{"name":"Observations","type":"text","mandatory":false}]'::jsonb);
  perform app_private.seed_template('Gum / glue — incoming', 'incoming_consumable', 'gum', '[
    {"name":"Viscosity","unit":"sec","type":"number","mandatory":false},{"name":"Solid content","unit":"%","type":"number","mandatory":false},
    {"name":"Tack / bonding trial","defect":"Weak bonding"},{"name":"Observations","type":"text","mandatory":false}]'::jsonb);
  perform app_private.seed_template('Caustic soda — incoming', 'incoming_consumable', 'caustic_soda', '[
    {"name":"Purity","unit":"%","type":"number","mandatory":false},{"name":"Flakes free-flowing (no lumps)","defect":"Lumps"},
    {"name":"Bag condition","defect":"Packaging"},{"name":"Observations","type":"text","mandatory":false}]'::jsonb);
  perform app_private.seed_template('Borax — incoming', 'incoming_consumable', 'borax', '[
    {"name":"Purity","unit":"%","type":"number","mandatory":false},{"name":"Free-flowing (no lumps)","defect":"Lumps"},
    {"name":"Bag condition","defect":"Packaging"},{"name":"Observations","type":"text","mandatory":false}]'::jsonb);
  perform app_private.seed_template('Other consumables — incoming', 'incoming_consumable', null, '[
    {"name":"As per purchase order specification","defect":"Specification mismatch"},{"name":"Packaging / labelling","defect":"Packaging"},
    {"name":"Observations","type":"text","mandatory":false}]'::jsonb);
  perform app_private.seed_template('Corrugated board', 'corrugation', null, '[
    {"name":"Board ply configuration as per specification","defect":"Wrong ply"},
    {"name":"Paper GSM by layer as per specification","defect":"Wrong paper"},
    {"name":"Paper BF by layer as per specification","defect":"Wrong paper"},
    {"name":"Board thickness","unit":"mm","type":"number","source":"spec_thickness","minus":"0.3","plus":"0.3","defect":"Thickness variation"},
    {"name":"Board width (deckle)","unit":"mm","type":"number","source":"spec_deckle","minus":"3","plus":"3","defect":"Size variation"},
    {"name":"Board length (cutting)","unit":"mm","type":"number","source":"spec_cutting_length","minus":"3","plus":"3","defect":"Size variation"},
    {"name":"Board weight","unit":"GSM","type":"number","source":"spec_board_weight","tol_type":"pct","minus":"5","plus":"5","defect":"Board weight variation"},
    {"name":"Moisture content","unit":"%","type":"number","mandatory":false,"defect":"High moisture"},
    {"name":"Flute formation","defect":"Flute defect"},{"name":"Adhesive bonding","defect":"Weak bonding"},
    {"name":"No delamination","defect":"Delamination"},{"name":"No warping","defect":"Warping"},{"name":"No crush damage","defect":"Crush damage"},
    {"name":"Edge quality","defect":"Edge defect"},
    {"name":"Board burst strength","unit":"kg/cm²","type":"number","source":"spec_burst","minus":"0","defect":"Low burst strength"}]'::jsonb,
    '{"frequency":"First board, then every 2 hours / each size change"}'::jsonb);
  perform app_private.seed_template('Printing', 'printing', null, '[
    {"name":"Matches approved artwork","defect":"Artwork mismatch","note":"Open the job artwork and compare"},
    {"name":"Print colour accuracy","defect":"Colour variation"},{"name":"Print registration","defect":"Registration"},
    {"name":"Print position","defect":"Print position"},{"name":"Print clarity","defect":"Poor clarity"},{"name":"Ink coverage","defect":"Ink coverage"},
    {"name":"No smudging","defect":"Smudging"},{"name":"No misalignment","defect":"Misalignment"},{"name":"No missing print","defect":"Missing print"},
    {"name":"No print damage","defect":"Print damage"},{"name":"Barcode / QR code scans correctly","defect":"Barcode failure","mandatory":false}]'::jsonb,
    '{"frequency":"First print approval, then every 500 sheets"}'::jsonb);
  perform app_private.seed_template('Conversion (sheet cutting, slotting, die cutting)', 'conversion', null, '[
    {"name":"Box length","unit":"mm","type":"number","source":"spec_length","minus":"2","plus":"2","defect":"Incorrect dimensions"},
    {"name":"Box width","unit":"mm","type":"number","source":"spec_width","minus":"2","plus":"2","defect":"Incorrect dimensions"},
    {"name":"Box height","unit":"mm","type":"number","source":"spec_height","minus":"2","plus":"2","defect":"Incorrect dimensions"},
    {"name":"Slot position","unit":"mm","type":"number","mandatory":false,"defect":"Slot position"},
    {"name":"Slot width","unit":"mm","type":"number","mandatory":false,"defect":"Slot width"},
    {"name":"Creasing accuracy","defect":"Creasing"},{"name":"Cutting accuracy","defect":"Cutting"},
    {"name":"Die-cut accuracy","defect":"Die-cut","mandatory":false},
    {"name":"Flap dimension","unit":"mm","type":"number","mandatory":false,"defect":"Flap size"},
    {"name":"Joint alignment","defect":"Joint alignment"}]'::jsonb, '{"frequency":"First piece, then every 500 pieces"}'::jsonb);
  perform app_private.seed_template('Stitching', 'stitching', null, '[
    {"name":"Stitching position","defect":"Stitch position"},{"name":"Stitching pitch","unit":"mm","type":"number","mandatory":false,"defect":"Stitch pitch"},
    {"name":"Stitching wire quality","defect":"Wire quality"},{"name":"Stitching alignment","defect":"Stitch alignment"},
    {"name":"Joint strength","defect":"Stitching failure"},{"name":"Number of stitches","unit":"nos","type":"number","mandatory":false,"defect":"Missing stitches"},
    {"name":"Wire penetration","defect":"Wire penetration"},{"name":"No open joint","defect":"Open joint"},{"name":"No damaged board","defect":"Board damage"}]'::jsonb);
  perform app_private.seed_template('Pasting', 'pasting', null, '[
    {"name":"Glue application","defect":"Glue application"},{"name":"Pasting alignment","defect":"Pasting alignment"},
    {"name":"Joint bonding","defect":"Pasting failure"},{"name":"No glue overflow","defect":"Glue overflow"},{"name":"No open joint","defect":"Open joint"},
    {"name":"Drying quality","defect":"Drying"},{"name":"Adhesive strength","defect":"Weak bonding"}]'::jsonb);
  perform app_private.seed_template('Finished goods', 'finished_goods', null, '[
    {"name":"Box length","unit":"mm","type":"number","source":"spec_length","minus":"3","plus":"3","defect":"Incorrect dimensions"},
    {"name":"Box width","unit":"mm","type":"number","source":"spec_width","minus":"3","plus":"3","defect":"Incorrect dimensions"},
    {"name":"Box height","unit":"mm","type":"number","source":"spec_height","minus":"3","plus":"3","defect":"Incorrect dimensions"},
    {"name":"Burst strength","unit":"kg/cm²","type":"number","source":"spec_burst","minus":"0","mandatory":false,"defect":"Weak board"},
    {"name":"Print as per approved artwork","defect":"Printing defects","mandatory":false},
    {"name":"Joint (stitching / pasting) OK","defect":"Joint failure"},
    {"name":"No physical damage","defect":"Box damage"},{"name":"Bundle count and labelling","defect":"Quantity shortage"}]'::jsonb,
    '{"frequency":"Every FG receipt","sample_pct":"2","sample_min":"5","sample_max":"125","accept":"0"}'::jsonb);
end $$;

-- the most specific active template for the situation: product > customer > ply / category > general
create or replace function app_private.pick_template(p_stage text, p_ctx jsonb)
returns uuid language sql stable security definer set search_path = '' as $$
  select t.id from public.quality_templates t
   where t.is_active and t.stage = p_stage
     and (t.product_id is null or t.product_id = nullif(p_ctx->>'product_id', '')::uuid)
     and (t.customer_id is null or t.customer_id = nullif(p_ctx->>'customer_id', '')::uuid)
     and (t.ply is null or t.ply = nullif(p_ctx->>'ply', '')::smallint)
     and (t.material_category_id is null or t.material_category_id = nullif(p_ctx->>'material_category_id', '')::uuid)
     and (t.product_category is null or lower(t.product_category) = lower(coalesce(p_ctx->>'product_category', '')))
   order by (t.product_id is not null) desc, (t.customer_id is not null) desc, (t.material_category_id is not null) desc, (t.ply is not null) desc,
            (t.product_category is not null) desc, t.created_at
   limit 1
$$;

-- unit conversion of specification sizes to millimetres
create or replace function app_private.to_mm(v numeric, u text)
returns numeric language sql immutable as $$
  select case when v is null then null when lower(coalesce(u, 'mm')) in ('inch', 'in') then round(v * 25.4, 2) when lower(coalesce(u, 'mm')) = 'cm' then v * 10 else v end
$$;

-- what to inspect against: specification revision / reel values for this context
create or replace function app_private.quality_context(p jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare ctx jsonb := '{}'::jsonb; l public.material_lots%rowtype; j public.production_jobs%rowtype; fr public.fg_receipts%rowtype; rev public.product_spec_revisions%rowtype;
        v_rev uuid := nullif(p->>'spec_revision_id', '')::uuid; v_product uuid := nullif(p->>'product_id', '')::uuid; m public.materials%rowtype;
begin
  if nullif(p->>'lot_id', '') is not null then
    select * into l from public.material_lots where id = (p->>'lot_id')::uuid;
    select * into m from public.materials where id = l.material_id;
    ctx := ctx || jsonb_build_object('lot_id', l.id, 'lot_number', l.lot_number, 'material_id', l.material_id, 'material_name', m.material_name, 'material_category_id', m.category_id,
      'supplier_id', l.supplier_id, 'supplier_name', l.supplier_name, 'grn_id', l.grn_id, 'gsm', coalesce(l.gsm, m.gsm), 'bf', coalesce(l.bf, m.bf),
      'reel_width', coalesce(l.reel_size_mm, m.reel_size_mm), 'lot_weight', coalesce(l.original_weight, l.received_quantity), 'paper_layer', l.paper_layer, 'paper_kind', l.paper_kind,
      'lot_quality', l.quality_status);
  end if;
  if nullif(p->>'material_id', '') is not null and l.id is null then
    select * into m from public.materials where id = (p->>'material_id')::uuid;
    ctx := ctx || jsonb_build_object('material_id', m.id, 'material_name', m.material_name, 'material_category_id', m.category_id);
  end if;
  if nullif(p->>'fg_receipt_id', '') is not null then
    select * into fr from public.fg_receipts where id = (p->>'fg_receipt_id')::uuid;
    ctx := ctx || jsonb_build_object('fg_receipt_id', fr.id, 'receipt_number', fr.receipt_number, 'receivable', fr.receivable_quantity, 'fg_status', fr.receipt_status);
    p := p || jsonb_build_object('production_job_id', fr.production_job_id);
  end if;
  if nullif(p->>'production_job_id', '') is not null then
    select * into j from public.production_jobs where id = (p->>'production_job_id')::uuid;
    v_product := coalesce(v_product, j.product_id); v_rev := coalesce(v_rev, j.spec_revision_id);
    ctx := ctx || jsonb_build_object('production_job_id', j.id, 'job_number', j.job_number, 'sales_order_id', j.sales_order_id, 'order_item_id', j.order_item_id,
      'customer_id', j.customer_id, 'artwork_id', j.artwork_id, 'job_quantity', j.planned_quantity);
  end if;
  if v_rev is null and v_product is not null then select current_spec_id into v_rev from public.products where id = v_product; end if;
  if v_rev is not null then
    select * into rev from public.product_spec_revisions where id = v_rev;
    v_product := coalesce(v_product, rev.product_id);
    ctx := ctx || jsonb_build_object('spec_revision_id', rev.id, 'spec_revision_no', rev.revision_no, 'ply', rev.ply,
      'spec_length', app_private.to_mm(rev.length, rev.dimension_unit), 'spec_width', app_private.to_mm(rev.width, rev.dimension_unit),
      'spec_height', app_private.to_mm(rev.height, rev.dimension_unit), 'spec_burst', rev.burst_strength, 'spec_thickness', rev.board_thickness_mm,
      'spec_board_weight', rev.board_weight_gsm, 'spec_deckle', rev.deckle_mm, 'spec_cutting_length', rev.cutting_length_mm,
      'gsm_config', rev.gsm_config, 'bf_config', rev.bf_config, 'printing_required', rev.printing_required);
  end if;
  if v_product is not null then
    ctx := ctx || (select jsonb_build_object('product_id', pr.id, 'product_name', pr.product_name, 'product_category', pr.product_category,
                     'customer_id', coalesce(ctx->>'customer_id', pr.customer_id::text)) from public.products pr where pr.id = v_product);
  end if;
  if nullif(p->>'machine_id', '') is not null then ctx := ctx || jsonb_build_object('machine_id', p->>'machine_id'); end if;
  if nullif(p->>'customer_id', '') is not null then ctx := ctx || jsonb_build_object('customer_id', p->>'customer_id'); end if;
  return ctx;
end $$;

-- the form: template + each parameter with its resolved limits
create or replace function public.quality_inspection_form(p_stage text, p jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare ctx jsonb; tid uuid; t public.quality_templates%rowtype; params jsonb := '[]'::jsonb; x public.quality_template_parameters%rowtype;
        tgt numeric; mn numeric; mx numeric; note text;
begin
  if not (public.has_permission('quality.inspect') or public.has_permission('quality.view')) then raise exception 'You do not have permission to view inspections.' using errcode = '42501'; end if;
  ctx := app_private.quality_context(p);
  tid := coalesce(nullif(p->>'template_id', '')::uuid, app_private.pick_template(p_stage, ctx));
  select * into t from public.quality_templates where id = tid;
  for x in select * from public.quality_template_parameters where template_id = tid order by sort_order, name loop
    note := null;
    if x.limit_source = 'fixed' then tgt := x.target_value; mn := x.min_value; mx := x.max_value;
    else
      tgt := nullif(ctx->>(case x.limit_source when 'spec_gsm' then 'gsm' when 'spec_bf' then 'bf' when 'spec_reel_width' then 'reel_width' when 'lot_weight' then 'lot_weight' else x.limit_source end), '')::numeric;
      if tgt is null then note := 'No value in the specification — recorded only'; mn := null; mx := null;
      else
        mn := case when x.tol_minus is null then null when x.tol_type = 'pct' then round(tgt * (1 - x.tol_minus / 100), 3) else tgt - x.tol_minus end;
        mx := case when x.tol_plus is null then null when x.tol_type = 'pct' then round(tgt * (1 + x.tol_plus / 100), 3) else tgt + x.tol_plus end;
      end if;
    end if;
    params := params || jsonb_build_object('parameter_id', x.id, 'name', x.name, 'unit', x.unit, 'value_type', x.value_type, 'choices', to_jsonb(x.choices),
      'target', tgt, 'min', mn, 'max', mx, 'mandatory', x.mandatory, 'defect_category', x.defect_category, 'instructions', x.instructions, 'note', note, 'source', x.limit_source);
  end loop;
  return jsonb_build_object('template', case when t.id is null then null else jsonb_build_object('id', t.id, 'name', t.name, 'instructions', t.instructions,
           'sampling_frequency', t.sampling_frequency, 'sample_pct', t.sample_pct, 'sample_min', t.sample_min, 'sample_max', t.sample_max, 'accept_defects', t.accept_defects) end,
         'parameters', params, 'context', ctx);
end $$;

create or replace function public.save_quality_template(p_id uuid, p jsonb, p_params jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := p_id; x jsonb; n integer := 0;
begin
  perform app_private.require_permission('quality.manage');
  -- switching a template on or off only
  if p_id is not null and p_params is null then
    update public.quality_templates set is_active = coalesce((p->>'is_active')::boolean, is_active) where id = p_id;
    if not found then raise exception 'Template not found.'; end if;
    return p_id;
  end if;
  if nullif(trim(p->>'name'), '') is null then raise exception 'Give the template a name.'; end if;
  if jsonb_array_length(coalesce(p_params, '[]'::jsonb)) = 0 then raise exception 'Add at least one inspection parameter.'; end if;
  if v is null then
    insert into public.quality_templates (template_number, name, stage) values (app_private.next_document_number('QT8'), trim(p->>'name'), p->>'stage') returning id into v;
  elsif not exists (select 1 from public.quality_templates where id = v) then raise exception 'Template not found.';
  end if;
  update public.quality_templates set name = trim(p->>'name'), stage = coalesce(nullif(p->>'stage', ''), stage),
         material_category_id = nullif(p->>'material_category_id', '')::uuid, product_category = nullif(trim(p->>'product_category'), ''),
         ply = nullif(p->>'ply', '')::smallint, customer_id = nullif(p->>'customer_id', '')::uuid, product_id = nullif(p->>'product_id', '')::uuid,
         sampling_frequency = nullif(trim(p->>'sampling_frequency'), ''), sample_pct = nullif(p->>'sample_pct', '')::numeric,
         sample_min = nullif(p->>'sample_min', '')::integer, sample_max = nullif(p->>'sample_max', '')::integer, accept_defects = nullif(p->>'accept_defects', '')::integer,
         instructions = nullif(trim(p->>'instructions'), ''), is_active = coalesce((p->>'is_active')::boolean, true)
   where id = v;
  -- parameters are replaced as a set; past inspections keep their own snapshot of names and limits
  delete from public.quality_template_parameters where template_id = v;
  for x in select * from jsonb_array_elements(p_params) loop
    n := n + 1;
    if nullif(trim(x->>'name'), '') is null then raise exception 'Parameter % needs a name.', n; end if;
    if nullif(x->>'min_value', '')::numeric > nullif(x->>'max_value', '')::numeric then raise exception '%: minimum is above maximum.', x->>'name'; end if;
    insert into public.quality_template_parameters (template_id, sort_order, name, unit, value_type, choices, limit_source, min_value, max_value, target_value, tol_type, tol_minus, tol_plus,
                                                    mandatory, defect_category, frequency, instructions)
    values (v, n * 10, trim(x->>'name'), nullif(trim(x->>'unit'), ''), coalesce(nullif(x->>'value_type', ''), 'number'),
            case when jsonb_typeof(x->'choices') = 'array' then array(select jsonb_array_elements_text(x->'choices')) end,
            coalesce(nullif(x->>'limit_source', ''), 'fixed'), nullif(x->>'min_value', '')::numeric, nullif(x->>'max_value', '')::numeric, nullif(x->>'target_value', '')::numeric,
            coalesce(nullif(x->>'tol_type', ''), 'abs'), nullif(x->>'tol_minus', '')::numeric, nullif(x->>'tol_plus', '')::numeric, coalesce((x->>'mandatory')::boolean, true),
            nullif(trim(x->>'defect_category'), ''), nullif(trim(x->>'frequency'), ''), nullif(trim(x->>'instructions'), ''));
  end loop;
  return v;
end $$;
