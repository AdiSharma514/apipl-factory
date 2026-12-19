"use client";
import Link from "next/link";
import { useState } from "react";
import { CheckCircle2, PackagePlus, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable } from "@/components/data-table/data-table";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { FormDialog } from "@/components/fg/form-dialog";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { approveFgReceipt, initiateFgReceipt, rejectFgReceipt } from "../../dispatch/actions";
import type { FgReceiptRow } from "@/lib/fg/types";
import { dims, qty } from "@/lib/production/meta";
import { newRequestId } from "@/lib/production/request";
import { fmtIst } from "@/lib/planning/time";

export interface ReceivableJob { production_job_id: string; job_number: string; customer_name: string; product_name: string; process_name: string; output_balance: number }

const statusMeta = { pending_approval: { label: "Awaiting quality approval", variant: "pending" }, received: { label: "Received", variant: "running" }, rejected: { label: "Rejected", variant: "breakdown" } } as const;

export function ReceiptsView({ rows, receivable, locations, perms }: {
  rows: FgReceiptRow[]; receivable: ReceivableJob[]; locations: { id: string; location_code: string; location_name: string }[]; perms: { manage: boolean; approve: boolean; inspect?: boolean };
}) {
  const live = useRealtimeRefresh(["fg_receipts", "fg_transactions"]);
  const [approve, setApprove] = useState<FgReceiptRow | null>(null);
  const [reject, setReject] = useState<FgReceiptRow | null>(null);
  const [initiate, setInitiate] = useState<ReceivableJob | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const pending = rows.filter((r) => r.receipt_status === "pending_approval");
  const hasPending = new Set(pending.map((r) => r.production_job_id));
  const manual = receivable.filter((j) => !hasPending.has(j.production_job_id));
  const s = q.trim().toLowerCase();
  const shown = rows.filter((r) => (!status || r.receipt_status === status) && (!s || [r.receipt_number, r.job_number, r.order_number, r.customer_name, r.product_name].some((v) => v?.toLowerCase().includes(s))));
  const locOpts = locations.map((l) => ({ value: l.id, label: l.location_name }));

  return (
    <div className="space-y-6">
      {pending.length > 0 && (
        <Card className="border-pending/50">
          <CardHeader><CardTitle className="text-base">Waiting for quality approval ({pending.length})</CardTitle></CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {pending.map((r) => (
              <div key={r.id} className="space-y-2 rounded-md border bg-card p-3 text-sm">
                <div className="flex items-center justify-between"><span className="font-mono font-semibold">{r.job_number}</span><span className="font-mono text-xs text-muted-foreground">{r.receipt_number}</span></div>
                <div>{r.customer_name} · <span className="font-mono text-xs">{r.order_number}</span></div>
                <div className="text-xs text-muted-foreground">{r.product_name}{r.ply ? ` · ${r.ply} ply` : ""}{dims(r) ? ` · ${dims(r)}` : ""}{r.board_spec ? ` · ${r.board_spec}` : ""}</div>
                <div className="grid grid-cols-3 gap-2 rounded bg-muted/60 p-2 text-center text-xs">
                  <div>Planned<br /><b className="text-sm">{qty(r.production_quantity)}</b></div>
                  <div>Rejected<br /><b className="text-sm text-breakdown">{qty(r.rejected_quantity)}</b></div>
                  <div>To receive<br /><b className="text-sm text-running">{qty(r.receivable_now)}</b></div>
                </div>
                {perms.inspect && <Button asChild size="sm" variant="outline" className="w-full"><Link href={`/quality/inspections/new?stage=finished_goods&fg_receipt=${r.id}`}>QC inspection (approve / hold by result)</Link></Button>}
                {perms.approve ? (
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setReject(r)}><XCircle /> Reject</Button>
                    <Button size="sm" className="flex-1" onClick={() => setApprove(r)}><CheckCircle2 /> Approve & receive</Button>
                  </div>
                ) : <p className="text-xs text-muted-foreground">Waiting for a manager / QC to approve.</p>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {perms.manage && manual.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Completed jobs with output not yet in FG</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {manual.map((j) => (
              <div key={j.production_job_id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                <span><b className="font-mono">{j.job_number}</b> · {j.customer_name} · {j.product_name} — <b>{qty(j.output_balance)}</b> accepted at {j.process_name}</span>
                <Button size="sm" variant="outline" onClick={() => setInitiate(j)}><PackagePlus /> Start FG receipt</Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row">
          <SearchInput value={q} onChange={setQ} placeholder="Receipt, job, order, customer…" />
          <FilterSelect label="Status" value={status} onChange={setStatus} options={Object.entries(statusMeta).map(([value, m]) => ({ value, label: m.label }))} />
        </div>
        <LiveIndicator live={live} />
      </div>
      <DataTable rows={shown} rowKey={(r) => r.id} pageSize={50} emptyTitle="No FG receipts yet" emptyHint="Receipts are created when a production job is completed."
        columns={[
          { id: "no", header: "Receipt", cell: (r) => <span className="font-mono text-xs">{r.receipt_number}</span>, sortValue: (r) => r.receipt_number },
          { id: "date", header: "Received", cell: (r) => <span className="text-xs">{r.received_at ? fmtIst(r.received_at) : "—"}</span>, sortValue: (r) => r.received_at ?? r.created_at },
          { id: "job", header: "Job · order", cell: (r) => <span className="font-mono text-xs">{r.job_number}<br />{r.order_number}</span> },
          { id: "cust", header: "Customer · product", cell: (r) => <div><div>{r.customer_name}</div><div className="text-xs text-muted-foreground">{r.product_name}{r.ply ? ` · ${r.ply} ply` : ""}</div></div> },
          { id: "acc", header: "Accepted", align: "right", cell: (r) => qty(r.accepted_quantity), hideOnMobile: true },
          { id: "rej", header: "Rejected", align: "right", cell: (r) => <span className="text-breakdown">{qty(r.rejected_quantity)}</span>, hideOnMobile: true },
          { id: "qa", header: "QC approved", align: "right", cell: (r) => qty(r.quality_approved_quantity) },
          { id: "hold", header: "Hold", align: "right", cell: (r) => qty(r.hold_quantity), hideOnMobile: true },
          { id: "loc", header: "Location", cell: (r) => locations.find((l) => l.location_code === r.location_code)?.location_name ?? r.location_code ?? "—", hideOnMobile: true },
          { id: "st", header: "Status", cell: (r) => <Badge variant={statusMeta[r.receipt_status].variant} title={r.rejection_reason ?? ""}>{statusMeta[r.receipt_status].label}</Badge> },
          { id: "by", header: "Approved by", cell: (r) => <span className="text-xs">{r.approved_by_name ?? "—"}</span>, hideOnMobile: true },
        ]} />

      {approve && <FormDialog open onOpenChange={(o) => !o && setApprove(null)} title={`Approve ${approve.receipt_number}`} confirmLabel="Approve & receive" successMessage="Finished goods received"
        description={<span>{approve.job_number} · {approve.customer_name}. Up to <b>{qty(approve.receivable_now)}</b> can be received. Quantity put on hold stays out of available stock until released.</span>}
        fields={[
          { name: "approved", label: "Quality-approved quantity (to available stock)", type: "number", required: true, min: 0, max: Number(approve.receivable_now), defaultValue: String(approve.receivable_now) },
          { name: "hold", label: "Quantity on quality hold", type: "number", min: 0, defaultValue: "0" },
          { name: "location", label: "Storage location", type: "select", required: true, options: locOpts, defaultValue: locations[0]?.id },
          { name: "remarks", label: "Remarks (required if anything is held)", type: "textarea" },
        ]}
        onSubmit={(v) => approveFgReceipt(approve.id, Number(v.approved || 0), Number(v.hold || 0), v.location, v.remarks)} />}
      {reject && <FormDialog open onOpenChange={(o) => !o && setReject(null)} title={`Reject ${reject.receipt_number}?`} destructive confirmLabel="Reject" successMessage="Receipt rejected"
        description="Nothing enters finished goods. The output stays at the final operation as WIP." fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]}
        onSubmit={(v) => rejectFgReceipt(reject.id, v.reason)} />}
      {initiate && <FormDialog open onOpenChange={(o) => !o && setInitiate(null)} title={`FG receipt for ${initiate.job_number}`} confirmLabel="Create receipt" successMessage="Receipt created — waiting for quality approval"
        description={<span>{qty(initiate.output_balance)} accepted output will be sent for quality approval.</span>} fields={[{ name: "remarks", label: "Remarks", type: "textarea" }]}
        onSubmit={(v) => initiateFgReceipt(initiate.production_job_id, v.remarks, newRequestId())} />}
    </div>
  );
}
