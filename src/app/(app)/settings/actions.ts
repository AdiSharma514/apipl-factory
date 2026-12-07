"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyDbError } from "@/lib/utils";

export interface SettingsResult {
  ok: boolean;
  error?: string;
}

const EDITABLE: Record<string, z.ZodType<string>> = {
  "company.name": z.string().trim().min(2).max(200),
  "company.short_name": z.string().trim().min(2).max(20),
  "company.gstin": z.string().trim().toUpperCase().regex(/^$|^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "Invalid GSTIN"),
  "company.address": z.string().trim().max(1000),
};

export async function saveCompanySettings(values: Record<string, string>): Promise<SettingsResult> {
  const supabase = await createClient();
  for (const [key, schema] of Object.entries(EDITABLE)) {
    if (!(key in values)) continue;
    const parsed = schema.safeParse(values[key]);
    if (!parsed.success) return { ok: false, error: `${key}: ${parsed.error.issues[0]?.message}` };
    const { data, error } = await supabase
      .from("application_settings")
      .update({ value: parsed.data })
      .eq("key", key)
      .is("plant_id", null)
      .select("id");
    if (error) return { ok: false, error: friendlyDbError(error) };
    if (!data?.length) return { ok: false, error: "You do not have permission to change settings." };
  }
  revalidatePath("/settings");
  return { ok: true };
}

export async function setRolePermission(roleId: string, permissionId: string, granted: boolean): Promise<SettingsResult> {
  if (!z.uuid().safeParse(roleId).success || !z.uuid().safeParse(permissionId).success) return { ok: false, error: "Invalid input" };
  const supabase = await createClient();
  if (granted) {
    const { error } = await supabase.from("role_permissions").insert({ role_id: roleId, permission_id: permissionId });
    if (error && error.code !== "23505") return { ok: false, error: friendlyDbError(error) };
  } else {
    const { data, error } = await supabase.from("role_permissions").delete().eq("role_id", roleId).eq("permission_id", permissionId).select("role_id");
    if (error) return { ok: false, error: friendlyDbError(error) };
    if (!data?.length) return { ok: false, error: "You do not have permission to change role permissions." };
  }
  revalidatePath("/settings");
  return { ok: true };
}
