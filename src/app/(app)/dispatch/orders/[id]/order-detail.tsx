"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, CalendarClock, CheckCircle2, Loader2, PackageCheck, Truck, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { PriorityBadge } from "@/components/planning/badges";
import { FormDialog } from "@/components/fg/form-dialog";
import { DispatchDocuments } from "@/components/fg/dispatch-documents";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { approveDispatchOrder, cancelDispatchOrder, closeDispatchOrder, releaseReservation, rescheduleDispatch, reserveMore } from "../../actions";
import { dispatchStatusMeta, loadingStatusMeta } from "@/lib/fg/meta";
import type { DispatchDocRow, DispatchItemRow, DispatchOrderRow, DocType, LoadingSessionRow, PlanItemRow } from "@/lib/fg/types";
import { dims, qty } from "@/lib/production/meta";
import { safeCall } from "@/lib/production/request";
import { fmtIst } from "@/lib/planning/time";

export interface StockCheckRow { dispatch_item_id: string; line_no: number; item_label: string; planned: number; reserved: number; loading: number; dispatched: number; required: number; available_same_order: number; available_matching_other: number; shortage: number; jobs_in_progress: string | null }
export interface LogRow { id: number; action: string; from_status: string | null; to_status: string | null; reason: string | null; changed_by_name: string | null; changed_at: string }

export function DispatchOrderDetail({ order: o, items, check, docs, logs, plans, sessions, required, perms }: {
  order: DispatchOrderRow; items: DispatchItemRow[]; check: StockCheckRow[]; docs: DispatchDocRow[]; logs: LogRow[]; plans: PlanItemRow[];
  sessions: LoadingSessionRow[]; required: DocType[]; perms: { entry: boolean; approve: boolean };
}) {
  const live = useRealtimeRefresh(["dispatch_orders", "fg_transactions", "loading_sessions"]);
  const [dlg, setDlg] = useState<null | "cancel" | "close" | "reschedule" | { release: DispatchItemRow }>(null);
  const [busy, start] = useTransition();
  const shortage = check.reduce((s, c) => s + Number(c.shortage), 0);
  const needsReserve = check.reduce((s, c) => s + Number(c.required), 0);
  const open = !["dispatched", "closed", "cancelled"].includes(o.status);

  function approve(partial: boolean) {
    start(async () => {
      const r = await safeCall(() => approveDispatchOrder(o.id, partial));
      if (r.ok) toast.success(r.data && Number(r.data.shortage) > 0 ? `Approved — reserved what is available, short by ${qty(r.data.shortage)}` : "Approved — stock reserved");
      else toast.error(r.error, { duration: 10000 });
    });
  }
  function topUp() {
    start(async () => { const r = await safeCall(() => reserveMore(o.id)); if (r.ok) toast.success("Reserved available stock"); else toast.error(r.error); });
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link href="/dispatch/orders" className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3" /> Dispatch orders</Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-mono text-xl font-semibold text-navy-900 sm:text-2xl">{o.dispatch_number}</h1>
            <Badge variant={dispatchStatusMeta[o.status].variant} dot>{dispatchStatusMeta[o.status].label}</Badge>
            {o.priority !== "normal" && <PriorityBadge priority={o.priority} />}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{o.customer_name} · order {o.order_number}{o.customer_po_number ? ` · PO ${o.customer_po_number}` : ""} · planned {o.planned_dispatch_date}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LiveIndicator live={live} />
          {perms.approve && o.status === "draft" && <Button disabled={busy} onClick={() => approve(false)}>{busy ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Approve & reserve stock</Button>}
          {perms.approve && o.status === "draft" && shortage > 0 && <Button variant="outline" disabled={busy} onClick={() => approve(true)}>Approve with available stock</Button>}
          {perms.approve && ["approved", "loading", "partially_dispatched"].includes(o.status) && needsReserve > 0 && <Button variant="outline" disabled={busy} onClick={topUp}><PackageCheck /> Reserve more stock</Button>}
          {perms.entry && ["approved", "loading", "partially_dispatched"].includes(o.status) && <Button variant="outline" asChild><Link href={`/dispatch/loading?assign=${o.id}`}><Truck /> Assign vehicle</Link></Button>}
          {perms.approve && open && <Button variant="outline" onClick={() => setDlg("reschedule")}><CalendarClock /> Reschedule</Button>}
          {perms.approve && o.status === "partially_dispatched" && <Button variant="outline" onClick={() => setDlg("close")}>Close</Button>}
          {perms.entry && ["draft", "approved", "loading"].includes(o.status) && (o.status === "draft" || perms.approve) && <Button variant="outline" onClick={() => setDlg("cancel")}><XCircle /> Cancel</Button>}
        </div>
      </div>

      {o.status === "draft" && shortage > 0 && (
        <div className="flex gap-3 rounded-lg border border-pending/50 bg-pending-bg/50 p-4 text-sm">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-pending" />
          <div className="space-y-1">
            <b>Not enough finished goods for the full quantity.</b>
            {check.filter((c) => Number(c.shortage) > 0).map((c) => (
              <div key={c.dispatch_item_id}>Line {c.line_no} {c.item_label}: required <b>{qty(c.required)}</b>, available <b>{qty(c.available_same_order)}</b>, shortage <b className="text-breakdown">{qty(c.shortage)}</b>
                {Number(c.available_matching_other) > 0 && <> · {qty(c.available_matching_other)} matching stock belongs to other orders</>}
                {c.jobs_in_progress && <> · in production: {c.jobs_in_progress}</>}</div>
            ))}
          </div>
        </div>
      )}

      <Card>
        <CardHeader><CardTitle>Items</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <Table>
            <TableHeader><TableRow className="hover:bg-transparent">
              <TableHead>Item</TableHead><TableHead className="text-right">Ordered</TableHead><TableHead className="text-right">Prev. dispatched</TableHead>
              <TableHead className="text-right">Order pending</TableHead><TableHead className="text-right">FG available</TableHead><TableHead className="text-right">Planned</TableHead>
              <TableHead className="text-right">Reserved</TableHead><TableHead className="text-right">Loaded</TableHead><TableHead className="text-right">Dispatched</TableHead>
              <TableHead className="text-right">Balance</TableHead><TableHead />
            </TableRow></TableHeader>
            <TableBody>
              {items.map((i) => (
                <TableRow key={i.id}>
                  <TableCell><div className="font-medium">{i.line_no}. {i.product_name}</div><div className="text-xs text-muted-foreground">{[i.product_code, i.ply ? `${i.ply} ply` : null, dims(i)].filter(Boolean).join(" · ")}{i.reserved_locations ? ` · at ${i.reserved_locations}` : ""}</div>
                    {i.excess_approved && <Badge variant="pending" title={i.excess_reason ?? ""}>Excess approved</Badge>}</TableCell>
                  <TableCell className="text-right tabular-nums">{qty(i.ordered_quantity)}</TableCell>
                  <TableCell className="text-right tabular-nums">{qty(i.previously_dispatched)}</TableCell>
                  <TableCell className="text-right tabular-nums">{qty(i.order_pending)}</TableCell>
                  <TableCell className="text-right tabular-nums text-running">{qty(i.available_quantity)}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{qty(i.planned_quantity)}</TableCell>
                  <TableCell className="text-right tabular-nums text-maintenance">{qty(i.reserved_quantity)}</TableCell>
                  <TableCell className="text-right tabular-nums text-changeover">{qty(i.loaded_quantity)}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{qty(i.dispatched_quantity)}</TableCell>
                  <TableCell className="text-right tabular-nums">{qty(i.balance_quantity)}</TableCell>
                  <TableCell>{perms.approve && Number(i.reserved_quantity) > 0 && <Button size="sm" variant="ghost" onClick={() => setDlg({ release: i })}>Release</Button>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Delivery</CardTitle></CardHeader>
          <CardContent className="space-y-1.5 text-sm">
            <Row k="Delivery address">{o.delivery_address ?? "—"}</Row>
            <Row k="Contact">{[o.contact_person, o.contact_number].filter(Boolean).join(" · ") || "—"}</Row>
            <Row k="Transporter">{o.transporter_name ?? "—"}</Row>
            <Row k="Dispatch date">{o.dispatch_date ? fmtIst(o.dispatch_date) : "—"}</Row>
            <Row k="Created by">{o.created_by_name} · {fmtIst(o.created_at)}</Row>
            <Row k="Approved by">{o.approved_by_name ? `${o.approved_by_name} · ${fmtIst(o.approved_at)}` : "—"}</Row>
            {o.remarks && <Row k="Remarks">{o.remarks}</Row>}
            {o.cancelled_reason && <Row k="Cancelled">{o.cancelled_reason}</Row>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Vehicles</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {sessions.length === 0 && <p className="text-sm text-muted-foreground">No vehicle assigned yet.</p>}
            {sessions.map((s) => {
              const mine = plans.filter((p) => p.loading_session_id === s.id);
              return (
                <Link key={s.id} href={`/dispatch/loading/${s.id}`} className="block rounded-md border px-3 py-2 text-sm hover:bg-muted">
                  <div className="flex items-center justify-between"><b className="font-mono">{s.vehicle_number}</b><Badge variant={loadingStatusMeta[s.status].variant}>{loadingStatusMeta[s.status].label}</Badge></div>
                  <div className="text-xs text-muted-foreground">{s.loading_number} · {s.loading_date} · this order: planned {qty(mine.reduce((t, p) => t + Number(p.planned_quantity), 0))}, loaded {qty(mine.reduce((t, p) => t + Number(p.loaded_quantity), 0))}, dispatched {qty(mine.reduce((t, p) => t + Number(p.dispatched_quantity), 0))}</div>
                </Link>
              );
            })}
          </CardContent>
        </Card>
      </div>

      <DispatchDocuments dispatchOrderId={o.id} docs={docs} canEdit={perms.entry && o.status !== "cancelled"} required={open ? required : []} />

      <Card>
        <CardHeader><CardTitle>History</CardTitle></CardHeader>
        <CardContent>
          <ol className="space-y-2 text-sm">
            {logs.map((l) => (
              <li key={l.id} className="flex gap-3"><span className="w-36 shrink-0 text-xs tabular-nums text-muted-foreground">{fmtIst(l.changed_at)}</span>
                <span><b>{l.action.replace(/_/g, " ")}</b>{l.from_status || l.to_status ? ` ${l.from_status ?? ""} → ${l.to_status ?? ""}` : ""}{l.reason ? ` — ${l.reason}` : ""} <span className="text-muted-foreground">({l.changed_by_name})</span></span></li>
            ))}
          </ol>
        </CardContent>
      </Card>

      {dlg === "cancel" && <FormDialog open onOpenChange={() => setDlg(null)} title={`Cancel ${o.dispatch_number}?`} destructive confirmLabel="Cancel dispatch" successMessage="Dispatch cancelled — reservation released"
        description="Reserved stock goes back to available. Goods already loaded must be unloaded first." fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]}
        onSubmit={async (v) => safeCall(() => cancelDispatchOrder(o.id, v.reason))} />}
      {dlg === "close" && <FormDialog open onOpenChange={() => setDlg(null)} title={`Close ${o.dispatch_number}?`} confirmLabel="Close" successMessage="Dispatch closed"
        description="Use when the rest will not be sent on this dispatch. Remaining reservations return to available stock." fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]}
        onSubmit={async (v) => safeCall(() => closeDispatchOrder(o.id, v.reason))} />}
      {dlg === "reschedule" && <FormDialog open onOpenChange={() => setDlg(null)} title="Reschedule dispatch" confirmLabel="Reschedule" successMessage="Dispatch rescheduled"
        fields={[{ name: "date", label: "New planned date", type: "date", required: true, defaultValue: o.planned_dispatch_date }, { name: "reason", label: "Reason", type: "textarea", required: true }]}
        onSubmit={async (v) => safeCall(() => rescheduleDispatch(o.id, v.date, v.reason))} />}
      {dlg && typeof dlg === "object" && <FormDialog open onOpenChange={() => setDlg(null)} title={`Release reservation — line ${dlg.release.line_no}`} confirmLabel="Release" successMessage="Reservation released"
        description={<span>{qty(dlg.release.reserved_quantity)} reserved. Released stock becomes available for other orders.</span>}
        fields={[{ name: "qty", label: "Quantity to release", type: "number", required: true, min: 0.001, max: Number(dlg.release.reserved_quantity), defaultValue: String(dlg.release.reserved_quantity) },
          { name: "reason", label: "Reason", type: "textarea", required: true }]}
        onSubmit={async (v) => safeCall(() => releaseReservation(dlg.release.id, Number(v.qty), v.reason))} />}
    </div>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="grid grid-cols-[130px_1fr] gap-2"><span className="text-muted-foreground">{k}</span><span>{children}</span></div>;
}
