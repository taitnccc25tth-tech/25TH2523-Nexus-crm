import { useEffect, useState } from 'react'
import { Clock3 } from 'lucide-react'
import { useParams } from 'react-router-dom'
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
import { apiGet } from '../../lib/api'
import { parseApiDate, type TimestampInput } from '../../lib/timestamps'
import { useAuth } from '../auth/AuthContext'
import { VoiceCallButton } from '../voice'

type Ticket = {
  ticketNumber?: string
  customerId?: string
  subject?: string
  description?: string
  category?: string
  priority?: string
  status?: string
  createdAt?: TimestampInput
}

export function PortalTicketDetailPage() {
  const { id } = useParams<{ id: string }>()
  const { profile } = useAuth()
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    async function loadTicket() {
      if (!id || !profile?.customerId) {
        setError('Ticket hoặc hồ sơ khách hàng liên kết không khả dụng.')
        setLoading(false)
        return
      }
      try {
        const res = await apiGet<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(id)}`)
        if (!cancelled) {
          const data = res.ticket
          if (!data) {
            setError('Không tìm thấy yêu cầu này hoặc tài khoản của bạn không có quyền xem.')
          } else if (data.customerId !== profile.customerId) {
            setError('Yêu cầu này không gắn với tài khoản khách hàng của bạn.')
          } else {
            setTicket(data)
          }
        }
      } catch (cause) {
        if (!cancelled) {
          const code =
            typeof cause === 'object' && cause !== null && 'code' in cause
              ? String((cause as { code: unknown }).code)
              : ''
          setError(
            code.includes('permission-denied')
              ? 'Yêu cầu này không khả dụng với tài khoản của bạn.'
              : cause instanceof Error
                ? cause.message
                : 'Không thể tải yêu cầu này.',
          )
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void loadTicket()
    return () => {
      cancelled = true
    }
  }, [id, profile?.customerId])

  return (
    <section className="mx-auto max-w-4xl space-y-5">
      <PageHeader
        eyebrow="Customer Support"
        title={ticket?.subject ?? 'Chi tiết yêu cầu'}
        description="Quyền xem được kiểm tra trực tiếp theo hồ sơ khách hàng của bạn."
        backTo="/portal/tickets"
        backLabel="Quay lại yêu cầu của tôi"
        meta={
          ticket?.status ? (
            <Badge tone={ticketStatusTone(ticket.status)} dot>
              {ticketStatusLabel(ticket.status)}
            </Badge>
          ) : undefined
        }
        actions={
          id && ticket ? (
            <VoiceCallButton
              mode="customer"
              ticketId={id}
              disabled={ticket.status === 'closed'}
              label="Gọi hỗ trợ về yêu cầu này"
            />
          ) : undefined
        }
      />

      {loading && <TableSkeleton rows={4} columns={2} />}
      {error && <Alert tone="error">{error}</Alert>}

      {!loading && !error && ticket && (
        <article className="card space-y-5 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-semibold text-indigo-600">
                {ticket.ticketNumber ? `Ticket #${ticket.ticketNumber}` : id}
              </span>
              {ticket.priority && (
                <Badge tone={ticketPriorityTone(ticket.priority)}>
                  Ưu tiên: {ticketPriorityLabel(ticket.priority)}
                </Badge>
              )}
              {ticket.category && <Badge tone="neutral">{ticket.category}</Badge>}
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 tabular-nums">
              <Clock3 size={13} />
              Tạo lúc: {parseApiDate(ticket.createdAt)?.toLocaleString('vi-VN') ?? 'Chưa có thời gian'}
            </span>
          </div>

          <div>
            <h2 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
              Mô tả yêu cầu
            </h2>
            <p className="mt-2.5 whitespace-pre-wrap text-sm leading-6 text-slate-800">
              {ticket.description}
            </p>
          </div>
        </article>
      )}
    </section>
  )
}
