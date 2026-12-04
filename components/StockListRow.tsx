import Link from 'next/link'
import type { ReactNode } from 'react'

// The stock ticker text role, shared by every "stock overview" list row
// (Plan, Allocation, Bands). Centralized so a future type-scale pass only
// has to change one file — see docs/design.md §1 and agent.md's row history.
export function RowSymbol({ symbol, semibold, className }: { symbol: string; /** One step lighter than bold — a row that sits under a section header (Allocation, #180). */ semibold?: boolean; className?: string }) {
  return (
    <p
      className={`text-headline ${semibold ? 'font-semibold' : 'font-bold'} truncate${className ? ` ${className}` : ''}`}
      style={{ color: 'var(--text-primary)' }}
    >
      {symbol}
    </p>
  )
}

type RowShellBase = {
  dim?: boolean
  /** A finished Allocation row: faded and compact. */
  compact?: boolean
  accessory?: ReactNode
  children: ReactNode
}
type RowShellProps = RowShellBase & ({ href: string; onClick?: never } | { href?: never; onClick: () => void })

// Shared interactive shell for stock-overview list rows. Owns exactly the
// things that drift when the type scale changes — the tap wrapper,
// the shared .list-row padding, and dim/compact/accessory handling — and nothing
// about each screen's internal column layout, which stays legitimately
// different (Plan: flex stack; Allocation: 3-col grid; Bands: flex + bar).
export function RowShell({ href, onClick, dim, compact, accessory, children }: RowShellProps) {
  const inner = (
    <>
      <div className={`px-4 ${compact ? 'list-row-compact' : 'list-row'}`}>{children}</div>
      {accessory}
    </>
  )
  const className = 'block w-full text-left tap-row'
  const style = { opacity: compact ? 0.45 : dim ? 0.35 : 1 }

  return href != null
    ? <Link href={href} className={className} style={style}>{inner}</Link>
    : <button onClick={onClick} className={className} style={style}>{inner}</button>
}
