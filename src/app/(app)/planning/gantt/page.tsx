import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadMachines, loadOperators, loadUnscheduledOperations } from "@/lib/planning/queries";
import { loadSchedule } from "@/lib/planning/schedule";
import { addDays, istDayStart, todayIst } from "@/lib/planning/time";
import { GanttView } from "./gantt-view";

export const metadata: Metadata = { title: "Gantt Chart" };

export default async function GanttPage({ searchParams }: { searchParams: Promise<{ date?: string; days?: string }> }) {
  const ctx = await requirePermission("planning.view");
  const sp = await searchParams;
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : todayIst();
  const days = [1, 3, 7, 14].includes(Number(sp.days)) ? Number(sp.days) : 3;
  const supabase = await createClient();
  const [machines, operators, operations, schedule] = await Promise.all([
    loadMachines(supabase),
    loadOperators(supabase),
    loadUnscheduledOperations(supabase),
    loadSchedule(supabase, istDayStart(date).toISOString(), istDayStart(addDays(date, days)).toISOString()),
  ]);
  return (
    <div className="mx-auto max-w-[1800px]">
      <PageHeader eyebrow="Production Planning" title="Machine-wise Gantt chart"
        description="Live schedule from the database. Drag a bar sideways to reschedule or onto another machine to reassign — you will be asked to confirm with a reason." />
      <GanttView
        date={date} days={days} machines={machines} operators={operators} operations={operations} schedule={schedule}
        perms={{ canAllocate: ctx.can("machine_allocation.manage"), canApprove: ctx.can("planning.approve"), canManage: ctx.can("planning.manage") }}
      />
    </div>
  );
}
