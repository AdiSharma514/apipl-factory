import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Boxes, Cog, Factory, ScrollText, Users } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MachineStatusBadge, type MachineStatus } from "@/components/ui/status-badge";
import { Badge } from "@/components/ui/badge";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { P } from "@/lib/permissions";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";
import { DashboardLive } from "./live";

export const metadata: Metadata = { title: "Dashboard" };

const statusOrder: MachineStatus[] = ["running", "breakdown", "maintenance", "idle"];
const statusTile: Record<MachineStatus, string> = {
  running: "border-l-running",
  breakdown: "border-l-breakdown bg-breakdown-bg/40",
  maintenance: "border-l-maintenance",
  idle: "border-l-idle",
};

interface MachineRow {
  id: string;
  machine_code: string;
  machine_name: string;
  department: string | null;
  current_status: MachineStatus;
  status_changed_at: string;
  default_operator: { employee_name: string } | null;
}

export default async function DashboardPage() {
  const ctx = await requirePermission(P.dashboardView);
  const supabase = await createClient();

  const count = async (table: string, perm: string) => {
    if (!ctx.can(perm)) return null;
    const { count } = await supabase.from(table).select("id", { count: "exact", head: true }).eq("is_active", true);
    return count ?? 0;
  };

  const [customers, products, operators, machinesRes, activity] = await Promise.all([
    count("customers", P.customersView),
    count("products", P.productsView),
    count("operators", P.operatorsView),
    ctx.can(P.machinesView)
      ? supabase
          .from("machines")
          .select("id, machine_code, machine_name, department, current_status, status_changed_at, default_operator:operators!machines_default_operator_fkey(employee_name)")
          .eq("is_active", true)
          .order("machine_code")
      : Promise.resolve({ data: null }),
    ctx.can(P.auditView)
      ? supabase.from("audit_logs").select("id, occurred_at, username, action, module, new_values, old_values").order("occurred_at", { ascending: false }).limit(8)
      : Promise.resolve({ data: null }),
  ]);

  const machines = (machinesRes.data ?? []) as unknown as MachineRow[];
  const byStatus = Object.fromEntries(statusOrder.map((s) => [s, machines.filter((m) => m.current_status === s).length])) as Record<MachineStatus, number>;
  const now = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());

  const kpis = [
    ctx.can(P.machinesView) && { label: "Machines running", value: `${byStatus.running} / ${machines.length}`, icon: Cog, href: "/masters/machines", accent: byStatus.running > 0 ? "text-running" : "text-navy-900" },
    customers !== null && { label: "Active customers", value: customers, icon: Users, href: "/masters/customers" },
    products !== null && { label: "Active products", value: products, icon: Boxes, href: "/masters/products" },
    operators !== null && { label: "Active operators", value: operators, icon: Factory, href: "/masters/operators" },
  ].filter(Boolean) as { label: string; value: number | string; icon: typeof Cog; href: string; accent?: string }[];

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        eyebrow={now}
        title={`Welcome, ${ctx.fullName.split(" ")[0]}`}
        description={`${ctx.role?.name ?? ""}${ctx.plant ? ` · ${ctx.plant.name}` : ""}`}
        actions={<DashboardLive tables={["machines", "customers", "products", "operators"]} />}
      />

      {kpis.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {kpis.map((k) => (
            <Link key={k.label} href={k.href} className="group">
              <Card className="h-full transition-shadow group-hover:shadow-md">
                <CardContent className="flex items-start justify-between gap-2 p-4 sm:p-5">
                  <div>
                    <div className="text-xs font-medium text-muted-foreground">{k.label}</div>
                    <div className={cn("mt-1 text-2xl font-semibold tabular-nums sm:text-3xl", k.accent ?? "text-navy-900")}>{k.value}</div>
                  </div>
                  <span className="rounded-md bg-secondary p-2 text-navy-700">
                    <k.icon className="size-4" />
                  </span>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        {ctx.can(P.machinesView) && (
          <Card className="xl:col-span-2">
            <CardHeader className="flex-row items-start justify-between">
              <div>
                <CardTitle>Machine status board</CardTitle>
                <CardDescription>Current status from the machine master. Live production updates arrive with Phase 2.</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <div className="mb-4 flex flex-wrap gap-2">
                {statusOrder.map((s) => (
                  <span key={s} className="inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs">
                    <MachineStatusBadge status={s} />
                    <span className="font-semibold tabular-nums">{byStatus[s]}</span>
                  </span>
                ))}
              </div>
              {machines.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">No active machines configured.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {machines.map((m) => (
                    <div key={m.id} className={cn("rounded-md border border-l-4 bg-card p-3", statusTile[m.current_status])}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-medium text-muted-foreground">{m.machine_code}</div>
                          <div className="truncate text-sm font-medium text-navy-900">{m.machine_name}</div>
                        </div>
                        <MachineStatusBadge status={m.current_status} />
                      </div>
                      <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="truncate">{m.default_operator?.employee_name ?? m.department ?? "—"}</span>
                        <span title={formatDateTime(m.status_changed_at)}>since {timeAgo(m.status_changed_at)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <div className="space-y-6">
          {activity.data && (
            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle>Recent activity</CardTitle>
                <Link href="/audit-logs" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                  All logs <ArrowRight className="size-3" />
                </Link>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3">
                  {(activity.data as { id: number; occurred_at: string; username: string | null; action: string; module: string; new_values: Record<string, unknown> | null; old_values: Record<string, unknown> | null }[]).map((a) => {
                    const v = a.new_values ?? a.old_values ?? {};
                    const label = String(v.customer_code ?? v.product_code ?? v.machine_code ?? v.employee_id ?? v.process_code ?? v.shift_code ?? v.code ?? v.email ?? v.key ?? v.target_email ?? "");
                    return (
                      <li key={a.id} className="flex gap-3 text-sm">
                        <ScrollText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <div className="truncate">
                            <span className="font-medium">{a.username ?? "system"}</span>{" "}
                            <span className="text-muted-foreground">{a.action === "INSERT" ? "created" : a.action === "UPDATE" ? "updated" : a.action === "PASSWORD_RESET" ? "reset password for" : "deleted"}</span>{" "}
                            <span>{a.module.replace(/_/g, " ")}</span> <span className="font-mono text-xs">{label}</span>
                          </div>
                          <div className="text-xs text-muted-foreground">{timeAgo(a.occurred_at)}</div>
                        </div>
                      </li>
                    );
                  })}
                  {activity.data.length === 0 && <li className="text-sm text-muted-foreground">No activity yet.</li>}
                </ul>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Coming next</CardTitle>
              <CardDescription>Production planning is live — see Production Planning in the menu.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {["Live machine monitoring", "Production entries", "Work in progress", "Finished goods", "Dispatch & loading", "Reports"].map((m) => (
                <Badge key={m} variant="outline">
                  {m}
                </Badge>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
