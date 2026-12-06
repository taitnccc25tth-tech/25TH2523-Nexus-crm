export const userRoles = ['admin', 'manager', 'agent', 'customer'] as const

export type UserRole = (typeof userRoles)[number]

export interface UserProfile {
  uid: string
  displayName: string
  email: string
  role: UserRole
  teamId: string | null
  customerId: string | null
  isActive: boolean
}

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && userRoles.some((role) => role === value)
}
