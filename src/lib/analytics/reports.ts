import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { analyticsQs, type AFilters, type FilterKey } from "./filters";
import { analytics } from "./queries";
import { buildPurchaseReport, purchaseReports } from "@/lib/purchase/reports";
import { buildSalesReport, salesReports } from "@/lib/sales/reports";
import { buildQualityReport, qualityReports } from "@/lib/quality/reports";
import {
  downtimeCategoryLabels, downtimeKindLabels, layerNames, materialCategoryLabels,
  type AlertRow, type BottleneckRow, type CustomerRow, type DowntimeEvent, type FactRow, type FulfilmentRow, type JobProgressRow, type MachinePerfRow,
  type MaterialUsageRow, type PaperRow, type SummaryRow, type TripRow,
} from "./meta";
import { allRows } from "@/lib/supabase/all-rows";

/** Management reports (18 analytics + 15 purchase / inventory). Same database functions as the analytics screens, so the numbers match. */
export type MgmtCol = { key: string; label: string; type: "text" | "number" | "percent" | "hours" | "date" | "datetime" | "inr" | "minutes"; link?: string; decimals?: number };
export interface MgmtReport { id: string; title: string; columns: MgmtCol[]; rows: Record<string, string | number | boolean | null>[]; totals?: Record<string, string | number | null>; note?: string }

const PROD = ["analytics.production", "analytics.control_tower"];
export const mgmtReports: { id: string; label: string; description: string; any: string[]; filters: FilterKey[]; current?: boolean }[] = [
  { id: "daily_production", label: "Daily production", description: "Planned, gross, accepted, rejected and rework per day and machine.", any: PROD, filters: ["machine", "process", "shift", "customer", "product", "job"] },
  { id: "monthly_production", label: "Monthly production", description: "Month-wise production totals, achievement and rejection.", any: PROD, filters: ["machine", "process", "shift", "customer", "product"] },
  { id: "machine_efficiency", label: "Machine efficiency", description: "Availability, performance, quality and OEE per machine.", any: PROD, filters: ["machine", "process", "shift"] },
  { id: "machine_downtime", label: "Machine downtime", description: "Every downtime entry overlapping the period with minutes in production time.", any: PROD, filters: ["machine", "process", "shift", "job"] },
  { id: "rejection_analysis", label: "Rejection analysis", description: "Gross, rejected and rework per job and machine, with rejection %.", any: PROD, filters: ["machine", "process", "shift", "customer", "product", "job"] },
  { id: "wip_summary", label: "WIP summary", description: "Current WIP waiting and ready to move at every process.", any: PROD, filters: ["process", "customer", "product", "job"], current: true },
  { id: "job_completion", label: "Job completion", description: "Planned vs accepted, current operation, completion % and delay per job.", any: [...PROD, "analytics.orders"], filters: ["machine", "process", "customer", "product", "job"] },
  { id: "order_fulfilment", label: "Customer order fulfilment", description: "Ordered, produced, FG, reserved, loaded, dispatched and fulfilment % per order line.", any: ["analytics.orders", "analytics.dispatch", "analytics.control_tower"], filters: ["customer", "product"] },
  { id: "fg_stock", label: "FG stock", description: "Finished goods in store by lot with available, reserved, loading, hold and age (current).", any: ["analytics.dispatch", "analytics.control_tower"], filters: ["customer", "product", "job"], current: true },
  { id: "dispatch_performance", label: "Dispatch performance", description: "Vehicle trips: planned vs loaded, loading time, wait and utilisation.", any: ["analytics.dispatch", "analytics.control_tower"], filters: ["customer", "product", "vehicle", "transporter"] },
  { id: "material_consumption", label: "Raw material consumption", description: "Issued, consumed, returned and wasted per material and job.", any: ["analytics.materials", "materials.view", "analytics.control_tower"], filters: ["category", "customer", "product", "job", "machine"] },
  { id: "paper_consumption", label: "Paper consumption", description: "Theoretical vs actual kraft paper per job, layer-wise, with wastage %.", any: ["analytics.materials", "analytics.production", "analytics.control_tower"], filters: ["customer", "product", "job"] },
  { id: "estimated_costing", label: "Estimated costing", description: "Current estimate per job with cost breakup.", any: ["costing.view"], filters: ["customer", "product", "job"], current: true },
  { id: "actual_costing", label: "Actual costing", description: "Current actual cost per job and per accepted box, with missing inputs.", any: ["costing.view"], filters: ["customer", "product", "job"], current: true },
  { id: "cost_variance", label: "Cost variance", description: "Estimated vs actual per box with material, conversion and overhead variance.", any: ["costing.view"], filters: ["customer", "product", "job"], current: true },
  { id: "customer_performance", label: "Customer performance", description: "Orders, production, dispatch, lead time, on-time % and rejection per customer.", any: ["analytics.orders", "analytics.dispatch", "analytics.control_tower"], filters: ["customer", "product"] },
  { id: "bottleneck", label: "Production bottleneck", description: "WIP, waiting, processing time, availability and delays per process.", any: PROD, filters: ["process", "customer", "product", "job"] },
  { id: "exceptions", label: "Management exceptions", description: "Alerts raised in the period with status, owner and resolution.", any: ["alerts.view"], filters: [] },
  // Phase 6: purchase & raw material inventory
  ...purchaseReports.map(({ group: _g, ...r }) => r),
  // Phase 7: sales
  ...salesReports,
  // Phase 8: quality and maintenance
  ...qualityReports,
];

const n = (v: unknown) => Number(v ?? 0);
const pct = (a: number, b: number, d = 1) => (b > 0 ? Math.round((a / b) * 100 * 10 ** d) / 10 ** d : null);
const sumBy = <T,>(rows: T[], f: (r: T) => unknown) => rows.reduce((s, r) => s + n(f(r)), 0);
const dayQs = (f: AFilters, from: string, to: string, extra: Record<string, string | null> = {}) => analyticsQs({ ...f, preset: "custom", from, to }, extra);

export async function buildMgmtReport(supabase: SupabaseClient, id: string, f: AFilters): Promise<MgmtReport> {
  const meta = mgmtReports.find((r) => r.id === id)!;
  if (purchaseReports.some((r) => r.id === id)) return buildPurchaseReport(supabase, id, f);
  if (salesReports.some((r) => r.id === id)) return buildSalesReport(supabase, id, f);
  if (qualityReports.some((r) => r.id === id)) return buildQualityReport(supabase, id, f);
  const only = meta.filters;
  switch (id) {
    case "daily_production": {
      const [facts, plan] = await Promise.all([analytics<FactRow>(supabase, "analytics_production_facts", f, { only }),
        analytics<{ day: string; machine_id: string; planned: number }>(supabase, "analytics_planned_by_day", f, { only })]);
      const m = new Map<string, Record<string, string | number | null>>();
      for (const x of facts) {
        const k = `${x.entry_date}|${x.machine_id}`;
        const r = m.get(k) ?? { date: x.entry_date, machine: x.machine_name, href: `/analytics/production?${dayQs(f, x.entry_date, x.entry_date, { machine: x.machine_id, tab: "jobs" })}`, planned: 0, gross: 0, accepted: 0, rejected: 0, rework: 0, entries: 0 };
        r.gross = n(r.gross) + n(x.gross); r.accepted = n(r.accepted) + n(x.accepted); r.rejected = n(r.rejected) + n(x.rejected); r.rework = n(r.rework) + n(x.rework); r.entries = n(r.entries) + n(x.entries);
        m.set(k, r);
      }
      for (const p of plan) { const k = `${p.day}|${p.machine_id}`; const r = m.get(k); if (r) r.planned = Math.round(n(r.planned) + n(p.planned)); }
      const rows = [...m.values()].map((r): Record<string, string | number | null> => ({ ...r, rej: pct(n(r.rejected), n(r.gross), 2), ach: pct(n(r.accepted), n(r.planned)) }))
        .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.machine).localeCompare(String(b.machine)));
      return { id, title: "Daily production report", rows,
        totals: { date: "Total", planned: sumBy(rows, (r) => r.planned), gross: sumBy(rows, (r) => r.gross), accepted: sumBy(rows, (r) => r.accepted), rejected: sumBy(rows, (r) => r.rejected),
          rework: sumBy(rows, (r) => r.rework), entries: sumBy(rows, (r) => r.entries), rej: pct(sumBy(rows, (r) => r.rejected), sumBy(rows, (r) => r.gross), 2), ach: pct(sumBy(rows, (r) => r.accepted), sumBy(rows, (r) => r.planned)) },
        columns: [{ key: "date", label: "Shift date", type: "date", link: "href" }, { key: "machine", label: "Machine", type: "text" }, { key: "planned", label: "Planned", type: "number" },
          { key: "gross", label: "Gross", type: "number" }, { key: "accepted", label: "Accepted", type: "number" }, { key: "rejected", label: "Rejected", type: "number" },
          { key: "rework", label: "Rework", type: "number" }, { key: "rej", label: "Rejection %", type: "percent", decimals: 2 }, { key: "ach", label: "Achievement %", type: "percent" }, { key: "entries", label: "Entries", type: "number" }],
        note: "Machine rows show only machines with production; planned quantity of machines without production is in the monthly report and the production screen." };
    }
    case "monthly_production": {
      const rows = (await analytics<SummaryRow>(supabase, "analytics_production_summary", f, { only, extra: { p_grain: "month" } })).map((r) => ({
        month: r.period_start, href: `/analytics/production?${dayQs(f, r.period_start, r.period_end)}`, planned: n(r.planned), gross: n(r.gross), accepted: n(r.accepted), rejected: n(r.rejected),
        rework: n(r.rework), finished: n(r.finished_output), ach: r.achievement_pct, rej: r.rejection_pct }));
      return { id, title: "Monthly production report", rows,
        totals: { month: "Total", planned: sumBy(rows, (r) => r.planned), gross: sumBy(rows, (r) => r.gross), accepted: sumBy(rows, (r) => r.accepted), rejected: sumBy(rows, (r) => r.rejected),
          rework: sumBy(rows, (r) => r.rework), finished: sumBy(rows, (r) => r.finished), ach: pct(sumBy(rows, (r) => r.accepted), sumBy(rows, (r) => r.planned)), rej: pct(sumBy(rows, (r) => r.rejected), sumBy(rows, (r) => r.gross), 2) },
        columns: [{ key: "month", label: "Month (from)", type: "date", link: "href" }, { key: "planned", label: "Planned", type: "number" }, { key: "gross", label: "Gross", type: "number" },
          { key: "accepted", label: "Accepted", type: "number" }, { key: "rejected", label: "Rejected", type: "number" }, { key: "rework", label: "Rework", type: "number" },
          { key: "finished", label: "Finished output", type: "number" }, { key: "ach", label: "Achievement %", type: "percent" }, { key: "rej", label: "Rejection %", type: "percent", decimals: 2 }],
        note: "Accepted and gross are operation output on all machines; finished output counts accepted pieces at each job's last operation." };
    }
    case "machine_efficiency": {
      const rows = (await analytics<MachinePerfRow>(supabase, "analytics_machine_performance", f, { only })).map((r) => ({
        machine: r.machine_name, href: `/analytics/machines?${analyticsQs(f, { machine: r.machine_id })}`, process: r.process_name,
        planned_h: n(r.planned_minutes) / 60, running_h: n(r.operating_minutes) / 60, down_h: n(r.downtime_minutes) / 60, breakdowns: n(r.breakdown_count),
        a: r.availability_pct, p: r.performance_pct, q: r.quality_pct, oee: r.oee_pct, rate: r.rate_per_hour, ideal: r.ideal_rate_per_hour, accepted: n(r.accepted), rej: pct(n(r.rejected), n(r.gross), 2), note: r.oee_note }));
      return { id, title: "Machine efficiency report", rows,
        columns: [{ key: "machine", label: "Machine", type: "text", link: "href" }, { key: "process", label: "Process", type: "text" }, { key: "planned_h", label: "Planned h", type: "hours" },
          { key: "running_h", label: "Running h", type: "hours" }, { key: "down_h", label: "Downtime h", type: "hours" }, { key: "breakdowns", label: "Breakdowns", type: "number" },
          { key: "a", label: "Availability %", type: "percent" }, { key: "p", label: "Performance %", type: "percent" }, { key: "q", label: "Quality %", type: "percent" }, { key: "oee", label: "OEE %", type: "percent" },
          { key: "rate", label: "Pieces / running h", type: "number", decimals: 0 }, { key: "ideal", label: "Ideal / h", type: "number", decimals: 0 }, { key: "accepted", label: "Accepted", type: "number" },
          { key: "rej", label: "Rejection %", type: "percent", decimals: 2 }, { key: "note", label: "OEE note", type: "text" }],
        note: "OEE is blank (Insufficient data) where an ideal cycle time is not configured or a component cannot be calculated." };
    }
    case "machine_downtime": {
      const rows = (await analytics<DowntimeEvent>(supabase, "analytics_downtime_events", f, { only })).map((e) => ({
        number: e.downtime_number, href: `/analytics/downtime?${analyticsQs(f, { machine: e.machine_id })}`, machine: e.machine_name ?? e.machine_code, process: e.process_name,
        kind: downtimeKindLabels[e.kind] ?? e.kind, category: e.category ? downtimeCategoryLabels[e.category] ?? e.category : "", reason: e.reason, started: e.started_at, ended: e.ended_at,
        in_period: n(e.minutes_in_period), total: n(e.total_minutes), shift: e.shift_code, job: e.job_number, resolution: e.is_open ? "OPEN" : e.resolution }));
      return { id, title: "Machine downtime report", rows,
        totals: { number: "Total", in_period: sumBy(rows, (r) => r.in_period), total: sumBy(rows, (r) => r.total) },
        columns: [{ key: "number", label: "Number", type: "text", link: "href" }, { key: "machine", label: "Machine", type: "text" }, { key: "process", label: "Process", type: "text" },
          { key: "kind", label: "Type", type: "text" }, { key: "category", label: "Category", type: "text" }, { key: "reason", label: "Reason", type: "text" },
          { key: "started", label: "Started", type: "datetime" }, { key: "ended", label: "Ended", type: "datetime" }, { key: "in_period", label: "Minutes in period", type: "number", decimals: 0 },
          { key: "total", label: "Total minutes", type: "number", decimals: 0 }, { key: "shift", label: "Shift", type: "text" }, { key: "job", label: "Job", type: "text" }, { key: "resolution", label: "Resolution", type: "text" }] };
    }
    case "rejection_analysis": {
      const facts = await analytics<FactRow>(supabase, "analytics_production_facts", f, { only });
      const m = new Map<string, Record<string, string | number | null>>();
      for (const x of facts) {
        const k = `${x.production_job_id}|${x.machine_id}|${x.process_id}`;
        const r = m.get(k) ?? { job: x.job_number, href: `/analytics/quality?${analyticsQs(f, { job: x.production_job_id })}`, customer: x.customer_name, product: x.product_name ?? x.product_code ?? "Custom sheet",
          machine: x.machine_name, process: x.process_name, gross: 0, accepted: 0, rejected: 0, rework: 0 };
        r.gross = n(r.gross) + n(x.gross); r.accepted = n(r.accepted) + n(x.accepted); r.rejected = n(r.rejected) + n(x.rejected); r.rework = n(r.rework) + n(x.rework);
        m.set(k, r);
      }
      const rows = [...m.values()].map((r): Record<string, string | number | null> => ({ ...r, rej: pct(n(r.rejected), n(r.gross), 2) })).sort((a, b) => n(b.rej) - n(a.rej));
      return { id, title: "Rejection analysis report", rows,
        totals: { job: "Total", gross: sumBy(rows, (r) => r.gross), accepted: sumBy(rows, (r) => r.accepted), rejected: sumBy(rows, (r) => r.rejected), rework: sumBy(rows, (r) => r.rework), rej: pct(sumBy(rows, (r) => r.rejected), sumBy(rows, (r) => r.gross), 2) },
        columns: [{ key: "job", label: "Job", type: "text", link: "href" }, { key: "customer", label: "Customer", type: "text" }, { key: "product", label: "Product", type: "text" },
          { key: "machine", label: "Machine", type: "text" }, { key: "process", label: "Process", type: "text" }, { key: "gross", label: "Gross", type: "number" }, { key: "accepted", label: "Accepted", type: "number" },
          { key: "rejected", label: "Rejected", type: "number" }, { key: "rework", label: "Rework", type: "number" }, { key: "rej", label: "Rejection %", type: "percent", decimals: 2 }],
        note: "Rework is shown as recorded; rejected quantity is not assumed to be scrap." };
    }
    case "wip_summary":
    case "bottleneck": {
      const rows = (await analytics<BottleneckRow>(supabase, "analytics_bottlenecks", f, { only })).map((r) => ({
        process: r.process_name, href: `/analytics/production?${analyticsQs(f, { tab: "jobs", process: r.process_id })}`, waiting: n(r.wip_waiting), ready: n(r.wip_ready), total: n(r.wip_total),
        jobs: n(r.jobs_waiting), wait_now: r.avg_current_wait_hours, oldest: r.max_current_wait_hours, wait_hist: r.avg_wait_hours, proc: r.avg_processing_hours,
        avail: r.availability_pct, rate: r.rate_per_hour, delayed: n(r.delayed_operations), unassigned: n(r.waiting_assignment), material: n(r.waiting_material), quality: n(r.waiting_quality),
        status: r.status.replace(/_/g, " "), reason: r.status_reason }));
      if (id === "wip_summary") return { id, title: "WIP summary report (current)", rows,
        totals: { process: "Total", waiting: sumBy(rows, (r) => r.waiting), ready: sumBy(rows, (r) => r.ready), total: sumBy(rows, (r) => r.total) },
        columns: [{ key: "process", label: "Process", type: "text", link: "href" }, { key: "waiting", label: "Waiting", type: "number" }, { key: "ready", label: "Ready to move", type: "number" },
          { key: "total", label: "Total WIP", type: "number" }, { key: "jobs", label: "Jobs waiting", type: "number" }, { key: "wait_now", label: "Avg waiting h", type: "hours" }, { key: "oldest", label: "Oldest h", type: "hours" }, { key: "status", label: "Status", type: "text" }],
        note: "WIP at different processes are different pieces; the total is pieces in process, not production." };
      return { id, title: "Production bottleneck report", rows,
        columns: [{ key: "process", label: "Process", type: "text", link: "href" }, { key: "total", label: "WIP", type: "number" }, { key: "wait_now", label: "Waiting now (avg h)", type: "hours" },
          { key: "wait_hist", label: "Avg wait before start h", type: "hours" }, { key: "proc", label: "Avg processing h", type: "hours" }, { key: "avail", label: "Availability %", type: "percent" },
          { key: "rate", label: "Pieces / h", type: "number", decimals: 0 }, { key: "delayed", label: "Ops past schedule", type: "number" }, { key: "unassigned", label: "Waiting for machine", type: "number" },
          { key: "material", label: "Stopped for material", type: "number" }, { key: "quality", label: "Waiting for QC", type: "number" }, { key: "status", label: "Status", type: "text" }, { key: "reason", label: "Why", type: "text" }] };
    }
    case "job_completion": {
      const rows = (await analytics<JobProgressRow>(supabase, "analytics_job_progress", f, { only })).map((j) => ({
        job: j.job_number, href: `/planning/jobs/${j.production_job_id}`, customer: j.customer_name, product: j.product_name ?? j.product_code ?? "Custom sheet", order: j.order_number, status: j.status.replace(/_/g, " "),
        planned: n(j.planned_quantity), accepted: n(j.accepted_quantity), rejected: n(j.rejected_quantity), current: j.current_operation, done: j.completion_pct,
        expected: j.expected_completion_at, delivery: j.delivery_date, completed: j.actual_completion_at, delay: n(j.delay_days) }));
      return { id, title: "Job completion report", rows,
        columns: [{ key: "job", label: "Job", type: "text", link: "href" }, { key: "customer", label: "Customer", type: "text" }, { key: "product", label: "Product", type: "text" }, { key: "order", label: "Order", type: "text" },
          { key: "status", label: "Status", type: "text" }, { key: "planned", label: "Planned", type: "number" }, { key: "accepted", label: "Accepted (last op)", type: "number" },
          { key: "rejected", label: "Rejected (all ops)", type: "number" }, { key: "current", label: "Current operation", type: "text" }, { key: "done", label: "Completion %", type: "percent" },
          { key: "expected", label: "Expected completion", type: "datetime" }, { key: "delivery", label: "Delivery", type: "date" }, { key: "completed", label: "Completed", type: "datetime" }, { key: "delay", label: "Delay days", type: "number" }] };
    }
    case "order_fulfilment": {
      const rows = (await analytics<FulfilmentRow>(supabase, "analytics_order_fulfilment", f, { only })).map((i) => ({
        order: i.order_number, href: `/planning/orders/${i.sales_order_id}`, po: i.customer_po_number, customer: i.customer_name, product: i.product_name ?? i.product_code ?? "Custom sheet", delivery: i.delivery_date,
        ordered: n(i.ordered_quantity), produced: n(i.produced_quantity), fg: n(i.fg_available), reserved: n(i.reserved), loaded: n(i.loaded), dispatched: n(i.dispatched),
        pending: n(i.pending_dispatch), pct: i.fulfilment_pct, stage: i.stage.replace(/_/g, " "), overdue: i.days_overdue || null }));
      return { id, title: "Customer order fulfilment report", rows,
        totals: { order: "Total", ordered: sumBy(rows, (r) => r.ordered), dispatched: sumBy(rows, (r) => r.dispatched), pending: sumBy(rows, (r) => r.pending), pct: pct(sumBy(rows, (r) => r.dispatched), sumBy(rows, (r) => r.ordered)) },
        columns: [{ key: "order", label: "Order", type: "text", link: "href" }, { key: "po", label: "PO", type: "text" }, { key: "customer", label: "Customer", type: "text" }, { key: "product", label: "Product", type: "text" },
          { key: "delivery", label: "Delivery", type: "date" }, { key: "ordered", label: "Ordered", type: "number" }, { key: "produced", label: "Produced", type: "number" }, { key: "fg", label: "FG available", type: "number" },
          { key: "reserved", label: "Reserved", type: "number" }, { key: "loaded", label: "Loading", type: "number" }, { key: "dispatched", label: "Dispatched", type: "number" }, { key: "pending", label: "Pending", type: "number" },
          { key: "pct", label: "Fulfilment %", type: "percent" }, { key: "stage", label: "Stage", type: "text" }, { key: "overdue", label: "Days overdue", type: "number" }],
        note: "Fulfilment % = dispatched ÷ ordered. Loaded goods are not counted as dispatched until dispatch is confirmed." };
    }
    case "fg_stock": {
      let q = supabase.from("v_fg_lots").select("*").gt("on_hand", 0).order("received_at").order("fg_receipt_id");
      if (f.values.customer) q = q.eq("customer_id", f.values.customer);
      if (f.values.product) q = q.eq("product_id", f.values.product);
      if (f.values.job) q = q.eq("production_job_id", f.values.job);
      const { data } = await allRows(q, 5000);
      const rows = ((data ?? []) as Record<string, unknown>[]).map((r) => ({ lot: String(r.receipt_number), href: "/fg/stock", job: String(r.job_number), customer: String(r.customer_name),
        product: String(r.product_name ?? r.product_code ?? "Custom sheet"), available: n(r.available), reserved: n(r.reserved), loading: n(r.loading), hold: n(r.quality_hold), damaged: n(r.damaged), returned: n(r.returned_pending),
        on_hand: n(r.on_hand), locations: (r.locations as string) ?? "", age: n(r.age_days) }));
      return { id, title: "FG stock report (current)", rows,
        totals: { lot: "Total", available: sumBy(rows, (r) => r.available), reserved: sumBy(rows, (r) => r.reserved), loading: sumBy(rows, (r) => r.loading), hold: sumBy(rows, (r) => r.hold),
          damaged: sumBy(rows, (r) => r.damaged), returned: sumBy(rows, (r) => r.returned), on_hand: sumBy(rows, (r) => r.on_hand) },
        columns: [{ key: "lot", label: "Lot", type: "text", link: "href" }, { key: "job", label: "Job", type: "text" }, { key: "customer", label: "Customer", type: "text" }, { key: "product", label: "Product", type: "text" },
          { key: "available", label: "Available", type: "number" }, { key: "reserved", label: "Reserved", type: "number" }, { key: "loading", label: "Loading", type: "number" }, { key: "hold", label: "Quality hold", type: "number" },
          { key: "damaged", label: "Damaged", type: "number" }, { key: "returned", label: "Returned", type: "number" }, { key: "on_hand", label: "On hand", type: "number" }, { key: "locations", label: "Locations", type: "text" }, { key: "age", label: "Age days", type: "number", decimals: 1 }],
        note: "Reserved and loading stock are not available stock." };
    }
    case "dispatch_performance": {
      const rows = (await analytics<TripRow>(supabase, "analytics_dispatch_trips", f, { only })).map((t) => ({
        loading: t.loading_number, href: `/dispatch/loading/${t.loading_session_id}`, vehicle: t.vehicle_number, transporter: t.transporter_name, customers: t.customers, supervisor: t.supervisor_name,
        planned: n(t.planned_quantity), loaded: n(t.loaded_quantity), dispatched: n(t.dispatched_quantity), load_min: t.loading_minutes, wait: t.wait_minutes, at: t.dispatched_at,
        weight: t.loaded_weight_kg, util: t.utilisation_pct, delayed: t.is_delayed_loading ? "Yes" : "" }));
      return { id, title: "Dispatch performance report", rows,
        totals: { loading: "Total", planned: sumBy(rows, (r) => r.planned), loaded: sumBy(rows, (r) => r.loaded), dispatched: sumBy(rows, (r) => r.dispatched) },
        columns: [{ key: "loading", label: "Loading", type: "text", link: "href" }, { key: "vehicle", label: "Vehicle", type: "text" }, { key: "transporter", label: "Transporter", type: "text" },
          { key: "customers", label: "Customers", type: "text" }, { key: "supervisor", label: "Supervisor", type: "text" }, { key: "planned", label: "Planned", type: "number" }, { key: "loaded", label: "Loaded", type: "number" },
          { key: "dispatched", label: "Dispatched (net)", type: "number" }, { key: "load_min", label: "Loading min", type: "number", decimals: 0 }, { key: "wait", label: "Wait to dispatch min", type: "number", decimals: 0 },
          { key: "at", label: "Dispatched at", type: "datetime" }, { key: "weight", label: "Weight kg", type: "number" }, { key: "util", label: "Utilisation % (weight)", type: "percent" }, { key: "delayed", label: "Delayed loading", type: "text" }] };
    }
    case "material_consumption": {
      const usage = await analytics<MaterialUsageRow>(supabase, "analytics_material_usage", f, { only });
      const showCost = usage.some((u) => u.cost !== null);
      const rows = usage.map((u) => ({ material: u.material_name, href: `/analytics/materials?${analyticsQs(f)}`, category: materialCategoryLabels[u.category] ?? u.category,
        gsm: u.gsm, job: u.job_number ?? "", customer: u.customer_name ?? "", machine: u.machine_code ?? "", layer: u.layer_position ? layerNames[u.layer_position] : "", unit: u.unit_code ?? "",
        received: n(u.received), issued: n(u.issued), consumed: n(u.consumed), returned: n(u.returned), wastage: n(u.wastage), cost: showCost ? u.cost : null }))
        .filter((r) => r.received || r.issued || r.consumed || r.returned || r.wastage);
      return { id, title: "Raw material consumption report", rows,
        totals: { material: "Total", received: sumBy(rows, (r) => r.received), issued: sumBy(rows, (r) => r.issued), consumed: sumBy(rows, (r) => r.consumed), returned: sumBy(rows, (r) => r.returned),
          wastage: sumBy(rows, (r) => r.wastage), cost: showCost ? sumBy(rows, (r) => r.cost) : null },
        columns: [{ key: "material", label: "Material", type: "text", link: "href" }, { key: "category", label: "Category", type: "text" }, { key: "gsm", label: "GSM", type: "number" },
          { key: "job", label: "Job", type: "text" }, { key: "customer", label: "Customer", type: "text" }, { key: "machine", label: "Machine", type: "text" }, { key: "layer", label: "Layer", type: "text" },
          { key: "unit", label: "Unit", type: "text" }, { key: "received", label: "Received", type: "number" }, { key: "issued", label: "Issued", type: "number" }, { key: "consumed", label: "Consumed", type: "number" },
          { key: "returned", label: "Returned", type: "number" }, { key: "wastage", label: "Wastage", type: "number" }, ...(showCost ? [{ key: "cost", label: "Cost", type: "inr" as const }] : [])] };
    }
    case "paper_consumption": {
      const rows = (await analytics<PaperRow>(supabase, "analytics_paper_consumption", f, { only })).map((p) => ({
        job: p.job_number, href: `/planning/jobs/${p.production_job_id}`, customer: p.customer_name, product: p.product_name ?? p.product_code ?? "Custom sheet", ply: p.ply, sheet: p.deckle_mm ? `${n(p.deckle_mm)} × ${n(p.cut_mm)}` : "",
        kgbox: p.kg_per_box, output: n(p.corrugation_output), theo: p.theoretical_kg, actual: p.actual_kg, waste_kg: p.actual_wastage_kg, waste: p.wastage_pct, plan: p.planned_estimate_kg,
        layers: (p.theoretical_layers ?? []).map((l) => `${l.name} ${l.kg}`).join("; "), alayers: p.actual_layers.map((l) => `${l.position ? layerNames[l.position] : "n/r"} ${l.kg}`).join("; "),
        note: p.status === "compared" ? "" : p.note }));
      return { id, title: "Paper consumption report", rows,
        columns: [{ key: "job", label: "Job", type: "text", link: "href" }, { key: "customer", label: "Customer", type: "text" }, { key: "product", label: "Product", type: "text" }, { key: "ply", label: "Ply", type: "number" },
          { key: "sheet", label: "Sheet mm", type: "text" }, { key: "kgbox", label: "kg/box", type: "number", decimals: 4 }, { key: "output", label: "Corrugated", type: "number" },
          { key: "layers", label: "Theoretical by layer (kg)", type: "text" }, { key: "theo", label: "Theoretical kg", type: "number" }, { key: "alayers", label: "Actual by layer (kg)", type: "text" },
          { key: "actual", label: "Actual kg", type: "number" }, { key: "waste_kg", label: "Recorded wastage kg", type: "number" }, { key: "waste", label: "Wastage %", type: "percent", decimals: 2 },
          { key: "plan", label: "Planned estimate kg", type: "number" }, { key: "note", label: "Note", type: "text" }],
        note: "Wastage % = (actual − theoretical) ÷ theoretical, only where both are recorded in kg. Actual is never generated from production." };
    }
    case "estimated_costing":
    case "actual_costing":
    case "cost_variance": {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let q: any = supabase.from("v_job_costing").select("*").order("job_number", { ascending: false }).order("production_job_id");
      q = q.not(id === "estimated_costing" ? "estimate_version_id" : "actual_version_id", "is", null);
      if (f.values.customer) q = q.eq("customer_id", f.values.customer);
      if (f.values.product) q = q.eq("product_id", f.values.product);
      if (f.values.job) q = q.eq("production_job_id", f.values.job);
      const { data } = await allRows(q, 5000);
      const list = (data ?? []) as Record<string, unknown>[];
      const base = (r: Record<string, unknown>) => ({ job: String(r.job_number), href: `/costing/jobs/${r.production_job_id}`, customer: String(r.customer_name), product: String(r.product_name ?? r.product_code ?? "Custom sheet") });
      if (id === "estimated_costing") return { id, title: "Estimated costing report", rows: list.map((r) => ({ ...base(r), version: n(r.estimate_version), qty: n(r.estimate_quantity),
          mat: n(r.est_material), conv: n(r.est_conversion), oh: n(r.est_overhead), other: n(r.est_other), total: n(r.estimated_total), box: r.estimated_per_box as number, complete: r.estimate_complete ? "Yes" : "Missing inputs" })),
        columns: [{ key: "job", label: "Job", type: "text", link: "href" }, { key: "customer", label: "Customer", type: "text" }, { key: "product", label: "Product", type: "text" }, { key: "version", label: "Version", type: "number" },
          { key: "qty", label: "Planned qty", type: "number" }, { key: "mat", label: "Material", type: "inr", decimals: 0 }, { key: "conv", label: "Conversion", type: "inr", decimals: 0 },
          { key: "oh", label: "Overheads", type: "inr", decimals: 0 }, { key: "other", label: "Other", type: "inr", decimals: 0 }, { key: "total", label: "Total", type: "inr", decimals: 0 },
          { key: "box", label: "Per box", type: "inr", decimals: 3 }, { key: "complete", label: "Inputs", type: "text" }], note: "Estimates — not actual costs." };
      if (id === "actual_costing") return { id, title: "Actual costing report", rows: list.map((r) => ({ ...base(r), version: n(r.actual_version), qty: n(r.actual_quantity),
          mat: n(r.act_material), conv: n(r.act_conversion), oh: n(r.act_overhead), other: n(r.act_other), adj: n(r.act_adjustment), total: n(r.actual_total), box: r.actual_per_box as number,
          status: String(r.actual_status), complete: r.actual_complete ? "Complete" : `${n(r.actual_missing_count)} missing` })),
        columns: [{ key: "job", label: "Job", type: "text", link: "href" }, { key: "customer", label: "Customer", type: "text" }, { key: "product", label: "Product", type: "text" }, { key: "version", label: "Version", type: "number" },
          { key: "qty", label: "Accepted qty", type: "number" }, { key: "mat", label: "Material", type: "inr", decimals: 0 }, { key: "conv", label: "Conversion", type: "inr", decimals: 0 },
          { key: "oh", label: "Overheads", type: "inr", decimals: 0 }, { key: "other", label: "Other", type: "inr", decimals: 0 }, { key: "adj", label: "Adjustments", type: "inr", decimals: 0 },
          { key: "total", label: "Total", type: "inr", decimals: 0 }, { key: "box", label: "Per accepted box", type: "inr", decimals: 3 }, { key: "status", label: "Status", type: "text" }, { key: "complete", label: "Inputs", type: "text" }],
        note: "Cost per box uses accepted finished quantity (FG received). Missing inputs are not filled from estimates." };
      return { id, title: "Cost variance report", rows: list.filter((r) => r.estimate_version_id).map((r) => ({ ...base(r), est: r.estimated_per_box as number, act: r.actual_per_box as number,
          qty: n(r.actual_quantity), var: r.cost_variance as number, varp: r.cost_variance_pct as number, mat: r.material_variance as number, conv: r.conversion_variance as number, oh: r.overhead_variance as number,
          complete: r.actual_complete ? "" : "Actual incomplete" })),
        columns: [{ key: "job", label: "Job", type: "text", link: "href" }, { key: "customer", label: "Customer", type: "text" }, { key: "product", label: "Product", type: "text" },
          { key: "est", label: "Estimated / box", type: "inr", decimals: 3 }, { key: "act", label: "Actual / box", type: "inr", decimals: 3 }, { key: "qty", label: "Accepted qty", type: "number" },
          { key: "var", label: "Variance", type: "inr", decimals: 0 }, { key: "varp", label: "Variance %", type: "percent" }, { key: "mat", label: "Material var.", type: "inr", decimals: 0 },
          { key: "conv", label: "Conversion var.", type: "inr", decimals: 0 }, { key: "oh", label: "Overhead var.", type: "inr", decimals: 0 }, { key: "complete", label: "Note", type: "text" }],
        note: "Variance = (actual − estimated) per box × accepted quantity; component variances on the same basis." };
    }
    case "customer_performance": {
      const rows = (await analytics<CustomerRow>(supabase, "analytics_customers", f, { only })).map((c) => ({
        customer: c.customer_name, href: `/analytics/customers?${analyticsQs(f, { customer: c.customer_id })}`, orders: n(c.orders_in_period), ordered: n(c.ordered_quantity),
        production: n(c.production_quantity), dispatched: n(c.dispatched_quantity), pending: n(c.pending_order_quantity), lead: c.avg_lead_time_days, otd: c.on_time_pct, rej: c.rejection_pct,
        open: n(c.open_orders), overdue: n(c.overdue_orders) }));
      return { id, title: "Customer performance report", rows,
        columns: [{ key: "customer", label: "Customer", type: "text", link: "href" }, { key: "orders", label: "Orders", type: "number" }, { key: "ordered", label: "Ordered qty", type: "number" },
          { key: "production", label: "Production", type: "number" }, { key: "dispatched", label: "Dispatched", type: "number" }, { key: "pending", label: "Pending qty", type: "number" },
          { key: "lead", label: "Avg lead time days", type: "number", decimals: 1 }, { key: "otd", label: "On-time %", type: "percent" }, { key: "rej", label: "Rejection %", type: "percent", decimals: 2 },
          { key: "open", label: "Open orders", type: "number" }, { key: "overdue", label: "Overdue orders", type: "number" }],
        note: "Revenue and profit are not reported: selling prices are not recorded on customer orders." };
    }
    case "exceptions": {
      const { data } = await allRows(supabase.from("v_management_alerts").select("*").gte("triggered_at", `${f.from}T00:00:00+05:30`).lte("triggered_at", `${f.to}T23:59:59+05:30`)
        .order("triggered_at", { ascending: false }).order("id"), 5000);
      const rows = ((data ?? []) as AlertRow[]).map((a) => ({ number: a.alert_number, href: a.link ?? "/alerts", type: a.type_label, severity: a.severity, title: a.title, related: a.related_label,
        triggered: a.triggered_at, status: a.status.replace(/_/g, " "), assigned: a.assigned_to_name, ack: a.acknowledged_by_name, resolved: a.resolved_at, notes: a.resolution_notes }));
      return { id, title: "Management exception report", rows,
        columns: [{ key: "number", label: "Alert", type: "text", link: "href" }, { key: "type", label: "Type", type: "text" }, { key: "severity", label: "Severity", type: "text" }, { key: "title", label: "Description", type: "text" },
          { key: "related", label: "Related", type: "text" }, { key: "triggered", label: "Raised", type: "datetime" }, { key: "status", label: "Status", type: "text" }, { key: "assigned", label: "Assigned to", type: "text" },
          { key: "ack", label: "Acknowledged by", type: "text" }, { key: "resolved", label: "Resolved", type: "datetime" }, { key: "notes", label: "Resolution notes", type: "text" }] };
    }
  }
  throw new Error("Unknown report");
}
