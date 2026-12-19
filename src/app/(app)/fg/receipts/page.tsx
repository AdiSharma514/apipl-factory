import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadLocations } from "@/lib/fg/queries";
import type { FgReceiptRow } from "@/lib/fg/types";
import { ReceiptsView, type ReceivableJob } from "./receipts-view";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "FG Receipts" };

export default async function FgReceiptsPage() {
  const ctx = await requirePermission("fg.view");
  const supabase = await createClient();
  const [rRes, jobsRes, locations] = await Promise.all([
    allRows(supabase.from("v_fg_receipts").select("*").order("created_at", { ascending: false }).order("id"), 1000),
    // completed jobs whose final operation still holds accepted output (not yet in FG)
    allRows(supabase.from("v_wip_balances").select("production_job_id, job_number, customer_name, product_name, process_name, output_balance, job_status, next_operation_id")
      .eq("job_status", "completed").is("next_operation_id", null).gt("output_balance", 0).order("job_operation_id")),
    loadLocations(supabase),
  ]);
  return (
    <div className="mx-auto max-w-[1600px]">
      <PageHeader eyebrow="Finished goods" title="FG receipts"
        description="Completed jobs come here automatically for quality approval. Only the approved quantity enters stock; rejected production never does." />
      <ReceiptsView rows={(rRes.data ?? []) as FgReceiptRow[]} receivable={(jobsRes.data ?? []) as ReceivableJob[]} locations={locations}
        perms={{ manage: ctx.can("fg.manage"), approve: ctx.can("fg.approve"), inspect: ctx.can("quality.inspect") }} />
    </div>
  );
}
