interface ToastProps {
  message: string | null
  kind?: 'success' | 'error'
}

export function Toast({ message, kind = 'error' }: ToastProps) {
  if (!message) return null
  const isError = kind === 'error'
  return (
    <div
      className={`fixed bottom-5 left-5 right-5 z-50 max-w-[420px] border bg-white px-4 py-4 text-sm text-ink sm:left-auto ${isError ? 'border-l-2 border-l-negative' : 'border-l-2 border-l-positive'}`}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
    >
      {message}
    </div>
  )
}
