import { Badge } from "@/components/ui/badge";
import { assignmentStatusMeta, jobStatusMeta, operationStatusMeta, orderStatusMeta, priorityMeta } from "@/lib/planning/meta";
import type { AssignmentStatus, JobPriority, JobStatus, OperationStatus, OrderStatus } from "@/lib/planning/types";

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const m = orderStatusMeta[status];
  return <Badge variant={m.variant} dot>{m.label}</Badge>;
}
export function JobStatusBadge({ status }: { status: JobStatus }) {
  const m = jobStatusMeta[status];
  return <Badge variant={m.variant} dot>{m.label}</Badge>;
}
export function PriorityBadge({ priority }: { priority: JobPriority }) {
  const m = priorityMeta[priority];
  return <Badge variant={m.variant}>{m.label}</Badge>;
}
export function OperationStatusBadge({ status }: { status: OperationStatus }) {
  const m = operationStatusMeta[status] ?? operationStatusMeta.pending;
  return <Badge variant={m.variant}>{m.label}</Badge>;
}
export function AssignmentStatusBadge({ status }: { status: AssignmentStatus }) {
  const m = assignmentStatusMeta[status];
  return <Badge variant={m.variant}>{m.label}</Badge>;
}
export function FlagBadges({ delayed, overdue }: { delayed?: boolean; overdue?: boolean }) {
  return (
    <>
      {overdue && <Badge variant="breakdown">Overdue</Badge>}
      {!overdue && delayed && <Badge variant="pending">Delayed</Badge>}
    </>
  );
}
