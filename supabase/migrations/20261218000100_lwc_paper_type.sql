-- =============================================================================
-- LWC as a third paper type (besides SK = Semi Kraft and VK = Virgin Kraft).
-- LWC paper has no meaningful BF: its materials and reels are kept without BF.
-- =============================================================================
alter table public.materials drop constraint if exists materials_paper_kind_check;
alter table public.materials add constraint materials_paper_kind_check check (paper_kind is null or paper_kind in ('SK', 'VK', 'LWC'));
alter table public.material_lots drop constraint if exists material_lots_paper_kind_check;
alter table public.material_lots add constraint material_lots_paper_kind_check check (paper_kind is null or paper_kind in ('SK', 'VK', 'LWC'));

-- existing paper materials named "… LWC" get the type
update public.materials m set paper_kind = 'LWC'
 where m.paper_kind is null and m.category = 'kraft_paper' and m.material_name ~* '\mLWC\M';

-- the Excel import accepts LWC (and keeps such reels without BF)
do $$
declare src text; n0 text;
begin
  select pg_get_functiondef('public.import_opening_reels(jsonb)'::regprocedure) into src;
  n0 := src;
  src := replace(src, $r$if v_kind is not null and v_kind not in ('SK', 'VK') then v_kind := null; end if;$r$,
                      $r$if v_kind is not null and v_kind not in ('SK', 'VK', 'LWC') then v_kind := null; end if;
    if v_kind = 'LWC' then v_bf := null; end if;$r$);
  if src = n0 then raise exception 'import_opening_reels not updated'; end if;
  execute src;
end $$;
