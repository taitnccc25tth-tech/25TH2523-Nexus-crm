import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  History,
  Lock,
  MessageSquare,
  Pencil,
  RefreshCw,
  Send,
  UserCheck,
} from 'lucide-react'
import { useParams } from 'react-router-dom'
import {
  Alert,
  Badge,
  PageHeader,
  TableSkeleton,
  roleBadgeTone,
  roleDisplayLabel,
  ticketPriorityLabel,
  ticketPriorityTone,
  ticketStatusLabel,
  ticketStatusTone,
} from '../../components/ui'
import { apiGet, apiPatch, apiPost } from '../../lib/api'
import { parseApiDate, type TimestampInput } from '../../lib/timestamps'
import { useAuth } from '../auth/AuthContext'
import { VoiceCallButton } from '../voice'

type TicketStatus = 'new' | 'in_progress' | 'waiting_customer' | 'resolved' | 'closed'
interface Ticket {
  ticketNumber: string
  customerId: string
  subject: string
  description: string
  category: string
  priority: string
  status: TicketStatus
  assignedAgentId: string | null
  source: string
  createdAt?: TimestampInput
  firstResponseAt?: TimestampInput
  firstResponseDueAt?: TimestampInput
}
interface TicketComment {
  id: string
  body: string
  authorUid: string
  authorRole: string
  isInternal: boolean
  createdAt?: TimestampInput
}
interface TicketEvent {
  id: string
  type: string
  actorUid: string
  fromValue: string | null
  toValue: string | null
  createdAt?: TimestampInput
}

const transitions: Record<TicketStatus, TicketStatus[]> = {
  new: ['in_progress', 'waiting_customer', 'resolved', 'closed'],
  in_progress: ['waiting_customer', 'resolved', 'closed'],
  waiting_customer: ['in_progress', 'resolved', 'closed'],
  resolved: ['closed', 'in_progress'],
  closed: ['in_progress'],
}

const categories = ['general', 'billing', 'technical', 'account', 'other']
const priorities = ['low', 'normal', 'high', 'urgent']

function errorText(error: unknown) {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : ''
  if (code.includes('permission-denied'))
    return 'Bạn không có quyền truy cập hoặc thực hiện thao tác này.'
  if (code.includes('failed-precondition'))
    return 'Thao tác không hợp lệ theo trạng thái hiện tại của ticket.'
  return error instanceof Error ? error.message : 'Đã xảy ra lỗi. Vui lòng thử lại.'
}

function readableDate(value?: TimestampInput) {
  return parseApiDate(value)?.toLocaleString('vi-VN') ?? 'Đang cập nhật'
}

function slaState(dueAt?: TimestampInput) {
  const due = parseApiDate(dueAt)
  if (!due) return null
  const hours = Math.max(0, Math.round(Math.abs(due.getTime() - Date.now()) / 3_600_000))
  return { overdue: due.getTime() < Date.now(), hours }
}

export function TicketDetailPage() {
  const { id = '' } = useParams()
  const { profile } = useAuth()
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [comments, setComments] = useState<TicketComment[]>([])
  const [events, setEvents] = useState<TicketEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [commentText, setCommentText] = useState('')
  const [isInternal, setIsInternal] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editSubject, setEditSubject] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editCategory, setEditCategory] = useState('general')
  const [editPriority, setEditPriority] = useState('normal')
  const [assignee, setAssignee] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const staff =
    profile?.role === 'admin' || profile?.role === 'manager' || profile?.role === 'agent'
  const firstResponseSla = ticket ? slaState(ticket.firstResponseDueAt) : null

  const load = useCallback(async () => {
    if (!id || !profile) {
      setLoading(false)
      setError('Không thể mở ticket: hồ sơ đăng nhập chưa sẵn sàng.')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const data = await apiGet<{
        ticket: Ticket
        comments: TicketComment[]
        events: TicketEvent[]
      }>(`/api/tickets/${encodeURIComponent(id)}`)
      setTicket(data.ticket)
      setAssignee(data.ticket.assignedAgentId ?? '')
      setComments(data.comments ?? [])
      setEvents(data.events ?? [])
    } catch (cause) {
      setError(errorText(cause))
      setTicket(null)
    } finally {
      setLoading(false)
    }
  }, [id, profile])

  useEffect(() => {
    void load()
  }, [load])

  async function invoke(name: string, data: Record<string, unknown>) {
    if (busy) return
    setBusy(true)
    setActionError(null)
    try {
      if (name === 'assignTicket') {
        await apiPost(`/api/tickets/${encodeURIComponent(id)}/assign`, {
          assignedAgentId: data.assignedAgentId ?? null,
        })
      } else if (name === 'changeTicketStatus') {
        await apiPost(`/api/tickets/${encodeURIComponent(id)}/status`, {
          status: data.status,
        })
      }
      await load()
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  function startEdit() {
    if (!ticket) return
    setEditSubject(ticket.subject)
    setEditDescription(ticket.description)
    setEditCategory(ticket.category)
    setEditPriority(ticket.priority)
    setEditing(true)
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !ticket) return
    setBusy(true)
    setActionError(null)
    try {
      await apiPatch(`/api/tickets/${encodeURIComponent(id)}`, {
        subject: editSubject.trim(),
        description: editDescription.trim(),
        category: editCategory,
        priority: editPriority,
      })
      setEditing(false)
      await load()
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = commentText.trim()
    if (!body || busy) return
    setBusy(true)
    setActionError(null)
    try {
      await apiPost(`/api/tickets/${encodeURIComponent(id)}/comments`, {
        body,
        isInternal: staff && isInternal,
      })
      setCommentText('')
      await load()
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <section className="space-y-5">
        <div className="skeleton h-6 w-56" />
        <TableSkeleton rows={5} columns={3} />
      </section>
    )
  }

  if (error || !ticket) {
    return (
      <section className="space-y-4">
        <Alert tone="error">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <strong className="font-semibold">Không thể mở ticket</strong>
              <p className="mt-0.5">{error ?? 'Ticket không khả dụng.'}</p>
            </div>
            <button className="secondary-button" onClick={() => void load()} type="button">
              Thử lại
            </button>
          </div>
        </Alert>
      </section>
    )
  }

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow={`TICKET ${ticket.ticketNumber}`}
        title={ticket.subject}
        description={`Khách hàng ${ticket.customerId} · Tạo lúc ${readableDate(ticket.createdAt)}`}
        backTo="/tickets"
        backLabel="Danh sách ticket"
        meta={
          <Badge tone={ticketStatusTone(ticket.status)} dot>
            {ticketStatusLabel(ticket.status)}
          </Badge>
        }
        actions={
          <>
            {id && (
              <VoiceCallButton
                mode={staff ? 'staff' : 'customer'}
                ticketId={id}
                disabled={ticket.status === 'closed'}
              />
            )}
            <button
              className="secondary-button min-h-9 px-3 text-xs"
              disabled={busy}
              onClick={() => void load()}
              type="button"
            >
              <RefreshCw size={14} />
              <span>Làm mới</span>
            </button>
          </>
        }
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_350px]">
        <div className="space-y-5">
          {/* Ticket Description & Edit Card */}
          <section className="card p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={ticketPriorityTone(ticket.priority)}>
                  Ưu tiên: {ticketPriorityLabel(ticket.priority)}
                </Badge>
                <Badge tone="neutral">{ticket.category}</Badge>
                <Badge tone="neutral">Nguồn: {ticket.source}</Badge>
              </div>
              {staff && !editing && (
                <button
                  className="secondary-button min-h-8 px-3 text-xs"
                  disabled={busy}
                  onClick={startEdit}
                  type="button"
                >
                  <Pencil size={13} />
                  <span>Chỉnh sửa</span>
                </button>
              )}
            </div>

            {!editing ? (
              <p className="whitespace-pre-wrap text-sm leading-6 text-slate-700">
                {ticket.description}
              </p>
            ) : (
              <form className="grid gap-4 md:grid-cols-2" onSubmit={submitEdit}>
                <div className="md:col-span-2">
                  <label className="form-label" htmlFor="edit-ticket-subject">
                    Tiêu đề
                  </label>
                  <input
                    id="edit-ticket-subject"
                    className="form-input"
                    minLength={3}
                    maxLength={200}
                    required
                    value={editSubject}
                    onChange={(event) => setEditSubject(event.target.value)}
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="form-label" htmlFor="edit-ticket-desc">
                    Mô tả
                  </label>
                  <textarea
                    id="edit-ticket-desc"
                    className="form-textarea min-h-28"
                    maxLength={5000}
                    required
                    value={editDescription}
                    onChange={(event) => setEditDescription(event.target.value)}
                  />
                </div>
                <div>
                  <label className="form-label" htmlFor="edit-ticket-cat">
                    Danh mục
                  </label>
                  <select
                    id="edit-ticket-cat"
                    className="form-select"
                    value={editCategory}
                    onChange={(event) => setEditCategory(event.target.value)}
                  >
                    {categories.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="form-label" htmlFor="edit-ticket-prio">
                    Ưu tiên
                  </label>
                  <select
                    id="edit-ticket-prio"
                    className="form-select"
                    value={editPriority}
                    onChange={(event) => setEditPriority(event.target.value)}
                  >
                    {priorities.map((value) => (
                      <option key={value} value={value}>
                        {ticketPriorityLabel(value)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex justify-end gap-2 border-t border-slate-100 pt-3 md:col-span-2">
                  <button
                    className="secondary-button"
                    disabled={busy}
                    onClick={() => setEditing(false)}
                    type="button"
                  >
                    Hủy
                  </button>
                  <button className="primary-button" disabled={busy} type="submit">
                    {busy ? 'Đang lưu…' : 'Lưu thay đổi'}
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* Comments Thread */}
          <section className="card overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <h2 className="panel-title flex items-center gap-2">
                <MessageSquare size={16} className="text-indigo-600" />
                <span>Trao đổi</span>
              </h2>
              <Badge tone="neutral" className="tabular-nums">
                {comments.length} bình luận
              </Badge>
            </div>

            <div className="divide-y divide-slate-100">
              {comments.length === 0 ? (
                <p className="px-5 py-10 text-center text-sm text-slate-500">
                  Chưa có trao đổi nào trên ticket này.
                </p>
              ) : (
                comments.map((comment) => (
                  <article
                    className={`p-5 ${comment.isInternal ? 'bg-amber-50/60' : 'bg-white'}`}
                    key={comment.id}
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <Badge tone={roleBadgeTone(comment.authorRole)}>
                        {roleDisplayLabel(comment.authorRole)}
                      </Badge>
                      <span className="font-mono text-[11px] text-slate-500">
                        {comment.authorUid}
                      </span>
                      <time className="text-[11px] tabular-nums">
                        {readableDate(comment.createdAt)}
                      </time>
                      {comment.isInternal && (
                        <Badge tone="warning">
                          <Lock size={11} /> Ghi chú nội bộ
                        </Badge>
                      )}
                    </div>
                    <p className="mt-2.5 whitespace-pre-wrap text-sm leading-6 text-slate-800">
                      {comment.body}
                    </p>
                  </article>
                ))
              )}
            </div>

            <form
              className={`space-y-3 border-t border-slate-200 p-5 ${
                staff && isInternal ? 'bg-amber-50/50' : 'bg-slate-50/50'
              }`}
              onSubmit={submitComment}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="form-label mb-0" htmlFor="ticket-comment">
                  {staff && isInternal ? 'Viết ghi chú nội bộ' : 'Viết bình luận công khai'}
                </label>
                {staff && (
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-slate-300 text-amber-600"
                      checked={isInternal}
                      onChange={(event) => setIsInternal(event.target.checked)}
                    />
                    <Lock size={12} className={isInternal ? 'text-amber-600' : 'text-slate-400'} />
                    <span>Ghi chú nội bộ (chỉ nhân viên xem được)</span>
                  </label>
                )}
              </div>

              <textarea
                id="ticket-comment"
                className="form-textarea min-h-24"
                maxLength={3000}
                required
                value={commentText}
                onChange={(event) => setCommentText(event.target.value)}
                placeholder={
                  staff && isInternal
                    ? 'Ghi lại ghi chú nội bộ cho đồng đội…'
                    : 'Nhập phản hồi cho khách hàng…'
                }
              />

              <div className="flex justify-end">
                <button
                  className="primary-button"
                  disabled={busy || !commentText.trim()}
                  type="submit"
                >
                  <Send size={14} />
                  <span>{busy ? 'Đang gửi…' : 'Gửi bình luận'}</span>
                </button>
              </div>
            </form>
          </section>

          {/* Audit Timeline */}
          {staff && (
            <section className="card overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
                <h2 className="panel-title flex items-center gap-2">
                  <History size={16} className="text-indigo-600" />
                  <span>Lịch sử xử lý</span>
                </h2>
                <Badge tone="neutral" className="tabular-nums">
                  {events.length} sự kiện
                </Badge>
              </div>

              {events.length === 0 ? (
                <p className="p-5 text-sm text-slate-500">Chưa có sự kiện audit.</p>
              ) : (
                <ol className="divide-y divide-slate-100">
                  {events.map((event) => (
                    <li className="flex items-start justify-between gap-4 px-5 py-3.5 text-sm" key={event.id}>
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 capitalize">
                          {event.type.replaceAll('_', ' ')}
                        </div>
                        <div className="mt-0.5 font-mono text-xs text-slate-500">
                          {event.actorUid}
                        </div>
                        {(event.fromValue || event.toValue) && (
                          <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 rounded-md bg-slate-50 px-2 py-0.5 text-xs text-slate-700 ring-1 ring-slate-200/80">
                            <span className="text-slate-500">{event.fromValue ?? '—'}</span>
                            <span>→</span>
                            <span className="font-semibold text-slate-900">
                              {event.toValue ?? '—'}
                            </span>
                          </div>
                        )}
                      </div>
                      <time className="shrink-0 text-xs text-slate-500 tabular-nums">
                        {readableDate(event.createdAt)}
                      </time>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
        </div>

        {/* Right SLA & Triage Sidebar */}
        <aside className="space-y-4">
          {/* Operational SLA Card */}
          <section className="card p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="panel-title flex items-center gap-2">
                <Clock3 size={16} className="text-indigo-600" />
                <span>SLA Phản hồi đầu tiên</span>
              </h2>
              {ticket.firstResponseAt ? (
                <Badge tone="success" dot>
                  Đã phản hồi
                </Badge>
              ) : firstResponseSla ? (
                <Badge tone={firstResponseSla.overdue ? 'danger' : 'info'} dot>
                  {firstResponseSla.overdue ? 'Quá hạn' : 'Đang tính giờ'}
                </Badge>
              ) : (
                <Badge tone="neutral">Chưa thiết lập</Badge>
              )}
            </div>

            <div
              className={`mt-3 rounded-lg border p-3.5 text-xs ${
                ticket.firstResponseAt
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                  : firstResponseSla?.overdue
                    ? 'border-rose-200 bg-rose-50/80 text-rose-900'
                    : 'border-slate-200 bg-slate-50 text-slate-700'
              }`}
            >
              {ticket.firstResponseAt ? (
                <div className="flex items-start gap-2">
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-600" />
                  <div>
                    <div className="font-semibold">Đã gửi phản hồi đầu tiên</div>
                    <div className="mt-0.5 tabular-nums opacity-90">
                      {readableDate(ticket.firstResponseAt)}
                    </div>
                  </div>
                </div>
              ) : firstResponseSla ? (
                <div className="flex items-start gap-2">
                  {firstResponseSla.overdue ? (
                    <AlertTriangle size={15} className="mt-0.5 shrink-0 text-rose-600" />
                  ) : (
                    <Clock3 size={15} className="mt-0.5 shrink-0 text-indigo-600" />
                  )}
                  <div>
                    <div className="font-semibold">
                      {firstResponseSla.overdue
                        ? `Quá hạn ${firstResponseSla.hours} giờ`
                        : `Còn ${firstResponseSla.hours} giờ`}
                    </div>
                    {ticket.firstResponseDueAt && (
                      <div className="mt-0.5 tabular-nums opacity-85">
                        Hạn: {readableDate(ticket.firstResponseDueAt)}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <span>Chưa có mốc phản hồi đầu tiên.</span>
              )}
            </div>
          </section>

          {/* Assignment & Workflow Card */}
          <section className="card space-y-5 p-5">
            <div>
              <h2 className="panel-title flex items-center gap-2">
                <UserCheck size={16} className="text-indigo-600" />
                <span>Xử lý ticket</span>
              </h2>
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                <div className="text-xs text-slate-500">Người phụ trách hiện tại</div>
                <div className="mt-1 font-mono text-xs font-medium text-slate-900 break-all">
                  {ticket.assignedAgentId ?? 'Chưa phân công'}
                </div>
              </div>
            </div>

            {staff && (
              <div className="space-y-4 border-t border-slate-100 pt-4">
                <div className="space-y-2">
                  <label className="form-label" htmlFor="ticket-assignee-input">
                    Phân công theo UID
                  </label>
                  <input
                    id="ticket-assignee-input"
                    className="form-input"
                    value={assignee}
                    onChange={(event) => setAssignee(event.target.value)}
                    placeholder={profile?.role === 'agent' ? profile.uid : 'UID nhân viên'}
                    disabled={profile?.role === 'agent'}
                  />
                  {profile?.role === 'agent' ? (
                    <button
                      className="secondary-button w-full"
                      disabled={busy || ticket.assignedAgentId === profile.uid}
                      onClick={() =>
                        void invoke('assignTicket', {
                          ticketId: id,
                          assignedAgentId: profile.uid,
                        })
                      }
                      type="button"
                    >
                      Nhận ticket
                    </button>
                  ) : (
                    <button
                      className="secondary-button w-full"
                      disabled={busy}
                      onClick={() =>
                        void invoke('assignTicket', {
                          ticketId: id,
                          assignedAgentId: assignee.trim() || null,
                        })
                      }
                      type="button"
                    >
                      Cập nhật phân công
                    </button>
                  )}
                  {profile?.role === 'agent' && ticket.assignedAgentId === profile.uid && (
                    <button
                      className="danger-button w-full"
                      disabled={busy}
                      onClick={() =>
                        void invoke('assignTicket', { ticketId: id, assignedAgentId: null })
                      }
                      type="button"
                    >
                      Bỏ nhận
                    </button>
                  )}
                </div>

                <div className="border-t border-slate-100 pt-4">
                  <label className="form-label" htmlFor="ticket-next-status">
                    Chuyển trạng thái
                  </label>
                  <select
                    id="ticket-next-status"
                    className="form-select"
                    disabled={busy}
                    value=""
                    onChange={(event) => {
                      if (event.target.value)
                        void invoke('changeTicketStatus', {
                          ticketId: id,
                          status: event.target.value,
                        })
                    }}
                  >
                    <option value="">Chọn trạng thái tiếp theo…</option>
                    {transitions[ticket.status].map((next) => (
                      <option key={next} value={next}>
                        {ticketStatusLabel(next)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {actionError && <Alert tone="error">{actionError}</Alert>}

            {!staff && (
              <p className="text-xs leading-5 text-slate-500">
                Khách hàng có thể đọc bình luận công khai; ghi chú nội bộ và lịch sử nhân viên không
                được tải.
              </p>
            )}
          </section>
        </aside>
      </div>
    </section>
  )
}
