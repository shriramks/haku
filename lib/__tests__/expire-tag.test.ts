import { describe, it, expect, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const { revalidateTag } = vi.hoisted(() => ({ revalidateTag: vi.fn() }))
vi.mock('next/cache', () => ({ revalidateTag }))

import { expireTag } from '../expire-tag'

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => {
  const path = join(dir, e.name)
  if (e.isDirectory()) return e.name === '__tests__' ? [] : sources(path)
  return /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [path] : []
})

describe('expireTag', () => {
  it('expires the tag at once, with no stale serve', () => {
    expireTag('transactions')
    expect(revalidateTag).toHaveBeenCalledWith('transactions', { expire: 0 })
  })

  it('is the only place that calls revalidateTag', () => {
    const callers = ['app', 'components', 'lib'].flatMap(sources).filter(f => /revalidateTag\(\s*['"\w]/.test(readFileSync(f, 'utf8')))
    expect(callers).toEqual([join('lib', 'expire-tag.ts')])
  })
})
