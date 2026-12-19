import {
  LayoutDashboard,
  Gauge,
  Calculator,
  Boxes,
  BellRing,
  CalendarRange,
  Activity,
  Layers,
  PackageCheck,
  Truck,
  ShoppingCart,
  BarChart3,
  Database,
  Users,
  ScrollText,
  Settings,
  BadgeIndianRupee,
  ShieldCheck,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { P } from "./permissions";

export interface NavChild {
  title: string;
  href: string;
  permission: string;
  /** match only the exact path (for a group's overview page) */
  exact?: boolean;
}

export interface NavItem {
  title: string;
  href?: string;
  icon: LucideIcon;
  permission?: string;
  /** Not built yet — rendered disabled with a "Soon" tag, never as a fake page. */
  comingSoon?: boolean;
  children?: NavChild[];
}

export const navigation: NavItem[] = [
  { title: "Control Tower", href: "/control-tower", icon: Gauge, permission: "analytics.control_tower|analytics.production|analytics.orders|analytics.dispatch" },
  { title: "Dashboard", href: "/dashboard", icon: LayoutDashboard, permission: P.dashboardView },
  {
    title: "Sales",
    icon: BadgeIndianRupee,
    children: [
      { title: "Sales Dashboard", href: "/sales", permission: "sales.view", exact: true },
      { title: "Customers", href: "/sales/customers", permission: "customers.view|sales.view" },
      { title: "Products & Specifications", href: "/sales/products", permission: "products.view|sales.view" },
      { title: "Quotations", href: "/sales/quotations", permission: "sales.view|quotations.manage" },
      { title: "Sales Orders", href: "/sales/orders", permission: "sales.view" },
      { title: "Customer Pricing", href: "/sales/pricing", permission: "pricing.view|pricing.manage" },
      { title: "Receipts & Outstanding", href: "/sales/receipts", permission: "receipts.manage|pricing.view|credit_notes.approve" },
      { title: "Communication", href: "/sales/communication", permission: "sales.view|customers.view" },
      { title: "Sales Reports", href: "/reports?report=sales_order_register", permission: "sales.view" },
      { title: "Sales Settings", href: "/sales/settings", permission: P.settingsManage },
    ],
  },
  {
    title: "Production Planning",
    icon: CalendarRange,
    children: [
      { title: "Planning Dashboard", href: "/planning", permission: "planning.view", exact: true },
      { title: "Customer Orders", href: "/planning/orders", permission: "orders.view" },
      { title: "Production Jobs", href: "/planning/jobs", permission: "planning.view" },
      { title: "Corrugation Plans", href: "/planning/corrugation", permission: "planning.view" },
      { title: "Machine Planning", href: "/planning/machines", permission: "planning.view" },
      { title: "Production Calendar", href: "/planning/calendar", permission: "planning.view" },
      { title: "Gantt Chart", href: "/planning/gantt", permission: "planning.view" },
    ],
  },
  {
    title: "Live Machine Monitoring",
    icon: Activity,
    children: [
      { title: "Machine Board", href: "/production", permission: "production.view", exact: true },
      { title: "Record Production", href: "/production/entry", permission: "production.entry" },
      { title: "Production Entries", href: "/production/entries", permission: "production.view" },
      { title: "Downtime", href: "/production/downtime", permission: "production.view" },
    ],
  },
  { title: "Work In Progress", href: "/wip", icon: Layers, permission: "wip.view" },
  {
    title: "Finished Goods",
    icon: PackageCheck,
    children: [
      { title: "FG Dashboard", href: "/fg", permission: "fg.view", exact: true },
      { title: "FG Stock", href: "/fg/stock", permission: "fg.view" },
      { title: "FG Receipts", href: "/fg/receipts", permission: "fg.view" },
      { title: "Stock Ledger", href: "/fg/ledger", permission: "fg.view" },
    ],
  },
  {
    title: "Dispatch & Loading",
    icon: Truck,
    children: [
      { title: "Dispatch Dashboard", href: "/dispatch", permission: "dispatch.view", exact: true },
      { title: "Dispatch Planning", href: "/dispatch/planning", permission: "dispatch.view" },
      { title: "Dispatch Orders", href: "/dispatch/orders", permission: "dispatch.view" },
      { title: "Vehicle Loading", href: "/dispatch/loading", permission: "dispatch.view" },
      { title: "Dispatch History", href: "/dispatch/history", permission: "dispatch.view" },
      { title: "Customer Deliveries", href: "/dispatch/customers", permission: "dispatch.view" },
      { title: "Returns", href: "/dispatch/returns", permission: "fg.view" },
    ],
  },
  {
    title: "Quality",
    icon: ShieldCheck,
    children: [
      { title: "Quality Dashboard", href: "/quality", permission: "quality.view|quality.inspect|quality.manage", exact: true },
      { title: "Inspections", href: "/quality/inspections", permission: "quality.view|quality.inspect|quality.manage" },
      { title: "Quality Holds", href: "/quality/holds", permission: "quality.view|quality.inspect|quality.manage" },
      { title: "NCR", href: "/quality/ncr", permission: "quality.view|quality.inspect|quality.manage" },
      { title: "CAPA", href: "/quality/capa", permission: "quality.view|quality.inspect|quality.manage" },
      { title: "Customer Complaints", href: "/quality/complaints", permission: "quality.view|quality.raise|quality.manage" },
      { title: "Inspection Templates", href: "/quality/templates", permission: "quality.view|quality.inspect|quality.manage" },
      { title: "Quality Documents", href: "/quality/documents", permission: "quality.view|quality.inspect|quality.manage" },
      { title: "Quality Reports", href: "/reports?report=quality_incoming", permission: "quality.view|quality.manage" },
    ],
  },
  {
    title: "Maintenance",
    icon: Wrench,
    children: [
      { title: "Maintenance Dashboard", href: "/maintenance", permission: "maintenance.view", exact: true },
      { title: "Report a Problem", href: "/maintenance/report", permission: "maintenance.request|production.entry" },
      { title: "Breakdowns", href: "/maintenance/breakdowns", permission: "maintenance.view" },
      { title: "Work Orders", href: "/maintenance/work-orders", permission: "maintenance.view" },
      { title: "PM Plans", href: "/maintenance/plans", permission: "maintenance.view" },
      { title: "Machines & Equipment", href: "/maintenance/machines", permission: "maintenance.view" },
      { title: "Spare Parts", href: "/maintenance/spares", permission: "maintenance.view|materials.view" },
      { title: "Maintenance Reports", href: "/reports?report=maint_breakdowns", permission: "maintenance.view" },
    ],
  },
  {
    title: "Purchase",
    icon: ShoppingCart,
    children: [
      { title: "Purchase Indents", href: "/purchase/indents", permission: "indent.create|purchase.view|purchase.manage|purchase.approve" },
      { title: "Purchase Orders", href: "/purchase/orders", permission: "purchase.view|purchase.manage|grn.manage|purchase.approve" },
      { title: "Goods Receipts (GRN)", href: "/purchase/grn", permission: "purchase.view|purchase.manage|grn.manage|purchase.approve" },
      { title: "Suppliers", href: "/purchase/suppliers", permission: "purchase.view|purchase.manage|grn.manage|purchase.approve" },
    ],
  },
  {
    title: "Raw Materials",
    icon: Boxes,
    children: [
      { title: "Material Stock", href: "/materials", permission: "materials.view|materials.manage|analytics.materials|materials.issue|materials.confirm", exact: true },
      { title: "Stock Inward", href: "/materials/inward", permission: "materials.manage" },
      { title: "Paper Reels", href: "/materials/reels", permission: "materials.view|materials.manage|materials.issue|materials.confirm" },
      { title: "Reel Stock Summary", href: "/materials/stock-summary", permission: "materials.view|materials.manage|materials.issue|materials.confirm|analytics.materials" },
      { title: "Issue to Production", href: "/materials/issues", permission: "materials.issue|materials.confirm|materials.view" },
      { title: "Inventory Ledger", href: "/materials/ledger", permission: "materials.view|materials.manage|materials.issue" },
      { title: "Stock Adjustments", href: "/materials/adjustments", permission: "materials.manage|materials.approve" },
      { title: "Material Setup", href: "/materials/setup", permission: "materials.manage" },
      { title: "Import Reel Stock", href: "/materials/import", permission: "materials.manage" },
    ],
  },
  {
    title: "Management Analytics",
    icon: BarChart3,
    children: [
      { title: "Production", href: "/analytics/production", permission: "analytics.production|analytics.control_tower|analytics.orders" },
      { title: "Machine Efficiency (OEE)", href: "/analytics/machines", permission: "analytics.production|analytics.control_tower" },
      { title: "Downtime", href: "/analytics/downtime", permission: "analytics.production|analytics.control_tower" },
      { title: "Quality & Rejection", href: "/analytics/quality", permission: "analytics.production|analytics.control_tower" },
      { title: "Bottlenecks", href: "/analytics/bottlenecks", permission: "analytics.production|analytics.control_tower" },
      { title: "Material Consumption", href: "/analytics/materials", permission: "analytics.materials|materials.view|analytics.control_tower" },
      { title: "Customers & Orders", href: "/analytics/customers", permission: "analytics.orders|analytics.dispatch|analytics.control_tower" },
      { title: "Dispatch & Logistics", href: "/analytics/dispatch", permission: "analytics.dispatch|analytics.control_tower" },
      { title: "Targets & Breaks", href: "/analytics/settings", permission: "analytics.configure" },
      { title: "Reports", href: "/reports", permission: "reports.view" },
    ],
  },
  { title: "Alerts", href: "/alerts", icon: BellRing, permission: "alerts.view" },
  {
    title: "Costing",
    icon: Calculator,
    children: [
      { title: "Job Costing", href: "/costing", permission: "costing.view", exact: true },
      { title: "Expenses", href: "/costing/expenses", permission: "costing.view" },
      { title: "Heads, Rates & Formulas", href: "/costing/setup", permission: "costing.view" },
    ],
  },
  {
    title: "Masters",
    icon: Database,
    children: [
      { title: "Machines", href: "/masters/machines", permission: P.machinesView },
      { title: "Processes", href: "/masters/processes", permission: P.processesView },
      { title: "Operators", href: "/masters/operators", permission: P.operatorsView },
      { title: "Shifts", href: "/masters/shifts", permission: P.shiftsView },
      { title: "Units", href: "/masters/units", permission: P.unitsView },
      { title: "FG Storage Locations", href: "/masters/locations", permission: "fg.view" },
      { title: "Transporters", href: "/masters/transporters", permission: "transport.view" },
      { title: "Vehicles", href: "/masters/vehicles", permission: "transport.view" },
    ],
  },
  { title: "User Management", href: "/users", icon: Users, permission: P.usersView },
  { title: "Audit Logs", href: "/audit-logs", icon: ScrollText, permission: P.auditView },
  { title: "Settings", href: "/settings", icon: Settings, permission: P.settingsView },
];
