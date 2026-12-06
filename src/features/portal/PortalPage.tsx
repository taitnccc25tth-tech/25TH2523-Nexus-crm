import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Building2,
  Mail,
  MessageSquareText,
  Phone,
  Ticket,
  UserRound,
} from 'lucide-react'
import { Alert, PageHeader, TableSkeleton } from '../../components/ui'
import { apiGet } from '../../lib/api'
import { useAuth } from '../auth/AuthContext'

type CustomerRecord = { fullName?: string; email?: string; company?: string; phone?: string }

export function PortalPage() {
  const { profile } = useAuth()
  const [customer, setCustomer] = useState<CustomerRecord | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function loadCustomer() {
      if (!profile?.customerId) {
        setError('Tài khoản của bạn chưa được liên kết với hồ sơ khách hàng.')
        setLoading(false)
        return
      }
      try {
        const res = await apiGet<{ customer: CustomerRecord }>(
          `/api/customers/${encodeURIComponent(profile.customerId)}`,
        )
        if (!cancelled) {
          if (res.customer) setCustomer(res.customer)
          else setError('Không tìm thấy hồ sơ khách hàng liên kết với tài khoản này.')
        }
      } catch (cause) {
        if (!cancelled)
          setError(
            cause instanceof Error ? cause.message : 'Không thể tải hồ sơ khách hàng của bạn.',
          )
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void loadCustomer()
    return () => {
      cancelled = true
    }
  }, [profile?.customerId])

  return (
    <section className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        eyebrow="Customer Portal"
        title="Cổng khách hàng"
        description="Quản lý thông tin tài khoản, theo dõi yêu cầu hỗ trợ và trò chuyện trực tiếp với đội ngũ chăm sóc khách hàng."
        actions={
          <>
            <Link className="secondary-button" to="/portal/chat">
              <MessageSquareText size={15} />
              <span>Trò chuyện hỗ trợ</span>
            </Link>
            <Link className="primary-button" to="/portal/tickets">
              <Ticket size={15} />
              <span>Xem yêu cầu của tôi</span>
            </Link>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <Link
          to="/portal/chat"
          className="card group flex items-start gap-4 p-5 transition-all hover:border-indigo-300 hover:shadow-sm"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 transition-colors group-hover:bg-indigo-600 group-hover:text-white">
            <MessageSquareText size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 group-hover:text-indigo-600">
                Trò chuyện &amp; Gọi thoại hỗ trợ
              </h2>
              <ArrowRight
                size={15}
                className="shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-indigo-600"
              />
            </div>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              Trao đổi ngay với Trợ lý AI hoặc kết nối trực tiếp nhân viên hỗ trợ qua chat và thoại.
            </p>
          </div>
        </Link>

        <Link
          to="/portal/tickets"
          className="card group flex items-start gap-4 p-5 transition-all hover:border-indigo-300 hover:shadow-sm"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700 transition-colors group-hover:bg-indigo-600 group-hover:text-white">
            <Ticket size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 group-hover:text-indigo-600">
                Yêu cầu hỗ trợ của tôi
              </h2>
              <ArrowRight
                size={15}
                className="shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-indigo-600"
              />
            </div>
            <p className="mt-1 text-xs leading-5 text-slate-500">
              Gửi yêu cầu mới, kiểm tra tiến độ xử lý và gọi hỗ trợ trực tiếp trên từng ticket.
            </p>
          </div>
        </Link>
      </div>

      {loading && <TableSkeleton rows={3} columns={2} />}
      {error && <Alert tone="error">{error}</Alert>}

      {!loading && !error && customer && (
        <section className="card p-6">
          <h2 className="panel-title">Hồ sơ khách hàng của bạn</h2>
          <p className="panel-subtitle">Thông tin liên hệ được liên kết với tài khoản đăng nhập.</p>
          <dl className="mt-5 grid gap-4 sm:grid-cols-2">
            <ProfileField
              icon={<UserRound size={15} />}
              label="Họ và tên"
              value={customer.fullName ?? profile?.displayName ?? 'Chưa cập nhật'}
            />
            <ProfileField
              icon={<Mail size={15} />}
              label="Email"
              value={customer.email ?? profile?.email ?? 'Chưa cập nhật'}
            />
            <ProfileField
              icon={<Building2 size={15} />}
              label="Công ty"
              value={customer.company || 'Chưa cập nhật'}
            />
            <ProfileField
              icon={<Phone size={15} />}
              label="Số điện thoại"
              value={customer.phone || 'Chưa cập nhật'}
            />
          </dl>
        </section>
      )}

      <Alert tone="info">
        Cổng khách hàng chỉ truy vấn hồ sơ và yêu cầu hỗ trợ gắn trực tiếp với tài khoản đã xác thực
        của bạn.
      </Alert>
    </section>
  )
}

function ProfileField({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode
  label: string
  value: string
}) {
  return (
    <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-3.5">
      <dt className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
        <span className="text-slate-400">{icon}</span>
        <span>{label}</span>
      </dt>
      <dd className="mt-1.5 text-sm font-semibold text-slate-900 break-words">{value}</dd>
    </div>
  )
}
