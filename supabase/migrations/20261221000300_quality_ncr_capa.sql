-- =============================================================================
-- PHASE 8 (part 3): NCR, CAPA, customer complaints, quality documents,
-- attachments, quality alerts, dashboard figures, views and security.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Non-conformance reports
-- ---------------------------------------------------------------------------
create table public.quality_ncrs (
  id                     uuid primary key default gen_random_uuid(),
  ncr_number             text not null unique,
  plant_id               uuid not null references public.plants(id),
  ncr_date               date not null,
  status                 text not null default 'open' check (status in ('open', 'investigation', 'corrective_action', 'verification', 'closed', 'cancelled')),
  source                 text not null default 'manual' check (source in ('inspection', 'complaint', 'manual')),
  inspection_id          uuid references public.quality_inspections(id),
  complaint_id           uuid,
  department             text,
  production_job_id      uuid references public.production_jobs(id),
  sales_order_id         uuid references public.sales_orders(id),
  product_id             uuid references public.products(id),
  customer_id            uuid references public.customers(id),
  supplier_id            uuid references public.suppliers(id),
  lot_id                 uuid references public.material_lots(id),
  machine_id             uuid references public.machines(id),
  defect_category        text not null,
  defect_description     text not null,
  defective_quantity     numeric(14, 3) check (defective_quantity is null or defective_quantity >= 0),
  responsible_department text,
  containment_action     text,
  root_cause             text,
  corrective_action      text,
  preventive_action      text,
  responsible_person_id  uuid references public.profiles(id),
  target_closure_date    date,
  verification_status    text not null default 'pending' check (verification_status in ('pending', 'effective', 'not_effective')),
  verification_remarks   text,
  verified_by            uuid references public.profiles(id),
  verified_at            timestamptz,
  closure_exception      text,
  closed_by              uuid references public.profiles(id),
  closed_at              timestamptz,
  cancel_reason          text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  created_by             uuid references public.profiles(id),
  updated_by             uuid references public.profiles(id)
);
create unique index quality_ncrs_inspection_key on public.quality_ncrs (inspection_id) where inspection_id is not null and status <> 'cancelled';
create trigger a_quality_ncrs_metadata before insert or update on public.quality_ncrs for each row execute function app_private.set_row_metadata();
create trigger quality_ncrs_audit after insert or update or delete on public.quality_ncrs for each row execute function app_private.log_change();

create table public.quality_ncr_history (
  id          uuid primary key default gen_random_uuid(),
  ncr_id      uuid not null references public.quality_ncrs(id),
  from_status text,
  to_status   text not null,
  remarks     text,
  changed_at  timestamptz not null default clock_timestamp(),
  changed_by  uuid references public.profiles(id),
  changed_by_name text
);
create trigger b_ncr_history_guard before update or delete on public.quality_ncr_history for each row execute function app_private.qi_children_guard();

-- ---------------------------------------------------------------------------
-- CAPA (corrective and preventive actions) with root cause analysis
-- ---------------------------------------------------------------------------
create table public.quality_capas (
  id                    uuid primary key default gen_random_uuid(),
  capa_number           text not null unique,
  plant_id              uuid not null references public.plants(id),
  ncr_id                uuid references public.quality_ncrs(id),
  complaint_id          uuid,
  action_type           text not null check (action_type in ('corrective', 'preventive')),
  root_cause            text,
  five_whys             jsonb not null default '[]'::jsonb,
  fishbone              jsonb not null default '{}'::jsonb,
  action_description    text not null,
  owner_id              uuid references public.profiles(id),
  target_date           date not null,
  status                text not null default 'open' check (status in ('open', 'in_progress', 'completed', 'verified', 'not_effective', 'cancelled')),
  completed_at          timestamptz,
  completion_notes      text,
  effective             boolean,
  verification_notes    text,
  verified_by           uuid references public.profiles(id),
  verified_at           timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  created_by            uuid references public.profiles(id),
  updated_by            uuid references public.profiles(id),
  check (ncr_id is not null or complaint_id is not null)
);
create trigger a_quality_capas_metadata before insert or update on public.quality_capas for each row execute function app_private.set_row_metadata();
create trigger quality_capas_audit after insert or update or delete on public.quality_capas for each row execute function app_private.log_change();

-- ---------------------------------------------------------------------------
-- Customer complaints
-- ---------------------------------------------------------------------------
create table public.customer_complaints (
  id                   uuid primary key default gen_random_uuid(),
  complaint_number     text not null unique,
  plant_id             uuid not null references public.plants(id),
  customer_id          uuid not null references public.customers(id),
  sales_order_id       uuid references public.sales_orders(id),
  product_id           uuid references public.products(id),
  dispatch_order_id    uuid references public.dispatch_orders(id),
  complaint_date       date not null,
  category             text not null check (category in ('box_damage', 'incorrect_dimensions', 'printing_defects', 'weak_board', 'delamination', 'stitching_failure',
                                                         'pasting_failure', 'quantity_shortage', 'packaging_issues', 'other')),
  description          text not null,
  affected_quantity    numeric(14, 3) check (affected_quantity is null or affected_quantity >= 0),
  severity             text not null default 'medium' check (severity in ('low', 'medium', 'high', 'critical')),
  status               text not null default 'open' check (status in ('open', 'investigation', 'action_taken', 'closed', 'cancelled')),
  immediate_action     text,
  root_cause           text,
  corrective_action    text,
  preventive_action    text,
  customer_response    text,
  ncr_id               uuid references public.quality_ncrs(id),
  closure_date         date,
  closed_by            uuid references public.profiles(id),
  cancel_reason        text,
  client_request_id    uuid unique,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid references public.profiles(id),
  updated_by           uuid references public.profiles(id)
);
alter table public.quality_ncrs add constraint quality_ncrs_complaint_fk foreign key (complaint_id) references public.customer_complaints(id);
alter table public.quality_capas add constraint quality_capas_complaint_fk foreign key (complaint_id) references public.customer_complaints(id);
create trigger a_customer_complaints_metadata before insert or update on public.customer_complaints for each row execute function app_private.set_row_metadata();
create trigger customer_complaints_audit after insert or update or delete on public.customer_complaints for each row execute function app_private.log_change();

-- ---------------------------------------------------------------------------
-- Quality documents (versions) and attachments for quality / maintenance records
-- ---------------------------------------------------------------------------
create table public.quality_documents (
  id              uuid primary key default gen_random_uuid(),
  document_number text not null unique,
  plant_id        uuid not null references public.plants(id),
  title           text not null check (length(trim(title)) > 0),
  doc_type        text not null check (doc_type in ('inspection_report', 'incoming_report', 'fg_report', 'ncr_report', 'capa_report', 'complaint_report', 'certificate',
                                                   'supplier_report', 'product_spec', 'procedure', 'other')),
  supplier_id     uuid references public.suppliers(id),
  customer_id     uuid references public.customers(id),
  product_id      uuid references public.products(id),
  description     text,
  status          text not null default 'draft' check (status in ('draft', 'approved', 'obsolete')),
  current_version integer not null default 0,
  valid_until     date,
  approved_by     uuid references public.profiles(id),
  approved_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references public.profiles(id),
  updated_by      uuid references public.profiles(id)
);
create table public.quality_document_versions (
  id            uuid primary key default gen_random_uuid(),
  document_id   uuid not null references public.quality_documents(id),
  version_no    integer not null,
  file_name     text not null,
  storage_path  text not null unique,
  mime_type     text,
  size_bytes    bigint,
  notes         text,
  uploaded_at   timestamptz not null default now(),
  uploaded_by   uuid references public.profiles(id),
  uploaded_by_name text,
  unique (document_id, version_no)
);
create table public.qm_attachments (
  id            uuid primary key default gen_random_uuid(),
  entity_type   text not null check (entity_type in ('inspection', 'ncr', 'capa', 'complaint', 'breakdown', 'work_order', 'machine')),
  entity_id     uuid not null,
  file_name     text not null,
  storage_path  text not null unique,
  mime_type     text,
  size_bytes    bigint,
  caption       text,
  uploaded_at   timestamptz not null default now(),
  uploaded_by   uuid references public.profiles(id),
  uploaded_by_name text
);
create index qm_attachments_entity_idx on public.qm_attachments (entity_type, entity_id);
create trigger a_quality_documents_metadata before insert or update on public.quality_documents for each row execute function app_private.set_row_metadata();
create trigger quality_documents_audit after insert or update or delete on public.quality_documents for each row execute function app_private.log_change();
create trigger quality_document_versions_audit after insert on public.quality_document_versions for each row execute function app_private.log_change();
create trigger b_qdv_guard before update or delete on public.quality_document_versions for each row execute function app_private.qi_children_guard();
create trigger b_qma_guard before update or delete on public.qm_attachments for each row execute function app_private.qi_children_guard();

create or replace function app_private.storage_has(p_bucket text, p_path text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare ok boolean;
begin
  if to_regclass('storage.objects') is null then return true; end if;
  execute 'select exists (select 1 from storage.objects where bucket_id = $1 and name = $2)' into ok using p_bucket, p_path;
  return ok;
end $$;

create or replace function public.add_qm_attachment(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_type text := p->>'entity_type'; v_path text := nullif(trim(p->>'storage_path'), ''); v_id uuid;
begin
  if not app_private.qm_folder_ok(v_type, true) then raise exception 'You do not have permission to add files here.' using errcode = '42501'; end if;
  if v_path is null or split_part(v_path, '/', 1) <> v_type or split_part(v_path, '/', 2) <> (p->>'entity_id') or v_path like '%..%' then raise exception 'The file is not in this record''s folder.'; end if;
  if not app_private.storage_has('qm-files', v_path) then raise exception 'The uploaded file was not found. Upload it again.'; end if;
  if coalesce((p->>'size_bytes')::bigint, 0) > 26214400 then raise exception 'Files can be at most 25 MB.'; end if;
  select id into v_id from public.qm_attachments where storage_path = v_path;
  if v_id is not null then return v_id; end if;
  insert into public.qm_attachments (entity_type, entity_id, file_name, storage_path, mime_type, size_bytes, caption, uploaded_by, uploaded_by_name)
  values (v_type, (p->>'entity_id')::uuid, left(coalesce(nullif(trim(p->>'file_name'), ''), 'file'), 200), v_path, p->>'mime_type', nullif(p->>'size_bytes', '')::bigint,
          nullif(trim(p->>'caption'), ''), auth.uid(), app_private.current_username())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.save_quality_document(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := p_id; d public.quality_documents%rowtype; v_path text := nullif(trim(p->>'storage_path'), ''); v_no integer;
begin
  perform app_private.require_permission('quality.manage');
  if v is null then
    if nullif(trim(p->>'title'), '') is null then raise exception 'Give the document a title.'; end if;
    insert into public.quality_documents (document_number, plant_id, title, doc_type) values (app_private.next_document_number('QDOC'), app_private.my_plant(), trim(p->>'title'), coalesce(nullif(p->>'doc_type', ''), 'other'))
    returning id into v;
  end if;
  select * into d from public.quality_documents where id = v for update;
  if not found then raise exception 'Document not found.'; end if;
  update public.quality_documents set title = coalesce(nullif(trim(p->>'title'), ''), title), doc_type = coalesce(nullif(p->>'doc_type', ''), doc_type),
         supplier_id = case when p ? 'supplier_id' then nullif(p->>'supplier_id', '')::uuid else supplier_id end,
         customer_id = case when p ? 'customer_id' then nullif(p->>'customer_id', '')::uuid else customer_id end,
         product_id = case when p ? 'product_id' then nullif(p->>'product_id', '')::uuid else product_id end,
         description = case when p ? 'description' then nullif(trim(p->>'description'), '') else description end,
         valid_until = case when p ? 'valid_until' then nullif(p->>'valid_until', '')::date else valid_until end
   where id = v;
  if v_path is not null then
    if split_part(v_path, '/', 1) <> 'document' or split_part(v_path, '/', 2) <> v::text or v_path like '%..%' then raise exception 'The file is not in this document''s folder.'; end if;
    if not app_private.storage_has('qm-files', v_path) then raise exception 'The uploaded file was not found. Upload it again.'; end if;
    if not exists (select 1 from public.quality_document_versions where storage_path = v_path) then
      v_no := d.current_version + 1;
      insert into public.quality_document_versions (document_id, version_no, file_name, storage_path, mime_type, size_bytes, notes, uploaded_by, uploaded_by_name)
      values (v, v_no, left(coalesce(nullif(trim(p->>'file_name'), ''), 'document'), 200), v_path, p->>'mime_type', nullif(p->>'size_bytes', '')::bigint,
              nullif(trim(p->>'notes'), ''), auth.uid(), app_private.current_username());
      -- a new version goes back to draft until it is approved
      update public.quality_documents set current_version = v_no, status = 'draft', approved_by = null, approved_at = null where id = v;
    end if;
  end if;
  return v;
end $$;

create or replace function public.set_quality_document_status(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.quality_documents%rowtype;
begin
  perform app_private.require_permission('quality.manage');
  select * into d from public.quality_documents where id = p_id for update;
  if not found then raise exception 'Document not found.'; end if;
  if p_status not in ('approved', 'obsolete', 'draft') then raise exception 'Unknown status.'; end if;
  if p_status = 'approved' and d.current_version = 0 then raise exception 'Upload the document file before approving it.'; end if;
  update public.quality_documents set status = p_status, approved_by = case when p_status = 'approved' then auth.uid() else approved_by end,
         approved_at = case when p_status = 'approved' then now() else approved_at end where id = p_id;
end $$;

-- ---------------------------------------------------------------------------
-- NCR commands
-- ---------------------------------------------------------------------------
create or replace function app_private.ncr_log(p_ncr uuid, p_from text, p_to text, p_remarks text)
returns void language sql security definer set search_path = '' as $$
  insert into public.quality_ncr_history (ncr_id, from_status, to_status, remarks, changed_by, changed_by_name) values (p_ncr, p_from, p_to, p_remarks, auth.uid(), app_private.current_username());
$$;

create or replace function public.create_ncr(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare qi public.quality_inspections%rowtype; c public.customer_complaints%rowtype; v_id uuid; v_plant uuid; v_cat text; v_desc text;
begin
  if not (public.has_permission('quality.inspect') or public.has_permission('quality.manage')) then raise exception 'You do not have permission to raise an NCR.' using errcode = '42501'; end if;
  if nullif(p->>'inspection_id', '') is not null then
    select * into qi from public.quality_inspections where id = (p->>'inspection_id')::uuid;
    if not found then raise exception 'Inspection not found.'; end if;
    select id into v_id from public.quality_ncrs where inspection_id = qi.id and status <> 'cancelled';
    if v_id is not null then return v_id; end if;   -- one NCR per failed inspection
    v_plant := qi.plant_id;
    v_cat := coalesce(nullif(trim(p->>'defect_category'), ''), (select string_agg(distinct defect_category, ', ') from public.quality_inspection_defects where inspection_id = qi.id), 'Inspection failure');
    v_desc := coalesce(nullif(trim(p->>'defect_description'), ''), format('%s inspection %s: %s. %s', initcap(replace(qi.stage, '_', ' ')), qi.inspection_number,
                       app_private.result_label(qi.stage, qi.result), coalesce(qi.remarks, '')));
  elsif nullif(p->>'complaint_id', '') is not null then
    select * into c from public.customer_complaints where id = (p->>'complaint_id')::uuid;
    if not found then raise exception 'Complaint not found.'; end if;
    if c.ncr_id is not null then return c.ncr_id; end if;
    v_plant := c.plant_id; v_cat := initcap(replace(c.category, '_', ' ')); v_desc := format('Customer complaint %s: %s', c.complaint_number, c.description);
  else
    v_plant := app_private.my_plant(); v_cat := nullif(trim(p->>'defect_category'), ''); v_desc := nullif(trim(p->>'defect_description'), '');
    if v_cat is null or v_desc is null then raise exception 'Give the defect category and description.'; end if;
  end if;
  insert into public.quality_ncrs (ncr_number, plant_id, ncr_date, source, inspection_id, complaint_id, department, production_job_id, sales_order_id, product_id, customer_id,
       supplier_id, lot_id, machine_id, defect_category, defect_description, defective_quantity, responsible_department, containment_action, responsible_person_id, target_closure_date)
  values (app_private.next_document_number('NCR'), v_plant, coalesce(nullif(p->>'ncr_date', '')::date, app_private.ist_today()),
       case when qi.id is not null then 'inspection' when c.id is not null then 'complaint' else 'manual' end, qi.id, c.id,
       coalesce(nullif(trim(p->>'department'), ''), case when qi.stage like 'incoming%' then 'Stores / purchase' when qi.stage = 'finished_goods' then 'Finished goods'
                when qi.stage is not null then 'Production' when c.id is not null then 'Sales' end),
       coalesce(nullif(p->>'production_job_id', '')::uuid, qi.production_job_id), coalesce(nullif(p->>'sales_order_id', '')::uuid, qi.sales_order_id, c.sales_order_id),
       coalesce(nullif(p->>'product_id', '')::uuid, qi.product_id, c.product_id), coalesce(nullif(p->>'customer_id', '')::uuid, qi.customer_id, c.customer_id),
       coalesce(nullif(p->>'supplier_id', '')::uuid, qi.supplier_id), coalesce(nullif(p->>'lot_id', '')::uuid, qi.lot_id), coalesce(nullif(p->>'machine_id', '')::uuid, qi.machine_id),
       v_cat, v_desc, coalesce(nullif(p->>'defective_quantity', '')::numeric, qi.rejected_quantity, c.affected_quantity),
       nullif(trim(p->>'responsible_department'), ''), nullif(trim(p->>'containment_action'), ''), nullif(p->>'responsible_person_id', '')::uuid,
       coalesce(nullif(p->>'target_closure_date', '')::date, app_private.ist_today() + 7))
  returning id into v_id;
  if c.id is not null then update public.customer_complaints set ncr_id = v_id where id = c.id; end if;
  perform app_private.ncr_log(v_id, null, 'open', 'NCR raised');
  perform app_private.notify(v_plant, 'ncr_created', 'warning', 'NCR ' || (select ncr_number from public.quality_ncrs where id = v_id) || ' raised', v_cat || ': ' || left(v_desc, 160),
    '/quality/ncr/' || v_id, 'quality.manage', 'quality_ncr', v_id);
  return v_id;
end $$;

create or replace function public.update_ncr(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.quality_ncrs%rowtype;
begin
  if not (public.has_permission('quality.manage') or public.has_permission('quality.inspect')) then raise exception 'You do not have permission to update NCRs.' using errcode = '42501'; end if;
  select * into n from public.quality_ncrs where id = p_id for update;
  if not found then raise exception 'NCR not found.'; end if;
  if n.status in ('closed', 'cancelled') then raise exception 'NCR % is %.', n.ncr_number, n.status; end if;
  update public.quality_ncrs set
    department = case when p ? 'department' then nullif(trim(p->>'department'), '') else department end,
    defect_category = coalesce(nullif(trim(p->>'defect_category'), ''), defect_category),
    defect_description = coalesce(nullif(trim(p->>'defect_description'), ''), defect_description),
    defective_quantity = case when p ? 'defective_quantity' then nullif(p->>'defective_quantity', '')::numeric else defective_quantity end,
    responsible_department = case when p ? 'responsible_department' then nullif(trim(p->>'responsible_department'), '') else responsible_department end,
    containment_action = case when p ? 'containment_action' then nullif(trim(p->>'containment_action'), '') else containment_action end,
    root_cause = case when p ? 'root_cause' then nullif(trim(p->>'root_cause'), '') else root_cause end,
    corrective_action = case when p ? 'corrective_action' then nullif(trim(p->>'corrective_action'), '') else corrective_action end,
    preventive_action = case when p ? 'preventive_action' then nullif(trim(p->>'preventive_action'), '') else preventive_action end,
    responsible_person_id = case when p ? 'responsible_person_id' then nullif(p->>'responsible_person_id', '')::uuid else responsible_person_id end,
    target_closure_date = case when p ? 'target_closure_date' then nullif(p->>'target_closure_date', '')::date else target_closure_date end
  where id = p_id;
end $$;

-- Open → Investigation → Corrective action → Verification → Closed, each step needing its information
create or replace function public.ncr_transition(p_id uuid, p_to text, p jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.quality_ncrs%rowtype; v_open integer; v_unverified integer; v_exc text;
begin
  select * into n from public.quality_ncrs where id = p_id for update;
  if not found then raise exception 'NCR not found.'; end if;
  if p ? 'root_cause' or p ? 'corrective_action' or p ? 'preventive_action' or p ? 'containment_action' or p ? 'responsible_person_id' then perform public.update_ncr(p_id, p); select * into n from public.quality_ncrs where id = p_id; end if;
  if p_to = 'cancelled' then
    perform app_private.require_permission('quality.manage');
    if n.status = 'closed' then raise exception 'A closed NCR cannot be cancelled.'; end if;
    update public.quality_ncrs set status = 'cancelled', cancel_reason = app_private.require_reason(p->>'reason', 'cancel the NCR') where id = p_id;
    perform app_private.ncr_log(p_id, n.status, 'cancelled', p->>'reason'); return;
  end if;
  if not (public.has_permission('quality.manage') or (public.has_permission('quality.inspect') and p_to in ('investigation', 'corrective_action'))) then
    raise exception 'You do not have permission to move this NCR to %.', replace(p_to, '_', ' ') using errcode = '42501';
  end if;
  if p_to = 'investigation' then
    if n.status <> 'open' then raise exception 'Only an open NCR goes to investigation.'; end if;
    if n.containment_action is null then raise exception 'Record the immediate containment action first.'; end if;
    if n.responsible_person_id is null and n.responsible_department is null then raise exception 'Name the responsible person or department.'; end if;
  elsif p_to = 'corrective_action' then
    if n.status <> 'investigation' then raise exception 'Complete the investigation first.'; end if;
    if n.root_cause is null then raise exception 'Record the root cause (use the CAPA root-cause analysis: 5 why / fishbone).'; end if;
  elsif p_to = 'verification' then
    if n.status <> 'corrective_action' then raise exception 'Corrective action must come before verification.'; end if;
    if n.corrective_action is null then raise exception 'Record the corrective action taken.'; end if;
    select count(*) into v_open from public.quality_capas where ncr_id = p_id and status in ('open', 'in_progress');
    if v_open > 0 then raise exception '% CAPA action(s) are still open — complete them first.', v_open; end if;
  elsif p_to = 'closed' then
    if n.status <> 'verification' then raise exception 'An NCR is closed after verification.'; end if;
    v_exc := nullif(trim(p->>'closure_exception'), '');
    select count(*) into v_unverified from public.quality_capas where ncr_id = p_id and status not in ('verified', 'cancelled');
    if (p->>'verification_status') is distinct from 'effective' or v_unverified > 0 or n.corrective_action is null or n.root_cause is null then
      if v_exc is null then
        raise exception 'To close, the corrective action must be verified as effective and every CAPA verified. Otherwise record an authorised exception.';
      end if;
      perform app_private.require_permission('quality.approve');
      v_exc := app_private.require_reason(v_exc, 'close the NCR by exception');
    end if;
    update public.quality_ncrs set verification_status = coalesce(nullif(p->>'verification_status', ''), verification_status),
           verification_remarks = nullif(trim(p->>'verification_remarks'), ''), verified_by = auth.uid(), verified_at = now(),
           closure_exception = v_exc, closed_by = auth.uid(), closed_at = now() where id = p_id;
  else
    raise exception 'Unknown NCR step %.', p_to;
  end if;
  update public.quality_ncrs set status = p_to where id = p_id;
  perform app_private.ncr_log(p_id, n.status, p_to, coalesce(v_exc, nullif(trim(p->>'remarks'), '')));
end $$;

-- ---------------------------------------------------------------------------
-- CAPA commands
-- ---------------------------------------------------------------------------
create or replace function public.save_capa(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := p_id; c public.quality_capas%rowtype; v_plant uuid;
begin
  if not (public.has_permission('quality.manage') or public.has_permission('quality.inspect')) then raise exception 'You do not have permission to manage CAPAs.' using errcode = '42501'; end if;
  if v is null then
    if nullif(p->>'ncr_id', '') is null and nullif(p->>'complaint_id', '') is null then raise exception 'A CAPA belongs to an NCR or a customer complaint.'; end if;
    if nullif(trim(p->>'action_description'), '') is null then raise exception 'Describe the action.'; end if;
    if nullif(p->>'target_date', '') is null then raise exception 'Set the target date.'; end if;
    v_plant := coalesce((select plant_id from public.quality_ncrs where id = nullif(p->>'ncr_id', '')::uuid), (select plant_id from public.customer_complaints where id = nullif(p->>'complaint_id', '')::uuid));
    insert into public.quality_capas (capa_number, plant_id, ncr_id, complaint_id, action_type, action_description, target_date)
    values (app_private.next_document_number('CAPA'), v_plant, nullif(p->>'ncr_id', '')::uuid, nullif(p->>'complaint_id', '')::uuid,
            coalesce(nullif(p->>'action_type', ''), 'corrective'), trim(p->>'action_description'), (p->>'target_date')::date)
    returning id into v;
  end if;
  select * into c from public.quality_capas where id = v for update;
  if c.status in ('verified', 'cancelled') then raise exception 'CAPA % is %.', c.capa_number, c.status; end if;
  update public.quality_capas set
    action_type = coalesce(nullif(p->>'action_type', ''), action_type),
    action_description = coalesce(nullif(trim(p->>'action_description'), ''), action_description),
    root_cause = case when p ? 'root_cause' then nullif(trim(p->>'root_cause'), '') else root_cause end,
    five_whys = case when jsonb_typeof(p->'five_whys') = 'array' then (select coalesce(jsonb_agg(w), '[]'::jsonb) from jsonb_array_elements(p->'five_whys') w where nullif(trim(w #>> '{}'), '') is not null) else five_whys end,
    fishbone = case when jsonb_typeof(p->'fishbone') = 'object' then p->'fishbone' else fishbone end,
    owner_id = case when p ? 'owner_id' then nullif(p->>'owner_id', '')::uuid else owner_id end,
    target_date = coalesce(nullif(p->>'target_date', '')::date, target_date),
    status = case when status = 'open' and (p ? 'root_cause' or p ? 'five_whys') then 'in_progress' else status end
  where id = v;
  return v;
end $$;

create or replace function public.capa_action(p_id uuid, p_action text, p jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.quality_capas%rowtype;
begin
  select * into c from public.quality_capas where id = p_id for update;
  if not found then raise exception 'CAPA not found.'; end if;
  if p_action = 'complete' then
    if not (public.has_permission('quality.manage') or c.owner_id = auth.uid()) then raise exception 'Only the action owner or the quality manager can complete this CAPA.' using errcode = '42501'; end if;
    if c.status not in ('open', 'in_progress', 'not_effective') then raise exception 'CAPA % is %.', c.capa_number, c.status; end if;
    if c.root_cause is null and c.action_type = 'corrective' then raise exception 'Record the root cause analysis before completing a corrective action.'; end if;
    update public.quality_capas set status = 'completed', completed_at = now(), completion_notes = app_private.require_reason(p->>'notes', 'complete the CAPA (what was done)') where id = p_id;
  elsif p_action = 'verify' then
    perform app_private.require_permission('quality.manage');
    if c.status <> 'completed' then raise exception 'Only a completed CAPA can be verified.'; end if;
    if (p->>'effective') is null then raise exception 'Was the action effective?'; end if;
    update public.quality_capas set effective = (p->>'effective')::boolean, verification_notes = app_private.require_reason(p->>'notes', 'verify the CAPA'),
           verified_by = auth.uid(), verified_at = now(), status = case when (p->>'effective')::boolean then 'verified' else 'not_effective' end where id = p_id;
  elsif p_action = 'cancel' then
    perform app_private.require_permission('quality.manage');
    update public.quality_capas set status = 'cancelled', verification_notes = app_private.require_reason(p->>'notes', 'cancel the CAPA') where id = p_id;
  else raise exception 'Unknown CAPA action %.', p_action;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Complaint commands
-- ---------------------------------------------------------------------------
create or replace function public.save_complaint(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid := p_id; c public.customer_complaints%rowtype; req uuid := nullif(p->>'client_request_id', '')::uuid;
begin
  if not (public.has_permission('quality.raise') or public.has_permission('quality.manage')) then raise exception 'You do not have permission to record complaints.' using errcode = '42501'; end if;
  if v is null then
    if req is not null then select id into v from public.customer_complaints where client_request_id = req; if found then return v; end if; end if;
    if nullif(p->>'customer_id', '') is null then raise exception 'Choose the customer.'; end if;
    if nullif(trim(p->>'description'), '') is null then raise exception 'Describe the complaint.'; end if;
    insert into public.customer_complaints (complaint_number, plant_id, customer_id, complaint_date, category, description, client_request_id)
    values (app_private.next_document_number('CMP'), app_private.my_plant(), (p->>'customer_id')::uuid, coalesce(nullif(p->>'complaint_date', '')::date, app_private.ist_today()),
            coalesce(nullif(p->>'category', ''), 'other'), trim(p->>'description'), req)
    returning id into v;
    perform app_private.notify(app_private.my_plant(), 'complaint_received', case when p->>'severity' in ('high', 'critical') then 'critical' else 'warning' end,
      'Customer complaint ' || (select complaint_number from public.customer_complaints where id = v) || ' — ' || (select customer_name from public.customers where id = (p->>'customer_id')::uuid),
      left(trim(p->>'description'), 180), '/quality/complaints/' || v, 'quality.manage', 'customer_complaint', v);
  end if;
  select * into c from public.customer_complaints where id = v for update;
  if c.status in ('closed', 'cancelled') then raise exception 'Complaint % is %.', c.complaint_number, c.status; end if;
  update public.customer_complaints set
    sales_order_id = case when p ? 'sales_order_id' then nullif(p->>'sales_order_id', '')::uuid else sales_order_id end,
    product_id = case when p ? 'product_id' then nullif(p->>'product_id', '')::uuid else product_id end,
    dispatch_order_id = case when p ? 'dispatch_order_id' then nullif(p->>'dispatch_order_id', '')::uuid else dispatch_order_id end,
    complaint_date = coalesce(nullif(p->>'complaint_date', '')::date, complaint_date), category = coalesce(nullif(p->>'category', ''), category),
    description = coalesce(nullif(trim(p->>'description'), ''), description),
    affected_quantity = case when p ? 'affected_quantity' then nullif(p->>'affected_quantity', '')::numeric else affected_quantity end,
    severity = coalesce(nullif(p->>'severity', ''), severity),
    immediate_action = case when p ? 'immediate_action' then nullif(trim(p->>'immediate_action'), '') else immediate_action end,
    root_cause = case when p ? 'root_cause' then nullif(trim(p->>'root_cause'), '') else root_cause end,
    corrective_action = case when p ? 'corrective_action' then nullif(trim(p->>'corrective_action'), '') else corrective_action end,
    preventive_action = case when p ? 'preventive_action' then nullif(trim(p->>'preventive_action'), '') else preventive_action end,
    customer_response = case when p ? 'customer_response' then nullif(trim(p->>'customer_response'), '') else customer_response end,
    status = case when status = 'open' and (p ? 'root_cause' and nullif(trim(p->>'root_cause'), '') is not null) then 'investigation'
                  when status in ('open', 'investigation') and nullif(trim(p->>'corrective_action'), '') is not null then 'action_taken' else status end
  where id = v;
  if c.customer_id <> coalesce(nullif(p->>'customer_id', '')::uuid, c.customer_id) then raise exception 'The customer of a complaint cannot be changed.'; end if;
  return v;
end $$;

create or replace function public.complaint_action(p_id uuid, p_action text, p jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.customer_complaints%rowtype;
begin
  perform app_private.require_permission('quality.manage');
  select * into c from public.customer_complaints where id = p_id for update;
  if not found then raise exception 'Complaint not found.'; end if;
  if c.status in ('closed', 'cancelled') then raise exception 'Complaint % is %.', c.complaint_number, c.status; end if;
  if p_action = 'close' then
    perform public.save_complaint(p_id, p);
    select * into c from public.customer_complaints where id = p_id;
    if c.root_cause is null or c.corrective_action is null then raise exception 'Record the root cause and corrective action before closing.'; end if;
    if c.customer_response is null then raise exception 'Record the customer''s response before closing.'; end if;
    if exists (select 1 from public.quality_capas where complaint_id = p_id and status in ('open', 'in_progress')) then raise exception 'Complete the open CAPA actions first.'; end if;
    update public.customer_complaints set status = 'closed', closure_date = coalesce(nullif(p->>'closure_date', '')::date, app_private.ist_today()), closed_by = auth.uid() where id = p_id;
  elsif p_action = 'cancel' then
    update public.customer_complaints set status = 'cancelled', cancel_reason = app_private.require_reason(p->>'reason', 'cancel the complaint') where id = p_id;
  else raise exception 'Unknown complaint action %.', p_action;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Alerts: CAPA due / overdue, complaint closure pending, inspection pending (once a day per record)
-- ---------------------------------------------------------------------------
create or replace function app_private.notify_once(p_plant uuid, p_kind text, p_severity text, p_title text, p_body text, p_link text, p_audience text, p_type text, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.notifications n where n.kind = p_kind and n.entity_id = p_id and n.created_at >= (app_private.ist_today()::timestamp at time zone 'Asia/Kolkata')) then
    perform app_private.notify(p_plant, p_kind, p_severity, p_title, p_body, p_link, p_audience, p_type, p_id);
  end if;
end $$;

create or replace function public.run_quality_alerts()
returns integer language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0; due integer := coalesce((app_private.setting_json('quality.capa_due_days', '2'::jsonb) #>> '{}')::integer, 2);
        days integer := coalesce((app_private.setting_json('quality.complaint_closure_days', '7'::jsonb) #>> '{}')::integer, 7);
begin
  if not public.has_permission('quality.view') then return 0; end if;
  for r in select * from public.quality_capas where status in ('open', 'in_progress', 'not_effective') and target_date <= app_private.ist_today() + due loop
    perform app_private.notify_once(r.plant_id, case when r.target_date < app_private.ist_today() then 'capa_overdue' else 'capa_due' end,
      case when r.target_date < app_private.ist_today() then 'critical' else 'warning' end,
      format('CAPA %s %s', r.capa_number, case when r.target_date < app_private.ist_today() then 'is overdue' else 'is due ' || to_char(r.target_date, 'DD Mon') end),
      left(r.action_description, 160), coalesce('/quality/ncr/' || r.ncr_id, '/quality/complaints/' || r.complaint_id), 'quality.manage', 'quality_capa', r.id);
    n := n + 1;
  end loop;
  for r in select * from public.customer_complaints where status not in ('closed', 'cancelled') and complaint_date <= app_private.ist_today() - days loop
    perform app_private.notify_once(r.plant_id, 'complaint_closure_pending', 'warning', format('Complaint %s open for %s days', r.complaint_number, app_private.ist_today() - r.complaint_date),
      left(r.description, 160), '/quality/complaints/' || r.id, 'quality.manage', 'customer_complaint', r.id);
    n := n + 1;
  end loop;
  if coalesce((app_private.setting_json('quality.fg_inspection_required', 'false'::jsonb) #>> '{}')::boolean, false) then
    for r in select f.* from public.fg_receipts f where f.receipt_status = 'pending_approval' loop
      perform app_private.notify_once(r.plant_id, 'inspection_pending', 'info', 'FG inspection pending: ' || r.receipt_number, 'Inspect before the receipt can be approved.',
        '/quality/inspections/new?stage=finished_goods&fg_receipt=' || r.id, 'quality.inspect', 'fg_receipt', r.id);
      n := n + 1;
    end loop;
  end if;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------------
create or replace function app_private.can_view_quality() returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('quality.view') or public.has_permission('quality.inspect') or public.has_permission('quality.manage') or public.has_permission('quality.raise')
$$;

create or replace view public.v_quality_inspections as
select qi.*, app_private.result_label(qi.stage, qi.result) as result_label,
       m.material_name, l.lot_number, s.supplier_name, j.job_number, p.product_name, c.customer_name, mc.machine_name, fr.receipt_number, so.order_number,
       g.grn_number, ab.full_name as approved_by_name,
       (select count(*) from public.quality_inspection_defects d where d.inspection_id = qi.id) as defect_count,
       (select string_agg(distinct d.defect_category, ', ') from public.quality_inspection_defects d where d.inspection_id = qi.id) as defects,
       (select n.id from public.quality_ncrs n where n.inspection_id = qi.id and n.status <> 'cancelled') as ncr_id,
       (select n.ncr_number from public.quality_ncrs n where n.inspection_id = qi.id and n.status <> 'cancelled') as ncr_number
  from public.quality_inspections qi
  left join public.materials m on m.id = qi.material_id left join public.material_lots l on l.id = qi.lot_id
  left join public.suppliers s on s.id = qi.supplier_id left join public.production_jobs j on j.id = qi.production_job_id
  left join public.products p on p.id = qi.product_id left join public.customers c on c.id = qi.customer_id
  left join public.machines mc on mc.id = qi.machine_id left join public.fg_receipts fr on fr.id = qi.fg_receipt_id
  left join public.sales_orders so on so.id = qi.sales_order_id left join public.goods_receipts g on g.id = qi.grn_id
  left join public.profiles ab on ab.id = qi.approved_by
 where app_private.can_view_quality() and public.can_access_plant(qi.plant_id);

create or replace view public.v_quality_ncrs as
select n.*, p.product_name, c.customer_name, s.supplier_name, j.job_number, mc.machine_name, l.lot_number, qi.inspection_number, cc.complaint_number,
       rp.full_name as responsible_person_name, cb.full_name as created_by_name,
       (select count(*) from public.quality_capas x where x.ncr_id = n.id and x.status not in ('cancelled')) as capa_count,
       (select count(*) from public.quality_capas x where x.ncr_id = n.id and x.status in ('open', 'in_progress')) as capa_open,
       (n.status not in ('closed', 'cancelled') and n.target_closure_date < app_private.ist_today()) as is_overdue
  from public.quality_ncrs n
  left join public.products p on p.id = n.product_id left join public.customers c on c.id = n.customer_id left join public.suppliers s on s.id = n.supplier_id
  left join public.production_jobs j on j.id = n.production_job_id left join public.machines mc on mc.id = n.machine_id left join public.material_lots l on l.id = n.lot_id
  left join public.quality_inspections qi on qi.id = n.inspection_id left join public.customer_complaints cc on cc.id = n.complaint_id
  left join public.profiles rp on rp.id = n.responsible_person_id left join public.profiles cb on cb.id = n.created_by
 where app_private.can_view_quality() and public.can_access_plant(n.plant_id);

create or replace view public.v_quality_capas as
select x.*, n.ncr_number, cc.complaint_number, o.full_name as owner_name, vb.full_name as verified_by_name,
       (x.status in ('open', 'in_progress', 'not_effective') and x.target_date < app_private.ist_today()) as is_overdue,
       case when x.status in ('open', 'in_progress', 'not_effective') then x.target_date - app_private.ist_today() end as days_left
  from public.quality_capas x
  left join public.quality_ncrs n on n.id = x.ncr_id left join public.customer_complaints cc on cc.id = x.complaint_id
  left join public.profiles o on o.id = x.owner_id left join public.profiles vb on vb.id = x.verified_by
 where app_private.can_view_quality() and public.can_access_plant(x.plant_id);

create or replace view public.v_customer_complaints as
select c.*, cu.customer_name, p.product_name, so.order_number, d.dispatch_number, n.ncr_number, cb.full_name as created_by_name,
       coalesce(c.closure_date, app_private.ist_today()) - c.complaint_date as age_days
  from public.customer_complaints c
  join public.customers cu on cu.id = c.customer_id
  left join public.products p on p.id = c.product_id left join public.sales_orders so on so.id = c.sales_order_id
  left join public.dispatch_orders d on d.id = c.dispatch_order_id left join public.quality_ncrs n on n.id = c.ncr_id
  left join public.profiles cb on cb.id = c.created_by
 where app_private.can_view_quality() and public.can_access_plant(c.plant_id);

create or replace view public.v_quality_documents as
select d.*, s.supplier_name, c.customer_name, p.product_name, ab.full_name as approved_by_name,
       v.file_name, v.storage_path, v.uploaded_at, v.uploaded_by_name, v.size_bytes
  from public.quality_documents d
  left join public.suppliers s on s.id = d.supplier_id left join public.customers c on c.id = d.customer_id left join public.products p on p.id = d.product_id
  left join public.profiles ab on ab.id = d.approved_by
  left join public.quality_document_versions v on v.document_id = d.id and v.version_no = d.current_version
 where app_private.can_view_quality() and public.can_access_plant(d.plant_id);

-- material and finished goods waiting for a quality decision
create or replace view public.v_quality_holds as
select 'reel'::text as kind, l.id as lot_id, null::uuid as fg_receipt_id, l.lot_number as reference, m.material_name as item, l.supplier_name as party,
       l.quality_status as status, l.hold_reason as reason, coalesce(b.store, 0) as quantity, u.code as unit_code, null::uuid as location_id, null::text as location,
       (select qi.id from public.quality_inspections qi where qi.lot_id = l.id order by qi.created_at desc limit 1) as inspection_id, l.plant_id
  from public.material_lots l join public.materials m on m.id = l.material_id left join public.units u on u.id = m.unit_id
  left join lateral (select sum(t.quantity) filter (where t.bucket = 'store') as store from public.material_transactions t where t.lot_id = l.id) b on true
 where l.quality_status in ('on_hold', 'rejected') and coalesce(b.store, 0) > 0
union all
select 'finished_goods', null, f.id, f.receipt_number, coalesce(p.product_name, f.specification->>'description'), c.customer_name,
       'quality_hold', f.remarks, h.qty, 'NOS', h.storage_location_id, loc.location_code, f.inspection_id, f.plant_id
  from public.fg_receipts f
  join lateral (select t.storage_location_id, sum(t.quantity) as qty from public.fg_transactions t where t.fg_receipt_id = f.id and t.stock_status = 'quality_hold'
                 group by t.storage_location_id having sum(t.quantity) > 0) h on true
  left join public.products p on p.id = f.product_id left join public.customers c on c.id = f.customer_id
  left join public.fg_storage_locations loc on loc.id = h.storage_location_id;
create or replace view public.v_quality_holds_secure as
select * from public.v_quality_holds where app_private.can_view_quality() and public.can_access_plant(plant_id);
revoke all on public.v_quality_holds from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Dashboard figures
-- ---------------------------------------------------------------------------
create or replace function public.quality_dashboard(p_from date, p_to date, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; f_c uuid := nullif(p->>'customer_id', '')::uuid; f_p uuid := nullif(p->>'product_id', '')::uuid; f_m uuid := nullif(p->>'machine_id', '')::uuid;
begin
  if not app_private.can_view_quality() then raise exception 'You do not have permission to view quality.' using errcode = '42501'; end if;
  with qi as (
    select * from public.quality_inspections x
     where x.inspection_date between p_from and p_to and public.can_access_plant(x.plant_id)
       and (f_c is null or x.customer_id = f_c) and (f_p is null or x.product_id = f_p) and (f_m is null or x.machine_id = f_m)
  ), pe as (
    select e.* from public.production_entries e join public.production_jobs j on j.id = e.production_job_id
     where e.entry_date between p_from and p_to and e.entry_status = 'posted' and public.can_access_plant(e.plant_id)
       and (f_c is null or j.customer_id = f_c) and (f_p is null or j.product_id = f_p) and (f_m is null or e.machine_id = f_m)
  )
  select jsonb_build_object(
    'today', (select count(*) from public.quality_inspections x where x.inspection_date = app_private.ist_today() and public.can_access_plant(x.plant_id)),
    'total', (select count(*) from qi),
    'passed', (select count(*) from qi where result in ('accepted', 'accepted_deviation')),
    'failed', (select count(*) from qi where result in ('rejected', 'hold', 'rework')),
    'pending', (select count(*) from qi where result = 'pending' or status = 'awaiting_approval')
               + (select count(*) from public.fg_receipts f where f.receipt_status = 'pending_approval' and public.can_access_plant(f.plant_id)
                    and (f_c is null or f.customer_id = f_c) and (f_p is null or f.product_id = f_p)),
    'inspected_qty', (select coalesce(sum(inspected_quantity), 0) from qi where stage = 'finished_goods'),
    'rejected_qty', (select coalesce(sum(rejected_quantity), 0) from qi where stage = 'finished_goods'),
    'rework_qty', (select coalesce(sum(rework_quantity), 0) from qi) + (select coalesce(sum(rework_quantity), 0) from pe),
    'fg_rejection_pct', (select case when sum(inspected_quantity) > 0 then round(sum(rejected_quantity) / sum(inspected_quantity) * 100, 2) end from qi where stage = 'finished_goods'),
    'wastage_pct', (select case when sum(gross_quantity) > 0 then round(sum(rejected_quantity) / sum(gross_quantity) * 100, 2) end from pe),
    'production_gross', (select coalesce(sum(gross_quantity), 0) from pe), 'production_rejected', (select coalesce(sum(rejected_quantity), 0) from pe),
    'complaints', (select count(*) from public.customer_complaints c where c.complaint_date between p_from and p_to and public.can_access_plant(c.plant_id)
                     and (f_c is null or c.customer_id = f_c) and (f_p is null or c.product_id = f_p)),
    'complaints_open', (select count(*) from public.customer_complaints c where c.status not in ('closed', 'cancelled') and public.can_access_plant(c.plant_id)),
    'supplier_issues', (select count(*) from qi where stage like 'incoming%' and result in ('rejected', 'hold', 'accepted_deviation')),
    'ncr_open', (select count(*) from public.quality_ncrs n where n.status not in ('closed', 'cancelled') and public.can_access_plant(n.plant_id)),
    'capa_overdue', (select count(*) from public.quality_capas x where x.status in ('open', 'in_progress', 'not_effective') and x.target_date < app_private.ist_today() and public.can_access_plant(x.plant_id)),
    'holds', (select count(*) from public.v_quality_holds h where public.can_access_plant(h.plant_id)),
    'by_machine', (select coalesce(jsonb_agg(z order by z.issues desc), '[]'::jsonb) from (
        select coalesce(m.machine_name, 'No machine') as machine, count(*) filter (where q.result in ('rejected', 'hold', 'rework', 'accepted_deviation')) as issues, count(*) as inspections
          from qi q left join public.machines m on m.id = q.machine_id where q.stage not like 'incoming%' group by m.machine_name having count(*) > 0) z),
    'by_machine_rejections', (select coalesce(jsonb_agg(z order by z.rejected desc), '[]'::jsonb) from (
        select m.machine_name as machine, sum(e.rejected_quantity) as rejected, sum(e.gross_quantity) as gross
          from pe e join public.machines m on m.id = e.machine_id group by m.machine_name having sum(e.rejected_quantity) > 0) z),
    'top_defects', (select coalesce(jsonb_agg(z order by z.n desc), '[]'::jsonb) from (
        select d.defect_category as defect, count(*) as n, coalesce(sum(d.quantity), 0) as qty from qi q join public.quality_inspection_defects d on d.inspection_id = q.id
         group by d.defect_category order by count(*) desc limit 10) z),
    'production_defects', (select coalesce(jsonb_agg(z order by z.qty desc), '[]'::jsonb) from (
        select r2.reason as defect, sum(r2.quantity) as qty from pe e join public.production_entry_rejections r2 on r2.production_entry_id = e.id group by r2.reason order by 2 desc limit 10) z),
    'monthly', (select coalesce(jsonb_agg(z order by z.month), '[]'::jsonb) from (
        select to_char(date_trunc('month', q.inspection_date), 'YYYY-MM') as month, count(*) as inspections,
               count(*) filter (where q.result in ('accepted', 'accepted_deviation')) as passed, count(*) filter (where q.result in ('rejected', 'hold', 'rework')) as failed,
               case when count(*) filter (where q.result <> 'pending') > 0 then round(count(*) filter (where q.result in ('accepted', 'accepted_deviation'))::numeric / count(*) filter (where q.result <> 'pending') * 100, 1) end as pass_pct
          from public.quality_inspections q where q.inspection_date between (date_trunc('month', p_to) - interval '11 months')::date and p_to and public.can_access_plant(q.plant_id)
            and (f_c is null or q.customer_id = f_c) and (f_p is null or q.product_id = f_p) and (f_m is null or q.machine_id = f_m)
         group by 1) z)
  ) into r;
  return r;
end $$;

-- ---------------------------------------------------------------------------
-- Security
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['quality_templates', 'quality_template_parameters', 'quality_inspections', 'quality_inspection_values', 'quality_inspection_defects', 'quality_dispositions',
                           'quality_ncrs', 'quality_ncr_history', 'quality_capas', 'customer_complaints', 'quality_documents', 'quality_document_versions', 'qm_attachments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create policy quality_templates_select on public.quality_templates for select to authenticated using ((select app_private.can_view_quality()));
create policy quality_template_parameters_select on public.quality_template_parameters for select to authenticated using ((select app_private.can_view_quality()));
create policy quality_inspections_select on public.quality_inspections for select to authenticated using ((select app_private.can_view_quality()) and public.can_access_plant(plant_id));
create policy quality_inspection_values_select on public.quality_inspection_values for select to authenticated using (exists (select 1 from public.quality_inspections q where q.id = inspection_id));
create policy quality_inspection_defects_select on public.quality_inspection_defects for select to authenticated using (exists (select 1 from public.quality_inspections q where q.id = inspection_id));
create policy quality_dispositions_select on public.quality_dispositions for select to authenticated using ((select app_private.can_view_quality()) and public.can_access_plant(plant_id));
create policy quality_ncrs_select on public.quality_ncrs for select to authenticated using ((select app_private.can_view_quality()) and public.can_access_plant(plant_id));
create policy quality_ncr_history_select on public.quality_ncr_history for select to authenticated using (exists (select 1 from public.quality_ncrs n where n.id = ncr_id));
create policy quality_capas_select on public.quality_capas for select to authenticated using ((select app_private.can_view_quality()) and public.can_access_plant(plant_id));
create policy customer_complaints_select on public.customer_complaints for select to authenticated using ((select app_private.can_view_quality()) and public.can_access_plant(plant_id));
create policy quality_documents_select on public.quality_documents for select to authenticated using ((select app_private.can_view_quality()) and public.can_access_plant(plant_id));
create policy quality_document_versions_select on public.quality_document_versions for select to authenticated using (exists (select 1 from public.quality_documents d where d.id = document_id));
create policy qm_attachments_select on public.qm_attachments for select to authenticated using ((select app_private.qm_folder_ok(entity_type, false)));

do $$
declare v text; f text;
begin
  foreach v in array array['v_quality_inspections', 'v_quality_ncrs', 'v_quality_capas', 'v_customer_complaints', 'v_quality_documents', 'v_quality_holds_secure'] loop
    execute format('revoke all on public.%I from anon', v);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
  foreach f in array array['public.quality_inspection_form(text, jsonb)', 'public.save_quality_template(uuid, jsonb, jsonb)', 'public.record_quality_inspection(jsonb)',
      'public.decide_quality_deviation(uuid, text, text)', 'public.record_quality_disposition(jsonb)', 'public.add_qm_attachment(jsonb)', 'public.save_quality_document(uuid, jsonb)',
      'public.set_quality_document_status(uuid, text)', 'public.create_ncr(jsonb)', 'public.update_ncr(uuid, jsonb)', 'public.ncr_transition(uuid, text, jsonb)',
      'public.save_capa(uuid, jsonb)', 'public.capa_action(uuid, text, jsonb)', 'public.save_complaint(uuid, jsonb)', 'public.complaint_action(uuid, text, jsonb)',
      'public.run_quality_alerts()', 'public.quality_dashboard(date, date, jsonb)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['app_private.seed_template(text, text, text, jsonb, jsonb)', 'app_private.quality_context(jsonb)', 'app_private.apply_inspection(uuid)',
      'app_private.quality_inspections_guard()', 'app_private.qi_children_guard()', 'app_private.ncr_log(uuid, text, text, text)',
      'app_private.notify_once(uuid, text, text, text, text, text, text, text, uuid)', 'app_private.pick_template(text, jsonb)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['app_private.can_view_quality()', 'app_private.qm_folder_ok(text, boolean)', 'app_private.result_label(text, text)', 'app_private.storage_has(text, text)', 'app_private.to_mm(numeric, text)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
