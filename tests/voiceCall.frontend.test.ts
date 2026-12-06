import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computeInboundAudioDelta,
  probeInboundAudioStats,
  type InboundAudioSample,
} from '../src/features/voice/mediaStats.ts'
import {
  VoicePeerClient,
  attachMediaConnectionListeners,
  generateSessionId,
  generateValidPeerId,
  parseIncomingPeerMetadata,
  requestMicrophoneStream,
  resolveVoicePeerConfig,
  stopMediaStream,
} from '../src/features/voice/peerService.ts'
import { formatVoiceError } from '../src/features/voice/errorFormatting.ts'

const PEER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{6,126}[A-Za-z0-9]$/

function createMockRtcStatsReport(entries: Array<Record<string, unknown>>): RTCStatsReport {
  const map = new Map<string, Record<string, unknown>>()
  for (const entry of entries) {
    map.set(String(entry.id), entry)
  }
  return map as unknown as RTCStatsReport
}

class FakeEventTarget {
  private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>()

  on(event: string, fn: (...args: unknown[]) => void) {
    const set = this.listeners.get(event) ?? new Set()
    set.add(fn)
    this.listeners.set(event, set)
  }

  off(event: string, fn: (...args: unknown[]) => void) {
    this.listeners.get(event)?.delete(fn)
  }

  addEventListener(event: string, fn: (...args: unknown[]) => void) {
    this.on(event, fn)
  }

  removeEventListener(event: string, fn: (...args: unknown[]) => void) {
    this.off(event, fn)
  }

  emit(event: string, ...args: unknown[]) {
    for (const fn of this.listeners.get(event) ?? []) {
      fn(...args)
    }
  }

  listenerCount(event: string): number {
    return this.listeners.get(event)?.size ?? 0
  }
}

function toSampleMap(list: InboundAudioSample[]): Map<string, InboundAudioSample> {
  return new Map(list.map((item) => [item.reportId, item]))
}

test('L4-1: computeInboundAudioDelta handles rtp_flowing, no_delta, missing_report, counter_reset and report.id matching', () => {
  // 1) rtp_flowing — matches strictly by report.id even when multiple inbound-rtp reports exist
  const s1 = toSampleMap([
    { reportId: 'RTCInboundRTPAudioStream_1', bytesReceived: 1200, packetsReceived: 15 },
    { reportId: 'RTCInboundRTPAudioStream_2', bytesReceived: 500, packetsReceived: 4 },
  ])
  const s2 = toSampleMap([
    { reportId: 'RTCInboundRTPAudioStream_1', bytesReceived: 1200, packetsReceived: 15 },
    { reportId: 'RTCInboundRTPAudioStream_2', bytesReceived: 3500, packetsReceived: 34 },
  ])
  const flowing = computeInboundAudioDelta(s1, s2, 1500)
  assert.equal(flowing.probeStatus, 'rtp_flowing')
  assert.equal(flowing.reportId, 'RTCInboundRTPAudioStream_2')
  assert.equal(flowing.bytesDelta, 3000)
  assert.equal(flowing.packetsDelta, 30)
  assert.equal(flowing.sampleWindowMs, 1500)

  // 2) no_delta — counters stayed static across sample window
  const flat = computeInboundAudioDelta(
    toSampleMap([{ reportId: 'rtp-a', bytesReceived: 800, packetsReceived: 10 }]),
    toSampleMap([{ reportId: 'rtp-a', bytesReceived: 800, packetsReceived: 10 }]),
    1500,
  )
  assert.equal(flat.probeStatus, 'no_delta')
  assert.equal(flat.reportId, 'rtp-a')
  assert.equal(flat.bytesDelta, 0)
  assert.equal(flat.packetsDelta, 0)

  // 3) counter_reset — bytes or packets decreased (ICE restart / SSRC reset)
  const reset = computeInboundAudioDelta(
    toSampleMap([{ reportId: 'rtp-a', bytesReceived: 5000, packetsReceived: 50 }]),
    toSampleMap([{ reportId: 'rtp-a', bytesReceived: 400, packetsReceived: 4 }]),
    1500,
  )
  assert.equal(reset.probeStatus, 'counter_reset')
  assert.equal(reset.reportId, 'rtp-a')
  assert.equal(reset.bytesDelta, 0)
  assert.equal(reset.packetsDelta, 0)

  // 4) New report appearing during sample window NEVER cross-subtracts unrelated report.id
  const appeared = computeInboundAudioDelta(
    toSampleMap([{ reportId: 'rtp-old', bytesReceived: 5000, packetsReceived: 50 }]),
    toSampleMap([{ reportId: 'rtp-new', bytesReceived: 1200, packetsReceived: 12 }]),
    1500,
  )
  assert.equal(appeared.probeStatus, 'rtp_flowing')
  assert.equal(appeared.reportId, 'rtp-new')
  assert.equal(appeared.bytesDelta, 1200)
  assert.equal(appeared.packetsDelta, 12)

  // 5) missing_report — sample2 has no inbound-rtp audio reports at all
  const empty = computeInboundAudioDelta(toSampleMap([]), toSampleMap([]), 1500)
  assert.equal(empty.probeStatus, 'missing_report')
  assert.equal(empty.reportId, null)
  assert.equal(empty.bytesDelta, 0)
})

test('L4-2: probeInboundAudioStats takes 2 samples, handles pc_closed before & during window, and respects AbortSignal', async () => {
  // 1) null / already closed PC -> immediate pc_closed
  const nullRes = await probeInboundAudioStats(null, { sampleWindowMs: 20 })
  assert.equal(nullRes.probeStatus, 'pc_closed')

  const closedPc = {
    connectionState: 'closed',
    signalingState: 'closed',
    async getStats() {
      throw new Error('should not call getStats on closed PC')
    },
  } as unknown as RTCPeerConnection
  const closedRes = await probeInboundAudioStats(closedPc, { sampleWindowMs: 20 })
  assert.equal(closedRes.probeStatus, 'pc_closed')

  // 2) Healthy 2-sample probe filters strictly for inbound-rtp + kind==='audio' (ignores video & outbound)
  let callCount = 0
  const healthyPc = {
    connectionState: 'connected',
    signalingState: 'stable',
    async getStats() {
      callCount += 1
      return createMockRtcStatsReport([
        { id: 'out-audio', type: 'outbound-rtp', kind: 'audio', bytesSent: callCount * 1000 },
        { id: 'in-video', type: 'inbound-rtp', kind: 'video', bytesReceived: callCount * 5000, packetsReceived: callCount * 50 },
        { id: 'in-audio-1', type: 'inbound-rtp', kind: 'audio', bytesReceived: callCount * 1600, packetsReceived: callCount * 20 },
      ])
    },
  } as unknown as RTCPeerConnection

  const res = await probeInboundAudioStats(healthyPc, { sampleWindowMs: 25 })
  assert.equal(callCount, 2)
  assert.equal(res.probeStatus, 'rtp_flowing')
  assert.equal(res.reportId, 'in-audio-1')
  assert.equal(res.bytesDelta, 1600)
  assert.equal(res.packetsDelta, 20)

  // 3) PC closes mid-window -> returns pc_closed safely without throwing
  const closingPc: {
    connectionState: RTCPeerConnectionState
    signalingState: RTCSignalingState
    getStats: () => Promise<RTCStatsReport>
  } = {
    connectionState: 'connected',
    signalingState: 'stable',
    async getStats() {
      closingPc.connectionState = 'closed'
      return createMockRtcStatsReport([
        { id: 'in-audio-1', type: 'inbound-rtp', kind: 'audio', bytesReceived: 100, packetsReceived: 2 },
      ])
    },
  }
  const midCloseRes = await probeInboundAudioStats(closingPc as unknown as RTCPeerConnection, {
    sampleWindowMs: 20,
  })
  assert.equal(midCloseRes.probeStatus, 'pc_closed')

  // 4) AbortSignal cancels sleep early and returns pc_closed
  const ac = new AbortController()
  setTimeout(() => ac.abort(), 15)
  const abortedRes = await probeInboundAudioStats(healthyPc, {
    sampleWindowMs: 5_000,
    signal: ac.signal,
  })
  assert.equal(abortedRes.probeStatus, 'pc_closed')
})

test('L4-3: resolveVoicePeerConfig, generateValidPeerId, generateSessionId & parseIncomingPeerMetadata', () => {
  // Demo default (PeerJS Cloud when VITE_PEERJS_HOST is unset)
  const cloudCfg = resolveVoicePeerConfig({})
  assert.equal(cloudCfg.host, undefined)
  assert.equal(cloudCfg.iceServers.length, 2)
  assert.ok(String(cloudCfg.iceServers[0].urls).startsWith('stun:'))

  // Self-hosted PeerServer env override
  const selfHostedCfg = resolveVoicePeerConfig({
    VITE_PEERJS_HOST: 'peer.nexuscrm.internal',
    VITE_PEERJS_PORT: '9000',
    VITE_PEERJS_PATH: '/voice',
    VITE_PEERJS_SECURE: 'false',
    VITE_VOICE_STUN_URLS: 'stun:stun1.example.com:3478, stun:stun2.example.com:3478',
  })
  assert.equal(selfHostedCfg.host, 'peer.nexuscrm.internal')
  assert.equal(selfHostedCfg.port, 9000)
  assert.equal(selfHostedCfg.path, '/voice')
  assert.equal(selfHostedCfg.secure, false)
  assert.deepEqual(selfHostedCfg.iceServers, [
    { urls: 'stun:stun1.example.com:3478' },
    { urls: 'stun:stun2.example.com:3478' },
  ])

  // Peer ID generation complies with PeerJS 1.5.5 regex & uniqueness
  const generated = new Set<string>()
  for (let i = 0; i < 50; i += 1) {
    const id = generateValidPeerId('cust-!@#')
    assert.match(id, PEER_ID_PATTERN, `Invalid Peer ID: ${id}`)
    generated.add(id)
  }
  assert.equal(generated.size, 50)

  const sessId = generateSessionId()
  assert.match(sessId, /^sess_[0-9a-f]{24}$/)

  // Metadata parser strictly rejects invalid payloads
  assert.deepEqual(parseIncomingPeerMetadata({ callId: 'call_1', attemptId: 'att_1' }), {
    callId: 'call_1',
    attemptId: 'att_1',
  })
  assert.equal(parseIncomingPeerMetadata(null), null)
  assert.equal(parseIncomingPeerMetadata({ callId: '', attemptId: 'att_1' }), null)
  assert.equal(parseIncomingPeerMetadata({ callId: 'call_1' }), null)
  assert.equal(parseIncomingPeerMetadata('invalid'), null)
})

test('L4-4: attachMediaConnectionListeners handles undefined/null peerConnection safely, preserves PeerJS handlers, and cleans up on detach', () => {
  const mc = new FakeEventTarget() as FakeEventTarget & {
    peerConnection?: (FakeEventTarget & { connectionState: RTCPeerConnectionState }) | null
  }
  // Before mc.answer(), PeerJS 1.5.5 leaves peerConnection as undefined!
  mc.peerConnection = undefined

  const events: string[] = []
  const detach = attachMediaConnectionListeners(mc as unknown as never, {
    onRemoteStream: () => events.push('stream'),
    onIceStateChanged: (s) => events.push(`ice:${s}`),
    onConnectionStateChanged: (s) => events.push(`pc:${s}`),
    onClose: () => events.push('close'),
    onError: (e) => events.push(`err:${e.message}`),
  })

  // Simulate PeerJS creating RTCPeerConnection during answer() with its OWN onconnectionstatechange handler
  const fakePc = new FakeEventTarget() as FakeEventTarget & {
    connectionState: RTCPeerConnectionState
    oniceconnectionstatechange?: () => void
  }
  const internalHandler = () => {}
  fakePc.oniceconnectionstatechange = internalHandler
  fakePc.connectionState = 'connecting'
  mc.peerConnection = fakePc

  mc.emit('iceStateChanged', 'checking')
  assert.equal(fakePc.oniceconnectionstatechange, internalHandler, 'MUST NOT overwrite PeerJS internal handler')
  assert.equal(fakePc.listenerCount('connectionstatechange'), 1)

  fakePc.connectionState = 'connected'
  fakePc.emit('connectionstatechange')
  mc.emit('stream', {})

  // Simulate PeerJS Negotiator.cleanup() setting peerConnection = null and firing close
  mc.peerConnection = null
  mc.emit('close')

  assert.deepEqual(events, ['pc:connecting', 'ice:checking', 'pc:connected', 'stream', 'close'])

  // Detach removes ALL listeners (zero memory / listener leak on StrictMode unmount!)
  detach()
  assert.equal(mc.listenerCount('stream'), 0)
  assert.equal(mc.listenerCount('iceStateChanged'), 0)
  assert.equal(mc.listenerCount('close'), 0)
  assert.equal(mc.listenerCount('error'), 0)
  assert.equal(fakePc.listenerCount('connectionstatechange'), 0)
})

test('L4-5: requestMicrophoneStream mic-denied & stopMediaStream + Vietnamese formatVoiceError mapping', async () => {
  // Mock navigator.mediaDevices.getUserMedia rejecting with NotAllowedError
  const originalNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        async getUserMedia() {
          const err = new Error('Permission denied')
          err.name = 'NotAllowedError'
          throw err
        },
      },
    },
  })
  try {
    await assert.rejects(() => requestMicrophoneStream(), /MIC_PERMISSION_DENIED/)
  } finally {
    if (originalNav) {
      Object.defineProperty(globalThis, 'navigator', originalNav)
    } else {
      delete (globalThis as Record<string, unknown>).navigator
    }
  }

  // stopMediaStream stops all tracks cleanly without throwing if one throws
  let stopped = 0
  stopMediaStream({
    getTracks: () => [
      { stop: () => { stopped += 1 } },
      { stop: () => { throw new Error('already stopped') } },
      { stop: () => { stopped += 1 } },
    ],
  } as unknown as MediaStream)
  assert.equal(stopped, 2)

  // Error translation covers key domain & browser errors
  assert.match(formatVoiceError(new Error('MIC_PERMISSION_DENIED')), /quyền truy cập micro/i)
  assert.match(formatVoiceError(new Error('ACTIVE_CALL_EXISTS')), /cuộc gọi hoạt động/i)
  assert.match(formatVoiceError(new Error('AGENT_SESSION_LEASE_EXPIRED')), /Phiên trực thoại/i)
  assert.match(formatVoiceError(new Error('AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET')), /nhiều tài khoản Portal/i)
  assert.match(formatVoiceError(new Error('CANNOT_TAKEOVER_DURING_ACTIVE_CALL')), /chiếm quyền phiên trực/i)
  assert.match(formatVoiceError(new Error('RATE_LIMIT_EXCEEDED')), /quá nhanh/i)
  assert.match(formatVoiceError(new Error('AGENT_ALREADY_IN_ANOTHER_CALL')), /cuộc gọi khác/i)
})

test('L4-6: VoicePeerClient enforces StrictMode-safe destroy idempotency and rejects calls when not open', async () => {
  const peerId = generateValidPeerId('strict')
  const client = new VoicePeerClient(peerId, resolveVoicePeerConfig({}))
  assert.equal(client.isOpen, false)
  assert.throws(
    () => client.call('remote00001z', {} as MediaStream, { callId: 'c1', attemptId: 'att_12345678' }),
    /PEER_NOT_READY/,
  )

  // Calling destroy() multiple times (React StrictMode cleanup) is safe & idempotent
  client.destroy()
  client.destroy()
  assert.equal(client.isOpen, false)

  // Opening a destroyed client MUST reject instead of leaking a ghost PeerJS instance
  await assert.rejects(() => client.open({}), /PEER_CLIENT_ALREADY_DESTROYED/)
})
