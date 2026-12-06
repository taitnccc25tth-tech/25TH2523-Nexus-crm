import assert from 'node:assert/strict'
import test from 'node:test'
import { formatVoiceError } from '../src/features/voice/errorFormatting'
import {
  WAITING_MUSIC_CONFIG,
  buildVersionedWaitingMusicPath,
  formatAudioDuration,
  formatFileSize,
  formatWaitingMusicError,
  sanitizeStorageFileName,
  validateAudioMagicBytes,
  validateWaitingMusicFileBasic,
} from '../src/features/voice/waitingMusicConfig'
import {
  WaitingMusicPlayerController,
  shouldPlayCustomerWaitingMusic,
  type AudioElementLike,
  type WaitingMusicPlaybackStatus,
} from '../src/features/voice/waitingMusicController'

function createMockAudio(playBehavior: () => Promise<void> = async () => undefined) {
  let playCalls = 0
  let pauseCalls = 0
  const audio: AudioElementLike = {
    src: '',
    loop: false,
    preload: 'auto',
    currentTime: 0,
    onerror: null,
    play: async () => {
      playCalls += 1
      await playBehavior()
    },
    pause: () => {
      pauseCalls += 1
    },
    load: () => undefined,
  }
  return {
    audio,
    getPlayCalls: () => playCalls,
    getPauseCalls: () => pauseCalls,
  }
}

test('WM-FE-1: validateWaitingMusicFileBasic enforces format, MIME, size, and filename sanitization', () => {
  assert.equal(
    validateWaitingMusicFileBasic({ name: 'nhac cho.mp3', type: 'audio/mpeg', size: 1024 }).valid,
    true,
  )
  assert.equal(
    validateWaitingMusicFileBasic({ name: 'hold.wav', type: 'audio/wav', size: 2048 }).valid,
    true,
  )
  assert.equal(
    validateWaitingMusicFileBasic({ name: 'hold.ogg', type: 'audio/ogg', size: 2048 }).valid,
    true,
  )

  // Invalid files rejected
  assert.equal(
    validateWaitingMusicFileBasic({ name: 'malware.exe', type: 'application/octet-stream', size: 1024 }).valid,
    false,
  )
  assert.equal(
    validateWaitingMusicFileBasic({ name: 'page.html', type: 'text/html', size: 512 }).valid,
    false,
  )
  assert.equal(
    validateWaitingMusicFileBasic({ name: 'spoof.mp3', type: 'audio/wav', size: 1024 }).valid,
    false,
  )
  assert.equal(
    validateWaitingMusicFileBasic({
      name: 'huge.mp3',
      type: 'audio/mpeg',
      size: WAITING_MUSIC_CONFIG.MAX_SIZE_BYTES + 1,
    }).valid,
    false,
  )

  const safeName = sanitizeStorageFileName('Nhạc Chờ (Bản Mới) 2026!.mp3')
  assert.match(safeName, /^[A-Za-z0-9._-]+\.mp3$/)
  assert.equal(
    buildVersionedWaitingMusicPath('wm_abcdef12', 'Nhạc Chờ.wav'),
    'settings/voice/waiting-music/wm_abcdef12/Nhac-Cho.wav',
  )
  assert.equal(formatFileSize(1536), '1.5 KB')
  assert.equal(formatAudioDuration(125), '02:05')
})

test('WM-FE-2: validateAudioMagicBytes & error formatting cover handshake and waiting music errors', () => {
  const validWav = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
  ])
  assert.equal(validateAudioMagicBytes(validWav, 'wav'), true)
  assert.equal(validateAudioMagicBytes(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), 'mp3'), false)

  assert.match(formatVoiceError(new Error('HANDSHAKE_EXPIRED_OR_REVOKED')), /hết hạn/i)
  assert.match(formatVoiceError(new Error('CALLER_NOT_BACKEND_AUTHORIZED')), /xác thực/i)
  assert.match(formatWaitingMusicError(new Error('WAITING_MUSIC_FILE_TOO_LARGE')), /10 MB/i)
})

test('WM-FE-3: shouldPlayCustomerWaitingMusic enforces strict customer waiting lifecycle conditions', () => {
  // Customer waiting states before remote audio -> TRUE
  for (const status of ['requested', 'ringing', 'accepted', 'connecting'] as const) {
    assert.equal(
      shouldPlayCustomerWaitingMusic({
        isStaff: false,
        callId: 'call_1',
        direction: 'customer_to_agent',
        status,
        remoteAudioReady: false,
      }),
      true,
      `Expected waiting music during ${status}`,
    )
  }

  // Stop immediately when remote audio arrives or call is connected
  assert.equal(
    shouldPlayCustomerWaitingMusic({
      isStaff: false,
      callId: 'call_1',
      direction: 'customer_to_agent',
      status: 'connecting',
      remoteAudioReady: true,
    }),
    false,
  )
  assert.equal(
    shouldPlayCustomerWaitingMusic({
      isStaff: false,
      callId: 'call_1',
      direction: 'customer_to_agent',
      status: 'connected',
      remoteAudioReady: false,
    }),
    false,
  )

  // NEVER play for Staff (Agent/Manager/Admin)
  assert.equal(
    shouldPlayCustomerWaitingMusic({
      isStaff: true,
      callId: 'call_1',
      direction: 'customer_to_agent',
      status: 'ringing',
      remoteAudioReady: false,
    }),
    false,
  )

  // NEVER play for agent-initiated outbound call or terminal states
  assert.equal(
    shouldPlayCustomerWaitingMusic({
      isStaff: false,
      callId: 'call_1',
      direction: 'agent_to_customer',
      status: 'ringing',
      remoteAudioReady: false,
    }),
    false,
  )
  for (const status of ['rejected', 'missed', 'failed', 'ended', 'expired'] as const) {
    assert.equal(
      shouldPlayCustomerWaitingMusic({
        isStaff: false,
        callId: 'call_1',
        direction: 'customer_to_agent',
        status,
        remoteAudioReady: false,
      }),
      false,
    )
  }
})

test('WM-FE-4: WaitingMusicPlayerController prevents duplicates, respects cancellation, and cleans up', async () => {
  const statuses: WaitingMusicPlaybackStatus[] = []
  let createdInstances = 0
  let mockRef: ReturnType<typeof createMockAudio> | null = null

  const ctrl = new WaitingMusicPlayerController({
    createAudio: () => {
      createdInstances += 1
      mockRef = createMockAudio()
      return mockRef.audio
    },
    onStatusChange: (s) => statuses.push(s),
  })

  await ctrl.startForCall('call_a', async () => 'https://example.test/hold.wav')
  assert.equal(ctrl.currentStatus, 'playing')
  assert.equal(createdInstances, 1)
  assert.equal(mockRef!.audio.loop, true)
  assert.equal(mockRef!.getPlayCalls(), 1)

  // Re-invoking for same callId (e.g., status change ringing -> accepted or React re-render) is a NO-OP
  await ctrl.startForCall('call_a', async () => 'https://example.test/hold.wav')
  assert.equal(mockRef!.getPlayCalls(), 1)
  assert.equal(createdInstances, 1)

  // Stop immediately silences and clears src
  ctrl.stop()
  assert.equal(ctrl.currentStatus, 'idle')
  assert.equal(mockRef!.audio.src, '')
  assert.ok(mockRef!.getPauseCalls() >= 1)

  // Race test: stop() called while URL fetch is still pending must NEVER start audio
  let resolveFetch!: (url: string | null) => void
  const pending = ctrl.startForCall(
    'call_b',
    () =>
      new Promise<string | null>((resolve) => {
        resolveFetch = resolve
      }),
  )
  ctrl.stop()
  resolveFetch('https://example.test/stale.wav')
  await pending
  assert.equal(ctrl.currentStatus, 'idle')
  assert.equal(mockRef!.getPlayCalls(), 1)

  ctrl.destroy()
  assert.ok(statuses.includes('playing'))
})

test('WM-FE-5: WaitingMusicPlayerController handles autoplay NotAllowedError and load failures gracefully', async () => {
  let blockAutoplay = true
  const mock = createMockAudio(async () => {
    if (blockAutoplay) {
      const err = new Error('play() failed because the user did not interact with the document first.')
      err.name = 'NotAllowedError'
      throw err
    }
  })

  const ctrl = new WaitingMusicPlayerController({
    createAudio: () => mock.audio,
  })

  await ctrl.startForCall('call_autoplay', async () => 'https://example.test/hold.mp3')
  assert.equal(ctrl.currentStatus, 'blocked')

  // User clicks "Bật nhạc chờ" button -> resumes cleanly
  blockAutoplay = false
  await ctrl.resumeFromUserGesture()
  assert.equal(ctrl.currentStatus, 'playing')

  // Disabled/unavailable config returns null -> stays idle without error
  ctrl.stop()
  await ctrl.startForCall('call_disabled', async () => null)
  assert.equal(ctrl.currentStatus, 'idle')

  // Backend fetch error -> unavailable without throwing or looping retries
  ctrl.stop()
  await ctrl.startForCall('call_err', async () => {
    throw new Error('storage/object-not-found')
  })
  assert.equal(ctrl.currentStatus, 'unavailable')
  ctrl.destroy()
})
