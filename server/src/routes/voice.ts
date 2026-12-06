import { Router } from 'express'
import { z } from 'zod'
import {
  assertConversationScope,
  assertTicketScope,
  isManagerOrAdmin,
  isStaff,
  requireAuth,
  requireCustomerId,
  requireRole,
} from '../auth/middleware.js'
import { getDb, type DbExecutor } from '../db/pool.js'
import { AppError, asyncHandler } from '../errors.js'
import {
  emitConversationListChanged,
  emitConversationMessageCreated,
  emitVoiceStateChanged,
} from '../realtime/socket.js'
import { newId, objectIdSchema, toIso, toMs } from '../shared/ids.js'
import { enforceRateLimit } from '../shared/rateLimit.js'
import {
  VOICE_TIMINGS,
  dispatchWaitingCallsToAvailableAgent,
  evictAgentFromOtherRingingCalls,
  executeDirectRoutingFallback,
  finalizeCallTerminal,
  findEligibleAgentUids,
  isActiveCallStatus,
  isSingleAgentEligible,
  isTerminalCallStatus,
  mapCustomerCallRow,
  mapStaffRoutingRow,
  newAttemptId,
  type VoiceCallRoutingRow,
  type VoiceCallRow,
  type VoiceHandshakeRow,
} from '../voice/voiceService.js'

const peerIdSchema = z
  .string()
  .trim()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{6,126}[A-Za-z0-9]$/, 'INVALID_PEER_ID')

const sessionIdSchema = z
  .string()
  .trim()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, 'INVALID_SESSION_ID')

const peerConnIdSchema = z
  .string()
  .trim()
  .min(3)
  .max(256)
  .regex(/^[A-Za-z0-9_.:-]+$/, 'INVALID_PEER_CONNECTION_ID')

const requestCustomerCallSchema = z
  .object({
    ticketId: objectIdSchema.optional(),
    conversationId: objectIdSchema.optional(),
    customerPeerId: peerIdSchema,
  })
  .strict()
  .refine((d) => Boolean(d.ticketId) !== Boolean(d.conversationId), 'EXACTLY_ONE_CONTEXT_REQUIRED')

const acceptCustomerCallSchema = z
  .object({
    callId: objectIdSchema,
    sessionId: sessionIdSchema,
    agentPeerId: peerIdSchema,
    privilegedOverride: z.boolean().optional().default(false),
    overrideReason: z.string().trim().min(5).max(200).optional(),
  })
  .strict()

const initiateAgentCallSchema = z
  .object({
    ticketId: objectIdSchema.optional(),
    conversationId: objectIdSchema.optional(),
    sessionId: sessionIdSchema,
    agentPeerId: peerIdSchema,
    targetCustomerUid: objectIdSchema.optional(),
  })
  .strict()
  .refine((d) => Boolean(d.ticketId) !== Boolean(d.conversationId), 'EXACTLY_ONE_CONTEXT_REQUIRED')

const acceptIncomingAgentCallSchema = z
  .object({
    callId: objectIdSchema,
    customerPeerId: peerIdSchema,
  })
  .strict()

const customerHandshakeCredsSchema = z.object({ callId: objectIdSchema }).strict()
const agentPeerCredsSchema = z
  .object({ callId: objectIdSchema, sessionId: sessionIdSchema })
  .strict()

const authorizeOutgoingSchema = z
  .object({
    callId: objectIdSchema,
    attemptId: sessionIdSchema,
    callerPeerId: peerIdSchema,
    callerSessionId: sessionIdSchema.optional(),
  })
  .strict()

const authorizeIncomingSchema = z
  .object({
    callId: objectIdSchema,
    attemptId: sessionIdSchema,
    callerPeerId: peerIdSchema,
    calleePeerId: peerIdSchema,
    peerConnectionId: peerConnIdSchema,
    calleeSessionId: sessionIdSchema.optional(),
  })
  .strict()

const retryHandshakeSchema = z
  .object({
    callId: objectIdSchema,
    failedAttemptId: sessionIdSchema,
    sessionId: sessionIdSchema.optional(),
  })
  .strict()

const confirmConnectedSchema = z
  .object({
    callId: objectIdSchema,
    sessionId: sessionIdSchema.optional(),
    mediaMetrics: z.object({
      reportId: z.string().nullable(),
      bytesDelta: z.number(),
      packetsDelta: z.number(),
      sampleWindowMs: z.number(),
      probeStatus: z.enum([
        'rtp_flowing',
        'no_delta',
        'missing_report',
        'counter_reset',
        'pc_closed',
        'ice_connected_only',
      ]),
    }),
  })
  .strict()

const callActionSchema = z
  .object({
    callId: objectIdSchema,
    sessionId: sessionIdSchema.optional(),
  })
  .strict()

const endCallSchema = z
  .object({
    callId: objectIdSchema,
    reason: z
      .enum([
        'customer_hangup',
        'agent_hangup',
        'cancelled_before_answer',
        'network_interrupted',
        'media_error',
        'admin_terminated',
      ])
      .optional(),
    sessionId: sessionIdSchema.optional(),
  })
  .strict()

const acquireLeaseSchema = z
  .object({
    sessionId: sessionIdSchema,
    activePeerId: peerIdSchema,
    forceTakeover: z.boolean().optional().default(false),
  })
  .strict()

const setAvailabilitySchema = z
  .object({
    isAcceptingCalls: z.boolean(),
    sessionId: sessionIdSchema,
  })
  .strict()

const agentHeartbeatSchema = z
  .object({
    sessionId: sessionIdSchema,
  })
  .strict()

async function ensureCustomerLockAvailable(tx: DbExecutor, customerUid: string): Promise<void> {
  const lockRes = await tx.query<{ active_call_id: string | null }>(
    'SELECT active_call_id FROM customer_call_status WHERE customer_uid = $1 FOR UPDATE',
    [customerUid],
  )
  const existingCallId = lockRes.rows[0]?.active_call_id
  if (!existingCallId) return

  const callRes = await tx.query<{ status: string; expire_at: Date | string }>(
    'SELECT status, expire_at FROM voice_calls WHERE call_id = $1',
    [existingCallId],
  )
  const existingCall = callRes.rows[0]
  if (!existingCall || isTerminalCallStatus(existingCall.status)) {
    // Stale or orphan lock -> clear automatically
    await tx.query(
      `UPDATE customer_call_status
       SET active_call_id = NULL, active_counterpart_agent_uid = NULL, updated_at = NOW()
       WHERE customer_uid = $1`,
      [customerUid],
    )
    return
  }
  if (
    (existingCall.status === 'requested' || existingCall.status === 'ringing') &&
    (toMs(existingCall.expire_at) ?? Infinity) <= Date.now()
  ) {
    // Expired waiting call -> clear lock and mark expired
    await tx.query(
      `UPDATE voice_calls SET status = 'expired', routing_state = 'closed', ended_at = NOW(), ended_by_role = 'system', end_reason = 'ring_timeout', updated_at = NOW() WHERE call_id = $1`,
      [existingCallId],
    )
    await tx.query(
      `UPDATE voice_call_routing SET call_status = 'expired', routing_status = 'closed', routing_state = 'closed', eligible_agent_uids = '{}', ended_at = NOW(), end_reason = 'ring_timeout', updated_at = NOW() WHERE call_id = $1`,
      [existingCallId],
    )
    await tx.query(
      `UPDATE customer_call_status SET active_call_id = NULL, active_counterpart_agent_uid = NULL, updated_at = NOW() WHERE customer_uid = $1`,
      [customerUid],
    )
    return
  }

  throw new AppError('failed-precondition', 'CUSTOMER_ALREADY_IN_CALL')
}

async function assertValidAgentLease(
  tx: DbExecutor,
  agentUid: string,
  sessionId: string,
  expectedPeerId?: string,
): Promise<{
  agent_uid: string
  display_name: string
  is_accepting_calls: boolean
  current_call_id: string | null
  active_session_id: string | null
  active_peer_id: string | null
  lease_expire_at: Date | string | null
}> {
  const res = await tx.query<{
    agent_uid: string
    display_name: string
    is_accepting_calls: boolean
    current_call_id: string | null
    active_session_id: string | null
    active_peer_id: string | null
    lease_expire_at: Date | string | null
  }>('SELECT * FROM agent_call_status WHERE agent_uid = $1 FOR UPDATE', [agentUid])
  const row = res.rows[0]
  if (
    !row ||
    row.active_session_id !== sessionId ||
    !row.lease_expire_at ||
    (toMs(row.lease_expire_at) ?? 0) <= Date.now()
  ) {
    throw new AppError('failed-precondition', 'AGENT_SESSION_LEASE_INVALID')
  }
  if (expectedPeerId && row.active_peer_id !== expectedPeerId) {
    throw new AppError('failed-precondition', 'AGENT_PEER_ID_MISMATCH')
  }
  return row
}

export const voiceRouter = Router()

/**
 * Role-scoped live state endpoint replacing all 4 Firestore onSnapshot listeners.
 */
voiceRouter.get(
  '/voice/state',
  requireAuth,
  asyncHandler(async (req, res) => {
    const profile = req.user!
    const db = getDb()

    if (profile.role === 'customer') {
      const cid = requireCustomerId(profile)
      const callRes = await db.query<VoiceCallRow>(
        `SELECT * FROM voice_calls
         WHERE customer_uid = $1
           AND customer_id = $2
           AND status IN ('requested', 'ringing', 'accepted', 'connecting', 'connected')
         ORDER BY created_at DESC
         LIMIT 1`,
        [profile.uid, cid],
      )
      res.json({
        role: 'customer',
        customerActiveCall: callRes.rows[0] ? mapCustomerCallRow(callRes.rows[0]) : null,
      })
      return
    }

    const [agentRes, incomingRes, activeRes] = await Promise.all([
      db.query<{
        agent_uid: string
        display_name: string
        is_accepting_calls: boolean
        current_call_id: string | null
        active_session_id: string | null
        active_peer_id: string | null
        lease_expire_at: Date | string | null
      }>('SELECT * FROM agent_call_status WHERE agent_uid = $1', [profile.uid]),
      db.query<VoiceCallRoutingRow>(
        `SELECT * FROM voice_call_routing
         WHERE routing_status = 'ringing'
           AND $1 = ANY(eligible_agent_uids)
         ORDER BY created_at DESC
         LIMIT 10`,
        [profile.uid],
      ),
      db.query<VoiceCallRoutingRow>(
        `SELECT * FROM voice_call_routing
         WHERE call_handler_uid = $1
           AND call_status IN ('ringing', 'accepted', 'connecting', 'connected')
         ORDER BY updated_at DESC
         LIMIT 1`,
        [profile.uid],
      ),
    ])

    const a = agentRes.rows[0]
    res.json({
      role: profile.role,
      agentStatus: a
        ? {
            agentUid: a.agent_uid,
            displayName: a.display_name,
            isAcceptingCalls: a.is_accepting_calls,
            currentCallId: a.current_call_id,
            activeSessionId: a.active_session_id,
            activePeerId: a.active_peer_id,
            leaseExpireAt: toIso(a.lease_expire_at),
          }
        : null,
      incomingCalls: incomingRes.rows.map(mapStaffRoutingRow),
      staffActiveCall: activeRes.rows[0] ? mapStaffRoutingRow(activeRes.rows[0]) : null,
    })
  }),
)

voiceRouter.post(
  '/voice/agent-lease',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const parsed = acquireLeaseSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_LEASE_INPUT')
    const profile = req.user!
    const { sessionId, activePeerId, forceTakeover } = parsed.data
    const db = getDb()
    const now = new Date()
    const leaseExpireAt = new Date(now.getTime() + VOICE_TIMINGS.AGENT_LEASE_TTL_MS)

    const result = await db.withTransaction(async (tx) => {
      const peerCheck = await tx.query<{ owner_uid: string; session_id: string; status: string }>(
        'SELECT owner_uid, session_id, status FROM used_agent_peer_ids WHERE peer_id = $1',
        [activePeerId],
      )
      const existingPeer = peerCheck.rows[0]
      if (
        existingPeer &&
        (existingPeer.owner_uid !== profile.uid || existingPeer.session_id !== sessionId)
      ) {
        throw new AppError('already-exists', 'PEER_ID_ALREADY_USED')
      }

      const curRes = await tx.query<{
        active_session_id: string | null
        active_peer_id: string | null
        lease_expire_at: Date | string | null
        is_accepting_calls: boolean
      }>('SELECT active_session_id, active_peer_id, lease_expire_at, is_accepting_calls FROM agent_call_status WHERE agent_uid = $1 FOR UPDATE', [
        profile.uid,
      ])
      const cur = curRes.rows[0]

      const otherTabActive =
        cur &&
        cur.active_session_id &&
        cur.active_session_id !== sessionId &&
        (toMs(cur.lease_expire_at) ?? 0) > now.getTime()

      if (otherTabActive && !forceTakeover) {
        return { acquired: false, conflict: true, leaseExpireAtMs: toMs(cur.lease_expire_at) ?? 0 }
      }

      if (cur?.active_peer_id && cur.active_peer_id !== activePeerId) {
        await tx.query(
          `UPDATE used_agent_peer_ids
           SET status = 'released', released_at = NOW(), expire_at = $2
           WHERE peer_id = $1`,
          [cur.active_peer_id, new Date(now.getTime() + VOICE_TIMINGS.PEER_RECEIPT_RETENTION_MS)],
        )
      }

      await tx.query(
        `INSERT INTO used_agent_peer_ids (peer_id, owner_uid, session_id, status)
         VALUES ($1, $2, $3, 'active')
         ON CONFLICT (peer_id) DO UPDATE SET status = 'active', released_at = NULL, expire_at = NULL`,
        [activePeerId, profile.uid, sessionId],
      )

      await tx.query(
        `INSERT INTO agent_call_status (
           agent_uid, display_name, is_accepting_calls, active_session_id, active_peer_id,
           lease_acquired_at, last_heartbeat_at, lease_expire_at, updated_at
         ) VALUES ($1, $2, FALSE, $3, $4, $5, $5, $6, $5)
         ON CONFLICT (agent_uid) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           active_session_id = EXCLUDED.active_session_id,
           active_peer_id = EXCLUDED.active_peer_id,
           lease_acquired_at = EXCLUDED.lease_acquired_at,
           last_heartbeat_at = EXCLUDED.last_heartbeat_at,
           lease_expire_at = EXCLUDED.lease_expire_at,
           updated_at = EXCLUDED.updated_at`,
        [profile.uid, profile.displayName, sessionId, activePeerId, now, leaseExpireAt],
      )

      return { acquired: true, conflict: false, leaseExpireAtMs: leaseExpireAt.getTime() }
    })

    emitVoiceStateChanged({ uids: [profile.uid] })
    res.json(result)
  }),
)

voiceRouter.post(
  '/voice/agent-availability',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const parsed = setAvailabilitySchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_AVAILABILITY_INPUT')
    const profile = req.user!
    const { isAcceptingCalls, sessionId } = parsed.data
    const db = getDb()
    const now = new Date()
    const leaseExpireAt = new Date(now.getTime() + VOICE_TIMINGS.AGENT_LEASE_TTL_MS)

    const epoch = await db.withTransaction(async (tx) => {
      await assertValidAgentLease(tx, profile.uid, sessionId)
      const up = await tx.query<{ availability_epoch: number }>(
        `UPDATE agent_call_status
         SET is_accepting_calls = $2,
             availability_epoch = availability_epoch + 1,
             last_heartbeat_at = $3,
             lease_expire_at = $4,
             updated_at = $3
         WHERE agent_uid = $1
         RETURNING availability_epoch`,
        [profile.uid, isAcceptingCalls, now, leaseExpireAt],
      )
      return up.rows[0]?.availability_epoch ?? 1
    })

    if (isAcceptingCalls) {
      await dispatchWaitingCallsToAvailableAgent(profile.uid)
    } else {
      await evictAgentFromOtherRingingCalls(profile.uid)
    }

    emitVoiceStateChanged({ uids: [profile.uid] })
    res.json({ isAcceptingCalls, availabilityEpoch: epoch, outboxEventId: null })
  }),
)

voiceRouter.post(
  '/voice/agent-heartbeat',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const parsed = agentHeartbeatSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_HEARTBEAT_INPUT')
    const profile = req.user!
    const db = getDb()
    const now = new Date()
    const leaseExpireAt = new Date(now.getTime() + VOICE_TIMINGS.AGENT_LEASE_TTL_MS)

    await db.withTransaction(async (tx) => {
      await assertValidAgentLease(tx, profile.uid, parsed.data.sessionId)
      await tx.query(
        `UPDATE agent_call_status
         SET last_heartbeat_at = $2, lease_expire_at = $3, updated_at = $2
         WHERE agent_uid = $1`,
        [profile.uid, now, leaseExpireAt],
      )
    })

    res.json({ ok: true, leaseExpireAtMs: leaseExpireAt.getTime() })
  }),
)

voiceRouter.post(
  '/voice/request-customer-call',
  requireAuth,
  requireRole('customer'),
  asyncHandler(async (req, res) => {
    const parsed = requestCustomerCallSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_VOICE_CALL_REQUEST', parsed.error.flatten())
    }
    const profile = req.user!
    const customerId = requireCustomerId(profile)
    await enforceRateLimit(profile.uid, 'requestCustomerVoiceCall', 3)

    const { ticketId: rawTicketId, conversationId: rawConvId, customerPeerId } = parsed.data
    const db = getDb()
    const callId = newId('call')
    const now = new Date()
    const expireAt = new Date(now.getTime() + VOICE_TIMINGS.CALL_RINGING_TIMEOUT_MS)

    let notifyUids: string[] = [profile.uid]

    const created = await db.withTransaction(async (tx) => {
      const peerUsed = await tx.query('SELECT peer_id FROM used_customer_peer_ids WHERE peer_id = $1', [
        customerPeerId,
      ])
      if (peerUsed.rowCount > 0) {
        throw new AppError('already-exists', 'PEER_ID_ALREADY_USED')
      }

      await ensureCustomerLockAvailable(tx, profile.uid)

      let ticketId: string | null = rawTicketId ?? null
      let conversationId: string | null = rawConvId ?? null
      let priorityAgentId: string | null = null
      let customerContext: Record<string, unknown>

      if (ticketId) {
        const tRes = await tx.query<{
          id: string
          customer_id: string
          ticket_number: string
          subject: string
          category: string
          priority: string
          status: string
          assigned_agent_id: string | null
          conversation_id: string | null
        }>('SELECT * FROM tickets WHERE id = $1', [ticketId])
        const ticket = tRes.rows[0]
        if (!ticket) throw new AppError('not-found', 'TICKET_NOT_FOUND')
        if (ticket.customer_id !== customerId) {
          throw new AppError('permission-denied', 'TICKET_OUT_OF_SCOPE')
        }
        if (ticket.status === 'closed') {
          throw new AppError('failed-precondition', 'TICKET_CLOSED')
        }
        priorityAgentId = ticket.assigned_agent_id
        conversationId = ticket.conversation_id
        customerContext = {
          contextType: 'ticket',
          ticketNumber: ticket.ticket_number,
          subject: ticket.subject.slice(0, 120),
          category: ticket.category,
          priority: ticket.priority,
          ticketStatus: ticket.status,
          conversationChannel: null,
          conversationStatus: null,
        }
      } else {
        const cRes = await tx.query<{
          id: string
          customer_id: string
          channel: string
          status: string
          assigned_agent_id: string | null
          ticket_id: string | null
        }>('SELECT * FROM conversations WHERE id = $1', [conversationId])
        const conv = cRes.rows[0]
        if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
        if (conv.customer_id !== customerId) {
          throw new AppError('permission-denied', 'CONVERSATION_OUT_OF_SCOPE')
        }
        if (conv.status === 'closed') {
          throw new AppError('failed-precondition', 'CONVERSATION_CLOSED')
        }
        priorityAgentId = conv.assigned_agent_id
        ticketId = conv.ticket_id
        customerContext = {
          contextType: 'conversation',
          ticketNumber: null,
          subject: 'Hội thoại hỗ trợ',
          category: null,
          priority: null,
          ticketStatus: null,
          conversationChannel: conv.channel,
          conversationStatus: conv.status,
        }
      }

      // Routing decision: Direct to priority agent -> Broadcast -> Queued
      let status: 'requested' | 'ringing' = 'requested'
      let routingStatus: 'queued' | 'ringing' = 'queued'
      let routingState: 'queued' | 'direct' | 'broadcast' = 'queued'
      let eligibleAgentUids: string[] = []
      let routingExpireAt: Date | null = null

      if (priorityAgentId && (await isSingleAgentEligible(tx, priorityAgentId))) {
        status = 'ringing'
        routingStatus = 'ringing'
        routingState = 'direct'
        eligibleAgentUids = [priorityAgentId]
        routingExpireAt = new Date(now.getTime() + VOICE_TIMINGS.DIRECT_ROUTING_TIMEOUT_MS)
      } else {
        const allEligible = await findEligibleAgentUids(tx, [])
        if (allEligible.length > 0) {
          status = 'ringing'
          routingStatus = 'ringing'
          routingState = 'broadcast'
          eligibleAgentUids = allEligible
        }
      }

      const staffContext = {
        ...customerContext,
        originalContextOwnerUid: priorityAgentId,
        isFallbackCoverage: false,
      }

      await tx.query(
        `INSERT INTO voice_calls (
           call_id, direction, customer_id, customer_uid, customer_display_name,
           ticket_id, conversation_id, customer_context, status, routing_state,
           expire_at, routing_expire_at, last_activity_at, created_at, updated_at
         ) VALUES ($1,'customer_to_agent',$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$12,$12)`,
        [
          callId,
          customerId,
          profile.uid,
          profile.displayName,
          ticketId,
          conversationId,
          JSON.stringify(customerContext),
          status,
          routingState,
          expireAt,
          routingExpireAt,
          now,
        ],
      )

      await tx.query(
        `INSERT INTO voice_call_routing (
           call_id, direction, customer_id, customer_uid, customer_display_name,
           ticket_id, conversation_id, staff_context, call_status, routing_status,
           routing_state, priority_agent_id, eligible_agent_uids, expire_at, routing_expire_at,
           created_at, updated_at
         ) VALUES ($1,'customer_to_agent',$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15,$15)`,
        [
          callId,
          customerId,
          profile.uid,
          profile.displayName,
          ticketId,
          conversationId,
          JSON.stringify(staffContext),
          status,
          routingStatus,
          routingState,
          priorityAgentId,
          eligibleAgentUids,
          expireAt,
          routingExpireAt,
          now,
        ],
      )

      await tx.query(
        `INSERT INTO voice_call_handshakes (
           call_id, direction, customer_peer_id, expected_caller_uid, expected_caller_peer_id,
           max_attempts, created_at, updated_at
         ) VALUES ($1,'customer_to_agent',$2,$3,$2,$4,$5,$5)`,
        [callId, customerPeerId, profile.uid, VOICE_TIMINGS.MAX_HANDSHAKE_ATTEMPTS, now],
      )

      await tx.query(
        `INSERT INTO used_customer_peer_ids (peer_id, owner_uid, call_id, expire_at)
         VALUES ($1, $2, $3, $4)`,
        [
          customerPeerId,
          profile.uid,
          callId,
          new Date(now.getTime() + VOICE_TIMINGS.PEER_RECEIPT_RETENTION_MS),
        ],
      )

      await tx.query(
        `INSERT INTO customer_call_status (customer_uid, customer_id, active_call_id, active_counterpart_agent_uid, updated_at)
         VALUES ($1, $2, $3, NULL, $4)
         ON CONFLICT (customer_uid) DO UPDATE SET
           customer_id = EXCLUDED.customer_id,
           active_call_id = EXCLUDED.active_call_id,
           active_counterpart_agent_uid = NULL,
           updated_at = EXCLUDED.updated_at`,
        [profile.uid, customerId, callId, now],
      )

      notifyUids = [profile.uid, ...eligibleAgentUids]
      return { callId, status, routingState, expireAtMs: expireAt.getTime() }
    })

    emitVoiceStateChanged({ uids: notifyUids, includeManagers: true, callId })
    res.status(201).json(created)
  }),
)

voiceRouter.post(
  '/voice/accept-customer-call',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const parsed = acceptCustomerCallSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_ACCEPT_INPUT', parsed.error.flatten())
    }
    const profile = req.user!
    const { callId, sessionId, agentPeerId, privilegedOverride, overrideReason } = parsed.data
    if (privilegedOverride && (!isManagerOrAdmin(profile) || !overrideReason)) {
      throw new AppError('permission-denied', 'PRIVILEGED_OVERRIDE_REQUIRES_MANAGER_AND_REASON')
    }

    const db = getDb()
    const now = new Date()
    const attemptId = newAttemptId()
    const attemptExpireAt = new Date(now.getTime() + VOICE_TIMINGS.HANDSHAKE_ATTEMPT_TIMEOUT_MS)
    const windowExpireAt = new Date(now.getTime() + VOICE_TIMINGS.HANDSHAKE_WINDOW_TIMEOUT_MS)

    let notifyUids: string[] = []
    let convAssignMsg: { conversationId: string; customerId: string; msg: Record<string, unknown> } | null = null

    const result = await db.withTransaction(async (tx) => {
      const lease = await assertValidAgentLease(tx, profile.uid, sessionId, agentPeerId)
      if (lease.current_call_id) {
        throw new AppError('failed-precondition', 'AGENT_ALREADY_IN_CALL')
      }

      const callRes = await tx.query<VoiceCallRow>(
        'SELECT * FROM voice_calls WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const call = callRes.rows[0]
      if (!call) throw new AppError('not-found', 'CALL_NOT_FOUND')

      const routRes = await tx.query<VoiceCallRoutingRow>(
        'SELECT * FROM voice_call_routing WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const routing = routRes.rows[0]
      if (!routing) throw new AppError('not-found', 'CALL_ROUTING_NOT_FOUND')

      if (call.direction !== 'customer_to_agent') {
        throw new AppError('failed-precondition', 'CALL_DIRECTION_INVALID')
      }
      if (call.status !== 'ringing' && call.status !== 'requested') {
        throw new AppError('failed-precondition', 'CALL_ALREADY_ACCEPTED_OR_ENDED')
      }
      if ((toMs(call.expire_at) ?? 0) <= now.getTime()) {
        throw new AppError('failed-precondition', 'CALL_EXPIRED')
      }

      const inEligible = (routing.eligible_agent_uids ?? []).includes(profile.uid)
      if (!inEligible) {
        if (!privilegedOverride || !isManagerOrAdmin(profile)) {
          throw new AppError('permission-denied', 'AGENT_NOT_ELIGIBLE_FOR_CALL')
        }
      } else if (!lease.is_accepting_calls && !privilegedOverride) {
        throw new AppError('failed-precondition', 'AGENT_NOT_ACCEPTING_CALLS')
      }

      const staffCtx = (routing.staff_context ?? {}) as Record<string, unknown>
      const origOwner = typeof staffCtx.originalContextOwnerUid === 'string' ? staffCtx.originalContextOwnerUid : null
      const isFallbackCoverage = Boolean(origOwner && origOwner !== profile.uid)
      const updatedStaffCtx = { ...staffCtx, isFallbackCoverage }

      await tx.query(
        `UPDATE voice_calls
         SET status = 'accepted', routing_state = 'assigned', call_handler_display_name = $2,
             accepted_at = $3, handshake_expire_at = $4, routing_expire_at = NULL,
             last_activity_at = $3, updated_at = $3
         WHERE call_id = $1`,
        [callId, profile.displayName, now, attemptExpireAt],
      )

      await tx.query(
        `UPDATE voice_call_routing
         SET call_status = 'accepted', routing_status = 'assigned', routing_state = 'assigned',
             eligible_agent_uids = '{}', call_handler_uid = $2, call_handler_display_name = $3,
             staff_context = $4::jsonb, accepted_via_privileged_override = $5, override_reason = $6,
             accepted_at = $7, handshake_expire_at = $8, routing_expire_at = NULL,
             routing_version = routing_version + 1, updated_at = $7
         WHERE call_id = $1`,
        [
          callId,
          profile.uid,
          profile.displayName,
          JSON.stringify(updatedStaffCtx),
          privilegedOverride,
          overrideReason ?? null,
          now,
          attemptExpireAt,
        ],
      )

      await tx.query(
        `UPDATE voice_call_handshakes
         SET agent_peer_id = $2, expected_callee_uid = $3, expected_callee_peer_id = $2,
             callee_session_id = $4, current_attempt_number = 1, current_attempt_id = $5,
             attempt_expire_at = $6, handshake_window_expire_at = $7,
             caller_authorized_for_current_attempt = FALSE, callee_authorized_for_current_attempt = FALSE,
             updated_at = $8
         WHERE call_id = $1`,
        [callId, agentPeerId, profile.uid, sessionId, attemptId, attemptExpireAt, windowExpireAt, now],
      )

      await tx.query(
        `UPDATE agent_call_status
         SET current_call_id = $2, current_counterpart_customer_uid = $3, updated_at = $4
         WHERE agent_uid = $1`,
        [profile.uid, callId, call.customer_uid, now],
      )
      await tx.query(
        `UPDATE customer_call_status
         SET active_counterpart_agent_uid = $2, updated_at = $3
         WHERE customer_uid = $1 AND active_call_id = $4`,
        [call.customer_uid, profile.uid, now, callId],
      )

      if (privilegedOverride) {
        await tx.query(
          `INSERT INTO voice_call_audit_logs (
             log_id, action, call_id, actor_uid, actor_role, override_reason,
             previous_routing_status, ticket_id, conversation_id
           ) VALUES ($1, 'privileged_override_accept', $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (log_id) DO NOTHING`,
          [
            `privileged_pickup_${callId}`,
            callId,
            profile.uid,
            profile.role,
            overrideReason ?? null,
            routing.routing_status,
            call.ticket_id,
            call.conversation_id,
          ],
        )
      }

      // Auto-assign open unassigned ticket and/or conversation
      let ticketAutoAssigned = false
      if (call.ticket_id) {
        const tUp = await tx.query(
          `UPDATE tickets
           SET assigned_agent_id = $2, updated_at = NOW()
           WHERE id = $1 AND assigned_agent_id IS NULL AND status <> 'closed'
           RETURNING id`,
          [call.ticket_id, profile.uid],
        )
        if (tUp.rowCount > 0) {
          ticketAutoAssigned = true
          await tx.query(
            `INSERT INTO ticket_events (id, ticket_id, type, actor_uid, from_value, to_value)
             VALUES ($1, $2, 'assigned', $3, NULL, $3)
             ON CONFLICT (id) DO NOTHING`,
            [`voice_call_assign_${callId}`, call.ticket_id, profile.uid],
          )
        }
      }

      if (call.conversation_id) {
        const cUp = await tx.query<{ participant_uids: string[] }>(
          `UPDATE conversations
           SET assigned_agent_id = $2,
               status = CASE WHEN status IN ('bot', 'waiting_agent') THEN 'assigned' ELSE status END,
               participant_uids = CASE
                 WHEN $2 = ANY(participant_uids) THEN participant_uids
                 ELSE array_append(participant_uids, $2)
               END,
               updated_at = NOW()
           WHERE id = $1 AND assigned_agent_id IS NULL AND status <> 'closed'
           RETURNING participant_uids`,
          [call.conversation_id, profile.uid],
        )
        if (cUp.rowCount > 0) {
          const ins = await tx.query<{
            id: string
            conversation_id: string
            sender_id: string
            sender_type: string
            content: string
            message_type: string
            is_internal: boolean
            created_at: Date | string
          }>(
            `INSERT INTO conversation_messages (id, conversation_id, sender_id, sender_type, content, message_type, is_internal)
             VALUES ($1, $2, 'nexus-voice-system', 'system', $3, 'system', FALSE)
             ON CONFLICT (id) DO NOTHING
             RETURNING *`,
            [
              `voice_call_assign_${callId}`,
              call.conversation_id,
              `${profile.displayName} đã tiếp nhận cuộc gọi thoại hỗ trợ.`,
            ],
          )
          if (ins.rows[0]) {
            const m = ins.rows[0]
            convAssignMsg = {
              conversationId: call.conversation_id,
              customerId: call.customer_id,
              msg: {
                id: m.id,
                conversationId: m.conversation_id,
                senderId: m.sender_id,
                senderType: m.sender_type,
                content: m.content,
                messageType: m.message_type,
                isInternal: m.is_internal,
                createdAt: toIso(m.created_at),
              },
            }
          }
        }
      }

      notifyUids = [call.customer_uid, profile.uid, ...(routing.eligible_agent_uids ?? [])]
      return {
        callId,
        status: 'accepted' as const,
        attemptId,
        handshakeExpireAtMs: attemptExpireAt.getTime(),
        ticketAutoAssigned,
      }
    })

    await evictAgentFromOtherRingingCalls(profile.uid, callId)
    emitVoiceStateChanged({ uids: notifyUids, includeManagers: true, callId })
    if (convAssignMsg) {
      const em = convAssignMsg as {
        conversationId: string
        customerId: string
        msg: Record<string, unknown> & { isInternal: boolean }
      }
      emitConversationMessageCreated(em.conversationId, em.msg)
      emitConversationListChanged({
        conversationId: em.conversationId,
        customerId: em.customerId,
        assignedAgentId: profile.uid,
      })
    }

    res.json(result)
  }),
)

voiceRouter.post(
  '/voice/initiate-agent-call',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const parsed = initiateAgentCallSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_OUTBOUND_CALL_INPUT', parsed.error.flatten())
    }
    const profile = req.user!
    await enforceRateLimit(profile.uid, 'initiateAgentVoiceCall', 5)

    const { ticketId: rawTicketId, conversationId: rawConvId, sessionId, agentPeerId, targetCustomerUid } =
      parsed.data
    const db = getDb()
    const callId = newId('call')
    const now = new Date()
    const expireAt = new Date(now.getTime() + VOICE_TIMINGS.CALL_RINGING_TIMEOUT_MS)

    const result = await db.withTransaction(async (tx) => {
      const lease = await assertValidAgentLease(tx, profile.uid, sessionId, agentPeerId)
      if (lease.current_call_id) {
        throw new AppError('failed-precondition', 'AGENT_ALREADY_IN_CALL')
      }

      let customerId: string
      let ticketId: string | null = rawTicketId ?? null
      let conversationId: string | null = rawConvId ?? null
      let preferredCreatorUid: string | null = null
      let convParticipants: string[] = []
      let originalOwnerUid: string | null = null
      let customerContext: Record<string, unknown>

      if (ticketId) {
        const tRes = await tx.query<{
          id: string
          customer_id: string
          ticket_number: string
          subject: string
          category: string
          priority: string
          status: string
          assigned_agent_id: string | null
          conversation_id: string | null
          created_by: string
        }>('SELECT * FROM tickets WHERE id = $1', [ticketId])
        const ticket = tRes.rows[0]
        if (!ticket) throw new AppError('not-found', 'TICKET_NOT_FOUND')
        assertTicketScope(profile, ticket)
        if (ticket.status === 'closed') throw new AppError('failed-precondition', 'TICKET_CLOSED')
        customerId = ticket.customer_id
        conversationId = ticket.conversation_id
        preferredCreatorUid = ticket.created_by
        originalOwnerUid = ticket.assigned_agent_id
        customerContext = {
          contextType: 'ticket',
          ticketNumber: ticket.ticket_number,
          subject: ticket.subject.slice(0, 120),
          category: ticket.category,
          priority: ticket.priority,
          ticketStatus: ticket.status,
          conversationChannel: null,
          conversationStatus: null,
        }
      } else {
        const cRes = await tx.query<{
          id: string
          customer_id: string
          channel: string
          status: string
          assigned_agent_id: string | null
          ticket_id: string | null
          participant_uids: string[]
        }>('SELECT * FROM conversations WHERE id = $1', [conversationId])
        const conv = cRes.rows[0]
        if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
        assertConversationScope(profile, conv)
        if (conv.status === 'closed') throw new AppError('failed-precondition', 'CONVERSATION_CLOSED')
        customerId = conv.customer_id
        ticketId = conv.ticket_id
        convParticipants = conv.participant_uids ?? []
        originalOwnerUid = conv.assigned_agent_id
        customerContext = {
          contextType: 'conversation',
          ticketNumber: null,
          subject: 'Hội thoại hỗ trợ',
          category: null,
          priority: null,
          ticketStatus: null,
          conversationChannel: conv.channel,
          conversationStatus: conv.status,
        }
      }

      // Resolve target customer user strictly inside the same customerId
      const custUsersRes = await tx.query<{ uid: string; display_name: string }>(
        `SELECT uid, display_name FROM users
         WHERE role = 'customer' AND is_active = TRUE AND customer_id = $1`,
        [customerId],
      )
      const candidates = custUsersRes.rows
      let chosen: { uid: string; display_name: string } | undefined

      if (targetCustomerUid) {
        chosen = candidates.find((c) => c.uid === targetCustomerUid)
        if (!chosen) {
          throw new AppError('permission-denied', 'TARGET_CUSTOMER_ACCOUNT_INVALID')
        }
      } else if (candidates.length === 1) {
        chosen = candidates[0]
      } else if (candidates.length > 1) {
        chosen =
          candidates.find((c) => c.uid === preferredCreatorUid) ??
          candidates.find((c) => convParticipants.includes(c.uid))
        if (!chosen) {
          throw new AppError('failed-precondition', 'AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET')
        }
      } else {
        throw new AppError('not-found', 'CUSTOMER_PORTAL_ACCOUNT_NOT_FOUND')
      }

      await ensureCustomerLockAvailable(tx, chosen.uid)

      const staffContext = {
        ...customerContext,
        originalContextOwnerUid: originalOwnerUid,
        isFallbackCoverage: Boolean(originalOwnerUid && originalOwnerUid !== profile.uid),
      }

      await tx.query(
        `INSERT INTO voice_calls (
           call_id, direction, customer_id, customer_uid, customer_display_name,
           ticket_id, conversation_id, customer_context, call_handler_display_name,
           status, routing_state, expire_at, last_activity_at, created_at, updated_at
         ) VALUES ($1,'agent_to_customer',$2,$3,$4,$5,$6,$7::jsonb,$8,'ringing','outbound',$9,$10,$10,$10)`,
        [
          callId,
          customerId,
          chosen.uid,
          chosen.display_name,
          ticketId,
          conversationId,
          JSON.stringify(customerContext),
          profile.displayName,
          expireAt,
          now,
        ],
      )

      await tx.query(
        `INSERT INTO voice_call_routing (
           call_id, direction, customer_id, customer_uid, customer_display_name,
           ticket_id, conversation_id, staff_context, call_status, routing_status,
           routing_state, eligible_agent_uids, call_handler_uid, call_handler_display_name,
           expire_at, created_at, updated_at
         ) VALUES ($1,'agent_to_customer',$2,$3,$4,$5,$6,$7::jsonb,'ringing','ringing','outbound','{}',$8,$9,$10,$11,$11)`,
        [
          callId,
          customerId,
          chosen.uid,
          chosen.display_name,
          ticketId,
          conversationId,
          JSON.stringify(staffContext),
          profile.uid,
          profile.displayName,
          expireAt,
          now,
        ],
      )

      await tx.query(
        `INSERT INTO voice_call_handshakes (
           call_id, direction, agent_peer_id, expected_caller_uid, expected_caller_peer_id,
           expected_callee_uid, max_attempts, created_at, updated_at
         ) VALUES ($1,'agent_to_customer',$2,$3,$2,$4,$5,$6,$6)`,
        [callId, agentPeerId, profile.uid, chosen.uid, VOICE_TIMINGS.MAX_HANDSHAKE_ATTEMPTS, now],
      )

      await tx.query(
        `UPDATE agent_call_status
         SET current_call_id = $2, current_counterpart_customer_uid = $3, updated_at = $4
         WHERE agent_uid = $1`,
        [profile.uid, callId, chosen.uid, now],
      )
      await tx.query(
        `INSERT INTO customer_call_status (customer_uid, customer_id, active_call_id, active_counterpart_agent_uid, updated_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (customer_uid) DO UPDATE SET
           customer_id = EXCLUDED.customer_id,
           active_call_id = EXCLUDED.active_call_id,
           active_counterpart_agent_uid = EXCLUDED.active_counterpart_agent_uid,
           updated_at = EXCLUDED.updated_at`,
        [chosen.uid, customerId, callId, profile.uid, now],
      )

      return {
        callId,
        status: 'ringing' as const,
        expireAtMs: expireAt.getTime(),
        targetCustomerUid: chosen.uid,
      }
    })

    await evictAgentFromOtherRingingCalls(profile.uid, callId)
    emitVoiceStateChanged({ uids: [profile.uid, result.targetCustomerUid], callId })
    res.status(201).json(result)
  }),
)

voiceRouter.post(
  '/voice/accept-incoming-agent-call',
  requireAuth,
  requireRole('customer'),
  asyncHandler(async (req, res) => {
    const parsed = acceptIncomingAgentCallSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_ACCEPT_INPUT')
    const profile = req.user!
    const { callId, customerPeerId } = parsed.data
    const db = getDb()
    const now = new Date()
    const attemptId = newAttemptId()
    const attemptExpireAt = new Date(now.getTime() + VOICE_TIMINGS.HANDSHAKE_ATTEMPT_TIMEOUT_MS)
    const windowExpireAt = new Date(now.getTime() + VOICE_TIMINGS.HANDSHAKE_WINDOW_TIMEOUT_MS)

    let agentUid: string | null = null
    const result = await db.withTransaction(async (tx) => {
      const peerUsed = await tx.query('SELECT peer_id FROM used_customer_peer_ids WHERE peer_id = $1', [
        customerPeerId,
      ])
      if (peerUsed.rowCount > 0) {
        throw new AppError('already-exists', 'PEER_ID_ALREADY_USED')
      }

      const callRes = await tx.query<VoiceCallRow>(
        'SELECT * FROM voice_calls WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const call = callRes.rows[0]
      if (!call) throw new AppError('not-found', 'CALL_NOT_FOUND')
      if (call.customer_uid !== profile.uid) {
        throw new AppError('permission-denied', 'CALL_ACCESS_DENIED')
      }
      if (call.direction !== 'agent_to_customer' || call.status !== 'ringing') {
        throw new AppError('failed-precondition', 'CALL_NOT_RINGING')
      }
      if ((toMs(call.expire_at) ?? 0) <= now.getTime()) {
        throw new AppError('failed-precondition', 'CALL_EXPIRED')
      }

      const routRes = await tx.query<VoiceCallRoutingRow>(
        'SELECT * FROM voice_call_routing WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      agentUid = routRes.rows[0]?.call_handler_uid ?? null

      await tx.query(
        `UPDATE voice_calls
         SET status = 'accepted', routing_state = 'assigned', accepted_at = $2,
             handshake_expire_at = $3, last_activity_at = $2, updated_at = $2
         WHERE call_id = $1`,
        [callId, now, attemptExpireAt],
      )
      await tx.query(
        `UPDATE voice_call_routing
         SET call_status = 'accepted', routing_status = 'assigned', routing_state = 'assigned',
             accepted_at = $2, handshake_expire_at = $3, routing_version = routing_version + 1, updated_at = $2
         WHERE call_id = $1`,
        [callId, now, attemptExpireAt],
      )
      await tx.query(
        `UPDATE voice_call_handshakes
         SET customer_peer_id = $2, expected_callee_peer_id = $2,
             current_attempt_number = 1, current_attempt_id = $3,
             attempt_expire_at = $4, handshake_window_expire_at = $5,
             caller_authorized_for_current_attempt = FALSE, callee_authorized_for_current_attempt = FALSE,
             updated_at = $6
         WHERE call_id = $1`,
        [callId, customerPeerId, attemptId, attemptExpireAt, windowExpireAt, now],
      )
      await tx.query(
        `INSERT INTO used_customer_peer_ids (peer_id, owner_uid, call_id, expire_at)
         VALUES ($1, $2, $3, $4)`,
        [
          customerPeerId,
          profile.uid,
          callId,
          new Date(now.getTime() + VOICE_TIMINGS.PEER_RECEIPT_RETENTION_MS),
        ],
      )

      return {
        callId,
        status: 'accepted' as const,
        attemptId,
        handshakeExpireAtMs: attemptExpireAt.getTime(),
      }
    })

    emitVoiceStateChanged({ uids: [profile.uid, ...(agentUid ? [agentUid] : [])], callId })
    res.json(result)
  }),
)

voiceRouter.post(
  '/voice/customer-handshake-credentials',
  requireAuth,
  requireRole('customer'),
  asyncHandler(async (req, res) => {
    const parsed = customerHandshakeCredsSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_CALL_ID')
    const profile = req.user!
    const db = getDb()

    const [callRes, hsRes] = await Promise.all([
      db.query<VoiceCallRow>('SELECT * FROM voice_calls WHERE call_id = $1', [parsed.data.callId]),
      db.query<VoiceHandshakeRow>('SELECT * FROM voice_call_handshakes WHERE call_id = $1', [
        parsed.data.callId,
      ]),
    ])
    const call = callRes.rows[0]
    const hs = hsRes.rows[0]
    if (!call || !hs) throw new AppError('not-found', 'CALL_NOT_FOUND')
    if (call.customer_uid !== profile.uid) throw new AppError('permission-denied', 'CALL_ACCESS_DENIED')
    if (call.status !== 'accepted' && call.status !== 'connecting') {
      throw new AppError('failed-precondition', 'CALL_NOT_READY_FOR_HANDSHAKE')
    }
    if (hs.is_revoked || !hs.current_attempt_id || (toMs(hs.attempt_expire_at) ?? 0) <= Date.now()) {
      throw new AppError('failed-precondition', 'HANDSHAKE_EXPIRED_OR_REVOKED')
    }

    res.json({
      callId: call.call_id,
      attemptId: hs.current_attempt_id,
      attemptNumber: hs.current_attempt_number,
      attemptExpireAtMs: toMs(hs.attempt_expire_at) ?? Date.now(),
    })
  }),
)

voiceRouter.post(
  '/voice/agent-peer-credentials',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const parsed = agentPeerCredsSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_CREDS_INPUT')
    const profile = req.user!
    const db = getDb()

    const [routRes, hsRes] = await Promise.all([
      db.query<VoiceCallRoutingRow>('SELECT * FROM voice_call_routing WHERE call_id = $1', [
        parsed.data.callId,
      ]),
      db.query<VoiceHandshakeRow>('SELECT * FROM voice_call_handshakes WHERE call_id = $1', [
        parsed.data.callId,
      ]),
    ])
    const routing = routRes.rows[0]
    const hs = hsRes.rows[0]
    if (!routing || !hs) throw new AppError('not-found', 'CALL_NOT_FOUND')
    if (routing.call_handler_uid !== profile.uid) {
      throw new AppError('permission-denied', 'CALL_ACCESS_DENIED')
    }
    await assertValidAgentLease(db, profile.uid, parsed.data.sessionId)
    if (routing.call_status !== 'accepted' && routing.call_status !== 'connecting') {
      throw new AppError('failed-precondition', 'CALL_NOT_READY_FOR_HANDSHAKE')
    }
    if (hs.is_revoked || !hs.current_attempt_id || (toMs(hs.attempt_expire_at) ?? 0) <= Date.now()) {
      throw new AppError('failed-precondition', 'HANDSHAKE_EXPIRED_OR_REVOKED')
    }

    res.json({
      callId: routing.call_id,
      attemptId: hs.current_attempt_id,
      attemptNumber: hs.current_attempt_number,
      attemptExpireAtMs: toMs(hs.attempt_expire_at) ?? Date.now(),
    })
  }),
)

voiceRouter.post(
  '/voice/authorize-outgoing-peer-call',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = authorizeOutgoingSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_AUTH_OUTGOING_INPUT')
    const profile = req.user!
    await enforceRateLimit(profile.uid, 'authorizeOutgoingPeerCall', 15)

    const { callId, attemptId, callerPeerId, callerSessionId } = parsed.data
    const db = getDb()
    const now = new Date()
    const authExpireAt = new Date(now.getTime() + VOICE_TIMINGS.CALLER_AUTH_TIMEOUT_MS)

    const result = await db.withTransaction(async (tx) => {
      if (isStaff(profile) && callerSessionId) {
        await assertValidAgentLease(tx, profile.uid, callerSessionId, callerPeerId)
      }

      const callRes = await tx.query<VoiceCallRow>(
        'SELECT * FROM voice_calls WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const hsRes = await tx.query<VoiceHandshakeRow>(
        'SELECT * FROM voice_call_handshakes WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const call = callRes.rows[0]
      const hs = hsRes.rows[0]
      if (!call || !hs) throw new AppError('not-found', 'CALL_NOT_FOUND')
      if (call.status !== 'accepted' && call.status !== 'connecting') {
        throw new AppError('failed-precondition', 'CALL_NOT_READY_FOR_HANDSHAKE')
      }
      if (hs.is_revoked || hs.current_attempt_id !== attemptId) {
        throw new AppError('failed-precondition', 'HANDSHAKE_EXPIRED_OR_REVOKED')
      }
      if ((toMs(hs.attempt_expire_at) ?? 0) <= now.getTime()) {
        throw new AppError('failed-precondition', 'HANDSHAKE_EXPIRED_OR_REVOKED')
      }
      if (hs.expected_caller_uid !== profile.uid || hs.expected_caller_peer_id !== callerPeerId) {
        throw new AppError('permission-denied', 'CALLER_PEER_MISMATCH')
      }
      if (!hs.expected_callee_peer_id) {
        throw new AppError('failed-precondition', 'CALLEE_PEER_NOT_READY')
      }

      await tx.query(
        `UPDATE voice_call_handshakes
         SET caller_authorized_for_current_attempt = TRUE,
             caller_authorized_attempt_id = $2,
             caller_authorized_by_uid = $3,
             caller_authorization_expire_at = $4,
             updated_at = $5
         WHERE call_id = $1`,
        [callId, attemptId, profile.uid, authExpireAt, now],
      )

      await tx.query(
        `UPDATE voice_calls
         SET status = 'connecting', connecting_started_at = COALESCE(connecting_started_at, $2),
             last_activity_at = $2, updated_at = $2
         WHERE call_id = $1 AND status = 'accepted'`,
        [callId, now],
      )
      await tx.query(
        `UPDATE voice_call_routing
         SET call_status = 'connecting', updated_at = $2
         WHERE call_id = $1 AND call_status = 'accepted'`,
        [callId, now],
      )

      return {
        authorized: true as const,
        callId,
        attemptId,
        remotePeerId: hs.expected_callee_peer_id,
        authorizationExpireAtMs: authExpireAt.getTime(),
      }
    })

    res.json(result)
  }),
)

voiceRouter.post(
  '/voice/authorize-incoming-peer-connection',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = authorizeIncomingSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_AUTH_INCOMING_INPUT')
    const profile = req.user!
    await enforceRateLimit(profile.uid, 'authorizeIncomingPeerConnection', 15)

    const { callId, attemptId, callerPeerId, calleePeerId, peerConnectionId, calleeSessionId } =
      parsed.data
    const db = getDb()
    const now = new Date()

    const result = await db.withTransaction(async (tx) => {
      if (isStaff(profile) && calleeSessionId) {
        await assertValidAgentLease(tx, profile.uid, calleeSessionId, calleePeerId)
      }

      const callRes = await tx.query<VoiceCallRow>(
        'SELECT * FROM voice_calls WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const hsRes = await tx.query<VoiceHandshakeRow>(
        'SELECT * FROM voice_call_handshakes WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const call = callRes.rows[0]
      const hs = hsRes.rows[0]
      if (!call || !hs) throw new AppError('not-found', 'CALL_NOT_FOUND')
      if (call.status !== 'accepted' && call.status !== 'connecting') {
        throw new AppError('failed-precondition', 'CALL_NOT_READY_FOR_HANDSHAKE')
      }
      if (hs.is_revoked || hs.current_attempt_id !== attemptId) {
        throw new AppError('failed-precondition', 'HANDSHAKE_EXPIRED_OR_REVOKED')
      }
      if ((toMs(hs.attempt_expire_at) ?? 0) <= now.getTime()) {
        throw new AppError('failed-precondition', 'HANDSHAKE_EXPIRED_OR_REVOKED')
      }
      if (
        !hs.caller_authorized_for_current_attempt ||
        hs.caller_authorized_attempt_id !== attemptId ||
        (toMs(hs.caller_authorization_expire_at) ?? 0) <= now.getTime()
      ) {
        throw new AppError('failed-precondition', 'CALLER_NOT_BACKEND_AUTHORIZED')
      }
      if (
        hs.expected_callee_uid !== profile.uid ||
        hs.expected_callee_peer_id !== calleePeerId ||
        hs.expected_caller_peer_id !== callerPeerId
      ) {
        throw new AppError('permission-denied', 'PEER_IDENTITY_MISMATCH')
      }
      if (
        hs.callee_authorized_for_current_attempt &&
        hs.claimed_connection_id &&
        hs.claimed_connection_id !== peerConnectionId
      ) {
        throw new AppError('failed-precondition', 'ATTEMPT_ALREADY_CONSUMED')
      }
      if (
        (hs.consumed_connection_ids ?? []).includes(peerConnectionId) &&
        hs.claimed_connection_id !== peerConnectionId
      ) {
        throw new AppError('failed-precondition', 'PEER_CONNECTION_REPLAY')
      }

      const nextConns = Array.from(new Set([...(hs.consumed_connection_ids ?? []), peerConnectionId]))
      await tx.query(
        `UPDATE voice_call_handshakes
         SET callee_authorized_for_current_attempt = TRUE,
             claimed_connection_id = $2,
             consumed_connection_ids = $3,
             updated_at = $4
         WHERE call_id = $1`,
        [callId, peerConnectionId, nextConns, now],
      )

      return { authorized: true as const, callId, attemptId }
    })

    res.json(result)
  }),
)

voiceRouter.post(
  '/voice/retry-handshake',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = retryHandshakeSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_RETRY_INPUT')
    const profile = req.user!
    const { callId, failedAttemptId, sessionId } = parsed.data
    const db = getDb()
    const now = new Date()

    let exhausted = false
    let notifyUids: string[] = []

    const outcome = await db.withTransaction(async (tx) => {
      if (isStaff(profile) && sessionId) {
        await assertValidAgentLease(tx, profile.uid, sessionId)
      }
      const callRes = await tx.query<VoiceCallRow>(
        'SELECT * FROM voice_calls WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const routRes = await tx.query<VoiceCallRoutingRow>(
        'SELECT * FROM voice_call_routing WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const hsRes = await tx.query<VoiceHandshakeRow>(
        'SELECT * FROM voice_call_handshakes WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const call = callRes.rows[0]
      const routing = routRes.rows[0]
      const hs = hsRes.rows[0]
      if (!call || !routing || !hs) throw new AppError('not-found', 'CALL_NOT_FOUND')

      const isParticipant =
        call.customer_uid === profile.uid || routing.call_handler_uid === profile.uid
      if (!isParticipant) throw new AppError('permission-denied', 'CALL_ACCESS_DENIED')

      if (call.status !== 'accepted' && call.status !== 'connecting') {
        return { retryAllowed: false, status: call.status }
      }

      // Idempotent if another side already rotated to a newer attempt
      if (hs.current_attempt_id && hs.current_attempt_id !== failedAttemptId) {
        return {
          retryAllowed: true,
          status: call.status,
          attemptNumber: hs.current_attempt_number,
          attemptId: hs.current_attempt_id,
          attemptExpireAtMs: toMs(hs.attempt_expire_at) ?? now.getTime(),
        }
      }

      const windowEnd = toMs(hs.handshake_window_expire_at) ?? 0
      if (
        hs.is_revoked ||
        hs.current_attempt_number >= hs.max_attempts ||
        windowEnd <= now.getTime()
      ) {
        exhausted = true
        return { retryAllowed: false, status: 'failed' as const }
      }

      const nextAttemptNumber = hs.current_attempt_number + 1
      const nextAttemptId = newAttemptId()
      const nextAttemptExpireAt = new Date(
        Math.min(now.getTime() + VOICE_TIMINGS.HANDSHAKE_ATTEMPT_TIMEOUT_MS, windowEnd),
      )
      const consumedAttempts = Array.from(
        new Set([...(hs.consumed_attempt_ids ?? []), failedAttemptId]),
      )

      await tx.query(
        `UPDATE voice_call_handshakes
         SET current_attempt_number = $2,
             current_attempt_id = $3,
             attempt_expire_at = $4,
             caller_authorized_for_current_attempt = FALSE,
             caller_authorized_attempt_id = NULL,
             caller_authorized_by_uid = NULL,
             caller_authorization_expire_at = NULL,
             callee_authorized_for_current_attempt = FALSE,
             claimed_connection_id = NULL,
             consumed_attempt_ids = $5,
             updated_at = $6
         WHERE call_id = $1`,
        [callId, nextAttemptNumber, nextAttemptId, nextAttemptExpireAt, consumedAttempts, now],
      )

      await tx.query(
        `UPDATE voice_calls
         SET status = 'accepted', handshake_expire_at = $2, last_activity_at = $3, updated_at = $3
         WHERE call_id = $1`,
        [callId, nextAttemptExpireAt, now],
      )
      await tx.query(
        `UPDATE voice_call_routing
         SET call_status = 'accepted', handshake_expire_at = $2, updated_at = $3
         WHERE call_id = $1`,
        [callId, nextAttemptExpireAt, now],
      )

      notifyUids = [call.customer_uid, ...(routing.call_handler_uid ? [routing.call_handler_uid] : [])]
      return {
        retryAllowed: true,
        status: 'accepted' as const,
        attemptNumber: nextAttemptNumber,
        attemptId: nextAttemptId,
        attemptExpireAtMs: nextAttemptExpireAt.getTime(),
      }
    })

    if (exhausted) {
      await finalizeCallTerminal(callId, {
        finalStatus: 'failed',
        endReason: 'handshake_retry_exhausted',
        endedByRole: isStaff(profile) ? 'staff' : 'customer',
        endedByUid: profile.uid,
        onlyIfStatuses: ['accepted', 'connecting'],
      })
    } else if (notifyUids.length > 0) {
      emitVoiceStateChanged({ uids: notifyUids, callId })
    }

    res.json(outcome)
  }),
)

voiceRouter.post(
  '/voice/confirm-connected',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = confirmConnectedSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_CONFIRM_INPUT')
    const profile = req.user!
    const { callId, sessionId, mediaMetrics } = parsed.data
    const db = getDb()
    const now = new Date()

    let notifyUids: string[] = []

    const outcome = await db.withTransaction(async (tx) => {
      if (isStaff(profile) && sessionId) {
        await assertValidAgentLease(tx, profile.uid, sessionId)
      }
      const callRes = await tx.query<VoiceCallRow>(
        'SELECT * FROM voice_calls WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const routRes = await tx.query<VoiceCallRoutingRow>(
        'SELECT * FROM voice_call_routing WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const call = callRes.rows[0]
      const routing = routRes.rows[0]
      if (!call || !routing) throw new AppError('not-found', 'CALL_NOT_FOUND')

      const isCustomer = call.customer_uid === profile.uid
      const isHandler = routing.call_handler_uid === profile.uid
      if (!isCustomer && !isHandler) {
        throw new AppError('permission-denied', 'CALL_ACCESS_DENIED')
      }
      if (!isActiveCallStatus(call.status)) {
        throw new AppError('failed-precondition', 'CALL_ALREADY_ENDED')
      }

      const alreadyConfirmed = isCustomer ? call.customer_media_confirmed : call.agent_media_confirmed
      const nextCustConfirmed = isCustomer ? true : call.customer_media_confirmed
      const nextAgentConfirmed = isHandler ? true : call.agent_media_confirmed
      const bothConfirmed = nextCustConfirmed && nextAgentConfirmed

      const nextStatus = bothConfirmed ? 'connected' : call.status === 'accepted' ? 'connecting' : call.status
      const connectedAt = bothConfirmed
        ? call.connected_at
          ? new Date(call.connected_at)
          : now
        : null
      const maxDurationAt = connectedAt
        ? new Date(connectedAt.getTime() + VOICE_TIMINGS.MAX_CALL_DURATION_SECONDS * 1000)
        : null

      await tx.query(
        `UPDATE voice_calls
         SET status = $2,
             customer_media_confirmed = $3,
             agent_media_confirmed = $4,
             customer_media_metrics = CASE WHEN $5 THEN $6::jsonb ELSE customer_media_metrics END,
             agent_media_metrics = CASE WHEN $7 THEN $6::jsonb ELSE agent_media_metrics END,
             connected_at = COALESCE(connected_at, $8),
             max_duration_at = COALESCE(max_duration_at, $9),
             handshake_expire_at = CASE WHEN $2 = 'connected' THEN NULL ELSE handshake_expire_at END,
             last_activity_at = $10,
             updated_at = $10
         WHERE call_id = $1`,
        [
          callId,
          nextStatus,
          nextCustConfirmed,
          nextAgentConfirmed,
          isCustomer,
          JSON.stringify(mediaMetrics),
          isHandler,
          connectedAt,
          maxDurationAt,
          now,
        ],
      )

      await tx.query(
        `UPDATE voice_call_routing
         SET call_status = $2,
             connected_at = COALESCE(connected_at, $3),
             handshake_expire_at = CASE WHEN $2 = 'connected' THEN NULL ELSE handshake_expire_at END,
             updated_at = $4
         WHERE call_id = $1`,
        [callId, nextStatus, connectedAt, now],
      )

      notifyUids = [call.customer_uid, ...(routing.call_handler_uid ? [routing.call_handler_uid] : [])]
      return {
        callId,
        status: nextStatus,
        customerMediaConfirmed: nextCustConfirmed,
        agentMediaConfirmed: nextAgentConfirmed,
        alreadyConfirmed,
      }
    })

    emitVoiceStateChanged({ uids: notifyUids, callId })
    res.json(outcome)
  }),
)

voiceRouter.post(
  '/voice/heartbeat',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = callActionSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_HEARTBEAT_INPUT')
    const profile = req.user!
    const db = getDb()
    const now = new Date()

    const callRes = await db.query<{ customer_uid: string; status: string }>(
      'SELECT customer_uid, status FROM voice_calls WHERE call_id = $1',
      [parsed.data.callId],
    )
    const call = callRes.rows[0]
    if (!call || !isActiveCallStatus(call.status)) {
      throw new AppError('failed-precondition', 'CALL_NOT_ACTIVE')
    }

    if (call.customer_uid === profile.uid) {
      await db.query(
        'UPDATE voice_calls SET customer_last_heartbeat_at = $2, last_activity_at = $2 WHERE call_id = $1',
        [parsed.data.callId, now],
      )
    } else {
      const routRes = await db.query<{ call_handler_uid: string | null }>(
        'SELECT call_handler_uid FROM voice_call_routing WHERE call_id = $1',
        [parsed.data.callId],
      )
      if (routRes.rows[0]?.call_handler_uid !== profile.uid) {
        throw new AppError('permission-denied', 'CALL_ACCESS_DENIED')
      }
      await db.query(
        'UPDATE voice_calls SET agent_last_heartbeat_at = $2, last_activity_at = $2 WHERE call_id = $1',
        [parsed.data.callId, now],
      )
    }

    res.json({ ok: true, serverNowMs: now.getTime() })
  }),
)

voiceRouter.post(
  '/voice/reject',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = callActionSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_REJECT_INPUT')
    const profile = req.user!
    const { callId } = parsed.data
    const db = getDb()

    const callCheck = await db.query<VoiceCallRow>('SELECT * FROM voice_calls WHERE call_id = $1', [
      callId,
    ])
    const call = callCheck.rows[0]
    if (!call) throw new AppError('not-found', 'CALL_NOT_FOUND')

    // Customer rejecting an outbound Agent->Customer call immediately terminates as rejected
    if (call.direction === 'agent_to_customer') {
      if (call.customer_uid !== profile.uid) {
        throw new AppError('permission-denied', 'CALL_ACCESS_DENIED')
      }
      const fin = await finalizeCallTerminal(callId, {
        finalStatus: 'rejected',
        endReason: 'customer_rejected',
        endedByRole: 'customer',
        endedByUid: profile.uid,
      })
      res.json({ callId, status: fin.status ?? 'rejected', fallbackBroadcasted: false })
      return
    }

    // Staff rejecting an inbound Customer->Agent call removes them & tries fallback broadcast / queue
    if (!isStaff(profile)) throw new AppError('permission-denied', 'ROLE_NOT_AUTHORIZED')

    let notifyUids: string[] = []
    const outcome = await db.withTransaction(async (tx) => {
      const rRes = await tx.query<VoiceCallRoutingRow>(
        'SELECT * FROM voice_call_routing WHERE call_id = $1 FOR UPDATE',
        [callId],
      )
      const routing = rRes.rows[0]
      if (!routing || routing.routing_status !== 'ringing') {
        return { status: routing?.call_status ?? call.status, fallbackBroadcasted: false }
      }
      if (!(routing.eligible_agent_uids ?? []).includes(profile.uid)) {
        throw new AppError('permission-denied', 'AGENT_NOT_IN_ELIGIBLE_SET')
      }

      const rejected = Array.from(new Set([...(routing.rejected_by_agent_uids ?? []), profile.uid]))
      const remaining = (routing.eligible_agent_uids ?? []).filter((u) => u !== profile.uid)

      if (remaining.length > 0) {
        await tx.query(
          `UPDATE voice_call_routing
           SET eligible_agent_uids = $2, rejected_by_agent_uids = $3,
               routing_version = routing_version + 1, updated_at = NOW()
           WHERE call_id = $1`,
          [callId, remaining, rejected],
        )
        notifyUids = [profile.uid, ...remaining]
        return { status: 'ringing' as const, fallbackBroadcasted: false }
      }

      // No remaining agents in current set -> check broadcast fallback excluding rejected agents
      const nextEligible = await findEligibleAgentUids(tx, rejected)
      if (nextEligible.length > 0) {
        await tx.query(
          `UPDATE voice_calls
           SET status = 'ringing', routing_state = 'broadcast', routing_expire_at = NULL, updated_at = NOW()
           WHERE call_id = $1`,
          [callId],
        )
        await tx.query(
          `UPDATE voice_call_routing
           SET call_status = 'ringing', routing_status = 'ringing', routing_state = 'broadcast',
               routing_expire_at = NULL, eligible_agent_uids = $2, rejected_by_agent_uids = $3,
               routing_version = routing_version + 1, updated_at = NOW()
           WHERE call_id = $1`,
          [callId, nextEligible, rejected],
        )
        notifyUids = [routing.customer_uid, profile.uid, ...nextEligible]
        return { status: 'ringing' as const, fallbackBroadcasted: true }
      }

      // Zero eligible agents left -> move cleanly to requested/queued (never leave ringing with [])
      await tx.query(
        `UPDATE voice_calls
         SET status = 'requested', routing_state = 'queued', routing_expire_at = NULL, updated_at = NOW()
         WHERE call_id = $1`,
        [callId],
      )
      await tx.query(
        `UPDATE voice_call_routing
         SET call_status = 'requested', routing_status = 'queued', routing_state = 'queued',
             routing_expire_at = NULL, eligible_agent_uids = '{}', rejected_by_agent_uids = $2,
             routing_version = routing_version + 1, updated_at = NOW()
         WHERE call_id = $1`,
        [callId, rejected],
      )
      notifyUids = [routing.customer_uid, profile.uid]
      return { status: 'requested' as const, fallbackBroadcasted: false }
    })

    if (notifyUids.length > 0) {
      emitVoiceStateChanged({ uids: notifyUids, callId })
    }
    res.json({ callId, ...outcome })
  }),
)

voiceRouter.post(
  '/voice/end',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = endCallSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_END_INPUT')
    const profile = req.user!
    const { callId, reason } = parsed.data
    const db = getDb()

    const [callRes, routRes] = await Promise.all([
      db.query<VoiceCallRow>('SELECT * FROM voice_calls WHERE call_id = $1', [callId]),
      db.query<VoiceCallRoutingRow>('SELECT * FROM voice_call_routing WHERE call_id = $1', [callId]),
    ])
    const call = callRes.rows[0]
    const routing = routRes.rows[0]
    if (!call) throw new AppError('not-found', 'CALL_NOT_FOUND')

    const allowed =
      call.customer_uid === profile.uid ||
      routing?.call_handler_uid === profile.uid ||
      isManagerOrAdmin(profile)
    if (!allowed) throw new AppError('permission-denied', 'CALL_ACCESS_DENIED')

    if (isTerminalCallStatus(call.status)) {
      res.json({
        callId,
        status: call.status,
        endReason: call.end_reason ?? 'already_ended',
        durationSeconds: call.duration_seconds,
        alreadyEnded: true,
      })
      return
    }

    const defaultReason =
      call.status === 'requested' || call.status === 'ringing'
        ? 'cancelled_before_answer'
        : profile.role === 'customer'
          ? 'customer_hangup'
          : 'agent_hangup'

    const finalReason = reason ?? defaultReason
    const finalStatus = finalReason === 'media_error' ? 'failed' : 'ended'

    const fin = await finalizeCallTerminal(callId, {
      finalStatus,
      endReason: finalReason,
      endedByRole: profile.role === 'customer' ? 'customer' : 'staff',
      endedByUid: profile.uid,
    })

    res.json({
      callId,
      status: fin.status ?? finalStatus,
      endReason: fin.endReason,
      durationSeconds: fin.durationSeconds,
      alreadyEnded: !fin.mutated,
    })
  }),
)

voiceRouter.post(
  '/voice/trigger-direct-fallback',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = z.object({ callId: objectIdSchema }).strict().safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_CALL_ID')
    const profile = req.user!
    await enforceRateLimit(profile.uid, 'triggerDirectRoutingFallback', 10)

    const db = getDb()
    const callRes = await db.query<{ customer_uid: string }>(
      'SELECT customer_uid FROM voice_calls WHERE call_id = $1',
      [parsed.data.callId],
    )
    if (!callRes.rows[0]) throw new AppError('not-found', 'CALL_NOT_FOUND')
    if (callRes.rows[0].customer_uid !== profile.uid && !isStaff(profile)) {
      throw new AppError('permission-denied', 'CALL_ACCESS_DENIED')
    }

    const outcome = await executeDirectRoutingFallback(parsed.data.callId)
    res.json({ callId: parsed.data.callId, ...outcome })
  }),
)
