"use client";
import * as React from "react";
import { Popover } from "radix-ui";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type SearchOption = {
  value: string;
  label: string;
  /** second line: specification, dimensions, balance … */
  hint?: string;
  /** extra searchable text that is not shown (GSM, BF, references, mobile …) */
  keywords?: string;
  disabled?: boolean;
  group?: string;
};

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[×x*]/g, "x").replace(/\s+/g, " ").trim();

/**
 * Searchable dropdown for picking a record by what people know about it
 * (name, size, GSM, reference) instead of a code.
 */
export function SearchSelect({ value, onChange, options, placeholder = "Select…", searchPlaceholder = "Type to search…", name, id, disabled, className,
  "aria-label": ariaLabel, "aria-invalid": ariaInvalid, allowClear, emptyText = "Nothing matches.", required }: {
  value: string; onChange: (value: string) => void; options: SearchOption[]; placeholder?: string; searchPlaceholder?: string; name?: string; id?: string;
  disabled?: boolean; className?: string; "aria-label"?: string; "aria-invalid"?: boolean; allowClear?: boolean; emptyText?: string; required?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [active, setActive] = React.useState(0);
  const listRef = React.useRef<HTMLDivElement>(null);
  const listId = React.useId();
  const selected = options.find((o) => o.value === value);
  const filtered = React.useMemo(() => {
    const terms = norm(q).split(" ").filter(Boolean);
    if (!terms.length) return options.slice(0, 300);
    return options.filter((o) => { const hay = norm(`${o.label} ${o.hint ?? ""} ${o.keywords ?? ""} ${o.group ?? ""}`); return terms.every((t) => hay.includes(t)); }).slice(0, 300);
  }, [q, options]);
  React.useEffect(() => { setActive(Math.max(0, filtered.findIndex((o) => o.value === value))); }, [filtered, value]);
  React.useEffect(() => { listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);
  const pick = (o?: SearchOption) => { if (!o || o.disabled) return; onChange(o.value); setOpen(false); setQ(""); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(filtered.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); pick(filtered[active]); }
  };

  return (
    <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      {name && <input type="hidden" name={name} value={value} />}
      <Popover.Trigger asChild disabled={disabled}>
        <button type="button" id={id} role="combobox" aria-expanded={open} aria-controls={listId} aria-label={ariaLabel} aria-invalid={ariaInvalid} aria-required={required}
          className={cn("flex h-9 w-full items-center gap-2 rounded-md border border-input bg-card pl-3 pr-2 text-left text-sm shadow-xs outline-none",
            "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive", className)}>
          <span className={cn("min-w-0 flex-1 truncate", !selected && "text-muted-foreground")}>
            {selected ? selected.label : placeholder}
            {selected?.hint && <span className="ml-1.5 text-xs text-muted-foreground">{selected.hint}</span>}
          </span>
          {allowClear && selected && !disabled && (
            <span role="button" tabIndex={-1} aria-label="Clear" className="rounded p-0.5 text-muted-foreground hover:bg-muted" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); onChange(""); }}>
              <X className="size-3.5" />
            </span>)}
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} collisionPadding={8}
          className="z-50 w-[var(--radix-popover-trigger-width)] min-w-[260px] max-w-[calc(100vw-16px)] overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg"
          onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).querySelector("input")?.focus(); }}>
          <div className="flex items-center gap-2 border-b px-3">
            <Search className="size-4 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder={searchPlaceholder} aria-label={searchPlaceholder}
              aria-controls={listId} className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
          </div>
          <div ref={listRef} id={listId} role="listbox" className="max-h-72 overflow-y-auto p-1">
            {filtered.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">{emptyText}</p>}
            {filtered.map((o, i) => (
              <div key={o.value} role="option" aria-selected={o.value === value} aria-disabled={o.disabled} data-index={i}
                onMouseMove={() => setActive(i)} onClick={() => pick(o)}
                className={cn("flex cursor-pointer items-start gap-2 rounded-md px-2.5 py-2 text-sm", i === active && "bg-muted", o.disabled && "cursor-not-allowed opacity-50")}>
                <Check className={cn("mt-0.5 size-4 shrink-0 text-primary", o.value === value ? "opacity-100" : "opacity-0")} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{o.label}</span>
                  {o.hint && <span className="block truncate text-xs text-muted-foreground">{o.hint}</span>}
                </span>
              </div>))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
