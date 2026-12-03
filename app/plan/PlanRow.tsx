'use client'
import { Num } from '@/components/Num'
import { RowShell, RowSymbol } from '@/components/StockListRow'
import { formatShare } from '@/lib/formatter'
import { rowLeft, type RowActivity } from '@/lib/compute'
import type { Remainder } from '@/lib/sleeves'
import type { StockAllocation } from '@/lib/types'
import { PLAN_COLS } from './SleeveSection'

/** One plan row, one line: its name, its share of the sleeve (blue — the thing you set), what is invested, what is left. The row taps to edit. */
export function PlanRow({ alloc, budget, activity, onEdit }: {
  alloc: StockAllocation
  /** The row's planned amount: its share of its sleeve. */
  budget: number
  /** The row's buys and sells this FY. */
  activity: RowActivity
  onEdit: () => void
}) {
  const left = rowLeft(budget, activity)
  // A row with nothing planned (its sleeve is at 0%) and no sale money has nothing to invest: say so rather than show a quiet 0.
  const noFunds = budget <= 0 && left <= 0
  return (
    <RowShell onClick={onEdit}>
      <div className="grid" style={{ gridTemplateColumns: PLAN_COLS, alignItems: 'center' }}>
        <div className="min-w-0 pr-1"><RowSymbol symbol={alloc.kind === 'mf' ? (alloc.name ?? alloc.symbol) : alloc.symbol} /></div>
        <span className="text-center text-headline font-semibold tabnum text-accent">{formatShare(alloc.allocation_pct)}%</span>
        <span className="text-right text-headline font-medium tabnum" style={{ color: 'var(--text-2)' }}><Num amount={activity.held} /></span>
        {/* No caret: the slot keeps Left on the same line as the section header's. */}
        <span className="flex items-center justify-end gap-1">
          <span className="text-headline font-medium tabnum" style={{ color: noFunds || left < 0 ? 'var(--c-negative)' : 'var(--text-primary)' }}>
            {noFunds ? 'No funds' : <Num amount={left} signed={left < 0} />}
          </span>
          <span className="w-4 h-4 flex-shrink-0" />
        </span>
      </div>
    </RowShell>
  )
}

/**
 * The line after a set of shares that do not add to 100: what is unassigned, or by how much they overshoot (in the Left
 * column). With `onTap` it is one button that closes the gap: an Unassigned line's name and share are then the accent
 * colour and its amount stays muted; an Over line stays red.
 */
export function RemainderRow({ line, onTap }: { line: Remainder; onTap?: () => void }) {
  const over = line.kind === 'over'
  const color = over ? 'var(--c-negative)' : 'var(--text-2)'
  const head = !over && onTap ? 'var(--accent)' : color
  const Row = onTap ? 'button' : 'div'
  // A gap under 0.005% is still money, so it never reads as 0%.
  const share = formatShare(Math.abs(line.pct))
  return (
    <Row onClick={onTap} className={`grid px-4 w-full text-left${onTap ? ' tap-row' : ''}`}
      style={{ gridTemplateColumns: PLAN_COLS, alignItems: 'center', minHeight: 44 }}>
      <span className="text-body" style={{ color: head }}>{over ? 'Over' : 'Unassigned'}</span>
      <span className="text-center text-body tabnum" style={{ color: head }}>{over ? '−' : ''}{share === '0' ? '<0.01' : share}%</span>
      <span />
      <span className="flex items-center justify-end gap-1">
        <span className="text-body tabnum" style={{ color }}><Num amount={line.amount} signed={over} /></span>
        <span className="w-4 h-4 flex-shrink-0" />
      </span>
    </Row>
  )
}
