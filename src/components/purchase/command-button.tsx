"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/fg/form-dialog";

type Result = { ok: boolean; error?: string };

/**
 * A button that runs one database command (a bound server action).
 * With `reason`, a short form asks for remarks first (required when the command needs a reason).
 */
export function CommandButton({ label, run, reason, confirm, variant = "outline", size = "sm", success, icon }: {
  label: string; run: (remarks?: string) => Promise<Result>;
  reason?: { label: string; required?: boolean; help?: string }; confirm?: string;
  variant?: "default" | "outline" | "ghost" | "destructive" | "secondary"; size?: "sm" | "default"; success?: string; icon?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  const go = () => {
    if (reason || confirm) { setOpen(true); return; }
    start(async () => {
      let r: Result;
      try { r = await run(); } catch { r = { ok: false, error: "No connection — please try again." }; }
      if (r.ok) { toast.success(success ?? "Done"); router.refresh(); } else toast.error(r.error ?? "Could not complete.");
    });
  };
  return (
    <>
      <Button variant={variant} size={size} onClick={go} disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : icon}{label}</Button>
      {(reason || confirm) && (
        <FormDialog open={open} onOpenChange={setOpen} title={label} description={confirm} destructive={variant === "destructive"} confirmLabel={label}
          successMessage={success ?? "Done"}
          fields={reason ? [{ name: "remarks", label: reason.label, type: "textarea", required: reason.required, help: reason.help }] : []}
          onSubmit={async (v) => { const r = await run(v.remarks || undefined); if (r.ok) router.refresh(); return r; }} />
      )}
    </>
  );
}
