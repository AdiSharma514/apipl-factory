/**
 * Supabase returns at most 1,000 rows per request (Data API "max rows").
 * allRows() reads a list page by page until every row is loaded (up to `max`).
 * Give the query a stable order (ending in a unique column such as id) so pages do not overlap.
 */
type Page<T> = { data: T[] | null; error: { message: string } | null };
type Rangeable<T> = { range(from: number, to: number): PromiseLike<Page<T>> };

export const PAGE = 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function allRows<T = any>(q: Rangeable<T>, max = 50000): Promise<{ data: T[]; error: { message: string } | null }> {
  const out: T[] = [];
  for (let from = 0; from < max; from += PAGE) {
    const { data, error } = await q.range(from, Math.min(from + PAGE, max) - 1);
    if (error) return { data: out, error };
    out.push(...(data ?? []));
    if (!data || data.length < Math.min(PAGE, max - from)) break;
  }
  return { data: out, error: null };
}
