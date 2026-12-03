interface Trade {
  symbol: string
  trade_date: string
  trade_type: string
  quantity: number | string
  price: number | string
}

// Rounded to the columns' scales: quantity numeric(16,6), price numeric(14,4).
const key = (t: Trade) =>
  [t.symbol, t.trade_date, t.trade_type, Number(t.quantity).toFixed(6), Number(t.price).toFixed(4)].join('|')

/**
 * The file's trades that are not stored yet. Trades match on symbol, date, buy/sell, quantity and price, and are
 * counted: a file with three identical fills against one stored trade has two new ones.
 */
export function newTrades<T extends Trade>(file: T[], stored: Trade[]): T[] {
  const unmatched = new Map<string, number>()
  for (const t of stored) unmatched.set(key(t), (unmatched.get(key(t)) ?? 0) + 1)
  return file.filter(t => {
    const left = unmatched.get(key(t)) ?? 0
    if (left === 0) return true
    unmatched.set(key(t), left - 1)
    return false
  })
}
