import type { Transaction } from './types'
import type { MFund, MFTransaction, SGBTransaction } from './portfolio-types'
import { fyDateRange } from './fy-utils'
import { gatherBucketedGains } from './tax-compute'
import { bucketGains, applySetOff, sumCarryForward, consumeCarryForward } from './tax-liability'
import type { CarryForwardRow } from './tax-liability'

// ── Capital loss carryforward ───────────────────────────────────────────────
// Worked out from the trades on every load, never stored: ended FYs oldest first, so a corrected trade corrects every
// year after it. The years come from the trade dates, not the plans: a year without a plan still has its losses.

/** A FY's loss can be used in this many FYs after it, then lapses. */
const CARRY_YEARS = 8

/** Any fixed rate works here — applySetOff()'s `newCarryForward` (leftover
 * unabsorbed loss) and `carryForwardUsed` (incoming pool consumed) totals are
 * slab-rate-invariant: `absorb()` always drains every available target before
 * stopping, so the total absorbed from a pool is exactly
 * min(pool, sum of eligible target values) regardless of which order rate-based
 * sorting visits sources/targets in — only the *distribution* across buckets
 * depends on rate, which carryforward doesn't keep. */
const CARRY_SLAB_RATE = 30

export interface CarryForwardInputs {
  stockMap:     Map<string, Transaction[]>
  mfMap:        Map<string, MFTransaction[]>
  mfFunds:      MFund[]
  goldMap:      Map<string, SGBTransaction[]>
  foreignMap:   Map<string, Transaction[]>
  /** Start date of the FY the losses are carried into. */
  intoFYStart:  string
  asOfToday:    string
}

const startYear = (date: string) => Number(date.slice(0, 4))

/** What is carried into the FY starting `intoFYStart`: per earlier ended FY and loss type, its own loss less what
 * the years in between used. Nothing that year or a later one uses is taken off. */
export function computeCarryForward(inputs: CarryForwardInputs): CarryForwardRow[] {
  const { stockMap, mfMap, mfFunds, goldMap, foreignMap, intoFYStart, asOfToday } = inputs

  const tradeDates = [stockMap, mfMap, goldMap, foreignMap]
    .flatMap(map => [...map.values()].flatMap(txns => txns.map(t => t.trade_date)))
  if (!tradeDates.length) return []
  const firstYear = startYear(fyDateRange(tradeDates.reduce((a, b) => a < b ? a : b)).start)

  const intoYear = startYear(intoFYStart)
  const usableIn = (year: number, rows: CarryForwardRow[]) => rows.filter(r => year - startYear(r.fyStartDate) <= CARRY_YEARS)

  const rows: CarryForwardRow[] = []
  for (let year = firstYear; year < intoYear; year++) {
    const fyRange = { start: `${year}-04-01`, end: `${year + 1}-03-31` }
    if (fyRange.end >= asOfToday) break
    const { equity, debt, foreign } = gatherBucketedGains({ stockMap, mfMap, mfFunds, goldMap, foreignMap, fyRange, asOf: fyRange.end })
    const usable = usableIn(year, rows)
    const { newCarryForward, carryForwardUsed } = applySetOff(bucketGains(equity, debt, foreign), sumCarryForward(usable), CARRY_SLAB_RATE)

    for (const dec of consumeCarryForward(usable, carryForwardUsed)) {
      const row = rows.find(r => r.id === dec.id)
      if (row) row.remaining = dec.newRemaining
    }
    for (const lossType of ['short', 'long'] as const) {
      const remaining = lossType === 'short' ? newCarryForward.shortTerm : newCarryForward.longTerm
      rows.push({ id: `${fyRange.start}:${lossType}`, fyStartDate: fyRange.start, lossType, remaining })
    }
  }
  return usableIn(intoYear, rows)
}
