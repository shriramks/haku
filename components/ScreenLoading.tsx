'use client'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { LoadingSpinner } from '@/components/LoadingSpinner'

/** Where Back goes: a route, or the screen before this one. */
interface Back { label: string; href?: string }

const Chevron = () => (
  <svg width="9" height="14" viewBox="0 0 9 14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
    <path d="M7 1L1 7l6 6" />
  </svg>
)

/**
 * What a screen shows while it is read: its real title and Back, and one spinner. It draws nothing of the content, so
 * it cannot fall out of step with the screen. `title` omitted = the symbol in the URL.
 */
export default function ScreenLoading({ title, back, centred = false }: {
  title?: string
  back?: Back
  /** A drill-down header: Back on the left, a small title in the middle. Otherwise the large title on the left. */
  centred?: boolean
}) {
  const router = useRouter()
  const { symbol } = useParams<{ symbol?: string }>()
  const text = title ?? (symbol ? decodeURIComponent(symbol) : '')

  const backControl = back && (back.href ? (
    <Link href={back.href} aria-label={`Back to ${back.label}`} className="tap-area flex items-center gap-1 text-body text-accent"
          style={centred ? { minWidth: 60, minHeight: 44 } : { width: 32, height: 32, marginLeft: -6, justifyContent: 'center' }}>
      <Chevron />{centred && back.label}
    </Link>
  ) : (
    <button onClick={() => router.back()} className="flex items-center gap-1 text-body text-accent" style={{ minWidth: 60, minHeight: 44 }}>
      <Chevron />{back.label}
    </button>
  ))

  return (
    <div style={{ minHeight: '100dvh' }}>
      <div className="sticky top-0 z-10 backdrop-blur-xl px-4 pb-3"
           style={{ background: 'var(--bg-nav)', paddingTop: 'max(env(safe-area-inset-top,0px), 16px)' }}>
        {centred ? (
          <div className="flex items-center justify-between">
            {backControl}
            <span className="text-headline font-semibold">{text}</span>
            <div style={{ minWidth: 60 }} />
          </div>
        ) : (
          <div className="flex items-center gap-1 pt-1" style={{ minHeight: 48 }}>
            {backControl}
            <h1 className="text-display font-bold">{text}</h1>
          </div>
        )}
      </div>
      <div className="flex justify-center py-16" role="status" aria-label="Loading">
        <LoadingSpinner />
      </div>
    </div>
  )
}
