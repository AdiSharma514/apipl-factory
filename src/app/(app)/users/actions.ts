"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionContext } from "@/lib/auth/session";
import { P } from "@/lib/permissions";
import { friendlyDbError } from "@/lib/utils";

export interface UserActionResult {
  ok: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
}

const PRIVILEGED = ["super_admin", "manager"];

const password = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(72, "Password is too long")
  .regex(/[A-Za-z]/, "Password must contain a letter")
  .regex(/[0-9]/, "Password must contain a number");

const createSchema = z.object({
  email: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() : v), z.email("Enter a valid email")),
  full_name: z.string().trim().min(2, "Enter the user's full name").max(120),
  phone: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().regex(/^\+?[0-9 -]{7,15}$/, "Enter a valid mobile number").nullable()),
  role_id: z.uuid("Select a role"),
  password,
});

const updateSchema = createSchema.omit({ email: true, password: true });

function fieldErrorsOf(err: z.ZodError) {
  const fe: Record<string, string> = {};
  for (const i of err.issues) fe[String(i.path[0])] ??= i.message;
  return fe;
}

/** Fast pre-checks for clear messages. The database re-checks everything. */
async function assertCanManage(roleId?: string): Promise<string | null> {
  const ctx = await getSessionContext();
  if (!ctx) return "Your session has expired. Sign in again.";
  if (!ctx.can(P.usersManage)) return "You do not have permission to manage users.";
  if (roleId && !ctx.isSuperAdmin) {
    const supabase = await createClient();
    const { data } = await supabase.from("roles").select("code").eq("id", roleId).maybeSingle();
    if (!data) return "Selected role does not exist.";
    if (PRIVILEGED.includes(data.code)) return "Only a Super Admin can create or assign Super Admin and Manager accounts.";
  }
  return null;
}

export async function createUser(input: Record<string, unknown>): Promise<UserActionResult> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Please correct the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error) };
  const denied = await assertCanManage(parsed.data.role_id);
  if (denied) return { ok: false, error: denied };

  const admin = createAdminClient();
  const { data: created, error: authError } = await admin.auth.admin.createUser({
    email: parsed.data.email,
    password: parsed.data.password,
    email_confirm: true,
    user_metadata: { full_name: parsed.data.full_name },
  });
  if (authError || !created.user) {
    const exists = /already|registered|exists/i.test(authError?.message ?? "");
    return {
      ok: false,
      error: exists ? "A user with this email already exists." : (authError?.message ?? "Could not create the user."),
      fieldErrors: exists ? { email: "Already registered" } : undefined,
    };
  }

  // New users belong to the creating admin's plant (multi-plant ready).
  const ctx = await getSessionContext();
  if (ctx?.plant?.id) {
    await admin.from("profiles").update({ plant_id: ctx.plant.id }).eq("id", created.user.id);
  }

  // Assign role AS THE CALLING ADMIN so RLS and the escalation guard apply.
  const supabase = await createClient();
  const { data: updated, error } = await supabase
    .from("profiles")
    .update({ role_id: parsed.data.role_id, full_name: parsed.data.full_name, phone: parsed.data.phone })
    .eq("id", created.user.id)
    .select("id");

  if (error || !updated?.length) {
    await admin.auth.admin.deleteUser(created.user.id); // roll back the auth account
    return { ok: false, error: error ? friendlyDbError(error) : "You are not allowed to assign this role." };
  }

  revalidatePath("/users");
  return { ok: true };
}

export async function updateUser(id: string, input: Record<string, unknown>): Promise<UserActionResult> {
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Invalid user" };
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Please correct the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error) };
  const denied = await assertCanManage(parsed.data.role_id);
  if (denied) return { ok: false, error: denied };

  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").update(parsed.data).eq("id", id).select("id");
  if (error) return { ok: false, error: friendlyDbError(error) };
  if (!data?.length) return { ok: false, error: "You are not allowed to edit this user." };

  revalidatePath("/users");
  return { ok: true };
}

export async function setUserActive(id: string, active: boolean): Promise<UserActionResult> {
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Invalid user" };
  const denied = await assertCanManage();
  if (denied) return { ok: false, error: denied };

  // 1. Authorised change in the database (RLS + guard trigger decide)
  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").update({ is_active: active }).eq("id", id).select("id");
  if (error) return { ok: false, error: friendlyDbError(error) };
  if (!data?.length) return { ok: false, error: "You are not allowed to change this user." };

  // 2. Block / unblock sign-in at the Auth level and end existing sessions
  const admin = createAdminClient();
  const { error: banError } = await admin.auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
  if (banError) {
    return { ok: false, error: `Status saved, but sign-in could not be ${active ? "restored" : "blocked"}: ${banError.message}` };
  }

  revalidatePath("/users");
  return { ok: true };
}

export async function resetUserPassword(id: string, newPassword: string): Promise<UserActionResult> {
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Invalid user" };
  const pw = password.safeParse(newPassword);
  if (!pw.success) return { ok: false, error: pw.error.issues[0]?.message, fieldErrors: { password: pw.error.issues[0]?.message ?? "" } };
  const denied = await assertCanManage();
  if (denied) return { ok: false, error: denied };

  // Authorisation probe: a no-op update succeeds only if the DB lets this
  // admin manage the target user (plant + role hierarchy rules).
  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").update({ updated_at: new Date().toISOString() }).eq("id", id).select("id");
  if (error) return { ok: false, error: friendlyDbError(error) };
  if (!data?.length) return { ok: false, error: "You are not allowed to reset this user's password." };

  const admin = createAdminClient();
  const { error: pwError } = await admin.auth.admin.updateUserById(id, { password: pw.data });
  if (pwError) return { ok: false, error: pwError.message };

  await supabase.rpc("log_user_admin_event", { target_user: id, event: "PASSWORD_RESET" });
  return { ok: true };
}
