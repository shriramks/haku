'use client'

import { useState } from 'react'
import { ArrowDownIcon, SortIcon } from '@/components/icons'
import { SORT_OPTIONS, type SortKey, type SortState } from '@/lib/holdings-sort'

/**
 * The sort control in a Portfolio section header (progress log #249; the toolbar row it replaced was #121.a):
 * an icon that opens an anchored menu. Picking the selected option flips its direction (see `nextSort`),
 * picking another switches key. Shown by the caller only for a section with two or more rows.
 */
export default function SortControl({ sort, onSort }: { sort: SortState; onSort: (key: SortKey) => void }) {
  const [open, setOpen] = useState(false)
  const current = SORT_OPTIONS.find(o => o.key === sort.key)

  return (
    <span className="relative inline-flex">
      <button onClick={() => setOpen(o => !o)}
              aria-haspopup="menu" aria-expanded={open} aria-label={`Sort by ${current?.label}`}
              className="flex items-center justify-center"
              style={{ minWidth: 44, minHeight: 44, color: 'var(--accent)' }}>
        <SortIcon className="w-[18px] h-[18px]" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div role="menu" className="absolute z-20 overflow-hidden rounded-xl"
               style={{
                 left: 0, top: 44, width: 236,
                 background: 'var(--bg-secondary)', border: '1px solid var(--border)',
                 boxShadow: '0 10px 30px color-mix(in srgb, black 28%, transparent)',
               }}>
            <p className="text-subheadline font-semibold px-4 pt-2.5 pb-1" style={{ color: 'var(--text-2)' }}>Sort by</p>
            {SORT_OPTIONS.map(o => {
              const selected = o.key === sort.key
              return (
                <button key={o.key} role="menuitem"
                        onClick={() => { onSort(o.key); setOpen(false) }}
                        className="flex w-full items-center justify-between px-4 text-body text-left"
                        style={{
                          minHeight: 44,
                          color: selected ? 'var(--accent)' : 'var(--text-primary)',
                          fontWeight: selected ? 600 : 400,
                        }}>
                  {o.label}
                  {selected && <ArrowDownIcon className={`w-[15px] h-[15px] ${sort.dir === 'asc' ? 'rotate-180' : ''}`} />}
                </button>
              )
            })}
          </div>
        </>
      )}
    </span>
  )
}
