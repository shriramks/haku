import { consumeCarryForward } from './tax-liability'
import type { Bucket, BucketTotals, CarryForwardAmounts, CarryForwardRow, SetOffResult, TaxResult } from './tax-liability'

// The Tax screen's breakdown: one row per bucket with its tax, and the working that row opens to.

export const BUCKET_LABEL: Record<Bucket, string> = {
  equityLTCG: 'Equity LTCG', equitySTCG: 'Equity STCG', debtLTCG: 'Debt LTCG', debtSTCG: 'Debt STCG',
  foreignLTCG: 'Foreign LTCG', foreignSTCG: 'Foreign STCG',
}

const BUCKET_ORDER: Bucket[] = ['equityLTCG', 'equitySTCG', 'debtLTCG', 'debtSTCG', 'foreignLTCG', 'foreignSTCG']

/** Below this a figure prints as 0, so it gets no line. */
const SHOWN = 0.5

export interface WorkingLine {
  label:  string
  amount: number
  signed: boolean
}

export interface TaxBucketRow {
  key:       Bucket | 'dividends'
  label:     string
  rateLabel: string
  rawGain:   number
  exemption: number
  setOff:    number
  lossUsed:  number
  taxable:   number
  tax:       number
  /** Empty when there is nothing to show: the row does not open. */
  working:   WorkingLine[]
}

interface Inputs {
  raw:            BucketTotals
  setOff:         SetOffResult
  taxResult:      TaxResult
  goldEtf:        { ltcg: number; stcg: number }
  dividendIncome: number
  slabRatePct:    number
}

function sourceLabel(from: SetOffResult['moves'][number]['from']): string {
  if (from === 'carryForwardShort') return 'Earlier short-term loss'
  if (from === 'carryForwardLong')  return 'Earlier long-term loss'
  return `${BUCKET_LABEL[from]} loss`
}

function sumBy<T>(items: T[], key: (item: T) => string, amount: (item: T) => number): [string, number][] {
  const sums = new Map<string, number>()
  for (const item of items) sums.set(key(item), (sums.get(key(item)) ?? 0) + amount(item))
  return [...sums]
}

export function buildTaxRows({ raw, setOff, taxResult, goldEtf, dividendIncome, slabRatePct }: Inputs): TaxBucketRow[] {
  const taxOf = (key: TaxBucketRow['key']) => taxResult.lines.find(l => l.bucket === key)?.tax ?? 0
  const slab  = `${slabRatePct}% slab`

  const rows: TaxBucketRow[] = BUCKET_ORDER
    .filter(bucket => !bucket.startsWith('foreign') || raw[bucket] !== 0 || setOff.final[bucket] !== 0)
    .map(bucket => {
      const into      = setOff.moves.filter(m => m.to === bucket)
      const outOf     = setOff.moves.filter(m => m.from === bucket)
      const exemption = bucket === 'equityLTCG' ? setOff.exemptionApplied : 0
      const lossUsed  = outOf.reduce((s, m) => s + m.amount, 0)
      // A loss is never taxable: what set-off used shows as used, the rest as carried forward.
      const taxable   = Math.max(0, setOff.final[bucket])
      const gold      = bucket === 'debtLTCG' ? goldEtf.ltcg : bucket === 'debtSTCG' ? goldEtf.stcg : 0

      const empty = Math.abs(raw[bucket]) < SHOWN && Math.abs(gold) < SHOWN && into.length === 0 && outOf.length === 0
      const working: WorkingLine[] = empty ? [] : [
        { label: 'Raw gain', amount: raw[bucket], signed: true },
        ...(Math.abs(gold) >= SHOWN ? [{ label: 'Incl. Gold ETF', amount: gold, signed: true }] : []),
        ...(exemption >= SHOWN ? [{ label: 'Exemption', amount: -exemption, signed: true }] : []),
        ...sumBy(into, m => sourceLabel(m.from), m => m.amount)
          .map(([label, amount]) => ({ label, amount: -amount, signed: true })),
        ...sumBy(outOf, m => BUCKET_LABEL[m.to], m => m.amount)
          .map(([label, amount]) => ({ label: `Used on ${label}`, amount, signed: false })),
        ...(-raw[bucket] - lossUsed >= SHOWN ? [{ label: 'Carried forward', amount: -raw[bucket] - lossUsed, signed: false }] : []),
        { label: 'Taxable', amount: taxable, signed: false },
      ]

      return {
        key: bucket,
        label: BUCKET_LABEL[bucket],
        rateLabel: bucket === 'equitySTCG' ? '20%' : bucket === 'debtSTCG' || bucket === 'foreignSTCG' ? slab : '12.5%',
        rawGain: raw[bucket], exemption, setOff: into.reduce((s, m) => s + m.amount, 0), lossUsed,
        taxable, tax: taxOf(bucket), working,
      }
    })

  return [...rows, {
    key: 'dividends', label: 'Dividends', rateLabel: slab,
    rawGain: dividendIncome, exemption: 0, setOff: 0, lossUsed: 0,
    taxable: dividendIncome, tax: taxOf('dividends'),
    working: dividendIncome < SHOWN ? [] : [{ label: 'Taxable', amount: dividendIncome, signed: false }],
  }]
}

/** Start dates of the earlier years whose `lossType` losses this year's set-off used, oldest first. */
export function usedCarryForwardYears(
  rows: CarryForwardRow[], used: CarryForwardAmounts, lossType: CarryForwardRow['lossType'],
): string[] {
  const taken = new Set(consumeCarryForward(rows, used).map(d => d.id))
  return rows.filter(r => r.lossType === lossType && taken.has(r.id)).map(r => r.fyStartDate).sort()
}
