"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Bell, Info, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { createClient } from "@/lib/supabase/client";
import { getNotifications, markNotificationsRead, type NotificationItem } from "@/app/(app)/production/actions";
import { cn, timeAgo } from "@/lib/utils";

/** In-app alerts (breakdowns, overproduction approvals…), refreshed live. */
export function NotificationBell() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const load = useCallback(async () => {
    try { const r = await getNotifications(); setItems(r.items); setUnread(r.unread); } catch { /* offline: keep last list */ }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(load, 60000);
    let channel: ReturnType<ReturnType<typeof createClient>["channel"]> | null = null;
    try {
      const supabase = createClient();
      channel = supabase.channel(`notifications:${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications" }, () => void load())
        .subscribe();
    } catch { /* realtime unavailable */ }
    return () => { clearInterval(t); if (channel) void createClient().removeChannel(channel); };
  }, [load]);

  async function markAll() {
    setUnread(0);
    setItems((l) => l.map((n) => ({ ...n, read: true })));
    await markNotificationsRead(null);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}>
          <Bell className="size-5" />
          {unread > 0 && <span className="absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-breakdown px-1 text-[10px] font-semibold leading-4 text-white">{unread > 9 ? "9+" : unread}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0 sm:w-96">
        <div className="flex items-center justify-between px-3 py-2">
          <DropdownMenuLabel className="p-0">Notifications</DropdownMenuLabel>
          {unread > 0 && <button type="button" onClick={markAll} className="text-xs font-medium text-primary hover:underline">Mark all read</button>}
        </div>
        <DropdownMenuSeparator className="m-0" />
        <div className="max-h-96 overflow-y-auto">
          {items.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">No notifications.</p>}
          {items.map((n) => {
            const Icon = n.severity === "critical" ? AlertTriangle : n.severity === "warning" ? TriangleAlert : Info;
            const inner = (
              <div className={cn("flex gap-3 px-3 py-2.5 hover:bg-muted", !n.read && "bg-pending-bg/30")}>
                <Icon className={cn("mt-0.5 size-4 shrink-0", n.severity === "critical" ? "text-breakdown" : n.severity === "warning" ? "text-pending" : "text-maintenance")} />
                <div className="min-w-0">
                  <div className={cn("text-sm", !n.read && "font-semibold")}>{n.title}</div>
                  {n.body && <div className="line-clamp-2 text-xs text-muted-foreground">{n.body}</div>}
                  <div className="text-[11px] text-muted-foreground">{timeAgo(n.created_at)}</div>
                </div>
              </div>
            );
            return n.link ? <Link key={n.id} href={n.link} className="block">{inner}</Link> : <div key={n.id}>{inner}</div>;
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
