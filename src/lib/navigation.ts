import {
  LayoutDashboard,
  CalendarRange,
  Activity,
  Layers,
  PackageCheck,
  Truck,
  BarChart3,
  Database,
  Users,
  ScrollText,
  Settings,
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
  { title: "Dashboard", href: "/dashboard", icon: LayoutDashboard, permission: P.dashboardView },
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
  { title: "Finished Goods", icon: PackageCheck, comingSoon: true },
  { title: "Dispatch & Loading", icon: Truck, comingSoon: true },
  { title: "Reports & Analytics", href: "/reports", icon: BarChart3, permission: "reports.view" },
  {
    title: "Masters",
    icon: Database,
    children: [
      { title: "Customers", href: "/masters/customers", permission: P.customersView },
      { title: "Products", href: "/masters/products", permission: P.productsView },
      { title: "Machines", href: "/masters/machines", permission: P.machinesView },
      { title: "Processes", href: "/masters/processes", permission: P.processesView },
      { title: "Operators", href: "/masters/operators", permission: P.operatorsView },
      { title: "Shifts", href: "/masters/shifts", permission: P.shiftsView },
      { title: "Units", href: "/masters/units", permission: P.unitsView },
    ],
  },
  { title: "User Management", href: "/users", icon: Users, permission: P.usersView },
  { title: "Audit Logs", href: "/audit-logs", icon: ScrollText, permission: P.auditView },
  { title: "Settings", href: "/settings", icon: Settings, permission: P.settingsView },
];
