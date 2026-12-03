import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { getUserId, fetchNseDividends } = vi.hoisted(() => ({ getUserId: vi.fn(), fetchNseDividends: vi.fn() }))

vi.mock('@/lib/data', () => ({ getUserId }))
vi.mock('@/lib/nse', () => ({ fetchNseDividends }))

import { GET } from './route'

const get = () => GET(new NextRequest('http://localhost/api/dividends/fetch/TCS'), { params: Promise.resolve({ symbol: 'TCS' }) })

describe('GET /api/dividends/fetch/[symbol]', () => {
  beforeEach(() => vi.clearAllMocks())

  it('refuses a caller who is not signed in, without asking NSE', async () => {
    getUserId.mockResolvedValue(null)
    expect((await get()).status).toBe(401)
    expect(fetchNseDividends).not.toHaveBeenCalled()
  })

  it('returns the dividends to a signed-in caller', async () => {
    getUserId.mockResolvedValue('user-1')
    fetchNseDividends.mockResolvedValue([{ ex_date: '2026-06-01', per_share: 5 }])
    expect(await (await get()).json()).toEqual([{ ex_date: '2026-06-01', per_share: 5 }])
  })
})
