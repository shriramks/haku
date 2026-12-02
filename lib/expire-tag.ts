import { revalidateTag } from 'next/cache'

/**
 * Drops a cached read after a write, so the next request waits for fresh data. Every invalidation goes through here:
 * `revalidateTag(tag, {})` would serve the old data once more. `updateTag` does the same job but throws in an API route,
 * and some writers run in both.
 */
export function expireTag(tag: string): void {
  revalidateTag(tag, { expire: 0 })
}
