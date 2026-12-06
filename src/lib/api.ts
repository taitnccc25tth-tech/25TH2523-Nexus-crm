const AUTH_TOKEN_KEY = 'nexuscrm_auth_token'

const rawApiBase = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '')

export const API_BASE_URL = rawApiBase

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `${API_BASE_URL}${normalized}`
}

export function getAuthToken(): string | null {
  try {
    return window.localStorage.getItem(AUTH_TOKEN_KEY)
  } catch {
    return null
  }
}

export function setAuthToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(AUTH_TOKEN_KEY, token)
    } else {
      window.localStorage.removeItem(AUTH_TOKEN_KEY)
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export class ApiError extends Error {
  public readonly code: string
  public readonly status: number
  public readonly details?: unknown

  constructor(code: string, message: string, status = 500, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.details = details
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
  timeoutMs?: number
  skipAuth?: boolean
}

async function requestJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal, timeoutMs = 30_000, skipAuth = false } = options
  const headers: Record<string, string> = {
    Accept: 'application/json',
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }
  if (!skipAuth) {
    const token = getAuthToken()
    if (token) {
      headers.Authorization = `Bearer ${token}`
    }
  }

  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(resolveApiUrl(path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })

    const text = await response.text()
    let parsed: unknown = null
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = null
      }
    }

    if (!response.ok) {
      const errObj =
        parsed && typeof parsed === 'object' && 'error' in parsed
          ? (parsed as { error?: { code?: string; message?: string; details?: unknown } }).error
          : undefined
      const code = errObj?.code ?? (response.status === 401 ? 'unauthenticated' : 'internal')
      const message = errObj?.message ?? `HTTP_${response.status}`
      throw new ApiError(code, message, response.status, errObj?.details)
    }

    return parsed as T
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError('deadline-exceeded', 'REQUEST_TIMEOUT', 504)
    }
    throw new ApiError(
      'unavailable',
      err instanceof Error ? err.message : 'Không thể kết nối tới máy chủ NexusCRM API.',
      503,
    )
  } finally {
    window.clearTimeout(timeout)
    signal?.removeEventListener('abort', onAbort)
  }
}

export function apiGet<T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>): Promise<T> {
  return requestJson<T>(path, { ...options, method: 'GET' })
}

export function apiPost<T>(
  path: string,
  body?: unknown,
  options?: Omit<RequestOptions, 'method' | 'body'>,
): Promise<T> {
  return requestJson<T>(path, { ...options, method: 'POST', body })
}

export function apiPatch<T>(
  path: string,
  body?: unknown,
  options?: Omit<RequestOptions, 'method' | 'body'>,
): Promise<T> {
  return requestJson<T>(path, { ...options, method: 'PATCH', body })
}

export function apiDelete<T>(
  path: string,
  options?: Omit<RequestOptions, 'method' | 'body'>,
): Promise<T> {
  return requestJson<T>(path, { ...options, method: 'DELETE' })
}

export function apiUploadWithProgress<T>(
  path: string,
  formData: FormData,
  options?: {
    onProgress?: (percent: number) => void
    signal?: AbortSignal
  },
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', resolveApiUrl(path), true)
    const token = getAuthToken()
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    }

    const handleAbort = () => {
      xhr.abort()
    }
    if (options?.signal) {
      if (options.signal.aborted) {
        reject(new ApiError('storage/canceled', 'UPLOAD_CANCELED', 499))
        return
      }
      options.signal.addEventListener('abort', handleAbort, { once: true })
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        options?.onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)))
      }
    }

    xhr.onabort = () => {
      options?.signal?.removeEventListener('abort', handleAbort)
      reject(new ApiError('storage/canceled', 'UPLOAD_CANCELED', 499))
    }

    xhr.onerror = () => {
      options?.signal?.removeEventListener('abort', handleAbort)
      reject(new ApiError('unavailable', 'UPLOAD_NETWORK_ERROR', 503))
    }

    xhr.onload = () => {
      options?.signal?.removeEventListener('abort', handleAbort)
      let parsed: unknown = null
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null
      } catch {
        parsed = null
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        options?.onProgress?.(100)
        resolve(parsed as T)
        return
      }
      const errObj =
        parsed && typeof parsed === 'object' && 'error' in parsed
          ? (parsed as { error?: { code?: string; message?: string } }).error
          : undefined
      reject(
        new ApiError(
          errObj?.code ?? 'internal',
          errObj?.message ?? `UPLOAD_FAILED_${xhr.status}`,
          xhr.status,
        ),
      )
    }

    xhr.send(formData)
  })
}
