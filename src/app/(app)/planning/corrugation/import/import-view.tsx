"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, FileSpreadsheet, FileText, Loader2, RotateCcw, Save, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlanSheetItem, PlanTotals, toSheetItem } from "@/components/corrugation/plan-sheet";
import { createClient } from "@/lib/supabase/client";
import type { CalcSettings, ParsedPlan } from "@/lib/corrugation/types";
import { readPlanningSheet, saveCorrugationPlan, setPlanSource, type PlanPayload } from "../actions";
import { cn } from "@/lib/utils";

export function ImportView({ settings }: { settings: CalcSettings }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<{ parsed: ParsedPlan; payload: PlanPayload } | null>(null);
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [reading, startRead] = useTransition();
  const [saving, startSave] = useTransition();

  function read(f: File) {
    setFile(f);
    setError(null);
    setResult(null);
    const fd = new FormData();
    fd.set("file", f);
    startRead(async () => {
      const res = await readPlanningSheet(fd);
      if (!res.ok || !res.data) return setError(res.error ?? "Could not read the file.");
      setResult(res.data);
      setDate(res.data.parsed.planDate ?? "");
      if (res.data.parsed.items.length === 0) setError(res.data.parsed.warnings.join(" "));
    });
  }

  function save() {
    if (!result || !file) return;
    if (!date) return setError("Set the plan date.");
    startSave(async () => {
      const res = await saveCorrugationPlan(null, { ...result.payload, plan_date: date });
      if (!res.ok || !res.data) return setError(res.error ?? "Could not save.");
      const planId = res.data;
      // keep the original file with the plan
      const path = `corrugation/${planId}/${file.name.replace(/[^\w.\- ]+/g, "_")}`;
      const up = await createClient().storage.from("planning-documents").upload(path, file, { contentType: file.type || "application/octet-stream" });
      if (!up.error) await setPlanSource(planId, path);
      else toast.warning(`Plan saved; the original file could not be stored (${up.error.message}).`);
      toast.success("Plan saved as draft — review customers and jobs next");
      router.push(`/planning/corrugation/${planId}`);
    });
  }

  if (!result) {
    return (
      <Card>
        <CardContent className="p-6">
          <div
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) read(f); }}
            className={cn("flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed px-6 py-14 text-center transition-colors", drag ? "border-primary bg-primary/5" : "border-border")}
          >
            {reading ? <Loader2 className="size-10 animate-spin text-primary" /> : <Upload className="size-10 text-muted-foreground" />}
            <div className="text-lg font-semibold text-navy-900">{reading ? `Reading ${file?.name}…` : "Drop the planning sheet here"}</div>
            <p className="max-w-lg text-sm text-muted-foreground">
              PDF printout or Excel file of the planning sheet (Doc No. API-PRD-F-01). In Google Sheets use <b>File → Download → Microsoft Excel (.xlsx)</b> for the most exact import, or PDF.
            </p>
            <input ref={input} type="file" accept=".pdf,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ""; }} />
            <div className="flex gap-2">
              <Button onClick={() => input.current?.click()} disabled={reading}><FileText /> Choose PDF</Button>
              <Button variant="outline" onClick={() => input.current?.click()} disabled={reading}><FileSpreadsheet /> Choose Excel</Button>
            </div>
          </div>
          {error && <p role="alert" className="mt-4 flex gap-2 rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown"><AlertTriangle className="mt-0.5 size-4" /> {error}</p>}
        </CardContent>
      </Card>
    );
  }

  const items = result.payload.items.map((it, i) => ({ ...toSheetItem(it as never, i), warnings: result.parsed.items[i]?.warnings }));

  return (
    <div className="space-y-5">
      <Card>
        <CardContent className="flex flex-wrap items-end gap-4 p-4">
          <div>
            <div className="text-xs text-muted-foreground">File</div>
            <div className="font-medium">{file?.name}</div>
            <div className="text-xs text-muted-foreground">Doc {result.parsed.docNo ?? "—"} · read as {result.parsed.sourceType.toUpperCase()}</div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="plan-date">Plan date<span className="text-primary">*</span></Label>
            <Input id="plan-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" />
          </div>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" onClick={() => { setResult(null); setFile(null); setError(null); }} disabled={saving}><RotateCcw /> Different file</Button>
            <Button onClick={save} disabled={saving || items.length === 0}>{saving ? <Loader2 className="animate-spin" /> : <Save />} Save as draft plan</Button>
          </div>
          {result.parsed.warnings.length > 0 && (
            <p className="w-full rounded-md bg-pending-bg px-3 py-2 text-sm text-pending">{result.parsed.warnings.join(" ")}</p>
          )}
          {error && <p className="w-full rounded-md bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
        </CardContent>
      </Card>
      <PlanTotals items={items} settings={settings} />
      <div className="space-y-4">
        {items.map((it) => <PlanSheetItem key={it.key} item={it} settings={settings} />)}
      </div>
    </div>
  );
}
