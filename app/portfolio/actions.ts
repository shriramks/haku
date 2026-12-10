'use server'
import type { TradeSymbols } from '@/lib/trade-chips'
import { after } from 'next/server'

import { revalidatePath } from 'next/cache'
import { expireTag } from '@/lib/expire-tag'
import { createSupabaseServerClient } from '@/lib/supabase-server'
import { getUserId, getMFFunds, getMFTransactions, getSGBTransactions, getPPFTransactions, getEPFTransactions, getFxRateOn, getTradeSymbols } from '@/lib/data'
import { getStocks } from '@/lib/stock-master'
import { createSupabaseServiceClient } from '@/lib/supabase-service'
import { searchMfSchemes, type MfSchemeResult } from '@/lib/mf-schemes'
import type { MFund, MFTransaction, SGBTransaction, PPFTransaction, EPFTransaction } from '@/lib/portfolio-types'

/**
 * Fetches all portfolio-table data (MF/Gold/PPF/EPF) via the unstable_cache-wrapped
 * getters in lib/data.ts — used by TransactionsClient's lazy portfolio load so repeat
 * visits hit the warm Data Cache instead of a fresh Supabase round trip per table.
 */
export async function loadPortfolioTables(): Promise<{
  mfFunds: MFund[]
  mfTransactions: MFTransaction[]
  sgbTransactions: SGBTransaction[]
  ppfTransactions: PPFTransaction[]
  epfTransactions: EPFTransaction[]
}> {
  const [mfFunds, mfTransactions, sgbTransactions, ppfTransactions, epfTransactions] = await Promise.all([
    getMFFunds(),
    getMFTransactions(),
    getSGBTransactions(),
    getPPFTransactions(),
    getEPFTransactions(),
  ])
  return { mfFunds, mfTransactions, sgbTransactions, ppfTransactions, epfTransactions }
}

/** What the Add transaction sheet offers, read when it opens. */
export async function loadAddOptions(): Promise<TradeSymbols & {
  /** Quote currency of every symbol that is not INR (from the `stocks` master), by symbol. */
  currencies: Record<string, string>
  /** Funds with units left. */
  heldFunds: MFund[]
}> {
  const [trades, funds, txns] = await Promise.all([getTradeSymbols(), getMFFunds(), getMFTransactions()])
  const currencies = Object.fromEntries(
    Object.values(await getStocks(trades.symbols)).filter(s => s.currency !== 'INR').map(s => [s.symbol, s.currency]),
  )
  const units = new Map<string, number>()
  for (const t of txns) units.set(t.fund_id, (units.get(t.fund_id) ?? 0) + (t.trade_type === 'buy' ? 1 : -1) * Number(t.units))
  const heldFunds = funds
    .filter(f => (units.get(f.id) ?? 0) > 0.0001)
    .sort((a, b) => a.scheme_name.localeCompare(b.scheme_name))
  return { ...trades, currencies, heldFunds }
}

// ── MF ────────────────────────────────────────────────────────────────────────

export async function upsertMFund(schemeCode: string, schemeName: string, schemeType: string) {
  const userId = await getUserId()
  if (!userId) return { error: 'Not authenticated' }

  const sb = await createSupabaseServerClient()
  const { data, error } = await sb
    .from('mf_funds')
    .upsert({ user_id: userId, scheme_code: schemeCode, scheme_name: schemeName, scheme_type: schemeType },
             { onConflict: 'user_id,scheme_code' })
    .select('id')
    .single()

  if (error) return { error: error.message }
  expireTag('mf_funds')
  return { fundId: data.id }
}

/** AMFI scheme search for the Add Transaction sheet's MF tab (lib/mf-schemes.ts). Signed-in users only. */
export async function searchAmfiSchemes(query: string, debtOnly = false): Promise<{ schemes: MfSchemeResult[] } | { error: string }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not authenticated' }
  try {
    return { schemes: await searchMfSchemes(createSupabaseServiceClient(), query, new Date(), debtOnly, after) }
  } catch (err) {
    console.error('searchAmfiSchemes failed', err)
    return { error: 'Search failed' }
  }
}

export async function addMFTransaction(
  fundId: string,
  tradeDate: string,
  tradeType: 'buy' | 'sell',
  units: number,
  nav: number,
) {
  const userId = await getUserId()
  if (!userId) return { error: 'Not authenticated' }

  const sb = await createSupabaseServerClient()
  const { error } = await sb.from('mf_transactions').insert({
    user_id: userId, fund_id: fundId, trade_date: tradeDate,
    trade_type: tradeType, units, nav,
  })

  if (error) return { error: error.message }
  expireTag('mf_transactions')
  revalidatePath('/portfolio')
  return { ok: true }
}

// ── Gold (SGB / Physical) ─────────────────────────────────────────────────

/** An SGB purchase matures eight years on; a sale or physical gold has no maturity. */
function sgbMaturity(goldType: string, tradeType: string, tradeDate: string): string | null {
  if (goldType !== 'sgb' || tradeType !== 'buy') return null
  const d = new Date(tradeDate)
  d.setFullYear(d.getFullYear() + 8)
  return d.toISOString().split('T')[0]
}

export async function addGoldTransaction(
  goldType: 'sgb' | 'physical',
  name: string | null,
  tradeDate: string,
  tradeType: 'buy' | 'sell',
  grams: number,
  pricePerGram: number,
) {
  const userId = await getUserId()
  if (!userId) return { error: 'Not authenticated' }

  const sb = await createSupabaseServerClient()
  const { error } = await sb.from('sgb_transactions').insert({
    user_id: userId, trade_date: tradeDate, trade_type: tradeType,
    grams, price_per_gram: pricePerGram, maturity_date: sgbMaturity(goldType, tradeType, tradeDate),
    gold_type: goldType, name,
  })

  if (error) return { error: error.message }
  expireTag('sgb_transactions')
  revalidatePath('/portfolio')
  return { ok: true }
}

// ── PPF ───────────────────────────────────────────────────────────────────────

export async function addPPFTransaction(
  tradeDate: string,
  tradeType: PPFTransaction['trade_type'],
  amount: number,
) {
  const userId = await getUserId()
  if (!userId) return { error: 'Not authenticated' }

  const sb = await createSupabaseServerClient()
  const { error } = await sb.from('ppf_transactions').insert({
    user_id: userId, trade_date: tradeDate, trade_type: tradeType, amount,
  })

  if (error) return { error: error.message }
  expireTag('ppf_transactions')
  revalidatePath('/portfolio')
  return { ok: true }
}

// ── EPF ───────────────────────────────────────────────────────────────────────

/** `tradeDate` is the date added (credited); `wageMonth` is the first of the wage month (YYYY-MM-01), null for interest. */
export async function addEPFTransaction(
  tradeDate: string,
  tradeType: 'deposit' | 'interest',
  amount: number,
  wageMonth: string | null,
) {
  const userId = await getUserId()
  if (!userId) return { error: 'Not authenticated' }

  const sb = await createSupabaseServerClient()
  const { error } = await sb.from('epf_transactions').insert({
    user_id: userId, trade_date: tradeDate, wage_month: wageMonth, trade_type: tradeType, amount,
  })

  if (error) return { error: error.message }
  expireTag('epf_transactions')
  revalidatePath('/portfolio')
  return { ok: true }
}

export async function setPPFBalanceOverride(balance: number, asOfDate: string) {
  const userId = await getUserId()
  if (!userId) return { error: 'Not authenticated' }

  const sb = await createSupabaseServerClient()
  const { error } = await sb
    .from('ppf_balance_override')
    .upsert({ user_id: userId, balance, as_of_date: asOfDate, updated_at: new Date().toISOString() },
             { onConflict: 'user_id' })

  if (error) return { error: error.message }
  expireTag('ppf_balance_override')
  revalidatePath('/portfolio')
  return { ok: true }
}

// ── Edit and delete ───────────────────────────────────────────────────────────
// `amount` is a generated column on mf_transactions and sgb_transactions: it is never written.

const TXN_TABLES = {
  mf:   { table: 'mf_transactions',  columns: 'id, fund_id, trade_date, trade_type, units, nav, amount' },
  gold: { table: 'sgb_transactions', columns: 'id, trade_date, trade_type, grams, price_per_gram, amount, maturity_date, gold_type, name' },
  ppf:  { table: 'ppf_transactions', columns: 'id, trade_date, trade_type, amount, notes' },
  epf:  { table: 'epf_transactions', columns: 'id, trade_date, wage_month, trade_type, amount, notes' },
} as const

type PortfolioAsset = keyof typeof TXN_TABLES
type Saved<T> = { row: T; error: null } | { row: null; error: string }

const SAVE_FAILED = 'Could not save'
const isDate = (d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
const isPositive = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0

/** Drops the asset's cache tag and re-renders /portfolio, whose totals and XIRR are computed server-side. */
function transactionsChanged(asset: PortfolioAsset) {
  expireTag(TXN_TABLES[asset].table)
  revalidatePath('/portfolio')
}

/** Updates one of the caller's rows and returns it as stored. A row that was not updated is an error, never a silent success. */
async function updateRow<T>(asset: PortfolioAsset, id: string, patch: Record<string, unknown>): Promise<Saved<T>> {
  const userId = await getUserId()
  if (!userId) return { row: null, error: 'Not signed in' }
  const { table, columns } = TXN_TABLES[asset]
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.from(table).update(patch).eq('id', id).eq('user_id', userId).select(columns).single()
  if (error || !data) return { row: null, error: SAVE_FAILED }
  transactionsChanged(asset)
  return { row: data as unknown as T, error: null }
}

export async function updateMFTransaction(
  id: string,
  { units, nav, trade_date }: { units: number; nav: number; trade_date: string },
): Promise<Saved<MFTransaction>> {
  if (!isDate(trade_date) || !isPositive(units) || !isPositive(nav)) return { row: null, error: SAVE_FAILED }
  return updateRow('mf', id, { units, nav, trade_date })
}

export async function updateGoldTransaction(
  id: string,
  { grams, price_per_gram, trade_date, name }: { grams: number; price_per_gram: number; trade_date: string; name: string | null },
): Promise<Saved<SGBTransaction>> {
  if (!isDate(trade_date) || !isPositive(grams) || !isPositive(price_per_gram)) return { row: null, error: SAVE_FAILED }
  const userId = await getUserId()
  if (!userId) return { row: null, error: 'Not signed in' }
  const sb = await createSupabaseServerClient()
  const { data: old } = await sb.from('sgb_transactions')
    .select('trade_date, trade_type, gold_type').eq('id', id).eq('user_id', userId).single()
  if (!old) return { row: null, error: SAVE_FAILED }
  return updateRow('gold', id, {
    grams, price_per_gram, trade_date, name,
    // Maturity follows the purchase date, so it moves only when that does.
    ...(old.trade_date !== trade_date && { maturity_date: sgbMaturity(old.gold_type, old.trade_type, trade_date) }),
  })
}

export async function updatePPFTransaction(
  id: string,
  { amount, trade_date, trade_type, notes }: Pick<PPFTransaction, 'amount' | 'trade_date' | 'trade_type' | 'notes'>,
): Promise<Saved<PPFTransaction>> {
  if (!isDate(trade_date) || !Number.isFinite(amount) || !amount) return { row: null, error: SAVE_FAILED }
  return updateRow('ppf', id, { amount, trade_date, trade_type, notes })
}

export async function updateEPFTransaction(
  id: string,
  { amount, trade_date, wage_month, trade_type, notes }: Pick<EPFTransaction, 'amount' | 'trade_date' | 'wage_month' | 'trade_type' | 'notes'>,
): Promise<Saved<EPFTransaction>> {
  if (!isDate(trade_date) || !Number.isFinite(amount) || !amount) return { row: null, error: SAVE_FAILED }
  return updateRow('epf', id, { amount, trade_date, wage_month, trade_type, notes })
}

export async function deletePortfolioTransaction(asset: PortfolioAsset, id: string): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  if (!Object.hasOwn(TXN_TABLES, asset)) return { error: 'Could not delete' }
  const sb = await createSupabaseServerClient()
  const { error } = await sb.from(TXN_TABLES[asset].table).delete().eq('id', id).eq('user_id', userId)
  if (error) return { error: 'Could not delete' }
  transactionsChanged(asset)
  return { error: null }
}

// ── FX ────────────────────────────────────────────────────────────────────────

/** USD->INR close on `date` (previous trading day's if none) — auto-fill for the Add / edit forms. Null when no history covers it. */
export async function getUsdInrOnDate(date: string): Promise<number | null> {
  return getFxRateOn(date)
}
