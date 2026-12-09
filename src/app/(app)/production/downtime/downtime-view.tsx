"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Loader2, Plus } from "lucide-react";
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
import { FilterSelect } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { recordDowntime, resolveDowntime } from "../actions";
import { downtimeCategoryLabel, minutesLabel } from "@/lib/production/meta";
import { newRequestId, safeCall } from "@/lib/production/request";
import type { DowntimeCategory, DowntimeRow, MachineStatusCode } from "@/lib/production/types";
import { fmtIst, fromIstInput } from "@/lib/planning/time";
import { cn } from "@/lib/utils";

export function DowntimeView({
  rows, open, machines, from, to, canEdit,
}: {
  rows: DowntimeRow[]; open: DowntimeRow[]; machines: { id: string; machine_code: string; machine_name: string }[];
  from: string; to: string; canEdit: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const live = useRealtimeRefresh(["downtime_entries", "machines"]);
  const [machine, setMachine] = useState("");
  const [category, setCategory] = useState("");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [resolving, setResolving] = useState<DowntimeRow | null>(null);
  const [recording, setRecording] = useState(false);

  const shown = rows.filter((r) => (!machine || r.machine_code === machine) && (!category || r.category === category) && (!kind || r.kind === kind) && (!status || r.downtime_status === status));
  const mins = (r: DowntimeRow) => Number(r.duration_minutes ?? r.elapsed_minutes ?? 0);
  const byCategory = useMemo(() => {
    const m = new Map<string, { n: number; min: number }>();
    for (const r of shown) { const k = r.category ?? (r.kind === "maintenance" ? "maintenance" : "other"); const v = m.get(k) ?? { n: 0, min: 0 }; v.n++; v.min += mins(r); m.set(k, v); }
    return [...m.entries()].sort((a, b) => b[1].min - a[1].min);
  }, [shown]);
  const byMachine = useMemo(() => {
    const m = new Map<string, { n: number; min: number }>();
    for (const r of shown) { const v = m.get(r.machine_code) ?? { n: 0, min: 0 }; v.n++; v.min += mins(r); m.set(r.machine_code, v); }
    return [...m.entries()].sort((a, b) => b[1].min - a[1].min);
  }, [shown]);
  const total = shown.reduce((s, r) => s + mins(r), 0);
  const maxCat = Math.max(1, ...byCategory.map(([, v]) => v.min));
  const maxMac = Math.max(1, ...byMachine.map(([, v]) => v.min));

  return (
    <div className="space-y-6">
      {open.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {open.map((d) => (
            <Card key={d.id} className={cn("border-l-4", d.kind === "breakdown" ? "border-l-breakdown bg-breakdown-bg/30" : "border-l-service")}>
              <CardContent className="space-y-2 p-4">
                <div className="flex items-center justify-between gap-2">
                  <Link href={`/production/machines/${d.machine_id}`} className="font-mono font-semibold hover:underline">{d.machine_code}</Link>
                  <Badge variant={d.kind === "breakdown" ? "breakdown" : "service"} dot>{d.kind === "breakdown" ? "Breakdown" : "Maintenance"} · {minutesLabel(d.elapsed_minutes)}</Badge>
                </div>
                <div className="text-sm"><b>{d.category ? downtimeCategoryLabel[d.category] : "Maintenance"}</b>: {d.reason}</div>
                <div className="text-xs text-muted-foreground">{d.downtime_number} · since {fmtIst(d.started_at)} · {d.reported_by_name}{d.job_number ? ` · job ${d.job_number}` : ""}</div>
                {canEdit && <Button size="sm" className="w-full" onClick={() => setResolving(d)}><CheckCircle2 /> Mark resolved</Button>}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="flex items-center gap-1">
            <Input type="date" value={from} max={to} onChange={(e) => e.target.value && router.push(`${pathname}?from=${e.target.value}&to=${to}`)} className="w-40" aria-label="From" />
            <span className="text-muted-foreground">–</span>
            <Input type="date" value={to} min={from} onChange={(e) => e.target.value && router.push(`${pathname}?from=${from}&to=${e.target.value}`)} className="w-40" aria-label="To" />
          </div>
          <FilterSelect label="Machine" value={machine} onChange={setMachine} options={machines.map((m) => ({ value: m.machine_code, label: m.machine_code }))} />
          <FilterSelect label="Category" value={category} onChange={setCategory} options={Object.entries(downtimeCategoryLabel).map(([value, label]) => ({ value, label }))} />
          <FilterSelect label="Type" value={kind} onChange={setKind} options={[{ value: "breakdown", label: "Breakdown" }, { value: "maintenance", label: "Maintenance" }, { value: "other", label: "Other" }]} />
          <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }]} />
        </div>
        <div className="flex items-center gap-3">
          <LiveIndicator live={live} />
          {canEdit && <Button variant="outline" onClick={() => setRecording(true)}><Plus /> Record past downtime</Button>}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="text-base">Summary</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-2 gap-4">
            <div><div className="text-xs text-muted-foreground">Total downtime</div><div className="text-2xl font-semibold tabular-nums text-navy-900">{minutesLabel(total)}</div></div>
            <div><div className="text-xs text-muted-foreground">Events</div><div className="text-2xl font-semibold tabular-nums text-navy-900">{shown.length}</div></div>
            <div><div className="text-xs text-muted-foreground">Breakdowns</div><div className="text-xl font-semibold tabular-nums text-breakdown">{shown.filter((r) => r.kind === "breakdown").length}</div></div>
            <div><div className="text-xs text-muted-foreground">Open now</div><div className="text-xl font-semibold tabular-nums text-navy-900">{open.length}</div></div>
          </CardContent>
        </Card>
        <BarCard title="By category" rows={byCategory.map(([k, v]) => ({ label: downtimeCategoryLabel[k as DowntimeCategory] ?? "Maintenance", n: v.n, min: v.min }))} max={maxCat} />
        <BarCard title="By machine" rows={byMachine.map(([k, v]) => ({ label: k, n: v.n, min: v.min }))} max={maxMac} />
      </div>

      <DataTable rows={shown} rowKey={(r) => r.id} pageSize={50} emptyTitle="No downtime in this period"
        columns={[
          { id: "no", header: "No.", cell: (r) => <span className="font-mono text-xs">{r.downtime_number}</span>, sortValue: (r) => r.downtime_number },
          { id: "m", header: "Machine", cell: (r) => <Link className="font-mono hover:underline" href={`/production/machines/${r.machine_id}`}>{r.machine_code}</Link>, sortValue: (r) => r.machine_code },
          { id: "k", header: "Type", cell: (r) => <Badge variant={r.kind === "breakdown" ? "breakdown" : "service"}>{r.kind === "breakdown" ? "Breakdown" : r.kind === "maintenance" ? "Maintenance" : "Other"}</Badge> },
          { id: "c", header: "Category", cell: (r) => (r.category ? downtimeCategoryLabel[r.category] : "—"), sortValue: (r) => r.category, hideOnMobile: true },
          { id: "r", header: "Reason", cell: (r) => r.reason },
          { id: "s", header: "Start", cell: (r) => fmtIst(r.started_at), sortValue: (r) => r.started_at, hideOnMobile: true },
          { id: "e", header: "End", cell: (r) => (r.ended_at ? fmtIst(r.ended_at) : <Badge variant="breakdown">Open</Badge>), hideOnMobile: true },
          { id: "d", header: "Duration", align: "right", cell: (r) => minutesLabel(mins(r)), sortValue: (r) => mins(r) },
          { id: "j", header: "Job", cell: (r) => r.job_number ?? "—", hideOnMobile: true },
          { id: "res", header: "Resolution", cell: (r) => <span className="text-xs">{r.resolution ?? "—"}{r.resolved_by_name ? ` (${r.resolved_by_name})` : ""}</span>, hideOnMobile: true },
        ]} />

      <ResolveDialog row={resolving} onClose={() => setResolving(null)} />
      {recording && <RecordDialog machines={machines} onClose={() => setRecording(false)} />}
    </div>
  );
}

function BarCard({ title, rows, max }: { title: string; rows: { label: string; n: number; min: number }[]; max: number }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {rows.length === 0 && <p className="text-sm text-muted-foreground">No downtime.</p>}
        {rows.slice(0, 8).map((r) => (
          <div key={r.label}>
            <div className="flex justify-between text-xs"><span>{r.label} <span className="text-muted-foreground">({r.n})</span></span><b className="tabular-nums">{minutesLabel(r.min)}</b></div>
            <div className="mt-0.5 h-2 rounded-full bg-muted"><div className="h-full rounded-full bg-breakdown/80" style={{ width: `${(r.min / max) * 100}%` }} /></div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function ResolveDialog({ row, onClose }: { row: DowntimeRow | null; onClose: () => void }) {
  const [resolution, setResolution] = useState("");
  const [next, setNext] = useState<MachineStatusCode>("idle");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!row) return null;
  function submit() {
    if (resolution.trim().length < 3) { setError("Describe how it was resolved."); return; }
    start(async () => {
      const r = await safeCall(() => resolveDowntime(row!.id, resolution, next, { client_request_id: newRequestId() }));
      if (r.ok) { toast.success(`${row!.machine_code}: downtime closed`); setResolution(""); onClose(); } else setError(r.error ?? "Could not close.");
    });
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><AlertTriangle className="size-4 text-breakdown" /> Resolve {row.downtime_number}</DialogTitle>
          <DialogDescription>{row.machine_code}: {row.reason} — open for {minutesLabel(row.elapsed_minutes)}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="res">Resolution<span className="text-primary">*</span></Label><Textarea id="res" rows={3} value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder="What was done to fix it" /></div>
          <div className="space-y-1.5">
            <Label htmlFor="next">Machine status after repair</Label>
            <NativeSelect id="next" value={next} onChange={(e) => setNext(e.target.value as MachineStatusCode)}>
              <option value="idle">Idle</option><option value="planned">Planned (has a job)</option><option value="stopped">Stopped</option>
            </NativeSelect>
            <p className="text-xs text-muted-foreground">To start running straight away, use “Update status” on the machine — it asks for the job and operator.</p>
          </div>
          {error && <p role="alert" className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={pending}>{pending && <Loader2 className="animate-spin" />} Close downtime</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecordDialog({ machines, onClose }: { machines: { id: string; machine_code: string; machine_name: string }[]; onClose: () => void }) {
  const [f, setF] = useState({ machine_id: "", kind: "breakdown", category: "", reason: "", resolution: "", started_at: "", ended_at: "", remarks: "" });
  const [error, setError] = useState<string | null>(null);
  const [requestId] = useState(newRequestId);
  const [pending, start] = useTransition();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  function submit() {
    if (!f.machine_id || !f.started_at || !f.ended_at) { setError("Machine, start and end are required."); return; }
    if (f.kind === "breakdown" && !f.category) { setError("Select the category."); return; }
    if (f.reason.trim().length < 3 || f.resolution.trim().length < 3) { setError("Reason and resolution are required."); return; }
    start(async () => {
      const r = await safeCall(() => recordDowntime({ ...f, started_at: fromIstInput(f.started_at), ended_at: fromIstInput(f.ended_at), client_request_id: requestId }));
      if (r.ok) { toast.success("Downtime recorded"); onClose(); } else setError(r.error ?? "Could not record.");
    });
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Record past downtime</DialogTitle><DialogDescription>For a stoppage that is already over (e.g. power cut noted at shift end). Times in IST. Machine status is not changed.</DialogDescription></DialogHeader>
        <DialogBody className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label>Machine*</Label><NativeSelect value={f.machine_id} onChange={set("machine_id")}><option value="">Select…</option>{machines.map((m) => <option key={m.id} value={m.id}>{m.machine_code} — {m.machine_name}</option>)}</NativeSelect></div>
          <div className="space-y-1.5"><Label>Type</Label><NativeSelect value={f.kind} onChange={set("kind")}><option value="breakdown">Breakdown</option><option value="maintenance">Maintenance</option><option value="other">Other</option></NativeSelect></div>
          <div className="space-y-1.5"><Label>Category{f.kind === "breakdown" && "*"}</Label><NativeSelect value={f.category} onChange={set("category")}><option value="">Select…</option>{Object.entries(downtimeCategoryLabel).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</NativeSelect></div>
          <div />
          <div className="space-y-1.5"><Label>Started*</Label><Input type="datetime-local" value={f.started_at} onChange={set("started_at")} /></div>
          <div className="space-y-1.5"><Label>Ended*</Label><Input type="datetime-local" value={f.ended_at} onChange={set("ended_at")} /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label>Reason*</Label><Textarea rows={2} value={f.reason} onChange={set("reason")} /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label>Resolution*</Label><Textarea rows={2} value={f.resolution} onChange={set("resolution")} /></div>
          {error && <p role="alert" className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown sm:col-span-2">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={pending}>{pending && <Loader2 className="animate-spin" />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
