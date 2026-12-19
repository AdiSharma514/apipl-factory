"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FormButton } from "@/components/purchase/form-button";
import { StatusPill } from "@/components/purchase/status-pill";
import { createClient } from "@/lib/supabase/client";
import { artworkForm, registerArtwork } from "@/app/(app)/sales/actions";
import { artworkStatus, istDate, istDateTime } from "@/lib/sales/meta";

export const ARTWORK_BUCKET = "product-artwork";
const MAX = 25 * 1024 * 1024;
const TYPES = ["application/pdf", "image/png", "image/jpeg"];
export type ArtworkRow = {
  id: string; version_no: number; file_name: string; storage_path: string; size_bytes: number | null; status: string; remarks: string | null;
  created_at: string; created_by_name: string | null; sent_at: string | null; sent_via: string | null; customer_approved_by: string | null; approval_reference: string | null;
  approved_at: string | null; approval_recorded_by_name: string | null; rejection_reason: string | null; spec_revision_no: number | null; order_lines: number; jobs: number;
};
const mb = (n: number | null) => (n ? (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`) : "");

/** Opens an artwork file through a short-lived signed link (the bucket is private). */
export function ArtworkOpenButton({ path, label = "Open artwork", size = "sm", variant = "outline" }: { path: string; label?: string; size?: "sm" | "default"; variant?: "outline" | "ghost" | "default" }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button size={size} variant={variant} disabled={busy} onClick={async () => {
      setBusy(true);
      const win = window.open("", "_blank");
      const { data, error } = await createClient().storage.from(ARTWORK_BUCKET).createSignedUrl(path, 300);
      setBusy(false);
      if (error || !data) { win?.close(); return toast.error(error?.message ?? "Could not open the artwork"); }
      if (win) win.location.href = data.signedUrl; else window.location.href = data.signedUrl;
    }}>{busy ? <Loader2 className="animate-spin" /> : <Eye />}{label}</Button>
  );
}

/** Artwork versions of a product: upload, send, customer approval / rejection, history. */
export function ArtworkPanel({ productId, items, canUpload, canManage, printingRequired }: { productId: string; items: ArtworkRow[]; canUpload: boolean; canManage: boolean; printingRequired: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const current = items.find((a) => a.status === "approved");

  async function upload(file: File | undefined) {
    if (!file) return;
    if (!TYPES.includes(file.type)) return toast.error("Artwork must be a PDF (or a PNG / JPEG image).");
    if (file.size > MAX) return toast.error(`${file.name} is larger than 25 MB.`);
    setBusy(true);
    try {
      const safe = file.name.replace(/[^\w.\- ]+/g, "_").slice(-100);
      const path = `${productId}/${crypto.randomUUID()}-${safe}`;
      const { error } = await createClient().storage.from(ARTWORK_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
      if (error) return toast.error(`Upload failed: ${error.message}`);
      const r = await registerArtwork({ product_id: productId, storage_path: path, file_name: file.name, mime_type: file.type, size_bytes: file.size });
      if (!r.ok) return toast.error(r.error);
      toast.success(`${file.name} uploaded as a new artwork version`);
      router.refresh();
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {current ? <><span>Current: <span className="font-semibold">V{current.version_no}</span>, approved by {current.customer_approved_by} on {istDate(current.approved_at)}</span>
          <ArtworkOpenButton path={current.storage_path} /></>
          : <span className={printingRequired ? "text-pending" : "text-muted-foreground"}>{printingRequired ? "No customer-approved artwork yet — orders for this printed product will need an authorised override." : "No approved artwork."}</span>}
        {canUpload && <>
          <input ref={input} type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" aria-label="Artwork file" onChange={(e) => upload(e.target.files?.[0])} />
          <Button size="sm" className="ml-auto" onClick={() => input.current?.click()} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Upload />} Upload new version</Button></>}
      </div>
      {items.length > 0 ? (
        <div className="overflow-x-auto"><table className="data-table min-w-[900px] text-sm">
          <thead><tr><th>Version</th><th>File</th><th>Uploaded</th><th>Status</th><th>Customer approval</th><th className="text-right">Used on</th><th /></tr></thead>
          <tbody>{items.map((a) => (
            <tr key={a.id} className="border-b last:border-0 align-top">
              <td className="py-1.5 font-medium">V{a.version_no}{a.spec_revision_no ? <div className="text-[11px] font-normal text-muted-foreground">for spec R{a.spec_revision_no}</div> : null}</td>
              <td className="max-w-[260px]"><div className="truncate">{a.file_name}</div><div className="text-[11px] text-muted-foreground">{mb(a.size_bytes)}{a.remarks ? ` · ${a.remarks}` : ""}</div></td>
              <td className="text-xs">{istDateTime(a.created_at)}<div className="text-muted-foreground">{a.created_by_name}</div></td>
              <td><StatusPill meta={artworkStatus} status={a.status} />{a.sent_at && <div className="text-[11px] text-muted-foreground">sent {istDate(a.sent_at)}{a.sent_via ? ` by ${a.sent_via}` : ""}</div>}</td>
              <td className="text-xs">{a.approved_at ? <>{a.customer_approved_by} · {a.approval_reference}<div className="text-muted-foreground">recorded by {a.approval_recorded_by_name} on {istDate(a.approved_at)}</div></> : a.rejection_reason ? <span className="text-breakdown">Rejected: {a.rejection_reason}</span> : "—"}</td>
              <td className="text-right text-xs tabular-nums">{a.order_lines} order line(s)<div>{a.jobs} job(s)</div></td>
              <td className="whitespace-nowrap text-right">
                <ArtworkOpenButton path={a.storage_path} label="Open" variant="ghost" />
                {canManage && ["draft", "sent"].includes(a.status) && <>
                  <FormButton label="Sent" size="sm" variant="ghost" action={artworkForm} extra={{ artwork_id: a.id, action: "send" }} success="Marked as sent to the customer"
                    fields={[{ name: "via", label: "Sent by", type: "select", required: true, defaultValue: "email", options: [{ value: "email", label: "Email" }, { value: "whatsapp", label: "WhatsApp" }, { value: "hand", label: "By hand" }] }]} />
                  <FormButton label="Customer approved" size="sm" action={artworkForm} extra={{ artwork_id: a.id, action: "approve" }} success="Artwork approved — it is now the current artwork"
                    description="This version becomes the current artwork. Orders already approved keep the artwork they were approved with."
                    fields={[{ name: "customer_approved_by", label: "Approved by (at the customer)", type: "text", required: true }, { name: "approval_reference", label: "How (mail / WhatsApp / signed copy, with date)", type: "text", required: true }]} />
                  <FormButton label="Rejected" size="sm" variant="ghost" action={artworkForm} extra={{ artwork_id: a.id, action: "reject" }} success="Marked as rejected"
                    fields={[{ name: "reason", label: "What did the customer want changed?", type: "textarea", required: true }]} /></>}
              </td></tr>))}</tbody></table></div>
      ) : <p className="text-xs text-muted-foreground">No artwork uploaded. PDF (or PNG / JPEG), up to 25 MB per file. Each upload becomes a new version; older versions are kept.</p>}
    </div>
  );
}
