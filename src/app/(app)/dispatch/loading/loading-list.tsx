"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Truck } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { DataTable } from "@/components/data-table/data-table";
import { FilterSelect } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { Progress } from "@/components/fg/form-dialog";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { createLoadingSession } from "../actions";
import { loadingStatusMeta, vehicleStatusMeta } from "@/lib/fg/meta";
import type { DispatchItemRow, LoadingSessionRow, PlanItemRow } from "@/lib/fg/types";
import { qty } from "@/lib/production/meta";
import { newRequestId, safeCall } from "@/lib/production/request";
import { fmtIst, todayIst } from "@/lib/planning/time";

type Vehicle = { id: string; registration_number: string; vehicle_type: string | null; capacity: number | null; capacity_unit: string | null; transporter_id: string | null; driver_name: string | null; driver_mobile: string | null; vehicle_status: string; is_active: boolean };

export function LoadingList({ sessions, items, plans, vehicles, transporters, supervisors, me, assignFor, canEntry }: {
  sessions: LoadingSessionRow[]; items: DispatchItemRow[]; plans: Pick<PlanItemRow, "dispatch_item_id" | "planned_quantity" | "loaded_quantity">[];
  vehicles: Vehicle[]; transporters: { id: string; transporter_name: string }[]; supervisors: { id: string; full_name: string }[]; me: string;
  assignFor: string | null; canEntry: boolean;
}) {
  const live = useRealtimeRefresh(["loading_sessions", "loading_items", "vehicles"]);
  const [status, setStatus] = useState("");
  const [assign, setAssign] = useState(!!assignFor && canEntry);
  const shown = sessions.filter((s) => !status || s.status === status);
  const active = sessions.filter((s) => ["pending", "in_progress", "completed"].includes(s.status));
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <FilterSelect label="Status" value={status} onChange={setStatus} options={Object.entries(loadingStatusMeta).map(([value, m]) => ({ value, label: m.label }))} />
        <div className="flex items-center gap-3"><LiveIndicator live={live} />{canEntry && <Button onClick={() => setAssign(true)}><Plus /> Assign vehicle</Button>}</div>
      </div>
      {active.length > 0 && !status && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {active.map((s) => (
            <Link key={s.id} href={`/dispatch/loading/${s.id}`} className="block rounded-lg border bg-card p-4 shadow-xs hover:shadow-md">
              <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-2 font-mono text-lg font-semibold"><Truck className="size-5" />{s.vehicle_number}</span>
                <Badge variant={loadingStatusMeta[s.status].variant}>{loadingStatusMeta[s.status].label}</Badge></div>
              <div className="mt-1 truncate text-sm">{s.customers}</div>
              <div className="truncate text-xs text-muted-foreground">{s.loading_number} · {s.dispatch_numbers}</div>
              <div className="mt-3 flex items-center gap-2 text-sm"><Progress value={Number(s.loading_quantity)} max={Number(s.planned_quantity)} className="flex-1" />
                <b className="tabular-nums">{qty(s.loading_quantity)}</b><span className="text-muted-foreground">/ {qty(s.planned_quantity)}</span></div>
            </Link>
          ))}
        </div>
      )}
      <DataTable rows={shown} rowKey={(r) => r.id} pageSize={30} emptyTitle="No loadings yet"
        columns={[
          { id: "no", header: "Loading", cell: (r) => <Link href={`/dispatch/loading/${r.id}`} className="font-mono font-medium hover:underline">{r.loading_number}</Link>, sortValue: (r) => r.loading_number },
          { id: "v", header: "Vehicle", cell: (r) => <span className="font-mono">{r.vehicle_number}</span> },
          { id: "c", header: "Customers · dispatch", cell: (r) => <div className="text-sm">{r.customers}<div className="font-mono text-xs text-muted-foreground">{r.dispatch_numbers}</div></div> },
          { id: "d", header: "Date", cell: (r) => r.loading_date, sortValue: (r) => r.loading_date, hideOnMobile: true },
          { id: "p", header: "Planned", align: "right", cell: (r) => qty(r.planned_quantity) },
          { id: "l", header: "Loaded / sent", align: "right", cell: (r) => <b>{qty(r.status === "dispatched" ? r.dispatched_gross : r.loading_quantity)}</b> },
          { id: "t", header: "Transporter", cell: (r) => r.transporter_name ?? "—", hideOnMobile: true },
          { id: "sup", header: "Supervisor", cell: (r) => r.supervisor_name ?? "—", hideOnMobile: true },
          { id: "s", header: "Status", cell: (r) => <Badge variant={loadingStatusMeta[r.status].variant}>{loadingStatusMeta[r.status].label}</Badge> },
          { id: "dt", header: "Dispatched", cell: (r) => <span className="text-xs">{r.dispatched_at ? fmtIst(r.dispatched_at) : "—"}</span>, hideOnMobile: true },
        ]} />
      {assign && <AssignDialog items={items} plans={plans} vehicles={vehicles} transporters={transporters} supervisors={supervisors} me={me} focus={assignFor} onClose={() => setAssign(false)} />}
    </div>
  );
}

function AssignDialog({ items, plans, vehicles, transporters, supervisors, me, focus, onClose }: {
  items: DispatchItemRow[]; plans: Pick<PlanItemRow, "dispatch_item_id" | "planned_quantity" | "loaded_quantity">[]; vehicles: Vehicle[];
  transporters: { id: string; transporter_name: string }[]; supervisors: { id: string; full_name: string }[]; me: string; focus: string | null; onClose: () => void;
}) {
  const router = useRouter();
  const free = useMemo(() => Object.fromEntries(items.map((i) => [i.id, Math.max(0, Number(i.reserved_quantity)
    - plans.filter((p) => p.dispatch_item_id === i.id).reduce((t, p) => t + Math.max(0, Number(p.planned_quantity) - Number(p.loaded_quantity)), 0))])), [items, plans]);
  const loadable = items.filter((i) => free[i.id] > 0);
  const available = vehicles.filter((v) => v.is_active && v.vehicle_status === "available");
  const [vehicleId, setVehicleId] = useState("");
  const v = vehicles.find((x) => x.id === vehicleId);
  const [f, setF] = useState({ transporter_id: "", driver_name: "", driver_mobile: "", supervisor_id: me, loading_date: todayIst(), remarks: "" });
  const [sel, setSel] = useState<Record<string, string>>(() => Object.fromEntries(loadable.filter((i) => i.dispatch_order_id === focus).map((i) => [i.id, String(free[i.id])])));
  const [error, setError] = useState<string | null>(null);
  const [requestId] = useState(newRequestId);
  const [pending, start] = useTransition();
  const total = Object.values(sel).reduce((t, x) => t + Number(x || 0), 0);

  function pickVehicle(id: string) {
    setVehicleId(id);
    const x = vehicles.find((y) => y.id === id);
    setF((p) => ({ ...p, transporter_id: x?.transporter_id ?? p.transporter_id, driver_name: x?.driver_name ?? "", driver_mobile: x?.driver_mobile ?? "" }));
  }
  function save() {
    const list = Object.entries(sel).filter(([, q]) => Number(q) > 0).map(([id, q]) => ({ dispatch_item_id: id, planned_quantity: Number(q) }));
    if (!vehicleId) { setError("Choose the vehicle."); return; }
    if (!list.length) { setError("Choose what to load."); return; }
    start(async () => {
      const r = await safeCall(() => createLoadingSession({ ...f, vehicle_id: vehicleId, items: list, client_request_id: requestId }));
      if (r.ok && r.data) { toast.success("Vehicle assigned"); router.push(`/dispatch/loading/${r.data}`); } else setError(r.error ?? "Could not assign.");
    });
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle>Assign vehicle & plan loading</DialogTitle>
          <DialogDescription>One vehicle can carry several dispatch orders and customers. Only reserved stock can be loaded.</DialogDescription></DialogHeader>
        <DialogBody className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2"><Label>Vehicle*</Label>
              <NativeSelect value={vehicleId} onChange={(e) => pickVehicle(e.target.value)} className="h-11">
                <option value="">Select an available vehicle…</option>
                {available.map((x) => <option key={x.id} value={x.id}>{x.registration_number}{x.vehicle_type ? ` · ${x.vehicle_type}` : ""}{x.capacity ? ` · ${x.capacity} ${x.capacity_unit ?? ""}` : ""}</option>)}
              </NativeSelect>
              {vehicles.some((x) => x.vehicle_status !== "available") && <p className="text-xs text-muted-foreground">Not available: {vehicles.filter((x) => x.vehicle_status !== "available").map((x) => `${x.registration_number} (${vehicleStatusMeta[x.vehicle_status]?.label})`).join(", ")}</p>}</div>
            <div className="space-y-1.5"><Label>Transporter</Label><NativeSelect value={f.transporter_id} onChange={(e) => setF({ ...f, transporter_id: e.target.value })}><option value="">—</option>{transporters.map((t) => <option key={t.id} value={t.id}>{t.transporter_name}</option>)}</NativeSelect></div>
            <div className="space-y-1.5"><Label>Loading supervisor</Label><NativeSelect value={f.supervisor_id} onChange={(e) => setF({ ...f, supervisor_id: e.target.value })}>{supervisors.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}{!supervisors.some((s) => s.id === me) && <option value={me}>Me</option>}</NativeSelect></div>
            <div className="space-y-1.5"><Label>Driver name</Label><Input value={f.driver_name} onChange={(e) => setF({ ...f, driver_name: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>Driver mobile</Label><Input type="tel" value={f.driver_mobile} onChange={(e) => setF({ ...f, driver_mobile: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>Loading date</Label><Input type="date" value={f.loading_date} onChange={(e) => setF({ ...f, loading_date: e.target.value })} /></div>
          </div>
          <div>
            <Label className="mb-2 block">What to load {total > 0 && <span className="font-normal text-muted-foreground">· total {qty(total)}{v?.capacity ? ` (vehicle capacity ${v.capacity} ${v.capacity_unit ?? ""})` : ""}</span>}</Label>
            {loadable.length === 0 && <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">No reserved stock is waiting for a vehicle. Approve dispatch orders first.</p>}
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {loadable.map((i) => (
                <div key={i.id} className="flex items-center gap-3 rounded-md border p-2 text-sm">
                  <input type="checkbox" className="size-5" checked={sel[i.id] !== undefined} onChange={(e) => {
                    const n = { ...sel }; if (e.target.checked) n[i.id] = String(free[i.id]); else delete n[i.id]; setSel(n); }} />
                  <div className="min-w-0 flex-1"><div className="truncate"><b className="font-mono">{i.dispatch_number}</b> · {i.customer_name}</div>
                    <div className="truncate text-xs text-muted-foreground">{i.line_no}. {i.product_name} · reserved free {qty(free[i.id])}{i.reserved_locations ? ` · ${i.reserved_locations}` : ""}</div></div>
                  {sel[i.id] !== undefined && <Input type="number" className="w-28 tabular-nums" value={sel[i.id]} max={free[i.id]} onChange={(e) => setSel({ ...sel, [i.id]: e.target.value })} />}
                </div>
              ))}
            </div>
          </div>
          {error && <p role="alert" className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button><Button onClick={save} disabled={pending}>{pending && <Loader2 className="animate-spin" />} Assign vehicle</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
