import type { ReactNode } from 'react'
import { AlertCircle, Inbox, Settings2 } from 'lucide-react'
import { Link } from 'react-router-dom'

export function LoadingState({ label = 'Đang kiểm tra phiên đăng nhập…' }: { label?: string }) {
  return (
    <main className="state-page">
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-indigo-600 shadow-xs">
          <span className="spinner" aria-hidden="true" />
        </div>
        <span className="text-sm font-medium text-slate-600">{label}</span>
      </div>
    </main>
  )
}

export function BackendSetupState() {
  return (
    <main className="state-page">
      <section className="state-card">
        <span className="empty-icon"><Settings2 size={20} /></span>
        <h2>Chưa kết nối máy chủ API</h2>
        <p>
          Khởi chạy backend PostgreSQL tại <code>server/</code> để xác thực và tải dữ liệu thực tế.
        </p>
        <Link className="primary-button mt-5 w-full" to="/login">Đến trang đăng nhập</Link>
      </section>
    </main>
  )
}

export function ErrorState({ title, message }: { title: string; message: string }) {
  return (
    <main className="state-page">
      <section className="state-card">
        <span className="empty-icon bg-rose-50 text-rose-600"><AlertCircle size={20} /></span>
        <h2>{title}</h2>
        <p>{message}</p>
        <button className="primary-button mt-5" onClick={() => window.location.reload()} type="button">
          Tải lại trang
        </button>
      </section>
    </main>
  )
}

export function EmptyState({
  title,
  description,
  icon,
  action,
}: {
  title: string
  description: string
  icon?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="empty-content mx-auto py-4">
      <span className="empty-icon">{icon ?? <Inbox size={20} />}</span>
      <div className="empty-title">{title}</div>
      <p className="empty-copy">{description}</p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  )
}
