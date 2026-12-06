export type VoiceCallStatus =
  | 'requested'
  | 'ringing'
  | 'accepted'
  | 'connecting'
  | 'connected'
  | 'rejected'
  | 'missed'
  | 'failed'
  | 'ended'
  | 'expired'

export type VoiceCallDirection = 'customer_to_agent' | 'agent_to_customer'
export type RoutingStatus = 'queued' | 'ringing' | 'assigned' | 'closed'
export type RoutingState = 'queued' | 'direct' | 'broadcast' | 'outbound' | 'assigned' | 'closed'

export type ApiTimestampLike =
  | string
  | number
  | Date
  | {
      toDate?: () => Date
      toMillis?: () => number
    }

export interface CustomerContextSnapshot {
  contextType: 'ticket' | 'conversation'
  ticketNumber: string | null
  subject: string | null
  category: string | null
  priority: string | null
  ticketStatus: string | null
  conversationChannel: string | null
  conversationStatus: string | null
}

export interface StaffContextSnapshot extends CustomerContextSnapshot {
  originalContextOwnerUid: string | null
  isFallbackCoverage: boolean
}

export interface CustomerVoiceCallDoc {
  callId: string
  direction: VoiceCallDirection
  customerId: string
  customerUid: string
  customerDisplayName: string
  ticketId: string | null
  conversationId: string | null
  customerContext: CustomerContextSnapshot
  callHandlerDisplayName: string | null
  status: VoiceCallStatus
  routingState: RoutingState
  customerMediaConfirmed: boolean
  agentMediaConfirmed: boolean
  createdAt?: ApiTimestampLike | null
  updatedAt?: ApiTimestampLike | null
  expireAt?: ApiTimestampLike | null
  routingExpireAt?: ApiTimestampLike | null
  acceptedAt?: ApiTimestampLike | null
  handshakeExpireAt?: ApiTimestampLike | null
  connectedAt?: ApiTimestampLike | null
  endedAt?: ApiTimestampLike | null
  endedByRole?: 'customer' | 'staff' | 'system' | null
  durationSeconds?: number
  endReason?: string | null
}

export interface StaffCallRoutingDoc {
  callId: string
  direction: VoiceCallDirection
  customerId: string
  customerUid: string
  customerDisplayName: string
  ticketId: string | null
  conversationId: string | null
  staffContext: StaffContextSnapshot
  callStatus: VoiceCallStatus
  routingStatus: RoutingStatus
  routingState: RoutingState
  routingVersion: number
  priorityAgentId: string | null
  eligibleAgentUids: string[]
  rejectedByAgentUids: string[]
  callHandlerUid: string | null
  callHandlerDisplayName: string | null
  acceptedViaPrivilegedOverride?: boolean
  overrideReason?: string | null
  createdAt?: ApiTimestampLike | null
  updatedAt?: ApiTimestampLike | null
  expireAt?: ApiTimestampLike | null
  routingExpireAt?: ApiTimestampLike | null
  acceptedAt?: ApiTimestampLike | null
  handshakeExpireAt?: ApiTimestampLike | null
  connectedAt?: ApiTimestampLike | null
  endedAt?: ApiTimestampLike | null
  durationSeconds?: number
  endReason?: string | null
}

export interface AgentCallStatusDoc {
  agentUid: string
  displayName: string
  isAcceptingCalls: boolean
  currentCallId: string | null
  activeSessionId: string | null
  activePeerId: string | null
  leaseExpireAt?: ApiTimestampLike | null
}

export type MediaProbeStatus =
  | 'rtp_flowing'
  | 'no_delta'
  | 'missing_report'
  | 'counter_reset'
  | 'pc_closed'
  | 'ice_connected_only'

export interface MediaMetricsPayload {
  reportId: string | null
  bytesDelta: number
  packetsDelta: number
  sampleWindowMs: number
  probeStatus: MediaProbeStatus
}

export interface ConnectionDiagnostics {
  signalingReady: boolean
  peerConnectionState: RTCPeerConnectionState | 'none'
  iceConnectionState: RTCIceConnectionState | 'none'
  lastProbe: MediaMetricsPayload | null
}

export interface VoicePeerConfig {
  host?: string
  port?: number
  path?: string
  secure?: boolean
  iceServers: RTCIceServer[]
}
