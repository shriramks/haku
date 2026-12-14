import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// A failure is shown in the alert, never as text in the page (docs/design.md "Alert").
const sources = ['app', 'components'].flatMap(dir =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.tsx')).map(f => join(dir, f)))

const INLINE = [
  /role="alert"/,                        // `alertdialog` is the alert itself
  /(?<![$\w=]|=\s)\{(error|\w+Error)( &&|\})/,   // {error && …}, <p>{saveError}</p>
  /text-red-/,
]

describe('inline error text', () => {
  it('is on no screen', () => {
    expect(sources.length).toBeGreaterThan(20)
    const found = sources.flatMap(file => readFileSync(file, 'utf8').split('\n')
      .flatMap((line, i) => INLINE.some(p => p.test(line)) ? [`${file}:${i + 1}: ${line.trim()}`] : []))
    expect(found).toEqual([])
  })
})
