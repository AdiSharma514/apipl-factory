-- =============================================================================
-- APIPL — Phase 5, part 1: new enum values and types.
-- 'changeover' is added to the downtime categories. PostgreSQL cannot use a new
-- enum value in the transaction that adds it, so later parts only compare it as
-- text (category::text = 'changeover').
-- =============================================================================

alter type public.downtime_category add value if not exists 'changeover';

do $$
begin
  if to_regtype('public.material_category') is null then
    create type public.material_category as enum
      ('kraft_paper', 'printing_ink', 'stitching_wire', 'starch', 'gum', 'caustic_soda', 'borax', 'other_consumable');
  end if;
  if to_regtype('public.rejection_reason') is null then
    create type public.rejection_reason as enum
      ('printing_defect', 'dimension_mismatch', 'board_damage', 'pasting_defect', 'stitching_defect', 'die_cutting_defect', 'material_defect', 'other');
  end if;
  if to_regtype('public.cost_group') is null then
    create type public.cost_group as enum ('raw_material', 'conversion', 'overhead', 'other');
  end if;
  if to_regtype('public.alert_status') is null then
    create type public.alert_status as enum ('open', 'acknowledged', 'in_progress', 'resolved', 'dismissed');
  end if;
end $$;
