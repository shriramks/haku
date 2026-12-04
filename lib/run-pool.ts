/**
 * Runs `work` over `items`, at most `limit` at a time, and calls `onDone` with the count after each one.
 * Resolves with the items that failed (returned false or threw), in the order given.
 */
export async function runPool<T>(
  items: T[],
  limit: number,
  work: (item: T) => Promise<boolean>,
  onDone?: (done: number) => void,
): Promise<T[]> {
  const failed = new Set<number>()
  let next = 0
  let done = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      if (!(await work(items[i]).catch(() => false))) failed.add(i)
      onDone?.(++done)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return items.filter((_, i) => failed.has(i))
}
