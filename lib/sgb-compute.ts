// Gold (SGB/physical) batch grouping + valuation — shared by the Portfolio
// list (app/portfolio/PortfolioClient.tsx) and the Gold batch detail page
// (app/portfolio/gold/[key]/).
import { trimZero, monthYear } from './formatter'
import { sgbXirr } from './xirr'
import type { SGBTransaction, SGBBatch } from './portfolio-types'

// The batch a purchase belongs to. Must be byte-identical
// whether computed client-side (PortfolioClient builds the /portfolio/gold/[key]
// link) or server-side (the detail page matches it) — monthYear() is a plain
// string parse with no timezone dependence, unlike a Date-object round-trip.
export function keyForSGBTransaction(t: SGBTransaction): string {
  const goldType = t.gold_type ?? 'sgb'
  return goldType === 'sgb'
    ? monthYear(t.trade_date)
    : (t.name ?? 'Physical Gold')
}

/** What is left of one purchase while sales are matched against it. */
interface Lot { key: string; goldType: SGBTransaction['gold_type']; grams: number; costPerGram: number }

interface Batch {
  /** Rows to list: the batch's purchases, and every sale that drew from them, as entered. */
  rows: SGBTransaction[]
  /** The same flows with each sale cut to this batch's share — what its XIRR and 1D run over. */
  flows: Pick<SGBTransaction, 'trade_date' | 'trade_type' | 'amount' | 'grams'>[]
  lots: Lot[]
}

/**
 * Every batch ever bought, sold-out ones included. A sale has no batch of its own: it uses up purchases
 * oldest first — across all SGB; for physical gold the same name first, then the oldest. Grams sold beyond
 * what was held then match nothing.
 */
export function allocateSGBBatches(transactions: SGBTransaction[], goldPrice: number | null): SGBBatch[] {
  const batches = new Map<string, Batch>()
  const lots: Lot[] = []
  // By date, a day's purchases before its sales.
  const ordered = [...transactions].sort((a, b) =>
    a.trade_date.localeCompare(b.trade_date) || Number(a.trade_type === 'sell') - Number(b.trade_type === 'sell'))

  for (const t of ordered) {
    const goldType = t.gold_type ?? 'sgb'
    const key = keyForSGBTransaction(t)
    if (t.trade_type === 'buy') {
      const batch = batches.get(key) ?? { rows: [], flows: [], lots: [] }
      batches.set(key, batch)
      const lot = { key, goldType, grams: t.grams, costPerGram: t.grams > 0 ? t.amount / t.grams : 0 }
      lots.push(lot)
      batch.lots.push(lot)
      batch.rows.push(t)
      batch.flows.push(t)
      continue
    }
    const open = lots.filter(l => l.goldType === goldType && l.grams > 0)
    const queue = goldType === 'sgb' ? open : [...open.filter(l => l.key === key), ...open.filter(l => l.key !== key)]
    const taken = new Map<string, number>()
    let left = t.grams
    for (const lot of queue) {
      if (left <= 1e-9) break
      const grams = Math.min(lot.grams, left)
      lot.grams -= grams
      left -= grams
      taken.set(lot.key, (taken.get(lot.key) ?? 0) + grams)
    }
    for (const [from, grams] of taken) {
      const batch = batches.get(from)!
      batch.rows.push(t)
      batch.flows.push({ trade_date: t.trade_date, trade_type: t.trade_type, amount: t.amount * grams / t.grams, grams })
    }
  }

  return Array.from(batches, ([key, { rows, flows, lots: own }]) => {
    const first = rows[0]   // a batch always starts with a purchase
    const goldType = first.gold_type ?? 'sgb'
    const held = own.reduce((s, l) => s + l.grams, 0)
    const grams = held > 1e-9 ? held : 0
    const invested = own.reduce((s, l) => s + l.grams * l.costPerGram, 0)
    const currentValue = goldPrice !== null ? grams * goldPrice : null
    return {
      key,
      transactions: rows,
      trades: flows.map(f => ({ trade_date: f.trade_date, trade_type: f.trade_type, units: f.grams, amount: f.amount })),
      grams,
      invested: grams > 0 ? invested : 0,
      maturityDate: goldType === 'sgb' ? first.maturity_date : null,
      currentValue,
      gain: currentValue !== null ? currentValue - (grams > 0 ? invested : 0) : null,
      xirr: currentValue !== null ? sgbXirr(flows, currentValue) : null,
      goldType,
      name: first.name ?? null,
    }
  })
}

/** The batches still held — what Portfolio lists and totals. */
export function computeSGBBatches(transactions: SGBTransaction[], goldPrice: number | null): SGBBatch[] {
  return allocateSGBBatches(transactions, goldPrice).filter(b => b.grams > 0.001)
}

export function goldDisplayName(b: Pick<SGBBatch, 'goldType' | 'key' | 'name'>): string {
  if (b.goldType === 'sgb') return `SGB ${b.key}`
  return b.name || 'Physical Gold'
}

export function goldMeta(b: Pick<SGBBatch, 'goldType' | 'grams' | 'maturityDate'>): string {
  if (b.goldType === 'sgb') {
    const matDate = b.maturityDate ? monthYear(b.maturityDate) : '—'
    return `${trimZero(b.grams)}g · ${matDate}`
  }
  return `${trimZero(b.grams)}g`
}
