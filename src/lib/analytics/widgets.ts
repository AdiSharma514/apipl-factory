/**
 * Control Tower widgets. A widget is only shown when the user holds one of its
 * permissions (the database enforces the same rights on the data), so saved
 * preferences can hide or reorder widgets but never reveal one.
 */
export type WidgetId =
  | "attention" | "production_kpis" | "machine_kpis" | "inventory_kpis" | "order_kpis" | "production_trend" | "machine_oee"
  | "downtime_pareto" | "wip_process" | "delayed_jobs" | "pending_dispatch" | "top_customers" | "costing" | "materials";
export type LayoutId = "owner" | "production" | "planning" | "dispatch";

export const widgetCatalog: { id: WidgetId; title: string; description: string; any: string[] }[] = [
  { id: "attention", title: "Needs attention today", description: "Open management alerts, most severe first", any: ["alerts.view"] },
  { id: "production_kpis", title: "Production", description: "Output, target, achievement and rejection", any: ["analytics.control_tower", "analytics.production"] },
  { id: "machine_kpis", title: "Machine performance", description: "Machine status now, availability and downtime", any: ["analytics.control_tower", "analytics.production"] },
  { id: "inventory_kpis", title: "Inventory", description: "WIP, finished goods, reserved, loading and dispatched", any: ["analytics.control_tower", "analytics.dispatch", "analytics.production"] },
  { id: "order_kpis", title: "Orders", description: "Active orders and jobs, delays and overdue deliveries", any: ["analytics.control_tower", "analytics.orders", "analytics.production", "analytics.dispatch"] },
  { id: "production_trend", title: "Production trend", description: "Target vs accepted output over the period", any: ["analytics.control_tower", "analytics.production"] },
  { id: "machine_oee", title: "Machine efficiency", description: "Availability, performance, quality and OEE per machine", any: ["analytics.control_tower", "analytics.production"] },
  { id: "downtime_pareto", title: "Downtime by cause", description: "Where machine time was lost", any: ["analytics.control_tower", "analytics.production"] },
  { id: "wip_process", title: "WIP by process", description: "Where work is waiting (bottlenecks)", any: ["analytics.control_tower", "analytics.production"] },
  { id: "delayed_jobs", title: "Delayed jobs", description: "Jobs past their expected completion", any: ["analytics.control_tower", "analytics.production", "analytics.orders"] },
  { id: "pending_dispatch", title: "Pending dispatch", description: "Dispatch orders not yet dispatched", any: ["analytics.control_tower", "analytics.dispatch"] },
  { id: "top_customers", title: "Top customers", description: "Order volume, dispatch and on-time delivery", any: ["analytics.control_tower", "analytics.orders", "analytics.dispatch"] },
  { id: "costing", title: "Manufacturing cost", description: "Actual cost per box and overruns (confidential)", any: ["costing.view"] },
  { id: "materials", title: "Raw material", description: "Material used in the period and items below reorder level", any: ["analytics.materials", "materials.view"] },
];

export const layouts: Record<LayoutId, { label: string; widgets: WidgetId[] }> = {
  owner: { label: "Owner (consolidated)", widgets: ["attention", "production_kpis", "machine_kpis", "inventory_kpis", "order_kpis", "production_trend", "machine_oee",
    "downtime_pareto", "wip_process", "delayed_jobs", "pending_dispatch", "top_customers", "costing", "materials"] },
  production: { label: "Production Manager", widgets: ["attention", "production_kpis", "machine_kpis", "production_trend", "machine_oee", "downtime_pareto", "wip_process", "delayed_jobs", "inventory_kpis"] },
  planning: { label: "Planning Manager", widgets: ["attention", "order_kpis", "production_kpis", "delayed_jobs", "machine_oee", "wip_process", "top_customers", "production_trend"] },
  dispatch: { label: "Dispatch Manager", widgets: ["attention", "inventory_kpis", "order_kpis", "pending_dispatch", "top_customers"] },
};

export function defaultLayout(roleCode: string | undefined): LayoutId {
  if (roleCode === "production_manager" || roleCode === "production_entry") return "production";
  if (roleCode === "planning_manager" || roleCode === "planning_entry") return "planning";
  if (roleCode === "dispatch_manager" || roleCode === "dispatch_entry" || roleCode === "store_keeper") return "dispatch";
  return "owner";
}

export interface WidgetPref { id: WidgetId; visible: boolean }

/** Widgets to render: saved order/visibility, else the layout's list — always limited to what the user may see. */
export function resolveWidgets(can: (p: string) => boolean, layout: LayoutId, saved: WidgetPref[] | null): { id: WidgetId; visible: boolean }[] {
  const allowed = new Set(widgetCatalog.filter((w) => w.any.some(can)).map((w) => w.id));
  const base = layouts[layout].widgets;
  const order: { id: WidgetId; visible: boolean }[] = saved?.length
    ? saved.filter((w) => widgetCatalog.some((c) => c.id === w.id))
    : base.map((id) => ({ id, visible: true }));
  // allowed widgets not in the saved list are offered (hidden) at the end
  for (const w of widgetCatalog) if (!order.some((o) => o.id === w.id)) order.push({ id: w.id, visible: !saved?.length && base.includes(w.id) });
  return order.filter((w) => allowed.has(w.id));
}
