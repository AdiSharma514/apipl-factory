import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, istDayStart, todayIst } from "@/lib/planning/time";
import type { ProductionEntryRow, UtilisationRow, WipRow } from "./types";

import { buildFgReport } from "@/lib/fg/reports";
import { reportTabs, textFilterKeys, type ColType, type ReportColumn, type ReportData, type ReportFilters, type ReportTab } from "./report-meta";
import { allRows } from "@/lib/supabase/all-rows";
export { reportTabs };
export type { ColType, ReportColumn, ReportData, ReportFilters, ReportTab };

const n = (v: unknown) => Number(v ?? 0);
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
const hours = (min: unknown) => Math.round((n(min) / 60) * 100) / 100;

async function loadEntries(supabase: SupabaseClient, f: ReportFilters) {
  let q = supabase.from("v_production_entries")
    .select("entry_date, shift_id, shift_code, shift_name, machine_id, machine_code, machine_name, job_number, production_job_id, customer_name, gross_quantity, rejected_quantity, accepted_quantity, entry_type")
    .eq("entry_status", "posted").gte("entry_date", f.from).lte("entry_date", f.to).order("id");
  if (f.machine) q = q.eq("machine_id", f.machine);
  if (f.shift) q = q.eq("shift_id", f.shift);
  if (f.customer) q = q.eq("customer_code", f.customer);
  const { data } = await allRows(q, 20000);
  return (data ?? []) as Pick<ProductionEntryRow, "entry_date" | "shift_id" | "shift_code" | "shift_name" | "machine_id" | "machine_code" | "machine_name" | "job_number" | "production_job_id" | "customer_name" | "gross_quantity" | "rejected_quantity" | "accepted_quantity" | "entry_type">[];
}

function groupSum<T>(rows: T[], key: (r: T) => string, init: (r: T) => Record<string, string | number | null>) {
  const m = new Map<string, Record<string, string | number | null> & { _g: number; _r: number; _a: number; _n: number }>();
  for (const r of rows) {
    const k = key(r);
    const cur = m.get(k) ?? { ...init(r), _g: 0, _r: 0, _a: 0, _n: 0 };
    const e = r as unknown as { gross_quantity: number; rejected_quantity: number; accepted_quantity: number; entry_type: string };
    cur._g += n(e.gross_quantity); cur._r += n(e.rejected_quantity); cur._a += n(e.accepted_quantity); if (e.entry_type === "production") cur._n += 1;
    m.set(k, cur);
  }
  return [...m.values()].map(({ _g, _r, _a, _n, ...rest }): Record<string, string | number | null> => ({ ...rest, entries: _n, gross: _g, rejected: _r, accepted: _a, rejection_pct: pct(_r, _g) }));
}

const qtyCols: ReportColumn[] = [
  { key: "entries", label: "Entries", type: "number" },
  { key: "gross", label: "Gross", type: "number" },
  { key: "rejected", label: "Rejected", type: "number" },
  { key: "accepted", label: "Accepted", type: "number" },
  { key: "rejection_pct", label: "Rejection %", type: "percent" },
];
function qtyTotals(rows: Record<string, string | number | null>[], label: Record<string, string>) {
  const g = rows.reduce((s, r) => s + n(r.gross), 0), r = rows.reduce((s, x) => s + n(x.rejected), 0);
  return { ...label, entries: rows.reduce((s, x) => s + n(x.entries), 0), gross: g, rejected: r, accepted: rows.reduce((s, x) => s + n(x.accepted), 0), rejection_pct: pct(r, g) };
}

export async function buildReport(supabase: SupabaseClient, tab: ReportTab, f: ReportFilters): Promise<ReportData> {
  if (reportTabs.find((t) => t.id === tab)?.group === "fg") return buildFgReport(supabase, tab, f);
  const period = `${f.from} to ${f.to}`;
  if (tab === "daily") {
    const rows = groupSum(await loadEntries(supabase, f), (e) => `${e.entry_date}|${e.machine_code}`, (e) => ({ date: e.entry_date, machine: e.machine_name }))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.machine).localeCompare(String(b.machine)));
    return { tab, title: `Daily production report · ${period}`, rows, totals: qtyTotals(rows, { date: "Total" }),
      columns: [{ key: "date", label: "Date", type: "date" }, { key: "machine", label: "Machine", type: "text" }, ...qtyCols] };
  }
  if (tab === "shift") {
    const rows = groupSum(await loadEntries(supabase, f), (e) => `${e.entry_date}|${e.shift_code}|${e.machine_code}`,
      (e) => ({ date: e.entry_date, shift: e.shift_name ?? "No shift", machine: e.machine_name }))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.shift).localeCompare(String(b.shift)) || String(a.machine).localeCompare(String(b.machine)));
    return { tab, title: `Shift-wise production · ${period}`, rows, totals: qtyTotals(rows, { date: "Total" }),
      columns: [{ key: "date", label: "Shift date", type: "date" }, { key: "shift", label: "Shift", type: "text" }, { key: "machine", label: "Machine", type: "text" }, ...qtyCols],
      note: "Night shift output after midnight is counted on the date the shift started." };
  }
  if (tab === "machine") {
    const { data, error } = await supabase.rpc("report_machine_utilisation", {
      p_from: istDayStart(f.from).toISOString(), p_to: istDayStart(addDays(f.to, 1)).toISOString(),
    });
    if (error) throw new Error(error.message);
    const rows = ((data ?? []) as UtilisationRow[]).filter((r) => !f.machine || r.machine_id === f.machine).map((r) => ({
      machine: r.machine_name, department: r.department,
      running_h: hours(r.running_minutes), idle_h: hours(n(r.idle_minutes) + n(r.planned_minutes)), changeover_h: hours(r.changeover_minutes),
      stopped_h: hours(r.stopped_minutes), breakdown_h: hours(r.breakdown_minutes), maintenance_h: hours(r.maintenance_minutes),
      utilisation_pct: n(r.utilisation_pct), breakdowns: n(r.breakdown_count),
      entries: n(r.entry_count), gross: n(r.gross_quantity), rejected: n(r.rejected_quantity), accepted: n(r.accepted_quantity),
      rejection_pct: pct(n(r.rejected_quantity), n(r.gross_quantity)),
    }));
    const sum = (k: string) => Math.round(rows.reduce((s, r) => s + n((r as Record<string, unknown>)[k]), 0) * 100) / 100;
    const totalH = sum("running_h") + sum("idle_h") + sum("changeover_h") + sum("stopped_h") + sum("breakdown_h") + sum("maintenance_h");
    return { tab, title: `Machine-wise report · ${period}`, rows,
      totals: { machine: "Total", running_h: sum("running_h"), idle_h: sum("idle_h"), changeover_h: sum("changeover_h"), stopped_h: sum("stopped_h"),
        breakdown_h: sum("breakdown_h"), maintenance_h: sum("maintenance_h"), utilisation_pct: pct(sum("running_h"), totalH), breakdowns: sum("breakdowns"),
        entries: sum("entries"), gross: sum("gross"), rejected: sum("rejected"), accepted: sum("accepted"), rejection_pct: pct(sum("rejected"), sum("gross")) },
      columns: [
        { key: "machine", label: "Machine", type: "text" }, { key: "department", label: "Department", type: "text" },
        { key: "running_h", label: "Running h", type: "hours" }, { key: "idle_h", label: "Idle / planned h", type: "hours" },
        { key: "changeover_h", label: "Changeover h", type: "hours" }, { key: "stopped_h", label: "Stopped h", type: "hours" },
        { key: "breakdown_h", label: "Breakdown h", type: "hours" }, { key: "maintenance_h", label: "Maintenance h", type: "hours" },
        { key: "utilisation_pct", label: "Utilisation %", type: "percent" }, { key: "breakdowns", label: "Breakdowns", type: "number" },
        ...qtyCols,
      ],
      note: "Hours come from the machine status history (time in each status within the period, up to now). Utilisation = running ÷ time covered." };
  }
  if (tab === "job") {
    const entries = await loadEntries(supabase, f);
    const active = new Set(entries.map((e) => e.production_job_id));
    let jq = supabase.from("v_production_jobs")
      .select("id, job_number, status, priority, customer_name, customer_code, product_code, product_name, planned_quantity, accepted_quantity, pending_quantity, delivery_date, actual_start_at, actual_completion_at, is_delayed")
      .in("status", ["planned", "partially_started", "in_production", "on_hold", "completed"]).order("job_number").order("id");
    if (f.customer) jq = jq.eq("customer_code", f.customer);
    const { data: jobs } = await allRows(jq, 3000);
    const list = ((jobs ?? []) as Record<string, unknown>[]).filter((j) => active.has(String(j.id)) || j.status !== "completed");
    const ids = list.map((j) => String(j.id));
    const { data: ops } = ids.length
      ? await allRows(supabase.from("v_job_operations").select("production_job_id, operation_sequence, process_name, accepted_quantity, rejected_quantity, status").in("production_job_id", ids).not("status", "in", "(cancelled,skipped)").order("operation_sequence").order("id"))
      : { data: [] };
    const opsBy = new Map<string, { s: string; rej: number }>();
    for (const o of (ops ?? []) as { production_job_id: string; operation_sequence: number; process_name: string; accepted_quantity: number; rejected_quantity: number; status: string }[]) {
      const cur = opsBy.get(o.production_job_id) ?? { s: "", rej: 0 };
      cur.s += `${cur.s ? " → " : ""}${o.process_name} ${Number(o.accepted_quantity).toLocaleString("en-IN")}${o.status === "completed" ? "✓" : ""}`;
      cur.rej += n(o.rejected_quantity);
      opsBy.set(o.production_job_id, cur);
    }
    const periodBy = new Map<string, number>();
    for (const e of entries) periodBy.set(e.production_job_id, (periodBy.get(e.production_job_id) ?? 0) + n(e.accepted_quantity));
    const rows = list.map((j) => ({
      job: String(j.job_number), customer: String(j.customer_name ?? ""), product: String(j.product_name ?? j.product_code ?? "Custom sheet"),
      status: String(j.status).replace(/_/g, " "), planned: n(j.planned_quantity), final_accepted: n(j.accepted_quantity), pending: n(j.pending_quantity),
      completion_pct: pct(n(j.accepted_quantity), n(j.planned_quantity)), rejected_all_ops: opsBy.get(String(j.id))?.rej ?? 0,
      accepted_in_period: periodBy.get(String(j.id)) ?? 0, delivery: (j.delivery_date as string) ?? null,
      delayed: j.is_delayed ? "Yes" : "", route: opsBy.get(String(j.id))?.s ?? "",
    }));
    return { tab, title: `Job-wise production · ${period}`, rows,
      columns: [
        { key: "job", label: "Job", type: "text" }, { key: "customer", label: "Customer", type: "text" }, { key: "product", label: "Product", type: "text" },
        { key: "status", label: "Status", type: "text" }, { key: "planned", label: "Planned", type: "number" }, { key: "final_accepted", label: "Accepted (final op)", type: "number" },
        { key: "pending", label: "Pending", type: "number" }, { key: "completion_pct", label: "Done %", type: "percent" },
        { key: "rejected_all_ops", label: "Rejected (all ops)", type: "number" }, { key: "accepted_in_period", label: "Accepted in period", type: "number" },
        { key: "delivery", label: "Delivery", type: "date" }, { key: "delayed", label: "Delayed", type: "text" }, { key: "route", label: "Accepted by operation", type: "text" },
      ] };
  }
  // WIP & ageing (current position; the period does not apply)
  let wq = supabase.from("v_wip_balances").select("*").or("input_balance.gt.0,output_balance.gt.0").order("job_number").order("operation_sequence").order("job_operation_id");
  if (f.customer) wq = wq.eq("customer_code", f.customer);
  const [{ data }, mRes] = await Promise.all([allRows(wq, 5000), supabase.from("machines").select("machine_code, machine_name")]);
  const mNames = new Map((mRes.data ?? []).map((m) => [m.machine_code as string, m.machine_name as string]));
  const rows = ((data ?? []) as WipRow[]).map((r) => ({
    job: r.job_number, customer: r.customer_name, product: r.product_name, process: `${r.operation_sequence}. ${r.process_name}`,
    machine: (r.machine_code && mNames.get(r.machine_code)) || r.machine_code, waiting: n(r.input_balance), ready_to_move: n(r.output_balance), total: n(r.total_wip),
    next: r.next_process_name ?? "last step", age_days: r.age_days === null ? null : n(r.age_days),
    age_bucket: r.age_days === null ? "" : n(r.age_days) < 1 ? "< 1 day" : n(r.age_days) < 3 ? "1–3 days" : n(r.age_days) < 7 ? "3–7 days" : "> 7 days",
  }));
  return { tab, title: "WIP & ageing (current)", rows,
    totals: { job: "Total", waiting: rows.reduce((s, r) => s + r.waiting, 0), ready_to_move: rows.reduce((s, r) => s + r.ready_to_move, 0), total: rows.reduce((s, r) => s + r.total, 0) },
    columns: [
      { key: "job", label: "Job", type: "text" }, { key: "customer", label: "Customer", type: "text" }, { key: "product", label: "Product", type: "text" },
      { key: "process", label: "Process", type: "text" }, { key: "machine", label: "Machine", type: "text" },
      { key: "waiting", label: "Waiting", type: "number" }, { key: "ready_to_move", label: "Ready to move", type: "number" }, { key: "total", label: "Total WIP", type: "number" },
      { key: "next", label: "Next process", type: "text" }, { key: "age_days", label: "Age (days)", type: "number" }, { key: "age_bucket", label: "Ageing", type: "text" },
    ],
    note: "Current position from the WIP ledger. Age = time since the oldest quantity still waiting arrived (first in, first out)." };
}

const ymd = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);

/** Report tab + filters from the URL (validated; defaults to the last 7 days). */
export function parseFilters(sp: Record<string, string | undefined>): { tab: ReportTab; f: ReportFilters } {
  const tab = (reportTabs.some((t) => t.id === sp.tab) ? sp.tab : "daily") as ReportTab;
  const to = ymd(sp.to) ?? todayIst();
  const from = ymd(sp.from) ?? addDays(to, -6);
  return {
    tab,
    f: {
      from: from > to ? to : from, to, machine: uuid(sp.machine), shift: uuid(sp.shift),
      customer: sp.customer && /^[A-Z0-9_/-]{1,20}$/.test(sp.customer) ? sp.customer : undefined,
      ...Object.fromEntries(textFilterKeys.map((k) => [k, sp[k]?.trim().slice(0, 60) || undefined])),
    },
  };
}
