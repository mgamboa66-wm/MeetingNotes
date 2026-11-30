import type { ButtonHTMLAttributes } from 'react'

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'destructive' | 'quiet'

const variantStyles: Record<ButtonVariant, string> = {
  primary: 'border-brand bg-brand text-white hover:border-brand-strong hover:bg-brand-strong',
  secondary: 'border-brand bg-transparent text-ink hover:bg-surface-muted',
  danger: 'border-negative bg-white text-ink hover:bg-surface-muted',
  destructive: 'border-negative bg-surface-soft text-ink hover:bg-line',
  quiet: 'border-line bg-surface-muted text-ink hover:border-brand',
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
}

export function Button({ variant = 'secondary', className = '', ...props }: ButtonProps) {
  return (
    <button
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-[80px] border px-4 text-base font-semibold transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-muted disabled:text-muted disabled:opacity-100 ${variantStyles[variant]} ${className}`}
      {...props}
    />
  )
}
