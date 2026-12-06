import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Lock,
  MessageSquare,
  RotateCcw,
  Send,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import {
  Alert,
  Badge,
  conversationStatusLabel,
  conversationStatusTone,
} from '../../components/ui'
import { apiDelete, apiGet, apiPost } from '../../lib/api'
import { joinConversationRoom, onRealtimeEvent } from '../../lib/realtime'
import { parseApiDate, toTimestampMs, type TimestampInput } from '../../lib/timestamps'
import { useAuth } from '../auth/AuthContext'
import { VoiceCallButton } from '../voice'

type ConversationStatus = 'bot' | 'waiting_agent' | 'assigned' | 'closed'
interface Conversation {
  id?: string
  customerId: string
  channel: string
  status: ConversationStatus
  assignedAgentId: string | null
  unreadCount?: number
  participantUids?: string[]
}
interface Message {
  id: string
  senderId: string
  senderType: 'customer' | 'agent' | 'bot' | 'system'
  content: string
  messageType: 'text' | 'attachment' | 'system'
  isInternal: boolean
  createdAt?: TimestampInput
}

const pageSize = 30

function errorText(error: unknown) {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : ''
  if (code.includes('permission-denied'))
    return 'Bạn không có quyền xem hoặc thao tác trên hội thoại này.'
  if (code.includes('failed-precondition'))
    return 'Hội thoại đã đóng hoặc thao tác không hợp lệ.'
  return error instanceof Error ? error.message : 'Không thể tải hội thoại.'
}

function dateTime(value?: TimestampInput) {
  return parseApiDate(value)?.toLocaleString('vi-VN') ?? 'Đang cập nhật'
}

function senderTypeLabel(type: Message['senderType']) {
  switch (type) {
    case 'customer':
      return 'Khách hàng'
    case 'agent':
      return 'Nhân viên'
    case 'bot':
      return 'AI Bot'
    case 'system':
      return 'Hệ thống'
  }
}

export function ConversationPage() {
  const { id = '' } = useParams()
  const { profile } = useAuth()
  const [conversation, setConversation] = useState<Conversation | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [hasOlder, setHasOlder] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [content, setContent] = useState('')
  const [isInternal, setIsInternal] = useState(false)
  const [handoffAssignee, setHandoffAssignee] = useState('')
  const [participantId, setParticipantId] = useState('')
  const [busy, setBusy] = useState(false)
  const [mobilePanel, setMobilePanel] = useState<'thread' | 'details'>('thread')
  const cursor = useRef<string | null>(null)
  const isStaff =
    profile?.role === 'admin' || profile?.role === 'manager' || profile?.role === 'agent'

  const loadThread = useCallback(async () => {
    if (!id || !profile) {
      setLoading(false)
      setError('Hồ sơ đăng nhập chưa sẵn sàng.')
      return
    }
    setLoading(true)
    setError(null)
    cursor.current = null
    setHasOlder(false)
    try {
      const data = await apiGet<{
        conversation: Conversation
        messages: Message[]
        hasOlder: boolean
        oldestCreatedAt: string | null
      }>(`/api/conversations/${encodeURIComponent(id)}?limit=${pageSize}`)
      setConversation(data.conversation)
      setMessages(data.messages)
      setHasOlder(Boolean(data.hasOlder))
      cursor.current = data.oldestCreatedAt
    } catch (cause) {
      setError(errorText(cause))
      setConversation(null)
    } finally {
      setLoading(false)
    }
  }, [id, profile])

  useEffect(() => {
    void loadThread()
    if (!id) return
    const leaveRoom = joinConversationRoom(id)
    const offUpdated = onRealtimeEvent<Conversation>('conversation:updated', (next) => {
      if (!next.id || next.id === id) {
        setConversation(next)
      }
    })
    const offMessage = onRealtimeEvent<Message & { conversationId?: string }>(
      'conversation:message',
      (msg) => {
        if (msg.conversationId && msg.conversationId !== id) return
        setMessages((current) => {
          const byId = new Map(current.map((m) => [m.id, m]))
          byId.set(msg.id, msg)
          return [...byId.values()].sort(
            (a, b) => (toTimestampMs(a.createdAt) ?? 0) - (toTimestampMs(b.createdAt) ?? 0),
          )
        })
      },
    )
    return () => {
      leaveRoom()
      offUpdated()
      offMessage()
    }
  }, [id, loadThread])

  const canSend = useMemo(() => !!conversation && conversation.status !== 'closed', [conversation])

  const loadOlder = useCallback(async () => {
    if (!cursor.current || loadingOlder) return
    setLoadingOlder(true)
    setActionError(null)
    try {
      const data = await apiGet<{
        messages: Message[]
        hasOlder: boolean
        oldestCreatedAt: string | null
      }>(
        `/api/conversations/${encodeURIComponent(id)}?limit=${pageSize}&beforeCreatedAt=${encodeURIComponent(cursor.current)}`,
      )
      setMessages((current) => {
        const byId = new Map(current.map((message) => [message.id, message]))
        data.messages.forEach((message) => byId.set(message.id, message))
        return [...byId.values()].sort(
          (a, b) => (toTimestampMs(a.createdAt) ?? 0) - (toTimestampMs(b.createdAt) ?? 0),
        )
      })
      cursor.current = data.oldestCreatedAt
      setHasOlder(Boolean(data.hasOlder))
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setLoadingOlder(false)
    }
  }, [id, loadingOlder])

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const message = content.trim()
    if (!message || busy || !canSend) return
    setBusy(true)
    setActionError(null)
    try {
      const res = await apiPost<{ message?: Message }>(
        `/api/conversations/${encodeURIComponent(id)}/messages`,
        {
          content: message,
          messageType: 'text',
          isInternal: isStaff && isInternal,
        },
      )
      if (res.message) {
        const added = res.message
        setMessages((current) => {
          const byId = new Map(current.map((m) => [m.id, m]))
          byId.set(added.id, added)
          return [...byId.values()].sort(
            (a, b) => (toTimestampMs(a.createdAt) ?? 0) - (toTimestampMs(b.createdAt) ?? 0),
          )
        })
      }
      setContent('')
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const markRead = useCallback(async () => {
    if (!id || !isStaff) return
    try {
      await apiPost(`/api/conversations/${encodeURIComponent(id)}/read`)
    } catch {
      // Best-effort
    }
  }, [id, isStaff])

  useEffect(() => {
    if (!conversation || (conversation.unreadCount ?? 0) === 0) return
    void markRead()
  }, [conversation, markRead])

  async function closeThread() {
    if (busy) return
    setBusy(true)
    setActionError(null)
    try {
      await apiPost(`/api/conversations/${encodeURIComponent(id)}/close`)
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  async function reopenThread() {
    if (busy) return
    setBusy(true)
    setActionError(null)
    try {
      await apiPost(`/api/conversations/${encodeURIComponent(id)}/reopen`)
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  async function addParticipant() {
    const uid = participantId.trim()
    if (busy || !uid) return
    setBusy(true)
    setActionError(null)
    try {
      await apiPost(`/api/conversations/${encodeURIComponent(id)}/participants`, {
        participantId: uid,
      })
      setParticipantId('')
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  async function removeParticipant(uid: string) {
    if (busy) return
    setBusy(true)
    setActionError(null)
    try {
      await apiDelete(
        `/api/conversations/${encodeURIComponent(id)}/participants/${encodeURIComponent(uid)}`,
      )
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  async function handoff() {
    if (busy || !canSend) return
    setBusy(true)
    setActionError(null)
    try {
      const input: { assignedAgentId?: string | null } = {}
      if (profile?.role === 'agent') input.assignedAgentId = profile.uid
      else if (profile?.role === 'admin' || profile?.role === 'manager')
        input.assignedAgentId = handoffAssignee.trim() || null
      await apiPost(`/api/conversations/${encodeURIComponent(id)}/escalate`, input)
    } catch (cause) {
      setActionError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <section className="card p-8 text-center">
        <div className="inline-flex items-center gap-3 text-sm text-slate-500" role="status">
          <span className="spinner text-indigo-600" />
          <span>Đang tải hội thoại và tin nhắn…</span>
        </div>
      </section>
    )
  }

  if (error || !conversation) {
    return (
      <section className="space-y-4">
        <Link
          to="/inbox"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-indigo-600"
        >
          <ArrowLeft size={14} /> Quay lại Hộp thư
        </Link>
        <Alert tone="error">
          <strong className="font-semibold">Không thể mở hội thoại</strong>
          <p className="mt-0.5">{error ?? 'Hội thoại không khả dụng.'}</p>
        </Alert>
      </section>
    )
  }

  const canManageAssignment = profile?.role === 'admin' || profile?.role === 'manager'

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/inbox"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 transition-colors hover:text-indigo-600"
        >
          <ArrowLeft size={14} />
          <span>Quay lại Hộp thư</span>
        </Link>

        <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 lg:hidden">
          <button
            type="button"
            className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              mobilePanel === 'thread'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
            onClick={() => setMobilePanel('thread')}
          >
            Hội thoại
          </button>
          <button
            type="button"
            className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              mobilePanel === 'details'
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
            onClick={() => setMobilePanel('details')}
          >
            Chi tiết
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        {/* Main Thread Panel */}
        <section
          className={`card flex min-h-[68vh] flex-col overflow-hidden lg:col-span-8 ${
            mobilePanel === 'details' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-base font-semibold text-slate-900">
                  {conversation.customerId}
                </h1>
                <Badge tone={conversationStatusTone(conversation.status)} dot>
                  {conversationStatusLabel(conversation.status)}
                </Badge>
                <Badge tone="neutral">{conversation.channel.toUpperCase()}</Badge>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {conversation.assignedAgentId
                  ? `Phụ trách: ${conversation.assignedAgentId}`
                  : 'Chưa có nhân viên phụ trách'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {id && (
                <VoiceCallButton
                  mode={isStaff ? 'staff' : 'customer'}
                  conversationId={id}
                  disabled={conversation.status === 'closed'}
                />
              )}
              <Link className="secondary-button min-h-9 px-3 text-xs" to={`/chatbot?conversationId=${id}`}>
                <Sparkles size={14} />
                <span>Hỏi trợ lý AI</span>
              </Link>
              {(conversation.status === 'bot' || conversation.status === 'waiting_agent') && (
                <button
                  className="secondary-button min-h-9 px-3 text-xs"
                  disabled={busy || !canSend}
                  onClick={() => void handoff()}
                  type="button"
                >
                  {busy ? 'Đang chuyển…' : 'Chuyển cho nhân viên'}
                </button>
              )}
              {conversation.status !== 'closed' && (
                <button
                  className="secondary-button min-h-9 px-3 text-xs"
                  disabled={busy}
                  onClick={() => void closeThread()}
                  type="button"
                >
                  <CheckCircle2 size={14} />
                  <span>Đóng hội thoại</span>
                </button>
              )}
              {conversation.status === 'closed' && canManageAssignment && (
                <button
                  className="secondary-button min-h-9 px-3 text-xs"
                  disabled={busy}
                  onClick={() => void reopenThread()}
                  type="button"
                >
                  <RotateCcw size={14} />
                  <span>Mở lại</span>
                </button>
              )}
            </div>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/80 p-5">
            {hasOlder && (
              <div className="pb-2 text-center">
                <button
                  className="secondary-button min-h-8 px-3 text-xs"
                  disabled={loadingOlder}
                  onClick={() => void loadOlder()}
                  type="button"
                >
                  {loadingOlder ? 'Đang tải…' : 'Tải tin nhắn cũ hơn'}
                </button>
              </div>
            )}

            {messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center text-sm text-slate-500">
                <MessageSquare size={22} className="mb-2 text-slate-400" />
                <p>Chưa có tin nhắn nào trong hội thoại này.</p>
              </div>
            ) : (
              messages.map((message) => {
                if (message.senderType === 'system' || message.messageType === 'system') {
                  return (
                    <div key={message.id} className="my-2 flex justify-center">
                      <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-500">
                        {message.content} · {dateTime(message.createdAt)}
                      </span>
                    </div>
                  )
                }

                const own = message.senderId === profile?.uid
                const bubbleStyle = message.isInternal
                  ? 'ml-auto border-amber-200 bg-amber-50/90 text-amber-950'
                  : own
                    ? 'ml-auto border-indigo-200 bg-indigo-50 text-slate-900'
                    : message.senderType === 'bot'
                      ? 'mr-auto border-violet-200 bg-violet-50/60 text-slate-900'
                      : 'mr-auto border-slate-200 bg-white text-slate-900'

                return (
                  <article
                    className={`max-w-[85%] rounded-xl border px-4 py-3 shadow-xs ${bubbleStyle}`}
                    key={message.id}
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                        {message.senderType === 'bot' && <Bot size={13} className="text-violet-600" />}
                        {senderTypeLabel(message.senderType)}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {message.senderId}
                      </span>
                      <time className="text-[11px] tabular-nums">{dateTime(message.createdAt)}</time>
                      {message.isInternal && (
                        <Badge tone="warning" className="px-2 py-0 text-[11px]">
                          <Lock size={10} /> Nội bộ
                        </Badge>
                      )}
                    </div>
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{message.content}</p>
                  </article>
                )
              })
            )}
          </div>

          <form
            className={`space-y-3 border-t border-slate-200 p-4 ${
              isStaff && isInternal ? 'bg-amber-50/50' : 'bg-white'
            }`}
            onSubmit={send}
          >
            {isStaff && (
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                  checked={isInternal}
                  onChange={(event) => setIsInternal(event.target.checked)}
                  disabled={!canSend}
                />
                <Lock size={13} className={isInternal ? 'text-amber-600' : 'text-slate-400'} />
                <span>Gửi ghi chú nội bộ (không hiển thị cho khách hàng)</span>
              </label>
            )}

            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
              <textarea
                aria-label="Nội dung tin nhắn"
                className="form-textarea min-h-[76px] flex-1"
                maxLength={4000}
                placeholder={
                  canSend
                    ? isStaff && isInternal
                      ? 'Viết ghi chú nội bộ cho đội ngũ…'
                      : 'Viết phản hồi cho khách hàng…'
                    : 'Hội thoại đã đóng'
                }
                value={content}
                onChange={(event) => setContent(event.target.value)}
                disabled={!canSend}
              />
              <button
                className="primary-button sm:min-h-[42px]"
                disabled={busy || !canSend || !content.trim()}
                type="submit"
              >
                <Send size={14} />
                <span>
                  {busy ? 'Đang gửi…' : isInternal && isStaff ? 'Gửi ghi chú' : 'Gửi tin nhắn'}
                </span>
              </button>
            </div>

            {actionError && <Alert tone="error">{actionError}</Alert>}
          </form>
        </section>

        {/* Right Context & Participants Sidebar */}
        <aside
          className={`space-y-4 lg:col-span-4 ${
            mobilePanel === 'thread' ? 'hidden lg:block' : 'block'
          }`}
        >
          <section className="card p-5">
            <h2 className="panel-title">Thông tin hội thoại</h2>
            <p className="panel-subtitle">Ngữ cảnh định tuyến và trạng thái hiện tại</p>

            <dl className="mt-4 divide-y divide-slate-100 text-xs">
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-slate-500">Customer ID</dt>
                <dd className="font-mono font-medium text-slate-900 break-all text-right">
                  {conversation.customerId}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-slate-500">Kênh</dt>
                <dd className="font-medium text-slate-900 uppercase">{conversation.channel}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-slate-500">Trạng thái</dt>
                <dd>
                  <Badge tone={conversationStatusTone(conversation.status)} dot>
                    {conversationStatusLabel(conversation.status)}
                  </Badge>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-slate-500">Phụ trách</dt>
                <dd className="font-mono text-slate-800 break-all text-right">
                  {conversation.assignedAgentId ?? 'Chưa phân công'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="text-slate-500">Mã hội thoại</dt>
                <dd className="font-mono text-slate-600 break-all text-right">{id}</dd>
              </div>
            </dl>

            {canManageAssignment && conversation.status !== 'closed' && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                <label className="form-label text-xs" htmlFor="conv-handoff-assignee">
                  UID nhân viên nhận chuyển giao (tùy chọn)
                </label>
                <input
                  id="conv-handoff-assignee"
                  aria-label="UID nhân viên để nhận chuyển giao"
                  className="form-input h-9 text-xs"
                  placeholder="Để trống để đưa vào hàng đợi"
                  value={handoffAssignee}
                  onChange={(event) => setHandoffAssignee(event.target.value)}
                />
              </div>
            )}
          </section>

          {isStaff && (
            <section className="card p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="panel-title flex items-center gap-2">
                  <Users size={15} className="text-indigo-600" />
                  <span>Người tham gia</span>
                </h2>
                <Badge tone="neutral" className="tabular-nums">
                  {(conversation.participantUids ?? []).length}
                </Badge>
              </div>
              <p className="panel-subtitle">Các thành viên được cấp quyền cùng theo dõi luồng này.</p>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {(conversation.participantUids ?? []).length === 0 ? (
                  <span className="text-xs text-slate-400">Chưa có thành viên bổ sung.</span>
                ) : (
                  (conversation.participantUids ?? []).map((uid) => (
                    <span
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-700"
                      key={uid}
                    >
                      <span className="max-w-[160px] truncate">{uid}</span>
                      <button
                        aria-label={`Gỡ ${uid}`}
                        className="rounded-full p-0.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                        disabled={busy}
                        onClick={() => void removeParticipant(uid)}
                        type="button"
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))
                )}
              </div>

              <div className="mt-4 flex gap-2">
                <input
                  aria-label="UID thành viên cần thêm"
                  className="form-input h-9 flex-1 text-xs"
                  placeholder="Nhập UID thành viên..."
                  value={participantId}
                  onChange={(event) => setParticipantId(event.target.value)}
                />
                <button
                  className="secondary-button min-h-9 px-3 text-xs"
                  disabled={busy || !participantId.trim()}
                  onClick={() => void addParticipant()}
                  type="button"
                >
                  <UserPlus size={14} />
                  <span>Thêm</span>
                </button>
              </div>
            </section>
          )}
        </aside>
      </div>
    </section>
  )
}
