import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { P } from "@/lib/permissions";
import { UsersView, type UserRow, type RoleOption } from "./users-view";

export const metadata: Metadata = { title: "User Management" };

export default async function UsersPage() {
  const ctx = await requirePermission(P.usersView);
  const supabase = await createClient();
  const [{ data: users, error }, { data: roles }] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, email, full_name, phone, is_active, created_at, updated_at, role:roles!profiles_role_id_fkey(id, code, name), plant:plants!profiles_plant_id_fkey(code, name)")
      .order("full_name"),
    supabase.from("roles").select("id, code, name, description, rank").order("rank"),
  ]);

  const assignable = (roles ?? []).filter((r) => ctx.isSuperAdmin || !["super_admin", "manager"].includes(r.code));

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        eyebrow="Administration"
        title="User Management"
        description="Create logins, assign roles and control access. Deactivated users cannot sign in; their history is kept."
      />
      {error ? (
        <div className="rounded-lg border border-breakdown/30 bg-breakdown-bg p-4 text-sm text-breakdown">{error.message}</div>
      ) : (
        <UsersView
          users={(users ?? []) as unknown as UserRow[]}
          roles={(roles ?? []) as RoleOption[]}
          assignableRoles={assignable as RoleOption[]}
          currentUserId={ctx.userId}
          isSuperAdmin={ctx.isSuperAdmin}
          canManage={ctx.can(P.usersManage)}
        />
      )}
    </div>
  );
}
