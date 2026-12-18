"use client";
import { useState, useTransition } from "react";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchSelect } from "@/components/ui/search-select";
import { Textarea } from "@/components/ui/textarea";
import type { FieldDef, MasterConfig } from "@/lib/masters/types";
import { masterConfigs, type MasterKey } from "@/lib/masters/configs";
import { saveMasterRecord } from "@/app/(app)/masters/actions";
import { cn } from "@/lib/utils";

export type LookupOptions = Partial<Record<string, { value: string; label: string; hint?: string; keywords?: string; inactive?: boolean }[]>>;

function toFormValue(field: FieldDef, v: unknown): string {
  if (v === null || v === undefined) return "";
  if (field.type === "time" && typeof v === "string") return v.slice(0, 5);
  return String(v);
}

function defaults(config: MasterConfig): Record<string, string> {
  const d: Record<string, string> = {};
  for (const f of config.fields) {
    d[f.name] = f.type === "select" && f.required && f.options?.length ? f.options[0].value : "";
  }
  if (config.key === "products") Object.assign(d, { ply: "5", product_type: "box", dimension_unit: "mm" });
  return d;
}

export function MasterForm({
  moduleKey,
  record,
  open,
  onOpenChange,
  lookups,
}: {
  moduleKey: MasterKey;
  record: Record<string, unknown> | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lookups: LookupOptions;
}) {
  const config = masterConfigs[moduleKey];
  const editing = !!record;
  const [values, setValues] = useState<Record<string, string>>(() =>
    record ? Object.fromEntries(config.fields.map((f) => [f.name, toFormValue(f, record[f.name])])) : defaults(config),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function set(name: string, value: string) {
    setValues((v) => ({ ...v, [name]: value }));
    if (errors[name]) setErrors((e) => ({ ...e, [name]: "" }));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = config.schema.safeParse(values);
    if (!parsed.success) {
      const fe: Record<string, string> = {};
      for (const i of parsed.error.issues) fe[String(i.path[0])] ??= i.message;
      setErrors(fe);
      setFormError("Please correct the highlighted fields.");
      return;
    }
    startTransition(async () => {
      const res = await saveMasterRecord(moduleKey, (record?.id as string) ?? null, values);
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {});
        setFormError(res.error ?? "Could not save.");
        return;
      }
      toast.success(`${config.singular} ${editing ? "updated" : "created"}`, {
        description: String(values[config.nameField] ?? "").trim(),
      });
      onOpenChange(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-3xl">
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${config.singular.toLowerCase()}` : `New ${config.singular.toLowerCase()}`}</DialogTitle>
            <DialogDescription>
              {editing ? `${String(record?.[config.nameField] ?? "")} · changes are recorded in the audit log` : "Fields marked * are required."}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-3">
              {config.fields.filter((f) => !(editing && f.createOnly)).map((f) => (
                <FieldRow key={f.name} field={f} value={values[f.name] ?? ""} error={errors[f.name]} onChange={(v) => set(f.name, v)} lookups={lookups} />
              ))}
            </div>
            {formError && (
              <p role="alert" className="mt-5 rounded-md border border-breakdown/20 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">
                {formError}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <Save />}
              {editing ? "Save changes" : `Create ${config.singular.toLowerCase()}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FieldRow({
  field: f,
  value,
  error,
  onChange,
  lookups,
}: {
  field: FieldDef;
  value: string;
  error?: string;
  onChange: (v: string) => void;
  lookups: LookupOptions;
}) {
  const id = `f-${f.name}`;
  const span = f.span === 3 ? "sm:col-span-3" : f.span === 2 ? "sm:col-span-2" : "";
  const common = {
    id,
    name: f.name,
    "aria-invalid": !!error || undefined,
    "aria-describedby": error ? `${id}-err` : f.help ? `${id}-help` : undefined,
  };

  let control: React.ReactNode;
  if (f.type === "textarea") {
    control = <Textarea {...common} value={value} onChange={(e) => onChange(e.target.value)} rows={2} placeholder={f.placeholder} />;
  } else if (f.type === "select") {
    const opts = f.lookup
      ? (lookups[f.lookup] ?? []).filter((o) => !o.inactive || o.value === value)
      : (f.options ?? []);
    control = f.lookup ? (
      <SearchSelect id={id} name={f.name} aria-invalid={!!error || undefined} aria-label={f.label} value={value} onChange={onChange} allowClear={!f.required}
        placeholder={f.required ? "Select…" : "— None —"} options={opts.map((o) => ({ value: o.value, label: `${o.label}${"inactive" in o && o.inactive ? " (inactive)" : ""}`, hint: o.hint, keywords: o.keywords }))} />
    ) : (
      <NativeSelect {...common} value={value} onChange={(e) => onChange(e.target.value)}>
        {!f.required && <option value="">— None —</option>}
        {f.required && f.lookup && <option value="">Select…</option>}
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
            {"inactive" in o && o.inactive ? " (inactive)" : ""}
          </option>
        ))}
      </NativeSelect>
    );
  } else {
    const type = f.type === "code" ? "text" : f.type;
    control = (
      <Input
        {...common}
        type={type}
        inputMode={f.type === "number" ? "decimal" : f.type === "tel" ? "tel" : undefined}
        step={f.step}
        value={value}
        onChange={(e) => onChange(f.type === "code" ? e.target.value.toUpperCase() : e.target.value)}
        placeholder={f.placeholder}
        className={cn(f.type === "code" && "font-mono uppercase")}
        autoComplete="off"
      />
    );
  }

  return (
    <>
      {f.section && (
        <div className="col-span-full -mb-1 mt-2 border-b pb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground first:mt-0">
          {f.section}
        </div>
      )}
      <div className={cn("space-y-1.5", span)}>
        <Label htmlFor={id}>
          {f.label}
          {f.required && <span className="text-primary">*</span>}
        </Label>
        {control}
        {error ? (
          <p id={`${id}-err`} className="text-xs text-breakdown">
            {error}
          </p>
        ) : f.help ? (
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            {f.help}
          </p>
        ) : null}
      </div>
    </>
  );
}
