'use client'
import type { ReactNode } from 'react'
import BottomSheet from '@/components/BottomSheet'

/** A `BottomSheet` with a Cancel / title / action header, for forms. */
export default function KeyboardSheet({ title, left, right, pinned, pinnedWhileTyping, onClose, zIndex, children }: {
  title: ReactNode
  left: ReactNode
  right: ReactNode
  pinned?: ReactNode
  pinnedWhileTyping?: ReactNode
  onClose: () => void
  zIndex?: number
  children: ReactNode
}) {
  return (
    <BottomSheet onClose={onClose} zIndex={zIndex} blur={false} pinned={pinned} pinnedWhileTyping={pinnedWhileTyping}
      header={
        <div className="flex items-center justify-between gap-2 px-5 pt-2 pb-2 flex-shrink-0">
          <div className="flex-shrink-0">{left}</div>
          <div className="min-w-0 font-semibold text-headline text-center truncate">{title}</div>
          <div className="flex-shrink-0">{right}</div>
        </div>
      }>
      {children}
    </BottomSheet>
  )
}
