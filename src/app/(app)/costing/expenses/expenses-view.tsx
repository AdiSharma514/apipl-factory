"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormDialog, type FormField } from "@/components/fg/form-dialog";
import { fmtInr } from "@/lib/analytics/meta";
import { decideExpense, recordExpense } from "../../analytics/actions";

type R = Record<string, unknown> & { id: string };
type Opt = { value: string; label: string };
const fmtD = (d: unknown) => new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "2-digit" }).format(new Date(`${String(d)}T12:00:00+05:30`));
const statusVariant: Record<string, "pending" | "running" | "breakdown" | "outline"> = { pending: "pending", approved: "running", rejected: "breakdown", cancelled: "outline" };
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

export function ExpensesView({ expenses, canManage, canApprove, heads, processes, machines, jobs }: {
  expenses: R[]; canManage: boolean; canApprove: boolean; heads: Opt[]; processes: Opt[]; machines: Opt[]; jobs: Opt[];
}) {
  const [dlg, setDlg] = useState<null | { kind: "new"; dupOf?: string; values?: Record<string, string> } | { kind: "approve" | "reject" | "cancel"; row: R }>(null);
  const [req, setReq] = useState(uid());
  const [filter, setFilter] = useState("pending");
  const list = expenses.filter((e) => filter === "all" || e.status === filter);
  const fields: FormField[] = dlg?.kind === "new" ? [
    { name: "cost_head_id", label: "Cost head", type: "select", required: true, options: heads, defaultValue: dlg.values?.cost_head_id },
    { name: "period_from", label: "Period from", type: "date", required: true, defaultValue: dlg.values?.period_from },
    { name: "period_to", label: "Period to", type: "date", required: true, defaultValue: dlg.values?.period_to },
    { name: "amount", label: "Amount (₹)", type: "number", required: true, min: 0.01, defaultValue: dlg.values?.amount },
    { name: "reference", label: "Bill / voucher number", type: "text", defaultValue: dlg.values?.reference },
    { name: "vendor", label: "Vendor", type: "text", defaultValue: dlg.values?.vendor },
    { name: "quantity", label: "Quantity (kWh, litres … optional)", type: "number", defaultValue: dlg.values?.quantity },
    { name: "quantity_unit", label: "Quantity unit", type: "text", defaultValue: dlg.values?.quantity_unit },
    { name: "machine_id", label: "Only for machine (else shared by all)", type: "select", options: machines, defaultValue: dlg.values?.machine_id },
    { name: "process_id", label: "Only for process", type: "select", options: processes, defaultValue: dlg.values?.process_id },
    { name: "production_job_id", label: "Direct to one job (e.g. freight)", type: "select", options: jobs, defaultValue: dlg.values?.production_job_id },
    { name: "remarks", label: "Remarks", type: "text", defaultValue: dlg.values?.remarks },
    ...(dlg.dupOf ? [{ name: "duplicate_reason", label: `Looks like ${dlg.dupOf} — why record it again?`, type: "textarea" as const, required: true }] : []),
  ] : dlg ? [{ name: "remarks", label: dlg.kind === "approve" ? "Remarks" : "Reason", type: "textarea", required: dlg.kind !== "approve" }] : [];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {canManage && <Button onClick={() => { setReq(uid()); setDlg({ kind: "new" }); }}><Plus /> Record expense</Button>}
        <div className="flex gap-1 text-sm">{["pending", "approved", "rejected", "all"].map((s) => (
          <button key={s} type="button" onClick={() => setFilter(s)} className={s === filter ? "rounded-md bg-navy-900 px-3 py-1.5 font-medium capitalize text-white" : "rounded-md bg-muted px-3 py-1.5 font-medium capitalize hover:bg-accent"}>
            {s} ({s === "all" ? expenses.length : expenses.filter((e) => e.status === s).length})</button>))}</div>
      </div>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-[980px] text-sm">
          <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2 font-medium">Expense</th><th className="font-medium">Head</th><th className="font-medium">Period</th>
            <th className="text-right font-medium">Amount</th><th className="font-medium">Scope</th><th className="font-medium">Reference</th><th className="font-medium">Status</th><th /></tr></thead>
          <tbody>
            {list.map((e) => (
              <tr key={e.id} className="border-b align-top last:border-0">
                <td className="px-3 py-2 font-medium">{String(e.expense_number)}<div className="text-xs font-normal text-muted-foreground">{String(e.created_by_name ?? "")}</div></td>
                <td>{String(e.head_name)}</td><td className="text-xs">{fmtD(e.period_from)} – {fmtD(e.period_to)}</td>
                <td className="text-right tabular-nums">{fmtInr(e.amount)}{e.quantity ? <div className="text-xs text-muted-foreground">{Number(e.quantity).toLocaleString("en-IN")} {String(e.quantity_unit ?? "")}</div> : null}</td>
                <td className="text-xs">{e.job_number ? `Job ${e.job_number}` : [e.machine_code, e.process_name].filter(Boolean).join(" · ") || "All machines (running hours)"}</td>
                <td className="text-xs">{String(e.reference ?? "")}{e.vendor ? ` · ${e.vendor}` : ""}{e.duplicate_reason ? <div className="text-pending">Duplicate noted: {String(e.duplicate_reason)}</div> : null}</td>
                <td><Badge variant={statusVariant[String(e.status)]}>{String(e.status)}</Badge>{e.decision_remarks ? <div className="mt-0.5 text-xs text-muted-foreground">{String(e.decision_remarks)}</div> : null}</td>
                <td className="px-3 text-right"><div className="flex justify-end gap-1">
                  {e.status === "pending" && canApprove && <><Button size="sm" onClick={() => setDlg({ kind: "approve", row: e })}>Approve</Button><Button size="sm" variant="outline" onClick={() => setDlg({ kind: "reject", row: e })}>Reject</Button></>}
                  {(e.status === "pending" && canManage) || (e.status === "approved" && canApprove) ? <Button size="sm" variant="ghost" onClick={() => setDlg({ kind: "cancel", row: e })}>Cancel</Button> : null}
                </div></td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={8} className="py-10 text-center text-muted-foreground">No expenses here.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Only approved expenses are used in actual costing. Within one costing version an expense is never counted twice; between jobs it is split by running hours, so the shares never exceed the bill.</p>
      <FormDialog open={!!dlg} onOpenChange={(o) => !o && setDlg(null)} fields={fields} successMessage="Saved"
        title={dlg?.kind === "new" ? "Record expense" : dlg ? `${dlg.kind === "approve" ? "Approve" : dlg.kind === "reject" ? "Reject" : "Cancel"} ${String(dlg.row.expense_number)}` : ""}
        confirmLabel={dlg?.kind === "approve" ? "Approve" : dlg?.kind === "reject" ? "Reject" : dlg?.kind === "cancel" ? "Cancel expense" : "Save"} destructive={dlg?.kind === "reject" || dlg?.kind === "cancel"}
        onSubmit={async (v) => {
          if (dlg?.kind === "new") {
            const r = await recordExpense({ ...v, client_request_id: req });
            if (!r.ok && r.hint === "DUPLICATE_EXPENSE" && !dlg.dupOf) {
              const m = r.error.match(/EXP-[\w-]+/);
              setReq(uid());
              setTimeout(() => setDlg({ kind: "new", dupOf: m?.[0] ?? "an existing bill", values: v }), 0);
              return { ok: false, error: r.error };
            }
            return r;
          }
          return decideExpense(dlg!.row.id, dlg!.kind as "approve" | "reject" | "cancel", v.remarks);
        }} />
    </div>
  );
}
