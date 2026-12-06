import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router-dom'

interface PageHeaderProps {
  eyebrow?: string
  title: string
  description?: string
  backTo?: string
  backLabel?: string
  actions?: ReactNode
  meta?: ReactNode
}

export function PageHeader({
  eyebrow,
  title,
  description,
  backTo,
  backLabel = 'Quay lại',
  actions,
  meta,
}: PageHeaderProps) {
  return (
    <header className="page-heading">
      <div className="min-w-0 flex-1">
        {backTo && (
          <Link
            to={backTo}
            className="mb-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 transition-colors hover:text-indigo-600"
          >
            <ArrowLeft size={14} />
            <span>{backLabel}</span>
          </Link>
        )}
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="page-title">{title}</h1>
          {meta}
        </div>
        {description && <p className="page-description">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </header>
  )
}
