import { describe, expect, it } from 'vitest'
import { runPool } from '../run-pool'

describe('runPool', () => {
  it('never runs more than the limit at once, and counts each as it finishes', async () => {
    let running = 0
    let peak = 0
    const counts: number[] = []
    await runPool([1, 2, 3, 4, 5, 6, 7], 3, async () => {
      peak = Math.max(peak, ++running)
      await Promise.resolve()
      running--
      return true
    }, n => counts.push(n))
    expect(peak).toBe(3)
    expect(counts).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('names what returned false or threw, in the order given, and still does the rest', async () => {
    const seen: string[] = []
    const failed = await runPool(['A', 'B', 'C', 'D'], 2, async s => {
      seen.push(s)
      if (s === 'C') throw new Error('x')
      return s !== 'A'
    })
    expect(failed).toEqual(['A', 'C'])
    expect(seen).toHaveLength(4)
  })

  it('does nothing for an empty list', async () => {
    expect(await runPool([], 3, async () => true)).toEqual([])
  })
})
