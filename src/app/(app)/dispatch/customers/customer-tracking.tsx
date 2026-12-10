"use client";
import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchInput } from "@/components/data-table/toolbar";
import type { OrderItemDispatchRow } from "@/lib/fg/types";
import { qty } from "@/lib/production/meta";
import { cn } from "@/lib/utils";

const keys = ["ordered_quantity", "production_completed", "fg_available", "reserved", "loaded", "dispatched", "pending_dispatch", "overdue_quantity"] as const;
const heads = ["Ordered", "Produced", "FG available", "Reserved", "Loaded", "Dispatched", "Pending", "Overdue"];
type Tot = Record<(typeof keys)[number], number>;
const sum = (rows: OrderItemDispatchRow[]) => Object.fromEntries(keys.map((k) => [k, rows.reduce((t, r) => t + Number(r[k] ?? 0), 0)])) as Tot;

function Nums({ t, strong }: { t: Tot; strong?: boolean }) {
  return <>{keys.map((k) => <TableCell key={k} className={cn("text-right tabular-nums", strong && "font-semibold", k === "pending_dispatch" && "font-semibold", k === "overdue_quantity" && t[k] > 0 && "text-breakdown", k === "fg_available" && "text-running")}>{qty(t[k])}</TableCell>)}</>;
}

export function CustomerTracking({ rows }: { rows: OrderItemDispatchRow[] }) {
  const [q, setQ] = useState("");
  const [openC, setOpenC] = useState<Set<string>>(new Set());
  const [openO, setOpenO] = useState<Set<string>>(new Set());
  const [onlyPending, setOnlyPending] = useState(true);
  const s = q.trim().toLowerCase();
  const filtered = rows.filter((r) => (!onlyPending || Number(r.pending_dispatch) > 0) && (!s || [r.customer_name, r.order_number, r.customer_po_number, r.product_name, r.product_code].some((v) => v?.toLowerCase().includes(s))));
  const customers = useMemo(() => {
    const m = new Map<string, OrderItemDispatchRow[]>();
    for (const r of filtered) m.set(r.customer_name, [...(m.get(r.customer_name) ?? []), r]);
    return [...m.entries()];
  }, [filtered]);
  const toggle = (set: Set<string>, k: string, fn: (s: Set<string>) => void) => { const n = new Set(set); if (n.has(k)) n.delete(k); else n.add(k); fn(n); };
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchInput value={q} onChange={setQ} placeholder="Customer, order, PO, product…" />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} /> Only orders with quantity pending</label>
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader><TableRow className="hover:bg-transparent"><TableHead className="w-8" /><TableHead>Customer / order / item</TableHead>{heads.map((h) => <TableHead key={h} className="text-right">{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>
            {customers.length === 0 && <TableRow><TableCell colSpan={10} className="py-10 text-center text-muted-foreground">Nothing pending.</TableCell></TableRow>}
            {customers.map(([c, items]) => {
              const orders = [...new Map(items.map((i) => [i.sales_order_id, i])).values()];
              return (
                <Fragment key={c}>
                  <TableRow className="cursor-pointer bg-muted/40" onClick={() => toggle(openC, c, setOpenC)}>
                    <TableCell>{openC.has(c) ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</TableCell>
                    <TableCell className="font-semibold">{c} <span className="text-xs font-normal text-muted-foreground">· {orders.length} order{orders.length === 1 ? "" : "s"}</span></TableCell>
                    <Nums t={sum(items)} strong />
                  </TableRow>
                  {openC.has(c) && orders.map((o) => {
                    const its = items.filter((i) => i.sales_order_id === o.sales_order_id);
                    return (
                      <Fragment key={o.sales_order_id}>
                        <TableRow className="cursor-pointer" onClick={() => toggle(openO, o.sales_order_id, setOpenO)}>
                          <TableCell />
                          <TableCell className="pl-6"><span className="inline-flex items-center gap-1">{openO.has(o.sales_order_id) ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                            <span className="font-mono font-medium">{o.order_number}</span></span>
                            <span className="ml-2 text-xs text-muted-foreground">{o.customer_po_number ? `PO ${o.customer_po_number} · ` : ""}due {o.delivery_date ?? "—"}</span>
                            <Link href={`/dispatch/orders/new?order=${o.sales_order_id}`} onClick={(e) => e.stopPropagation()} className="ml-2 inline-flex items-center text-xs text-primary hover:underline"><Plus className="size-3" />dispatch</Link></TableCell>
                          <Nums t={sum(its)} />
                        </TableRow>
                        {openO.has(o.sales_order_id) && its.map((i) => (
                          <TableRow key={i.order_item_id} className="text-xs">
                            <TableCell />
                            <TableCell className="pl-12">{i.line_no}. {i.product_name}{" "}
                              <Badge variant={i.dispatch_state === "dispatched" ? "running" : i.dispatch_state === "partially_dispatched" ? "maintenance" : "outline"}>{i.dispatch_state.replace("_", " ")}</Badge></TableCell>
                            <Nums t={sum([i])} />
                          </TableRow>
                        ))}
                      </Fragment>
                    );
                  })}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
