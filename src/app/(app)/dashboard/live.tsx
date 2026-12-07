"use client";
import { LiveIndicator } from "@/components/data-table/live-indicator";
import { useRealtimeRefresh } from "@/hooks/use-realtime-refresh";

export function DashboardLive({ tables }: { tables: string[] }) {
  const live = useRealtimeRefresh(tables);
  return <LiveIndicator live={live} />;
}
