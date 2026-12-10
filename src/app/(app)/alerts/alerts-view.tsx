"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { FormDialog, type FormField } from "@/components/fg/form-dialog";
import { Panel } from "@/components/analytics/ui";
import { alertStatusMeta, severityMeta, type AlertRow } from "@/lib/analytics/meta";
import { checkAlertsNow, saveAlertRule, updateAlert } from "../analytics/actions";

type Rule = { alert_type: string; label: string; description: string; is_enabled: boolean; threshold: number; threshold_unit: string; min_quantity: number | null; severity: string; assigned_to: string | null };
const ago = (iso: string) => {
  const h = (Date.now() - new Date(iso).getTime()) / 3600000;
  return h < 1 ? `${Math.max(1, Math.round(h * 60))} min ago` : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
};

export function AlertsView({ alerts, rules, closed, canManage, users, lastRun }: {
  alerts: AlertRow[]; rules: Rule[]; closed: boolean; canManage: boolean; users: { value: string; label: string }[]; lastRun: string | null;
}) {
  const [type, setType] = useState("");
  const [sev, setSev] = useState("");
  const [dlg, setDlg] = useState<null | { alert?: AlertRow; action?: string; rule?: Rule }>(null);
  const [pending, start] = useTransition();
  const [showRules, setShowRules] = useState(false);
  const list = useMemo(() => alerts.filter((a) => (!type || a.alert_type === type) && (!sev || a.severity === sev))
    .sort((a, b) => ({ critical: 0, warning: 1, info: 2 }[a.severity as "critical"] ?? 3) - ({ critical: 0, warning: 1, info: 2 }[b.severity as "critical"] ?? 3) || b.triggered_at.localeCompare(a.triggered_at)), [alerts, type, sev]);
  const counts = { critical: alerts.filter((a) => a.severity === "critical").length, warning: alerts.filter((a) => a.severity === "warning").length, info: alerts.filter((a) => a.severity === "info").length };

  const quick = (a: AlertRow, action: string) => start(async () => {
    const r = await updateAlert(a.id, action);
    if (r.ok) toast.success(action === "acknowledge" ? "Acknowledged" : "Marked in progress"); else toast.error(r.error);
  });
  const fields: FormField[] = dlg?.rule ? [
    { name: "is_enabled", label: "Enabled", type: "select", options: [{ value: "true", label: "Yes" }, { value: "false", label: "No" }], defaultValue: String(dlg.rule.is_enabled) },
    { name: "threshold", label: `Threshold (${dlg.rule.threshold_unit})`, type: "number", required: true, min: 0, defaultValue: String(dlg.rule.threshold) },
    ...(dlg.rule.alert_type === "high_rejection" ? [{ name: "min_quantity", label: "Only when gross output is at least", type: "number" as const, min: 0, defaultValue: String(dlg.rule.min_quantity ?? "") }] : []),
    { name: "severity", label: "Severity", type: "select", options: [{ value: "critical", label: "Critical" }, { value: "warning", label: "Warning" }, { value: "info", label: "Info" }], defaultValue: dlg.rule.severity },
    { name: "assigned_to", label: "Assign new alerts to", type: "select", options: users, defaultValue: dlg.rule.assigned_to ?? "" },
  ] : dlg?.action === "assign" ? [
    { name: "user", label: "Assign to", type: "select", required: true, options: users, defaultValue: dlg.alert?.assigned_to ?? "" },
  ] : [
    { name: "notes", label: dlg?.action === "resolve" ? "What was done" : dlg?.action === "dismiss" ? "Why it is dismissed" : "Note", type: "textarea", required: true },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 rounded-lg border bg-card p-3 shadow-xs sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex gap-1 text-sm">
          <Link href="/alerts" className={!closed ? "rounded-md bg-navy-900 px-3 py-1.5 font-medium text-white" : "rounded-md bg-muted px-3 py-1.5 font-medium hover:bg-accent"}>Active</Link>
          <Link href="/alerts?view=closed" className={closed ? "rounded-md bg-navy-900 px-3 py-1.5 font-medium text-white" : "rounded-md bg-muted px-3 py-1.5 font-medium hover:bg-accent"}>Resolved & dismissed</Link>
        </div>
        <div className="w-full sm:w-56"><NativeSelect aria-label="Alert type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Type: All</option>{rules.map((r) => <option key={r.alert_type} value={r.alert_type}>{r.label}</option>)}</NativeSelect></div>
        <div className="w-full sm:w-40"><NativeSelect aria-label="Severity" value={sev} onChange={(e) => setSev(e.target.value)}>
          <option value="">Severity: All</option><option value="critical">Critical</option><option value="warning">Warning</option><option value="info">Info</option></NativeSelect></div>
        <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          {lastRun && <span suppressHydrationWarning>Last checked {ago(lastRun)}</span>}
          <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => {
            const r = await checkAlertsNow();
            if (r.ok) toast.success(`Checked: ${r.data.created} new, ${r.data.auto_resolved} cleared`); else toast.error(r.error);
          })}>{pending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check now</Button>
          {canManage && <Button size="sm" variant="outline" onClick={() => setShowRules((s) => !s)}><SlidersHorizontal /> Thresholds</Button>}
        </div>
      </div>

      {!closed && (
        <div className="grid grid-cols-3 gap-2">
          {(["critical", "warning", "info"] as const).map((s) => (
            <button key={s} type="button" onClick={() => setSev(sev === s ? "" : s)} className={`rounded-lg border bg-card p-3 text-left shadow-xs ${sev === s ? "ring-2 ring-ring/40" : ""}`}>
              <div className="text-xs text-muted-foreground">{severityMeta[s].label}</div>
              <div className={`text-2xl font-semibold tabular-nums ${s === "critical" ? "text-breakdown" : s === "warning" ? "text-pending" : "text-maintenance"}`}>{counts[s]}</div>
            </button>
          ))}
        </div>
      )}

      {showRules && canManage && (
        <Panel title="Alert thresholds" description="Changes apply from the next check. Disabled rules raise nothing and leave existing alerts as they are.">
          <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 font-medium">Alert</th><th className="font-medium">Threshold</th><th className="font-medium">Severity</th><th className="font-medium">Assign to</th><th /></tr></thead>
            <tbody>{rules.map((r) => (
              <tr key={r.alert_type} className="border-b last:border-0">
                <td className="py-2"><div className="font-medium">{r.label} {!r.is_enabled && <Badge variant="outline">Off</Badge>}</div><div className="text-xs text-muted-foreground">{r.description}</div></td>
                <td className="tabular-nums">{Number(r.threshold)} {r.threshold_unit}{r.min_quantity ? ` (min ${Number(r.min_quantity)})` : ""}</td>
                <td><Badge variant={severityMeta[r.severity]?.variant ?? "outline"}>{severityMeta[r.severity]?.label}</Badge></td>
                <td className="text-xs">{users.find((u) => u.value === r.assigned_to)?.label ?? "—"}</td>
                <td className="text-right"><Button size="sm" variant="ghost" onClick={() => setDlg({ rule: r })}>Edit</Button></td>
              </tr>
            ))}</tbody>
          </table></div>
        </Panel>
      )}

      {list.length === 0 ? (
        <div className="grid place-items-center rounded-lg border bg-card py-14 text-center text-sm text-muted-foreground">
          <CheckCircle2 className="mb-2 size-8 text-running" />{closed ? "No resolved alerts yet." : "No open alerts. Everything checked is within thresholds."}
        </div>
      ) : (
        <ul className="space-y-2">
          {list.map((a) => (
            <li key={a.id} className="rounded-lg border bg-card p-3 shadow-xs">
              <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                <div className="flex min-w-0 gap-2.5">
                  <AlertTriangle className={`mt-0.5 size-5 shrink-0 ${a.severity === "critical" ? "text-breakdown" : a.severity === "warning" ? "text-pending" : "text-maintenance"}`} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{a.title}</span>
                      <Badge variant={severityMeta[a.severity]?.variant ?? "outline"}>{severityMeta[a.severity]?.label}</Badge>
                      <Badge variant={alertStatusMeta[a.status]?.variant ?? "outline"}>{alertStatusMeta[a.status]?.label ?? a.status}{a.auto_resolved ? " (auto)" : ""}</Badge>
                    </div>
                    <div className="mt-0.5 text-sm text-muted-foreground">{a.description}</div>
                    <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      <span>{a.alert_number} · {a.type_label}</span>
                      {a.related_label && <span>Related: {a.link ? <Link href={a.link} className="text-navy-800 hover:underline">{a.related_label}</Link> : a.related_label}</span>}
                      <span suppressHydrationWarning>Raised {ago(a.triggered_at)}</span>
                      {a.assigned_to_name && <span>Assigned to {a.assigned_to_name}</span>}
                      {a.acknowledged_by_name && <span>Acknowledged by {a.acknowledged_by_name}</span>}
                      {a.resolved_at && <span suppressHydrationWarning>{a.status === "dismissed" ? "Dismissed" : "Resolved"} {ago(a.resolved_at)}{a.resolved_by_name ? ` by ${a.resolved_by_name}` : ""}</span>}
                    </div>
                    {a.resolution_notes && <div className="mt-1 text-xs"><span className="text-muted-foreground">Notes:</span> {a.resolution_notes}</div>}
                  </div>
                </div>
                {canManage && !closed && (
                  <div className="flex shrink-0 flex-wrap gap-1">
                    {a.status === "open" && <Button size="sm" variant="outline" disabled={pending} onClick={() => quick(a, "acknowledge")}>Acknowledge</Button>}
                    {a.status !== "in_progress" && <Button size="sm" variant="outline" disabled={pending} onClick={() => quick(a, "start")}>In progress</Button>}
                    {users.length > 0 && <Button size="sm" variant="ghost" onClick={() => setDlg({ alert: a, action: "assign" })}>Assign</Button>}
                    <Button size="sm" variant="ghost" onClick={() => setDlg({ alert: a, action: "note" })}>Note</Button>
                    <Button size="sm" onClick={() => setDlg({ alert: a, action: "resolve" })}>Resolve</Button>
                    <Button size="sm" variant="ghost" onClick={() => setDlg({ alert: a, action: "dismiss" })}>Dismiss</Button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <FormDialog open={!!dlg} onOpenChange={(o) => !o && setDlg(null)} fields={fields} successMessage="Saved"
        title={dlg?.rule ? `Threshold — ${dlg.rule.label}` : `${dlg?.action === "resolve" ? "Resolve" : dlg?.action === "dismiss" ? "Dismiss" : dlg?.action === "assign" ? "Assign" : "Add a note to"} ${dlg?.alert?.alert_number ?? ""}`}
        description={dlg?.alert?.title}
        confirmLabel={dlg?.action === "resolve" ? "Resolve" : dlg?.action === "dismiss" ? "Dismiss" : "Save"}
        onSubmit={async (v) => {
          if (dlg?.rule) return saveAlertRule(dlg.rule.alert_type, { is_enabled: v.is_enabled === "true", threshold: Number(v.threshold), severity: v.severity,
            assigned_to: v.assigned_to || null, ...(v.min_quantity !== undefined ? { min_quantity: v.min_quantity === "" ? null : Number(v.min_quantity) } : {}) });
          if (dlg?.action === "assign") return updateAlert(dlg.alert!.id, "assign", undefined, v.user);
          return updateAlert(dlg!.alert!.id, dlg!.action!, v.notes);
        }} />
    </div>
  );
}
