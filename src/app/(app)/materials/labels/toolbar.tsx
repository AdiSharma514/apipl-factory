"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";

export function LabelToolbar({ count, size, sizes }: { count: number; size: string; sizes: { value: string; label: string }[] }) {
  const router = useRouter();
  const sp = useSearchParams();
  return (
    <div className="no-print mb-4 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3">
      <h1 className="mr-2 text-lg font-semibold">Reel stickers</h1>
      <span className="text-sm text-muted-foreground">{count} sticker{count === 1 ? "" : "s"}</span>
      <span className="flex-1" />
      <NativeSelect className="w-60" aria-label="Sticker size" value={size} onChange={(e) => { const q = new URLSearchParams(sp.toString()); q.set("size", e.target.value); router.replace(`?${q}`); }}>
        {sizes.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
      </NativeSelect>
      <Button onClick={() => window.print()} disabled={!count}><Printer /> Print</Button>
      <p className="basis-full text-xs text-muted-foreground">In the print window choose your label printer, set the paper to the same size, scale 100 % and margins “None”. The QR code opens the reel in the app.</p>
    </div>
  );
}
