import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Panel } from "@/components/analytics/ui";
import { Facts, StatusPill } from "@/components/purchase/status-pill";
import { CommandButton } from "@/components/purchase/command-button";
import { FormButton } from "@/components/purchase/form-button";
import { AttachmentsPanel, type AttachmentRow } from "@/components/quality/attachments";
import { SparesPanel } from "@/components/maintenance/spares-panel";
import { MachineStatusBadge } from "@/components/ui/status-badge";
import { createClient } from "@/lib/supabase/server";
import { requireAny } from "@/lib/analytics/page";
import { inr, istDateTime } from "@/lib/purchase/meta";
import { bdStatus, bdSteps, downtimeCategory, minutes, severities, severityMeta } from "@/lib/quality/meta";
import { cn } from "@/lib/utils";
import { breakdownAction } from "../../actions";

export const metadata: Metadata = { title: "Breakdown" };
type R = Record<string, unknown>;

export default async function BreakdownPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAny(["maintenance.view"]);
  const { id } = await params;
  const supabase = await createClient();
  const { data: b } = await supabase.from("v_maintenance_breakdowns").select("*").eq("id", id).maybeSingle();
  if (!b) notFound();
  const [{ data: usage }, { data: spares }, { data: atts }, { data: techs }, { data: m }] = await Promise.all([
    b.work_order_id ? supabase.from("v_maintenance_spare_usage").select("*").eq("work_order_id", b.work_order_id).order("created_at") : Promise.resolve({ data: [] as R[] }),
    supabase.from("v_spare_parts").select("id, material_name, available_quantity, unit_code, below_minimum").order("material_name"),
    supabase.from("qm_attachments").select("*").eq("entity_type", "breakdown").eq("entity_id", id).order("uploaded_at"),
    supabase.rpc("qm_people", { p_kind: "technician" }),
    supabase.from("machines").select("current_status").eq("id", b.machine_id).maybeSingle(),
  ]);
  const manage = ctx.can("maintenance.manage");
  const tech = manage || (ctx.can("maintenance.execute") && b.technician_id === ctx.userId);
  const step = bdSteps.indexOf(b.status as (typeof bdSteps)[number]);
  const act = (action: string) => ({ breakdown_id: b.id, action });
  return (
    <div className="mx-auto max-w-[1300px] space-y-4">
      <PageHeader eyebrow="Maintenance · breakdown" title={b.breakdown_number} description={`${b.machine_name} · ${b.problem_description}`}
        actions={<>
          {["reported", "assigned"].includes(b.status) && manage && <FormButton label={b.technician_id ? "Re-assign" : "Assign technician"} variant={b.technician_id ? "outline" : "default"} title="Assign technician"
            action={breakdownAction} extra={act("assign")} success="Technician assigned — work order created"
            fields={[{ name: "technician_id", label: "Technician", type: "select", required: true, defaultValue: b.technician_id ?? "", options: ((techs ?? []) as { id: string; full_name: string }[]).map((t) => ({ value: t.id, label: t.full_name })) },
              { name: "severity", label: "Severity", type: "select", options: severities, defaultValue: b.severity }]} />}
          {["reported", "assigned"].includes(b.status) && tech && <CommandButton label="Start repair" variant="default" run={breakdownAction.bind(null, act("start_repair"))} success="Repair started" />}
          {b.status === "under_repair" && tech && <FormButton label="Start trial run" title="Trial run" action={breakdownAction} extra={act("trial_run")} success="Trial run" fields={[{ name: "repair_notes", label: "Repair notes", type: "textarea" }]} />}
          {["under_repair", "trial_run"].includes(b.status) && tech && <FormButton label="Resolved" variant="default" title="Breakdown resolved" action={breakdownAction} extra={act("resolve")} success="Resolved — machine back in service"
            description="The machine goes back to the chosen status and the downtime ends now."
            fields={[{ name: "root_cause", label: "Root cause", type: "textarea", required: true, defaultValue: b.root_cause ?? "" },
              { name: "action_taken", label: "Corrective action taken", type: "textarea", required: true, defaultValue: b.action_taken ?? "" },
              { name: "repair_notes", label: "Repair notes", type: "textarea", defaultValue: b.repair_notes ?? "" },
              { name: "labour_hours", label: "Labour hours", type: "number", min: 0 }, { name: "external_cost", label: "External service cost ₹", type: "number", min: 0 },
              { name: "other_cost", label: "Other cost ₹", type: "number", min: 0 },
              { name: "next_status", label: "Machine afterwards", type: "select", defaultValue: "idle", options: [{ value: "idle", label: "Idle (ready)" }, { value: "running", label: "Running" }] }]} />}
          {b.status === "resolved" && manage && <CommandButton label="Close breakdown" variant="default" run={breakdownAction.bind(null, act("close"))} success="Breakdown closed" />}
          {b.work_order_id && <Link className="self-center text-sm text-primary hover:underline" href={`/maintenance/work-orders/${b.work_order_id}`}>Work order {b.work_order_number}</Link>}
        </>} />
      <ol className="flex flex-wrap gap-1 text-xs">
        {bdSteps.map((s, i) => (
          <li key={s} className={cn("flex items-center gap-1 rounded-full border px-3 py-1", i < step && "border-emerald-300 bg-emerald-50 text-emerald-800", i === step && "border-primary bg-primary text-primary-foreground")}>
            {i < step && <Check className="size-3" />}{bdStatus[s].label}</li>))}
      </ol>
      <div className="rounded-lg border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2"><StatusPill meta={bdStatus} status={b.status} /><StatusPill meta={severityMeta} status={b.severity} />
          {m && <span className="flex items-center gap-1 text-xs text-muted-foreground">Machine now <MachineStatusBadge status={m.current_status} /></span>}</div>
        <Facts items={[["Machine", <Link key="m" className="text-primary hover:underline" href={`/maintenance/machines/${b.machine_id}`}>{b.machine_name}</Link>], ["Category", downtimeCategory(b.category)],
          ["Reported", `${istDateTime(b.reported_at)} · ${b.reported_by_name ?? "—"}`], ["Technician", b.technician_name], ["Assigned", b.assigned_at && istDateTime(b.assigned_at)],
          ["Repair started", b.repair_started_at && istDateTime(b.repair_started_at)], ["Trial run", b.trial_started_at && istDateTime(b.trial_started_at)],
          ["Repaired", b.repair_completed_at && istDateTime(b.repair_completed_at)], ["Closed", b.closed_at && istDateTime(b.closed_at)],
          ["Response time", b.response_minutes !== null && minutes(b.response_minutes)], ["Repair time", b.repair_minutes !== null && minutes(b.repair_minutes)],
          ["Downtime", `${minutes(b.downtime_minutes)}${b.downtime_ended_at ? "" : " (running)"}`], ["Downtime record", b.downtime_number],
          ["Spares", inr(b.spare_cost, 0)], ["Total cost", <b key="c">{inr(b.total_cost, 0)}</b>]]} />
        <div className="mt-3 grid gap-3 text-sm md:grid-cols-2">
          {([["Problem", b.problem_description], ["Production impact", b.production_impact], ["Root cause", b.root_cause], ["Action taken", b.action_taken], ["Repair notes", b.repair_notes]] as [string, unknown][])
            .filter(([, v]) => v).map(([k, v]) => <div key={k}><div className="text-xs text-muted-foreground">{k}</div><div className="whitespace-pre-wrap">{String(v)}</div></div>)}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Spare parts used">{b.work_order_id
          ? <SparesPanel workOrderId={b.work_order_id} usage={(usage ?? []) as R[]} spares={(spares ?? []) as R[]} canIssue={tech && ["assigned", "under_repair", "trial_run"].includes(b.status)} canOverride={ctx.can("materials.approve")} />
          : <p className="text-xs text-muted-foreground">Assign a technician first — the work order holds the spares and costs.</p>}</Panel>
        <Panel title="Photos and files"><AttachmentsPanel entityType="breakdown" entityId={b.id} items={(atts ?? []) as AttachmentRow[]} canUpload={ctx.can("maintenance.request") || tech} /></Panel>
      </div>
    </div>
  );
}
