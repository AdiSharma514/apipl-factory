import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/analytics/ui";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { CommandButton } from "@/components/purchase/command-button";
import { FormButton } from "@/components/purchase/form-button";
import { AttachmentsPanel, type AttachmentRow } from "@/components/quality/attachments";
import { CapaList } from "@/components/quality/capa-list";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate, qty } from "@/lib/purchase/meta";
import { complaintCategories, complaintCategory, complaintStatus, severities, severityMeta } from "@/lib/quality/meta";
import { complaintAction, createNcr, updateComplaint } from "../../actions";

export const metadata: Metadata = { title: "Customer complaint" };
type R = Record<string, unknown>;

export default async function ComplaintPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["quality.view", "quality.raise", "quality.manage"]);
  const { id } = await params;
  const supabase = await createClient();
  const { data: c } = await supabase.from("v_customer_complaints").select("*").eq("id", id).maybeSingle();
  if (!c) notFound();
  const [{ data: capas }, { data: atts }, { data: people }] = await Promise.all([
    supabase.from("v_quality_capas").select("*").eq("complaint_id", id).order("created_at"),
    supabase.from("qm_attachments").select("*").eq("entity_type", "complaint").eq("entity_id", id).order("uploaded_at"),
    supabase.rpc("qm_people", { p_kind: "all" }),
  ]);
  const live = !["closed", "cancelled"].includes(c.status);
  const canManage = ctx.can("quality.manage");
  const canEdit = ctx.can("quality.raise") || canManage;
  const investigation = [
    { name: "immediate_action", label: "Immediate action", type: "textarea" as const, defaultValue: c.immediate_action ?? "" },
    { name: "root_cause", label: "Root cause", type: "textarea" as const, defaultValue: c.root_cause ?? "" },
    { name: "corrective_action", label: "Corrective action", type: "textarea" as const, defaultValue: c.corrective_action ?? "" },
    { name: "preventive_action", label: "Preventive action", type: "textarea" as const, defaultValue: c.preventive_action ?? "" },
  ];
  return (
    <div className="mx-auto max-w-[1300px] space-y-4">
      <PageHeader eyebrow="Quality · customer complaint" title={c.complaint_number} description={`${c.customer_name} · ${complaintCategory(c.category)} · ${istDate(c.complaint_date)}`}
        actions={live && <>
          {canEdit && <FormButton label="Edit" title={`Edit ${c.complaint_number}`} action={updateComplaint} extra={{ complaint_id: c.id }} success="Complaint updated" fields={[
            { name: "category", label: "Category", type: "select", options: complaintCategories, defaultValue: c.category },
            { name: "severity", label: "Severity", type: "select", options: severities, defaultValue: c.severity },
            { name: "description", label: "Description", type: "textarea", defaultValue: c.description },
            { name: "affected_quantity", label: "Affected quantity", type: "number", min: 0, defaultValue: c.affected_quantity ?? "" }]} />}
          {canEdit && <FormButton label="Investigation" variant="default" title="Investigation and actions" action={updateComplaint} extra={{ complaint_id: c.id }} success="Saved" fields={investigation} />}
          {!c.ncr_id && (ctx.can("quality.inspect") || canManage) && <CommandButton label="Raise NCR" run={createNcr.bind(null, { complaint_id: c.id })} success="NCR raised" />}
          {c.ncr_id && <Button asChild size="sm" variant="outline"><Link href={`/quality/ncr/${c.ncr_id}`}>{c.ncr_number}</Link></Button>}
          {canManage && <FormButton label="Close complaint" title={`Close ${c.complaint_number}`} action={complaintAction} extra={{ complaint_id: c.id, action: "close" }} success="Complaint closed"
            description="Root cause and corrective action are required, and open CAPA actions must be completed."
            fields={[...investigation.slice(1, 3), { name: "customer_response", label: "Customer response", type: "textarea", required: true, defaultValue: c.customer_response ?? "" }]} />}
          {canManage && <FormButton label="Cancel" variant="ghost" title={`Cancel ${c.complaint_number}`} action={complaintAction} extra={{ complaint_id: c.id, action: "cancel" }} success="Complaint cancelled"
            fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} />}
        </>} />
      <div className="rounded-lg border bg-card p-4">
        <div className="mb-3 flex items-center gap-2"><StatusPill meta={complaintStatus} status={c.status} /><StatusPill meta={severityMeta} status={c.severity} />
          <span className="text-xs text-muted-foreground">{c.age_days} days {live ? "open" : "to close"}</span></div>
        <Facts items={[["Customer", <Link key="c" className="text-primary hover:underline" href={`/sales/customers/${c.customer_id}`}>{c.customer_name}</Link>],
          ["Product", c.product_name], ["Sales order", c.order_number && <Link className="text-primary hover:underline" href={`/sales/orders/${c.sales_order_id}`}>{c.order_number}</Link>],
          ["Dispatch", c.dispatch_number], ["Affected qty", c.affected_quantity !== null && qty(c.affected_quantity)], ["Recorded by", c.created_by_name], ["Closed on", c.closure_date && istDate(c.closure_date)]]} />
        <div className="mt-3 grid gap-3 text-sm md:grid-cols-2">
          {([["Complaint", c.description], ["Immediate action", c.immediate_action], ["Root cause", c.root_cause], ["Corrective action", c.corrective_action],
            ["Preventive action", c.preventive_action], ["Customer response", c.customer_response], ["Cancelled", c.cancel_reason]] as [string, unknown][]).filter(([, v]) => v).map(([k, v]) => (
            <div key={k}><div className="text-xs text-muted-foreground">{k}</div><div className="whitespace-pre-wrap">{String(v)}</div></div>))}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Corrective and preventive actions (CAPA)" className="lg:col-span-2">
          <CapaList items={(capas ?? []) as R[]} people={(people ?? []) as { id: string; full_name: string }[]} parent={{ complaint_id: c.id }} canManage={canManage}
            canEdit={(ctx.can("quality.inspect") || canManage) && live} me={ctx.userId} />
        </Panel>
        <Panel title="Photos and files"><AttachmentsPanel entityType="complaint" entityId={c.id} items={(atts ?? []) as AttachmentRow[]} canUpload={canEdit} /></Panel>
      </div>
    </div>
  );
}
