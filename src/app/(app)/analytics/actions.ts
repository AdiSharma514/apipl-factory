"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type ActionResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string; hint?: string };

/**
 * Phase 5 writes are database commands (permission checks, validation and
 * history all live in the database). These actions forward the call,
 * translate the error and refresh the screens.
 */
async function rpc<T = unknown>(fn: string, args: Record<string, unknown>, paths: string[]): Promise<ActionResult<T>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    let msg = error.message || "Something went wrong.";
    if (/permission denied/i.test(msg)) msg = "You do not have permission to perform this action.";
    if (/fetch failed|network|ECONNRESET|timeout/i.test(msg)) msg = "Could not reach the server. Nothing was saved twice — try again.";
    return { ok: false, error: msg, hint: error.hint || undefined };
  }
  for (const p of paths) revalidatePath(p, "layout");
  return { ok: true, data: data as T };
}
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === "" || v === undefined ? null : v]));

// dashboard & alerts
export async function saveDashboardPrefs(prefs: { layout: string; default_period: string; widgets: { id: string; visible: boolean }[] } | { reset: true }) {
  return rpc("save_dashboard_preferences", { p_dashboard_key: "control_tower", p: prefs }, ["/control-tower"]);
}
export async function updateAlert(id: string, action: string, notes?: string, assignedTo?: string) {
  return rpc("update_management_alert", { p_id: id, p_action: action, p_notes: notes || null, p_assigned_to: assignedTo || null }, ["/alerts", "/control-tower"]);
}
export async function checkAlertsNow() { return rpc<{ created: number; auto_resolved: number }>("raise_management_alerts", { p_force: true }, ["/alerts", "/control-tower"]); }
export async function saveAlertRule(type: string, values: Record<string, unknown>) { return rpc("save_alert_rule", { p_alert_type: type, p: values }, ["/alerts"]); }

// machine targets, ideal cycle times, breaks
export async function saveMachineTarget(v: Record<string, unknown>) { return rpc("save_machine_target", { p: clean(v) }, ["/analytics"]); }
export async function saveIdealCycle(v: Record<string, unknown>) { return rpc("save_ideal_cycle_time", { p: clean(v) }, ["/analytics"]); }
export async function savePlannedBreak(id: string | null, v: Record<string, unknown>) { return rpc("save_planned_break", { p_id: id, p: clean(v) }, ["/analytics"]); }

// materials
export async function saveMaterial(id: string | null, v: Record<string, unknown>) { return rpc("save_material", { p_id: id, p: clean(v) }, ["/materials"]); }
export async function receiveMaterial(v: Record<string, unknown>) { return rpc<string>("receive_material", { p: clean(v) }, ["/materials"]); }
export async function moveMaterial(kind: "issue" | "return" | "usage" | "adjustment", v: Record<string, unknown>) {
  return rpc<string>("move_material", { p_kind: kind, p: clean(v) }, ["/materials", "/analytics"]);
}

// costing
export async function calculateJobCost(jobId: string, type: "estimated" | "actual", reason?: string) {
  return rpc<string>("calculate_job_cost", { p_job_id: jobId, p_cost_type: type, p_reason: reason || null }, ["/costing"]);
}
export async function finaliseJobCost(versionId: string, remarks?: string) { return rpc("finalise_job_cost", { p_version_id: versionId, p_remarks: remarks || null }, ["/costing"]); }
export async function saveCostHead(id: string | null, v: Record<string, unknown>) { return rpc("save_cost_head", { p_id: id, p: v }, ["/costing"]); }
export async function saveCostRate(v: Record<string, unknown>) { return rpc("save_cost_rate", { p: clean(v) }, ["/costing"]); }
export async function saveCostingFormula(v: Record<string, unknown>) { return rpc("save_costing_formula", { p: clean(v) }, ["/costing"]); }
export async function recordExpense(v: Record<string, unknown>) { return rpc<string>("record_expense", { p: clean(v) }, ["/costing"]); }
export async function decideExpense(id: string, decision: "approve" | "reject" | "cancel", remarks?: string) {
  return rpc("decide_expense", { p_id: id, p_decision: decision, p_remarks: remarks || null }, ["/costing"]);
}
export async function requestCostAdjustment(jobId: string, headId: string, amount: number, reason: string) {
  return rpc("request_cost_adjustment", { p_job_id: jobId, p_cost_head_id: headId, p_amount: amount, p_reason: reason }, ["/costing"]);
}
export async function decideCostAdjustment(id: string, approve: boolean, remarks?: string) {
  return rpc("decide_cost_adjustment", { p_id: id, p_approve: approve, p_remarks: remarks || null }, ["/costing"]);
}

// production / dispatch additions
export async function recordRejectionReasons(entryId: string, reasons: { reason: string; quantity: number }[], remarks?: string) {
  return rpc("record_rejection_reasons", { p_entry_id: entryId, p_reasons: reasons, p_remarks: remarks || null }, ["/production", "/analytics"]);
}
export async function recordLoadedWeight(sessionId: string, kg: number, reference?: string) {
  return rpc("record_loaded_weight", { p_session_id: sessionId, p_weight_kg: kg, p_reference: reference || null }, ["/dispatch", "/analytics"]);
}
