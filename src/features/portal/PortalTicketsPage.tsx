import { useCallback, useEffect, useState, type FormEvent } from 'react'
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

type TicketCategory = 'general' | 'billing' | 'technical' | 'account' | 'other'
type TicketPriority = 'low' | 'normal' | 'high' | 'urgent'
type Ticket = {
  id?: string
  ticketNumber?: string
  subject?: string
  status?: string
  priority?: string
  createdAt?: TimestampInput
}
type TicketRow = { id: string; data: Ticket }

const categoryLabels: Record<TicketCategory, string> = {
  general: 'Chung',
  billing: 'Thanh toán',
  technical: 'Kỹ thuật',
  account: 'Tài khoản',
  other: 'Khác',
}

function errorMessage(cause: unknown) {
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause
      ? String((cause as { code: unknown }).code)
      : ''
  if (code.includes('permission-denied'))
    return 'Truy cập bị từ chối cho yêu cầu trong phạm vi khách hàng này.'
  return cause instanceof Error ? cause.message : 'Không thể hoàn tất yêu cầu.'
}

export function PortalTicketsPage() {
  const { profile } = useAuth()
  const customerId = profile?.customerId
  const [tickets, setTickets] = useState<TicketRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [subject, setSubject] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState<TicketCategory>('general')
  const [priority, setPriority] = useState<TicketPriority>('normal')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [createdId, setCreatedId] = useState<string | null>(null)

  const loadTickets = useCallback(async () => {
    if (!customerId) {
      setLoadError('Tài khoản của bạn chưa được liên kết với hồ sơ khách hàng.')
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError(null)
    try {
      const res = await apiGet<{ tickets: Array<{ id: string } & Ticket> }>(
        '/api/tickets?pageSize=100',
      )
      setTickets(res.tickets.map((item) => ({ id: item.id, data: item })))
    } catch (cause) {
      setTickets([])
      setLoadError(errorMessage(cause))
    } finally {
      setLoading(false)
    }
  }, [customerId])

  useEffect(() => {
    void Promise.resolve().then(loadTickets)
  }, [loadTickets])

  async function createTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting || !customerId) return
    setSubmitting(true)
    setFormError(null)
    setCreatedId(null)
    try {
      const result = await apiPost<{ ticketId: string }>('/api/tickets', {
        customerId,
        subject: subject.trim(),
        description: description.trim(),
        category,
        priority,
        source: 'portal',
      })
      setCreatedId(result.ticketId)
      setSubject('')
      setDescription('')
      setShowForm(false)
      await loadTickets()
    } catch (cause) {
      setFormError(errorMessage(cause))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="mx-auto max-w-5xl space-y-5">
      <PageHeader
        eyebrow="Customer Support"
        title="Yêu cầu của tôi"
        description="Danh sách các yêu cầu hỗ trợ gắn với hồ sơ khách hàng của bạn."
        meta={
          !loading && !loadError ? (
            <Badge tone="neutral" className="tabular-nums">
              {tickets.length} yêu cầu
            </Badge>
          ) : undefined
        }
        actions={
          <button
            className={showForm ? 'secondary-button' : 'primary-button'}
            type="button"
            onClick={() => {
              setShowForm((visible) => !visible)
              setFormError(null)
            }}
          >
            {showForm ? (
              <>
                <X size={15} /> Hủy
              </>
            ) : (
              <>
                <Plus size={16} /> Gửi yêu cầu mới
              </>
            )}
          </button>
        }
      />

      {createdId && (
        <Alert tone="success">
          Đã gửi yêu cầu hỗ trợ thành công.{' '}
          <Link
            className="font-semibold underline hover:text-emerald-950"
            to={`/portal/tickets/${createdId}`}
          >
            Mở chi tiết yêu cầu
          </Link>
        </Alert>
      )}

      {showForm && (
        <form className="card space-y-5 p-6" onSubmit={createTicket}>
          <div>
            <h2 className="panel-title">Tạo yêu cầu hỗ trợ mới</h2>
            <p className="panel-subtitle">
              Mô tả chi tiết vấn đề bạn gặp phải để đội ngũ hỗ trợ xử lý nhanh nhất.
            </p>
          </div>
          {formError && <Alert tone="error">{formError}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="form-label" htmlFor="portal-ticket-subject">
                Tiêu đề <span className="text-rose-600">*</span>
              </label>
              <input
                id="portal-ticket-subject"
                className="form-input"
                minLength={3}
                maxLength={200}
                required
                placeholder="Tóm tắt ngắn gọn vấn đề..."
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="form-label" htmlFor="portal-ticket-desc">
                Mô tả chi tiết <span className="text-rose-600">*</span>
              </label>
              <textarea
                id="portal-ticket-desc"
                className="form-textarea min-h-28"
                maxLength={5000}
                required
                placeholder="Vui lòng cung cấp chi tiết để chúng tôi hỗ trợ chính xác..."
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>
            <div>
              <label className="form-label" htmlFor="portal-ticket-cat">
                Danh mục
              </label>
              <select
                id="portal-ticket-cat"
                className="form-select"
                value={category}
                onChange={(event) => setCategory(event.target.value as TicketCategory)}
              >
                {(['general', 'billing', 'technical', 'account', 'other'] as TicketCategory[]).map(
                  (value) => (
                    <option key={value} value={value}>
                      {categoryLabels[value]}
                    </option>
                  ),
                )}
              </select>
            </div>
            <div>
              <label className="form-label" htmlFor="portal-ticket-prio">
                Mức độ ưu tiên
              </label>
              <select
                id="portal-ticket-prio"
                className="form-select"
                value={priority}
                onChange={(event) => setPriority(event.target.value as TicketPriority)}
              >
                {(['low', 'normal', 'high', 'urgent'] as TicketPriority[]).map((value) => (
                  <option key={value} value={value}>
                    {ticketPriorityLabel(value)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              className="secondary-button"
              type="button"
              onClick={() => setShowForm(false)}
            >
              Hủy
            </button>
            <button className="primary-button" type="submit" disabled={submitting}>
              {submitting ? 'Đang gửi…' : 'Gửi yêu cầu'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <TableSkeleton rows={4} columns={3} />
      ) : loadError ? (
        <Alert tone="error">{loadError}</Alert>
      ) : tickets.length === 0 ? (
        <div className="card py-12">
          <EmptyState
            icon={<TicketIcon size={21} />}
            title="Bạn chưa có yêu cầu hỗ trợ nào"
            description="Tạo yêu cầu hỗ trợ mới khi bạn cần đội ngũ chăm sóc khách hàng kiểm tra hoặc xử lý vấn đề."
            action={
              <button
                className="primary-button"
                type="button"
                onClick={() => setShowForm(true)}
              >
                <Plus size={15} /> Gửi yêu cầu đầu tiên
              </button>
            }
          />
        </div>
      ) : (
        <div className="card divide-y divide-slate-100 overflow-hidden">
          {tickets.map(({ id, data }) => (
            <Link
              className="group flex flex-wrap items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-slate-50"
              key={id}
              to={`/portal/tickets/${id}`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-indigo-600">
                    {data.ticketNumber ? `#${data.ticketNumber}` : id.slice(0, 8)}
                  </span>
                  <span className="truncate text-sm font-semibold text-slate-900 group-hover:text-indigo-600">
                    {data.subject ?? 'Yêu cầu hỗ trợ'}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-500 tabular-nums">
                  Tạo ngày: {parseApiDate(data.createdAt)?.toLocaleDateString('vi-VN') ?? 'Chưa có ngày'}
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                {data.priority && (
                  <Badge tone={ticketPriorityTone(data.priority)}>
                    {ticketPriorityLabel(data.priority)}
                  </Badge>
                )}
                {data.status && (
                  <Badge tone={ticketStatusTone(data.status)} dot>
                    {ticketStatusLabel(data.status)}
                  </Badge>
                )}
                <ChevronRight
                  size={16}
                  className="text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-indigo-600"
                />
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  )
}
