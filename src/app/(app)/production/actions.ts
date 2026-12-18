"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { EntryResult, MachineStatusCode, ProductionResult } from "@/lib/production/types";
import { allRows } from "@/lib/supabase/all-rows";

/**
 * Production writes are database commands: the database checks permissions,
 * validates every rule, locks what it consumes and writes the history. These
 * actions forward the call, translate errors and refresh affected screens.
 * Each command takes a client_request_id so a retry after a network failure
 * can never record the same thing twice.
 */
async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<ProductionResult<T>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    let msg = error.message || "Something went wrong.";
    if (/permission denied/i.test(msg)) msg = "You do not have permission to perform this action.";
    msg = msg.replace(/\s*\((production|wip|planning)\.[a-z_]+\)\.?$/, ".");
    if (/fetch failed|network|ECONNRESET|timeout/i.test(msg)) {
      return { ok: false, error: "Could not reach the server. Nothing was saved twice — try again.", network: true };
    }
    return { ok: false, error: msg, hint: error.hint || undefined };
  }
  for (const p of ["/production", "/wip", "/dashboard", "/reports", "/planning"]) revalidatePath(p, "layout");
  return { ok: true, data: data as T };
}

const nz = (v: unknown) => (v === "" || v === undefined ? null : v);

export async function setMachineStatus(machineId: string, status: MachineStatusCode, details: {
  reason?: string; remarks?: string; assignment_id?: string | null; operator_id?: string | null;
  downtime_category?: string | null; next_assignment_id?: string | null; resolution?: string; client_request_id: string;
}) {
  const clean = Object.fromEntries(Object.entries(details).map(([k, v]) => [k, nz(v)]));
  return rpc<{ log_id: number; downtime_id: string | null; duplicate_request: boolean }>("set_machine_status", {
    p_machine_id: machineId, p_status: status, p_details: clean,
  });
}

export async function resolveDowntime(downtimeId: string, resolution: string, nextStatus: MachineStatusCode, details: { reason?: string; assignment_id?: string | null; operator_id?: string | null; client_request_id: string }) {
  const clean = Object.fromEntries(Object.entries(details).map(([k, v]) => [k, nz(v)]));
  return rpc("resolve_downtime", { p_downtime_id: downtimeId, p_resolution: resolution, p_next_status: nextStatus, p_details: clean });
}

export async function recordDowntime(input: Record<string, unknown>) {
  return rpc<string>("record_downtime", { p_downtime: Object.fromEntries(Object.entries(input).map(([k, v]) => [k, nz(v)])) });
}

export async function submitProductionEntry(input: Record<string, unknown>) {
  return rpc<EntryResult>("submit_production_entry", { p_entry: Object.fromEntries(Object.entries(input).map(([k, v]) => [k, nz(v)])) });
}

export async function approveProductionEntry(entryId: string, approve: boolean, remarks?: string) {
  return rpc<EntryResult>("approve_production_entry", { p_entry_id: entryId, p_approve: approve, p_remarks: nz(remarks) });
}

export async function adjustProductionEntry(entryId: string, grossDelta: number, rejectedDelta: number, reason: string, requestId: string) {
  return rpc<EntryResult>("adjust_production_entry", {
    p_entry_id: entryId, p_gross_delta: grossDelta, p_rejected_delta: rejectedDelta, p_reason: reason, p_client_request_id: requestId,
  });
}

export async function reverseProductionEntry(entryId: string, reason: string, requestId: string) {
  return rpc<EntryResult>("reverse_production_entry", { p_entry_id: entryId, p_reason: reason, p_client_request_id: requestId });
}

export async function transferWip(input: { from_operation_id: string; to_operation_id?: string | null; quantity: number; remarks?: string; exception_reason?: string; client_request_id: string }) {
  return rpc<{ id: string; transfer_number: string; from_label: string; to_label: string; quantity: number; from_available: number; to_input: number; duplicate_request: boolean }>(
    "transfer_wip", { p_transfer: Object.fromEntries(Object.entries(input).map(([k, v]) => [k, nz(v)])) });
}

export async function completeOperation(operationId: string, reason?: string) {
  return rpc<{ operation_id: string; job_status: string }>("complete_operation", { p_operation_id: operationId, p_reason: nz(reason) });
}

export async function markNotificationsRead(ids: string[] | null) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_notifications_read", { p_ids: ids });
  return { ok: !error, error: error?.message };
}

export interface NotificationItem {
  id: string; kind: string; severity: "info" | "warning" | "critical"; title: string; body: string | null; link: string | null; created_at: string; read: boolean;
}

/** Latest notifications for the signed-in user (audience = permission, filtered by RLS). */
export async function getNotifications(): Promise<{ items: NotificationItem[]; unread: number }> {
  const supabase = await createClient();
  const [{ data: items }, { data: reads }] = await Promise.all([
    supabase.from("notifications").select("id, kind, severity, title, body, link, created_at").order("created_at", { ascending: false }).limit(30),
    allRows(supabase.from("notification_reads").select("notification_id").order("notification_id"), 1000),
  ]);
  const readSet = new Set(((reads ?? []) as { notification_id: string }[]).map((r) => r.notification_id));
  const list = ((items ?? []) as Omit<NotificationItem, "read">[]).map((n) => ({ ...n, read: readSet.has(n.id) }));
  return { items: list, unread: list.filter((n) => !n.read).length };
}
