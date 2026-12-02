import type { createSupabaseServiceClient } from './supabase-service'

/**
 * Whether anything is dated in a FY: a stock or gold ETF trade, an MF or SGB trade, or any PPF entry. Such a year
 * cannot be deleted. Physical gold, EPF and dividends do not count. Null when it could not be checked.
 */
export async function fyHasTrades(
  sb: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  fy: { start_date: string; end_date: string },
): Promise<boolean | null> {
  const dated = (table: string) => sb.from(table).select('id')
    .eq('user_id', userId).gte('trade_date', fy.start_date).lte('trade_date', fy.end_date)
  const results = await Promise.all([
    dated('transactions').limit(1),
    dated('mf_transactions').limit(1),
    dated('sgb_transactions').eq('gold_type', 'sgb').limit(1),
    dated('ppf_transactions').limit(1),
  ])
  if (results.some(r => r.data?.length)) return true
  return results.some(r => r.error) ? null : false
}
