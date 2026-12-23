import { describe, it, expect } from 'vitest'
import { applySetOff, computeTax } from '../tax-liability'
import type { BucketTotals, CarryForwardRow } from '../tax-liability'
import { buildTaxRows, usedCarryForwardYears } from '../tax-rows'

const ZERO: BucketTotals = { equityLTCG: 0, equitySTCG: 0, debtLTCG: 0, debtSTCG: 0, foreignLTCG: 0, foreignSTCG: 0 }

function build(gains: Partial<BucketTotals>, carry = { shortTerm: 0, longTerm: 0 }, dividendIncome = 0) {
  const raw       = { ...ZERO, ...gains }
  const setOff    = applySetOff(raw, carry, 30)
  const taxResult = computeTax(setOff.final, dividendIncome, 30, 'S10')
  const rows      = buildTaxRows({ raw, setOff, taxResult, goldEtf: { ltcg: 0, stcg: 0 }, dividendIncome, slabRatePct: 30 })
  return { rows, taxResult }
}

const row  = (rows: ReturnType<typeof build>['rows'], key: string) => rows.find(r => r.key === key)!
const line = (rows: ReturnType<typeof build>['rows'], key: string) =>
  Object.fromEntries(row(rows, key).working.map(l => [l.label, l.amount]))

describe('buildTaxRows', () => {
  it('row taxes add up to the tax', () => {
    const { rows, taxResult } = build({ equityLTCG: 325_000, equitySTCG: 140_000, debtLTCG: 40_000, debtSTCG: -30_000 }, { shortTerm: 0, longTerm: 50_000 }, 40_000)
    expect(rows.reduce((s, r) => s + r.tax, 0)).toBeCloseTo(taxResult.tax)
  })

  it('a gain row reads raw gain, less exemption and each loss, to taxable', () => {
    const { rows } = build({ equityLTCG: 325_000, equitySTCG: 140_000, debtLTCG: 40_000, debtSTCG: -30_000 }, { shortTerm: 0, longTerm: 50_000 })
    expect(line(rows, 'equityLTCG')).toEqual({ 'Raw gain': 325_000, Exemption: -125_000, 'Earlier long-term loss': -10_000, Taxable: 190_000 })
    expect(line(rows, 'equitySTCG')).toEqual({ 'Raw gain': 140_000, 'Debt STCG loss': -30_000, Taxable: 110_000 })
  })

  it('a loss row splits into used and carried forward', () => {
    const { rows } = build({ equitySTCG: 60_000, foreignSTCG: 15_000, debtSTCG: -90_000 })
    expect(line(rows, 'debtSTCG')).toEqual({
      'Raw gain': -90_000, 'Used on Foreign STCG': 15_000, 'Used on Equity STCG': 60_000, 'Carried forward': 15_000, Taxable: 0,
    })
  })

  it('an empty bucket has no working, and an inactive foreign bucket no row', () => {
    const { rows } = build({})
    expect(rows.map(r => r.key)).toEqual(['equityLTCG', 'equitySTCG', 'debtLTCG', 'debtSTCG', 'dividends'])
    expect(rows.every(r => r.working.length === 0)).toBe(true)
  })
})

describe('usedCarryForwardYears', () => {
  const rows: CarryForwardRow[] = [
    { id: 'a', fyStartDate: '2023-04-01', lossType: 'short', remaining: 100 },
    { id: 'b', fyStartDate: '2024-04-01', lossType: 'short', remaining: 100 },
  ]

  it('names only the years the set-off reached', () => {
    expect(usedCarryForwardYears(rows, { shortTerm: 80, longTerm: 0 }, 'short')).toEqual(['2023-04-01'])
    expect(usedCarryForwardYears(rows, { shortTerm: 150, longTerm: 0 }, 'short')).toEqual(['2023-04-01', '2024-04-01'])
  })
})
