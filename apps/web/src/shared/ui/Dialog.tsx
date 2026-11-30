import { useEffect, useRef, type PropsWithChildren } from 'react'

interface DialogProps extends PropsWithChildren {
  open: boolean
  labelledBy: string
  onClose: () => void
  size?: 'medium' | 'large'
}

export function Dialog({ open, labelledBy, onClose, size = 'medium', children }: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={labelledBy}
      className={`meeting-dialog ${size === 'large' ? 'meeting-dialog-large' : 'meeting-dialog-medium'}`}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClose={() => {
        if (open) onClose()
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose()
      }}
    >
      {children}
    </dialog>
  )
}
