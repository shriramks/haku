'use client'

import { Num } from '@/components/Num'
import type { ClassBreakdown, MixTarget } from '@/lib/class-breakdown'

const CLASS_COLOR = { equity: 'var(--c-equity)', debt: 'var(--c-debt)', gold: 'var(--c-gold)' } as const

const GRID = 'minmax(0,1fr) 78px 44px'

const pctText = (pct: number) => (pct === 0 ? '<1%' : `${pct}%`)

// The Asset class lens of the sheet behind the Portfolio pie (components/MixSheet.tsx). Each class is split
// into the screen's own sections; tapping a row hands its target to the screen, which opens that section.
// A class with a single row (Gold) is just its header, and the header is the tap target.
export default function ClassLens({ classes, onPick }: { classes: ClassBreakdown[]; onPick: (t: MixTarget) => void }) {
  return (
    <div>
      <div className="flex overflow-hidden rounded-full" style={{ height: 12, gap: 2, background: 'var(--bg-tertiary)' }}>
        {classes.map(c => <div key={c.key} style={{ width: `${c.pct}%`, background: CLASS_COLOR[c.key] }} />)}
      </div>

      {classes.map(c => {
        const single = c.rows.length === 1
        const header = (
          <>
            <span className="flex items-center gap-2 text-headline font-bold">
              <span className="rounded-full flex-shrink-0" style={{ width: 8, height: 8, background: CLASS_COLOR[c.key] }} />
              {c.label}
            </span>
            <span className="text-headline tabnum" style={{ color: 'var(--text-2)' }}><Num amount={c.value} align /></span>
            <span className="text-headline font-bold tabnum text-right">{c.pct}%</span>
          </>
        )
        return (
          <div key={c.key} style={{ paddingTop: 20 }}>
            {single ? (
              <button onClick={() => onPick(c.rows[0].target)} className="grid w-full items-center gap-x-2 tap-row text-left"
                      style={{ gridTemplateColumns: GRID, minHeight: 44 }}>
                {header}
              </button>
            ) : (
              <>
                <div className="grid items-center gap-x-2" style={{ gridTemplateColumns: GRID, minHeight: 44 }}>{header}</div>
                {c.rows.map(r => (
                  <button key={r.key} onClick={() => onPick(r.target)}
                          className="grid w-full items-center gap-x-2 tap-row text-left"
                          style={{ gridTemplateColumns: GRID, minHeight: 44, paddingLeft: 16 }}>
                    <span className="text-headline">{r.label}</span>
                    <span className="text-body tabnum" style={{ color: 'var(--text-2)' }}><Num amount={r.value} align /></span>
                    <span className="text-headline font-semibold tabnum text-right">{pctText(r.pct)}</span>
                  </button>
                ))}
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}
