export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl animate-pulse space-y-4" aria-busy="true" aria-label="Loading">
      <div className="h-4 w-32 rounded bg-muted" />
      <div className="h-8 w-72 rounded bg-muted" />
      <div className="h-10 w-full max-w-xl rounded bg-muted" />
      <div className="h-96 rounded-lg border bg-card" />
    </div>
  );
}
