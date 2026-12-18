import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, istDayStart } from "@/lib/planning/time";
import type { ReportColumn, ReportData, ReportFilters, ReportTab } from "@/lib/production/report-meta";
import { stockStatusMeta, txnTypeLabel } from "./meta";
import type { FgLotRow, LedgerRow, LoadingSessionRow, OrderItemDispatchRow, ReturnRow, DispatchOrderRow } from "./types";
import { allRows } from "@/lib/supabase/all-rows";

type Row = Record<string, string | number | null>;
const n = (v: unknown) => Number(v ?? 0);
const has = (v: unknown, f?: string) => !f || String(v ?? "").toLowerCase().includes(f.toLowerCase());
const C = (key: string, label: string, type: ReportColumn["type"] = "text"): ReportColumn => ({ key, label, type });
const num = (key: string, label: string) => C(key, label, "number");
const startTs = (f: ReportFilters) => istDayStart(f.from).toISOString();
const endTs = (f: ReportFilters) => istDayStart(addDays(f.to, 1)).toISOString();
const istDate = (ts: string | null) => (ts ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(ts)) : null);
const istTime = (ts: string | null) => (ts ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ts)) : null);
const mins = (a: string | null, b: string | null) => (a && b ? Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000) : null);

/** generic filter on the source records (customer code from the dropdown, the rest "contains") */
function matches(f: ReportFilters, customerName: string | null, r: { customer_code?: string | null; customer?: string | null; product?: string | null; job?: string | null; order?: string | null; dispatch?: string | null; vehicle?: string | null; transporter?: string | null }) {
  const custOk = !f.customer || (r.customer_code !== undefined ? r.customer_code === f.customer : !!customerName && has(r.customer, customerName));
  return custOk && has(r.product, f.product) && has(r.job, f.job) && has(r.order, f.order)
    && has(r.dispatch, f.dispatch) && has(r.vehicle, f.vehicle) && has(r.transporter, f.transporter);
}
function totals(rows: Row[], cols: ReportColumn[], label: Row): Row {
  const t: Row = { ...label };
  for (const c of cols) if (c.type === "number") t[c.key] = Math.round(rows.reduce((s, r) => s + n(r[c.key]), 0) * 1000) / 1000;
  return t;
}
function groupLots(lots: FgLotRow[], key: (l: FgLotRow) => string, label: string): { rows: Row[]; cols: ReportColumn[] } {
  const m = new Map<string, Row>();
  for (const l of lots) {
    const k = key(l);
    const r = m.get(k) ?? { [label]: k, lots: 0, received: 0, available: 0, reserved: 0, loading: 0, hold: 0, dispatched: 0, on_hand: 0 };
    r.lots = n(r.lots) + 1; r.received = n(r.received) + n(l.received_quantity); r.available = n(r.available) + n(l.available);
    r.reserved = n(r.reserved) + n(l.reserved); r.loading = n(r.loading) + n(l.loading);
    r.hold = n(r.hold) + n(l.quality_hold) + n(l.damaged) + n(l.returned_pending); r.dispatched = n(r.dispatched) + n(l.dispatched); r.on_hand = n(r.on_hand) + n(l.on_hand);
    m.set(k, r);
  }
  return { rows: [...m.values()].sort((a, b) => n(b.on_hand) - n(a.on_hand)), cols: [C(label, label === "customer" ? "Customer" : label === "product" ? "Product" : "Job"), num("lots", "Lots"),
    num("received", "Received"), num("available", "Available"), num("reserved", "Reserved"), num("loading", "Loading"), num("hold", "Hold / damaged / returned"), num("on_hand", "In store"), num("dispatched", "Dispatched")] };
}

export async function buildFgReport(supabase: SupabaseClient, tab: ReportTab, f: ReportFilters): Promise<ReportData> {
  let customerName: string | null = null;
  if (f.customer) {
    const { data } = await supabase.from("v_order_item_dispatch").select("customer_name").eq("customer_code", f.customer).limit(1).maybeSingle();
    customerName = (data as { customer_name: string } | null)?.customer_name ?? "\u0000none";
  }
  const period = `${f.from} to ${f.to}`;
  const out = (title: string, columns: ReportColumn[], rows: Row[], opts: { total?: Row; note?: string } = {}): ReportData =>
    ({ tab, title, columns, rows, totals: opts.total ?? (rows.length ? totals(rows, columns, { [columns[0].key]: "Total" }) : undefined), note: opts.note });

  if (["fg_stock", "fg_customer", "fg_product", "fg_job", "fg_ageing"].includes(tab)) {
    const { data } = await allRows(supabase.from("v_fg_lots").select("*").order("received_at").order("fg_receipt_id"), 20000);
    const lots = ((data ?? []) as FgLotRow[]).filter((l) => matches(f, customerName, { customer_code: l.customer_code, product: l.product_name, job: l.job_number, order: l.order_number }));
    const inStore = lots.filter((l) => n(l.on_hand) !== 0);
    if (tab === "fg_stock") {
      const cols = [C("lot", "Lot"), C("received", "Received", "date"), C("customer", "Customer"), C("order", "Order"), C("job", "Job"), C("product", "Product"), C("spec", "Size / ply"),
        num("available", "Available"), num("reserved", "Reserved"), num("loading", "Loading"), num("quality_hold", "Quality hold"), num("damaged", "Damaged"),
        num("returned", "Returned pending"), num("on_hand", "In store"), C("locations", "Locations"), num("age", "Age (days)")];
      return out("Finished goods stock (current)", cols, inStore.map((l) => ({ lot: l.receipt_number, received: istDate(l.received_at), customer: l.customer_name, order: l.order_number, job: l.job_number,
        product: l.product_name, spec: [[l.length, l.width, l.height].filter((x) => n(x) > 0).map(Number).join("×"), l.ply ? `${l.ply} ply` : null].filter(Boolean).join(" · "),
        available: n(l.available), reserved: n(l.reserved), loading: n(l.loading), quality_hold: n(l.quality_hold), damaged: n(l.damaged), returned: n(l.returned_pending),
        on_hand: n(l.on_hand), locations: l.locations, age: Math.round(n(l.age_days)) })), { note: "Age (days) is not summed. Available = received − reserved − loading − dispatched − hold/damaged/returned, from the ledger." });
    }
    if (tab === "fg_ageing") {
      const b = (d: number) => (d < 7 ? "0–7 days" : d < 15 ? "7–15 days" : d < 30 ? "15–30 days" : d < 60 ? "30–60 days" : "Over 60 days");
      const g = groupLots(inStore, (l) => `${l.customer_name} · ${l.product_name} · ${b(n(l.age_days))}`, "customer");
      const rows = inStore.map((l) => ({ bucket: b(n(l.age_days)), lot: l.receipt_number, customer: l.customer_name, product: l.product_name, job: l.job_number,
        received: istDate(l.received_at), age: Math.round(n(l.age_days)), on_hand: n(l.on_hand), available: n(l.available), reserved: n(l.reserved) }))
        .sort((a, c) => c.age - a.age);
      void g;
      return out("FG ageing (current)", [C("bucket", "Ageing"), C("lot", "Lot"), C("customer", "Customer"), C("product", "Product"), C("job", "Job"), C("received", "Received", "date"),
        num("age", "Age (days)"), num("on_hand", "In store"), num("available", "Available"), num("reserved", "Reserved")], rows, { note: "Oldest stock first. Age is not summed." });
    }
    const g = tab === "fg_customer" ? groupLots(inStore, (l) => l.customer_name, "customer")
      : tab === "fg_product" ? groupLots(inStore, (l) => l.product_name, "product")
      : groupLots(lots, (l) => `${l.job_number} · ${l.order_number} · ${l.customer_name}`, "job");
    return out(tab === "fg_customer" ? "Customer-wise FG stock" : tab === "fg_product" ? "Product-wise FG stock" : "Job-wise FG stock", g.cols, g.rows);
  }

  if (["order_dispatch", "pending_dispatch", "partial_dispatch"].includes(tab)) {
    const { data } = await allRows(supabase.from("v_order_item_dispatch").select("*").order("customer_name").order("order_number").order("line_no").order("order_item_id"), 20000);
    let items = ((data ?? []) as OrderItemDispatchRow[]).filter((i) => matches(f, customerName, { customer_code: i.customer_code, product: i.product_name, order: i.order_number }));
    if (tab === "pending_dispatch") items = items.filter((i) => n(i.pending_dispatch) > 0);
    if (tab === "partial_dispatch") items = items.filter((i) => i.dispatch_state === "partially_dispatched");
    const cols = [C("customer", "Customer"), C("order", "Order"), C("po", "Customer PO"), C("product", "Product"), C("due", "Due", "date"), num("ordered", "Ordered"), num("produced", "Produced"),
      num("fg_received", "FG received"), num("available", "FG available"), num("reserved", "Reserved"), num("loaded", "Loaded"), num("dispatched", "Dispatched"), num("pending", "Pending"),
      num("overdue", "Overdue"), C("state", "Dispatch status")];
    return out(tab === "pending_dispatch" ? "Pending dispatch (current)" : tab === "partial_dispatch" ? "Partially dispatched orders (current)" : "Order-wise dispatch (current)", cols,
      items.map((i) => ({ customer: i.customer_name, order: i.order_number, po: i.customer_po_number, product: `${i.line_no}. ${i.product_name}`, due: i.delivery_date,
        ordered: n(i.ordered_quantity), produced: n(i.production_completed), fg_received: n(i.fg_received), available: n(i.fg_available), reserved: n(i.reserved), loaded: n(i.loaded),
        dispatched: n(i.dispatched), pending: n(i.pending_dispatch), overdue: n(i.overdue_quantity), state: i.dispatch_state.replace("_", " ") })),
      { note: "Dispatched is net of returns. Produced = accepted at the final operation of the order's jobs." });
  }

  if (tab === "stock_ledger" || tab === "daily_dispatch") {
    let q = supabase.from("v_fg_ledger").select("*").gte("transaction_date", startTs(f)).lt("transaction_date", endTs(f)).order("id");
    if (tab === "daily_dispatch") q = q.eq("transaction_type", "DISPATCH").eq("stock_status", "dispatched");
    const [{ data }, locRes] = await Promise.all([allRows(q, 50000), supabase.from("fg_storage_locations").select("location_code, location_name")]);
    const locNames: Record<string, string> = Object.fromEntries((locRes.data ?? []).map((l) => [l.location_code, l.location_name]));
    const rows = ((data ?? []) as (LedgerRow & { customer_code?: string })[]).filter((t) => matches(f, customerName, { customer: t.customer_name, product: t.product_name, job: t.job_number,
      order: t.order_number, dispatch: t.dispatch_number, vehicle: t.vehicle_number }));
    if (tab === "stock_ledger") {
      return out(`Stock movement ledger · ${period}`, [C("when", "When"), C("txn", "Transaction"), C("type", "Type"), C("status", "Stock status"), num("qty", "Quantity"), C("lot", "Lot"),
        C("job", "Job"), C("customer", "Customer"), C("product", "Product"), C("location", "Location"), C("ref", "Dispatch / vehicle / return"), C("by", "By"), C("remarks", "Remarks")],
        rows.map((t) => ({ when: istTime(t.transaction_date), txn: t.transaction_number, type: txnTypeLabel[t.transaction_type] ?? t.transaction_type, status: stockStatusMeta[t.stock_status].label,
          qty: n(t.quantity), lot: t.receipt_number, job: t.job_number, customer: t.customer_name, product: t.product_name, location: locNames[t.location_code] ?? t.location_code,
          ref: [t.dispatch_number, t.vehicle_number, t.return_number].filter(Boolean).join(" · "), by: t.created_by_name, remarks: t.remarks })),
        { total: undefined, note: "Each movement is two lines (− from one status, + into another). Quantities are not totalled across statuses." });
    }
    const m = new Map<string, Row>();
    for (const t of rows) {
      const k = `${istDate(t.transaction_date)}|${t.dispatch_number}|${t.vehicle_number}`;
      const r = m.get(k) ?? { date: istDate(t.transaction_date), customer: t.customer_name, dispatch: t.dispatch_number, order: t.order_number, vehicle: t.vehicle_number, qty: 0 };
      r.qty = n(r.qty) + n(t.quantity); m.set(k, r);
    }
    return out(`Daily dispatch · ${period}`, [C("date", "Date", "date"), C("customer", "Customer"), C("dispatch", "Dispatch"), C("order", "Order"), C("vehicle", "Vehicle"), num("qty", "Quantity dispatched")], [...m.values()],
      { note: "Gross dispatched on confirmation; later returns appear in the returns report." });
  }

  if (["vehicle_dispatch", "transporter_dispatch", "loading_performance"].includes(tab)) {
    const col = tab === "loading_performance" ? "loading_date" : "dispatched_at";
    let q = supabase.from("v_loading_sessions").select("*").order("id");
    q = tab === "loading_performance" ? q.gte(col, f.from).lte(col, f.to).neq("status", "cancelled") : q.eq("status", "dispatched").gte(col, startTs(f)).lt(col, endTs(f));
    const { data } = await allRows(q, 20000);
    const ss = ((data ?? []) as LoadingSessionRow[]).filter((s) => matches(f, customerName, { customer: s.customers, dispatch: s.dispatch_numbers, vehicle: s.vehicle_number, transporter: s.transporter_name }));
    if (tab === "loading_performance") {
      return out(`Loading performance · ${period}`, [C("loading", "Loading"), C("vehicle", "Vehicle"), C("dispatch", "Dispatch"), C("customers", "Customers"), C("supervisor", "Supervisor"),
        num("planned", "Planned"), num("loaded", "Loaded"), num("variance", "Variance"), C("start", "Start"), C("end", "End"), num("load_min", "Loading min"), num("wait_min", "Wait to dispatch min"), C("status", "Status")],
        ss.map((s) => { const loaded = s.status === "dispatched" ? n(s.dispatched_gross) : n(s.loading_quantity); return {
          loading: s.loading_number, vehicle: s.vehicle_number, dispatch: s.dispatch_numbers, customers: s.customers, supervisor: s.supervisor_name, planned: n(s.planned_quantity), loaded,
          variance: loaded - n(s.planned_quantity), start: istTime(s.started_at), end: istTime(s.completed_at), load_min: mins(s.started_at, s.completed_at), wait_min: mins(s.completed_at, s.dispatched_at),
          status: s.status.replace("_", " ") }; }), { note: "Minutes are summed in the total row only for reference." });
    }
    const key = (s: LoadingSessionRow) => (tab === "vehicle_dispatch" ? s.vehicle_number : s.transporter_name ?? "No transporter");
    const m = new Map<string, Row>();
    for (const s of ss) {
      const r = m.get(key(s)) ?? { name: key(s), trips: 0, qty: 0, net: 0, customers: "" };
      r.trips = n(r.trips) + 1; r.qty = n(r.qty) + n(s.dispatched_gross); r.net = n(r.net) + n(s.dispatched_quantity);
      r.customers = [...new Set([...String(r.customers).split(", ").filter(Boolean), ...(s.customers ?? "").split(", ")])].join(", ");
      m.set(key(s), r);
    }
    return out(`${tab === "vehicle_dispatch" ? "Vehicle" : "Transporter"}-wise dispatch · ${period}`, [C("name", tab === "vehicle_dispatch" ? "Vehicle" : "Transporter"), num("trips", "Trips"),
      num("qty", "Quantity dispatched"), num("net", "Net after returns"), C("customers", "Customers")], [...m.values()].sort((a, b) => n(b.qty) - n(a.qty)));
  }

  if (tab === "delivery_performance") {
    const { data } = await allRows(supabase.from("v_dispatch_orders").select("*").gte("dispatch_date", startTs(f)).lt("dispatch_date", endTs(f)).order("id"), 20000);
    const rows = ((data ?? []) as DispatchOrderRow[]).filter((o) => matches(f, customerName, { customer: o.customer_name, order: o.order_number, dispatch: o.dispatch_number, vehicle: o.vehicles, transporter: o.transporter_name }))
      .map((o) => { const actual = istDate(o.dispatch_date); const late = actual ? Math.round((new Date(actual).getTime() - new Date(o.planned_dispatch_date).getTime()) / 86400000) : null;
        return { customer: o.customer_name, dispatch: o.dispatch_number, order: o.order_number, planned_date: o.planned_dispatch_date, actual_date: actual, days_late: late,
          on_time: late === null ? "" : late <= 0 ? "On time" : "Late", planned: n(o.planned_quantity), dispatched: n(o.dispatched_quantity), fill: n(o.planned_quantity) ? Math.round((n(o.dispatched_quantity) / n(o.planned_quantity)) * 1000) / 10 : 0 }; });
    const onTime = rows.filter((r) => r.on_time === "On time").length;
    return out(`Customer delivery performance · ${period}`, [C("customer", "Customer"), C("dispatch", "Dispatch"), C("order", "Order"), C("planned_date", "Planned", "date"), C("actual_date", "Dispatched", "date"),
      C("days_late", "Days late"), C("on_time", "On time?"), num("planned", "Planned qty"), num("dispatched", "Dispatched qty"), C("fill", "Fill %", "percent")], rows,
      { note: `${onTime} of ${rows.length} dispatch orders left on or before the planned date (${rows.length ? Math.round((onTime / rows.length) * 100) : 0}%).` });
  }

  // returns & damaged
  const { data } = await allRows(supabase.from("v_customer_returns").select("*").gte("return_date", f.from).lte("return_date", f.to).order("return_date").order("id"), 20000);
  const rows = ((data ?? []) as ReturnRow[]).filter((r) => matches(f, customerName, { customer: r.customer_name, vehicle: r.vehicle_number }));
  return out(`Returned and damaged goods · ${period}`, [C("return", "Return"), C("date", "Date", "date"), C("type", "Type"), C("customer", "Customer"), C("vehicle", "Vehicle"), C("dispatch_txn", "Original dispatch"),
    num("qty", "Returned"), num("good", "Good (back to stock)"), num("damaged", "Damaged"), num("pending", "Pending inspection"), C("reason", "Reason")],
    rows.map((r) => ({ return: r.return_number, date: r.return_date, type: r.return_type === "dispatch_reversal" ? "Dispatch reversal" : "Customer return", customer: r.customer_name,
      vehicle: r.vehicle_number, dispatch_txn: r.original_transaction_number, qty: n(r.quantity), good: n(r.good_quantity), damaged: n(r.damaged_quantity),
      pending: n(r.quantity) - n(r.good_quantity) - n(r.damaged_quantity), reason: r.reason })));
}
