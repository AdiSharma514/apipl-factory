import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { addDays, istDayStart, todayIst } from "@/lib/planning/time";
import type { DowntimeRow } from "@/lib/production/types";
import { DowntimeView } from "./downtime-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Downtime" };
const ymd = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export default async function DowntimePage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await requirePermission("production.view");
  const sp = await searchParams;
  const to = ymd(sp.to) ?? todayIst();
  const from = ymd(sp.from) ?? addDays(to, -29);
  const supabase = await createClient();
  const [rangeRes, openRes, machinesRes] = await Promise.all([
    allRows(supabase.from("v_downtime_entries").select("*").gte("started_at", istDayStart(from).toISOString()).lt("started_at", istDayStart(addDays(to, 1)).toISOString()).order("started_at", { ascending: false }).order("id"), 2000),
    allRows(supabase.from("v_downtime_entries").select("*").is("ended_at", null).order("started_at").order("id")),
    supabase.from("machines").select("id, machine_code, machine_name").eq("is_active", true).order("machine_name"),
  ]);
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Production" title="Downtime" description="Breakdowns and maintenance by machine and category. Open breakdowns are closed by recording how they were resolved." />
      <DowntimeView rows={(rangeRes.data ?? []) as DowntimeRow[]} open={(openRes.data ?? []) as DowntimeRow[]}
        machines={(machinesRes.data ?? []) as { id: string; machine_code: string; machine_name: string }[]}
        from={from} to={to} canEdit={ctx.can("production.entry")} />
    </div>
  );
}
