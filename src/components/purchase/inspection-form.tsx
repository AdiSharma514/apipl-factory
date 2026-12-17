"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { inspectGrn } from "@/app/(app)/purchase/actions";
import { qty } from "@/lib/purchase/meta";

type ReelRow = { id: string; reel_code: string; supplier_reel_number: string | null; material: string; spec: string; net: number };
type ItemRow = { id: string; material: string; received: number; unit: string; batch: string | null };

/** Quality inspection: a result for every reel, accepted / rejected split for consumables. Accepted material goes into stock on save. */
export function InspectionForm({ grnId, reels, items }: { grnId: string; reels: ReelRow[]; items: ItemRow[] }) {
  const router = useRouter();
  const [rs, setRs] = useState<Record<string, { quality_status: string; reason: string }>>(Object.fromEntries(reels.map((r) => [r.id, { quality_status: "accepted", reason: "" }])));
  const [is, setIs] = useState<Record<string, { accepted_qty: string; rejected_qty: string; reason: string }>>(Object.fromEntries(items.map((i) => [i.id, { accepted_qty: String(i.received), rejected_qty: "0", reason: "" }])));
  const [remarks, setRemarks] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const accepted = reels.filter((r) => rs[r.id].quality_status !== "rejected").reduce((s, r) => s + r.net, 0);

  function save() {
    setError(null);
    for (const r of reels) if (rs[r.id].quality_status !== "accepted" && !rs[r.id].reason.trim()) { setError(`Reel ${r.reel_code}: give the reason.`); return; }
    for (const i of items) {
      const a = Number(is[i.id].accepted_qty || 0), j = Number(is[i.id].rejected_qty || 0);
      if (Math.abs(a + j - i.received) > 0.0005) { setError(`${i.material}: accepted + rejected must equal ${i.received}.`); return; }
      if (j > 0 && !is[i.id].reason.trim()) { setError(`${i.material}: give the reason for the rejected quantity.`); return; }
    }
    start(async () => {
      const r = await inspectGrn(grnId, { remarks, reels: reels.map((x) => ({ id: x.id, ...rs[x.id] })), items: items.map((x) => ({ id: x.id, ...is[x.id] })) });
      if (!r.ok) { setError(r.error); return; }
      toast.success("Inspection saved — accepted material added to stock");
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      {reels.length > 0 && <div className="overflow-x-auto">
        <table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[800px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1.5 font-medium">Reel reference</th><th className="font-medium">Mill reel</th><th className="font-medium">Material</th>
            <th className="text-right font-medium">Net kg</th><th className="w-44 font-medium">Result</th><th className="font-medium">Reason</th></tr></thead>
          <tbody>{reels.map((r) => (
            <tr key={r.id} className="border-b last:border-0">
              <td className="py-1.5 font-medium">{r.reel_code}</td><td className="text-xs">{r.supplier_reel_number ?? "—"}</td><td className="text-xs">{r.material}<div className="text-muted-foreground">{r.spec}</div></td>
              <td className="text-right tabular-nums">{qty(r.net)}</td>
              <td className="px-2 py-1"><NativeSelect value={rs[r.id].quality_status} onChange={(e) => setRs({ ...rs, [r.id]: { ...rs[r.id], quality_status: e.target.value } })} aria-label={`Result ${r.reel_code}`}>
                <option value="accepted">Accept</option><option value="on_hold">Accept — hold</option><option value="rejected">Reject</option></NativeSelect></td>
              <td className="py-1"><Input value={rs[r.id].reason} disabled={rs[r.id].quality_status === "accepted"} onChange={(e) => setRs({ ...rs, [r.id]: { ...rs[r.id], reason: e.target.value } })} aria-label={`Reason ${r.reel_code}`} placeholder={rs[r.id].quality_status === "accepted" ? "" : "Moisture, wrong GSM, damaged edges…"} /></td>
            </tr>))}</tbody>
        </table>
        <p className="mt-1 text-xs text-muted-foreground">Paper accepted: {qty(accepted)} kg. Held reels go into stock but cannot be reserved or issued until released.</p>
      </div>}
      {items.length > 0 && <div className="grid gap-3 md:grid-cols-2">{items.map((i) => (
        <div key={i.id} className="rounded border p-3">
          <div className="text-sm font-medium">{i.material}</div>
          <div className="text-xs text-muted-foreground">Received {qty(i.received, i.unit)}{i.batch ? ` · batch ${i.batch}` : ""}</div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <div><Label>Accepted</Label><Input type="number" min={0} value={is[i.id].accepted_qty} onChange={(e) => setIs({ ...is, [i.id]: { ...is[i.id], accepted_qty: e.target.value, rejected_qty: String(Math.max(0, Math.round((i.received - Number(e.target.value || 0)) * 1000) / 1000)) } })} aria-label={`Accepted ${i.material}`} /></div>
            <div><Label>Rejected</Label><Input aria-label="Rejected" type="number" min={0} value={is[i.id].rejected_qty} onChange={(e) => setIs({ ...is, [i.id]: { ...is[i.id], rejected_qty: e.target.value, accepted_qty: String(Math.max(0, Math.round((i.received - Number(e.target.value || 0)) * 1000) / 1000)) } })} /></div>
          </div>
          {Number(is[i.id].rejected_qty) > 0 && <Input className="mt-2" placeholder="Reason for rejection" value={is[i.id].reason} onChange={(e) => setIs({ ...is, [i.id]: { ...is[i.id], reason: e.target.value } })} />}
        </div>))}</div>}
      <div><Label>Inspection remarks</Label><Input aria-label="Inspection remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} /></div>
      {error && <p className="rounded-md border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
      <Button onClick={save} disabled={pending}>{pending && <Loader2 className="animate-spin" />}Save inspection & update stock</Button>
    </div>
  );
}
