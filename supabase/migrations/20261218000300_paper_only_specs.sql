-- =============================================================================
-- GSM, BF, reel width, paper grade and paper type belong to paper only.
-- For starch, gum, wire, spares and every other item these are always empty:
-- cleared on save (materials, indent and PO lines, stock lots) and cleaned
-- from data saved earlier.
-- =============================================================================
create or replace function app_private.is_paper_material(p_material uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select m.category = 'kraft_paper' or coalesce(c.is_paper, false)
                     from public.materials m left join public.material_categories c on c.id = m.category_id where m.id = p_material), false)
$$;

create or replace function app_private.materials_paper_only()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not (new.category = 'kraft_paper' or coalesce((select c.is_paper from public.material_categories c where c.id = new.category_id), false)) then
    new.gsm := null; new.bf := null; new.paper_grade := null; new.reel_size_mm := null; new.paper_kind := null;
  end if;
  return new;
end $$;
drop trigger if exists a_materials_paper_only on public.materials;
create trigger a_materials_paper_only before insert or update on public.materials
  for each row execute function app_private.materials_paper_only();

create or replace function app_private.purchase_line_paper_only()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not app_private.is_paper_material(new.material_id) then
    new.gsm := null; new.bf := null; new.reel_width_mm := null;
  end if;
  return new;
end $$;
drop trigger if exists a_indent_items_paper_only on public.purchase_indent_items;
create trigger a_indent_items_paper_only before insert or update on public.purchase_indent_items
  for each row execute function app_private.purchase_line_paper_only();
drop trigger if exists a_po_items_paper_only on public.purchase_order_items;
create trigger a_po_items_paper_only before insert or update on public.purchase_order_items
  for each row execute function app_private.purchase_line_paper_only();

create or replace function app_private.lot_paper_only()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not app_private.is_paper_material(new.material_id) then
    new.gsm := null; new.bf := null; new.reel_size_mm := null; new.paper_grade := null; new.paper_kind := null;
  end if;
  return new;
end $$;
drop trigger if exists a_material_lots_paper_only on public.material_lots;
create trigger a_material_lots_paper_only before insert on public.material_lots
  for each row execute function app_private.lot_paper_only();

-- clean what was saved earlier
update public.materials m set gsm = null, bf = null, paper_grade = null, reel_size_mm = null, paper_kind = null
 where not app_private.is_paper_material(m.id)
   and (m.gsm is not null or m.bf is not null or m.paper_grade is not null or m.reel_size_mm is not null or m.paper_kind is not null);
update public.purchase_indent_items i set gsm = null, bf = null, reel_width_mm = null
 where not app_private.is_paper_material(i.material_id) and (i.gsm is not null or i.bf is not null or i.reel_width_mm is not null);
update public.purchase_order_items i set gsm = null, bf = null, reel_width_mm = null
 where not app_private.is_paper_material(i.material_id) and (i.gsm is not null or i.bf is not null or i.reel_width_mm is not null);
-- stock lots are locked against edits; this one-time clean-up goes around the lock
alter table public.material_lots disable trigger material_lots_guard;
update public.material_lots l set gsm = null, bf = null, reel_size_mm = null, paper_grade = null, paper_kind = null
 where not app_private.is_paper_material(l.material_id)
   and (l.gsm is not null or l.bf is not null or l.reel_size_mm is not null or l.paper_grade is not null or l.paper_kind is not null);
alter table public.material_lots enable trigger material_lots_guard;

revoke execute on function app_private.is_paper_material(uuid), app_private.materials_paper_only(), app_private.purchase_line_paper_only(), app_private.lot_paper_only() from public, anon, authenticated;
