"use client";
import { fmtInches, fmtWidth } from "@/lib/units";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchSelect } from "@/components/ui/search-select";
import { Panel } from "@/components/analytics/ui";
import { CommandButton } from "@/components/purchase/command-button";
import { qty } from "@/lib/purchase/meta";
import { issueMaterial, releaseReservation, reserveMaterial } from "../../../purchase/actions";

type Opt = { value: string; label: string };
type Match = { lot_id: string; reel: string; kind?: string | null; gsm: number; bf: number | null; width: number | null; available: number; supplier: string | null; location: string | null; age_days: number; width_ok: boolean };
type Layer = { position: number; name: string; gsm: number; bf: number | null; required_kg: number; reserved_kg: number; issued_kg: number; matching: Match[] };
type Rsv = { id: string; number: string; lot_id: string; reel: string; material: string; gsm: number; width: number | null; quantity: number; open: number; layer_position: number | null };
type Req = { deckle_mm: number | null; width_tolerance_mm: number; layers: Layer[]; reservations: Rsv[]; paper: { available: boolean; reason?: string; kg_per_box?: number; wastage_pct?: number } };
type Pick = { lot_id: string; reel: string; quantity: string; max: number; layer_position: string; reservation_id?: string };
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

export function IssueWorkbench({ jobId, req, operations, machines, consumables }: {
  jobId: string; req: Req; operations: (Opt & { machine_id: string | null })[]; machines: Opt[]; consumables: { id: string; label: string; available: number; unit: string }[];
}) {
  const router = useRouter();
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [cons, setCons] = useState<{ lot_id: string; quantity: string }[]>([]);
  const [hdr, setHdr] = useState({ job_operation_id: operations[0]?.value ?? "", machine_id: operations[0]?.machine_id ?? "", received_by_name: "", remarks: "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [req1, setReq1] = useState(uid());
  const toggle = (m: Match, layer: Layer) => setPicks((p) => {
    const n = { ...p };
    if (n[m.lot_id]) delete n[m.lot_id];
    else n[m.lot_id] = { lot_id: m.lot_id, reel: m.reel, quantity: String(m.available), max: m.available, layer_position: String(layer.position) };
    return n;
  });
  const pickRsv = (r: Rsv) => setPicks((p) => {
    const n = { ...p }, k = `r:${r.id}`;
    if (n[k]) delete n[k]; else n[k] = { lot_id: r.lot_id, reel: r.reel, quantity: String(r.open), max: r.open, layer_position: r.layer_position ? String(r.layer_position) : "", reservation_id: r.id };
    return n;
  });
  const list = Object.values(picks);
  const total = useMemo(() => list.reduce((s, p) => s + Number(p.quantity || 0), 0), [list]);

  function submit(kind: "reserve" | "issue") {
    setError(null);
    const items = list.filter((p) => Number(p.quantity) > 0);
    for (const p of items) if (Number(p.quantity) > p.max) { setError(`${p.reel}: only ${p.max} available.`); return; }
    if (kind === "reserve" && items.some((p) => p.reservation_id)) { setError("Reserved reels are already kept for this job — untick them or issue them."); return; }
    const consItems = kind === "issue" ? cons.filter((c) => c.lot_id && Number(c.quantity) > 0) : [];
    if (!items.length && !consItems.length) { setError(kind === "reserve" ? "Tick the reels to reserve." : "Tick the reels (or add consumables) to issue."); return; }
    start(async () => {
      const payload = items.map((p) => ({ lot_id: p.lot_id, quantity: Number(p.quantity), layer_position: p.layer_position ? Number(p.layer_position) : null, reservation_id: p.reservation_id ?? null }));
      if (kind === "reserve") {
        const r = await reserveMaterial({ production_job_id: jobId, items: payload, remarks: hdr.remarks || null });
        if (!r.ok) { setError(r.error); return; }
        toast.success(`${items.length} reel(s) reserved`);
        setPicks({}); router.refresh(); return;
      }
      const r = await issueMaterial({ production_job_id: jobId, job_operation_id: hdr.job_operation_id || null, machine_id: hdr.machine_id || null, received_by_name: hdr.received_by_name || null,
        remarks: hdr.remarks || null, client_request_id: req1, items: [...payload, ...consItems.map((c) => ({ lot_id: c.lot_id, quantity: Number(c.quantity) }))] });
      if (!r.ok) { setError(r.error); return; }
      toast.success("Material issued");
      setReq1(uid());
      router.push(`/materials/issues/${r.data}`);
    });
  }

  return (
    <div className="space-y-4">
      {!req.paper.available && <p className="rounded-md border bg-pending-bg px-3 py-2 text-sm text-pending">Paper requirement cannot be calculated: {req.paper.reason}. You can still pick reels from Paper Reels and issue consumables.</p>}
      {req.paper.available && <p className="text-sm text-muted-foreground">Sheet deckle {fmtWidth(req.deckle_mm)} · reels from {fmtInches(req.deckle_mm)} to {fmtWidth(Number(req.deckle_mm) + req.width_tolerance_mm)} are marked as fitting · {qty(req.paper.kg_per_box)} kg paper per box incl. {req.paper.wastage_pct}% allowance for wastage.</p>}

      {req.reservations.length > 0 && <Panel title="Reserved for this job" description="Tick to issue. Releasing puts the reel back into available stock.">
        <table className="data-table text-sm"><tbody>{req.reservations.map((r) => (
          <tr key={r.id} className="border-b last:border-0"><td className="w-8 py-1.5"><input type="checkbox" className="size-4" checked={!!picks[`r:${r.id}`]} onChange={() => pickRsv(r)} aria-label={`Issue reserved ${r.reel}`} /></td>
            <td className="font-medium">{r.reel}</td><td className="text-xs">{r.material} · {r.gsm} GSM{r.width ? ` · ${fmtWidth(r.width)}` : ""}</td><td className="text-xs">{r.number}</td>
            <td className="text-right tabular-nums">{qty(r.open)} kg</td>
            <td className="text-right"><CommandButton label="Release" variant="ghost" run={releaseReservation.bind(null, r.id)} reason={{ label: "Reason" }} success="Reservation released" /></td></tr>))}</tbody></table>
      </Panel>}

      {req.layers.map((l) => {
        const need = Math.max(0, l.required_kg - l.issued_kg - l.reserved_kg);
        return (
          <Panel key={l.position} title={`${l.position}. ${l.name} — ${l.gsm} GSM${l.bf ? ` / ${l.bf} BF` : ""}`}
            description={`Required ${qty(l.required_kg)} kg · issued ${qty(l.issued_kg)} · reserved ${qty(l.reserved_kg)} · still to cover ${qty(need)} kg`}
            actions={need <= 0 ? <Badge variant="running">Covered</Badge> : l.matching.length === 0 ? <Badge variant="breakdown">No matching reel in stock</Badge> : undefined}>
            {l.matching.length > 0 ? <div className="overflow-x-auto"><table className="data-table min-w-[800px] text-sm">
              <thead><tr><th className="w-8" /><th>AP no.</th><th>Type</th><th className="text-right">GSM</th><th className="text-right">BF</th>
                <th className="text-right">Width</th><th>Supplier</th><th>Location</th><th className="text-right">Age</th><th className="text-right">Available kg</th><th className="w-36">Take kg</th></tr></thead>
              <tbody>{l.matching.map((m) => { const p = picks[m.lot_id]; const other = p && p.layer_position !== String(l.position); return (
                <tr key={m.lot_id} className={`border-b last:border-0 ${m.width_ok ? "" : "text-muted-foreground"}`}>
                  <td className="py-1.5"><input type="checkbox" className="size-4" checked={!!p} disabled={!!other} onChange={() => toggle(m, l)} aria-label={`Select ${m.reel}`} /></td>
                  <td className="font-medium">{m.reel}{!m.width_ok && <span className="ml-1 text-xs">(width does not fit)</span>}{other && <span className="ml-1 text-xs">(picked for layer {p.layer_position})</span>}</td>
                  <td className="text-xs">{m.kind ?? "—"}</td><td className="text-right tabular-nums">{m.gsm}</td><td className="text-right tabular-nums">{m.bf ?? "—"}</td>
                  <td className="text-right tabular-nums">{m.width ? <>{fmtInches(m.width)}<div className="text-xs text-muted-foreground">{Math.round(m.width)} mm</div></> : "—"}</td>
                  <td className="text-xs">{m.supplier ?? ""}</td><td className="text-xs">{m.location ?? ""}</td><td className="text-right tabular-nums">{m.age_days} d</td>
                  <td className="text-right tabular-nums">{qty(m.available)}</td>
                  <td className="px-2 py-1">{p && !other && <Input type="number" min={0.001} max={m.available} value={p.quantity} onChange={(e) => setPicks({ ...picks, [m.lot_id]: { ...p, quantity: e.target.value } })} aria-label={`Quantity ${m.reel}`} />}</td></tr>); })}</tbody></table></div>
              : <p className="text-xs text-muted-foreground">Raise a purchase indent for {l.gsm} GSM{l.bf ? ` ${l.bf} BF` : ""} paper.</p>}
          </Panel>);
      })}

      <Panel title="Consumables (ink, starch, wire, gum …)" description="Issued by lot; added to the same issue document.">
        {cons.map((c, i) => (
          <div key={i} className="mb-2 flex flex-wrap items-center gap-2">
            <div className="w-[480px] max-w-full"><SearchSelect value={c.lot_id} onChange={(val) => setCons(cons.map((x, j) => (j === i ? { ...x, lot_id: val } : x)))} aria-label="Consumable lot"
              placeholder="Select ink, starch, wire…" searchPlaceholder="Search material, shade, batch…"
              options={consumables.map((o) => ({ value: o.id, label: o.label, hint: `${qty(o.available, o.unit)} available` }))} /></div>
            <Input className="w-32" type="number" min={0} placeholder="Quantity" value={c.quantity} onChange={(e) => setCons(cons.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} aria-label="Consumable quantity" />
            <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => setCons(cons.filter((_, j) => j !== i))}><Trash2 /></Button>
          </div>))}
        <Button size="sm" variant="ghost" onClick={() => setCons([...cons, { lot_id: "", quantity: "" }])} disabled={!consumables.length}><Plus /> Add consumable</Button>
        {!consumables.length && <span className="ml-2 text-xs text-muted-foreground">No consumables in stock.</span>}
      </Panel>

      <div className="sticky bottom-0 z-10 rounded-lg border bg-card p-4 shadow-md">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div><Label>Operation / job card</Label><NativeSelect aria-label="Operation / job card" value={hdr.job_operation_id} onChange={(e) => { const o = operations.find((x) => x.value === e.target.value); setHdr({ ...hdr, job_operation_id: e.target.value, machine_id: o?.machine_id ?? hdr.machine_id }); }}>
            <option value="">—</option>{operations.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</NativeSelect></div>
          <div><Label>Machine</Label><NativeSelect aria-label="Machine" value={hdr.machine_id} onChange={(e) => setHdr({ ...hdr, machine_id: e.target.value })}><option value="">—</option>{machines.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</NativeSelect></div>
          <div><Label>Received by (floor)</Label><Input aria-label="Received by (floor)" value={hdr.received_by_name} onChange={(e) => setHdr({ ...hdr, received_by_name: e.target.value })} placeholder="Operator / supervisor" /></div>
          <div><Label>Remarks</Label><Input aria-label="Remarks" value={hdr.remarks} onChange={(e) => setHdr({ ...hdr, remarks: e.target.value })} /></div>
        </div>
        {error && <p className="mt-3 rounded-md border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm">{list.length} reel(s) selected · {qty(total)} kg</span><span className="flex-1" />
          <Button variant="outline" onClick={() => submit("reserve")} disabled={pending}>Reserve selected</Button>
          <Button onClick={() => submit("issue")} disabled={pending}>{pending && <Loader2 className="animate-spin" />}Issue to production</Button>
        </div>
      </div>
    </div>
  );
}
