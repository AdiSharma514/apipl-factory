-- =============================================================================
-- APIPL — reel numbers (AP-#####), paper type (SK / VK), opening stock import.
--
--  * Paper reels are numbered like the factory's existing labels: AP-33521 …
--    The next number continues after the highest AP number already in the
--    system. The store may type the number from the label instead (on the GRN
--    or opening stock); typed numbers must be unique and push the counter on.
--  * Kraft paper has a type: SK (semi kraft) or VK (virgin kraft), kept on the
--    material and on every reel.
--  * import_opening_reels() loads the current reel stock (balance weights)
--    from the Excel stock register in one transaction.
-- =============================================================================

insert into public.application_settings (plant_id, key, value, description) values
  (null, 'inventory.reel_number_prefix', '"AP-"', 'Prefix of paper reel numbers (as on the reel labels)'),
  (null, 'inventory.reel_number_digits', '5', 'Digits in a paper reel number (AP-33521 = 5)')
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Paper type
-- -----------------------------------------------------------------------------
alter table public.materials add column if not exists paper_kind text check (paper_kind is null or paper_kind in ('SK', 'VK'));
alter table public.material_lots add column if not exists paper_kind text check (paper_kind is null or paper_kind in ('SK', 'VK'));
-- weight of the reel when it was bought, for reels brought in as opening stock part-used (full vs part reel)
alter table public.material_lots add column if not exists original_weight numeric(14,3) check (original_weight is null or original_weight > 0);
-- existing paper materials named "… SK" / "… VK" get their type (reels show the material's type until set)
update public.materials m set paper_kind = case when m.material_name ~* '\m(SK|semi[ -]?kraft)\M' then 'SK' else 'VK' end
 where m.paper_kind is null and m.category = 'kraft_paper' and m.material_name ~* '\m(SK|VK|semi[ -]?kraft|virgin[ -]?kraft)\M';

create or replace function app_private.lot_defaults()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.paper_kind is null then
    select m.paper_kind into new.paper_kind from public.materials m where m.id = new.material_id;
  end if;
  return new;
end;
$$;
create trigger material_lots_defaults before insert on public.material_lots for each row execute function app_private.lot_defaults();

-- -----------------------------------------------------------------------------
-- Reel numbers
-- -----------------------------------------------------------------------------
create or replace function app_private.reel_prefix()
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select value #>> '{}' from public.application_settings where key = 'inventory.reel_number_prefix' and plant_id is null limit 1), 'AP-');
$$;

-- "33521", "ap 33521", "AP33521" → "AP-33521"; anything else is kept (upper-case)
create or replace function app_private.normalize_reel_number(p text)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when nullif(trim(p), '') is null then null
    when upper(regexp_replace(trim(p), '\s', '', 'g')) ~ ('^(' || upper(regexp_replace(app_private.reel_prefix(), '[^A-Za-z]', '', 'g')) || ')?-?[0-9]+$')
      then app_private.reel_prefix() || regexp_replace(trim(p), '\D', '', 'g')
    else upper(trim(p)) end;
$$;

create or replace function app_private.reel_number_value(p text)
returns bigint language sql stable security definer set search_path = '' as $$
  select case when p ~ ('^' || regexp_replace(app_private.reel_prefix(), '([-.])', '\\\1', 'g') || '[0-9]+$')
              then substring(p from length(app_private.reel_prefix()) + 1)::bigint end;
$$;

-- in stock records, or on another GRN that is not cancelled
create or replace function app_private.reel_number_taken(p_plant uuid, p_number text, p_grn uuid default null)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select 'in stock' from public.material_lots l where l.plant_id = p_plant and upper(l.lot_number) = upper(p_number) limit 1),
    (select 'on ' || g.grn_number from public.grn_reels r join public.goods_receipts g on g.id = r.grn_id
      where g.plant_id = p_plant and upper(r.reel_code) = upper(p_number) and g.status <> 'cancelled' and g.id is distinct from p_grn limit 1));
$$;

create or replace function app_private.bump_reel_counter(p_number text)
returns void language plpgsql security definer set search_path = '' as $$
declare v bigint := app_private.reel_number_value(p_number);
begin
  if v is null then return; end if;
  insert into public.document_counters (prefix, fiscal_year, last_value) values ('REEL', 'MASTER', v)
  on conflict (prefix, fiscal_year) do update set last_value = greatest(public.document_counters.last_value, excluded.last_value);
end;
$$;

create or replace function app_private.next_reel_number(p_plant uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare val bigint; v text;
  digits integer := coalesce((select (value #>> '{}')::integer from public.application_settings where key = 'inventory.reel_number_digits' and plant_id is null limit 1), 5);
begin
  loop
    insert into public.document_counters as c (prefix, fiscal_year, last_value) values ('REEL', 'MASTER', 1)
    on conflict (prefix, fiscal_year) do update set last_value = c.last_value + 1
    returning last_value into val;
    v := app_private.reel_prefix() || lpad(val::text, digits, '0');
    exit when app_private.reel_number_taken(p_plant, v) is null;
  end loop;
  return v;
end;
$$;

-- start after the highest AP number already used
insert into public.document_counters (prefix, fiscal_year, last_value)
select 'REEL', 'MASTER', coalesce(max(v), 0) from (
  select app_private.reel_number_value(upper(lot_number)) v from public.material_lots
  union all select app_private.reel_number_value(upper(reel_code)) from public.grn_reels) x
on conflict (prefix, fiscal_year) do update set last_value = greatest(public.document_counters.last_value, excluded.last_value);

-- a number typed on a draft GRN may later be used elsewhere if that GRN is cancelled
drop index if exists public.grn_reels_code_key;
create index if not exists grn_reels_code_idx on public.grn_reels (upper(reel_code)) where reel_code is not null;

-- opening stock: typed or next AP number
do $$
declare src text; n0 text;
begin
  select pg_get_functiondef('public.receive_material(jsonb)'::regprocedure) into src; n0 := src;
  src := replace(src, 'v_lot text := upper(trim(coalesce(p->>''lot_number'', '''')));', 'v_lot text := coalesce(app_private.normalize_reel_number(p->>''lot_number''), '''');');
  src := replace(src, 'v_lot := case when m.category = ''kraft_paper'' then app_private.next_document_number(''RL'') else app_private.next_document_number(''LOT'') end;',
                      'v_lot := case when m.category = ''kraft_paper'' then app_private.next_reel_number(m.plant_id) else app_private.next_document_number(''LOT'') end;');
  src := replace(src, '  perform app_private.mt_post(app_private.next_document_number(''MAT''), lot,', '  perform app_private.bump_reel_counter(lot.lot_number);
  perform app_private.mt_post(app_private.next_document_number(''MAT''), lot,');
  if src = n0 or src not like '%next_reel_number%' or src not like '%normalize_reel_number%' or src not like '%bump_reel_counter%' then raise exception 'receive_material not updated'; end if;
  execute src;

  -- GRN: the reel number from the label may be typed per reel
  select pg_get_functiondef('public.save_grn(uuid,jsonb,jsonb)'::regprocedure) into src; n0 := src;
  src := replace(src, 'insert into public.grn_reels (grn_id, grn_item_id, reel_no, supplier_reel_number,', 'insert into public.grn_reels (grn_id, grn_item_id, reel_no, reel_code, supplier_reel_number,');
  src := replace(src, 'select v_id, item, e.n::int, nullif(trim(r->>''supplier_reel_number''), ''''),', 'select v_id, item, e.n::int, app_private.normalize_reel_number(r->>''reel_number''), nullif(trim(r->>''supplier_reel_number''), ''''),');
  src := replace(src, E'  return v_id;\nexception', E'  select reel_code into dup from public.grn_reels where grn_id = v_id and reel_code is not null group by reel_code having count(*) > 1 limit 1;
  if dup is not null then raise exception ''Reel number % is entered twice on this GRN.'', dup; end if;
  select r.reel_code || '' is already '' || app_private.reel_number_taken(po.plant_id, r.reel_code, v_id) into dup
    from public.grn_reels r where r.grn_id = v_id and r.reel_code is not null and app_private.reel_number_taken(po.plant_id, r.reel_code, v_id) is not null limit 1;
  if dup is not null then raise exception ''Reel number %. Check the label, or leave it blank to get the next number.'', dup; end if;
  return v_id;\nexception');
  if src = n0 or src not like '%normalize_reel_number(r->>''reel_number'')%' or src not like '%is entered twice on this GRN%' then raise exception 'save_grn not updated'; end if;
  execute src;

  select pg_get_functiondef('public.receive_grn(uuid)'::regprocedure) into src; n0 := src;
  src := replace(src, 'update public.grn_reels set reel_code = app_private.next_document_number(''RL'') where id = r.id;',
                      'update public.grn_reels set reel_code = app_private.next_reel_number(g.plant_id) where id = r.id;');
  src := replace(src, '  for r in select x.id from public.grn_reels x', '  for r in select x.reel_code from public.grn_reels x where x.grn_id = g.id and x.reel_code is not null loop
    if app_private.reel_number_taken(g.plant_id, r.reel_code, g.id) is not null then
      raise exception ''Reel number % is already %.'', r.reel_code, app_private.reel_number_taken(g.plant_id, r.reel_code, g.id);
    end if;
    perform app_private.bump_reel_counter(r.reel_code);
  end loop;
  for r in select x.id from public.grn_reels x');
  if src = n0 or src not like '%next_reel_number(g.plant_id)%' or src not like '%bump_reel_counter%' then raise exception 'receive_grn not updated'; end if;
  execute src;

  -- issue workbench: reel type and location name in the matching list
  select pg_get_functiondef('public.job_material_requirement(uuid)'::regprocedure) into src; n0 := src;
  src := replace(src, '''location'', loc.location_code,', '''location'', loc.location_name, ''kind'', l.paper_kind,');
  if src = n0 then raise exception 'job_material_requirement not updated'; end if;
  execute src;
end $$;

-- save_grn uses a text variable "dup" already; make sure it exists
do $$
begin
  if (select prosrc from pg_proc where oid = 'public.save_grn(uuid,jsonb,jsonb)'::regprocedure) !~ 'dup text' then
    raise exception 'save_grn has no dup variable';
  end if;
end $$;

-- materials: paper type
do $$
declare src text; n0 text;
begin
  select pg_get_functiondef('public.save_material(uuid,jsonb)'::regprocedure) into src; n0 := src;
  src := replace(src, 'reorder_level, description, attributes, is_active)', 'reorder_level, description, attributes, is_active, paper_kind)');
  src := replace(src, E'            coalesce((p->>''is_active'')::boolean, true))\n    returning id into v_id;',
                      E'            coalesce((p->>''is_active'')::boolean, true), case when c.is_paper then nullif(upper(trim(p->>''paper_kind'')), '''') end)\n    returning id into v_id;');
  src := replace(src, 'attributes = case when jsonb_typeof(p->''attributes'') = ''object'' then p->''attributes'' else attributes end',
                      'attributes = case when jsonb_typeof(p->''attributes'') = ''object'' then p->''attributes'' else attributes end,
           paper_kind = case when p ? ''paper_kind'' then nullif(upper(trim(p->>''paper_kind'')), '''') else paper_kind end');
  if src = n0 or (length(src) - length(replace(src, 'paper_kind', ''))) / length('paper_kind') < 4 then raise exception 'save_material not updated'; end if;
  execute src;
end $$;

-- -----------------------------------------------------------------------------
-- Owner correction of a reel number (typo on the label entry)
-- -----------------------------------------------------------------------------
create or replace function app_private.material_lot_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare keep text[] := array['quality_status', 'hold_reason', 'storage_location_id'];
begin
  if coalesce(current_setting('app.reference_correction', true), '') = 'on' then keep := array_append(keep, 'lot_number'); end if;
  if tg_op = 'DELETE' or (not app_private.in_command() and coalesce(current_setting('app.reference_correction', true), '') <> 'on')
     or (to_jsonb(new) - keep) is distinct from (to_jsonb(old) - keep) then
    raise exception 'Reels and lots are permanent records. Use the inventory commands.' using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function public.correct_reel_number(p_lot_id uuid, p_new_number text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  l public.material_lots%rowtype;
  v text := app_private.normalize_reel_number(p_new_number);
begin
  if public.current_role_code() is distinct from 'super_admin' then raise exception 'Only the owner can correct a reel number.' using errcode = '42501'; end if;
  perform app_private.require_reason(p_reason, 'correct a reel number');
  select * into l from public.material_lots where id = p_lot_id for update;
  if not found then raise exception 'Reel not found.'; end if;
  if v is null then raise exception 'Enter the correct reel number.'; end if;
  if upper(l.lot_number) = v then return; end if;
  if app_private.reel_number_taken(l.plant_id, v, l.grn_id) is not null then raise exception 'Reel number % is already %.', v, app_private.reel_number_taken(l.plant_id, v, l.grn_id); end if;
  perform set_config('app.reference_correction', 'on', true);
  update public.material_lots set lot_number = v where id = l.id;
  update public.grn_reels set reel_code = v where id = l.grn_reel_id;
  perform set_config('app.reference_correction', 'off', true);
  perform app_private.bump_reel_counter(v);
  insert into public.reference_corrections (table_name, record_id, column_name, old_value, new_value, reason, corrected_by, corrected_by_name)
  values ('material_lots', l.id, 'lot_number', l.lot_number, v, trim(p_reason), auth.uid(), app_private.current_username());
end;
$$;


create or replace function app_private.mill_key(p text)
returns text language sql immutable set search_path = '' as $$
  select regexp_replace(
           regexp_replace(lower(coalesce(p, '')), '\m(paper|papers|mill|mills|pvt|private|ltd|limited|llp|industries|industry|inds|co|company|and|the|kraft|board|boards)\M', ' ', 'g'),
           '[^a-z0-9]', '', 'g')
$$;

-- -----------------------------------------------------------------------------
-- Import the current reel stock from the Excel register
-- p = {location_id, rates: {"SK|16": 38.5, …}, rows: [{reel_number, paper_kind, gsm, bf, width_in, received_date,
--      mill, purchased_kg, balance_kg, remarks, sheet}]}
-- Only reels with a balance are taken into stock. Numbers already in the system are skipped.
-- -----------------------------------------------------------------------------
create or replace function public.import_opening_reels(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  plant uuid := app_private.my_plant();
  kraft public.material_categories%rowtype;
  kg uuid := (select id from public.units where code = 'KG');
  r jsonb;
  num text; label text; v_kind text; v_gsm numeric; v_bf numeric; width numeric; bal numeric; rate numeric; mill text;
  mat uuid; sup uuid; lot public.material_lots%rowtype;
  imported integer := 0; kg_total numeric := 0; mats_new integer := 0; sups_new integer := 0;
  skipped jsonb := '[]'::jsonb; renumbered jsonb := '[]'::jsonb;
  fmt text;
begin
  perform app_private.require_permission('materials.manage');
  if jsonb_typeof(p->'rows') <> 'array' or jsonb_array_length(p->'rows') = 0 then raise exception 'Nothing to import.'; end if;
  if jsonb_array_length(p->'rows') > 20000 then raise exception 'Import at most 20,000 reels at a time.'; end if;
  select * into kraft from public.material_categories where code = 'kraft_paper';
  for r in select * from jsonb_array_elements(p->'rows') loop
    num := app_private.normalize_reel_number(r->>'reel_number');
    v_kind := nullif(upper(trim(r->>'paper_kind')), '');
    v_gsm := nullif(r->>'gsm', '')::numeric; v_bf := nullif(r->>'bf', '')::numeric;
    width := round(nullif(r->>'width_in', '')::numeric * 25.4, 2);
    bal := nullif(r->>'balance_kg', '')::numeric;
    mill := nullif(trim(r->>'mill'), '');
    if num is null then skipped := skipped || jsonb_build_object('reel', r->>'reel_number', 'sheet', r->>'sheet', 'reason', 'no reel number'); continue; end if;
    -- the store decided in the preview that this reel's label number clashes and the reel gets the next free number
    label := null;
    if coalesce((r->>'assign_new_number')::boolean, false) then label := num; num := app_private.next_reel_number(plant); end if;
    if coalesce(bal, 0) <= 0 then skipped := skipped || jsonb_build_object('reel', num, 'sheet', r->>'sheet', 'reason', 'no balance'); continue; end if;
    if v_gsm is null or v_gsm <= 0 then skipped := skipped || jsonb_build_object('reel', num, 'sheet', r->>'sheet', 'reason', 'GSM missing'); continue; end if;
    if v_kind is not null and v_kind not in ('SK', 'VK') then v_kind := null; end if;
    if app_private.reel_number_taken(plant, num) is not null then
      skipped := skipped || jsonb_build_object('reel', num, 'sheet', r->>'sheet', 'reason', 'already in the system'); continue;
    end if;
    -- material by GSM, BF and type
    select m.id into mat from public.materials m
     where m.plant_id = plant and m.category = 'kraft_paper' and m.gsm = v_gsm and m.bf is not distinct from v_bf and m.paper_kind is not distinct from v_kind
     order by m.is_active desc, m.created_at limit 1;
    if mat is null then
      fmt := 'Kraft ' || trim_scale(v_gsm)::text || ' GSM' || coalesce(' ' || trim_scale(v_bf)::text || ' BF', '') || coalesce(' ' || v_kind, '');
      insert into public.materials (plant_id, material_name, category, category_id, unit_id, gsm, bf, paper_kind, description)
      values (plant, fmt || case when exists (select 1 from public.materials x where x.plant_id = plant and lower(x.material_name) = lower(fmt)) then ' (2)' else '' end,
              'kraft_paper', kraft.id, coalesce(kraft.default_unit_id, kg), v_gsm, v_bf, v_kind, 'Created by the reel stock import')
      returning id into mat;
      mats_new := mats_new + 1;
    end if;
    -- supplier by mill name
    sup := null;
    if nullif(r->>'supplier_id', '') is not null then
      -- the store chose the supplier for this mill name in the preview
      select s.id into sup from public.suppliers s where s.id = (r->>'supplier_id')::uuid and s.plant_id = plant;
      if sup is null then raise exception 'Supplier chosen for mill "%" was not found.', mill; end if;
    elsif mill is not null and coalesce((p->>'exact_mills')::boolean, false) then
      -- names were already grouped and confirmed in the preview: only an exact name (ignoring spaces / punctuation / case) matches
      select s.id into sup from public.suppliers s where s.plant_id = plant and lower(regexp_replace(s.supplier_name, '[^a-zA-Z0-9]', '', 'g')) = lower(regexp_replace(mill, '[^a-zA-Z0-9]', '', 'g')) limit 1;
      if sup is null then
        insert into public.suppliers (plant_id, supplier_name, supplier_category, remarks) values (plant, mill, 'Kraft paper', 'Created by the reel stock import') returning id into sup;
        sups_new := sups_new + 1;
      end if;
    elsif mill is not null then
      select s.id into sup from public.suppliers s where s.plant_id = plant and lower(regexp_replace(s.supplier_name, '[^a-zA-Z0-9]', '', 'g')) = lower(regexp_replace(mill, '[^a-zA-Z0-9]', '', 'g')) limit 1;
      if sup is null and app_private.mill_key(mill) <> '' then
        -- "JAY SOMNATH" matches "Jay Somnath Paper Mills Pvt Ltd" when exactly one supplier fits
        select min(s.id::text)::uuid into sup from public.suppliers s
         where s.plant_id = plant and app_private.mill_key(s.supplier_name) = app_private.mill_key(mill)
        having count(*) = 1;
      end if;
      if sup is null then
        insert into public.suppliers (plant_id, supplier_name, supplier_category, remarks) values (plant, mill, 'Kraft paper', 'Created by the reel stock import') returning id into sup;
        sups_new := sups_new + 1;
      end if;
    end if;
    rate := coalesce(nullif(p->'rates'->>(coalesce(v_kind, '') || '|' || coalesce(trim_scale(v_bf)::text, '')), '')::numeric, 0);
    insert into public.material_lots (plant_id, material_id, lot_number, supplier_name, supplier_id, received_date, received_quantity, rate, gsm, bf, reel_size_mm,
        paper_kind, storage_location_id, remarks, original_weight, created_by, created_by_name)
    values (plant, mat, num, mill, sup, coalesce(nullif(r->>'received_date', '')::date, app_private.ist_today()), bal, rate, v_gsm, v_bf, width, v_kind,
        nullif(p->>'location_id', '')::uuid,
        -- the remark exactly as written in the Excel register
        case when trim(coalesce(r->>'remarks', '')) <> '' then r->>'remarks' end,
        case when nullif(r->>'purchased_kg', '')::numeric > 0 then greatest(nullif(r->>'purchased_kg', '')::numeric, bal) end,
        auth.uid(), app_private.current_username())
    returning * into lot;
    perform app_private.mt_post(app_private.next_document_number('MAT'), lot, 'receipt', 'store', bal, jsonb_build_object('reason', concat_ws(' · ', 'Opening stock (Excel import)', nullif(r->>'sheet', ''),
        case when nullif(r->>'purchased_kg', '')::numeric > bal then 'purchased ' || trim_scale(nullif(r->>'purchased_kg', '')::numeric)::text || ' kg' end,
        case when label is not null then 'label ' || label || ' was already used — new number ' || num end)));
    if label is not null then renumbered := renumbered || jsonb_build_object('label', label, 'reel', num, 'sheet', r->>'sheet'); end if;
    perform app_private.bump_reel_counter(num);
    imported := imported + 1; kg_total := kg_total + bal;
  end loop;
  return jsonb_build_object('imported', imported, 'kg', kg_total, 'materials_created', mats_new, 'suppliers_created', sups_new,
                            'skipped', skipped, 'renumbered', renumbered, 'next_number', app_private.reel_prefix() || lpad(((select last_value from public.document_counters where prefix = 'REEL' and fiscal_year = 'MASTER') + 1)::text, 5, '0'));
end;
$$;

create or replace function public.next_reel_number_preview()
returns text language sql stable security definer set search_path = '' as $$
  select app_private.reel_prefix() || lpad((coalesce((select last_value from public.document_counters where prefix = 'REEL' and fiscal_year = 'MASTER'), 0) + 1)::text,
    coalesce((select (value #>> '{}')::integer from public.application_settings where key = 'inventory.reel_number_digits' and plant_id is null limit 1), 5), '0')
  where public.current_role_code() is not null;
$$;

-- -----------------------------------------------------------------------------
-- Views with paper type
-- -----------------------------------------------------------------------------
create or replace view public.v_material_lots as
select l.id, l.plant_id, l.material_id, l.lot_number, l.supplier_reel_number, l.supplier_id, coalesce(s.supplier_name, l.supplier_name) as supplier_name,
       l.invoice_number, l.received_date, l.received_quantity, l.gross_weight, l.core_weight,
       case when app_private.can_see_rates() then l.rate end as rate,
       coalesce(l.gsm, m.gsm) as gsm, coalesce(l.bf, m.bf) as bf, coalesce(l.reel_size_mm, m.reel_size_mm) as reel_size_mm,
       coalesce(l.paper_grade, m.paper_grade) as paper_grade, l.paper_layer, l.batch_number, l.storage_location_id, loc.location_code, loc.location_name,
       l.quality_status, l.hold_reason, l.grn_id, g.grn_number, l.remarks, l.created_at, l.created_by_name,
       m.material_code, m.material_name, m.category, m.category_id, c.name as category_name, c.is_paper, m.attributes, u.code as unit_code,
       b.store as store_balance, b.reserved as reserved_balance, b.floor as floor_balance,
       case when l.quality_status = 'accepted' then b.store else 0 end as available,
       b.store + b.reserved as stock_balance, b.store + b.reserved + b.floor as remaining,
       b.issued, b.returned, b.consumed, b.wastage, b.adjusted, b.last_movement_at,
       (app_private.ist_today() - l.received_date) as age_days,
       case when l.quality_status = 'rejected' then 'rejected'
            when l.quality_status = 'on_hold' then 'on_hold'
            when b.store + b.reserved + b.floor <= 0 then 'consumed'
            when b.reserved > 0 then 'reserved'
            when b.store <= 0 and b.floor > 0 then 'issued'
            when b.consumed + b.wastage > 0 or b.store + b.reserved + b.floor < l.received_quantity then 'partially_consumed'
            else 'available' end as status,
       case when app_private.can_see_rates() then round((b.store + b.reserved) * l.rate, 2) end as stock_value,
       l.paper_kind, coalesce(l.paper_kind, m.paper_kind) as paper_type, coalesce(l.original_weight, l.received_quantity) as original_weight
  from public.material_lots l
  join public.materials m on m.id = l.material_id
  join public.material_categories c on c.id = m.category_id
  left join public.units u on u.id = m.unit_id
  left join public.suppliers s on s.id = l.supplier_id
  left join public.rm_storage_locations loc on loc.id = l.storage_location_id
  left join public.goods_receipts g on g.id = l.grn_id
  cross join lateral (
    select coalesce(sum(t.quantity) filter (where t.bucket = 'store'), 0) as store,
           coalesce(sum(t.quantity) filter (where t.bucket = 'reserved'), 0) as reserved,
           coalesce(sum(t.quantity) filter (where t.bucket = 'floor'), 0) as floor,
           coalesce(sum(t.quantity) filter (where t.txn_type = 'issue' and t.bucket = 'floor'), 0) as issued,
           coalesce(sum(t.quantity) filter (where t.txn_type = 'return' and t.bucket = 'store'), 0) as returned,
           coalesce(-sum(t.quantity) filter (where t.txn_type = 'consumption'), 0) as consumed,
           coalesce(-sum(t.quantity) filter (where t.txn_type = 'wastage'), 0) as wastage,
           coalesce(sum(t.quantity) filter (where t.txn_type = 'adjustment'), 0) as adjusted,
           max(t.txn_date) as last_movement_at
      from public.material_transactions t where t.lot_id = l.id) b
 where app_private.can_view_materials() and public.can_access_plant(l.plant_id);

drop view public.v_materials;
create view public.v_materials as
select m.*, c.name as category_name, c.code as category_code, c.is_paper, c.attribute_keys, u.code as unit_code,
       coalesce(s.store, 0) as store_stock, coalesce(s.reserved, 0) as reserved_stock, coalesce(s.floor, 0) as floor_stock,
       coalesce(s.store, 0) + coalesce(s.reserved, 0) as stock_qty,
       coalesce(s.store, 0) + coalesce(s.reserved, 0) + coalesce(s.floor, 0) as total_stock,
       coalesce(s.available, 0) as available_stock, coalesce(s.lots, 0) as open_lots,
       (m.reorder_level is not null and coalesce(s.available, 0) < m.reorder_level) as below_reorder,
       case when app_private.can_see_rates() then coalesce(s.value, 0) end as stock_value
  from public.materials m
  join public.material_categories c on c.id = m.category_id
  left join public.units u on u.id = m.unit_id
  left join lateral (
    select sum(t.quantity) filter (where t.bucket = 'store') as store, sum(t.quantity) filter (where t.bucket = 'reserved') as reserved,
           sum(t.quantity) filter (where t.bucket = 'floor') as floor,
           sum(t.quantity) filter (where t.bucket = 'store' and l.quality_status = 'accepted') as available,
           round(sum(t.quantity * l.rate) filter (where t.bucket in ('store', 'reserved')), 2) as value,
           count(distinct t.lot_id) filter (where t.bucket in ('store', 'reserved', 'floor')) as lots
      from public.material_transactions t join public.material_lots l on l.id = t.lot_id where t.material_id = m.id) s on true
 where app_private.can_view_materials() and public.can_access_plant(m.plant_id);
revoke all on public.v_materials from anon;
revoke insert, update, delete, truncate on public.v_materials from authenticated;
grant select on public.v_materials, public.v_material_lots to authenticated;

revoke execute on function public.import_opening_reels(jsonb), public.correct_reel_number(uuid, text, text), public.next_reel_number_preview() from anon, public;
grant execute on function public.import_opening_reels(jsonb), public.correct_reel_number(uuid, text, text), public.next_reel_number_preview() to authenticated;
revoke execute on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.can_view_planning(), app_private.can_view_production(), app_private.can_view_fg(), app_private.ist_today(),
  app_private.op_tracks_input(public.job_operations), app_private.wip_balance(uuid, public.wip_bucket),
  app_private.ditem_qty(uuid, public.fg_stock_status, uuid), app_private.final_operation(uuid),
  app_private.can_view_materials(), app_private.can_see_rates(), app_private.can_view_purchase(), app_private.bucket_balance(uuid, text, uuid),
  app_private.indent_item_ordered(uuid), app_private.po_item_accepted(uuid), app_private.po_item_awaiting(uuid)
to authenticated;
