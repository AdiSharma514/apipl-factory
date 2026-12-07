import { Badge } from "./badge";

const machineStatusMeta = {
  running: { label: "Running", variant: "running" },
  idle: { label: "Idle", variant: "idle" },
  breakdown: { label: "Breakdown", variant: "breakdown" },
  maintenance: { label: "Maintenance", variant: "maintenance" },
} as const;

export type MachineStatus = keyof typeof machineStatusMeta;

export function MachineStatusBadge({ status }: { status: MachineStatus }) {
  const meta = machineStatusMeta[status] ?? machineStatusMeta.idle;
  return (
    <Badge variant={meta.variant} dot>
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
