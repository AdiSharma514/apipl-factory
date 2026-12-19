import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { ArtworkOpenButton } from "@/components/sales/artwork-panel";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { FlagBadges, JobStatusBadge, PriorityBadge } from "@/components/planning/badges";
import { Attachments, type AttachmentRow } from "@/components/planning/attachments";
import { PlanningHistory } from "@/components/planning/history";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { loadMachines, loadOperators } from "@/lib/planning/queries";
import { fmtIst } from "@/lib/planning/time";
import type { ChangeLogRow, JobOperationRow, JobRow } from "@/lib/planning/types";
import { formatDate, formatNumber } from "@/lib/utils";
import { JobActions } from "./job-actions";
import { JobOperations } from "./job-operations";
import { allRows } from "@/lib/supabase/all-rows";

export const metadata: Metadata = { title: "Job Details" };

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">{children === null || children === undefined || children === "" ? <span className="text-muted-foreground/60">—</span> : children}</dd>
    </div>
  );
}

export default async function JobDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission("planning.view");
  const supabase = await createClient();
  const [{ data: job }, { data: ops }, { data: files }, { data: history }, machines, operators] = await Promise.all([
    supabase.from("v_production_jobs").select("*").eq("id", id).maybeSingle(),
    allRows(supabase.from("v_job_operations").select("*").eq("production_job_id", id).order("operation_sequence").order("id")),
    supabase.from("document_attachments").select("*").eq("entity_type", "production_job").eq("entity_id", id).order("created_at", { ascending: false }),
    supabase.from("planning_change_logs").select("*").eq("production_job_id", id).order("changed_at", { ascending: false }).limit(300),
    loadMachines(supabase),
    loadOperators(supabase),
  ]);
  if (!job) notFound();
  const j = job as JobRow;
  const { data: jobArt } = await supabase.from("production_jobs").select("artwork:product_artworks(version_no, status, storage_path, customer_approved_by, approved_at)").eq("id", id).maybeSingle();
  const art = (jobArt?.artwork ?? null) as unknown as { version_no: number; status: string; storage_path: string; customer_approved_by: string | null } | null;
  const spec = j.specification as Record<string, string | number | null>;
  const opRows = (ops ?? []) as JobOperationRow[];
  const closed = ["completed", "cancelled"].includes(j.status);

  const summary = [
    { label: "Order quantity (item)", value: formatNumber(j.order_item_quantity, 0) },
    { label: "Job quantity", value: formatNumber(j.planned_quantity, 0) },
    { label: "Actual produced (accepted)", value: Number(j.accepted_quantity) > 0 ? formatNumber(j.accepted_quantity, 0) : "Not started", muted: Number(j.accepted_quantity) === 0 },
    { label: "Pending production", value: formatNumber(j.pending_quantity, 0) },
    { label: "Planned start", value: fmtIst(j.planned_start_at ?? j.schedule_start) },
    { label: "Actual start", value: j.actual_start_at ? fmtIst(j.actual_start_at) : "Not started", muted: !j.actual_start_at },
    { label: "Expected completion", value: fmtIst(j.expected_completion_at ?? j.schedule_end) },
    { label: "Delivery date", value: formatDate(j.delivery_date) },
  ];

  const { data: mlist } = await supabase.from("machines").select("machine_code, machine_name");
  const machineNames: Record<string, string> = Object.fromEntries((mlist ?? []).map((m) => [m.machine_code, m.machine_name]));
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        eyebrow="Production Job"
        title={j.job_number}
        description={`${j.customer_name} · ${spec.description ?? j.product_name}`}
        actions={<>
          {ctx.can("quality.inspect") && !["draft", "cancelled"].includes(j.status) && <Button asChild variant="outline" size="sm"><Link href={`/quality/inspections/new?job=${j.id}`}>QC inspection</Link></Button>}
          <JobActions
            job={{ id: j.id, job_number: j.job_number, status: j.status, status_before_hold: j.status_before_hold, priority: j.priority, planned_quantity: Number(j.planned_quantity),
                   planned_start_at: j.planned_start_at, expected_completion_at: j.expected_completion_at, delivery_date: j.delivery_date, remarks: j.remarks,
                   unassigned: j.unassigned_mandatory_count, operation_count: j.operation_count }}
            canManage={ctx.can("planning.manage")}
            canApprove={ctx.can("planning.approve")}
            canApproveQty={ctx.can("orders.approve")}
          /></>
        }
      />

      <Card>
        <CardContent className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          <Field label="Status"><span className="flex flex-wrap gap-1"><JobStatusBadge status={j.status} /><FlagBadges delayed={j.is_delayed} overdue={j.is_overdue} /></span></Field>
          <Field label="Priority"><PriorityBadge priority={j.priority} /></Field>
          <Field label="Customer order"><Link className="font-mono text-primary hover:underline" href={`/planning/orders/${j.sales_order_id}`}>{j.order_number}</Link> · item {j.order_line_no}</Field>
          <Field label="Customer PO">{j.customer_po_number}</Field>
          <Field label="Artwork">{art ? <span className="flex flex-wrap items-center gap-2">V{art.version_no}{art.status === "superseded" ? " (a newer version exists — print this one for this job)" : art.customer_approved_by ? ` · approved by ${art.customer_approved_by}` : ""}
            <ArtworkOpenButton path={art.storage_path} label="Open" /></span> : <span className="text-muted-foreground">None for this job</span>}</Field>
          {j.source_job_number && <Field label="Duplicated from">{j.source_job_number}</Field>}
          {j.quantity_exception_reason && <div className="col-span-2"><Field label="Quantity exception (approved)">{j.quantity_exception_reason}</Field></div>}
          {j.hold_reason && <div className="col-span-2"><Field label="On hold because">{j.hold_reason}</Field></div>}
          {j.cancel_reason && <div className="col-span-2"><Field label="Cancelled because">{j.cancel_reason}</Field></div>}
          {j.remarks && <div className="col-span-2 sm:col-span-4"><Field label="Remarks">{j.remarks}</Field></div>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Planning vs actual</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          {summary.map((s) => (
            <div key={s.label}>
              <div className="text-xs text-muted-foreground">{s.label}</div>
              <div className={`mt-0.5 text-lg font-semibold tabular-nums ${s.muted ? "text-muted-foreground" : "text-navy-900"}`}>{s.value}</div>
            </div>
          ))}
          <p className="col-span-full text-xs text-muted-foreground">Actual quantities are recorded through production entries (Phase 3). Pending = job quantity − accepted production.</p>
        </CardContent>
      </Card>

      <JobOperations
        jobId={j.id}
        jobStatus={j.status}
        operations={opRows}
        machines={machines}
        operators={operators}
        canManage={ctx.can("planning.manage") && !closed}
        canAllocate={ctx.can("machine_allocation.manage") && !closed}
        canApprove={ctx.can("planning.approve")}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Specification snapshot</CardTitle></CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
              <Field label="Product">{String(spec.product_name ?? j.product_name)}</Field>
              <Field label="Description">{spec.description as string}</Field>
              <Field label="Box dimensions">{[spec.length, spec.width, spec.height].filter((x) => x != null).map((x) => formatNumber(x as number)).join(" × ")} {spec.dimension_unit as string}</Field>
              <Field label="Ply">{spec.ply ? `${spec.ply} Ply` : null}</Field>
              <Field label="GSM configuration">{spec.gsm_config as string}</Field>
              <Field label="BF configuration">{spec.bf_config as string}</Field>
              <div className="col-span-2"><Field label="Board specification">{spec.board_spec as string}</Field></div>
            </dl>
            <p className="mt-4 text-xs text-muted-foreground">Frozen when the job was created{spec.duplicated_from ? ` (copied from ${spec.duplicated_from})` : ""}. Later Product Master changes do not affect it.</p>
          </CardContent>
        </Card>
        {j.original_route && (
          <Card>
            <CardHeader><CardTitle>Original route (when first planned)</CardTitle></CardHeader>
            <CardContent>
              <ol className="space-y-1 text-sm">
                {j.original_route.map((r) => (
                  <li key={r.seq} className="flex gap-2"><Badge variant="outline">{r.seq}</Badge> {r.process}{r.machine && <span className="text-muted-foreground">· {machineNames[r.machine] ?? r.machine}</span>}</li>
                ))}
              </ol>
            </CardContent>
          </Card>
        )}
        <Attachments entityType="production_job" entityId={j.id} items={(files ?? []) as AttachmentRow[]} canUpload={ctx.can("planning.manage")} />
        <PlanningHistory rows={(history ?? []) as ChangeLogRow[]} title="Job history" machineNames={machineNames} />
      </div>
    </div>
  );
}
