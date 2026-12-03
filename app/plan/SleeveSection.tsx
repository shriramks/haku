'use client'
import type { ReactNode } from 'react'
import { Num } from '@/components/Num'
import { ChevronRightIcon } from '@/components/icons'
import { trimPct } from '@/lib/formatter'
import { usePersistedState } from '@/lib/use-persisted-state'
import { SLEEVE_LABEL, type Sleeve } from '@/lib/sleeves'

/**
 * The Plan screen's one grid: name | share (centred) | invested | left (right). Every line of the screen (sleeve
 * header, row, unassigned line, column heads) uses it, so the figures line up all the way down. A share is always
 * its share of its parent: a sleeve of the pool, a row of its sleeve.
 */
export const PLAN_COLS = '1.25fr 0.7fr 1fr 1fr'

/**
 * A sleeve of the plan: one header that collapses its rows (the whole header is the target, caret rotating as a
 * disclosure triangle does). The split is edited in the Plan sheet, not here, so the share is plain text. Its
 * Invested and Left are summed over its rows (as Allocation's section headers). A sleeve with no rows has nothing to
 * open and is not a button.
 */
export function SleeveSection({ sleeve, pct, invested, left, hasRows, gapLine, children }: {
  sleeve: Sleeve
  /** The sleeve's % of the pool. */
  pct: number
  /** Cost of what the sleeve's rows bought this FY and still hold. */
  invested: number
  /** What the sleeve's rows have left: their planned amounts, less buys, plus sales. */
  left: number
  hasRows: boolean
  /** The sleeve's Unassigned / Over line. It stays when the rows are collapsed, so a gap is never out of sight. */
  gapLine?: ReactNode
  children: ReactNode
}) {
  // Remembered per device, like the Tax sections.
  const [state, setState] = usePersistedState<string>(`haku_plan_${sleeve}`, 'open', (v): v is string => v === 'open' || v === 'closed')
  const open = state === 'open'

  const cells = (
    <>
      <span className="text-title-1 font-bold truncate" style={{ color: 'var(--text-primary)' }}>{SLEEVE_LABEL[sleeve]}</span>
      <span className="text-center text-title-1 font-bold tabnum" style={{ color: 'var(--text-primary)' }}>{trimPct(pct)}%</span>
      <span className="text-right text-headline font-medium tabnum" style={{ color: 'var(--text-2)' }}><Num amount={invested} /></span>
      <span className="flex items-center justify-end gap-1">
        <span className="text-headline font-bold tabnum" style={{ color: left < 0 ? 'var(--c-negative)' : 'var(--text-primary)' }}><Num amount={left} signed={left < 0} /></span>
        {hasRows
          ? <ChevronRightIcon className={`w-4 h-4 flex-shrink-0 transition-transform duration-150 ${open ? 'rotate-90' : ''}`} style={{ color: 'var(--text-muted)' }} />
          : <span className="w-4 h-4 flex-shrink-0" />}
      </span>
    </>
  )
  const grid = { gridTemplateColumns: PLAN_COLS, alignItems: 'center', minHeight: 44 } as const

  return (
    <div>
      <div style={{ paddingTop: 6 }}>
        {hasRows ? (
          <button onClick={() => setState(open ? 'closed' : 'open')} aria-expanded={open}
                  aria-label={`${SLEEVE_LABEL[sleeve]}, ${open ? 'collapse' : 'expand'}`}
                  className="grid w-full px-4 text-left" style={grid}>{cells}</button>
        ) : (
          <div className="grid w-full px-4" style={grid}>{cells}</div>
        )}
      </div>
      {open && children}
      {gapLine}
    </div>
  )
}
