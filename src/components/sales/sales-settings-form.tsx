"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveMessageTemplate, saveSalesSettings } from "@/app/(app)/sales/actions";
import { productTypes } from "@/lib/sales/meta";

export function SalesSettingsForm({ gst, hsn, limits, roles, validity, terms }: {
  gst: Record<string, number>; hsn: Record<string, string>; limits: Record<string, number | null>; roles: { code: string; name: string }[]; validity: number; terms: string;
}) {
  const router = useRouter();
  const [g, setG] = useState<Record<string, string>>(Object.fromEntries(productTypes.map((t) => [t.value, String(gst[t.value] ?? "")])));
  const [h, setH] = useState<Record<string, string>>(Object.fromEntries(productTypes.map((t) => [t.value, hsn[t.value] ?? ""])));
  const [l, setL] = useState<Record<string, string>>(Object.fromEntries(roles.map((r) => [r.code, limits[r.code] === undefined || limits[r.code] === null ? "" : String(limits[r.code])])));
  const [v, setV] = useState(String(validity));
  const [t, setT] = useState(terms);
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    const r = await saveSalesSettings({
      "sales.gst_defaults": Object.fromEntries(Object.entries(g).filter(([, x]) => x !== "").map(([k, x]) => [k, Number(x)])),
      "sales.hsn_defaults": Object.fromEntries(Object.entries(h).filter(([, x]) => x !== "")),
      "sales.approval_limits": Object.fromEntries(Object.entries(l).filter(([, x]) => x !== "").map(([k, x]) => [k, Number(x)])),
      "sales.quotation_validity_days": Number(v || 15), "sales.quotation_terms": t,
    });
    if (r.ok) { toast.success("Sales settings saved"); router.refresh(); } else toast.error(r.error);
  });
  return (
    <div className="space-y-5">
      <div className="overflow-x-auto"><table className="data-table max-w-xl text-sm"><thead><tr><th>Product type</th><th className="w-28">GST %</th><th className="w-32">HSN</th></tr></thead>
        <tbody>{productTypes.map((pt) => (<tr key={pt.value} className="border-b last:border-0"><td className="py-1">{pt.label}</td>
          <td><Input aria-label={`${pt.label} GST`} type="number" value={g[pt.value]} onChange={(e) => setG({ ...g, [pt.value]: e.target.value })} /></td>
          <td><Input aria-label={`${pt.label} HSN`} value={h[pt.value]} onChange={(e) => setH({ ...h, [pt.value]: e.target.value })} /></td></tr>))}</tbody></table>
        <p className="mt-1 text-xs text-muted-foreground">Defaults for new quotation and order lines (a customer&apos;s own default GST wins). Check the current GST rates with your tax adviser.</p></div>
      <div><Label className="text-sm font-semibold">Sales order approval limits (₹, incl. GST)</Label>
        <table className="data-table mt-1 max-w-xl text-sm"><tbody>{roles.map((r) => (<tr key={r.code} className="border-b last:border-0"><td className="py-1">{r.name}</td>
          <td className="w-48"><Input aria-label={`${r.name} approval limit`} type="number" min={0} value={l[r.code]} onChange={(e) => setL({ ...l, [r.code]: e.target.value })} placeholder="No limit" /></td></tr>))}</tbody></table>
        <p className="mt-1 text-xs text-muted-foreground">Blank = no limit (for roles that can approve orders). Super admin is never limited.</p></div>
      <div className="grid gap-3 sm:grid-cols-[200px_1fr]">
        <div><Label className="text-xs">Quotation validity (days)</Label><Input aria-label="Quotation validity" type="number" min={1} value={v} onChange={(e) => setV(e.target.value)} /></div>
        <div><Label className="text-xs">Default quotation terms</Label><Textarea aria-label="Default quotation terms" rows={6} value={t} onChange={(e) => setT(e.target.value)} /></div>
      </div>
      <Button onClick={save} disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <Save />} Save settings</Button>
    </div>
  );
}

export function TemplateEditor({ t }: { t: { id: string; code: string; name: string; channel: string; subject: string | null; body: string; is_active: boolean } }) {
  const router = useRouter();
  const [v, setV] = useState({ name: t.name, subject: t.subject ?? "", body: t.body, is_active: t.is_active });
  const [pending, start] = useTransition();
  return (
    <div id={`tpl-${t.code}`} className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-2"><Input aria-label="Template name" className="max-w-xs" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        <span className="text-xs uppercase text-muted-foreground">{t.channel}</span>
        <label className="ml-auto flex items-center gap-1.5 text-xs"><input type="checkbox" checked={v.is_active} onChange={(e) => setV({ ...v, is_active: e.target.checked })} /> Active</label></div>
      {t.channel === "email" && <Input aria-label="Template subject" value={v.subject} onChange={(e) => setV({ ...v, subject: e.target.value })} />}
      <Textarea aria-label="Template body" rows={5} value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} />
      <div className="flex items-center justify-between"><p className="text-[11px] text-muted-foreground">Placeholders: {"{contact} {customer} {quotation_number} {order_number} {customer_po} {amount} {items} {delivery_date} {dispatched} {pending} {outstanding} {overdue} {user} {company}"}</p>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => { const r = await saveMessageTemplate(t.id, v); if (r.ok) { toast.success("Template saved"); router.refresh(); } else toast.error(r.error); })}>Save</Button></div>
    </div>
  );
}
