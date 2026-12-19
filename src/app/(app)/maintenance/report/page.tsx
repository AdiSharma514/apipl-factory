import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ReportForm } from "@/components/maintenance/report-form";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { machineCategory } from "@/lib/quality/meta";

export const metadata: Metadata = { title: "Report a machine problem" };

export default async function ReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAny(["maintenance.request", "production.entry", "maintenance.manage"]);
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.from("machines").select("id, machine_name, machine_code, machine_category, location, current_status").eq("is_active", true).order("machine_name");
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader eyebrow="Maintenance" title="Report a machine problem" />
      <ReportForm initialKind={sp.kind === "request" ? "request" : "breakdown"} initialMachine={sp.machine}
        machines={(data ?? []).map((m) => ({ value: m.id, label: m.machine_name, hint: [machineCategory(m.machine_category), m.location, m.current_status === "breakdown" ? "ALREADY BROKEN DOWN" : null].filter(Boolean).join(" · "), keywords: m.machine_code }))} />
    </div>
  );
}
