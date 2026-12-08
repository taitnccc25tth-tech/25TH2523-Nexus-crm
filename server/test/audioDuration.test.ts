import assert from 'node:assert/strict'
import test from 'node:test'
import { extractVerifiedAudioDurationSeconds } from '../src/voice/audioDuration.js'

function buildPcmWav(durationSeconds: number, sampleRate = 8000): Buffer {
  const numSamples = Math.floor(sampleRate * durationSeconds)
  const buf = Buffer.alloc(44 + numSamples)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + numSamples, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // mono
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate, 28) // 8-bit mono byte rate
  buf.writeUInt16LE(1, 32)
  buf.writeUInt16LE(8, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(numSamples, 40)
  return buf
}

function buildValidMp3Frames(frameCount = 10): Buffer {
  // MPEG-1 Layer 3, 128 kbps (index 9 -> 0x90), 44100 Hz (index 0), padding 0 -> 417 bytes per frame (~26.12ms)
  const frameSize = 417
  const frame = Buffer.alloc(frameSize, 0)
  frame[0] = 0xff
  frame[1] = 0xfb // MPEG1 Layer3, no CRC
  frame[2] = 0x90 // 128kbps, 44100Hz
  frame[3] = 0x00
  return Buffer.concat(Array.from({ length: frameCount }, () => frame))
}

test('AD-1: extracts accurate duration from real PCM WAV buffer', async () => {
  const wav = buildPcmWav(2.5, 8000)
  const duration = await extractVerifiedAudioDurationSeconds(wav, 'audio/wav', 300)
  assert.ok(duration >= 2.4 && duration <= 2.6, `Expected ~2.5s, got ${duration}`)
})

test('AD-2: rejects WAV exceeding 300s even though payload size stays under 10 MB', async () => {
  const wavOver5Min = buildPcmWav(305, 8000) // ~2.44 MB
  assert.ok(wavOver5Min.byteLength < 10 * 1024 * 1024)
  await assert.rejects(
    () => extractVerifiedAudioDurationSeconds(wavOver5Min, 'audio/wav', 300),
    (err: unknown) =>
      typeof err === 'object' &&
      err !== null &&
      'message' in err &&
      (err as { message: string }).message === 'WAITING_MUSIC_DURATION_INVALID',
  )
})

test('AD-3: extracts positive duration from valid MPEG-1 Layer 3 MP3 frames', async () => {
  const mp3 = buildValidMp3Frames(15)
  const duration = await extractVerifiedAudioDurationSeconds(mp3, 'audio/mpeg', 300)
  assert.ok(duration > 0.2 && duration < 1.0, `Expected ~0.39s, got ${duration}`)
})

test('AD-4: rejects truncated/corrupt headers with magic bytes but zero/invalid audio payload', async () => {
  const corruptWav = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'ascii')
  await assert.rejects(
    () => extractVerifiedAudioDurationSeconds(corruptWav, 'audio/wav', 300),
    (err: unknown) =>
      typeof err === 'object' &&
      err !== null &&
      'message' in err &&
      (err as { message: string }).message === 'INVALID_AUDIO_FILE_CONTENT',
  )

  const corruptOgg = Buffer.from('OggS\x00\x02not-valid-vorbis-or-opus', 'ascii')
  await assert.rejects(
    () => extractVerifiedAudioDurationSeconds(corruptOgg, 'audio/ogg', 300),
    (err: unknown) =>
      typeof err === 'object' &&
      err !== null &&
      'message' in err &&
      (err as { message: string }).message === 'INVALID_AUDIO_FILE_CONTENT',
  )

  const corruptId3 = Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x10fake-payload', 'ascii')
  await assert.rejects(
    () => extractVerifiedAudioDurationSeconds(corruptId3, 'audio/mpeg', 300),
    (err: unknown) =>
      typeof err === 'object' &&
      err !== null &&
      'message' in err &&
      (err as { message: string }).message === 'INVALID_AUDIO_FILE_CONTENT',
  )
})
