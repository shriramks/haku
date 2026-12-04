import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { AllocationSection, AllocationRowView } from '../../app/allocation/AllocationSection'
import { allocationSections, ppfLine, stockLine } from '../allocation-sections'
import type { StockRow } from '../types'

const FY = { total_budget_inr: 1_800_000, carryover_inr: 200_000, equity_pct: 75, debt_pct: 25, gold_pct: 0 }
function row(symbol: string, budget: number, spent: number): StockRow {
  return { symbol, budget, bought: spent, sold: 0, remaining: budget - spent, currentCost: spent }
}

describe('AllocationRowView', () => {
  it('a stock row links to its stock page and shows Left and Invested with their %', () => {
    const html = renderToString(<AllocationRowView line={stockLine(row('NIFTYBEES', 600_000, 240_000), 'FY27')} />)
    expect(html).toContain('href="/stocks/NIFTYBEES?fy=FY27"')
    expect(html).toContain('NIFTYBEES')
    expect(html).toContain('3.6<span class="num-u">L</span>')    // left 3.6 L
    expect(html).toContain('2.4<span class="num-u">L</span>')    // invested 2.4 L
    expect(html).toContain('60<')                                  // left 60%
    expect(html).toContain('40<')                                  // invested 40%
  })
  it('the PPF row opens Portfolio', () => {
    const html = renderToString(<AllocationRowView line={ppfLine({ allocation_pct: 28 }, FY, 110_000)} />)
    expect(html).toContain('href="/portfolio"')
    expect(html).toContain('PPF')
    expect(html).toContain('30<span class="num-u">K</span>')    // 30 K left
  })
  it('a row with no plan shows its sale money with no %', () => {
    const html = renderToString(<AllocationRowView line={{ key: 'A', name: 'A', href: '', budget: 0, remaining: 50_000, currentCost: 20_000 }} />)
    expect(html).toContain('50<span class="num-u">K</span>')
    expect(html).not.toContain('num-u">%')
  })
  it('has no caret: a caret on this screen always means collapse', () => {
    const html = renderToString(<AllocationRowView line={stockLine(row('ITC', 100, 10), 'FY27')} />)
    expect(html).not.toContain('<svg')
  })
  it('a finished row is faded and compact: no word, no %, no bar', () => {
    const html = renderToString(<AllocationRowView line={stockLine(row('ITC', 375_000, 375_000), 'FY27')} />)
    expect(html).toContain('opacity:0.45')
    expect(html).toContain('list-row-compact')
    expect(html).not.toContain('Complete')
    expect(html).not.toContain('num-u">%')
    expect(html).not.toContain('rounded-full')
  })
  it('an over-spent row looks the same as a finished one: no figure for the overshoot', () => {
    const html = renderToString(<AllocationRowView line={stockLine(row('ITC', 100, 130), 'FY27')} />)
    expect(html).toContain('opacity:0.45')
    expect(html).not.toContain('−')
  })
})

describe('AllocationSection', () => {
  const [equity] = allocationSections([stockLine(row('NIFTYBEES', 600_000, 240_000), 'FY27'), stockLine(row('ITC', 375_000, 150_000), 'FY27')], [])
  const render = () => renderToString(<AllocationSection section={equity} />)

  it('shows the sleeve name and its own Left and Invested, then its rows (open by default)', () => {
    const html = render()
    expect(html).toContain('Equity')
    expect(html).toContain('5.85<span class="num-u">L</span>')   // left: 975 000 - 390 000 = 585 000
    expect(html).toContain('3.9<span class="num-u">L</span>')    // invested 390 000
    expect(html).toContain('NIFTYBEES')
  })
  it('lists open rows first and folds finished ones under Completed with their names', () => {
    const [s] = allocationSections([stockLine(row('AAA', 100, 100), 'FY27'), stockLine(row('BBB', 100, 150), 'FY27'), stockLine(row('ZZZ', 100, 40), 'FY27')], [])
    const html = renderToString(<AllocationSection section={s} />)
    expect(html).toContain('href="/stocks/ZZZ?fy=FY27"')
    expect(html).toContain('Completed')
    expect(html).toContain('AAA, BBB')
    expect(html).not.toContain('href="/stocks/AAA?fy=FY27"')
    expect(html.indexOf('ZZZ')).toBeLessThan(html.indexOf('Completed'))
  })
  it('a sleeve with every row finished reads Completed and opens straight onto its rows', () => {
    const [s] = allocationSections([stockLine(row('AAA', 100, 100), 'FY27')], [])
    const html = renderToString(<AllocationSection section={s} />)
    expect(html.match(/Completed/g)).toHaveLength(1)
    expect(html).toContain('href="/stocks/AAA?fy=FY27"')
    expect(html).not.toContain('num-u">%')
  })
  it('the header % are whole numbers, like the rows (a decimal fills the Left column and touches Invested)', () => {
    const [big] = allocationSections([{ key: 'A', name: 'A', href: '', budget: 8_431_000, remaining: 388_000, currentCost: 8_043_000 }], [])
    const html = renderToString(<AllocationSection section={big} />)
    expect(big.pctLeft).toBeCloseTo(4.6, 1)
    expect(html).toContain('5<span class="num-u">%</span>')     // 4.6 -> 5
    expect(html).toContain('95<span class="num-u">%</span>')    // 95.4 -> 95
    expect(html).not.toContain('4.6')
    expect(html).not.toContain('95.4')
  })
  it('has the collapse caret, pointing down when open', () => {
    const html = render()
    expect(html).toContain('<svg')
    expect(html).toContain('rotate-90')
  })
  it('Debt and Gold start closed: their rows are not rendered', () => {
    const [debt] = allocationSections([], [{ key: 'PPF', name: 'PPF', href: '', budget: 100, remaining: 100, currentCost: 0 }])
    const html = renderToString(<AllocationSection section={debt} />)
    expect(html).toContain('Debt')
    expect(html).not.toContain('PPF')
    expect(html).not.toContain('rotate-90')
  })
  it('pins under the page header and the strip', () => {
    const html = render()
    expect(html).toContain('sticky')
    expect(html).toContain('var(--alloc-pin, 0px)')
  })
  it('is one tap target of at least 44px', () => expect(render()).toContain('min-height:44px'))
})
