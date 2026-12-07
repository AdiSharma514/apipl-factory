"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Copy, Loader2, Plus, Save, SplitSquareHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { priorityMeta } from "@/lib/planning/meta";
import { fromIstInput } from "@/lib/planning/time";
import type { JobPriority, OrderItemRow } from "@/lib/planning/types";
import { formatDate, formatNumber } from "@/lib/utils";
import { createProductionJobs } from "../../actions";

interface Split { key: string; qty: string; priority: JobPriority; start: string; end: string; delivery: string; remarks: string }

export function CreateJobsForm({
  item,
  sourceJob,
  previousJobs,
  canApprove,
}: {
  item: OrderItemRow;
  sourceJob: { id: string; job_number: string; route_summary: string | null } | null;
  previousJobs: { id: string; job_number: string; customer_name: string; route_summary: string | null }[];
  canApprove: boolean;
}) {
  const router = useRouter();
  const remaining = Number(item.remaining_quantity);
  const newSplit = (qty = ""): Split => ({ key: crypto.randomUUID(), qty, priority: "normal", start: "", end: "", delivery: item.delivery_date ?? "", remarks: "" });
  const [splits, setSplits] = useState<Split[]>([newSplit(remaining > 0 ? String(remaining) : "")]);
  const [source, setSource] = useState(sourceJob?.id ?? "");
  const [exceptionReason, setExceptionReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const total = splits.reduce((t, s) => t + (Number(s.qty) || 0), 0);
  const exceeds = total > remaining;

  const set = (key: string, patch: Partial<Split>) => setSplits((x) => x.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  function splitEvenly(n: number) {
    if (remaining <= 0) return;
    const base = Math.floor(remaining / n);
    const rest = remaining - base * n;
    setSplits(Array.from({ length: n }, (_, i) => ({ ...newSplit(String(base + (i === 0 ? rest : 0))), priority: splits[0]?.priority ?? "normal" })));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (splits.some((s) => !(Number(s.qty) > 0))) return setError("Every job needs a quantity greater than zero.");
    if (splits.some((s) => s.start && s.end && s.end < s.start)) return setError("Expected completion must be after the planned start.");
    if (exceeds && !canApprove) return setError(`Total ${formatNumber(total, 0)} exceeds the remaining ${formatNumber(remaining, 0)}. Ask a manager to approve an exception.`);
    if (exceeds && exceptionReason.trim().length < 3) return setError("Enter the reason for exceeding the ordered quantity.");
    start(async () => {
      const res = await createProductionJobs(
        item.id,
        splits.map((s) => ({
          planned_quantity: Number(s.qty), priority: s.priority, planned_start_at: fromIstInput(s.start), expected_completion_at: fromIstInput(s.end),
          delivery_date: s.delivery || null, remarks: s.remarks,
        })),
        source || null,
        exceeds ? exceptionReason : undefined,
      );
      if (!res.ok) return setError(res.error ?? "Could not create jobs.");
      const ids = res.data ?? [];
      toast.success(`${ids.length} job${ids.length === 1 ? "" : "s"} created`);
      router.push(ids.length === 1 ? `/planning/jobs/${ids[0]}/route` : `/planning/orders/${item.sales_order_id}`);
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <Card>
        <CardContent className="grid gap-4 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <div className="text-xs text-muted-foreground">Customer · PO</div>
            <div className="font-medium">{item.customer_name}</div>
            <div className="text-sm text-muted-foreground">PO {item.customer_po_number}</div>
          </div>
          <div className="sm:col-span-2">
            <div className="text-xs text-muted-foreground">Product</div>
            <div className="font-medium">{item.description ?? item.product_name}</div>
            <div className="text-xs text-muted-foreground">
              {item.product_code} · {[item.length, item.width, item.height].filter((x) => x != null).map((x) => formatNumber(x)).join(" × ")} {item.dimension_unit} · {item.ply} ply
              {item.gsm_config && ` · GSM ${item.gsm_config}`}{item.bf_config && ` · BF ${item.bf_config}`}
            </div>
          </div>
          {[
            ["Ordered", item.ordered_quantity],
            ["Already in jobs", item.job_quantity],
            ["Remaining", item.remaining_quantity],
          ].map(([l, v]) => (
            <div key={String(l)}>
              <div className="text-xs text-muted-foreground">{l}</div>
              <div className="text-xl font-semibold tabular-nums text-navy-900">{formatNumber(v as number, 0)} <span className="text-xs font-normal text-muted-foreground">{item.unit_code}</span></div>
            </div>
          ))}
          <div>
            <div className="text-xs text-muted-foreground">Delivery</div>
            <div className="text-xl font-semibold text-navy-900">{formatDate(item.delivery_date)}</div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>Jobs</CardTitle>
            <CardDescription>One row per job. Times are IST.</CardDescription>
          </div>
          <div className="flex gap-1">
            {[2, 3].map((n) => (
              <Button key={n} type="button" size="sm" variant="outline" onClick={() => splitEvenly(n)} disabled={remaining <= 0}>
                <SplitSquareHorizontal /> Split into {n}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {splits.map((s, idx) => (
            <div key={s.key} className="grid gap-3 rounded-lg border bg-muted/20 p-3 sm:grid-cols-12">
              <div className="text-xs font-semibold text-muted-foreground sm:col-span-12">Job {idx + 1}</div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Quantity<span className="text-primary">*</span></Label>
                <Input type="number" min="0" inputMode="decimal" value={s.qty} onChange={(e) => set(s.key, { qty: e.target.value })} />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Priority</Label>
                <NativeSelect value={s.priority} onChange={(e) => set(s.key, { priority: e.target.value as JobPriority })}>
                  {Object.entries(priorityMeta).map(([v, m]) => <option key={v} value={v}>{m.label}</option>)}
                </NativeSelect>
              </div>
              <div className="space-y-1 sm:col-span-3">
                <Label className="text-xs">Planned start</Label>
                <Input type="datetime-local" value={s.start} onChange={(e) => set(s.key, { start: e.target.value })} />
              </div>
              <div className="space-y-1 sm:col-span-3">
                <Label className="text-xs">Expected completion</Label>
                <Input type="datetime-local" value={s.end} onChange={(e) => set(s.key, { end: e.target.value })} />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Delivery date</Label>
                <Input type="date" value={s.delivery} onChange={(e) => set(s.key, { delivery: e.target.value })} />
              </div>
              <div className="space-y-1 sm:col-span-11">
                <Label className="text-xs">Remarks</Label>
                <Input value={s.remarks} onChange={(e) => set(s.key, { remarks: e.target.value })} />
              </div>
              <div className="flex items-end justify-end sm:col-span-1">
                <Button type="button" variant="ghost" size="icon" disabled={splits.length === 1} onClick={() => setSplits((x) => x.filter((y) => y.key !== s.key))} aria-label="Remove job">
                  <Trash2 className="text-breakdown" />
                </Button>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="outline" onClick={() => setSplits((x) => [...x, newSplit()])}><Plus /> Add job</Button>
            <div className={`text-sm ${exceeds ? "font-semibold text-breakdown" : "text-muted-foreground"}`}>
              Total {formatNumber(total, 0)} of {formatNumber(remaining, 0)} remaining
            </div>
          </div>
          {exceeds && (
            <div className="space-y-2 rounded-md border border-pending/40 bg-pending-bg/60 p-3">
              <p className="flex items-center gap-2 text-sm font-medium text-pending"><AlertTriangle className="size-4" /> Exceeds the confirmed order quantity by {formatNumber(total - remaining, 0)}</p>
              {canApprove ? (
                <Textarea rows={2} value={exceptionReason} onChange={(e) => setExceptionReason(e.target.value)} placeholder="Reason for approving the exception (recorded)" />
              ) : (
                <p className="text-xs text-muted-foreground">Only a manager can approve this. Reduce the quantity or ask a manager.</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Copy className="size-4" /> Copy route from a previous job (optional)</CardTitle>
          <CardDescription>For repeat orders: copies that job&apos;s specification snapshot and its production route.</CardDescription>
        </CardHeader>
        <CardContent>
          <NativeSelect value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">Do not copy — use this order item&apos;s specification and build a new route</option>
            {sourceJob && !previousJobs.some((p) => p.id === sourceJob.id) && <option value={sourceJob.id}>{sourceJob.job_number} — {sourceJob.route_summary}</option>}
            {previousJobs.map((p) => <option key={p.id} value={p.id}>{p.job_number} · {p.customer_name} — {p.route_summary}</option>)}
          </NativeSelect>
        </CardContent>
      </Card>

      {error && <p role="alert" className="rounded-md border border-breakdown/20 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={pending}>Cancel</Button>
        <Button type="submit" disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <Save />} Create {splits.length} job{splits.length === 1 ? "" : "s"}</Button>
      </div>
    </form>
  );
}
