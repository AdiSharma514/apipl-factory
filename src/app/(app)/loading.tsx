/** Shown instantly on every navigation while the server prepares the page. */
export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl animate-pulse space-y-4" aria-busy="true" aria-label="Loading">
      <div className="h-3 w-28 rounded bg-muted" />
      <div className="h-7 w-64 rounded bg-muted" />
      <div className="h-4 w-96 max-w-full rounded bg-muted" />
      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-24 rounded-lg border bg-card" />)}
      </div>
      <div className="h-80 rounded-lg border bg-card" />
    </div>
  );
}
