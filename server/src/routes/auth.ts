import { Router } from 'express'
import { z } from 'zod'
import {
  generateResetToken,
  hashPassword,
  hashResetToken,
  signSessionToken,
  verifyPassword,
} from '../auth/jwt.js'
import {
  mapUserRow,
  requireAuth,
  requireRole,
  type UserProfile,
} from '../auth/middleware.js'
import { serverConfig } from '../config.js'
import { getDb } from '../db/pool.js'
import { AppError, asyncHandler } from '../errors.js'
import { newId } from '../shared/ids.js'

const loginSchema = z
  .object({
    email: z.string().trim().email().max(254),
    password: z.string().min(1).max(200),
  })
  .strict()

const forgotPasswordSchema = z
  .object({
    email: z.string().trim().email().max(254),
  })
  .strict()

const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(16).max(200),
    newPassword: z.string().min(6).max(200),
  })
  .strict()

const provisionUserSchema = z
  .object({
    email: z.string().trim().email().max(254),
    displayName: z.string().trim().min(1).max(120),
    role: z.enum(['manager', 'agent', 'customer']),
    teamId: z.string().trim().min(1).max(128).nullable().optional(),
    customerId: z.string().trim().min(1).max(128).nullable().optional(),
    password: z.string().min(6).max(200).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.role === 'customer' && data.teamId != null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Customer accounts must not have a teamId.',
        path: ['teamId'],
      })
    }
    if (data.role !== 'customer' && data.customerId != null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Staff accounts must not have a customerId.',
        path: ['customerId'],
      })
    }
  })

export const authRouter = Router()

authRouter.post(
  '/auth/login',
  asyncHandler(async (req, res) => {
    const parsed = loginSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_CREDENTIALS_INPUT')
    }
    const emailLower = parsed.data.email.toLowerCase()
    const db = getDb()
    const userRes = await db.query<{
      uid: string
      display_name: string
      email: string
      password_hash: string
      role: UserProfile['role']
      team_id: string | null
      customer_id: string | null
      is_active: boolean
      last_sign_in_at: Date | string | null
    }>(
      `SELECT uid, display_name, email, password_hash, role, team_id, customer_id, is_active, last_sign_in_at
       FROM users
       WHERE email_lower = $1`,
      [emailLower],
    )
    const row = userRes.rows[0]
    if (!row) {
      throw new AppError('unauthenticated', 'INVALID_CREDENTIALS')
    }
    const passwordOk = await verifyPassword(parsed.data.password, row.password_hash)
    if (!passwordOk) {
      throw new AppError('unauthenticated', 'INVALID_CREDENTIALS')
    }
    if (!row.is_active) {
      throw new AppError('permission-denied', 'ACCOUNT_DISABLED')
    }

    const updated = await db.query<{ last_sign_in_at: Date }>(
      `UPDATE users SET last_sign_in_at = NOW(), updated_at = NOW() WHERE uid = $1 RETURNING last_sign_in_at`,
      [row.uid],
    )
    const profile = mapUserRow({
      ...row,
      last_sign_in_at: updated.rows[0]?.last_sign_in_at ?? new Date(),
    })
    const token = signSessionToken(profile.uid, profile.role)

    res.json({ token, profile })
  }),
)

authRouter.get(
  '/auth/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ profile: req.user! })
  }),
)

authRouter.post(
  '/auth/logout',
  requireAuth,
  asyncHandler(async (_req, res) => {
    res.json({ ok: true })
  }),
)

authRouter.post(
  '/auth/forgot-password',
  asyncHandler(async (req, res) => {
    const parsed = forgotPasswordSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_EMAIL')
    }
    const emailLower = parsed.data.email.toLowerCase()
    const db = getDb()
    const userRes = await db.query<{ uid: string; is_active: boolean }>(
      'SELECT uid, is_active FROM users WHERE email_lower = $1',
      [emailLower],
    )
    const row = userRes.rows[0]
    let devResetLink: string | undefined
    if (row && row.is_active) {
      const { rawToken, tokenHash } = generateResetToken()
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000) // 1 hour
      await db.query(
        `INSERT INTO password_reset_tokens (token_hash, uid, expires_at)
         VALUES ($1, $2, $3)`,
        [tokenHash, row.uid, expiresAt],
      )
      if (serverConfig.nodeEnv !== 'production') {
        devResetLink = `${serverConfig.frontendUrl}/forgot-password?token=${rawToken}`
      }
    }

    res.json({
      ok: true,
      ...(devResetLink ? { devResetLink } : {}),
    })
  }),
)

authRouter.post(
  '/auth/reset-password',
  asyncHandler(async (req, res) => {
    const parsed = resetPasswordSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_RESET_PAYLOAD')
    }
    const tokenHash = hashResetToken(parsed.data.token)
    const db = getDb()

    await db.withTransaction(async (tx) => {
      const tokRes = await tx.query<{
        uid: string
        expires_at: Date | string
        used_at: Date | string | null
      }>(
        `SELECT uid, expires_at, used_at
         FROM password_reset_tokens
         WHERE token_hash = $1
         FOR UPDATE`,
        [tokenHash],
      )
      const tok = tokRes.rows[0]
      if (!tok || tok.used_at || new Date(tok.expires_at).getTime() < Date.now()) {
        throw new AppError('failed-precondition', 'RESET_TOKEN_INVALID_OR_EXPIRED')
      }
      const nextHash = await hashPassword(parsed.data.newPassword)
      await tx.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE uid = $2', [
        nextHash,
        tok.uid,
      ])
      await tx.query('UPDATE password_reset_tokens SET used_at = NOW() WHERE token_hash = $1', [
        tokenHash,
      ])
    })

    res.json({ ok: true })
  }),
)

authRouter.get(
  '/team/members',
  requireAuth,
  requireRole('admin', 'manager'),
  asyncHandler(async (_req, res) => {
    const db = getDb()
    const rows = await db.query<{
      uid: string
      display_name: string
      email: string
      role: UserProfile['role']
      team_id: string | null
      customer_id: string | null
      is_active: boolean
      last_sign_in_at: Date | string | null
    }>(
      `SELECT uid, display_name, email, role, team_id, customer_id, is_active, last_sign_in_at
       FROM users
       ORDER BY display_name ASC
       LIMIT 500`,
    )
    const members = rows.rows.map(mapUserRow)
    res.json({ members })
  }),
)

authRouter.post(
  '/team/provision',
  requireAuth,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const parsed = provisionUserSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_USER_PROFILE', parsed.error.flatten())
    }
    const { email, displayName, role, teamId, customerId, password } = parsed.data
    const emailLower = email.toLowerCase()
    const uid = newId('usr')
    const initialPassword = password ?? newId('pwd')
    const passwordHash = await hashPassword(initialPassword)
    const { rawToken, tokenHash } = generateResetToken()
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)

    const db = getDb()
    await db.withTransaction(async (tx) => {
      const existing = await tx.query('SELECT uid FROM users WHERE email_lower = $1', [emailLower])
      if (existing.rowCount > 0) {
        throw new AppError('already-exists', 'EMAIL_ALREADY_REGISTERED')
      }
      await tx.query(
        `INSERT INTO users (uid, display_name, email, email_lower, password_hash, role, team_id, customer_id, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)`,
        [
          uid,
          displayName,
          email,
          emailLower,
          passwordHash,
          role,
          role === 'customer' ? null : (teamId ?? null),
          role === 'customer' ? (customerId ?? null) : null,
        ],
      )
      await tx.query(
        `INSERT INTO password_reset_tokens (token_hash, uid, expires_at)
         VALUES ($1, $2, $3)`,
        [tokenHash, uid, expiresAt],
      )
    })

    const passwordResetLink = `${serverConfig.frontendUrl}/forgot-password?token=${rawToken}`
    res.status(201).json({ uid, email, passwordResetLink })
  }),
)
