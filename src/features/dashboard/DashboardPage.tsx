import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  Bot,
  Headset,
  Inbox,
  MessagesSquare,
  Ticket,
  UserMinus,
  UsersRound,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { EmptyState } from '../../components/feedback/States'
import { Alert, Badge, KpiSkeletonGrid, PageHeader } from '../../components/ui'
import { apiGet } from '../../lib/api'

interface DashboardCounts {
  customers: number
  openTickets: number
  conversations: number
}

const metrics = [
  {
    key: 'customers',
    label: 'Tổng khách hàng',
    foot: 'Hồ sơ trong phạm vi được cấp quyền',
    to: '/customers',
    icon: UsersRound,
  },
  {
    key: 'openTickets',
    label: 'Ticket đang mở',
    foot: 'Mới, đang xử lý hoặc chờ khách hàng',
    to: '/tickets',
    icon: Headset,
  },
  {
    key: 'conversations',
    label: 'Hội thoại',
    foot: 'Đang theo dõi trên PostgreSQL',
    to: '/inbox',
    icon: MessagesSquare,
  },
] as const

export function DashboardPage() {
  const { profile } = useAuth()
  const [counts, setCounts] = useState<DashboardCounts | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function loadCounts() {
      if (!profile) {
        setError('Chưa có hồ sơ người dùng.')
        setLoading(false)
        return
      }

      setLoading(true)
      setError(null)
      try {
        const data = await apiGet<DashboardCounts>('/api/dashboard/summary')
        if (!cancelled) setCounts(data)
      } catch (cause) {
        if (cancelled) return
        const code =
          typeof cause === 'object' && cause !== null && 'code' in cause
            ? String((cause as { code: unknown }).code)
            : ''
        setError(
          code === 'permission-denied'
            ? 'Tài khoản không có quyền đọc một hoặc nhiều chỉ số dashboard.'
            : cause instanceof Error
              ? cause.message
              : 'Không thể tải chỉ số từ máy chủ PostgreSQL.',
        )
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void loadCounts()
    return () => {
      cancelled = true
    }
  }, [profile])

  const quickActions = [
    {
      title: 'Hộp thư hỗ trợ',
      description: 'Theo dõi hội thoại thời gian thực và phản hồi khách hàng.',
      to: '/inbox',
      icon: Inbox,
    },
    {
      title: 'Hàng đợi Ticket',
      description: 'Kiểm tra yêu cầu đang mở, SLA phản hồi và phân công xử lý.',
      to: '/tickets',
      icon: Ticket,
    },
    {
      title: 'Danh bạ khách hàng',
      description: 'Tra cứu hồ sơ, phân khúc và lịch sử thay đổi gần nhất.',
      to: '/customers',
      icon: UsersRound,
    },
    {
      title: 'Trợ lý AI & Tri thức',
      description: 'Tra cứu câu trả lời có dẫn nguồn từ Kho kiến thức.',
      to: '/chatbot',
      icon: Bot,
    },
  ]

  return (
    <section className="space-y-6">
      <PageHeader
        eyebrow="Customer Operations"
        title="Tổng quan"
        description={`Xin chào ${profile?.displayName ?? ''}. Các chỉ số được tải trực tiếp từ PostgreSQL theo quyền tài khoản.`}
        actions={
          <Badge
            tone={loading ? 'info' : error ? 'danger' : 'success'}
            dot
          >
            {loading ? 'Đang đồng bộ' : error ? 'Lỗi tải dữ liệu' : 'Dữ liệu trực tiếp'}
          </Badge>
        }
      />

      {error && <Alert tone="error">{error}</Alert>}

      {loading ? (
        <KpiSkeletonGrid count={5} />
      ) : (
        <section className="kpi-grid" aria-label="Chỉ số tổng quan">
          {metrics.map(({ key, label, foot, to, icon: Icon }) => (
            <Link
              className="card kpi-card group block focus-visible:outline-indigo-600"
              key={key}
              to={to}
            >
              <div className="kpi-head">
                <span>{label}</span>
                <span className="kpi-icon transition-colors group-hover:bg-indigo-600 group-hover:text-white">
                  <Icon size={17} />
                </span>
              </div>
              <div className="kpi-value" aria-live="polite">
                {counts?.[key] ?? '—'}
              </div>
              <div className="kpi-foot flex items-center justify-between gap-2">
                <span>{foot}</span>
                <ArrowUpRight
                  size={14}
                  className="shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-indigo-600"
                />
              </div>
            </Link>
          ))}

          <article className="card kpi-card">
            <div className="kpi-head">
              <span>CSAT trung bình</span>
              <span className="kpi-icon bg-slate-100 text-slate-500">
                <Activity size={17} />
              </span>
            </div>
            <div className="kpi-value kpi-value-muted">—</div>
            <div className="kpi-foot">Chưa có dữ liệu đánh giá CSAT</div>
          </article>

          <article className="card kpi-card">
            <div className="kpi-head">
              <span>Customer Churn Rate</span>
              <span className="kpi-icon bg-slate-100 text-slate-500">
                <UserMinus size={17} />
              </span>
            </div>
            <div className="kpi-value kpi-value-muted">—</div>
            <div className="kpi-foot">Chưa đủ dữ liệu vòng đời hợp đồng</div>
          </article>
        </section>
      )}

      <section aria-label="Lối tắt vận hành" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {quickActions.map(({ title, description, to, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className="card group flex items-start gap-3.5 p-4 transition-all hover:border-slate-300 hover:shadow-sm"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 transition-colors group-hover:bg-indigo-50 group-hover:text-indigo-600">
              <Icon size={17} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 group-hover:text-indigo-600">
                  {title}
                </span>
                <ArrowUpRight size={14} className="shrink-0 text-slate-400 group-hover:text-indigo-600" />
              </div>
              <p className="mt-1 text-xs leading-5 text-slate-500">{description}</p>
            </div>
          </Link>
        ))}
      </section>

      <div className="dashboard-grid">
        <section className="card panel">
          <div className="panel-heading">
            <div>
              <h2 className="panel-title">Hoạt động hỗ trợ</h2>
              <p className="panel-subtitle">Ticket và hội thoại trên PostgreSQL</p>
            </div>
            <Badge tone={loading ? 'info' : error ? 'danger' : 'success'} dot>
              {loading ? 'Đang tải' : error ? 'Lỗi tải dữ liệu' : 'Đã đồng bộ'}
            </Badge>
          </div>
          <div className="empty-chart">
            <EmptyState
              icon={<Activity size={20} />}
              title="Biểu đồ xu hướng chưa khả dụng"
              description="Chưa có dịch vụ tổng hợp xu hướng theo thời gian; dashboard không tạo số liệu minh họa."
              action={
                profile?.role === 'admin' || profile?.role === 'manager' ? (
                  <Link className="secondary-button" to="/reports">
                    Xem báo cáo hiện có
                  </Link>
                ) : (
                  <Link className="secondary-button" to="/knowledge-base">
                    <BookOpen size={15} /> Mở Kho kiến thức
                  </Link>
                )
              }
            />
          </div>
        </section>

        <section className="card panel">
          <div className="panel-heading">
            <div>
              <h2 className="panel-title">Hoạt động gần đây</h2>
              <p className="panel-subtitle">Nhật ký nghiệp vụ</p>
            </div>
          </div>
          <div className="activity-empty">
            <span className="empty-icon m-0 h-10 w-10 shrink-0">
              <Activity size={18} />
            </span>
            <p>
              {loading
                ? 'Đang tải dữ liệu…'
                : error
                  ? 'Không tải được hoạt động do lỗi truy cập dữ liệu.'
                  : 'Chưa có truy vấn nhật ký hoạt động tổng hợp cho dashboard. Bạn có thể xem lịch sử chi tiết trong từng hồ sơ khách hàng hoặc ticket.'}
            </p>
          </div>
        </section>
      </div>
    </section>
  )
}
