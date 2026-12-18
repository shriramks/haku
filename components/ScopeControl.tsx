'use client'

import { useState } from 'react'
import { ChevronDownIcon } from '@/components/icons'
import { Num } from '@/components/Num'
import {
  SCOPE_LABEL, SCOPE_ORDER, type BarPart, type ScopeData, type ScopeKey,
} from '@/lib/portfolio-scope'

/**
 * The Portfolio's one filter (progress log #249): a bar showing what the current scope is made of, and under
 * it a menu to change the scope (left) with the bar's legend (right). Everything on the screen follows the scope.
 *
 * The scopes offered are the ones the portfolio has something in. India and US sit under Equity. When only one
 * class is held, All and that class are the same page, so the class scopes are not offered; with nothing
 * left to pick the control is not drawn at all (the caller still draws the bar).
 */

const TONE: Record<BarPart['tone'], string> = {
  equity: 'var(--c-equity)', debt: 'var(--c-debt)', gold: 'var(--c-gold)',
  india: 'var(--c-region-in)', us: 'var(--c-region-us)',
}
const SHADE_OPACITY = [1, 0.6, 0.35]

export function offeredScopes(scopes: Partial<Record<ScopeKey, ScopeData>>): ScopeKey[] {
  const present = SCOPE_ORDER.filter(k => scopes[k])
  const classes = present.filter(k => k === 'equity' || k === 'debt' || k === 'gold')
  const oneClass = classes.length <= 1
  return present.filter(k => (k === 'all' ? true : k === 'india' || k === 'us' ? true : !oneClass))
}

// The section rows end their XIRR column 24px short of the edge (the chevron column, 1rem, plus the 8px grid gap:
// SECTION_HEADER_COLS in app/portfolio/PortfolioClient.tsx). The legend ends on the same line, so it sits over the figures it describes.
const SECTION_FIGURE_INSET = 24

export default function ScopeControl({ scopes, scope, onScope }: {
  scopes: Partial<Record<ScopeKey, ScopeData>>
  scope: ScopeKey
  onScope: (k: ScopeKey) => void
}) {
  const [open, setOpen] = useState(false)
  const data = scopes[scope] ?? scopes.all!
  const offered = offeredScopes(scopes)
  const label = scope === 'india' || scope === 'us' ? `Equity · ${SCOPE_LABEL[scope]}` : SCOPE_LABEL[scope]
  const dim = (p: BarPart) => data.barHighlight !== null && p.key !== data.barHighlight

  return (
    <div className="px-4" style={{ paddingBottom: 4 }}>
      {data.bar.length > 0 && (
        <div className="flex overflow-hidden rounded-full" style={{ height: 6, gap: 2, background: 'var(--bg-tertiary)' }}>
          {data.bar.map(p => (
            <div key={p.key}
                 style={{ width: `${p.pct}%`, background: TONE[p.tone], opacity: dim(p) ? 0.25 : SHADE_OPACITY[p.shade] }} />
          ))}
        </div>
      )}

      <div className={`relative flex ${offered.length > 1 ? 'items-baseline' : 'items-center'} justify-between gap-3`} style={{ minHeight: 44 }}>
        {offered.length > 1 ? (
          <button onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open}
                  className="flex items-center gap-1 text-body whitespace-nowrap"
                  style={{ minHeight: 44, minWidth: 44, color: 'var(--accent)' }}>
            {label}
            <ChevronDownIcon className="w-[15px] h-[15px]" />
          </button>
        ) : <span />}

        {data.bar.length > 0 && (
          <div className="flex items-baseline gap-2.5 text-subheadline tabnum whitespace-nowrap" style={{ color: 'var(--text-2)', paddingRight: SECTION_FIGURE_INSET }}>
            {data.bar.map(p => (
              <span key={p.key} className="flex items-baseline">
                <span className="rounded-full inline-block mr-1 self-center"
                      style={{ width: 7, height: 7, background: TONE[p.tone], opacity: dim(p) ? 0.25 : SHADE_OPACITY[p.shade] }} />
                {p.label}
                <span className="ml-1 font-semibold" style={{ color: 'var(--text-primary)' }}>{p.pct}%</span>
              </span>
            ))}
          </div>
        )}

        {open && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
            <div role="menu" className="absolute z-20 overflow-hidden rounded-xl"
                 style={{
                   left: 0, top: 44, width: 260,
                   background: 'var(--bg-secondary)', border: '1px solid var(--border)',
                   boxShadow: '0 10px 30px color-mix(in srgb, black 28%, transparent)',
                 }}>
              <p className="text-subheadline font-semibold px-4 pt-2.5 pb-1" style={{ color: 'var(--text-2)' }}>Show</p>
              {offered.map(k => {
                const selected = k === scope
                const nested = k === 'india' || k === 'us'
                return (
                  <button key={k} role="menuitemradio" aria-checked={selected}
                          onClick={() => { onScope(k); setOpen(false) }}
                          className="flex w-full items-center justify-between gap-3 text-body text-left"
                          style={{
                            minHeight: 44, paddingLeft: nested ? 34 : 16, paddingRight: 16,
                            color: selected ? 'var(--accent)' : 'var(--text-primary)',
                            fontWeight: selected ? 600 : 400,
                          }}>
                    {SCOPE_LABEL[k]}
                    <span className="text-subheadline tabnum" style={{ color: 'var(--text-2)', fontWeight: 400 }}>
                      <Num amount={scopes[k]!.summary.totalCurrent} />
                    </span>
                  </button>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
