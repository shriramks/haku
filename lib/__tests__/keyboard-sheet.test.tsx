import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import KeyboardSheet from '../../components/KeyboardSheet'
import { FundPicker } from '../../app/plan/FundPicker'

// FundPicker imports a server action; the search itself is not exercised here.
vi.mock('@/app/portfolio/actions', () => ({ searchAmfiSchemes: async () => ({ schemes: [] }) }))

const noop = () => {}

describe('KeyboardSheet', () => {
  const html = renderToString(
    <KeyboardSheet title="Add Fund" left={<button>Cancel</button>} right={<button>Add</button>} onClose={noop}>
      <p>body content</p>
    </KeyboardSheet>,
  )

  it('pins the header and scrolls only the body', () => {
    const header = html.indexOf('Cancel')
    const scroller = html.indexOf('overflow-y-auto')
    const body = html.indexOf('body content')
    expect(header).toBeGreaterThan(-1)
    expect(scroller).toBeGreaterThan(header) // the scroll area starts after the header
    expect(body).toBeGreaterThan(scroller)   // and holds the body, not the header
    expect(html).toContain('flex-shrink-0')
  })

  it('caps its height to the visible area before the viewport is measured', () => {
    expect(html).toContain('max-height:calc(100dvh - 24px)')
  })
})

describe('FundPicker', () => {
  const html = renderToString(<FundPicker inPlan={new Set()} onPick={noop} />)

  it('keeps the search field pinned to the top of the scroll area', () => {
    expect(html).toContain('sticky')
    expect(html).toContain('Search debt and arbitrage funds')
  })

  it('imposes no fixed height of its own (the sheet sizes and scrolls)', () => {
    expect(html).not.toMatch(/min-height:\s*min\(/)
    expect(html).not.toMatch(/max-height:\s*45vh/)
  })
})
