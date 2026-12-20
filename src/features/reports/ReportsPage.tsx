import { useEffect, useState } from 'react'
import {
  BarChart3,
  CheckCircle2,
  CircleHelp,
  Clock3,
  Info,
  Ticket,
  TrendingDown,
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

interface MonthlyChurnBucket {
  periodKey: string
  startActiveCount: number
  newCustomersCount: number
  churnedCount: number
  reactivatedCount: number
  endActiveCount: number
  churnRatePercent: number
  hasSufficientData: boolean
  unconvertedTrialDropoffCount: number
  malformedRecordCount: number
  isCurrentPeriod?: boolean
}

interface ChurnAnalyticsResponse {
  timezone: string
  methodology: {
    headline: string
    multiPeriod: string
    scope: string
  }
  dataSource?: {
    isSimulatedSeedData: boolean
    simulatedRecordCount: number
    totalCustomerCount: number
    note: string
  }
  summary: {
    hasSufficientData: boolean
    latestPeriodKey: string | null
    latestIsCurrentPeriod: boolean
    latestMonthlyChurnRatePercent: number
    latestRetentionRatePercent: number
    compoundedChurnRatePercent: number
    compoundedHasSufficientData: boolean
    quarterlyCohortChurn: {
      quarterKey: string
      startActiveCount: number
      cohortChurnedCount: number
      cohortChurnRatePercent: number
      newCustomersInQuarterCount: number
      hasSufficientData: boolean
    }
    totalPaidActive: number
    totalPaidSuspended: number
    totalPaidChurned: number
    totalTrialLeads: number
    expiredTrialDropoffCount: number
    malformedRecordCount: number
  }
  monthly: MonthlyChurnBucket[]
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
  const [months, setMonths] = useState<3 | 6 | 12>(6)
  const [summary, setSummary] = useState<ReportSummary>({
    totalTickets: 0,
    totalCustomers: 0,
    byStatus: {},
    byPriority: {},
  })
  const [churn, setChurn] = useState<ChurnAnalyticsResponse | null>(null)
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
        const [summaryData, churnData] = await Promise.all([
          apiGet<ReportSummary>('/api/reports/summary'),
          apiGet<ChurnAnalyticsResponse>(`/api/reports/churn?months=${months}`),
        ])
        if (!cancelled) {
          setSummary(summaryData)
          setChurn(churnData)
        }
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
  }, [profile, months])

  const totalTickets = summary.totalTickets
  const customerCount = summary.totalCustomers
  const resolvedCount = (summary.byStatus.resolved ?? 0) + (summary.byStatus.closed ?? 0)
  const openCount = Math.max(0, totalTickets - resolvedCount)
  const completionRate = totalTickets ? Math.round((resolvedCount / totalTickets) * 100) : 0
  const urgentCount = summary.byPriority.urgent ?? 0

  const hasChurnData = Boolean(churn?.summary.hasSufficientData)
  const headlineChurnValue = hasChurnData
    ? `${churn!.summary.latestMonthlyChurnRatePercent.toFixed(2)}%`
    : '—'
  const headlineChurnDetail = hasChurnData
    ? `Giữ chân ${churn!.summary.latestRetentionRatePercent.toFixed(2)}% · Kỳ ${churn!.summary.latestPeriodKey ?? ''}`
    : 'Chưa đủ dữ liệu vòng đời'

  const monthlyBuckets = churn?.monthly ?? []
  const maxBarScale = Math.max(
    15,
    ...monthlyBuckets.map((b) => Math.ceil(b.churnRatePercent * 1.25)),
  )

  return (
    <section className="space-y-6">
      <PageHeader
        eyebrow="Workspace Analytics"
        title="Báo cáo vận hành & Churn"
        description="Số liệu tổng hợp trực tiếp từ các bản ghi ticket, khách hàng và lịch sử vòng đời."
        actions={
          <Badge tone={loading ? 'info' : error ? 'danger' : 'success'} dot>
            {loading ? 'Đang tải' : error ? 'Lỗi truy cập' : 'Trực tiếp từ CSDL'}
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
              detail="Hồ sơ hiện có trên hệ thống"
              icon={<UsersRound size={17} />}
            />
            <Metric
              label="Churn Rate"
              value={headlineChurnValue}
              detail={headlineChurnDetail}
              muted={!hasChurnData}
              icon={<UserMinus size={17} />}
              testId="reports-churn-kpi"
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

            <section className="card p-5 lg:col-span-7" data-testid="reports-churn-panel">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="panel-title flex items-center gap-2">
                    <TrendingDown size={16} className="text-indigo-600" />
                    <span>Customer Retention &amp; Churn Rate Analytics</span>
                  </h2>
                  <p className="panel-subtitle">
                    Thống kê tỷ lệ rời bỏ khách hàng trả phí — Strict Cohort &amp; Compounded Churn (UTC+7).
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                    {([3, 6, 12] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setMonths(m)}
                        className={`rounded-md px-2.5 py-1 font-medium transition ${
                          months === m
                            ? 'bg-white text-indigo-700 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                        data-testid={`churn-range-${m}`}
                      >
                        {m} tháng
                      </button>
                    ))}
                  </div>
                  <Badge tone={hasChurnData ? 'success' : 'warning'} dot>
                    {hasChurnData ? 'Strict Cohort Churn' : 'Chờ dữ liệu vòng đời'}
                  </Badge>
                </div>
              </div>

              {hasChurnData && churn ? (
                <div className="mt-4 space-y-5">
                  {churn.dataSource?.isSimulatedSeedData && (
                    <div
                      data-testid="churn-simulated-data-notice"
                      className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-900"
                    >
                      <Info size={14} className="mt-0.5 shrink-0 text-amber-600" />
                      <span>
                        <strong>Lưu ý nguồn dữ liệu:</strong> {churn.dataSource.note}{' '}
                        ({churn.dataSource.simulatedRecordCount}/{churn.dataSource.totalCustomerCount} bản ghi seed).
                      </span>
                    </div>
                  )}
                  {/* 4 summary highlights */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                      <div className="text-[11px] font-medium text-slate-500">
                        Churn kỳ {churn.summary.latestPeriodKey}
                      </div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-slate-900">
                        {churn.summary.latestMonthlyChurnRatePercent.toFixed(2)}%
                      </div>
                      <div className="text-[11px] text-emerald-700">
                        Giữ chân {churn.summary.latestRetentionRatePercent.toFixed(2)}%
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                      <div className="text-[11px] font-medium text-slate-500">
                        Compounded ({monthlyBuckets.filter((b) => b.hasSufficientData).length} kỳ)
                      </div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-indigo-700">
                        {churn.summary.compoundedChurnRatePercent.toFixed(2)}%
                      </div>
                      <div className="text-[11px] text-slate-500">1 − Π(1 − rᵢ)</div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                      <div className="text-[11px] font-medium text-slate-500">
                        Cohort 3 tháng gần nhất
                      </div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-slate-900">
                        {churn.summary.quarterlyCohortChurn.cohortChurnRatePercent.toFixed(2)}%
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {churn.summary.quarterlyCohortChurn.cohortChurnedCount}/
                        {churn.summary.quarterlyCohortChurn.startActiveCount} rời bỏ
                      </div>
                    </div>

                    <div className="rounded-xl border border-amber-200/80 bg-amber-50/60 p-3">
                      <div className="text-[11px] font-medium text-amber-800">
                        Trial Drop-off quá hạn
                      </div>
                      <div className="mt-1 text-lg font-bold tabular-nums text-amber-900">
                        {churn.summary.expiredTrialDropoffCount}
                      </div>
                      <div className="text-[11px] text-amber-700">
                        /{churn.summary.totalTrialLeads} lead trial (tách biệt)
                      </div>
                    </div>
                  </div>

                  {/* Monthly Churn Rate Bar Chart */}
                  <div
                    className="rounded-xl border border-slate-200 bg-white p-4"
                    data-testid="reports-churn-chart"
                  >
                    <div className="mb-3 flex items-center justify-between text-xs text-slate-500">
                      <span className="font-semibold text-slate-700">
                        Biểu đồ tỷ lệ rời bỏ theo tháng (%)
                      </span>
                      <span>
                        Paid đang hoạt động: {churn.summary.totalPaidActive} · Tạm ngưng:{' '}
                        {churn.summary.totalPaidSuspended} · Đã rời bỏ: {churn.summary.totalPaidChurned}
                      </span>
                    </div>

                    <div className="flex h-44 items-end gap-2 border-b border-slate-200 pt-6 pb-2">
                      {monthlyBuckets.map((bucket) => {
                        const heightPct = bucket.hasSufficientData
                          ? Math.max(4, Math.min(100, (bucket.churnRatePercent / maxBarScale) * 100))
                          : 2
                        const barTone = !bucket.hasSufficientData
                          ? 'bg-slate-200'
                          : bucket.isCurrentPeriod
                            ? 'bg-indigo-400'
                            : bucket.churnRatePercent > 0
                              ? 'bg-rose-500'
                              : 'bg-emerald-500'

                        return (
                          <div
                            key={bucket.periodKey}
                            className="flex flex-1 flex-col items-center justify-end h-full min-w-0"
                            title={`${bucket.periodKey}: ${bucket.churnRatePercent.toFixed(2)}% (${bucket.churnedCount}/${bucket.startActiveCount})`}
                          >
                            <span className="mb-1 text-[11px] font-semibold tabular-nums text-slate-700">
                              {bucket.hasSufficientData
                                ? `${bucket.churnRatePercent.toFixed(1)}%`
                                : '—'}
                            </span>
                            <div className="flex w-full flex-1 items-end justify-center px-1">
                              <div
                                className={`w-full max-w-[38px] rounded-t-md transition-all ${barTone}`}
                                style={{ height: `${heightPct}%` }}
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    <div className="mt-2 flex gap-2 text-center text-[11px] text-slate-500">
                      {monthlyBuckets.map((bucket) => (
                        <div key={bucket.periodKey} className="flex-1 truncate tabular-nums">
                          <div className="font-medium text-slate-700">{bucket.periodKey}</div>
                          <div className="text-[10px] text-slate-400">
                            {bucket.isCurrentPeriod
                              ? 'MTD'
                              : `${bucket.churnedCount}/${bucket.startActiveCount}`}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Cohort table */}
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table
                      className="w-full text-left text-xs"
                      data-testid="reports-churn-table"
                    >
                      <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Kỳ</th>
                          <th className="px-3 py-2 text-right">Đầu kỳ</th>
                          <th className="px-3 py-2 text-right">Mới</th>
                          <th className="px-3 py-2 text-right">Rời bỏ</th>
                          <th className="px-3 py-2 text-right">Tái kích hoạt</th>
                          <th className="px-3 py-2 text-right">Cuối kỳ</th>
                          <th className="px-3 py-2 text-right">Churn %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {monthlyBuckets.map((bucket) => (
                          <tr key={bucket.periodKey} className="hover:bg-slate-50/80">
                            <td className="px-3 py-2 font-medium text-slate-800">
                              {bucket.periodKey}
                              {bucket.isCurrentPeriod && (
                                <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                  MTD
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right text-slate-700">
                              {bucket.startActiveCount}
                            </td>
                            <td className="px-3 py-2 text-right text-emerald-700">
                              +{bucket.newCustomersCount}
                            </td>
                            <td className="px-3 py-2 text-right text-rose-700">
                              {bucket.churnedCount}
                            </td>
                            <td className="px-3 py-2 text-right text-indigo-700">
                              {bucket.reactivatedCount}
                            </td>
                            <td className="px-3 py-2 text-right font-medium text-slate-900">
                              {bucket.endActiveCount}
                            </td>
                            <td className="px-3 py-2 text-right font-semibold text-slate-900">
                              {bucket.hasSufficientData
                                ? `${bucket.churnRatePercent.toFixed(2)}%`
                                : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <p className="text-[11px] leading-relaxed text-slate-500">
                    Phương pháp: Logo Churn tính trực tiếp từ khoảng hoạt động trên bảng{' '}
                    <code>customers</code> &amp; <code>customer_events</code> (theo múi giờ{' '}
                    {churn.timezone}). Khách hàng mới kích hoạt trong kỳ không làm loãng mẫu số đầu
                    kỳ <em>C_start</em>; tài khoản <code>trial</code> / <code>lead</code> được thống
                    kê tách biệt ở chỉ số Trial Drop-off.
                    {churn.summary.malformedRecordCount > 0 &&
                      ` (Phát hiện ${churn.summary.malformedRecordCount} bản ghi thiếu mốc vòng đời hợp lệ đã được loại khỏi mẫu số.)`}
                  </p>
                </div>
              ) : (
                <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4 text-sm text-slate-700">
                  <div className="flex items-start gap-3">
                    <Info size={18} className="mt-0.5 shrink-0 text-indigo-600" />
                    <div className="space-y-2.5">
                      <p className="font-semibold text-slate-900">
                        Chưa đủ dữ liệu lịch sử vòng đời khách hàng
                      </p>
                      <p className="text-xs leading-relaxed text-slate-600">
                        Hệ thống tuân thủ nguyên tắc không suy diễn tỷ lệ churn từ tần suất tạo
                        ticket hỗ trợ. Chỉ số Customer Churn Rate sẽ tự động hiển thị khi có khách
                        hàng trả phí hoạt động đầu kỳ trên bảng <code>customers</code> và{' '}
                        <code>customer_events</code>.
                      </p>
                    </div>
                  </div>
                </div>
              )}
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
  testId,
}: {
  label: string
  value: string | number
  detail?: string
  icon: React.ReactNode
  muted?: boolean
  testId?: string
}) {
  return (
    <article className="card kpi-card" data-testid={testId}>
      <div className="kpi-head">
        <span>{label}</span>
        <span className={`kpi-icon ${muted ? 'bg-slate-100 text-slate-500' : ''}`}>{icon}</span>
      </div>
      <div className={`kpi-value ${muted ? 'kpi-value-muted' : ''}`}>{value}</div>
      {detail && <div className="kpi-foot">{detail}</div>}
    </article>
  )
}
