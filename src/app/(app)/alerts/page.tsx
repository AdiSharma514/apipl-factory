import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { refreshAlerts } from "@/lib/analytics/queries";
import type { AlertRow } from "@/lib/analytics/meta";
import { AlertsView } from "./alerts-view";

export const metadata: Metadata = { title: "Management alerts" };

export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["alerts.view"]);
  const sp = await searchParams;
  const supabase = await createClient();
  await refreshAlerts(supabase);
  const closed = sp.view === "closed";
  const [alerts, rules, users, lastRun] = await Promise.all([
    supabase.from("v_management_alerts").select("*").in("status", closed ? ["resolved", "dismissed"] : ["open", "acknowledged", "in_progress"])
      .order("triggered_at", { ascending: false }).limit(closed ? 300 : 1000),
    supabase.from("management_alert_rules").select("*").order("sort_order"),
    ctx.can("alerts.manage") ? supabase.from("profiles").select("id, full_name, email").eq("is_active", true).order("full_name") : Promise.resolve({ data: [] }),
    supabase.from("analytics_refresh_logs").select("finished_at, details").eq("kind", "alerts").not("finished_at", "is", null).order("finished_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Management intelligence" title="Alerts centre"
        description="Exceptions found in production, machines, quality, WIP, stock, dispatch and costing. One alert per condition — it is not repeated while it stays open." />
      <AlertsView alerts={(alerts.data ?? []) as AlertRow[]} rules={rules.data ?? []} closed={closed} canManage={ctx.can("alerts.manage")}
        users={((users.data ?? []) as { id: string; full_name: string; email: string }[]).map((u) => ({ value: u.id, label: u.full_name || u.email }))}
        lastRun={(lastRun.data?.finished_at as string | undefined) ?? null} />
    </div>
  );
}
