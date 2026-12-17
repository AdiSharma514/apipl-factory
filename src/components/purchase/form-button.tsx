"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { FormDialog, type FormField } from "@/components/fg/form-dialog";

const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

/** Button that opens a small form and sends the values (plus fixed `extra` values) to a server action. */
export function FormButton({ label, title, description, fields, action, extra, success, variant = "outline", size = "sm", idempotent }: {
  label: string; title?: string; description?: string; fields: FormField[];
  action: (v: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>; extra?: Record<string, unknown>; success?: string;
  variant?: "default" | "outline" | "ghost" | "destructive"; size?: "sm" | "default"; idempotent?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [req, setReq] = useState(uid());
  const router = useRouter();
  return (
    <>
      <Button variant={variant} size={size} onClick={() => { setReq(uid()); setOpen(true); }}>{label}</Button>
      <FormDialog open={open} onOpenChange={setOpen} title={title ?? label} description={description} fields={fields} successMessage={success ?? "Saved"}
        onSubmit={async (v) => { const r = await action({ ...extra, ...v, ...(idempotent ? { client_request_id: req } : {}) }); if (r.ok) router.refresh(); return r; }} />
    </>
  );
}
