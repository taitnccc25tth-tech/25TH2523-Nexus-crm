import {
  apiDelete,
  apiGet,
  apiPatch,
  apiUploadWithProgress,
  resolveApiUrl,
} from '../../lib/api'
import {
  WAITING_MUSIC_CONFIG,
  parseWaitingMusicMetadata,
  type CustomerWaitingMusicConfig,
  type WaitingMusicMetadata,
} from './waitingMusicConfig'

function withResolvedPreview(raw: unknown): WaitingMusicMetadata {
  const parsed = parseWaitingMusicMetadata(raw)
  return {
    ...parsed,
    previewUrl: parsed.previewUrl ? resolveApiUrl(parsed.previewUrl) : null,
  }
}

export async function loadAdminWaitingMusicConfig(): Promise<WaitingMusicMetadata> {
  const raw = await apiGet<Record<string, unknown>>('/api/waiting-music/admin')
  return withResolvedPreview(raw)
}

export async function resolveWaitingMusicUrl(storagePathOrUrl: string): Promise<string> {
  if (/^https?:\/\//i.test(storagePathOrUrl) || storagePathOrUrl.startsWith('/api/')) {
    return resolveApiUrl(storagePathOrUrl)
  }
  const fresh = await loadAdminWaitingMusicConfig()
  if (fresh.previewUrl) return fresh.previewUrl
  throw new Error('WAITING_MUSIC_PREVIEW_URL_UNAVAILABLE')
}

export async function uploadAndSaveWaitingMusic(
  file: File,
  options: {
    normalizedMime: string
    durationSeconds: number
    enabled?: boolean
    onProgress?: (percent: number) => void
    signal?: AbortSignal
  },
): Promise<WaitingMusicMetadata> {
  const formData = new FormData()
  formData.append('file', file, file.name)
  formData.append(
    'originalFileName',
    file.name.trim().slice(0, WAITING_MUSIC_CONFIG.MAX_FILENAME_LENGTH),
  )
  formData.append('durationSeconds', String(options.durationSeconds))
  if (typeof options.enabled === 'boolean') {
    formData.append('enabled', String(options.enabled))
  }

  const raw = await apiUploadWithProgress<Record<string, unknown>>(
    '/api/waiting-music/admin/upload',
    formData,
    {
      onProgress: options.onProgress,
      signal: options.signal,
    },
  )
  return withResolvedPreview(raw)
}

export async function toggleWaitingMusicEnabled(enabled: boolean): Promise<WaitingMusicMetadata> {
  const raw = await apiPatch<Record<string, unknown>>('/api/waiting-music/admin/enabled', {
    enabled,
  })
  return withResolvedPreview(raw)
}

export async function deleteWaitingMusicConfig(): Promise<WaitingMusicMetadata> {
  const raw = await apiDelete<Record<string, unknown>>('/api/waiting-music/admin')
  return withResolvedPreview(raw)
}

/**
 * Customer-only retrieval: asks PostgreSQL backend for active waiting music metadata
 * strictly scoped to `callId`, receiving a short-lived signed streaming URL.
 */
export async function fetchAuthorizedCustomerWaitingMusic(
  callId: string,
): Promise<{ config: CustomerWaitingMusicConfig; url: string | null }> {
  const raw = await apiGet<CustomerWaitingMusicConfig & { streamUrl?: string | null }>(
    `/api/waiting-music/active?callId=${encodeURIComponent(callId)}`,
  )
  const config: CustomerWaitingMusicConfig = {
    enabled: Boolean(raw.enabled),
    storagePath: raw.storagePath ?? null,
    contentType: raw.contentType ?? null,
    version: Number(raw.version ?? 0),
    durationSeconds: Number(raw.durationSeconds ?? 0),
  }
  if (!config.enabled || !raw.streamUrl) {
    return { config, url: null }
  }
  return { config, url: resolveApiUrl(raw.streamUrl) }
}
