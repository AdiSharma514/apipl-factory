import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadMachines, loadOperators, loadUnscheduledOperations } from "@/lib/planning/queries";
import { loadSchedule } from "@/lib/planning/schedule";
import { addDays, istDayStart, monthStart, todayIst, weekStart } from "@/lib/planning/time";
import { CalendarView, type CalendarMode } from "./calendar-view";

export const metadata: Metadata = { title: "Production Calendar" };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ view?: string; date?: string; group?: string }> }) {
  const ctx = await requirePermission("planning.view");
  const sp = await searchParams;
  const view: CalendarMode = sp.view === "day" || sp.view === "month" ? sp.view : "week";
  const group = sp.group === "customer" ? "customer" : "machine";
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : todayIst();

  let from: string, days: number;
  if (view === "day") { from = date; days = 1; }
  else if (view === "week") { from = weekStart(date); days = 7; }
  else {
    from = weekStart(monthStart(date));
    days = 42;
  }
  const supabase = await createClient();
  const [machines, operators, operations, schedule] = await Promise.all([
    loadMachines(supabase),
    loadOperators(supabase),
    loadUnscheduledOperations(supabase),
    loadSchedule(supabase, istDayStart(from).toISOString(), istDayStart(addDays(from, days)).toISOString()),
  ]);

  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Production Planning" title="Production calendar"
        description="Drag a job to another day to reschedule it, or to another machine to reassign it (reason required). Drag an unscheduled job onto a machine-day to allocate it." />
      <CalendarView
        view={view} group={group} date={date} from={from} days={days}
        machines={machines} operators={operators} operations={operations} schedule={schedule}
        perms={{ canAllocate: ctx.can("machine_allocation.manage"), canApprove: ctx.can("planning.approve"), canManage: ctx.can("planning.manage") }}
      />
    </div>
  );
}
