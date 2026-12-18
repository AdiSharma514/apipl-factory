"use client";
import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Pencil, RotateCcw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ReasonDialog } from "@/components/planning/reason-dialog";
import type { OrderStatus } from "@/lib/planning/types";
import { setOrderStatus } from "../../actions";

export function OrderActions({ orderId, status, hasJobs, canEdit, canApprove, approveHref }: { orderId: string; status: OrderStatus; hasJobs: boolean; canEdit: boolean; canApprove: boolean; approveHref?: string }) {
  const [dialog, setDialog] = useState<null | "confirm" | "draft" | "cancel">(null);
  return (
    <>
      {canEdit && (
        <Button asChild variant="outline"><Link href={`/planning/orders/${orderId}/edit`}><Pencil /> Edit</Link></Button>
      )}
      {approveHref && <Button asChild variant="outline"><Link href={approveHref}>Sales view</Link></Button>}
      {canApprove && status === "draft" && (approveHref
        ? <Button asChild><Link href={approveHref}><CheckCircle2 /> Review &amp; approve</Link></Button>
        : <Button onClick={() => setDialog("confirm")}><CheckCircle2 /> Confirm order</Button>)}
      {canApprove && status === "confirmed" && !hasJobs && <Button variant="outline" onClick={() => setDialog("draft")}><RotateCcw /> Back to draft</Button>}
      {canApprove && !["completed", "cancelled"].includes(status) && (
        <Button variant="outline" className="text-breakdown" onClick={() => setDialog("cancel")}><XCircle /> Cancel order</Button>
      )}

      <ReasonDialog
        open={dialog === "confirm"} onOpenChange={(o) => !o && setDialog(null)}
        title="Approve this order?" description="The order is checked (customer, specification, price, delivery date, credit limit) and becomes available for production planning."
        reason="none" confirmLabel="Confirm order" successMessage="Order confirmed"
        onConfirm={() => setOrderStatus(orderId, "confirmed")}
      />
      <ReasonDialog
        open={dialog === "draft"} onOpenChange={(o) => !o && setDialog(null)}
        title="Return order to draft?" reason="required" confirmLabel="Return to draft" successMessage="Order returned to draft"
        onConfirm={(r) => setOrderStatus(orderId, "draft", r)}
      />
      <ReasonDialog
        open={dialog === "cancel"} onOpenChange={(o) => !o && setDialog(null)} destructive
        title="Cancel this order?" description="Jobs that have not started are cancelled and their machine schedules released. This cannot be undone."
        reason="required" confirmLabel="Cancel order" successMessage="Order cancelled"
        onConfirm={(r) => setOrderStatus(orderId, "cancelled", r)}
      />
    </>
  );
}
