export function LiveIndicator({ live }: { live: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" title={live ? "Receiving live updates" : "Connecting to live updates…"}>
      <span className={live ? "relative flex size-2" : "flex size-2"}>
        {live && <span className="absolute inline-flex size-full animate-ping rounded-full bg-running opacity-60" />}
        <span className={`relative inline-flex size-2 rounded-full ${live ? "bg-running" : "bg-idle"}`} />
      </span>
      {live ? "Live" : "Offline"}
    </span>
  );
}
