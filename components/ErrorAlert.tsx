'use client'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import { alertShareText, dismissAlert, getAlert, subscribeAlert, type ShownAlert } from '@/lib/error-alert'
import { useVisibleViewport } from '@/lib/useVisibleViewport'

/** The app's one alert, mounted in the root layout so it sits above every sheet. */
export default function ErrorAlert() {
  const alert = useSyncExternalStore(subscribeAlert, getAlert, () => null)
  return alert ? <Alert key={`${alert.at.getTime()}-${alert.message}`} alert={alert} /> : null
}

function Alert({ alert }: { alert: ShownAlert }) {
  const path = usePathname()
  const { bottom, height } = useVisibleViewport()
  const ok = useRef<HTMLButtonElement>(null)
  const [copied, setCopied] = useState(false)

  // Focus leaves any field, which also puts the keyboard away. Only OK (or Escape) closes it, as an iOS alert does.
  useEffect(() => {
    ok.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') dismissAlert() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  async function share() {
    const text = alertShareText(alert, path)
    try {
      if (navigator.share) return await navigator.share({ text })
    } catch (e) {
      if ((e as Error).name === 'AbortError') return   // the share sheet was closed
    }
    await navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})
  }

  return (
    <>
      <div data-error-alert className="fixed inset-0 bg-black/40" style={{ zIndex: 300 }} />
      <div data-error-alert className="fixed left-0 right-0 flex items-center justify-center" style={{ zIndex: 300, bottom, height: height || '100dvh' }}>
        <div role="alertdialog" aria-modal="true" aria-labelledby="alert-title" aria-describedby="alert-message"
          className="flex flex-col rounded-2xl overflow-hidden text-center"
          style={{ width: 270, maxHeight: '80%', background: 'var(--bg-secondary)', color: 'var(--text-primary)' }}>
          <div className="px-4 pt-5 pb-4 min-h-0 overflow-y-auto">
            <p id="alert-title" className="text-title-2">{alert.title}</p>
            <p id="alert-message" className="text-body mt-1" style={{ overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
              {alert.message}
            </p>
          </div>
          <div className="flex flex-shrink-0" style={{ borderTop: '1px solid var(--divider)' }}>
            {!alert.informational && (
              <button onClick={share} className="flex-1 text-title-2 font-normal text-accent" style={{ minHeight: 44, borderRight: '1px solid var(--divider)' }}>
                {copied ? 'Copied' : 'Share'}
              </button>
            )}
            <button ref={ok} onClick={dismissAlert} className="flex-1 text-title-2 text-accent" style={{ minHeight: 44 }}>OK</button>
          </div>
        </div>
      </div>
    </>
  )
}
