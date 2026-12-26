// Everything the Portfolio screen shows, computed in one pass — called from app/portfolio/page.tsx
// so the phone receives finished rows and totals instead of raw transactions (progress log #125).
// Pure: no React, no server imports. The maths is the old PortfolioClient code, moved not rewritten.
import { seqCost } from './compute'
import { isGoldEtfSymbol } from './sleeves'
import { computeMFHolding } from './mf-compute'
import { computeSGBBatches, goldDisplayName, goldMeta } from './sgb-compute'
import { HELD_QTY_EPSILON, resolveCmp, type StockPriceInfo } from './stock-prices'
import { formatUsd, trimZero } from './formatter'
import { istDay, shortDate } from './price-freshness'
import { dayMove, type Bar, type DayTrade, type PriceDay } from './price-day'
import { returnMetric } from './holdings-sort'
import { mfAssetClass } from './tax-compute'
import { fundDisplayName } from './fund-name'
import { GOLD_DAY_KEY } from './portfolio-day'
import { mfRegion } from './exposure'
import { computeScopes, type ScopeData, type ScopeKey, type ScopeUnit } from './portfolio-scope'
import { computeEPFBalance, computePPFBalance, stockXirr } from './xirr'
import { EPF_RATES, PPF_RATES, estimateInterest, type InterestEstimate } from './interest-estimate'
import type { HoldingRowData } from '@/components/HoldingRow'
import type {
  EPFTransaction, MFHolding, MFTransaction, MFund, PPFTransaction, SGBTransaction,
} from './portfolio-types'
import type { Transaction } from './types'

/** The only stock-transaction fields the maths reads. */
export type StockTxn = Pick<Transaction, 'symbol' | 'trade_date' | 'trade_type' | 'quantity' | 'amount'>

/** Today's USD->INR rate and the prior close (`getUsdInrRate` shape, reduced to the numbers). */
export interface UsdInrRate {
  rate: number
  prevRate: number | null
}

/** What the `stocks` master says about a symbol; a symbol without an entry is an INR / India stock. */
export interface InstrumentInfo {
  currency: string
  region: 'india' | 'us'
}

const INR_INSTRUMENT: InstrumentInfo = { currency: 'INR', region: 'india' }

/** A saved MF NAV row (`getMFNavs`), keyed by scheme code in the input. */
export interface MFNavRow { nav: number; prevNav: number | null; navDate: string; recent?: Bar[] | null }

export interface PortfolioInput {
  /** Open positions only, already scoped by page.tsx. */
  stockTxns: StockTxn[]
  /** symbol → buy_bands.cmp snapshot, the resolveCmp fallback. */
  bandCmps: Record<string, number>
  stockPrices: Record<string, StockPriceInfo>
  mfFunds: MFund[]
  mfTransactions: MFTransaction[]
  mfNavs: Record<string, MFNavRow>
  sgbTransactions: SGBTransaction[]
  /** INR per gram; null until the first Prices tap. */
  goldPrice: number | null
  prevGoldPrice: number | null
  ppfTransactions: PPFTransaction[]
  epfTransactions: EPFTransaction[]
  /** Today; the PPF/EPF interest estimate runs up to it. Defaults to now. */
  asOf?: Date
  /** Master rows by symbol (#153). `stockTxns` amounts are INR at the trade-date rate; prices are in the instrument's currency. */
  instruments: Record<string, InstrumentInfo>
  /** Today's USD->INR rate; null until the first Prices tap (USD values then fall back to cost). */
  usdInr: UsdInrRate | null
  /**
   * The day the prices above are as of (lib/portfolio-day.ts). Trades after it are left out of 1D, and
   * trades on it count from their own price. Absent: the units held now are taken as held all day.
   */
  day?: PriceDay | null
}

export interface PortfolioData {
  /** The date to print in place of "1D"; null when the day shown is the previous session. */
  dayLabel: string | null
  /**
   * Every scope the portfolio has something in (lib/portfolio-scope.ts): the hero totals, the composition
   * bar and each section's header, finished. The client only picks one.
   */
  scopes: Partial<Record<ScopeKey, ScopeData>>
  /**
   * Rows once, each tagged with its class and region; the client filters them by scope. A listed gold ETF
   * (GOLDCASE) is a Stocks row but tagged Gold. PPF and EPF are ledgers the client holds itself.
   */
  rows: { stocks: HoldingRowData[]; mf: HoldingRowData[]; sgb: HoldingRowData[]; physical: HoldingRowData[] }
  /** Interest earned since each ledger's latest interest row, not yet entered (#253); null when there is none. */
  estimates: { ppf: InterestEstimate | null; epf: InterestEstimate | null }
}

// ── Per-asset helpers ─────────────────────────────────────────────────────────

interface StockHolding {
  symbol: string
  qty: number
  invested: number
  /** INR. */
  currentValue: number | null
  gain: number | null
  xirr: number | null
  gain1d: number | null
  gain1dPct: number | null
  instrument: InstrumentInfo
  /** Latest price in the instrument's own currency. */
  cmp: number | null
  /** False for a position sold out lately: no row, it only carries the day's move. */
  open: boolean
  /** What the day's gain is measured against. */
  dayBase: number
}

/** A day's move as a holding's figures: gain, its percentage and what it is measured against. */
function movedBy(move: { gain: number; base: number } | null) {
  return {
    gain1d: move?.gain ?? null,
    gain1dPct: move && move.base > 0 ? move.gain / move.base * 100 : null,
    dayBase: move?.base ?? 0,
  }
}

const mfTrades = (txns: MFTransaction[]): DayTrade[] =>
  txns.map(t => ({ trade_date: t.trade_date, trade_type: t.trade_type, units: t.units, amount: t.amount }))

function computeStockHoldings(
  transactions: StockTxn[],
  bandCmps: Record<string, number>,
  stockPrices: Record<string, StockPriceInfo>,
  instruments: Record<string, InstrumentInfo>,
  usdInr: UsdInrRate | null,
  day: PriceDay | null,
): StockHolding[] {
  const bySymbol: Record<string, StockTxn[]> = {}
  for (const t of transactions) {
    ;(bySymbol[t.symbol] ??= []).push(t)
  }
  return Object.entries(bySymbol)
    .flatMap(([symbol, txns]) => {
      const { qty, cost } = seqCost(txns)
      const open = qty > HELD_QTY_EPSILON
      // Saved price (stock_prices, written by the Prices button) beats the stored
      // band snapshot, which only updates when bands are regenerated and can be
      // stale for days — see resolveCmp.
      const cmp = resolveCmp(symbol, stockPrices, bandCmps[symbol])
      const instrument = instruments[symbol] ?? INR_INSTRUMENT
      // INR per unit of the quote currency: 1 for INR; the USD->INR pair for USD. A foreign
      // instrument with no rate yet has no INR value (falls back to cost in the totals).
      const inr = instrument.currency === 'INR' ? { rate: 1, prevRate: 1 } : instrument.currency === 'USD' ? usdInr : null
      const currentValue = cmp && inr ? qty * cmp * inr.rate : null
      const gain = currentValue !== null ? currentValue - cost : null
      const xirrVal = currentValue !== null ? stockXirr(txns, currentValue) : null
      const prev = stockPrices[symbol]?.prevClose ?? null
      // The day change is in INR, so a USD holding includes the overnight FX move; with no prior rate, hold the rate flat.
      const move = dayMove(
        txns.map(t => ({ trade_date: t.trade_date, trade_type: t.trade_type, units: t.quantity, amount: t.amount })),
        day, cmp && inr ? cmp * inr.rate : null, prev && inr ? prev * (inr.prevRate ?? inr.rate) : null,
      )
      // Sold out and nothing to say about the day: not a holding at all.
      if (!open && (!day || move === null)) return []
      return [{ symbol, qty, invested: cost, currentValue, gain, xirr: xirrVal, instrument, cmp, open, ...movedBy(move) }]
    })
    .sort((a, b) => a.symbol.localeCompare(b.symbol))
}

function computeMFHoldings(
  funds: MFund[],
  transactions: MFTransaction[],
  navs: Record<string, MFNavRow>,
  day: PriceDay | null,
): (MFHolding & { dayBase: number })[] {
  const byFund: Record<string, MFTransaction[]> = {}
  for (const t of transactions) {
    ;(byFund[t.fund_id] ??= []).push(t)
  }
  return funds
    .flatMap(fund => {
      const txns = byFund[fund.id] ?? []
      if (txns.length === 0) return []
      const nav = navs[fund.scheme_code]
      const holding = computeMFHolding(fund, txns, nav?.nav ?? null, nav?.prevNav ?? null)
      if (!holding) return []
      return [{ ...holding, ...movedBy(dayMove(mfTrades(txns), day, nav?.nav ?? null, nav?.prevNav ?? null)) }]
    })
    .sort((a, b) => fundDisplayName(a.fund.scheme_name).localeCompare(fundDisplayName(b.fund.scheme_name)))
}

// ── The whole screen ──────────────────────────────────────────────────────────

export function buildPortfolio(input: PortfolioInput): PortfolioData {
  const {
    stockTxns, bandCmps, stockPrices, mfFunds, mfTransactions, mfNavs,
    sgbTransactions, goldPrice, prevGoldPrice, ppfTransactions, epfTransactions,
    instruments, usdInr,
  } = input
  const day = input.day ?? null
  const behind = day?.behind ? shortDate(day.behind) : null
  /** The date a row prints instead of "1D": its own when it is too far behind, else the screen's. */
  const tagOf = (key: string) => day?.stuck[key] ? shortDate(day.stuck[key]) : behind ?? undefined

  // Every stock arrives in one list (INR), including a listed gold ETF (GOLDCASE): it is a Stocks row but Gold in every scope (#197).
  const allHoldings = computeStockHoldings(stockTxns, bandCmps, stockPrices, instruments, usdInr, day)
  const mfHoldings = computeMFHoldings(mfFunds, mfTransactions, mfNavs, day)
  const sgbBatches = computeSGBBatches(sgbTransactions, goldPrice)

  // ── Units: one per holding or ledger, tagged for the scope engine ──────────
  const units: ScopeUnit[] = []

  /** A position with nothing left counts only if it moved on the day shown. */
  const soldOut = (move: { gain: number; base: number } | null) =>
    day && move ? { gain1d: move.gain, dayBase: move.base } : { gain1d: null, dayBase: 0 }

  // Stocks — no-CMP positions fall back to cost (gain 0) in the totals.
  const stockFlows: Record<string, StockTxn[]> = {}
  for (const t of stockTxns) (stockFlows[t.symbol] ??= []).push(t)
  for (const h of allHoldings) {
    const gold = isGoldEtfSymbol(h.symbol)
    units.push({
      section: 'stocks', part: gold ? 'goldcase' : 'stock',
      cls: gold ? 'gold' : 'equity', region: gold ? null : h.instrument.region,
      invested: h.open ? h.invested : 0, value: h.open ? h.currentValue ?? h.invested : 0, gain1d: h.gain1d, dayBase: h.dayBase,
      // A sold-out position carries the day's move only: its cash flows stay out of the XIRR.
      flows: h.open ? { stock: stockFlows[h.symbol] ?? [] } : {}, shown: h.open,
    })
  }

  // MF. A fund fully sold out has no row, but its cash flows still belong to the XIRR of its class.
  const heldFundIds = new Set(mfHoldings.map(h => h.fund.id))
  for (const h of mfHoldings) {
    const cls = mfAssetClass(h.fund)
    units.push({
      section: 'mf', part: 'mf', cls, region: cls === 'equity' ? mfRegion(h.fund) : null,
      invested: h.invested, value: h.currentValue ?? h.invested, gain1d: h.gain1d, dayBase: h.dayBase,
      flows: { mf: h.transactions }, shown: true,
    })
  }
  for (const fund of mfFunds) {
    const txns = mfTransactions.filter(t => t.fund_id === fund.id)
    if (heldFundIds.has(fund.id) || txns.length === 0) continue
    const cls = mfAssetClass(fund)
    units.push({
      section: 'mf', part: 'mf', cls, region: cls === 'equity' ? mfRegion(fund) : null,
      invested: 0, value: 0, flows: { mf: txns }, shown: false,
      ...soldOut(dayMove(mfTrades(txns), day, mfNavs[fund.scheme_code]?.nav ?? null, mfNavs[fund.scheme_code]?.prevNav ?? null)),
    })
  }

  // Gold (SGB / physical / ETF-typed batches): one unit per gold type, over every transaction of that type.
  // Sold-out batches keep their flows. The per-gram price values every type, on the day and the day before.
  const goldMove = (trades: DayTrade[]) => dayMove(trades, day, goldPrice, prevGoldPrice)
  for (const type of ['sgb', 'etf', 'physical'] as const) {
    const txns = sgbTransactions.filter(t => (t.gold_type ?? 'sgb') === type)
    if (txns.length === 0) continue
    const batches = sgbBatches.filter(b => b.goldType === type)
    const invested = batches.reduce((s, b) => s + b.invested, 0)
    const move = goldMove(txns.map(t => ({ trade_date: t.trade_date, trade_type: t.trade_type, units: t.grams, amount: t.amount })))
    units.push({
      section: type === 'sgb' ? 'sgb' : 'physical', part: type === 'sgb' ? 'sgb' : type === 'physical' ? 'physical' : 'goldcase',
      cls: 'gold', region: null,
      invested, value: batches.reduce((s, b) => s + (b.currentValue ?? b.invested), 0),
      gain1d: move?.gain ?? null, dayBase: move?.base ?? 0,
      flows: { sgb: txns }, shown: batches.length > 0, awaitsPrice: goldPrice === null,
    })
  }

  // PPF / EPF — ledgers: invested is deposits only, value the ledger balance (credited interest only). The interest
  // estimated since the latest interest row is `accrued`: it closes the XIRR but is never value (#253) or a stored row.
  const today = istDay(new Date(input.asOf ?? Date.now()).toISOString()) ?? ''
  const ppfEstimate = estimateInterest(ppfTransactions.map(t => ({
    trade_date: t.trade_date, delta: t.trade_type === 'withdrawal' ? -t.amount : t.amount, interest: t.trade_type === 'interest',
  })), PPF_RATES, today)
  const epfEstimate = estimateInterest(epfTransactions.map(t => ({
    trade_date: t.trade_date, delta: t.amount, interest: t.trade_type === 'interest',
  })), EPF_RATES, today)
  const ppfBalance = computePPFBalance(ppfTransactions)
  const epfBalance = computeEPFBalance(epfTransactions)
  units.push({
    section: 'ppf', part: 'ppf', cls: 'debt', region: null,
    invested: ppfTransactions.filter(t => t.trade_type === 'deposit').reduce((s, t) => s + t.amount, 0),
    value: ppfBalance, accrued: ppfEstimate?.amount ?? 0, gain1d: null, dayBase: 0, flows: { ppf: ppfTransactions }, shown: ppfTransactions.length > 0 || ppfBalance > 0,
  })
  units.push({
    section: 'epf', part: 'epf', cls: 'debt', region: null,
    invested: epfTransactions.filter(t => t.trade_type === 'deposit').reduce((s, t) => s + t.amount, 0),
    value: epfBalance, accrued: epfEstimate?.amount ?? 0, gain1d: null, dayBase: 0, flows: { epf: epfTransactions }, shown: epfTransactions.length > 0 || epfBalance > 0,
  })

  // ── Rows ──────────────────────────────────────────────────────────────────

  const stockRowOf = (h: typeof allHoldings[number]): HoldingRowData => {
    const r = returnMetric(h.xirr, h.gain, h.invested)
    const foreign = h.instrument.currency !== 'INR'
    const gold = isGoldEtfSymbol(h.symbol)
    return {
      key: h.symbol, name: h.symbol,
      href: `/portfolio/stock/${encodeURIComponent(h.symbol)}`,
      cls: gold ? 'gold' : 'equity', region: gold ? null : h.instrument.region,
      value: h.currentValue, pnl: h.gain, retPct: r.pct, retLabel: r.label,
      dayPct: h.gain1dPct, day: { amount: h.gain1d, pct: h.gain1dPct },
      ...(foreign && {
        native: `${h.cmp !== null ? `${formatUsd(h.cmp)} · ` : ''}${trimZero(h.qty, 3)} units`,
      }),
      staleDate: tagOf(h.symbol),
    }
  }
  const mfRows: HoldingRowData[] = mfHoldings.map(h => {
    const r = returnMetric(h.xirr, h.gain, h.invested)
    const cls = mfAssetClass(h.fund)
    return {
      key: h.fund.id, name: fundDisplayName(h.fund.scheme_name), href: `/portfolio/mf/${h.fund.id}`,
      cls, region: cls === 'equity' ? mfRegion(h.fund) : null,
      value: h.currentValue, pnl: h.gain, retPct: r.pct, retLabel: r.label,
      dayPct: h.gain1dPct, day: { amount: h.gain1d, pct: h.gain1dPct },
      staleDate: tagOf(h.fund.scheme_code),
    }
  })
  // Gold rows keep their batch order — no sort control. A batch's 1D is the same move as its type's, over its
  // own share of each trade; with no previous price it is "—".
  const goldRowsOf = (batches: typeof sgbBatches): HoldingRowData[] => batches.map(b => {
    const r = returnMetric(b.xirr, b.gain, b.invested)
    const move = movedBy(goldMove(b.trades))
    return {
      key: b.key, name: goldDisplayName(b), href: `/portfolio/gold/${encodeURIComponent(b.key)}`,
      cls: 'gold', region: null,
      value: b.currentValue, pnl: b.gain, retPct: r.pct, retLabel: r.label,
      dayPct: move.gain1dPct, day: { amount: move.gain1d, pct: move.gain1dPct }, meta: goldMeta(b), staleDate: tagOf(GOLD_DAY_KEY),
    }
  })

  return {
    dayLabel: behind,
    scopes: computeScopes(units),
    rows: {
      stocks: allHoldings.filter(h => h.open).map(stockRowOf), mf: mfRows,
      sgb: goldRowsOf(sgbBatches.filter(b => b.goldType === 'sgb')),
      physical: goldRowsOf(sgbBatches.filter(b => b.goldType !== 'sgb')),
    },
    estimates: { ppf: ppfEstimate, epf: epfEstimate },
  }
}
