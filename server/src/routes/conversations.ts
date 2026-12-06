import { Router } from 'express'
import { z } from 'zod'
import {
  assertAssignableStaff,
  assertConversationScope,
  isManagerOrAdmin,
  isStaff,
  requireAuth,
  requireCustomerId,
  requireRole,
} from '../auth/middleware.js'
import { getDb } from '../db/pool.js'
import { AppError, asyncHandler } from '../errors.js'
import {
  emitConversationDetailUpdated,
  emitConversationListChanged,
  emitConversationMessageCreated,
} from '../realtime/socket.js'
import { newId, objectIdSchema, toIso } from '../shared/ids.js'

const ensureConversationSchema = z
  .object({
    customerId: objectIdSchema.nullable().optional(),
    channel: z.enum(['web', 'portal', 'chatbot']).optional().default('portal'),
    ticketId: objectIdSchema.nullable().optional(),
  })
  .strict()

const sendMessageSchema = z
  .object({
    content: z.string().trim().min(1).max(4000),
    messageType: z.enum(['text', 'attachment']).optional().default('text'),
    isInternal: z.boolean().optional().default(false),
  })
  .strict()

const escalateSchema = z
  .object({
    assignedAgentId: objectIdSchema.nullable().optional(),
  })
  .strict()

const participantSchema = z
  .object({
    participantId: objectIdSchema,
  })
  .strict()

interface ConversationRow {
  id: string
  customer_id: string
  participant_uids: string[]
  assigned_agent_id: string | null
  channel: 'web' | 'portal' | 'chatbot'
  status: 'bot' | 'waiting_agent' | 'assigned' | 'closed'
  ticket_id: string | null
  unread_count: number
  last_message_at: Date | string
  last_read_at: Date | string | null
  created_at: Date | string
  updated_at: Date | string
}

interface MessageRow {
  id: string
  conversation_id: string
  sender_id: string
  sender_type: 'customer' | 'agent' | 'bot' | 'system'
  content: string
  message_type: 'text' | 'attachment' | 'system'
  is_internal: boolean
  created_at: Date | string
}

export function mapConversationRow(row: ConversationRow) {
  return {
    id: row.id,
    customerId: row.customer_id,
    participantUids: Array.isArray(row.participant_uids) ? row.participant_uids : [],
    assignedAgentId: row.assigned_agent_id,
    channel: row.channel,
    status: row.status,
    ticketId: row.ticket_id,
    unreadCount: row.unread_count,
    lastMessageAt: toIso(row.last_message_at),
    lastReadAt: toIso(row.last_read_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }
}

export function mapMessageRow(row: MessageRow) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    senderType: row.sender_type,
    content: row.content,
    messageType: row.message_type,
    isInternal: row.is_internal,
    createdAt: toIso(row.created_at),
  }
}

export const conversationsRouter = Router()

conversationsRouter.get(
  '/conversations',
  requireAuth,
  asyncHandler(async (req, res) => {
    const profile = req.user!
    const db = getDb()

    let rows: ConversationRow[]
    if (profile.role === 'customer') {
      const cid = requireCustomerId(profile)
      rows = (
        await db.query<ConversationRow>(
          `SELECT * FROM conversations WHERE customer_id = $1 ORDER BY last_message_at DESC LIMIT 100`,
          [cid],
        )
      ).rows
    } else if (profile.role === 'agent') {
      rows = (
        await db.query<ConversationRow>(
          `SELECT * FROM conversations
           WHERE assigned_agent_id = $1 OR assigned_agent_id IS NULL OR status = 'waiting_agent'
           ORDER BY last_message_at DESC
           LIMIT 100`,
          [profile.uid],
        )
      ).rows
    } else {
      rows = (
        await db.query<ConversationRow>(
          `SELECT * FROM conversations ORDER BY last_message_at DESC LIMIT 100`,
        )
      ).rows
    }

    res.json({ conversations: rows.map(mapConversationRow) })
  }),
)

conversationsRouter.post(
  '/conversations/ensure',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = ensureConversationSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_CONVERSATION_INPUT', parsed.error.flatten())
    }
    const profile = req.user!
    const { channel, ticketId } = parsed.data
    let customerId = parsed.data.customerId ?? null

    if (profile.role === 'customer') {
      const ownCid = requireCustomerId(profile)
      if (customerId && customerId !== ownCid) {
        throw new AppError('permission-denied', 'CUSTOMER_CANNOT_OPEN_FOR_OTHERS')
      }
      customerId = ownCid
    } else if (!customerId) {
      throw new AppError('invalid-argument', 'CUSTOMER_ID_REQUIRED')
    }

    const db = getDb()
    const custRes = await db.query('SELECT id FROM customers WHERE id = $1', [customerId])
    if (custRes.rowCount === 0) {
      throw new AppError('not-found', 'CUSTOMER_NOT_FOUND')
    }

    const existing = await db.query<{ id: string }>(
      `SELECT id FROM conversations
       WHERE customer_id = $1 AND channel = $2 AND status IN ('bot', 'waiting_agent', 'assigned')
       ORDER BY last_message_at DESC
       LIMIT 1`,
      [customerId, channel],
    )
    if (existing.rows[0]) {
      res.json({ conversationId: existing.rows[0].id, created: false })
      return
    }

    const conversationId = newId('conv')
    const initialStatus = channel === 'chatbot' ? 'bot' : 'waiting_agent'
    await db.query(
      `INSERT INTO conversations (
         id, customer_id, participant_uids, assigned_agent_id, channel, status, ticket_id, unread_count
       ) VALUES ($1, $2, $3, NULL, $4, $5, $6, 0)`,
      [conversationId, customerId, [profile.uid], channel, initialStatus, ticketId ?? null],
    )

    emitConversationListChanged({ conversationId, customerId, assignedAgentId: null })
    res.status(201).json({ conversationId, created: true })
  }),
)

conversationsRouter.get(
  '/conversations/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_CONVERSATION_ID')
    const profile = req.user!
    const db = getDb()

    const convRes = await db.query<ConversationRow>('SELECT * FROM conversations WHERE id = $1', [
      id.data,
    ])
    const conv = convRes.rows[0]
    if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
    assertConversationScope(profile, conv)

    const rawLimit = Number(req.query.limit ?? 30)
    const limit = Math.min(Math.max(Number.isFinite(rawLimit) ? rawLimit : 30, 1), 100)
    const rawBefore =
      typeof req.query.beforeCreatedAt === 'string' ? req.query.beforeCreatedAt : undefined

    const conditions = ['conversation_id = $1']
    const params: unknown[] = [id.data]
    if (!isStaff(profile)) {
      conditions.push('is_internal = FALSE')
    }
    if (rawBefore) {
      const beforeDate = new Date(rawBefore)
      if (!Number.isNaN(beforeDate.getTime())) {
        params.push(beforeDate)
        conditions.push(`created_at < $${params.length}`)
      }
    }
    params.push(limit + 1)

    const msgRes = await db.query<MessageRow>(
      `SELECT * FROM conversation_messages
       WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC
       LIMIT $${params.length}`,
      params,
    )
    const hasOlder = msgRes.rows.length > limit
    const sliced = hasOlder ? msgRes.rows.slice(0, limit) : msgRes.rows
    const orderedAsc = [...sliced].reverse().map(mapMessageRow)

    res.json({
      conversation: mapConversationRow(conv),
      messages: orderedAsc,
      hasOlder,
      oldestCreatedAt: orderedAsc.length > 0 ? orderedAsc[0].createdAt : null,
    })
  }),
)

conversationsRouter.post(
  '/conversations/:id/messages',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_CONVERSATION_ID')
    const parsed = sendMessageSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_MESSAGE_INPUT', parsed.error.flatten())
    }
    const profile = req.user!
    const { content, messageType, isInternal } = parsed.data
    if (!isStaff(profile) && isInternal) {
      throw new AppError('permission-denied', 'CUSTOMER_CANNOT_WRITE_INTERNAL_NOTE')
    }

    const db = getDb()
    const messageId = newId('msg')
    const senderType: 'customer' | 'agent' = profile.role === 'customer' ? 'customer' : 'agent'

    const { updatedConv, createdMsg } = await db.withTransaction(async (tx) => {
      const convRes = await tx.query<ConversationRow>(
        'SELECT * FROM conversations WHERE id = $1 FOR UPDATE',
        [id.data],
      )
      const conv = convRes.rows[0]
      if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
      assertConversationScope(profile, conv)
      if (conv.status === 'closed') {
        throw new AppError('failed-precondition', 'CONVERSATION_CLOSED')
      }

      const msgInsert = await tx.query<MessageRow>(
        `INSERT INTO conversation_messages (id, conversation_id, sender_id, sender_type, content, message_type, is_internal)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [messageId, id.data, profile.uid, senderType, content, messageType, isInternal],
      )

      let nextStatus = conv.status
      let nextAssigned = conv.assigned_agent_id
      const nextUnread = senderType === 'customer' ? conv.unread_count + 1 : 0
      if (senderType === 'agent' && conv.status === 'waiting_agent') {
        nextStatus = 'assigned'
        nextAssigned = profile.uid
      }

      const convUpdate = await tx.query<ConversationRow>(
        `UPDATE conversations
         SET status = $2, assigned_agent_id = $3, unread_count = $4,
             last_message_at = NOW(), updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [id.data, nextStatus, nextAssigned, nextUnread],
      )

      return {
        updatedConv: mapConversationRow(convUpdate.rows[0]),
        createdMsg: mapMessageRow(msgInsert.rows[0]),
      }
    })

    emitConversationMessageCreated(id.data, createdMsg)
    emitConversationDetailUpdated(updatedConv)
    emitConversationListChanged({
      conversationId: id.data,
      customerId: updatedConv.customerId,
      assignedAgentId: updatedConv.assignedAgentId,
    })

    res.status(201).json({ messageId, senderType, message: createdMsg })
  }),
)

conversationsRouter.post(
  '/conversations/:id/read',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_CONVERSATION_ID')
    const profile = req.user!
    const db = getDb()

    const updated = await db.withTransaction(async (tx) => {
      const convRes = await tx.query<ConversationRow>(
        'SELECT * FROM conversations WHERE id = $1 FOR UPDATE',
        [id.data],
      )
      const conv = convRes.rows[0]
      if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
      assertConversationScope(profile, conv)
      const up = await tx.query<ConversationRow>(
        `UPDATE conversations
         SET unread_count = 0, last_read_at = NOW(), last_read_by = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [id.data, profile.uid],
      )
      return mapConversationRow(up.rows[0])
    })

    emitConversationDetailUpdated(updated)
    emitConversationListChanged({
      conversationId: id.data,
      customerId: updated.customerId,
      assignedAgentId: updated.assignedAgentId,
    })
    res.json({ conversationId: id.data })
  }),
)

conversationsRouter.post(
  '/conversations/:id/escalate',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_CONVERSATION_ID')
    const parsed = escalateSchema.safeParse(req.body ?? {})
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_ESCALATE_INPUT')
    const profile = req.user!
    const db = getDb()

    const updated = await db.withTransaction(async (tx) => {
      const convRes = await tx.query<ConversationRow>(
        'SELECT * FROM conversations WHERE id = $1 FOR UPDATE',
        [id.data],
      )
      const conv = convRes.rows[0]
      if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
      assertConversationScope(profile, conv)
      if (conv.status === 'closed') {
        throw new AppError('failed-precondition', 'CONVERSATION_CLOSED')
      }

      let nextAssignee: string | null = null
      if (profile.role === 'customer') {
        if (parsed.data.assignedAgentId != null) {
          throw new AppError('permission-denied', 'CUSTOMER_CANNOT_ASSIGN_AGENT')
        }
        nextAssignee = null
      } else if (profile.role === 'agent') {
        if (parsed.data.assignedAgentId && parsed.data.assignedAgentId !== profile.uid) {
          throw new AppError('permission-denied', 'AGENT_CANNOT_ASSIGN_OTHERS')
        }
        nextAssignee = profile.uid
      } else {
        nextAssignee =
          parsed.data.assignedAgentId !== undefined
            ? parsed.data.assignedAgentId
            : conv.assigned_agent_id
        if (nextAssignee) {
          await assertAssignableStaff(nextAssignee, tx)
        }
      }

      const nextStatus = nextAssignee ? 'assigned' : 'waiting_agent'
      const up = await tx.query<ConversationRow>(
        `UPDATE conversations
         SET status = $2, assigned_agent_id = $3, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [id.data, nextStatus, nextAssignee],
      )
      return mapConversationRow(up.rows[0])
    })

    emitConversationDetailUpdated(updated)
    emitConversationListChanged({
      conversationId: id.data,
      customerId: updated.customerId,
      assignedAgentId: updated.assignedAgentId,
    })

    res.json({
      conversationId: id.data,
      status: updated.status,
      assignedAgentId: updated.assignedAgentId,
    })
  }),
)

conversationsRouter.post(
  '/conversations/:id/close',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_CONVERSATION_ID')
    const profile = req.user!
    const db = getDb()

    const updated = await db.withTransaction(async (tx) => {
      const convRes = await tx.query<ConversationRow>(
        'SELECT * FROM conversations WHERE id = $1 FOR UPDATE',
        [id.data],
      )
      const conv = convRes.rows[0]
      if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
      assertConversationScope(profile, conv)
      if (conv.status === 'closed') return mapConversationRow(conv)

      const up = await tx.query<ConversationRow>(
        `UPDATE conversations
         SET status = 'closed', closed_at = NOW(), closed_by = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [id.data, profile.uid],
      )
      return mapConversationRow(up.rows[0])
    })

    emitConversationDetailUpdated(updated)
    emitConversationListChanged({
      conversationId: id.data,
      customerId: updated.customerId,
      assignedAgentId: updated.assignedAgentId,
    })
    res.json({ conversationId: id.data, status: 'closed' })
  }),
)

conversationsRouter.post(
  '/conversations/:id/reopen',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_CONVERSATION_ID')
    const profile = req.user!
    if (!isManagerOrAdmin(profile)) {
      throw new AppError('permission-denied', 'MANAGER_ROLE_REQUIRED_TO_REOPEN')
    }
    const db = getDb()

    const updated = await db.withTransaction(async (tx) => {
      const convRes = await tx.query<ConversationRow>(
        'SELECT * FROM conversations WHERE id = $1 FOR UPDATE',
        [id.data],
      )
      const conv = convRes.rows[0]
      if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
      assertConversationScope(profile, conv)

      const up = await tx.query<ConversationRow>(
        `UPDATE conversations
         SET status = 'waiting_agent', reopened_at = NOW(), reopened_by = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [id.data, profile.uid],
      )
      return mapConversationRow(up.rows[0])
    })

    emitConversationDetailUpdated(updated)
    emitConversationListChanged({
      conversationId: id.data,
      customerId: updated.customerId,
      assignedAgentId: updated.assignedAgentId,
    })
    res.json({ conversationId: id.data, status: 'waiting_agent' })
  }),
)

conversationsRouter.post(
  '/conversations/:id/participants',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_CONVERSATION_ID')
    const parsed = participantSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_PARTICIPANT_ID')
    const profile = req.user!
    const { participantId } = parsed.data
    const db = getDb()

    const updated = await db.withTransaction(async (tx) => {
      const convRes = await tx.query<ConversationRow>(
        'SELECT * FROM conversations WHERE id = $1 FOR UPDATE',
        [id.data],
      )
      const conv = convRes.rows[0]
      if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
      assertConversationScope(profile, conv)

      const userCheck = await tx.query('SELECT uid FROM users WHERE uid = $1', [participantId])
      if (userCheck.rowCount === 0) {
        throw new AppError('not-found', 'PARTICIPANT_NOT_FOUND')
      }

      const nextParticipants = Array.from(new Set([...(conv.participant_uids ?? []), participantId]))
      const up = await tx.query<ConversationRow>(
        `UPDATE conversations SET participant_uids = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id.data, nextParticipants],
      )
      return mapConversationRow(up.rows[0])
    })

    emitConversationDetailUpdated(updated)
    res.json({ conversationId: id.data, participantId })
  }),
)

conversationsRouter.delete(
  '/conversations/:id/participants/:participantId',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    const participantId = objectIdSchema.safeParse(req.params.participantId)
    if (!id.success || !participantId.success) {
      throw new AppError('invalid-argument', 'INVALID_PARTICIPANT_ID')
    }
    const profile = req.user!
    const db = getDb()

    const updated = await db.withTransaction(async (tx) => {
      const convRes = await tx.query<ConversationRow>(
        'SELECT * FROM conversations WHERE id = $1 FOR UPDATE',
        [id.data],
      )
      const conv = convRes.rows[0]
      if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
      assertConversationScope(profile, conv)

      const nextParticipants = (conv.participant_uids ?? []).filter(
        (u) => u !== participantId.data,
      )
      const up = await tx.query<ConversationRow>(
        `UPDATE conversations SET participant_uids = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id.data, nextParticipants],
      )
      return mapConversationRow(up.rows[0])
    })

    emitConversationDetailUpdated(updated)
    res.json({ conversationId: id.data, participantId: participantId.data })
  }),
)
