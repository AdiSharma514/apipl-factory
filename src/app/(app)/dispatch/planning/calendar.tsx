"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { CalendarClock, ChevronLeft, ChevronRight, Truck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FilterSelect } from "@/components/data-table/toolbar";
import { FormDialog } from "@/components/fg/form-dialog";
import { PriorityBadge } from "@/components/planning/badges";
import { rescheduleDispatch } from "../actions";
import { dispatchStatusMeta, loadingStatusMeta } from "@/lib/fg/meta";
import type { DispatchOrderRow, LoadingSessionRow } from "@/lib/fg/types";
import { qty } from "@/lib/production/meta";
import { safeCall } from "@/lib/production/request";
import { addDays, fmtIst, todayIst } from "@/lib/planning/time";
import { cn } from "@/lib/utils";

export type CalView = "day" | "week" | "month";
const dayLabel = (d: string, long = false) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", ...(long ? { month: "short" } : {}) }).format(new Date(`${d}T12:00:00+05:30`));

export function DispatchCalendar({ view, date, from, to, orders, sessions, logs, canReschedule }: {
  view: CalView; date: string; from: string; to: string; orders: DispatchOrderRow[]; sessions: LoadingSessionRow[];
  logs: { id: number; entity_id: string; from_status: string; to_status: string; reason: string; changed_by_name: string; changed_at: string }[]; canReschedule: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [customer, setCustomer] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [transporter, setTransporter] = useState("");
  const [status, setStatus] = useState("");
  const [move, setMove] = useState<DispatchOrderRow | null>(null);
  const go = (v: CalView, d: string) => router.push(`${pathname}?view=${v}&date=${d}`);
  const step = view === "day" ? 1 : view === "week" ? 7 : 31;
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const shown = orders.filter((o) => (!customer || o.customer_name === customer) && (!status || o.status === status)
    && (!transporter || o.transporter_name === transporter) && (!vehicle || (o.vehicles ?? "").includes(vehicle)));
  const ids = new Set(orders.map((o) => o.id));
  const myLogs = logs.filter((l) => ids.has(l.entity_id));
  const opts = (vals: (string | null)[]) => [...new Set(vals.flatMap((v) => (v ?? "").split(", ")).filter(Boolean))].sort().map((v) => ({ value: v, label: v }));
  const monthPad = view === "month" ? (new Date(`${from}T12:00:00+05:30`).getUTCDay() + 6) % 7 : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border">{(["day", "week", "month"] as CalView[]).map((v) => (
            <button key={v} type="button" onClick={() => go(v, date)} className={cn("px-3 py-1.5 text-sm capitalize", view === v ? "bg-navy-900 text-white" : "hover:bg-muted")}>{v}</button>))}</div>
          <Button size="icon" variant="outline" aria-label="Previous" onClick={() => go(view, addDays(date, -step))}><ChevronLeft /></Button>
          <Button variant="outline" onClick={() => go(view, todayIst())}>Today</Button>
          <Button size="icon" variant="outline" aria-label="Next" onClick={() => go(view, addDays(date, step))}><ChevronRight /></Button>
          <span className="text-sm font-medium">{from === to ? dayLabel(from, true) : `${dayLabel(from, true)} – ${dayLabel(to, true)}`}</span>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <FilterSelect label="Customer" value={customer} onChange={setCustomer} options={opts(orders.map((o) => o.customer_name))} />
          <FilterSelect label="Vehicle" value={vehicle} onChange={setVehicle} options={opts(orders.map((o) => o.vehicles))} />
          <FilterSelect label="Transporter" value={transporter} onChange={setTransporter} options={opts(orders.map((o) => o.transporter_name))} />
          <FilterSelect label="Status" value={status} onChange={setStatus} options={Object.entries(dispatchStatusMeta).map(([value, m]) => ({ value, label: m.label }))} />
        </div>
      </div>

      <div className={cn("grid gap-2", view === "day" ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-7")}>
        {view === "month" && Array.from({ length: monthPad }).map((_, i) => <div key={`p${i}`} className="hidden lg:block" />)}
        {days.map((d) => {
          const list = shown.filter((o) => o.planned_dispatch_date === d);
          const trucks = sessions.filter((s) => s.loading_date === d);
          return (
            <div key={d} className={cn("min-h-28 rounded-lg border bg-card p-2", d === todayIst() && "border-primary ring-1 ring-primary/30", d < todayIst() && "bg-muted/30")}>
              <div className="mb-1 flex items-center justify-between text-xs font-semibold"><span>{dayLabel(d, view !== "month")}</span>
                {list.length > 0 && <span className="text-muted-foreground">{qty(list.reduce((t, o) => t + Number(o.planned_quantity), 0))}</span>}</div>
              <div className="space-y-1.5">
                {list.map((o) => (
                  <div key={o.id} className="rounded-md border bg-background p-1.5 text-xs">
                    <div className="flex items-center justify-between gap-1">
                      <Link href={`/dispatch/orders/${o.id}`} className="font-mono font-semibold hover:underline">{o.dispatch_number}</Link>
                      {o.priority !== "normal" && <PriorityBadge priority={o.priority} />}
                    </div>
                    <div className="truncate">{o.customer_name}</div>
                    <div className="text-muted-foreground">{qty(o.planned_quantity)} · {o.vehicles ?? "no vehicle"}{o.transporter_name ? ` · ${o.transporter_name}` : ""}</div>
                    <div className="mt-1 flex items-center justify-between gap-1">
                      <Badge variant={dispatchStatusMeta[o.status].variant} className="text-[10px]">{dispatchStatusMeta[o.status].label}</Badge>
                      {canReschedule && !["dispatched", "closed"].includes(o.status) && <button type="button" onClick={() => setMove(o)} className="text-primary hover:underline" aria-label={`Reschedule ${o.dispatch_number}`}><CalendarClock className="size-3.5" /></button>}
                    </div>
                  </div>
                ))}
                {trucks.map((s) => (
                  <Link key={s.id} href={`/dispatch/loading/${s.id}`} className="flex items-center gap-1 rounded-md bg-muted px-1.5 py-1 text-[11px] hover:bg-accent">
                    <Truck className="size-3" /><span className="font-mono">{s.vehicle_number}</span>
                    <span className="truncate text-muted-foreground">· {loadingStatusMeta[s.status].label} · {s.supervisor_name ?? "—"}{s.planned_start_at ? ` · ${fmtIst(s.planned_start_at, { hour: "2-digit", minute: "2-digit", hour12: false })}` : ""}</span>
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {myLogs.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Schedule changes</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {myLogs.map((l) => { const o = orders.find((x) => x.id === l.entity_id); return (
              <div key={l.id}><span className="text-xs text-muted-foreground">{fmtIst(l.changed_at)}</span> · <b className="font-mono">{o?.dispatch_number}</b> moved {l.from_status} → {l.to_status} by {l.changed_by_name}: {l.reason}</div>
            ); })}
          </CardContent>
        </Card>
      )}

      {move && <FormDialog open onOpenChange={() => setMove(null)} title={`Reschedule ${move.dispatch_number}`} confirmLabel="Reschedule" successMessage="Dispatch rescheduled"
        description={<span>{move.customer_name} · now planned {move.planned_dispatch_date}</span>}
        fields={[{ name: "date", label: "New date", type: "date", required: true, defaultValue: move.planned_dispatch_date }, { name: "reason", label: "Reason", type: "textarea", required: true }]}
        onSubmit={async (v) => { const r = await safeCall(() => rescheduleDispatch(move.id, v.date, v.reason)); if (r.ok) router.refresh(); return r; }} />}
    </div>
  );
}
