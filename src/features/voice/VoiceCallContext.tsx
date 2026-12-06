import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { MediaConnection } from 'peerjs'
import { onRealtimeEvent } from '../../lib/realtime'
import { toTimestampMs } from '../../lib/timestamps'
import { useAuth } from '../auth/AuthContext'
import { probeInboundAudioStats } from './mediaStats'
import {
  VoicePeerClient,
  attachMediaConnectionListeners,
  generateSessionId,
  generateValidPeerId,
  parseIncomingPeerMetadata,
  requestMicrophoneStream,
  stopMediaStream,
} from './peerService'
import type {
  AgentCallStatusDoc,
  ConnectionDiagnostics,
  CustomerVoiceCallDoc,
  StaffCallRoutingDoc,
  VoiceCallStatus,
} from './types'
import { VoiceCallContext, type VoiceCallContextValue } from './useVoiceCall'
import { formatVoiceError, voiceApi } from './voiceApi'
import { fetchAuthorizedCustomerWaitingMusic } from './waitingMusicApi'
import {
  WaitingMusicPlayerController,
  shouldPlayCustomerWaitingMusic,
  type WaitingMusicPlaybackStatus,
} from './waitingMusicController'

function isRetryableHandshakeAuthError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return (
    message.includes('HANDSHAKE_EXPIRED_OR_REVOKED') ||
    message.includes('CALLER_NOT_BACKEND_AUTHORIZED')
  )
}

export function VoiceCallProvider({ children }: { children: ReactNode }) {
  const { user, profile } = useAuth()
  const isStaff =
    profile?.role === 'admin' || profile?.role === 'manager' || profile?.role === 'agent'
  const isManagerOrAdmin = profile?.role === 'admin' || profile?.role === 'manager'

  const [busyAction, setBusyAction] = useState(false)
  const [muted, setMuted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [customerActiveCall, setCustomerActiveCall] = useState<CustomerVoiceCallDoc | null>(null)
  const [agentStatus, setAgentStatus] = useState<AgentCallStatusDoc | null>(null)
  const [agentSessionId, setAgentSessionId] = useState<string | null>(null)
  const [agentLeaseConflict, setAgentLeaseConflict] = useState(false)
  const [staffActiveCall, setStaffActiveCall] = useState<StaffCallRoutingDoc | null>(null)
  const [incomingStaffCalls, setIncomingStaffCalls] = useState<StaffCallRoutingDoc[]>([])
  const [activeDurationSec, setActiveDurationSec] = useState(0)
  const [remoteAudioReady, setRemoteAudioReady] = useState(false)
  const [waitingMusicStatus, setWaitingMusicStatus] = useState<WaitingMusicPlaybackStatus>('idle')
  const [diagnostics, setDiagnostics] = useState<ConnectionDiagnostics>({
    signalingReady: false,
    peerConnectionState: 'none',
    iceConnectionState: 'none',
    lastProbe: null,
  })

  // Mutable runtime refs (zero stale closures, StrictMode-safe)
  const actionLockRef = useRef(false)
  const peerClientRef = useRef<VoicePeerClient | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const activeMcRef = useRef<MediaConnection | null>(null)
  const detachMcListenersRef = useRef<(() => void) | null>(null)
  const audioElementRef = useRef<HTMLAudioElement | null>(null)
  const probeAbortRef = useRef<AbortController | null>(null)
  const confirmedCallIdRef = useRef<string | null>(null)
  const dialedAttemptKeyRef = useRef<string | null>(null)
  const currentAttemptIdRef = useRef<string | null>(null)
  const agentSessionIdRef = useRef<string | null>(null)
  const isStaffRef = useRef(isStaff)
  const waitingMusicControllerRef = useRef<WaitingMusicPlayerController | null>(null)

  useEffect(() => {
    isStaffRef.current = isStaff
  }, [isStaff])

  useEffect(() => {
    agentSessionIdRef.current = agentSessionId
  }, [agentSessionId])

  const cleanupMediaConnection = useCallback((stopLocalMic: boolean) => {
    probeAbortRef.current?.abort()
    probeAbortRef.current = null
    detachMcListenersRef.current?.()
    detachMcListenersRef.current = null
    if (activeMcRef.current) {
      try {
        activeMcRef.current.close()
      } catch {
        // ignore
      }
      activeMcRef.current = null
    }
    if (audioElementRef.current) {
      audioElementRef.current.srcObject = null
    }
    if (stopLocalMic) {
      stopMediaStream(localStreamRef.current)
      localStreamRef.current = null
      setMuted(false)
    }
    confirmedCallIdRef.current = null
    dialedAttemptKeyRef.current = null
    currentAttemptIdRef.current = null
    setRemoteAudioReady(false)
    if (stopLocalMic) {
      waitingMusicControllerRef.current?.stop()
    }
    setDiagnostics((prev) => ({
      ...prev,
      peerConnectionState: 'none',
      iceConnectionState: 'none',
      lastProbe: null,
    }))
  }, [])

  const teardownPeerCompletely = useCallback(() => {
    cleanupMediaConnection(true)
    if (peerClientRef.current) {
      peerClientRef.current.destroy()
      peerClientRef.current = null
    }
    setDiagnostics({
      signalingReady: false,
      peerConnectionState: 'none',
      iceConnectionState: 'none',
      lastProbe: null,
    })
  }, [cleanupMediaConnection])

  // Cleanup ONLY local media & PeerJS instance on unmount or user sign-out
  // (never prematurely end an active call on route change or StrictMode unmount)
  useEffect(() => {
    const uid = user?.uid
    const audioEl = audioElementRef.current
    return () => {
      if (!uid) return
      probeAbortRef.current?.abort()
      probeAbortRef.current = null
      detachMcListenersRef.current?.()
      detachMcListenersRef.current = null
      if (activeMcRef.current) {
        try {
          activeMcRef.current.close()
        } catch {
          // ignore
        }
        activeMcRef.current = null
      }
      if (audioEl) {
        audioEl.srcObject = null
      }
      stopMediaStream(localStreamRef.current)
      localStreamRef.current = null
      confirmedCallIdRef.current = null
      dialedAttemptKeyRef.current = null
      currentAttemptIdRef.current = null
      if (peerClientRef.current) {
        peerClientRef.current.destroy()
        peerClientRef.current = null
      }
      if (waitingMusicControllerRef.current) {
        waitingMusicControllerRef.current.destroy()
        waitingMusicControllerRef.current = null
      }
    }
  }, [user?.uid])

  const confirmMediaAfterProbe = useCallback(
    async (callId: string, mc: MediaConnection) => {
      if (confirmedCallIdRef.current === callId) return
      confirmedCallIdRef.current = callId

      probeAbortRef.current?.abort()
      const abortCtrl = new AbortController()
      probeAbortRef.current = abortCtrl

      let metrics = await probeInboundAudioStats(
        mc.peerConnection as RTCPeerConnection | null | undefined,
        { sampleWindowMs: 1500, signal: abortCtrl.signal },
      )
      if (abortCtrl.signal.aborted) return

      // If DTLS/SRTP was still finishing on the first sample window, retry one quick 1500ms probe
      if (metrics.probeStatus === 'no_delta' || metrics.probeStatus === 'missing_report') {
        metrics = await probeInboundAudioStats(
          mc.peerConnection as RTCPeerConnection | null | undefined,
          { sampleWindowMs: 1500, signal: abortCtrl.signal },
        )
        if (abortCtrl.signal.aborted) return
      }

      setDiagnostics((prev) => ({ ...prev, lastProbe: metrics }))
      try {
        await voiceApi.confirmVoiceCallConnected({
          callId,
          ...(isStaffRef.current && agentSessionIdRef.current
            ? { sessionId: agentSessionIdRef.current }
            : {}),
          mediaMetrics: metrics,
        })
      } catch (err) {
        // Allow retry if confirm failed transiently while still connecting
        confirmedCallIdRef.current = null
        setError(formatVoiceError(err))
      }
    },
    [],
  )

  const bindActiveMediaConnection = useCallback(
    (callId: string, attemptId: string, mc: MediaConnection) => {
      cleanupMediaConnection(false)
      activeMcRef.current = mc
      currentAttemptIdRef.current = attemptId

      let retriedThisAttempt = false
      const triggerAttemptRetryIfPossible = async () => {
        if (retriedThisAttempt) return
        retriedThisAttempt = true
        try {
          await voiceApi.retryVoiceCallHandshake({
            callId,
            failedAttemptId: attemptId,
            ...(isStaffRef.current && agentSessionIdRef.current
              ? { sessionId: agentSessionIdRef.current }
              : {}),
          })
        } catch {
          // Call may already be connected or closed
        }
      }

      detachMcListenersRef.current = attachMediaConnectionListeners(mc, {
        onRemoteStream: (remoteStream) => {
          if (audioElementRef.current) {
            audioElementRef.current.srcObject = remoteStream
            void audioElementRef.current
              .play()
              .then(() => {
                // Customer can now hear the remote agent stream -> stop waiting music immediately
                if (!isStaffRef.current) {
                  waitingMusicControllerRef.current?.stop()
                  setRemoteAudioReady(true)
                }
              })
              .catch(() => undefined)
          }
          void confirmMediaAfterProbe(callId, mc)
        },
        onIceStateChanged: (iceState) => {
          setDiagnostics((prev) => ({ ...prev, iceConnectionState: iceState }))
          if (iceState === 'connected' || iceState === 'completed') {
            void confirmMediaAfterProbe(callId, mc)
          } else if (iceState === 'failed') {
            void triggerAttemptRetryIfPossible()
          }
        },
        onConnectionStateChanged: (pcState) => {
          setDiagnostics((prev) => ({ ...prev, peerConnectionState: pcState }))
          if (pcState === 'connected') {
            void confirmMediaAfterProbe(callId, mc)
          } else if (pcState === 'failed') {
            void triggerAttemptRetryIfPossible()
          }
        },
        onClose: () => {
          setDiagnostics((prev) => ({ ...prev, peerConnectionState: 'closed' }))
        },
        onError: (err) => {
          setError(formatVoiceError(err))
          void triggerAttemptRetryIfPossible()
        },
      })
    },
    [cleanupMediaConnection, confirmMediaAfterProbe],
  )

  /**
   * Callee handler for `peer.on('call')`: ALWAYS authenticates with backend
   * `authorizeIncomingPeerConnection` BEFORE calling `mc.answer(localStream)`.
   */
  const handleIncomingPeerCall = useCallback(
    async (mc: MediaConnection) => {
      const meta = parseIncomingPeerMetadata(mc.metadata)
      const client = peerClientRef.current
      if (!meta || !client) {
        try {
          mc.close()
        } catch {
          // ignore
        }
        return
      }

      try {
        const peerConnectionId = mc.connectionId || `mc_${Date.now()}`
        await voiceApi.authorizeIncomingPeerConnection({
          callId: meta.callId,
          attemptId: meta.attemptId,
          callerPeerId: mc.peer,
          calleePeerId: client.peerId,
          peerConnectionId,
          ...(isStaffRef.current && agentSessionIdRef.current
            ? { calleeSessionId: agentSessionIdRef.current }
            : {}),
        })

        let stream = localStreamRef.current
        if (!stream || stream.getTracks().every((t) => t.readyState === 'ended')) {
          stream = await requestMicrophoneStream()
          localStreamRef.current = stream
        }

        bindActiveMediaConnection(meta.callId, meta.attemptId, mc)
        mc.answer(stream)
      } catch (err) {
        try {
          mc.close()
        } catch {
          // ignore
        }
        if (isRetryableHandshakeAuthError(err)) {
          try {
            const retryRes = await voiceApi.retryVoiceCallHandshake({
              callId: meta.callId,
              failedAttemptId: meta.attemptId,
              ...(isStaffRef.current && agentSessionIdRef.current
                ? { sessionId: agentSessionIdRef.current }
                : {}),
            })
            if (retryRes.retryAllowed) {
              // Attempt #2 has been issued cleanly; suppress transient error banner
              return
            }
          } catch {
            // Fall through to report formatted error if retry itself cannot proceed
          }
        }
        setError(formatVoiceError(err))
      }
    },
    [bindActiveMediaConnection],
  )

  const ensurePeerClientOpen = useCallback(
    async (prefix: string, reuseExisting: boolean): Promise<VoicePeerClient> => {
      if (reuseExisting && peerClientRef.current && peerClientRef.current.isOpen) {
        return peerClientRef.current
      }
      if (peerClientRef.current) {
        peerClientRef.current.destroy()
        peerClientRef.current = null
      }
      const peerId = generateValidPeerId(prefix)
      const client = new VoicePeerClient(peerId)
      peerClientRef.current = client
      await client.open({
        onIncomingCall: (mc) => {
          void handleIncomingPeerCall(mc)
        },
        onDisconnected: () => {
          setDiagnostics((prev) => ({ ...prev, signalingReady: false }))
        },
        onError: (err) => {
          setError(formatVoiceError(err))
        },
      })
      setDiagnostics((prev) => ({ ...prev, signalingReady: true }))
      return client
    },
    [handleIncomingPeerCall],
  )

  // --- Socket.IO + PostgreSQL Realtime Subscriptions ---

  const syncVoiceState = useCallback(async () => {
    if (!user || !profile) return
    try {
      const state = await voiceApi.getVoiceState()
      if (profile.role === 'customer') {
        const nextCall = state.customerActiveCall ?? null
        if (!nextCall) {
          setCustomerActiveCall(null)
          cleanupMediaConnection(true)
          if (peerClientRef.current) {
            peerClientRef.current.destroy()
            peerClientRef.current = null
            setDiagnostics((prev) => ({ ...prev, signalingReady: false }))
          }
          return
        }
        setCustomerActiveCall(nextCall)
        return
      }

      const nextStatus = state.agentStatus ?? null
      setAgentStatus(nextStatus)
      if (
        nextStatus &&
        agentSessionIdRef.current &&
        nextStatus.activeSessionId &&
        nextStatus.activeSessionId !== agentSessionIdRef.current
      ) {
        setAgentSessionId(null)
        setAgentLeaseConflict(true)
        teardownPeerCompletely()
        setError('Phiên trực thoại đã chuyển sang tab khác.')
      }

      setIncomingStaffCalls(state.incomingCalls ?? [])

      const nextStaffCall = state.staffActiveCall ?? null
      if (!nextStaffCall) {
        setStaffActiveCall(null)
        cleanupMediaConnection(true)
      } else {
        setStaffActiveCall(nextStaffCall)
      }
    } catch (err) {
      setError(formatVoiceError(err))
    }
  }, [user, profile, cleanupMediaConnection, teardownPeerCompletely])

  useEffect(() => {
    if (!user || !profile) return
    let active = true
    const run = () => {
      if (active) void syncVoiceState()
    }
    run()
    const unsubscribe = onRealtimeEvent('voice:state_changed', run)
    const fallbackPoll = setInterval(run, 4_000)
    return () => {
      active = false
      unsubscribe()
      clearInterval(fallbackPoll)
    }
  }, [user, profile, syncVoiceState])

  // 3. Automatic Caller WebRTC Dial when status enters `accepted` (both Customer inbound & Staff outbound)
  const callerCallId = !isStaff
    ? customerActiveCall?.direction === 'customer_to_agent' &&
      customerActiveCall.status === 'accepted'
      ? customerActiveCall.callId
      : null
    : staffActiveCall?.direction === 'agent_to_customer' &&
        staffActiveCall.callStatus === 'accepted'
      ? staffActiveCall.callId
      : null
  const callerHandshakeExpireMs = !isStaff
    ? (toTimestampMs(customerActiveCall?.handshakeExpireAt) ?? 0)
    : (toTimestampMs(staffActiveCall?.handshakeExpireAt) ??
        toTimestampMs(staffActiveCall?.acceptedAt) ??
        0)

  useEffect(() => {
    if (!callerCallId) return
    const client = peerClientRef.current
    if (!client || !client.isOpen) return

    const isCustomerCaller = !isStaff
    const callId = callerCallId
    let cancelled = false

    const runCallerHandshake = async () => {
      let claimedAttemptKey: string | null = null
      let fetchedAttemptId: string | null = null
      try {
        const creds = isCustomerCaller
          ? await voiceApi.getCustomerHandshakeCredentials({ callId })
          : await voiceApi.getAgentPeerCredentials({
              callId,
              sessionId: agentSessionIdRef.current ?? '',
            })
        if (cancelled) return
        fetchedAttemptId = creds.attemptId

        const attemptKey = `${callId}:${creds.attemptId}`
        if (dialedAttemptKeyRef.current === attemptKey) return
        dialedAttemptKeyRef.current = attemptKey
        claimedAttemptKey = attemptKey

        const auth = await voiceApi.authorizeOutgoingPeerCall({
          callId,
          attemptId: creds.attemptId,
          callerPeerId: client.peerId,
          ...(isCustomerCaller
            ? {}
            : agentSessionIdRef.current
              ? { callerSessionId: agentSessionIdRef.current }
              : {}),
        })
        if (cancelled) {
          if (dialedAttemptKeyRef.current === claimedAttemptKey) {
            dialedAttemptKeyRef.current = null
          }
          return
        }

        let stream = localStreamRef.current
        if (!stream || stream.getTracks().every((t) => t.readyState === 'ended')) {
          stream = await requestMicrophoneStream()
          localStreamRef.current = stream
        }

        const mc = client.call(auth.remotePeerId, stream, {
          callId,
          attemptId: creds.attemptId,
        })
        bindActiveMediaConnection(callId, creds.attemptId, mc)
      } catch (err) {
        if (claimedAttemptKey && dialedAttemptKeyRef.current === claimedAttemptKey) {
          dialedAttemptKeyRef.current = null
        }
        if (!cancelled && fetchedAttemptId && isRetryableHandshakeAuthError(err)) {
          try {
            const retryRes = await voiceApi.retryVoiceCallHandshake({
              callId,
              failedAttemptId: fetchedAttemptId,
              ...(isCustomerCaller
                ? {}
                : agentSessionIdRef.current
                  ? { sessionId: agentSessionIdRef.current }
                  : {}),
            })
            if (retryRes.retryAllowed) {
              return
            }
          } catch {
            // Fall through to report formatted error
          }
        }
        if (!cancelled) {
          setError(formatVoiceError(err))
        }
      }
    }

    void runCallerHandshake()
    return () => {
      cancelled = true
    }
  }, [isStaff, callerCallId, callerHandshakeExpireMs, bindActiveMediaConnection])

  // 4. Customer 15-second Direct Fallback Client Fast-Path Timer
  useEffect(() => {
    if (
      isStaff ||
      !customerActiveCall ||
      customerActiveCall.status !== 'ringing' ||
      customerActiveCall.routingState !== 'direct'
    ) {
      return
    }
    const expireMs = toTimestampMs(customerActiveCall.routingExpireAt)
    if (!expireMs) return
    const delayMs = Math.max(300, expireMs - Date.now() + 300)
    const callId = customerActiveCall.callId
    const timer = setTimeout(() => {
      void voiceApi.triggerDirectRoutingFallback({ callId }).catch(() => undefined)
    }, delayMs)
    return () => clearTimeout(timer)
  }, [isStaff, customerActiveCall])

  // 5. Staff 20s Session Lease Heartbeat
  useEffect(() => {
    if (!isStaff || !agentSessionId) return
    const interval = setInterval(() => {
      void voiceApi.pingAgentHeartbeat({ sessionId: agentSessionId }).catch((err) => {
        setAgentSessionId(null)
        setAgentLeaseConflict(true)
        teardownPeerCompletely()
        setError(formatVoiceError(err))
      })
    }, 20_000)
    return () => clearInterval(interval)
  }, [isStaff, agentSessionId, teardownPeerCompletely])

  // 6. Active Connected Call 20s Heartbeat + Live Duration Counter
  const activeCallId = isStaff
    ? (staffActiveCall?.callId ?? null)
    : (customerActiveCall?.callId ?? null)
  const activeCallStatus: VoiceCallStatus | null = isStaff
    ? (staffActiveCall?.callStatus ?? null)
    : (customerActiveCall?.status ?? null)
  const connectedAtMs = isStaff
    ? toTimestampMs(staffActiveCall?.connectedAt)
    : toTimestampMs(customerActiveCall?.connectedAt)

  useEffect(() => {
    if (!activeCallId || activeCallStatus !== 'connected') return
    const hbInterval = setInterval(() => {
      void voiceApi
        .pingVoiceCallHeartbeat({
          callId: activeCallId,
          ...(isStaff && agentSessionIdRef.current
            ? { sessionId: agentSessionIdRef.current }
            : {}),
        })
        .catch(() => undefined)
    }, 20_000)
    const clockInterval = setInterval(() => {
      if (connectedAtMs) {
        setActiveDurationSec(Math.max(0, Math.floor((Date.now() - connectedAtMs) / 1000)))
      }
    }, 1000)
    return () => {
      clearInterval(hbInterval)
      clearInterval(clockInterval)
    }
  }, [activeCallId, activeCallStatus, connectedAtMs, isStaff])

  // 7. Customer-side Waiting Music Lifecycle (strictly Customer caller while waiting for connection)
  const customerWaitingCallId = customerActiveCall?.callId ?? null
  const customerWaitingDirection = customerActiveCall?.direction ?? null
  const customerWaitingStatus = customerActiveCall?.status ?? null
  const shouldPlayWaitingMusic = shouldPlayCustomerWaitingMusic({
    isStaff,
    callId: customerWaitingCallId,
    direction: customerWaitingDirection,
    status: customerWaitingStatus,
    remoteAudioReady,
  })

  useEffect(() => {
    if (!shouldPlayWaitingMusic || !customerWaitingCallId) {
      waitingMusicControllerRef.current?.stop()
      return
    }
    if (!waitingMusicControllerRef.current) {
      waitingMusicControllerRef.current = new WaitingMusicPlayerController({
        onStatusChange: (nextStatus) => {
          setWaitingMusicStatus(nextStatus)
        },
      })
    }
    void waitingMusicControllerRef.current.startForCall(customerWaitingCallId, async (callId) => {
      const { url } = await fetchAuthorizedCustomerWaitingMusic(callId)
      return url
    })
  }, [shouldPlayWaitingMusic, customerWaitingCallId])

  const resumeWaitingMusic = useCallback(() => {
    void waitingMusicControllerRef.current?.resumeFromUserGesture()
  }, [])

  // --- Public Actions (all double-click guarded via actionLockRef) ---

  const runGuardedAction = useCallback(async (work: () => Promise<void>) => {
    if (actionLockRef.current) return
    actionLockRef.current = true
    setBusyAction(true)
    setError(null)
    try {
      await work()
    } catch (err) {
      setError(formatVoiceError(err))
    } finally {
      actionLockRef.current = false
      setBusyAction(false)
    }
  }, [])

  const startCustomerCall = useCallback(
    async (target: { ticketId: string } | { conversationId: string }) => {
      await runGuardedAction(async () => {
        const stream = await requestMicrophoneStream()
        localStreamRef.current = stream
        try {
          const client = await ensurePeerClientOpen('cust', false)
          await voiceApi.requestCustomerVoiceCall({
            ...target,
            customerPeerId: client.peerId,
          })
        } catch (err) {
          stopMediaStream(stream)
          localStreamRef.current = null
          teardownPeerCompletely()
          throw err
        }
      })
    },
    [runGuardedAction, ensurePeerClientOpen, teardownPeerCompletely],
  )

  const acceptIncomingAgentCall = useCallback(
    async (callId: string) => {
      await runGuardedAction(async () => {
        const stream = await requestMicrophoneStream()
        localStreamRef.current = stream
        try {
          const client = await ensurePeerClientOpen('cust', false)
          await voiceApi.acceptIncomingAgentVoiceCall({
            callId,
            customerPeerId: client.peerId,
          })
        } catch (err) {
          stopMediaStream(stream)
          localStreamRef.current = null
          teardownPeerCompletely()
          throw err
        }
      })
    },
    [runGuardedAction, ensurePeerClientOpen, teardownPeerCompletely],
  )

  const enableAgentShift = useCallback(
    async (forceTakeover = false) => {
      await runGuardedAction(async () => {
        const nextSessionId = generateSessionId()
        const client = await ensurePeerClientOpen('agent', false)
        const lease = await voiceApi.acquireAgentTabSessionLease({
          sessionId: nextSessionId,
          activePeerId: client.peerId,
          forceTakeover,
        })
        if (lease.conflict && !lease.acquired) {
          client.destroy()
          peerClientRef.current = null
          setDiagnostics((prev) => ({ ...prev, signalingReady: false }))
          setAgentLeaseConflict(true)
          return
        }
        setAgentLeaseConflict(false)
        agentSessionIdRef.current = nextSessionId
        await voiceApi.setAgentCallAvailability({
          isAcceptingCalls: true,
          sessionId: nextSessionId,
        })
        setAgentSessionId(nextSessionId)
      })
    },
    [runGuardedAction, ensurePeerClientOpen],
  )

  const disableAgentShift = useCallback(async () => {
    await runGuardedAction(async () => {
      const sid = agentSessionIdRef.current
      if (sid) {
        await voiceApi.setAgentCallAvailability({ isAcceptingCalls: false, sessionId: sid })
      }
      setAgentSessionId(null)
      agentSessionIdRef.current = null
      teardownPeerCompletely()
    })
  }, [runGuardedAction, teardownPeerCompletely])

  const toggleAgentAvailability = useCallback(
    async (accepting: boolean) => {
      if (accepting && !agentSessionIdRef.current) {
        await enableAgentShift(false)
        return
      }
      await runGuardedAction(async () => {
        const sid = agentSessionIdRef.current
        if (!sid) {
          throw new Error('AGENT_SESSION_LEASE_NOT_FOUND')
        }
        await voiceApi.setAgentCallAvailability({ isAcceptingCalls: accepting, sessionId: sid })
      })
    },
    [enableAgentShift, runGuardedAction],
  )

  const acceptStaffIncomingCall = useCallback(
    async (
      callId: string,
      override?: { privilegedOverride: true; overrideReason: string },
    ) => {
      await runGuardedAction(async () => {
        const sid = agentSessionIdRef.current
        const client = peerClientRef.current
        if (!sid || !client || !client.isOpen) {
          throw new Error('AGENT_SESSION_LEASE_NOT_FOUND')
        }
        const stream = await requestMicrophoneStream()
        localStreamRef.current = stream
        try {
          await voiceApi.acceptCustomerVoiceCall({
            callId,
            sessionId: sid,
            agentPeerId: client.peerId,
            ...(override ?? {}),
          })
        } catch (err) {
          stopMediaStream(stream)
          localStreamRef.current = null
          throw err
        }
      })
    },
    [runGuardedAction],
  )

  const initiateStaffOutboundCall = useCallback(
    async (
      target:
        | { ticketId: string; targetCustomerUid?: string }
        | { conversationId: string; targetCustomerUid?: string },
    ) => {
      await runGuardedAction(async () => {
        let sid = agentSessionIdRef.current
        let client = peerClientRef.current
        if (!sid || !client || !client.isOpen) {
          const nextSessionId = generateSessionId()
          client = await ensurePeerClientOpen('agent', false)
          const lease = await voiceApi.acquireAgentTabSessionLease({
            sessionId: nextSessionId,
            activePeerId: client.peerId,
            forceTakeover: false,
          })
          if (lease.conflict && !lease.acquired) {
            client.destroy()
            peerClientRef.current = null
            setAgentLeaseConflict(true)
            throw new Error('AGENT_SESSION_LEASE_MISMATCH')
          }
          sid = nextSessionId
          setAgentSessionId(nextSessionId)
          agentSessionIdRef.current = nextSessionId
        }
        const stream = await requestMicrophoneStream()
        localStreamRef.current = stream
        try {
          const basePayload =
            'ticketId' in target
              ? { ticketId: target.ticketId }
              : { conversationId: target.conversationId }
          await voiceApi.initiateAgentVoiceCall({
            ...basePayload,
            ...(target.targetCustomerUid ? { targetCustomerUid: target.targetCustomerUid } : {}),
            sessionId: sid,
            agentPeerId: client.peerId,
          })
        } catch (err) {
          stopMediaStream(stream)
          localStreamRef.current = null
          throw err
        }
      })
    },
    [runGuardedAction, ensurePeerClientOpen],
  )

  const rejectCall = useCallback(
    async (callId: string) => {
      await runGuardedAction(async () => {
        await voiceApi.rejectVoiceCall({
          callId,
          ...(isStaffRef.current && agentSessionIdRef.current
            ? { sessionId: agentSessionIdRef.current }
            : {}),
        })
      })
    },
    [runGuardedAction],
  )

  const endActiveCall = useCallback(async () => {
    const targetCallId = activeCallId
    if (!targetCallId) return
    await runGuardedAction(async () => {
      waitingMusicControllerRef.current?.stop()
      cleanupMediaConnection(true)
      await voiceApi.endVoiceCall({
        callId: targetCallId,
        ...(isStaffRef.current && agentSessionIdRef.current
          ? { sessionId: agentSessionIdRef.current }
          : {}),
      })
    })
  }, [activeCallId, cleanupMediaConnection, runGuardedAction])

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current
    if (!stream) return
    const nextMuted = !muted
    for (const track of stream.getAudioTracks()) {
      track.enabled = !nextMuted
    }
    setMuted(nextMuted)
  }, [muted])

  const clearError = useCallback(() => setError(null), [])

  const value = useMemo<VoiceCallContextValue>(
    () => ({
      isStaff,
      isManagerOrAdmin,
      busyAction,
      muted,
      error,
      clearError,
      diagnostics,
      activeCallId,
      activeCallStatus,
      activeDurationSec: activeCallStatus === 'connected' ? activeDurationSec : 0,
      customerActiveCall,
      waitingMusicStatus,
      resumeWaitingMusic,
      startCustomerCall,
      acceptIncomingAgentCall,
      agentStatus,
      agentSessionId,
      agentSessionActive: Boolean(agentSessionId),
      agentLeaseConflict,
      staffActiveCall,
      incomingStaffCalls,
      enableAgentShift,
      disableAgentShift,
      toggleAgentAvailability,
      acceptStaffIncomingCall,
      initiateStaffOutboundCall,
      rejectCall,
      endActiveCall,
      toggleMute,
    }),
    [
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
      startCustomerCall,
      acceptIncomingAgentCall,
      agentStatus,
      agentSessionId,
      agentLeaseConflict,
      staffActiveCall,
      incomingStaffCalls,
      enableAgentShift,
      disableAgentShift,
      toggleAgentAvailability,
      acceptStaffIncomingCall,
      initiateStaffOutboundCall,
      rejectCall,
      endActiveCall,
      toggleMute,
    ],
  )

  return (
    <VoiceCallContext.Provider value={value}>
      {children}
      {/* Hidden audio sink for remote WebRTC audio stream */}
      <audio ref={audioElementRef} autoPlay playsInline className="hidden" />
    </VoiceCallContext.Provider>
  )
}
