import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ScheduleRow } from "./types";

/** Active + completed assignments overlapping [fromIso, toIso). */
export async function loadSchedule(supabase: SupabaseClient, fromIso: string, toIso: string): Promise<ScheduleRow[]> {
  const { data, error } = await supabase
    .from("v_schedule")
    .select("*")
    .lt("scheduled_start_at", toIso)
    .gt("scheduled_end_at", fromIso)
    .in("assignment_status", ["scheduled", "in_progress", "completed"])
    .order("scheduled_start_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as ScheduleRow[];
}
