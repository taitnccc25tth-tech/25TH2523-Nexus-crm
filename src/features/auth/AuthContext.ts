import { createContext, useContext } from 'react'
import type { UserProfile } from '../../types/auth'

export type AuthStatus = 'loading' | 'ready' | 'unconfigured'

export interface AuthUser {
  uid: string
  email: string
  displayName: string
  metadata: {
    lastSignInTime: string | null
  }
}

export interface AuthContextValue {
  status: AuthStatus
  user: AuthUser | null
  profile: UserProfile | null
  profileError: string | null
  authNotice: string | null
  clearAuthNotice: () => void
  signIn: (email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  sendPasswordReset: (email: string) => Promise<{ devResetLink?: string }>
  confirmPasswordReset: (token: string, newPassword: string) => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth phải được sử dụng bên trong AuthProvider.')
  return context
}
