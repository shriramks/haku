'use client'
import { useEffect } from 'react'

/** A screen that could not be read. Retry reads it again; nothing is written. */
export default function ErrorScreen({ error, retry }: { error: Error; retry: () => void }) {
  useEffect(() => { console.error(error) }, [error])

  return (
    <div className="flex flex-col items-center justify-center gap-4 px-6 text-center" style={{ minHeight: '100dvh' }}>
      <p className="text-headline font-semibold">Could not load</p>
      <button onClick={() => retry()} className="px-6 rounded-xl text-headline font-semibold text-white bg-accent" style={{ minHeight: 50 }}>
        Retry
      </button>
    </div>
  )
}
