import type { StatusMeta } from "@/lib/purchase/meta";
/** Labels and badge colours for quality and maintenance records (shared by server pages and client forms). */

export const stages = [
  { value: "incoming_paper", label: "Incoming — kraft paper reel", short: "Incoming paper", group: "Incoming" },
  { value: "incoming_consumable", label: "Incoming — consumable (ink, wire, starch…)", short: "Incoming consumable", group: "Incoming" },
  { value: "corrugation", label: "Corrugation / board", short: "Corrugation", group: "In-process" },
  { value: "printing", label: "Printing", short: "Printing", group: "In-process" },
  { value: "conversion", label: "Sheet cutting / slotting / die cutting", short: "Conversion", group: "In-process" },
  { value: "stitching", label: "Stitching", short: "Stitching", group: "In-process" },
  { value: "pasting", label: "Pasting / gluing", short: "Pasting", group: "In-process" },
  { value: "finished_goods", label: "Finished goods", short: "Finished goods", group: "Final" },
] as const;
export const stageLabel = (s: unknown) => stages.find((x) => x.value === s)?.short ?? String(s ?? "—").replace(/_/g, " ");
export const conversionSteps = ["Sheet cutting", "Slotting", "Die cutting", "Creasing"];

/** results allowed per stage, with the wording the shop floor uses */
export function resultsFor(stage: string) {
  if (stage.startsWith("incoming")) return [
    { value: "accepted", label: "Accepted" }, { value: "accepted_deviation", label: "Accepted with deviation" },
    { value: "hold", label: "Hold for further inspection" }, { value: "rejected", label: "Rejected" }];
  if (stage === "finished_goods") return [
    { value: "accepted", label: "Approved" }, { value: "accepted_deviation", label: "Approved with deviation" },
    { value: "rework", label: "Rework required" }, { value: "rejected", label: "Rejected" }, { value: "pending", label: "Pending inspection" }];
  return [
    { value: "accepted", label: "Passed" }, { value: "accepted_deviation", label: "Accepted with deviation" },
    { value: "rework", label: "Rework required" }, { value: "hold", label: "Hold" }, { value: "rejected", label: "Failed" }];
}
export const resultMeta: StatusMeta = {
  accepted: { label: "Accepted / passed", variant: "running" },
  accepted_deviation: { label: "Accepted with deviation", variant: "changeover" },
  rejected: { label: "Rejected / failed", variant: "breakdown" },
  hold: { label: "Hold", variant: "pending" },
  rework: { label: "Rework required", variant: "maintenance" },
  pending: { label: "Pending", variant: "outline" },
};
export const inspectionStatusMeta: StatusMeta = {
  completed: { label: "Completed", variant: "idle" },
  awaiting_approval: { label: "Deviation awaiting approval", variant: "pending" },
};
export const ncrStatus: StatusMeta = {
  open: { label: "Open", variant: "breakdown" },
  investigation: { label: "Investigation", variant: "pending" },
  corrective_action: { label: "Corrective action", variant: "maintenance" },
  verification: { label: "Verification", variant: "purple" },
  closed: { label: "Closed", variant: "running" },
  cancelled: { label: "Cancelled", variant: "stopped" },
};
export const ncrSteps = ["open", "investigation", "corrective_action", "verification", "closed"] as const;
export const capaStatus: StatusMeta = {
  open: { label: "Open", variant: "outline" },
  in_progress: { label: "In progress", variant: "pending" },
  completed: { label: "Completed — to verify", variant: "maintenance" },
  verified: { label: "Verified effective", variant: "running" },
  not_effective: { label: "Not effective", variant: "breakdown" },
  cancelled: { label: "Cancelled", variant: "stopped" },
};
export const complaintStatus: StatusMeta = {
  open: { label: "Open", variant: "breakdown" },
  investigation: { label: "Investigation", variant: "pending" },
  action_taken: { label: "Action taken", variant: "maintenance" },
  closed: { label: "Closed", variant: "running" },
  cancelled: { label: "Cancelled", variant: "stopped" },
};
export const complaintCategories = [
  { value: "box_damage", label: "Box damage" }, { value: "incorrect_dimensions", label: "Incorrect dimensions" },
  { value: "printing_defects", label: "Printing defects" }, { value: "weak_board", label: "Weak board" },
  { value: "delamination", label: "Delamination" }, { value: "stitching_failure", label: "Stitching failure" },
  { value: "pasting_failure", label: "Pasting failure" }, { value: "quantity_shortage", label: "Quantity shortage" },
  { value: "packaging_issues", label: "Packaging issues" }, { value: "other", label: "Other" },
];
export const complaintCategory = (v: unknown) => complaintCategories.find((c) => c.value === v)?.label ?? String(v ?? "—");
export const severityMeta: StatusMeta = {
  low: { label: "Low", variant: "outline" }, medium: { label: "Medium", variant: "default" },
  high: { label: "High", variant: "pending" }, critical: { label: "Critical", variant: "breakdown" },
};
export const severities = [{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }, { value: "critical", label: "Critical" }];
export const docStatus: StatusMeta = {
  draft: { label: "Draft", variant: "outline" }, approved: { label: "Approved", variant: "running" }, obsolete: { label: "Obsolete", variant: "stopped" },
};
export const docTypes = [
  { value: "inspection_report", label: "Inspection report" }, { value: "incoming_report", label: "Incoming inspection report" },
  { value: "fg_report", label: "Finished goods inspection report" }, { value: "ncr_report", label: "NCR report" }, { value: "capa_report", label: "CAPA report" },
  { value: "complaint_report", label: "Customer complaint report" }, { value: "certificate", label: "Quality certificate / mill test certificate" },
  { value: "supplier_report", label: "Supplier quality report" }, { value: "product_spec", label: "Product specification" },
  { value: "procedure", label: "Procedure / work instruction" }, { value: "other", label: "Other" },
];
export const docType = (v: unknown) => docTypes.find((d) => d.value === v)?.label ?? String(v ?? "—");
export const defectCategories = [
  "Low GSM", "Low BF", "Wrong reel width", "Moisture", "Damaged reel", "Weak bonding", "Warp", "Wrong board thickness", "Low burst strength",
  "Wrong print colour", "Print misregistration", "Smudging", "Missing print", "Incorrect dimensions", "Wrong slotting", "Wrong die cut",
  "Poor creasing", "Stitching failure", "Pasting failure", "Delamination", "Box damage", "Packaging issues", "Quantity shortage", "Other",
];
export const dispositionLabels: Record<string, string> = {
  use_as_is: "Use as is (released)", return_to_supplier: "Return to supplier", scrap: "Scrap", reinspect: "Hold for re-inspection",
  release: "Released to saleable stock", scrap_fg: "Scrapped (damaged stock)", rework: "Kept for rework",
};
export const valueTypes = [{ value: "number", label: "Measured number" }, { value: "pass_fail", label: "OK / Not OK" }, { value: "text", label: "Text / observation" }, { value: "choice", label: "Choice" }];
export const limitSources = [
  { value: "fixed", label: "Fixed limits (min / max below)" }, { value: "spec_gsm", label: "Reel GSM (± tolerance)" }, { value: "spec_bf", label: "Reel BF (− tolerance)" },
  { value: "spec_reel_width", label: "Reel width (± tolerance)" }, { value: "lot_weight", label: "Reel / batch received weight (± tolerance)" },
  { value: "spec_length", label: "Product length" }, { value: "spec_width", label: "Product width" }, { value: "spec_height", label: "Product height" },
  { value: "spec_burst", label: "Specified burst strength (minimum)" }, { value: "spec_thickness", label: "Board thickness" },
  { value: "spec_board_weight", label: "Board weight (GSM)" }, { value: "spec_deckle", label: "Deckle / board width" }, { value: "spec_cutting_length", label: "Cutting length" },
];

// ------------------------------------------------------------------ maintenance
export const machineCategories = [
  { value: "corrugation_line", label: "Corrugation line" }, { value: "printing", label: "Printing machine" }, { value: "sheet_cutter", label: "Sheet cutter" },
  { value: "slotting", label: "Slotting machine" }, { value: "die_cutting", label: "Die cutting machine" }, { value: "stitching", label: "Stitching machine" },
  { value: "pasting", label: "Pasting / folder gluer" }, { value: "boiler", label: "Boiler" }, { value: "compressor", label: "Compressor" },
  { value: "utility", label: "Utility equipment" }, { value: "other", label: "Other" },
];
export const machineCategory = (v: unknown) => machineCategories.find((c) => c.value === v)?.label ?? (v ? String(v) : "—");
export const criticalityMeta: StatusMeta = {
  critical: { label: "Critical", variant: "breakdown" }, high: { label: "High", variant: "pending" }, medium: { label: "Medium", variant: "default" }, low: { label: "Low", variant: "outline" },
};
export const frequencies = [
  { value: "daily", label: "Daily" }, { value: "weekly", label: "Weekly" }, { value: "monthly", label: "Monthly" }, { value: "quarterly", label: "Quarterly" },
  { value: "half_yearly", label: "Half-yearly" }, { value: "annual", label: "Annual" }, { value: "running_hours", label: "Every N running hours" },
];
export const frequency = (v: unknown) => frequencies.find((f) => f.value === v)?.label ?? String(v ?? "—");
export const woStatus: StatusMeta = {
  open: { label: "Open", variant: "outline" }, assigned: { label: "Assigned", variant: "navy" }, in_progress: { label: "In progress", variant: "maintenance" },
  on_hold: { label: "On hold", variant: "pending" }, completed: { label: "Completed", variant: "service" }, closed: { label: "Closed", variant: "running" },
  cancelled: { label: "Cancelled", variant: "stopped" },
};
export const woSource: Record<string, string> = { preventive: "Preventive", breakdown: "Breakdown", operator_request: "Operator request", inspection: "Inspection finding" };
export const woPriority: StatusMeta = {
  low: { label: "Low", variant: "outline" }, medium: { label: "Medium", variant: "default" }, high: { label: "High", variant: "pending" }, urgent: { label: "Urgent", variant: "breakdown" },
};
export const priorities = [{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }, { value: "urgent", label: "Urgent" }];
export const bdStatus: StatusMeta = {
  reported: { label: "Reported", variant: "breakdown" }, assigned: { label: "Assigned", variant: "navy" }, under_repair: { label: "Under repair", variant: "maintenance" },
  trial_run: { label: "Trial run", variant: "purple" }, resolved: { label: "Resolved", variant: "service" }, closed: { label: "Closed", variant: "running" },
};
export const bdSteps = ["reported", "assigned", "under_repair", "trial_run", "resolved", "closed"] as const;
export const downtimeCategories = [
  { value: "mechanical", label: "Mechanical" }, { value: "electrical", label: "Electrical" }, { value: "pneumatic", label: "Pneumatic" },
  { value: "hydraulic", label: "Hydraulic" }, { value: "raw_material", label: "Raw material" }, { value: "operator", label: "Operator" },
  { value: "quality", label: "Quality" }, { value: "other", label: "Other" },
];
export const downtimeCategory = (v: unknown) => downtimeCategories.find((c) => c.value === v)?.label ?? String(v ?? "—");

export const minutes = (m: unknown) => {
  const v = Number(m ?? 0);
  if (!Number.isFinite(v) || m === null || m === undefined) return "—";
  const h = Math.floor(v / 60), mm = Math.round(v % 60);
  return h ? `${h} h ${mm} min` : `${mm} min`;
};
export const hours = (h: unknown, d = 1) => (h === null || h === undefined || h === "" ? "—" : `${Number(h).toLocaleString("en-IN", { maximumFractionDigits: d })} h`);
export const pctText = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : `${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`);
