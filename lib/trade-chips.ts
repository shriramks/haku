/** What Add transaction can pick from. */
export interface TradeSymbols {
  /** Every stock ever planned or currently held, sorted. */
  symbols: string[]
  held: string[]
  plans: { start: string; end: string; symbols: string[] }[]
}

/**
 * The chips shown before "More": for a buy, the plan of the year the trade is dated in; for a sell, what is held.
 * A picked stock always shows. With nothing to narrow to, every stock shows.
 */
export function tradeChips(all: TradeSymbols, type: 'buy' | 'sell', date: string, picked: string): string[] {
  const quick = type === 'sell' ? all.held
    : all.plans.find(p => p.start <= date && date <= p.end)?.symbols ?? []
  if (quick.length === 0) return all.symbols
  return all.symbols.filter(s => s === picked || quick.includes(s))
}
