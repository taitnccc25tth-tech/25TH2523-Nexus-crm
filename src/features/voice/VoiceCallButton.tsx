import { Phone } from 'lucide-react'
import { useVoiceCall } from './useVoiceCall'

interface VoiceCallButtonProps {
  mode: 'customer' | 'staff'
  ticketId?: string
  conversationId?: string
  targetCustomerUid?: string
  disabled?: boolean
  label?: string
}

/**
 * Reusable NexusCRM voice call trigger embedded in Ticket Detail, Conversation,
 * Customer Portal Ticket Detail, and Customer Portal Chat.
 * Strictly passes XOR (`ticketId` OR `conversationId`) and never sends `customerId`.
 */
export function VoiceCallButton({
  mode,
  ticketId,
  conversationId,
  targetCustomerUid,
  disabled = false,
  label,
}: VoiceCallButtonProps) {
  const { busyAction, activeCallId, startCustomerCall, initiateStaffOutboundCall } = useVoiceCall()

  const hasValidXor = Boolean(ticketId) !== Boolean(conversationId)
  const isDisabled = disabled || busyAction || Boolean(activeCallId) || !hasValidXor

  const handleClick = () => {
    if (isDisabled) return
    if (mode === 'customer') {
      if (ticketId) {
        void startCustomerCall({ ticketId })
      } else if (conversationId) {
        void startCustomerCall({ conversationId })
      }
      return
    }
    if (ticketId) {
      void initiateStaffOutboundCall(
        targetCustomerUid ? { ticketId, targetCustomerUid } : { ticketId },
      )
    } else if (conversationId) {
      void initiateStaffOutboundCall(
        targetCustomerUid ? { conversationId, targetCustomerUid } : { conversationId },
      )
    }
  }

  return (
    <button
      type="button"
      disabled={isDisabled}
      onClick={handleClick}
      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
      data-testid={mode === 'customer' ? 'customer-start-voice-call-btn' : 'staff-start-voice-call-btn'}
      title={
        activeCallId
          ? 'Đang có cuộc gọi hoạt động'
          : disabled
            ? 'Không thể gọi thoại trên hồ sơ đã đóng'
            : undefined
      }
    >
      <Phone size={14} />
      {label ?? (mode === 'customer' ? 'Gọi thoại hỗ trợ' : 'Gọi thoại khách hàng')}
    </button>
  )
}
