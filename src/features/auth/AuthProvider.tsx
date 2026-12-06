import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError, apiGet, apiPost, getAuthToken, setAuthToken } from '../../lib/api'
import { connectRealtime, disconnectRealtime } from '../../lib/realtime'
import { isUserRole, type UserProfile } from '../../types/auth'
import { AuthContext, type AuthStatus, type AuthUser } from './AuthContext'

interface ApiProfileResponse {
  profile: UserProfile & { lastSignInAt?: string | null }
}

interface ApiLoginResponse {
  token: string
  profile: UserProfile & { lastSignInAt?: string | null }
}

function parseProfile(raw: unknown): (UserProfile & { lastSignInAt: string | null }) | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (
    typeof r.uid !== 'string' ||
    typeof r.displayName !== 'string' ||
    typeof r.email !== 'string' ||
    !isUserRole(r.role) ||
    typeof r.isActive !== 'boolean'
  ) {
    return null
  }
  return {
    uid: r.uid,
    displayName: r.displayName,
    email: r.email,
    role: r.role,
    teamId: typeof r.teamId === 'string' ? r.teamId : null,
    customerId: typeof r.customerId === 'string' ? r.customerId : null,
    isActive: r.isActive,
    lastSignInAt: typeof r.lastSignInAt === 'string' ? r.lastSignInAt : null,
  }
}

function toAuthUser(profile: UserProfile & { lastSignInAt?: string | null }): AuthUser {
  return {
    uid: profile.uid,
    email: profile.email,
    displayName: profile.displayName,
    metadata: {
      lastSignInTime: profile.lastSignInAt ?? null,
    },
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading')
  const [user, setUser] = useState<AuthUser | null>(null)
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [authNotice, setAuthNotice] = useState<string | null>(null)
  const mountedRef = useRef(true)

  const clearSessionState = useCallback((notice?: string) => {
    setAuthToken(null)
    disconnectRealtime()
    setUser(null)
    setProfile(null)
    setProfileError(null)
    if (notice) setAuthNotice(notice)
  }, [])

  const syncProfileFromToken = useCallback(async () => {
    const token = getAuthToken()
    if (!token) {
      if (mountedRef.current) {
        clearSessionState()
        setStatus('ready')
      }
      return
    }

    try {
      const data = await apiGet<ApiProfileResponse>('/api/auth/me')
      const next = parseProfile(data?.profile)
      if (!mountedRef.current) return
      if (!next || !next.isActive) {
        clearSessionState('Tài khoản đã bị vô hiệu hóa hoặc hồ sơ không hợp lệ.')
        setStatus('ready')
        return
      }
      setUser(toAuthUser(next))
      setProfile(next)
      setProfileError(null)
      connectRealtime(token)
      setStatus('ready')
    } catch (cause) {
      if (!mountedRef.current) return
      if (cause instanceof ApiError) {
        if (cause.code === 'unauthenticated' || cause.code === 'permission-denied') {
          clearSessionState(
            cause.message === 'ACCOUNT_DISABLED'
              ? 'Tài khoản đã bị vô hiệu hóa. Hãy liên hệ quản trị viên.'
              : undefined,
          )
          setStatus('ready')
          return
        }
        setProfileError(
          `Không thể xác thực hồ sơ với máy chủ API (${cause.code}). Hãy kiểm tra server PostgreSQL đang chạy.`,
        )
      } else {
        setProfileError('Không thể kết nối tới máy chủ API.')
      }
      setStatus('ready')
    }
  }, [clearSessionState])

  useEffect(() => {
    mountedRef.current = true
    const timer = window.setTimeout(() => {
      void syncProfileFromToken()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      mountedRef.current = false
    }
  }, [syncProfileFromToken])

  useEffect(() => {
    function handleVisibility() {
      if (document.visibilityState === 'visible' && getAuthToken()) {
        void syncProfileFromToken()
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [syncProfileFromToken])

  const signIn = useCallback(async (email: string, password: string) => {
    setAuthNotice(null)
    setProfileError(null)
    const data = await apiPost<ApiLoginResponse>(
      '/api/auth/login',
      { email, password },
      { skipAuth: true },
    )
    const next = parseProfile(data?.profile)
    if (!data?.token || !next || !next.isActive) {
      throw new ApiError('permission-denied', 'ACCOUNT_DISABLED', 403)
    }
    setAuthToken(data.token)
    setUser(toAuthUser(next))
    setProfile(next)
    connectRealtime(data.token)
    setStatus('ready')
  }, [])

  const signOut = useCallback(async () => {
    try {
      if (getAuthToken()) {
        await apiPost('/api/auth/logout')
      }
    } catch {
      // Clear local session regardless of server reachability
    } finally {
      clearSessionState()
    }
  }, [clearSessionState])

  const sendPasswordReset = useCallback(async (email: string) => {
    return apiPost<{ ok: true; devResetLink?: string }>(
      '/api/auth/forgot-password',
      { email },
      { skipAuth: true },
    )
  }, [])

  const confirmPasswordReset = useCallback(async (token: string, newPassword: string) => {
    await apiPost('/api/auth/reset-password', { token, newPassword }, { skipAuth: true })
  }, [])

  const clearAuthNotice = useCallback(() => setAuthNotice(null), [])

  return (
    <AuthContext.Provider
      value={{
        status,
        user,
        profile,
        profileError,
        authNotice,
        clearAuthNotice,
        signIn,
        signOut,
        sendPasswordReset,
        confirmPasswordReset,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
