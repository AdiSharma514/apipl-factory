/**
 * Permission codes. These mirror rows in public.permissions (seeded by
 * migration 20261207000600). The DATABASE is the source of truth and enforces
 * them through RLS; the frontend uses them only to shape the UI.
 */
export const P = {
  dashboardView: "dashboard.view",
  customersView: "customers.view",
  customersManage: "customers.manage",
  productsView: "products.view",
  productsManage: "products.manage",
  machinesView: "machines.view",
  machinesManage: "machines.manage",
  processesView: "processes.view",
  processesManage: "processes.manage",
  operatorsView: "operators.view",
  operatorsManage: "operators.manage",
  shiftsView: "shifts.view",
  shiftsManage: "shifts.manage",
  unitsView: "units.view",
  unitsManage: "units.manage",
  usersView: "users.view",
  usersManage: "users.manage",
  auditView: "audit.view",
  settingsView: "settings.view",
  settingsManage: "settings.manage",
} as const;

export type PermissionCode = (typeof P)[keyof typeof P] | (string & {});
