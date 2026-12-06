import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  Bot,
  ChevronRight,
  Globe,
  Inbox,
  MessageSquarePlus,
  Search,
  UserCheck,
  X,
} from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { EmptyState } from '../../components/feedback/States'
import {
  Alert,
  Badge,
  PageHeader,
  TableSkeleton,
  conversationStatusLabel,
  conversationStatusTone,
} from '../../components/ui'
import { apiGet, apiPost } from '../../lib/api'
import { onRealtimeEvent } from '../../lib/realtime'
import { parseApiDate, toTimestampMs, type TimestampInput } from '../../lib/timestamps'
import { useAuth } from '../auth/AuthContext'

type ConversationStatus = 'bot' | 'waiting_agent' | 'assigned' | 'closed'
interface Conversation {
  id?: string
  customerId: string
  channel: string
  status: ConversationStatus
  assignedAgentId: string | null
  unreadCount?: number
  lastMessageAt?: TimestampInput
}
interface ConversationRow {
  id: string
  data: Conversation
}

const statusFilters: Array<ConversationStatus | 'all'> = [
  'all',
  'bot',
  'waiting_agent',
  'assigned',
  'closed',
]

function errorText(error: unknown) {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : ''
  if (code.includes('permission-denied')) return 'Bạn không có quyền đọc hội thoại này.'
  return error instanceof Error ? error.message : 'Không thể kết nối với Inbox.'
}

function channelLabel(channel: string) {
  if (channel === 'portal') return 'Portal'
  if (channel === 'chatbot') return 'Chatbot'
  if (channel === 'web') return 'Web'
  return channel
}

export function InboxPage() {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const [rows, setRows] = useState<ConversationRow[]>([])
  const [filter, setFilter] = useState<ConversationStatus | 'all'>('all')
  const [searchTerm, setSearchTerm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [customerId, setCustomerId] = useState(profile?.customerId ?? '')
  const [channel, setChannel] = useState<'portal' | 'web' | 'chatbot'>('portal')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const loadConversations = useCallback(
    async (silent = false) => {
      if (!profile) {
        setError('Hồ sơ đăng nhập chưa sẵn sàng.')
        setLoading(false)
        return
      }
      if (!silent) setLoading(true)
      setError(null)
      try {
        const res = await apiGet<{ conversations: Array<{ id: string } & Conversation> }>(
          '/api/conversations',
        )
        const matching = res.conversations
          .map((item) => ({ id: item.id, data: item }))
          .filter(({ data }) => filter === 'all' || data.status === filter)
          .sort(
            (a, b) =>
              (toTimestampMs(b.data.lastMessageAt) ?? 0) -
              (toTimestampMs(a.data.lastMessageAt) ?? 0),
          )
        setRows(matching)
      } catch (cause) {
        setError(errorText(cause))
      } finally {
        setLoading(false)
      }
    },
    [filter, profile],
  )

  useEffect(() => {
    void loadConversations(false)
    const unsubscribe = onRealtimeEvent('conversations:changed', () => {
      void loadConversations(true)
    })
    return unsubscribe
  }, [loadConversations])

  async function createConversation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (creating || !profile) return
    setCreating(true)
    setCreateError(null)
    try {
      const result = await apiPost<{ conversationId: string }>('/api/conversations/ensure', {
        customerId: profile.role === 'customer' ? profile.customerId : customerId.trim(),
        channel,
      })
      setShowCreate(false)
      navigate(`/inbox/${result.conversationId}`)
    } catch (cause) {
      setCreateError(errorText(cause))
    } finally {
      setCreating(false)
    }
  }

  const visibleRows = useMemo(() => {
    const term = searchTerm.trim().toLocaleLowerCase()
    if (!term) return rows
    return rows.filter(({ id, data }) =>
      [id, data.customerId, data.channel, data.assignedAgentId ?? ''].some((value) =>
        value.toLocaleLowerCase().includes(term),
      ),
    )
  }, [rows, searchTerm])

  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="Customer Operations"
        title="Hộp thư"
        description="Hội thoại trực tiếp trên PostgreSQL; danh sách cập nhật tự động theo thời gian thực."
        meta={
          !loading && !error ? (
            <Badge tone="neutral" className="tabular-nums">
              {visibleRows.length} hội thoại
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
                <MessageSquarePlus size={16} /> Mở / tạo hội thoại
              </>
            )}
          </button>
        }
      />

      {showCreate && (
        <form className="card space-y-4 p-5" onSubmit={createConversation}>
          <div>
            <h2 className="panel-title">Mở hoặc tạo hội thoại mới</h2>
            <p className="panel-subtitle">
              Hệ thống sẽ mở luồng hội thoại hiện có của khách hàng hoặc khởi tạo luồng mới.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {profile?.role !== 'customer' && (
              <div>
                <label className="form-label" htmlFor="inbox-create-customer">
                  Customer ID <span className="text-rose-600">*</span>
                </label>
                <input
                  id="inbox-create-customer"
                  className="form-input"
                  required
                  placeholder="Nhập mã khách hàng..."
                  value={customerId}
                  onChange={(event) => setCustomerId(event.target.value)}
                />
              </div>
            )}
            <div>
              <label className="form-label" htmlFor="inbox-create-channel">
                Kênh hỗ trợ
              </label>
              <select
                id="inbox-create-channel"
                className="form-select"
                value={channel}
                onChange={(event) => setChannel(event.target.value as typeof channel)}
              >
                <option value="portal">Portal</option>
                <option value="web">Web</option>
                <option value="chatbot">Chatbot</option>
              </select>
            </div>
          </div>
          {createError && <Alert tone="error">{createError}</Alert>}
          <div className="flex justify-end gap-2">
            <button
              className="secondary-button"
              type="button"
              onClick={() => setShowCreate(false)}
            >
              Hủy
            </button>
            <button className="primary-button" disabled={creating} type="submit">
              {creating ? 'Đang mở…' : 'Mở hội thoại'}
            </button>
          </div>
        </form>
      )}

      <section className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/70 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Lọc trạng thái hội thoại">
            {statusFilters.map((value) => {
              const active = filter === value
              return (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(value)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {value === 'all' ? 'Tất cả' : conversationStatusLabel(value)}
                </button>
              )
            })}
          </div>

          <div className="relative w-full lg:w-72">
            <Search
              size={15}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              aria-label="Lọc nhanh hội thoại đã tải"
              className="form-input h-9 pl-9 text-xs"
              placeholder="Lọc theo Customer ID, kênh, phụ trách..."
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
            />
          </div>
        </div>

        {loading ? (
          <div className="p-4">
            <TableSkeleton rows={5} columns={4} />
          </div>
        ) : error ? (
          <div className="p-6">
            <Alert tone="error">{error}</Alert>
          </div>
        ) : visibleRows.length === 0 ? (
          <div className="py-12">
            <EmptyState
              icon={<Inbox size={20} />}
              title="Chưa có hội thoại phù hợp"
              description="Khi khách hàng nhắn tin hoặc bạn mở hội thoại mới, danh sách sẽ hiển thị ngay tại đây."
            />
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {visibleRows.map(({ id, data }) => {
              const unread = data.unreadCount ?? 0
              return (
                <li key={id}>
                  <Link
                    className="group flex flex-wrap items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-slate-50"
                    to={`/inbox/${id}`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3.5">
                      <span
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
                          unread > 0
                            ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                            : 'border-slate-200 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {data.status === 'bot' ? <Bot size={17} /> : <Globe size={17} />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-slate-900 group-hover:text-indigo-600">
                            {data.customerId}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                            {channelLabel(data.channel)}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <UserCheck size={12} className="text-slate-400" />
                            {data.assignedAgentId ? data.assignedAgentId : 'Chưa phân công'}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">#{id.slice(0, 8)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      {unread > 0 && (
                        <span
                          className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-indigo-600 px-1.5 text-[11px] font-semibold text-white tabular-nums"
                          aria-label={`${unread} tin chưa đọc`}
                        >
                          {unread}
                        </span>
                      )}
                      <Badge tone={conversationStatusTone(data.status)} dot>
                        {conversationStatusLabel(data.status)}
                      </Badge>
                      <time className="hidden text-xs text-slate-500 tabular-nums sm:inline">
                        {parseApiDate(data.lastMessageAt)?.toLocaleString('vi-VN') ?? '—'}
                      </time>
                      <ChevronRight
                        size={16}
                        className="text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-indigo-600"
                      />
                    </div>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </section>
  )
}
