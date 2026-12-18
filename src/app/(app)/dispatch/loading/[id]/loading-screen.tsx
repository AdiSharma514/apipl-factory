"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, ClipboardCheck, Loader2, Minus, Play, Plus, Printer, RotateCcw, Send, Truck, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { FormDialog, Progress } from "@/components/fg/form-dialog";
import { DispatchDocuments } from "@/components/fg/dispatch-documents";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { cancelLoading, completeLoading, confirmDispatch, recordLoading, reverseDispatch, startLoading } from "../../actions";
import { docTypeLabel, loadingStatusMeta } from "@/lib/fg/meta";
import type { DispatchDocRow, DocType, LoadingItemRow, LoadingSessionRow, PlanItemRow } from "@/lib/fg/types";
import { dims, qty } from "@/lib/production/meta";
import { newRequestId, safeCall } from "@/lib/production/request";
import { recordLoadedWeight } from "../../../analytics/actions";
import { fmtIst } from "@/lib/planning/time";
import { cn } from "@/lib/utils";

export function LoadingScreen({ s, plans, batches, docs, required, perms, isSupervisor, weight, locNames = {} }: {
  locNames?: Record<string, string>; s: LoadingSessionRow; plans: PlanItemRow[]; batches: LoadingItemRow[]; docs: DispatchDocRow[]; required: DocType[];
  perms: { entry: boolean; approve: boolean }; isSupervisor: boolean; weight?: { kg: number | null; ref: string | null };
}) {
  const router = useRouter();
  const live = useRealtimeRefresh(["loading_sessions", "loading_items", "fg_transactions"]);
  const [busy, start] = useTransition();
  const [dlg, setDlg] = useState<null | "complete" | "confirm" | "cancel" | "reverse" | "weight">(null);
  const loading = s.status === "in_progress";
  const totalPlanned = plans.reduce((t, p) => t + Number(p.planned_quantity), 0);
  const totalLoaded = plans.reduce((t, p) => t + Number(p.loaded_quantity) + Number(p.dispatched_quantity), 0);
  const variance = plans.some((p) => Number(p.loaded_quantity) !== Number(p.planned_quantity));
  const orders = [...new Map(plans.map((p) => [p.dispatch_order_id, p])).values()];
  const missingDocs = orders.flatMap((o) => required.filter((t) => !docs.some((d) => d.dispatch_order_id === o.dispatch_order_id && d.document_type === t)).map((t) => `${o.dispatch_number}: ${docTypeLabel[t]}`));
  const missingVehicle = [!s.driver_name && "driver name", !s.driver_mobile && "driver mobile", !s.transporter_id && "transporter"].filter(Boolean) as string[];

  function act(fn: () => Promise<{ ok: boolean; error?: string }>, msg: string) {
    start(async () => { const r = await safeCall(fn as never) as { ok: boolean; error?: string }; if (r.ok) { toast.success(msg); router.refresh(); } else toast.error(r.error, { duration: 9000 }); });
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <Link href="/dispatch/loading" className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3" /> Vehicle loading</Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="flex items-center gap-2 font-mono text-2xl font-semibold text-navy-900"><Truck className="size-6" />{s.vehicle_number}</h1>
            <Badge variant={loadingStatusMeta[s.status].variant} dot className="text-sm">{loadingStatusMeta[s.status].label}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{s.loading_number} · {s.transporter_name ?? "no transporter"} · driver {s.driver_name ?? "—"} {s.driver_mobile ?? ""} · supervisor {s.supervisor_name ?? "—"}</p>
          <p className="text-xs text-muted-foreground">{s.started_at && `Started ${fmtIst(s.started_at)}`}{s.completed_at && ` · completed ${fmtIst(s.completed_at)}`}{s.dispatched_at && ` · dispatched ${fmtIst(s.dispatched_at)} by ${s.confirmed_by_name}`}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LiveIndicator live={live} />
          <Button variant="outline" asChild><Link href={`/dispatch/loading/${s.id}/print`} target="_blank"><Printer /> Dispatch note</Link></Button>
          {perms.entry && s.status === "pending" && <Button size="lg" disabled={busy} onClick={() => act(() => startLoading(s.id), "Loading started")}><Play /> Start loading</Button>}
          {perms.entry && loading && <Button size="lg" disabled={busy} onClick={() => setDlg("complete")}><ClipboardCheck /> Complete loading</Button>}
          {perms.approve && s.status === "completed" && <Button size="lg" disabled={busy} onClick={() => setDlg("confirm")}><Send /> Confirm dispatch</Button>}
          {perms.entry && ["pending", "in_progress", "completed"].includes(s.status) && (s.status === "pending" || perms.approve) && <Button variant="outline" onClick={() => setDlg("cancel")}><XCircle /> Cancel</Button>}
          {perms.approve && s.status === "dispatched" && Number(s.dispatched_quantity) > 0 && <Button variant="outline" onClick={() => setDlg("reverse")}><RotateCcw /> Reverse dispatch</Button>}
        </div>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-center gap-6 p-4">
          <div><div className="text-xs text-muted-foreground">Planned</div><div className="text-3xl font-semibold tabular-nums text-navy-900">{qty(totalPlanned)}</div></div>
          <div><div className="text-xs text-muted-foreground">{s.status === "dispatched" ? "Dispatched" : "Loaded"}</div><div className="text-3xl font-semibold tabular-nums text-running">{qty(s.status === "dispatched" ? s.dispatched_gross : totalLoaded)}</div></div>
          <div><div className="text-xs text-muted-foreground">Pending</div><div className="text-3xl font-semibold tabular-nums">{qty(Math.max(totalPlanned - totalLoaded, 0))}</div></div>
          <div>
            <div className="text-xs text-muted-foreground">Weighbridge (net)</div>
            <div className="text-xl font-semibold tabular-nums">{weight?.kg ? `${qty(weight.kg)} kg` : "—"}</div>
            {weight?.kg && s.capacity && /^(kg|kgs|t|mt|ton|tons|tonne|tonnes)$/i.test(String(s.capacity_unit ?? "").trim()) && (
              <div className="text-xs text-muted-foreground">{Math.round((Number(weight.kg) / (Number(s.capacity) * (/^kg/i.test(String(s.capacity_unit)) ? 1 : 1000))) * 100)}% of capacity</div>
            )}
            {perms.entry && s.status !== "cancelled" && <button type="button" className="text-xs font-medium text-navy-800 underline" onClick={() => setDlg("weight")}>{weight?.kg ? "Change" : "Record weight"}</button>}
          </div>
          <div className="min-w-48 flex-1"><Progress value={totalLoaded} max={totalPlanned} className="h-4" /><div className="mt-1 text-xs text-muted-foreground">{orders.length} dispatch order{orders.length === 1 ? "" : "s"} · {s.customers}</div></div>
        </CardContent>
      </Card>
      {s.status === "pending" && <p className="rounded-md bg-muted px-4 py-3 text-sm">Press <b>Start loading</b> when the vehicle is at the dock. Quantities can be entered only while loading is in progress.</p>}

      <div className="grid gap-4 md:grid-cols-2">
        {plans.map((p) => <PlanCard key={p.id} p={p} sessionId={s.id} canLoad={perms.entry && loading} batches={batches.filter((b) => b.plan_item_id === p.id)} locNames={locNames} />)}
      </div>

      {s.status === "completed" && (
        <Card className={cn(missingDocs.length || missingVehicle.length ? "border-pending/50" : "border-running/50")}>
          <CardHeader><CardTitle className="text-base">Before confirming dispatch</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            <Check ok>Loading completed{s.variance_reason ? ` (variance approved: ${s.variance_reason})` : ""}</Check>
            <Check ok={missingVehicle.length === 0}>{missingVehicle.length ? `Vehicle details missing: ${missingVehicle.join(", ")}` : "Vehicle, driver and transporter recorded"}</Check>
            <Check ok={missingDocs.length === 0}>{missingDocs.length ? `Documents missing — ${missingDocs.join("; ")}` : "Required documents recorded"}</Check>
            {!perms.approve && <p className="pt-1 text-muted-foreground">A manager confirms the dispatch.</p>}
          </CardContent>
        </Card>
      )}

      {orders.map((o) => (
        <DispatchDocuments key={o.dispatch_order_id} dispatchOrderId={o.dispatch_order_id} sessionId={s.id}
          docs={docs.filter((d) => d.dispatch_order_id === o.dispatch_order_id)} canEdit={perms.entry && s.status !== "cancelled"}
          required={s.status === "dispatched" ? [] : required} />
      ))}

      {dlg === "complete" && <FormDialog open onOpenChange={() => setDlg(null)} title="Complete loading?" confirmLabel="Loading completed" successMessage="Loading completed"
        description={<div className="space-y-1">
          <p>Loading completion does <b>not</b> dispatch the vehicle — a manager confirms dispatch separately.</p>
          {variance && <p className="text-pending">Loaded quantities differ from the plan — {perms.approve ? "your approval and a reason are needed." : "a manager must approve the variance."}</p>}
          {!isSupervisor && !perms.approve && <p className="text-pending">Only the loading supervisor ({s.supervisor_name}) can confirm completion.</p>}
        </div>}
        fields={variance ? [{ name: "variance", label: "Variance reason", type: "textarea", required: perms.approve }, { name: "remarks", label: "Remarks", type: "textarea" }] : [{ name: "remarks", label: "Remarks", type: "textarea" }]}
        onSubmit={async (v) => safeCall(() => completeLoading(s.id, v.variance, v.remarks))} />}
      {dlg === "weight" && <FormDialog open onOpenChange={() => setDlg(null)} title={`Weighbridge weight — ${s.vehicle_number}`} successMessage="Weight recorded"
        description="Net loaded weight from the weighbridge slip. Used for vehicle utilisation (weight ÷ capacity) — box counts are never compared with capacity."
        fields={[{ name: "kg", label: "Net loaded weight (kg)", type: "number", required: true, min: 1, defaultValue: weight?.kg ? String(weight.kg) : "" },
          { name: "ref", label: "Weighbridge slip number", type: "text", defaultValue: weight?.ref ?? "" }]}
        onSubmit={async (v) => { const r = await recordLoadedWeight(s.id, Number(v.kg), v.ref); if (r.ok) router.refresh(); return r; }} />}
      {dlg === "confirm" && <FormDialog open onOpenChange={() => setDlg(null)} title={`Confirm dispatch of ${s.vehicle_number}?`} confirmLabel="Confirm dispatch" successMessage="Dispatch confirmed — stock deducted"
        description={<span>{qty(totalLoaded)} will be deducted from stock and counted as dispatched against {orders.map((o) => o.dispatch_number).join(", ")}. This happens once, even if you press twice.</span>}
        fields={[{ name: "remarks", label: "Remarks", type: "textarea" }]} onSubmit={async (v) => safeCall(() => confirmDispatch(s.id, v.remarks))} />}
      {dlg === "cancel" && <FormDialog open onOpenChange={() => setDlg(null)} title="Cancel this loading?" destructive confirmLabel="Cancel loading" successMessage="Loading cancelled — goods back to reserved"
        description="Anything loaded goes back to the reservation of its dispatch order. The vehicle becomes available." fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]}
        onSubmit={async (v) => safeCall(() => cancelLoading(s.id, v.reason))} />}
      {dlg === "reverse" && <FormDialog open onOpenChange={() => setDlg(null)} title="Reverse this dispatch?" destructive confirmLabel="Reverse dispatch" successMessage="Dispatch reversed — goods waiting for inspection"
        description="All goods of this vehicle come back as Returned – Pending Inspection (not available until inspected). Order dispatched quantities are reduced. The original dispatch stays in the history."
        fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} onSubmit={async (v) => safeCall(() => reverseDispatch(s.id, v.reason, newRequestId()))} />}
    </div>
  );
}

function Check({ ok, children }: { ok?: boolean; children: React.ReactNode }) {
  return <div className={cn("flex items-start gap-2", ok ? "text-running" : "text-pending")}>{ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <XCircle className="mt-0.5 size-4 shrink-0" />}<span className="text-foreground">{children}</span></div>;
}

function PlanCard({ p, sessionId, canLoad, batches, locNames = {} }: { p: PlanItemRow; sessionId: string; canLoad: boolean; batches: LoadingItemRow[]; locNames?: Record<string, string> }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [requestId, setRequestId] = useState(newRequestId);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const loaded = Number(p.loaded_quantity) + Number(p.dispatched_quantity);
  const left = Math.max(Number(p.planned_quantity) - loaded, 0);
  function load(qtyToLoad: number) {
    if (!qtyToLoad) return;
    setErr(null);
    start(async () => {
      const r = await safeCall(() => recordLoading({ loading_session_id: sessionId, plan_item_id: p.id, quantity: qtyToLoad, client_request_id: requestId }));
      if (r.ok) {
        toast.success(`${qtyToLoad > 0 ? "Loaded" : "Unloaded"} ${qty(Math.abs(qtyToLoad))} — ${qty(r.data?.loaded)} of ${qty(r.data?.planned)} on the vehicle`);
        setValue(""); setRequestId(newRequestId()); router.refresh();
      } else { setErr(r.error ?? "Could not save."); if (!r.network) setRequestId(newRequestId()); }
    });
  }
  return (
    <Card className={cn(loaded >= Number(p.planned_quantity) && Number(p.planned_quantity) > 0 && "border-running/60")}>
      <CardContent className="space-y-3 p-4">
        <div>
          <div className="flex items-center justify-between gap-2"><Link href={`/dispatch/orders/${p.dispatch_order_id}`} className="font-mono text-sm font-semibold hover:underline">{p.dispatch_number} · line {p.line_no}</Link>
            <span className="text-xs text-muted-foreground">{p.order_number}</span></div>
          <div className="font-medium">{p.customer_name}</div>
          <div className="text-sm">{p.product_name} <span className="text-xs text-muted-foreground">{[p.ply ? `${p.ply} ply` : null, dims(p)].filter(Boolean).join(" · ")}</span></div>
          <div className="text-xs text-muted-foreground">Job {p.jobs ?? "—"}{p.reserved_locations ? ` · pick from ${p.reserved_locations}` : ""}</div>
        </div>
        <div className="grid grid-cols-4 gap-2 text-center">
          {[["Planned", p.planned_quantity, ""], ["Loaded", loaded, "text-running"], ["Pending", left, ""], ["Reserved left", p.reserved_quantity, "text-maintenance"]].map(([l, v, t]) => (
            <div key={l as string} className="rounded-md bg-muted/60 p-2"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">{l}</div><div className={cn("text-lg font-semibold tabular-nums", t as string)}>{qty(v as number)}</div></div>
          ))}
        </div>
        <Progress value={loaded} max={Number(p.planned_quantity)} />
        {canLoad && (
          <div className="space-y-2">
            <div className="flex gap-2">
              <Input type="number" inputMode="numeric" min={0} placeholder="Quantity" value={value} onChange={(e) => setValue(e.target.value)} className="h-14 flex-1 text-2xl font-semibold tabular-nums" />
              <Button size="lg" className="h-14 px-6 text-base" disabled={pending || !(Number(value) > 0)} onClick={() => load(Number(value))}>{pending ? <Loader2 className="animate-spin" /> : <Plus />} Load</Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {left > 0 && <Button variant="outline" className="h-11" disabled={pending} onClick={() => load(Math.min(left, Number(p.reserved_quantity)))}>Load all pending ({qty(Math.min(left, Number(p.reserved_quantity)))})</Button>}
              {Number(p.loaded_quantity) > 0 && <Button variant="ghost" className="h-11" disabled={pending || !(Number(value) > 0)} onClick={() => load(-Number(value))}><Minus /> Unload qty</Button>}
            </div>
            {err && <p role="alert" className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{err}</p>}
          </div>
        )}
        {batches.length > 0 && (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">{batches.length} batch entr{batches.length === 1 ? "y" : "ies"}</summary>
            <ul className="mt-1 space-y-0.5">
              {batches.map((b) => <li key={b.id} className="flex justify-between gap-2"><span>#{b.batch_no} · {fmtIst(b.created_at)} · {b.created_by_name} · {b.receipt_number} @ {locNames[b.location_code] ?? b.location_code}{b.remarks ? ` · ${b.remarks}` : ""}</span>
                <b className={Number(b.quantity) < 0 ? "text-breakdown" : ""}>{Number(b.quantity) > 0 ? "+" : ""}{qty(b.quantity)}</b></li>)}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
