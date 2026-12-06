import { useEffect, useState, type FormEvent } from 'react'
import {
  Bot,
  BookOpen,
  Check,
  LoaderCircle,
  Send,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  UserRound,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { Alert, Badge, PageHeader } from '../../components/ui'
import { useAuth } from '../auth/AuthContext'
import { listCustomers, type CustomerRecord } from '../customers/customerData'
import { apiPost } from '../../lib/api'

const MAX_QUESTION_LENGTH = 2_000

interface AssistantCitation {
  articleId: string
  title: string
  excerpt: string
}

interface AskAssistantResponse {
  answer: string
  grounded: boolean
  sources: string[]
  citations: AssistantCitation[]
  requiresHandoff: boolean
}

interface AssistantMessage {
  id: string
  question: string
  response: AskAssistantResponse
}

interface CallableError extends Error {
  code?: string
  details?: unknown
}

function parseCitations(value: unknown): AssistantCitation[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return []
    const data = entry as Record<string, unknown>
    if (
      typeof data.articleId !== 'string' ||
      typeof data.title !== 'string' ||
      typeof data.excerpt !== 'string'
    )
      return []
    return [{ articleId: data.articleId, title: data.title, excerpt: data.excerpt }]
  })
}

function parseAssistantResponse(value: unknown): AskAssistantResponse | null {
  if (!value || typeof value !== 'object') return null
  const data = value as Record<string, unknown>
  if (
    typeof data.answer !== 'string' ||
    typeof data.grounded !== 'boolean' ||
    !Array.isArray(data.sources) ||
    !data.sources.every((source) => typeof source === 'string') ||
    typeof data.requiresHandoff !== 'boolean'
  )
    return null

  return {
    answer: data.answer,
    grounded: data.grounded,
    sources: data.sources,
    citations: parseCitations(data.citations),
    requiresHandoff: data.requiresHandoff,
  }
}

function getErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as CallableError).code ?? '')
  }
  return ''
}

function assistantErrorMessage(error: unknown): string {
  const code = getErrorCode(error)
  const reason = error instanceof Error ? error.message : ''
  if (code.includes('resource-exhausted')) {
    const details = (error as CallableError).details
    const errorDetails = typeof details === 'string' ? details : ''
    if (`${reason} ${errorDetails}`.includes('RATE_LIMIT'))
      return 'Bạn đã gửi quá nhiều câu hỏi trong thời gian ngắn. Vui lòng chờ một phút rồi thử lại.'
    return 'Dịch vụ AI đã hết hạn mức sử dụng. Vui lòng thử lại sau hoặc liên hệ quản trị viên.'
  }
  if (code.includes('deadline-exceeded'))
    return 'Dịch vụ AI phản hồi quá thời gian chờ. Hãy thử lại.'
  if (code.includes('unauthenticated'))
    return 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.'
  if (code.includes('permission-denied')) return 'Tài khoản chưa có quyền sử dụng trợ lý AI.'
  if (code.includes('invalid-argument'))
    return 'Câu hỏi không hợp lệ hoặc vượt quá giới hạn 2.000 ký tự.'
  if (code.includes('unavailable') || reason.includes('AI_OVERLOADED')) {
    return 'Dịch vụ AI đang quá tải tạm thời. Vui lòng thử lại sau ít phút.'
  }
  if (code.includes('functions/internal') || reason.includes('AI_UNAVAILABLE')) {
    return 'Không thể gọi dịch vụ AI. Hãy kiểm tra cấu hình backend (bao gồm GEMINI_API_KEY) và thử lại sau.'
  }
  if (error instanceof Error && error.message)
    return `Không thể nhận phản hồi từ dịch vụ AI: ${error.message}`
  return 'Không thể kết nối với dịch vụ AI. Vui lòng thử lại.'
}

function handoffErrorMessage(error: unknown): string {
  const code = getErrorCode(error)
  const reason = error instanceof Error ? error.message : ''
  if (code.includes('permission-denied'))
    return 'Bạn không có quyền chuyển hội thoại này cho nhân viên.'
  if (code.includes('failed-precondition') || reason.includes('CONVERSATION_CLOSED'))
    return 'Hội thoại đã đóng nên không thể chuyển nhân viên. Hãy mở lại hội thoại trước.'
  if (code.includes('not-found'))
    return 'Không tìm thấy hội thoại hoặc khách hàng để chuyển nhân viên.'
  if (code.includes('unauthenticated'))
    return 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.'
  if (code.includes('invalid-argument')) return 'Dữ liệu chuyển nhân viên không hợp lệ.'
  if (error instanceof Error && error.message)
    return `Không thể chuyển nhân viên hỗ trợ: ${error.message}`
  return 'Không thể chuyển nhân viên hỗ trợ. Vui lòng thử lại.'
}

export function AssistantPage() {
  const { user, profile } = useAuth()
  const [conversationId, setConversationId] = useState(
    () => new URLSearchParams(window.location.search).get('conversationId')?.trim() ?? '',
  )
  const [question, setQuestion] = useState('')
  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [handoffBusyId, setHandoffBusyId] = useState<string | null>(null)
  const [handoffNotice, setHandoffNotice] = useState<Record<string, string>>({})
  const [handoffTicketId, setHandoffTicketId] = useState<Record<string, string>>({})
  const [selectedCustomerId, setSelectedCustomerId] = useState(profile?.customerId ?? '')
  const [customers, setCustomers] = useState<CustomerRecord[]>([])
  const [customersError, setCustomersError] = useState<string | null>(null)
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

  useEffect(() => {
    if (!profile || profile.role === 'customer') return
    let cancelled = false
    void listCustomers(profile.role === 'agent' ? profile.uid : null)
      .then((records) => {
        if (!cancelled) setCustomers(records)
      })
      .catch((cause) => {
        if (!cancelled) {
          setCustomersError(
            cause instanceof Error ? cause.message : 'Không thể tải danh sách khách hàng.',
          )
        }
      })
    return () => {
      cancelled = true
    }
  }, [profile])

  async function handleHandoff(messageId: string, subject: string) {
    if (handoffBusyId) return

    setHandoffBusyId(messageId)
    setHandoffNotice((current) => ({ ...current, [messageId]: '' }))
    setHandoffTicketId((current) => {
      const next = { ...current }
      delete next[messageId]
      return next
    })

    try {
      let activeConversationId = conversationId

      if (!activeConversationId) {
        const customerId =
          profile?.role === 'customer' ? (profile.customerId ?? '') : selectedCustomerId.trim()
        if (!customerId) {
          setHandoffNotice((current) => ({
            ...current,
            [messageId]:
              'Hãy chọn khách hàng ở phía trên (hoặc mở trợ lý từ một hội thoại) trước khi tạo ticket.',
          }))
          return
        }
        const ensured = await apiPost<{ conversationId: string }>('/api/conversations/ensure', {
          customerId,
          channel: 'chatbot',
        })
        activeConversationId = ensured.conversationId
        setConversationId(activeConversationId)
      }

      const trimmed = subject.trim()
      const ticketSubject =
        trimmed.length >= 3 ? trimmed.slice(0, 200) : `Yêu cầu hỗ trợ: ${trimmed}`.slice(0, 200)
      const result = await apiPost<{ ticketId?: string | null; ticketNumber?: string | null }>(
        '/api/ai/handoff',
        {
          conversationId: activeConversationId,
          subject: ticketSubject,
          createTicket: true,
        },
      )
      const ticketNumber = result?.ticketNumber ?? null
      const ticketId = result?.ticketId ?? null
      if (ticketId) {
        setHandoffTicketId((current) => ({ ...current, [messageId]: ticketId }))
      }
      setHandoffNotice((current) => ({
        ...current,
        [messageId]: ticketNumber
          ? `Đã tạo ticket ${ticketNumber} và chuyển hội thoại cho nhân viên hỗ trợ.`
          : ticketId
            ? 'Hội thoại này đã gắn với một ticket trước đó nên không tạo ticket mới.'
            : 'Đã chuyển hội thoại cho nhân viên hỗ trợ.',
      }))
    } catch (cause) {
      setHandoffNotice((current) => ({ ...current, [messageId]: handoffErrorMessage(cause) }))
    } finally {
      setHandoffBusyId(null)
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const cleanQuestion = question.trim()
    if (!cleanQuestion || cleanQuestion.length > MAX_QUESTION_LENGTH || submitting) return
    if (!user || !profile?.isActive) {
      setError('Bạn cần đăng nhập bằng tài khoản đang hoạt động để sử dụng trợ lý.')
      return
    }

    setError(null)
    setSubmitting(true)
    try {
      const result = await apiPost<unknown>(
        '/api/ai/ask',
        conversationId ? { question: cleanQuestion, conversationId } : { question: cleanQuestion },
      )
      const response = parseAssistantResponse(result)
      if (!response) throw new Error('Backend trả về dữ liệu trợ lý không đúng định dạng.')

      setMessages((current) => [
        ...current,
        { id: `${Date.now()}-${current.length}`, question: cleanQuestion, response },
      ])
      setQuestion('')
    } catch (cause) {
      setError(assistantErrorMessage(cause))
    } finally {
      setSubmitting(false)
    }
  }

  const canSubmit =
    Boolean(question.trim()) && question.trim().length <= MAX_QUESTION_LENGTH && !submitting

  return (
    <section className="mx-auto max-w-5xl space-y-5">
      <PageHeader
        eyebrow="Grounded AI Assistant"
        title="Trợ lý AI"
        description="Câu trả lời chỉ dựa trên bài viết đã xuất bản trong Kho kiến thức. Không có nguồn phù hợp sẽ đề xuất chuyển nhân viên."
        actions={
          <Badge tone="indigo">
            <BookOpen size={13} />
            <span>Chỉ dùng tri thức đã xuất bản</span>
          </Badge>
        }
      />

      {profile && profile.role !== 'customer' && !conversationId && (
        <div className="card space-y-2 p-4">
          <label className="form-label" htmlFor="assistant-customer-select">
            Khách hàng liên kết khi cần tạo ticket chuyển giao
          </label>
          <select
            id="assistant-customer-select"
            className="form-select"
            value={selectedCustomerId}
            onChange={(event) => setSelectedCustomerId(event.target.value)}
          >
            <option value="">— Chọn khách hàng —</option>
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.fullName || customer.email || customer.id} · {customer.id}
              </option>
            ))}
          </select>
          <p className="text-xs text-slate-500">
            Ticket sẽ được tạo cho khách hàng đã chọn; hội thoại chatbot sẽ được mở nếu chưa có.
          </p>
          {customersError && <Alert tone="error">{customersError}</Alert>}
        </div>
      )}

      <div className="card overflow-hidden">
        <div
          className="flex min-h-[24rem] flex-col gap-5 bg-slate-50/70 p-5 sm:p-6"
          aria-live="polite"
        >
          {messages.length === 0 && (
            <div className="m-auto max-w-md py-10 text-center">
              <span className="empty-icon">
                <Sparkles size={21} />
              </span>
              <h2 className="empty-title">Hãy bắt đầu bằng một câu hỏi</h2>
              <p className="empty-copy">
                Trợ lý sẽ tìm kiếm trong các bài viết đã xuất bản và hiển thị nguồn trích dẫn do
                backend trả về. Không tạo câu trả lời giả khi thiếu dữ liệu.
              </p>
            </div>
          )}

          {messages.map(({ id, question: asked, response }) => (
            <article key={id} className="space-y-4">
              <div className="ml-auto flex max-w-[85%] items-start gap-3 rounded-2xl rounded-tr-sm bg-indigo-600 px-4 py-3 text-sm text-white shadow-xs">
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{asked}</span>
                <UserRound size={17} className="mt-0.5 shrink-0 opacity-85" />
              </div>

              <div className="flex max-w-[92%] items-start gap-3 rounded-2xl rounded-tl-sm border border-slate-200 bg-white px-4 py-4 shadow-xs">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-600">
                  <Bot size={17} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="mb-2.5 flex flex-wrap gap-2">
                    <Badge tone={response.grounded ? 'success' : 'warning'} dot>
                      {response.grounded ? 'Đã căn cứ nguồn' : 'Chưa đủ căn cứ'}
                    </Badge>
                    {response.requiresHandoff && (
                      <Badge tone="danger">Cần nhân viên hỗ trợ</Badge>
                    )}
                  </div>

                  <p className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-800">
                    {response.answer}
                  </p>

                  {response.citations.length > 0 ? (
                    <div className="mt-4 border-t border-slate-100 pt-3">
                      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                        <BookOpen size={13} /> Nguồn được backend sử dụng
                      </h3>
                      <ul className="space-y-2">
                        {response.citations.map((citation) => (
                          <li
                            key={citation.articleId}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600"
                          >
                            <span className="font-semibold text-slate-800">{citation.title}</span>
                            {citation.excerpt && (
                              <span className="mt-1 block leading-5 text-slate-600">
                                {citation.excerpt}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-slate-500">
                      Backend không trả về nguồn kiến thức phù hợp.
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
                    <span>Câu trả lời này có hữu ích không?</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          feedbackState[id] === true
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                        disabled={feedbackLoading[id] || feedbackState[id] !== undefined}
                        onClick={() => void handleFeedback(id, true)}
                        title="Hữu ích"
                      >
                        <ThumbsUp size={13} />
                        <span>Có</span>
                      </button>
                      <button
                        type="button"
                        className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          feedbackState[id] === false
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                        disabled={feedbackLoading[id] || feedbackState[id] !== undefined}
                        onClick={() => void handleFeedback(id, false)}
                        title="Chưa hữu ích"
                      >
                        <ThumbsDown size={13} />
                        <span>Chưa</span>
                      </button>
                      {feedbackState[id] !== undefined && (
                        <span className="ml-1 inline-flex items-center gap-0.5 font-medium text-emerald-600">
                          <Check size={13} /> Đã ghi nhận!
                        </span>
                      )}
                    </div>
                  </div>

                  {response.requiresHandoff && (
                    <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3.5">
                      <p className="text-xs leading-5 text-amber-900">
                        Trợ lý chưa đủ căn cứ để trả lời. Bạn có thể tạo ticket và chuyển hội thoại
                        cho nhân viên hỗ trợ.
                      </p>
                      <button
                        className="secondary-button mt-2.5 min-h-9 px-3 text-xs"
                        disabled={handoffBusyId !== null}
                        onClick={() => void handleHandoff(id, asked)}
                        type="button"
                      >
                        {handoffBusyId === id ? (
                          <LoaderCircle className="animate-spin" size={14} />
                        ) : (
                          <UserRound size={14} />
                        )}
                        <span>Tạo ticket &amp; chuyển nhân viên</span>
                      </button>
                      {Boolean(handoffNotice[id]) && (
                        <p className="mt-2 text-xs text-slate-700" role="status">
                          {handoffNotice[id]}
                          {handoffTicketId[id] && (
                            <Link
                              className="ml-1.5 font-semibold text-indigo-700 hover:underline"
                              to={`/tickets/${handoffTicketId[id]}`}
                            >
                              Mở ticket
                            </Link>
                          )}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}

          {submitting && (
            <div
              className="flex items-center gap-3 self-start rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 shadow-xs"
              role="status"
            >
              <LoaderCircle className="animate-spin text-indigo-600" size={16} />
              <span>Đang truy vấn kho kiến thức và dịch vụ AI…</span>
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 bg-white p-4 sm:p-5">
          {error && (
            <Alert tone="error" className="mb-3">
              {error}
            </Alert>
          )}
          <form onSubmit={handleSubmit}>
            <label className="sr-only" htmlFor="assistant-question">
              Câu hỏi
            </label>
            <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-white p-2 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-100 sm:flex-row sm:items-end">
              <textarea
                id="assistant-question"
                value={question}
                onChange={(event) => setQuestion(event.target.value.slice(0, MAX_QUESTION_LENGTH))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    event.currentTarget.form?.requestSubmit()
                  }
                }}
                rows={2}
                maxLength={MAX_QUESTION_LENGTH}
                placeholder="Nhập câu hỏi… (Enter để gửi, Shift+Enter xuống dòng)"
                className="max-h-40 min-h-12 flex-1 resize-y border-0 bg-transparent px-2.5 py-2 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:ring-0"
                disabled={submitting}
              />
              <button className="primary-button h-10 shrink-0 px-4" disabled={!canSubmit} type="submit">
                {submitting ? <LoaderCircle className="animate-spin" size={15} /> : <Send size={15} />}
                <span>Gửi</span>
              </button>
            </div>
            <div className="mt-2 flex justify-between px-1 text-xs text-slate-400">
              <span>Không nhập thông tin nhạy cảm của khách hàng.</span>
              <span className="tabular-nums">
                {question.length}/{MAX_QUESTION_LENGTH}
              </span>
            </div>
          </form>
        </div>
      </div>
    </section>
  )
}
