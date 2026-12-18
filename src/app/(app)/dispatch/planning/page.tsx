import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { addDays, todayIst } from "@/lib/planning/time";
import type { DispatchOrderRow, LoadingSessionRow } from "@/lib/fg/types";
import { DispatchCalendar, type CalView } from "./calendar";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Dispatch Planning" };

function range(view: CalView, date: string) {
  if (view === "day") return { from: date, to: date };
  if (view === "week") {
    const dow = (new Date(`${date}T12:00:00+05:30`).getUTCDay() + 6) % 7; // Monday first
    const from = addDays(date, -dow);
    return { from, to: addDays(from, 6) };
  }
  const from = `${date.slice(0, 7)}-01`;
  const next = new Date(`${from}T12:00:00+05:30`); next.setUTCMonth(next.getUTCMonth() + 1);
  return { from, to: addDays(next.toISOString().slice(0, 10), -1) };
}

export default async function DispatchPlanningPage({ searchParams }: { searchParams: Promise<{ view?: string; date?: string }> }) {
  const ctx = await requirePermission("dispatch.view");
  const sp = await searchParams;
  const view = (["day", "week", "month"].includes(sp.view ?? "") ? sp.view : "week") as CalView;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? "") ? sp.date! : todayIst();
  const { from, to } = range(view, date);
  const supabase = await createClient();
  const [ordersRes, sessRes, logsRes] = await Promise.all([
    allRows(supabase.from("v_dispatch_orders").select("*").gte("planned_dispatch_date", from).lte("planned_dispatch_date", to).neq("status", "cancelled").order("planned_dispatch_date").order("id")),
    allRows(supabase.from("v_loading_sessions").select("*").gte("loading_date", from).lte("loading_date", to).neq("status", "cancelled").order("id")),
    supabase.from("dispatch_status_logs").select("id, entity_id, from_status, to_status, reason, changed_by_name, changed_at").eq("action", "rescheduled").order("changed_at", { ascending: false }).limit(100),
  ]);
  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Dispatch" title="Dispatch planning" description="Planned dispatches by day with vehicle allocation and loading schedule. Managers can reschedule; every change is kept." />
      <DispatchCalendar view={view} date={date} from={from} to={to} orders={(ordersRes.data ?? []) as DispatchOrderRow[]} sessions={(sessRes.data ?? []) as LoadingSessionRow[]}
        logs={(logsRes.data ?? []) as { id: number; entity_id: string; from_status: string; to_status: string; reason: string; changed_by_name: string; changed_at: string }[]}
        canReschedule={ctx.can("dispatch.approve")} />
    </div>
  );
}
