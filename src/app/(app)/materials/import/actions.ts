"use server";
import { requireSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { parseReelWorkbook, type ParsedWorkbook } from "@/lib/materials/reel-import";
import { groupMills, type MillGroup } from "@/lib/materials/mill-match";
import { allRows } from "@/lib/supabase/all-rows";

/** Reads the uploaded Excel reel register. Nothing is saved here — the store checks the preview first. */
export async function readReelWorkbook(form: FormData): Promise<{ ok: true; data: ParsedWorkbook & { existing: string[]; mills: MillGroup[] } } | { ok: false; error: string }> {
  const ctx = await requireSession();
  if (!ctx.can("materials.manage")) return { ok: false, error: "You do not have permission to import stock." };
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose the Excel file (.xlsx) first." };
  if (!/\.xlsx$/i.test(file.name)) return { ok: false, error: "Only .xlsx files can be read. In Excel use File → Save As → Excel Workbook (.xlsx)." };
  if (file.size > 9 * 1024 * 1024) return { ok: false, error: "The file is larger than 9 MB." };
  let parsed: ParsedWorkbook;
  try {
    const supabase = await createClient();
    const { data: next } = await supabase.rpc("next_reel_number_preview");
    const prefix = typeof next === "string" ? next.replace(/\d+$/, "") || "AP-" : "AP-";
    parsed = await parseReelWorkbook(await file.arrayBuffer(), prefix);
    // mark numbers that are already in the system so the preview shows them as skipped
    const nums = [...new Set(parsed.reels.filter((r) => !r.skip && r.reel_number).map((r) => r.reel_number))];
    const existing: string[] = [];
    for (let i = 0; i < nums.length; i += 500) {
      const { data } = await supabase.from("material_lots").select("lot_number").in("lot_number", nums.slice(i, i + 500));
      for (const d of data ?? []) existing.push(String(d.lot_number).toUpperCase());
    }
    // numbers already in the system, and numbers used twice in the file, are shown as collisions for the store to decide
    if (!parsed.reels.length) return { ok: false, error: "No reels were found. The sheets must be named like “16 BF SK” or “18BF VK” and have a REEL NO. column." };
    // mill names typed differently for the same mill: grouped, doubtful ones are asked in the preview
    const { data: sups } = await allRows(supabase.from("suppliers").select("id, supplier_name").eq("is_active", true).order("id"));
    const mills = groupMills(parsed.reels.filter((r) => !r.skip && r.mill).map((r) => r.mill!), (sups ?? []).map((x) => ({ id: String(x.id), name: String(x.supplier_name) })));
    return { ok: true, data: { ...parsed, existing, mills } };
  } catch {
    return { ok: false, error: "The file could not be read. Make sure it is the reel stock workbook saved as .xlsx." };
  }
}
