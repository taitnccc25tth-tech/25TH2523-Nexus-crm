import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ChevronRight, Plus, Ticket as TicketIcon, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { EmptyState } from '../../components/feedback/States'
import {
  Alert,
  Badge,
  PageHeader,
  TableSkeleton,
  ticketPriorityLabel,
  ticketPriorityTone,
  ticketStatusLabel,
  ticketStatusTone,
} from '../../components/ui'
import { apiGet, apiPost } from '../../lib/api'
import { parseApiDate, type TimestampInput } from '../../lib/timestamps'
import { useAuth } from '../auth/AuthContext'

type TicketStatus = 'new' | 'in_progress' | 'waiting_customer' | 'resolved' | 'closed'
type TicketPriority = 'low' | 'normal' | 'high' | 'urgent'
type TicketCategory = 'general' | 'billing' | 'technical' | 'account' | 'other'

interface Ticket {
  id?: string
  ticketNumber: string
  customerId: string
  subject: string
  category: TicketCategory
  priority: TicketPriority
  status: TicketStatus
  assignedAgentId: string | null
  createdAt?: TimestampInput
}

const statuses: Array<TicketStatus | 'all'> = [
  'all',
  'new',
  'in_progress',
  'waiting_customer',
  'resolved',
  'closed',
]
const priorities: TicketPriority[] = ['low', 'normal', 'high', 'urgent']
const categories: TicketCategory[] = ['general', 'billing', 'technical', 'account', 'other']
const categoryLabels: Record<TicketCategory, string> = {
  general: 'Chung',
  billing: 'Thanh toán',
  technical: 'Kỹ thuật',
  account: 'Tài khoản',
  other: 'Khác',
}
const pageSize = 20

function messageForError(error: unknown) {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : ''
  if (code.includes('permission-denied'))
    return 'Bạn không có quyền đọc hoặc tạo ticket trong phạm vi này.'
  if (code.includes('failed-precondition'))
    return 'Tài khoản hoặc dữ liệu chưa đáp ứng điều kiện để thực hiện thao tác.'
  return error instanceof Error ? error.message : 'Không thể tải ticket. Vui lòng thử lại.'
}

export function TicketsPage() {
  const { profile } = useAuth()
  const [tickets, setTickets] = useState<Array<{ id: string; data: Ticket }>>([])
  const cursor = useRef<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [status, setStatus] = useState<TicketStatus | 'all'>('all')
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [createdTicket, setCreatedTicket] = useState<string | null>(null)
  const [customerId, setCustomerId] = useState(profile?.customerId ?? '')
  const [subject, setSubject] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState<TicketCategory>('general')
  const [priority, setPriority] = useState<TicketPriority>('normal')

  const loadTickets = useCallback(
    async (append = false) => {
      if (!profile) {
        setError('Hồ sơ đăng nhập chưa sẵn sàng.')
        setLoading(false)
        return
      }
      if (append) setLoadingMore(true)
      else setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        params.set('pageSize', String(profile.role === 'customer' ? pageSize : 50))
        if (status !== 'all') params.set('status', status)
        if (append && cursor.current) params.set('beforeCreatedAt', cursor.current)

        const result = await apiGet<{
          tickets: Array<{ id: string } & Ticket>
          hasMore: boolean
          nextBeforeCreatedAt: string | null
        }>(`/api/tickets?${params.toString()}`)

        const mapped = result.tickets.map((item) => ({ id: item.id, data: item }))
        setTickets((current) => (append ? [...current, ...mapped] : mapped))
        setHasMore(Boolean(result.hasMore))
        cursor.current = result.nextBeforeCreatedAt
      } catch (cause) {
        setError(messageForError(cause))
        if (!append) setTickets([])
      } finally {
        setLoading(false)
        setLoadingMore(false)
      }
    },
    [profile, status],
  )

  useEffect(() => {
    setTickets([])
    cursor.current = null
    setHasMore(false)
    void loadTickets(false)
  }, [status, profile?.uid, loadTickets])

  async function createTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (creating || !profile) return
    setCreating(true)
    setCreateError(null)
    setCreatedTicket(null)
    try {
      const result = await apiPost<{ ticketId: string; ticketNumber: string }>('/api/tickets', {
        customerId: profile.role === 'customer' ? profile.customerId : customerId.trim(),
        subject: subject.trim(),
        description: description.trim(),
        category,
        priority,
        source: profile.role === 'customer' ? 'portal' : 'staff',
      })
      setCreatedTicket(result.ticketId)
      setSubject('')
      setDescription('')
      setShowCreate(false)
      cursor.current = null
      await loadTickets(false)
    } catch (cause) {
      setCreateError(messageForError(cause))
    } finally {
      setCreating(false)
    }
  }

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Support Workspace"
        title="Yêu cầu hỗ trợ"
        description="Theo dõi, phân loại và xử lý các yêu cầu hỗ trợ trên PostgreSQL."
        meta={
          !loading && !error ? (
            <Badge tone="neutral" className="tabular-nums">
              {tickets.length} ticket
            </Badge>
          ) : undefined
        }
        actions={
          <button
            className={showCreate ? 'secondary-button' : 'primary-button'}
            type="button"
            onClick={() => {
              setCreateError(null)
              setShowCreate((value) => !value)
            }}
          >
            {showCreate ? (
              <>
                <X size={15} /> Đóng biểu mẫu
              </>
            ) : (
              <>
                <Plus size={16} /> Tạo ticket
              </>
            )}
          </button>
        }
      />

      {createdTicket && (
        <Alert tone="success">
          Đã tạo ticket mới thành công.{' '}
          <Link className="font-semibold underline hover:text-emerald-950" to={`/tickets/${createdTicket}`}>
            Mở chi tiết ticket
          </Link>
        </Alert>
      )}

      {showCreate && (
        <form className="card space-y-5 p-6" onSubmit={createTicket}>
          <div>
            <h2 className="panel-title">Tạo yêu cầu hỗ trợ</h2>
            <p className="panel-subtitle">
              Điền đầy đủ thông tin để định tuyến và theo dõi hạn SLA chính xác.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {profile?.role !== 'customer' && (
              <div className="sm:col-span-2">
                <label className="form-label" htmlFor="ticket-customer-id">
                  Customer ID <span className="text-rose-600">*</span>
                </label>
                <input
                  id="ticket-customer-id"
                  className="form-input"
                  required
                  placeholder="Nhập mã khách hàng..."
                  value={customerId}
                  onChange={(event) => setCustomerId(event.target.value)}
                />
              </div>
            )}

            <div className="sm:col-span-2">
              <label className="form-label" htmlFor="ticket-subject">
                Tiêu đề <span className="text-rose-600">*</span>
              </label>
              <input
                id="ticket-subject"
                className="form-input"
                minLength={3}
                maxLength={200}
                required
                placeholder="Tóm tắt ngắn gọn vấn đề cần hỗ trợ..."
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="form-label" htmlFor="ticket-description">
                Mô tả chi tiết <span className="text-rose-600">*</span>
              </label>
              <textarea
                id="ticket-description"
                className="form-textarea min-h-28"
                maxLength={5000}
                required
                placeholder="Mô tả triệu chứng, bối cảnh và mong muốn xử lý..."
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>

            <div>
              <label className="form-label" htmlFor="ticket-category">
                Danh mục
              </label>
              <select
                id="ticket-category"
                className="form-select"
                value={category}
                onChange={(event) => setCategory(event.target.value as TicketCategory)}
              >
                {categories.map((value) => (
                  <option key={value} value={value}>
                    {categoryLabels[value]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="form-label" htmlFor="ticket-priority">
                Mức độ ưu tiên
              </label>
              <select
                id="ticket-priority"
                className="form-select"
                value={priority}
                onChange={(event) => setPriority(event.target.value as TicketPriority)}
              >
                {priorities.map((value) => (
                  <option key={value} value={value}>
                    {ticketPriorityLabel(value)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {createError && <Alert tone="error">{createError}</Alert>}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              className="secondary-button"
              type="button"
              onClick={() => setShowCreate(false)}
            >
              Hủy
            </button>
            <button className="primary-button" disabled={creating} type="submit">
              {creating ? 'Đang tạo…' : 'Gửi ticket'}
            </button>
          </div>
        </form>
      )}

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Lọc trạng thái ticket">
            {statuses.map((value) => {
              const active = status === value
              return (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStatus(value)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {value === 'all' ? 'Tất cả' : ticketStatusLabel(value)}
                </button>
              )
            })}
          </div>
        </div>

        {loading ? (
          <div className="p-4">
            <TableSkeleton rows={5} columns={5} />
          </div>
        ) : error ? (
          <div className="p-6">
            <Alert tone="error">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{error}</span>
                <button
                  className="secondary-button"
                  onClick={() => void loadTickets(false)}
                  type="button"
                >
                  Thử lại
                </button>
              </div>
            </Alert>
          </div>
        ) : tickets.length === 0 ? (
          <div className="py-12">
            <EmptyState
              icon={<TicketIcon size={20} />}
              title="Chưa có ticket phù hợp"
              description="Chưa có yêu cầu hỗ trợ nào khớp với trạng thái đang chọn."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table min-w-[740px]">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Trạng thái</th>
                  <th>Ưu tiên</th>
                  <th>Khách hàng</th>
                  <th>Ngày tạo</th>
                  <th className="w-10">
                    <span className="sr-only">Chi tiết</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {tickets.map(({ id, data }) => (
                  <tr key={id}>
                    <td>
                      <Link
                        className="group block"
                        to={`/tickets/${id}`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-indigo-600">
                            {data.ticketNumber}
                          </span>
                          <span className="font-semibold text-slate-900 group-hover:text-indigo-600">
                            {data.subject}
                          </span>
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {categoryLabels[data.category] ?? data.category}
                        </div>
                      </Link>
                    </td>
                    <td>
                      <Badge tone={ticketStatusTone(data.status)} dot>
                        {ticketStatusLabel(data.status)}
                      </Badge>
                    </td>
                    <td>
                      <Badge tone={ticketPriorityTone(data.priority)}>
                        {ticketPriorityLabel(data.priority)}
                      </Badge>
                    </td>
                    <td className="font-mono text-xs text-slate-600">{data.customerId}</td>
                    <td className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {parseApiDate(data.createdAt)?.toLocaleDateString('vi-VN') ?? '—'}
                    </td>
                    <td>
                      <Link
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-indigo-50 hover:text-indigo-600"
                        to={`/tickets/${id}`}
                        aria-label={`Mở ${data.ticketNumber}`}
                      >
                        <ChevronRight size={17} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && !error && hasMore && (
          <div className="border-t border-slate-200 bg-slate-50/70 p-3.5 text-center">
            <button
              className="secondary-button"
              disabled={loadingMore}
              onClick={() => void loadTickets(true)}
              type="button"
            >
              {loadingMore ? 'Đang tải…' : 'Tải ticket cũ hơn'}
            </button>
          </div>
        )}
      </section>
    </section>
  )
}
