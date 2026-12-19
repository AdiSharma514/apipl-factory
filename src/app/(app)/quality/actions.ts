"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type ActionResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

/** Every quality write is a database command: permissions, limits, workflow rules and history are enforced there. */
async function rpc<T = unknown>(fn: string, args: Record<string, unknown>, paths: string[] = Q): Promise<ActionResult<T>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    let msg = error.message || "Something went wrong.";
    if (/permission denied/i.test(msg)) msg = "You do not have permission to perform this action.";
    if (/fetch failed|network|ECONNRESET|timeout/i.test(msg)) msg = "Could not reach the server. Nothing was saved twice — try again.";
    msg = msg.replace(/\s*\((quality|fg|materials|maintenance|production)\.[a-z_]+\)\.?$/, ".");
    return { ok: false, error: msg };
  }
  for (const p of paths) revalidatePath(p, "layout");
  return { ok: true, data: data as T };
}
const Q = ["/quality", "/fg", "/materials", "/purchase"];
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === "" || v === undefined ? null : v]));

// templates
export async function inspectionForm(stage: string, p: Record<string, unknown>) { return rpc<InspectionFormData>("quality_inspection_form", { p_stage: stage, p: clean(p) }, []); }
export async function saveTemplate(id: string | null, p: Record<string, unknown>, params: Record<string, unknown>[] | null) {
  return rpc<string>("save_quality_template", { p_id: id, p: clean(p), p_params: params ? params.map(clean) : null });
}

// inspections
export async function recordInspection(p: Record<string, unknown>) { return rpc<string>("record_quality_inspection", { p }); }
export async function decideDeviation(id: string, decision: "approved" | "rejected", remarks?: string) {
  return rpc("decide_quality_deviation", { p_id: id, p_decision: decision, p_remarks: remarks ?? null });
}
export async function recordDisposition(v: Record<string, unknown>) { return rpc<string>("record_quality_disposition", { p: clean(v) }); }

// NCR / CAPA
export async function createNcr(v: Record<string, unknown>) { return rpc<string>("create_ncr", { p: clean(v) }); }
export async function updateNcr(id: string, v: Record<string, unknown>) { return rpc("update_ncr", { p_id: id, p: v }); }
export async function ncrTransition(v: Record<string, unknown>) {
  const { ncr_id, to, ...rest } = v;
  return rpc("ncr_transition", { p_id: ncr_id, p_to: to, p: clean(rest) });
}
export async function saveCapa(id: string | null, v: Record<string, unknown>) { return rpc<string>("save_capa", { p_id: id, p: v }); }
/** CAPA from a form: why1…why5 become the 5-why chain; man / machine / method / material / measurement / environment the fishbone. */
export async function saveCapaForm(v: Record<string, unknown>) {
  const { capa_id, why1, why2, why3, why4, why5, fb_man, fb_machine, fb_method, fb_material, fb_measurement, fb_environment, ...rest } = v;
  const whys = [why1, why2, why3, why4, why5].map((w) => String(w ?? "").trim()).filter(Boolean);
  const fishbone = Object.fromEntries(Object.entries({ man: fb_man, machine: fb_machine, method: fb_method, material: fb_material, measurement: fb_measurement, environment: fb_environment })
    .map(([k, x]) => [k, String(x ?? "").split(/\n|;/).map((y) => y.trim()).filter(Boolean)]).filter(([, a]) => (a as string[]).length));
  const p: Record<string, unknown> = { ...clean(rest) };
  if (whys.length) p.five_whys = whys;
  if (Object.keys(fishbone).length) p.fishbone = fishbone;
  return rpc<string>("save_capa", { p_id: capa_id || null, p });
}
export async function capaAction(v: Record<string, unknown>) {
  const { capa_id, action, ...rest } = v;
  return rpc("capa_action", { p_id: capa_id, p_action: action, p: clean(rest) });
}

// complaints
export async function saveComplaint(id: string | null, v: Record<string, unknown>) { return rpc<string>("save_complaint", { p_id: id, p: clean(v) }); }
export async function newComplaint(v: Record<string, unknown>) { return rpc<string>("save_complaint", { p_id: null, p: clean(v) }); }
export async function updateComplaint(v: Record<string, unknown>) { const { complaint_id, ...rest } = v; return rpc<string>("save_complaint", { p_id: complaint_id, p: rest }); }
export async function complaintAction(v: Record<string, unknown>) {
  const { complaint_id, action, ...rest } = v;
  return rpc("complaint_action", { p_id: complaint_id, p_action: action, p: clean(rest) });
}

// documents and attachments (files go to storage from the browser first)
export async function saveDocument(id: string | null, v: Record<string, unknown>) { return rpc<string>("save_quality_document", { p_id: id, p: v }); }
export async function newDocument(v: Record<string, unknown>) { return rpc<string>("save_quality_document", { p_id: null, p: clean(v) }); }
export async function setDocumentStatus(id: string, status: string) { return rpc("set_quality_document_status", { p_id: id, p_status: status }); }
export async function addAttachment(v: Record<string, unknown>) { return rpc<string>("add_qm_attachment", { p: v }, ["/quality", "/maintenance"]); }

export async function runQualityAlerts() { return rpc<number>("run_quality_alerts", {}, []); }

export type FormParam = {
  parameter_id: string; name: string; unit: string | null; value_type: "number" | "pass_fail" | "text" | "choice"; choices: string[] | null;
  min: number | null; max: number | null; target: number | null; mandatory: boolean; defect_category: string | null; instructions: string | null; frequency: string | null;
};
export type InspectionFormData = {
  template: { id: string; name: string; template_number: string; instructions: string | null; sampling_frequency: string | null; sample_pct: number | null;
    sample_min: number | null; sample_max: number | null; accept_defects: number | null } | null;
  parameters: FormParam[];
  context: Record<string, unknown>;
};
