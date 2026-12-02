import { describe, expect, it } from 'vitest'
import { allocateSGBBatches, computeSGBBatches } from '../sgb-compute'
import type { SGBTransaction } from '../portfolio-types'

let n = 0
function txn(trade_type: 'buy' | 'sell', trade_date: string, grams: number, price: number, over: Partial<SGBTransaction> = {}): SGBTransaction {
  return { id: `g${n++}`, trade_date, trade_type, grams, price_per_gram: price, amount: grams * price, maturity_date: null, gold_type: 'sgb', name: null, ...over }
}
const summary = (txns: SGBTransaction[]) => computeSGBBatches(txns, 8000).map(b => [b.key, b.grams, b.invested])

describe('SGB batches and sales', () => {
  const jan = txn('buy', '2024-01-10', 10, 6000)
  const mar = txn('buy', '2024-03-05', 5, 6500)

  it('a sale in a later month reduces the oldest batch, and makes none of its own', () => {
    expect(summary([jan, mar, txn('sell', '2025-02-01', 4, 7000)]))
      .toEqual([['Jan 2024', 6, 36_000], ['Mar 2024', 5, 32_500]])
  })

  it('a sale bigger than the oldest batch runs into the next, and both list it in full', () => {
    const sale = txn('sell', '2025-02-01', 12, 7000)
    const all = allocateSGBBatches([sale, mar, jan], 8000)
    expect(all.map(b => [b.key, b.grams, b.invested])).toEqual([['Jan 2024', 0, 0], ['Mar 2024', 3, 19_500]])
    expect(all.every(b => b.transactions.includes(sale))).toBe(true)
    expect(summary([jan, mar, sale]).map(r => r[0])).toEqual(['Mar 2024'])
  })

  it('a batch XIRR counts only its share of a split sale', () => {
    const [, second] = allocateSGBBatches([jan, mar, txn('sell', '2025-02-01', 12, 7000)], 8000)
    const [alone] = allocateSGBBatches([mar, txn('sell', '2025-02-01', 2, 7000)], 8000)
    expect(second.xirr).toBeCloseTo(alone.xirr!, 10)
  })

  it('a sale never uses a purchase made after it, and excess grams match nothing', () => {
    expect(summary([jan, txn('sell', '2024-02-01', 15, 7000), mar])).toEqual([['Mar 2024', 5, 32_500]])
  })

  it('physical gold sells from the same name first, then the oldest, and never from SGB', () => {
    const phys = (type: 'buy' | 'sell', date: string, grams: number, name: string) =>
      txn(type, date, grams, 6000, { gold_type: 'physical', name })
    const held = [jan, phys('buy', '2023-01-01', 5, 'Coin'), phys('buy', '2023-06-01', 5, 'Bar')]
    expect(summary([...held, phys('sell', '2025-01-01', 2, 'Bar')]).map(r => [r[0], r[1]]))
      .toEqual([['Coin', 5], ['Bar', 3], ['Jan 2024', 10]])
    expect(summary([...held, phys('sell', '2025-01-01', 7, 'Chain')]).map(r => [r[0], r[1]]))
      .toEqual([['Bar', 3], ['Jan 2024', 10]])
  })
})
