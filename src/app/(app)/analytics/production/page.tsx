import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { AnalyticsFilterBar } from "@/components/analytics/filter-bar";
import { LineChart, StackedBars } from "@/components/analytics/charts";
import { REFERENCE, SERIES } from "@/lib/analytics/colors";
import { AnalyticsTable } from "@/components/analytics/table";
import { KpiCard, LinkTabs, Note, Panel } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { analyticsQs, parseAnalytics, periodLabel } from "@/lib/analytics/filters";
import { analytics, loadFilterOptions } from "@/lib/analytics/queries";
import { fmtPct, fmtQty, type FactRow, type JobProgressRow, type MachinePerfRow, type SummaryRow } from "@/lib/analytics/meta";
import { groupBy, pct, requireAny, sum } from "@/lib/analytics/page";
import { fmtDay } from "@/lib/planning/time";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Production analytics" };
const tabs = [{ id: "summary", label: "Summary & trend" }, { id: "machines", label: "Machine-wise" }, { id: "customers", label: "Customer-wise" }, { id: "jobs", label: "Job-wise" }];

export default async function ProductionAnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["analytics.production", "analytics.control_tower", "analytics.orders"]);
  const f = parseAnalytics(await searchParams, "this_week");
  const tab = tabs.some((t) => t.id === f.tab) ? f.tab! : ctx.can("analytics.production") || ctx.can("analytics.control_tower") ? "summary" : "jobs";
  const supabase = await createClient();
  const prodRights = ctx.can("analytics.production") || ctx.can("analytics.control_tower");

  const [summary, facts, machines, jobs, fgLots, options] = await Promise.all([
    tab === "summary" ? analytics<SummaryRow>(supabase, "analytics_production_summary", f, { extra: { p_grain: f.grain } }) : [],
    tab === "customers" ? analytics<FactRow>(supabase, "analytics_production_facts", f) : [],
    tab === "machines" && prodRights ? analytics<MachinePerfRow>(supabase, "analytics_machine_performance", f) : [],
    tab === "jobs" || tab === "customers" ? analytics<JobProgressRow>(supabase, "analytics_job_progress", f) : [],
    tab === "customers" ? allRows(supabase.from("v_fg_lots").select("customer_id, on_hand").order("fg_receipt_id"), 10000).then((r) => (r.data ?? []) as { customer_id: string; on_hand: number }[]) : [],
    loadFilterOptions(supabase, ["machines", "processes", "customers", "products", "jobs", "shifts"]),
  ]);
  const qs = (patch: Record<string, string | null> = {}) => analyticsQs(f, patch);
  const label = (d: string) => (f.grain === "month" ? fmtDay(d, { month: "short", year: "numeric" }) : f.grain === "week" ? `Wk ${fmtDay(d, { day: "numeric", month: "short" })}` : fmtDay(d, { day: "numeric", month: "short" }));
  const tot = { planned: sum(summary, (r) => r.planned), gross: sum(summary, (r) => r.gross), accepted: sum(summary, (r) => r.accepted), rejected: sum(summary, (r) => r.rejected),
    rework: sum(summary, (r) => r.rework), finished: sum(summary, (r) => r.finished_output), entries: sum(summary, (r) => r.entries) };

  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Management analytics" title="Production performance" description={`${periodLabel(f)} · from posted production entries (night-shift output counts on the shift date)`} />
      <AnalyticsFilterBar from={f.from} to={f.to} preset={f.preset} showGrain={tab === "summary"} grain={f.grain} generatedAt={new Date().toISOString()}
        filters={[{ key: "machine", label: "Machine", options: options.machines }, { key: "process", label: "Process", options: options.processes },
          { key: "customer", label: "Customer", options: options.customers }, { key: "product", label: "Product", options: options.products },
          { key: "job", label: "Job", options: options.jobs }, { key: "shift", label: "Shift", options: options.shifts }]} />
      <LinkTabs tabs={prodRights ? tabs : tabs.filter((t) => t.id === "jobs")} active={tab} hrefFor={(id) => `/analytics/production?${qs({ tab: id })}`} />

      {tab === "summary" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
            <KpiCard label="Planned (target)" value={fmtQty(tot.planned)} hint="Scheduled machine quantity in the period" />
            <KpiCard label="Gross production" value={fmtQty(tot.gross)} hint="All operations, before rejection" />
            <KpiCard label="Accepted" value={fmtQty(tot.accepted)} tone="good" hint="Gross − rejected, all operations" />
            <KpiCard label="Rejected" value={fmtQty(tot.rejected)} tone={tot.rejected ? "warn" : "neutral"} href={`/analytics/quality?${qs()}`} />
            <KpiCard label="Rework (recorded)" value={fmtQty(tot.rework)} hint="Rework quantity as entered — not assumed to be scrap or good" />
            <KpiCard label="Achievement" value={fmtPct(pct(tot.accepted, tot.planned))} hint="Accepted ÷ planned" />
            <KpiCard label="Rejection %" value={fmtPct(pct(tot.rejected, tot.gross, 2), 2)} hint="Rejected ÷ gross" />
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Planned vs actual" description="Target (dashed) vs gross and accepted operation output">
              <LineChart labels={summary.map((r) => label(r.period_start))} series={[
                { name: "Planned", values: summary.map((r) => Number(r.planned)), color: REFERENCE, dashed: true },
                { name: "Gross", values: summary.map((r) => Number(r.gross)), color: SERIES[1] },
                { name: "Accepted", values: summary.map((r) => Number(r.accepted)), color: SERIES[0] }]} />
            </Panel>
            <Panel title="Accepted vs rejected" description="Click a column to open that day">
              <StackedBars labels={summary.map((r) => label(r.period_start))}
                hrefs={summary.map((r) => `/analytics/production?${analyticsQs({ ...f, preset: "custom", from: r.period_start, to: r.period_end }, { tab: "machines" })}`)}
                series={[{ name: "Accepted", values: summary.map((r) => Number(r.accepted)), color: SERIES[0] }, { name: "Rejected", values: summary.map((r) => Number(r.rejected)), color: SERIES[1] }]} />
            </Panel>
          </div>
          <Panel title={`${f.grain === "day" ? "Daily" : f.grain === "week" ? "Weekly" : "Monthly"} production summary`}>
            <AnalyticsTable initialSort={{ key: "period", dir: "asc" }} pageSize={31}
              cols={[{ key: "period", label: "Period", type: "date", link: "href" }, { key: "planned", label: "Planned", type: "number" }, { key: "gross", label: "Gross", type: "number" },
                { key: "accepted", label: "Accepted", type: "number" }, { key: "rejected", label: "Rejected", type: "number" }, { key: "rework", label: "Rework", type: "number" },
                { key: "finished", label: "Finished output", type: "number", help: "Accepted at the last operation of each job" },
                { key: "achievement", label: "Achievement %", type: "percent" }, { key: "rejection", label: "Rejection %", type: "percent", decimals: 2 }, { key: "entries", label: "Entries", type: "number" }]}
              rows={summary.map((r) => ({ period: r.period_start, href: `/analytics/production?${analyticsQs({ ...f, preset: "custom", from: r.period_start, to: r.period_end }, { tab: "machines" })}`,
                planned: r.planned, gross: r.gross, accepted: r.accepted, rejected: r.rejected, rework: r.rework, finished: r.finished_output,
                achievement: r.achievement_pct, rejection: r.rejection_pct, entries: r.entries }))}
              totals={{ period: "Total", planned: tot.planned, gross: tot.gross, accepted: tot.accepted, rejected: tot.rejected, rework: tot.rework, finished: tot.finished,
                achievement: pct(tot.accepted, tot.planned), rejection: pct(tot.rejected, tot.gross, 2), entries: tot.entries }} />
            <Note>Planned = machine schedules spread over their scheduled time. Achievement = accepted ÷ planned. Operation output is summed over every process a job passes through; “Finished output” counts each finished piece once.</Note>
          </Panel>
        </div>
      )}

      {tab === "machines" && (
        <Panel title="Machine-wise production" description="Sort by any column (highest / lowest production, rejection %). Running hours from the machine status history.">
          <AnalyticsTable initialSort={{ key: "gross", dir: "desc" }}
            cols={[{ key: "machine", label: "Machine", link: "href" }, { key: "process", label: "Process" }, { key: "planned", label: "Planned", type: "number" },
              { key: "gross", label: "Gross", type: "number" }, { key: "accepted", label: "Accepted", type: "number" }, { key: "rejected", label: "Rejected", type: "number" },
              { key: "rej", label: "Rejection %", type: "percent", decimals: 2 }, { key: "jobs", label: "Active jobs", type: "number" },
              { key: "rate", label: "Avg / running hour", type: "number", decimals: 0 }, { key: "hours", label: "Running hours", type: "hours" }]}
            rows={machines.map((m) => ({ machine: m.machine_name, href: `/analytics/machines?${qs({ machine: m.machine_id, tab: null })}`,
              process: m.process_name, planned: m.planned_quantity, gross: m.gross, accepted: m.accepted, rejected: m.rejected, rej: pct(Number(m.rejected), Number(m.gross), 2),
              jobs: m.active_jobs, rate: m.rate_per_hour, hours: Number(m.operating_minutes) / 60 }))}
            totals={{ machine: "Total", planned: sum(machines, (m) => m.planned_quantity), gross: sum(machines, (m) => m.gross), accepted: sum(machines, (m) => m.accepted),
              rejected: sum(machines, (m) => m.rejected), rej: pct(sum(machines, (m) => m.rejected), sum(machines, (m) => m.gross), 2), hours: sum(machines, (m) => m.operating_minutes) / 60 }} />
        </Panel>
      )}

      {tab === "customers" && (() => {
        const byCust = groupBy(jobs, (j) => j.customer_id);
        const factsBy = groupBy(facts, (x) => x.customer_id);
        const fgBy = groupBy(fgLots, (l) => l.customer_id);
        const ids = new Set([...byCust.keys(), ...factsBy.keys()]);
        const rows = [...ids].map((id) => {
          const js = byCust.get(id) ?? [], fs = factsBy.get(id) ?? [];
          const name = js[0]?.customer_name ?? fs[0]?.customer_name ?? "";
          const planned = sum(js, (j) => j.planned_quantity), done = sum(js, (j) => j.accepted_quantity);
          return { customer: name, href: `/analytics/customers?${qs({ customer: id, tab: null })}`, orders: new Set(js.map((j) => j.order_number)).size, jobs: js.length,
            planned, gross: sum(fs, (x) => x.gross), accepted: sum(fs, (x) => x.accepted), finished: sum(fs.filter((x) => x.is_final_operation), (x) => x.accepted),
            pending: Math.max(0, planned - done), fg: fgBy.has(id) ? sum(fgBy.get(id)!, (l) => l.on_hand) : null };
        });
        return (
          <Panel title="Customer-wise production" description="Jobs active in the period or still open; production in the period; finished goods in store now.">
            <AnalyticsTable initialSort={{ key: "planned", dir: "desc" }}
              cols={[{ key: "customer", label: "Customer", link: "href" }, { key: "orders", label: "Orders", type: "number" }, { key: "jobs", label: "Jobs", type: "number" },
                { key: "planned", label: "Planned production", type: "number" }, { key: "gross", label: "Actual (gross, all ops)", type: "number" },
                { key: "accepted", label: "Accepted (all ops)", type: "number" }, { key: "finished", label: "Finished output", type: "number" },
                { key: "pending", label: "Pending production", type: "number", help: "Planned − accepted at the last operation (open jobs)" }, { key: "fg", label: "FG in store", type: "number" }]}
              rows={rows} />
          </Panel>
        );
      })()}

      {tab === "jobs" && (
        <Panel title="Job-wise production" description="Open jobs and jobs with production in the period. Click a job for its full history and operation-wise performance.">
          <AnalyticsTable initialSort={{ key: "delay", dir: "desc" }} rowTone="late"
            cols={[{ key: "job", label: "Job", link: "href" }, { key: "customer", label: "Customer" }, { key: "product", label: "Product" },
              { key: "planned", label: "Planned", type: "number" }, { key: "accepted", label: "Accepted (last op)", type: "number" }, { key: "rejected", label: "Rejected (all ops)", type: "number" },
              { key: "current", label: "Current operation" }, { key: "status", label: "Status" }, { key: "done", label: "Completion %", type: "percent" },
              { key: "expected", label: "Expected completion", type: "datetime" }, { key: "delivery", label: "Delivery", type: "date" }, { key: "delay", label: "Delay (days)", type: "number" }]}
            rows={jobs.map((j) => ({ job: j.job_number, href: `/planning/jobs/${j.production_job_id}`, customer: j.customer_name, product: j.product_name ?? j.product_code ?? "Custom sheet",
              planned: j.planned_quantity, accepted: j.accepted_quantity, rejected: j.rejected_quantity, current: j.current_operation, status: j.status.replace(/_/g, " "),
              done: j.completion_pct, expected: j.expected_completion_at, delivery: j.delivery_date, delay: j.delay_days, late: j.is_delayed && j.status !== "completed" }))} />
          <Note>Delay = days past the expected completion (or delivery) date; for completed jobs, days completed late. Rows in red are delayed now.</Note>
        </Panel>
      )}
    </div>
  );
}
