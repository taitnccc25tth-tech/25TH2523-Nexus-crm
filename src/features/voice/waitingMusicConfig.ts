/**
 * Centralized frontend configuration, validation, and formatting helpers for the
 * Call Waiting Music System. Pure module (zero runtime I/O imports) so it can
 * be unit-tested directly without browser/emulator dependencies.
 */
export const WAITING_MUSIC_CONFIG = {
  MAX_SIZE_BYTES: 10 * 1024 * 1024, // 10 MB
  MAX_DURATION_SECONDS: 300, // 5 minutes
  MAX_FILENAME_LENGTH: 120,
  STORAGE_PREFIX: 'settings/voice/waiting-music',
  SETTINGS_COLLECTION: 'system_settings',
  SETTINGS_DOC_ID: 'voice_waiting_music',
  ALLOWED_MIME_TYPES: [
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/x-wav',
    'audio/wave',
    'audio/ogg',
  ] as const,
  ALLOWED_EXTENSIONS: ['.mp3', '.wav', '.ogg'] as const,
  ACCEPT_ATTRIBUTE: '.mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg',
} as const

export type WaitingMusicAudioFormat = 'mp3' | 'wav' | 'ogg'

export interface WaitingMusicMetadata {
  enabled: boolean
  storagePath: string | null
  originalFileName: string | null
  contentType: string | null
  sizeBytes: number
  durationSeconds: number
  version: number
  updatedAt: Date | null
  updatedBy: string | null
  previewUrl?: string | null
}

export interface CustomerWaitingMusicConfig {
  enabled: boolean
  storagePath: string | null
  contentType: string | null
  version: number
  durationSeconds: number
}

export interface BasicFileValidationResult {
  valid: boolean
  format?: WaitingMusicAudioFormat
  normalizedMime?: string
  error?: string
}

export function normalizeWaitingMusicMime(mime: string): string {
  const lowered = mime.trim().toLowerCase().split(';')[0]?.trim() ?? ''
  if (lowered === 'audio/mp3') return 'audio/mpeg'
  if (lowered === 'audio/x-wav' || lowered === 'audio/wave') return 'audio/wav'
  return lowered
}

export function detectExtensionFormat(fileName: string): WaitingMusicAudioFormat | null {
  const lower = fileName.trim().toLowerCase()
  if (lower.endsWith('.mp3')) return 'mp3'
  if (lower.endsWith('.wav')) return 'wav'
  if (lower.endsWith('.ogg')) return 'ogg'
  return null
}

export function detectMimeFormat(mime: string): WaitingMusicAudioFormat | null {
  const normalized = normalizeWaitingMusicMime(mime)
  if (normalized === 'audio/mpeg') return 'mp3'
  if (normalized === 'audio/wav') return 'wav'
  if (normalized === 'audio/ogg') return 'ogg'
  return null
}

export function validateWaitingMusicFileBasic(file: {
  name: string
  type: string
  size: number
}): BasicFileValidationResult {
  const extFormat = detectExtensionFormat(file.name)
  if (!extFormat) {
    return {
      valid: false,
      error: 'Định dạng tệp không được hỗ trợ. Vui lòng chọn tệp âm thanh MP3, WAV hoặc OGG.',
    }
  }

  const mimeFormat = detectMimeFormat(file.type)
  if (!mimeFormat) {
    return {
      valid: false,
      error:
        'Loại nội dung (MIME type) của tệp không phải âm thanh hợp lệ (chỉ chấp nhận audio/mpeg, audio/wav, audio/ogg).',
    }
  }

  if (mimeFormat !== extFormat) {
    return {
      valid: false,
      error: 'Đuôi tệp không khớp với định dạng âm thanh thực tế. Vui lòng chọn đúng tệp gốc.',
    }
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      valid: false,
      error: 'Tệp âm thanh trống hoặc không hợp lệ.',
    }
  }

  if (file.size > WAITING_MUSIC_CONFIG.MAX_SIZE_BYTES) {
    return {
      valid: false,
      error: `Dung lượng tệp vượt quá giới hạn tối đa ${formatFileSize(WAITING_MUSIC_CONFIG.MAX_SIZE_BYTES)}.`,
    }
  }

  return {
    valid: true,
    format: extFormat,
    normalizedMime: normalizeWaitingMusicMime(file.type),
  }
}

/**
 * Inspects binary header magic bytes so renamed non-audio files (.exe, .html, .txt)
 * are caught immediately on the client before any Storage upload is attempted.
 */
export function validateAudioMagicBytes(
  bytes: Uint8Array,
  expectedFormat: WaitingMusicAudioFormat,
): boolean {
  if (bytes.length < 4) return false

  if (expectedFormat === 'wav') {
    if (bytes.length < 12) return false
    const riff =
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    const wave =
      bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
    return riff && wave
  }

  if (expectedFormat === 'ogg') {
    return bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53
  }

  // MP3: ID3v2 header or MPEG frame sync
  const isId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33
  if (isId3) return true
  const hasSync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0
  const validVersion = (bytes[1] & 0x18) !== 0x08
  const validLayer = (bytes[1] & 0x06) !== 0x00
  return hasSync && validVersion && validLayer
}

export function sanitizeStorageFileName(originalName: string): string {
  const extFormat = detectExtensionFormat(originalName) ?? 'mp3'
  const rawBase = originalName.replace(/\.[^.]+$/, '')
  const cleanedBase = rawBase
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  const base = cleanedBase || 'waiting-music'
  return `${base}.${extFormat}`
}

export function generateWaitingMusicVersionId(): string {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `wm_${hex}`
}

export function buildVersionedWaitingMusicPath(
  versionId: string,
  originalFileName: string,
): string {
  const safeName = sanitizeStorageFileName(originalFileName)
  return `${WAITING_MUSIC_CONFIG.STORAGE_PREFIX}/${versionId}/${safeName}`
}

/**
 * Full client-side audio validation: extension + MIME + size + magic bytes +
 * actual browser Audio metadata readability & duration <= 5 minutes.
 */
export async function validateWaitingMusicFileFull(file: File): Promise<{
  valid: boolean
  normalizedMime?: string
  durationSeconds?: number
  error?: string
}> {
  const basic = validateWaitingMusicFileBasic(file)
  if (!basic.valid || !basic.format || !basic.normalizedMime) {
    return { valid: false, error: basic.error }
  }

  try {
    const headerBuf = await file.slice(0, 16).arrayBuffer()
    if (!validateAudioMagicBytes(new Uint8Array(headerBuf), basic.format)) {
      return {
        valid: false,
        error:
          'Nội dung tệp không phải dữ liệu âm thanh hợp lệ (có thể tệp bị hỏng hoặc đã bị đổi đuôi).',
      }
    }
  } catch {
    return {
      valid: false,
      error: 'Không thể đọc nội dung tệp âm thanh. Vui lòng thử chọn lại tệp.',
    }
  }

  try {
    const durationSeconds = await probeBrowserAudioDuration(file)
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      return {
        valid: false,
        error: 'Trình duyệt không đọc được thời lượng của tệp âm thanh này.',
      }
    }
    if (durationSeconds > WAITING_MUSIC_CONFIG.MAX_DURATION_SECONDS) {
      return {
        valid: false,
        error: `Thời lượng âm thanh (${formatAudioDuration(durationSeconds)}) vượt quá giới hạn tối đa ${formatAudioDuration(WAITING_MUSIC_CONFIG.MAX_DURATION_SECONDS)}.`,
      }
    }
    return {
      valid: true,
      normalizedMime: basic.normalizedMime,
      durationSeconds: Math.round(durationSeconds * 10) / 10,
    }
  } catch {
    return {
      valid: false,
      error:
        'Không thể giải mã tệp âm thanh trên trình duyệt. Vui lòng kiểm tra lại định dạng MP3, WAV hoặc OGG hợp lệ.',
    }
  }
}

export function probeBrowserAudioDuration(file: File): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file)
    const audio = new Audio()
    audio.preload = 'metadata'

    let settled = false
    const cleanup = () => {
      audio.onloadedmetadata = null
      audio.onerror = null
      audio.src = ''
      URL.revokeObjectURL(objectUrl)
    }

    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true
        cleanup()
        reject(new Error('AUDIO_METADATA_TIMEOUT'))
      }
    }, 10_000)

    audio.onloadedmetadata = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      const duration = audio.duration
      cleanup()
      resolve(duration)
    }

    audio.onerror = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      cleanup()
      reject(new Error('AUDIO_DECODE_FAILED'))
    }

    audio.src = objectUrl
  })
}

export function parseWaitingMusicMetadata(raw: unknown): WaitingMusicMetadata {
  const empty: WaitingMusicMetadata = {
    enabled: false,
    storagePath: null,
    originalFileName: null,
    contentType: null,
    sizeBytes: 0,
    durationSeconds: 0,
    version: 0,
    updatedAt: null,
    updatedBy: null,
  }
  if (!raw || typeof raw !== 'object') return empty
  const data = raw as Record<string, unknown>

  const storagePath =
    typeof data.storagePath === 'string' && data.storagePath.trim().length > 0
      ? data.storagePath.trim()
      : null

  let updatedAt: Date | null = null
  if (
    data.updatedAt &&
    typeof data.updatedAt === 'object' &&
    'toDate' in data.updatedAt &&
    typeof (data.updatedAt as { toDate: unknown }).toDate === 'function'
  ) {
    updatedAt = (data.updatedAt as { toDate: () => Date }).toDate()
  } else if (data.updatedAt instanceof Date && !Number.isNaN(data.updatedAt.getTime())) {
    updatedAt = data.updatedAt
  } else if (typeof data.updatedAt === 'string' && data.updatedAt.trim()) {
    const parsedDate = new Date(data.updatedAt)
    if (!Number.isNaN(parsedDate.getTime())) updatedAt = parsedDate
  }

  return {
    enabled: data.enabled === true && storagePath !== null,
    storagePath,
    originalFileName:
      typeof data.originalFileName === 'string' && data.originalFileName.trim().length > 0
        ? data.originalFileName.trim()
        : null,
    contentType: typeof data.contentType === 'string' ? data.contentType : null,
    sizeBytes:
      typeof data.sizeBytes === 'number' && Number.isFinite(data.sizeBytes) && data.sizeBytes >= 0
        ? Math.floor(data.sizeBytes)
        : 0,
    durationSeconds:
      typeof data.durationSeconds === 'number' &&
      Number.isFinite(data.durationSeconds) &&
      data.durationSeconds >= 0
        ? data.durationSeconds
        : 0,
    version:
      typeof data.version === 'number' && Number.isInteger(data.version) && data.version >= 0
        ? data.version
        : 0,
    updatedAt,
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : null,
    previewUrl: typeof data.previewUrl === 'string' ? data.previewUrl : null,
  }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatAudioDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00'
  const rounded = Math.round(seconds)
  const mins = Math.floor(rounded / 60)
  const secs = rounded % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function formatWaitingMusicError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '')
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : ''
  const combined = `${code} ${message}`

  if (combined.includes('storage/canceled') || combined.includes('UPLOAD_CANCELLED')) {
    return 'Đã hủy tải tệp lên.'
  }
  if (combined.includes('storage/unauthorized') || combined.includes('permission-denied')) {
    return 'Bạn không có quyền quản trị để thao tác với nhạc chờ cuộc gọi.'
  }
  if (combined.includes('WAITING_MUSIC_FILE_TOO_LARGE')) {
    return 'Dung lượng tệp vượt quá giới hạn tối đa 10 MB.'
  }
  if (
    combined.includes('UNSUPPORTED_AUDIO_FORMAT') ||
    combined.includes('INVALID_AUDIO_FILE_CONTENT')
  ) {
    return 'Tệp âm thanh không hợp lệ hoặc không đúng định dạng MP3, WAV, OGG.'
  }
  if (combined.includes('WAITING_MUSIC_AUDIO_NOT_CONFIGURED')) {
    return 'Vui lòng tải lên tệp nhạc chờ trước khi bật tính năng này.'
  }
  if (combined.includes('WAITING_MUSIC_FILE_NOT_FOUND') || combined.includes('storage/object-not-found')) {
    return 'Không tìm thấy tệp nhạc chờ trên máy chủ lưu trữ.'
  }
  if (combined.includes('storage/retry-limit-exceeded') || combined.includes('deadline-exceeded')) {
    return 'Kết nối tới máy chủ lưu trữ bị gián đoạn hoặc quá thời gian chờ. Vui lòng thử lại.'
  }
  return message || 'Đã xảy ra lỗi khi thao tác với cấu hình nhạc chờ.'
}
