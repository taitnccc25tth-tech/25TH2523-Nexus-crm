import type { NextFunction, Request, Response } from 'express'
import { getDb, type DbExecutor } from '../db/pool.js'
import { AppError } from '../errors.js'
import { verifySessionToken, type UserRole } from './jwt.js'

export interface UserProfile {
  uid: string
  displayName: string
  email: string
  role: UserRole
  teamId: string | null
  customerId: string | null
  isActive: boolean
  lastSignInAt: string | null
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: UserProfile
  }
}

interface UserRow {
  uid: string
  display_name: string
  email: string
  role: UserRole
  team_id: string | null
  customer_id: string | null
  is_active: boolean
  last_sign_in_at: Date | string | null
}

export function mapUserRow(row: UserRow): UserProfile {
  return {
    uid: row.uid,
    displayName: row.display_name,
    email: row.email,
    role: row.role,
    teamId: row.team_id,
    customerId: row.customer_id,
    isActive: row.is_active,
    lastSignInAt:
      row.last_sign_in_at instanceof Date
        ? row.last_sign_in_at.toISOString()
        : typeof row.last_sign_in_at === 'string'
          ? row.last_sign_in_at
          : null,
  }
}

export async function loadActiveProfileByUid(
  uid: string,
  executor?: DbExecutor,
): Promise<UserProfile> {
  const db = executor ?? getDb()
  const res = await db.query<UserRow>(
    `SELECT uid, display_name, email, role, team_id, customer_id, is_active, last_sign_in_at
     FROM users
     WHERE uid = $1`,
    [uid],
  )
  const row = res.rows[0]
  if (!row) {
    throw new AppError('failed-precondition', 'PROFILE_NOT_PROVISIONED')
  }
  if (!row.is_active) {
    throw new AppError('permission-denied', 'ACCOUNT_DISABLED')
  }
  return mapUserRow(row)
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim()
    if (token) return token
  }
  return null
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req)
  if (!token) {
    next(new AppError('unauthenticated', 'AUTHENTICATION_REQUIRED'))
    return
  }
  let payload
  try {
    payload = verifySessionToken(token)
  } catch (err) {
    next(err)
    return
  }

  loadActiveProfileByUid(payload.sub)
    .then((profile) => {
      req.user = profile
      next()
    })
    .catch(next)
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const profile = req.user
    if (!profile) {
      next(new AppError('unauthenticated', 'AUTHENTICATION_REQUIRED'))
      return
    }
    if (!allowedRoles.includes(profile.role)) {
      next(new AppError('permission-denied', 'ROLE_NOT_AUTHORIZED'))
      return
    }
    next()
  }
}

export function isStaff(profile: UserProfile): boolean {
  return profile.role === 'admin' || profile.role === 'manager' || profile.role === 'agent'
}

export function isManagerOrAdmin(profile: UserProfile): boolean {
  return profile.role === 'admin' || profile.role === 'manager'
}

export function requireCustomerId(profile: UserProfile): string {
  if (profile.role !== 'customer' || !profile.customerId) {
    throw new AppError('permission-denied', 'CUSTOMER_IDENTITY_REQUIRED')
  }
  return profile.customerId
}

export async function assertAssignableStaff(
  uid: string,
  executor?: DbExecutor,
): Promise<UserProfile> {
  const db = executor ?? getDb()
  const res = await db.query<UserRow>(
    `SELECT uid, display_name, email, role, team_id, customer_id, is_active, last_sign_in_at
     FROM users WHERE uid = $1`,
    [uid],
  )
  const row = res.rows[0]
  if (!row) {
    throw new AppError('not-found', 'AGENT_NOT_FOUND')
  }
  if (row.role !== 'admin' && row.role !== 'manager' && row.role !== 'agent') {
    throw new AppError('failed-precondition', 'ASSIGNEE_NOT_STAFF')
  }
  if (!row.is_active) {
    throw new AppError('failed-precondition', 'ASSIGNEE_NOT_ACTIVE')
  }
  return mapUserRow(row)
}

export async function assertAssignableAgent(
  uid: string,
  executor?: DbExecutor,
): Promise<UserProfile> {
  const db = executor ?? getDb()
  const res = await db.query<UserRow>(
    `SELECT uid, display_name, email, role, team_id, customer_id, is_active, last_sign_in_at
     FROM users WHERE uid = $1`,
    [uid],
  )
  const row = res.rows[0]
  if (!row || row.role !== 'agent' || !row.is_active) {
    throw new AppError('not-found', 'ASSIGNED_AGENT_NOT_FOUND')
  }
  return mapUserRow(row)
}

export function assertCustomerScope(
  profile: UserProfile,
  customer: { id: string; assigned_agent_id: string | null },
): void {
  if (isManagerOrAdmin(profile)) return
  if (profile.role === 'agent') {
    if (customer.assigned_agent_id === profile.uid) return
    throw new AppError('permission-denied', 'CUSTOMER_OUT_OF_SCOPE')
  }
  if (profile.role === 'customer' && profile.customerId === customer.id) return
  throw new AppError('permission-denied', 'CUSTOMER_OUT_OF_SCOPE')
}

export function assertTicketScope(
  profile: UserProfile,
  ticket: { customer_id: string; assigned_agent_id: string | null },
): void {
  if (isManagerOrAdmin(profile)) return
  if (profile.role === 'agent') {
    if (ticket.assigned_agent_id === profile.uid || ticket.assigned_agent_id === null) return
    throw new AppError('permission-denied', 'TICKET_OUT_OF_SCOPE')
  }
  if (profile.role === 'customer' && profile.customerId === ticket.customer_id) return
  throw new AppError('permission-denied', 'TICKET_OUT_OF_SCOPE')
}

export function assertConversationScope(
  profile: UserProfile,
  conversation: { customer_id: string; assigned_agent_id: string | null; status: string },
): void {
  if (isManagerOrAdmin(profile)) return
  if (profile.role === 'agent') {
    if (
      conversation.assigned_agent_id === profile.uid ||
      conversation.assigned_agent_id === null ||
      conversation.status === 'waiting_agent'
    ) {
      return
    }
    throw new AppError('permission-denied', 'CONVERSATION_OUT_OF_SCOPE')
  }
  if (profile.role === 'customer' && profile.customerId === conversation.customer_id) return
  throw new AppError('permission-denied', 'CONVERSATION_OUT_OF_SCOPE')
}
