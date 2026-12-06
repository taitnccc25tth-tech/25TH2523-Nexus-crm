export function SkeletonLine({ className = 'h-4 w-full' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />
}

export function KpiSkeletonGrid({ count = 4 }: { count?: number }) {
  return (
    <div className="kpi-grid" aria-busy="true" aria-label="Đang tải số liệu">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="card kpi-card">
          <div className="flex items-center justify-between">
            <div className="skeleton h-3.5 w-24" />
            <div className="skeleton h-8 w-8 rounded-lg" />
          </div>
          <div className="skeleton mt-4 h-7 w-16" />
          <div className="skeleton mt-2.5 h-3 w-32" />
        </div>
      ))}
    </div>
  )
}

export function TableSkeleton({ rows = 5, columns = 5 }: { rows?: number; columns?: number }) {
  return (
    <div className="crm-table-wrap" aria-busy="true" aria-label="Đang tải dữ liệu">
      <div className="divide-y divide-slate-100">
        {Array.from({ length: rows }).map((_, rowIndex) => (
          <div key={rowIndex} className="flex items-center gap-4 px-4 py-3.5">
            {Array.from({ length: columns }).map((_, colIndex) => (
              <div
                key={colIndex}
                className={`skeleton h-3.5 ${colIndex === 0 ? 'w-1/4' : 'flex-1'}`}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
