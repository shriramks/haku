'use client'
import { useLayoutEffect, useRef, useState } from 'react'
import { Num } from '@/components/Num'
import { ChevronRightIcon } from '@/components/icons'
import { RowShell, RowSymbol } from '@/components/StockListRow'
import { ProgressBar } from '@/components/ProgressBar'
import { usePersistedState } from '@/lib/use-persisted-state'
import { SLEEVE_LABEL } from '@/lib/sleeves'
import { fitNames } from '@/lib/fit-names'
import { isDone, type AllocationLine, type AllocationSectionData } from '@/lib/allocation-sections'

/** Left | Invested columns, shared by the column heads, the section header and every row so the numbers line up. */
export const ALLOCATION_COLS = '1.4fr 1fr 1.2fr'

const isOpenState = (v: unknown): v is 'open' | 'closed' => v === 'open' || v === 'closed'

function Caret({ open }: { open: boolean }) {
  return <ChevronRightIcon className={`w-4 h-4 flex-shrink-0 transition-transform duration-150 ${open ? 'rotate-90' : ''}`} style={{ color: 'var(--text-muted)' }} />
}

/**
 * A sleeve's section: a header (the strip, one step down: its Left and Invested) that collapses its rows.
 * Open rows come first; finished ones fold into a Completed line under them. A sleeve with every row finished
 * is greyed, reads Completed beside what is invested (no %), and opens straight onto its rows.
 * The header's % are whole numbers, like the rows': at 19px bold a one-decimal % ("3.88 L 4.6%") fills the Left column
 * and touches the Invested one.
 * The header pins under the page header and the strip while its rows scroll (`--alloc-pin` is their height).
 */
export function AllocationSection({ section }: { section: AllocationSectionData }) {
  // Remembered per device, like the Plan sections.
  const [state, setState] = usePersistedState<'open' | 'closed'>(`haku_alloc_${section.sleeve}`, section.sleeve === 'equity' ? 'open' : 'closed', isOpenState)
  const [doneState, setDoneState] = usePersistedState<'open' | 'closed'>(`haku_alloc_${section.sleeve}_done`, 'closed', isOpenState)
  const open = state === 'open'
  const openLines = section.lines.filter(l => !isDone(l))
  const doneLines = section.lines.filter(isDone)
  const allDone = openLines.length === 0
  const showDone = allDone || doneState === 'open'
  return (
    <div>
      <button
        onClick={() => setState(open ? 'closed' : 'open')}
        aria-expanded={open}
        className="block w-full text-left sticky z-[5] backdrop-blur-xl"
        style={{ top: 'var(--alloc-pin, 0px)', background: 'var(--bg-nav)', paddingTop: 16, paddingBottom: 2, minHeight: 44 }}>
        {allDone ? (
          <div className="flex items-center gap-1 px-4">
            <span className="flex-1 min-w-0 text-title-1 font-bold truncate" style={{ color: 'var(--text-2)' }}>{SLEEVE_LABEL[section.sleeve]}</span>
            <p className="flex items-baseline gap-2 tabnum" style={{ color: 'var(--text-2)' }}>
              <span className="text-subheadline">Completed</span>
              <span className="text-headline font-semibold"><Num amount={section.invested} /></span>
            </p>
            <Caret open={open} />
          </div>
        ) : (
          <div className="grid px-4" style={{ gridTemplateColumns: ALLOCATION_COLS, alignItems: 'center' }}>
            <span className="text-title-1 font-bold truncate" style={{ color: 'var(--text-primary)' }}>{SLEEVE_LABEL[section.sleeve]}</span>
            <p className="text-center text-title-1 font-bold tabnum" style={{ color: 'var(--text-primary)' }}>
              <Num amount={section.remaining} />
              {section.budget > 0 && <span className="text-footnote ml-2 font-normal" style={{ color: 'var(--text-muted)' }}><Num pct={Math.round(section.pctLeft)} /></span>}
            </p>
            <div className="flex items-center justify-end gap-1">
              <p className="text-right text-title-1 font-bold tabnum" style={{ color: 'var(--text-primary)' }}>
                <Num amount={section.invested} />
                {section.budget > 0 && <span className="text-footnote ml-2 font-normal" style={{ color: 'var(--text-muted)' }}><Num pct={Math.round(section.pctInvested)} /></span>}
              </p>
              <Caret open={open} />
            </div>
          </div>
        )}
      </button>
      {open && (
        <>
          {openLines.map(line => <AllocationRowView key={line.key} line={line} />)}
          {!allDone && doneLines.length > 0 && (
            <button
              onClick={() => setDoneState(showDone ? 'closed' : 'open')}
              aria-expanded={showDone}
              className="flex w-full items-center gap-3 px-4 mt-1 text-left tap-row"
              style={{ minHeight: 44 }}>
              <span className="label-section flex-shrink-0">Completed</span>
              {showDone ? <span className="flex-1" /> : <DoneNames names={doneLines.map(l => l.name)} />}
              <Caret open={showDone} />
            </button>
          )}
          {showDone && doneLines.map(line => <AllocationRowView key={line.key} line={line} />)}
        </>
      )}
    </div>
  )
}

/** The folded rows' names on one line: whole names as far as they fit, then "+N". */
function DoneNames({ names }: { names: string[] }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [fit, setFit] = useState({ text: names.join(', '), more: 0 })
  const all = names.join('\n')

  useLayoutEffect(() => {
    const el = ref.current
    const ctx = document.createElement('canvas').getContext('2d')
    if (!el || !ctx) return
    const update = () => {
      const { fontWeight, fontSize, fontFamily } = getComputedStyle(el)
      ctx.font = `${fontWeight} ${fontSize} ${fontFamily}`
      setFit(fitNames(all.split('\n'), el.clientWidth, text => ctx.measureText(text).width))
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [all])

  return (
    <span ref={ref} className="flex flex-1 min-w-0 text-subheadline" style={{ color: 'var(--text-2)' }}>
      <span className="truncate">{fit.text}</span>
      {fit.more > 0 && <span className="flex-shrink-0 whitespace-pre"> +{fit.more}</span>}
    </span>
  )
}

/**
 * One row of a section: a step below its header (semibold name, 15px numbers, thin bar), no caret — the row taps.
 * A finished row is faded and compact: name and what is invested, nothing under Left, no bar.
 */
export function AllocationRowView({ line }: { line: AllocationLine }) {
  const done = isDone(line)
  // Invested % pairs with the currentCost amount (and the bar fill); Left % pairs with the remaining amount.
  // Different bases — they need not sum to 100.
  // A row with no plan has nothing to take a % of, so it shows none (sale money can sit in a 0% row).
  const investedPct = line.budget > 0 ? Math.min(100, Math.round((line.currentCost / line.budget) * 100)) : 0
  const leftPct = line.budget > 0 ? Math.max(0, Math.round((line.remaining / line.budget) * 100)) : 0
  return (
    <RowShell href={line.href} compact={done}>
      <div className="grid" style={{ gridTemplateColumns: ALLOCATION_COLS, alignItems: 'baseline' }}>
        <div className="min-w-0 pr-1">
          <RowSymbol symbol={line.name} semibold />
        </div>

        <div className="text-center">
          {!done && (
            <p className="text-headline tabnum" style={{ color: 'var(--text-2)' }}>
              <span className="font-medium"><Num amount={line.remaining} /></span>
              {line.budget > 0 && <span className="text-footnote ml-1.5" style={{ color: 'var(--text-muted)' }}><Num pct={leftPct} /></span>}
            </p>
          )}
        </div>

        {/* No caret: the slot keeps Invested aligned with the section header's. */}
        <div className="flex items-start justify-end gap-1">
          <p className="text-right text-headline tabnum" style={{ color: 'var(--text-primary)' }}>
            <span className="font-semibold"><Num amount={line.currentCost} /></span>
            {!done && line.budget > 0 && <span className="text-footnote ml-1.5" style={{ color: 'var(--text-muted)' }}><Num pct={investedPct} /></span>}
          </p>
          <span className="w-4 h-4 flex-shrink-0" />
        </div>
      </div>
      {!done && <ProgressBar percent={investedPct} height={6} className="mt-3" />}
    </RowShell>
  )
}
