import type { ReactNode } from 'react'
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react'

type AlertTone = 'error' | 'warning' | 'success' | 'info'

interface AlertProps {
  tone?: AlertTone
  children: ReactNode
  className?: string
}

const toneClass: Record<AlertTone, string> = {
  error: 'inline-alert',
  warning: 'inline-alert inline-warning',
  success: 'inline-alert inline-success',
  info: 'inline-alert inline-info',
}

export function Alert({ tone = 'error', children, className = '' }: AlertProps) {
  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'warning'
        ? TriangleAlert
        : tone === 'info'
          ? Info
          : AlertCircle

  return (
    <div
      className={`${toneClass[tone]} ${className}`.trim()}
      role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'}
    >
      <Icon size={16} aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
