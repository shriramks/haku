export default function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-4 py-3 text-subheadline" style={{ color: 'var(--text-2)' }}>{children}</p>
  )
}
