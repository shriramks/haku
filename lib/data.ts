// Server-side data fetching helpers (used in Server Components only)
import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import { createSupabaseServerClient } from './supabase-server'
import { createSupabaseServiceClient } from './supabase-service'
import { verifiedUserId } from './verified-user'
import { GOLD_PRICE_KEY, heldSymbols, type StockPriceInfo } from './stock-prices'
import type { FiscalYear, StockAllocation, Transaction, FYTxn, BuyBand, BuyTranche, Investability, DividendTransaction, BuyBandSnapshot } from './types'
import type { MFund, MFTransaction, SGBTransaction, PPFTransaction, PPFBalanceOverride, EPFTransaction } from './portfolio-types'
import { USDINR_PRICE_KEY } from './fx'
import { selectAll } from './select-all'
import { must } from './must'
import { getStocks } from './stock-master'
import { activityBy, netDeployed, fundActivityByScheme, goldActivityByInstrument, type RowActivity } from './compute'
import { todayISO } from './formatter'
import { ppfDeposited, withCarryover, PPF_SYMBOL, GOLD_ETF_SYMBOLS, GOLD_ETF_IN_LIST } from './sleeves'
import { stockPlanRows } from './plan-rows'
import { fundDisplayName } from './fund-name'
import { fyHasTrades } from './fy-trades'
import { inrPerUnit } from './trade-fx'

// cache()         — deduplicates within a single request (per-render)
// unstable_cache  — persists across requests in the Next.js Data Cache
//
// Caching policy:
//   getFiscalYears  : the FY rows 1 hour (change only when a plan is created / edited); carryover is added per request
//   getBuyBands     : 5 min    — on-demand revalidated via expireTag('buy_bands') on generate
//   getBuyTranches  : 2 min    — on-demand revalidated via expireTag('buy_tranches') on generate
//   getTransactions / getTransactionsBySymbol : 1 hour — all writes go through
//     server actions in app/actions.ts which expireTag('transactions')
//   getMFFunds / getMFTransactions / getSGBTransactions / getPPFTransactions / getPPFOverride /
//     getEPFTransactions : 1 hour — all writes go through server actions in app/portfolio/actions.ts,
//     which expireTag the table's tag
//   getFxRateOn / getUsdInrRate : no cache on purpose (fx_rates is written by the Prices refresh route)
//   getMFNavs / getStockPrices / getGoldPrice : no cache on purpose — a Prices-button refresh must show on the next render
//   everything else : no cross-request cache — mutated client-side without server invalidation paths

export { getCurrentFY } from './fy-utils'

export const getUserId = cache(async (): Promise<string | null> => {
  const supabase = await createSupabaseServerClient()
  return verifiedUserId(supabase.auth)
})

/** Per-request dedupe + signed-out guard: `fn` runs with the user id, or the caller gets `fallback`. */
function userScoped<A extends unknown[], R>(fallback: R, fn: (userId: string, ...args: A) => Promise<R>) {
  return cache(async (...args: A): Promise<R> => {
    const userId = await getUserId()
    if (!userId) return Array.isArray(fallback) ? ([...fallback] as R) : fallback
    return fn(userId, ...args)
  })
}

interface CacheSpec { key: string[]; tags: string[]; revalidate: number }

/** `userScoped` over a cross-request Data Cache entry. `key` must change with the row shape — unstable_cache keys ignore the query. */
function cachedUserScoped<A extends unknown[], R>(spec: CacheSpec, fallback: R, fn: (userId: string, ...args: A) => Promise<R>) {
  return userScoped(fallback, unstable_cache(fn, spec.key, { revalidate: spec.revalidate, tags: spec.tags }))
}

/** The FY rows as stored. Their dates are all the row-activity getters need; everything else asks `getFiscalYears`. */
const getPlanYears = cachedUserScoped(
  { key: ['fiscal_years', 'no_stored_carryover'], tags: ['fiscal_years'], revalidate: 3600 },
  [],
  async (userId: string): Promise<Omit<FiscalYear, 'carryover_inr'>[]> => {
    const data = must(await createSupabaseServiceClient()
      .from('fiscal_years')
      .select('id, label, start_date, end_date, total_budget_inr, deploy_capital_inr, equity_pct, debt_pct, gold_pct')
      .eq('user_id', userId)
      .order('start_date', { ascending: true }))
    // numeric(5,2) can arrive as a string; the sleeve %s are numbers everywhere downstream
    return (data ?? []).map(fy => ({ ...fy, equity_pct: Number(fy.equity_pct), debt_pct: Number(fy.debt_pct), gold_pct: Number(fy.gold_pct) }))
  }
)

/**
 * Every FY, oldest first, with its carryover worked out from the transactions (`withCarryover`) — so correcting an
 * earlier year's entry moves later totals, and nothing has to be saved when a year ends.
 */
export const getFiscalYears = cache(async (): Promise<FiscalYear[]> => {
  const years = await getPlanYears()
  const today = todayISO()
  // Only an ended FY that has a later one passes anything on.
  const passing = years.slice(0, -1).filter(fy => fy.end_date < today)
  const deployed = await Promise.all(passing.map(async fy => [fy.id, await getFYDeployed(fy)] as const))
  return withCarryover(years, Object.fromEntries(deployed), today)
})

/**
 * Everything a FY put in, net of sales: every stock and gold ETF trade (planned or not), PPF deposits, and the MF
 * and SGB trades dated in it. Physical gold is not planned money.
 */
async function getFYDeployed(fy: Pick<FiscalYear, 'id' | 'start_date' | 'end_date'>): Promise<number> {
  const [stocks, etfs, ppf, mf, sgb] = await Promise.all([
    getTransactions(fy.id), getGoldEtfTransactions(fy.id), getPPFTransactions(), getMFTransactions(), getSGBTransactions(),
  ])
  const inFY = (t: { trade_date: string }) => t.trade_date >= fy.start_date && t.trade_date <= fy.end_date
  return netDeployed(stocks) + netDeployed(etfs)
    + ppfDeposited(ppf, fy.start_date, fy.end_date)
    + netDeployed(mf.filter(inFY)) + netDeployed(sgb.filter(t => t.gold_type === 'sgb' && inFY(t)))
}

/**
 * A FY's stock-priced allocations (`stockPlanRows`), largest first — what Bands and Stock Detail list.
 * The screens that show every row ask for `getPlanRows` explicitly.
 */
export const getAllocations = userScoped(
  [],
  async (userId: string, fyId: string): Promise<StockAllocation[]> => {
    const data = must(await stockPlanRows(createSupabaseServiceClient(), userId, 'id, fy_id, symbol, exchange, kind, allocation_pct, category')
      .eq('fy_id', fyId)
      .order('allocation_pct', { ascending: false }))
    return data ?? []
  }
)

/** Every plan row of a FY (stocks, PPF, …), largest first — what the Plan and Allocation screens list. */
export const getPlanRows = userScoped(
  [],
  async (userId: string, fyId: string): Promise<StockAllocation[]> => {
    const data = must(await createSupabaseServiceClient()
      .from('stock_allocations')
      .select('id, fy_id, symbol, exchange, kind, allocation_pct, category')
      .eq('user_id', userId)
      .eq('fy_id', fyId)
      .order('allocation_pct', { ascending: false }))
    return data ?? []
  }
)

/** A FY's plan rows with display names from the `stocks` master — the Plan and Allocation screens' list. */
export async function getPlanAllocations(fyId: string): Promise<StockAllocation[]> {
  const allocations = await getPlanRows(fyId)
  const stockSymbols = allocations.filter(a => a.kind === 'stock').map(a => a.symbol)
  const fundCodes = allocations.filter(a => a.kind === 'mf').map(a => a.symbol)
  const [stocks, fundNames] = await Promise.all([getStocks(stockSymbols), getSchemeNames(fundCodes)])
  return allocations.map(a => ({
    ...a,
    allocation_pct: Number(a.allocation_pct),
    name: (a.kind === 'mf' ? fundNames[a.symbol] : stocks[a.symbol]?.name) || undefined,
  }))
}

/** Display names (`fundDisplayName`) of AMFI schemes by code, from the `mf_schemes` master. A code it lacks is absent. */
export async function getSchemeNames(codes: string[]): Promise<Record<string, string>> {
  if (codes.length === 0) return {}
  const data = must(await createSupabaseServiceClient()
    .from('mf_schemes')
    .select('scheme_code, scheme_name')
    .in('scheme_code', codes))
  const out: Record<string, string> = {}
  for (const r of (data ?? []) as { scheme_code: string; scheme_name: string }[]) out[r.scheme_code] = fundDisplayName(r.scheme_name)
  return out
}

/** Stock or gold ETF rows of `transactions` (the two halves of the table), all of them or those dated in [from, to]. */
function stockTxnReader(key: string, half: 'stocks' | 'gold_etf') {
  return cachedUserScoped(
    { key: [key, 'by_trade_date'], tags: ['transactions'], revalidate: 3600 },
    [],
    async (userId: string, from?: string, to?: string): Promise<Transaction[]> => {
      let q = createSupabaseServiceClient()
        .from('transactions')
        .select('id, symbol, exchange, trade_date, trade_type, quantity, price, fx_rate, amount, notes, created_at')
        .eq('user_id', userId)
      q = half === 'gold_etf' ? q.in('symbol', [...GOLD_ETF_SYMBOLS]) : q.not('symbol', 'in', GOLD_ETF_IN_LIST)
      if (from && to) q = q.gte('trade_date', from).lte('trade_date', to)
      const ordered = q
        .order('trade_date', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id')
      const data = must(await selectAll((first, last) => ordered.range(first, last)))
      return data
    }
  )
}

/** A reader narrowed to a FY by its dates, so a trade counts whether or not the plan existed when it was entered. [] for an unknown FY. */
function byFY(read: (from?: string, to?: string) => Promise<Transaction[]>) {
  return cache(async (fyId?: string): Promise<Transaction[]> => {
    if (!fyId) return read()
    const fy = (await getPlanYears()).find(f => f.id === fyId)
    return fy ? read(fy.start_date, fy.end_date) : []
  })
}

/** Stock trades. Gold ETFs count as Gold, not Stocks (#197), so they are left out. */
export const getTransactions = byFY(stockTxnReader('transactions', 'stocks'))

/** The gold ETF buys and sells (GOLDCASE, GOLDBEES) — the Gold sleeve's half of `transactions`. */
export const getGoldEtfTransactions = byFY(stockTxnReader('transactions_gold_etf', 'gold_etf'))

/**
 * Each plan row's activity in a FY, from the cached transactions — the Plan screen's figures. The PPF row's
 * (deposits dated in the FY) sits under `PPF_SYMBOL`, so a row of any kind reads `activity[symbol]`.
 */
export async function getFYActivity(fyId: string): Promise<Record<string, RowActivity>> {
  const [txns, deposited, funds, gold] = await Promise.all([getTransactions(fyId), getFYPPFDeposits(fyId), getFYFundActivity(fyId), getFYGoldActivity(fyId)])
  const activity = { ...activityBy(txns, t => t.symbol), ...funds, ...gold }
  if (deposited > 0) activity[PPF_SYMBOL] = { bought: deposited, sold: 0, held: deposited }
  return activity
}

/**
 * Gold activity per plan-row symbol inside a FY — the plan's gold rows: SGB under `GOLD_SYMBOL.sgb` from
 * `sgb_transactions`, and each listed gold ETF (GOLDCASE) under its own symbol from `transactions`. {} for an unknown FY.
 */
export async function getFYGoldActivity(fyId: string): Promise<Record<string, RowActivity>> {
  const [years, txns, etfTxns] = await Promise.all([getPlanYears(), getSGBTransactions(), getGoldEtfTransactions(fyId)])
  const fy = years.find(f => f.id === fyId)
  if (!fy) return {}
  return { ...goldActivityByInstrument(txns, fy.start_date, fy.end_date), ...activityBy(etfTxns, t => t.symbol) }
}

/** MF activity per AMFI scheme code inside a FY — the plan's fund rows. {} for an unknown FY. */
export async function getFYFundActivity(fyId: string): Promise<Record<string, RowActivity>> {
  const [years, funds, txns] = await Promise.all([getPlanYears(), getMFFunds(), getMFTransactions()])
  const fy = years.find(f => f.id === fyId)
  return fy ? fundActivityByScheme(funds, txns, fy.start_date, fy.end_date) : {}
}

/** Holding id per AMFI scheme code, for the fund rows that already have a holding (their link target). */
export async function getFundIdsByScheme(): Promise<Record<string, string>> {
  return Object.fromEntries((await getMFFunds()).map(f => [f.scheme_code, f.id]))
}

/** PPF deposits dated inside a FY — what the plan's PPF row has invested. 0 for an unknown FY. */
export async function getFYPPFDeposits(fyId: string): Promise<number> {
  const [years, ppf] = await Promise.all([getPlanYears(), getPPFTransactions()])
  const fy = years.find(f => f.id === fyId)
  return fy ? ppfDeposited(ppf, fy.start_date, fy.end_date) : 0
}

/** Whether the FY has trades, so its plan cannot be deleted or cleared. True when it could not be checked. */
export async function getFYHasTrades(fy: Pick<FiscalYear, 'start_date' | 'end_date'>): Promise<boolean> {
  const userId = await getUserId()
  if (!userId) return true
  return (await fyHasTrades(createSupabaseServiceClient(), userId, fy)) ?? true
}

export const getTransactionsBySymbol = cachedUserScoped(
  { key: ['transactions_by_symbol', 'by_trade_date'], tags: ['transactions'], revalidate: 3600 },
  [],
  async (userId: string, symbol: string): Promise<Transaction[]> => {
    const data = must(await selectAll((from, to) => createSupabaseServiceClient()
      .from('transactions')
      .select('id, symbol, exchange, trade_date, trade_type, quantity, price, fx_rate, amount, notes')
      .eq('user_id', userId)
      .eq('symbol', symbol)
      .order('trade_date', { ascending: false })
      .order('id')
      .range(from, to)))
    return data
  }
)

/**
 * The Add-transaction picker's stock chips (root layout → BottomNav → AddTxnModal, and the /add shortcut page):
 * every stock-priced symbol (`stockPlanRows`) ever given an allocation in any FY, and every symbol currently held,
 * planned or not, so it can be sold.
 */
export const getTradeSymbols = userScoped(
  [],
  async (userId: string): Promise<string[]> => {
    const [plan, stocks, etfs] = await Promise.all([
      stockPlanRows(createSupabaseServiceClient(), userId, 'symbol'),
      getTransactions(),
      getGoldEtfTransactions(),
    ])
    return [...new Set([...(must(plan) ?? []).map(a => a.symbol as string), ...heldSymbols([...stocks, ...etfs])])].sort()
  }
)

export const getBuyBands = cachedUserScoped(
  { key: ['buy_bands'], tags: ['buy_bands'], revalidate: 300 },
  [],
  async (userId: string): Promise<BuyBand[]> => {
    const data = must(await createSupabaseServiceClient()
      .from('buy_bands')
      .select('id, symbol, anchor_type, eps, pat_now, pat_3yr_ago, roce_3yr_avg, mcap, index_level, index_pe, buy_low, buy_high, mid_low, mid_high, trim_price, cmp, week_52_low, week_52_high, last_updated_at, generated_at, is_current, notes, risk_multiplier, trend_cmp, trend_ma200w, trend_high_52w, gold_per_gram')
      .eq('user_id', userId)
      .order('generated_at', { ascending: false }))
    return data ?? []
  }
)

export const getMFFunds = cachedUserScoped(
  { key: ['mf_funds'], tags: ['mf_funds'], revalidate: 3600 },
  [],
  async (userId: string): Promise<MFund[]> => {
    const data = must(await createSupabaseServiceClient()
      .from('mf_funds')
      .select('id, scheme_code, scheme_name, scheme_type')
      .eq('user_id', userId)
      .order('scheme_name'))
    return (data ?? []) as MFund[]
  }
)

export const getMFTransactions = cachedUserScoped(
  { key: ['mf_transactions'], tags: ['mf_transactions'], revalidate: 3600 },
  [],
  async (userId: string): Promise<MFTransaction[]> => {
    const data = must(await selectAll((from, to) => createSupabaseServiceClient()
      .from('mf_transactions')
      .select('id, fund_id, trade_date, trade_type, units, nav, amount')
      .eq('user_id', userId)
      .order('trade_date', { ascending: true })
      .order('trade_type', { ascending: true })
      .order('id')
      .range(from, to)))
    return data as MFTransaction[]
  }
)

export interface MFNavInfo {
  nav: number
  prevNav: number | null
  navDate: string
}

/**
 * Latest + previous NAV per scheme, from `mf_navs` (written only by syncMfNav, which the
 * Prices button's refresh route calls — progress log #120.c). Public market data, not
 * user-scoped, so no user_id filter. Deliberately uncached, same reasoning as
 * getStockPrices: a refresh must show on the very next render. `prevNav` is already
 * null-guarded at write time (stuck-feed gaps never reach it), so this only maps columns.
 * Schemes with no saved row are simply absent from the result.
 */
export async function getMFNavs(schemeCodes: string[]): Promise<Record<string, MFNavInfo>> {
  if (schemeCodes.length === 0) return {}

  const data = must(await createSupabaseServiceClient()
    .from('mf_navs')
    .select('scheme_code, nav, prev_nav, nav_date')
    .in('scheme_code', schemeCodes))

  const result: Record<string, MFNavInfo> = {}
  for (const row of (data ?? []) as { scheme_code: string; nav: number | string; prev_nav: number | string | null; nav_date: string }[]) {
    result[row.scheme_code] = {
      nav: Number(row.nav),
      prevNav: row.prev_nav === null ? null : Number(row.prev_nav),
      navDate: row.nav_date,
    }
  }
  return result
}

/**
 * Last-saved price per symbol, from `stock_prices` (written only by
 * POST /api/portfolio/prices/refresh — progress log #120.a). Public market data, not
 * user-scoped, so no user_id filter. Deliberately uncached, same reasoning as
 * getMFNavs: a refresh must show on the very next render. Symbols with no
 * saved row are simply absent from the result — callers fall back via resolveCmp.
 */
export async function getStockPrices(symbols: string[]): Promise<Record<string, StockPriceInfo>> {
  if (symbols.length === 0) return {}

  const data = must(await createSupabaseServiceClient()
    .from('stock_prices')
    .select('symbol, cmp, prev_close, fetched_at')
    .in('symbol', symbols))

  const result: Record<string, StockPriceInfo> = {}
  for (const row of (data ?? []) as { symbol: string; cmp: number; prev_close: number | null; fetched_at: string }[]) {
    result[row.symbol] = {
      cmp: Number(row.cmp),
      prevClose: row.prev_close === null ? null : Number(row.prev_close),
      fetchedAt: row.fetched_at,
    }
  }
  return result
}

/** Saved gold price (INR per gram; `prevClose` = prior per-gram) or null if never fetched. Uncached, like getStockPrices. */
export async function getGoldPrice(): Promise<StockPriceInfo | null> {
  return (await getStockPrices([GOLD_PRICE_KEY]))[GOLD_PRICE_KEY] ?? null
}

export const getSGBTransactions = cachedUserScoped(
  { key: ['sgb_transactions'], tags: ['sgb_transactions'], revalidate: 3600 },
  [],
  async (userId: string): Promise<SGBTransaction[]> => {
    const data = must(await selectAll((from, to) => createSupabaseServiceClient()
      .from('sgb_transactions')
      .select('id, trade_date, trade_type, grams, price_per_gram, amount, maturity_date, gold_type, name')
      .eq('user_id', userId)
      .order('trade_date', { ascending: true })
      .order('id')
      .range(from, to)))
    return data as SGBTransaction[]
  }
)

export const getPPFTransactions = cachedUserScoped(
  { key: ['ppf_transactions'], tags: ['ppf_transactions'], revalidate: 3600 },
  [],
  async (userId: string): Promise<PPFTransaction[]> => {
    const data = must(await selectAll((from, to) => createSupabaseServiceClient()
      .from('ppf_transactions')
      .select('id, trade_date, trade_type, amount, notes')
      .eq('user_id', userId)
      .order('trade_date', { ascending: true })
      .order('id')
      .range(from, to)))
    return data as PPFTransaction[]
  }
)

export const getPPFOverride = cachedUserScoped(
  { key: ['ppf_balance_override'], tags: ['ppf_balance_override'], revalidate: 3600 },
  null,
  async (userId: string): Promise<PPFBalanceOverride | null> => {
    const data = must(await createSupabaseServiceClient()
      .from('ppf_balance_override')
      .select('id, balance, as_of_date')
      .eq('user_id', userId)
      .limit(1))
    return (data?.[0] ?? null) as PPFBalanceOverride | null
  }
)

export const getEPFTransactions = cachedUserScoped(
  { key: ['epf_transactions', 'wage_month'], tags: ['epf_transactions'], revalidate: 3600 },
  [],
  async (userId: string): Promise<EPFTransaction[]> => {
    const data = must(await selectAll((from, to) => createSupabaseServiceClient()
      .from('epf_transactions')
      .select('id, trade_date, wage_month, trade_type, amount, notes')
      .eq('user_id', userId)
      .order('trade_date', { ascending: true })
      .order('id')
      .range(from, to)))
    return data as EPFTransaction[]
  }
)

export const getBuyTranches = cachedUserScoped(
  { key: ['buy_tranches'], tags: ['buy_tranches'], revalidate: 120 },
  [],
  async (userId: string, fyId: string): Promise<BuyTranche[]> => {
    const data = must(await createSupabaseServiceClient()
      .from('buy_tranches')
      .select('id, symbol, qty, price, sort_order, fy_id, created_at')
      .eq('user_id', userId)
      .eq('fy_id', fyId)
      .order('symbol')
      .order('sort_order'))
    return data ?? []
  }
)


export const getAIKeyStatus = userScoped(
  { hasKey: false },
  async (userId: string): Promise<{ hasKey: boolean }> => {
    const data = must(await createSupabaseServiceClient()
      .from('user_settings')
      .select('gemini_api_key')
      .eq('user_id', userId)
      .maybeSingle())
    return { hasKey: !!data?.gemini_api_key }
  }
)

export const getInvestability = userScoped(
  [],
  async (userId: string, symbols: string[]): Promise<Pick<Investability, 'symbol' | 'investable' | 'total_score'>[]> => {
    if (symbols.length === 0) return []
    const data = must(await createSupabaseServiceClient()
      .from('investability')
      .select('symbol, investable, total_score')
      .eq('user_id', userId)
      .in('symbol', symbols))
    return data ?? []
  }
)

export const getInvestabilityForSymbol = userScoped(
  null,
  async (userId: string, symbol: string): Promise<Investability | null> => {
    const data = must(await createSupabaseServiceClient()
      .from('investability')
      .select('id, symbol, assessed_at, g1_moat, g2_owner_earnings, g3_capital_efficiency, g4_innovation, g5_execution_track, g6_sector_winds, g7_governance, g8_supply_regulatory, g9_market_cap, g10_capital_discipline, total_score, investable, notes, rationale')
      .eq('user_id', userId)
      .eq('symbol', symbol)
      .maybeSingle())
    return data ?? null
  }
)

export const getDividendsForSymbol = cachedUserScoped(
  { key: ['dividend_transactions'], tags: ['dividend_transactions'], revalidate: 300 },
  [],
  async (userId: string, symbol: string): Promise<DividendTransaction[]> => {
    const data = must(await selectAll((from, to) => createSupabaseServiceClient()
      .from('dividend_transactions')
      .select('id, symbol, exchange, ex_date, per_share, shares, amount, created_at')
      .eq('user_id', userId)
      .eq('symbol', symbol)
      .order('ex_date', { ascending: false })
      .order('id')
      .range(from, to)))
    return data
  }
)

export const getAllDividends = cachedUserScoped(
  { key: ['dividend_transactions_all'], tags: ['dividend_transactions'], revalidate: 300 },
  [],
  async (userId: string): Promise<DividendTransaction[]> => {
    const data = must(await selectAll((from, to) => createSupabaseServiceClient()
      .from('dividend_transactions')
      .select('id, symbol, exchange, ex_date, per_share, shares, amount, created_at')
      .eq('user_id', userId)
      .order('ex_date', { ascending: false })
      .order('id')
      .range(from, to)))
    return data
  }
)


export const getLatestSnapshot = cachedUserScoped(
  { key: ['buy_band_snapshots'], tags: ['buy_band_snapshots'], revalidate: 300 },
  null,
  async (userId: string, symbol: string): Promise<BuyBandSnapshot | null> => {
    const data = must(await createSupabaseServiceClient()
      .from('buy_band_snapshots')
      .select('id, symbol, pat_now, pat_3yr_ago, op_profit_cr, revenue_cr, g_computed, op_margin, label, snapshotted_at')
      .eq('user_id', userId)
      .eq('symbol', symbol)
      .order('snapshotted_at', { ascending: false })
      .limit(1)
      .maybeSingle())
    return data ?? null
  }
)

export const getLatestSnapshots = cachedUserScoped(
  { key: ['buy_band_snapshots_two'], tags: ['buy_band_snapshots'], revalidate: 300 },
  [],
  async (userId: string, symbol: string): Promise<BuyBandSnapshot[]> => {
    const data = must(await createSupabaseServiceClient()
      .from('buy_band_snapshots')
      .select('id, symbol, pat_now, pat_3yr_ago, op_profit_cr, revenue_cr, g_computed, op_margin, label, snapshotted_at')
      .eq('user_id', userId)
      .eq('symbol', symbol)
      .order('snapshotted_at', { ascending: false })
      .limit(2))
    return data ?? []
  }
)

/**
 * The USD->INR rate in force on `date` from `fx_rates` (public market data, no user filter): that day's, else the
 * previous trading day's. Null when `date` precedes all known rates. Uncached.
 */
export async function getFxRateOn(date: string): Promise<number | null> {
  const data = must(await createSupabaseServiceClient()
    .from('fx_rates')
    .select('rate')
    .eq('currency', 'USD')
    .lte('rate_date', date)
    .order('rate_date', { ascending: false })
    .limit(1))
  return data?.[0] ? Number(data[0].rate) : null
}

/** INR per unit of each symbol's quote currency (`inrPerUnit`), for the currency-correct P&L in `computeStockRows`. */
export async function getInrPerUnit(symbols: string[]): Promise<Record<string, number | null>> {
  const [stocks, usdInr] = await Promise.all([getStocks(symbols), getUsdInrRate()])
  return inrPerUnit(stocks, usdInr?.cmp ?? null)
}

/** Today's saved USD->INR rate (`prevClose` = prior close) or null if never fetched. Uncached, like getGoldPrice. */
export async function getUsdInrRate(): Promise<StockPriceInfo | null> {
  return (await getStockPrices([USDINR_PRICE_KEY]))[USDINR_PRICE_KEY] ?? null
}
