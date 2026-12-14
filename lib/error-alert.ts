// The one place a failure is shown (docs/design.md "Alert"). Any client code calls `showAlert`; the single
// `<ErrorAlert />` in the root layout draws it. One alert at a time: the latest replaces the one showing.

/** For a request that got no answer at all. */
export const OFFLINE = "The server couldn't be reached. Check the connection and try again."

export interface AlertSpec {
  /** What failed, e.g. "Couldn't Save". Never "Error". */
  title: string
  message: string
  /** The stock the action was about; goes into the shared text only. */
  symbol?: string
  /** A refusal that only informs ("No Buy Levels") has no Share. */
  informational?: boolean
}

export interface ShownAlert extends AlertSpec { at: Date }

let current: ShownAlert | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())

export function showAlert(spec: AlertSpec, at = new Date()): void {
  current = { ...spec, at }
  emit()
}

export function dismissAlert(): void {
  current = null
  emit()
}

export const getAlert = (): ShownAlert | null => current

export function subscribeAlert(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** What Share sends: the alert plus what it does not show. */
export function alertShareText(a: ShownAlert, path: string): string {
  return [a.title, a.message, '', `Time: ${a.at.toISOString()}`, `Screen: ${path}`, ...(a.symbol ? [`Symbol: ${a.symbol}`] : [])].join('\n')
}

/**
 * A write that did not go through: the reason, then what is unchanged. With no answer from the server nobody
 * knows whether it was applied, so `OFFLINE` stands alone and claims nothing.
 */
export function alertWriteFailure(title: string, reason: string, unchanged: string, symbol?: string): void {
  showAlert({ title, message: reason === OFFLINE || !unchanged ? asSentence(reason) : `${asSentence(reason)} ${unchanged}`, symbol })
}

/** An error's message as a sentence, so another can follow it. */
export function asSentence(e: unknown): string {
  const text = (e instanceof Error ? e.message : String(e)).trim()
  return /[.!?]$/.test(text) ? text : `${text}.`
}
