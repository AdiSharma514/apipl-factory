"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parsePlanPdf } from "@/lib/corrugation/parse-pdf";
import { parsePlanXlsx } from "@/lib/corrugation/parse-xlsx";
import { buildPlanPayload, type CustomerRef } from "@/lib/corrugation/payload";
import type { ParsedPlan } from "@/lib/corrugation/types";
import type { ActionResult } from "@/lib/planning/types";
import { allRows } from "@/lib/supabase/all-rows";

export type PlanPayload = ReturnType<typeof buildPlanPayload>;

function friendly(msg: string) {
  if (/permission denied/i.test(msg)) return "You do not have permission to perform this action.";
  return msg.replace(/\s*\((orders|planning|machine_allocation|customers|products)\.[a-z_]+\)\.?$/, ".");
}

/** Reads an uploaded planning sheet (PDF or .xlsx) and returns it with customer suggestions. */
export async function readPlanningSheet(form: FormData): Promise<ActionResult<{ parsed: ParsedPlan; payload: PlanPayload }>> {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a PDF or Excel file." };
  if (file.size > 10 * 1024 * 1024) return { ok: false, error: "File is larger than 10 MB." };
  const name = file.name.toLowerCase();
  const buf = await file.arrayBuffer();
  let parsed: ParsedPlan;
  try {
    if (name.endsWith(".pdf") || file.type === "application/pdf") parsed = await parsePlanPdf(buf);
    else if (name.endsWith(".xlsx")) parsed = await parsePlanXlsx(buf);
    else return { ok: false, error: "Upload the planning sheet as PDF or Excel (.xlsx). Google Sheets: File → Download." };
  } catch (e) {
    return { ok: false, error: `Could not read the file: ${(e as Error).message}` };
  }
  const supabase = await createClient();
  const { data: customers } = await allRows(supabase.from("customers").select("id, customer_name, customer_code").eq("is_active", true).order("id"));
  return { ok: true, data: { parsed, payload: buildPlanPayload(parsed, { fileName: file.name, customers: (customers ?? []) as CustomerRef[] }) } };
}

export async function saveCorrugationPlan(planId: string | null, payload: PlanPayload): Promise<ActionResult<string>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_corrugation_plan", { p_plan_id: planId, p_plan: payload });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/planning/corrugation", "layout");
  return { ok: true, data: data as string };
}

export async function setPlanSource(planId: string, path: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_corrugation_plan_source", { p_plan_id: planId, p_path: path });
  return error ? { ok: false, error: friendly(error.message) } : { ok: true };
}

export async function applyCorrugationPlan(planId: string, schedule: Record<string, unknown> | null): Promise<ActionResult<Record<string, number>>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("apply_corrugation_plan", { p_plan_id: planId, p_schedule: schedule });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/planning", "layout");
  return { ok: true, data: data as Record<string, number> };
}

export async function cancelCorrugationPlan(planId: string, reason: string): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_corrugation_plan", { p_plan_id: planId, p_reason: reason });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/planning/corrugation", "layout");
  return { ok: true };
}
