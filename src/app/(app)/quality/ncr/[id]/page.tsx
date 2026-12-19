import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Panel } from "@/components/analytics/ui";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { FormButton } from "@/components/purchase/form-button";
import { AttachmentsPanel, type AttachmentRow } from "@/components/quality/attachments";
import { CapaList } from "@/components/quality/capa-list";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { istDate, istDateTime, qty } from "@/lib/purchase/meta";
import { ncrStatus, ncrSteps } from "@/lib/quality/meta";
import { cn } from "@/lib/utils";
import { ncrTransition, updateNcr } from "../../actions";

export const metadata: Metadata = { title: "NCR" };
type R = Record<string, unknown>;

export default async function NcrPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["quality.view", "quality.inspect", "quality.manage"]);
  const { id } = await params;
  const supabase = await createClient();
  const { data: n } = await supabase.from("v_quality_ncrs").select("*").eq("id", id).maybeSingle();
  if (!n) notFound();
  const [{ data: capas }, { data: hist }, { data: atts }, { data: people }] = await Promise.all([
    supabase.from("v_quality_capas").select("*").eq("ncr_id", id).order("created_at"),
    supabase.from("quality_ncr_history").select("*").eq("ncr_id", id).order("changed_at"),
    supabase.from("qm_attachments").select("*").eq("entity_type", "ncr").eq("entity_id", id).order("uploaded_at"),
    supabase.rpc("qm_people", { p_kind: "all" }),
  ]);
  const P = ((people ?? []) as { id: string; full_name: string }[]);
  const canEdit = ctx.can("quality.inspect") || ctx.can("quality.manage");
  const canManage = ctx.can("quality.manage");
  const live = !["closed", "cancelled"].includes(n.status);
  const step = ncrSteps.indexOf(n.status as (typeof ncrSteps)[number]);
  const personOpts = P.map((p) => ({ value: p.id, label: p.full_name }));
  const tr = (to: string) => ({ ncr_id: n.id, to });
  const capaOpen = (capas ?? []).some((c) => ["open", "in_progress"].includes(c.status));
  const capaUnverified = (capas ?? []).some((c) => !["verified", "cancelled"].includes(c.status));

  return (
    <div className="mx-auto max-w-[1300px] space-y-4">
      <PageHeader eyebrow="Quality · NCR" title={n.ncr_number} description={`${n.defect_category} · raised ${istDate(n.ncr_date)} by ${n.created_by_name ?? "—"}`}
        actions={live && <>
          {canEdit && <FormButton label="Edit details" title={`Edit ${n.ncr_number}`} action={updateNcr.bind(null, n.id)} success="NCR updated" fields={[
            { name: "defect_description", label: "What is wrong", type: "textarea", required: true, defaultValue: n.defect_description },
            { name: "defective_quantity", label: "Defective quantity", type: "number", min: 0, defaultValue: n.defective_quantity ?? "" },
            { name: "department", label: "Department", type: "text", defaultValue: n.department ?? "" },
            { name: "responsible_department", label: "Responsible department", type: "text", defaultValue: n.responsible_department ?? "" },
            { name: "responsible_person_id", label: "Responsible person", type: "select", options: personOpts, defaultValue: n.responsible_person_id ?? "" },
            { name: "containment_action", label: "Containment action", type: "textarea", defaultValue: n.containment_action ?? "" },
            { name: "root_cause", label: "Root cause", type: "textarea", defaultValue: n.root_cause ?? "" },
            { name: "corrective_action", label: "Corrective action", type: "textarea", defaultValue: n.corrective_action ?? "" },
            { name: "preventive_action", label: "Preventive action", type: "textarea", defaultValue: n.preventive_action ?? "" },
            { name: "target_closure_date", label: "Target closure date", type: "date", defaultValue: n.target_closure_date ?? "" }]} />}
          {n.status === "open" && canEdit && <FormButton label="Start investigation" variant="default" title="Start investigation" action={ncrTransition} extra={tr("investigation")} success="Under investigation"
            fields={[{ name: "containment_action", label: "Immediate containment action", type: "textarea", required: true, defaultValue: n.containment_action ?? "" },
              { name: "responsible_department", label: "Responsible department", type: "text", defaultValue: n.responsible_department ?? "" },
              { name: "responsible_person_id", label: "Responsible person", type: "select", options: personOpts, defaultValue: n.responsible_person_id ?? "" }]} />}
          {n.status === "investigation" && canEdit && <FormButton label="Root cause found" variant="default" title="Record the root cause" action={ncrTransition} extra={tr("corrective_action")} success="Moved to corrective action"
            description="Use the CAPA below for the 5-why and fishbone analysis." fields={[{ name: "root_cause", label: "Root cause", type: "textarea", required: true, defaultValue: n.root_cause ?? "" }]} />}
          {n.status === "corrective_action" && canManage && <FormButton label="Ready for verification" variant="default" title="Corrective action done" action={ncrTransition} extra={tr("verification")} success="Ready for verification"
            description={capaOpen ? "Complete the open CAPA actions first." : undefined}
            fields={[{ name: "corrective_action", label: "Corrective action taken", type: "textarea", required: true, defaultValue: n.corrective_action ?? "" },
              { name: "preventive_action", label: "Preventive action", type: "textarea", defaultValue: n.preventive_action ?? "" }]} />}
          {n.status === "verification" && canManage && <FormButton label="Verify and close" variant="default" title={`Close ${n.ncr_number}`} action={ncrTransition} extra={tr("closed")} success="NCR closed"
            description={capaUnverified ? "Every CAPA must be verified effective — otherwise a Quality approver can close with a recorded exception." : "Confirm the corrective action worked."}
            fields={[{ name: "verification_status", label: "Effectiveness", type: "select", required: true, options: [{ value: "effective", label: "Effective" }, { value: "not_effective", label: "Not effective" }] },
              { name: "verification_remarks", label: "Verification remarks", type: "textarea" },
              ...(ctx.can("quality.approve") ? [{ name: "closure_exception", label: "Authorised exception (only if closing without full verification)", type: "textarea" as const }] : [])]} />}
          {canManage && <FormButton label="Cancel NCR" variant="ghost" title={`Cancel ${n.ncr_number}`} action={ncrTransition} extra={tr("cancelled")} success="NCR cancelled" fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} />}
        </>} />

      <ol className="flex flex-wrap gap-1 text-xs">
        {ncrSteps.map((s, i) => (
          <li key={s} className={cn("flex items-center gap-1 rounded-full border px-3 py-1", i < step && "border-emerald-300 bg-emerald-50 text-emerald-800", i === step && "border-primary bg-primary text-primary-foreground", n.status === "cancelled" && "opacity-50")}>
            {i < step && <Check className="size-3" />}{ncrStatus[s].label}</li>))}
        {n.status === "cancelled" && <li className="rounded-full border border-destructive px-3 py-1 text-destructive">Cancelled: {n.cancel_reason}</li>}
      </ol>

      <div className="rounded-lg border bg-card p-4">
        <div className="mb-3 flex items-center gap-2"><StatusPill meta={ncrStatus} status={n.status} />{n.is_overdue && <span className="text-xs font-medium text-destructive">Overdue (target {istDate(n.target_closure_date)})</span>}</div>
        <Facts items={[
          ["Source", n.inspection_id ? <Link className="text-primary hover:underline" href={`/quality/inspections/${n.inspection_id}`}>{n.inspection_number}</Link>
            : n.complaint_id ? <Link className="text-primary hover:underline" href={`/quality/complaints/${n.complaint_id}`}>{n.complaint_number}</Link> : "Manual"],
          ["Department", n.department], ["Product", n.product_name], ["Customer", n.customer_name], ["Supplier", n.supplier_name],
          ["Job", n.job_number && <Link className="text-primary hover:underline" href={`/planning/jobs/${n.production_job_id}`}>{n.job_number}</Link>],
          ["Reel / batch", n.lot_number], ["Machine", n.machine_name], ["Defective qty", n.defective_quantity !== null && qty(n.defective_quantity)],
          ["Responsible", n.responsible_person_name ?? n.responsible_department], ["Target closure", istDate(n.target_closure_date)],
          ["Closed", n.closed_at && istDateTime(n.closed_at)],
        ]} />
        <div className="mt-3 grid gap-3 text-sm md:grid-cols-2">
          {([["Defect", n.defect_description], ["Containment", n.containment_action], ["Root cause", n.root_cause], ["Corrective action", n.corrective_action],
            ["Preventive action", n.preventive_action], ["Verification", n.verification_status !== "pending" ? `${String(n.verification_status).replace("_", " ")}${n.verification_remarks ? ` — ${n.verification_remarks}` : ""}` : null],
            ["Closure exception", n.closure_exception]] as [string, unknown][]).filter(([, v]) => v).map(([k, v]) => (
            <div key={k}><div className="text-xs text-muted-foreground">{k}</div><div className="whitespace-pre-wrap">{String(v)}</div></div>))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Corrective and preventive actions (CAPA)" className="lg:col-span-2">
          <CapaList items={(capas ?? []) as R[]} people={P} parent={{ ncr_id: n.id }} canManage={canManage} canEdit={canEdit && live} me={ctx.userId} />
        </Panel>
        <div className="space-y-4">
          <Panel title="History">
            <ol className="space-y-1.5 text-xs">{(hist ?? []).map((h) => (
              <li key={h.id}><b>{ncrStatus[h.to_status]?.label ?? h.to_status}</b> · {h.changed_by_name} · {istDateTime(h.changed_at)}{h.remarks ? <div className="text-muted-foreground">{h.remarks}</div> : null}</li>))}</ol>
          </Panel>
          <Panel title="Photos and files"><AttachmentsPanel entityType="ncr" entityId={n.id} items={(atts ?? []) as AttachmentRow[]} canUpload={canEdit} /></Panel>
        </div>
      </div>
    </div>
  );
}
