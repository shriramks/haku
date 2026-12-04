import { describe, it, expect } from 'vitest'
import { fitNames } from '../fit-names'

const chars = (s: string) => s.length

describe('fitNames', () => {
  it('shows every name when they fit', () => {
    expect(fitNames(['IEX', 'NH', 'TCS'], 12, chars)).toEqual({ text: 'IEX, NH, TCS', more: 0 })
  })
  it('keeps whole names and counts the rest, leaving room for the count', () => {
    expect(fitNames(['IEX', 'NH', 'TCS'], 11, chars)).toEqual({ text: 'IEX, NH', more: 1 })
    expect(fitNames(['IEX', 'NH', 'TCS'], 9, chars)).toEqual({ text: 'IEX', more: 2 })
  })
  it('keeps the first name even when it alone is too wide', () => {
    expect(fitNames(['ASIANPAINT', 'NH'], 4, chars)).toEqual({ text: 'ASIANPAINT', more: 1 })
  })
})
