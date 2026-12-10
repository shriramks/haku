'use client'
import { useState, useEffect } from 'react'

export interface VisibleViewport {
  /** Gap between the bottom of what the user can see and the bottom of the layout viewport: the keyboard, plus any pan iOS applied. 0 when nothing covers the page. */
  bottom: number
  /** Height of the visible area (`visualViewport.height`); 0 until measured, so callers fall back to CSS. */
  height: number
  /** The on-screen keyboard is open. Not the same as `bottom > 0`: iOS can pan the whole way, leaving no gap below. */
  keyboardUp: boolean
}

/** Taller than any browser toolbar, shorter than any on-screen keyboard. */
const KEYBOARD_MIN = 120

/**
 * The part of the screen the user can actually see. A `position: fixed` sheet pinned at `bottom` with a max height of
 * `height` always sits fully above the on-screen keyboard — even when iOS pans the visual viewport to reveal a focused
 * field (`offsetTop` > 0), which a keyboard height alone does not account for.
 * Read-only — never mutates document.body styles.
 */
export function useVisibleViewport(): VisibleViewport {
  const [v, setV] = useState<VisibleViewport>({ bottom: 0, height: 0, keyboardUp: false })

  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return

    let raf = 0
    const update = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const bottom = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
        const height = Math.round(vv.height)
        const keyboardUp = window.innerHeight - vv.height > KEYBOARD_MIN
        setV(prev => (prev.bottom === bottom && prev.height === height && prev.keyboardUp === keyboardUp ? prev : { bottom, height, keyboardUp }))
      })
    }

    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update) // iOS sometimes pans vv instead of resizing
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      cancelAnimationFrame(raf)
    }
  }, [])

  return v
}
