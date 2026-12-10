"use client";
import { useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";

export type FormField = {
  name: string; label: string; type: "number" | "text" | "textarea" | "select" | "date" | "datetime";
  required?: boolean; options?: { value: string; label: string }[]; defaultValue?: string; help?: string; min?: number; max?: number;
};

/** Small confirmation form used for stock and dispatch actions (all validation repeats in the database). */
export function FormDialog({
  open, onOpenChange, title, description, fields, confirmLabel = "Save", destructive, onSubmit, successMessage,
}: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: React.ReactNode; fields: FormField[];
  confirmLabel?: string; destructive?: boolean; successMessage?: string;
  onSubmit: (values: Record<string, string>) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (open) { setValues(Object.fromEntries(fields.map((f) => [f.name, f.defaultValue ?? ""]))); setError(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function submit() {
    for (const f of fields) {
      const v = (values[f.name] ?? "").trim();
      if (f.required && !v) { setError(`${f.label} is required.`); return; }
      if (f.type === "number" && v) {
        const n = Number(v);
        if (!Number.isFinite(n)) { setError(`${f.label} must be a number.`); return; }
        if (f.min !== undefined && n < f.min) { setError(`${f.label} must be at least ${f.min}.`); return; }
        if (f.max !== undefined && n > f.max) { setError(`${f.label} cannot be more than ${f.max.toLocaleString("en-IN")}.`); return; }
      }
    }
    setError(null);
    start(async () => {
      let res: { ok: boolean; error?: string };
      try { res = await onSubmit(values); } catch { res = { ok: false, error: "No connection — please try again." }; }
      if (res.ok) { if (successMessage) toast.success(successMessage); onOpenChange(false); } else setError(res.error ?? "Could not save.");
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription asChild><div>{description}</div></DialogDescription>}
        </DialogHeader>
        <DialogBody className="space-y-3">
          {fields.map((f) => (
            <div key={f.name} className="space-y-1.5">
              <Label htmlFor={`fd-${f.name}`}>{f.label}{f.required && <span className="text-primary">*</span>}</Label>
              {f.type === "textarea" ? (
                <Textarea id={`fd-${f.name}`} rows={2} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
              ) : f.type === "select" ? (
                <NativeSelect id={`fd-${f.name}`} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}>
                  <option value="">Select…</option>
                  {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </NativeSelect>
              ) : (
                <Input id={`fd-${f.name}`} type={f.type === "datetime" ? "datetime-local" : f.type} inputMode={f.type === "number" ? "decimal" : undefined}
                  step={f.type === "number" ? "any" : undefined} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
                  className={f.type === "number" ? "h-11 text-lg tabular-nums" : undefined} />
              )}
              {f.help && <p className="text-xs text-muted-foreground">{f.help}</p>}
            </div>
          ))}
          {error && <p role="alert" className="whitespace-pre-line rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button variant={destructive ? "destructive" : "default"} onClick={submit} disabled={pending}>{pending && <Loader2 className="animate-spin" />}{confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Kpi({ label, value, tone, sub, href }: { label: string; value: React.ReactNode; tone?: string; sub?: React.ReactNode; href?: string }) {
  const inner = (
    <div className="h-full rounded-lg border bg-card p-4 shadow-xs transition-shadow hover:shadow-md">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className={`mt-1 truncate text-2xl font-semibold tabular-nums ${tone ?? "text-navy-900"}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
  return href ? <a href={href} className="block">{inner}</a> : inner;
}

export function Progress({ value, max, className }: { value: number; max: number; className?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className={`h-2.5 overflow-hidden rounded-full bg-muted ${className ?? ""}`}>
      <div className={`h-full rounded-full ${pct >= 100 ? "bg-running" : "bg-changeover"}`} style={{ width: `${pct}%` }} />
    </div>
  );
}
