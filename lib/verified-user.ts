import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The signed-in user's id, or null. The id is read from the access token after getClaims() has verified it.
 * Never take it from getSession() on the server: that returns whatever the cookie says, and the id reaches
 * service-role queries, which row security does not check.
 */
export async function verifiedUserId(auth: Pick<SupabaseClient['auth'], 'getClaims'>): Promise<string | null> {
  try {
    const { data } = await auth.getClaims()
    return data?.claims.sub ?? null
  } catch {
    return null // getClaims throws, rather than returning an error, for an expired token
  }
}
