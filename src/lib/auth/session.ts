import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { PermissionCode } from "@/lib/permissions";

export interface SessionContext {
  userId: string;
  email: string;
  fullName: string;
  isActive: boolean;
  role: { id: string; code: string; name: string } | null;
  plant: { id: string; code: string; name: string } | null;
  permissions: Set<string>;
  isSuperAdmin: boolean;
  environment: string;
  can: (code: PermissionCode) => boolean;
}

/**
 * Loads the signed-in user, profile, role and effective permissions once per
 * request (React cache). Permissions come from the database function
 * get_my_permissions(), the same logic RLS uses.
 */
export const getSessionContext = cache(async (): Promise<SessionContext | null> => {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  if (!claims?.sub) return null;

  const [{ data: profile }, { data: perms }, { data: env }] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, email, full_name, is_active, role:roles!profiles_role_id_fkey(id, code, name), plant:plants!profiles_plant_id_fkey(id, code, name)")
      .eq("id", claims.sub)
      .maybeSingle(),
    supabase.rpc("get_my_permissions"),
    supabase.from("application_settings").select("value").eq("key", "app.environment").is("plant_id", null).maybeSingle(),
  ]);

  const permissions = new Set<string>(((perms as string[] | null) ?? []).map(String));
  const role = (profile?.role as unknown as SessionContext["role"]) ?? null;

  return {
    userId: claims.sub,
    email: profile?.email ?? (claims.email as string) ?? "",
    fullName: profile?.full_name || (claims.email as string) || "User",
    isActive: profile?.is_active ?? false,
    role,
    plant: (profile?.plant as unknown as SessionContext["plant"]) ?? null,
    permissions,
    isSuperAdmin: role?.code === "super_admin" && (profile?.is_active ?? false),
    environment: typeof env?.value === "string" ? env.value : "production",
    can: (code) => permissions.has(code),
  };
});

export async function requireSession(): Promise<SessionContext> {
  const ctx = await getSessionContext();
  if (!ctx) redirect("/login");
  return ctx;
}

/** Server-side page guard. RLS would return nothing anyway; this gives a clear message. */
export async function requirePermission(code: PermissionCode): Promise<SessionContext> {
  const ctx = await requireSession();
  if (!ctx.can(code)) redirect(`/no-access?need=${encodeURIComponent(code)}`);
  return ctx;
}
