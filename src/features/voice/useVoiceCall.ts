import { createContext, useContext } from 'react'
import type {
  AgentCallStatusDoc,
  ConnectionDiagnostics,
  CustomerVoiceCallDoc,
  StaffCallRoutingDoc,
  VoiceCallStatus,
} from './types'
import type { WaitingMusicPlaybackStatus } from './waitingMusicController'

export interface VoiceCallContextValue {
  // Common state
  isStaff: boolean
  isManagerOrAdmin: boolean
  busyAction: boolean
  muted: boolean
  error: string | null
  clearError: () => void
  diagnostics: ConnectionDiagnostics
  activeCallId: string | null
  activeCallStatus: VoiceCallStatus | null
  activeDurationSec: number

  // Customer view
  customerActiveCall: CustomerVoiceCallDoc | null
  waitingMusicStatus: WaitingMusicPlaybackStatus
  resumeWaitingMusic: () => void
  startCustomerCall: (
    target: { ticketId: string } | { conversationId: string },
  ) => Promise<void>
  acceptIncomingAgentCall: (callId: string) => Promise<void>

  // Staff view
  agentStatus: AgentCallStatusDoc | null
  agentSessionId: string | null
  agentSessionActive: boolean
  agentLeaseConflict: boolean
  staffActiveCall: StaffCallRoutingDoc | null
  incomingStaffCalls: StaffCallRoutingDoc[]
  enableAgentShift: (forceTakeover?: boolean) => Promise<void>
  disableAgentShift: () => Promise<void>
  toggleAgentAvailability: (accepting: boolean) => Promise<void>
  acceptStaffIncomingCall: (
    callId: string,
    override?: { privilegedOverride: true; overrideReason: string },
  ) => Promise<void>
  initiateStaffOutboundCall: (
    target:
      | { ticketId: string; targetCustomerUid?: string }
      | { conversationId: string; targetCustomerUid?: string },
  ) => Promise<void>

  // Shared actions
  rejectCall: (callId: string) => Promise<void>
  endActiveCall: () => Promise<void>
  toggleMute: () => void
}

export const VoiceCallContext = createContext<VoiceCallContextValue | null>(null)

export function useVoiceCall(): VoiceCallContextValue {
  const ctx = useContext(VoiceCallContext)
  if (!ctx) {
    throw new Error('useVoiceCall phải được sử dụng bên trong VoiceCallProvider.')
  }
  return ctx
}
