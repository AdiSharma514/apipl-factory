import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { MachineAssignmentOption } from "@/components/production/status-dialog";
import type { MachineLive, ProductionKpis, ShiftOption } from "./types";

export async function loadMachineLive(supabase: SupabaseClient): Promise<MachineLive[]> {
  const { data } = await supabase.from("v_machine_live").select("*").order("machine_code");
  return (data ?? []) as MachineLive[];
}

/** Active (scheduled / in progress) assignments per machine, for status changes and changeovers. */
export async function loadActiveAssignments(supabase: SupabaseClient, machineId?: string): Promise<(MachineAssignmentOption & { machine_id: string })[]> {
  let q = supabase
    .from("v_job_operations")
    .select("assignment_id, machine_id, job_number, process_name, operation_sequence, status, scheduled_start_at, operator_id")
    .not("assignment_id", "is", null)
    .in("job_status", ["planned", "partially_started", "in_production"])
    .order("scheduled_start_at");
  if (machineId) q = q.eq("machine_id", machineId);
  const { data } = await q;
  return (data ?? []) as (MachineAssignmentOption & { machine_id: string })[];
}

export async function loadShifts(supabase: SupabaseClient): Promise<ShiftOption[]> {
  const { data } = await supabase.from("shifts").select("id, shift_code, shift_name, start_time, end_time").eq("is_active", true).order("start_time");
  return (data ?? []) as ShiftOption[];
}

export async function loadKpis(supabase: SupabaseClient): Promise<ProductionKpis | null> {
  const { data } = await supabase.rpc("production_kpis");
  return (data ?? null) as ProductionKpis | null;
}
