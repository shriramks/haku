'use client'

import { useState } from 'react'
import BottomSheet from '@/components/BottomSheet'
import SheetHeader from '@/components/SheetHeader'
import ClassLens from '@/components/ClassLens'
import RegionLens from '@/components/RegionLens'
import type { ClassBreakdown, MixTarget } from '@/lib/class-breakdown'
import type { RegionExposure } from '@/lib/exposure'

type Lens = 'class' | 'region'
const LENSES: { key: Lens; label: string }[] = [{ key: 'class', label: 'Asset class' }, { key: 'region', label: 'Region' }]

// Opened by tapping the Portfolio pie. One sheet, two lenses on the same money: Asset class (the pie's own cut,
// the default) and Region (India / US). The lens is not remembered — the sheet always opens on Asset class.
export default function MixSheet({ classes, region, onPick, onClose }: {
  classes: ClassBreakdown[]
  region: RegionExposure
  onPick: (t: MixTarget) => void
  onClose: () => void
}) {
  const [lens, setLens] = useState<Lens>('class')

  return (
    <BottomSheet onClose={onClose} className="flex flex-col" >
      <SheetHeader
        title="Portfolio mix"
        left={null}
        right={<button onClick={onClose} className="text-accent text-headline" style={{ minHeight: 44 }}>Done</button>}
      />
      <div className="px-5 pt-1 pb-8 overflow-y-auto" style={{ maxHeight: '75dvh' }}>
        <div className="flex rounded-xl p-0.5" style={{ background: 'var(--bg-tertiary)', marginBottom: 20 }}>
          {LENSES.map(l => (
            <button key={l.key} onClick={() => setLens(l.key)} aria-pressed={lens === l.key}
                    className="flex-1 text-body font-semibold rounded-xl"
                    style={{
                      minHeight: 36,
                      background: lens === l.key ? 'var(--bg-secondary)' : 'transparent',
                      color: lens === l.key ? 'var(--text-primary)' : 'var(--text-2)',
                    }}>
              {l.label}
            </button>
          ))}
        </div>
        {lens === 'class' ? <ClassLens classes={classes} onPick={onPick} /> : <RegionLens region={region} />}
      </div>
    </BottomSheet>
  )
}
