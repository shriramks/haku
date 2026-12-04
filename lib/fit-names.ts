/**
 * As many whole names as fit in `max` width, in order, and how many are left out (shown as "+N").
 * The first name is always kept, even if it alone is too wide: the screen cuts that one with "…".
 */
export function fitNames(names: string[], max: number, measure: (text: string) => number): { text: string; more: number } {
  let shown = names.length
  while (shown > 1) {
    const more = names.length - shown
    if (measure(names.slice(0, shown).join(', ') + (more ? ` +${more}` : '')) <= max) break
    shown--
  }
  return { text: names.slice(0, shown).join(', '), more: names.length - shown }
}
