-- =============================================================================
-- APIPL — Phase 5, part 3: raw materials ledger, paper requirement and
-- manufacturing costing (estimated and actual, versioned).
--
--  * Raw materials: every kraft reel / consumable lot is received with its
--    purchase rate (the rate history). Stock is a ledger (store / floor
--    buckets); issues, returns, consumption and wastage are rows, never edits.
--  * Paper requirement per box comes from configurable, versioned formulas
--    per product type (sheet size from L × W × H) and the layer GSM / take-up.
--  * Costing: cost heads with an allocation method, versioned rates (a rate
--    change is a new row; history is never overwritten), expense entries
--    (approved before use) and job costing versions. Every calculation is a
--    new version that stores its inputs; estimated and actual are separate
--    and missing actual inputs are listed, never filled with estimates.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Raw materials
-- -----------------------------------------------------------------------------
create table public.materials (
  id             uuid primary key default gen_random_uuid(),
  plant_id       uuid not null default public.current_plant_id() references public.plants (id) on delete restrict,
  material_code  text not null check (material_code ~ '^[A-Z0-9_./-]{2,30}$'),
  material_name  text not null check (length(trim(material_name)) > 0),
  category       public.material_category not null,
  unit_id        uuid references public.units (id) on delete restrict,
  gsm            numeric(8, 2) check (gsm is null or gsm > 0),
  bf             numeric(6, 2) check (bf is null or bf > 0),
  paper_grade    text,
  reel_size_mm   numeric(10, 2) check (reel_size_mm is null or reel_size_mm > 0),
  reorder_level  numeric(14, 3) check (reorder_level is null or reorder_level >= 0),
  description    text,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references public.profiles (id) on delete set null,
  updated_by     uuid references public.profiles (id) on delete set null
);
create unique index materials_code_key on public.materials (plant_id, lower(material_code));
create index materials_category_idx on public.materials (category) where is_active;
create trigger materials_set_metadata before insert or update on public.materials for each row execute function app_private.set_row_metadata();

-- one received reel / lot; rate = purchase rate per unit (history of purchase rates)
create table public.material_lots (
  id                 uuid primary key default gen_random_uuid(),
  plant_id           uuid not null references public.plants (id) on delete restrict,
  material_id        uuid not null references public.materials (id) on delete restrict,
  lot_number         text not null check (length(trim(lot_number)) between 1 and 40),
  supplier_name      text,
  invoice_number     text,
  received_date      date not null,
  received_quantity  numeric(14, 3) not null check (received_quantity > 0),
  rate               numeric(14, 4) not null check (rate >= 0),
  gsm                numeric(8, 2),
  bf                 numeric(6, 2),
  reel_size_mm       numeric(10, 2),
  paper_grade        text,
  remarks            text,
  client_request_id  uuid,
  created_at         timestamptz not null default now(),
  created_by         uuid references public.profiles (id) on delete set null,
  created_by_name    text
);
create unique index material_lots_number_key on public.material_lots (plant_id, upper(lot_number));
create unique index material_lots_request_key on public.material_lots (client_request_id) where client_request_id is not null;
create index material_lots_material_idx on public.material_lots (material_id, received_date);

create table public.material_transactions (
  id                  bigint generated always as identity primary key,
  transaction_number  text not null,
  plant_id            uuid not null references public.plants (id) on delete restrict,
  material_id         uuid not null references public.materials (id) on delete restrict,
  lot_id              uuid not null references public.material_lots (id) on delete restrict,
  txn_type            text not null check (txn_type in ('receipt', 'issue', 'return', 'consumption', 'wastage', 'adjustment')),
  bucket              text not null check (bucket in ('store', 'floor')),
  quantity            numeric(14, 3) not null check (quantity <> 0),
  production_job_id   uuid references public.production_jobs (id) on delete restrict,
  machine_id          uuid references public.machines (id) on delete restrict,
  layer_position      smallint check (layer_position between 1 and 5),
  txn_date            timestamptz not null default now(),
  reason              text,
  client_request_id   uuid,
  approved_by         uuid references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  created_by_name     text,
  check (txn_type <> 'consumption' or production_job_id is not null),
  check (txn_type not in ('consumption', 'wastage') or (bucket = 'floor' and quantity < 0))
);
create index material_transactions_lot_idx on public.material_transactions (lot_id, bucket);
create index material_transactions_job_idx on public.material_transactions (production_job_id) where production_job_id is not null;
create index material_transactions_date_idx on public.material_transactions (plant_id, txn_date);
create index material_transactions_request_idx on public.material_transactions (client_request_id) where client_request_id is not null;

create or replace function app_private.ledger_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'Ledger rows are permanent. Record a correcting transaction instead.' using errcode = '42501';
end;
$$;
create trigger material_transactions_immutable before update or delete on public.material_transactions
  for each row execute function app_private.ledger_immutable();
create trigger material_lots_immutable before update or delete on public.material_lots
  for each row execute function app_private.ledger_immutable();

create or replace function app_private.material_balance(p_lot uuid, p_bucket text)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(quantity), 0) from public.material_transactions where lot_id = p_lot and bucket = p_bucket;
$$;

create or replace function app_private.can_view_materials()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('materials.view') or public.has_permission('analytics.materials') or public.has_permission('costing.view');
$$;

create or replace function app_private.can_see_rates()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_permission('costing.view') or public.has_permission('materials.manage');
$$;

create or replace function public.save_material(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id;
begin
  perform app_private.require_permission('materials.manage');
  if nullif(trim(p->>'material_name'), '') is null then raise exception 'Enter the material name.'; end if;
  if v_id is null then
    insert into public.materials (plant_id, material_code, material_name, category, unit_id, gsm, bf, paper_grade, reel_size_mm, reorder_level, description, is_active)
    values (app_private.my_plant(), upper(trim(p->>'material_code')), trim(p->>'material_name'), (p->>'category')::public.material_category,
            coalesce(nullif(p->>'unit_id', '')::uuid, (select id from public.units where code = 'KG')),
            nullif(p->>'gsm', '')::numeric, nullif(p->>'bf', '')::numeric, nullif(trim(p->>'paper_grade'), ''),
            nullif(p->>'reel_size_mm', '')::numeric, nullif(p->>'reorder_level', '')::numeric, nullif(trim(p->>'description'), ''),
            coalesce((p->>'is_active')::boolean, true))
    returning id into v_id;
  else
    update public.materials set material_name = trim(p->>'material_name'),
           unit_id = coalesce(nullif(p->>'unit_id', '')::uuid, unit_id),
           gsm = nullif(p->>'gsm', '')::numeric, bf = nullif(p->>'bf', '')::numeric, paper_grade = nullif(trim(p->>'paper_grade'), ''),
           reel_size_mm = nullif(p->>'reel_size_mm', '')::numeric, reorder_level = nullif(p->>'reorder_level', '')::numeric,
           description = nullif(trim(p->>'description'), ''), is_active = coalesce((p->>'is_active')::boolean, is_active)
     where id = v_id and public.can_access_plant(plant_id);
    if not found then raise exception 'Material not found.'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'Material code % already exists.', upper(trim(p->>'material_code'));
end;
$$;

-- receive a reel / lot into store (purchase weight and rate)
create or replace function public.receive_material(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  m public.materials%rowtype;
  v_qty numeric := nullif(p->>'quantity', '')::numeric;
  v_rate numeric := nullif(p->>'rate', '')::numeric;
  lot_id uuid;
begin
  perform app_private.require_permission('materials.manage');
  if req is not null then
    select id into lot_id from public.material_lots where client_request_id = req;
    if found then return lot_id; end if;
  end if;
  select * into m from public.materials where id = nullif(p->>'material_id', '')::uuid;
  if not found or not public.can_access_plant(m.plant_id) then raise exception 'Material not found.'; end if;
  if not m.is_active then raise exception 'Material % is inactive.', m.material_code; end if;
  if v_qty is null or v_qty <= 0 then raise exception 'Enter the received quantity.'; end if;
  if v_rate is null or v_rate < 0 then raise exception 'Enter the purchase rate per unit (as on the invoice).'; end if;
  if nullif(trim(p->>'lot_number'), '') is null then
    raise exception '%', case when m.category = 'kraft_paper' then 'Enter the reel number.' else 'Enter the lot / batch number.' end;
  end if;
  if exists (select 1 from public.material_lots l where l.plant_id = m.plant_id and upper(l.lot_number) = upper(trim(p->>'lot_number'))) then
    raise exception 'Reel / lot number % is already in stock records.', upper(trim(p->>'lot_number'));
  end if;
  insert into public.material_lots (plant_id, material_id, lot_number, supplier_name, invoice_number, received_date, received_quantity, rate,
      gsm, bf, reel_size_mm, paper_grade, remarks, client_request_id, created_by, created_by_name)
  values (m.plant_id, m.id, upper(trim(p->>'lot_number')), nullif(trim(p->>'supplier_name'), ''), nullif(trim(p->>'invoice_number'), ''),
      coalesce(nullif(p->>'received_date', '')::date, app_private.ist_today()), v_qty, v_rate,
      coalesce(nullif(p->>'gsm', '')::numeric, m.gsm), coalesce(nullif(p->>'bf', '')::numeric, m.bf),
      coalesce(nullif(p->>'reel_size_mm', '')::numeric, m.reel_size_mm), coalesce(nullif(trim(p->>'paper_grade'), ''), m.paper_grade),
      nullif(trim(p->>'remarks'), ''), req, auth.uid(), app_private.current_username())
  returning id into lot_id;
  insert into public.material_transactions (transaction_number, plant_id, material_id, lot_id, txn_type, bucket, quantity, txn_date,
      client_request_id, created_by, created_by_name)
  values (app_private.next_document_number('MAT'), m.plant_id, m.id, lot_id, 'receipt', 'store', v_qty,
      coalesce(nullif(p->>'received_date', '')::date, app_private.ist_today())::timestamp at time zone 'Asia/Kolkata',
      req, auth.uid(), app_private.current_username());
  return lot_id;
end;
$$;

-- shared validation for floor movements
create or replace function app_private.material_job_check(p_job uuid, p_plant uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_job is not null and not exists (select 1 from public.production_jobs j where j.id = p_job and j.plant_id = p_plant and j.status not in ('draft', 'cancelled')) then
    raise exception 'Job not found, or it is a draft / cancelled job.';
  end if;
end;
$$;

-- issue / return / usage / adjustment: p = {lot_id, quantity, production_job_id, machine_id, layer_position, txn_date, reason, client_request_id}
create or replace function public.move_material(p_kind text, p jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  l public.material_lots%rowtype;
  v_qty numeric := nullif(p->>'quantity', '')::numeric;
  v_waste numeric := coalesce(nullif(p->>'wastage_quantity', '')::numeric, 0);
  v_job uuid := nullif(p->>'production_job_id', '')::uuid;
  v_machine uuid := nullif(p->>'machine_id', '')::uuid;
  v_layer smallint := nullif(p->>'layer_position', '')::smallint;
  v_date timestamptz := coalesce(nullif(p->>'txn_date', '')::timestamptz, now());
  v_from_store boolean := coalesce((p->>'from_store')::boolean, false);
  v_reason text := nullif(trim(p->>'reason'), '');
  num text;
  bal numeric;
begin
  if p_kind = 'adjustment' then perform app_private.require_permission('materials.approve');
  else perform app_private.require_permission('materials.manage'); end if;
  if p_kind not in ('issue', 'return', 'usage', 'adjustment') then raise exception 'Unknown material movement.'; end if;
  if req is not null then
    select transaction_number into num from public.material_transactions where client_request_id = req limit 1;
    if found then return num; end if;
  end if;
  select * into l from public.material_lots where id = nullif(p->>'lot_id', '')::uuid for update;
  if not found or not public.can_access_plant(l.plant_id) then raise exception 'Reel / lot not found.'; end if;
  perform app_private.material_job_check(v_job, l.plant_id);
  if v_machine is not null and not exists (select 1 from public.machines where id = v_machine and plant_id = l.plant_id) then
    raise exception 'Machine not found.';
  end if;
  if v_date > now() + interval '10 minutes' then raise exception 'The date cannot be in the future.'; end if;
  num := app_private.next_document_number('MAT');

  if p_kind = 'issue' then
    if v_qty is null or v_qty <= 0 then raise exception 'Enter the quantity to issue.'; end if;
    bal := app_private.material_balance(l.id, 'store');
    if v_qty > bal then raise exception 'Only % is in store for %.', app_private.fmt_qty(bal), l.lot_number; end if;
    insert into public.material_transactions (transaction_number, plant_id, material_id, lot_id, txn_type, bucket, quantity, production_job_id, machine_id,
        layer_position, txn_date, reason, client_request_id, created_by, created_by_name)
    values (num, l.plant_id, l.material_id, l.id, 'issue', 'store', -v_qty, v_job, v_machine, v_layer, v_date, v_reason, req, auth.uid(), app_private.current_username()),
           (num, l.plant_id, l.material_id, l.id, 'issue', 'floor', v_qty, v_job, v_machine, v_layer, v_date, v_reason, req, auth.uid(), app_private.current_username());

  elsif p_kind = 'return' then
    if v_qty is null or v_qty <= 0 then raise exception 'Enter the quantity returned to store.'; end if;
    bal := app_private.material_balance(l.id, 'floor');
    if v_qty > bal then raise exception 'Only % of % is on the floor (issued and not used).', app_private.fmt_qty(bal), l.lot_number; end if;
    insert into public.material_transactions (transaction_number, plant_id, material_id, lot_id, txn_type, bucket, quantity, production_job_id, machine_id,
        txn_date, reason, client_request_id, created_by, created_by_name)
    values (num, l.plant_id, l.material_id, l.id, 'return', 'floor', -v_qty, v_job, v_machine, v_date, v_reason, req, auth.uid(), app_private.current_username()),
           (num, l.plant_id, l.material_id, l.id, 'return', 'store', v_qty, v_job, v_machine, v_date, v_reason, req, auth.uid(), app_private.current_username());

  elsif p_kind = 'usage' then
    v_qty := coalesce(v_qty, 0);
    if v_qty < 0 or v_waste < 0 or v_qty + v_waste <= 0 then raise exception 'Enter the quantity consumed and / or wasted.'; end if;
    if v_qty > 0 and v_job is null then raise exception 'Select the job the material was consumed for.'; end if;
    if v_from_store then
      bal := app_private.material_balance(l.id, 'store');
      if v_qty + v_waste > bal then raise exception 'Only % is in store for %.', app_private.fmt_qty(bal), l.lot_number; end if;
      insert into public.material_transactions (transaction_number, plant_id, material_id, lot_id, txn_type, bucket, quantity, production_job_id, machine_id,
          layer_position, txn_date, reason, client_request_id, created_by, created_by_name)
      values (num, l.plant_id, l.material_id, l.id, 'issue', 'store', -(v_qty + v_waste), v_job, v_machine, v_layer, v_date, 'Issued and used', req, auth.uid(), app_private.current_username()),
             (num, l.plant_id, l.material_id, l.id, 'issue', 'floor', v_qty + v_waste, v_job, v_machine, v_layer, v_date, 'Issued and used', req, auth.uid(), app_private.current_username());
    else
      bal := app_private.material_balance(l.id, 'floor');
      if v_qty + v_waste > bal then
        raise exception 'Only % of % is on the floor. Issue it first, or tick "take from store".', app_private.fmt_qty(bal), l.lot_number;
      end if;
    end if;
    if v_qty > 0 then
      insert into public.material_transactions (transaction_number, plant_id, material_id, lot_id, txn_type, bucket, quantity, production_job_id, machine_id,
          layer_position, txn_date, reason, client_request_id, created_by, created_by_name)
      values (num, l.plant_id, l.material_id, l.id, 'consumption', 'floor', -v_qty, v_job, v_machine, v_layer, v_date, v_reason, req, auth.uid(), app_private.current_username());
    end if;
    if v_waste > 0 then
      insert into public.material_transactions (transaction_number, plant_id, material_id, lot_id, txn_type, bucket, quantity, production_job_id, machine_id,
          layer_position, txn_date, reason, client_request_id, created_by, created_by_name)
      values (num, l.plant_id, l.material_id, l.id, 'wastage', 'floor', -v_waste, v_job, v_machine, v_layer, v_date, v_reason, req, auth.uid(), app_private.current_username());
    end if;

  else -- adjustment of store stock (count difference, damage)
    v_reason := app_private.require_reason(v_reason, 'adjust material stock');
    if v_qty is null or v_qty = 0 then raise exception 'Enter the adjustment (+ found, − missing).'; end if;
    bal := app_private.material_balance(l.id, 'store');
    if bal + v_qty < 0 then raise exception 'Only % is in store; stock cannot go negative.', app_private.fmt_qty(bal); end if;
    insert into public.material_transactions (transaction_number, plant_id, material_id, lot_id, txn_type, bucket, quantity, txn_date, reason,
        client_request_id, approved_by, created_by, created_by_name)
    values (num, l.plant_id, l.material_id, l.id, 'adjustment', 'store', v_qty, v_date, v_reason, req, auth.uid(), auth.uid(), app_private.current_username());
  end if;
  return num;
end;
$$;

-- -----------------------------------------------------------------------------
-- Paper requirement formulas (versioned per product type)
--   deckle (mm) = dl·L + dw·W + dh·H + dk      cut length (mm) = cl·L + cw·W + ch·H + ck
-- -----------------------------------------------------------------------------
create table public.costing_formulas (
  id              uuid primary key default gen_random_uuid(),
  product_type    public.product_type not null,
  effective_from  date not null,
  deckle_l        numeric(8, 3) not null default 0,
  deckle_w        numeric(8, 3) not null default 0,
  deckle_h        numeric(8, 3) not null default 0,
  deckle_k        numeric(10, 2) not null default 0,
  cut_l           numeric(8, 3) not null default 0,
  cut_w           numeric(8, 3) not null default 0,
  cut_h           numeric(8, 3) not null default 0,
  cut_k           numeric(10, 2) not null default 0,
  wastage_pct     numeric(6, 2) not null default 0 check (wastage_pct between 0 and 100),
  description     text,
  created_at      timestamptz not null default now(),
  created_by      uuid references public.profiles (id) on delete set null,
  created_by_name text
);
create unique index costing_formulas_key on public.costing_formulas (product_type, effective_from);
create trigger costing_formulas_immutable before update or delete on public.costing_formulas
  for each row execute function app_private.history_immutable();

insert into public.costing_formulas (product_type, effective_from, deckle_l, deckle_w, deckle_h, deckle_k, cut_l, cut_w, cut_h, cut_k, wastage_pct, description) values
  ('box',   '2020-04-01', 0, 1, 1, 0, 2, 2, 0, 35, 3, 'Regular slotted carton: deckle = W + H (two half-width flaps), cut length = 2(L + W) + 35 mm glue flap'),
  ('sheet', '2020-04-01', 0, 1, 0, 0, 1, 0, 0, 0,  3, 'Sheet: deckle = W, cut length = L');
-- tray / top / bottom are added after the enum values committed (separate statements keep the update file valid in one transaction)
do $$
begin
  execute $q$insert into public.costing_formulas (product_type, effective_from, deckle_l, deckle_w, deckle_h, deckle_k, cut_l, cut_w, cut_h, cut_k, wastage_pct, description)
    select t::public.product_type, '2020-04-01', 0, 1, 2, 0, 1, 0, 2, 0, 3, 'Tray / lid: deckle = W + 2H, cut length = L + 2H'
      from unnest(array['tray', 'top', 'bottom']) t$q$;
end $$;

create or replace function app_private.layer_name(p_pos int, p_ply int)
returns text language sql immutable as $$
  select case p_pos when 1 then 'Top liner' when 2 then 'B-flute' when 3 then 'Middle liner'
                    when 4 then case when p_ply = 3 then 'Flute' else 'A-flute' end when 5 then 'Bottom liner' end;
$$;

-- Paper per box, layer-wise, from a job / order specification
create or replace function app_private.paper_requirement(p_spec jsonb, p_date date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  ptype text := coalesce(p_spec->>'item_type', p_spec->>'product_type', 'box');
  ply int := nullif(p_spec->>'ply', '')::int;
  fac numeric := case coalesce(p_spec->>'dimension_unit', 'mm') when 'cm' then 10 when 'inch' then 25.4 else 1 end;
  l numeric := nullif(p_spec->>'length', '')::numeric * fac;
  w numeric := nullif(p_spec->>'width', '')::numeric * fac;
  h numeric := coalesce(nullif(p_spec->>'height', '')::numeric, 0) * fac;
  fr public.costing_formulas%rowtype;
  gsm numeric[];
  bf numeric[];
  pos int[];
  deckle numeric;
  cut numeric;
  area numeric;
  layers jsonb := '[]'::jsonb;
  tu numeric;
  board numeric := 0;
  kg numeric := 0;
  i int;
begin
  select * into fr from public.costing_formulas f
   where f.product_type::text = ptype and f.effective_from <= coalesce(p_date, app_private.ist_today())
   order by f.effective_from desc limit 1;
  if not found then return jsonb_build_object('available', false, 'reason', format('No paper formula for product type %s', ptype)); end if;
  if l is null or w is null then return jsonb_build_object('available', false, 'reason', 'Length and width are not in the specification'); end if;
  pos := case ply when 5 then array[1, 2, 3, 4, 5] when 3 then array[1, 4, 5] end;
  if pos is null then return jsonb_build_object('available', false, 'reason', format('%s-ply paper calculation is not configured', coalesce(ply::text, '?'))); end if;
  begin
    gsm := string_to_array(regexp_replace(coalesce(p_spec->>'gsm_config', ''), '\s', '', 'g'), '/')::numeric[];
    bf := string_to_array(regexp_replace(coalesce(p_spec->>'bf_config', ''), '\s', '', 'g'), '/')::numeric[];
  exception when others then
    return jsonb_build_object('available', false, 'reason', 'GSM / BF in the specification is not in the format 150/120/150');
  end;
  if coalesce(array_length(gsm, 1), 0) <> array_length(pos, 1) then
    return jsonb_build_object('available', false, 'reason', format('GSM is needed for each of the %s layers (e.g. %s)', ply, case ply when 5 then '180/120/150/120/180' else '180/120/180' end));
  end if;
  deckle := fr.deckle_l * l + fr.deckle_w * w + fr.deckle_h * h + fr.deckle_k;
  cut := fr.cut_l * l + fr.cut_w * w + fr.cut_h * h + fr.cut_k;
  if deckle <= 0 or cut <= 0 then return jsonb_build_object('available', false, 'reason', 'Sheet size from the formula is zero'); end if;
  area := deckle * cut / 1000000.0;
  for i in 1 .. array_length(pos, 1) loop
    tu := case pos[i] when 2 then app_private.setting_num('corrugation.flute_factor_1', 1.45)
                      when 4 then app_private.setting_num('corrugation.flute_factor_2', 1.55) else 1 end;
    board := board + gsm[i] * tu;
    kg := kg + area * gsm[i] * tu / 1000;
    layers := layers || jsonb_build_object('position', pos[i], 'name', app_private.layer_name(pos[i], ply), 'gsm', gsm[i],
                                           'bf', case when coalesce(array_length(bf, 1), 0) = array_length(pos, 1) then bf[i] end,
                                           'take_up', tu, 'kg_per_box', round(area * gsm[i] * tu / 1000, 6));
  end loop;
  return jsonb_build_object('available', true, 'formula_id', fr.id, 'formula_from', fr.effective_from, 'product_type', ptype, 'ply', ply,
    'deckle_mm', round(deckle, 1), 'cut_mm', round(cut, 1), 'area_m2', round(area, 6), 'board_gsm', round(board, 1),
    'kg_per_box', round(kg, 6), 'wastage_pct', fr.wastage_pct, 'layers', layers);
end;
$$;

create or replace function public.paper_requirement_for_job(p_job_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare j public.production_jobs%rowtype;
begin
  perform app_private.require_any(array['analytics.materials', 'analytics.production', 'costing.view', 'planning.view']);
  select * into j from public.production_jobs where id = p_job_id;
  if not found or not public.can_access_plant(j.plant_id) then raise exception 'Job not found.'; end if;
  return app_private.paper_requirement(j.specification, coalesce((j.actual_start_at at time zone 'Asia/Kolkata')::date, app_private.ist_today()));
end;
$$;

-- -----------------------------------------------------------------------------
-- Cost heads, rates (versioned), expenses
-- -----------------------------------------------------------------------------
create table public.cost_heads (
  id                   uuid primary key default gen_random_uuid(),
  code                 text not null check (code ~ '^[A-Z0-9_]{2,20}$'),
  name                 text not null check (length(trim(name)) > 0),
  cost_group           public.cost_group not null,
  method               text not null check (method in ('material_consumption', 'per_box', 'per_sqm_board', 'per_kg_paper', 'per_machine_hour',
                                                       'per_job', 'percent_of_material', 'expense_allocation')),
  process_id           uuid references public.processes (id) on delete restrict,    -- applies only to jobs routed through this process
  material_categories  public.material_category[],
  rate_unit            text,
  is_required          boolean not null default true,   -- a missing rate / input is reported
  sort_order           integer not null default 100,
  description          text,
  is_active            boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid references public.profiles (id) on delete set null,
  updated_by           uuid references public.profiles (id) on delete set null,
  check (method <> 'material_consumption' or cardinality(material_categories) > 0)
);
create unique index cost_heads_code_key on public.cost_heads (code);
create trigger cost_heads_set_metadata before insert or update on public.cost_heads for each row execute function app_private.set_row_metadata();

insert into public.cost_heads (code, name, cost_group, method, process_id, material_categories, rate_unit, is_required, sort_order, description)
select v.code, v.name, v.grp::public.cost_group, v.method, pr.id, v.cats::public.material_category[], v.unit, v.req, v.so, v.descr
from (values
  ('KRAFT',      'Kraft paper',            'raw_material', 'material_consumption', null,   array['kraft_paper'], '₹/kg', true, 10,
     'Estimate: layer-wise paper (formula) × rate per kg by GSM/BF. Actual: reels consumed for the job × reel purchase rate.'),
  ('INK',        'Printing ink',           'raw_material', 'material_consumption', 'PRN',  array['printing_ink'], '₹/box', true, 20, 'Estimate per box; actual from ink issued and used for the job.'),
  ('WIRE',       'Stitching wire',         'raw_material', 'material_consumption', 'STC',  array['stitching_wire'], '₹/box', true, 30, 'Estimate per box; actual from wire used.'),
  ('GUM',        'Gum',                    'raw_material', 'material_consumption', 'PST',  array['gum'], '₹/box', true, 40, 'Estimate per box; actual from gum used.'),
  ('STARCH',     'Starch',                 'raw_material', 'material_consumption', 'CORR', array['starch'], '₹/box', true, 50, 'Corrugation adhesive; estimate per box; actual from starch used.'),
  ('OTHER_CONS', 'Other consumables',      'raw_material', 'material_consumption', null,   array['caustic_soda', 'borax', 'other_consumable'], '₹/box', false, 60, 'Caustic soda, borax and other consumables.'),
  ('CORR_CHG',   'Corrugation charges',    'conversion',   'per_sqm_board',        'CORR', null, '₹/m²', true, 110, 'Board area produced on the corrugator.'),
  ('PRN_CHG',    'Printing charges',       'conversion',   'per_box',              'PRN',  null, '₹/box', true, 120, null),
  ('SLT_CHG',    'Slotting charges',       'conversion',   'per_box',              'SLT',  null, '₹/box', true, 130, null),
  ('STC_CHG',    'Stitching charges',      'conversion',   'per_box',              'STC',  null, '₹/box', true, 140, null),
  ('PST_CHG',    'Pasting charges',        'conversion',   'per_box',              'PST',  null, '₹/box', true, 150, null),
  ('DIE_CHG',    'Die-cutting charges',    'conversion',   'per_box',              'DIE',  null, '₹/box', true, 160, null),
  ('OTH_PROC',   'Other process charges',  'conversion',   'per_box',              null,   null, '₹/box', false, 170, null),
  ('ELEC',       'Electricity',            'overhead',     'expense_allocation',   null,   null, '₹/machine hour', true, 210, 'Approved electricity bills shared by machine running hours; else configured rate per machine hour.'),
  ('FUEL',       'Boiler fuel',            'overhead',     'expense_allocation',   'CORR', null, '₹/machine hour', true, 220, 'Boiler fuel shared by corrugator running hours.'),
  ('LABOUR',     'Labour',                 'overhead',     'expense_allocation',   null,   null, '₹/machine hour', true, 230, 'Recorded wages shared by machine running hours; else configured labour rate per machine hour.'),
  ('MAINT',      'Maintenance',            'overhead',     'expense_allocation',   null,   null, '₹/machine hour', false, 240, null),
  ('FOH',        'Factory overheads',      'overhead',     'expense_allocation',   null,   null, '₹/machine hour', false, 250, null),
  ('OPEX',       'Other operating expenses','overhead',    'expense_allocation',   null,   null, '₹/machine hour', false, 260, null),
  ('PACKING',    'Packing',                'other',        'per_box',              null,   null, '₹/box', false, 310, null),
  ('LOADING',    'Loading',                'other',        'per_box',              null,   null, '₹/box', false, 320, null),
  ('TRANSPORT',  'Transportation',         'other',        'expense_allocation',   null,   null, '₹/machine hour', false, 330, 'Freight bills entered against the job.')
) as v(code, name, grp, method, proc, cats, unit, req, so, descr)
left join public.processes pr on pr.process_code = v.proc;

create table public.cost_rate_masters (
  id               uuid primary key default gen_random_uuid(),
  plant_id         uuid not null references public.plants (id) on delete restrict,
  cost_head_id     uuid not null references public.cost_heads (id) on delete restrict,
  rate             numeric(14, 4) not null check (rate >= 0),
  rate_unit        text,
  process_id       uuid references public.processes (id) on delete restrict,
  machine_id       uuid references public.machines (id) on delete restrict,
  gsm              numeric(8, 2),
  bf               numeric(6, 2),
  ply              smallint,
  product_type     public.product_type,
  effective_from   date not null,
  effective_to     date,
  remarks          text,
  created_at       timestamptz not null default now(),
  created_by       uuid references public.profiles (id) on delete set null,
  created_by_name  text,
  check (effective_to is null or effective_to >= effective_from)
);
create index cost_rate_masters_head_idx on public.cost_rate_masters (cost_head_id, effective_from desc);

-- rates are history: only effective_to may be set (by the save command when a newer rate is added)
create or replace function app_private.cost_rate_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' or not app_private.in_command()
     or (to_jsonb(new) - 'effective_to') is distinct from (to_jsonb(old) - 'effective_to') then
    raise exception 'Rates are kept as history and cannot be changed. Add a new rate with a new effective date.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger cost_rate_masters_guard before update or delete on public.cost_rate_masters for each row execute function app_private.cost_rate_guard();

create or replace function app_private.find_rate(p_head uuid, p_date date, p_process uuid, p_machine uuid, p_gsm numeric, p_bf numeric, p_ply int, p_ptype text)
returns table (id uuid, rate numeric) language sql stable security definer set search_path = '' as $$
  select r.id, r.rate from public.cost_rate_masters r
   where r.cost_head_id = p_head and r.effective_from <= p_date and (r.effective_to is null or r.effective_to >= p_date)
     and (r.process_id is null or r.process_id = p_process)
     and (r.machine_id is null or r.machine_id = p_machine)
     and (r.gsm is null or r.gsm = p_gsm) and (r.bf is null or r.bf = p_bf)
     and (r.ply is null or r.ply = p_ply) and (r.product_type is null or r.product_type::text = p_ptype)
   order by ((r.machine_id is not null)::int * 32 + (r.process_id is not null)::int * 16 + (r.gsm is not null)::int * 8
             + (r.bf is not null)::int * 4 + (r.ply is not null)::int * 2 + (r.product_type is not null)::int) desc,
            r.effective_from desc, r.created_at desc
   limit 1;
$$;

create table public.expense_entries (
  id                 uuid primary key default gen_random_uuid(),
  expense_number     text not null,
  plant_id           uuid not null references public.plants (id) on delete restrict,
  cost_head_id       uuid not null references public.cost_heads (id) on delete restrict,
  period_from        date not null,
  period_to          date not null,
  amount             numeric(14, 2) not null check (amount > 0),
  quantity           numeric(14, 3),           -- e.g. kWh, litres (information)
  quantity_unit      text,
  machine_id         uuid references public.machines (id) on delete restrict,
  process_id         uuid references public.processes (id) on delete restrict,
  production_job_id  uuid references public.production_jobs (id) on delete restrict,   -- direct expense of one job
  reference          text,                     -- bill / voucher number
  vendor             text,
  remarks            text,
  status             text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by         uuid references public.profiles (id) on delete set null,
  decided_at         timestamptz,
  decision_remarks   text,
  duplicate_reason   text,
  client_request_id  uuid,
  created_at         timestamptz not null default now(),
  created_by         uuid references public.profiles (id) on delete set null,
  created_by_name    text,
  updated_at         timestamptz not null default now(),
  check (period_to >= period_from)
);
create unique index expense_entries_number_key on public.expense_entries (expense_number);
create unique index expense_entries_request_key on public.expense_entries (client_request_id) where client_request_id is not null;
create index expense_entries_head_idx on public.expense_entries (cost_head_id, period_from, period_to) where status = 'approved';
create index expense_entries_job_idx on public.expense_entries (production_job_id) where production_job_id is not null;

-- -----------------------------------------------------------------------------
-- Job costing versions & details (permanent; recalculation = new version)
-- -----------------------------------------------------------------------------
create table public.job_costing_versions (
  id                 uuid primary key default gen_random_uuid(),
  plant_id           uuid not null references public.plants (id) on delete restrict,
  production_job_id  uuid not null references public.production_jobs (id) on delete restrict,
  cost_type          text not null check (cost_type in ('estimated', 'actual')),
  version_no         integer not null check (version_no > 0),
  is_current         boolean not null default true,
  status             text not null default 'calculated' check (status in ('calculated', 'final')),
  quantity_basis     numeric(14, 3) not null default 0,
  quantity_label     text not null,
  material_cost      numeric(16, 2) not null default 0,
  conversion_cost    numeric(16, 2) not null default 0,
  overhead_cost      numeric(16, 2) not null default 0,
  other_cost         numeric(16, 2) not null default 0,
  adjustment_cost    numeric(16, 2) not null default 0,
  total_cost         numeric(16, 2) not null default 0,
  cost_per_box       numeric(14, 4),
  is_complete        boolean not null default false,
  missing_inputs     jsonb not null default '[]'::jsonb,
  inputs             jsonb not null default '{}'::jsonb,
  calculation_reason text,
  calculated_at      timestamptz not null default now(),
  calculated_by      uuid references public.profiles (id) on delete set null,
  calculated_by_name text,
  finalised_at       timestamptz,
  finalised_by       uuid references public.profiles (id) on delete set null,
  finalise_remarks   text
);
create unique index job_costing_versions_no_key on public.job_costing_versions (production_job_id, cost_type, version_no);
create unique index job_costing_versions_current_key on public.job_costing_versions (production_job_id, cost_type) where is_current;

create table public.job_costing_details (
  id                    uuid primary key default gen_random_uuid(),
  version_id            uuid not null references public.job_costing_versions (id) on delete restrict,
  cost_head_id          uuid references public.cost_heads (id) on delete restrict,
  cost_group            public.cost_group not null,
  line_description      text not null,
  basis_quantity        numeric(16, 4),
  basis_unit            text,
  rate                  numeric(14, 4),
  amount                numeric(16, 2) not null,
  source                text not null check (source in ('rate_master', 'material_ledger', 'expense_entry', 'configured_rate', 'adjustment')),
  rate_master_id        uuid references public.cost_rate_masters (id) on delete restrict,
  expense_entry_id      uuid references public.expense_entries (id) on delete restrict,
  material_lot_id       uuid references public.material_lots (id) on delete restrict,
  costing_adjustment_id uuid,
  layer_position        smallint,
  share_pct             numeric(9, 4),
  created_at            timestamptz not null default now()
);
create index job_costing_details_version_idx on public.job_costing_details (version_id);
-- the same expense is never allocated twice within one costing version
create unique index job_costing_details_expense_key on public.job_costing_details (version_id, expense_entry_id) where expense_entry_id is not null;

create table public.costing_adjustments (
  id                 uuid primary key default gen_random_uuid(),
  adjustment_number  text not null,
  plant_id           uuid not null references public.plants (id) on delete restrict,
  production_job_id  uuid not null references public.production_jobs (id) on delete restrict,
  cost_head_id       uuid not null references public.cost_heads (id) on delete restrict,
  amount             numeric(14, 2) not null check (amount <> 0),
  reason             text not null check (length(trim(reason)) >= 3),
  status             text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_by       uuid references public.profiles (id) on delete set null,
  requested_by_name  text,
  requested_at       timestamptz not null default now(),
  decided_by         uuid references public.profiles (id) on delete set null,
  decided_at         timestamptz,
  decision_remarks   text
);
create unique index costing_adjustments_number_key on public.costing_adjustments (adjustment_number);
create index costing_adjustments_job_idx on public.costing_adjustments (production_job_id, status);
alter table public.job_costing_details
  add constraint job_costing_details_adjustment_fkey foreign key (costing_adjustment_id) references public.costing_adjustments (id) on delete restrict;

create trigger job_costing_details_immutable before update or delete on public.job_costing_details
  for each row execute function app_private.ledger_immutable();

-- versions: figures never change; only "current", "final" flags move (inside the commands)
create or replace function app_private.costing_version_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' or not app_private.in_command()
     or (to_jsonb(new) - array['is_current', 'status', 'finalised_at', 'finalised_by', 'finalise_remarks',
                               'material_cost', 'conversion_cost', 'overhead_cost', 'other_cost', 'adjustment_cost', 'total_cost',
                               'cost_per_box', 'is_complete', 'missing_inputs'])
        is distinct from
        (to_jsonb(old) - array['is_current', 'status', 'finalised_at', 'finalised_by', 'finalise_remarks',
                               'material_cost', 'conversion_cost', 'overhead_cost', 'other_cost', 'adjustment_cost', 'total_cost',
                               'cost_per_box', 'is_complete', 'missing_inputs'])
     or (old.status = 'final' and (new.total_cost, new.cost_per_box) is distinct from (old.total_cost, old.cost_per_box))
     or (old.calculated_at < now() - interval '1 minute' and (new.total_cost, new.material_cost) is distinct from (old.total_cost, old.material_cost)) then
    raise exception 'Costing versions are permanent. Recalculate to create a new version.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger job_costing_versions_guard before update or delete on public.job_costing_versions
  for each row execute function app_private.costing_version_guard();

-- running minutes on jobs (from the machine status history), optionally for one job / machine / process, inside a window
create or replace function app_private.running_minutes(p_window tstzrange, p_job uuid default null, p_machine uuid default null, p_process uuid default null)
returns numeric language sql stable security definer set search_path = '' as $$
  with per as (
    select l.machine_id, l.to_status::text as st, l.production_job_id, l.job_operation_id,
           tstzrange(l.changed_at, coalesce(lead(l.changed_at) over (partition by l.machine_id order by l.changed_at, l.id), now()), '[)') as r
      from public.machine_status_logs l
     where (p_machine is null or l.machine_id = p_machine)
  )
  select coalesce(sum(extract(epoch from (upper(x.r) - lower(x.r))) / 60), 0)::numeric
    from (select per.r * coalesce(p_window, tstzrange(null, null)) as r
            from per left join public.job_operations o on o.id = per.job_operation_id
           where per.st = 'running' and per.production_job_id is not null
             and (p_job is null or per.production_job_id = p_job)
             and (p_process is null or o.process_id = p_process)
             and per.r && coalesce(p_window, tstzrange(null, null))) x
   where not isempty(x.r);
$$;

create or replace function app_private.cost_line(
  p_version uuid, p_head public.cost_heads, p_desc text, p_basis numeric, p_unit text, p_rate numeric, p_amount numeric, p_source text,
  p_rate_id uuid default null, p_expense uuid default null, p_lot uuid default null, p_layer smallint default null, p_share numeric default null,
  p_adjustment uuid default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.job_costing_details (version_id, cost_head_id, cost_group, line_description, basis_quantity, basis_unit, rate, amount, source,
      rate_master_id, expense_entry_id, material_lot_id, layer_position, share_pct, costing_adjustment_id)
  values (p_version, p_head.id, p_head.cost_group, p_desc, round(p_basis, 4), p_unit, round(p_rate, 4), round(coalesce(p_amount, 0), 2), p_source,
      p_rate_id, p_expense, p_lot, p_layer, round(p_share, 4), p_adjustment);
$$;

-- -----------------------------------------------------------------------------
-- COMMAND: calculate job cost (new version every time)
-- -----------------------------------------------------------------------------
create or replace function public.calculate_job_cost(p_job_id uuid, p_cost_type text, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  j public.production_jobs%rowtype;
  h public.cost_heads%rowtype;
  pr jsonb;
  lay jsonb;
  v_date date;
  v_qty numeric;
  v_id uuid;
  v_no int;
  ply int;
  ptype text;
  missing jsonb := '[]'::jsonb;
  rt record;
  e record;
  lt record;
  v_basis numeric;
  v_amt numeric;
  v_hours numeric;
  v_kg numeric;
  v_mat numeric;
  n int;
  job_win tstzrange;
  pool numeric;
  mine numeric;
  used boolean;
  est boolean := p_cost_type = 'estimated';
begin
  perform app_private.require_permission('costing.manage');
  if p_cost_type not in ('estimated', 'actual') then raise exception 'Cost type must be estimated or actual.'; end if;
  select * into j from public.production_jobs where id = p_job_id for update;
  if not found or not public.can_access_plant(j.plant_id) then raise exception 'Job not found.'; end if;
  if j.status in ('draft', 'cancelled') then raise exception 'Job % is % — it cannot be costed.', j.job_number, j.status; end if;
  if not est and not exists (select 1 from public.production_entries e2 where e2.production_job_id = j.id and e2.entry_status = 'posted') then
    raise exception 'No production is recorded for % yet — actual cost cannot be calculated.', j.job_number;
  end if;

  ply := nullif(j.specification->>'ply', '')::int;
  ptype := coalesce(j.specification->>'item_type', j.specification->>'product_type', 'box');
  v_date := case when est then app_private.ist_today() else coalesce((j.actual_completion_at at time zone 'Asia/Kolkata')::date, app_private.ist_today()) end;
  pr := app_private.paper_requirement(j.specification, v_date);
  v_qty := case when est then j.planned_quantity
                else coalesce((select sum(r.received_quantity) from public.fg_receipts r where r.production_job_id = j.id and r.receipt_status = 'received'), 0) end;
  -- production window of the job (for expense allocation)
  select case when min(l.changed_at) is not null then tstzrange(min(l.changed_at), now(), '[)') end into job_win
    from public.machine_status_logs l where l.production_job_id = j.id;

  perform app_private.begin_command();
  update public.job_costing_versions set is_current = false where production_job_id = j.id and cost_type = p_cost_type and is_current;
  select coalesce(max(version_no), 0) + 1 into v_no from public.job_costing_versions where production_job_id = j.id and cost_type = p_cost_type;
  insert into public.job_costing_versions (plant_id, production_job_id, cost_type, version_no, quantity_basis, quantity_label, inputs,
      calculation_reason, calculated_by, calculated_by_name)
  values (j.plant_id, j.id, p_cost_type, v_no, v_qty,
      case when est then 'Planned quantity' else 'Accepted finished quantity (FG received)' end,
      jsonb_build_object('specification', j.specification, 'paper', pr, 'rate_date', v_date, 'quantity', v_qty,
                         'planned_quantity', j.planned_quantity, 'job_status', j.status),
      nullif(trim(p_reason), ''), auth.uid(), app_private.current_username())
  returning id into v_id;

  if not est and v_qty <= 0 then
    missing := missing || jsonb_build_object('head', 'FG', 'message', 'No finished goods received for this job yet — cost per box cannot be calculated');
  end if;

  for h in select * from public.cost_heads ch where ch.is_active order by ch.sort_order, ch.code loop
    -- heads tied to a process apply only to jobs routed through it
    if h.process_id is not null and not exists (select 1 from public.job_operations o where o.production_job_id = j.id and o.process_id = h.process_id
                                                   and o.status not in ('cancelled', 'skipped')) then
      continue;
    end if;
    used := false;

    if h.method = 'material_consumption' then
      if est then
        if 'kraft_paper'::public.material_category = any (h.material_categories) then
          if not coalesce((pr->>'available')::boolean, false) then
            missing := missing || jsonb_build_object('head', h.code, 'message', 'Paper requirement not available: ' || (pr->>'reason'));
            continue;
          end if;
          for lay in select * from jsonb_array_elements(pr->'layers') loop
            v_kg := (lay->>'kg_per_box')::numeric * j.planned_quantity * (1 + (pr->>'wastage_pct')::numeric / 100);
            select * into rt from app_private.find_rate(h.id, v_date, null, null, (lay->>'gsm')::numeric, nullif(lay->>'bf', '')::numeric, ply, ptype);
            if rt.id is null then
              missing := missing || jsonb_build_object('head', h.code, 'message', format('No kraft paper rate for %s GSM%s', lay->>'gsm',
                                      case when lay->>'bf' is not null then ' / ' || (lay->>'bf') || ' BF' else '' end));
            else
              perform app_private.cost_line(v_id, h, format('%s — %s GSM%s, %s kg incl. %s%% wastage', lay->>'name', lay->>'gsm',
                  case when lay->>'bf' is not null then ' ' || (lay->>'bf') || ' BF' else '' end, round(v_kg, 2), pr->>'wastage_pct'),
                  v_kg, 'kg', rt.rate, v_kg * rt.rate, 'rate_master', rt.id, null, null, (lay->>'position')::smallint);
            end if;
          end loop;
          continue;
        end if;
        select * into rt from app_private.find_rate(h.id, v_date, h.process_id, null, null, null, ply, ptype);
        if rt.id is null then
          if h.is_required then missing := missing || jsonb_build_object('head', h.code, 'message', format('No estimate rate for %s', h.name)); end if;
        else
          perform app_private.cost_line(v_id, h, h.name || ' (estimate per box)', j.planned_quantity, 'box', rt.rate, j.planned_quantity * rt.rate, 'rate_master', rt.id);
        end if;
      else
        n := 0;
        for lt in
          select l.id, l.lot_number, l.rate, l.gsm, l.bf, t.layer_position, m.unit_id, sum(-t.quantity) as qty,
                 sum(-t.quantity) filter (where t.txn_type = 'wastage') as waste
            from public.material_transactions t
            join public.material_lots l on l.id = t.lot_id
            join public.materials m on m.id = t.material_id
           where t.production_job_id = j.id and t.txn_type in ('consumption', 'wastage') and m.category = any (h.material_categories)
           group by l.id, l.lot_number, l.rate, l.gsm, l.bf, t.layer_position, m.unit_id
           order by t.layer_position nulls last, l.lot_number
        loop
          n := n + 1;
          perform app_private.cost_line(v_id, h, format('%s %s%s%s', case when h.code = 'KRAFT' then 'Reel' else 'Lot' end, lt.lot_number,
              case when lt.gsm is not null then format(' (%s GSM%s)', trim_scale(lt.gsm), case when lt.bf is not null then ' ' || trim_scale(lt.bf) || ' BF' else '' end) else '' end,
              case when coalesce(lt.waste, 0) > 0 then format(', incl. %s wasted', trim_scale(lt.waste)) else '' end),
              lt.qty, coalesce((select code from public.units where id = lt.unit_id), 'unit'), lt.rate, lt.qty * lt.rate, 'material_ledger',
              null, null, lt.id, lt.layer_position);
        end loop;
        if n = 0 and h.is_required then
          missing := missing || jsonb_build_object('head', h.code, 'message', format('No %s consumption recorded for this job', lower(h.name)));
        end if;
      end if;

    elsif h.method = 'per_box' then
      v_basis := case when est then j.planned_quantity
                      when h.process_id is not null then (select coalesce(sum(e2.accepted_quantity), 0) from public.production_entries e2
                                                            join public.job_operations o on o.id = e2.job_operation_id
                                                           where e2.production_job_id = j.id and e2.entry_status = 'posted' and o.process_id = h.process_id)
                      else v_qty end;
      select * into rt from app_private.find_rate(h.id, v_date, h.process_id, null, null, null, ply, ptype);
      if rt.id is null then
        if h.is_required then missing := missing || jsonb_build_object('head', h.code, 'message', format('No rate for %s', h.name)); end if;
      else
        perform app_private.cost_line(v_id, h, h.name || case when est then ' × planned quantity' when h.process_id is not null then ' × accepted at the process' else ' × finished quantity' end,
            v_basis, 'box', rt.rate, v_basis * rt.rate, case when est then 'rate_master' else 'configured_rate' end, rt.id);
      end if;

    elsif h.method = 'per_sqm_board' then
      if not coalesce((pr->>'available')::boolean, false) then
        if h.is_required then missing := missing || jsonb_build_object('head', h.code, 'message', 'Board area not available: ' || (pr->>'reason')); end if;
        continue;
      end if;
      v_basis := (pr->>'area_m2')::numeric * case when est then j.planned_quantity
                   else (select coalesce(sum(e2.gross_quantity), 0) from public.production_entries e2 join public.job_operations o on o.id = e2.job_operation_id
                          where e2.production_job_id = j.id and e2.entry_status = 'posted'
                            and o.process_id = coalesce(h.process_id, (select id from public.processes where process_code = 'CORR'))) end;
      select * into rt from app_private.find_rate(h.id, v_date, h.process_id, null, null, null, ply, ptype);
      if rt.id is null then
        if h.is_required then missing := missing || jsonb_build_object('head', h.code, 'message', format('No rate for %s', h.name)); end if;
      else
        perform app_private.cost_line(v_id, h, format('%s — %s m² board', h.name, round(v_basis, 2)), v_basis, 'm²', rt.rate, v_basis * rt.rate,
            case when est then 'rate_master' else 'configured_rate' end, rt.id);
      end if;

    elsif h.method = 'per_kg_paper' then
      v_basis := case when est then case when coalesce((pr->>'available')::boolean, false)
                                         then (pr->>'kg_per_box')::numeric * j.planned_quantity * (1 + (pr->>'wastage_pct')::numeric / 100) end
                      else (select sum(-t.quantity) from public.material_transactions t join public.materials m on m.id = t.material_id
                             where t.production_job_id = j.id and t.txn_type in ('consumption', 'wastage') and m.category = 'kraft_paper') end;
      select * into rt from app_private.find_rate(h.id, v_date, h.process_id, null, null, null, ply, ptype);
      if v_basis is null or rt.id is null then
        if h.is_required then missing := missing || jsonb_build_object('head', h.code, 'message',
            case when rt.id is null then format('No rate for %s', h.name) else 'No paper quantity available' end); end if;
      else
        perform app_private.cost_line(v_id, h, h.name || ' × kg paper', v_basis, 'kg', rt.rate, v_basis * rt.rate, case when est then 'rate_master' else 'configured_rate' end, rt.id);
      end if;

    elsif h.method in ('per_machine_hour', 'expense_allocation') then
      if est then
        select sum(extract(epoch from (a.scheduled_end_at - a.scheduled_start_at)) / 3600) into v_hours
          from public.machine_assignments a join public.job_operations o on o.id = a.job_operation_id
         where o.production_job_id = j.id and o.status not in ('cancelled', 'skipped') and a.assignment_status in ('scheduled', 'in_progress', 'completed')
           and (h.process_id is null or o.process_id = h.process_id);
      else
        v_hours := app_private.running_minutes(null, j.id, null, h.process_id) / 60;
      end if;

      if not est and h.method = 'expense_allocation' then
        -- direct expenses of this job
        for e in select * from public.expense_entries x where x.cost_head_id = h.id and x.status = 'approved' and x.production_job_id = j.id loop
          used := true;
          perform app_private.cost_line(v_id, h, format('%s %s (direct to job)%s', h.name, e.expense_number, coalesce(' — ' || e.reference, '')),
              1, 'bill', e.amount, e.amount, 'expense_entry', null, e.id, null, null, 100);
        end loop;
        -- period expenses shared by running hours of all jobs in the same scope and period
        if job_win is not null then
          for e in select * from public.expense_entries x
                    where x.cost_head_id = h.id and x.status = 'approved' and x.production_job_id is null and x.plant_id = j.plant_id
                      and app_private.period_bounds(x.plant_id, x.period_from, x.period_to) && job_win loop
            pool := app_private.running_minutes(app_private.period_bounds(e.plant_id, e.period_from, e.period_to), null, e.machine_id, coalesce(e.process_id, h.process_id));
            mine := app_private.running_minutes(app_private.period_bounds(e.plant_id, e.period_from, e.period_to), j.id, e.machine_id, coalesce(e.process_id, h.process_id));
            if pool > 0 and mine > 0 then
              used := true;
              perform app_private.cost_line(v_id, h, format('%s %s (%s to %s): %s of %s running hours', h.name, e.expense_number,
                  to_char(e.period_from, 'DD-Mon'), to_char(e.period_to, 'DD-Mon-YY'), round(mine / 60, 2), round(pool / 60, 2)),
                  mine / 60, 'machine hour', e.amount / (pool / 60), e.amount * mine / pool, 'expense_entry', null, e.id, null, null, mine / pool * 100);
            end if;
          end loop;
        end if;
      end if;

      if not used then
        select * into rt from app_private.find_rate(h.id, v_date, h.process_id, null, null, null, ply, ptype);
        if rt.id is not null and coalesce(v_hours, 0) > 0 then
          perform app_private.cost_line(v_id, h, format('%s × %s machine hours%s', h.name, round(v_hours, 2),
              case when est then ' (scheduled)' else ' (running, configured rate)' end),
              v_hours, 'machine hour', rt.rate, v_hours * rt.rate, case when est then 'rate_master' else 'configured_rate' end, rt.id);
        elsif h.is_required then
          missing := missing || jsonb_build_object('head', h.code, 'message',
            case when coalesce(v_hours, 0) <= 0 then format('No %s machine hours to allocate %s', case when est then 'scheduled' else 'running' end, lower(h.name))
                 when h.method = 'expense_allocation' and not est then format('No approved %s expense for the production period and no rate per machine hour', lower(h.name))
                 else format('No rate per machine hour for %s', h.name) end);
        end if;
      end if;

    elsif h.method = 'per_job' then
      select * into rt from app_private.find_rate(h.id, v_date, h.process_id, null, null, null, ply, ptype);
      if rt.id is null then
        if h.is_required then missing := missing || jsonb_build_object('head', h.code, 'message', format('No rate for %s', h.name)); end if;
      else
        perform app_private.cost_line(v_id, h, h.name || ' (per job)', 1, 'job', rt.rate, rt.rate, case when est then 'rate_master' else 'configured_rate' end, rt.id);
      end if;

    elsif h.method = 'percent_of_material' then
      select coalesce(sum(d.amount), 0) into v_mat from public.job_costing_details d where d.version_id = v_id and d.cost_group = 'raw_material';
      select * into rt from app_private.find_rate(h.id, v_date, h.process_id, null, null, null, ply, ptype);
      if rt.id is null then
        if h.is_required then missing := missing || jsonb_build_object('head', h.code, 'message', format('No percentage for %s', h.name)); end if;
      else
        perform app_private.cost_line(v_id, h, format('%s — %s%% of material', h.name, trim_scale(rt.rate)), v_mat, '₹', rt.rate, v_mat * rt.rate / 100,
            case when est then 'rate_master' else 'configured_rate' end, rt.id);
      end if;
    end if;
  end loop;

  -- approved adjustments belong to actual cost only
  if not est then
    for e in select a.*, ch.code from public.costing_adjustments a join public.cost_heads ch on ch.id = a.cost_head_id
              where a.production_job_id = j.id and a.status = 'approved' order by a.decided_at loop
      select * into h from public.cost_heads where id = e.cost_head_id;
      perform app_private.cost_line(v_id, h, format('Adjustment %s: %s', e.adjustment_number, e.reason), 1, 'adjustment', e.amount, e.amount, 'adjustment',
          null, null, null, null, null, e.id);
    end loop;
  end if;

  update public.job_costing_versions v set
    material_cost   = coalesce((select sum(d.amount) from public.job_costing_details d where d.version_id = v_id and d.cost_group = 'raw_material' and d.source <> 'adjustment'), 0),
    conversion_cost = coalesce((select sum(d.amount) from public.job_costing_details d where d.version_id = v_id and d.cost_group = 'conversion' and d.source <> 'adjustment'), 0),
    overhead_cost   = coalesce((select sum(d.amount) from public.job_costing_details d where d.version_id = v_id and d.cost_group = 'overhead' and d.source <> 'adjustment'), 0),
    other_cost      = coalesce((select sum(d.amount) from public.job_costing_details d where d.version_id = v_id and d.cost_group = 'other' and d.source <> 'adjustment'), 0),
    adjustment_cost = coalesce((select sum(d.amount) from public.job_costing_details d where d.version_id = v_id and d.source = 'adjustment'), 0),
    total_cost      = coalesce((select sum(d.amount) from public.job_costing_details d where d.version_id = v_id), 0),
    missing_inputs  = missing,
    is_complete     = jsonb_array_length(missing) = 0
   where v.id = v_id;
  update public.job_costing_versions v set cost_per_box = case when v.quantity_basis > 0 then round(v.total_cost / v.quantity_basis, 4) end where v.id = v_id;
  return v_id;
end;
$$;

create or replace function public.finalise_job_cost(p_version_id uuid, p_remarks text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.job_costing_versions%rowtype;
begin
  perform app_private.require_permission('costing.approve');
  select * into v from public.job_costing_versions where id = p_version_id for update;
  if not found or not public.can_access_plant(v.plant_id) then raise exception 'Costing version not found.'; end if;
  if v.cost_type <> 'actual' then raise exception 'Only actual costing is finalised.'; end if;
  if not v.is_current then raise exception 'Only the latest version can be finalised.'; end if;
  if v.status = 'final' then return; end if;
  if not v.is_complete then
    perform app_private.require_reason(p_remarks, 'finalise a costing with missing inputs');
  end if;
  perform app_private.begin_command();
  update public.job_costing_versions set status = 'final', finalised_at = now(), finalised_by = auth.uid(), finalise_remarks = nullif(trim(p_remarks), '')
   where id = v.id;
end;
$$;

create or replace function public.save_cost_head(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id;
begin
  perform app_private.require_permission('costing.manage');
  if v_id is null then
    insert into public.cost_heads (code, name, cost_group, method, process_id, material_categories, rate_unit, is_required, sort_order, description, is_active)
    values (upper(trim(p->>'code')), trim(p->>'name'), (p->>'cost_group')::public.cost_group, p->>'method', nullif(p->>'process_id', '')::uuid,
            case when jsonb_typeof(p->'material_categories') = 'array' and jsonb_array_length(p->'material_categories') > 0
                 then array(select jsonb_array_elements_text(p->'material_categories'))::public.material_category[] end,
            nullif(trim(p->>'rate_unit'), ''), coalesce((p->>'is_required')::boolean, true), coalesce(nullif(p->>'sort_order', '')::int, 500),
            nullif(trim(p->>'description'), ''), coalesce((p->>'is_active')::boolean, true))
    returning id into v_id;
  else
    -- the method and group of a head already used in costing stay as they are (history must keep its meaning)
    if exists (select 1 from public.job_costing_details d where d.cost_head_id = v_id)
       and exists (select 1 from public.cost_heads c where c.id = v_id and (c.method <> p->>'method' or c.cost_group::text <> p->>'cost_group')) then
      raise exception 'This cost head is already used in job costing; its method and group cannot change. Create a new head instead.';
    end if;
    update public.cost_heads set name = trim(p->>'name'), cost_group = (p->>'cost_group')::public.cost_group, method = p->>'method',
           process_id = nullif(p->>'process_id', '')::uuid,
           material_categories = case when jsonb_typeof(p->'material_categories') = 'array' and jsonb_array_length(p->'material_categories') > 0
                                      then array(select jsonb_array_elements_text(p->'material_categories'))::public.material_category[] end,
           rate_unit = nullif(trim(p->>'rate_unit'), ''), is_required = coalesce((p->>'is_required')::boolean, is_required),
           sort_order = coalesce(nullif(p->>'sort_order', '')::int, sort_order), description = nullif(trim(p->>'description'), ''),
           is_active = coalesce((p->>'is_active')::boolean, is_active)
     where id = v_id;
    if not found then raise exception 'Cost head not found.'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'Cost head code % already exists.', upper(trim(p->>'code'));
end;
$$;

-- new rate (history is kept: the previous rate for the same scope is closed the day before)
create or replace function public.save_cost_rate(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  h public.cost_heads%rowtype;
  v_from date := coalesce(nullif(p->>'effective_from', '')::date, app_private.ist_today());
  v_rate numeric := nullif(p->>'rate', '')::numeric;
  v_proc uuid := nullif(p->>'process_id', '')::uuid;
  v_mach uuid := nullif(p->>'machine_id', '')::uuid;
  v_gsm numeric := nullif(p->>'gsm', '')::numeric;
  v_bf numeric := nullif(p->>'bf', '')::numeric;
  v_ply smallint := nullif(p->>'ply', '')::smallint;
  v_pt text := nullif(p->>'product_type', '');
  new_id uuid;
begin
  perform app_private.require_permission('costing.manage');
  select * into h from public.cost_heads where id = nullif(p->>'cost_head_id', '')::uuid;
  if not found then raise exception 'Cost head not found.'; end if;
  if v_rate is null or v_rate < 0 then raise exception 'Enter the rate.'; end if;
  if exists (select 1 from public.cost_rate_masters r where r.cost_head_id = h.id and r.effective_from >= v_from
               and r.process_id is not distinct from v_proc and r.machine_id is not distinct from v_mach and r.gsm is not distinct from v_gsm
               and r.bf is not distinct from v_bf and r.ply is not distinct from v_ply and r.product_type::text is not distinct from v_pt) then
    raise exception 'A % rate for the same scope from this date or later already exists. Use a later effective date.', h.name;
  end if;
  perform app_private.begin_command();
  update public.cost_rate_masters r set effective_to = v_from - 1
   where r.cost_head_id = h.id and (r.effective_to is null or r.effective_to >= v_from)
     and r.process_id is not distinct from v_proc and r.machine_id is not distinct from v_mach and r.gsm is not distinct from v_gsm
     and r.bf is not distinct from v_bf and r.ply is not distinct from v_ply and r.product_type::text is not distinct from v_pt;
  insert into public.cost_rate_masters (plant_id, cost_head_id, rate, rate_unit, process_id, machine_id, gsm, bf, ply, product_type, effective_from,
      remarks, created_by, created_by_name)
  values (app_private.my_plant(), h.id, v_rate, coalesce(nullif(trim(p->>'rate_unit'), ''), h.rate_unit), v_proc, v_mach, v_gsm, v_bf, v_ply,
      v_pt::public.product_type, v_from, nullif(trim(p->>'remarks'), ''), auth.uid(), app_private.current_username())
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.save_costing_formula(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_from date := coalesce(nullif(p->>'effective_from', '')::date, app_private.ist_today());
  new_id uuid;
begin
  perform app_private.require_permission('costing.manage');
  if exists (select 1 from public.costing_formulas where product_type::text = p->>'product_type' and effective_from >= v_from) then
    raise exception 'A formula for % from this date or later already exists. Use a later effective date.', p->>'product_type';
  end if;
  insert into public.costing_formulas (product_type, effective_from, deckle_l, deckle_w, deckle_h, deckle_k, cut_l, cut_w, cut_h, cut_k,
      wastage_pct, description, created_by, created_by_name)
  values ((p->>'product_type')::public.product_type, v_from,
      coalesce(nullif(p->>'deckle_l', '')::numeric, 0), coalesce(nullif(p->>'deckle_w', '')::numeric, 0), coalesce(nullif(p->>'deckle_h', '')::numeric, 0),
      coalesce(nullif(p->>'deckle_k', '')::numeric, 0), coalesce(nullif(p->>'cut_l', '')::numeric, 0), coalesce(nullif(p->>'cut_w', '')::numeric, 0),
      coalesce(nullif(p->>'cut_h', '')::numeric, 0), coalesce(nullif(p->>'cut_k', '')::numeric, 0), coalesce(nullif(p->>'wastage_pct', '')::numeric, 0),
      nullif(trim(p->>'description'), ''), auth.uid(), app_private.current_username())
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.record_expense(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  h public.cost_heads%rowtype;
  v_from date := nullif(p->>'period_from', '')::date;
  v_to date := nullif(p->>'period_to', '')::date;
  v_amt numeric := nullif(p->>'amount', '')::numeric;
  v_job uuid := nullif(p->>'production_job_id', '')::uuid;
  v_mach uuid := nullif(p->>'machine_id', '')::uuid;
  v_proc uuid := nullif(p->>'process_id', '')::uuid;
  v_ref text := nullif(trim(p->>'reference'), '');
  v_dup text := nullif(trim(p->>'duplicate_reason'), '');
  dup text;
  new_id uuid;
begin
  perform app_private.require_permission('costing.manage');
  if req is not null then
    select id into new_id from public.expense_entries where client_request_id = req;
    if found then return new_id; end if;
  end if;
  select * into h from public.cost_heads where id = nullif(p->>'cost_head_id', '')::uuid and is_active;
  if not found then raise exception 'Select the cost head.'; end if;
  if v_from is null or v_to is null or v_to < v_from then raise exception 'Enter the period the expense covers (from – to).'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'Enter the amount.'; end if;
  if v_job is not null then perform app_private.material_job_check(v_job, app_private.my_plant()); end if;
  -- the same bill must not be allocated twice
  select e.expense_number into dup from public.expense_entries e
   where e.cost_head_id = h.id and e.status in ('pending', 'approved') and e.amount = v_amt
     and daterange(e.period_from, e.period_to, '[]') && daterange(v_from, v_to, '[]')
     and e.machine_id is not distinct from v_mach and e.production_job_id is not distinct from v_job
     and (v_ref is null or e.reference is null or upper(e.reference) = upper(v_ref))
   limit 1;
  if dup is not null and v_dup is null then
    raise exception 'Possible duplicate of % (same head, amount and overlapping period). Give a reason to record it anyway.', dup
      using hint = 'DUPLICATE_EXPENSE';
  end if;
  if exists (select 1 from public.expense_entries e where e.cost_head_id = h.id and e.status in ('pending', 'approved') and v_ref is not null
               and upper(e.reference) = upper(v_ref) and e.vendor is not distinct from nullif(trim(p->>'vendor'), '')) and v_dup is null then
    raise exception 'Bill / voucher % is already recorded for %. Give a reason to record it anyway.', v_ref, h.name using hint = 'DUPLICATE_EXPENSE';
  end if;
  insert into public.expense_entries (expense_number, plant_id, cost_head_id, period_from, period_to, amount, quantity, quantity_unit, machine_id, process_id,
      production_job_id, reference, vendor, remarks, duplicate_reason, client_request_id, created_by, created_by_name)
  values (app_private.next_document_number('EXP'), app_private.my_plant(), h.id, v_from, v_to, v_amt, nullif(p->>'quantity', '')::numeric,
      nullif(trim(p->>'quantity_unit'), ''), v_mach, v_proc, v_job, v_ref, nullif(trim(p->>'vendor'), ''), nullif(trim(p->>'remarks'), ''),
      case when dup is not null then v_dup end, req, auth.uid(), app_private.current_username())
  returning id into new_id;
  perform app_private.notify(app_private.my_plant(), 'expense_pending', 'info', format('Expense to approve: %s ₹%s', h.name, trim(to_char(v_amt, 'FM99,99,99,990.00'))),
    format('%s to %s%s', to_char(v_from, 'DD-Mon-YYYY'), to_char(v_to, 'DD-Mon-YYYY'), coalesce(' · ' || v_ref, '')), '/costing/expenses', 'costing.approve', 'expense_entry', new_id);
  return new_id;
end;
$$;

create or replace function public.decide_expense(p_id uuid, p_decision text, p_remarks text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.expense_entries%rowtype;
begin
  select * into e from public.expense_entries where id = p_id for update;
  if not found or not public.can_access_plant(e.plant_id) then raise exception 'Expense not found.'; end if;
  if p_decision = 'cancel' then
    perform app_private.require_permission('costing.manage');
    if e.status = 'approved' then perform app_private.require_permission('costing.approve'); end if;
    perform app_private.require_reason(p_remarks, 'cancel an expense');
    update public.expense_entries set status = 'cancelled', decided_by = auth.uid(), decided_at = now(), decision_remarks = trim(p_remarks), updated_at = now() where id = e.id;
    return;
  end if;
  perform app_private.require_permission('costing.approve');
  if e.status <> 'pending' then raise exception 'Expense % is already %.', e.expense_number, e.status; end if;
  if p_decision = 'reject' then perform app_private.require_reason(p_remarks, 'reject an expense'); end if;
  update public.expense_entries set status = case p_decision when 'approve' then 'approved' when 'reject' then 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), decision_remarks = nullif(trim(p_remarks), ''), updated_at = now()
   where id = e.id and p_decision in ('approve', 'reject');
  if not found then raise exception 'Decision must be approve, reject or cancel.'; end if;
end;
$$;

create or replace function public.request_cost_adjustment(p_job_id uuid, p_cost_head_id uuid, p_amount numeric, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare j public.production_jobs%rowtype; new_id uuid;
begin
  perform app_private.require_permission('costing.manage');
  select * into j from public.production_jobs where id = p_job_id;
  if not found or not public.can_access_plant(j.plant_id) then raise exception 'Job not found.'; end if;
  if not exists (select 1 from public.cost_heads where id = p_cost_head_id) then raise exception 'Select the cost head.'; end if;
  if p_amount is null or p_amount = 0 then raise exception 'Enter the adjustment amount (+ or −).'; end if;
  insert into public.costing_adjustments (adjustment_number, plant_id, production_job_id, cost_head_id, amount, reason, requested_by, requested_by_name)
  values (app_private.next_document_number('CAD'), j.plant_id, j.id, p_cost_head_id, p_amount, app_private.require_reason(p_reason, 'adjust a job cost'),
          auth.uid(), app_private.current_username())
  returning id into new_id;
  perform app_private.notify(j.plant_id, 'cost_adjustment', 'info', format('Costing adjustment to approve: %s', j.job_number),
    format('₹%s — %s', trim(to_char(p_amount, 'FM99,99,99,990.00')), p_reason), '/costing/jobs/' || j.id, 'costing.approve', 'production_job', j.id);
  return new_id;
end;
$$;

create or replace function public.decide_cost_adjustment(p_id uuid, p_approve boolean, p_remarks text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.costing_adjustments%rowtype;
begin
  perform app_private.require_permission('costing.approve');
  select * into a from public.costing_adjustments where id = p_id for update;
  if not found or not public.can_access_plant(a.plant_id) then raise exception 'Adjustment not found.'; end if;
  if a.status <> 'pending' then raise exception 'Adjustment % is already %.', a.adjustment_number, a.status; end if;
  if not p_approve then perform app_private.require_reason(p_remarks, 'reject an adjustment'); end if;
  update public.costing_adjustments set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(),
         decision_remarks = nullif(trim(p_remarks), '')
   where id = a.id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Material analytics
-- -----------------------------------------------------------------------------
create or replace function public.analytics_material_usage(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (
  material_id uuid, material_code text, material_name text, category text, gsm numeric, bf numeric, paper_grade text,
  customer_id uuid, customer_name text, product_id uuid, product_code text, production_job_id uuid, job_number text,
  machine_id uuid, machine_code text, layer_position smallint, unit_code text,
  received numeric, issued numeric, returned numeric, consumed numeric, wastage numeric, adjusted numeric, cost numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  b tstzrange := app_private.period_bounds(app_private.my_plant(), p_from, p_to);
  rates boolean := public.has_permission('costing.view');
begin
  perform app_private.require_any(array['analytics.materials', 'materials.view', 'analytics.control_tower', 'costing.view']);
  return query
  select m.id, m.material_code, m.material_name, m.category::text, coalesce(l.gsm, m.gsm), coalesce(l.bf, m.bf), coalesce(l.paper_grade, m.paper_grade),
         j.customer_id, c.customer_name, j.product_id, coalesce(p.product_code, case when j.id is not null then 'CUSTOM SHEET' end), j.id, j.job_number,
         t.machine_id, mc.machine_code, t.layer_position, u.code,
         coalesce(sum(t.quantity) filter (where t.txn_type = 'receipt'), 0),
         coalesce(sum(t.quantity) filter (where t.txn_type = 'issue' and t.bucket = 'floor'), 0),
         coalesce(sum(t.quantity) filter (where t.txn_type = 'return' and t.bucket = 'store'), 0),
         coalesce(-sum(t.quantity) filter (where t.txn_type = 'consumption'), 0),
         coalesce(-sum(t.quantity) filter (where t.txn_type = 'wastage'), 0),
         coalesce(sum(t.quantity) filter (where t.txn_type = 'adjustment'), 0),
         case when rates then round(coalesce(-sum(t.quantity * l.rate) filter (where t.txn_type in ('consumption', 'wastage')), 0), 2) end
    from public.material_transactions t
    join public.materials m on m.id = t.material_id
    join public.material_lots l on l.id = t.lot_id
    left join public.units u on u.id = m.unit_id
    left join public.production_jobs j on j.id = t.production_job_id
    left join public.customers c on c.id = j.customer_id
    left join public.products p on p.id = j.product_id
    left join public.machines mc on mc.id = t.machine_id
   where t.txn_date <@ b and public.can_access_plant(t.plant_id)
     and (f->>'category' is null or m.category::text = f->>'category')
     and (f->>'material_id' is null or m.id = (f->>'material_id')::uuid)
     and (f->>'customer_id' is null or j.customer_id = (f->>'customer_id')::uuid)
     and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)
     and (f->>'job_id' is null or j.id = (f->>'job_id')::uuid)
     and (f->>'machine_id' is null or t.machine_id = (f->>'machine_id')::uuid)
     and (f->>'gsm' is null or coalesce(l.gsm, m.gsm) = (f->>'gsm')::numeric)
   group by m.id, m.material_code, m.material_name, m.category, coalesce(l.gsm, m.gsm), coalesce(l.bf, m.bf), coalesce(l.paper_grade, m.paper_grade),
            j.customer_id, c.customer_name, j.product_id, p.product_code, j.id, j.job_number, t.machine_id, mc.machine_code, t.layer_position, u.code;
end;
$$;

-- Paper: theoretical (formula × corrugation output) vs actual (kraft consumed + wasted), per job, layer-wise
create or replace function public.analytics_paper_consumption(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns table (
  production_job_id uuid, job_number text, customer_id uuid, customer_name text, product_code text, product_name text, ply int,
  deckle_mm numeric, cut_mm numeric, board_gsm numeric, kg_per_box numeric, corrugation_output numeric,
  theoretical_kg numeric, actual_kg numeric, actual_wastage_kg numeric, wastage_pct numeric,
  planned_estimate_kg numeric, theoretical_layers jsonb, actual_layers jsonb, status text, note text)
language plpgsql stable security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  b tstzrange := app_private.period_bounds(app_private.my_plant(), p_from, p_to);
  corr uuid := (select id from public.processes where process_code = 'CORR');
begin
  perform app_private.require_any(array['analytics.materials', 'analytics.production', 'analytics.control_tower', 'costing.view']);
  return query
  with jobs as (
    select j.* from public.production_jobs j
     where public.can_access_plant(j.plant_id) and j.status not in ('draft', 'cancelled')
       and (f->>'customer_id' is null or j.customer_id = (f->>'customer_id')::uuid)
       and (f->>'product_id' is null or j.product_id = (f->>'product_id')::uuid)
       and (f->>'job_id' is null or j.id = (f->>'job_id')::uuid)
       and (exists (select 1 from public.production_entries e join public.job_operations o on o.id = e.job_operation_id
                     where e.production_job_id = j.id and e.entry_status = 'posted' and o.process_id = corr and e.entry_date between p_from and p_to)
            or exists (select 1 from public.material_transactions t join public.materials m on m.id = t.material_id
                        where t.production_job_id = j.id and m.category = 'kraft_paper' and t.txn_type in ('consumption', 'wastage') and t.txn_date <@ b))
  ), x as (
    select jb.*, app_private.paper_requirement(jb.specification, coalesce((jb.actual_start_at at time zone 'Asia/Kolkata')::date, app_private.ist_today())) as pr,
           (select coalesce(sum(e.gross_quantity), 0) from public.production_entries e join public.job_operations o on o.id = e.job_operation_id
             where e.production_job_id = jb.id and e.entry_status = 'posted' and o.process_id = corr and e.entry_date between p_from and p_to) as out_q,
           (select coalesce(-sum(t.quantity), 0) from public.material_transactions t join public.materials m on m.id = t.material_id
             where t.production_job_id = jb.id and m.category = 'kraft_paper' and t.txn_type in ('consumption', 'wastage') and t.txn_date <@ b) as act,
           (select coalesce(-sum(t.quantity), 0) from public.material_transactions t join public.materials m on m.id = t.material_id
             where t.production_job_id = jb.id and m.category = 'kraft_paper' and t.txn_type = 'wastage' and t.txn_date <@ b) as act_w,
           (select coalesce(jsonb_agg(jsonb_build_object('position', q.layer_position, 'name', coalesce(app_private.layer_name(q.layer_position, (jb.specification->>'ply')::int), 'Layer not recorded'), 'kg', q.kg) order by q.layer_position nulls last), '[]'::jsonb)
              from (select t.layer_position, -sum(t.quantity) as kg from public.material_transactions t join public.materials m on m.id = t.material_id
                     where t.production_job_id = jb.id and m.category = 'kraft_paper' and t.txn_type in ('consumption', 'wastage') and t.txn_date <@ b
                     group by t.layer_position) q) as act_layers
      from jobs jb
  )
  select x.id, x.job_number, x.customer_id, c.customer_name, coalesce(p.product_code, 'CUSTOM SHEET'), coalesce(p.product_name, x.specification->>'description'),
         nullif(x.specification->>'ply', '')::int,
         (x.pr->>'deckle_mm')::numeric, (x.pr->>'cut_mm')::numeric, (x.pr->>'board_gsm')::numeric, (x.pr->>'kg_per_box')::numeric, x.out_q,
         case when (x.pr->>'available')::boolean and x.out_q > 0 then round((x.pr->>'kg_per_box')::numeric * x.out_q, 2) end,
         case when x.act > 0 then x.act end,
         case when x.act > 0 then x.act_w end,
         case when (x.pr->>'available')::boolean and x.out_q > 0 and x.act > 0
              then round((x.act - (x.pr->>'kg_per_box')::numeric * x.out_q) / ((x.pr->>'kg_per_box')::numeric * x.out_q) * 100, 2) end,
         case when (x.pr->>'available')::boolean then round((x.pr->>'kg_per_box')::numeric * x.planned_quantity * (1 + (x.pr->>'wastage_pct')::numeric / 100), 2) end,
         case when (x.pr->>'available')::boolean then
           (select jsonb_agg(jsonb_build_object('position', (ly->>'position')::int, 'name', ly->>'name', 'gsm', (ly->>'gsm')::numeric,
                                                'kg', round((ly->>'kg_per_box')::numeric * x.out_q, 2)))
              from jsonb_array_elements(x.pr->'layers') ly) end,
         x.act_layers,
         case when not coalesce((x.pr->>'available')::boolean, false) then 'no_theoretical'
              when x.out_q <= 0 then 'no_output'
              when x.act <= 0 then 'no_actual'
              else 'compared' end,
         case when not coalesce((x.pr->>'available')::boolean, false) then 'Theoretical not available: ' || (x.pr->>'reason')
              when x.out_q <= 0 then 'No corrugation output recorded in the period'
              when x.act <= 0 then 'Actual not available: no kraft paper consumption recorded for this job in the period'
              else 'Actual = kraft consumed + wasted against the job; theoretical = formula kg/box × corrugation gross output' end
    from x join public.customers c on c.id = x.customer_id left join public.products p on p.id = x.product_id
   order by x.job_number;
end;
$$;

-- -----------------------------------------------------------------------------
-- Views
-- -----------------------------------------------------------------------------
create view public.v_materials as
select m.*, u.code as unit_code,
       coalesce(s.store, 0) as store_stock, coalesce(s.floor, 0) as floor_stock, coalesce(s.store, 0) + coalesce(s.floor, 0) as total_stock,
       coalesce(s.lots, 0) as open_lots,
       (m.reorder_level is not null and coalesce(s.store, 0) < m.reorder_level) as below_reorder
  from public.materials m
  left join public.units u on u.id = m.unit_id
  left join lateral (
    select sum(t.quantity) filter (where t.bucket = 'store') as store, sum(t.quantity) filter (where t.bucket = 'floor') as floor,
           count(distinct t.lot_id) as lots
      from public.material_transactions t where t.material_id = m.id
     having sum(t.quantity) <> 0) s on true
 where app_private.can_view_materials() and public.can_access_plant(m.plant_id);

create view public.v_material_lots as
select l.id, l.plant_id, l.material_id, l.lot_number, l.supplier_name, l.invoice_number, l.received_date, l.received_quantity,
       case when app_private.can_see_rates() then l.rate end as rate,
       coalesce(l.gsm, m.gsm) as gsm, coalesce(l.bf, m.bf) as bf, coalesce(l.reel_size_mm, m.reel_size_mm) as reel_size_mm,
       coalesce(l.paper_grade, m.paper_grade) as paper_grade, l.remarks, l.created_at, l.created_by_name,
       m.material_code, m.material_name, m.category, u.code as unit_code,
       coalesce(sum(t.quantity) filter (where t.bucket = 'store'), 0) as store_balance,
       coalesce(sum(t.quantity) filter (where t.bucket = 'floor'), 0) as floor_balance,
       coalesce(sum(t.quantity) filter (where t.txn_type = 'issue' and t.bucket = 'floor'), 0) as issued,
       coalesce(sum(t.quantity) filter (where t.txn_type = 'return' and t.bucket = 'store'), 0) as returned,
       coalesce(-sum(t.quantity) filter (where t.txn_type = 'consumption'), 0) as consumed,
       coalesce(-sum(t.quantity) filter (where t.txn_type = 'wastage'), 0) as wastage,
       coalesce(sum(t.quantity) filter (where t.txn_type = 'adjustment'), 0) as adjusted
  from public.material_lots l
  join public.materials m on m.id = l.material_id
  left join public.units u on u.id = m.unit_id
  left join public.material_transactions t on t.lot_id = l.id
 where app_private.can_view_materials() and public.can_access_plant(l.plant_id)
 group by l.id, m.id, u.code;

create view public.v_material_ledger as
select t.id, t.transaction_number, t.plant_id, t.material_id, t.lot_id, t.txn_type, t.bucket, t.quantity, t.production_job_id, t.machine_id,
       t.layer_position, t.txn_date, t.reason, t.created_at, t.created_by_name,
       l.lot_number, m.material_code, m.material_name, m.category, u.code as unit_code, j.job_number, c.customer_name, mc.machine_code,
       case when app_private.can_see_rates() then l.rate end as rate
  from public.material_transactions t
  join public.material_lots l on l.id = t.lot_id
  join public.materials m on m.id = t.material_id
  left join public.units u on u.id = m.unit_id
  left join public.production_jobs j on j.id = t.production_job_id
  left join public.customers c on c.id = j.customer_id
  left join public.machines mc on mc.id = t.machine_id
 where app_private.can_view_materials() and public.can_access_plant(t.plant_id);

create view public.v_cost_rates as
select r.*, h.code as head_code, h.name as head_name, h.cost_group, h.method, pr.process_name, m.machine_code,
       (r.effective_from <= app_private.ist_today() and (r.effective_to is null or r.effective_to >= app_private.ist_today())) as is_current
  from public.cost_rate_masters r
  join public.cost_heads h on h.id = r.cost_head_id
  left join public.processes pr on pr.id = r.process_id
  left join public.machines m on m.id = r.machine_id
 where public.has_permission('costing.view') and public.can_access_plant(r.plant_id);

create view public.v_expense_entries as
select e.*, h.code as head_code, h.name as head_name, h.cost_group, m.machine_code, pr.process_name, j.job_number, d.full_name as decided_by_name
  from public.expense_entries e
  join public.cost_heads h on h.id = e.cost_head_id
  left join public.machines m on m.id = e.machine_id
  left join public.processes pr on pr.id = e.process_id
  left join public.production_jobs j on j.id = e.production_job_id
  left join public.profiles d on d.id = e.decided_by
 where public.has_permission('costing.view') and public.can_access_plant(e.plant_id);

-- Estimated vs actual per job (current versions). Variances on the actual quantity (flexed estimate).
create view public.v_job_costing as
select j.id as production_job_id, j.job_number, j.status as job_status, j.plant_id, j.planned_quantity, j.customer_id, c.customer_name,
       j.product_id, coalesce(p.product_code, 'CUSTOM SHEET') as product_code, coalesce(p.product_name, j.specification->>'description') as product_name,
       j.actual_completion_at,
       es.id as estimate_version_id, es.version_no as estimate_version, es.total_cost as estimated_total, es.cost_per_box as estimated_per_box,
       es.material_cost as est_material, es.conversion_cost as est_conversion, es.overhead_cost as est_overhead, es.other_cost as est_other,
       es.quantity_basis as estimate_quantity, es.is_complete as estimate_complete, es.calculated_at as estimated_at,
       ac.id as actual_version_id, ac.version_no as actual_version, ac.total_cost as actual_total, ac.cost_per_box as actual_per_box,
       ac.material_cost as act_material, ac.conversion_cost as act_conversion, ac.overhead_cost as act_overhead, ac.other_cost as act_other,
       ac.adjustment_cost as act_adjustment, ac.quantity_basis as actual_quantity, ac.is_complete as actual_complete, ac.status as actual_status,
       jsonb_array_length(coalesce(ac.missing_inputs, '[]'::jsonb)) as actual_missing_count, ac.calculated_at as actual_at,
       case when es.cost_per_box > 0 and ac.cost_per_box is not null then round((ac.cost_per_box - es.cost_per_box) * ac.quantity_basis, 2) end as cost_variance,
       case when es.cost_per_box > 0 and ac.cost_per_box is not null then round((ac.cost_per_box - es.cost_per_box) / es.cost_per_box * 100, 2) end as cost_variance_pct,
       case when es.quantity_basis > 0 and ac.quantity_basis > 0 then round((ac.material_cost / ac.quantity_basis - es.material_cost / es.quantity_basis) * ac.quantity_basis, 2) end as material_variance,
       case when es.quantity_basis > 0 and ac.quantity_basis > 0 then round((ac.conversion_cost / ac.quantity_basis - es.conversion_cost / es.quantity_basis) * ac.quantity_basis, 2) end as conversion_variance,
       case when es.quantity_basis > 0 and ac.quantity_basis > 0 then round((ac.overhead_cost / ac.quantity_basis - es.overhead_cost / es.quantity_basis) * ac.quantity_basis, 2) end as overhead_variance,
       (select count(*) from public.costing_adjustments a where a.production_job_id = j.id and a.status = 'pending') as pending_adjustments
  from public.production_jobs j
  join public.customers c on c.id = j.customer_id
  left join public.products p on p.id = j.product_id
  left join public.job_costing_versions es on es.production_job_id = j.id and es.cost_type = 'estimated' and es.is_current
  left join public.job_costing_versions ac on ac.production_job_id = j.id and ac.cost_type = 'actual' and ac.is_current
 where j.status not in ('draft', 'cancelled') and public.has_permission('costing.view') and public.can_access_plant(j.plant_id);

-- =============================================================================
-- RLS, grants, audit
-- =============================================================================
do $$
declare t text;
begin
  foreach t in array array['materials', 'material_lots', 'material_transactions', 'costing_formulas', 'cost_heads', 'cost_rate_masters',
                           'expense_entries', 'job_costing_versions', 'job_costing_details', 'costing_adjustments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create policy materials_select on public.materials for select to authenticated using ((select app_private.can_view_materials()) and public.can_access_plant(plant_id));
-- lots carry the purchase rate: readable through v_material_lots (rate shown only to costing / materials managers)
create policy material_lots_select on public.material_lots for select to authenticated
  using ((select app_private.can_see_rates()) and public.can_access_plant(plant_id));
create policy material_transactions_select on public.material_transactions for select to authenticated
  using ((select app_private.can_view_materials()) and public.can_access_plant(plant_id));
create policy costing_formulas_select on public.costing_formulas for select to authenticated
  using ((select public.has_permission('costing.view') or public.has_permission('analytics.materials') or public.has_permission('analytics.production')));
create policy cost_heads_select on public.cost_heads for select to authenticated using ((select public.has_permission('costing.view')));
do $$
declare t text;
begin
  foreach t in array array['cost_rate_masters', 'expense_entries', 'job_costing_versions', 'costing_adjustments'] loop
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using ((select public.has_permission(''costing.view'')) and public.can_access_plant(plant_id))', t);
  end loop;
end $$;
create policy job_costing_details_select on public.job_costing_details for select to authenticated
  using (exists (select 1 from public.job_costing_versions v where v.id = version_id));

do $$
declare v text;
begin
  foreach v in array array['v_materials', 'v_material_lots', 'v_material_ledger', 'v_cost_rates', 'v_expense_entries', 'v_job_costing'] loop
    execute format('revoke all on public.%I from anon', v);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['materials', 'material_lots', 'costing_formulas', 'cost_heads', 'cost_rate_masters', 'expense_entries',
                           'job_costing_versions', 'costing_adjustments'] loop
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$I for each row execute function app_private.log_change()', t);
  end loop;
end $$;

grant execute on function
  public.save_material(uuid, jsonb), public.receive_material(jsonb), public.move_material(text, jsonb),
  public.paper_requirement_for_job(uuid), public.calculate_job_cost(uuid, text, text), public.finalise_job_cost(uuid, text),
  public.save_cost_head(uuid, jsonb), public.save_cost_rate(jsonb), public.save_costing_formula(jsonb),
  public.record_expense(jsonb), public.decide_expense(uuid, text, text),
  public.request_cost_adjustment(uuid, uuid, numeric, text), public.decide_cost_adjustment(uuid, boolean, text),
  public.analytics_material_usage(date, date, jsonb), public.analytics_paper_consumption(date, date, jsonb)
to authenticated;
revoke execute on function
  public.save_material(uuid, jsonb), public.receive_material(jsonb), public.move_material(text, jsonb),
  public.paper_requirement_for_job(uuid), public.calculate_job_cost(uuid, text, text), public.finalise_job_cost(uuid, text),
  public.save_cost_head(uuid, jsonb), public.save_cost_rate(jsonb), public.save_costing_formula(jsonb),
  public.record_expense(jsonb), public.decide_expense(uuid, text, text),
  public.request_cost_adjustment(uuid, uuid, numeric, text), public.decide_cost_adjustment(uuid, boolean, text),
  public.analytics_material_usage(date, date, jsonb), public.analytics_paper_consumption(date, date, jsonb)
from anon, public;
