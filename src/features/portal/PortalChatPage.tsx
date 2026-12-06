import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  AlertTriangle,
  Bot,
  Check,
  LoaderCircle,
  MessageSquare,
  Send,
  ThumbsDown,
  ThumbsUp,
  Ticket,
  UserRound,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import {
  Alert,
  Badge,
  PageHeader,
  conversationStatusTone,
} from '../../components/ui'
import { apiGet, apiPost } from '../../lib/api'
import { joinConversationRoom, onRealtimeEvent } from '../../lib/realtime'
import { parseApiDate, toTimestampMs, type TimestampInput } from '../../lib/timestamps'
import { useAuth } from '../auth/AuthContext'
import { VoiceCallButton } from '../voice'

const MAX_MESSAGE_LENGTH = 2_000
const MESSAGE_PAGE_SIZE = 100

type ConversationStatus = 'bot' | 'waiting_agent' | 'assigned' | 'closed'
type SenderType = 'customer' | 'agent' | 'bot' | 'system'

interface Conversation {
  id?: string
  status?: ConversationStatus
  assignedAgentId?: string | null
  ticketId?: string | null
}

interface ChatMessage {
  id: string
  senderId: string
  senderType: SenderType
  content: string
  isInternal?: boolean
  createdAt?: TimestampInput
}

interface EnsureConversationResult {
  conversationId: string
  created: boolean
}

interface HandoffResult {
  conversationId: string
  status: ConversationStatus
  ticketId: string | null
  ticketNumber: string | null
}

const STATUS_COPY: Record<ConversationStatus, string> = {
  bot: 'Trợ lý AI đang hỗ trợ',
  waiting_agent: 'Đang chờ nhân viên hỗ trợ kết nối',
  assigned: 'Nhân viên hỗ trợ đã tham gia',
  closed: 'Cuộc trò chuyện đã đóng',
}

const SENDER_COPY: Record<SenderType, string> = {
  customer: 'Bạn',
  agent: 'Nhân viên hỗ trợ',
  bot: 'Trợ lý AI',
  system: 'Hệ thống',
}

function getErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code?: unknown }).code ?? '')
  }
  return ''
}

function conversationErrorMessage(cause: unknown): string {
  const code = getErrorCode(cause)
  const reason = cause instanceof Error ? cause.message : ''
  if (code.includes('permission-denied'))
    return 'Bạn không có quyền truy cập cuộc trò chuyện này.'
  if (code.includes('failed-precondition') || reason.includes('CONVERSATION_CLOSED')) {
    return 'Cuộc trò chuyện đã đóng nên không thể gửi thêm tin nhắn.'
  }
  if (code.includes('unauthenticated'))
    return 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.'
  if (code.includes('invalid-argument'))
    return 'Nội dung không hợp lệ hoặc vượt quá giới hạn cho phép.'
  if (code.includes('not-found'))
    return 'Không tìm thấy cuộc trò chuyện hoặc hồ sơ khách hàng liên kết.'
  if (code.includes('unavailable') || code.includes('internal')) {
    return 'Dịch vụ tạm thời không phản hồi. Vui lòng thử lại sau ít phút.'
  }
  return reason || 'Không thể hoàn tất yêu cầu.'
}

function assistantErrorMessage(cause: unknown): string {
  const code = getErrorCode(cause)
  const reason = cause instanceof Error ? cause.message : ''
  if (code.includes('resource-exhausted')) {
    return reason.includes('RATE_LIMIT')
      ? 'Bạn đã gửi quá nhiều câu hỏi trong thời gian ngắn. Vui lòng chờ một phút rồi thử lại.'
      : 'Trợ lý AI đã hết hạn mức sử dụng. Bạn có thể kết nối nhân viên hỗ trợ.'
  }
  if (code.includes('deadline-exceeded'))
    return 'Trợ lý AI phản hồi quá lâu. Bạn có thể kết nối nhân viên hỗ trợ.'
  if (code.includes('unavailable') || reason.includes('AI_OVERLOADED')) {
    return 'Trợ lý AI đang quá tải tạm thời. Vui lòng thử lại hoặc kết nối nhân viên hỗ trợ.'
  }
  if (reason.includes('AI_UNAVAILABLE') || code.includes('internal')) {
    return 'Trợ lý AI chưa sẵn sàng. Tin nhắn của bạn đã được ghi lại, bạn có thể kết nối nhân viên hỗ trợ.'
  }
  return conversationErrorMessage(cause)
}

function parseHandoffSignal(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const data = value as Record<string, unknown>
  return typeof data.answer === 'string' && data.requiresHandoff === true
}

function handoffSubject(messages: ChatMessage[]): string {
  const firstCustomerMessage = messages.find((message) => message.senderType === 'customer')?.content
  const latestMessage = messages[messages.length - 1]?.content
  const candidate = (firstCustomerMessage ?? latestMessage ?? '').replace(/\s+/g, ' ').trim()
  if (candidate.length >= 3) return candidate.slice(0, 200)
  return 'Yêu cầu hỗ trợ từ cổng khách hàng'
}

function formatTime(value?: TimestampInput): string {
  return parseApiDate(value)?.toLocaleString('vi-VN') ?? 'Đang cập nhật'
}

export function PortalChatPage() {
  const { profile } = useAuth()
  const customerId = profile?.customerId ?? ''
  const [conversationId, setConversationId] = useState('')
  const [conversation, setConversation] = useState<Conversation | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)
  const [content, setContent] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [handoffBusy, setHandoffBusy] = useState(false)
  const [handoffNotice, setHandoffNotice] = useState<string | null>(null)
  const [handoffSuggested, setHandoffSuggested] = useState(false)
  const [feedbackState, setFeedbackState] = useState<Record<string, boolean | null>>({})
  const [feedbackLoading, setFeedbackLoading] = useState<Record<string, boolean>>({})

  async function handleFeedback(messageId: string, helpful: boolean) {
    if (feedbackLoading[messageId]) return
    setFeedbackLoading((prev) => ({ ...prev, [messageId]: true }))
    try {
      await apiPost('/api/ai/feedback', {
        messageId,
        conversationId: conversationId || undefined,
        helpful,
      })
      setFeedbackState((prev) => ({ ...prev, [messageId]: helpful }))
    } catch (err) {
      console.error('Failed to submit feedback:', err)
    } finally {
      setFeedbackLoading((prev) => ({ ...prev, [messageId]: false }))
    }
  }
  const endRef = useRef<HTMLDivElement | null>(null)
  const status: ConversationStatus = conversation?.status ?? 'bot'

  useEffect(() => {
    if (!profile) return
    if (!customerId) {
      setError('Tài khoản của bạn chưa được liên kết với hồ sơ khách hàng.')
      setLoading(false)
      return
    }
    let cancelled = false
    apiPost<EnsureConversationResult>('/api/conversations/ensure', {
      customerId,
      channel: 'chatbot',
    })
      .then((result) => {
        if (cancelled) return
        const id = result?.conversationId
        if (!id) throw new Error('MISSING_CONVERSATION_ID')
        setConversationId(id)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setError(conversationErrorMessage(cause))
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [customerId, profile])

  useEffect(() => {
    if (!conversationId) return
    let cancelled = false
    apiGet<{ conversation: Conversation; messages: ChatMessage[] }>(
      `/api/conversations/${encodeURIComponent(conversationId)}?limit=${MESSAGE_PAGE_SIZE}`,
    )
      .then((data) => {
        if (cancelled) return
        setConversation(data.conversation)
        setMessages(data.messages)
        setLoading(false)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setError(conversationErrorMessage(cause))
        setLoading(false)
      })

    const leaveRoom = joinConversationRoom(conversationId)
    const offUpdated = onRealtimeEvent<Conversation>('conversation:updated', (next) => {
      if (!next.id || next.id === conversationId) {
        setConversation(next)
      }
    })
    const offMessage = onRealtimeEvent<ChatMessage & { conversationId?: string }>(
      'conversation:message',
      (msg) => {
        if (msg.isInternal) return
        if (msg.conversationId && msg.conversationId !== conversationId) return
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
      cancelled = true
      leaveRoom()
      offUpdated()
      offMessage()
    }
  }, [conversationId])

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, submitting])

  const canSend = status !== 'closed' && Boolean(conversationId)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = content.trim()
    if (!text || submitting || !conversationId || !canSend) return

    setSubmitting(true)
    setActionError(null)
    setAiError(null)

    try {
      const sent = await apiPost<{ messageId: string; message?: ChatMessage }>(
        `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
        { content: text, messageType: 'text' },
      )
      if (sent.message) {
        const added = sent.message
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
      setActionError(conversationErrorMessage(cause))
      setSubmitting(false)
      return
    }

    if (status === 'bot') {
      try {
        const result = await apiPost<unknown>('/api/ai/ask', {
          question: text,
          conversationId,
        })
        if (parseHandoffSignal(result)) setHandoffSuggested(true)
      } catch (cause) {
        setAiError(assistantErrorMessage(cause))
        setHandoffSuggested(true)
      }
    }

    setSubmitting(false)
  }

  async function handleHandoff() {
    if (!conversationId || handoffBusy || !canSend) return
    setHandoffBusy(true)
    setActionError(null)
    try {
      const subject = handoffSubject(messages)
      const result = await apiPost<HandoffResult>('/api/ai/handoff', {
        conversationId,
        subject,
        description: subject,
        createTicket: true,
      })
      const ticketNumber = result?.ticketNumber
      setHandoffNotice(
        ticketNumber
          ? `Đã tạo yêu cầu ${ticketNumber} và chuyển cuộc trò chuyện tới nhân viên hỗ trợ.`
          : 'Đã chuyển cuộc trò chuyện tới nhân viên hỗ trợ.',
      )
      setHandoffSuggested(false)
    } catch (cause) {
      setActionError(conversationErrorMessage(cause))
    } finally {
      setHandoffBusy(false)
    }
  }

  return (
    <section className="mx-auto max-w-5xl space-y-5">
      <PageHeader
        eyebrow="Customer Support"
        title="Trò chuyện hỗ trợ"
        description="Hỏi Trợ lý AI về sản phẩm và dịch vụ, hoặc kết nối ngay nhân viên hỗ trợ trong cùng một cuộc hội thoại."
        actions={
          <Badge tone={conversationStatusTone(status)} dot>
            {STATUS_COPY[status]}
          </Badge>
        }
      />

      {loading && (
        <div className="card p-8 text-center">
          <div className="inline-flex items-center gap-3 text-sm text-slate-500" role="status">
            <span className="spinner text-indigo-600" />
            <span>Đang mở cuộc trò chuyện…</span>
          </div>
        </div>
      )}

      {error && <Alert tone="error">{error}</Alert>}

      {!error && !loading && (
        <div className="card flex min-h-[30rem] flex-col overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5">
            <div className="flex items-center gap-2.5 text-sm font-medium text-slate-700">
              <span
                className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                  status === 'assigned' || status === 'waiting_agent'
                    ? 'bg-emerald-50 text-emerald-600'
                    : 'bg-indigo-50 text-indigo-600'
                }`}
              >
                {status === 'assigned' || status === 'waiting_agent' ? (
                  <UserRound size={16} />
                ) : (
                  <Bot size={16} />
                )}
              </span>
              <span>{STATUS_COPY[status]}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {conversationId && (
                <VoiceCallButton
                  mode="customer"
                  conversationId={conversationId}
                  disabled={status === 'closed'}
                  label="Gọi thoại hỗ trợ"
                />
              )}
              {conversation?.ticketId && (
                <Link
                  className="secondary-button min-h-9 px-3 text-xs"
                  to={`/portal/tickets/${conversation.ticketId}`}
                >
                  <Ticket size={14} />
                  <span>Xem yêu cầu</span>
                </Link>
              )}
              {status === 'bot' && (
                <button
                  className="secondary-button min-h-9 px-3 text-xs"
                  disabled={handoffBusy || !canSend}
                  onClick={() => void handleHandoff()}
                  type="button"
                >
                  {handoffBusy ? (
                    <LoaderCircle className="animate-spin" size={14} />
                  ) : (
                    <UserRound size={14} />
                  )}
                  <span>Kết nối nhân viên</span>
                </button>
              )}
            </div>
          </div>

          <div
            className="flex-1 space-y-3 overflow-y-auto bg-slate-50/80 p-5"
            aria-live="polite"
          >
            {messages.length === 0 && (
              <div className="flex flex-col items-center justify-center py-14 text-center">
                <span className="empty-icon">
                  <MessageSquare size={20} />
                </span>
                <p className="empty-title">Bắt đầu cuộc trò chuyện</p>
                <p className="empty-copy">
                  Hãy đặt câu hỏi đầu tiên cho Trợ lý AI hoặc nhấn “Gọi thoại hỗ trợ” khi cần trao
                  đổi trực tiếp.
                </p>
              </div>
            )}

            {messages.map((message) => {
              if (message.senderType === 'system') {
                return (
                  <div key={message.id} className="my-2 flex justify-center">
                    <span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-500">
                      {message.content} · {formatTime(message.createdAt)}
                    </span>
                  </div>
                )
              }

              const own = message.senderType === 'customer'
              return (
                <article
                  className={`max-w-[85%] rounded-2xl border px-4 py-3 shadow-xs ${
                    own
                      ? 'ml-auto rounded-tr-sm border-indigo-200 bg-indigo-50 text-slate-900'
                      : 'mr-auto rounded-tl-sm border-slate-200 bg-white text-slate-900'
                  }`}
                  key={message.id}
                >
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <strong className="font-semibold text-slate-800">
                      {SENDER_COPY[message.senderType] ?? message.senderType}
                    </strong>
                    <time className="text-[11px] tabular-nums">
                      {formatTime(message.createdAt)}
                    </time>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">
                    {message.content}
                  </p>
                  {message.senderType === 'bot' && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs text-slate-500">
                      <span>Câu trả lời này có hữu ích không?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                            feedbackState[message.id] === true
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                          disabled={
                            feedbackLoading[message.id] || feedbackState[message.id] !== undefined
                          }
                          onClick={() => void handleFeedback(message.id, true)}
                          title="Hữu ích"
                        >
                          <ThumbsUp size={12} />
                          <span>Có</span>
                        </button>
                        <button
                          type="button"
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                            feedbackState[message.id] === false
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                          disabled={
                            feedbackLoading[message.id] || feedbackState[message.id] !== undefined
                          }
                          onClick={() => void handleFeedback(message.id, false)}
                          title="Chưa hữu ích"
                        >
                          <ThumbsDown size={12} />
                          <span>Chưa</span>
                        </button>
                        {feedbackState[message.id] !== undefined && (
                          <span className="inline-flex items-center gap-0.5 font-medium text-emerald-600">
                            <Check size={12} /> Cảm ơn!
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </article>
              )
            })}

            {submitting && status === 'bot' && (
              <div
                className="flex items-center gap-3 self-start rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 shadow-xs"
                role="status"
              >
                <LoaderCircle className="animate-spin text-indigo-600" size={16} />
                <span>Trợ lý AI đang tìm câu trả lời…</span>
              </div>
            )}
            <div ref={endRef} />
          </div>

          <div className="space-y-3 border-t border-slate-200 bg-white p-4">
            {handoffNotice && <Alert tone="success">{handoffNotice}</Alert>}
            {handoffSuggested && status === 'bot' && (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
                role="status"
              >
                <div className="flex items-center gap-2">
                  <AlertTriangle size={15} className="shrink-0 text-amber-600" />
                  <span>
                    Trợ lý AI chưa giải đáp được câu hỏi này. Bạn có muốn kết nối nhân viên hỗ trợ?
                  </span>
                </div>
                <button
                  className="secondary-button min-h-8 px-3 text-xs"
                  disabled={handoffBusy}
                  onClick={() => void handleHandoff()}
                  type="button"
                >
                  {handoffBusy ? (
                    <LoaderCircle className="animate-spin" size={13} />
                  ) : (
                    <UserRound size={13} />
                  )}
                  <span>Kết nối nhân viên</span>
                </button>
              </div>
            )}
            {aiError && <Alert tone="warning">{aiError}</Alert>}
            {actionError && <Alert tone="error">{actionError}</Alert>}

            <form onSubmit={handleSubmit}>
              <label className="sr-only" htmlFor="portal-chat-message">
                Nội dung tin nhắn
              </label>
              <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-white p-2 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-100 sm:flex-row sm:items-end">
                <textarea
                  id="portal-chat-message"
                  className="max-h-40 min-h-12 flex-1 resize-y border-0 bg-transparent px-2.5 py-2 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:ring-0"
                  disabled={!canSend || submitting}
                  maxLength={MAX_MESSAGE_LENGTH}
                  onChange={(event) => setContent(event.target.value.slice(0, MAX_MESSAGE_LENGTH))}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      event.currentTarget.form?.requestSubmit()
                    }
                  }}
                  placeholder={
                    canSend
                      ? 'Nhập tin nhắn… (Enter để gửi, Shift+Enter xuống dòng)'
                      : 'Cuộc trò chuyện đã đóng'
                  }
                  rows={2}
                  value={content}
                />
                <button
                  className="primary-button h-10 shrink-0 px-4"
                  disabled={!canSend || submitting || !content.trim()}
                  type="submit"
                >
                  {submitting ? (
                    <LoaderCircle className="animate-spin" size={15} />
                  ) : (
                    <Send size={15} />
                  )}
                  <span>Gửi</span>
                </button>
              </div>
              <div className="mt-2 flex justify-between px-1 text-xs text-slate-400">
                <span>
                  {status === 'bot'
                    ? 'Trợ lý AI trả lời tự động cho tới khi bạn kết nối nhân viên.'
                    : 'Nhân viên hỗ trợ sẽ trả lời trực tiếp trong cuộc trò chuyện này.'}
                </span>
                <span className="tabular-nums">
                  {content.length}/{MAX_MESSAGE_LENGTH}
                </span>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  )
}
