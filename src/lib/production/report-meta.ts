/** Report definitions shared by the server builder and the client view. */
export type ProductionReportTab = "daily" | "machine" | "job" | "shift" | "wip";
export type FgReportTab =
  | "fg_stock" | "fg_customer" | "fg_product" | "fg_job" | "order_dispatch" | "daily_dispatch" | "vehicle_dispatch" | "transporter_dispatch"
  | "pending_dispatch" | "partial_dispatch" | "loading_performance" | "fg_ageing" | "stock_ledger" | "delivery_performance" | "returns";
export type ReportTab = ProductionReportTab | FgReportTab;
export const reportTabs: { id: ReportTab; label: string; description: string; group?: "fg" }[] = [
  { id: "daily", label: "Daily production", description: "Gross, rejected and accepted quantity per day and machine (posted entries, by shift date)." },
  { id: "machine", label: "Machine-wise", description: "Running, idle and downtime hours from the machine status history, utilisation % (running ÷ time covered) and output." },
  { id: "job", label: "Job-wise", description: "Planned vs accepted at every operation for jobs with production in the period or still open." },
  { id: "shift", label: "Shift-wise", description: "Output per shift and machine, with rejection %." },
  { id: "wip", label: "WIP & ageing", description: "Current WIP at every operation with age of the oldest quantity still waiting (FIFO)." },
  { id: "fg_stock", group: "fg", label: "FG stock", description: "Every finished-goods lot in store with available, reserved, loading, hold, damaged and returned quantity (current, from the FG ledger)." },
  { id: "fg_customer", group: "fg", label: "Customer-wise FG", description: "Finished goods in store per customer (current)." },
  { id: "fg_product", group: "fg", label: "Product-wise FG", description: "Finished goods in store per product (current)." },
  { id: "fg_job", group: "fg", label: "Job-wise FG", description: "Received, in store and dispatched per production job (current)." },
  { id: "order_dispatch", group: "fg", label: "Order-wise dispatch", description: "Ordered → produced → FG → reserved → loaded → dispatched → pending for every open order item (current)." },
  { id: "daily_dispatch", group: "fg", label: "Daily dispatch", description: "Quantity dispatched per day, customer, dispatch and vehicle in the period." },
  { id: "vehicle_dispatch", group: "fg", label: "Vehicle-wise dispatch", description: "Trips and quantity per vehicle in the period." },
  { id: "transporter_dispatch", group: "fg", label: "Transporter-wise dispatch", description: "Trips and quantity per transporter in the period." },
  { id: "pending_dispatch", group: "fg", label: "Pending dispatch", description: "Order items with quantity still to dispatch, with stock available and overdue quantity (current)." },
  { id: "partial_dispatch", group: "fg", label: "Partial dispatch", description: "Order items dispatched in part (current)." },
  { id: "loading_performance", group: "fg", label: "Loading performance", description: "Planned vs loaded, loading time and wait until dispatch confirmation, per vehicle trip loaded in the period." },
  { id: "fg_ageing", group: "fg", label: "FG ageing", description: "Finished goods in store by age since receipt (current)." },
  { id: "stock_ledger", group: "fg", label: "Stock movement ledger", description: "Every FG ledger line in the period." },
  { id: "delivery_performance", group: "fg", label: "Delivery performance", description: "Planned vs actual dispatch date for dispatch orders dispatched in the period." },
  { id: "returns", group: "fg", label: "Returns & damaged", description: "Customer returns and dispatch reversals in the period with inspection result." },
];

export interface ReportFilters {
  from: string; to: string; machine?: string; shift?: string; customer?: string;
  product?: string; job?: string; order?: string; dispatch?: string; vehicle?: string; transporter?: string;
}
export const textFilterKeys = ["product", "job", "order", "dispatch", "vehicle", "transporter"] as const;
export type ColType = "text" | "number" | "percent" | "hours" | "date";
export interface ReportColumn { key: string; label: string; type: ColType }
export interface ReportData {
  tab: ReportTab; title: string; columns: ReportColumn[]; rows: Record<string, string | number | null>[];
  totals?: Record<string, string | number | null>; note?: string;
}

