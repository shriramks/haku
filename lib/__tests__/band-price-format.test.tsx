import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import BandBar from '../../components/BandBar'
import TrancheSection from '../../components/TrancheSection'
import type { BuyTranche } from '../types'

// A ₹20 fund with a 1-paisa tick (GOLDCASE): the band labels and tranche prices must not round to whole rupees.
const noop = async () => {}
/** Server rendering separates adjacent text with comment markers; the reader sees one string. */
const strip = (html: string) => html.replace(/<!-- -->/g, '')
const tr = (id: string, price: number, qty: number): BuyTranche => ({ id, symbol: 'GOLDCASE', fy_id: 'fy', qty, price, sort_order: 1 } as BuyTranche)

describe('prices under ₹100 on Bands', () => {
  it('the band labels keep their paise', () => {
    const html = strip(renderToString(<BandBar buyLow={15.04} buyHigh={16.4} midLow={16.4} midHigh={23.1} trimPrice={23.1} cmp={19.52} />))
    expect(html).toContain('15.04–16.4')
    expect(html).toContain('16.4–23.1')
    expect(html).toContain('23.1')
  })
  it('a tranche at the current price reads as the current price, not a rounded one', () => {
    const html = renderToString(
      <TrancheSection symbol="GOLDCASE" tranches={[tr('a', 19.52, 2401), tr('b', 18.54, 2473)]} remaining={93_743} budget={93_743}
        hasBands cmp={19.52} onAdd={noop} onDelete={() => {}} onUpdate={noop} onGenerate={() => {}} onClear={noop} generating={false} />)
    expect(strip(html)).toContain('₹19.52')
    expect(strip(html)).toContain('₹18.54')
    expect(html).toContain('At CMP')
    expect(strip(html)).not.toContain('₹20')
  })
  it('a stock above ₹100 stays whole rupees, with no thousands comma under 10,000', () => {
    const html = renderToString(
      <TrancheSection symbol="X" tranches={[tr('a', 2450.4, 10)]} remaining={100_000} budget={100_000}
        hasBands cmp={2600} onAdd={noop} onDelete={() => {}} onUpdate={noop} onGenerate={() => {}} onClear={noop} generating={false} />)
    expect(strip(html)).toContain('₹2450')
    expect(html).not.toContain('2,450')
  })
})
