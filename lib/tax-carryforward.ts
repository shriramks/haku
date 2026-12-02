import type { FiscalYear, Transaction } from './types'
import type { MFund, MFTransaction, SGBTransaction } from './portfolio-types'
import { isFYClosed } from './fy-utils'
import { gatherBucketedGains } from './tax-compute'
import { bucketGains, applySetOff, sumCarryForward, consumeCarryForward } from './tax-liability'
import type { CarryForwardRow } from './tax-liability'

// ── Capital loss carryforward ───────────────────────────────────────────────
// Worked out from the trades on every load, never stored: every closed FY oldest first, so a later FY's incoming
// loss is right whichever FY is viewed, and a corrected trade corrects every year after it.

/** Any fixed rate works here — applySetOff()'s `newCarryForward` (leftover
 * unabsorbed loss) and `carryForwardUsed` (incoming pool consumed) totals are
 * slab-rate-invariant: `absorb()` always drains every available target before
 * stopping, so the total absorbed from a pool is exactly
 * min(pool, sum of eligible target values) regardless of which order rate-based
 * sorting visits sources/targets in — only the *distribution* across buckets
 * depends on rate, which carryforward doesn't keep. */
const CARRY_SLAB_RATE = 30

export interface CarryForwardInputs {
  fiscalYears:  FiscalYear[]
  stockMap:     Map<string, Transaction[]>
  mfMap:        Map<string, MFTransaction[]>
  mfFunds:      MFund[]
  goldMap:      Map<string, SGBTransaction[]>
  foreignMap:   Map<string, Transaction[]>
  asOfToday:    string
}

/** One row per closed FY per loss type: that year's own loss, less what later closed years have used. */
export function computeCarryForward(inputs: CarryForwardInputs): CarryForwardRow[] {
  const { fiscalYears, stockMap, mfMap, mfFunds, goldMap, foreignMap, asOfToday } = inputs

  const closedFYs = fiscalYears
    .filter(fy => isFYClosed(fy, asOfToday))
    .sort((a, b) => a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : 0)

  const rows: CarryForwardRow[] = []
  for (const fy of closedFYs) {
    const fyRange = { start: fy.start_date, end: fy.end_date }
    const { equity, debt, foreign } = gatherBucketedGains({ stockMap, mfMap, mfFunds, goldMap, foreignMap, fyRange, asOf: fy.end_date })
    const { newCarryForward, carryForwardUsed } = applySetOff(bucketGains(equity, debt, foreign), sumCarryForward(rows), CARRY_SLAB_RATE)

    for (const dec of consumeCarryForward(rows, carryForwardUsed)) {
      const row = rows.find(r => r.id === dec.id)
      if (row) row.remaining = dec.newRemaining
    }
    for (const lossType of ['short', 'long'] as const) {
      const remaining = lossType === 'short' ? newCarryForward.shortTerm : newCarryForward.longTerm
      rows.push({ id: `${fy.start_date}:${lossType}`, fyStartDate: fy.start_date, lossType, remaining })
    }
  }
  return rows
}
