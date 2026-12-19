-- =============================================================================
-- Product artwork: PDF files in a private storage bucket, versioned per product,
-- with customer approval. Approved orders keep the artwork they were approved with,
-- and jobs carry it to production. Order approval warns when a printed product has
-- no customer-approved artwork (an authorised user may approve with a reason).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Storage bucket (private, 25 MB, PDF / images)
-- (skipped automatically where the storage schema is not present)
-- ---------------------------------------------------------------------------
create or replace function app_private.can_view_artwork()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('products.view') or public.has_permission('sales.view')
      or public.has_permission('planning.view') or public.has_permission('production.view')
$$;
create or replace function app_private.can_manage_artwork()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('products.manage') or public.has_permission('quotations.manage')
$$;

do $$
begin
  if exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('product-artwork', 'product-artwork', false, 26214400, array['application/pdf', 'image/png', 'image/jpeg'])
    on conflict (id) do nothing;
    execute $p$ drop policy if exists "product artwork read" on storage.objects $p$;
    execute $p$ drop policy if exists "product artwork upload" on storage.objects $p$;
    execute $p$
      create policy "product artwork read" on storage.objects for select to authenticated
      using (bucket_id = 'product-artwork' and app_private.can_view_artwork())
    $p$;
    -- uploads only into the folder of an existing product; files are never replaced or deleted
    execute $p$
      create policy "product artwork upload" on storage.objects for insert to authenticated
      with check (bucket_id = 'product-artwork' and public.has_permission('products.manage')
                  and exists (select 1 from public.products p where p.id::text = (storage.foldername(name))[1]))
    $p$;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Artwork versions
-- ---------------------------------------------------------------------------
create table public.product_artworks (
  id                    uuid primary key default gen_random_uuid(),
  product_id            uuid not null references public.products(id) on delete restrict,
  version_no            integer not null check (version_no > 0),
  spec_revision_id      uuid references public.product_spec_revisions(id),
  file_name             text not null check (length(trim(file_name)) > 0),
  storage_path          text not null unique,
  mime_type             text,
  size_bytes            bigint check (size_bytes is null or size_bytes between 1 and 26214400),
  status                text not null default 'draft' check (status in ('draft', 'sent', 'approved', 'rejected', 'superseded')),
  remarks               text,
  sent_at               timestamptz,
  sent_by               uuid references public.profiles(id),
  sent_via              text,
  customer_approved_by  text,
  approval_reference    text,
  approved_at           timestamptz,
  approval_recorded_by  uuid references public.profiles(id),
  rejection_reason      text,
  superseded_at         timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  created_by            uuid references public.profiles(id),
  updated_by            uuid references public.profiles(id),
  unique (product_id, version_no)
);
create index product_artworks_product_idx on public.product_artworks (product_id, version_no desc);
-- at most one approved artwork per product at a time
create unique index product_artworks_one_approved on public.product_artworks (product_id) where status = 'approved';
create trigger a_product_artworks_metadata before insert or update on public.product_artworks for each row execute function app_private.set_row_metadata();
create trigger product_artworks_audit after insert or update or delete on public.product_artworks for each row execute function app_private.log_change();

-- the file and version never change; only the approval trail moves forward
create or replace function app_private.product_artworks_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'Artwork versions are kept for history and cannot be deleted.'; end if;
  if new.product_id <> old.product_id or new.version_no <> old.version_no or new.storage_path <> old.storage_path or new.file_name <> old.file_name then
    raise exception 'An artwork file cannot be replaced. Upload a new version instead.';
  end if;
  if old.status in ('superseded', 'rejected') and new.status <> old.status then
    raise exception 'This artwork version is closed (%). Upload a new version.', old.status;
  end if;
  return new;
end $$;
create trigger b_product_artworks_guard before update or delete on public.product_artworks for each row execute function app_private.product_artworks_guard();

create or replace function app_private.current_artwork(p_product uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.product_artworks where product_id = p_product and status = 'approved'
$$;

-- orders and jobs keep the artwork they were made with
alter table public.order_items add column artwork_id uuid references public.product_artworks(id);
alter table public.production_jobs add column artwork_id uuid references public.product_artworks(id);
alter table public.sales_orders add column artwork_override_reason text;

-- order lines added to (or changed on) an already approved order take the current approved artwork
create or replace function app_private.order_items_artwork()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.product_id is null then new.artwork_id := null; return new; end if;
  if tg_op = 'UPDATE' and new.product_id is distinct from old.product_id then new.artwork_id := null; end if;
  if new.artwork_id is null and exists (select 1 from public.sales_orders o where o.id = new.sales_order_id and o.status not in ('draft', 'cancelled')) then
    new.artwork_id := app_private.current_artwork(new.product_id);
  end if;
  return new;
end $$;
create trigger d_order_items_artwork before insert or update of product_id, artwork_id on public.order_items for each row execute function app_private.order_items_artwork();

create or replace function app_private.jobs_artwork()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.artwork_id is null and new.product_id is not null then
    new.artwork_id := coalesce((select i.artwork_id from public.order_items i where i.id = new.order_item_id), app_private.current_artwork(new.product_id));
  end if;
  return new;
end $$;
create trigger d_jobs_artwork before insert on public.production_jobs for each row execute function app_private.jobs_artwork();

create or replace function app_private.lock_order_artwork(p_order uuid)
returns void language sql security definer set search_path = '' as $$
  update public.order_items i set artwork_id = app_private.current_artwork(i.product_id)
   where i.sales_order_id = p_order and i.product_id is not null and i.artwork_id is null and app_private.current_artwork(i.product_id) is not null;
$$;

-- ---------------------------------------------------------------------------
-- Commands
-- ---------------------------------------------------------------------------
-- called after the browser has uploaded the file into product-artwork/<product id>/...
create or replace function public.register_product_artwork(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_product uuid := nullif(p->>'product_id', '')::uuid; v_path text := nullif(trim(p->>'storage_path'), ''); v_no integer; v_id uuid; prod public.products%rowtype;
begin
  perform app_private.require_permission('products.manage');
  select * into prod from public.products where id = v_product for update;
  if not found then raise exception 'Product not found.'; end if;
  if v_path is null or split_part(v_path, '/', 1) <> v_product::text or v_path like '%..%' then raise exception 'The file is not in this product''s artwork folder.'; end if;
  if lower(coalesce(p->>'mime_type', '')) not in ('application/pdf', 'image/png', 'image/jpeg') then raise exception 'Artwork must be a PDF (or a PNG / JPEG image).'; end if;
  if coalesce((p->>'size_bytes')::bigint, 0) > 26214400 then raise exception 'Artwork files can be at most 25 MB.'; end if;
  -- the upload must really be there
  if to_regclass('storage.objects') is not null then
    if not (select exists (select 1 from storage.objects where bucket_id = 'product-artwork' and name = v_path)) then
      raise exception 'The uploaded file was not found. Upload it again.';
    end if;
  end if;
  select id into v_id from public.product_artworks where storage_path = v_path;
  if v_id is not null then return v_id; end if;  -- the same upload registered twice
  select coalesce(max(version_no), 0) + 1 into v_no from public.product_artworks where product_id = v_product;
  insert into public.product_artworks (product_id, version_no, spec_revision_id, file_name, storage_path, mime_type, size_bytes, remarks)
  values (v_product, v_no, prod.current_spec_id, left(trim(coalesce(nullif(p->>'file_name', ''), 'artwork.pdf')), 200), v_path, lower(p->>'mime_type'),
          nullif(p->>'size_bytes', '')::bigint, nullif(trim(p->>'remarks'), ''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.artwork_action(p_id uuid, p_action text, p jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.product_artworks%rowtype; prev uuid;
begin
  if not app_private.can_manage_artwork() then raise exception 'You do not have permission to manage artwork (products.manage).' using errcode = '42501'; end if;
  select * into a from public.product_artworks where id = p_id for update;
  if not found then raise exception 'Artwork not found.'; end if;
  case p_action
    when 'send' then
      if a.status not in ('draft', 'sent') then raise exception 'Only a new artwork can be sent to the customer.'; end if;
      update public.product_artworks set status = 'sent', sent_at = now(), sent_by = auth.uid(), sent_via = nullif(trim(p->>'via'), ''),
             remarks = coalesce(nullif(trim(p->>'remarks'), ''), remarks) where id = p_id;
    when 'approve' then
      if a.status not in ('draft', 'sent') then raise exception 'Only a new or sent artwork can be marked as approved by the customer.'; end if;
      if nullif(trim(p->>'customer_approved_by'), '') is null then raise exception 'Enter who approved the artwork at the customer.'; end if;
      perform app_private.require_reason(p->>'approval_reference', 'record how the customer approved (mail, WhatsApp, signed copy…)');
      -- the earlier approved version is replaced; orders already approved keep it
      update public.product_artworks set status = 'superseded', superseded_at = now() where product_id = a.product_id and status = 'approved' returning id into prev;
      update public.product_artworks set status = 'approved', approved_at = now(), approval_recorded_by = auth.uid(),
             customer_approved_by = trim(p->>'customer_approved_by'), approval_reference = trim(p->>'approval_reference') where id = p_id;
      -- older drafts / sent versions are no longer needed
      update public.product_artworks set status = 'superseded', superseded_at = now()
       where product_id = a.product_id and status in ('draft', 'sent') and version_no < a.version_no;
    when 'reject' then
      if a.status not in ('draft', 'sent') then raise exception 'Only a new or sent artwork can be marked as rejected.'; end if;
      update public.product_artworks set status = 'rejected', rejection_reason = app_private.require_reason(p->>'reason', 'record why the artwork was rejected') where id = p_id;
    else raise exception 'Unknown artwork action %.', p_action;
  end case;
end $$;

-- ---------------------------------------------------------------------------
-- Order approval: warn for printed products without customer-approved artwork; lock artwork on approval
-- ---------------------------------------------------------------------------
do $$
declare src text; n0 text;
begin
  select pg_get_functiondef('app_private.order_checks(uuid)'::regprocedure) into src;
  n0 := src;
  src := replace(src, '  if c.credit_limit is not null then', $r$  for i in select x.line_no, p.product_name from public.order_items x join public.products p on p.id = x.product_id
              join public.product_spec_revisions r on r.id = x.spec_revision_id
             where x.sales_order_id = p_order and x.status = 'open' and r.printing_required
               and coalesce(x.artwork_id, app_private.current_artwork(x.product_id)) is null order by x.line_no loop
    warns := warns || jsonb_build_object('code', 'artwork', 'message', format('Item %s (%s) is printed but has no customer-approved artwork.', i.line_no, i.product_name));
  end loop;
  if c.credit_limit is not null then$r$);
  if src = n0 then raise exception 'order_checks not patched'; end if;
  execute src;

  select pg_get_functiondef('app_private.approve_order(uuid,jsonb)'::regprocedure) into src;
  n0 := src;
  src := replace(src, 'pr text; cr text;', 'pr text; cr text; ar text;');
  src := replace(src, $r$      cr := app_private.require_reason(p->>'credit_override_reason', 'approve above the credit limit');
    end if;$r$, $r$      cr := app_private.require_reason(p->>'credit_override_reason', 'approve above the credit limit');
    elsif w->>'code' = 'artwork' then
      ar := app_private.require_reason(p->>'artwork_override_reason', 'approve a printed product without customer-approved artwork');
    end if;$r$);
  src := replace(src, 'price_override_reason = pr, credit_override_reason = cr,', 'price_override_reason = pr, credit_override_reason = cr, artwork_override_reason = ar,');
  src := replace(src, 'coalesce(cr, pr, nullif(trim(p->>''remarks''), ''''))', 'coalesce(cr, pr, ar, nullif(trim(p->>''remarks''), ''''))');
  src := replace(src, E'    return chk;\n  end if;', E'    perform app_private.lock_order_artwork(p_order);\n    return chk;\n  end if;');
  src := regexp_replace(src, E'  return chk;\nend', E'  perform app_private.lock_order_artwork(p_order);\n  return chk;\nend');
  if (length(src) - length(replace(src, 'lock_order_artwork', ''))) / length('lock_order_artwork') <> 2 or src not like '%artwork_override_reason = ar%' or src not like '%cr, pr, ar,%' then
    raise exception 'approve_order not patched';
  end if;
  execute src;
end $$;

-- the order board shows the artwork override reason
do $$
declare src text; n0 text;
begin
  select 'create or replace view public.v_sales_order_board as ' || pg_get_viewdef('public.v_sales_order_board'::regclass, true) into src;
  n0 := src;
  src := regexp_replace(src, ';\s*$', '');
  src := replace(src, E'END AS stage\n   FROM', E'END AS stage,\n    o.artwork_override_reason\n   FROM');
  if src = regexp_replace(n0, ';\s*$', '') then raise exception 'v_sales_order_board not updated'; end if;
  execute src;
end $$;

-- ---------------------------------------------------------------------------
-- Read views and security
-- ---------------------------------------------------------------------------
create or replace view public.v_product_artworks as
select a.*, p.product_name, p.customer_id, c.customer_name, r.revision_no as spec_revision_no,
       (a.status = 'approved') as is_current, cb.full_name as created_by_name, sb.full_name as sent_by_name, ab.full_name as approval_recorded_by_name,
       (select count(*) from public.order_items i where i.artwork_id = a.id) as order_lines,
       (select count(*) from public.production_jobs j where j.artwork_id = a.id) as jobs
  from public.product_artworks a
  join public.products p on p.id = a.product_id
  left join public.customers c on c.id = p.customer_id
  left join public.product_spec_revisions r on r.id = a.spec_revision_id
  left join public.profiles cb on cb.id = a.created_by
  left join public.profiles sb on sb.id = a.sent_by
  left join public.profiles ab on ab.id = a.approval_recorded_by
 where app_private.can_view_artwork();

alter table public.product_artworks enable row level security;
revoke all on public.product_artworks from anon;
revoke insert, update, delete, truncate, references, trigger on public.product_artworks from authenticated;
grant select on public.product_artworks to authenticated;
create policy product_artworks_select on public.product_artworks for select to authenticated using ((select app_private.can_view_artwork()));
revoke all on public.v_product_artworks from anon;
revoke insert, update, delete, truncate on public.v_product_artworks from authenticated;
grant select on public.v_product_artworks to authenticated;

revoke execute on function public.register_product_artwork(jsonb) from public, anon;
grant execute on function public.register_product_artwork(jsonb) to authenticated;
revoke execute on function public.artwork_action(uuid, text, jsonb) from public, anon;
grant execute on function public.artwork_action(uuid, text, jsonb) to authenticated;
revoke execute on function app_private.product_artworks_guard() from public, anon, authenticated;
revoke execute on function app_private.order_items_artwork() from public, anon, authenticated;
revoke execute on function app_private.jobs_artwork() from public, anon, authenticated;
revoke execute on function app_private.lock_order_artwork(uuid) from public, anon, authenticated;
revoke execute on function app_private.can_manage_artwork() from public, anon;
grant execute on function app_private.can_manage_artwork() to authenticated;
revoke execute on function app_private.can_view_artwork() from public, anon;
grant execute on function app_private.can_view_artwork() to authenticated;
revoke execute on function app_private.current_artwork(uuid) from public, anon;
grant execute on function app_private.current_artwork(uuid) to authenticated;
