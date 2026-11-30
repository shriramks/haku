'use client'
import type { ReactNode } from 'react'
import { useVisibleViewport } from '@/lib/useVisibleViewport'

/** Space kept above the sheet so it still reads as a sheet, not a full screen. */
const TOP_GAP = 24

/**
 * The bottom sheet for anything with a text field. It is exactly as tall as its content, capped at the area the user
 * can see, so with the keyboard up it sits right above it and never reaches past the top of the screen. The header
 * (Cancel / title / action) and an optional `pinned` block are fixed; the body scrolls inside the sheet. Nothing inside needs its own min/max height.
 */
export default function KeyboardSheet({ title, left, right, pinned, onClose, zIndex = 200, children }: {
  title: ReactNode
  left: ReactNode
  right: ReactNode
  /** Stays fixed under the header while the body scrolls (a toggle, a running total). */
  pinned?: ReactNode
  onClose: () => void
  zIndex?: number
  children: ReactNode
}) {
  const { bottom, height } = useVisibleViewport()
  const keyboardUp = bottom > 0
  return (
    <>
      <div className="fixed inset-0 bg-black/60" style={{ zIndex }} onClick={onClose} />
      <div className="fixed left-0 right-0 flex flex-col rounded-t-3xl animate-slide-up"
           style={{
             zIndex, bottom, background: 'var(--bg-secondary)',
             maxHeight: height > 0 ? height - TOP_GAP : `calc(100dvh - ${TOP_GAP}px)`,
             paddingBottom: keyboardUp ? 8 : 'calc(env(safe-area-inset-bottom,0px) + 16px)',
           }}>
        <div className="flex justify-center pt-3 pb-1 flex-shrink-0">
          <div className="w-9 h-1 rounded-full" style={{ background: 'var(--border)' }} />
        </div>
        <div className="flex items-center justify-between gap-2 px-5 pt-2 pb-2 flex-shrink-0">
          <div className="flex-shrink-0">{left}</div>
          <div className="min-w-0 font-semibold text-headline text-center truncate">{title}</div>
          <div className="flex-shrink-0">{right}</div>
        </div>
        {pinned}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </>
  )
}
