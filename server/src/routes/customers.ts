import { Router } from 'express'
import { z } from 'zod'
import {
  assertAssignableAgent,
  assertCustomerScope,
  isManagerOrAdmin,
  requireAuth,
  requireRole,
} from '../auth/middleware.js'
import { getDb } from '../db/pool.js'
import { AppError, asyncHandler } from '../errors.js'
import { newId, objectIdSchema, toIso } from '../shared/ids.js'

const customerSegments = ['trial', 'standard', 'vip', 'enterprise'] as const
const customerStatuses = ['lead', 'active', 'suspended', 'churned'] as const
const transitionReasons = ['voluntary', 'involuntary', 'payment_failure', 'contract_expired'] as const

const phoneSchema = z
  .string()
  .trim()
  .max(40)
  .refine((v) => v === '' || /^\+?[0-9][0-9\s().-]{6,19}$/.test(v), 'INVALID_PHONE')

const createCustomerSchema = z
  .object({
    fullName: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(254),
    phone: phoneSchema.optional().default(''),
    company: z.string().trim().max(160).optional().default(''),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
    segment: z.enum(customerSegments).optional().default('standard'),
    assignedAgentId: objectIdSchema.nullable().optional().default(null),
    customerStatus: z.enum(customerStatuses).optional(),
    activatedAt: z.union([z.string(), z.date()]).nullable().optional(),
    churnedAt: z.union([z.string(), z.date()]).nullable().optional(),
    subscriptionEndAt: z.union([z.string(), z.date()]).nullable().optional(),
    confirmDuplicate: z.boolean().optional().default(false),
  })
  .strict()

const updateCustomerSchema = z
  .object({
    fullName: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(254),
    phone: phoneSchema.optional().default(''),
    company: z.string().trim().max(160).optional().default(''),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
    segment: z.enum(customerSegments).optional().default('standard'),
    assignedAgentId: objectIdSchema.nullable().optional().default(null),
    confirmDuplicate: z.boolean().optional().default(false),
  })
  .strict()

const transitionStatusSchema = z
  .object({
    newStatus: z.enum(customerStatuses),
    newSegment: z.enum(customerSegments).optional(),
    transitionReason: z.enum(transitionReasons).nullable().optional(),
    effectiveAt: z.coerce.date().optional(),
  })
  .strict()

const extendTrialSchema = z
  .object({
    additionalDays: z.number().int().min(1).max(90),
    reason: z.string().trim().max(200).optional(),
  })
  .strict()

interface CustomerRow {
  id: string
  full_name: string
  email: string
  phone: string
  company: string
  tags: string[]
  segment: (typeof customerSegments)[number]
  assigned_agent_id: string | null
  customer_status: (typeof customerStatuses)[number]
  activated_at: Date | string | null
  churned_at: Date | string | null
  subscription_end_at: Date | string | null
  created_by: string
  updated_by: string
  created_at: Date | string
  updated_at: Date | string
}

function mapCustomerRow(row: CustomerRow) {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    company: row.company,
    tags: Array.isArray(row.tags) ? row.tags : [],
    segment: row.segment,
    assignedAgentId: row.assigned_agent_id,
    customerStatus: row.customer_status,
    activatedAt: toIso(row.activated_at),
    churnedAt: toIso(row.churned_at),
    subscriptionEndAt: toIso(row.subscription_end_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }
}

function normalizeTags(tags: string[]): string[] {
  return Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)))
}

function isValidStatusTransition(
  from: (typeof customerStatuses)[number],
  to: (typeof customerStatuses)[number],
): boolean {
  if (from === to) return true
  if (from === 'lead' && to === 'active') return true
  if (from === 'active' && (to === 'suspended' || to === 'churned')) return true
  if (from === 'suspended' && (to === 'active' || to === 'churned')) return true
  if (from === 'churned' && to === 'active') return true
  return false
}

function transitionEventType(
  from: (typeof customerStatuses)[number],
  to: (typeof customerStatuses)[number],
): string {
  if (from === to) return 'customer_updated'
  if (from === 'lead' && to === 'active') return 'customer_activated'
  if (from === 'active' && to === 'suspended') return 'customer_suspended'
  if (from === 'suspended' && to === 'active') return 'customer_resumed'
  if (to === 'churned') return 'customer_churned'
  if (from === 'churned' && to === 'active') return 'customer_reactivated'
  return 'customer_updated'
}

export const customersRouter = Router()

customersRouter.get(
  '/customers/staff',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (_req, res) => {
    const db = getDb()
    const rows = await db.query<{ uid: string; display_name: string; team_id: string | null }>(
      `SELECT uid, display_name, team_id
       FROM users
       WHERE role = 'agent' AND is_active = TRUE
       ORDER BY display_name ASC
       LIMIT 500`,
    )
    res.json({
      staff: rows.rows.map((r) => ({
        uid: r.uid,
        displayName: r.display_name,
        teamId: r.team_id,
      })),
    })
  }),
)

customersRouter.get(
  '/customers',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const profile = req.user!
    const db = getDb()
    const rows = isManagerOrAdmin(profile)
      ? await db.query<CustomerRow>('SELECT * FROM customers ORDER BY full_name ASC LIMIT 1000')
      : await db.query<CustomerRow>(
          'SELECT * FROM customers WHERE assigned_agent_id = $1 ORDER BY full_name ASC LIMIT 1000',
          [profile.uid],
        )
    res.json({ customers: rows.rows.map(mapCustomerRow) })
  }),
)

customersRouter.get(
  '/customers/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_CUSTOMER_ID')

    const db = getDb()
    const result = await db.query<CustomerRow>('SELECT * FROM customers WHERE id = $1', [id.data])
    const row = result.rows[0]
    if (!row) {
      throw new AppError('not-found', 'CUSTOMER_NOT_FOUND')
    }
    assertCustomerScope(req.user!, row)
    res.json({ customer: mapCustomerRow(row) })
  }),
)

customersRouter.get(
  '/customers/:id/events',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_CUSTOMER_ID')

    const db = getDb()
    const custRes = await db.query<{ id: string; assigned_agent_id: string | null }>(
      'SELECT id, assigned_agent_id FROM customers WHERE id = $1',
      [id.data],
    )
    const cust = custRes.rows[0]
    if (!cust) throw new AppError('not-found', 'CUSTOMER_NOT_FOUND')
    assertCustomerScope(req.user!, cust)

    const eventsRes = await db.query<{
      id: string
      type: string
      actor_uid: string
      summary: string
      changes: unknown
      created_at: Date | string
    }>(
      `SELECT id, type, actor_uid, summary, changes, created_at
       FROM customer_events
       WHERE customer_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [id.data],
    )
    res.json({
      events: eventsRes.rows.map((e) => ({
        id: e.id,
        type: e.type,
        actorUid: e.actor_uid,
        summary: e.summary,
        changes: Array.isArray(e.changes) ? e.changes : [],
        createdAt: toIso(e.created_at),
      })),
    })
  }),
)

customersRouter.post(
  '/customers',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const parsed = createCustomerSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_CUSTOMER_INPUT', parsed.error.flatten())
    }
    const profile = req.user!
    const input = parsed.data
    const assignedAgentId = input.assignedAgentId ?? null

    if (profile.role === 'agent' && assignedAgentId !== profile.uid) {
      throw new AppError('permission-denied', 'AGENTS_MAY_ONLY_ASSIGN_THEMSELVES')
    }

    const db = getDb()
    if (assignedAgentId) {
      await assertAssignableAgent(assignedAgentId, db)
    }

    const emailLower = input.email.toLowerCase()
    if (!input.confirmDuplicate) {
      const dup = await db.query('SELECT id FROM customers WHERE LOWER(email) = $1 LIMIT 1', [
        emailLower,
      ])
      if (dup.rowCount > 0) {
        throw new AppError(
          'already-exists',
          'Đã tồn tại khách hàng sử dụng email này. Xác nhận nếu bạn vẫn muốn tạo bản ghi mới.',
        )
      }
    }

    const customerId = newId('cust')
    const tags = normalizeTags(input.tags)
    const status = input.customerStatus ?? 'lead'
    const activatedAt = input.activatedAt ? new Date(input.activatedAt) : null
    const churnedAt = input.churnedAt ? new Date(input.churnedAt) : null
    const subscriptionEndAt = input.subscriptionEndAt ? new Date(input.subscriptionEndAt) : null

    await db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO customers (
           id, full_name, email, phone, company, tags, segment, assigned_agent_id,
           customer_status, activated_at, churned_at, subscription_end_at, created_by, updated_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13)`,
        [
          customerId,
          input.fullName,
          emailLower,
          input.phone,
          input.company,
          tags,
          input.segment,
          assignedAgentId,
          status,
          activatedAt,
          churnedAt,
          subscriptionEndAt,
          profile.uid,
        ],
      )
      await tx.query(
        `INSERT INTO customer_events (id, customer_id, type, actor_uid, summary, changes)
         VALUES ($1, $2, 'customer_created', $3, $4, '[]'::jsonb)`,
        [newId('cev'), customerId, profile.uid, `Tạo hồ sơ khách hàng ${input.fullName}.`],
      )
    })

    res.status(201).json({ customerId })
  }),
)

customersRouter.patch(
  '/customers/:id',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_CUSTOMER_ID')

    const parsed = updateCustomerSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_CUSTOMER_INPUT', parsed.error.flatten())
    }
    const profile = req.user!
    const input = parsed.data
    const db = getDb()

    await db.withTransaction(async (tx) => {
      const existingRes = await tx.query<CustomerRow>(
        'SELECT * FROM customers WHERE id = $1 FOR UPDATE',
        [id.data],
      )
      const current = existingRes.rows[0]
      if (!current) throw new AppError('not-found', 'CUSTOMER_NOT_FOUND')
      assertCustomerScope(profile, current)

      const nextAssigned = input.assignedAgentId ?? null
      if (profile.role === 'agent' && nextAssigned !== profile.uid) {
        throw new AppError('permission-denied', 'AGENTS_MAY_ONLY_ASSIGN_THEMSELVES')
      }
      if (nextAssigned) {
        await assertAssignableAgent(nextAssigned, tx)
      }

      const emailLower = input.email.toLowerCase()
      const tags = normalizeTags(input.tags)
      const changes: Array<{ field: string; from: unknown; to: unknown }> = []

      const compare = (field: string, fromVal: unknown, toVal: unknown) => {
        if (JSON.stringify(fromVal) !== JSON.stringify(toVal)) {
          changes.push({ field, from: fromVal, to: toVal })
        }
      }
      compare('fullName', current.full_name, input.fullName)
      compare('email', current.email, emailLower)
      compare('phone', current.phone, input.phone)
      compare('company', current.company, input.company)
      compare('tags', current.tags ?? [], tags)
      compare('segment', current.segment, input.segment)
      compare('assignedAgentId', current.assigned_agent_id, nextAssigned)

      if (changes.length === 0) return

      await tx.query(
        `UPDATE customers
         SET full_name = $2, email = $3, phone = $4, company = $5,
             tags = $6, segment = $7, assigned_agent_id = $8,
             updated_by = $9, updated_at = NOW()
         WHERE id = $1`,
        [
          id.data,
          input.fullName,
          emailLower,
          input.phone,
          input.company,
          tags,
          input.segment,
          nextAssigned,
          profile.uid,
        ],
      )
      await tx.query(
        `INSERT INTO customer_events (id, customer_id, type, actor_uid, summary, changes)
         VALUES ($1, $2, 'customer_updated', $3, $4, $5::jsonb)`,
        [
          newId('cev'),
          id.data,
          profile.uid,
          `Cập nhật ${changes.length} trường thông tin khách hàng.`,
          JSON.stringify(changes),
        ],
      )
    })

    res.json({ customerId: id.data })
  }),
)

customersRouter.post(
  '/customers/:id/transition',
  requireAuth,
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_CUSTOMER_ID')
    const parsed = transitionStatusSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_TRANSITION_INPUT', parsed.error.flatten())
    }
    const profile = req.user!
    const { newStatus, newSegment, transitionReason, effectiveAt } = parsed.data
    const db = getDb()

    await db.withTransaction(async (tx) => {
      const existingRes = await tx.query<CustomerRow>(
        'SELECT * FROM customers WHERE id = $1 FOR UPDATE',
        [id.data],
      )
      const current = existingRes.rows[0]
      if (!current) throw new AppError('not-found', 'CUSTOMER_NOT_FOUND')

      if (!isValidStatusTransition(current.customer_status, newStatus)) {
        throw new AppError('failed-precondition', 'INVALID_STATUS_TRANSITION')
      }

      const targetSegment = newSegment ?? current.segment
      if (newStatus === 'active' && targetSegment === 'trial') {
        throw new AppError('failed-precondition', 'ACTIVATED_CUSTOMER_CANNOT_REMAIN_TRIAL')
      }

      const eventType = transitionEventType(current.customer_status, newStatus)
      const now = effectiveAt ?? new Date()
      let activatedAt = current.activated_at ? new Date(current.activated_at) : null
      let churnedAt = current.churned_at ? new Date(current.churned_at) : null

      if (eventType === 'customer_activated' && !activatedAt) {
        activatedAt = now
      }
      if (eventType === 'customer_churned') {
        churnedAt = now
      } else if (eventType === 'customer_reactivated') {
        churnedAt = null
      }

      await tx.query(
        `UPDATE customers
         SET customer_status = $2, segment = $3, activated_at = $4, churned_at = $5,
             updated_by = $6, updated_at = NOW()
         WHERE id = $1`,
        [id.data, newStatus, targetSegment, activatedAt, churnedAt, profile.uid],
      )

      await tx.query(
        `INSERT INTO customer_events (id, customer_id, type, actor_uid, summary, effective_at, transition_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          newId('cev'),
          id.data,
          eventType,
          profile.uid,
          `Chuyển trạng thái khách hàng từ ${current.customer_status} sang ${newStatus}.`,
          now,
          transitionReason ?? null,
        ],
      )
    })

    res.json({ success: true, customerId: id.data, newStatus })
  }),
)

customersRouter.post(
  '/customers/:id/extend-trial',
  requireAuth,
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_CUSTOMER_ID')
    const parsed = extendTrialSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_TRIAL_EXTENSION_INPUT')
    }
    const profile = req.user!
    const db = getDb()

    await db.withTransaction(async (tx) => {
      const existingRes = await tx.query<CustomerRow>(
        'SELECT * FROM customers WHERE id = $1 FOR UPDATE',
        [id.data],
      )
      const current = existingRes.rows[0]
      if (!current) throw new AppError('not-found', 'CUSTOMER_NOT_FOUND')
      if (current.segment !== 'trial' || current.customer_status !== 'lead') {
        throw new AppError('failed-precondition', 'ONLY_ACTIVE_TRIALS_CAN_BE_EXTENDED')
      }
      await tx.query(
        `INSERT INTO customer_events (id, customer_id, type, actor_uid, summary, trial_extension_days)
         VALUES ($1, $2, 'trial_extended', $3, $4, $5)`,
        [
          newId('cev'),
          id.data,
          profile.uid,
          parsed.data.reason
            ? `Gia hạn dùng thử ${parsed.data.additionalDays} ngày (${parsed.data.reason}).`
            : `Gia hạn dùng thử ${parsed.data.additionalDays} ngày.`,
          parsed.data.additionalDays,
        ],
      )
    })

    res.json({ success: true, customerId: id.data, additionalDays: parsed.data.additionalDays })
  }),
)
