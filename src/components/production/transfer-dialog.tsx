"use client";
import { useEffect, useState, useTransition } from "react";
import { ArrowRight, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { transferWip } from "@/app/(app)/production/actions";
import { qty } from "@/lib/production/meta";
import { newRequestId, safeCall } from "@/lib/production/request";

export interface RouteStep {
  id: string;
  operation_sequence: number;
  process_name: string;
  is_mandatory: boolean;
  status: string;
  input_source: string;
}

export interface TransferSource {
  id: string;
  job_number: string;
  operation_sequence: number;
  process_name: string;
  output_balance: number;
}

/** Move accepted WIP from one operation to a later operation of the same job (partial quantities allowed). */
export function TransferDialog({
  open, onOpenChange, source, route, canApprove,
}: {
  open: boolean; onOpenChange: (o: boolean) => void; source: TransferSource | null; route: RouteStep[]; canApprove: boolean;
}) {
  const [toId, setToId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [remarks, setRemarks] = useState("");
  const [exception, setException] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [network, setNetwork] = useState(false);
  const [requestId, setRequestId] = useState(newRequestId);
  const [pending, start] = useTransition();

  const later = source ? route.filter((o) => o.operation_sequence > source.operation_sequence && !["cancelled", "skipped"].includes(o.status)) : [];
  const allowed = later.filter((o) => o.status !== "completed" && o.input_source === "previous_operation");

  useEffect(() => {
    if (!open || !source) return;
    setToId(allowed[0]?.id ?? ""); setQuantity(String(source.output_balance ?? "")); setRemarks(""); setException("");
    setError(null); setNetwork(false); setRequestId(newRequestId());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, source?.id]);

  if (!source) return null;
  const dest = later.find((o) => o.id === toId);
  const skipped = dest ? later.filter((o) => o.operation_sequence < dest.operation_sequence && o.is_mandatory) : [];
  const q = Number(quantity);

  function submit() {
    if (!toId) { setError("Choose where the WIP goes."); return; }
    if (!(q > 0)) { setError("Enter a quantity greater than zero."); return; }
    if (q > Number(source!.output_balance)) { setError(`Only ${qty(source!.output_balance)} is available.`); return; }
    if (skipped.length && !canApprove) { setError("This skips a mandatory operation. Only a manager can approve that."); return; }
    if (skipped.length && exception.trim().length < 3) { setError("Give the reason for skipping the mandatory operation."); return; }
    setError(null);
    start(async () => {
      const res = await safeCall(() => transferWip({
        from_operation_id: source!.id, to_operation_id: toId, quantity: q, remarks, exception_reason: skipped.length ? exception : undefined, client_request_id: requestId,
      }));
      if (res.ok) {
        toast.success(`${res.data?.transfer_number}: ${qty(q)} moved to ${res.data?.to_label}${res.data?.duplicate_request ? " (already saved)" : ""}`);
        onOpenChange(false);
      } else {
        setNetwork(!!res.network);
        setError(res.error ?? "Transfer failed.");
        if (!res.network) setRequestId(newRequestId());
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Transfer WIP — {source.job_number}</DialogTitle>
          <DialogDescription>From {source.operation_sequence}. {source.process_name}: <b>{qty(source.output_balance)}</b> accepted and waiting. Rejected quantity is never transferred.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {later.length === 0 ? <p className="text-sm text-muted-foreground">This is the last operation of the route.</p> : (
            <div className="space-y-1.5">
              <Label htmlFor="to">To operation</Label>
              <NativeSelect id="to" value={toId} onChange={(e) => setToId(e.target.value)}>
                {later.map((o) => {
                  const ok = allowed.includes(o);
                  return <option key={o.id} value={o.id} disabled={!ok}>{o.operation_sequence}. {o.process_name}{o.is_mandatory ? "" : " (optional)"}{!ok ? (o.status === "completed" ? " — completed" : " — takes stock / independent input") : ""}</option>;
                })}
              </NativeSelect>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="tq">Quantity<span className="text-primary">*</span></Label>
            <div className="flex gap-2">
              <Input id="tq" type="number" inputMode="decimal" min={0} step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="h-11 text-lg tabular-nums" />
              <Button type="button" variant="outline" className="h-11" onClick={() => setQuantity(String(source.output_balance))}>All</Button>
            </div>
            {q > 0 && q <= Number(source.output_balance) && <p className="text-xs text-muted-foreground">{qty(Number(source.output_balance) - q)} will remain at {source.process_name}.</p>}
          </div>
          {skipped.length > 0 && (
            <div className="space-y-1.5 rounded-md border border-pending/50 bg-pending-bg/50 p-3">
              <p className="text-sm font-medium text-pending">Skips mandatory: {skipped.map((s) => `${s.operation_sequence}. ${s.process_name}`).join(", ")}</p>
              {canApprove ? (
                <>
                  <Label htmlFor="exc">Manager exception — reason<span className="text-primary">*</span></Label>
                  <Textarea id="exc" rows={2} value={exception} onChange={(e) => setException(e.target.value)} />
                </>
              ) : <p className="text-xs">Only a manager can approve skipping a mandatory stage.</p>}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="trm">Remarks</Label>
            <Textarea id="trm" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </div>
          {error && <p role="alert" className="rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={pending || later.length === 0}>
            {pending ? <Loader2 className="animate-spin" /> : network ? <RotateCcw /> : <ArrowRight />} {network ? "Try again" : "Transfer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
