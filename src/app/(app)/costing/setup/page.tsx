import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { SetupView } from "./setup-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Costing setup" };

export default async function CostingSetupPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAny(["costing.view"]);
  const sp = await searchParams;
  const tab = ["heads", "rates", "formulas"].includes(sp.tab ?? "") ? sp.tab! : "rates";
  const supabase = await createClient();
  const [heads, rates, formulas, processes, machines] = await Promise.all([
    supabase.from("cost_heads").select("*").order("sort_order"),
    allRows(supabase.from("v_cost_rates").select("*").order("effective_from", { ascending: false }).order("id"), 2000),
    allRows(supabase.from("costing_formulas").select("*").order("product_type").order("effective_from", { ascending: false }).order("id")),
    supabase.from("processes").select("id, process_name").eq("is_active", true).order("sequence_no"),
    supabase.from("machines").select("id, machine_name").eq("is_active", true).order("machine_name"),
  ]);
  return (
    <div className="mx-auto max-w-[1500px]">
      <Link href="/costing" className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Costing</Link>
      <PageHeader eyebrow="Confidential" title="Cost heads, rates & formulas"
        description="Rates and formulas are history: a change is a new row from a new date, so costing versions already calculated never change." />
      <SetupView tab={tab} canManage={ctx.can("costing.manage")} heads={heads.data ?? []} rates={rates.data ?? []} formulas={formulas.data ?? []}
        processes={(processes.data ?? []).map((p) => ({ value: p.id, label: p.process_name }))} machines={(machines.data ?? []).map((m) => ({ value: m.id, label: m.machine_name }))} />
    </div>
  );
}
