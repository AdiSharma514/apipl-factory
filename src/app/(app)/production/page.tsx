import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardPlus } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadOperators } from "@/lib/planning/queries";
import { loadActiveAssignments, loadMachineLive } from "@/lib/production/queries";
import { MonitorBoard } from "./monitor-board";

export const metadata: Metadata = { title: "Live Machine Monitoring" };

export default async function LiveMonitoringPage() {
  const ctx = await requirePermission("production.view");
  const supabase = await createClient();
  const [machines, assignments, operators] = await Promise.all([
    loadMachineLive(supabase),
    loadActiveAssignments(supabase),
    loadOperators(supabase),
  ]);
  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader
        eyebrow="Production"
        title="Live machine monitoring"
        description="What every machine is doing right now. Status changes only when someone updates it here — assigning a job never starts a machine."
        actions={ctx.can("production.entry") ? <Button asChild><Link href="/production/entry"><ClipboardPlus /> Record production</Link></Button> : undefined}
      />
      <MonitorBoard machines={machines} assignments={assignments} operators={operators} canUpdate={ctx.can("production.entry")} />
    </div>
  );
}
