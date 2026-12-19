import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Panel } from "@/components/analytics/ui";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { CommandButton } from "@/components/purchase/command-button";
import { FormButton } from "@/components/purchase/form-button";
import { AttachmentsPanel, type AttachmentRow } from "@/components/quality/attachments";
import { SparesPanel } from "@/components/maintenance/spares-panel";
import { WorkOrderComplete } from "@/components/maintenance/work-order-complete";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { inr, istDate, istDateTime } from "@/lib/purchase/meta";
import { frequency, minutes, priorities, woPriority, woSource, woStatus } from "@/lib/quality/meta";
import { saveWorkOrder, workOrderAction } from "../../actions";

export const metadata: Metadata = { title: "Work order" };
type R = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export default async function WorkOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["maintenance.view"]);
  const { id } = await params;
  const supabase = await createClient();
  const { data: w } = await supabase.from("v_maintenance_work_orders").select("*").eq("id", id).maybeSingle();
  if (!w) notFound();
  const [{ data: usage }, { data: spares }, { data: atts }, { data: techs }] = await Promise.all([
    supabase.from("v_maintenance_spare_usage").select("*").eq("work_order_id", id).order("created_at"),
    supabase.from("v_spare_parts").select("id, material_name, available_quantity, unit_code, below_minimum").order("material_name"),
    supabase.from("qm_attachments").select("*").eq("entity_type", "work_order").eq("entity_id", id).order("uploaded_at"),
    supabase.rpc("qm_people", { p_kind: "technician" }),
  ]);
  const manage = ctx.can("maintenance.manage");
  const mine = ctx.can("maintenance.execute") && (!w.assigned_to || w.assigned_to === ctx.userId);
  const canWork = manage || mine;
  const live = ["open", "assigned", "in_progress", "on_hold"].includes(w.status);
  const act = (action: string) => ({ work_order_id: w.id, action });
  const techOpts = ((techs ?? []) as { id: string; full_name: string }[]).map((t) => ({ value: t.id, label: t.full_name }));
  return (
    <div className="mx-auto max-w-[1300px] space-y-4">
      <PageHeader eyebrow={`Maintenance · ${woSource[w.source] ?? w.source} work order`} title={w.work_order_number} description={`${w.machine_name} · ${w.description}`}
        actions={<>
          {live && manage && <FormButton label={w.assigned_to ? "Re-assign" : "Assign"} title={`Assign ${w.work_order_number}`} action={workOrderAction} extra={act("assign")} success="Assigned"
            fields={[{ name: "assigned_to", label: "Technician", type: "select", required: true, options: techOpts, defaultValue: s(w.assigned_to) },
              { name: "planned_start", label: "Planned start", type: "datetime" }, { name: "planned_end", label: "Planned finish", type: "datetime" }]} />}
          {["open", "assigned", "on_hold"].includes(w.status) && canWork && w.source !== "breakdown" &&
            <CommandButton label="Start work" variant="default" run={workOrderAction.bind(null, act("start"))} success="Work started"
              confirm={w.stop_machine ? `${w.machine_name} will be set to Maintenance (planned downtime) until the work order is completed.` : undefined} />}
          {w.status === "in_progress" && canWork && <FormButton label="Put on hold" title="Put on hold" action={workOrderAction} extra={act("hold")} success="On hold" fields={[{ name: "reason", label: "Reason (e.g. waiting for spare)", type: "textarea", required: true }]} />}
          {w.status === "completed" && manage && <CommandButton label="Close work order" variant="default" run={workOrderAction.bind(null, act("close"))} success="Closed"
            confirm={`Total cost ${inr(w.total_cost, 0)}. Costs above the approval limit need a maintenance cost approver.`} />}
          {live && manage && w.source !== "breakdown" && <FormButton label="Cancel" variant="ghost" title={`Cancel ${w.work_order_number}`} action={workOrderAction} extra={act("cancel")} success="Cancelled" fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} />}
          {w.breakdown_id && <Link className="self-center text-sm text-primary hover:underline" href={`/maintenance/breakdowns/${w.breakdown_id}`}>Breakdown {w.breakdown_number}</Link>}
        </>} />
      <div className="rounded-lg border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2"><StatusPill meta={woStatus} status={w.status} /><StatusPill meta={woPriority} status={w.priority} />
          {w.is_overdue && <span className="text-xs font-medium text-destructive">Overdue</span>}</div>
        <Facts items={[["Machine", <Link key="m" className="text-primary hover:underline" href={`/maintenance/machines/${w.machine_id}`}>{w.machine_name}</Link>],
          ["Source", woSource[w.source]], ["Plan", w.plan_number && `${w.plan_number} · ${frequency(w.frequency)}`], ["Due", w.due_date && istDate(w.due_date)],
          ["Technician", w.assigned_to_name], ["Planned", w.planned_start && `${istDateTime(w.planned_start)}${w.planned_end ? ` → ${istDateTime(w.planned_end)}` : ""}`],
          ["Started", w.started_at && istDateTime(w.started_at)], ["Completed", w.completed_at && istDateTime(w.completed_at)],
          ["Planned downtime", w.planned_downtime_minutes !== null && minutes(w.planned_downtime_minutes)], ["Stops machine", w.stop_machine ? "Yes" : "No"],
          ["Spares", inr(w.spare_cost, 0)], ["Labour", `${inr(w.labour_cost_effective, 0)}${w.labour_hours !== null ? ` (${w.labour_hours} h)` : ""}`],
          ["External", inr(w.external_cost, 0)], ["Other", inr(w.other_cost, 0)], ["Total cost", <b key="t">{inr(w.total_cost, 0)}</b>],
          ["Required parts", w.required_parts], ["Cancelled", w.cancel_reason]]} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title={w.checklist_total ? `Checklist (${w.checklist_done}/${w.checklist_total})` : "Work"} className="lg:col-span-2">
          <WorkOrderComplete id={w.id} checklist={(w.checklist ?? []) as never} stopsMachine={!!w.downtime_id} editable={canWork && ["in_progress", "on_hold"].includes(w.status)}
            initial={{ work_done: s(w.work_done), labour_hours: s(w.labour_hours), external_cost: Number(w.external_cost) ? s(w.external_cost) : "", other_cost: Number(w.other_cost) ? s(w.other_cost) : "", remarks: s(w.remarks) }} />
          {["open", "assigned"].includes(w.status) && canWork && <p className="mt-2 text-xs text-muted-foreground">Start the work order to tick the checklist.</p>}
        </Panel>
        <div className="space-y-4">
          <Panel title="Spare parts"><SparesPanel workOrderId={w.id} usage={(usage ?? []) as R[]} spares={(spares ?? []) as R[]} canIssue={canWork && live} canOverride={ctx.can("materials.approve")} /></Panel>
          <Panel title="Photos and files"><AttachmentsPanel entityType="work_order" entityId={w.id} items={(atts ?? []) as AttachmentRow[]} canUpload={ctx.can("maintenance.request") || canWork} /></Panel>
          {live && manage && <Panel title="Details"><FormButton label="Edit details" title="Edit work order" action={saveWorkOrder.bind(null, w.id)}
            success="Saved" fields={[{ name: "description", label: "Description", type: "textarea", required: true, defaultValue: w.description },
              { name: "priority", label: "Priority", type: "select", options: priorities, defaultValue: w.priority },
              { name: "required_parts", label: "Required parts", type: "textarea", defaultValue: s(w.required_parts) },
              { name: "stop_machine", label: "Stops the machine?", type: "select", defaultValue: w.stop_machine ? "true" : "false", options: [{ value: "true", label: "Yes — planned downtime" }, { value: "false", label: "No" }] }]} /></Panel>}
        </div>
      </div>
    </div>
  );
}
