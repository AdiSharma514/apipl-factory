-- =============================================================================
-- Stock inward: new stock entered one by one, without a purchase order.
--  * paper reels: AP number (typed or next), type / GSM / BF, width, weight,
--    mill — the paper material is found or created from GSM / BF / type
--  * any other stock: starch, borax, caustic soda, gum / glue, stitching wire,
--    bundling strap, firewood (boiler), ink, spare parts, electrical,
--    mechanical and hardware items, other consumables
-- Every entry is an ordinary receipt in the inventory ledger.
-- =============================================================================

-- units used for these items
insert into public.units (code, name, unit_type)
select v.code, v.name, v.t::public.unit_type
  from (values ('LTR', 'Litre', 'volume'), ('ROLL', 'Roll', 'count'), ('PKT', 'Packet', 'count'), ('SET', 'Set', 'count'), ('BAG', 'Bag', 'count')) v(code, name, t)
 where not exists (select 1 from public.units u where upper(u.code) = v.code);

-- categories for every kind of stock kept in the store
insert into public.material_categories (code, name, base_kind, is_paper, default_unit_id, attribute_keys, sort_order)
select v.code, v.name, 'other_consumable', false, (select id from public.units where code = v.unit), v.keys, v.sort
  from (values
    ('bundling_strap', 'Bundling strap', 'ROLL', array['size', 'colour'], 75),
    ('firewood',       'Firewood (boiler fuel)', 'KG', array[]::text[], 80),
    ('spare_parts',    'Spare parts', 'NOS', array['machine', 'part_no'], 82),
    ('electrical',     'Electrical items', 'NOS', array['specification'], 84),
    ('mechanical',     'Mechanical items', 'NOS', array['specification'], 86),
    ('hardware',       'Hardware items', 'NOS', array['size'], 88)
  ) v(code, name, unit, keys, sort)
 where not exists (select 1 from public.material_categories c where c.code = v.code);
update public.material_categories set name = 'Gum / glue' where code = 'gum' and name = 'Gum';
-- stitching wire is kept by its type as well as gauge
update public.material_categories set attribute_keys = array['wire_type', 'gauge']
 where code = 'stitching_wire' and not ('wire_type' = any(attribute_keys));

-- supplier by id, or by name (an existing supplier with the same name, else a new one)
create or replace function app_private.supplier_for(p_plant uuid, p_id uuid, p_name text, out sup uuid, out created boolean)
language plpgsql security definer set search_path = '' as $$
declare nm text := nullif(trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
begin
  created := false;
  if p_id is not null then
    select s.id into sup from public.suppliers s where s.id = p_id and s.plant_id = p_plant;
    if sup is null then raise exception 'Supplier not found.'; end if;
    return;
  end if;
  if nm is null then return; end if;
  select s.id into sup from public.suppliers s
   where s.plant_id = p_plant and lower(regexp_replace(s.supplier_name, '[^a-zA-Z0-9]', '', 'g')) = lower(regexp_replace(nm, '[^a-zA-Z0-9]', '', 'g'))
   order by s.is_active desc limit 1;
  if sup is null then
    insert into public.suppliers (plant_id, supplier_name, supplier_category, remarks) values (p_plant, nm, 'Raw material', 'Created at stock inward') returning id into sup;
    created := true;
  end if;
end $$;

-- p = {kind: 'reel' | 'item', client_request_id,
--      reel: lot_number, paper_kind, gsm, bf, width_mm, weight_kg, supplier_reel_number
--      item: material_id | new_material {material_name, category_id, unit_id, attributes}, quantity, batch_number
--      both: rate, supplier_id | supplier_name, invoice_number, received_date, storage_location_id, remarks}
create or replace function public.stock_inward(p jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  plant uuid := app_private.my_plant();
  req uuid := nullif(p->>'client_request_id', '')::uuid;
  is_reel boolean := coalesce(p->>'kind', 'item') = 'reel';
  mat uuid; mat_name text; mat_new boolean := false;
  v_kind text := nullif(upper(trim(p->>'paper_kind')), '');
  v_gsm numeric := nullif(p->>'gsm', '')::numeric;
  v_bf numeric := nullif(p->>'bf', '')::numeric;
  v_qty numeric;
  kraft public.material_categories%rowtype;
  s record;
  lot public.material_lots%rowtype;
  lot_id uuid;
begin
  perform app_private.require_permission('materials.manage');
  if plant is null then raise exception 'Your user has no plant.'; end if;
  if req is not null then
    select * into lot from public.material_lots where client_request_id = req;
    if found then return jsonb_build_object('id', lot.id, 'lot_number', lot.lot_number, 'repeated', true); end if;
  end if;

  if is_reel then
    if v_kind is null or v_kind not in ('SK', 'VK', 'LWC') then raise exception 'Choose the paper type: SK, VK or LWC.'; end if;
    if v_gsm is null or v_gsm <= 0 then raise exception 'Enter the GSM.'; end if;
    if v_kind = 'LWC' then v_bf := null;
    elsif v_bf is null or v_bf <= 0 then raise exception 'Enter the BF.'; end if;
    v_qty := nullif(p->>'weight_kg', '')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Enter the reel weight in kg.'; end if;
    if nullif(p->>'width_mm', '')::numeric is null or (p->>'width_mm')::numeric <= 0 then raise exception 'Enter the reel width.'; end if;
    -- the paper material for this GSM / BF / type
    select m.id, m.material_name into mat, mat_name from public.materials m
     where m.plant_id = plant and m.category = 'kraft_paper' and m.gsm = v_gsm and m.bf is not distinct from v_bf and m.paper_kind = v_kind
     order by m.is_active desc, m.created_at limit 1;
    if mat is null then
      select * into kraft from public.material_categories where code = 'kraft_paper';
      mat_name := 'Kraft ' || trim_scale(v_gsm)::text || ' GSM' || coalesce(' ' || trim_scale(v_bf)::text || ' BF', '') || ' ' || v_kind;
      insert into public.materials (plant_id, material_name, category, category_id, unit_id, gsm, bf, paper_kind, description)
      values (plant, mat_name, 'kraft_paper', kraft.id, coalesce(kraft.default_unit_id, (select id from public.units where code = 'KG')), v_gsm, v_bf, v_kind, 'Created at stock inward')
      returning id into mat;
      mat_new := true;
    end if;
  else
    v_qty := nullif(p->>'quantity', '')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Enter the quantity received.'; end if;
    if nullif(p->>'material_id', '') is not null then
      mat := (p->>'material_id')::uuid;
    elsif jsonb_typeof(p->'new_material') = 'object' then
      if coalesce((select c.is_paper from public.material_categories c where c.id = nullif(p->'new_material'->>'category_id', '')::uuid), false) then
        raise exception 'Paper reels are entered on the Paper reel tab.';
      end if;
      mat := public.save_material(null, p->'new_material');
      mat_new := true;
    else
      raise exception 'Choose the item, or add it as a new item.';
    end if;
    select m.material_name into mat_name from public.materials m where m.id = mat and m.plant_id = plant;
    if mat_name is null then raise exception 'Item not found.'; end if;
    if exists (select 1 from public.materials m where m.id = mat and m.category = 'kraft_paper') then raise exception 'Paper reels are entered on the Paper reel tab.'; end if;
  end if;

  s := app_private.supplier_for(plant, nullif(p->>'supplier_id', '')::uuid, p->>'supplier_name');

  lot_id := public.receive_material(jsonb_build_object(
    'material_id', mat, 'quantity', v_qty, 'rate', coalesce(nullif(p->>'rate', '')::numeric, 0),
    'lot_number', case when is_reel then p->>'lot_number' end,
    'reel_size_mm', case when is_reel then p->>'width_mm' end, 'gsm', case when is_reel then v_gsm end, 'bf', case when is_reel then v_bf end,
    'supplier_id', s.sup, 'supplier_name', coalesce((select supplier_name from public.suppliers where id = s.sup), nullif(trim(p->>'supplier_name'), '')),
    'invoice_number', p->>'invoice_number', 'received_date', p->>'received_date', 'storage_location_id', p->>'storage_location_id',
    'supplier_reel_number', case when is_reel then p->>'supplier_reel_number' end, 'batch_number', case when not is_reel then p->>'batch_number' end,
    'remarks', coalesce(nullif(trim(p->>'remarks'), ''), 'Stock inward'), 'client_request_id', req));
  select * into lot from public.material_lots where id = lot_id;
  return jsonb_build_object('id', lot.id, 'lot_number', lot.lot_number, 'material_id', mat, 'material_name', mat_name, 'material_created', mat_new, 'supplier_created', s.created);
end $$;

revoke execute on function public.stock_inward(jsonb) from anon, public;
grant execute on function public.stock_inward(jsonb) to authenticated;
revoke execute on function app_private.supplier_for(uuid, uuid, text) from public, anon, authenticated;
