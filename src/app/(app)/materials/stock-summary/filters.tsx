"use client";
import { useRouter } from "next/navigation";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";

type F = { kind: string; bf: string; gsm: string; location: string; empty: boolean };
export function SummaryFilters({ f, bf, gsm, locations }: { f: F; bf: number[]; gsm: number[]; locations: { value: string; label: string }[] }) {
  const router = useRouter();
  const go = (patch: Partial<F>) => {
    const n = { ...f, ...patch };
    const q = new URLSearchParams(Object.entries({ ...n, empty: n.empty ? "1" : "" }).filter(([, v]) => v) as [string, string][]);
    router.push(`/materials/stock-summary${q.size ? `?${q}` : ""}`);
  };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 print:hidden">
      <NativeSelect className="w-44" aria-label="Paper type" value={f.kind} onChange={(e) => go({ kind: e.target.value })}>
        <option value="">All types</option><option value="SK">Semi Kraft (SK)</option><option value="VK">Virgin Kraft (VK)</option><option value="LWC">LWC</option></NativeSelect>
      <NativeSelect className="w-28" aria-label="BF" value={f.bf} onChange={(e) => go({ bf: e.target.value })}>
        <option value="">All BF</option>{bf.map((x) => <option key={x} value={x}>{x} BF</option>)}</NativeSelect>
      <NativeSelect className="w-32" aria-label="GSM" value={f.gsm} onChange={(e) => go({ gsm: e.target.value })}>
        <option value="">All GSM</option>{gsm.map((x) => <option key={x} value={x}>{x} GSM</option>)}</NativeSelect>
      <NativeSelect className="w-48" aria-label="Location" value={f.location} onChange={(e) => go({ location: e.target.value })}>
        <option value="">All locations</option>{locations.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</NativeSelect>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={f.empty} onChange={(e) => go({ empty: e.target.checked })} />Show sizes with nil stock</label>
      {(f.kind || f.bf || f.gsm || f.location || f.empty) && <Button size="sm" variant="ghost" onClick={() => router.push("/materials/stock-summary")}>Clear</Button>}
    </div>
  );
}
export function PrintButton() {
  return <Button variant="outline" onClick={() => window.print()}><Printer /> Print / PDF</Button>;
}
