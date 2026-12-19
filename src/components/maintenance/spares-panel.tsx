import { FormButton } from "@/components/purchase/form-button";
import { issueSpares } from "@/app/(app)/maintenance/actions";
import { inr, istDateTime, qty } from "@/lib/purchase/meta";

type R = Record<string, unknown>;

/** Spare parts used on a work order. Issuing posts a stock ledger entry (first-in first-out over accepted batches, valued at batch rate). */
export function SparesPanel({ workOrderId, usage, spares, canIssue, canOverride }: { workOrderId: string; usage: R[]; spares: R[]; canIssue: boolean; canOverride: boolean }) {
  const total = usage.reduce((t, u) => t + Number(u.cost ?? 0), 0);
  return (
    <div className="space-y-2">
      {canIssue && <FormButton label="Issue spare part" title="Issue spare part from store" action={issueSpares} extra={{ work_order_id: workOrderId }} success="Spare issued — stock updated"
        description="Stock is taken from the oldest accepted batch first. Issuing more than the available stock is refused unless a stock approver allows it."
        fields={[{ name: "material_id", label: "Spare part", type: "select", required: true, options: spares.map((s) => ({ value: String(s.id), label: `${s.material_name} — ${qty(s.available_quantity, s.unit_code)} in stock${s.below_minimum ? " (below minimum)" : ""}` })) },
          { name: "quantity", label: "Quantity", type: "number", required: true, min: 0.001 },
          ...(canOverride ? [{ name: "allow_negative", label: "If stock is short", type: "select" as const, defaultValue: "false", options: [{ value: "false", label: "Refuse (normal)" }, { value: "true", label: "Allow — authorised issue beyond stock" }] }] : [])]} />}
      {usage.length ? (
        <table className="data-table text-sm">
          <thead><tr><th>Part</th><th>Batch</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Cost</th><th>Issued</th></tr></thead>
          <tbody>{usage.map((u) => (
            <tr key={String(u.id)} className="border-b last:border-0"><td className="py-1">{String(u.material_name)}{u.negative_stock ? <span className="ml-1 text-[11px] text-destructive">beyond stock</span> : null}</td>
              <td className="text-xs">{String(u.lot_number ?? "—")}</td><td className="text-right tabular-nums">{qty(u.quantity, u.unit_code)}</td>
              <td className="text-right tabular-nums">{u.rate !== null ? inr(u.rate) : "—"}</td><td className="text-right tabular-nums">{inr(u.cost)}</td>
              <td className="text-xs">{String(u.created_by_name ?? "")} · {istDateTime(u.created_at)}</td></tr>))}
            <tr><td colSpan={4} className="py-1 text-right font-medium">Spares total</td><td className="text-right font-medium tabular-nums">{inr(total)}</td><td /></tr></tbody>
        </table>
      ) : <p className="text-xs text-muted-foreground">No spare parts issued.</p>}
    </div>
  );
}
