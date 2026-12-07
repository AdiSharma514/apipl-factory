import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadMachines, loadOperators, loadUnscheduledOperations } from "@/lib/planning/queries";
import { loadSchedule } from "@/lib/planning/schedule";
import { addDays, istDayStart, todayIst } from "@/lib/planning/time";
import { MachineBoard } from "./machine-board";

export const metadata: Metadata = { title: "Machine Planning" };

export default async function MachinePlanningPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const ctx = await requirePermission("planning.view");
  const { date } = await searchParams;
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayIst();
  const supabase = await createClient();
  const [machines, operators, operations, schedule] = await Promise.all([
    loadMachines(supabase),
    loadOperators(supabase),
    loadUnscheduledOperations(supabase),
    loadSchedule(supabase, istDayStart(day).toISOString(), istDayStart(addDays(day, 7)).toISOString()),
  ]);

  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader
        eyebrow="Production Planning"
        title="Machine planning board"
        description="Every active machine with its current and upcoming jobs for the next 7 days. Assigning a job does not start production or change machine status."
      />
      <MachineBoard
        day={day}
        machines={machines}
        operators={operators}
        operations={operations}
        schedule={schedule}
        perms={{ canAllocate: ctx.can("machine_allocation.manage"), canApprove: ctx.can("planning.approve"), canManage: ctx.can("planning.manage") }}
      />
    </div>
  );
}
