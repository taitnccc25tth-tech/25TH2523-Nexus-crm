import { parseBuffer } from 'music-metadata'
import { AppError } from '../errors.js'

export type SupportedWaitingMusicMime = 'audio/mpeg' | 'audio/wav' | 'audio/ogg'

const DEFAULT_MAX_DURATION_SECONDS = 300

/**
 * Parses actual binary audio container/frame headers on the server using music-metadata.
 * Never trusts client-supplied duration metadata.
 */
export async function extractVerifiedAudioDurationSeconds(
  buffer: Buffer,
  mimeType: SupportedWaitingMusicMime,
  maxDurationSeconds = DEFAULT_MAX_DURATION_SECONDS,
): Promise<number> {
  if (!buffer || buffer.byteLength === 0) {
    throw new AppError('invalid-argument', 'INVALID_AUDIO_FILE_CONTENT')
  }

  let metadata
  try {
    metadata = await parseBuffer(
      new Uint8Array(buffer),
      { mimeType, size: buffer.byteLength },
      { duration: true },
    )
  } catch {
    throw new AppError('invalid-argument', 'INVALID_AUDIO_FILE_CONTENT')
  }

  const rawDuration = metadata.format.duration
  if (typeof rawDuration !== 'number' || !Number.isFinite(rawDuration) || rawDuration <= 0) {
    throw new AppError('invalid-argument', 'INVALID_AUDIO_FILE_CONTENT')
  }

  if (rawDuration > maxDurationSeconds) {
    throw new AppError('invalid-argument', 'WAITING_MUSIC_DURATION_INVALID')
  }

  return Math.max(0.01, Number(rawDuration.toFixed(2)))
}
