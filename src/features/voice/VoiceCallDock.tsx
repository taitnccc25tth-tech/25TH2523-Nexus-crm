import {
  AlertCircle,
  Headphones,
  Mic,
  MicOff,
  Music,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  ShieldCheck,
  Volume2,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { useVoiceCall } from './useVoiceCall'
import type { VoiceCallStatus } from './types'

const STATUS_LABELS: Record<VoiceCallStatus, string> = {
  requested: 'Đang chờ nhân viên sẵn sàng…',
  ringing: 'Đang đổ chuông…',
  accepted: 'Đã tiếp nhận — đang xác thực kết nối…',
  connecting: 'Đang thiết lập âm thanh WebRTC…',
  connected: 'Đang đàm thoại',
  rejected: 'Cuộc gọi bị từ chối',
  missed: 'Cuộc gọi nhỡ',
  failed: 'Kết nối thất bại',
  ended: 'Cuộc gọi đã kết thúc',
  expired: 'Hết thời gian chờ',
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

/**
 * Compact topbar Staff call-shift toggle integrated into AppLayout.
 */
export function StaffVoiceStatusControl() {
  const {
    isStaff,
    agentSessionActive,
    agentStatus,
    agentLeaseConflict,
    busyAction,
    enableAgentShift,
    disableAgentShift,
    toggleAgentAvailability,
  } = useVoiceCall()

  if (!isStaff) return null

  const accepting = agentSessionActive && agentStatus?.isAcceptingCalls === true

  return (
    <div className="flex items-center gap-2" data-testid="staff-voice-control">
      {agentLeaseConflict && (
        <button
          type="button"
          disabled={busyAction}
          onClick={() => void enableAgentShift(true)}
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
          data-testid="voice-takeover-btn"
        >
          <Headphones size={14} /> Chiếm quyền phiên trực
        </button>
      )}
      {!agentSessionActive ? (
        <button
          type="button"
          disabled={busyAction}
          onClick={() => void enableAgentShift(false)}
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-50"
          data-testid="voice-enable-shift-btn"
        >
          <Headphones size={14} /> Bật trực thoại
        </button>
      ) : (
        <div className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
          <span className={`h-2 w-2 rounded-full ${accepting ? 'bg-emerald-500' : 'bg-amber-400'}`} />
          <button
            type="button"
            disabled={busyAction}
            onClick={() => void toggleAgentAvailability(!accepting)}
            className="hover:underline disabled:opacity-50"
            data-testid="voice-toggle-availability-btn"
          >
            {accepting ? 'Sẵn sàng nhận gọi' : 'Tạm nghỉ nhận gọi'}
          </button>
          <button
            type="button"
            disabled={busyAction}
            onClick={() => void disableAgentShift()}
            className="ml-1 rounded-full p-0.5 text-slate-500 hover:bg-emerald-100 hover:text-slate-700"
            title="Đóng ca trực thoại"
            aria-label="Đóng ca trực thoại"
            data-testid="voice-disable-shift-btn"
          >
            <X size={12} />
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * Floating Incoming Banners & Active Voice Call Dock rendered inside AppLayout.
 */
export function VoiceCallDock() {
  const {
    isStaff,
    isManagerOrAdmin,
    busyAction,
    muted,
    error,
    clearError,
    diagnostics,
    activeCallId,
    activeCallStatus,
    activeDurationSec,
    customerActiveCall,
    waitingMusicStatus,
    resumeWaitingMusic,
    staffActiveCall,
    incomingStaffCalls,
    acceptIncomingAgentCall,
    acceptStaffIncomingCall,
    rejectCall,
    endActiveCall,
    toggleMute,
  } = useVoiceCall()

  const [overrideCallId, setOverrideCallId] = useState<string | null>(null)
  const [overrideReason, setOverrideReason] = useState('')

  const showCustomerIncoming =
    !isStaff &&
    customerActiveCall?.direction === 'agent_to_customer' &&
    customerActiveCall.status === 'ringing'

  const showActiveCallCard =
    Boolean(activeCallId && activeCallStatus) && !showCustomerIncoming

  const remotePartyName = isStaff
    ? (staffActiveCall?.customerDisplayName ?? 'Khách hàng')
    : (customerActiveCall?.callHandlerDisplayName ?? 'Nhân viên hỗ trợ')

  const contextLabel = isStaff
    ? (staffActiveCall?.staffContext.ticketNumber ??
      staffActiveCall?.staffContext.subject ??
      (staffActiveCall?.conversationId ? 'Hội thoại hỗ trợ' : 'Yêu cầu hỗ trợ'))
    : (customerActiveCall?.customerContext.ticketNumber ??
      customerActiveCall?.customerContext.subject ??
      'Hỗ trợ khách hàng')

  const isFallback = isStaff && staffActiveCall?.staffContext.isFallbackCoverage === true

  return (
    <div
      className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-3 px-4 sm:px-0"
      data-testid="voice-call-dock"
    >
      {/* Error Toast */}
      {error && (
        <div
          className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 shadow-lg"
          role="alert"
          data-testid="voice-error-banner"
        >
          <AlertCircle size={16} className="mt-0.5 shrink-0 text-rose-600" />
          <div className="flex-1">{error}</div>
          <button
            type="button"
            onClick={clearError}
            className="text-rose-500 hover:text-rose-800"
            aria-label="Đóng thông báo lỗi"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Customer Incoming Call Banner (Agent -> Customer Outbound) */}
      {showCustomerIncoming && customerActiveCall && (
        <div
          className="pointer-events-auto rounded-2xl border border-indigo-200 bg-white p-4 shadow-xl"
          data-testid="customer-incoming-call-banner"
        >
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-indigo-100 text-indigo-600">
              <PhoneIncoming size={20} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">
                Cuộc gọi đến từ hỗ trợ
              </p>
              <p className="truncate text-sm font-semibold text-slate-900">
                {customerActiveCall.callHandlerDisplayName ?? 'Nhân viên hỗ trợ'}
              </p>
              <p className="truncate text-xs text-slate-500">{contextLabel}</p>
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void acceptIncomingAgentCall(customerActiveCall.callId)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              data-testid="customer-accept-call-btn"
            >
              <Phone size={14} /> Nghe máy
            </button>
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void rejectCall(customerActiveCall.callId)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              data-testid="customer-reject-call-btn"
            >
              <PhoneOff size={14} /> Từ chối
            </button>
          </div>
        </div>
      )}

      {/* Staff Incoming Queue Banners */}
      {isStaff &&
        !staffActiveCall &&
        incomingStaffCalls.map((item) => (
          <div
            key={item.callId}
            className="pointer-events-auto rounded-2xl border border-indigo-200 bg-white p-4 shadow-xl"
            data-testid={`staff-incoming-call-${item.callId}`}
          >
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-indigo-100 text-indigo-600">
                <PhoneIncoming size={20} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      item.routingState === 'direct'
                        ? 'bg-indigo-100 text-indigo-700'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {item.routingState === 'direct' ? 'Ưu tiên trực tiếp (15s)' : 'Broadcast đội ngũ'}
                  </span>
                </div>
                <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                  {item.customerDisplayName}
                </p>
                <p className="truncate text-xs text-slate-500">
                  {item.staffContext.ticketNumber ? `${item.staffContext.ticketNumber} · ` : ''}
                  {item.staffContext.subject ?? 'Hỗ trợ khách hàng'}
                </p>
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void acceptStaffIncomingCall(item.callId)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                data-testid="staff-accept-call-btn"
              >
                <Phone size={14} /> Tiếp nhận
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void rejectCall(item.callId)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                data-testid="staff-reject-call-btn"
              >
                <PhoneOff size={14} /> Từ chối
              </button>
            </div>
            {isManagerOrAdmin && overrideCallId === item.callId && (
              <div className="mt-2 space-y-2 border-t border-slate-100 pt-2">
                <input
                  type="text"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Lý do nhận khẩn cấp (>= 5 ký tự)..."
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={busyAction || overrideReason.trim().length < 5}
                  onClick={() => {
                    void acceptStaffIncomingCall(item.callId, {
                      privilegedOverride: true,
                      overrideReason: overrideReason.trim(),
                    })
                    setOverrideCallId(null)
                    setOverrideReason('')
                  }}
                  className="w-full rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  Xác nhận Privileged Override
                </button>
              </div>
            )}
          </div>
        ))}

      {/* Active Call Dock */}
      {showActiveCallCard && activeCallStatus && (
        <div
          className="pointer-events-auto rounded-2xl border border-slate-200 bg-slate-900 p-4 text-white shadow-2xl"
          data-testid="active-voice-call-card"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald-500/20 text-emerald-300">
                <PhoneCall size={19} />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{remotePartyName}</p>
                <p className="truncate text-xs text-slate-300">{contextLabel}</p>
              </div>
            </div>
            {activeCallStatus === 'connected' && (
              <span
                className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-300"
                data-testid="voice-call-timer"
              >
                {formatDuration(activeDurationSec)}
              </span>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
            <span
              className="rounded-md bg-slate-800 px-2 py-0.5 font-medium text-slate-100"
              data-testid="voice-call-status-label"
            >
              {STATUS_LABELS[activeCallStatus]}
            </span>
            {isFallback && (
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-2 py-0.5 text-amber-200">
                <ShieldCheck size={12} /> Hỗ trợ thay thế (Fallback)
              </span>
            )}
            {!isStaff && waitingMusicStatus === 'playing' && (
              <span
                className="inline-flex items-center gap-1 rounded-md bg-indigo-500/25 px-2 py-0.5 text-indigo-200"
                data-testid="waiting-music-playing-badge"
              >
                <Music size={12} /> Đang phát nhạc chờ
              </span>
            )}
          </div>

          {/* Accessible fallback control when browser autoplay policy blocks waiting music */}
          {!isStaff && waitingMusicStatus === 'blocked' && (
            <button
              type="button"
              onClick={resumeWaitingMusic}
              className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-400/40 bg-indigo-500/20 px-3 py-2 text-xs font-semibold text-indigo-100 transition hover:bg-indigo-500/30"
              data-testid="waiting-music-enable-btn"
            >
              <Volume2 size={14} /> Bật nhạc chờ
            </button>
          )}

          {/* Transparent connection diagnostics (distinguishes signaling, PC state, and RTP packets) */}
          <div className="mt-2 rounded-lg bg-slate-800/80 px-2.5 py-1.5 text-[10px] text-slate-400">
            <span>Signaling: {diagnostics.signalingReady ? 'OK' : '…'}</span>
            <span className="mx-1.5">·</span>
            <span>WebRTC: {diagnostics.peerConnectionState}</span>
            {diagnostics.lastProbe && (
              <>
                <span className="mx-1.5">·</span>
                <span>
                  RTP: {diagnostics.lastProbe.probeStatus} ({diagnostics.lastProbe.bytesDelta}B)
                </span>
              </>
            )}
          </div>

          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={toggleMute}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${
                muted
                  ? 'bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                  : 'bg-slate-800 text-slate-100 hover:bg-slate-700'
              }`}
              data-testid="voice-mute-btn"
            >
              {muted ? <MicOff size={14} /> : <Mic size={14} />}
              {muted ? 'Đang tắt mic' : 'Tắt mic'}
            </button>
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void endActiveCall()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              data-testid="voice-end-call-btn"
            >
              <PhoneOff size={14} /> Kết thúc
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
