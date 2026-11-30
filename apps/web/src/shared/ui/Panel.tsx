import type { PropsWithChildren } from 'react'

interface PanelProps extends PropsWithChildren {
  className?: string
  padded?: boolean
}

export function Panel({ children, className = '', padded = true }: PanelProps) {
  return (
    <section className={`min-w-0 border border-line bg-white ${padded ? 'p-6' : ''} ${className}`}>
      {children}
    </section>
  )
}
