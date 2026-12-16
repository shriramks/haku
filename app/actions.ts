'use server'
import { revalidatePath } from 'next/cache'
import { expireTag } from '@/lib/expire-tag'
import { createSupabaseServiceClient } from '@/lib/supabase-service'
import { MILESTONE_KEYS, type MilestoneKey } from '@/lib/advance-tax'
import { getUserId, getTransactions, getGoldEtfTransactions, getLatestSnapshot } from '@/lib/data'
import { fiscalQuarterLabel, fyName } from '@/lib/fy-utils'
import { fyHasTrades } from '@/lib/fy-trades'
import { refreshStockPrices as refreshStockPricesImpl } from '@/lib/stock-price-refresh'
import { GATE_KEYS, type GateScores } from '@/lib/investability'
import { mergeByRecency } from '@/lib/compute'
import { selectAll } from '@/lib/select-all'
import { newTrades } from '@/lib/import-dedupe'
import { validateChanges, type PlanChanges } from '@/lib/plan-save'
import { ensureStocks, getStocks, type Stock } from '@/lib/stock-master'
import { fetchYahooInstrument, fetchUsdInrOn, yahooListingExists } from '@/lib/market-data'
import { isValidYahooSymbol } from '@/lib/instrument'
import { isGoldEtfSymbol, PPF_SYMBOL, GOLD_SYMBOL } from '@/lib/sleeves'
import { tradeFxRate } from '@/lib/trade-fx'
import { isValidStockSymbol } from '@/lib/stock-master'
import { deriveBandInputs, isIndexCategory } from '@/lib/band-calculator'
import { buildFinancialsEditFields, type FinancialsEdit } from '@/lib/band-generate'
import { ALL_CATEGORIES, type StockCategory } from '@/lib/types'
import type { Transaction, DividendTransaction, BuyBandSnapshot, BuyBand, BuyTranche, FiscalYear } from '@/lib/types'

/**
 * Plan Edit mode's Done (#194): saves the budget, the sleeve split, every changed row % and every added row in one
 * database transaction (`save_plan`), then refreshes both caches, which re-renders the screen. Returns the reason it was
 * refused — in which case nothing was written — or null.
 */
export async function savePlan(changes: PlanChanges): Promise<{ error: string | null }> {
  const invalid = validateChanges(changes)
  if (invalid) return { error: invalid }
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  const { error } = await createSupabaseServiceClient().rpc('save_plan', {
    p_user_id: userId,
    p_fy_id: changes.fyId,
    p_budget: changes.total_budget_inr,
    p_equity: changes.equity_pct,
    p_debt: changes.debt_pct,
    p_gold: changes.gold_pct,
    p_updates: changes.updates,
    p_adds: changes.adds,
  })
  if (error) return { error: error.code === '23505' ? 'That instrument is already in the plan' : error.message }
  expireTag('fiscal_years')
  revalidatePath('/', 'layout')
  return { error: null }
}

export async function revalidateBuyBands() {
  expireTag('buy_bands')
}

/**
 * Bands "Refresh CMP": fetches the symbols' latest prices server-side and saves them to stock_prices (#151). Bands and
 * their inputs change only on Regen Bands; the one thing written to buy_bands here is the 52W low / high.
 * `createMissing` (stock detail) makes the band row to hold it if there is none.
 * `failed` lists the symbols whose price was not fetched or not saved. stock_prices is uncached; revalidatePath
 * purges the client router cache so Portfolio / stock detail show the new price.
 */
export async function refreshBandPrices(
  symbols: string[], { createMissing = false }: { createMissing?: boolean } = {},
): Promise<{ failed: string[] }> {
  const userId = await getUserId()
  const quotes = userId ? await refreshStockPricesImpl(symbols) : null
  if (!userId || !quotes) return { failed: symbols }
  const sb = createSupabaseServiceClient()
  const saved = await Promise.all(symbols.map(async symbol => {
    if (quotes.prices[symbol] == null) return false
    const week52 = quotes.week52[symbol]
    if (week52?.low == null && week52?.high == null) return true
    const patch = { week_52_low: week52.low, week_52_high: week52.high }
    const updated = await sb.from('buy_bands').update(patch).eq('user_id', userId).eq('symbol', symbol).select('id')
    if (updated.error) return false
    if (updated.data?.length || !createMissing) return true
    const created = await sb.from('buy_bands').upsert({ user_id: userId, symbol, anchor_type: 'PE', ...patch }, { onConflict: 'user_id,symbol' })
    return !created.error
  }))
  expireTag('buy_bands')
  revalidatePath('/', 'layout')
  return { failed: symbols.filter((_, i) => !saved[i]) }
}

/** Risk Overlay on one band: a multiplier between 0 and 1, or null to clear it. */
export async function setRiskMultiplier(bandId: string, multiplier: number | null): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  if (multiplier !== null && !(multiplier > 0 && multiplier < 1)) return { error: 'Enter a value between 0 and 1' }
  const { data, error } = await createSupabaseServiceClient()
    .from('buy_bands').update({ risk_multiplier: multiplier }).eq('id', bandId).eq('user_id', userId).select('id').single()
  if (error || !data) return { error: 'Could not save' }
  expireTag('buy_bands')
  return { error: null }
}

/** Investability scores edited by hand. */
export async function saveInvestability(
  symbol: string, scores: GateScores, rationale: Record<string, string>,
): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  const gates = GATE_KEYS.map(k => [k, scores[k]] as const)
  if (!isValidStockSymbol(symbol) || gates.some(([, v]) => !Number.isInteger(v) || v < 0 || v > 5)) return { error: 'Could not save' }
  const total = gates.reduce((s, [, v]) => s + v, 0)
  const { error } = await createSupabaseServiceClient().from('investability').upsert({
    user_id: userId, symbol, ...Object.fromEntries(gates),
    total_score: total, investable: total >= 20 && scores.g7_governance > 0,
    rationale, assessed_at: new Date().toISOString(),
  }, { onConflict: 'user_id,symbol' })
  if (error) return { error: 'Could not save' }
  revalidatePath('/', 'layout')
  return { error: null }
}

/** One advance tax date's payment; the others keep their stored values. */
export async function saveAdvanceTaxPaid(
  fyId: string, instalment: MilestoneKey, amount: number,
): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  if (!MILESTONE_KEYS.includes(instalment) || !(amount >= 0 && Number.isFinite(amount))) return { error: 'Enter a valid amount' }
  const sb = createSupabaseServiceClient()
  const fy = await sb.from('fiscal_years').select('id').eq('id', fyId).eq('user_id', userId).single()
  if (fy.error || !fy.data) return { error: 'Could not save' }
  const { error } = await sb.from('advance_tax_paid')
    .upsert({ user_id: userId, fy_id: fyId, [instalment]: amount }, { onConflict: 'user_id,fy_id' })
  if (error) return { error: 'Could not save' }
  revalidatePath('/', 'layout')
  return { error: null }
}

export interface InstrumentLookup {
  yahooSymbol: string
  name: string
  exchange: string
  currency: string
  price: number
}

/** Quote-confirms an overseas ticker. Only USD quotes are supported: the trade-date rate table is USD->INR. */
async function confirmOverseas(yahooSymbol: string): Promise<{ instrument: InstrumentLookup | null; error: string | null }> {
  const symbol = yahooSymbol.trim().toUpperCase()
  if (!isValidYahooSymbol(symbol)) return { instrument: null, error: 'No quote found' }
  const q = await fetchYahooInstrument(symbol)
  if (!q) return { instrument: null, error: 'No quote found' }
  if (q.currency !== 'USD') return { instrument: null, error: `${q.currency} quotes are not supported` }
  return { instrument: { yahooSymbol: symbol, name: q.name, exchange: q.exchange.toUpperCase() || 'OTHER', currency: q.currency, price: q.price }, error: null }
}

/** Add Stock "Other": what Yahoo says this ticker is (name, venue, currency, last price). Writes nothing. */
export async function lookupInstrument(yahooSymbol: string): Promise<{ instrument: InstrumentLookup | null; error: string | null }> {
  if (!(await getUserId())) return { instrument: null, error: 'Not signed in' }
  return confirmOverseas(yahooSymbol)
}

/**
 * Creates the shared `stocks` master row for an overseas instrument added in Plan. The venue,
 * currency and name come from a fresh server-side Yahoo quote, never from the client, because the
 * master is read by every user, and the symbol must equal the ticker's base and not be an NSE listing.
 * An existing row is never overwritten: a symbol already mapped to a different ticker is an error. Returns the venue to store on the plan row.
 */
export async function registerInstrument(
  symbol: string,
  yahooSymbol: string,
): Promise<{ exchange: string | null; name: string; error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { exchange: null, name: '', error: 'Not signed in' }
  const sym = symbol.trim().toUpperCase()
  if (!isValidStockSymbol(sym)) return { exchange: null, name: '', error: 'Invalid symbol' }
  const { instrument, error } = await confirmOverseas(yahooSymbol)
  if (!instrument) return { exchange: null, name: '', error }
  // The master is shared by every user, so the app symbol must be the ticker itself (VUAA <- VUAA.L),
  // and must not be a symbol that already resolves as an NSE listing: either would let one user point
  // another user's symbol at a different instrument's price.
  if (instrument.yahooSymbol.split('.')[0] !== sym) {
    return { exchange: null, name: '', error: `Symbol must be ${instrument.yahooSymbol.split('.')[0]}` }
  }
  // Fail closed: if Yahoo cannot say whether SYMBOL.NS exists, do not write the shared master.
  const nse = await yahooListingExists(`${sym}.NS`)
  if (nse === null) return { exchange: null, name: '', error: 'Could not verify the symbol, try again' }
  if (nse) return { exchange: null, name: '', error: `${sym} is an Indian listing` }
  const stock: Stock = {
    symbol: sym, exchange: instrument.exchange, currency: instrument.currency,
    yahooSymbol: instrument.yahooSymbol, region: 'us', name: instrument.name,
  }
  const master = await ensureStocks([sym], { [sym]: stock }, userId)
  const row = master?.[sym]
  if (!row) return { exchange: null, name: '', error: 'Could not save the instrument' }
  if (row.yahooSymbol.toUpperCase() !== instrument.yahooSymbol) {
    return { exchange: null, name: '', error: `${sym} is already set up as ${row.yahooSymbol}` }
  }
  return { exchange: row.exchange, name: row.name, error: null }
}

// ── Buy level writes ─────────────────────────────────────────────────────────
// Hand edits to `buy_tranches`. A row that was not written is an error, never a silent success.

const TRANCHE_COLUMNS = 'id, symbol, qty, price, sort_order, fy_id, created_at'

export async function addBuyTranche(
  input: { symbol: string; fy_id: string; qty: number; price: number; sort_order: number }
): Promise<{ row: BuyTranche; error: null } | { row: null; error: string }> {
  const userId = await getUserId()
  if (!userId) return { row: null, error: 'Not signed in' }
  const { symbol, fy_id, qty, price, sort_order } = input
  if (!isValidStockSymbol(symbol) || !fy_id) return { row: null, error: 'Could not save' }
  if (!positive(qty) || !positive(price)) return { row: null, error: 'Enter quantity and price' }
  const { data, error } = await createSupabaseServiceClient()
    .from('buy_tranches')
    .insert({ user_id: userId, symbol, fy_id, qty, price, sort_order })
    .select(TRANCHE_COLUMNS)
    .single()
  if (error || !data) return { row: null, error: 'Could not save' }
  expireTag('buy_tranches')
  return { row: data as BuyTranche, error: null }
}

export async function updateBuyTranche(id: string, qty: number, price: number): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  if (!positive(qty) || !positive(price)) return { error: 'Enter quantity and price' }
  const { data, error } = await createSupabaseServiceClient()
    .from('buy_tranches').update({ qty, price }).eq('id', id).eq('user_id', userId).select('id').single()
  if (error || !data) return { error: 'Could not save' }
  expireTag('buy_tranches')
  return { error: null }
}

export async function deleteBuyTranche(id: string): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  const { error } = await createSupabaseServiceClient()
    .from('buy_tranches').delete().eq('id', id).eq('user_id', userId)
  if (error) return { error: 'Could not delete' }
  expireTag('buy_tranches')
  return { error: null }
}

/** Removes every level of a symbol in a FY (Clear all). */
export async function clearBuyTranches(symbol: string, fyId: string): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  const { error } = await createSupabaseServiceClient()
    .from('buy_tranches').delete().eq('user_id', userId).eq('symbol', symbol).eq('fy_id', fyId)
  if (error) return { error: 'Could not delete' }
  expireTag('buy_tranches')
  return { error: null }
}

/** Fetches all stock transactions (all FYs) — used by TransactionsClient to expand history beyond the initial current-FY slice. Hits the unstable_cache so it's fast when warm. */
export async function loadAllStockTransactions(): Promise<Transaction[]> {
  return mergeByRecency(await getTransactions(), await getGoldEtfTransactions())
}

/** Batch-upserts dividend rows (keyed on user_id + symbol + ex_date) */
export async function saveDividends(
  rows: Pick<DividendTransaction, 'symbol' | 'exchange' | 'ex_date' | 'per_share' | 'shares'>[]
): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  if (rows.length === 0) return { error: null }
  const { error } = await createSupabaseServiceClient()
    .from('dividend_transactions')
    .upsert(
      rows.map(r => ({ ...r, user_id: userId })),
      { onConflict: 'user_id,symbol,ex_date' }
    )
  if (error) return { error: 'Could not save dividends' }
  expireTag('dividend_transactions')
  return { error: null }
}

type SnapFields = Pick<BuyBandSnapshot, 'pat_now' | 'pat_3yr_ago' | 'op_profit_cr' | 'revenue_cr' | 'g_computed' | 'op_margin'>

/** Inserts a snapshot row only when any numeric field differs from the latest stored one */
export async function saveSnapshotIfChanged(
  symbol: string,
  snap: SnapFields,
  label: string | null
): Promise<void> {
  const userId = await getUserId()
  if (!userId) return
  const latest = await getLatestSnapshot(symbol)
  const fields: (keyof SnapFields)[] = ['pat_now', 'pat_3yr_ago', 'op_profit_cr', 'revenue_cr', 'g_computed', 'op_margin']
  const changed = !latest || fields.some(f => snap[f] !== latest[f])
  if (!changed) return
  await createSupabaseServiceClient()
    .from('buy_band_snapshots')
    .insert({ ...snap, user_id: userId, symbol, label })
  expireTag('buy_band_snapshots')
}

/**
 * Financials sheet Save: writes the edited inputs to `buy_bands`, revalidates, and (equity only)
 * records the quarterly snapshot. The category comes from the user's plan row, never the client,
 * so an index row cannot be saved with equity fields or vice versa. Index band prices are then
 * recomputed from the saved values by the generate route with refetch:false.
 */
export async function saveBandFinancials(
  symbol: string,
  edit: FinancialsEdit,
): Promise<{ band: BuyBand | null; error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { band: null, error: 'Not signed in' }
  const sym = symbol.trim().toUpperCase()
  const db = createSupabaseServiceClient()

  const { data: alloc } = await db
    .from('stock_allocations').select('category').eq('user_id', userId).eq('symbol', sym).limit(1).maybeSingle()
  if (!alloc?.category) return { band: null, error: `${sym} is not in your allocations` }
  if (isIndexCategory(alloc.category) !== (edit.kind === 'index')) return { band: null, error: 'Wrong input type for this category' }

  const fields = buildFinancialsEditFields(edit, new Date().toISOString())
  const { data, error } = await db
    .from('buy_bands')
    .upsert({ user_id: userId, symbol: sym, anchor_type: 'PE', ...fields }, { onConflict: 'user_id,symbol' })
    .select()
    .single()
  if (error || !data) return { band: null, error: error?.message ?? 'Save returned no data' }

  expireTag('buy_bands')

  if (edit.kind === 'equity') {
    const { snapshot } = deriveBandInputs(alloc.category, edit)
    if (snapshot) await saveSnapshotIfChanged(sym, snapshot, fiscalQuarterLabel(new Date()))
  }
  return { band: data as BuyBand, error: null }
}

// ── Stock transaction writes ──────────────────────────────────────────────────
// All writes to `transactions` go through these actions so the 'transactions'
// cache tag is invalidated — browser-side writes have no revalidation path.

export interface StockTxnInput {
  symbol: string
  exchange: string
  trade_date: string
  trade_type: 'buy' | 'sell'
  quantity: number
  /** In the instrument's own currency. */
  price: number
  /** INR per unit of the instrument's currency, only when typed; otherwise fetched for trade_date. Ignored (stored as 1) for an INR instrument. */
  fx_rate?: number
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

/** A `transactions` row as written: only these fields, with the rate and venue resolved server-side. */
interface TradeRow {
  symbol: string; exchange: string; trade_date: string; trade_type: 'buy' | 'sell'
  quantity: number; price: number; fx_rate: number
}

/** The fields a client may set on a trade; everything else on the object it sent is ignored. */
function tradeFieldError(t: { trade_date: unknown; quantity: unknown; price: unknown }): string | null {
  if (typeof t.trade_date !== 'string' || !ISO_DATE.test(t.trade_date)) return 'Invalid date'
  if (!positive(t.quantity) || !positive(t.price)) return 'Enter quantity and price'
  return null
}

/** A foreign trade saved without a typed rate, and Yahoo gave none: the caller asks for it. */
const NO_RATE = { error: "The USD to INR rate couldn't be fetched", needsRate: true }

/** Inserts a stock transaction. */
export async function addStockTransaction(
  input: StockTxnInput
): Promise<{ error: string | null; needsRate?: boolean }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  if (!isValidStockSymbol(input.symbol)) return { error: 'Invalid symbol' }
  if (input.trade_type !== 'buy' && input.trade_type !== 'sell') return { error: 'Invalid trade type' }
  const fieldError = tradeFieldError(input)
  if (fieldError) return { error: fieldError }
  const svc = createSupabaseServiceClient()
  // The instrument master is kept in step with what is traded, so the price pull can resolve the symbol.
  const master = await ensureStocks([input.symbol], {}, userId)
  if (!master) return { error: 'Could not save the instrument' }
  const stock = master[input.symbol]
  const typed = input.fx_rate !== undefined || stock?.currency !== 'USD'
  const fxRate = tradeFxRate(stock, typed ? input.fx_rate : await fetchUsdInrOn(input.trade_date) ?? undefined)
  if (fxRate === null) return typed ? { error: 'Enter the rate' } : NO_RATE
  const { error } = await svc.from('transactions').insert({
    symbol: input.symbol, exchange: master[input.symbol]?.exchange ?? 'NSE',
    trade_date: input.trade_date, trade_type: input.trade_type,
    quantity: input.quantity, price: input.price, fx_rate: fxRate,
    user_id: userId,
  })
  if (error) return { error: error.message }
  expireTag('transactions')
  return { error: null }
}

/** Updates qty/price/date of a stock transaction. A new date takes that date's rate unless one is typed. */
export async function updateStockTransaction(
  id: string,
  patch: { quantity: number; price: number; trade_date: string; fx_rate?: number }
): Promise<{ error: string | null; fxRate?: number }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  const fieldError = tradeFieldError(patch)
  if (fieldError) return { error: fieldError }
  const svc = createSupabaseServiceClient()
  // The row's own instrument decides whether a rate applies (INR rows stay at 1).
  const { data: row } = await svc.from('transactions').select('symbol, trade_date, fx_rate').eq('id', id).eq('user_id', userId).single()
  if (!row) return { error: 'Transaction not found' }
  const stock = (await getStocks([row.symbol]))[row.symbol]
  let requested = patch.fx_rate
  if (requested === undefined && stock?.currency === 'USD') {
    requested = patch.trade_date === row.trade_date ? Number(row.fx_rate) : await fetchUsdInrOn(patch.trade_date) ?? undefined
  }
  const fxRate = tradeFxRate(stock, requested)
  if (fxRate === null) return { error: patch.fx_rate === undefined ? `${NO_RATE.error}. Type the rate and save again` : 'Enter the rate' }
  const { error } = await svc.from('transactions')
    .update({ quantity: patch.quantity, price: patch.price, trade_date: patch.trade_date, fx_rate: fxRate })
    .eq('id', id)
    .eq('user_id', userId)
  if (error) return { error: error.message }
  expireTag('transactions')
  return { error: null, fxRate }
}

export async function deleteStockTransaction(id: string): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  const { error } = await createSupabaseServiceClient()
    .from('transactions')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
  if (error) return { error: error.message }
  expireTag('transactions')
  return { error: null }
}

/**
 * Inserts a CSV import's stock transactions, skipping those already stored (`newTrades`), in one statement: all of
 * them are saved or none is.
 */
export async function importStockTransactions(
  rows: StockTxnInput[]
): Promise<{ error: string | null; imported?: number; skipped?: number }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  if (rows.length === 0) return { error: null, imported: 0, skipped: 0 }
  const svc = createSupabaseServiceClient()

  // Validate every row before any Yahoo / master work or write.
  for (const r of rows) {
    if (!isValidStockSymbol(r.symbol)) return { error: `Invalid symbol ${r.symbol}` }
    if (r.trade_type !== 'buy' && r.trade_type !== 'sell') return { error: 'Invalid trade type' }
    const fieldError = tradeFieldError(r)
    if (fieldError) return { error: fieldError }
  }

  const symbols = [...new Set(rows.map(r => r.symbol))]
  const master = await ensureStocks(symbols, {}, userId)
  if (!master) return { error: 'Could not save the instruments' }
  const withRate: TradeRow[] = []
  for (const r of rows) {
    const fxRate = tradeFxRate(master[r.symbol], r.fx_rate)
    if (fxRate === null) return { error: `Enter the rate for ${r.symbol}` }
    withRate.push({
      symbol: r.symbol, exchange: master[r.symbol]?.exchange ?? 'NSE', trade_date: r.trade_date,
      trade_type: r.trade_type, quantity: r.quantity, price: r.price, fx_rate: fxRate,
    })
  }

  const dates = withRate.map(r => r.trade_date).sort()
  const stored = await selectAll((from, to) => svc.from('transactions')
    .select('symbol, trade_date, trade_type, quantity, price')
    .eq('user_id', userId)
    .in('symbol', symbols)
    .gte('trade_date', dates[0])
    .lte('trade_date', dates[dates.length - 1])
    .order('id')
    .range(from, to))
  if (stored.error) return { error: 'Could not check for trades already saved' }

  const inserts = newTrades(withRate, stored.data).map(r => ({ ...r, user_id: userId }))
  const skipped = withRate.length - inserts.length
  if (inserts.length === 0) return { error: null, imported: 0, skipped }
  const { error } = await svc.from('transactions').insert(inserts)
  if (error) return { error: error.message }
  expireTag('transactions')

  return { error: null, imported: inserts.length, skipped }
}

// ── Plan writes ──────────────────────────────────────────────────────────────
// A row that was not written is an error, never a silent success.

const planChanged = () => revalidatePath('/', 'layout')

export async function updatePlanRowCategory(id: string, category: StockCategory): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  if (!ALL_CATEGORIES.includes(category)) return { error: 'Could not save' }
  const { data, error } = await createSupabaseServiceClient()
    .from('stock_allocations').update({ category }).eq('id', id).eq('user_id', userId).select('id').single()
  if (error || !data) return { error: 'Could not save' }
  planChanged()
  return { error: null }
}

export async function removePlanRow(id: string): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  const { error } = await createSupabaseServiceClient()
    .from('stock_allocations').delete().eq('id', id).eq('user_id', userId)
  if (error) return { error: 'Could not remove' }
  planChanged()
  return { error: null }
}

export async function clearPlanRows(fyId: string): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  const { error } = await createSupabaseServiceClient()
    .from('stock_allocations').delete().eq('fy_id', fyId).eq('user_id', userId)
  if (error) return { error: 'Could not remove' }
  planChanged()
  return { error: null }
}

/**
 * Delete Plan: only a FY with no trades. One delete of the FY row; the database removes its plan rows, buy levels and
 * advance tax paid with it, so it all goes or none of it does.
 */
export async function deletePlan(fyId: string): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  const failed = { error: 'Could not delete' }
  const sb = createSupabaseServiceClient()
  const fy = await sb.from('fiscal_years').select('start_date, end_date').eq('id', fyId).eq('user_id', userId).single()
  if (fy.error || !fy.data) return failed
  const traded = await fyHasTrades(sb, userId, fy.data)
  if (traded === null) return failed
  if (traded) return { error: 'This year has trades' }
  const { error } = await sb.from('fiscal_years').delete().eq('id', fyId).eq('user_id', userId)
  if (error) return failed
  expireTag('fiscal_years')
  expireTag('buy_tranches')
  revalidatePath('/', 'layout')
  return { error: null }
}

const FY_COLUMNS = 'id, label, start_date, end_date, total_budget_inr, equity_pct, debt_pct, gold_pct'

/** Writes another FY's rows and sleeve split into `toFy`, which keeps its budget: one `save_plan` transaction. */
async function copyPlanRows(userId: string, fromFyId: string, toFy: { id: string; total_budget_inr: number }): Promise<string | null> {
  const sb = createSupabaseServiceClient()
  const [rows, from] = await Promise.all([
    sb.from('stock_allocations').select('symbol, exchange, kind, allocation_pct, category').eq('user_id', userId).eq('fy_id', fromFyId),
    sb.from('fiscal_years').select('equity_pct, debt_pct, gold_pct').eq('user_id', userId).eq('id', fromFyId).single(),
  ])
  if (rows.error || from.error || !from.data) return 'Could not copy the plan'
  if (!rows.data?.length) return null
  const { error } = await sb.rpc('save_plan', {
    p_user_id: userId,
    p_fy_id: toFy.id,
    p_budget: toFy.total_budget_inr,
    p_equity: Number(from.data.equity_pct),
    p_debt: Number(from.data.debt_pct),
    p_gold: Number(from.data.gold_pct),
    p_updates: [],
    p_adds: rows.data.map(r => ({ symbol: r.symbol, exchange: r.exchange, kind: r.kind, category: r.category, pct: Number(r.allocation_pct) })),
  })
  return error ? 'Could not copy the plan' : null
}

/** Copy plan: another FY's rows and split into an empty one. */
export async function copyAllocations(fromFyId: string, toFyId: string): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  const { data: toFy, error } = await createSupabaseServiceClient()
    .from('fiscal_years').select('id, total_budget_inr').eq('user_id', userId).eq('id', toFyId).single()
  if (error || !toFy) return { error: 'Could not copy the plan' }
  const failed = await copyPlanRows(userId, fromFyId, { id: toFy.id, total_budget_inr: Number(toFy.total_budget_inr) })
  if (failed) return { error: failed }
  expireTag('fiscal_years')
  planChanged()
  return { error: null }
}

/**
 * New Plan: the FY starting April `year`, with another FY's rows if asked. If the copy fails the new FY is removed,
 * so a plan is never left half-made. A year that already exists is returned as it is.
 */
export async function createPlan(
  { year, budget, copyFromId }: { year: number; budget: number; copyFromId: string | null },
): Promise<{ fy: FiscalYear; error: null } | { fy: null; error: string }> {
  const userId = await getUserId()
  if (!userId) return { fy: null, error: 'Not signed in' }
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return { fy: null, error: 'Select a fiscal year' }
  if (!positive(budget)) return { fy: null, error: 'Enter a valid budget' }
  const failed = { fy: null, error: 'Failed to create plan' }
  const label = fyName(year)
  const sb = createSupabaseServiceClient()
  const found = await sb.from('fiscal_years').select(FY_COLUMNS).eq('user_id', userId).eq('label', label).maybeSingle()
  if (found.error) return failed
  let fy = found.data
  if (!fy) {
    const created = await sb.from('fiscal_years')
      .insert({ user_id: userId, label, start_date: `${year}-04-01`, end_date: `${year + 1}-03-31`, total_budget_inr: budget })
      .select(FY_COLUMNS).single()
    if (created.error || !created.data) return failed
    fy = created.data
    if (copyFromId && await copyPlanRows(userId, copyFromId, { id: fy.id, total_budget_inr: budget })) {
      const undone = await sb.from('fiscal_years').delete().eq('user_id', userId).eq('id', fy.id)
      expireTag('fiscal_years')
      return { fy: null, error: undone.error ? `${label} was created without its rows` : 'Failed to create plan' }
    }
  }
  expireTag('fiscal_years')
  planChanged()
  return { fy: { ...fy, carryover_inr: 0 } as FiscalYear, error: null }
}

/**
 * Rename Ticker: everything the user holds under `from` (every year's plan rows, trades, bands, buy levels,
 * snapshots, investability, dividends) moves to `to` in one database transaction (`rename_symbol`).
 */
export async function renameSymbol(from: string, to: string): Promise<{ error: string | null }> {
  const userId = await getUserId()
  if (!userId) return { error: 'Not signed in' }
  const sym = to.trim().toUpperCase()
  if (!isValidStockSymbol(sym) || isGoldEtfSymbol(sym) || sym === PPF_SYMBOL || sym === GOLD_SYMBOL.sgb) return { error: 'Invalid symbol' }
  // The new symbol needs a master row to be priced; only a quoting NSE listing gets one.
  const master = await ensureStocks([sym], {}, userId)
  if (!master) return { error: 'Could not rename' }
  if (!master[sym]) return { error: `No NSE quote for ${sym}` }
  if (master[sym].exchange !== 'NSE') return { error: `${sym} is not an NSE listing` }
  const { error } = await createSupabaseServiceClient().rpc('rename_symbol', { p_user_id: userId, p_from: from, p_to: sym })
  if (error) return { error: error.message === 'SYMBOL_IN_USE' ? `${sym} is already in use` : 'Could not rename' }
  for (const tag of ['transactions', 'buy_bands', 'buy_tranches', 'buy_band_snapshots', 'dividend_transactions']) expireTag(tag)
  planChanged()
  return { error: null }
}
