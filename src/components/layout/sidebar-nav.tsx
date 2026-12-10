"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { navigation } from "@/lib/navigation";
import { cn } from "@/lib/utils";

export function SidebarNav({ permissions, onNavigate }: { permissions: string[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  const can = (p?: string) => !p || p.split("|").some((x) => permissions.includes(x));
  const isActive = (c: { href: string; exact?: boolean }) => (c.exact ? pathname === c.href : pathname === c.href || pathname.startsWith(`${c.href}/`));
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(navigation.filter((n) => n.children).map((n) => [n.title, n.children!.some((c) => isActive(c))])),
  );

  return (
    <nav className="flex flex-col gap-0.5 px-3 py-4 text-[13.5px]" aria-label="Main">
      {navigation.map((item) => {
        const Icon = item.icon;

        if (item.comingSoon) {
          return (
            <div
              key={item.title}
              aria-disabled
              title={`${item.title} — coming in a later phase`}
              className="flex cursor-not-allowed items-center gap-3 rounded-md px-3 py-2 text-navy-300/50"
            >
              <Icon className="size-[18px] shrink-0" />
              <span className="flex-1 truncate">{item.title}</span>
              <span className="rounded border border-navy-700 px-1 py-px text-[9px] font-semibold uppercase tracking-wide text-navy-300/70">
                Soon
              </span>
            </div>
          );
        }

        if (item.children) {
          const visible = item.children.filter((c) => can(c.permission));
          if (visible.length === 0) return null;
          const groupActive = visible.some((c) => isActive(c));
          const mastersOpen = open[item.title] ?? false;
          return (
            <div key={item.title}>
              <button
                type="button"
                onClick={() => setOpen((o) => ({ ...o, [item.title]: !mastersOpen }))}
                aria-expanded={mastersOpen}
                className={cn(
                  "flex w-full items-center gap-3 rounded-md px-3 py-2 text-navy-300 transition-colors hover:bg-navy-800 hover:text-white",
                  groupActive && "text-white",
                )}
              >
                <Icon className="size-[18px] shrink-0" />
                <span className="flex-1 text-left">{item.title}</span>
                <ChevronDown className={cn("size-4 transition-transform", mastersOpen && "rotate-180")} />
              </button>
              {mastersOpen && (
                <div className="ml-[21px] mt-0.5 flex flex-col border-l border-navy-700 pl-3">
                  {visible.map((c) => {
                    const active = isActive(c);
                    return (
                      <Link
                        key={c.href}
                        href={c.href}
                        onClick={onNavigate}
                        className={cn(
                          "rounded-md px-3 py-1.5 text-navy-300 transition-colors hover:bg-navy-800 hover:text-white",
                          active && "bg-navy-800 font-medium text-white",
                        )}
                      >
                        {c.title}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        }

        if (!can(item.permission) || !item.href) return null;
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.title}
            href={item.href}
            onClick={onNavigate}
            className={cn(
              "relative flex items-center gap-3 rounded-md px-3 py-2 text-navy-300 transition-colors hover:bg-navy-800 hover:text-white",
              active && "bg-navy-800 font-medium text-white before:absolute before:inset-y-1.5 before:-left-3 before:w-[3px] before:rounded-r before:bg-primary",
            )}
          >
            <Icon className="size-[18px] shrink-0" />
            <span className="truncate">{item.title}</span>
          </Link>
        );
      })}
    </nav>
  );
}
