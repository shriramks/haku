/**
 * Every row of a query, read page by page: Supabase returns at most its row limit (1000 by default) per request,
 * silently. `page` must order by a unique column last, so no row falls between pages. Reading stops at an empty
 * page, so it holds whatever the limit is set to.
 */
export async function selectAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = []
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + 999)
    if (error) return { data: [], error }
    if (!data?.length) return { data: rows, error: null }
    rows.push(...data)
  }
}
