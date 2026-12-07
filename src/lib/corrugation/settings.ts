import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_CALC, type CalcSettings } from "./types";

export async function loadCalcSettings(supabase: SupabaseClient): Promise<CalcSettings> {
  const { data } = await supabase.from("application_settings").select("key, value").in("key", ["corrugation.flute_factor_1", "corrugation.flute_factor_2", "corrugation.glue_flap_mm"]).is("plant_id", null);
  const v = Object.fromEntries((data ?? []).map((r) => [r.key, Number(r.value)]));
  return {
    fluteFactor1: v["corrugation.flute_factor_1"] || DEFAULT_CALC.fluteFactor1,
    fluteFactor2: v["corrugation.flute_factor_2"] || DEFAULT_CALC.fluteFactor2,
    glueFlapMm: v["corrugation.glue_flap_mm"] || DEFAULT_CALC.glueFlapMm,
  };
}
