"use client";
import { useState, useTransition } from "react";
import { ArrowDown, ArrowUp, Loader2, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { presets } from "@/lib/analytics/filters";
import { layouts, type LayoutId } from "@/lib/analytics/widgets";
import { saveDashboardPrefs } from "../analytics/actions";

type W = { id: string; visible: boolean; title: string };

/** Choose, order and hide widgets; pick a layout and the default period. Only widgets the user may see are listed. */
export function Customise({ layout, defaultPeriod, widgets }: { layout: LayoutId; defaultPeriod: string; widgets: W[] }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<W[]>(widgets);
  const [lay, setLay] = useState<LayoutId>(layout);
  const [period, setPeriod] = useState(defaultPeriod);
  const [pending, start] = useTransition();
  const move = (i: number, d: -1 | 1) => setList((l) => { const n = [...l]; const j = i + d; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const applyLayout = (id: LayoutId) => {
    setLay(id);
    const base = layouts[id].widgets as string[];
    setList((l) => [...l].sort((a, b) => (base.includes(a.id) ? base.indexOf(a.id) : 99) - (base.includes(b.id) ? base.indexOf(b.id) : 99)).map((w) => ({ ...w, visible: base.includes(w.id) })));
  };
  const save = (reset = false) => start(async () => {
    const r = await saveDashboardPrefs(reset ? { reset: true } : { layout: lay, default_period: period, widgets: list.map(({ id, visible }) => ({ id, visible })) });
    if (r.ok) { toast.success(reset ? "Dashboard reset to the standard layout" : "Dashboard saved"); setOpen(false); } else toast.error(r.error);
  });
  return (
    <>
      <Button variant="outline" onClick={() => { setList(widgets); setLay(layout); setPeriod(defaultPeriod); setOpen(true); }}><Settings2 /> Customise</Button>
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Customise dashboard</DialogTitle>
            <DialogDescription>Choose which widgets to show and their order. Only widgets your role may see are listed.</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="cl">Layout</Label>
                <NativeSelect id="cl" value={lay} onChange={(e) => applyLayout(e.target.value as LayoutId)}>
                  {(Object.keys(layouts) as LayoutId[]).map((k) => <option key={k} value={k}>{layouts[k].label}</option>)}
                </NativeSelect></div>
              <div className="space-y-1.5"><Label htmlFor="cp">Default period</Label>
                <NativeSelect id="cp" value={period} onChange={(e) => setPeriod(e.target.value)}>
                  {presets.filter((p) => p.id !== "custom").map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </NativeSelect></div>
            </div>
            <ul className="divide-y rounded-md border">
              {list.map((w, i) => (
                <li key={w.id} className="flex items-center gap-2 px-3 py-2">
                  <Checkbox id={`w-${w.id}`} checked={w.visible} onCheckedChange={(c) => setList((l) => l.map((x) => (x.id === w.id ? { ...x, visible: !!c } : x)))} />
                  <label htmlFor={`w-${w.id}`} className="flex-1 text-sm">{w.title}</label>
                  <Button variant="ghost" size="icon" className="size-7" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                  <Button variant="ghost" size="icon" className="size-7" aria-label="Move down" disabled={i === list.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                </li>
              ))}
            </ul>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => save(true)} disabled={pending}>Reset</Button>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button onClick={() => save()} disabled={pending}>{pending && <Loader2 className="animate-spin" />}Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
