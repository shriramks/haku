// Asset-class breakdown behind the Portfolio pie: Equity / Debt / Gold, each split into the
// kinds of holding. Pure — called from lib/portfolio-compute.ts.
//
// Invariants (pinned in lib/__tests__/class-breakdown.test.ts):
//  - a class's `pct` is the pie's whole percent (the three add to 100);
//  - a class's row percents are whole numbers that add up to its `pct`;
//  - a class's `value` is the sum of its rows' values.

import { mfTaxClass } from './tax-compute'

export type ClassKey = 'equity' | 'debt' | 'gold'

/** The Portfolio section a row opens (ids as PortfolioClient names them) and, for MF, which pill it sets. */
export interface MixTarget {
  section: 'equity' | 'mf' | 'sgb' | 'ppf' | 'epf'
  mfClass?: 'equity' | 'debt'
}

export interface MixRow {
  key: 'stocks' | 'equity-mf' | 'liquid-mf' | 'arbitrage-mf' | 'debt-mf' | 'ppf' | 'epf' | 'sgb' | 'gold-etf' | 'physical-gold'
  label: string
  value: number
  /** Whole percent of the whole portfolio; 0 means under 1% (the UI says "<1%"). */
  pct: number
  target: MixTarget
}

export interface ClassBreakdown {
  key: ClassKey
  label: string
  value: number
  /** The pie's whole percent for this class. */
  pct: number
  rows: MixRow[]
}

/**
 * Whole percents of `values` out of `total` that add up to `target`: each floors, then the leftover
 * points go to the largest fractional parts. A value of 0 stays 0.
 */
export function wholePercents(values: number[], total: number, target: number): number[] {
  if (total <= 0) return values.map(() => 0)
  const exact = values.map(v => v / total * 100)
  const out = exact.map(Math.floor)
  let left = target - out.reduce((s, n) => s + n, 0)
  const order = exact.map((e, i) => ({ i, frac: e - Math.floor(e) })).filter(o => values[o.i] > 0)
    .sort((a, b) => b.frac - a.frac)
  for (let k = 0; left > 0 && order.length > 0; k++, left--) out[order[k % order.length].i] += 1
  return out
}

export type DebtFundKind = 'liquid' | 'arbitrage' | 'other'

/**
 * The row a debt-class fund (`mfAssetClass`) sits in. Arbitrage is the funds tax treats as equity (`mfTaxClass`);
 * Liquid takes liquid and overnight funds, by AMFI category, or by name when no category was saved.
 */
export function debtFundKind(fund: { scheme_type: string; scheme_name: string }): DebtFundKind {
  if (mfTaxClass(fund) === 'equity') return 'arbitrage'
  return /liquid|overnight/.test((fund.scheme_type || fund.scheme_name).toLowerCase()) ? 'liquid' : 'other'
}

export interface ClassBreakdownInput {
  stocks: number
  mfEquity: number
  mfLiquid: number
  mfArbitrage: number
  mfOtherDebt: number
  ppf: number
  epf: number
  sgb: number
  goldEtf: number
  physicalGold: number
  /** The pie's whole percents (`summary.eqPct` etc.). */
  eqPct: number
  debtPct: number
  goldPct: number
}

export function computeClassBreakdown(i: ClassBreakdownInput): ClassBreakdown[] {
  const total = i.stocks + i.mfEquity + i.mfLiquid + i.mfArbitrage + i.mfOtherDebt + i.ppf + i.epf
    + i.sgb + i.goldEtf + i.physicalGold
  if (total <= 0) return []

  const defs: { key: ClassKey; label: string; pct: number; rows: Omit<MixRow, 'pct'>[] }[] = [
    { key: 'equity', label: 'Equity', pct: i.eqPct, rows: [
      { key: 'stocks',    label: 'Stock/ETF',   value: i.stocks,   target: { section: 'equity' } },
      { key: 'equity-mf', label: 'Mutual Fund', value: i.mfEquity, target: { section: 'mf', mfClass: 'equity' } },
    ] },
    { key: 'debt', label: 'Debt', pct: i.debtPct, rows: [
      { key: 'liquid-mf',    label: 'Liquid Fund',    value: i.mfLiquid,    target: { section: 'mf', mfClass: 'debt' } },
      { key: 'arbitrage-mf', label: 'Arbitrage Fund', value: i.mfArbitrage, target: { section: 'mf', mfClass: 'debt' } },
      { key: 'debt-mf',      label: 'Other Debt',     value: i.mfOtherDebt, target: { section: 'mf', mfClass: 'debt' } },
      { key: 'ppf',     label: 'PPF',        value: i.ppf,    target: { section: 'ppf' } },
      { key: 'epf',     label: 'EPF',        value: i.epf,    target: { section: 'epf' } },
    ] },
    { key: 'gold', label: 'Gold', pct: i.goldPct, rows: [
      { key: 'sgb',           label: 'SGB',       value: i.sgb,          target: { section: 'sgb' } },
      { key: 'gold-etf',      label: 'Stock/ETF', value: i.goldEtf,      target: { section: 'sgb' } },
      { key: 'physical-gold', label: 'Physical',  value: i.physicalGold, target: { section: 'sgb' } },
    ] },
  ]

  return defs.flatMap(d => {
    const rows = d.rows.filter(r => r.value > 0)
    if (rows.length === 0) return []
    const pcts = rows.length === 1 ? [d.pct] : wholePercents(rows.map(r => r.value), total, d.pct)
    return [{
      key: d.key, label: d.label, pct: d.pct,
      value: rows.reduce((s, r) => s + r.value, 0),
      rows: rows.map((r, n) => ({ ...r, pct: pcts[n] })),
    }]
  })
}
