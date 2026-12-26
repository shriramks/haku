// The Portfolio scope engine (progress log #249). The screen has one control — All / Equity / India / US /
// Debt / Gold — and everything on it (hero totals, section headers, the composition bar) follows it.
// Pure: no React, no server imports. buildPortfolio (lib/portfolio-compute.ts) turns every holding and
// ledger into a tagged `ScopeUnit`; a scope is a filter over the units.
//
// Invariants (pinned in lib/__tests__/portfolio-scope.test.ts):
//  - Equity + Debt + Gold = All, for every figure that adds (value, invested, 1D);
//  - India + US = Equity (every equity unit has a region);
//  - a bar's whole percents add up to 100;
//  - a section's header total is the sum of the units in it.

import { portfolioXirr } from './xirr'
import type { EPFTransaction, MFTransaction, PPFTransaction, SGBTransaction } from './portfolio-types'
import type { Transaction } from './types'

export type AssetClass = 'equity' | 'debt' | 'gold'
export type Region = 'india' | 'us'
export type SectionKey = 'stocks' | 'mf' | 'sgb' | 'physical' | 'ppf' | 'epf'
export type ScopeKey = 'all' | 'equity' | 'india' | 'us' | 'debt' | 'gold'

/** Menu order. India and US sit under Equity and are offered only while a US holding exists. */
export const SCOPE_ORDER: ScopeKey[] = ['all', 'equity', 'india', 'us', 'debt', 'gold']
export const SCOPE_LABEL: Record<ScopeKey, string> = {
  all: 'All', equity: 'Equity', india: 'India', us: 'US', debt: 'Debt', gold: 'Gold',
}
export const SECTION_ORDER: SectionKey[] = ['stocks', 'mf', 'sgb', 'physical', 'ppf', 'epf']

/** What a holding or row needs for a scope to include it. */
export interface ScopeTag {
  cls: AssetClass
  /** Equity only; null for debt and gold. */
  region: Region | null
}

export function inScope(scope: ScopeKey, t: ScopeTag): boolean {
  switch (scope) {
    case 'all':    return true
    case 'equity': return t.cls === 'equity'
    case 'india':  return t.cls === 'equity' && t.region === 'india'
    case 'us':     return t.cls === 'equity' && t.region === 'us'
    case 'debt':   return t.cls === 'debt'
    case 'gold':   return t.cls === 'gold'
  }
}

type FlowOf<T extends { trade_date: string; trade_type: string; amount: number }> = Pick<T, 'trade_date' | 'trade_type' | 'amount'>
/** The cash flows each ledger contributes (the shapes `portfolioXirr` reads). */
export interface ScopeFlows {
  stock: FlowOf<Transaction>[]; mf: FlowOf<MFTransaction>[]; sgb: FlowOf<SGBTransaction>[]
  ppf: FlowOf<PPFTransaction>[]; epf: FlowOf<EPFTransaction>[]
}

/** The kind of holding inside a class: what the bar splits Debt and Gold by. */
export type UnitPart = 'stock' | 'mf' | 'ppf' | 'epf' | 'sgb' | 'goldcase' | 'physical'

/** One holding, or one ledger, with everything a scope adds up. Values are INR; a missing price counts at cost. */
export interface ScopeUnit extends ScopeTag {
  section: SectionKey
  part: UnitPart
  invested: number
  value: number
  /** Interest earned but not yet credited (PPF/EPF estimate, #253): counts in the XIRR's closing value, never in `value`. */
  accrued?: number
  /** The day's gain; null when the unit has none (no price, a ledger). */
  gain1d: number | null
  /** What that gain is measured against; 0 when there is none. */
  dayBase: number
  /** Cash flows the XIRR runs over, by ledger. A flows-only unit (a sold-out batch) has no value or invested. */
  flows: Partial<ScopeFlows>
  /** False for a unit that only carries flows; it never makes a section or a scope appear. */
  shown: boolean
  /** Gold held but no per-gram price yet: any XIRR that includes it waits. */
  awaitsPrice?: boolean
}

export interface BarPart {
  key: string
  label: string
  /** Whole percent of the scope. */
  pct: number
  /** Colour token; `shade` steps one tone down for the 2nd and 3rd parts of a Debt or Gold bar. */
  tone: AssetClass | Region
  shade: 0 | 1 | 2
}

export interface ScopeSummary {
  totalCurrent: number
  totalInvested: number
  totalGain: number
  totalGain1d: number | null
  /** Plain (non-annualised) 1D move against the scope's value yesterday; null when that is not positive. */
  dayPct: number | null
  /** Fraction (0.12 = 12%); null when it cannot be computed or gold has no price yet. */
  xirr: number | null
}

/** A section header's figures. A figure that is zero comes through as null (the header draws nothing). */
export interface SectionHeaderData {
  invested: number | null
  /** The section's XIRR in percent; null when unavailable. */
  gainPct: number | null
  currentValue: number | null
}

export interface ScopeData {
  key: ScopeKey
  label: string
  summary: ScopeSummary
  /** Composition of the scope: empty when it has fewer than two parts. */
  bar: BarPart[]
  /** At India or US, the part of the Equity bar to leave at full strength; the others dim. */
  barHighlight: Region | null
  /** Only the sections that hold something in this scope. */
  sections: Partial<Record<SectionKey, SectionHeaderData>>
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

const sum = (xs: number[]) => xs.reduce((s, n) => s + n, 0)

function xirrOf(units: ScopeUnit[], value: number): number | null {
  if (value <= 0 || units.some(u => u.awaitsPrice)) return null
  const closing = value + sum(units.map(u => u.accrued ?? 0))
  const f = <K extends keyof ScopeFlows>(k: K): ScopeFlows[K] => units.flatMap(u => (u.flows[k] ?? []) as ScopeFlows[K][number][]) as ScopeFlows[K]
  return portfolioXirr(f('stock'), f('mf'), f('sgb'), f('ppf'), f('epf'), closing)
}

const PART_LABEL: Record<UnitPart, string> = {
  stock: 'Stocks', mf: 'MF', ppf: 'PPF', epf: 'EPF', sgb: 'SGB', goldcase: 'GOLDCASE', physical: 'Physical',
}
const DEBT_PARTS: UnitPart[] = ['mf', 'ppf', 'epf']
const GOLD_PARTS: UnitPart[] = ['sgb', 'goldcase', 'physical']

/** The bar of a scope, from the units already filtered to it. Fewer than two parts: no bar. */
function bar(key: 'all' | 'equity' | 'debt' | 'gold', units: ScopeUnit[]): BarPart[] {
  type Raw = { key: string; label: string; value: number; tone: BarPart['tone'] }
  let raw: Raw[]
  if (key === 'all') {
    raw = (['equity', 'debt', 'gold'] as const).map(c => ({
      key: c, label: SCOPE_LABEL[c], tone: c, value: sum(units.filter(u => u.cls === c).map(u => u.value)),
    }))
  } else if (key === 'equity') {
    raw = (['india', 'us'] as const).map(r => ({
      key: r, label: SCOPE_LABEL[r], tone: r,
      value: sum(units.filter(u => u.region === r).map(u => u.value)),
    }))
  } else {
    const parts = key === 'debt' ? DEBT_PARTS : GOLD_PARTS
    raw = parts.map(p => ({
      key: p, label: PART_LABEL[p], tone: key, value: sum(units.filter(u => u.part === p).map(u => u.value)),
    }))
  }
  const present = raw.filter(r => r.value > 0)
  if (present.length < 2) return []
  const pcts = wholePercents(present.map(r => r.value), sum(present.map(r => r.value)), 100)
  const shaded = key === 'debt' || key === 'gold'
  return present.map((r, i) => ({
    key: r.key, label: r.label, pct: pcts[i], tone: r.tone, shade: (shaded ? Math.min(i, 2) : 0) as 0 | 1 | 2,
  }))
}

/**
 * Every scope the portfolio has something in: `all` always, `equity` / `debt` / `gold` when held, and
 * `india` + `us` only while a US holding exists (a lone India scope would be Equity again).
 */
export function computeScopes(units: ScopeUnit[]): Partial<Record<ScopeKey, ScopeData>> {
  const hasUs = units.some(u => u.shown && u.cls === 'equity' && u.region === 'us')
  const out: Partial<Record<ScopeKey, ScopeData>> = {}
  for (const key of SCOPE_ORDER) {
    const inKey = units.filter(u => inScope(key, u))
    if (key !== 'all' && !inKey.some(u => u.shown)) continue
    if ((key === 'india' || key === 'us') && !hasUs) continue

    const totalCurrent = sum(inKey.map(u => u.value))
    const totalInvested = sum(inKey.map(u => u.invested))
    // 1D covers what is market-priced only: PPF, EPF and unpriced holdings are in neither figure.
    const moved = inKey.filter(u => u.gain1d !== null)
    const totalGain1d = moved.length > 0 ? sum(moved.map(u => u.gain1d!)) : null
    const base = sum(moved.map(u => u.dayBase))

    const sections: ScopeData['sections'] = {}
    for (const s of SECTION_ORDER) {
      const inSection = inKey.filter(u => u.section === s)
      if (!inSection.some(u => u.shown)) continue
      const invested = sum(inSection.map(u => u.invested))
      const value = sum(inSection.map(u => u.value))
      const x = xirrOf(inSection, value)
      sections[s] = {
        invested: invested > 0 ? invested : null,
        currentValue: value > 0 ? value : null,
        gainPct: x !== null ? x * 100 : null,
      }
    }

    // India and US share the whole Equity bar, so a chosen region is seen against the other.
    const barKey = key === 'india' || key === 'us' ? 'equity' : key
    out[key] = {
      key, label: SCOPE_LABEL[key],
      summary: {
        totalCurrent, totalInvested, totalGain: totalCurrent - totalInvested, totalGain1d,
        dayPct: totalGain1d !== null && base > 0 ? totalGain1d / base * 100 : null,
        xirr: xirrOf(inKey, totalCurrent),
      },
      bar: bar(barKey, units.filter(u => inScope(barKey, u))),
      barHighlight: key === 'india' || key === 'us' ? key : null,
      sections,
    }
  }
  return out
}
