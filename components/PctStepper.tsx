'use client'
import { useState } from 'react'
import { round1 } from '@/lib/sleeves'
import { MAX_PCT } from '@/lib/plan-draft'

/**
 * An inline `− 25% +` control for a share: two 44px buttons (1 point a tap) around a number that can also be typed
 * (to the 0.1). It never goes below 0 or above what the column holds. Used wherever a % is set in a list (Plan Edit mode).
 */
export function PctStepper({ value, onChange, label, big }: {
  value: number
  onChange: (v: number) => void
  /** Names the control for assistive tech, e.g. "Equity share". */
  label: string
  /** title-1 for a sleeve, headline for a row. */
  big?: boolean
}) {
  const [typing, setTyping] = useState<string | null>(null)
  const set = (v: number) => onChange(Math.min(MAX_PCT, Math.max(0, round1(v))))
  const text = big ? 'text-title-1' : 'text-headline'
  const circle = { width: 44, height: 44, background: 'var(--bg-tertiary)', color: 'var(--text-primary)' }
  return (
    <div className="flex items-center" style={{ gap: 4 }}>
      <button type="button" onClick={() => set(value - 1)} aria-label={`Less ${label}`}
        className="flex items-center justify-center rounded-full text-2xl font-light" style={circle}>−</button>
      <div className="flex items-baseline justify-center" style={{ minWidth: 60 }}>
        <input
          type="text" inputMode="decimal" aria-label={label}
          value={typing ?? String(value)}
          onFocus={e => { setTyping(String(value)); e.currentTarget.select() }}
          onChange={e => {
            const t = e.target.value
            if (!/^\d{0,3}(\.\d{0,2})?$/.test(t)) return
            setTyping(t)
            const n = parseFloat(t)
            if (Number.isFinite(n)) set(n)
          }}
          onBlur={() => setTyping(null)}
          className={`${text} font-bold tabnum text-right outline-none bg-transparent`}
          style={{ width: `${Math.max(1, (typing ?? String(value)).length) + 0.4}ch`, color: 'var(--text-primary)' }}
        />
        <span className={`${text} font-bold`}>%</span>
      </div>
      <button type="button" onClick={() => set(value + 1)} aria-label={`More ${label}`}
        className="flex items-center justify-center rounded-full text-2xl font-light" style={circle}>+</button>
    </div>
  )
}
