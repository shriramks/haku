import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { SleeveSection, PLAN_COLS } from '../../app/plan/SleeveSection'
import { PlanRow, RemainderRow } from '../../app/plan/PlanRow'
import { PlanFigures } from '../../app/plan/PlanFigures'
import { FundResult } from '../../app/plan/FundResult'
import { remainderLine } from '../sleeves'
import type { FiscalYear, StockAllocation } from '../types'

const FY: FiscalYear = {
  id: 'fy', label: 'FY27', start_date: '2026-04-01', end_date: '2027-03-31',
  total_budget_inr: 1_800_000, carryover_inr: 200_000, deploy_capital_inr: null,
  equity_pct: 75, debt_pct: 25, gold_pct: 0,
}
const noop = () => {}
const ALLOC: StockAllocation = { id: 'a', fy_id: 'fy', symbol: 'NIFTYBEES', exchange: 'NSE', kind: 'stock', allocation_pct: 40, category: 'x', name: 'Nippon India ETF Nifty 50' }

describe('remainderLine', () => {
  it('is null when the shares add up to exactly 100', () => expect(remainderLine(100, 1_500_000)).toBeNull())
  it('is the unassigned share and its amount when they fall short', () => {
    expect(remainderLine(90, 1_500_000)).toEqual({ kind: 'unassigned', pct: 10, amount: 150_000 })
    expect(remainderLine(28, 500_000)?.pct).toBe(72)
  })
  it('is a negative remainder, in red terms, when they overshoot', () => {
    expect(remainderLine(120, 1_500_000)).toEqual({ kind: 'over', pct: -20, amount: -300_000 })
  })
  it('keeps fractional shares exact', () => expect(remainderLine(99.9, 1_000_000)?.pct).toBe(0.1))
  it('shows a gap however small, down to a rupee', () => {
    expect(remainderLine(99.98, 9_100_000)).toEqual({ kind: 'unassigned', pct: 0.02, amount: expect.closeTo(1_820, 0) })
    expect(remainderLine(100.03, 2_400_000)?.kind).toBe('over')
  })
  it('is null when the gap is worth less than a rupee', () => expect(remainderLine(99.999999, 2_400_000)).toBeNull())
  it('works on the pool too: sleeves that split 95 leave 5 unassigned', () => {
    expect(remainderLine(95, 2_000_000)).toEqual({ kind: 'unassigned', pct: 5, amount: 100_000 })
  })
})

describe('SleeveSection', () => {
  const render = (props: Partial<React.ComponentProps<typeof SleeveSection>> = {}) => renderToString(
    <SleeveSection sleeve="equity" pct={75} invested={400_000} left={1_100_000} hasRows {...props}>
      <i>ROW-CONTENT</i>
    </SleeveSection>)

  it('shows the sleeve name, its share, what is invested and what is left, and its rows (open by default)', () => {
    const html = render()
    expect(html).toContain('Equity')
    expect(html).toContain('75<!-- -->%')
    expect(html).toContain('4<span class="num-u">L</span>')
    expect(html).toContain('11<span class="num-u">L</span>')
    expect(html).toContain('ROW-CONTENT')
  })
  it('uses the Plan grid: name | share | invested | left', () => {
    expect(PLAN_COLS).toBe('1.25fr 0.7fr 1fr 1fr')
    expect(render()).toContain('grid-template-columns:1.25fr 0.7fr 1fr 1fr')
  })
  it('the whole header is ONE button that collapses: name, share, invested and left are inside it', () => {
    const html = render()
    const buttons = html.match(/<button[\s\S]*?<\/button>/g)!
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toContain('Equity')
    expect(buttons[0]).toContain('75<!-- -->%')
    expect(buttons[0]).toContain('4<span class="num-u">L</span>')
    expect(buttons[0]).toContain('11<span class="num-u">L</span>')
    expect(buttons[0]).toContain('aria-expanded="true"')
    expect(buttons[0]).toContain('aria-label="Equity, collapse"')
    expect(buttons[0]).toContain('min-height:44px')
  })
  it('the share is plain text, not the accent colour: it is not tappable here', () => {
    expect(render().match(/<button[\s\S]*?<\/button>/)![0]).not.toContain('text-accent')
  })
  it('a sleeve with no rows is not a button: it has nothing to open', () => {
    const html = render({ hasRows: false, sleeve: 'gold', pct: 0, invested: 0, left: 0 })
    expect(html).not.toContain('<button')
    expect(html).toContain('Gold')
  })
  it('there is no badge any more: free money is a line under the rows', () => {
    expect(render()).not.toContain('free')
  })
})

describe('PlanRow', () => {
  const render = (budget = 600_000, invested = 250_000) => renderToString(<PlanRow alloc={ALLOC} budget={budget} activity={{ bought: invested, sold: 0, held: invested }} onEdit={noop} />)
  it('is one line: the name, its share (blue), what is invested and what is left, on the Plan grid', () => {
    const html = render()
    expect(html).toContain('NIFTYBEES')
    expect(html).toContain('40<!-- -->%')
    expect(html).toContain('2.5<span class="num-u">L</span>')
    expect(html).toContain('3.5<span class="num-u">L</span>')
    expect(html).toContain('grid-template-columns:1.25fr 0.7fr 1fr 1fr')
  })
  it('Left is red once the row is over-invested', () => {
    const over = render(600_000, 650_000)
    expect(over).toContain('c-negative')
    expect(over).toContain('<span class="num-sgn">−</span>50<span class="num-u">K</span>')
    expect(render()).not.toContain('c-negative')
  })
  it('a row with nothing planned says No funds, in red', () => {
    const html = render(0, 0)
    expect(html).toContain('No funds')
    expect(html).toContain('c-negative')
  })
  it('has no second line: no company name, no carryover split', () => {
    const html = render()
    expect(html).not.toContain('Nippon')
    expect(html).not.toContain('base')
  })
  it('has no caret (a caret on this screen means collapse), but keeps the slot so amounts align with the header', () => {
    const html = render()
    expect(html).not.toContain('<svg')
    expect(html).toContain('w-4 h-4 flex-shrink-0')
  })
})

describe('RemainderRow', () => {
  it('Unassigned reads muted, with its share and amount on the grid', () => {
    const html = renderToString(<RemainderRow line={{ kind: 'unassigned', pct: 10, amount: 150_000 }} />)
    expect(html).toContain('Unassigned')
    expect(html).toContain('10<!-- -->%')
    expect(html).toContain('1.5<span class="num-u">L</span>')
    expect(html).not.toContain('c-negative')
  })
  it('Over reads red and signed', () => {
    const html = renderToString(<RemainderRow line={{ kind: 'over', pct: -20, amount: -300_000 }} />)
    expect(html).toContain('Over')
    expect(html).toContain('c-negative')
    expect(html).toContain('−<!-- -->20<!-- -->%')
    expect(html).toContain('<span class="num-sgn">−</span>3<span class="num-u">L</span>')
  })
})

describe('a gap line and a closed sleeve', () => {
  it('the gap line is outside the rows, so it is not part of what collapses', () => {
    const html = renderToString(
      <SleeveSection sleeve="equity" pct={75} invested={0} left={0} hasRows gapLine={<b>GAP</b>}><i>ROWS</i></SleeveSection>)
    expect(html.indexOf('GAP')).toBeGreaterThan(html.indexOf('ROWS'))
  })
})

describe('PlanFigures tone', () => {
  it('colours a pct total over 100 red and 100 or under plain', () => {
    const over = renderToString(<PlanFigures rows={[{ label: 'Equity total', now: { pct: 110 }, tone: true }]} />)
    const ok = renderToString(<PlanFigures rows={[{ label: 'Equity total', now: { pct: 100 }, tone: true }]} />)
    expect(over).toContain('c-negative')
    expect(ok).not.toContain('c-negative')
  })
})

describe('fund rows', () => {
  const FUND: StockAllocation = { id: 'f', fy_id: 'fy', symbol: '100001', exchange: 'AMFI', kind: 'mf', allocation_pct: 20, category: '', name: 'Example Liquid' }
  it('a fund row shows its name, not the scheme code', () => {
    const html = renderToString(<PlanRow alloc={FUND} budget={100_000} activity={{ bought: 0, sold: 0, held: 0 }} onEdit={noop} />)
    expect(html).toContain('Example Liquid')
    expect(html).not.toContain('100001')
  })
  const scheme = { code: '100001', name: 'Example Liquid Fund - Direct Plan - Growth', type: 'Debt Scheme - Liquid Fund' }
  it('a search result shows the class line and can be picked', () => {
    const html = renderToString(<FundResult scheme={scheme} inPlan={false} onPick={noop} />)
    expect(html).toContain('Debt · Liquid Fund')
    expect(html).not.toContain('In plan')
    expect(html).not.toContain('disabled')
  })
  it('a fund already in the plan is marked and cannot be tapped', () => {
    const html = renderToString(<FundResult scheme={scheme} inPlan onPick={noop} />)
    expect(html).toContain('In plan')
    expect(html).toContain('disabled')
  })
})
