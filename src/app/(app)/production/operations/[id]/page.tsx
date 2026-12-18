import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { ProductionEntryRow, TransferRow, WipRow } from "@/lib/production/types";
import { OperationDetail, type OperationRow, type JobHeader, type LedgerRow } from "./operation-detail";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Job operation" };

export default async function OperationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ transfer?: string }> }) {
  const ctx = await requirePermission("production.view");
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data: op } = await supabase.from("v_job_operations").select("*").eq("id", id).maybeSingle();
  if (!op) notFound();
  const [jobRes, routeRes, wipRes, entriesRes, transfersRes, ledgerRes] = await Promise.all([
    supabase.from("v_production_jobs").select("id, job_number, status, priority, planned_quantity, delivery_date, specification, customer_name, order_number").eq("id", op.production_job_id).maybeSingle(),
    allRows(supabase.from("v_job_operations").select("*").eq("production_job_id", op.production_job_id).neq("status", "cancelled").order("operation_sequence").order("id")),
    allRows(supabase.from("v_wip_balances").select("*").eq("production_job_id", op.production_job_id).order("operation_sequence").order("job_operation_id")),
    allRows(supabase.from("v_production_entries").select("*").eq("job_operation_id", id).order("created_at", { ascending: false }).order("id")),
    supabase.from("v_job_operation_transfers").select("*").or(`from_operation_id.eq.${id},to_operation_id.eq.${id}`).order("transferred_at", { ascending: false }),
    supabase.from("wip_transactions").select("id, bucket, txn_type, quantity, created_at, production_entry_id, transfer_id").eq("job_operation_id", id).order("id", { ascending: false }).limit(300),
  ]);
  return (
    <OperationDetail
      op={op as OperationRow}
      job={jobRes.data as unknown as JobHeader}
      route={(routeRes.data ?? []) as OperationRow[]}
      wip={(wipRes.data ?? []) as WipRow[]}
      entries={(entriesRes.data ?? []) as ProductionEntryRow[]}
      transfers={(transfersRes.data ?? []) as TransferRow[]}
      ledger={(ledgerRes.data ?? []) as LedgerRow[]}
      openTransfer={sp.transfer === "1"}
      perms={{ entry: ctx.can("production.entry"), wip: ctx.can("wip.manage"), approve: ctx.can("production.approve"), planning: ctx.can("planning.view") }}
    />
  );
}
