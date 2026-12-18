import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { MachineOption, OperatorOption } from "./types";
import { allRows } from "@/lib/supabase/all-rows";

export type MachineWithCapacity = MachineOption & { capacity: number | null; capacity_basis: string | null; department: string | null };

export async function loadMachines(supabase: SupabaseClient): Promise<MachineWithCapacity[]> {
  const { data } = await supabase
    .from("machines")
    .select("id, machine_code, machine_name, process_id, current_status, default_operator_id, capacity, capacity_basis, department")
    .eq("is_active", true)
    .order("machine_code");
  return (data ?? []) as MachineWithCapacity[];
}

export async function loadOperators(supabase: SupabaseClient): Promise<OperatorOption[]> {
  const { data } = await supabase.from("operators").select("id, employee_id, employee_name, assigned_machine_id").eq("is_active", true).order("employee_name");
  return (data ?? []) as OperatorOption[];
}

/** Operations that can still be put on a machine (active route step, no active assignment, job not closed). */
export async function loadUnscheduledOperations(supabase: SupabaseClient) {
  const { data } = await allRows(supabase
    .from("v_job_operations")
    .select("id, production_job_id, job_number, job_status, operation_sequence, process_id, process_name, planned_quantity, is_mandatory")
    .is("assignment_id", null)
    .in("status", ["pending", "ready"])
    .in("job_status", ["draft", "ready_for_planning", "planned"])
    .order("job_number")
    .order("operation_sequence").order("id"));
  return (data ?? []).map((o) => ({
    id: o.id as string,
    production_job_id: o.production_job_id as string,
    job_number: o.job_number as string,
    label: `${o.job_number} · ${o.operation_sequence}. ${o.process_name}${o.planned_quantity ? ` · ${Number(o.planned_quantity).toLocaleString("en-IN")}` : ""}${o.is_mandatory ? "" : " (optional)"}`,
    process_id: o.process_id as string,
    quantity: o.planned_quantity as number | null,
  }));
}
