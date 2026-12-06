import { useEffect, useState } from 'react'
import {
  BarChart3,
  CheckCircle2,
  CircleHelp,
  Clock3,
  Info,
  Ticket,
  UserMinus,
  UsersRound,
} from 'lucide-react'
import { EmptyState } from '../../components/feedback/States'
import {
  Alert,
  Badge,
  KpiSkeletonGrid,
  PageHeader,
  ticketStatusLabel,
  ticketStatusTone,
} from '../../components/ui'
import { useAuth } from '../auth/AuthContext'
import { apiGet } from '../../lib/api'

type TicketStatus = 'new' | 'in_progress' | 'waiting_customer' | 'resolved' | 'closed'

interface ReportSummary {
  totalTickets: number
  totalCustomers: number
  byStatus: Record<string, number>
  byPriority: Record<string, number>
}

const statuses: TicketStatus[] = [
  'new',
  'in_progress',
  'waiting_customer',
  'resolved',
  'closed',
]

const barColorByStatus: Record<TicketStatus, string> = {
  new: 'bg-indigo-500',
  in_progress: 'bg-blue-500',
  waiting_customer: 'bg-amber-500',
  resolved: 'bg-emerald-500',
  closed: 'bg-slate-400',
}

export function ReportsPage() {
  const { profile } = useAuth()
  const [summary, setSummary] = useState<ReportSummary>({
    totalTickets: 0,
    totalCustomers: 0,
    byStatus: {},
    byPriority: {},
  })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function loadReports() {
      if (!profile) {
        setError('Hồ sơ người dùng chưa sẵn sàng.')
        setLoading(false)
        return
      }
      setLoading(true)
      setError(null)
      try {
        const data = await apiGet<ReportSummary>('/api/reports/summary')
        if (!cancelled) setSummary(data)
      } catch (cause) {
        if (!cancelled) {
          const code =
            typeof cause === 'object' && cause !== null && 'code' in cause
              ? String((cause as { code: unknown }).code)
              : ''
          setError(
            code.includes('permission-denied')
              ? 'Tài khoản của bạn không có quyền đọc tập dữ liệu báo cáo.'
              : cause instanceof Error
                ? cause.message
                : 'Không thể tải dữ liệu báo cáo.',
          )
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void loadReports()
    return () => {
      cancelled = true
    }
  }, [profile])

  const totalTickets = summary.totalTickets
  const customerCount = summary.totalCustomers
  const resolvedCount = (summary.byStatus.resolved ?? 0) + (summary.byStatus.closed ?? 0)
  const openCount = Math.max(0, totalTickets - resolvedCount)
  const completionRate = totalTickets ? Math.round((resolvedCount / totalTickets) * 100) : 0
  const urgentCount = summary.byPriority.urgent ?? 0

  return (
    <section className="space-y-6">
      <PageHeader
        eyebrow="Workspace Analytics"
        title="Báo cáo vận hành"
        description="Số liệu tổng hợp trực tiếp từ các bản ghi ticket và khách hàng trên PostgreSQL."
        actions={
          <Badge tone={loading ? 'info' : error ? 'danger' : 'success'} dot>
            {loading ? 'Đang tải' : error ? 'Lỗi truy cập' : 'Dữ liệu thực tế'}
          </Badge>
        }
      />

      {loading && <KpiSkeletonGrid count={5} />}
      {error && <Alert tone="error">{error}</Alert>}

      {!loading && !error && totalTickets === 0 && customerCount === 0 && (
        <div className="card py-12">
          <EmptyState
            icon={<CircleHelp size={21} />}
            title="Chưa có bản ghi báo cáo"
            description="Không có ticket hoặc hồ sơ khách hàng nào trong phạm vi truy cập hiện tại."
          />
        </div>
      )}

      {!loading && !error && (totalTickets > 0 || customerCount > 0) && (
        <>
          <div className="kpi-grid">
            <Metric
              label="Tổng số ticket"
              value={totalTickets}
              detail="Toàn thời gian"
              icon={<Ticket size={17} />}
            />
            <Metric
              label="Ticket đang mở"
              value={openCount}
              detail={`${urgentCount} ticket khẩn cấp`}
              icon={<Clock3 size={17} />}
            />
            <Metric
              label="Tỷ lệ hoàn tất"
              value={`${completionRate}%`}
              detail={`${resolvedCount} / ${totalTickets} ticket đã giải quyết`}
              icon={<CheckCircle2 size={17} />}
            />
            <Metric
              label="Khách hàng"
              value={customerCount}
              detail="Hồ sơ hiện có trên PostgreSQL"
              icon={<UsersRound size={17} />}
            />
            <Metric
              label="Churn Rate"
              value="—"
              detail="Chưa đủ dữ liệu vòng đời"
              muted
              icon={<UserMinus size={17} />}
            />
          </div>

          <div className="grid gap-5 lg:grid-cols-12">
            <section className="card p-5 lg:col-span-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="panel-title flex items-center gap-2">
                    <BarChart3 size={16} className="text-indigo-600" />
                    <span>Phân bổ ticket theo trạng thái</span>
                  </h2>
                  <p className="panel-subtitle">Số lượng thực tế theo từng giai đoạn xử lý.</p>
                </div>
                <Badge tone="neutral" className="tabular-nums">
                  {totalTickets}
                </Badge>
              </div>

              <div className="mt-5 space-y-4">
                {statuses.map((status) => {
                  const count = summary.byStatus[status] ?? 0
                  const pct = totalTickets > 0 ? Math.round((count / totalTickets) * 100) : 0
                  return (
                    <div key={status} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <Badge tone={ticketStatusTone(status)} dot>
                          {ticketStatusLabel(status)}
                        </Badge>
                        <div className="flex items-center gap-2 tabular-nums">
                          <span className="font-semibold text-slate-900">{count}</span>
                          <span className="w-10 text-right text-xs text-slate-400">{pct}%</span>
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full transition-all ${barColorByStatus[status]}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>

            <section className="card p-5 lg:col-span-7">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="panel-title">Customer Retention &amp; Churn Rate Analytics</h2>
                  <p className="panel-subtitle">
                    Thống kê tỷ lệ rời bỏ khách hàng trả phí — Tiêu chuẩn Strict Cohort &amp;
                    Compounded Churn.
                  </p>
                </div>
                <Badge tone="warning" dot>
                  Chờ dữ liệu vòng đời
                </Badge>
              </div>

              <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4 text-sm text-slate-700">
                <div className="flex items-start gap-3">
                  <Info size={18} className="mt-0.5 shrink-0 text-indigo-600" />
                  <div className="space-y-2.5">
                    <p className="font-semibold text-slate-900">
                      Chưa đủ dữ liệu lịch sử vòng đời khách hàng
                    </p>
                    <p className="text-xs leading-relaxed text-slate-600">
                      Hệ thống tuân thủ nguyên tắc không suy diễn tỷ lệ churn từ tần suất tạo ticket
                      hỗ trợ. Chỉ số Customer Churn Rate sẽ được kích hoạt tự động khi tích lũy đủ
                      dữ liệu trạng thái hợp đồng (activatedAt, churnedAt) theo kỳ phân tích tối
                      thiểu.
                    </p>
                    <ul className="space-y-1.5 border-t border-slate-200/80 pt-2.5 text-xs leading-5 text-slate-600">
                      <li>
                        • <strong className="text-slate-800">Quy chuẩn phương pháp:</strong>{' '}
                        Headline sử dụng <em>Strict Cohort Churn</em> (đo lường tỷ lệ rời bỏ từ nhóm
                        đầu kỳ, không vượt 100%). Hỗ trợ <em>Compounded Churn Rate</em> cho chu kỳ
                        quý/năm.
                      </li>
                      <li>
                        • <strong className="text-slate-800">Ghi chú baseline:</strong> Số liệu vòng
                        đời hiệu lực thống kê từ ngày rollout. Trial Drop-off được tách biệt hoàn
                        toàn khỏi Customer Churn.
                      </li>
                      <li>
                        • <strong className="text-slate-800">Phạm vi:</strong> Đo lường Logo Churn
                        (khách hàng rời bỏ), chưa bao gồm Revenue/MRR Churn và Contraction.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </>
      )}
    </section>
  )
}

function Metric({
  label,
  value,
  detail,
  icon,
  muted = false,
}: {
  label: string
  value: string | number
  detail?: string
  icon: React.ReactNode
  muted?: boolean
}) {
  return (
    <article className="card kpi-card">
      <div className="kpi-head">
        <span>{label}</span>
        <span className={`kpi-icon ${muted ? 'bg-slate-100 text-slate-500' : ''}`}>{icon}</span>
      </div>
      <div className={`kpi-value ${muted ? 'kpi-value-muted' : ''}`}>{value}</div>
      {detail && <div className="kpi-foot">{detail}</div>}
    </article>
  )
}
