/** Room kept above the focused field, so it does not touch the edge. */
const ABOVE = 8
/** Room kept below it when there is space: enough for the form's action button. */
const BELOW = 72

const NOT_TYPED = ['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file']

/**
 * Scrolls a sheet body just far enough that the focused text field is visible. Only the body moves, never the page
 * (`scrollIntoView` would pan the page too). Fields of a sheet nested inside this one are left to that sheet.
 */
export function revealField(body: HTMLElement, field: Element | null): void {
  if (!field || field.closest('[data-sheet-body]') !== body) return
  if (!field.matches('input, textarea') || NOT_TYPED.includes((field as HTMLInputElement).type)) return

  const area = body.getBoundingClientRect()
  const box = field.getBoundingClientRect()
  const top = area.top + (body.querySelector<HTMLElement>('[data-sheet-header]')?.offsetHeight ?? 0)

  const down = box.bottom + BELOW - area.bottom
  const spare = box.top - ABOVE - top
  if (spare < 0) body.scrollTop += spare
  else if (down > 0) body.scrollTop += Math.min(down, spare) // never push the field's own top out of view
}
