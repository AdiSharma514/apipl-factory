"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Check, ListChecks, Loader2, MoreHorizontal, Pencil, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DataTable } from "@/components/data-table/data-table";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { ReasonDialog } from "@/components/planning/reason-dialog";
import { FormDialog } from "@/components/fg/form-dialog";
import { rejectionReasonLabels } from "@/lib/analytics/meta";
import { recordRejectionReasons } from "../../analytics/actions";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { adjustProductionEntry, approveProductionEntry, reverseProductionEntry } from "../actions";
import { entryStatusMeta, entryTypeMeta, qty } from "@/lib/production/meta";
import { newRequestId, safeCall } from "@/lib/production/request";
import type { ProductionEntryRow } from "@/lib/production/types";
import { fmtIst } from "@/lib/planning/time";

export function EntriesView({
  rows, pending, from, to, initialStatus, userId, perms, reasons = {},
}: {
  rows: ProductionEntryRow[]; pending: ProductionEntryRow[]; from: string; to: string; initialStatus: string; userId: string;
  reasons?: Record<string, { reason: string; quantity: number }[]>;
  perms: { entry: boolean; approve: boolean };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const live = useRealtimeRefresh(["production_entries"]);
  const [search, setSearch] = useState("");
  const [machine, setMachine] = useState("");
  const [shift, setShift] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState(initialStatus === "pending_approval" ? "" : initialStatus);
  const [adjust, setAdjust] = useState<ProductionEntryRow | null>(null);
  const [reverse, setReverse] = useState<ProductionEntryRow | null>(null);
  const [reject, setReject] = useState<ProductionEntryRow | null>(null);
  const [classify, setClassify] = useState<ProductionEntryRow | null>(null);
  const canClassify = (r: ProductionEntryRow) => perms.entry && r.entry_type === "production" && r.entry_status === "posted" && Number(r.rejected_quantity) > 0
    && (!reasons[r.id] || perms.approve);
  const [busy, startBusy] = useTransition();

  const opts = (f: (r: ProductionEntryRow) => string | null) => [...new Set(rows.map(f).filter(Boolean))].sort().map((v) => ({ value: v!, label: v! }));
  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => (!machine || r.machine_code === machine) && (!shift || r.shift_code === shift) && (!type || r.entry_type === type)
    && (!status || r.entry_status === status)
    && (!q || [r.entry_number, r.job_number, r.customer_name, r.operator_name, r.process_name, r.product_name].some((v) => v?.toLowerCase().includes(q))));
  const totals = useMemo(() => shown.filter((r) => r.entry_status === "posted").reduce((t, r) => ({
    gross: t.gross + Number(r.gross_quantity), rej: t.rej + Number(r.rejected_quantity), acc: t.acc + Number(r.accepted_quantity),
  }), { gross: 0, rej: 0, acc: 0 }), [shown]);

  const canReverse = (r: ProductionEntryRow) => r.entry_type === "production" && r.entry_status === "posted" && !r.is_reversed &&
    (perms.approve || (perms.entry && r.created_by === userId && Date.now() - new Date(r.created_at).getTime() < 15 * 60000));
  const go = (f: string, t: string) => router.push(`${pathname}?from=${f}&to=${t}`);

  function approve(r: ProductionEntryRow) {
    startBusy(async () => {
      const res = await safeCall(() => approveProductionEntry(r.id, true));
      if (res.ok) toast.success(`${r.entry_number} approved and posted`); else toast.error(res.error);
    });
  }

  return (
    <div className="space-y-6">
      {pending.length > 0 && (
        <Card className="border-pending/50">
          <CardHeader><CardTitle className="text-base">Waiting for manager approval ({pending.length})</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {pending.map((r) => (
              <div key={r.id} className="flex flex-col gap-2 rounded-md border bg-pending-bg/40 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-sm">
                  <div><span className="font-mono font-medium">{r.entry_number}</span> · <Link className="font-mono hover:underline" href={`/production/operations/${r.job_operation_id}`}>{r.job_number}</Link> · {r.process_name} · {r.machine_code}</div>
                  <div>Accepted <b>{qty(r.accepted_quantity)}</b> (gross {qty(r.gross_quantity)}, rejected {qty(r.rejected_quantity)}) — overproduction</div>
                  <div className="text-xs text-muted-foreground">Reason: {r.reason} · by {r.created_by_name}, {fmtIst(r.created_at)}</div>
                </div>
                {perms.approve && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => setReject(r)}><X /> Reject</Button>
                    <Button size="sm" disabled={busy} onClick={() => approve(r)}>{busy ? <Loader2 className="animate-spin" /> : <Check />} Approve</Button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="flex items-center gap-1">
            <Input type="date" value={from} max={to} onChange={(e) => e.target.value && go(e.target.value, to)} className="w-40" aria-label="From" />
            <span className="text-muted-foreground">–</span>
            <Input type="date" value={to} min={from} onChange={(e) => e.target.value && go(from, e.target.value)} className="w-40" aria-label="To" />
          </div>
          <SearchInput value={search} onChange={setSearch} placeholder="Entry, job, customer, operator…" />
          <FilterSelect label="Machine" value={machine} onChange={setMachine} options={opts((r) => r.machine_code)} />
          <FilterSelect label="Shift" value={shift} onChange={setShift} options={opts((r) => r.shift_code)} />
          <FilterSelect label="Type" value={type} onChange={setType} options={Object.entries(entryTypeMeta).map(([value, m]) => ({ value, label: m.label }))} />
          <FilterSelect label="Status" value={status} onChange={setStatus} options={Object.entries(entryStatusMeta).map(([value, m]) => ({ value, label: m.label }))} />
        </div>
        <LiveIndicator live={live} />
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        <span>{shown.length} entries</span>
        <span>Gross <b className="tabular-nums">{qty(totals.gross)}</b></span>
        <span>Rejected <b className="tabular-nums text-breakdown">{qty(totals.rej)}</b></span>
        <span>Accepted <b className="tabular-nums text-running">{qty(totals.acc)}</b></span>
        {totals.gross > 0 && <span>Rejection <b className="tabular-nums">{((totals.rej / totals.gross) * 100).toFixed(1)}%</b></span>}
      </div>

      <DataTable rows={shown} rowKey={(r) => r.id} pageSize={50} emptyTitle="No entries in this period"
        columns={[
          { id: "no", header: "Entry", cell: (r) => <span className="font-mono text-xs">{r.entry_number}</span>, sortValue: (r) => r.entry_number },
          { id: "date", header: "Date", cell: (r) => <span className="whitespace-nowrap">{r.entry_date}{r.shift_code ? ` · ${r.shift_code}` : ""}</span>, sortValue: (r) => r.entry_date },
          { id: "machine", header: "Machine", cell: (r) => <span className="font-mono text-xs">{r.machine_code}</span>, sortValue: (r) => r.machine_code, hideOnMobile: true },
          { id: "job", header: "Job · process", cell: (r) => <Link className="hover:underline" href={`/production/operations/${r.job_operation_id}`}><span className="font-mono">{r.job_number}</span> · {r.process_name}</Link>, sortValue: (r) => r.job_number },
          { id: "cust", header: "Customer", cell: (r) => r.customer_name, hideOnMobile: true },
          { id: "gross", header: "Gross", align: "right", cell: (r) => qty(r.gross_quantity), sortValue: (r) => Number(r.gross_quantity) },
          { id: "rej", header: "Rej.", align: "right", cell: (r) => <span className={Number(r.rejected_quantity) ? "text-breakdown" : ""}>{qty(r.rejected_quantity)}</span> },
          { id: "acc", header: "Accepted", align: "right", cell: (r) => <b className="tabular-nums">{qty(r.accepted_quantity)}</b>, sortValue: (r) => Number(r.accepted_quantity) },
          { id: "op", header: "Operator", cell: (r) => r.operator_name ?? "—", hideOnMobile: true },
          { id: "type", header: "Type", cell: (r) => (
            <div className="flex flex-wrap gap-1">
              {r.entry_type !== "production" && <Badge variant={entryTypeMeta[r.entry_type].variant} title={r.reason ?? ""}>{entryTypeMeta[r.entry_type].label} of {r.reference_entry_number}</Badge>}
              {r.entry_status !== "posted" && <Badge variant={entryStatusMeta[r.entry_status].variant}>{entryStatusMeta[r.entry_status].label}</Badge>}
              {r.is_reversed && <Badge variant="outline">Reversed</Badge>}
              {r.adjustment_count > 0 && <Badge variant="outline">Adjusted ×{r.adjustment_count}</Badge>}
              {r.overproduction && <Badge variant="pending">Over plan</Badge>}
              {reasons[r.id] && <Badge variant="outline" title={reasons[r.id].map((x) => `${rejectionReasonLabels[x.reason] ?? x.reason}: ${x.quantity}`).join(", ")}>Rejection reasons ✓</Badge>}
            </div>), hideOnMobile: true },
          { id: "by", header: "Recorded", cell: (r) => <span className="text-xs text-muted-foreground">{r.created_by_name}<br />{fmtIst(r.created_at)}</span>, sortValue: (r) => r.created_at, hideOnMobile: true },
        ]}
        rowActions={(r) => (perms.approve && r.entry_type === "production" && r.entry_status === "posted" && !r.is_reversed) || canReverse(r) || canClassify(r) ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" aria-label="Entry actions"><MoreHorizontal /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canClassify(r) && <DropdownMenuItem onSelect={() => setClassify(r)}><ListChecks /> Rejection reasons</DropdownMenuItem>}
              {perms.approve && r.entry_type === "production" && r.entry_status === "posted" && !r.is_reversed && <DropdownMenuItem onSelect={() => setAdjust(r)}><Pencil /> Correct (adjustment)</DropdownMenuItem>}
              {canReverse(r) && <DropdownMenuItem onSelect={() => setReverse(r)}><Undo2 /> Reverse entry</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      />

      <AdjustDialog entry={adjust} onClose={() => setAdjust(null)} />
      <FormDialog open={!!classify} onOpenChange={(o) => !o && setClassify(null)} title={`Rejection reasons — ${classify?.entry_number ?? ""}`} successMessage="Reasons saved"
        description={classify ? `${qty(classify.rejected_quantity)} rejected on ${classify.job_number} (${classify.process_name}). Split it by reason; any remainder stays “not classified”.` : undefined}
        fields={Object.entries(rejectionReasonLabels).filter(([k]) => k !== "unclassified").map(([k, label]) => ({ name: k, label, type: "number" as const, min: 0,
          defaultValue: String(classify ? reasons[classify.id]?.find((x) => x.reason === k)?.quantity ?? "" : "") }))}
        onSubmit={async (v) => {
          const list = Object.entries(v).filter(([, q]) => Number(q) > 0).map(([reason, q]) => ({ reason, quantity: Number(q) }));
          if (!list.length) return { ok: false, error: "Enter at least one quantity." };
          const r = await recordRejectionReasons(classify!.id, list);
          if (r.ok) router.refresh();
          return r;
        }} />
      <ReasonDialog open={!!reverse} onOpenChange={(o) => !o && setReverse(null)} title={`Reverse ${reverse?.entry_number ?? ""}?`}
        description={reverse ? `Cancels gross ${qty(reverse.gross_quantity)} / accepted ${qty(reverse.accepted_quantity)} on ${reverse.job_number} (${reverse.process_name}). The original entry stays in the history.` : ""}
        reason="required" confirmLabel="Reverse" destructive successMessage="Entry reversed"
        onConfirm={async (reason) => { const id = newRequestId(); const r = await safeCall(() => reverseProductionEntry(reverse!.id, reason, id)); return { ok: r.ok, error: r.error }; }} />
      <ReasonDialog open={!!reject} onOpenChange={(o) => !o && setReject(null)} title={`Reject ${reject?.entry_number ?? ""}?`}
        description="The quantity will not be counted. The person who recorded it will see your remark." reason="required" reasonLabel="Remark" confirmLabel="Reject" destructive successMessage="Entry rejected"
        onConfirm={async (reason) => { const r = await safeCall(() => approveProductionEntry(reject!.id, false, reason)); return { ok: r.ok, error: r.error }; }} />
    </div>
  );
}

function AdjustDialog({ entry, onClose }: { entry: ProductionEntryRow | null; onClose: () => void }) {
  const [gross, setGross] = useState("0");
  const [rej, setRej] = useState("0");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState(newRequestId);
  const [pending, start] = useTransition();
  if (!entry) return null;
  const gd = Number(gross || 0), rd = Number(rej || 0);
  function submit() {
    if (!gd && !rd) { setError("Enter the quantity to add (+) or remove (−)."); return; }
    if (reason.trim().length < 3) { setError("A reason is required."); return; }
    start(async () => {
      const r = await safeCall(() => adjustProductionEntry(entry!.id, gd, rd, reason, requestId));
      if (r.ok) { toast.success(`Correction ${r.data?.entry_number} recorded`); setGross("0"); setRej("0"); setReason(""); setRequestId(newRequestId()); onClose(); }
      else setError(r.error ?? "Could not record the correction.");
    });
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Correct {entry.entry_number}</DialogTitle>
          <DialogDescription>{entry.job_number} · {entry.process_name} · recorded gross {qty(entry.gross_quantity)}, rejected {qty(entry.rejected_quantity)}. Enter the change (+ to add, − to remove). The original stays unchanged; a new adjustment row is added.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor="gd">Gross change</Label><Input id="gd" type="number" step="any" value={gross} onChange={(e) => setGross(e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="rd">Rejected change</Label><Input id="rd" type="number" step="any" value={rej} onChange={(e) => setRej(e.target.value)} /></div>
          </div>
          <p className="text-sm">Accepted changes by <b className={gd - rd < 0 ? "text-breakdown" : "text-running"}>{gd - rd > 0 ? "+" : ""}{qty(gd - rd)}</b> → entry total gross {qty(Number(entry.gross_quantity) + gd)}, rejected {qty(Number(entry.rejected_quantity) + rd)}</p>
          <div className="space-y-1.5"><Label htmlFor="ar">Reason<span className="text-primary">*</span></Label><Textarea id="ar" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
          {error && <p role="alert" className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={pending}>{pending && <Loader2 className="animate-spin" />} Record correction</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
