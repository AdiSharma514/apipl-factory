"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, PackageX, Search } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { DataTable } from "@/components/data-table/data-table";
import { FormDialog } from "@/components/fg/form-dialog";
import { receiveReturn } from "../actions";
import { inspectReturn } from "@/app/(app)/sales/actions";
import { returnConditions } from "@/lib/sales/meta";
import type { LoadingSessionRow, PlanItemRow, ReturnItemRow, ReturnRow } from "@/lib/fg/types";
import { qty } from "@/lib/production/meta";
import { newRequestId, safeCall } from "@/lib/production/request";
import { fmtIst, todayIst } from "@/lib/planning/time";

export function ReturnsView({ returns, items, sessions, plans, perms, locNames = {} }: {
  returns: ReturnRow[]; items: ReturnItemRow[]; sessions: LoadingSessionRow[]; plans: PlanItemRow[]; perms: { receive: boolean; inspect: boolean }; locNames?: Record<string, string>;
}) {
  const [receive, setReceive] = useState(false);
  const [inspect, setInspect] = useState<ReturnItemRow | null>(null);
  const pending = items.filter((i) => Number(i.pending_inspection) > 0);
  return (
    <div className="space-y-6">
      <div className="flex justify-end">{perms.receive && <Button onClick={() => setReceive(true)}><PackageX /> Receive returned goods</Button>}</div>
      {pending.length > 0 && (
        <Card className="border-pending/50">
          <CardHeader><CardTitle className="text-base">Waiting for inspection ({pending.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {pending.map((i) => (
              <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                <span><b className="font-mono">{i.return_number}</b> · {i.product_name} · lot {i.receipt_number} ({i.job_number}) @ {locNames[i.location_code] ?? i.location_code} — <b>{qty(i.pending_inspection)}</b> to inspect</span>
                {perms.inspect && <Button size="sm" onClick={() => setInspect(i)}><Search /> Inspect</Button>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      <DataTable rows={returns} rowKey={(r) => r.id} pageSize={30} emptyTitle="No returns"
        columns={[
          { id: "no", header: "Return", cell: (r) => <span className="font-mono text-xs">{r.return_number}</span> },
          { id: "type", header: "Type", cell: (r) => <Badge variant={r.return_type === "dispatch_reversal" ? "breakdown" : "pending"}>{r.return_type === "dispatch_reversal" ? "Dispatch reversal" : "Customer return"}</Badge> },
          { id: "d", header: "Date", cell: (r) => r.return_date },
          { id: "c", header: "Customer · vehicle", cell: (r) => <div>{r.customer_name}<div className="font-mono text-xs text-muted-foreground">{r.vehicle_number} · {r.loading_number}</div></div> },
          { id: "q", header: "Returned", align: "right", cell: (r) => <b>{qty(r.quantity)}</b> },
          { id: "g", header: "Good", align: "right", cell: (r) => <span className="text-running">{qty(r.good_quantity)}</span> },
          { id: "x", header: "Damaged", align: "right", cell: (r) => <span className="text-breakdown">{qty(r.damaged_quantity)}</span> },
          { id: "rj", header: "Rejected", align: "right", cell: (r) => <span className="text-breakdown">{qty((r as unknown as { rejected_quantity?: number }).rejected_quantity ?? 0)}</span> },
          { id: "cd", header: "Condition", cell: (r) => <span className="text-xs">{returnConditions.find((c) => c.value === (r as unknown as { item_condition?: string }).item_condition)?.label ?? "—"}</span> },
          { id: "s", header: "Status", cell: (r) => <Badge variant={r.status === "inspected" ? "running" : "pending"}>{r.status === "inspected" ? "Inspected" : "Pending inspection"}</Badge> },
          { id: "why", header: "Reason", cell: (r) => <span className="text-xs">{r.reason} · {r.created_by_name}, {fmtIst(r.created_at)}</span>, hideOnMobile: true },
        ]} />
      {receive && <ReceiveDialog sessions={sessions} plans={plans} onClose={() => setReceive(false)} />}
      {inspect && <FormDialog open onOpenChange={() => setInspect(null)} title={`Inspect ${inspect.return_number}`} confirmLabel="Record inspection" successMessage="Inspection recorded"
        description={<span>{qty(inspect.pending_inspection)} of {inspect.product_name} waiting. Only the reusable quantity goes back to saleable stock; damaged and rejected are kept apart. The customer&apos;s outstanding changes only through an approved credit note.</span>}
        fields={[{ name: "good", label: "Reusable (back to available)", type: "number", min: 0, max: Number(inspect.pending_inspection), defaultValue: String(inspect.pending_inspection) },
          { name: "damaged", label: "Damaged (repairable / held)", type: "number", min: 0, defaultValue: "0" },
          { name: "rejected", label: "Rejected (not reusable)", type: "number", min: 0, defaultValue: "0" },
          { name: "condition", label: "Condition", type: "select", options: [{ value: "", label: "—" }, ...returnConditions] },
          { name: "remarks", label: "Inspection remarks (required if damaged or rejected)", type: "textarea" }]}
        onSubmit={async (v) => safeCall(() => inspectReturn(inspect.id, { reusable: Number(v.good || 0), damaged: Number(v.damaged || 0), rejected: Number(v.rejected || 0), condition: v.condition || null, remarks: v.remarks || null }))} />}
    </div>
  );
}

function ReceiveDialog({ sessions, plans, onClose }: { sessions: LoadingSessionRow[]; plans: PlanItemRow[]; onClose: () => void }) {
  const router = useRouter();
  const [sessionId, setSessionId] = useState("");
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(todayIst());
  const [error, setError] = useState<string | null>(null);
  const [requestId] = useState(newRequestId);
  const [pending, start] = useTransition();
  const lines = plans.filter((p) => p.loading_session_id === sessionId);
  function save() {
    const list = Object.entries(qtys).filter(([, q]) => Number(q) > 0).map(([id, q]) => ({ dispatch_item_id: id, quantity: Number(q) }));
    if (!sessionId || !list.length) { setError("Choose the dispatch and the returned quantities."); return; }
    if (reason.trim().length < 3) { setError("Enter the reason."); return; }
    start(async () => {
      const r = await safeCall(() => receiveReturn({ loading_session_id: sessionId, return_date: date, reason, items: list, client_request_id: requestId }));
      if (r.ok) { toast.success("Return received — waiting for inspection"); onClose(); router.refresh(); } else setError(r.error ?? "Could not save.");
    });
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Receive returned goods</DialogTitle><DialogDescription>Goods are held for inspection; they are not added to available stock.</DialogDescription></DialogHeader>
        <DialogBody className="space-y-3">
          <div className="space-y-1.5"><Label>Dispatch (vehicle)*</Label><NativeSelect value={sessionId} onChange={(e) => { setSessionId(e.target.value); setQtys({}); }}>
            <option value="">Select…</option>{sessions.map((s) => <option key={s.id} value={s.id}>{s.vehicle_number} · {s.dispatch_numbers} · {s.customers} · {fmtIst(s.dispatched_at)}</option>)}</NativeSelect></div>
          {lines.map((p) => (
            <div key={p.id} className="flex items-center gap-3 rounded-md border p-2 text-sm">
              <div className="min-w-0 flex-1"><b className="font-mono">{p.dispatch_number}</b> · {p.product_name}<div className="text-xs text-muted-foreground">dispatched {qty(p.dispatched_quantity)} (net)</div></div>
              <Input type="number" className="w-28" min={0} max={Number(p.dispatched_quantity)} value={qtys[p.dispatch_item_id] ?? ""} onChange={(e) => setQtys({ ...qtys, [p.dispatch_item_id]: e.target.value })} placeholder="Returned" />
            </div>
          ))}
          <div className="space-y-1.5"><Label>Return date</Label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="space-y-1.5"><Label>Reason*</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. 200 boxes crushed in transit" /></div>
          {error && <p role="alert" className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button><Button onClick={save} disabled={pending}>{pending && <Loader2 className="animate-spin" />} Receive</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
