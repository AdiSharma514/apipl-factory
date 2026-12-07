"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileText, Loader2, Paperclip, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/client";
import { formatDateTime } from "@/lib/utils";

export interface AttachmentRow {
  id: string;
  file_name: string;
  storage_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  created_at: string;
}

const BUCKET = "planning-documents";
const MAX = 25 * 1024 * 1024;

function size(n: number | null) {
  if (!n) return "";
  return n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`;
}

/** PO copies, drawings and specifications in a private Supabase Storage bucket. */
export function Attachments({
  entityType,
  entityId,
  items,
  canUpload,
}: {
  entityType: "sales_order" | "production_job";
  entityId: string;
  items: AttachmentRow[];
  canUpload: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const supabase = createClient();
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        if (file.size > MAX) {
          toast.error(`${file.name} is larger than 25 MB`);
          continue;
        }
        const safe = file.name.replace(/[^\w.\- ]+/g, "_").slice(-120);
        const path = `${entityType === "sales_order" ? "orders" : "jobs"}/${entityId}/${crypto.randomUUID()}-${safe}`;
        const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || "application/octet-stream" });
        if (upErr) {
          toast.error(`${file.name}: ${upErr.message}`);
          continue;
        }
        const { error: dbErr } = await supabase.from("document_attachments").insert({
          entity_type: entityType,
          entity_id: entityId,
          storage_path: path,
          file_name: file.name,
          mime_type: file.type || null,
          size_bytes: file.size,
        });
        if (dbErr) toast.error(`${file.name}: ${dbErr.message}`);
        else toast.success(`${file.name} uploaded`);
      }
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
      router.refresh();
    }
  }

  async function open(a: AttachmentRow) {
    const { data, error } = await createClient().storage.from(BUCKET).createSignedUrl(a.storage_path, 300);
    if (error || !data) return toast.error(error?.message ?? "Could not open file");
    window.open(data.signedUrl, "_blank", "noopener");
  }

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="flex items-center gap-2">
          <Paperclip className="size-4" /> Attachments
        </CardTitle>
        {canUpload && (
          <>
            <input ref={input} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)}
              accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.docx,.doc,.dxf,.dwg" />
            <Button size="sm" variant="outline" onClick={() => input.current?.click()} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Upload />} Upload
            </Button>
          </>
        )}
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No files yet{canUpload ? ". Upload the PO copy, drawings or specifications (PDF, images, Excel, Word, DXF; max 25 MB)." : "."}</p>
        ) : (
          <ul className="divide-y">
            {items.map((a) => (
              <li key={a.id} className="flex items-center gap-3 py-2">
                <FileText className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{a.file_name}</div>
                  <div className="text-xs text-muted-foreground">{size(a.size_bytes)} · {formatDateTime(a.created_at)}</div>
                </div>
                <Button size="icon" variant="ghost" className="size-8" onClick={() => open(a)} aria-label={`Open ${a.file_name}`}>
                  <Download />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
