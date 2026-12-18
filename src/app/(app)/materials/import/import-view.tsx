"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { CheckCircle2, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Panel } from "@/components/analytics/ui";
import { qty } from "@/lib/purchase/meta";
import { fmtWidth, inchesToMm } from "@/lib/units";
import type { ParsedReel, ParsedSheet } from "@/lib/materials/reel-import";
import { millGroupKey, type MillGroup } from "@/lib/materials/mill-match";
import { importOpeningReels } from "../../purchase/actions";
import { readReelWorkbook } from "./actions";

type Opt = { value: string; label: string; code: string };
type Result = { imported: number; kg: number; materials_created: number; suppliers_created: number; skipped: { reel: string; sheet: string; reason: string }[];
  renumbered: { label: string; reel: string; sheet: string }[]; next_number: string };
type Row = ParsedReel & { assign_new_number?: boolean };
const rid = (r: ParsedReel) => `${r.sheet}#${r.row}`;
const BATCH = 100;
const groupKey = (r: ParsedReel) => `${r.paper_kind ?? ""}|${r.bf ?? ""}`;
const groupLabel = (k: string) => { const [kind, bf] = k.split("|"); return kind === "LWC" ? "LWC" : `${bf ? `${bf} BF` : "No BF"} ${kind}`.trim(); };
const shortDate = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export function ImportView({ locations, nextReel }: { locations: Opt[]; nextReel: string | null }) {
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<ParsedSheet[] | null>(null);
  const [reels, setReels] = useState<ParsedReel[]>([]);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [mills, setMills] = useState<MillGroup[]>([]);
  // per mill group: "new" | "sup:<supplier id>" | "grp:<other group>" | "" (not decided yet)
  const [decide, setDecide] = useState<Record<string, string>>({});
  const [newName, setNewName] = useState<Record<string, string>>({});
  const [loc, setLoc] = useState(locations.find((l) => l.code === "PAPER-GODOWN")?.value ?? locations[0]?.value ?? "");
  const [show, setShow] = useState<"import" | "skip" | "warn">("import");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [reading, startRead] = useTransition();
  const [saving, startSave] = useTransition();

  const [existing, setExisting] = useState<Set<string>>(new Set());
  // AP number collisions (same number twice in the file, or already in the system): decided by the store
  // "skip" | "new" | "keep:<row>|skip" | "keep:<row>|new" | "" (not decided)
  const [clash, setClash] = useState<Record<string, string>>({});
  // reels already in the reel register are skipped on their own, so the full Excel can be imported again later
  const inRegister = (r: ParsedReel) => existing.has(r.reel_number.toUpperCase());
  const collisions = useMemo(() => {
    const by = new Map<string, ParsedReel[]>();
    for (const r of reels) if (!r.skip && !existing.has(r.reel_number.toUpperCase())) by.set(r.reel_number, [...(by.get(r.reel_number) ?? []), r]);
    return [...by.entries()].filter(([, rs]) => rs.length > 1).map(([num, rows]) => ({ num, rows, inSystem: false }));
  }, [reels, existing]);
  const clashOf = useMemo(() => new Map(collisions.map((c) => [c.num, c])), [collisions]);
  const openClashes = collisions.filter((c) => !clash[c.num]);
  /** the reels that will be sent, after the collision decisions; undecided collisions are held back */
  const { toImport, skipped } = useMemo(() => {
    const imp: Row[] = [], sk: ParsedReel[] = [];
    for (const r of reels) {
      if (r.skip) { sk.push(r); continue; }
      if (inRegister(r)) { sk.push({ ...r, skip: "already in the reel register" }); continue; }
      const c = clashOf.get(r.reel_number);
      if (!c) { imp.push(r); continue; }
      const d = clash[c.num] ?? "";
      if (!d) continue;
      const [keep, others] = d.startsWith("keep:") ? d.slice(5).split("|") : ["", d];
      if (keep === rid(r)) imp.push(r);
      else if (others === "new") imp.push({ ...r, assign_new_number: true });
      else sk.push({ ...r, skip: c.inSystem ? "AP number already in the system — skipped as you chose" : "AP number used twice — skipped as you chose" });
    }
    return { toImport: imp, skipped: sk };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reels, clash, clashOf, existing]);
  const alreadyIn = skipped.filter((r) => r.skip === "already in the reel register").length;
  const warned = useMemo(() => toImport.filter((r) => r.warning), [toImport]);
  const groups = useMemo(() => {
    const m = new Map<string, { n: number; kg: number }>();
    for (const r of toImport) { const g = m.get(groupKey(r)) ?? { n: 0, kg: 0 }; g.n++; g.kg += r.balance_kg ?? 0; m.set(groupKey(r), g); }
    return [...m.entries()].sort(([a], [b]) => Number(a.split("|")[1] || 999) - Number(b.split("|")[1] || 999) || a.localeCompare(b));
  }, [toImport]);
  const totalKg = toImport.reduce((s, r) => s + (r.balance_kg ?? 0), 0);
  const undecided = mills.filter((g) => !decide[g.key]);
  const groupName = (key: string) => mills.find((g) => g.key === key)?.name ?? key;
  /** where the reels of a mill name end up: an existing supplier or a (new) supplier name */
  function target(key: string): { supplier_id?: string; mill?: string; label: string } {
    const seen = new Set<string>();
    let k = key;
    for (;;) {
      const d = decide[k] ?? "new";
      if (d.startsWith("sup:")) {
        const id = d.slice(4), g = mills.find((x) => x.key === k);
        const nm = g?.supplier?.id === id ? g.supplier.name : g?.suggestions.find((x) => x.kind === "supplier" && x.target === id)?.name ?? "";
        return { supplier_id: id, label: nm };
      }
      if (d.startsWith("grp:") && !seen.has(d.slice(4))) { seen.add(k); k = d.slice(4); continue; }
      const nm = (newName[k] ?? groupName(k)).trim() || groupName(k);
      return { mill: nm, label: `${nm} (new supplier)` };
    }
  }

  function read() {
    setError(null); setResult(null);
    if (!file) { setError("Choose the Excel file first."); return; }
    const fd = new FormData(); fd.set("file", file);
    startRead(async () => {
      const r = await readReelWorkbook(fd);
      if (!r.ok) { setError(r.error); setSheets(null); setReels([]); return; }
      setSheets(r.data.sheets); setReels(r.data.reels); setShow("import"); setClash({});
      setExisting(new Set(r.data.existing.map((x) => x.toUpperCase())));
      setMills(r.data.mills);
      setDecide(Object.fromEntries(r.data.mills.map((g) => [g.key, g.supplier ? `sup:${g.supplier.id}` : g.suggestions.length ? "" : "new"])));
      setNewName(Object.fromEntries(r.data.mills.map((g) => [g.key, g.name])));
    });
  }

  function save() {
    setError(null);
    if (!toImport.length) { setError("There are no reels to import."); return; }
    if (undecided.length) { setError(`Decide the ${undecided.length} doubtful mill name(s) first.`); return; }
    if (openClashes.length) { setError(`Decide the ${openClashes.length} AP number collision(s) first.`); return; }
    const rateMap = Object.fromEntries(Object.entries(rates).filter(([, v]) => v !== "" && Number(v) >= 0).map(([k, v]) => [k, Number(v)]));
    const rows = toImport.map((r) => {
      const t = r.mill ? target(millGroupKey(r.mill.replace(/\s+/g, " ").trim())) : null;
      return { reel_number: r.reel_number, paper_kind: r.paper_kind, gsm: r.gsm, bf: r.bf, width_in: r.width_in, received_date: r.received_date,
        mill: t?.mill ?? r.mill, supplier_id: t?.supplier_id ?? null, assign_new_number: !!r.assign_new_number, purchased_kg: r.purchased_kg, balance_kg: r.balance_kg, remarks: r.remarks, sheet: r.sheet };
    });
    startSave(async () => {
      const total: Result = { imported: 0, kg: 0, materials_created: 0, suppliers_created: 0, skipped: [], renumbered: [], next_number: "" };
      // in parts, so a large register does not hit the server time limit; numbers already imported are skipped if it is run again
      for (let i = 0; i < rows.length; i += BATCH) {
        setProgress(`Importing reels ${i + 1}–${Math.min(i + BATCH, rows.length)} of ${rows.length}…`);
        const r = await importOpeningReels({ location_id: loc || null, rates: rateMap, exact_mills: true, rows: rows.slice(i, i + BATCH) });
        if (!r.ok) {
          setProgress(null);
          setError(`${r.error}${total.imported ? ` ${total.imported} reels were already imported — press Import again to continue; those reels will be skipped.` : ""}`);
          if (total.imported) setResult(total);
          return;
        }
        const d = r.data as unknown as Result;
        total.imported += Number(d.imported); total.kg += Number(d.kg); total.materials_created += Number(d.materials_created); total.suppliers_created += Number(d.suppliers_created);
        total.skipped.push(...(d.skipped ?? [])); total.renumbered.push(...(d.renumbered ?? [])); total.next_number = d.next_number;
      }
      setProgress(null); setResult(total); setSheets(null); setReels([]); setMills([]); setFile(null);
      toast.success(`${total.imported} reels imported`);
    });
  }

  if (result) return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-card p-5">
        <p className="flex items-center gap-2 text-lg font-semibold"><CheckCircle2 className="size-5 text-running" /> {result.imported.toLocaleString("en-IN")} reels imported · {qty(result.kg)} kg</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {result.materials_created ? `${result.materials_created} new paper material(s) created by GSM / BF / type. ` : ""}
          {result.suppliers_created ? `${result.suppliers_created} new supplier(s) created from mill names — check them in Suppliers. ` : ""}
          New reels will continue from <b>{result.next_number}</b> unless you type the number on the label.
        </p>
        <div className="mt-3 flex gap-2"><Button asChild><Link href="/materials/reels">Open reel register</Link></Button><Button variant="ghost" onClick={() => setResult(null)}>Import another file</Button></div>
      </div>
      {result.renumbered.length > 0 && <Panel title={`Given a new AP number — relabel these reels (${result.renumbered.length})`}>
        <table className="data-table text-sm"><thead><tr><th>Label says</th><th>New AP number</th><th>Sheet</th></tr></thead>
          <tbody>{result.renumbered.map((x, i) => <tr key={i}><td className="py-1">{x.label}</td><td className="font-medium">{x.reel}</td><td className="text-xs">{x.sheet}</td></tr>)}</tbody></table>
      </Panel>}
      {result.skipped.length > 0 && <Panel title={`Not imported (${result.skipped.length})`}>
        <table className="data-table text-sm"><thead><tr><th>Reel</th><th>Sheet</th><th>Reason</th></tr></thead>
          <tbody>{result.skipped.slice(0, 300).map((s, i) => <tr key={i}><td className="py-1">{s.reel || "—"}</td><td className="text-xs">{s.sheet}</td><td className="text-xs">{s.reason}</td></tr>)}</tbody></table>
      </Panel>}
    </div>
  );

  const list = show === "import" ? toImport : show === "skip" ? skipped : warned;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-lg border bg-card p-4 md:grid-cols-[1fr_260px_auto] md:items-end">
        <div><Label htmlFor="reel-file">Excel reel register (.xlsx)</Label>
          <Input id="reel-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setSheets(null); setReels([]); }} />
          <p className="mt-1 text-xs text-muted-foreground">Sheets named like “16 BF SK”, “18BF VK”, “25 BF VK” and the “LWC” sheet are read (SK = Semi Kraft, VK = Virgin Kraft; LWC has no BF). Total sheets are ignored.</p></div>
        <div><Label>Put reels in</Label><NativeSelect aria-label="Store location" value={loc} onChange={(e) => setLoc(e.target.value)}>{locations.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</NativeSelect></div>
        <Button onClick={read} disabled={reading || !file}>{reading ? <Loader2 className="animate-spin" /> : <Upload />} Read file</Button>
      </div>
      {error && <p className="rounded-md border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}

      {sheets && <>
        <Panel title="What was found" description={`${toImport.length.toLocaleString("en-IN")} reels with balance (${qty(totalKg)} kg) will be added. ${skipped.length} rows are skipped${alreadyIn ? ` (${alreadyIn.toLocaleString("en-IN")} of them already in the reel register)` : ""}.${nextReel ? ` The AP series currently continues from ${nextReel}.` : ""}`}>
          <div className="mb-3 flex flex-wrap gap-1.5 text-xs">{sheets.map((s) => (
            <span key={s.name} className={`rounded border px-2 py-1 ${s.used ? "" : "text-muted-foreground line-through"}`} title={s.reason}><FileSpreadsheet className="mr-1 inline size-3" />{s.name}{s.used ? ` · ${s.rows} rows` : ""}</span>))}</div>
          <div className="overflow-x-auto"><table className="data-table text-sm">
            <thead><tr><th>Group</th><th className="text-right">Reels</th><th className="text-right">Balance kg</th><th className="w-44">Rate ₹/kg (optional)</th></tr></thead>
            <tbody>{groups.map(([k, g]) => (
              <tr key={k}><td className="py-1.5 font-medium">{groupLabel(k)}</td><td className="text-right tabular-nums">{g.n}</td><td className="text-right tabular-nums">{qty(g.kg)}</td>
                <td className="py-1"><Input type="number" min={0} step="0.01" value={rates[k] ?? ""} onChange={(e) => setRates({ ...rates, [k]: e.target.value })} aria-label={`Rate ${groupLabel(k)}`} placeholder="0" /></td></tr>))}
              <tr className="font-medium"><td className="py-1.5">Total</td><td className="text-right tabular-nums">{toImport.length}</td><td className="text-right tabular-nums">{qty(totalKg)}</td><td className="text-xs text-muted-foreground">used for stock value</td></tr></tbody></table></div>
        </Panel>

        {collisions.length > 0 && <Panel title={`AP number collisions (${collisions.length})`}
          description={openClashes.length ? `${openClashes.length} AP number(s) need your decision before importing. These reels are not counted above until decided.` : "All collisions decided."}>
          <div className="space-y-3">{collisions.map((c) => {
            const d = clash[c.num] ?? "";
            return (
              <div key={c.num} className={`rounded-md border p-3 ${d ? "" : "border-pending/40 bg-pending-bg/60"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{c.num}</span>
                  <span className="text-xs text-muted-foreground">{c.inSystem ? "already in the system" : ""}{c.inSystem && c.rows.length > 1 ? " · " : ""}{c.rows.length > 1 ? `written on ${c.rows.length} rows in the file` : ""}</span>
                  <span className="flex-1" />
                  <NativeSelect className="w-[420px] max-w-full" aria-label={`Decision ${c.num}`} value={d} onChange={(e) => setClash({ ...clash, [c.num]: e.target.value })}>
                    {!d && <option value="">Choose what to do…</option>}
                    {!c.inSystem && c.rows.map((r) => <option key={`k${rid(r)}`} value={`keep:${rid(r)}|skip`}>Keep {r.sheet} row {r.row}; skip the other{c.rows.length > 2 ? "s" : ""}</option>)}
                    {!c.inSystem && c.rows.map((r) => <option key={`n${rid(r)}`} value={`keep:${rid(r)}|new`}>Keep {r.sheet} row {r.row}; give the other{c.rows.length > 2 ? "s" : ""} a new AP number</option>)}
                    <option value="skip">{c.inSystem ? "Skip — it is the same reel already in the system" : "Skip all of these rows"}</option>
                    <option value="new">{c.inSystem ? "Different reel — import with a new AP number (relabel it)" : "Give every row a new AP number"}</option>
                  </NativeSelect>
                </div>
                <table className="data-table mt-2 text-xs"><tbody>{c.rows.map((r) => (
                  <tr key={rid(r)}><td className="py-1 whitespace-nowrap">{r.sheet} · row {r.row}</td><td>{shortDate(r.received_date)}</td><td>{r.mill ?? ""}</td>
                    <td className="whitespace-nowrap">{[r.paper_kind, r.gsm && `${r.gsm} GSM`, r.bf && `${r.bf} BF`, r.width_in && `${r.width_in}"`].filter(Boolean).join(" · ")}</td>
                    <td className="text-right tabular-nums">{r.balance_kg !== null ? `${qty(r.balance_kg)} kg` : ""}</td><td className="whitespace-pre-wrap">{r.remarks ?? ""}</td></tr>))}</tbody></table>
              </div>);
          })}</div>
        </Panel>}

        {mills.length > 0 && <Panel title={`Mill names (${mills.length})`}
          description={undecided.length ? `${undecided.length} name(s) may be the same mill as another — choose for each before importing.` : "Names written differently for the same mill are joined. Check the list, then import."}>
          <div className="overflow-x-auto"><table className="data-table min-w-[860px] text-sm">
            <thead><tr><th>As written in Excel</th><th className="text-right">Reels</th><th className="w-[420px]">Save under</th></tr></thead>
            <tbody>{mills.map((g) => {
              const d = decide[g.key] ?? "";
              return (
                <tr key={g.key} className={d ? "" : "bg-pending-bg/60"}>
                  <td className="py-2">
                    <div className="font-medium">{g.name}</div>
                    {g.variants.length > 1 && <div className="text-xs text-muted-foreground">also written: {g.variants.slice(1).map((v) => `${v.name} (${v.count})`).join(", ")}</div>}
                    {!d && g.suggestions.map((x) => <div key={x.kind + x.target} className="text-xs text-pending">Maybe the same as {x.kind === "supplier" ? "supplier" : ""} “{x.name}” — {x.reason}</div>)}
                  </td>
                  <td className="text-right tabular-nums">{g.reels}</td>
                  <td className="py-1.5">
                    <NativeSelect aria-label={`Mill ${g.name}`} value={d} onChange={(e) => setDecide({ ...decide, [g.key]: e.target.value })}>
                      {!d && <option value="">Choose — same mill or not?</option>}
                      {g.supplier && <option value={`sup:${g.supplier.id}`}>Existing supplier: {g.supplier.name}</option>}
                      {g.suggestions.map((x) => <option key={x.kind + x.target} value={x.kind === "supplier" ? `sup:${x.target}` : `grp:${x.target}`}>
                        Same mill as {x.kind === "supplier" ? `supplier ${x.name}` : `“${x.name}” in this file`}</option>)}
                      <option value="new">{g.suggestions.length || g.supplier ? "Different mill — " : ""}new supplier “{(newName[g.key] ?? g.name).trim() || g.name}”</option>
                    </NativeSelect>
                    {d === "new" && <Input className="mt-1 h-8 text-xs" aria-label={`Supplier name for ${g.name}`} value={newName[g.key] ?? g.name} onChange={(e) => setNewName({ ...newName, [g.key]: e.target.value })} />}
                    {d.startsWith("grp:") && <p className="mt-1 text-xs text-muted-foreground">→ {target(g.key).label}</p>}
                  </td>
                </tr>);
            })}</tbody></table></div>
        </Panel>}

        <div className="flex flex-wrap items-center gap-2">
          {([["import", `To import (${toImport.length})`], ["warn", `Check (${warned.length})`], ["skip", `Skipped (${skipped.length})`]] as const).map(([k, l]) => (
            <Button key={k} size="sm" variant={show === k ? "default" : "outline"} onClick={() => setShow(k)}>{l}</Button>))}
          <span className="flex-1" />
          {(undecided.length > 0 || openClashes.length > 0) && <span className="text-sm text-pending">Decide {[openClashes.length && `${openClashes.length} AP number collision(s)`, undecided.length && `${undecided.length} mill name(s)`].filter(Boolean).join(" and ")} above</span>}
          <Button onClick={save} disabled={saving || !toImport.length || undecided.length > 0 || openClashes.length > 0}>{saving && <Loader2 className="animate-spin" />}Import {toImport.length.toLocaleString("en-IN")} reels</Button>
        </div>
        {progress && <p className="text-sm text-muted-foreground">{progress}</p>}
        <div className="overflow-x-auto rounded-lg border bg-card"><table className="data-table min-w-[1100px] text-sm">
          <thead><tr><th className="px-3">AP no.</th><th>Sheet / row</th><th>Date</th><th>Mill</th><th>Type</th><th className="text-right">GSM</th><th className="text-right">BF</th><th className="text-right">Size</th>
            <th className="text-right">Purchase kg</th><th className="text-right">Issued kg</th><th className="text-right">Balance kg</th><th>Remarks</th><th>{show === "skip" ? "Why skipped" : "Note"}</th></tr></thead>
          <tbody>{list.slice(0, 500).map((r) => (
            <tr key={`${r.sheet}-${r.row}`} className="border-b last:border-0">
              <td className="whitespace-nowrap px-3 py-1.5 font-medium">{r.reel_number || "—"}{(r as Row).assign_new_number && <div className="text-xs font-normal text-pending">→ new AP number</div>}</td><td className="text-xs text-muted-foreground">{r.sheet} · {r.row}</td><td className="text-xs">{shortDate(r.received_date)}</td>
              <td className="text-xs">{r.mill ?? ""}</td><td className="text-xs">{r.paper_kind ?? ""}</td><td className="text-right tabular-nums">{r.gsm ?? "—"}</td><td className="text-right tabular-nums">{r.bf ?? "—"}</td>
              <td className="whitespace-nowrap text-right tabular-nums text-xs">{r.width_in ? fmtWidth(inchesToMm(r.width_in)) : "—"}</td>
              <td className="text-right tabular-nums">{r.purchased_kg !== null ? qty(r.purchased_kg) : ""}</td><td className="text-right tabular-nums">{r.issued_kg !== null ? qty(r.issued_kg) : ""}</td>
              <td className="text-right font-medium tabular-nums">{r.balance_kg !== null ? qty(r.balance_kg) : ""}</td>
              <td className="max-w-[200px] whitespace-pre-wrap text-xs">{r.remarks ?? ""}</td>
              <td className={`text-xs ${r.skip ? "text-muted-foreground" : "text-pending"}`}>{r.skip ?? r.warning ?? ""}</td></tr>))}
            {!list.length && <tr><td colSpan={13} className="py-8 text-center text-muted-foreground">Nothing here.</td></tr>}</tbody></table>
          {list.length > 500 && <p className="px-3 py-2 text-xs text-muted-foreground">Showing the first 500 of {list.length.toLocaleString("en-IN")}.</p>}</div>
      </>}
    </div>
  );
}
