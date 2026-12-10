'use client'
import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { useVisibleViewport } from '@/lib/useVisibleViewport'
import { revealField } from '@/lib/reveal-field'

/** Space kept above the sheet so it still reads as a sheet, not a full screen. */
const TOP_GAP = 24

/**
 * Every bottom sheet. It is exactly as tall as its content, capped at the area the user can see, so with the keyboard
 * up it sits right above it. The body is the only scroll area, and it keeps the focused field in view: on focus, and
 * again whenever the visible area changes (the keyboard opens after the focus). Nothing inside sets its own height or
 * scrolls a field into view.
 */
export default function BottomSheet({
  children, onClose, zIndex = 200, blur = true, header, pinned, pinnedWhileTyping,
}: {
  children: ReactNode
  onClose: () => void
  zIndex?: number
  blur?: boolean
  /** Fixed above the body. */
  header?: ReactNode
  /** Fixed under the header while the body scrolls (a toggle, a running total). */
  pinned?: ReactNode
  /** Replaces `pinned` while the keyboard is open, when height is short. */
  pinnedWhileTyping?: ReactNode
}) {
  const { bottom, height, keyboardUp } = useVisibleViewport()
  const body = useRef<HTMLDivElement>(null)

  const reveal = useCallback(() => {
    if (body.current) revealField(body.current, document.activeElement)
  }, [])

  useEffect(reveal, [reveal, height, keyboardUp])

  return (
    <>
      <div className={`fixed inset-0 bg-black/60${blur ? ' backdrop-blur-sm' : ''}`} style={{ zIndex }} onClick={onClose} />
      <div className="fixed left-0 right-0 flex flex-col rounded-t-3xl animate-slide-up"
           style={{
             zIndex, bottom, background: 'var(--bg-secondary)',
             maxHeight: height > 0 ? height - TOP_GAP : `calc(100dvh - ${TOP_GAP}px)`,
             paddingBottom: keyboardUp ? 8 : 'calc(env(safe-area-inset-bottom,0px) + 16px)',
           }}>
        <div className="flex justify-center pt-3 pb-1 flex-shrink-0">
          <div className="w-9 h-1 rounded-full" style={{ background: 'var(--border)' }} />
        </div>
        {header}
        {keyboardUp && pinnedWhileTyping !== undefined ? pinnedWhileTyping : pinned}
        {/* A frame later, so it runs after iOS's own scroll to the field. */}
        <div ref={body} data-sheet-body onFocus={() => requestAnimationFrame(reveal)}
             className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {children}
        </div>
      </div>
    </>
  )
}
