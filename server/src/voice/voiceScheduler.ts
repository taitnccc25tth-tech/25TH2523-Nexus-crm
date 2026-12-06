import { getDb } from '../db/pool.js'
import {
  evictAgentFromOtherRingingCalls,
  executeDirectRoutingFallback,
  finalizeCallTerminal,
  VOICE_TIMINGS,
} from './voiceService.js'

let timerHandle: NodeJS.Timeout | null = null
let tickInFlight = false

export async function runVoiceMaintenanceTick(): Promise<void> {
  if (tickInFlight) return
  tickInFlight = true
  try {
    const db = getDb()

    // 1. 15-second direct routing fallback
    const directDue = await db.query<{ call_id: string }>(
      `SELECT call_id FROM voice_call_routing
       WHERE routing_status = 'ringing'
         AND routing_state = 'direct'
         AND routing_expire_at IS NOT NULL
         AND routing_expire_at <= NOW()
       LIMIT 25`,
    )
    for (const row of directDue.rows) {
      await executeDirectRoutingFallback(row.call_id)
    }

    // 2. 45-second unanswered call expiry
    const expiredCalls = await db.query<{ call_id: string; direction: string }>(
      `SELECT call_id, direction FROM voice_calls
       WHERE status IN ('requested', 'ringing')
         AND expire_at <= NOW()
       LIMIT 25`,
    )
    for (const row of expiredCalls.rows) {
      await finalizeCallTerminal(row.call_id, {
        finalStatus: row.direction === 'agent_to_customer' ? 'missed' : 'expired',
        endReason: 'ring_timeout',
        endedByRole: 'system',
        endedByUid: null,
        onlyIfStatuses: ['requested', 'ringing'],
      })
    }

    // 3. Handshake timeout (accepted/connecting past handshake_expire_at)
    const handshakeTimedOut = await db.query<{ call_id: string }>(
      `SELECT call_id FROM voice_calls
       WHERE status IN ('accepted', 'connecting')
         AND handshake_expire_at IS NOT NULL
         AND handshake_expire_at <= NOW()
       LIMIT 25`,
    )
    for (const row of handshakeTimedOut.rows) {
      await finalizeCallTerminal(row.call_id, {
        finalStatus: 'failed',
        endReason: 'handshake_timeout',
        endedByRole: 'system',
        endedByUid: null,
        onlyIfStatuses: ['accepted', 'connecting'],
      })
    }

    // 4. Connected calls exceeding max duration or stale heartbeat (>60s)
    const staleThreshold = new Date(Date.now() - VOICE_TIMINGS.HEARTBEAT_STALE_MS)
    const staleConnected = await db.query<{ call_id: string; max_exceeded: boolean }>(
      `SELECT call_id, (max_duration_at IS NOT NULL AND max_duration_at <= NOW()) AS max_exceeded
       FROM voice_calls
       WHERE status = 'connected'
         AND (
           (max_duration_at IS NOT NULL AND max_duration_at <= NOW())
           OR last_activity_at < $1
         )
       LIMIT 25`,
      [staleThreshold],
    )
    for (const row of staleConnected.rows) {
      await finalizeCallTerminal(row.call_id, {
        finalStatus: 'ended',
        endReason: row.max_exceeded ? 'max_duration_reached' : 'heartbeat_timeout',
        endedByRole: 'system',
        endedByUid: null,
        onlyIfStatuses: ['connected'],
      })
    }

    // 5. Expired agent tab leases -> turn off accepting calls & evict from ringing calls
    const expiredLeases = await db.query<{ agent_uid: string }>(
      `UPDATE agent_call_status
       SET is_accepting_calls = FALSE, active_session_id = NULL, active_peer_id = NULL, updated_at = NOW()
       WHERE (is_accepting_calls = TRUE OR active_session_id IS NOT NULL)
         AND lease_expire_at IS NOT NULL
         AND lease_expire_at <= NOW()
       RETURNING agent_uid`,
    )
    for (const row of expiredLeases.rows) {
      await evictAgentFromOtherRingingCalls(row.agent_uid)
    }
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[voiceScheduler error]', err)
    }
  } finally {
    tickInFlight = false
  }
}

export function startVoiceScheduler(intervalMs = 2000): void {
  if (timerHandle) return
  timerHandle = setInterval(() => {
    void runVoiceMaintenanceTick()
  }, intervalMs)
  if (typeof timerHandle.unref === 'function') {
    timerHandle.unref()
  }
}

export function stopVoiceScheduler(): void {
  if (timerHandle) {
    clearInterval(timerHandle)
    timerHandle = null
  }
}
