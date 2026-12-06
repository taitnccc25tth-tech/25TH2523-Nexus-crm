import { apiGet, apiPost } from '../../lib/api'
import type {
  AgentCallStatusDoc,
  CustomerVoiceCallDoc,
  MediaMetricsPayload,
  RoutingState,
  StaffCallRoutingDoc,
  VoiceCallStatus,
} from './types'

export interface VoiceStateResponse {
  role: string
  customerActiveCall?: CustomerVoiceCallDoc | null
  agentStatus?: AgentCallStatusDoc | null
  incomingCalls?: StaffCallRoutingDoc[]
  staffActiveCall?: StaffCallRoutingDoc | null
}

export const voiceApi = {
  getVoiceState() {
    return apiGet<VoiceStateResponse>('/api/voice/state')
  },

  requestCustomerVoiceCall(
    input:
      | { ticketId: string; customerPeerId: string }
      | { conversationId: string; customerPeerId: string },
  ) {
    return apiPost<{
      callId: string
      status: VoiceCallStatus
      routingState: RoutingState
      expireAtMs: number
    }>('/api/voice/request-customer-call', input)
  },

  acceptCustomerVoiceCall(input: {
    callId: string
    sessionId: string
    agentPeerId: string
    privilegedOverride?: boolean
    overrideReason?: string
  }) {
    return apiPost<{
      callId: string
      status: 'accepted'
      attemptId: string
      handshakeExpireAtMs: number
      ticketAutoAssigned: boolean
    }>('/api/voice/accept-customer-call', input)
  },

  initiateAgentVoiceCall(
    input:
      | { ticketId: string; sessionId: string; agentPeerId: string; targetCustomerUid?: string }
      | {
          conversationId: string
          sessionId: string
          agentPeerId: string
          targetCustomerUid?: string
        },
  ) {
    return apiPost<{
      callId: string
      status: 'ringing'
      expireAtMs: number
      targetCustomerUid: string
    }>('/api/voice/initiate-agent-call', input)
  },

  acceptIncomingAgentVoiceCall(input: { callId: string; customerPeerId: string }) {
    return apiPost<{
      callId: string
      status: 'accepted'
      attemptId: string
      handshakeExpireAtMs: number
    }>('/api/voice/accept-incoming-agent-call', input)
  },

  getCustomerHandshakeCredentials(input: { callId: string }) {
    return apiPost<{
      callId: string
      attemptId: string
      attemptNumber: number
      attemptExpireAtMs: number
    }>('/api/voice/customer-handshake-credentials', input)
  },

  getAgentPeerCredentials(input: { callId: string; sessionId: string }) {
    return apiPost<{
      callId: string
      attemptId: string
      attemptNumber: number
      attemptExpireAtMs: number
    }>('/api/voice/agent-peer-credentials', input)
  },

  authorizeOutgoingPeerCall(input: {
    callId: string
    attemptId: string
    callerPeerId: string
    callerSessionId?: string
  }) {
    return apiPost<{
      authorized: true
      callId: string
      attemptId: string
      remotePeerId: string
      authorizationExpireAtMs: number
    }>('/api/voice/authorize-outgoing-peer-call', input)
  },

  authorizeIncomingPeerConnection(input: {
    callId: string
    attemptId: string
    callerPeerId: string
    calleePeerId: string
    peerConnectionId: string
    calleeSessionId?: string
  }) {
    return apiPost<{ authorized: true; callId: string; attemptId: string }>(
      '/api/voice/authorize-incoming-peer-connection',
      input,
    )
  },

  retryVoiceCallHandshake(input: {
    callId: string
    failedAttemptId: string
    sessionId?: string
  }) {
    return apiPost<{
      retryAllowed: boolean
      status: VoiceCallStatus
      attemptNumber?: number
      attemptId?: string
      attemptExpireAtMs?: number
    }>('/api/voice/retry-handshake', input)
  },

  confirmVoiceCallConnected(input: {
    callId: string
    sessionId?: string
    mediaMetrics: MediaMetricsPayload
  }) {
    return apiPost<{
      callId: string
      status: VoiceCallStatus
      customerMediaConfirmed: boolean
      agentMediaConfirmed: boolean
      alreadyConfirmed: boolean
    }>('/api/voice/confirm-connected', input)
  },

  pingVoiceCallHeartbeat(input: { callId: string; sessionId?: string }) {
    return apiPost<{ ok: true; serverNowMs: number }>('/api/voice/heartbeat', input)
  },

  rejectVoiceCall(input: { callId: string; sessionId?: string }) {
    return apiPost<{ callId: string; status: VoiceCallStatus; fallbackBroadcasted: boolean }>(
      '/api/voice/reject',
      input,
    )
  },

  endVoiceCall(input: {
    callId: string
    reason?:
      | 'customer_hangup'
      | 'agent_hangup'
      | 'cancelled_before_answer'
      | 'network_interrupted'
      | 'media_error'
      | 'admin_terminated'
    sessionId?: string
  }) {
    return apiPost<{
      callId: string
      status: VoiceCallStatus
      endReason: string
      durationSeconds: number
      alreadyEnded: boolean
    }>('/api/voice/end', input)
  },

  triggerDirectRoutingFallback(input: { callId: string }) {
    return apiPost<{
      callId: string
      status: VoiceCallStatus | null
      routingState: RoutingState | null
      eligibleCount: number
    }>('/api/voice/trigger-direct-fallback', input)
  },

  acquireAgentTabSessionLease(input: {
    sessionId: string
    activePeerId: string
    forceTakeover?: boolean
  }) {
    return apiPost<{ acquired: boolean; conflict: boolean; leaseExpireAtMs: number }>(
      '/api/voice/agent-lease',
      input,
    )
  },

  setAgentCallAvailability(input: { isAcceptingCalls: boolean; sessionId: string }) {
    return apiPost<{
      isAcceptingCalls: boolean
      availabilityEpoch: number
      outboxEventId: string | null
    }>('/api/voice/agent-availability', input)
  },

  pingAgentHeartbeat(input: { sessionId: string }) {
    return apiPost<{ ok: true; leaseExpireAtMs: number }>('/api/voice/agent-heartbeat', input)
  },
}

export { formatVoiceError } from './errorFormatting'
