"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2, Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { qty } from "@/lib/purchase/meta";
import { recordMaterialReturn } from "../../../purchase/actions";

type L = { id: string; label: string; open: number; unit: string; lotId?: string; reel?: boolean };
type V = { consumed_qty: string; wastage_qty: string; damaged_qty: string; returned_qty: string; reason: string };
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const blank = (): V => ({ consumed_qty: "", wastage_qty: "", damaged_qty: "", returned_qty: "", reason: "" });

export function ReturnForm({ issueId, lines }: { issueId: string; lines: L[] }) {
  const router = useRouter();
  const [v, setV] = useState<Record<string, V>>(Object.fromEntries(lines.map((l) => [l.id, blank()])));
  const [remarks, setRemarks] = useState("");
  const [req, setReq] = useState(uid());
  const [error, setError] = useState<string | null>(null);
  // reels that just went back to the godown: print a fresh sticker with the new weight
  const [returned, setReturned] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const sum = (x: V) => ["consumed_qty", "wastage_qty", "damaged_qty", "returned_qty"].reduce((s, k) => s + Number(x[k as keyof V] || 0), 0);
  const set = (id: string, k: keyof V, val: string) => setV({ ...v, [id]: { ...v[id], [k]: val } });

  function save() {
    setError(null);
    const items = lines.filter((l) => sum(v[l.id]) > 0);
    if (!items.length) { setError("Enter at least one quantity."); return; }
    for (const l of items) {
      if (sum(v[l.id]) > l.open + 0.0005) { setError(`${l.label}: only ${l.open} is open — the total cannot be more.`); return; }
      if (Number(v[l.id].damaged_qty) > 0 && !v[l.id].reason.trim()) { setError(`${l.label}: give the reason for the damaged quantity.`); return; }
    }
    start(async () => {
      const r = await recordMaterialReturn({ issue_id: issueId, remarks: remarks || null, client_request_id: req,
        items: items.map((l) => ({ issue_item_id: l.id, ...Object.fromEntries(Object.entries(v[l.id]).map(([k, x]) => [k, x === "" ? (k === "reason" ? null : 0) : k === "reason" ? x : Number(x)])) })) });
      if (!r.ok) { setError(r.error); return; }
      toast.success("Recorded");
      setReturned(items.filter((l) => l.reel && l.lotId && Number(v[l.id].returned_qty) > 0).map((l) => l.lotId!));
      setReq(uid()); setV(Object.fromEntries(lines.map((l) => [l.id, blank()]))); router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto"><table className="data-table min-w-[900px] text-sm">
        <thead><tr><th>Line</th><th className="text-right">Open</th><th className="w-28">Consumed</th>
          <th className="w-28">Wastage</th><th className="w-28">Damaged</th><th className="w-28">Return to store</th><th>Reason</th><th className="text-right">Left open</th></tr></thead>
        <tbody>{lines.map((l) => { const left = l.open - sum(v[l.id]); return (
          <tr key={l.id} className="border-b last:border-0"><td className="py-1.5 text-xs">{l.label}</td><td className="text-right tabular-nums">{qty(l.open, l.unit)}</td>
            {(["consumed_qty", "wastage_qty", "damaged_qty", "returned_qty"] as const).map((k) => (
              <td key={k} className="px-1 py-1"><Input type="number" min={0} value={v[l.id][k]} onChange={(e) => set(l.id, k, e.target.value)} aria-label={`${k.replace("_qty", "")} ${l.label}`} /></td>))}
            <td className="px-1 py-1"><Input value={v[l.id].reason} onChange={(e) => set(l.id, "reason", e.target.value)} placeholder="e.g. edge trim, set-up waste" /></td>
            <td className={`text-right tabular-nums ${left < -0.0005 ? "font-medium text-breakdown" : ""}`}>{qty(Math.round(left * 1000) / 1000)}</td></tr>); })}</tbody></table></div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[260px] flex-1"><Label>Remarks</Label><Input aria-label="Remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} /></div>
        <Button onClick={save} disabled={pending}>{pending && <Loader2 className="animate-spin" />}Save</Button>
      </div>
      {returned.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-running/30 bg-running-bg px-3 py-2 text-sm">
          <span>{returned.length} reel{returned.length > 1 ? "s" : ""} went back to the godown with a new weight.</span>
          <Button asChild size="sm"><Link href={`/materials/labels?ids=${returned.join(",")}`} target="_blank"><Printer /> Print new sticker{returned.length > 1 ? "s" : ""}</Link></Button>
        </div>)}
      {error && <p className="rounded-md border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
    </div>
  );
}
