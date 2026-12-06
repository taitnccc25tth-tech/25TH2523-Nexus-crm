import Peer, { type MediaConnection, type PeerOptions } from 'peerjs'
import type { VoicePeerConfig } from './types'

const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
]

/**
 * Resolves PeerJS signaling and WebRTC ICE configuration from environment variables.
 * - Demo defaults to PeerJS Cloud (when VITE_PEERJS_HOST is unset).
 * - Production self-hosted PeerServer is configured via VITE_PEERJS_HOST/PORT/PATH/SECURE.
 * - NEVER places TURN credentials or secrets in client env vars.
 */
export function resolveVoicePeerConfig(
  env: Record<string, string | undefined> = ((import.meta as { env?: Record<string, string | undefined> })
    .env ?? {}),
): VoicePeerConfig {
  const rawHost = env.VITE_PEERJS_HOST?.trim()
  const rawPort = env.VITE_PEERJS_PORT?.trim()
  const rawPath = env.VITE_PEERJS_PATH?.trim()
  const rawSecure = env.VITE_PEERJS_SECURE?.trim()
  const rawStun = env.VITE_VOICE_STUN_URLS?.trim()

  const stunUrls = rawStun
    ? rawStun
        .split(',')
        .map((url) => url.trim())
        .filter(Boolean)
    : DEFAULT_STUN_URLS

  const iceServers: RTCIceServer[] = stunUrls.map((url) => ({ urls: url }))

  const config: VoicePeerConfig = { iceServers }
  if (rawHost) {
    config.host = rawHost
    if (rawPort && /^\d+$/.test(rawPort)) {
      config.port = Number(rawPort)
    }
    config.path = rawPath || '/'
    config.secure = rawSecure !== 'false'
  }
  return config
}

/**
 * Generates a fresh, cryptographically random PeerJS 1.5.5 compliant Peer ID
 * strictly matching `/^[A-Za-z0-9][A-Za-z0-9_-]{6,126}[A-Za-z0-9]$/`.
 */
export function generateValidPeerId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'nx'
  const randomBytes = new Uint8Array(12)
  crypto.getRandomValues(randomBytes)
  const hex = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${cleanPrefix}_${hex}z`
}

export function generateSessionId(): string {
  const randomBytes = new Uint8Array(12)
  crypto.getRandomValues(randomBytes)
  const hex = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `sess_${hex}`
}

export async function requestMicrophoneStream(): Promise<MediaStream> {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    throw new Error('Trình duyệt không hỗ trợ truy cập micro WebRTC (getUserMedia).')
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    })
  } catch (error) {
    const name = error instanceof Error ? error.name : ''
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      throw new Error('MIC_PERMISSION_DENIED')
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      throw new Error('MIC_NOT_FOUND')
    }
    throw error
  }
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return
  for (const track of stream.getTracks()) {
    try {
      track.stop()
    } catch {
      // Ignore already-stopped tracks
    }
  }
}

export interface IncomingPeerCallMetadata {
  callId: string
  attemptId: string
}

export function parseIncomingPeerMetadata(raw: unknown): IncomingPeerCallMetadata | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  if (typeof record.callId !== 'string' || typeof record.attemptId !== 'string') return null
  const callId = record.callId.trim()
  const attemptId = record.attemptId.trim()
  if (!callId || !attemptId) return null
  return { callId, attemptId }
}

export interface ActiveMediaConnectionHandlers {
  onRemoteStream: (stream: MediaStream) => void
  onIceStateChanged?: (state: RTCIceConnectionState) => void
  onConnectionStateChanged?: (state: RTCPeerConnectionState) => void
  onClose?: () => void
  onError?: (error: Error) => void
}

/**
 * Safely attaches listeners to a PeerJS 1.5.5 MediaConnection without overwriting
 * internal library handlers (`pc.addEventListener` instead of `pc.oniceconnectionstatechange`),
 * tolerating `mediaConnection.peerConnection === undefined` prior to `.answer()` and `null`
 * after `Negotiator.cleanup()`.
 */
export function attachMediaConnectionListeners(
  mc: MediaConnection,
  handlers: ActiveMediaConnectionHandlers,
): () => void {
  let boundPc: RTCPeerConnection | null = null
  const onPcConnectionStateChange = () => {
    if (!boundPc) return
    handlers.onConnectionStateChanged?.(boundPc.connectionState)
  }

  const bindPeerConnectionIfReady = () => {
    const pc = mc.peerConnection as RTCPeerConnection | null | undefined
    if (pc && pc !== boundPc) {
      if (boundPc) {
        boundPc.removeEventListener('connectionstatechange', onPcConnectionStateChange)
      }
      boundPc = pc
      boundPc.addEventListener('connectionstatechange', onPcConnectionStateChange)
      handlers.onConnectionStateChanged?.(boundPc.connectionState)
    }
  }

  const onStream = (remoteStream: MediaStream) => {
    bindPeerConnectionIfReady()
    handlers.onRemoteStream(remoteStream)
  }
  const onIceState = (state: RTCIceConnectionState) => {
    bindPeerConnectionIfReady()
    handlers.onIceStateChanged?.(state)
  }
  const onClose = () => {
    handlers.onClose?.()
  }
  const onError = (err: unknown) => {
    handlers.onError?.(err instanceof Error ? err : new Error(String(err)))
  }

  mc.on('stream', onStream)
  mc.on('iceStateChanged', onIceState)
  mc.on('close', onClose)
  mc.on('error', onError)
  bindPeerConnectionIfReady()

  return () => {
    mc.off('stream', onStream)
    mc.off('iceStateChanged', onIceState)
    mc.off('close', onClose)
    mc.off('error', onError)
    if (boundPc) {
      boundPc.removeEventListener('connectionstatechange', onPcConnectionStateChange)
      boundPc = null
    }
  }
}

/**
 * Managed wrapper over a single PeerJS 1.5.5 Peer instance.
 * Guarantees deterministic teardown, zero listener leaks, and safe StrictMode disposal.
 */
export class VoicePeerClient {
  private peer: Peer | null = null
  private destroyed = false
  readonly peerId: string
  private readonly config: VoicePeerConfig

  constructor(peerId: string, config: VoicePeerConfig = resolveVoicePeerConfig()) {
    this.peerId = peerId
    this.config = config
  }

  async open(callbacks: {
    onIncomingCall?: (mc: MediaConnection) => void
    onDisconnected?: () => void
    onError?: (err: Error) => void
  }): Promise<string> {
    if (this.destroyed) {
      throw new Error('PEER_CLIENT_ALREADY_DESTROYED')
    }
    if (this.peer && !this.peer.destroyed && this.peer.open) {
      return this.peerId
    }

    const peerOptions: PeerOptions = {
      config: { iceServers: this.config.iceServers },
      ...(this.config.host
        ? {
            host: this.config.host,
            port: this.config.port,
            path: this.config.path ?? '/',
            secure: this.config.secure ?? true,
          }
        : {}),
    }

    return new Promise<string>((resolve, reject) => {
      const peer = new Peer(this.peerId, peerOptions)
      this.peer = peer
      let settled = false

      const timeoutId = setTimeout(() => {
        if (!settled) {
          settled = true
          reject(new Error('PEER_SIGNALING_OPEN_TIMEOUT'))
        }
      }, 15_000)

      peer.on('open', (id) => {
        if (this.destroyed) {
          peer.destroy()
          return
        }
        clearTimeout(timeoutId)
        if (!settled) {
          settled = true
          resolve(id)
        }
      })

      peer.on('call', (mc) => {
        if (this.destroyed) {
          try {
            mc.close()
          } catch {
            // ignore
          }
          return
        }
        callbacks.onIncomingCall?.(mc)
      })

      peer.on('disconnected', () => {
        callbacks.onDisconnected?.()
      })

      peer.on('error', (err) => {
        const normalized = err instanceof Error ? err : new Error(String(err))
        if (!settled) {
          clearTimeout(timeoutId)
          settled = true
          reject(normalized)
        } else {
          callbacks.onError?.(normalized)
        }
      })
    })
  }

  /**
   * Initiates an outgoing PeerJS MediaConnection with ZERO bearer secrets in metadata.
   */
  call(
    remotePeerId: string,
    localStream: MediaStream,
    metadata: IncomingPeerCallMetadata,
  ): MediaConnection {
    if (!this.peer || this.peer.destroyed) {
      throw new Error('PEER_NOT_READY')
    }
    return this.peer.call(remotePeerId, localStream, {
      metadata: {
        callId: metadata.callId,
        attemptId: metadata.attemptId,
      },
    })
  }

  get isOpen(): boolean {
    return Boolean(this.peer && !this.peer.destroyed && this.peer.open)
  }

  destroy(): void {
    this.destroyed = true
    if (this.peer) {
      try {
        this.peer.removeAllListeners()
        if (!this.peer.destroyed) {
          this.peer.destroy()
        }
      } catch {
        // Ignore teardown errors
      }
      this.peer = null
    }
  }
}
