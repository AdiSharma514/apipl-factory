"use client";
import { useState, useTransition } from "react";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveCompanySettings } from "./actions";

const FIELDS = [
  { key: "company.name", label: "Company name" },
  { key: "company.short_name", label: "Short name (branding)" },
  { key: "company.gstin", label: "Company GSTIN" },
  { key: "company.address", label: "Registered address", textarea: true },
] as const;

export function CompanySettingsForm({ initial, canEdit }: { initial: Record<string, string>; canEdit: boolean }) {
  const [values, setValues] = useState(() => Object.fromEntries(FIELDS.map((f) => [f.key, initial[f.key] ?? ""])));
  const [pending, startTransition] = useTransition();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Company</CardTitle>
        <CardDescription>
          Time zone: {initial["app.timezone"] ?? "Asia/Kolkata"} · Environment: {initial["app.environment"] ?? "production"}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            startTransition(async () => {
              const res = await saveCompanySettings(values);
              if (res.ok) toast.success("Settings saved");
              else toast.error(res.error);
            });
          }}
        >
          {FIELDS.map((f) => (
            <div key={f.key} className={"textarea" in f ? "space-y-1.5 sm:col-span-2" : "space-y-1.5"}>
              <Label htmlFor={f.key}>{f.label}</Label>
              {"textarea" in f ? (
                <Textarea id={f.key} value={values[f.key]} disabled={!canEdit} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} rows={2} />
              ) : (
                <Input id={f.key} value={values[f.key]} disabled={!canEdit} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
              )}
            </div>
          ))}
          {canEdit ? (
            <div className="sm:col-span-2">
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="animate-spin" /> : <Save />} Save settings
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground sm:col-span-2">Only a Super Admin can change settings.</p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
