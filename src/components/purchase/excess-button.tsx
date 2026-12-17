"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/fg/form-dialog";
import { approveExcessReceipt } from "@/app/(app)/purchase/actions";

/** Approver allows a supplier to deliver more than the PO quantity on one line. */
export function ExcessButton({ poItemId, label }: { poItemId: string; label: string }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Allow extra</Button>
      <FormDialog open={open} onOpenChange={setOpen} title={`Allow extra quantity — ${label}`} successMessage="Extra quantity allowed"
        description="The store can then receive up to this much above the ordered quantity on this line."
        fields={[{ name: "extra", label: "Extra quantity", type: "number", required: true, min: 0.001 }, { name: "reason", label: "Reason", type: "textarea", required: true }]}
        onSubmit={async (v) => { const r = await approveExcessReceipt(poItemId, Number(v.extra), v.reason); if (r.ok) router.refresh(); return r; }} />
    </>
  );
}
