"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, ExternalLink, FileText, Loader2, Play, Printer, Save, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchSelect } from "@/components/ui/search-select";
import { customerOption, productOption } from "@/lib/pick-options";
import { ReasonDialog } from "@/components/planning/reason-dialog";
import { PlanSheetItem, PlanTotals, toSheetItem } from "@/components/corrugation/plan-sheet";
import type { CalcSettings, Layer, SheetValues } from "@/lib/corrugation/types";
import { fromIstInput } from "@/lib/planning/time";
import type { ItemType } from "@/lib/corrugation/payload";
import type { MachineOption, OperatorOption } from "@/lib/planning/types";
import { formatDateTime, formatNumber } from "@/lib/utils";
import { applyCorrugationPlan, cancelCorrugationPlan, saveCorrugationPlan } from "../actions";

export interface DbSize {
  id: string; item_id: string; line_no: number; size_text: string; length: number | null; width: number | null; height: number | null;
  scorer_1: number | null; scorer_2: number | null; scorer_3: number | null; deckle: number | null; cut_length: number | null;
  quantity: number | null; actual_quantity: number | null; cuts: number | null; ups: number | null; description: string | null;
  link_mode: "create_job" | "link_job" | "none"; product_id: string | null; item_type: ItemType; production_job_id: string | null; order_item_id: string | null;
}
export interface DbItem {
  id: string; serial_no: number; item_name: string; ply: number | null; reel_inch: number | null; layers: Layer[]; sheet_values: Partial<SheetValues>;
  customer_id: string | null; new_customer_name: string | null; customer_po_number: string | null; sizes: DbSize[];
}
interface Plan { id: string; plan_number: string; plan_date: string; status: "draft" | "applied" | "cancelled"; source_file_name: string | null; source_type: string; apply_summary: Record<string, number> | null; applied_at: string | null; remarks: string | null }
interface Cust { id: string; customer_code: string; customer_name: string }
interface Prod { id: string; product_code: string; product_name: string; customer_id: string | null; length: number | null; width: number | null; height: number | null; ply: number; product_type: ItemType }
interface Job { id: string; job_number: string; product_id: string; customer_id: string; planned_quantity: number; status: string; sales_order_id: string; order_number: string }

type ItemDec = { customer: string; newName: string; po: string };            // customer: uuid | "new"
type SizeDec = { mode: DbSize["link_mode"]; type: ItemType; product: string; job: string };  // product: uuid | "" (create / custom sheet)

const TYPE_LABEL: Record<ItemType, string> = { box: "Box", tray: "Tray", top: "Top", bottom: "Bottom", sheet: "Sheet", other: "Other" };

const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
const sameDims = (p: Prod, s: DbSize, ply: number | null) =>
  num(p.length) === num(s.length) && num(p.width) === num(s.width) && (num(p.height) ?? 0) === (num(s.height) ?? 0) && (!ply || p.ply === ply);

export function PlanReview({
  plan, items, settings, customers, products, jobs, machines, operators, sourceUrl, canManage, canApply, canSchedule,
}: {
  plan: Plan; items: DbItem[]; settings: CalcSettings; customers: Cust[]; products: Prod[]; jobs: Job[];
  machines: (MachineOption & { capacity: number | null; capacity_basis: string | null })[]; operators: OperatorOption[];
  sourceUrl: string | null; canManage: boolean; canApply: boolean; canSchedule: boolean;
}) {
  const router = useRouter();
  const draft = plan.status === "draft";
  const editable = draft && canManage;
  const [itemDec, setItemDec] = useState<Record<string, ItemDec>>(() =>
    Object.fromEntries(items.map((i) => [i.id, { customer: i.customer_id ?? "new", newName: i.new_customer_name ?? "", po: i.customer_po_number ?? "" }])));
  const [sizeDec, setSizeDec] = useState<Record<string, SizeDec>>(() =>
    Object.fromEntries(items.flatMap((i) => i.sizes.map((s) => {
      const auto = !s.product_id && i.customer_id ? products.find((p) => p.customer_id === i.customer_id && sameDims(p, s, i.ply)) : undefined;
      const keep = s.item_type === "sheet" ? (s.product_id ?? "") : (s.product_id ?? auto?.id ?? "");
      return [s.id, { mode: s.link_mode, type: s.item_type, product: keep, job: s.production_job_id ?? "" }];
    }))));
  const [saving, startSave] = useTransition();
  const [applyOpen, setApplyOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const dirty = useMemo(() => JSON.stringify([itemDec, sizeDec]), [itemDec, sizeDec]);
  const [savedState, setSavedState] = useState(dirty);

  const newNames = [...new Set(items.map((i) => itemDec[i.id]).filter((d) => d.customer === "new" && d.newName.trim()).map((d) => d.newName.trim().toUpperCase()))];
  const jobMap = new Map(jobs.map((j) => [j.id, j]));

  function payload() {
    return {
      plan_date: plan.plan_date,
      remarks: plan.remarks,
      items: items.map((i) => {
        const d = itemDec[i.id];
        return {
          serial_no: i.serial_no, item_name: i.item_name, ply: i.ply, reel_inch: i.reel_inch, layers: i.layers, sheet_values: i.sheet_values,
          customer_id: d.customer === "new" ? null : d.customer, new_customer_name: d.customer === "new" ? d.newName.trim() : null, customer_po_number: d.po.trim() || null,
          sizes: i.sizes.map((s) => {
            const z = sizeDec[s.id];
            return {
              size_text: s.size_text, length: s.length, width: s.width, height: s.height, scorer_1: s.scorer_1, scorer_2: s.scorer_2, scorer_3: s.scorer_3,
              deckle: s.deckle, cut_length: s.cut_length, quantity: s.quantity, actual_quantity: s.actual_quantity, cuts: s.cuts, ups: s.ups,
              description: s.description, link_mode: z.mode, item_type: z.type, product_id: z.mode === "create_job" && z.product ? z.product : null,
              production_job_id: z.mode === "link_job" && z.job ? z.job : null,
            };
          }),
        };
      }),
    };
  }

  function validate() {
    for (const i of items) {
      const d = itemDec[i.id];
      const needsCustomer = i.sizes.some((s) => sizeDec[s.id].mode === "create_job");
      if (needsCustomer && d.customer === "new" && d.newName.trim().length < 2) return `Line ${i.serial_no}: enter the customer name or choose an existing customer.`;
      for (const s of i.sizes) if (sizeDec[s.id].mode === "link_job" && !sizeDec[s.id].job) return `Line ${i.serial_no} (${s.size_text}): choose the job to link.`;
    }
    return null;
  }

  async function save(silent = false) {
    const err = validate();
    if (err) { toast.error(err); return false; }
    const res = await saveCorrugationPlan(plan.id, payload() as never);
    if (!res.ok) { toast.error(res.error); return false; }
    setSavedState(dirty);
    if (!silent) toast.success("Review saved");
    return true;
  }

  const sheetItems = items.map((i, idx) => {
    const base = toSheetItem(i as never, idx);
    const d = itemDec[i.id];
    const custProducts = products.filter((p) => d.customer !== "new" && p.customer_id === d.customer);
    base.extra = editable ? (
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label className="text-xs">Customer</Label>
            <SearchSelect aria-label="Customer" value={d.customer} onChange={(val) => setItemDec((x) => ({ ...x, [i.id]: { ...d, customer: val } }))} searchPlaceholder="Search customer…"
              options={[{ value: "new", label: "➕ New customer…" }, ...customers.map((c) => customerOption(c as unknown as Record<string, unknown>))]} />
          </div>
          {d.customer === "new" && (
            <div className="space-y-1">
              <Label className="text-xs">New customer name</Label>
              <Input list={`newnames-${plan.id}`} value={d.newName} onChange={(e) => setItemDec((x) => ({ ...x, [i.id]: { ...d, newName: e.target.value } }))} />
            </div>
          )}
          <div className="space-y-1">
            <Label className="text-xs">Customer PO (orders are grouped by customer + PO)</Label>
            <Input value={d.po} placeholder={`blank → “PLAN ${plan.plan_number}”`} onChange={(e) => setItemDec((x) => ({ ...x, [i.id]: { ...d, po: e.target.value } }))} />
          </div>
        </div>
        {i.sizes.map((s) => {
          const z = sizeDec[s.id];
          const set = (p: Partial<SizeDec>) => setSizeDec((x) => ({ ...x, [s.id]: { ...z, ...p } }));
          const candJobs = jobs.filter((j) => !["completed", "cancelled"].includes(j.status) && (z.product ? j.product_id === z.product : d.customer !== "new" && j.customer_id === d.customer));
          return (
            <div key={s.id} className="grid gap-2 rounded-md border bg-card p-2 sm:grid-cols-12 sm:items-end">
              <div className="text-sm font-medium tabular-nums sm:col-span-2">{s.size_text}<div className="text-xs font-normal text-muted-foreground">{formatNumber(s.actual_quantity ?? s.quantity, 0)} pcs</div></div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Type</Label>
                <NativeSelect value={z.type} onChange={(e) => set({ type: e.target.value as ItemType, product: "" })}>
                  {(Object.keys(TYPE_LABEL) as ItemType[]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
                </NativeSelect>
              </div>
              <div className="space-y-1 sm:col-span-3">
                <Label className="text-xs">Action</Label>
                <NativeSelect value={z.mode} onChange={(e) => set({ mode: e.target.value as SizeDec["mode"] })}>
                  <option value="create_job">Create order line + job</option>
                  <option value="link_job">Link to existing job</option>
                  <option value="none">Plan only (no job)</option>
                </NativeSelect>
              </div>
              {z.mode === "create_job" && (
                <div className="space-y-1 sm:col-span-5">
                  <Label className="text-xs">Product</Label>
                  <SearchSelect aria-label="Product" value={z.product} onChange={(val) => set({ product: val })} searchPlaceholder="Search name, size, ply…"
                    options={[{ value: "", label: z.type === "sheet" ? "Custom sheet — no product (size & spec kept on the order line)" : `➕ Create new ${TYPE_LABEL[z.type].toLowerCase()} product from this line` },
                      ...custProducts.filter((p) => (z.type === "sheet") === (p.product_type === "sheet")).map((p) => { const o = productOption(p as unknown as Record<string, unknown>); return { ...o, value: o.value || "-", label: `${o.label}${sameDims(p, s, i.ply) ? " ✓ same size" : ""}` }; })]} />
                </div>
              )}
              {z.mode === "link_job" && (
                <div className="space-y-1 sm:col-span-5">
                  <Label className="text-xs">Job</Label>
                  <NativeSelect value={z.job} onChange={(e) => set({ job: e.target.value })}>
                    <option value="">Select open job…</option>
                    {candJobs.map((j) => <option key={j.id} value={j.id}>{j.job_number} · {j.order_number} · {formatNumber(j.planned_quantity, 0)} · {j.status.replace(/_/g, " ")}</option>)}
                  </NativeSelect>
                  {candJobs.length === 0 && <p className="text-xs text-muted-foreground">No open jobs for this {z.product ? "product" : "customer"}.</p>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    ) : plan.status === "applied" ? (
      <div className="flex flex-wrap gap-2 text-sm">
        {i.sizes.map((s) => {
          const j = s.production_job_id ? jobMap.get(s.production_job_id) : undefined;
          return j ? (
            <Link key={s.id} href={`/planning/jobs/${j.id}`} className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 hover:border-primary">
              <span className="font-mono text-xs font-semibold">{j.job_number}</span><span className="text-xs text-muted-foreground">{s.size_text} · {j.order_number}</span><ExternalLink className="size-3" />
            </Link>
          ) : <Badge key={s.id} variant="outline">{s.size_text}: plan only</Badge>;
        })}
      </div>
    ) : undefined;
    return base;
  });

  const counts = {
    newCustomers: newNames.length,
    newProducts: items.reduce((t, i) => t + i.sizes.filter((s) => sizeDec[s.id].mode === "create_job" && !sizeDec[s.id].product && sizeDec[s.id].type !== "sheet").length, 0),
    customSheets: items.reduce((t, i) => t + i.sizes.filter((s) => sizeDec[s.id].mode === "create_job" && !sizeDec[s.id].product && sizeDec[s.id].type === "sheet").length, 0),
    jobs: items.reduce((t, i) => t + i.sizes.filter((s) => sizeDec[s.id].mode === "create_job").length, 0),
    links: items.reduce((t, i) => t + i.sizes.filter((s) => sizeDec[s.id].mode === "link_job").length, 0),
  };

  return (
    <div className="space-y-5">
      <datalist id={`newnames-${plan.id}`}>{newNames.map((n) => <option key={n} value={n} />)}</datalist>
      <Card className="no-print">
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <Badge variant={draft ? "pending" : plan.status === "applied" ? "running" : "breakdown"} dot>{plan.status.replace(/^./, (c) => c.toUpperCase())}</Badge>
          {sourceUrl ? (
            <a href={sourceUrl} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-sm text-primary hover:underline"><FileText className="size-4" /> {plan.source_file_name ?? "Original file"}</a>
          ) : <span className="text-sm text-muted-foreground">{plan.source_file_name ?? "Entered manually"}</span>}
          {plan.status === "applied" && plan.apply_summary && (
            <span className="text-sm text-muted-foreground">
              <CheckCircle2 className="mr-1 inline size-4 text-running" />
              {plan.applied_at && formatDateTime(plan.applied_at)} · {plan.apply_summary.customers} customers, {plan.apply_summary.products} products, {plan.apply_summary.custom_sheets ?? 0} custom sheets, {plan.apply_summary.orders} orders, {plan.apply_summary.jobs} jobs created · {plan.apply_summary.scheduled} booked on corrugator
            </span>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => window.print()}><Printer /> Print</Button>
            {editable && <Button variant="outline" className="text-breakdown" onClick={() => setCancelOpen(true)}><XCircle /> Cancel plan</Button>}
            {editable && (
              <Button variant="outline" onClick={() => startSave(async () => { await save(); })} disabled={saving || dirty === savedState}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />} Save review
              </Button>
            )}
            {draft && canApply && <Button onClick={() => { const e = validate(); if (e) toast.error(e); else setApplyOpen(true); }}><Play /> Apply plan</Button>}
          </div>
          {draft && canManage && !canApply && <p className="w-full text-xs text-muted-foreground">A manager applies the plan (creating orders and jobs needs order approval). Save your review so it is ready.</p>}
        </CardContent>
      </Card>

      <div className="hidden print:block">
        <div className="mb-2 flex justify-between text-sm"><b>APIPL — Corrugation Plan {plan.plan_number}</b><span>Doc No. API-PRD-F-01 · {plan.plan_date}</span></div>
      </div>
      <PlanTotals items={sheetItems} settings={settings} />
      <div className="space-y-4">
        {sheetItems.map((it) => <PlanSheetItem key={it.key} item={it} settings={settings} />)}
      </div>

      {applyOpen && (
        <ApplyDialog
          plan={plan} counts={counts} machines={machines} operators={operators} canSchedule={canSchedule}
          onClose={() => setApplyOpen(false)}
          onApply={async (schedule) => {
            if (dirty !== savedState && !(await save(true))) return false;
            const res = await applyCorrugationPlan(plan.id, schedule);
            if (!res.ok) { toast.error(res.error, { duration: 10000 }); return false; }
            const s = res.data!;
            toast.success(`Plan applied: ${s.jobs} jobs created${s.scheduled ? `, ${s.scheduled} booked on the corrugator` : ""}`);
            router.refresh();
            return true;
          }}
        />
      )}
      <ReasonDialog open={cancelOpen} onOpenChange={setCancelOpen} reason="required" destructive title="Cancel this plan?"
        description="Nothing has been created from it yet. The plan stays in the list as cancelled." confirmLabel="Cancel plan" successMessage="Plan cancelled"
        onConfirm={(r) => cancelCorrugationPlan(plan.id, r)} />
    </div>
  );
}

function ApplyDialog({
  plan, counts, machines, operators, canSchedule, onClose, onApply,
}: {
  plan: Plan; counts: { newCustomers: number; newProducts: number; customSheets: number; jobs: number; links: number };
  machines: (MachineOption & { capacity: number | null; capacity_basis: string | null })[]; operators: OperatorOption[]; canSchedule: boolean;
  onClose: () => void; onApply: (schedule: Record<string, unknown> | null) => Promise<boolean>;
}) {
  const corr = machines.find((m) => /^CORR/i.test(m.machine_code)) ?? machines[0];
  const [schedule, setSchedule] = useState(canSchedule && !!corr);
  const [machineId, setMachineId] = useState(corr?.id ?? "");
  const [operatorId, setOperatorId] = useState(corr?.default_operator_id ?? "");
  const [start, setStart] = useState(`${plan.plan_date}T08:00`);
  const [rate, setRate] = useState(String(corr?.capacity && corr.capacity_basis === "per_hour" ? corr.capacity : 1800));
  const [changeover, setChangeover] = useState("10");
  const [pending, startT] = useTransition();

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Apply {plan.plan_number}?</DialogTitle>
          <DialogDescription>Everything below happens in one step — if anything fails, nothing is created.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <ul className="space-y-1 rounded-md bg-muted/60 p-3 text-sm">
            {counts.newCustomers > 0 && <li>• Create <b>{counts.newCustomers}</b> new customer(s)</li>}
            {counts.newProducts > 0 && <li>• Create <b>{counts.newProducts}</b> new product(s) (boxes / trays / tops / bottoms) with GSM/BF/board spec</li>}
            {counts.customSheets > 0 && <li>• Add <b>{counts.customSheets}</b> custom sheet line(s) — no products created, size and spec stay on the order</li>}
            <li>• Create / extend confirmed customer orders (grouped by customer + PO)</li>
            <li>• Create <b>{counts.jobs}</b> production job(s), each with a Corrugation step</li>
            {counts.links > 0 && <li>• Link <b>{counts.links}</b> line(s) to existing jobs</li>}
          </ul>
          {canSchedule ? (
            <div className="space-y-3 rounded-md border p-3">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Checkbox checked={schedule} onCheckedChange={(v) => setSchedule(v === true)} /> Book the lines on the corrugator, in plan order
              </label>
              {schedule && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1"><Label className="text-xs">Machine</Label>
                    <NativeSelect value={machineId} onChange={(e) => setMachineId(e.target.value)}>
                      {machines.map((m) => <option key={m.id} value={m.id}>{m.machine_name}</option>)}
                    </NativeSelect></div>
                  <div className="space-y-1"><Label className="text-xs">Operator</Label>
                    <NativeSelect value={operatorId} onChange={(e) => setOperatorId(e.target.value)}>
                      <option value="">— Not assigned —</option>
                      {operators.map((o) => <option key={o.id} value={o.id}>{o.employee_name}</option>)}
                    </NativeSelect></div>
                  <div className="space-y-1"><Label className="text-xs">Start (IST)</Label><Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></div>
                  <div className="space-y-1"><Label className="text-xs">Run rate (cuts / hour)</Label><Input type="number" min="1" value={rate} onChange={(e) => setRate(e.target.value)} /></div>
                  <div className="space-y-1"><Label className="text-xs">Changeover between lines (min)</Label><Input type="number" min="0" value={changeover} onChange={(e) => setChangeover(e.target.value)} /></div>
                </div>
              )}
            </div>
          ) : <p className="text-xs text-muted-foreground">You can book the corrugator afterwards from Machine Planning.</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Back</Button>
          <Button disabled={pending} onClick={() => startT(async () => {
            const ok = await onApply(schedule ? { machine_id: machineId, operator_id: operatorId || null, start_at: fromIstInput(start), cuts_per_hour: Number(rate), changeover_minutes: Number(changeover) } : null);
            if (ok) onClose();
          })}>
            {pending ? <Loader2 className="animate-spin" /> : <Play />} Apply plan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
