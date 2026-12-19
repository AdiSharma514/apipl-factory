import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AFilters, FilterKey } from "@/lib/analytics/filters";
import type { MgmtCol, MgmtReport } from "@/lib/analytics/reports";
import { allRows } from "@/lib/supabase/all-rows";
import { complaintCategory, dispositionLabels, frequency, machineCategory, stageLabel, woSource } from "./meta";

/** Phase 8: quality and maintenance reports (same views as the screens, so the numbers match). */
const Q = ["quality.view", "quality.manage"];
const M = ["maintenance.view"];
export const qualityReports: { id: string; label: string; description: string; any: string[]; filters: FilterKey[]; current?: boolean }[] = [
  { id: "quality_incoming", label: "Incoming inspection", description: "Every reel and consumable batch inspected in the period with measured GSM / BF / width / weight against limits and the result.", any: Q, filters: ["supplier", "material"] },
  { id: "quality_supplier", label: "Supplier quality performance", description: "Per supplier: inspections, accepted, deviation, hold, rejected, rejection % and main defects.", any: Q, filters: ["supplier"] },
  { id: "quality_inprocess", label: "In-process inspection", description: "Corrugation, printing, conversion, stitching and pasting inspections per job and machine.", any: Q, filters: ["machine", "customer", "product", "job"] },
  { id: "quality_fg", label: "Finished goods inspection", description: "FG inspections with inspected, sample, passed, rejected and rework quantities and result.", any: Q, filters: ["customer", "product", "job"] },
  { id: "quality_rejection", label: "Quality rejection analysis", description: "Rejected and rework quantity by stage and product, with production-entry rejection for the same period.", any: Q, filters: ["customer", "product", "machine"] },
  { id: "quality_defects", label: "Defect analysis", description: "Defect categories by stage: occurrences, quantity and share.", any: Q, filters: ["customer", "product", "machine", "supplier"] },
  { id: "quality_machine", label: "Machine-wise quality issues", description: "Per machine: inspections, failures, deviations, rework and production rejection %.", any: Q, filters: ["machine"] },
  { id: "quality_customer", label: "Customer-wise quality performance", description: "Per customer: FG inspected, rejected %, rework, complaints and NCRs.", any: Q, filters: ["customer"] },
  { id: "quality_ncr", label: "NCR register", description: "NCRs raised in the period with source, defect, responsible, target and status.", any: Q, filters: ["customer", "product", "supplier"] },
  { id: "quality_capa", label: "CAPA status", description: "Corrective and preventive actions with owner, target, completion, effectiveness and days overdue (current).", any: Q, filters: [], current: true },
  { id: "quality_complaints", label: "Customer complaints", description: "Complaints in the period by customer and category with ageing, root cause and closure.", any: Q, filters: ["customer", "product"] },
  { id: "quality_holds", label: "Quality hold and disposition", description: "Items on quality hold now, plus every disposition recorded in the period.", any: Q, filters: [] },
  { id: "maint_breakdowns", label: "Breakdown register", description: "Breakdowns reported in the period with response, repair and downtime minutes, root cause and cost.", any: M, filters: ["machine"] },
  { id: "maint_downtime", label: "Machine downtime analysis", description: "Per machine: breakdown, planned maintenance and other downtime hours, breakdown categories.", any: M, filters: ["machine"] },
  { id: "maint_mtbf_mttr", label: "Availability, MTBF and MTTR", description: "Scheduled, running, breakdown and planned hours with availability, MTBF, MTTR and OEE where data exists.", any: M, filters: ["machine"] },
  { id: "maint_pm_compliance", label: "PM compliance", description: "Per plan: preventive work orders due in the period, done on time, late, still open; compliance %.", any: M, filters: ["machine"] },
  { id: "maint_pm_schedule", label: "PM schedule", description: "Active preventive plans with next due date / running hours and open work orders (current).", any: M, filters: ["machine"], current: true },
  { id: "maint_work_orders", label: "Work order register", description: "Work orders created in the period with source, technician, dates, hours and cost.", any: M, filters: ["machine"] },
  { id: "maint_spares", label: "Spare parts consumption", description: "Spares issued on work orders in the period by part and machine with cost.", any: M, filters: ["machine", "material"] },
  { id: "maint_cost", label: "Maintenance cost", description: "Machine-wise and month-wise spares, labour, external and other cost; breakdown vs preventive.", any: M, filters: ["machine"] },
  { id: "maint_machine_history", label: "Machine maintenance history", description: "Every breakdown and work order in the period per machine.", any: M, filters: ["machine"] },
  { id: "maint_technician", label: "Technician performance", description: "Per technician: work orders completed, breakdowns repaired, labour hours and average repair time.", any: M, filters: ["machine"] },
];

type Row = Record<string, string | number | boolean | null>;
const n = (v: unknown) => Number(v ?? 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const pct = (a: number, b: number) => (b > 0 ? r2((a / b) * 100) : null);
const sum = (rows: Row[], k: string) => r2(rows.reduce((s, r) => s + n(r[k]), 0));
const totals = (rows: Row[], label: string, labelKey: string, keys: string[]) => Object.fromEntries([[labelKey, label], ...keys.map((k) => [k, sum(rows, k)])]);
const c = (key: string, label: string, type: MgmtCol["type"] = "text", link?: string): MgmtCol => ({ key, label, type, ...(link ? { link } : {}) });
const fmt = (s: unknown) => str(s).replace(/_/g, " ");
const day = (ts: unknown) => (ts ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(String(ts))) : "");
const resultText: Record<string, string> = { accepted: "Accepted / passed", accepted_deviation: "Accepted with deviation", rejected: "Rejected / failed", hold: "Hold", rework: "Rework", pending: "Pending" };
const valOf = (vals: Record<string, unknown>[], insp: unknown, name: string) => { const v = vals.find((x) => x.inspection_id === insp && x.name === name); return v && v.value_num !== null ? n(v.value_num) : null; };
const limOf = (vals: Record<string, unknown>[], insp: unknown, name: string) => { const v = vals.find((x) => x.inspection_id === insp && x.name === name); return v && (v.min_value !== null || v.max_value !== null) ? `${v.min_value ?? "…"}–${v.max_value ?? "…"}` : ""; };

export async function buildQualityReport(supabase: SupabaseClient, id: string, f: AFilters): Promise<MgmtReport> {
  const title = qualityReports.find((r) => r.id === id)!.label;
  const v = f.values;
  const fromTs = `${f.from}T00:00:00+05:30`, toTs = `${f.to}T23:59:59.999+05:30`;
  const qi = async (stages: string[]) => {
    const { data } = await allRows(supabase.from("v_quality_inspections").select("*").in("stage", stages).gte("inspection_date", f.from).lte("inspection_date", f.to).order("inspection_date").order("inspection_number"), 50000);
    return ((data ?? []) as Record<string, unknown>[]).filter((x) => (!v.supplier || x.supplier_id === v.supplier) && (!v.material || x.material_id === v.material) && (!v.customer || x.customer_id === v.customer)
      && (!v.product || x.product_id === v.product) && (!v.machine || x.machine_id === v.machine) && (!v.job || x.production_job_id === v.job));
  };
  const ALL = ["incoming_paper", "incoming_consumable", "corrugation", "printing", "conversion", "stitching", "pasting", "finished_goods"];
  const PROC = ["corrugation", "printing", "conversion", "stitching", "pasting"];
  const href = (x: Record<string, unknown>) => `/quality/inspections/${x.id}`;

  switch (id) {
    case "quality_incoming": {
      const I = await qi(["incoming_paper", "incoming_consumable"]);
      const { data: vals } = I.length ? await allRows(supabase.from("quality_inspection_values").select("inspection_id, name, value_num, min_value, max_value").in("inspection_id", I.map((x) => str(x.id))).order("inspection_id").order("sort_order"), 100000) : { data: [] };
      const V = (vals ?? []) as Record<string, unknown>[];
      const rows: Row[] = I.map((x) => ({ number: str(x.inspection_number), href: href(x), date: str(x.inspection_date), reel: str(x.lot_number), material: str(x.material_name), supplier: str(x.supplier_name), grn: str(x.grn_number),
        gsm: valOf(V, x.id, "GSM"), gsm_lim: limOf(V, x.id, "GSM"), bf: valOf(V, x.id, "BF"), width: valOf(V, x.id, "Reel width"), weight: valOf(V, x.id, "Actual weight"), moisture: valOf(V, x.id, "Moisture content"),
        defects: str(x.defects), result: resultText[str(x.result)] ?? str(x.result), out: x.out_of_spec ? "Yes" : "", inspector: str(x.created_by_name) }));
      return { id, title, rows, columns: [c("number", "Inspection", "text", "href"), c("date", "Date", "date"), c("reel", "Reel / batch"), c("material", "Material"), c("supplier", "Supplier"), c("grn", "GRN"),
        c("gsm", "GSM", "number"), c("gsm_lim", "GSM limit"), c("bf", "BF", "number"), c("width", "Width mm", "number"), c("weight", "Weight", "number"), c("moisture", "Moisture %", "number"),
        c("defects", "Defects"), c("out", "Out of spec"), c("result", "Result"), c("inspector", "Inspector")] };
    }
    case "quality_supplier": {
      const I = await qi(["incoming_paper", "incoming_consumable"]);
      const m = new Map<string, Row>(); const dm = new Map<string, Record<string, number>>();
      for (const x of I) {
        const k = str(x.supplier_id) || "none";
        const r = m.get(k) ?? { supplier: str(x.supplier_name) || "No supplier", total: 0, accepted: 0, deviation: 0, hold: 0, rejected: 0, rej_pct: 0, defects: "", _k: k };
        const dd = dm.get(k) ?? {}; dm.set(k, dd);
        r.total = n(r.total) + 1; const res = str(x.result);
        if (res === "accepted") r.accepted = n(r.accepted) + 1; if (res === "accepted_deviation") r.deviation = n(r.deviation) + 1;
        if (res === "hold") r.hold = n(r.hold) + 1; if (res === "rejected") r.rejected = n(r.rejected) + 1;
        for (const d of str(x.defects).split(", ").filter(Boolean)) dd[d] = (dd[d] ?? 0) + 1;
        m.set(k, r);
      }
      const rows = [...m.values()].map(({ _k, ...r }): Row => ({ ...r, rej_pct: pct(n(r.rejected), n(r.total)), issue_pct: pct(n(r.rejected) + n(r.hold) + n(r.deviation), n(r.total)),
        defects: Object.entries(dm.get(str(_k)) ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d, k]) => `${d} (${k})`).join(", ") })).sort((a, b) => n(b.total) - n(a.total));
      return { id, title, rows, totals: totals(rows, "Total", "supplier", ["total", "accepted", "deviation", "hold", "rejected"]),
        columns: [c("supplier", "Supplier"), c("total", "Inspections", "number"), c("accepted", "Accepted", "number"), c("deviation", "With deviation", "number"), c("hold", "Hold", "number"),
          c("rejected", "Rejected", "number"), c("rej_pct", "Rejection %", "percent"), c("issue_pct", "Any issue %", "percent"), c("defects", "Main defects")] };
    }
    case "quality_inprocess": case "quality_fg": {
      const I = await qi(id === "quality_fg" ? ["finished_goods"] : PROC);
      const rows: Row[] = I.map((x) => ({ number: str(x.inspection_number), href: href(x), date: str(x.inspection_date), stage: stageLabel(x.stage) + (x.process_step ? ` · ${x.process_step}` : ""),
        job: str(x.job_number), receipt: str(x.receipt_number), product: str(x.product_name), customer: str(x.customer_name), machine: str(x.machine_name),
        inspected: x.inspected_quantity === null ? null : n(x.inspected_quantity), sample: x.sample_quantity === null ? null : n(x.sample_quantity), passed: x.passed_quantity === null ? null : n(x.passed_quantity),
        rejected: n(x.rejected_quantity), rework: n(x.rework_quantity), defects: str(x.defects), result: resultText[str(x.result)] ?? str(x.result), ncr: str(x.ncr_number), inspector: str(x.created_by_name) }));
      const cols = [c("number", "Inspection", "text", "href"), c("date", "Date", "date"), ...(id === "quality_fg" ? [c("receipt", "FG receipt")] : [c("stage", "Stage"), c("machine", "Machine")]),
        c("job", "Job"), c("product", "Product"), c("customer", "Customer"), c("inspected", "Inspected", "number"), ...(id === "quality_fg" ? [c("sample", "Sample", "number")] : []),
        c("passed", "Passed", "number"), c("rejected", "Rejected", "number"), c("rework", "Rework", "number"), c("defects", "Defects"), c("result", "Result"), c("ncr", "NCR"), c("inspector", "Inspector")];
      return { id, title, rows, columns: cols, totals: totals(rows, "Total", "number", ["inspected", "passed", "rejected", "rework"]) };
    }
    case "quality_rejection": {
      const I = await qi([...PROC, "finished_goods"]);
      const m = new Map<string, Row>();
      for (const x of I) {
        const k = `${x.stage}|${x.product_id ?? ""}`;
        const r = m.get(k) ?? { stage: stageLabel(x.stage), product: str(x.product_name) || "—", inspections: 0, inspected: 0, rejected: 0, rework: 0 };
        r.inspections = n(r.inspections) + 1; r.inspected = n(r.inspected) + n(x.inspected_quantity); r.rejected = n(r.rejected) + n(x.rejected_quantity); r.rework = n(r.rework) + n(x.rework_quantity);
        m.set(k, r);
      }
      const { data: pe } = await allRows(supabase.from("production_entries").select("production_job_id, machine_id, gross_quantity, rejected_quantity, rework_quantity, entry_status, entry_date")
        .gte("entry_date", f.from).lte("entry_date", f.to).eq("entry_status", "posted").order("id"), 100000);
      const P = ((pe ?? []) as Record<string, unknown>[]).filter((e) => !v.machine || e.machine_id === v.machine);
      const rows = [...m.values()].map((r): Row => ({ ...r, rej_pct: pct(n(r.rejected), n(r.inspected)) })).sort((a, b) => n(b.rejected) - n(a.rejected));
      const g = P.reduce((s, e) => s + n(e.gross_quantity), 0), rj = P.reduce((s, e) => s + n(e.rejected_quantity), 0);
      return { id, title, rows, totals: totals(rows, "Total (inspections)", "stage", ["inspections", "inspected", "rejected", "rework"]),
        note: `Production entries in the same period: ${g.toLocaleString("en-IN")} produced, ${rj.toLocaleString("en-IN")} rejected (${pct(rj, g) ?? 0}%).`,
        columns: [c("stage", "Stage"), c("product", "Product"), c("inspections", "Inspections", "number"), c("inspected", "Inspected qty", "number"), c("rejected", "Rejected", "number"), c("rework", "Rework", "number"), c("rej_pct", "Rejection %", "percent")] };
    }
    case "quality_defects": {
      const I = await qi(ALL);
      const ids = I.map((x) => str(x.id));
      const { data: ds } = ids.length ? await allRows(supabase.from("quality_inspection_defects").select("inspection_id, defect_category, quantity").in("inspection_id", ids).order("id"), 100000) : { data: [] };
      const stageOf = new Map(I.map((x) => [str(x.id), str(x.stage)]));
      const m = new Map<string, Row>();
      for (const d of (ds ?? []) as Record<string, unknown>[]) {
        const k = `${d.defect_category}|${stageOf.get(str(d.inspection_id))}`;
        const r = m.get(k) ?? { defect: str(d.defect_category), stage: stageLabel(stageOf.get(str(d.inspection_id))), count: 0, qty: 0 };
        r.count = n(r.count) + 1; r.qty = n(r.qty) + n(d.quantity); m.set(k, r);
      }
      const total = [...m.values()].reduce((s, r) => s + n(r.count), 0);
      const rows = [...m.values()].map((r): Row => ({ ...r, share: pct(n(r.count), total) })).sort((a, b) => n(b.count) - n(a.count));
      return { id, title, rows, totals: totals(rows, "Total", "defect", ["count", "qty"]),
        columns: [c("defect", "Defect"), c("stage", "Stage"), c("count", "Occurrences", "number"), c("qty", "Quantity", "number"), c("share", "Share", "percent")] };
    }
    case "quality_machine": {
      const I = await qi([...PROC, "finished_goods"]);
      const { data: pe } = await allRows(supabase.from("production_entries").select("machine_id, gross_quantity, rejected_quantity, rework_quantity").eq("entry_status", "posted").gte("entry_date", f.from).lte("entry_date", f.to).order("id"), 100000);
      const { data: ms } = await supabase.from("machines").select("id, machine_name").eq("is_active", true);
      const rows: Row[] = ((ms ?? []) as Record<string, unknown>[]).filter((m) => !v.machine || m.id === v.machine).map((m) => {
        const X = I.filter((x) => x.machine_id === m.id); const P = ((pe ?? []) as Record<string, unknown>[]).filter((e) => e.machine_id === m.id);
        const g = P.reduce((s, e) => s + n(e.gross_quantity), 0), rj = P.reduce((s, e) => s + n(e.rejected_quantity), 0);
        return { machine: str(m.machine_name), inspections: X.length, failed: X.filter((x) => ["rejected", "hold", "rework"].includes(str(x.result))).length,
          deviation: X.filter((x) => x.result === "accepted_deviation").length, rework: X.reduce((s, x) => s + n(x.rework_quantity), 0), produced: g, prod_rejected: rj, prod_rej_pct: pct(rj, g) };
      }).filter((r) => n(r.inspections) || n(r.produced)).sort((a, b) => n(b.failed) - n(a.failed));
      return { id, title, rows, totals: totals(rows, "Total", "machine", ["inspections", "failed", "deviation", "rework", "produced", "prod_rejected"]),
        columns: [c("machine", "Machine"), c("inspections", "Inspections", "number"), c("failed", "Failed / hold / rework", "number"), c("deviation", "Deviations", "number"), c("rework", "Rework qty", "number"),
          c("produced", "Produced", "number"), c("prod_rejected", "Production rejected", "number"), c("prod_rej_pct", "Rejection %", "percent")] };
    }
    case "quality_customer": {
      const I = await qi(["finished_goods"]);
      const [{ data: cs }, { data: ncr }] = await Promise.all([
        allRows(supabase.from("v_customer_complaints").select("customer_id, customer_name, complaint_date, status").gte("complaint_date", f.from).lte("complaint_date", f.to).order("id")),
        allRows(supabase.from("v_quality_ncrs").select("customer_id, customer_name, ncr_date").gte("ncr_date", f.from).lte("ncr_date", f.to).order("id")),
      ]);
      const m = new Map<string, Row>();
      const get = (cid: unknown, name: unknown) => { const k = str(cid); const r = m.get(k) ?? { customer: str(name), lots: 0, inspected: 0, rejected: 0, rework: 0, complaints: 0, open: 0, ncrs: 0 }; m.set(k, r); return r; };
      for (const x of I) { if (!x.customer_id) continue; const r = get(x.customer_id, x.customer_name); r.lots = n(r.lots) + 1; r.inspected = n(r.inspected) + n(x.inspected_quantity); r.rejected = n(r.rejected) + n(x.rejected_quantity); r.rework = n(r.rework) + n(x.rework_quantity); }
      for (const x of (cs ?? []) as Record<string, unknown>[]) { const r = get(x.customer_id, x.customer_name); r.complaints = n(r.complaints) + 1; if (!["closed", "cancelled"].includes(str(x.status))) r.open = n(r.open) + 1; }
      for (const x of (ncr ?? []) as Record<string, unknown>[]) { if (!x.customer_id) continue; const r = get(x.customer_id, x.customer_name); r.ncrs = n(r.ncrs) + 1; }
      const rows = [...m.entries()].filter(([k]) => !v.customer || k === v.customer).map(([, r]): Row => ({ ...r, rej_pct: pct(n(r.rejected), n(r.inspected)) })).sort((a, b) => n(b.inspected) - n(a.inspected));
      return { id, title, rows, totals: totals(rows, "Total", "customer", ["lots", "inspected", "rejected", "rework", "complaints", "open", "ncrs"]),
        columns: [c("customer", "Customer"), c("lots", "FG lots inspected", "number"), c("inspected", "Inspected qty", "number"), c("rejected", "Rejected", "number"), c("rej_pct", "Rejection %", "percent"),
          c("rework", "Rework", "number"), c("complaints", "Complaints", "number"), c("open", "Open complaints", "number"), c("ncrs", "NCRs", "number")] };
    }
    case "quality_ncr": {
      const { data } = await allRows(supabase.from("v_quality_ncrs").select("*").gte("ncr_date", f.from).lte("ncr_date", f.to).order("ncr_date").order("ncr_number"));
      const rows: Row[] = ((data ?? []) as Record<string, unknown>[]).filter((x) => (!v.customer || x.customer_id === v.customer) && (!v.product || x.product_id === v.product) && (!v.supplier || x.supplier_id === v.supplier))
        .map((x) => ({ number: str(x.ncr_number), href: `/quality/ncr/${x.id}`, date: str(x.ncr_date), source: str(x.inspection_number ?? x.complaint_number ?? "Manual"), defect: str(x.defect_category), description: str(x.defect_description),
          item: str(x.product_name ?? x.lot_number ?? x.job_number ?? ""), party: str(x.customer_name ?? x.supplier_name ?? ""), qty: x.defective_quantity === null ? null : n(x.defective_quantity),
          responsible: str(x.responsible_person_name ?? x.responsible_department ?? ""), root: str(x.root_cause), target: str(x.target_closure_date), capa: `${n(x.capa_count) - n(x.capa_open)}/${n(x.capa_count)}`,
          status: fmt(x.status), overdue: x.is_overdue ? "Yes" : "", closed: day(x.closed_at) }));
      return { id, title, rows, columns: [c("number", "NCR", "text", "href"), c("date", "Date", "date"), c("source", "Source"), c("defect", "Defect"), c("description", "Description"), c("item", "Item"), c("party", "Customer / supplier"),
        c("qty", "Qty", "number"), c("responsible", "Responsible"), c("root", "Root cause"), c("target", "Target", "date"), c("capa", "CAPA done"), c("status", "Status"), c("overdue", "Overdue"), c("closed", "Closed", "date")] };
    }
    case "quality_capa": {
      const { data } = await allRows(supabase.from("v_quality_capas").select("*").order("target_date").order("id"));
      const rows: Row[] = ((data ?? []) as Record<string, unknown>[]).map((x) => ({ number: str(x.capa_number), for: str(x.ncr_number ?? x.complaint_number), href: x.ncr_id ? `/quality/ncr/${x.ncr_id}` : `/quality/complaints/${x.complaint_id}`,
        type: str(x.action_type), action: str(x.action_description), root: str(x.root_cause), whys: ((x.five_whys as string[]) ?? []).length, owner: str(x.owner_name), target: str(x.target_date),
        completed: day(x.completed_at), effective: x.effective === null ? "" : x.effective ? "Yes" : "No", status: fmt(x.status), overdue_days: x.is_overdue ? -n(x.days_left) : null }));
      return { id, title, rows, columns: [c("number", "CAPA"), c("for", "NCR / complaint", "text", "href"), c("type", "Type"), c("action", "Action"), c("root", "Root cause"), c("whys", "Whys recorded", "number"),
        c("owner", "Owner"), c("target", "Target", "date"), c("completed", "Completed", "date"), c("effective", "Effective"), c("status", "Status"), c("overdue_days", "Days overdue", "number")] };
    }
    case "quality_complaints": {
      const { data } = await allRows(supabase.from("v_customer_complaints").select("*").gte("complaint_date", f.from).lte("complaint_date", f.to).order("complaint_date").order("complaint_number"));
      const rows: Row[] = ((data ?? []) as Record<string, unknown>[]).filter((x) => (!v.customer || x.customer_id === v.customer) && (!v.product || x.product_id === v.product))
        .map((x) => ({ number: str(x.complaint_number), href: `/quality/complaints/${x.id}`, date: str(x.complaint_date), customer: str(x.customer_name), category: complaintCategory(x.category), product: str(x.product_name),
          order: str(x.order_number), qty: x.affected_quantity === null ? null : n(x.affected_quantity), severity: str(x.severity), description: str(x.description), root: str(x.root_cause), action: str(x.corrective_action),
          ncr: str(x.ncr_number), status: fmt(x.status), age: n(x.age_days), closed: str(x.closure_date) }));
      return { id, title, rows, columns: [c("number", "Complaint", "text", "href"), c("date", "Date", "date"), c("customer", "Customer"), c("category", "Category"), c("product", "Product"), c("order", "Order"),
        c("qty", "Affected qty", "number"), c("severity", "Severity"), c("description", "Complaint"), c("root", "Root cause"), c("action", "Corrective action"), c("ncr", "NCR"), c("status", "Status"),
        c("age", "Age (days)", "number"), c("closed", "Closed", "date")] };
    }
    case "quality_holds": {
      const [{ data: holds }, { data: disp }] = await Promise.all([
        supabase.from("v_quality_holds_secure").select("*").order("reference"),
        allRows(supabase.from("quality_dispositions").select("*").gte("created_at", fromTs).lte("created_at", toTs).order("created_at").order("id")),
      ]);
      const rows: Row[] = [
        ...((holds ?? []) as Record<string, unknown>[]).map((h) => ({ kind: "On hold now", reference: str(h.reference), href: h.inspection_id ? `/quality/inspections/${h.inspection_id}` : null, item: str(h.item), party: str(h.party),
          qty: n(h.quantity), status: fmt(h.status), action: "", reason: str(h.reason), by: "", date: "" })),
        ...((disp ?? []) as Record<string, unknown>[]).map((d) => ({ kind: "Disposition", reference: str(d.disposition_number), href: d.inspection_id ? `/quality/inspections/${d.inspection_id}` : null, item: d.lot_id ? "Reel / batch" : "Finished goods",
          party: "", qty: d.quantity === null ? null : n(d.quantity), status: "", action: dispositionLabels[str(d.action)] ?? str(d.action), reason: str(d.reason), by: str(d.created_by_name), date: day(d.created_at) })),
      ];
      return { id, title, rows, columns: [c("kind", "Type"), c("reference", "Reference", "text", "href"), c("item", "Item"), c("party", "Supplier / customer"), c("qty", "Quantity", "number"), c("status", "Status"),
        c("action", "Decision"), c("reason", "Reason"), c("by", "By"), c("date", "Date", "date")] };
    }

    // ------------------------------------------------------------------ maintenance
    case "maint_breakdowns": {
      const { data } = await allRows(supabase.from("v_maintenance_breakdowns").select("*").gte("reported_at", fromTs).lte("reported_at", toTs).order("reported_at").order("id"));
      const rows: Row[] = ((data ?? []) as Record<string, unknown>[]).filter((x) => !v.machine || x.machine_id === v.machine).map((x) => ({ number: str(x.breakdown_number), href: `/maintenance/breakdowns/${x.id}`,
        reported: str(x.reported_at), machine: str(x.machine_name), category: fmt(x.category), severity: str(x.severity), problem: str(x.problem_description), technician: str(x.technician_name),
        response: x.response_minutes === null ? null : n(x.response_minutes), repair: x.repair_minutes === null ? null : n(x.repair_minutes), downtime: n(x.downtime_minutes),
        root: str(x.root_cause), action: str(x.action_taken), cost: n(x.total_cost), status: fmt(x.status) }));
      return { id, title, rows, totals: totals(rows, "Total", "number", ["downtime", "cost"]),
        columns: [c("number", "Breakdown", "text", "href"), c("reported", "Reported", "datetime"), c("machine", "Machine"), c("category", "Category"), c("severity", "Severity"), c("problem", "Problem"),
          c("technician", "Technician"), c("response", "Response", "minutes"), c("repair", "Repair", "minutes"), c("downtime", "Downtime", "minutes"), c("root", "Root cause"), c("action", "Action taken"),
          c("cost", "Cost", "inr"), c("status", "Status")] };
    }
    case "maint_downtime": case "maint_mtbf_mttr": {
      const { data } = await supabase.rpc("maintenance_machine_stats", { p_from: f.from, p_to: f.to, p: v.machine ? { machine_id: v.machine } : {} });
      const S = (data ?? []) as Record<string, unknown>[];
      if (id === "maint_mtbf_mttr") {
        const rows: Row[] = S.map((x) => ({ machine: str(x.machine_name), href: `/maintenance/machines/${x.machine_id}`, category: machineCategory(x.machine_category), scheduled: n(x.scheduled_hours), running: n(x.running_hours),
          planned: n(x.planned_maintenance_hours), breakdown: n(x.breakdown_hours), unplanned: n(x.unplanned_downtime_hours), breakdowns: n(x.breakdowns), available: n(x.available_hours),
          availability: x.availability_pct === null ? null : n(x.availability_pct), mtbf: x.mtbf_hours === null ? null : n(x.mtbf_hours), mttr: x.mttr_hours === null ? null : n(x.mttr_hours),
          oee: x.oee_pct === null ? null : n(x.oee_pct), oee_note: str(x.oee_note) }));
        return { id, title, rows, note: "Availability = (available time − unplanned downtime) ÷ available time × 100, where available time = scheduled shift time − planned maintenance. MTBF = running hours ÷ breakdowns. MTTR = average time from breakdown report to machine back.",
          columns: [c("machine", "Machine", "text", "href"), c("category", "Category"), c("scheduled", "Scheduled", "hours"), c("running", "Running", "hours"), c("planned", "Planned maint.", "hours"),
            c("breakdown", "Breakdown", "hours"), c("unplanned", "Unplanned downtime", "hours"), c("breakdowns", "Breakdowns", "number"), c("available", "Available", "hours"),
            c("availability", "Availability", "percent"), c("mtbf", "MTBF", "hours"), c("mttr", "MTTR", "hours"), c("oee", "OEE", "percent"), c("oee_note", "OEE note")] };
      }
      const { data: dts } = await allRows(supabase.from("v_maintenance_breakdowns").select("machine_id, category, downtime_minutes, reported_at").gte("reported_at", fromTs).lte("reported_at", toTs).order("id"));
      const cats = new Map<string, Record<string, number>>();
      for (const d of (dts ?? []) as Record<string, unknown>[]) { const m = cats.get(str(d.machine_id)) ?? {}; m[str(d.category)] = (m[str(d.category)] ?? 0) + n(d.downtime_minutes); cats.set(str(d.machine_id), m); }
      const rows: Row[] = S.map((x) => ({ machine: str(x.machine_name), href: `/maintenance/machines/${x.machine_id}`, breakdown: n(x.breakdown_hours), planned: n(x.planned_maintenance_hours),
        other: r2(n(x.unplanned_downtime_hours) - n(x.breakdown_hours)), total: r2(n(x.unplanned_downtime_hours) + n(x.planned_maintenance_hours)), breakdowns: n(x.breakdowns),
        categories: Object.entries(cats.get(str(x.machine_id)) ?? {}).sort((a, b) => b[1] - a[1]).map(([k, m]) => `${fmt(k)} ${Math.round(m / 6) / 10} h`).join(", ") }))
        .sort((a, b) => n(b.total) - n(a.total));
      return { id, title, rows, totals: totals(rows, "Total", "machine", ["breakdown", "planned", "other", "total", "breakdowns"]),
        columns: [c("machine", "Machine", "text", "href"), c("breakdown", "Breakdown", "hours"), c("planned", "Planned maintenance", "hours"), c("other", "Other downtime", "hours"), c("total", "Total downtime", "hours"),
          c("breakdowns", "Breakdowns", "number"), c("categories", "Breakdown categories")] };
    }
    case "maint_pm_compliance": {
      const [{ data: wos }, { data: plans }] = await Promise.all([
        allRows(supabase.from("v_maintenance_work_orders").select("plan_id, due_date, status, completed_at, machine_id").eq("source", "preventive").gte("due_date", f.from).lte("due_date", f.to).order("id")),
        allRows(supabase.from("v_maintenance_plans").select("id, plan_number, machine_id, machine_name, activity, frequency").order("plan_number")),
      ]);
      const W = (wos ?? []) as Record<string, unknown>[];
      const rows: Row[] = ((plans ?? []) as Record<string, unknown>[]).filter((p) => !v.machine || p.machine_id === v.machine).map((p) => {
        const X = W.filter((w) => w.plan_id === p.id && w.status !== "cancelled");
        const done = X.filter((w) => ["completed", "closed"].includes(str(w.status)));
        const onTime = done.filter((w) => day(w.completed_at) <= str(w.due_date));
        return { plan: str(p.plan_number), machine: str(p.machine_name), activity: str(p.activity), frequency: frequency(p.frequency), due: X.length, done: done.length, on_time: onTime.length,
          late: done.length - onTime.length, open: X.length - done.length, compliance: pct(onTime.length, X.length), completion: pct(done.length, X.length) };
      }).filter((r) => n(r.due) > 0);
      return { id, title, rows, totals: totals(rows, "Total", "plan", ["due", "done", "on_time", "late", "open"]), note: "Compliance = preventive work orders completed on or before their due date ÷ work orders due in the period.",
        columns: [c("plan", "Plan"), c("machine", "Machine"), c("activity", "Activity"), c("frequency", "Frequency"), c("due", "Due", "number"), c("done", "Done", "number"), c("on_time", "On time", "number"),
          c("late", "Late", "number"), c("open", "Still open", "number"), c("compliance", "Compliance", "percent"), c("completion", "Completion", "percent")] };
    }
    case "maint_pm_schedule": {
      const [{ data: plans }, { data: open }] = await Promise.all([
        allRows(supabase.from("v_maintenance_plans").select("*").eq("is_active", true).order("next_due_date").order("id")),
        allRows(supabase.from("v_maintenance_work_orders").select("plan_id, work_order_number, status, due_date").eq("source", "preventive").in("status", ["open", "assigned", "in_progress", "on_hold"]).order("id")),
      ]);
      const rows: Row[] = ((plans ?? []) as Record<string, unknown>[]).filter((p) => !v.machine || p.machine_id === v.machine).map((p) => {
        const w = ((open ?? []) as Record<string, unknown>[]).find((x) => x.plan_id === p.id);
        return { plan: str(p.plan_number), href: `/maintenance/plans/${p.id}`, machine: str(p.machine_name), activity: str(p.activity),
          frequency: p.frequency === "running_hours" ? `Every ${p.running_hours_interval} running h` : frequency(p.frequency), next: str(p.next_due_date),
          run_since: p.running_hours_since === null ? null : n(p.running_hours_since), last: day(p.last_done_at), responsible: str(p.responsible_name), open_wo: w ? `${w.work_order_number} (${fmt(w.status)})` : "",
          overdue: p.is_overdue ? "Yes" : "", checklist: ((p.checklist as unknown[]) ?? []).length };
      });
      return { id, title, rows, columns: [c("plan", "Plan", "text", "href"), c("machine", "Machine"), c("activity", "Activity"), c("frequency", "Frequency"), c("next", "Next due", "date"), c("run_since", "Running h since last", "number"),
        c("last", "Last done", "date"), c("responsible", "Responsible"), c("open_wo", "Open work order"), c("overdue", "Overdue"), c("checklist", "Checklist items", "number")] };
    }
    case "maint_work_orders": case "maint_technician": {
      const { data } = await allRows(supabase.from("v_maintenance_work_orders").select("*").gte("created_at", fromTs).lte("created_at", toTs).order("created_at").order("id"));
      const W = ((data ?? []) as Record<string, unknown>[]).filter((x) => !v.machine || x.machine_id === v.machine);
      if (id === "maint_work_orders") {
        const rows: Row[] = W.map((x) => ({ number: str(x.work_order_number), href: `/maintenance/work-orders/${x.id}`, created: str(x.created_at), machine: str(x.machine_name), source: woSource[str(x.source)] ?? str(x.source),
          description: str(x.description), priority: str(x.priority), technician: str(x.assigned_to_name), due: str(x.due_date), started: str(x.started_at), completed: str(x.completed_at),
          hours: x.labour_hours === null ? null : n(x.labour_hours), spares: n(x.spare_cost), labour: n(x.labour_cost_effective), external: n(x.external_cost), other: n(x.other_cost), total: n(x.total_cost),
          status: fmt(x.status), overdue: x.is_overdue ? "Yes" : "" }));
        return { id, title, rows, totals: totals(rows, "Total", "number", ["hours", "spares", "labour", "external", "other", "total"]),
          columns: [c("number", "Work order", "text", "href"), c("created", "Created", "datetime"), c("machine", "Machine"), c("source", "Type"), c("description", "Description"), c("priority", "Priority"),
            c("technician", "Technician"), c("due", "Due", "date"), c("started", "Started", "datetime"), c("completed", "Completed", "datetime"), c("hours", "Labour h", "number"),
            c("spares", "Spares", "inr"), c("labour", "Labour", "inr"), c("external", "External", "inr"), c("other", "Other", "inr"), c("total", "Total", "inr"), c("status", "Status"), c("overdue", "Overdue")] };
      }
      const m = new Map<string, Row>(); const reps = new Map<string, number[]>();
      for (const x of W) {
        if (!x.assigned_to) continue;
        const r = m.get(str(x.assigned_to)) ?? { technician: str(x.assigned_to_name), assigned: 0, completed: 0, breakdowns: 0, preventive: 0, hours: 0, open: 0, overdue: 0, _k: str(x.assigned_to) };
        const rep = reps.get(str(x.assigned_to)) ?? []; reps.set(str(x.assigned_to), rep);
        r.assigned = n(r.assigned) + 1;
        if (["completed", "closed"].includes(str(x.status))) { r.completed = n(r.completed) + 1; r.hours = r2(n(r.hours) + n(x.labour_hours)); if (x.started_at && x.completed_at) rep.push((new Date(str(x.completed_at)).getTime() - new Date(str(x.started_at)).getTime()) / 60000); }
        if (["open", "assigned", "in_progress", "on_hold"].includes(str(x.status))) r.open = n(r.open) + 1;
        if (x.is_overdue) r.overdue = n(r.overdue) + 1;
        if (x.source === "breakdown") r.breakdowns = n(r.breakdowns) + 1; if (x.source === "preventive") r.preventive = n(r.preventive) + 1;
        m.set(str(x.assigned_to), r);
      }
      const rows = [...m.values()].map(({ _k, ...r }): Row => { const rp = reps.get(str(_k)) ?? []; return { ...r, avg_minutes: rp.length ? Math.round(rp.reduce((a, b) => a + b, 0) / rp.length) : null }; }).sort((a, b) => n(b.completed) - n(a.completed));
      return { id, title, rows, totals: totals(rows, "Total", "technician", ["assigned", "completed", "breakdowns", "preventive", "hours", "open", "overdue"]),
        columns: [c("technician", "Technician"), c("assigned", "Assigned", "number"), c("completed", "Completed", "number"), c("breakdowns", "Breakdowns", "number"), c("preventive", "Preventive", "number"),
          c("hours", "Labour hours", "number"), c("avg_minutes", "Avg. start → done", "minutes"), c("open", "Open", "number"), c("overdue", "Overdue", "number")] };
    }
    case "maint_spares": {
      const { data } = await allRows(supabase.from("v_maintenance_spare_usage").select("*").gte("created_at", fromTs).lte("created_at", toTs).order("created_at").order("id"));
      const rows: Row[] = ((data ?? []) as Record<string, unknown>[]).filter((x) => (!v.machine || x.machine_id === v.machine) && (!v.material || x.material_id === v.material))
        .map((x) => ({ date: str(x.created_at), part: str(x.material_name), category: str(x.category_name), batch: str(x.lot_number), qty: n(x.quantity), unit: str(x.unit_code), rate: x.rate === null ? null : n(x.rate),
          cost: n(x.cost), machine: str(x.machine_name), wo: str(x.work_order_number), href: `/maintenance/work-orders/${x.work_order_id}`, type: woSource[str(x.source)] ?? str(x.source),
          beyond: x.negative_stock ? "Yes" : "", by: str(x.created_by_name) }));
      return { id, title, rows, totals: totals(rows, "Total", "date", ["cost"]),
        columns: [c("date", "Issued", "datetime"), c("part", "Spare part"), c("category", "Category"), c("batch", "Batch"), c("qty", "Qty", "number"), c("unit", "Unit"), c("rate", "Rate", "inr"), c("cost", "Cost", "inr"),
          c("machine", "Machine"), c("wo", "Work order", "text", "href"), c("type", "Type"), c("beyond", "Beyond stock"), c("by", "By")] };
    }
    case "maint_cost": {
      const { data } = await allRows(supabase.from("v_maintenance_work_orders").select("machine_id, machine_name, source, completed_at, spare_cost, labour_cost_effective, external_cost, other_cost, total_cost")
        .in("status", ["completed", "closed"]).gte("completed_at", fromTs).lte("completed_at", toTs).order("id"));
      const W = ((data ?? []) as Record<string, unknown>[]).filter((x) => !v.machine || x.machine_id === v.machine);
      const m = new Map<string, Row>();
      for (const x of W) {
        const month = day(x.completed_at).slice(0, 7);
        const k = `${x.machine_id}|${month}`;
        const r = m.get(k) ?? { machine: str(x.machine_name), month, spares: 0, labour: 0, external: 0, other: 0, breakdown: 0, preventive: 0, request: 0, total: 0 };
        r.spares = r2(n(r.spares) + n(x.spare_cost)); r.labour = r2(n(r.labour) + n(x.labour_cost_effective)); r.external = r2(n(r.external) + n(x.external_cost)); r.other = r2(n(r.other) + n(x.other_cost));
        r.total = r2(n(r.total) + n(x.total_cost));
        const key = x.source === "breakdown" ? "breakdown" : x.source === "preventive" ? "preventive" : "request"; r[key] = r2(n(r[key]) + n(x.total_cost));
        m.set(k, r);
      }
      const rows = [...m.values()].sort((a, b) => str(a.month).localeCompare(str(b.month)) || n(b.total) - n(a.total));
      return { id, title, rows, totals: totals(rows, "Total", "machine", ["spares", "labour", "external", "other", "breakdown", "preventive", "request", "total"]),
        note: "Work orders completed in the period. Spares at the batch rate they were issued from; labour at the entered cost or labour hours × the labour rate setting.",
        columns: [c("machine", "Machine"), c("month", "Month"), c("spares", "Spares", "inr"), c("labour", "Labour", "inr"), c("external", "External", "inr"), c("other", "Other", "inr"),
          c("breakdown", "Breakdown work", "inr"), c("preventive", "Preventive work", "inr"), c("request", "Other requests", "inr"), c("total", "Total", "inr")] };
    }
    case "maint_machine_history": {
      const { data } = await allRows(supabase.from("v_machine_maintenance_history").select("*").gte("at", fromTs).lte("at", toTs).order("at").order("record_id"));
      const { data: ms } = await supabase.from("machines").select("id, machine_name");
      const name = new Map(((ms ?? []) as Record<string, unknown>[]).map((m) => [str(m.id), str(m.machine_name)]));
      const rows: Row[] = ((data ?? []) as Record<string, unknown>[]).filter((x) => !v.machine || x.machine_id === v.machine).map((x) => ({ machine: name.get(str(x.machine_id)) ?? "", at: str(x.at), kind: fmt(x.kind),
        reference: str(x.reference), href: x.kind === "breakdown" ? `/maintenance/breakdowns/${x.record_id}` : `/maintenance/work-orders/${x.record_id}`, description: str(x.description), person: str(x.person),
        minutes: x.minutes === null ? null : n(x.minutes), cost: n(x.cost), status: fmt(x.status) }));
      return { id, title, rows, totals: totals(rows, "Total", "machine", ["minutes", "cost"]),
        columns: [c("machine", "Machine"), c("at", "When", "datetime"), c("kind", "Type"), c("reference", "Reference", "text", "href"), c("description", "Description"), c("person", "Technician"),
          c("minutes", "Downtime", "minutes"), c("cost", "Cost", "inr"), c("status", "Status")] };
    }
  }
  return { id, title, rows: [], columns: [] };
}
