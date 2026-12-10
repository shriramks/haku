// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import React from 'react'
import { render, screen, cleanup, act } from '@testing-library/react'
import BottomSheet from '../../components/BottomSheet'
import { revealField } from '../reveal-field'

// jsdom has no layout, so each test states where the scroll area and the field sit.
const place = (el: Element, top: number, height: number) => {
  el.getBoundingClientRect = () => ({ top, bottom: top + height, height }) as DOMRect
}

function sheetBody(fieldTop: number, areaHeight = 300) {
  const body = document.createElement('div')
  body.setAttribute('data-sheet-body', '')
  const field = document.createElement('input')
  body.append(field)
  document.body.append(body)
  place(body, 100, areaHeight)
  place(field, fieldTop, 40)
  return { body, field }
}

afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.unstubAllGlobals() })

describe('revealField', () => {
  it('scrolls a field below the area into view, with room for the button', () => {
    const { body, field } = sheetBody(500)
    revealField(body, field)
    expect(body.scrollTop).toBe(212) // field bottom 540 + 72 - area bottom 400
  })

  it('leaves a visible field alone', () => {
    const { body, field } = sheetBody(200)
    revealField(body, field)
    expect(body.scrollTop).toBe(0)
  })

  it('never pushes the top of the field out of a very short area', () => {
    const { body, field } = sheetBody(500, 50)
    revealField(body, field)
    expect(body.scrollTop).toBe(392) // field top 500 - 8 - area top 100
  })

  it('scrolls back up to a field above the area', () => {
    const { body, field } = sheetBody(60)
    body.scrollTop = 100
    revealField(body, field)
    expect(body.scrollTop).toBe(52)
  })
})

describe('BottomSheet with the keyboard', () => {
  it('reveals the focused field again when the keyboard opens, and swaps the pinned block', async () => {
    const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 })
    vi.stubGlobal('visualViewport', viewport)
    vi.stubGlobal('innerHeight', 800)
    const frame = () => act(() => new Promise<void>(done => requestAnimationFrame(() => done())))

    render(
      <BottomSheet onClose={() => {}} pinned={<p>toggle</p>} pinnedWhileTyping={<p>total</p>}>
        <input aria-label="Quantity" />
      </BottomSheet>,
    )
    const field = screen.getByLabelText('Quantity')
    const body = field.closest('[data-sheet-body]') as HTMLElement
    place(body, 100, 600)
    place(field, 500, 40)
    act(() => field.focus())
    await frame()
    expect(body.scrollTop).toBe(0)
    expect(screen.getByText('toggle')).toBeTruthy()

    place(body, 100, 300) // the keyboard takes the bottom of the screen
    viewport.height = 460
    viewport.dispatchEvent(new Event('resize'))
    await frame()
    expect(body.scrollTop).toBe(212)
    expect(screen.getByText('total')).toBeTruthy()
    expect(screen.queryByText('toggle')).toBeNull()
  })
})
