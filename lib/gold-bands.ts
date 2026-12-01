// Part E of docs/valuation-playbook.md: Gold ETF buy rules. GOLDCASE is the fund bought; GOLDBEES (200 weeks of
// history) supplies the trend. Pure — no fetching; lib/band-generate.ts feeds it live inputs, and the tranche
// pipeline reads the stored result back through goldStoredState / goldZone / goldConviction.

import type { ConvictionParams } from './band-calculator'
import type { WeeklyClose } from './market-data'
export { GOLD_BAND_SYMBOL } from './sleeves'

/** GOLDBEES' Yahoo symbol, fixed here so reading its trend needs no row in the shared `stocks` master. */
export const GOLD_TREND_YAHOO_SYMBOL = 'GOLDBEES.NS'

/** GOLDCASE tranche prices sit on a 0.01 tick (a ~20 rupee unit, so the stock snap of 5 would be nonsense). */
export const GOLD_TICK = 0.01

export type GoldZone = 'DEEP_VALUE' | 'BUY' | 'MID' | 'TRIM'
export type GoldSignal = 'WAIT' | 'ADD_SLOWLY' | 'ADD_AGGRESSIVELY'

export const TREND_WEEKS = 200
const PULLBACK_WEEKS = 52
export const BUY_LOW_X = -0.04
export const BUY_HIGH_X = 0.05
export const TRIM_X = 0.5
const D_GUARD = { min: -0.4, max: 1.2 }
const RATIO_GUARD = { min: 1.23, max: 5.22 }
const SIGNAL_SLOW = 2.4
const SIGNAL_AGGRESSIVE = 3.7
/** MID buy path: the trend fund 8% off its 52-week high, or a Nifty/gold ratio of 3.9 and up. */
export const MID_PULLBACK = 0.92
export const MID_RATIO = 3.9
const MAX_STALE_TRADING_DAYS = 3
const PAIR_WEEKS = 4
const PAIR_TOLERANCE = 0.005

/** One fund's data as fetched: completed weekly closes (oldest first), the live price, and when it was priced. */
export interface FundSeries {
  closes: WeeklyClose[]
  price: number
  asOf: string
}

export interface GoldInputs {
  /** GOLDBEES — the trend fund. */
  trend: FundSeries
  /** GOLDCASE — the fund bought. */
  fund: FundSeries
  nifty: number
  /** Futures-basis INR per gram. */
  goldPerGram: number
  now: Date
}

export interface GoldBands {
  trendCmp: number
  ma200w: number
  high52w: number
  d: number
  ratio: number
  signal: GoldSignal
  buyLow: number
  buyHigh: number
  trim: number
}

export type GoldBandsOutcome = { ok: true; bands: GoldBands } | { ok: false; error: string }

const round2 = (n: number) => Math.round(n * 100) / 100

/** Weekdays after `from`'s IST date up to and including `to`'s — exchange holidays are not known here. */
export function tradingDaysSince(from: Date, to: Date): number {
  const istDay = (d: Date) => Math.floor((d.getTime() + 19_800_000) / 86_400_000)
  let days = 0
  for (let day = istDay(from) + 1; day <= istDay(to); day++) {
    const dow = new Date(day * 86_400_000).getUTCDay()
    if (dow !== 0 && dow !== 6) days++
  }
  return days
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

export function goldSignal(ratio: number): GoldSignal {
  if (ratio < SIGNAL_SLOW) return 'WAIT'
  if (ratio < SIGNAL_AGGRESSIVE) return 'ADD_SLOWLY'
  return 'ADD_AGGRESSIVELY'
}

/** Part E steps 1-2 and the guards. Any failed guard returns an error and no output. */
export function computeGoldBands(inputs: GoldInputs): GoldBandsOutcome {
  const { trend, fund, nifty, goldPerGram, now } = inputs
  const fail = (error: string): GoldBandsOutcome => ({ ok: false, error })

  // The current week counts as one of the 200, at the live price.
  const completed = trend.closes.map(c => c.close)
  if (completed.length < TREND_WEEKS - 1) return fail(`GOLDBEES has ${completed.length + 1} weekly closes, need ${TREND_WEEKS}`)
  const window = [...completed.slice(-(TREND_WEEKS - 1)), trend.price]
  const ma200w = window.reduce((s, c) => s + c, 0) / TREND_WEEKS
  const high52w = Math.max(...completed.slice(-(PULLBACK_WEEKS - 1)), trend.price)
  const d = trend.price / ma200w - 1
  if (d < D_GUARD.min || d > D_GUARD.max) return fail(`GOLDBEES is ${(d * 100).toFixed(0)}% from its 200-week average, outside the sane range`)

  const ratio = nifty / goldPerGram
  if (!(ratio >= RATIO_GUARD.min && ratio <= RATIO_GUARD.max)) return fail(`Nifty / gold ratio ${ratio.toFixed(2)} is outside ${RATIO_GUARD.min} to ${RATIO_GUARD.max}`)

  for (const [name, s] of [['GOLDBEES', trend], ['GOLDCASE', fund]] as const) {
    if (tradingDaysSince(new Date(s.asOf), now) > MAX_STALE_TRADING_DAYS) return fail(`${name} price is more than ${MAX_STALE_TRADING_DAYS} trading days old`)
  }

  // GOLDCASE and GOLDBEES track the same gold, so their price ratio moves only with fees. A jump against the
  // last four weeks means one of them is off its NAV, and the bands (GOLDCASE priced from GOLDBEES' trend) would be wrong.
  const trendByWeek = new Map(trend.closes.map(c => [c.weekStart, c.close]))
  const pairs = fund.closes.flatMap(c => (trendByWeek.has(c.weekStart) ? [c.close / trendByWeek.get(c.weekStart)!] : []))
  if (pairs.length < PAIR_WEEKS) return fail(`GOLDCASE and GOLDBEES share only ${pairs.length} weekly closes, need ${PAIR_WEEKS}`)
  const usual = median(pairs.slice(-PAIR_WEEKS))
  const pairDrift = fund.price / trend.price / usual - 1
  if (Math.abs(pairDrift) > PAIR_TOLERANCE) return fail(`GOLDCASE is ${(pairDrift * 100).toFixed(2)}% out of line with GOLDBEES, retry next session`)

  const band = (x: number) => round2((fund.price * (1 + x)) / (1 + d))
  return {
    ok: true,
    bands: {
      trendCmp: trend.price,
      ma200w: round2(ma200w),
      high52w: round2(high52w),
      d,
      ratio,
      signal: goldSignal(ratio),
      buyLow: band(BUY_LOW_X),
      buyHigh: band(BUY_HIGH_X),
      trim: band(TRIM_X),
    },
  }
}

/** The zone a live GOLDCASE price falls in against the stored bands (the rupee-band test, as for stocks). */
export function goldZone(cmp: number, buyLow: number, buyHigh: number, trim: number): GoldZone {
  if (cmp < buyLow) return 'DEEP_VALUE'
  if (cmp <= buyHigh) return 'BUY'
  if (cmp <= trim) return 'MID'
  return 'TRIM'
}

/** What a stored gold `buy_bands` row says about the signal and the MID buy path. Null when its gold inputs are missing. */
export function goldStoredState(band: {
  index_level: number | null
  gold_per_gram: number | null
  trend_cmp: number | null
  trend_ma200w: number | null
  trend_high_52w: number | null
}): { ratio: number; signal: GoldSignal; d: number; pullback: number; midPath: boolean } | null {
  const { index_level: nifty, gold_per_gram: perGram, trend_cmp: cmp, trend_ma200w: ma, trend_high_52w: high } = band
  if (nifty == null || perGram == null || cmp == null || ma == null || high == null || !(perGram > 0) || !(ma > 0) || !(high > 0)) return null
  const ratio = nifty / perGram
  return {
    ratio,
    signal: goldSignal(ratio),
    d: cmp / ma - 1,
    pullback: cmp / high - 1,
    midPath: cmp <= MID_PULLBACK * high || ratio >= MID_RATIO,
  }
}

export interface GoldConviction extends ConvictionParams {
  /** MID buy path: the two prices sit at CMP and CMP x 0.95, not inside the buy band. */
  aroundCmp: boolean
}

const BLOCKED: GoldConviction = { trancheCount: 0, weightMode: 'equal', deepExtension: 0.05, ceilingOverride: null, aroundCmp: false }

/** Part E step 3: tranche count, weights and range for a (zone, signal). TRIM, and MID without the buy path, are blocked. */
export function goldConviction(zone: GoldZone, signal: GoldSignal, midPath: boolean, buyLow: number, buyHigh: number): GoldConviction {
  if (zone === 'TRIM') return BLOCKED
  if (zone === 'MID') {
    return midPath ? { trancheCount: 2, weightMode: 'equal', deepExtension: 0.05, ceilingOverride: null, aroundCmp: true } : BLOCKED
  }
  if (zone === 'DEEP_VALUE') {
    if (signal === 'ADD_AGGRESSIVELY') return { trancheCount: 5, weightMode: 'cubic', deepExtension: 0.1, ceilingOverride: null, aroundCmp: false }
    if (signal === 'ADD_SLOWLY') return { trancheCount: 4, weightMode: 'quadratic', deepExtension: 0.07, ceilingOverride: null, aroundCmp: false }
    return { trancheCount: 3, weightMode: 'equal', deepExtension: 0.05, ceilingOverride: null, aroundCmp: false }
  }
  if (signal === 'ADD_AGGRESSIVELY') return { trancheCount: 4, weightMode: 'quadratic', deepExtension: 0.05, ceilingOverride: null, aroundCmp: false }
  if (signal === 'ADD_SLOWLY') return { trancheCount: 3, weightMode: 'equal', deepExtension: 0.05, ceilingOverride: null, aroundCmp: false }
  return { trancheCount: 2, weightMode: 'equal', deepExtension: 0.05, ceilingOverride: buyLow + (buyHigh - buyLow) * 0.5, aroundCmp: false }
}
