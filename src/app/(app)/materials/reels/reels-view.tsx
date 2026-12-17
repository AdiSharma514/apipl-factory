"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/data-table/toolbar";
import { FormDialog } from "@/components/fg/form-dialog";
import { StatusPill } from "@/components/purchase/status-pill";
import { inr, istDate, qty, reelStatus } from "@/lib/purchase/meta";
import { setLotQuality } from "../../purchase/actions";

type R = Record<string, unknown> & { id: string };
const uniq = (rows: R[], k: string) => [...new Set(rows.map((r) => String(r[k] ?? "")).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en-IN", { numeric: true }));

export function ReelsView({ rows, initialMaterial, canHold, canApprove }: { rows: R[]; initialMaterial: string; canHold: boolean; canApprove: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [f, setF] = useState({ material: initialMaterial, gsm: "", bf: "", wmin: "", wmax: "", supplier: "", location: "", status: "in_stock", age: "" });
  const [hold, setHold] = useState<{ row: R; to: string } | null>(null);
  const opts = useMemo(() => ({ gsm: uniq(rows, "gsm"), bf: uniq(rows, "bf"), supplier: uniq(rows, "supplier_name"), location: uniq(rows, "location_code"),
    material: [...new Map(rows.map((r) => [String(r.material_id), `${r.material_code} — ${r.material_name}`])).entries()] }), [rows]);
  const list = rows.filter((r) => {
    const st = String(r.status);
    if (f.status === "in_stock" && ["consumed", "rejected"].includes(st)) return false;
    if (f.status && f.status !== "in_stock" && st !== f.status) return false;
    if (f.material && r.material_id !== f.material) return false;
    if (f.gsm && String(r.gsm) !== f.gsm) return false;
    if (f.bf && String(r.bf) !== f.bf) return false;
    if (f.wmin && Number(r.reel_size_mm) < Number(f.wmin)) return false;
    if (f.wmax && Number(r.reel_size_mm) > Number(f.wmax)) return false;
    if (f.supplier && r.supplier_name !== f.supplier) return false;
    if (f.location && r.location_code !== f.location) return false;
    if (f.age && Number(r.age_days) < Number(f.age)) return false;
    return !q || ["lot_number", "supplier_reel_number", "grn_number", "material_code"].some((k) => String(r[k] ?? "").toLowerCase().includes(q.toLowerCase()));
  });
  const tot = list.reduce((s, r) => ({ n: s.n + 1, kg: s.kg + Number(r.stock_balance), avail: s.avail + Number(r.available), val: s.val + Number(r.stock_value ?? 0) }), { n: 0, kg: 0, avail: 0, val: 0 });
  const showVal = rows.some((r) => r.stock_value !== null && r.stock_value !== undefined);
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3">
        <SearchInput value={q} onChange={setQ} placeholder="Reel ID, mill reel no, GRN…" />
        <NativeSelect className="w-56" value={f.material} onChange={(e) => set("material", e.target.value)}><option value="">All paper</option>{opts.material.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</NativeSelect>
        <NativeSelect className="w-28" value={f.gsm} onChange={(e) => set("gsm", e.target.value)} aria-label="GSM"><option value="">GSM</option>{opts.gsm.map((v) => <option key={v} value={v}>{Number(v)}</option>)}</NativeSelect>
        <NativeSelect className="w-24" value={f.bf} onChange={(e) => set("bf", e.target.value)} aria-label="BF"><option value="">BF</option>{opts.bf.map((v) => <option key={v} value={v}>{Number(v)}</option>)}</NativeSelect>
        <Input className="w-28" type="number" placeholder="Width from" value={f.wmin} onChange={(e) => set("wmin", e.target.value)} aria-label="Width from" />
        <Input className="w-28" type="number" placeholder="Width to" value={f.wmax} onChange={(e) => set("wmax", e.target.value)} aria-label="Width to" />
        <NativeSelect className="w-44" value={f.supplier} onChange={(e) => set("supplier", e.target.value)}><option value="">All suppliers</option>{opts.supplier.map((v) => <option key={v}>{v}</option>)}</NativeSelect>
        <NativeSelect className="w-40" value={f.location} onChange={(e) => set("location", e.target.value)}><option value="">All locations</option>{opts.location.map((v) => <option key={v}>{v}</option>)}</NativeSelect>
        <NativeSelect className="w-44" value={f.status} onChange={(e) => set("status", e.target.value)} aria-label="Status"><option value="in_stock">In stock (all)</option><option value="">Everything</option>
          {Object.entries(reelStatus).map(([v, m]) => <option key={v} value={v}>{m.label}</option>)}</NativeSelect>
        <NativeSelect className="w-36" value={f.age} onChange={(e) => set("age", e.target.value)} aria-label="Age"><option value="">Any age</option><option value="30">Older than 30 days</option><option value="60">Older than 60 days</option><option value="90">Older than 90 days</option><option value="180">Older than 180 days</option></NativeSelect>
      </div>
      <p className="text-sm"><b>{tot.n}</b> reels · stock <b>{qty(tot.kg)} kg</b> · available <b>{qty(tot.avail)} kg</b>{showVal && <> · value <b>{inr(tot.val, 0)}</b></>}</p>
      <div className="overflow-x-auto rounded-lg border bg-card"><table className="w-full [&_td]:pr-3 [&_th]:pr-3 min-w-[1400px] text-sm">
        <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Reel ID</th><th className="font-medium">Mill reel</th><th className="font-medium">Material</th>
          <th className="text-right font-medium">GSM</th><th className="text-right font-medium">BF</th><th className="text-right font-medium">Width</th><th className="font-medium">Supplier</th><th className="font-medium">Received</th>
          <th className="text-right font-medium">Age</th><th className="font-medium">Location</th><th className="text-right font-medium">Original kg</th><th className="text-right font-medium">Current kg</th>
          <th className="text-right font-medium">Available</th>{showVal && <th className="text-right font-medium">Rate</th>}<th className="font-medium">Status</th><th className="px-3" /></tr></thead>
        <tbody>{list.map((r) => (
          <tr key={r.id} className="border-b last:border-0">
            <td className="px-3 py-2 font-medium"><Link className="text-primary hover:underline" href={`/materials/reels/${r.id}`}>{String(r.lot_number)}</Link></td>
            <td className="text-xs">{String(r.supplier_reel_number ?? "")}</td><td className="text-xs">{String(r.material_code)}</td>
            <td className="text-right tabular-nums">{r.gsm ? Number(r.gsm) : "—"}</td><td className="text-right tabular-nums">{r.bf ? Number(r.bf) : "—"}</td><td className="text-right tabular-nums">{r.reel_size_mm ? Number(r.reel_size_mm) : "—"}</td>
            <td className="text-xs">{String(r.supplier_name ?? "")}</td><td className="text-xs">{istDate(r.received_date)}</td>
            <td className={`text-right tabular-nums ${Number(r.age_days) > 90 ? "text-pending" : ""}`}>{String(r.age_days)} d</td><td className="text-xs">{String(r.location_code ?? "")}</td>
            <td className="text-right tabular-nums">{qty(r.received_quantity)}</td><td className="text-right font-medium tabular-nums">{qty(r.remaining)}</td>
            <td className="text-right tabular-nums">{qty(r.available)}</td>{showVal && <td className="text-right tabular-nums">{r.rate !== null ? inr(r.rate) : "—"}</td>}
            <td><StatusPill meta={reelStatus} status={r.status} />{r.hold_reason ? <div className="max-w-[160px] truncate text-xs text-muted-foreground" title={String(r.hold_reason)}>{String(r.hold_reason)}</div> : null}</td>
            <td className="px-3 text-right whitespace-nowrap">
              {canHold && r.quality_status === "accepted" && Number(r.stock_balance) > 0 && Number(r.reserved_balance) === 0 && <Button size="sm" variant="ghost" onClick={() => setHold({ row: r, to: "on_hold" })}>Hold</Button>}
              {canApprove && r.quality_status === "on_hold" && <><Button size="sm" variant="ghost" onClick={() => setHold({ row: r, to: "accepted" })}>Release</Button>
                <Button size="sm" variant="ghost" onClick={() => setHold({ row: r, to: "rejected" })}>Reject</Button></>}</td>
          </tr>))}
          {!list.length && <tr><td colSpan={16} className="py-10 text-center text-muted-foreground">No reels match.</td></tr>}</tbody></table></div>
      <FormDialog open={!!hold} onOpenChange={(o) => !o && setHold(null)} successMessage="Reel updated"
        title={hold ? `${{ on_hold: "Put on hold", accepted: "Release", rejected: "Reject" }[hold.to]} — ${String(hold.row.lot_number)}` : ""}
        description={hold?.to === "rejected" ? "A rejected reel stays in the records but can no longer be reserved or issued. Use a stock adjustment to write the weight off." : undefined}
        fields={hold?.to === "accepted" ? [] : [{ name: "reason", label: "Reason", type: "textarea", required: true }]}
        onSubmit={async (v) => { const r = await setLotQuality(hold!.row.id, hold!.to, v.reason); if (r.ok) router.refresh(); return r; }} />
    </div>
  );
}
