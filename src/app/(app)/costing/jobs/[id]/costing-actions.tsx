"use client";
import { useState } from "react";
import { Calculator, CheckCircle2, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormDialog, type FormField } from "@/components/fg/form-dialog";
import { fmtInr } from "@/lib/analytics/meta";
import { calculateJobCost, decideCostAdjustment, finaliseJobCost, requestCostAdjustment } from "../../../analytics/actions";

type Adj = { id: string; number: string; head: string; amount: number; reason: string; status: string; by: string; remarks: string };

export function CostingActions({ jobId, canManage, canApprove, actualId, actualFinal, actualComplete, heads, adjustments }: {
  jobId: string; canManage: boolean; canApprove: boolean; actualId: string | null; actualFinal: boolean; actualComplete: boolean;
  heads: { value: string; label: string }[]; adjustments: Adj[];
}) {
  const [dlg, setDlg] = useState<null | "estimated" | "actual" | "finalise" | "adjust" | { decide: Adj; approve: boolean }>(null);
  const fields: FormField[] = dlg === "estimated" || dlg === "actual" ? [{ name: "reason", label: "Reason / note (kept with the version)", type: "text" }]
    : dlg === "finalise" ? [{ name: "remarks", label: actualComplete ? "Remarks" : "Reason (required — inputs are missing)", type: "textarea", required: !actualComplete }]
    : dlg === "adjust" ? [
      { name: "head", label: "Cost head", type: "select", required: true, options: heads },
      { name: "amount", label: "Amount ₹ (+ add / − reduce)", type: "number", required: true },
      { name: "reason", label: "Reason", type: "textarea", required: true },
    ] : dlg ? [{ name: "remarks", label: dlg.approve ? "Remarks" : "Reason for rejecting", type: "textarea", required: !dlg.approve }] : [];
  const pending = adjustments.filter((a) => a.status === "pending");
  return (
    <div className="mb-4 space-y-3">
      {(canManage || canApprove) && (
        <div className="flex flex-wrap gap-2">
          {canManage && <Button variant="outline" onClick={() => setDlg("estimated")}><Calculator /> Calculate estimate</Button>}
          {canManage && <Button onClick={() => setDlg("actual")}><Calculator /> Calculate actual</Button>}
          {canManage && <Button variant="outline" onClick={() => setDlg("adjust")}><Plus /> Request adjustment</Button>}
          {canApprove && actualId && !actualFinal && <Button variant="navy" onClick={() => setDlg("finalise")}><CheckCircle2 /> Finalise actual</Button>}
        </div>
      )}
      {adjustments.length > 0 && (
        <div className="rounded-lg border bg-card p-3 text-sm">
          <div className="mb-1 font-medium">Costing adjustments {pending.length > 0 && <Badge variant="pending">{pending.length} awaiting approval</Badge>}</div>
          <ul className="divide-y">{adjustments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
              <span>{a.number} · {a.head} · <span className="tabular-nums">{fmtInr(a.amount)}</span> · {a.reason} <span className="text-xs text-muted-foreground">({a.by})</span>
                {a.status !== "pending" && <Badge variant={a.status === "approved" ? "running" : "breakdown"} className="ml-1">{a.status}</Badge>}
                {a.remarks && <span className="text-xs text-muted-foreground"> · {a.remarks}</span>}</span>
              {a.status === "pending" && canApprove && <span className="flex gap-1">
                <Button size="sm" onClick={() => setDlg({ decide: a, approve: true })}>Approve</Button>
                <Button size="sm" variant="outline" onClick={() => setDlg({ decide: a, approve: false })}>Reject</Button></span>}
            </li>
          ))}</ul>
          <p className="mt-1 text-xs text-muted-foreground">Approved adjustments are included the next time actual cost is calculated.</p>
        </div>
      )}
      <FormDialog open={!!dlg} onOpenChange={(o) => !o && setDlg(null)} fields={fields}
        title={dlg === "estimated" ? "Calculate estimated cost" : dlg === "actual" ? "Calculate actual cost" : dlg === "finalise" ? "Finalise actual cost" : dlg === "adjust" ? "Request a costing adjustment" : dlg ? `${dlg.approve ? "Approve" : "Reject"} ${dlg.decide.number}` : ""}
        description={dlg === "estimated" ? "Uses the specification, paper formula, today's rates and the machine schedule. A new version is created; older versions stay unchanged."
          : dlg === "actual" ? "Uses recorded material consumption (reel purchase rates), production, running hours and approved expenses. Missing inputs are listed, never estimated."
          : dlg === "finalise" ? "Marks the current actual version as final. Recalculating later creates a new version." : undefined}
        confirmLabel={dlg === "finalise" ? "Finalise" : dlg === "estimated" || dlg === "actual" ? "Calculate" : "Save"} successMessage="Done"
        onSubmit={async (v) => {
          if (dlg === "estimated" || dlg === "actual") return calculateJobCost(jobId, dlg, v.reason);
          if (dlg === "finalise") return finaliseJobCost(actualId!, v.remarks);
          if (dlg === "adjust") return requestCostAdjustment(jobId, v.head, Number(v.amount), v.reason);
          if (dlg && typeof dlg === "object") return decideCostAdjustment(dlg.decide.id, dlg.approve, v.remarks);
          return { ok: false };
        }} />
      {!canManage && !canApprove && <p className="text-xs text-muted-foreground">You can view costing; calculating needs costing rights.</p>}
    </div>
  );
}
