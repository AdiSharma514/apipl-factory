"use client";
import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, MoreHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { FormDialog, type FormField } from "@/components/fg/form-dialog";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { adjustStock, holdStock, releaseHold, transferStock } from "../../dispatch/actions";
import { stockStatusMeta } from "@/lib/fg/meta";
import type { FgLotRow, FgStockRow, FgStockStatus } from "@/lib/fg/types";
import { dims, qty } from "@/lib/production/meta";
import { newRequestId } from "@/lib/production/request";
import { fmtIst } from "@/lib/planning/time";

type Act = { kind: "hold" | "release" | "transfer" | "adjust"; row: FgStockRow } | null;

export function StockView({ lots, stock, locations, initial, perms }: {
  lots: FgLotRow[]; stock: FgStockRow[]; locations: { id: string; location_code: string; location_name: string }[];
  initial: { status: string; customer: string; q: string }; perms: { manage: boolean; approve: boolean };
}) {
  const live = useRealtimeRefresh(["fg_transactions", "fg_receipts"]);
  const [q, setQ] = useState(initial.q);
  const [customer, setCustomer] = useState(initial.customer);
  const [status, setStatus] = useState(initial.status);
  const [location, setLocation] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [showEmpty, setShowEmpty] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [act, setAct] = useState<Act>(null);

  const byLot = useMemo(() => {
    const m = new Map<string, FgStockRow[]>();
    for (const s of stock) m.set(s.fg_receipt_id, [...(m.get(s.fg_receipt_id) ?? []), s]);
    return m;
  }, [stock]);
  const s = q.trim().toLowerCase();
  const shown = lots.filter((l) => (showEmpty || Number(l.on_hand) !== 0)
    && (!customer || l.customer_name === customer)
    && (!status || Number((l as unknown as Record<string, number>)[status] ?? 0) > 0)
    && (!location || (byLot.get(l.fg_receipt_id) ?? []).some((x) => x.location_code === location))
    && (!from || l.received_at.slice(0, 10) >= from) && (!to || l.received_at.slice(0, 10) <= to)
    && (!s || [l.receipt_number, l.job_number, l.order_number, l.product_code, l.product_name, l.customer_name].some((v) => v?.toLowerCase().includes(s))));
  const sum = (k: keyof FgLotRow) => shown.reduce((t, l) => t + Number(l[k] ?? 0), 0);
  const opts = (f: (r: FgLotRow) => string) => [...new Set(lots.map(f))].sort().map((v) => ({ value: v, label: v }));
  const locOpts = locations.map((l) => ({ value: l.id, label: `${l.location_code} — ${l.location_name}` }));

  const dialog = (() => {
    if (!act) return null;
    const r = act.row;
    const base = { open: true, onOpenChange: (o: boolean) => !o && setAct(null) };
    const desc = <span>{r.receipt_number} · {r.job_number} · {r.product_name} · at <b>{r.location_code}</b>: {qty(r.quantity)} {stockStatusMeta[r.stock_status].label.toLowerCase()}</span>;
    const qtyField: FormField = { name: "qty", label: "Quantity", type: "number", required: true, min: 0.001, max: Number(r.quantity), defaultValue: String(r.quantity) };
    if (act.kind === "hold") return <FormDialog {...base} title="Put on quality hold" description={desc} confirmLabel="Hold" successMessage="Stock put on hold"
      fields={[qtyField, { name: "reason", label: "Reason", type: "textarea", required: true }]}
      onSubmit={(v) => holdStock(r.fg_receipt_id, r.storage_location_id, Number(v.qty), v.reason, newRequestId())} />;
    if (act.kind === "release") return <FormDialog {...base} title="Release quality hold" description={desc} confirmLabel="Release" successMessage="Hold released"
      fields={[qtyField, { name: "to", label: "Release to", type: "select", required: true, defaultValue: "available", options: [{ value: "available", label: "Available (good)" }, { value: "damaged", label: "Damaged (not usable)" }] },
        { name: "reason", label: "Inspection result", type: "textarea", required: true }]}
      onSubmit={(v) => releaseHold(r.fg_receipt_id, r.storage_location_id, Number(v.qty), v.to as "available" | "damaged", v.reason, newRequestId())} />;
    if (act.kind === "transfer") return <FormDialog {...base} title="Move to another location" description={desc} confirmLabel="Move" successMessage="Stock moved"
      fields={[qtyField, { name: "to", label: "To location", type: "select", required: true, options: locOpts.filter((o) => o.value !== r.storage_location_id) }, { name: "remarks", label: "Remarks", type: "textarea" }]}
      onSubmit={(v) => transferStock({ fg_receipt_id: r.fg_receipt_id, from_location_id: r.storage_location_id, to_location_id: v.to, quantity: Number(v.qty),
        stock_status: r.stock_status, dispatch_item_id: r.dispatch_item_id, remarks: v.remarks, client_request_id: newRequestId() })} />;
    return <FormDialog {...base} title="Stock adjustment (count correction)" description={desc} confirmLabel="Record adjustment" successMessage="Adjustment recorded"
      fields={[{ name: "delta", label: "Change (+ add / − remove)", type: "number", required: true, help: "Recorded as a new ledger line; nothing is overwritten." },
        { name: "reason", label: "Reason", type: "textarea", required: true }]}
      onSubmit={(v) => adjustStock(r.fg_receipt_id, r.storage_location_id, r.stock_status, Number(v.delta), v.reason, newRequestId())} />;
  })();

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchInput value={q} onChange={setQ} placeholder="Lot, job, order, product…" />
          <FilterSelect label="Customer" value={customer} onChange={setCustomer} options={opts((r) => r.customer_name)} />
          <FilterSelect label="Status" value={status} onChange={setStatus} options={Object.entries(stockStatusMeta).filter(([k]) => k !== "dispatched").map(([value, m]) => ({ value, label: m.label }))} />
          <FilterSelect label="Location" value={location} onChange={setLocation} options={locations.map((l) => ({ value: l.location_code, label: l.location_code }))} />
          <div className="flex items-center gap-1"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" aria-label="Received from" /><span className="text-muted-foreground">–</span>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" aria-label="Received to" /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} /> Include fully dispatched lots</label>
        </div>
        <LiveIndicator live={live} />
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        <span>{shown.length} lots</span>
        <span>On hand <b className="tabular-nums">{qty(sum("on_hand"))}</b></span>
        <span>Available <b className="tabular-nums text-running">{qty(sum("available"))}</b></span>
        <span>Reserved <b className="tabular-nums text-maintenance">{qty(sum("reserved"))}</b></span>
        <span>Loading <b className="tabular-nums text-changeover">{qty(sum("loading"))}</b></span>
        <span>Hold <b className="tabular-nums text-pending">{qty(sum("quality_hold"))}</b></span>
        <span>Dispatched <b className="tabular-nums">{qty(sum("dispatched"))}</b></span>
      </div>

      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-8" /><TableHead>Lot</TableHead><TableHead>Customer · order · job</TableHead><TableHead>Product</TableHead>
              <TableHead className="text-right">Available</TableHead><TableHead className="text-right">Reserved</TableHead><TableHead className="text-right">Loading</TableHead>
              <TableHead className="text-right">Hold / other</TableHead><TableHead className="text-right">Dispatched</TableHead><TableHead className="text-right">Age</TableHead><TableHead>Location</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && <TableRow><TableCell colSpan={11} className="py-10 text-center text-muted-foreground">No finished goods match.</TableCell></TableRow>}
            {shown.map((l) => {
              const isOpen = open.has(l.fg_receipt_id);
              const other = Number(l.quality_hold) + Number(l.damaged) + Number(l.returned_pending);
              return (
                <Fragment key={l.fg_receipt_id}>
                  <TableRow className="cursor-pointer" onClick={() => { const n = new Set(open); if (isOpen) n.delete(l.fg_receipt_id); else n.add(l.fg_receipt_id); setOpen(n); }}>
                    <TableCell>{isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</TableCell>
                    <TableCell><div className="font-mono text-xs font-medium">{l.receipt_number}</div><div className="text-[11px] text-muted-foreground">{fmtIst(l.received_at)}</div></TableCell>
                    <TableCell><div className="font-medium">{l.customer_name}</div><div className="font-mono text-xs text-muted-foreground">{l.order_number} · {l.job_number}</div></TableCell>
                    <TableCell><div>{l.product_name}</div><div className="text-xs text-muted-foreground">{[l.product_code, l.ply ? `${l.ply} ply` : null, dims(l)].filter(Boolean).join(" · ")}</div></TableCell>
                    <TableCell className="text-right font-semibold tabular-nums text-running">{qty(l.available)}</TableCell>
                    <TableCell className="text-right tabular-nums">{qty(l.reserved)}</TableCell>
                    <TableCell className="text-right tabular-nums">{qty(l.loading)}</TableCell>
                    <TableCell className="text-right tabular-nums">{other ? <span className="text-pending">{qty(other)}</span> : "0"}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{qty(l.dispatched)}</TableCell>
                    <TableCell className="text-right"><Badge variant={Number(l.age_days) >= 30 ? "breakdown" : Number(l.age_days) >= 15 ? "pending" : "outline"}>{Number(l.age_days).toFixed(0)} d</Badge></TableCell>
                    <TableCell className="text-xs">{l.locations ?? "—"}</TableCell>
                  </TableRow>
                  {isOpen && (
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableCell />
                      <TableCell colSpan={10}>
                        <div className="space-y-1.5 py-1">
                          {(byLot.get(l.fg_receipt_id) ?? []).map((r, i) => (
                            <div key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-sm">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs">{r.location_code}</span>
                                <Badge variant={stockStatusMeta[r.stock_status].variant}>{stockStatusMeta[r.stock_status].label}</Badge>
                                <b className="tabular-nums">{qty(r.quantity)}</b>
                                {r.dispatch_number && <Link href={`/dispatch/orders/${r.dispatch_order_id}`} className="font-mono text-xs text-primary hover:underline" onClick={(e) => e.stopPropagation()}>{r.dispatch_number}</Link>}
                              </div>
                              {(perms.manage || perms.approve) && !["loading"].includes(r.stock_status) && (
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild><Button size="sm" variant="ghost" onClick={(e) => e.stopPropagation()}><MoreHorizontal /> Actions</Button></DropdownMenuTrigger>
                                  <DropdownMenuContent align="end">
                                    {perms.manage && <DropdownMenuItem onSelect={() => setAct({ kind: "transfer", row: r })}>Move to another location</DropdownMenuItem>}
                                    {perms.manage && r.stock_status === "available" && <DropdownMenuItem onSelect={() => setAct({ kind: "hold", row: r })}>Put on quality hold</DropdownMenuItem>}
                                    {perms.approve && r.stock_status === "quality_hold" && <DropdownMenuItem onSelect={() => setAct({ kind: "release", row: r })}>Release hold</DropdownMenuItem>}
                                    {perms.approve && (["available", "quality_hold", "damaged"] as FgStockStatus[]).includes(r.stock_status) && <DropdownMenuItem onSelect={() => setAct({ kind: "adjust", row: r })}>Stock adjustment</DropdownMenuItem>}
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              )}
                            </div>
                          ))}
                          {(byLot.get(l.fg_receipt_id) ?? []).length === 0 && <p className="text-sm text-muted-foreground">Fully dispatched.</p>}
                          <Link href={`/fg/ledger?lot=${l.receipt_number}`} className="text-xs font-medium text-primary hover:underline">Movement history of this lot →</Link>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {dialog}
    </div>
  );
}
