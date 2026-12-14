/**
 * Call before a change that removes the field being typed in (switching Type or Market, picking a search result).
 * iOS does not move focus on a button tap, and a field removed while it holds the keyboard can leave the home-screen
 * app no longer reporting the keyboard, so a sheet stays put under it the next time.
 */
export function dropKeyboard(): void {
  (document.activeElement as HTMLElement | null)?.blur?.()
}
