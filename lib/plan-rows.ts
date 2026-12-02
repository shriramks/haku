import type { SupabaseClient } from '@supabase/supabase-js'
import { GOLD_BAND_SYMBOL } from './sleeves'

/**
 * The caller's plan rows that are priced like a stock: every stock row plus the gold ETF row (GOLDCASE, #199).
 * Stock features start here rather than from `stock_allocations`, so a PPF, fund or SGB row can never reach them.
 */
export function stockPlanRows(client: SupabaseClient, userId: string, columns: string) {
  return client
    .from('stock_allocations')
    .select(columns as '*')   // Supabase's column parser runs out of memory on a plain `string`
    .eq('user_id', userId)
    .or(`kind.eq.stock,and(kind.eq.gold,symbol.eq.${GOLD_BAND_SYMBOL})`)
}
