"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FormDialog, type FormField } from "@/components/fg/form-dialog";
import { Panel } from "@/components/analytics/ui";
import { savePlannedBreak, saveIdealCycle, saveMachineTarget } from "../actions";

type M = { id: string; code: string; name: string; capacity: number | null; basis: string; process: string | null };
type Rec = Record<string, unknown> & { id: string };
const fmtD = (d: unknown) => new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(`${String(d)}T12:00:00+05:30`));
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

export function SettingsView({ canEdit, machines, targets, ideals, breaks, shifts }: {
  canEdit: boolean; machines: M[]; targets: Rec[]; ideals: Rec[]; breaks: Rec[]; shifts: { id: string; shift_code: string; shift_name: string; start_time: string; end_time: string }[];
}) {
  const [dlg, setDlg] = useState<null | { kind: "target" | "ideal" | "break"; machine?: M; brk?: Rec }>(null);
  const cur = (list: Rec[], id: string) => list.filter((r) => r.machine_id === id && String(r.effective_from) <= today())[0];
  const hist = (list: Rec[], id: string) => list.filter((r) => r.machine_id === id);
  const shiftName = (id: unknown) => shifts.find((s) => s.id === id)?.shift_code ?? "All shifts";

  const fields: FormField[] = dlg?.kind === "target" ? [
    { name: "effective_from", label: "Effective from", type: "date", required: true, defaultValue: today() },
    { name: "target_availability_pct", label: "Availability target %", type: "number", min: 0, max: 100 },
    { name: "target_performance_pct", label: "Performance target %", type: "number", min: 0, max: 200 },
    { name: "target_quality_pct", label: "Quality target %", type: "number", min: 0, max: 100 },
    { name: "target_oee_pct", label: "OEE target %", type: "number", min: 0, max: 100 },
    { name: "target_rate_per_hour", label: "Target output (pieces / running hour)", type: "number", min: 0, help: "Used when no ideal cycle time is set (rate vs target)" },
    { name: "remarks", label: "Remarks", type: "text" },
  ] : dlg?.kind === "ideal" ? [
    { name: "ideal_rate_per_hour", label: "Ideal output (pieces / running hour)", type: "number", required: true, min: 1, help: "At rated speed — ideal cycle time = 3600 ÷ this, in seconds" },
    { name: "basis", label: "Source of the figure", type: "text", required: true, help: "e.g. maker's rated speed, time study on 12-Dec" },
    { name: "effective_from", label: "Effective from", type: "date", required: true, defaultValue: today() },
  ] : dlg?.kind === "break" ? [
    { name: "break_name", label: "Name", type: "text", required: true, defaultValue: String(dlg.brk?.break_name ?? "") },
    { name: "shift_id", label: "Shift (blank = every shift)", type: "select", options: shifts.map((s) => ({ value: s.id, label: `${s.shift_code} — ${s.shift_name} (${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)})` })), defaultValue: String(dlg.brk?.shift_id ?? "") },
    { name: "start_time", label: "Start (HH:MM)", type: "text", required: true, defaultValue: String(dlg.brk?.start_time ?? "").slice(0, 5) },
    { name: "end_time", label: "End (HH:MM)", type: "text", required: true, defaultValue: String(dlg.brk?.end_time ?? "").slice(0, 5) },
    { name: "is_active", label: "Active", type: "select", options: [{ value: "true", label: "Yes" }, { value: "false", label: "No" }], defaultValue: dlg.brk ? String(dlg.brk.is_active) : "true" },
  ] : [];

  return (
    <div className="space-y-4">
      <Panel title="Machines" description="Targets default to the plant settings when a machine has none. OEE needs an ideal cycle time.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 font-medium">Machine</th><th className="font-medium">Ideal rate</th><th className="font-medium">Targets (A / P / Q / OEE · rate)</th><th className="font-medium">History</th><th /></tr></thead>
            <tbody>
              {machines.map((m) => {
                const t = cur(targets, m.id), i = cur(ideals, m.id);
                return (
                  <tr key={m.id} className="border-b align-top last:border-0">
                    <td className="py-2"><div className="font-medium">{m.code}</div><div className="text-xs text-muted-foreground">{m.name}{m.process ? ` · ${m.process}` : ""}{m.capacity ? ` · capacity ${m.capacity} ${m.basis.replace("_", " ")}` : ""}</div></td>
                    <td className="py-2">{i ? <><span className="tabular-nums">{Number(i.ideal_rate_per_hour).toLocaleString("en-IN")}/h</span><div className="text-xs text-muted-foreground">{Number(i.ideal_cycle_seconds)} s/piece · {String(i.basis)}</div></> : <Badge variant="outline">Not set — OEE shows Insufficient data</Badge>}</td>
                    <td className="py-2 text-xs">{t ? `${t.target_availability_pct ?? "–"} / ${t.target_performance_pct ?? "–"} / ${t.target_quality_pct ?? "–"} / ${t.target_oee_pct ?? "–"}%${t.target_rate_per_hour ? ` · ${t.target_rate_per_hour}/h` : ""} from ${fmtD(t.effective_from)}` : <span className="text-muted-foreground">Plant defaults</span>}</td>
                    <td className="py-2 text-xs text-muted-foreground">{[...hist(ideals, m.id).map((x) => `Ideal ${x.ideal_rate_per_hour}/h from ${fmtD(x.effective_from)}`), ...hist(targets, m.id).map((x) => `Targets from ${fmtD(x.effective_from)}`)].slice(0, 4).join(" · ") || "—"}</td>
                    <td className="py-2 text-right">{canEdit && <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" onClick={() => setDlg({ kind: "ideal", machine: m })}>Ideal rate</Button>
                      <Button size="sm" variant="outline" onClick={() => setDlg({ kind: "target", machine: m })}>Targets</Button></div>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Planned breaks" description="Excluded from planned production time (availability). Breaks after midnight belong to the night shift that started the evening before."
        actions={canEdit ? <Button size="sm" onClick={() => setDlg({ kind: "break" })}><Plus /> Add break</Button> : undefined}>
        {breaks.length === 0 ? <p className="text-sm text-muted-foreground">No planned breaks — all shift time counts as planned production time.</p> : (
          <ul className="divide-y text-sm">
            {breaks.map((b) => (
              <li key={b.id} className="flex items-center justify-between py-2">
                <span><span className="font-medium">{String(b.break_name)}</span> · {String(b.start_time).slice(0, 5)}–{String(b.end_time).slice(0, 5)} · {shiftName(b.shift_id)} {!b.is_active && <Badge variant="outline">Inactive</Badge>}</span>
                {canEdit && <Button size="sm" variant="ghost" onClick={() => setDlg({ kind: "break", brk: b })}>Edit</Button>}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <FormDialog open={!!dlg} onOpenChange={(o) => !o && setDlg(null)} fields={fields} successMessage="Saved"
        title={dlg?.kind === "break" ? (dlg.brk ? "Edit planned break" : "Add planned break") : dlg?.kind === "ideal" ? `Ideal cycle time — ${dlg?.machine?.code}` : `Performance targets — ${dlg?.machine?.code}`}
        description={dlg?.kind === "break" ? undefined : "A new row is added from the effective date; earlier figures stay in history."}
        onSubmit={async (v) => {
          if (dlg?.kind === "break") {
            if (!/^\d{2}:\d{2}$/.test(v.start_time) || !/^\d{2}:\d{2}$/.test(v.end_time)) return { ok: false, error: "Enter times as HH:MM (24-hour)." };
            return savePlannedBreak((dlg.brk?.id as string) ?? null, { ...v, is_active: v.is_active !== "false" });
          }
          if (dlg?.kind === "ideal") return saveIdealCycle({ ...v, machine_id: dlg.machine!.id });
          return saveMachineTarget({ ...v, machine_id: dlg!.machine!.id });
        }} />
    </div>
  );
}
