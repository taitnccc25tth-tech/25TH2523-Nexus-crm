import { Router } from 'express'
import { z } from 'zod'
import {
  assertAssignableStaff,
  assertTicketScope,
  isManagerOrAdmin,
  isStaff,
  requireAuth,
  requireCustomerId,
  requireRole,
} from '../auth/middleware.js'
import { getDb, type DbExecutor } from '../db/pool.js'
import { AppError, asyncHandler } from '../errors.js'
import { newId, objectIdSchema, toIso } from '../shared/ids.js'

export const TICKET_CATEGORIES = ['general', 'billing', 'technical', 'account', 'other'] as const
export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const
export const TICKET_STATUSES = [
  'new',
  'in_progress',
  'waiting_customer',
  'resolved',
  'closed',
] as const
export const TICKET_SOURCES = ['portal', 'chatbot', 'email', 'phone', 'staff'] as const

const SLA_HOURS_BY_PRIORITY: Record<(typeof TICKET_PRIORITIES)[number], number> = {
  urgent: 4,
  high: 8,
  normal: 24,
  low: 48,
}

export function computeFirstResponseDueAt(
  priority: (typeof TICKET_PRIORITIES)[number],
  fromDate = new Date(),
): Date {
  const hours = SLA_HOURS_BY_PRIORITY[priority] ?? 24
  return new Date(fromDate.getTime() + hours * 60 * 60 * 1000)
}

export async function allocateTicketNumber(tx: DbExecutor): Promise<string> {
  const year = new Date().getUTCFullYear()
  const res = await tx.query<{ value: number }>(
    `INSERT INTO ticket_counters (year, value, updated_at)
     VALUES ($1, 1, NOW())
     ON CONFLICT (year)
     DO UPDATE SET value = ticket_counters.value + 1, updated_at = NOW()
     RETURNING value`,
    [year],
  )
  const seq = res.rows[0]?.value ?? 1
  return `NX-${year}-${String(seq).padStart(6, '0')}`
}

const VALID_TRANSITIONS: Record<string, Set<string>> = {
  new: new Set(['in_progress', 'waiting_customer', 'resolved', 'closed']),
  in_progress: new Set(['waiting_customer', 'resolved', 'closed']),
  waiting_customer: new Set(['in_progress', 'resolved', 'closed']),
  resolved: new Set(['closed', 'in_progress']),
  closed: new Set(['in_progress']),
}

const createTicketSchema = z
  .object({
    customerId: objectIdSchema.nullable().optional(),
    subject: z.string().trim().min(3).max(200),
    description: z.string().trim().min(1).max(5000),
    category: z.enum(TICKET_CATEGORIES).optional().default('general'),
    priority: z.enum(TICKET_PRIORITIES).optional().default('normal'),
    source: z.enum(TICKET_SOURCES).optional().default('portal'),
    conversationId: objectIdSchema.nullable().optional(),
    assignedAgentId: objectIdSchema.nullable().optional(),
  })
  .strict()

const updateTicketSchema = z
  .object({
    subject: z.string().trim().min(3).max(200).optional(),
    description: z.string().trim().min(1).max(5000).optional(),
    category: z.enum(TICKET_CATEGORIES).optional(),
    priority: z.enum(TICKET_PRIORITIES).optional(),
  })
  .strict()

const changeStatusSchema = z
  .object({
    status: z.enum(TICKET_STATUSES),
  })
  .strict()

const assignTicketSchema = z
  .object({
    assignedAgentId: objectIdSchema.nullable(),
  })
  .strict()

const addCommentSchema = z
  .object({
    body: z.string().trim().min(1).max(3000),
    isInternal: z.boolean().optional().default(false),
  })
  .strict()

interface TicketRow {
  id: string
  ticket_number: string
  customer_id: string
  subject: string
  description: string
  category: string
  priority: string
  status: string
  assigned_agent_id: string | null
  source: string
  conversation_id: string | null
  created_by: string
  resolved_at: Date | string | null
  first_response_at: Date | string | null
  first_response_due_at: Date | string
  created_at: Date | string
  updated_at: Date | string
}

export function mapTicketRow(row: TicketRow) {
  return {
    id: row.id,
    ticketNumber: row.ticket_number,
    customerId: row.customer_id,
    subject: row.subject,
    description: row.description,
    category: row.category,
    priority: row.priority,
    status: row.status,
    assignedAgentId: row.assigned_agent_id,
    source: row.source,
    conversationId: row.conversation_id,
    createdBy: row.created_by,
    resolvedAt: toIso(row.resolved_at),
    firstResponseAt: toIso(row.first_response_at),
    firstResponseDueAt: toIso(row.first_response_due_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }
}

export const ticketsRouter = Router()

ticketsRouter.get(
  '/tickets',
  requireAuth,
  asyncHandler(async (req, res) => {
    const profile = req.user!
    const db = getDb()

    const rawStatus = typeof req.query.status === 'string' ? req.query.status : undefined
    const rawPriority = typeof req.query.priority === 'string' ? req.query.priority : undefined
    const rawCustomerId = typeof req.query.customerId === 'string' ? req.query.customerId : undefined
    const rawAssigned =
      typeof req.query.assignedAgentId === 'string' ? req.query.assignedAgentId : undefined
    const rawBefore =
      typeof req.query.beforeCreatedAt === 'string' ? req.query.beforeCreatedAt : undefined
    const rawPageSize = Number(req.query.pageSize ?? 50)
    const pageSize = Math.min(Math.max(Number.isFinite(rawPageSize) ? rawPageSize : 50, 1), 100)

    const conditions: string[] = []
    const params: unknown[] = []
    const addParam = (val: unknown) => {
      params.push(val)
      return `$${params.length}`
    }

    if (profile.role === 'customer') {
      const cid = requireCustomerId(profile)
      conditions.push(`customer_id = ${addParam(cid)}`)
    } else if (profile.role === 'agent') {
      if (rawAssigned && rawAssigned !== profile.uid) {
        throw new AppError('permission-denied', 'TICKET_OUT_OF_SCOPE')
      }
      conditions.push(`(assigned_agent_id = ${addParam(profile.uid)} OR assigned_agent_id IS NULL)`)
      if (rawCustomerId) {
        conditions.push(`customer_id = ${addParam(rawCustomerId)}`)
      }
    } else {
      if (rawCustomerId) conditions.push(`customer_id = ${addParam(rawCustomerId)}`)
      if (rawAssigned) conditions.push(`assigned_agent_id = ${addParam(rawAssigned)}`)
    }

    if (rawStatus && rawStatus !== 'all') {
      conditions.push(`status = ${addParam(rawStatus)}`)
    }
    if (rawPriority) {
      conditions.push(`priority = ${addParam(rawPriority)}`)
    }
    if (rawBefore) {
      const parsedBefore = new Date(rawBefore)
      if (!Number.isNaN(parsedBefore.getTime())) {
        conditions.push(`created_at < ${addParam(parsedBefore)}`)
      }
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const limitParam = addParam(pageSize + 1)

    const rows = await db.query<TicketRow>(
      `SELECT * FROM tickets ${whereSql} ORDER BY created_at DESC LIMIT ${limitParam}`,
      params,
    )

    const hasMore = rows.rows.length > pageSize
    const sliced = hasMore ? rows.rows.slice(0, pageSize) : rows.rows
    res.json({
      tickets: sliced.map(mapTicketRow),
      hasMore,
      nextBeforeCreatedAt:
        hasMore && sliced.length > 0 ? toIso(sliced[sliced.length - 1].created_at) : null,
    })
  }),
)

ticketsRouter.post(
  '/tickets',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = createTicketSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_TICKET_INPUT', parsed.error.flatten())
    }
    const profile = req.user!
    const input = parsed.data

    if (input.source === 'chatbot' && !isStaff(profile)) {
      throw new AppError('permission-denied', 'CHATBOT_SOURCE_REQUIRES_STAFF')
    }

    let customerId = input.customerId ?? null
    let assignedAgentId = input.assignedAgentId ?? null

    if (profile.role === 'customer') {
      const ownCustomerId = requireCustomerId(profile)
      if (customerId && customerId !== ownCustomerId) {
        throw new AppError('permission-denied', 'CUSTOMER_CANNOT_CREATE_FOR_OTHERS')
      }
      if (assignedAgentId != null) {
        throw new AppError('permission-denied', 'CUSTOMER_CANNOT_ASSIGN_AGENT')
      }
      customerId = ownCustomerId
      assignedAgentId = null
    } else {
      if (!customerId) {
        throw new AppError('invalid-argument', 'CUSTOMER_ID_REQUIRED')
      }
      if (profile.role === 'agent' && assignedAgentId && assignedAgentId !== profile.uid) {
        throw new AppError('permission-denied', 'AGENT_CANNOT_ASSIGN_OTHERS')
      }
    }

    const db = getDb()
    const created = await db.withTransaction(async (tx) => {
      const custRes = await tx.query('SELECT id FROM customers WHERE id = $1', [customerId])
      if (custRes.rowCount === 0) {
        throw new AppError('not-found', 'CUSTOMER_NOT_FOUND')
      }
      if (assignedAgentId) {
        await assertAssignableStaff(assignedAgentId, tx)
      }

      const ticketId = newId('tkt')
      const ticketNumber = await allocateTicketNumber(tx)
      const now = new Date()
      const firstResponseDueAt = computeFirstResponseDueAt(input.priority, now)

      await tx.query(
        `INSERT INTO tickets (
           id, ticket_number, customer_id, subject, description, category, priority,
           status, assigned_agent_id, source, conversation_id, created_by,
           first_response_due_at, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'new',$8,$9,$10,$11,$12,$13,$13)`,
        [
          ticketId,
          ticketNumber,
          customerId,
          input.subject,
          input.description,
          input.category,
          input.priority,
          assignedAgentId,
          input.source,
          input.conversationId ?? null,
          profile.uid,
          firstResponseDueAt,
          now,
        ],
      )

      await tx.query(
        `INSERT INTO ticket_events (id, ticket_id, type, actor_uid, from_value, to_value)
         VALUES ($1, $2, 'ticket_created', $3, NULL, $4)`,
        [newId('tev'), ticketId, profile.uid, ticketNumber],
      )

      if (assignedAgentId) {
        await tx.query(
          `INSERT INTO ticket_events (id, ticket_id, type, actor_uid, from_value, to_value)
           VALUES ($1, $2, 'assigned', $3, NULL, $4)`,
          [newId('tev'), ticketId, profile.uid, assignedAgentId],
        )
      }

      return { ticketId, ticketNumber }
    })

    res.status(201).json(created)
  }),
)

ticketsRouter.get(
  '/tickets/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_TICKET_ID')
    const profile = req.user!
    const db = getDb()

    const ticketRes = await db.query<TicketRow>('SELECT * FROM tickets WHERE id = $1', [id.data])
    const ticket = ticketRes.rows[0]
    if (!ticket) throw new AppError('not-found', 'TICKET_NOT_FOUND')
    assertTicketScope(profile, ticket)

    const staff = isStaff(profile)
    const commentsRes = staff
      ? await db.query<{
          id: string
          body: string
          author_uid: string
          author_role: string
          is_internal: boolean
          created_at: Date | string
        }>(
          `SELECT id, body, author_uid, author_role, is_internal, created_at
           FROM ticket_comments
           WHERE ticket_id = $1
           ORDER BY created_at ASC
           LIMIT 100`,
          [id.data],
        )
      : await db.query<{
          id: string
          body: string
          author_uid: string
          author_role: string
          is_internal: boolean
          created_at: Date | string
        }>(
          `SELECT id, body, author_uid, author_role, is_internal, created_at
           FROM ticket_comments
           WHERE ticket_id = $1 AND is_internal = FALSE
           ORDER BY created_at ASC
           LIMIT 100`,
          [id.data],
        )

    const events = staff
      ? (
          await db.query<{
            id: string
            type: string
            actor_uid: string
            from_value: string | null
            to_value: string | null
            created_at: Date | string
          }>(
            `SELECT id, type, actor_uid, from_value, to_value, created_at
             FROM ticket_events
             WHERE ticket_id = $1
             ORDER BY created_at DESC
             LIMIT 100`,
            [id.data],
          )
        ).rows.map((e) => ({
          id: e.id,
          type: e.type,
          actorUid: e.actor_uid,
          fromValue: e.from_value,
          toValue: e.to_value,
          createdAt: toIso(e.created_at),
        }))
      : []

    res.json({
      ticket: mapTicketRow(ticket),
      comments: commentsRes.rows.map((c) => ({
        id: c.id,
        body: c.body,
        authorUid: c.author_uid,
        authorRole: c.author_role,
        isInternal: c.is_internal,
        createdAt: toIso(c.created_at),
      })),
      events,
    })
  }),
)

ticketsRouter.patch(
  '/tickets/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_TICKET_ID')
    const profile = req.user!
    if (!isStaff(profile)) {
      throw new AppError('permission-denied', 'CUSTOMER_CANNOT_UPDATE_TICKET')
    }
    const parsed = updateTicketSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_TICKET_UPDATE')
    }

    const db = getDb()
    const changedFields = await db.withTransaction(async (tx) => {
      const existing = await tx.query<TicketRow>('SELECT * FROM tickets WHERE id = $1 FOR UPDATE', [
        id.data,
      ])
      const ticket = existing.rows[0]
      if (!ticket) throw new AppError('not-found', 'TICKET_NOT_FOUND')
      assertTicketScope(profile, ticket)

      const changed: string[] = []
      const nextSubject = parsed.data.subject ?? ticket.subject
      const nextDescription = parsed.data.description ?? ticket.description
      const nextCategory = parsed.data.category ?? ticket.category
      const nextPriority = parsed.data.priority ?? ticket.priority

      if (nextSubject !== ticket.subject) changed.push('subject')
      if (nextDescription !== ticket.description) changed.push('description')
      if (nextCategory !== ticket.category) changed.push('category')
      if (nextPriority !== ticket.priority) changed.push('priority')

      if (changed.length === 0) return []

      await tx.query(
        `UPDATE tickets
         SET subject = $2, description = $3, category = $4, priority = $5, updated_at = NOW()
         WHERE id = $1`,
        [id.data, nextSubject, nextDescription, nextCategory, nextPriority],
      )
      await tx.query(
        `INSERT INTO ticket_events (id, ticket_id, type, actor_uid, from_value, to_value)
         VALUES ($1, $2, 'ticket_updated', $3, NULL, $4)`,
        [newId('tev'), id.data, profile.uid, changed.join(',')],
      )
      return changed
    })

    res.json({ ticketId: id.data, changedFields })
  }),
)

ticketsRouter.post(
  '/tickets/:id/status',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_TICKET_ID')
    const parsed = changeStatusSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_TICKET_STATUS')
    }
    const profile = req.user!
    const nextStatus = parsed.data.status
    const db = getDb()

    await db.withTransaction(async (tx) => {
      const existing = await tx.query<TicketRow>('SELECT * FROM tickets WHERE id = $1 FOR UPDATE', [
        id.data,
      ])
      const ticket = existing.rows[0]
      if (!ticket) throw new AppError('not-found', 'TICKET_NOT_FOUND')
      assertTicketScope(profile, ticket)

      if (ticket.status === nextStatus) return
      if (!isStaff(profile)) {
        throw new AppError('permission-denied', 'CUSTOMER_CANNOT_CHANGE_STATUS')
      }
      if (!VALID_TRANSITIONS[ticket.status]?.has(nextStatus)) {
        throw new AppError('failed-precondition', 'INVALID_STATUS_TRANSITION')
      }
      if (
        (ticket.status === 'resolved' || ticket.status === 'closed') &&
        nextStatus === 'in_progress' &&
        !isManagerOrAdmin(profile)
      ) {
        throw new AppError('permission-denied', 'MANAGER_ROLE_REQUIRED_TO_REOPEN')
      }

      const now = new Date()
      const resolvedAt = nextStatus === 'resolved' || nextStatus === 'closed' ? now : null
      const firstResponseAt =
        nextStatus === 'in_progress' && !ticket.first_response_at
          ? now
          : ticket.first_response_at
            ? new Date(ticket.first_response_at)
            : null

      await tx.query(
        `UPDATE tickets
         SET status = $2, resolved_at = $3, first_response_at = $4, updated_at = NOW()
         WHERE id = $1`,
        [id.data, nextStatus, resolvedAt, firstResponseAt],
      )
      await tx.query(
        `INSERT INTO ticket_events (id, ticket_id, type, actor_uid, from_value, to_value)
         VALUES ($1, $2, 'status_changed', $3, $4, $5)`,
        [newId('tev'), id.data, profile.uid, ticket.status, nextStatus],
      )
    })

    res.json({ ticketId: id.data, status: nextStatus })
  }),
)

ticketsRouter.post(
  '/tickets/:id/assign',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_TICKET_ID')
    const parsed = assignTicketSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_ASSIGNEE')
    }
    const profile = req.user!
    const nextAssignee = parsed.data.assignedAgentId
    const db = getDb()

    await db.withTransaction(async (tx) => {
      const existing = await tx.query<TicketRow>('SELECT * FROM tickets WHERE id = $1 FOR UPDATE', [
        id.data,
      ])
      const ticket = existing.rows[0]
      if (!ticket) throw new AppError('not-found', 'TICKET_NOT_FOUND')
      assertTicketScope(profile, ticket)

      if (profile.role === 'agent') {
        if (nextAssignee !== null && nextAssignee !== profile.uid) {
          throw new AppError('permission-denied', 'AGENT_CANNOT_ASSIGN_OTHERS')
        }
        if (nextAssignee === null && ticket.assigned_agent_id && ticket.assigned_agent_id !== profile.uid) {
          throw new AppError('permission-denied', 'AGENT_CANNOT_UNASSIGN_OTHERS')
        }
      }
      if (nextAssignee) {
        await assertAssignableStaff(nextAssignee, tx)
      }

      await tx.query(
        'UPDATE tickets SET assigned_agent_id = $2, updated_at = NOW() WHERE id = $1',
        [id.data, nextAssignee],
      )
      await tx.query(
        `INSERT INTO ticket_events (id, ticket_id, type, actor_uid, from_value, to_value)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          newId('tev'),
          id.data,
          nextAssignee ? 'assigned' : 'unassigned',
          profile.uid,
          ticket.assigned_agent_id,
          nextAssignee,
        ],
      )
    })

    res.json({ ticketId: id.data, assignedAgentId: nextAssignee })
  }),
)

ticketsRouter.post(
  '/tickets/:id/comments',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_TICKET_ID')
    const parsed = addCommentSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_COMMENT_INPUT')
    }
    const profile = req.user!
    const { body, isInternal } = parsed.data

    if (!isStaff(profile) && isInternal) {
      throw new AppError('permission-denied', 'CUSTOMER_CANNOT_WRITE_INTERNAL_NOTE')
    }

    const db = getDb()
    const commentId = newId('cmt')
    await db.withTransaction(async (tx) => {
      const existing = await tx.query<TicketRow>('SELECT * FROM tickets WHERE id = $1 FOR UPDATE', [
        id.data,
      ])
      const ticket = existing.rows[0]
      if (!ticket) throw new AppError('not-found', 'TICKET_NOT_FOUND')
      assertTicketScope(profile, ticket)

      await tx.query(
        `INSERT INTO ticket_comments (id, ticket_id, author_uid, author_role, body, is_internal)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [commentId, id.data, profile.uid, profile.role, body, isInternal],
      )

      if (isStaff(profile) && !isInternal && !ticket.first_response_at) {
        await tx.query(
          'UPDATE tickets SET first_response_at = NOW(), updated_at = NOW() WHERE id = $1',
          [id.data],
        )
      } else {
        await tx.query('UPDATE tickets SET updated_at = NOW() WHERE id = $1', [id.data])
      }

      await tx.query(
        `INSERT INTO ticket_events (id, ticket_id, type, actor_uid, from_value, to_value)
         VALUES ($1, $2, $3, $4, NULL, $5)`,
        [
          newId('tev'),
          id.data,
          isInternal ? 'internal_note_added' : 'comment_added',
          profile.uid,
          isInternal ? 'internal' : 'public',
        ],
      )
    })

    res.status(201).json({ commentId, isInternal })
  }),
)
