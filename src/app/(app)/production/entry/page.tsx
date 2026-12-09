import type { Metadata } from "next";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadOperators } from "@/lib/planning/queries";
import { loadMachineLive, loadShifts } from "@/lib/production/queries";
import type { EntryTarget } from "@/lib/production/types";
import { EntryWizard } from "./entry-wizard";

export const metadata: Metadata = { title: "Record production" };

export default async function ProductionEntryPage({ searchParams }: { searchParams: Promise<{ machine?: string; operation?: string }> }) {
  const ctx = await requirePermission("production.entry");
  const sp = await searchParams;
  const supabase = await createClient();
  const [targetsRes, machines, operators, shifts] = await Promise.all([
    supabase.from("v_entry_targets").select("*").order("scheduled_start_at"),
    loadMachineLive(supabase),
    loadOperators(supabase),
    loadShifts(supabase),
  ]);
  return (
    <EntryWizard
      targets={(targetsRes.data ?? []) as EntryTarget[]}
      machines={machines.map((m) => ({ id: m.id, machine_code: m.machine_code, machine_name: m.machine_name, display_status: m.display_status, department: m.department }))}
      operators={operators}
      shifts={shifts}
      initialMachine={sp.machine ?? null}
      initialOperation={sp.operation ?? null}
      canApprove={ctx.can("production.approve")}
    />
  );
}
