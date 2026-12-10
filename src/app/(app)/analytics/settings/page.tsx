import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { SettingsView } from "./settings-view";

export const metadata: Metadata = { title: "Machine targets & planned breaks" };

export default async function AnalyticsSettingsPage() {
  const ctx = await requireAny(["analytics.configure", "analytics.production"]);
  const supabase = await createClient();
  const [machines, targets, ideals, breaks, shifts] = await Promise.all([
    supabase.from("machines").select("id, machine_code, machine_name, capacity, capacity_basis, process:processes(process_name)").eq("is_active", true).order("machine_code"),
    supabase.from("machine_performance_targets").select("*").order("effective_from", { ascending: false }),
    supabase.from("machine_ideal_cycle_times").select("*").order("effective_from", { ascending: false }),
    supabase.from("planned_breaks").select("*").order("start_time"),
    supabase.from("shifts").select("id, shift_code, shift_name, start_time, end_time").eq("is_active", true).order("start_time"),
  ]);
  return (
    <div className="mx-auto max-w-[1500px]">
      <PageHeader eyebrow="Management analytics" title="Machine targets, ideal cycle times & planned breaks"
        description="Used by availability, performance and OEE. Targets and ideal cycle times keep their history — a change is a new row with a new effective date." />
      <SettingsView canEdit={ctx.can("analytics.configure")}
        machines={(machines.data ?? []).map((m) => ({ id: m.id, code: m.machine_code, name: m.machine_name, capacity: m.capacity, basis: m.capacity_basis,
          process: (m.process as unknown as { process_name: string } | null)?.process_name ?? null }))}
        targets={targets.data ?? []} ideals={ideals.data ?? []} breaks={breaks.data ?? []} shifts={shifts.data ?? []} />
    </div>
  );
}
