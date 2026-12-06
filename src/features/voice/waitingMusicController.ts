import type { VoiceCallDirection, VoiceCallStatus } from './types'

export type WaitingMusicPlaybackStatus =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'blocked'
  | 'unavailable'

const WAITING_PLAYBACK_STATUSES: ReadonlySet<VoiceCallStatus> = new Set([
  'requested',
  'ringing',
  'accepted',
  'connecting',
])

export interface ShouldPlayWaitingMusicInput {
  isStaff: boolean
  callId: string | null
  direction: VoiceCallDirection | null
  status: VoiceCallStatus | null
  remoteAudioReady: boolean
}

/**
 * Authoritative predicate controlling customer-side waiting music playback:
 * - Strictly Customer-only (never plays for Agent/Manager/Admin).
 * - Only while a valid customer-initiated call is waiting or negotiating WebRTC media.
 * - Keeps playing across `accepted`/`connecting` so there is no silence gap before remote audio,
 *   and stops immediately once remote audio stream arrives OR call enters `connected`/terminal state.
 */
export function shouldPlayCustomerWaitingMusic(input: ShouldPlayWaitingMusicInput): boolean {
  if (input.isStaff) return false
  if (!input.callId) return false
  if (input.direction !== 'customer_to_agent') return false
  if (!input.status || !WAITING_PLAYBACK_STATUSES.has(input.status)) return false
  if (input.remoteAudioReady) return false
  return true
}

export interface AudioElementLike {
  src: string
  loop: boolean
  preload: string
  currentTime: number
  onerror: ((event: Event | string) => unknown) | null
  play: () => Promise<void>
  pause: () => void
  load?: () => void
}

function defaultCreateAudio(): AudioElementLike {
  const audio = new Audio()
  audio.preload = 'auto'
  audio.loop = true
  return audio
}

function isAutoplayBlockedError(error: unknown): boolean {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name?: unknown }).name ?? '')
      : ''
  const message = error instanceof Error ? error.message : String(error ?? '')
  return (
    name === 'NotAllowedError' ||
    message.includes('NotAllowedError') ||
    message.toLowerCase().includes('user gesture') ||
    message.toLowerCase().includes('autoplay')
  )
}

/**
 * Dedicated, isolated customer waiting music controller.
 * Guarantees at most ONE audio instance, generation-guarded async transitions (zero stale plays
 * after stop/cancel/unmount/call-switch), graceful autoplay handling, and zero retry loops on error.
 */
export class WaitingMusicPlayerController {
  private audio: AudioElementLike | null = null
  private activeCallId: string | null = null
  private generation = 0
  private status: WaitingMusicPlaybackStatus = 'idle'
  private destroyed = false
  private readonly createAudio: () => AudioElementLike
  private readonly onStatusChange?: (status: WaitingMusicPlaybackStatus) => void

  constructor(options?: {
    createAudio?: () => AudioElementLike
    onStatusChange?: (status: WaitingMusicPlaybackStatus) => void
  }) {
    this.createAudio = options?.createAudio ?? defaultCreateAudio
    this.onStatusChange = options?.onStatusChange
  }

  get currentStatus(): WaitingMusicPlaybackStatus {
    return this.status
  }

  get currentCallId(): string | null {
    return this.activeCallId
  }

  private setStatus(next: WaitingMusicPlaybackStatus): void {
    if (this.status === next) return
    this.status = next
    this.onStatusChange?.(next)
  }

  async startForCall(
    callId: string,
    resolveAudioUrl: (targetCallId: string) => Promise<string | null>,
  ): Promise<void> {
    if (this.destroyed || !callId) return

    // Idempotent for the same waiting call so status ticks (`requested -> ringing -> accepted`)
    // and unrelated React re-renders NEVER restart or duplicate audio playback.
    if (
      this.activeCallId === callId &&
      (this.status === 'loading' ||
        this.status === 'playing' ||
        this.status === 'blocked' ||
        this.status === 'unavailable')
    ) {
      return
    }

    this.stop()
    this.activeCallId = callId
    const myGen = ++this.generation
    this.setStatus('loading')

    let audioUrl: string | null = null
    try {
      audioUrl = await resolveAudioUrl(callId)
    } catch (err) {
      if (this.destroyed || this.generation !== myGen) return
      console.warn('[WaitingMusic] Failed to load active waiting music config:', err)
      this.setStatus('unavailable')
      return
    }

    if (this.destroyed || this.generation !== myGen) return

    if (!audioUrl) {
      this.setStatus('idle')
      return
    }

    const audio = this.ensureAudioElement()
    audio.loop = true
    audio.onerror = () => {
      if (this.destroyed || this.generation !== myGen) return
      console.warn('[WaitingMusic] Audio element failed to load waiting music asset.')
      this.teardownAudioPlaybackOnly()
      this.setStatus('unavailable')
    }
    audio.src = audioUrl

    try {
      await audio.play()
      if (this.destroyed || this.generation !== myGen) {
        this.teardownAudioPlaybackOnly()
        return
      }
      this.setStatus('playing')
    } catch (err) {
      if (this.destroyed || this.generation !== myGen) return
      if (isAutoplayBlockedError(err)) {
        this.setStatus('blocked')
        return
      }
      console.warn('[WaitingMusic] Playback error (continuing call normally):', err)
      this.teardownAudioPlaybackOnly()
      this.setStatus('unavailable')
    }
  }

  async resumeFromUserGesture(): Promise<void> {
    if (this.destroyed || this.status !== 'blocked' || !this.audio || !this.activeCallId) {
      return
    }
    const myGen = this.generation
    try {
      await this.audio.play()
      if (this.destroyed || this.generation !== myGen) {
        this.teardownAudioPlaybackOnly()
        return
      }
      this.setStatus('playing')
    } catch (err) {
      if (this.destroyed || this.generation !== myGen) return
      if (isAutoplayBlockedError(err)) {
        this.setStatus('blocked')
        return
      }
      console.warn('[WaitingMusic] Manual resume failed:', err)
      this.teardownAudioPlaybackOnly()
      this.setStatus('unavailable')
    }
  }

  stop(): void {
    this.generation += 1
    this.activeCallId = null
    this.teardownAudioPlaybackOnly()
    this.setStatus('idle')
  }

  destroy(): void {
    this.destroyed = true
    this.stop()
    this.audio = null
  }

  private ensureAudioElement(): AudioElementLike {
    if (!this.audio) {
      this.audio = this.createAudio()
    }
    return this.audio
  }

  private teardownAudioPlaybackOnly(): void {
    if (!this.audio) return
    try {
      this.audio.onerror = null
      this.audio.pause()
      this.audio.currentTime = 0
      this.audio.src = ''
      this.audio.load?.()
    } catch {
      // Ignore cleanup errors on already-disposed audio elements
    }
  }
}
