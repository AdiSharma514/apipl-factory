"use client";
import { Printer } from "lucide-react";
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
import { fmtInches, paperKindName } from "@/lib/units";

type R = Record<string, unknown> & { id: string };
const uniq = (rows: R[], k: string) => [...new Set(rows.map((r) => String(r[k] ?? "")).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en-IN", { numeric: true }));

export function ReelsView({ rows, initialMaterial, initial = {}, canHold, canApprove }: { rows: R[]; initialMaterial: string; initial?: { kind?: string; gsm?: string; bf?: string; status?: string }; canHold: boolean; canApprove: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [f, setF] = useState({ material: initialMaterial, kind: initial.kind ?? "", gsm: initial.gsm ?? "", bf: initial.bf ?? "", wmin: "", wmax: "", supplier: "", location: "", status: initial.status ?? "in_stock", age: "" });
  const [hold, setHold] = useState<{ row: R; to: string } | null>(null);
  const opts = useMemo(() => ({ gsm: uniq(rows, "gsm"), bf: uniq(rows, "bf"), supplier: uniq(rows, "supplier_name"), location: uniq(rows, "location_name"),
    material: [...new Map(rows.map((r) => [String(r.material_id), String(r.material_name)])).entries()] }), [rows]);
  const statusOk = (r: R) => {
    const st = String(r.status);
    if (f.status === "in_stock" && ["consumed", "rejected"].includes(st)) return false;
    return !(f.status && f.status !== "in_stock" && st !== f.status);
  };
  // the Excel register keeps one tab per BF and paper type ("16 BF SK", "18BF VK" …)
  const groups = useMemo(() => {
    const m = new Map<string, { kind: string; bf: string; n: number; kg: number }>();
    for (const r of rows) {
      if (!statusOk(r)) continue;
      const kind = String(r.paper_type ?? ""), bf = r.bf ? String(Number(r.bf)) : "";
      const k = `${bf}|${kind}`, g = m.get(k) ?? { kind, bf, n: 0, kg: 0 };
      g.n += 1; g.kg += Number(r.remaining ?? 0); m.set(k, g);
    }
    return [...m.values()].sort((a, b) => (a.kind === "LWC" ? 1 : 0) - (b.kind === "LWC" ? 1 : 0) || Number(a.bf || 999) - Number(b.bf || 999) || a.kind.localeCompare(b.kind));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, f.status]);
  const list = rows.filter((r) => {
    if (!statusOk(r)) return false;
    if (f.kind && String(r.paper_type ?? "") !== f.kind) return false;
    if (f.material && r.material_id !== f.material) return false;
    if (f.gsm && Number(r.gsm) !== Number(f.gsm)) return false;
    if (f.bf && String(Number(r.bf)) !== String(Number(f.bf))) return false;
    if (f.wmin && Number(r.reel_size_mm) < Number(f.wmin) * 25.4 - 0.5) return false;
    if (f.wmax && Number(r.reel_size_mm) > Number(f.wmax) * 25.4 + 0.5) return false;
    if (f.supplier && r.supplier_name !== f.supplier) return false;
    if (f.location && r.location_name !== f.location) return false;
    if (f.age && Number(r.age_days) < Number(f.age)) return false;
    return !q || ["lot_number", "supplier_reel_number", "grn_number", "material_name", "supplier_name"].some((k) => String(r[k] ?? "").toLowerCase().includes(q.toLowerCase()));
  });
  const tot = list.reduce((s, r) => ({ n: s.n + 1, kg: s.kg + Number(r.stock_balance), avail: s.avail + Number(r.available), val: s.val + Number(r.stock_value ?? 0) }), { n: 0, kg: 0, avail: 0, val: 0 });
  const showVal = rows.some((r) => r.stock_value !== null && r.stock_value !== undefined);
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-3">
        <SearchInput value={q} onChange={setQ} placeholder="AP no., mill reel no, GRN, supplier…" />
        <NativeSelect className="w-56" value={f.material} onChange={(e) => set("material", e.target.value)}><option value="">All paper</option>{opts.material.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</NativeSelect>
        <NativeSelect className="w-40" value={f.kind} onChange={(e) => set("kind", e.target.value)} aria-label="Paper type"><option value="">All types</option><option value="SK">Semi Kraft (SK)</option><option value="VK">Virgin Kraft (VK)</option><option value="LWC">LWC</option></NativeSelect>
        <NativeSelect className="w-28" value={f.gsm} onChange={(e) => set("gsm", e.target.value)} aria-label="GSM"><option value="">GSM</option>{[...new Set(opts.gsm.map((v) => String(Number(v))))].map((v) => <option key={v} value={v}>{v}</option>)}</NativeSelect>
        <NativeSelect className="w-24" value={f.bf} onChange={(e) => set("bf", e.target.value)} aria-label="BF"><option value="">BF</option>{[...new Set(opts.bf.map((v) => String(Number(v))))].map((v) => <option key={v} value={v}>{v}</option>)}</NativeSelect>
        <Input className="w-28" type="number" placeholder='Width from "' value={f.wmin} onChange={(e) => set("wmin", e.target.value)} aria-label="Width from (inches)" />
        <Input className="w-28" type="number" placeholder='Width to "' value={f.wmax} onChange={(e) => set("wmax", e.target.value)} aria-label="Width to (inches)" />
        <NativeSelect className="w-44" value={f.supplier} onChange={(e) => set("supplier", e.target.value)}><option value="">All suppliers</option>{opts.supplier.map((v) => <option key={v}>{v}</option>)}</NativeSelect>
        <NativeSelect className="w-40" value={f.location} onChange={(e) => set("location", e.target.value)}><option value="">All locations</option>{opts.location.map((v) => <option key={v}>{v}</option>)}</NativeSelect>
        <NativeSelect className="w-44" value={f.status} onChange={(e) => {
          // the page loads only the reels of the chosen status: ask the server for the new list
          const v = e.target.value; set("status", v);
          const u = new URL(window.location.href); u.searchParams.set("status", v); router.replace(`${u.pathname}?${u.searchParams}`);
        }} aria-label="Status"><option value="in_stock">In stock (all)</option><option value="">Everything</option>
          {Object.entries(reelStatus).map(([v, m]) => <option key={v} value={v}>{m.label}</option>)}</NativeSelect>
        <NativeSelect className="w-36" value={f.age} onChange={(e) => set("age", e.target.value)} aria-label="Age"><option value="">Any age</option><option value="30">Older than 30 days</option><option value="60">Older than 60 days</option><option value="90">Older than 90 days</option><option value="180">Older than 180 days</option></NativeSelect>
      </div>
      {groups.length > 1 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Stock by BF and paper type">
          {groups.map((g) => {
            const on = f.bf === g.bf && f.kind === g.kind;
            return (
              <button key={`${g.bf}|${g.kind}`} type="button" onClick={() => setF({ ...f, bf: on ? "" : g.bf, kind: on ? "" : g.kind })}
                className={`rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors ${on ? "border-primary bg-primary/10" : "bg-card hover:bg-muted/50"}`}>
                <span className="font-medium">{g.kind === "LWC" ? "LWC" : `${g.bf ? `${g.bf} BF` : "No BF"}${g.kind ? ` ${g.kind}` : ""}`}</span>
                <span className="ml-1.5 tabular-nums text-muted-foreground">{g.n} reels · {qty(g.kg)} kg</span>
              </button>);
          })}
        </div>)}
      <div className="flex flex-wrap items-center gap-2">
      {list.length > 0 && <Button asChild size="sm" variant="outline" className="order-last"><Link href={`/materials/labels?ids=${list.slice(0, 100).map((r) => r.id).join(",")}`} target="_blank"><Printer /> Stickers{list.length > 100 ? " (first 100)" : ` (${list.length})`}</Link></Button>}
      <p className="flex-1 text-sm"><b>{tot.n}</b> reels · stock <b>{qty(tot.kg)} kg</b> · available <b>{qty(tot.avail)} kg</b>{showVal && <> · value <b>{inr(tot.val, 0)}</b></>}</p>
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table min-w-[960px] text-sm">
        <thead><tr><th className="px-3">AP no.</th><th>Type</th>
          <th className="text-right">GSM</th><th className="text-right">BF</th><th className="text-right">Width</th>
          <th className="hidden lg:table-cell">Supplier</th><th className="text-right">Original kg</th><th className="text-right">Balance kg</th>
          <th>Status</th><th className="px-3" /></tr></thead>
        <tbody>{list.map((r) => (
          <tr key={r.id} className="border-b last:border-0 hover:bg-muted/30">
            <td className="whitespace-nowrap px-3 py-2.5"><Link className="font-medium text-primary hover:underline" href={`/materials/reels/${r.id}`}>{String(r.lot_number)}</Link>
              <div className="text-xs text-muted-foreground">{[r.supplier_reel_number && `Mill ${String(r.supplier_reel_number)}`, r.location_name, `${String(r.age_days)} d old`].filter(Boolean).join(" · ")}</div></td>
            <td className="text-xs" title={paperKindName(r.paper_type)}>{String(r.paper_type ?? "—")}</td>
            <td className="text-right tabular-nums">{r.gsm ? Number(r.gsm) : "—"}</td><td className="text-right tabular-nums">{r.bf ? Number(r.bf) : "—"}</td>
            <td className="whitespace-nowrap text-right tabular-nums">{r.reel_size_mm ? <>{fmtInches(r.reel_size_mm)}<div className="text-xs text-muted-foreground">{Math.round(Number(r.reel_size_mm))} mm</div></> : "—"}</td>
            <td className="hidden text-xs lg:table-cell">{String(r.supplier_name ?? "")}</td>
            <td className="text-right tabular-nums text-muted-foreground">{qty(r.received_quantity)}</td><td className="text-right font-medium tabular-nums">{qty(r.remaining)}</td>
            <td><StatusPill meta={reelStatus} status={r.status} />{r.hold_reason ? <div className="max-w-[160px] truncate text-xs text-muted-foreground" title={String(r.hold_reason)}>{String(r.hold_reason)}</div> : null}</td>
            <td className="px-3 text-right whitespace-nowrap">
              {canHold && r.quality_status === "accepted" && Number(r.stock_balance) > 0 && Number(r.reserved_balance) === 0 && <Button size="sm" variant="ghost" onClick={() => setHold({ row: r, to: "on_hold" })}>Hold</Button>}
              {canApprove && r.quality_status === "on_hold" && <><Button size="sm" variant="ghost" onClick={() => setHold({ row: r, to: "accepted" })}>Release</Button>
                <Button size="sm" variant="ghost" onClick={() => setHold({ row: r, to: "rejected" })}>Reject</Button></>}</td>
          </tr>))}
          {!list.length && <tr><td colSpan={10} className="py-10 text-center text-muted-foreground">No reels match.</td></tr>}</tbody></table></div>
      <FormDialog open={!!hold} onOpenChange={(o) => !o && setHold(null)} successMessage="Reel updated"
        title={hold ? `${{ on_hold: "Put on hold", accepted: "Release", rejected: "Reject" }[hold.to]} — ${String(hold.row.lot_number)}` : ""}
        description={hold?.to === "rejected" ? "A rejected reel stays in the records but can no longer be reserved or issued. Use a stock adjustment to write the weight off." : undefined}
        fields={hold?.to === "accepted" ? [] : [{ name: "reason", label: "Reason", type: "textarea", required: true }]}
        onSubmit={async (v) => { const r = await setLotQuality(hold!.row.id, hold!.to, v.reason); if (r.ok) router.refresh(); return r; }} />
    </div>
  );
}
