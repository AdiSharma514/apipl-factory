"use client";
import { Fragment, useOptimistic, useTransition } from "react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { setRolePermission } from "./actions";

interface Role { id: string; code: string; name: string }
interface Permission { id: string; code: string; module: string; description: string; sort_order: number }

export function PermissionMatrix({ roles, permissions, grants, canEdit }: { roles: Role[]; permissions: Permission[]; grants: string[]; canEdit: boolean }) {
  const [optimistic, apply] = useOptimistic(new Set(grants), (state: Set<string>, change: { key: string; on: boolean }) => {
    const next = new Set(state);
    if (change.on) next.add(change.key);
    else next.delete(change.key);
    return next;
  });
  const [, startTransition] = useTransition();

  const modules = [...new Set(permissions.map((p) => p.module))];

  function toggle(role: Role, perm: Permission, on: boolean) {
    startTransition(async () => {
      apply({ key: `${role.id}:${perm.id}`, on });
      const res = await setRolePermission(role.id, perm.id, on);
      if (!res.ok) toast.error(res.error);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Roles & permissions</CardTitle>
        <CardDescription>
          Enforced in the database for every request. Super Admin always has every permission. Phase 2 permissions are pre-configured for upcoming modules.
          {!canEdit && " Only a Super Admin can change this matrix."}
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0 pt-4">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-y bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="sticky left-0 bg-muted px-4 py-2 text-left font-semibold">Permission</th>
                {roles.map((r) => (
                  <th key={r.id} className="px-3 py-2 text-center font-semibold">
                    {r.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {modules.map((m) => (
                <Fragment key={m}>
                  <tr className="bg-muted/25">
                    <td colSpan={roles.length + 1} className="sticky left-0 px-4 pb-1 pt-3 text-xs font-semibold text-navy-900">
                      {m}
                    </td>
                  </tr>
                  {permissions
                    .filter((p) => p.module === m)
                    .map((p) => (
                      <tr key={p.id} className="border-b last:border-0 hover:bg-muted/30">
                        <td className="sticky left-0 bg-card px-4 py-2">
                          <div>{p.description}</div>
                          <div className="font-mono text-[11px] text-muted-foreground">{p.code}</div>
                        </td>
                        {roles.map((r) => {
                          const superAdmin = r.code === "super_admin";
                          const checked = superAdmin || optimistic.has(`${r.id}:${p.id}`);
                          return (
                            <td key={r.id} className="px-3 py-2 text-center">
                              <Checkbox
                                checked={checked}
                                disabled={!canEdit || superAdmin}
                                onCheckedChange={(v) => toggle(r, p, v === true)}
                                aria-label={`${r.name}: ${p.description}`}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
