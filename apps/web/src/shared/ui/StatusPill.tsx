type StatusTone = 'neutral' | 'live' | 'warning' | 'success' | 'offline'

const toneStyles: Record<StatusTone, string> = {
  neutral: 'border-line bg-surface-muted text-ink',
  live: 'border-negative bg-surface-muted text-ink',
  warning: 'border-warning bg-surface-muted text-ink',
  success: 'border-positive bg-surface-muted text-ink',
  offline: 'border-negative bg-surface-muted text-ink',
}

interface StatusPillProps {
  children: string
  tone?: StatusTone
}

export function StatusPill({ children, tone = 'neutral' }: StatusPillProps) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-2 rounded border px-2 py-2 text-[11px] font-semibold ${toneStyles[tone]}`} role="status" aria-live="polite">
      <span
        className={`h-1.5 w-1.5 rounded-full border border-ink ${tone === 'live' || tone === 'offline' ? 'animate-pulse bg-negative' : tone === 'success' ? 'bg-positive' : tone === 'warning' ? 'bg-warning' : 'bg-muted'}`}
        aria-hidden="true"
      />
      {children}
    </span>
  )
}
