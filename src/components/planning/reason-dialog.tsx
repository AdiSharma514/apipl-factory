"use client";
import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/planning/types";

/** Confirmation dialog for important actions, optionally requiring a reason that is stored in the change log. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  destructive,
  reason = "optional",
  reasonLabel = "Reason",
  onConfirm,
  successMessage,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  reason?: "required" | "optional" | "none";
  reasonLabel?: string;
  onConfirm: (reason: string) => Promise<ActionResult>;
  successMessage?: string;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit() {
    if (reason === "required" && text.trim().length < 3) {
      setError("Please enter a reason (at least 3 characters).");
      return;
    }
    start(async () => {
      const res = await onConfirm(text.trim());
      if (res.ok) {
        if (successMessage) toast.success(successMessage);
        setText("");
        setError(null);
        onOpenChange(false);
      } else setError(res.error ?? "Could not complete the action.");
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {(reason !== "none" || error) && (
          <DialogBody className="space-y-2">
            {reason !== "none" && (
              <>
                <Label htmlFor="reason">
                  {reasonLabel}
                  {reason === "required" && <span className="text-primary">*</span>}
                </Label>
                <Textarea id="reason" value={text} onChange={(e) => setText(e.target.value)} rows={3} autoFocus />
              </>
            )}
            {error && <p role="alert" className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
          </DialogBody>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button variant={destructive ? "destructive" : "default"} onClick={submit} disabled={pending}>
            {pending && <Loader2 className="animate-spin" />} {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
