import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { AnalyticsFilterBar } from "@/components/analytics/filter-bar";
import { HBars, StackedBars } from "@/components/analytics/charts";
import { AnalyticsTable } from "@/components/analytics/table";
import { KpiCard, Note, Panel } from "@/components/analytics/ui";
import { createClient } from "@/lib/supabase/server";
import { parseAnalytics, periodLabel } from "@/lib/analytics/filters";
import { analytics, loadFilterOptions } from "@/lib/analytics/queries";
import { fmtPct, fmtQty, type TripRow } from "@/lib/analytics/meta";
import { groupBy, pct, requireAny, sum } from "@/lib/analytics/page";
import { addDays, fmtDay, todayIst } from "@/lib/planning/time";

export const metadata: Metadata = { title: "Dispatch & logistics analytics" };
const mins = (n: number | null) => (n === null || Number.isNaN(n) ? "—" : n >= 60 ? `${Math.floor(n / 60)}h ${String(Math.round(n % 60)).padStart(2, "0")}m` : `${Math.round(n)} min`);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export default async function DispatchAnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["analytics.dispatch", "analytics.control_tower"]);
  const f = parseAnalytics(await searchParams, "this_month");
  const supabase = await createClient();
  const [trips, daily, pending, options, alertMin] = await Promise.all([
    analytics<TripRow>(supabase, "analytics_dispatch_trips", f, { only: ["customer", "product", "vehicle", "transporter"] }),
    analytics<{ day: string; dispatched: number; trips: number }>(supabase, "analytics_dispatch_daily", f, { only: ["customer", "product", "job", "vehicle", "transporter"] }),
    supabase.from("v_dispatch_orders").select("id, dispatch_number, customer_name, customer_id, planned_dispatch_date, status, planned_quantity, dispatched_quantity, reserved_quantity, loaded_quantity, vehicles")
      .in("status", ["draft", "approved", "loading", "partially_dispatched"]).order("planned_dispatch_date").limit(500),
    loadFilterOptions(supabase, ["customers", "products", "vehicles", "transporters"]),
    supabase.from("application_settings").select("value").eq("key", "dispatch.loading_alert_minutes").is("plant_id", null).maybeSingle(),
  ]);
  const today = todayIst();
  const pend = ((pending.data ?? []) as { id: string; dispatch_number: string; customer_name: string; customer_id: string; planned_dispatch_date: string; status: string; planned_quantity: number; dispatched_quantity: number; reserved_quantity: number; loaded_quantity: number; vehicles: string | null }[])
    .filter((o) => !f.values.customer || o.customer_id === f.values.customer);
  const delayed = pend.filter((o) => o.planned_dispatch_date < today);
  const loadTimes = trips.map((t) => t.loading_minutes).filter((x): x is number => x !== null).map(Number);
  const util = trips.filter((t) => t.utilisation_pct !== null);
  const days: string[] = [];
  for (let d = f.from; d <= f.to && days.length < 400; d = addDays(d, 1)) days.push(d);
  const dayMap = new Map(daily.map((d) => [d.day, Number(d.dispatched)]));
  const byTransporter = [...groupBy(trips, (t) => t.transporter_name ?? "No transporter").entries()].map(([k, v]) => ({ k, q: sum(v, (t) => t.dispatched_quantity), n: v.length })).sort((a, b) => b.q - a.q);
  const byVehicle = [...groupBy(trips, (t) => t.vehicle_number).values()].map((v) => ({
    vehicle: v[0].vehicle_number, type: v[0].vehicle_type, transporter: v[0].transporter_name, trips: v.length, qty: sum(v, (t) => t.dispatched_quantity),
    avg_load: avg(v.map((t) => t.loading_minutes).filter((x): x is number => x !== null).map(Number)),
    weight: v.some((t) => t.loaded_weight_kg !== null) ? sum(v, (t) => t.loaded_weight_kg) : null,
    util: avg(v.filter((t) => t.utilisation_pct !== null).map((t) => Number(t.utilisation_pct))),
  }));
  const bySupervisor = [...groupBy(trips, (t) => t.supervisor_name ?? "Not recorded").entries()].map(([k, v]) => ({
    supervisor: k, trips: v.length, planned: sum(v, (t) => t.planned_quantity), loaded: sum(v, (t) => t.loaded_quantity),
    avg_load: avg(v.map((t) => t.loading_minutes).filter((x): x is number => x !== null).map(Number)), delayed: v.filter((t) => t.is_delayed_loading).length,
  }));

  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Management analytics" title="Dispatch & logistics" description={`${periodLabel(f)} · confirmed dispatches only (loaded goods count when dispatch is confirmed)`} />
      <AnalyticsFilterBar from={f.from} to={f.to} preset={f.preset} generatedAt={new Date().toISOString()}
        filters={[{ key: "customer", label: "Customer", options: options.customers }, { key: "product", label: "Product", options: options.products },
          { key: "vehicle", label: "Vehicle", options: options.vehicles }, { key: "transporter", label: "Transporter", options: options.transporters }]} />
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
        <KpiCard label="Vehicle trips dispatched" value={trips.length} />
        <KpiCard label="Quantity dispatched" value={fmtQty(sum(daily, (d) => d.dispatched))} hint="Net of dispatch reversals" />
        <KpiCard label="Average loading time" value={mins(avg(loadTimes))} hint="Loading start → loading completed" />
        <KpiCard label="Delayed loadings" value={trips.filter((t) => t.is_delayed_loading).length} sub={`over ${alertMin.data?.value ?? 180} min`} tone={trips.some((t) => t.is_delayed_loading) ? "warn" : "good"} />
        <KpiCard label="Pending dispatch orders" value={pend.length} href="/dispatch/orders" />
        <KpiCard label="Past planned date" value={delayed.length} tone={delayed.length ? "bad" : "good"} href="/dispatch/orders" />
        <KpiCard label="Vehicle utilisation" value={util.length ? fmtPct(avg(util.map((t) => Number(t.utilisation_pct)))) : "Not available"}
          hint="Weighbridge loaded weight ÷ vehicle capacity in kg/tonnes. Trips without a recorded weight are not included; box counts are never compared with weight."
          sub={util.length ? `${util.length} of ${trips.length} trips weighed` : "Record weighbridge weights on loading"} />
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Panel title="Daily dispatch quantity" className="xl:col-span-2">
          <StackedBars labels={days.map((d) => fmtDay(d, { day: "numeric", month: "short" }))} series={[{ name: "Dispatched", values: days.map((d) => dayMap.get(d) ?? 0) }]} />
        </Panel>
        <Panel title="Transporter-wise dispatch">
          <HBars rows={byTransporter.map((t) => ({ label: t.k, value: t.q, sub: `${t.n} trip(s)` }))} empty="No dispatches in this period." />
        </Panel>
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Panel title="Vehicle-wise">
          <AnalyticsTable initialSort={{ key: "qty", dir: "desc" }} pageSize={10}
            cols={[{ key: "vehicle", label: "Vehicle" }, { key: "transporter", label: "Transporter" }, { key: "trips", label: "Trips", type: "number" }, { key: "qty", label: "Boxes dispatched", type: "number" },
              { key: "avg_load", label: "Avg loading", type: "minutes" }, { key: "weight", label: "Loaded kg (weighed)", type: "number" }, { key: "util", label: "Utilisation % (by weight)", type: "percent" }]}
            rows={byVehicle} />
        </Panel>
        <Panel title="Loading supervisor performance">
          <AnalyticsTable initialSort={{ key: "trips", dir: "desc" }} pageSize={10}
            cols={[{ key: "supervisor", label: "Supervisor" }, { key: "trips", label: "Trips", type: "number" }, { key: "planned", label: "Planned", type: "number" }, { key: "loaded", label: "Loaded", type: "number" },
              { key: "var", label: "Loaded vs plan", type: "percent" }, { key: "avg_load", label: "Avg loading", type: "minutes" }, { key: "delayed", label: "Delayed", type: "number" }]}
            rows={bySupervisor.map((s) => ({ ...s, var: pct(s.loaded, s.planned) }))} />
        </Panel>
      </div>
      <Panel title="Vehicle trips" description="Planned vs actual loading per trip" className="mt-4">
        <AnalyticsTable initialSort={{ key: "dispatched_at", dir: "desc" }} rowTone="late"
          cols={[{ key: "loading", label: "Loading", link: "href" }, { key: "vehicle", label: "Vehicle" }, { key: "customers", label: "Customers" }, { key: "dispatches", label: "Dispatch orders" },
            { key: "planned", label: "Planned", type: "number" }, { key: "loaded", label: "Loaded", type: "number" }, { key: "dispatched", label: "Dispatched (net)", type: "number" },
            { key: "load_min", label: "Loading time", type: "minutes" }, { key: "wait", label: "Wait to dispatch", type: "minutes" }, { key: "dispatched_at", label: "Dispatched at", type: "datetime" },
            { key: "weight", label: "Weight kg", type: "number" }, { key: "util", label: "Utilisation %", type: "percent" }]}
          rows={trips.map((t) => ({ loading: t.loading_number, href: `/dispatch/loading/${t.loading_session_id}`, vehicle: t.vehicle_number, customers: t.customers, dispatches: t.dispatch_numbers,
            planned: t.planned_quantity, loaded: t.loaded_quantity, dispatched: t.dispatched_quantity, load_min: t.loading_minutes, wait: t.wait_minutes, dispatched_at: t.dispatched_at,
            weight: t.loaded_weight_kg, util: t.utilisation_pct, late: t.is_delayed_loading }))} />
      </Panel>
      <Panel title="Pending & delayed dispatch orders" description="Current position" className="mt-4">
        <AnalyticsTable initialSort={{ key: "date", dir: "asc" }} rowTone="late"
          cols={[{ key: "number", label: "Dispatch", link: "href" }, { key: "customer", label: "Customer" }, { key: "date", label: "Planned date", type: "date" }, { key: "status", label: "Status" },
            { key: "planned", label: "Planned", type: "number" }, { key: "reserved", label: "Reserved", type: "number" }, { key: "loaded", label: "Loading", type: "number" },
            { key: "dispatched", label: "Dispatched", type: "number" }, { key: "vehicles", label: "Vehicles" }]}
          rows={pend.map((o) => ({ number: o.dispatch_number, href: `/dispatch/orders/${o.id}`, customer: o.customer_name, date: o.planned_dispatch_date, status: o.status.replace(/_/g, " "),
            planned: o.planned_quantity, reserved: o.reserved_quantity, loaded: o.loaded_quantity, dispatched: o.dispatched_quantity, vehicles: o.vehicles, late: o.planned_dispatch_date < today }))} />
      </Panel>
      <Note>Vehicle utilisation is calculated only when the weighbridge weight is recorded on the loading and the vehicle capacity is in kg or tonnes.</Note>
    </div>
  );
}
