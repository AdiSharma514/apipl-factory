"use client";
import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CalendarPlus, MoreHorizontal, Route, Shuffle, Timer, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MachineStatusBadge, type MachineStatus } from "@/components/ui/status-badge";
import { AssignDialog, type AssignDialogState } from "@/components/planning/assign-dialog";
import { OperationStatusBadge } from "@/components/planning/badges";
import { ReasonDialog } from "@/components/planning/reason-dialog";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { inputSourceMeta } from "@/lib/planning/meta";
import { fmtIst } from "@/lib/planning/time";
import type { JobOperationRow, JobStatus, MachineOption, OperatorOption } from "@/lib/planning/types";
import { formatNumber } from "@/lib/utils";
import { unassignOperation } from "../../actions";

export function JobOperations({
  jobId, jobStatus, operations, machines, operators, canManage, canAllocate, canApprove,
}: {
  jobId: string; jobStatus: JobStatus; operations: JobOperationRow[];
  machines: (MachineOption & { capacity: number | null; capacity_basis: string | null })[];
  operators: OperatorOption[]; canManage: boolean; canAllocate: boolean; canApprove: boolean;
}) {
  useRealtimeRefresh(["job_operations", "machine_assignments"]);
  const [dialog, setDialog] = useState<AssignDialogState | null>(null);
  const [removing, setRemoving] = useState<JobOperationRow | null>(null);
  const active = operations.filter((o) => o.status !== "cancelled");
  const cancelled = operations.filter((o) => o.status === "cancelled");
  const schedulable = (o: JobOperationRow) => canAllocate && ["pending", "ready"].includes(o.status) && jobStatus !== "on_hold";

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2"><Route className="size-4" /> Production route & machine schedule</CardTitle>
        {canManage && <Button asChild size="sm" variant="outline"><Link href={`/planning/jobs/${jobId}/route`}>Edit route</Link></Button>}
      </CardHeader>
      <CardContent className="space-y-4">
        {active.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            {active.map((o, i) => (
              <span key={o.id} className="flex items-center gap-1.5">
                <span className={`rounded-md border px-2 py-1 ${o.machine_code ? "border-maintenance/40 bg-maintenance-bg" : o.is_mandatory ? "border-dashed border-pending bg-pending-bg/40" : "border-dashed"}`}>
                  <span className="mr-1 text-xs text-muted-foreground">{o.operation_sequence}</span>{o.process_name}
                  {o.machine_code && <span className="ml-1 text-[11px] text-maintenance">{o.machine_name ?? o.machine_code}</span>}
                </span>
                {i < active.length - 1 && <ArrowRight className="size-3.5 text-muted-foreground" />}
              </span>
            ))}
          </div>
        )}
        {active.length === 0 ? (
          <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
            No route yet. {canManage && <Link href={`/planning/jobs/${jobId}/route`} className="font-medium text-primary hover:underline">Open the route builder</Link>}
          </div>
        ) : (
          <div className="overflow-hidden rounded-md border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>#</TableHead><TableHead>Process</TableHead><TableHead className="hidden md:table-cell">Input</TableHead>
                  <TableHead className="text-right">Qty</TableHead><TableHead>Machine / Operator</TableHead><TableHead>Schedule (IST)</TableHead>
                  <TableHead>Status</TableHead><TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {active.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell className="tabular-nums">{o.operation_sequence}</TableCell>
                    <TableCell>
                      <div className="font-medium"><Link href={`/production/operations/${o.id}`} className="hover:underline">{o.process_name}</Link>{!o.is_mandatory && <Badge variant="outline" className="ml-1.5">Optional</Badge>}</div>
                      {o.instructions && <div className="max-w-[16rem] truncate text-xs text-muted-foreground" title={o.instructions}>{o.instructions}</div>}
                    </TableCell>
                    <TableCell className="hidden text-xs md:table-cell">{inputSourceMeta[o.input_source].short}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(o.planned_quantity, 0)}{Number(o.accepted_quantity) > 0 && <div className="text-xs text-running">{formatNumber(o.accepted_quantity, 0)} accepted</div>}</TableCell>
                    <TableCell>
                      {o.machine_code ? (
                        <div>
                          <div className="flex items-center gap-1.5"><span className="text-[13px] font-medium">{o.machine_name ?? o.machine_code}</span>{o.machine_status && <MachineStatusBadge status={o.machine_status as MachineStatus} />}</div>
                          <div className="text-xs text-muted-foreground">{o.operator_name ?? "No operator"}</div>
                        </div>
                      ) : <span className={`text-xs ${o.is_mandatory ? "text-pending" : "text-muted-foreground"}`}>Not assigned</span>}
                    </TableCell>
                    <TableCell className="text-xs">
                      {o.scheduled_start_at ? <>{fmtIst(o.scheduled_start_at)}<br />→ {fmtIst(o.scheduled_end_at)}{o.allow_overlap && <Badge variant="pending" className="ml-1">overlap</Badge>}</> : "—"}
                      {o.sequence_issue && <div><Badge variant="pending" title="Starts before an earlier route step">Out of sequence</Badge></div>}
                    </TableCell>
                    <TableCell><OperationStatusBadge status={o.status} /></TableCell>
                    <TableCell className="text-right">
                      {schedulable(o) && !o.assignment_id && (
                        <Button size="sm" onClick={() => setDialog({ mode: "assign", operationId: o.id, start: o.planned_start_at, end: o.planned_end_at })}>
                          <CalendarPlus /> Assign
                        </Button>
                      )}
                      {schedulable(o) && o.assignment_id && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="size-8" aria-label="Schedule actions"><MoreHorizontal /></Button></DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => setDialog({ mode: "reschedule", assignmentId: o.assignment_id!, operationId: o.id, machineId: o.machine_id!, operatorId: o.operator_id, start: o.scheduled_start_at, end: o.scheduled_end_at })}>
                              <Timer /> Reschedule
                            </DropdownMenuItem>
                            {canApprove && (
                              <DropdownMenuItem onSelect={() => setDialog({ mode: "reassign", assignmentId: o.assignment_id!, operationId: o.id, machineId: "", operatorId: o.operator_id, start: o.scheduled_start_at, end: o.scheduled_end_at })}>
                                <Shuffle /> Reassign to another machine
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem onSelect={() => setRemoving(o)} className="text-breakdown focus:text-breakdown"><Trash2 className="!text-breakdown" /> Remove assignment</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {cancelled.length > 0 && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">{cancelled.length} operation(s) removed after planning (kept for history)</summary>
            <ul className="mt-1 list-disc pl-5">{cancelled.map((o) => <li key={o.id}>{o.process_name} (was step {o.operation_sequence})</li>)}</ul>
          </details>
        )}
      </CardContent>

      <AssignDialog
        state={dialog}
        onClose={() => setDialog(null)}
        machines={machines}
        operators={operators}
        operations={active.map((o) => ({ id: o.id, label: `${o.job_number} · ${o.operation_sequence}. ${o.process_name}`, process_id: o.process_id, quantity: o.planned_quantity }))}
        canApprove={canApprove}
      />
      <ReasonDialog
        open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} reason="required" destructive
        title={`Remove the ${removing?.machine_name ?? "machine"} assignment?`}
        description="The schedule slot is released. If the job was planned, it goes back to Ready for Planning."
        confirmLabel="Remove" successMessage="Assignment removed"
        onConfirm={(r) => unassignOperation(removing!.assignment_id!, r)}
      />
    </Card>
  );
}
