export default function Loading() {
  return (
    <div className="mx-auto max-w-[1700px] animate-pulse space-y-4">
      <div className="h-8 w-72 rounded bg-muted" />
      <div className="h-10 w-full rounded bg-muted" />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-72 rounded-lg bg-muted" />)}
      </div>
    </div>
  );
}
