import { Badge } from "./badge";

/**
 * Machine status colours (Phase 3 specification):
 * Running green · Idle grey · Planned blue · Changeover orange · Breakdown red ·
 * Maintenance purple · Stopped dark grey
 */
const machineStatusMeta = {
  running: { label: "Running", variant: "running" },
  idle: { label: "Idle", variant: "idle" },
  planned: { label: "Planned", variant: "maintenance" },
  changeover: { label: "Changeover", variant: "changeover" },
  breakdown: { label: "Breakdown", variant: "breakdown" },
  maintenance: { label: "Maintenance", variant: "service" },
  stopped: { label: "Stopped", variant: "stopped" },
} as const;

export type MachineStatus = keyof typeof machineStatusMeta;

export function MachineStatusBadge({ status, className }: { status: MachineStatus | string; className?: string }) {
  const meta = machineStatusMeta[status as MachineStatus] ?? machineStatusMeta.idle;
  return (
    <Badge variant={meta.variant} dot className={className}>
      {meta.label}
    </Badge>
  );
}

export function ActiveBadge({ active }: { active: boolean }) {
  return active ? (
    <Badge variant="running" dot>
      Active
    </Badge>
  ) : (
    <Badge variant="idle" dot>
      Inactive
    </Badge>
  );
}

export { machineStatusMeta };
