import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { loadFilterOptions } from "@/lib/analytics/queries";
import { ExpensesView } from "./expenses-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Expenses" };

export default async function ExpensesPage() {
  const ctx = await requireAny(["costing.view"]);
  const supabase = await createClient();
  const [expenses, heads, processes, options] = await Promise.all([
    allRows(supabase.from("v_expense_entries").select("*").order("created_at", { ascending: false }).order("id"), 2000),
    supabase.from("cost_heads").select("id, code, name, method").eq("is_active", true).order("sort_order"),
    supabase.from("processes").select("id, process_name").eq("is_active", true).order("sequence_no"),
    loadFilterOptions(supabase, ["machines", "jobs"]),
  ]);
  return (
    <div className="mx-auto max-w-[1500px]">
      <Link href="/costing" className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Costing</Link>
      <PageHeader eyebrow="Confidential" title="Expenses for actual costing"
        description="Electricity, boiler fuel, labour, maintenance and other bills. Approved period expenses are shared between jobs by machine running hours; an expense entered for one job is charged to that job only." />
      <ExpensesView expenses={expenses.data ?? []} canManage={ctx.can("costing.manage")} canApprove={ctx.can("costing.approve")}
        heads={(heads.data ?? []).map((h) => ({ value: h.id, label: h.name }))} processes={(processes.data ?? []).map((p) => ({ value: p.id, label: p.process_name }))}
        machines={options.machines} jobs={options.jobs} />
    </div>
  );
}
