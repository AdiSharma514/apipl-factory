import { FormButton } from "@/components/purchase/form-button";
import { StatusPill } from "@/components/purchase/status-pill";
import type { FormField } from "@/components/fg/form-dialog";
import { capaAction, saveCapaForm } from "@/app/(app)/quality/actions";
import { istDate, istDateTime } from "@/lib/purchase/meta";
import { capaStatus } from "@/lib/quality/meta";

type R = Record<string, unknown>;
const FB = [["fb_man", "Man (people / skill)"], ["fb_machine", "Machine"], ["fb_method", "Method"], ["fb_material", "Material"], ["fb_measurement", "Measurement"], ["fb_environment", "Environment"]] as const;

export function capaFields(people: { id: string; full_name: string }[], c?: R): FormField[] {
  const whys = (c?.five_whys as string[] | undefined) ?? [];
  const fb = (c?.fishbone as Record<string, string[]> | undefined) ?? {};
  return [
    { name: "action_type", label: "Type", type: "select", required: true, defaultValue: String(c?.action_type ?? "corrective"), options: [{ value: "corrective", label: "Corrective (fix the cause)" }, { value: "preventive", label: "Preventive (stop it elsewhere)" }] },
    { name: "action_description", label: "Action", type: "textarea", required: true, defaultValue: String(c?.action_description ?? "") },
    { name: "owner_id", label: "Action owner", type: "select", defaultValue: String(c?.owner_id ?? ""), options: people.map((p) => ({ value: p.id, label: p.full_name })) },
    { name: "target_date", label: "Target date", type: "date", required: true, defaultValue: String(c?.target_date ?? "") },
    { name: "root_cause", label: "Root cause", type: "textarea", defaultValue: String(c?.root_cause ?? "") },
    ...[1, 2, 3, 4, 5].map((i) => ({ name: `why${i}`, label: `Why ${i}?`, type: "text" as const, defaultValue: whys[i - 1] ?? "" })),
    ...FB.map(([k, label]) => ({ name: k, label: `Fishbone — ${label}`, type: "text" as const, defaultValue: (fb[k.replace("fb_", "")] ?? []).join("; "), help: "Separate causes with ;" })),
  ];
}

/** CAPA actions of an NCR or complaint: root-cause analysis (5 why, fishbone), owner, dates, completion and effectiveness check. */
export function CapaList({ items, people, parent, canManage, canEdit, me }: {
  items: R[]; people: { id: string; full_name: string }[]; parent: { ncr_id?: string; complaint_id?: string }; canManage: boolean; canEdit: boolean; me: string;
}) {
  return (
    <div className="space-y-3">
      {canEdit && <FormButton label="Add CAPA action" title="Corrective / preventive action" action={saveCapaForm} extra={parent} fields={capaFields(people)} success="CAPA added" />}
      {items.map((c) => {
        const open = ["open", "in_progress", "not_effective"].includes(String(c.status));
        const whys = (c.five_whys as string[]) ?? []; const fb = (c.fishbone as Record<string, string[]>) ?? {};
        return (
          <div key={String(c.id)} className="rounded-md border p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <b>{String(c.capa_number)}</b><span className="text-xs uppercase text-muted-foreground">{String(c.action_type)}</span><StatusPill meta={capaStatus} status={c.status} />
              {c.is_overdue ? <span className="text-xs font-medium text-destructive">Overdue</span> : null}
              <span className="ml-auto text-xs text-muted-foreground">Owner {String(c.owner_name ?? "—")} · target {istDate(c.target_date)}</span>
            </div>
            <p className="mt-1">{String(c.action_description)}</p>
            {c.root_cause ? <p className="mt-1 text-xs"><span className="text-muted-foreground">Root cause: </span>{String(c.root_cause)}</p> : null}
            {whys.length > 0 && <ol className="mt-1 list-decimal pl-5 text-xs text-muted-foreground">{whys.map((w, i) => <li key={i}>Why? {w}</li>)}</ol>}
            {Object.keys(fb).length > 0 && <div className="mt-1 grid gap-x-4 text-xs sm:grid-cols-3">{Object.entries(fb).map(([k, v]) => <div key={k}><span className="capitalize text-muted-foreground">{k}: </span>{v.join("; ")}</div>)}</div>}
            {c.completion_notes ? <p className="mt-1 text-xs"><span className="text-muted-foreground">Done ({istDateTime(c.completed_at)}): </span>{String(c.completion_notes)}</p> : null}
            {c.verification_notes ? <p className="mt-1 text-xs"><span className="text-muted-foreground">Verification ({String(c.verified_by_name ?? "")}): </span>{String(c.verification_notes)}</p> : null}
            <div className="mt-2 flex flex-wrap gap-2">
              {open && canEdit && <FormButton label="Edit / root cause" title={`Edit ${c.capa_number}`} action={saveCapaForm} extra={{ capa_id: c.id }} fields={capaFields(people, c)} success="CAPA saved" />}
              {open && (canManage || c.owner_id === me) && <FormButton label="Mark done" title={`Complete ${c.capa_number}`} action={capaAction} extra={{ capa_id: c.id, action: "complete" }} success="CAPA completed"
                fields={[{ name: "notes", label: "What was done", type: "textarea", required: true }]} />}
              {c.status === "completed" && canManage && <FormButton label="Verify effectiveness" title={`Verify ${c.capa_number}`} action={capaAction} extra={{ capa_id: c.id, action: "verify" }} success="Verification recorded"
                fields={[{ name: "effective", label: "Was it effective?", type: "select", required: true, options: [{ value: "true", label: "Yes — effective" }, { value: "false", label: "No — not effective (re-open)" }] },
                  { name: "notes", label: "Evidence / remarks", type: "textarea", required: true }]} />}
              {open && canManage && <FormButton label="Cancel" variant="ghost" title={`Cancel ${c.capa_number}`} action={capaAction} extra={{ capa_id: c.id, action: "cancel" }} success="CAPA cancelled"
                fields={[{ name: "notes", label: "Reason", type: "textarea", required: true }]} />}
            </div>
          </div>
        );
      })}
      {!items.length && <p className="text-xs text-muted-foreground">No corrective or preventive actions yet.</p>}
    </div>
  );
}
