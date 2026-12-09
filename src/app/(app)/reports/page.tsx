import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { buildReport, parseFilters } from "@/lib/production/reports";
import { loadShifts } from "@/lib/production/queries";
import { ReportsView } from "./reports-view";

export const metadata: Metadata = { title: "Reports" };
export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePermission("reports.view");
  const { tab, f } = parseFilters(await searchParams);
  const supabase = await createClient();
  const [report, machinesRes, shifts, customersRes] = await Promise.all([
    buildReport(supabase, tab, f),
    supabase.from("v_machine_live").select("id, machine_code, machine_name").order("machine_code"),
    loadShifts(supabase),
    supabase.from("v_production_jobs").select("customer_code, customer_name").limit(5000),
  ]);
  const customers = [...new Map(((customersRes.data ?? []) as { customer_code: string; customer_name: string }[]).map((c) => [c.customer_code, c.customer_name])).entries()]
    .map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  return (
    <div className="mx-auto max-w-[1700px]">
      <PageHeader eyebrow="Reports & analytics" title="Production reports" description="Filter, review and export. Times and dates are IST." />
      <ReportsView report={report} tab={tab} filters={f}
        machines={((machinesRes.data ?? []) as { id: string; machine_code: string }[]).map((m) => ({ value: m.id, label: m.machine_code }))}
        shifts={shifts.map((s) => ({ value: s.id, label: `${s.shift_code} — ${s.shift_name}` }))} customers={customers} />
    </div>
  );
}
