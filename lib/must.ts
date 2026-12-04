/**
 * A read's rows, or a thrown error. A failed read must never pass for an empty one: inside `unstable_cache` the empty
 * result would be kept and shown until the entry expired. A rejection is not cached.
 */
export function must<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(error.message)
  return data
}
