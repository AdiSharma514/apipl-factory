"use client";
import { useMemo, useState, useTransition } from "react";
import { KeyRound, Loader2, MoreHorizontal, Pencil, Power, PowerOff, RefreshCw, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ActiveBadge } from "@/components/ui/status-badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { DataTable, type DataColumn } from "@/components/data-table/data-table";
import { FilterSelect, SearchInput } from "@/components/data-table/toolbar";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";
import { formatDate } from "@/lib/utils";
import { createUser, resetUserPassword, setUserActive, updateUser, type UserActionResult } from "./actions";

export interface RoleOption {
  id: string;
  code: string;
  name: string;
  description: string | null;
  rank: number;
}
export interface UserRow {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  role: { id: string; code: string; name: string } | null;
  plant: { code: string; name: string } | null;
}

const PRIVILEGED = ["super_admin", "manager"];

function generatePassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint32Array(12));
  let pw = Array.from(bytes, (b) => chars[b % chars.length]).join("");
  if (!/[0-9]/.test(pw)) pw = pw.slice(0, -1) + "7";
  if (!/[A-Za-z]/.test(pw)) pw = "A" + pw.slice(1);
  return pw;
}

export function UsersView({
  users,
  roles,
  assignableRoles,
  currentUserId,
  isSuperAdmin,
  canManage,
}: {
  users: UserRow[];
  roles: RoleOption[];
  assignableRoles: RoleOption[];
  currentUserId: string;
  isSuperAdmin: boolean;
  canManage: boolean;
}) {
  const live = useRealtimeRefresh(["profiles"]);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [editing, setEditing] = useState<{ user: UserRow | null; key: number } | null>(null);
  const [resetting, setResetting] = useState<UserRow | null>(null);
  const [confirming, setConfirming] = useState<UserRow | null>(null);
  const [pending, startTransition] = useTransition();

  const canEditUser = (u: UserRow) =>
    canManage && u.id !== currentUserId && (isSuperAdmin || !PRIVILEGED.includes(u.role?.code ?? ""));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter && u.role?.id !== roleFilter && !(roleFilter === "none" && !u.role)) return false;
      if (statusFilter === "active" && !u.is_active) return false;
      if (statusFilter === "inactive" && u.is_active) return false;
      return !q || [u.full_name, u.email, u.phone, u.role?.name].some((s) => s?.toLowerCase().includes(q));
    });
  }, [users, search, roleFilter, statusFilter]);

  const columns: DataColumn<UserRow>[] = [
    {
      id: "name",
      header: "User",
      sortValue: (u) => u.full_name,
      cell: (u) => (
        <div className="min-w-0">
          <div className="font-medium text-navy-900">
            {u.full_name}
            {u.id === currentUserId && <span className="ml-2 text-xs font-normal text-muted-foreground">(you)</span>}
          </div>
          <div className="truncate text-xs text-muted-foreground">{u.email}</div>
        </div>
      ),
    },
    {
      id: "role",
      header: "Role",
      sortValue: (u) => u.role?.name ?? "zzz",
      cell: (u) =>
        u.role ? (
          <Badge variant={PRIVILEGED.includes(u.role.code) ? "navy" : "default"}>{u.role.name}</Badge>
        ) : (
          <Badge variant="pending">No role</Badge>
        ),
    },
    { id: "phone", header: "Mobile", hideOnMobile: true, cell: (u) => u.phone ?? <span className="text-muted-foreground/60">—</span> },
    { id: "plant", header: "Plant", hideOnMobile: true, cell: (u) => u.plant?.code ?? "—" },
    { id: "created", header: "Created", hideOnMobile: true, sortValue: (u) => u.created_at, cell: (u) => formatDate(u.created_at) },
    { id: "status", header: "Status", sortValue: (u) => (u.is_active ? 0 : 1), cell: (u) => <ActiveBadge active={u.is_active} /> },
  ];

  function toggle(u: UserRow) {
    startTransition(async () => {
      const res = await setUserActive(u.id, !u.is_active);
      if (res.ok) {
        toast.success(`${u.full_name} ${u.is_active ? "deactivated — sign-in blocked" : "activated"}`);
        setConfirming(null);
      } else toast.error(res.error);
    });
  }

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <SearchInput value={search} onChange={setSearch} placeholder="Search name, email, mobile…" />
          <FilterSelect label="Role" value={roleFilter} onChange={setRoleFilter} options={[...roles.map((r) => ({ value: r.id, label: r.name })), { value: "none", label: "No role" }]} />
          <FilterSelect
            label="Status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
            ]}
          />
        </div>
        <div className="flex items-center justify-between gap-4">
          <LiveIndicator live={live} />
          {canManage && (
            <Button onClick={() => setEditing({ user: null, key: Date.now() })}>
              <UserPlus /> Add user
            </Button>
          )}
        </div>
      </div>

      <DataTable
        rows={filtered}
        columns={columns}
        rowKey={(u) => u.id}
        initialSort={{ id: "name", dir: "asc" }}
        emptyTitle="No users match"
        rowActions={(u) =>
          canEditUser(u) ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="size-8" aria-label="User actions">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setEditing({ user: u, key: Date.now() })}>
                  <Pencil /> Edit details & role
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setResetting(u)}>
                  <KeyRound /> Reset password
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {u.is_active ? (
                  <DropdownMenuItem onSelect={() => setConfirming(u)} className="text-breakdown focus:text-breakdown">
                    <PowerOff className="!text-breakdown" /> Deactivate
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onSelect={() => toggle(u)}>
                    <Power /> Activate
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null
        }
      />

      {!isSuperAdmin && canManage && (
        <p className="mt-3 text-xs text-muted-foreground">As a Manager you can manage Planning, Production and Dispatch users. Super Admin and Manager accounts are managed by a Super Admin.</p>
      )}

      {editing && (
        <UserForm key={editing.key} user={editing.user} roles={assignableRoles} allRoles={roles} onClose={() => setEditing(null)} />
      )}
      {resetting && <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />}

      <Dialog open={!!confirming} onOpenChange={(o) => !o && setConfirming(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Deactivate {confirming?.full_name}?</DialogTitle>
            <DialogDescription>They will be signed out and blocked from signing in. Their records and audit history are kept. You can reactivate them later.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(null)} disabled={pending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => confirming && toggle(confirming)} disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <PowerOff />} Deactivate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function FieldError({ msg }: { msg?: string }) {
  return msg ? <p className="text-xs text-breakdown">{msg}</p> : null;
}

function UserForm({ user, roles, allRoles, onClose }: { user: UserRow | null; roles: RoleOption[]; allRoles: RoleOption[]; onClose: () => void }) {
  const editing = !!user;
  const [values, setValues] = useState({
    email: user?.email ?? "",
    full_name: user?.full_name ?? "",
    phone: user?.phone ?? "",
    role_id: user?.role?.id ?? "",
    password: editing ? "" : generatePassword(),
  });
  const [result, setResult] = useState<UserActionResult | null>(null);
  const [pending, startTransition] = useTransition();
  const set = (k: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValues((v) => ({ ...v, [k]: e.target.value }));
  const fe = result?.fieldErrors ?? {};
  const selectedRole = allRoles.find((r) => r.id === values.role_id);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = editing
        ? await updateUser(user.id, { full_name: values.full_name, phone: values.phone, role_id: values.role_id })
        : await createUser(values);
      setResult(res);
      if (res.ok) {
        toast.success(editing ? "User updated" : "User created", {
          description: editing ? undefined : `Share the temporary password with ${values.full_name} securely.`,
        });
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${user.full_name}` : "Add user"}</DialogTitle>
            <DialogDescription>{editing ? user.email : "The user signs in with this email and the temporary password below."}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            {!editing && (
              <div className="space-y-1.5">
                <Label htmlFor="u-email">Email<span className="text-primary">*</span></Label>
                <Input id="u-email" type="email" value={values.email} onChange={set("email")} autoComplete="off" aria-invalid={!!fe.email || undefined} />
                <FieldError msg={fe.email} />
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="u-name">Full name<span className="text-primary">*</span></Label>
                <Input id="u-name" value={values.full_name} onChange={set("full_name")} aria-invalid={!!fe.full_name || undefined} />
                <FieldError msg={fe.full_name} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="u-phone">Mobile</Label>
                <Input id="u-phone" type="tel" value={values.phone} onChange={set("phone")} aria-invalid={!!fe.phone || undefined} />
                <FieldError msg={fe.phone} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="u-role">Role<span className="text-primary">*</span></Label>
              <NativeSelect id="u-role" value={values.role_id} onChange={set("role_id")} aria-invalid={!!fe.role_id || undefined}>
                <option value="">Select a role…</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </NativeSelect>
              {selectedRole?.description && <p className="text-xs text-muted-foreground">{selectedRole.description}</p>}
              <FieldError msg={fe.role_id} />
            </div>
            {!editing && (
              <div className="space-y-1.5">
                <Label htmlFor="u-pw">Temporary password<span className="text-primary">*</span></Label>
                <div className="flex gap-2">
                  <Input id="u-pw" value={values.password} onChange={set("password")} className="font-mono" autoComplete="new-password" aria-invalid={!!fe.password || undefined} />
                  <Button type="button" variant="outline" size="icon" onClick={() => setValues((v) => ({ ...v, password: generatePassword() }))} aria-label="Generate password">
                    <RefreshCw />
                  </Button>
                </div>
                <FieldError msg={fe.password} />
                <p className="text-xs text-muted-foreground">At least 10 characters with letters and numbers. Copy it now; it is not shown again.</p>
              </div>
            )}
            {result && !result.ok && (
              <p role="alert" className="rounded-md border border-breakdown/20 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">
                {result.error}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" />}
              {editing ? "Save changes" : "Create user"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const [pw, setPw] = useState(generatePassword);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await resetUserPassword(user.id, pw);
      if (res.ok) {
        toast.success(`Password reset for ${user.full_name}`, { description: "Share the new password with them securely." });
        onClose();
      } else setError(res.error ?? "Could not reset password");
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <DialogHeader>
            <DialogTitle>Reset password</DialogTitle>
            <DialogDescription>
              {user.full_name} · {user.email}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2">
            <Label htmlFor="rp">New password</Label>
            <div className="flex gap-2">
              <Input id="rp" value={pw} onChange={(e) => setPw(e.target.value)} className="font-mono" autoComplete="new-password" />
              <Button type="button" variant="outline" size="icon" onClick={() => setPw(generatePassword())} aria-label="Generate password">
                <RefreshCw />
              </Button>
            </div>
            {error && <p className="text-sm text-breakdown">{error}</p>}
            <p className="text-xs text-muted-foreground">The reset is recorded in the audit log.</p>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="animate-spin" /> : <KeyRound />} Reset password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
