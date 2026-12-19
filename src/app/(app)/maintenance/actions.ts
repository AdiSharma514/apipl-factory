"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type ActionResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

/** Every maintenance write is a database command (permissions, workflow, stock and downtime are handled there). */
async function rpc<T = unknown>(fn: string, args: Record<string, unknown>, paths: string[] = M): Promise<ActionResult<T>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    let msg = error.message || "Something went wrong.";
    if (/permission denied/i.test(msg)) msg = "You do not have permission to perform this action.";
    if (/fetch failed|network|ECONNRESET|timeout/i.test(msg)) msg = "Could not reach the server. Nothing was saved twice — try again.";
    msg = msg.replace(/\s*\((maintenance|production|materials)\.[a-z_]+\)\.?$/, ".");
    return { ok: false, error: msg };
  }
  for (const p of paths) revalidatePath(p, "layout");
  return { ok: true, data: data as T };
}
const M = ["/maintenance", "/production", "/materials"];
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === "" || v === undefined ? null : v]));

export async function saveMachine(v: Record<string, unknown>) { const { machine_id, ...rest } = v; return rpc<string>("save_maintenance_machine", { p_id: machine_id || null, p: clean(rest) }); }
export async function savePlan(id: string | null, p: Record<string, unknown>) { return rpc<string>("save_maintenance_plan", { p_id: id, p: clean(p) }); }
export async function generatePmWorkOrders() { return rpc<number>("generate_pm_work_orders", { p_horizon: null }); }

export async function requestWork(v: Record<string, unknown>) { return rpc<string>("save_work_order", { p_id: null, p: clean(v) }); }
export async function saveWorkOrder(id: string, p: Record<string, unknown>) { return rpc<string>("save_work_order", { p_id: id, p }); }
export async function workOrderAction(v: Record<string, unknown>) {
  const { work_order_id, action, ...rest } = v;
  return rpc("work_order_action", { p_id: work_order_id, p_action: action, p: clean(rest) });
}
export async function completeWorkOrder(id: string, p: Record<string, unknown>) { return rpc("work_order_action", { p_id: id, p_action: "complete", p }); }
export async function issueSpares(v: Record<string, unknown>) {
  const { work_order_id, material_id, quantity, allow_negative } = v;
  return rpc<{ transaction_number: string; cost: number; below_minimum: string[] }>("consume_spares",
    { p_wo: work_order_id, p_items: [{ material_id, quantity }], p_allow_negative: allow_negative === "true" || allow_negative === true });
}

export async function reportBreakdown(v: Record<string, unknown>) { return rpc<string>("report_breakdown", { p: clean(v) }); }
export async function breakdownAction(v: Record<string, unknown>) {
  const { breakdown_id, action, ...rest } = v;
  return rpc("breakdown_action", { p_id: breakdown_id, p_action: action, p: clean(rest) });
}
export async function runMaintenanceAlerts() { return rpc<number>("run_maintenance_alerts", {}, []); }
