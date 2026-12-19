"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Eye, Loader2, Paperclip } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { addAttachment } from "@/app/(app)/quality/actions";
import { istDateTime } from "@/lib/purchase/meta";

export const QM_BUCKET = "qm-files";
const MAX = 25 * 1024 * 1024;
const TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp", "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv"];
export type AttachmentRow = { id: string; file_name: string; storage_path: string; mime_type: string | null; size_bytes: number | null; caption: string | null; uploaded_at: string; uploaded_by_name: string | null };
const kb = (n: number | null) => (n ? (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`) : "");

/** Uploads one file into the record's folder (browser → storage), then returns its path. */
export async function uploadQmFile(folder: string, recordId: string, file: File): Promise<{ path?: string; error?: string }> {
  if (!TYPES.includes(file.type)) return { error: "Files must be PDF, images (JPG / PNG) or Excel." };
  if (file.size > MAX) return { error: `${file.name} is larger than 25 MB.` };
  const safe = file.name.replace(/[^\w.\- ]+/g, "_").slice(-100);
  const path = `${folder}/${recordId}/${crypto.randomUUID()}-${safe}`;
  const { error } = await createClient().storage.from(QM_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  return error ? { error: `Upload failed: ${error.message}` } : { path };
}

/** Opens a stored file through a short-lived signed link (the bucket is private). */
export function QmOpenButton({ path, label = "Open", size = "sm", variant = "outline" }: { path: string; label?: string; size?: "sm" | "default"; variant?: "outline" | "ghost" }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button size={size} variant={variant} disabled={busy} onClick={async () => {
      setBusy(true);
      const win = window.open("", "_blank");
      const { data, error } = await createClient().storage.from(QM_BUCKET).createSignedUrl(path, 300);
      setBusy(false);
      if (error || !data) { win?.close(); return toast.error(error?.message ?? "Could not open the file"); }
      if (win) win.location.href = data.signedUrl; else window.location.href = data.signedUrl;
    }}>{busy ? <Loader2 className="animate-spin" /> : <Eye />}{label}</Button>
  );
}

/** Photos and documents attached to an inspection, NCR, CAPA, complaint, breakdown, work order or machine. */
export function AttachmentsPanel({ entityType, entityId, items, canUpload }: { entityType: string; entityId: string; items: AttachmentRow[]; canUpload: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        const up = await uploadQmFile(entityType, entityId, file);
        if (up.error || !up.path) { toast.error(up.error ?? "Upload failed"); continue; }
        const r = await addAttachment({ entity_type: entityType, entity_id: entityId, storage_path: up.path, file_name: file.name, mime_type: file.type, size_bytes: file.size });
        if (!r.ok) toast.error(r.error); else toast.success(`${file.name} attached`);
      }
      router.refresh();
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
      if (camera.current) camera.current.value = "";
    }
  }

  return (
    <div className="space-y-2">
      {canUpload && (
        <div className="flex flex-wrap gap-2">
          <input ref={input} type="file" multiple className="hidden" aria-label="Attach files" accept=".pdf,.png,.jpg,.jpeg,.webp,.xls,.xlsx,.csv" onChange={(e) => upload(e.target.files)} />
          <input ref={camera} type="file" className="hidden" aria-label="Take photo" accept="image/*" capture="environment" onChange={(e) => upload(e.target.files)} />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => camera.current?.click()}>{busy ? <Loader2 className="animate-spin" /> : <Camera />} Take photo</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}><Paperclip /> Attach file</Button>
        </div>
      )}
      {items.length ? (
        <ul className="divide-y rounded-md border text-sm">
          {items.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-medium">{a.file_name}</span>
              <span className="text-xs text-muted-foreground">{kb(a.size_bytes)} · {a.uploaded_by_name ?? "—"} · {istDateTime(a.uploaded_at)}</span>
              <QmOpenButton path={a.storage_path} />
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-muted-foreground">No photos or files attached.</p>}
    </div>
  );
}
