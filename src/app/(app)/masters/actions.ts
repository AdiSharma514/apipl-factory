"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getMasterConfig } from "@/lib/masters/configs";
import { friendlyDbError } from "@/lib/utils";

export interface SaveResult {
  ok: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
  id?: string;
}

/**
 * Create or update a master record. Runs as the signed-in user, so RLS
 * decides whether the write is allowed; validation is repeated here because
 * client-side validation can be bypassed.
 */
export async function saveMasterRecord(moduleKey: string, id: string | null, values: Record<string, unknown>): Promise<SaveResult> {
  const config = getMasterConfig(moduleKey);
  if (!config) return { ok: false, error: "Unknown module" };
  if (id !== null && !z.uuid().safeParse(id).success) return { ok: false, error: "Invalid record id" };

  const parsed = config.schema.safeParse(values);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "_");
      fieldErrors[key] ??= issue.message;
    }
    return { ok: false, error: "Please correct the highlighted fields.", fieldErrors };
  }

  // Only whitelisted columns reach the database
  const createOnly = new Set(config.fields.filter((f) => f.createOnly).map((f) => f.name));
  const payload = Object.fromEntries(Object.entries(parsed.data).filter(([k]) => config.writable.includes(k) && !(id && createOnly.has(k))));

  const supabase = await createClient();
  const query = id
    ? supabase.from(config.table).update(payload).eq("id", id).select("id")
    : supabase.from(config.table).insert(payload).select("id");
  const { data, error } = await query;

  if (error) {
    const fieldErrors: Record<string, string> = {};
    if (error.code === "23505") fieldErrors[/gst/i.test(error.message) ? "gst_number" : config.nameField] = friendlyDbError(error);
    return { ok: false, error: friendlyDbError(error), fieldErrors };
  }
  if (!data || data.length === 0) {
    // RLS filtered the row out: no permission, or record not visible to this user
    return { ok: false, error: "You do not have permission to save this record." };
  }

  revalidatePath(`/masters/${config.key}`);
  return { ok: true, id: (data[0] as { id: string }).id };
}

export async function setMasterActive(moduleKey: string, id: string, active: boolean): Promise<SaveResult> {
  const config = getMasterConfig(moduleKey);
  if (!config) return { ok: false, error: "Unknown module" };
  if (!z.uuid().safeParse(id).success) return { ok: false, error: "Invalid record id" };

  const supabase = await createClient();
  const { data, error } = await supabase.from(config.table).update({ is_active: active }).eq("id", id).select("id");
  if (error) return { ok: false, error: friendlyDbError(error) };
  if (!data || data.length === 0) return { ok: false, error: "You do not have permission to change this record." };

  revalidatePath(`/masters/${config.key}`);
  return { ok: true, id };
}
