import { randomBytes } from 'node:crypto'
import { getDb, type DbExecutor } from '../db/pool.js'
import { emitConversationListChanged, emitConversationMessageCreated, emitVoiceStateChanged } from '../realtime/socket.js'
import { toIso, toMs } from '../shared/ids.js'

export const VOICE_TIMINGS = {
  DIRECT_ROUTING_TIMEOUT_MS: 15_000,
  CALL_RINGING_TIMEOUT_MS: 45_000,
  HANDSHAKE_ATTEMPT_TIMEOUT_MS: 25_000,
  HANDSHAKE_WINDOW_TIMEOUT_MS: 50_000,
  CALLER_AUTH_TIMEOUT_MS: 20_000,
  MAX_HANDSHAKE_ATTEMPTS: 2,
  AGENT_LEASE_TTL_MS: 75_000,
  HEARTBEAT_STALE_MS: 60_000,
  MAX_CALL_DURATION_SECONDS: 7_200,
  PEER_RECEIPT_RETENTION_MS: 7 * 24 * 60 * 60 * 1000,
} as const

export const ACTIVE_CALL_STATUSES = [
  'requested',
  'ringing',
  'accepted',
  'connecting',
  'connected',
] as const

export const TERMINAL_CALL_STATUSES = [
  'rejected',
  'missed',
  'failed',
  'ended',
  'expired',
] as const

export type VoiceCallStatus =
  | (typeof ACTIVE_CALL_STATUSES)[number]
  | (typeof TERMINAL_CALL_STATUSES)[number]

export function isActiveCallStatus(status: string): boolean {
  return (ACTIVE_CALL_STATUSES as readonly string[]).includes(status)
}

export function isTerminalCallStatus(status: string): boolean {
  return (TERMINAL_CALL_STATUSES as readonly string[]).includes(status)
}

export function newAttemptId(): string {
  return `att_${randomBytes(10).toString('hex')}`
}

export function clampDurationSeconds(connectedAt: Date | string | null, endedAt: Date): number {
  const startMs = toMs(connectedAt)
  if (!startMs) return 0
  const rawSec = Math.floor((endedAt.getTime() - startMs) / 1000)
  return Math.max(0, Math.min(rawSec, VOICE_TIMINGS.MAX_CALL_DURATION_SECONDS))
}

export interface VoiceCallRow {
  call_id: string
  direction: 'customer_to_agent' | 'agent_to_customer'
  customer_id: string
  customer_uid: string
  customer_display_name: string
  ticket_id: string | null
  conversation_id: string | null
  customer_context: Record<string, unknown>
  call_handler_display_name: string | null
  status: VoiceCallStatus
  routing_state: string
  customer_media_confirmed: boolean
  agent_media_confirmed: boolean
  expire_at: Date | string
  routing_expire_at: Date | string | null
  accepted_at: Date | string | null
  connecting_started_at: Date | string | null
  handshake_expire_at: Date | string | null
  connected_at: Date | string | null
  last_activity_at: Date | string
  customer_last_heartbeat_at: Date | string | null
  agent_last_heartbeat_at: Date | string | null
  max_duration_at: Date | string | null
  ended_at: Date | string | null
  ended_by_role: string | null
  duration_seconds: number
  end_reason: string | null
  created_at: Date | string
  updated_at: Date | string
}

export interface VoiceCallRoutingRow {
  call_id: string
  direction: 'customer_to_agent' | 'agent_to_customer'
  customer_id: string
  customer_uid: string
  customer_display_name: string
  ticket_id: string | null
  conversation_id: string | null
  staff_context: Record<string, unknown>
  call_status: VoiceCallStatus
  routing_status: 'queued' | 'ringing' | 'assigned' | 'closed'
  routing_state: string
  routing_version: number
  priority_agent_id: string | null
  eligible_agent_uids: string[]
  rejected_by_agent_uids: string[]
  call_handler_uid: string | null
  call_handler_display_name: string | null
  accepted_via_privileged_override: boolean
  override_reason: string | null
  ended_by_uid: string | null
  expire_at: Date | string
  routing_expire_at: Date | string | null
  accepted_at: Date | string | null
  handshake_expire_at: Date | string | null
  connected_at: Date | string | null
  ended_at: Date | string | null
  duration_seconds: number
  end_reason: string | null
  created_at: Date | string
  updated_at: Date | string
}

export interface VoiceHandshakeRow {
  call_id: string
  direction: 'customer_to_agent' | 'agent_to_customer'
  customer_peer_id: string | null
  agent_peer_id: string | null
  expected_caller_uid: string | null
  expected_callee_uid: string | null
  expected_caller_peer_id: string | null
  expected_callee_peer_id: string | null
  callee_session_id: string | null
  current_attempt_number: number
  max_attempts: number
  current_attempt_id: string | null
  caller_authorized_for_current_attempt: boolean
  caller_authorized_attempt_id: string | null
  caller_authorized_by_uid: string | null
  caller_authorization_expire_at: Date | string | null
  callee_authorized_for_current_attempt: boolean
  claimed_connection_id: string | null
  consumed_attempt_ids: string[]
  consumed_connection_ids: string[]
  is_revoked: boolean
  revoked_at: Date | string | null
  attempt_expire_at: Date | string | null
  handshake_window_expire_at: Date | string | null
}

/**
 * Customer-safe projection: strictly ZERO staff UIDs exposed!
 */
export function mapCustomerCallRow(row: VoiceCallRow) {
  return {
    callId: row.call_id,
    direction: row.direction,
    customerId: row.customer_id,
    customerUid: row.customer_uid,
    customerDisplayName: row.customer_display_name,
    ticketId: row.ticket_id,
    conversationId: row.conversation_id,
    customerContext: row.customer_context,
    callHandlerDisplayName: row.call_handler_display_name,
    status: row.status,
    routingState: row.routing_state,
    customerMediaConfirmed: row.customer_media_confirmed,
    agentMediaConfirmed: row.agent_media_confirmed,
    expireAt: toIso(row.expire_at),
    routingExpireAt: toIso(row.routing_expire_at),
    acceptedAt: toIso(row.accepted_at),
    handshakeExpireAt: toIso(row.handshake_expire_at),
    connectedAt: toIso(row.connected_at),
    endedAt: toIso(row.ended_at),
    endedByRole: row.ended_by_role,
    durationSeconds: row.duration_seconds,
    endReason: row.end_reason,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }
}

export function mapStaffRoutingRow(row: VoiceCallRoutingRow) {
  return {
    callId: row.call_id,
    direction: row.direction,
    customerId: row.customer_id,
    customerUid: row.customer_uid,
    customerDisplayName: row.customer_display_name,
    ticketId: row.ticket_id,
    conversationId: row.conversation_id,
    staffContext: row.staff_context,
    callStatus: row.call_status,
    routingStatus: row.routing_status,
    routingState: row.routing_state,
    routingVersion: row.routing_version,
    eligibleAgentUids: row.eligible_agent_uids ?? [],
    callHandlerUid: row.call_handler_uid,
    callHandlerDisplayName: row.call_handler_display_name,
    acceptedViaPrivilegedOverride: row.accepted_via_privileged_override,
    expireAt: toIso(row.expire_at),
    routingExpireAt: toIso(row.routing_expire_at),
    acceptedAt: toIso(row.accepted_at),
    handshakeExpireAt: toIso(row.handshake_expire_at),
    connectedAt: toIso(row.connected_at),
    endedAt: toIso(row.ended_at),
    durationSeconds: row.duration_seconds,
    endReason: row.end_reason,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }
}

/**
 * Unified 6-condition Staff Agent Eligibility query.
 */
export async function findEligibleAgentUids(
  tx: DbExecutor,
  excludedUids: string[] = [],
): Promise<string[]> {
  const res = await tx.query<{ agent_uid: string }>(
    `SELECT a.agent_uid
     FROM agent_call_status a
     JOIN users u ON u.uid = a.agent_uid
     WHERE u.is_active = TRUE
       AND u.role IN ('admin', 'manager', 'agent')
       AND a.is_accepting_calls = TRUE
       AND a.current_call_id IS NULL
       AND a.active_session_id IS NOT NULL
       AND a.active_peer_id IS NOT NULL
       AND a.lease_expire_at > NOW()
       AND NOT (a.agent_uid = ANY($1::text[]))
     ORDER BY a.last_heartbeat_at DESC
     LIMIT 500`,
    [excludedUids],
  )
  return res.rows.map((r) => r.agent_uid)
}

export async function isSingleAgentEligible(
  tx: DbExecutor,
  agentUid: string,
  excludedUids: string[] = [],
): Promise<boolean> {
  if (excludedUids.includes(agentUid)) return false
  const res = await tx.query<{ agent_uid: string }>(
    `SELECT a.agent_uid
     FROM agent_call_status a
     JOIN users u ON u.uid = a.agent_uid
     WHERE a.agent_uid = $1
       AND u.is_active = TRUE
       AND u.role IN ('admin', 'manager', 'agent')
       AND a.is_accepting_calls = TRUE
       AND a.current_call_id IS NULL
       AND a.active_session_id IS NOT NULL
       AND a.active_peer_id IS NOT NULL
       AND a.lease_expire_at > NOW()`,
    [agentUid],
  )
  return res.rowCount > 0
}

export async function scrubHandshake(tx: DbExecutor, callId: string): Promise<void> {
  await tx.query(
    `UPDATE voice_call_handshakes
     SET customer_peer_id = NULL,
         agent_peer_id = NULL,
         expected_caller_uid = NULL,
         expected_callee_uid = NULL,
         expected_caller_peer_id = NULL,
         expected_callee_peer_id = NULL,
         callee_session_id = NULL,
         current_attempt_id = NULL,
         caller_authorized_for_current_attempt = FALSE,
         caller_authorized_attempt_id = NULL,
         caller_authorized_by_uid = NULL,
         caller_authorization_expire_at = NULL,
         callee_authorized_for_current_attempt = FALSE,
         claimed_connection_id = NULL,
         is_revoked = TRUE,
         revoked_at = NOW(),
         updated_at = NOW()
     WHERE call_id = $1`,
    [callId],
  )
}

export async function releaseLocksConditionally(
  tx: DbExecutor,
  callId: string,
  customerUid: string,
  agentUid: string | null,
): Promise<void> {
  await tx.query(
    `UPDATE customer_call_status
     SET active_call_id = NULL, active_counterpart_agent_uid = NULL, updated_at = NOW()
     WHERE customer_uid = $1 AND active_call_id = $2`,
    [customerUid, callId],
  )
  if (agentUid) {
    await tx.query(
      `UPDATE agent_call_status
       SET current_call_id = NULL, current_counterpart_customer_uid = NULL, updated_at = NOW()
       WHERE agent_uid = $1 AND current_call_id = $2`,
      [agentUid, callId],
    )
  }
}

export async function writeCallTerminalCrmAudit(
  tx: DbExecutor,
  params: {
    callId: string
    ticketId: string | null
    conversationId: string | null
    customerId: string
    actorUid: string
    callHandlerUid: string | null
    originalContextOwnerUid: string | null
    isFallbackCoverage: boolean
    status: VoiceCallStatus
    durationSeconds: number
    endReason: string
  },
): Promise<{ emittedMessage: Record<string, unknown> | null }> {
  let emittedMessage: Record<string, unknown> | null = null

  if (params.ticketId) {
    const eventId = `voice_call_end_${params.callId}`
    await tx.query(
      `INSERT INTO ticket_events (id, ticket_id, type, actor_uid, from_value, to_value, metadata)
       VALUES ($1, $2, 'voice_call_completed', $3, $4, $5, $6::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [
        eventId,
        params.ticketId,
        params.actorUid,
        params.endReason,
        params.status,
        JSON.stringify({
          callId: params.callId,
          callHandlerUid: params.callHandlerUid,
          originalContextOwnerUid: params.originalContextOwnerUid,
          isFallbackCoverage: params.isFallbackCoverage,
          durationSeconds: params.durationSeconds,
          endReason: params.endReason,
        }),
      ],
    )
  }

  if (params.conversationId) {
    const msgId = `voice_call_msg_${params.callId}`
    const summaryText =
      params.durationSeconds > 0
        ? `Cuộc gọi thoại đã kết thúc (${params.durationSeconds} giây · ${params.endReason}).`
        : `Cuộc gọi thoại kết thúc (${params.status} · ${params.endReason}).`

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
      [msgId, params.conversationId, summaryText],
    )
    if (ins.rows[0]) {
      const m = ins.rows[0]
      emittedMessage = {
        id: m.id,
        conversationId: m.conversation_id,
        senderId: m.sender_id,
        senderType: m.sender_type,
        content: m.content,
        messageType: m.message_type,
        isInternal: m.is_internal,
        createdAt: toIso(m.created_at),
      }
      // Note: Do NOT modify unread_count for system voice messages (matches existing invariant!)
      await tx.query('UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1', [
        params.conversationId,
      ])
    }
  }

  return { emittedMessage }
}

/**
 * Terminate any active call cleanly in a single atomic transaction:
 * updates voice_calls + voice_call_routing, scrubs voice_call_handshakes,
 * releases both locks conditionally, and writes CRM audit log.
 */
export async function finalizeCallTerminal(
  callId: string,
  params: {
    finalStatus: (typeof TERMINAL_CALL_STATUSES)[number]
    endReason: string
    endedByRole: 'customer' | 'staff' | 'system'
    endedByUid: string | null
    onlyIfStatuses?: string[]
  },
): Promise<{
  mutated: boolean
  status: VoiceCallStatus | null
  durationSeconds: number
  endReason: string
  notifyUids: string[]
}> {
  const db = getDb()
  let notifyUids: string[] = []
  let convMessageToEmit: { conversationId: string; customerId: string; msg: Record<string, unknown> } | null = null

  const result = await db.withTransaction(async (tx) => {
    const callRes = await tx.query<VoiceCallRow>(
      'SELECT * FROM voice_calls WHERE call_id = $1 FOR UPDATE',
      [callId],
    )
    const call = callRes.rows[0]
    if (!call) {
      return { mutated: false, status: null, durationSeconds: 0, endReason: params.endReason }
    }
    if (isTerminalCallStatus(call.status)) {
      return {
        mutated: false,
        status: call.status,
        durationSeconds: call.duration_seconds,
        endReason: call.end_reason ?? params.endReason,
      }
    }
    if (params.onlyIfStatuses && !params.onlyIfStatuses.includes(call.status)) {
      return {
        mutated: false,
        status: call.status,
        durationSeconds: call.duration_seconds,
        endReason: call.end_reason ?? params.endReason,
      }
    }

    const routRes = await tx.query<VoiceCallRoutingRow>(
      'SELECT * FROM voice_call_routing WHERE call_id = $1 FOR UPDATE',
      [callId],
    )
    const routing = routRes.rows[0]
    const now = new Date()
    const durationSeconds = clampDurationSeconds(call.connected_at, now)

    await tx.query(
      `UPDATE voice_calls
       SET status = $2, routing_state = 'closed', ended_at = $3, ended_by_role = $4,
           duration_seconds = $5, end_reason = $6, last_activity_at = $3, updated_at = $3
       WHERE call_id = $1`,
      [callId, params.finalStatus, now, params.endedByRole, durationSeconds, params.endReason],
    )

    if (routing) {
      await tx.query(
        `UPDATE voice_call_routing
         SET call_status = $2, routing_status = 'closed', routing_state = 'closed',
             eligible_agent_uids = '{}', ended_by_uid = $3, ended_at = $4,
             duration_seconds = $5, end_reason = $6, routing_version = routing_version + 1,
             updated_at = $4
         WHERE call_id = $1`,
        [callId, params.finalStatus, params.endedByUid, now, durationSeconds, params.endReason],
      )
    }

    await scrubHandshake(tx, callId)
    await releaseLocksConditionally(tx, callId, call.customer_uid, routing?.call_handler_uid ?? null)

    const staffCtx = (routing?.staff_context ?? {}) as {
      originalContextOwnerUid?: string | null
      isFallbackCoverage?: boolean
    }
    const audit = await writeCallTerminalCrmAudit(tx, {
      callId,
      ticketId: call.ticket_id,
      conversationId: call.conversation_id,
      customerId: call.customer_id,
      actorUid: params.endedByUid ?? call.customer_uid,
      callHandlerUid: routing?.call_handler_uid ?? null,
      originalContextOwnerUid: staffCtx.originalContextOwnerUid ?? null,
      isFallbackCoverage: Boolean(staffCtx.isFallbackCoverage),
      status: params.finalStatus,
      durationSeconds,
      endReason: params.endReason,
    })

    if (audit.emittedMessage && call.conversation_id) {
      convMessageToEmit = {
        conversationId: call.conversation_id,
        customerId: call.customer_id,
        msg: audit.emittedMessage,
      }
    }

    notifyUids = [
      call.customer_uid,
      ...(routing?.eligible_agent_uids ?? []),
      ...(routing?.call_handler_uid ? [routing.call_handler_uid] : []),
    ]

    return {
      mutated: true,
      status: params.finalStatus,
      durationSeconds,
      endReason: params.endReason,
    }
  })

  if (result.mutated) {
    emitVoiceStateChanged({ uids: notifyUids, includeManagers: true, callId })
    if (convMessageToEmit) {
      const em = convMessageToEmit as {
        conversationId: string
        customerId: string
        msg: Record<string, unknown> & { isInternal: boolean }
      }
      emitConversationMessageCreated(em.conversationId, em.msg)
      emitConversationListChanged({
        conversationId: em.conversationId,
        customerId: em.customerId,
        assignedAgentId: null,
      })
    }
  }

  return { ...result, notifyUids }
}

/**
 * Remove a busy/offline/evicted agent from all other ringing calls,
 * preserving the invariant that an inbound ringing call NEVER has eligible_agent_uids = [].
 */
export async function evictAgentFromOtherRingingCalls(
  agentUid: string,
  excludeCallId?: string,
): Promise<void> {
  const db = getDb()
  const impacted = await db.query<{ call_id: string }>(
    `SELECT call_id FROM voice_call_routing
     WHERE routing_status = 'ringing'
       AND direction = 'customer_to_agent'
       AND $1 = ANY(eligible_agent_uids)
       AND ($2::text IS NULL OR call_id <> $2)`,
    [agentUid, excludeCallId ?? null],
  )

  for (const row of impacted.rows) {
    let notifyUids: string[] = []
    await db.withTransaction(async (tx) => {
      const rRes = await tx.query<VoiceCallRoutingRow>(
        'SELECT * FROM voice_call_routing WHERE call_id = $1 FOR UPDATE',
        [row.call_id],
      )
      const routing = rRes.rows[0]
      if (!routing || routing.routing_status !== 'ringing') return

      const remaining = (routing.eligible_agent_uids ?? []).filter((u) => u !== agentUid)
      if (remaining.length > 0) {
        await tx.query(
          `UPDATE voice_call_routing
           SET eligible_agent_uids = $2, routing_version = routing_version + 1, updated_at = NOW()
           WHERE call_id = $1`,
          [row.call_id, remaining],
        )
        notifyUids = [agentUid, ...remaining]
        return
      }

      // If direct routing lost its priority agent, try broadcast fallback first!
      const fallbackEligible = await findEligibleAgentUids(tx, [
        ...(routing.rejected_by_agent_uids ?? []),
        agentUid,
      ])
      if (fallbackEligible.length > 0) {
        await tx.query(
          `UPDATE voice_calls
           SET status = 'ringing', routing_state = 'broadcast', routing_expire_at = NULL, updated_at = NOW()
           WHERE call_id = $1`,
          [row.call_id],
        )
        await tx.query(
          `UPDATE voice_call_routing
           SET call_status = 'ringing', routing_status = 'ringing', routing_state = 'broadcast',
               routing_expire_at = NULL, eligible_agent_uids = $2, routing_version = routing_version + 1,
               updated_at = NOW()
           WHERE call_id = $1`,
          [row.call_id, fallbackEligible],
        )
        notifyUids = [routing.customer_uid, agentUid, ...fallbackEligible]
      } else {
        // Zero eligible agents left -> transition cleanly to requested/queued!
        await tx.query(
          `UPDATE voice_calls
           SET status = 'requested', routing_state = 'queued', routing_expire_at = NULL, updated_at = NOW()
           WHERE call_id = $1`,
          [row.call_id],
        )
        await tx.query(
          `UPDATE voice_call_routing
           SET call_status = 'requested', routing_status = 'queued', routing_state = 'queued',
               routing_expire_at = NULL, eligible_agent_uids = '{}', routing_version = routing_version + 1,
               updated_at = NOW()
           WHERE call_id = $1`,
          [row.call_id],
        )
        notifyUids = [routing.customer_uid, agentUid]
      }
    })
    if (notifyUids.length > 0) {
      emitVoiceStateChanged({ uids: notifyUids, callId: row.call_id })
    }
  }
}

/**
 * When an agent becomes available, immediately dispatch any queued/broadcast inbound calls to them!
 */
export async function dispatchWaitingCallsToAvailableAgent(agentUid: string): Promise<void> {
  const db = getDb()
  const waiting = await db.query<{ call_id: string }>(
    `SELECT call_id FROM voice_call_routing
     WHERE direction = 'customer_to_agent'
       AND routing_status IN ('queued', 'ringing')
       AND expire_at > NOW()
       AND NOT ($1 = ANY(rejected_by_agent_uids))
       AND NOT ($1 = ANY(eligible_agent_uids))
       AND routing_state IN ('queued', 'broadcast')
     ORDER BY created_at ASC
     LIMIT 25`,
    [agentUid],
  )

  for (const row of waiting.rows) {
    let notified = false
    let customerUid: string | null = null
    await db.withTransaction(async (tx) => {
      const ok = await isSingleAgentEligible(tx, agentUid)
      if (!ok) return

      const rRes = await tx.query<VoiceCallRoutingRow>(
        'SELECT * FROM voice_call_routing WHERE call_id = $1 FOR UPDATE',
        [row.call_id],
      )
      const routing = rRes.rows[0]
      if (!routing || (routing.routing_status !== 'queued' && routing.routing_status !== 'ringing')) {
        return
      }
      if ((routing.rejected_by_agent_uids ?? []).includes(agentUid)) return
      if (routing.routing_state === 'direct') return

      const nextEligible = Array.from(new Set([...(routing.eligible_agent_uids ?? []), agentUid]))
      await tx.query(
        `UPDATE voice_calls
         SET status = 'ringing', routing_state = 'broadcast', updated_at = NOW()
         WHERE call_id = $1`,
        [row.call_id],
      )
      await tx.query(
        `UPDATE voice_call_routing
         SET call_status = 'ringing', routing_status = 'ringing', routing_state = 'broadcast',
             eligible_agent_uids = $2, routing_version = routing_version + 1, updated_at = NOW()
         WHERE call_id = $1`,
        [row.call_id, nextEligible],
      )
      customerUid = routing.customer_uid
      notified = true
    })
    if (notified) {
      emitVoiceStateChanged({
        uids: [agentUid, ...(customerUid ? [customerUid] : [])],
        callId: row.call_id,
      })
    }
  }
}

/**
 * Fallback direct routing -> broadcast (or queued if zero other agents eligible).
 */
export async function executeDirectRoutingFallback(callId: string): Promise<{
  status: VoiceCallStatus | null
  routingState: string | null
  eligibleCount: number
}> {
  const db = getDb()
  let notifyUids: string[] = []
  const outcome = await db.withTransaction(async (tx) => {
    const rRes = await tx.query<VoiceCallRoutingRow>(
      'SELECT * FROM voice_call_routing WHERE call_id = $1 FOR UPDATE',
      [callId],
    )
    const routing = rRes.rows[0]
    if (!routing || routing.routing_state !== 'direct' || routing.routing_status !== 'ringing') {
      return {
        status: routing?.call_status ?? null,
        routingState: routing?.routing_state ?? null,
        eligibleCount: routing?.eligible_agent_uids?.length ?? 0,
      }
    }

    const excluded = routing.rejected_by_agent_uids ?? []
    const eligible = await findEligibleAgentUids(tx, excluded)
    if (eligible.length > 0) {
      await tx.query(
        `UPDATE voice_calls
         SET status = 'ringing', routing_state = 'broadcast', routing_expire_at = NULL, updated_at = NOW()
         WHERE call_id = $1`,
        [callId],
      )
      await tx.query(
        `UPDATE voice_call_routing
         SET call_status = 'ringing', routing_status = 'ringing', routing_state = 'broadcast',
             routing_expire_at = NULL, eligible_agent_uids = $2,
             routing_version = routing_version + 1, updated_at = NOW()
         WHERE call_id = $1`,
        [callId, eligible],
      )
      notifyUids = [routing.customer_uid, ...eligible]
      return { status: 'ringing' as VoiceCallStatus, routingState: 'broadcast', eligibleCount: eligible.length }
    }

    await tx.query(
      `UPDATE voice_calls
       SET status = 'requested', routing_state = 'queued', routing_expire_at = NULL, updated_at = NOW()
       WHERE call_id = $1`,
      [callId],
    )
    await tx.query(
      `UPDATE voice_call_routing
       SET call_status = 'requested', routing_status = 'queued', routing_state = 'queued',
           routing_expire_at = NULL, eligible_agent_uids = '{}',
           routing_version = routing_version + 1, updated_at = NOW()
       WHERE call_id = $1`,
      [callId],
    )
    notifyUids = [routing.customer_uid, ...(routing.eligible_agent_uids ?? [])]
    return { status: 'requested' as VoiceCallStatus, routingState: 'queued', eligibleCount: 0 }
  })

  if (notifyUids.length > 0) {
    emitVoiceStateChanged({ uids: notifyUids, callId })
  }
  return outcome
}
