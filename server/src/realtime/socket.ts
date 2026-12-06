import type { Server as HttpServer } from 'node:http'
import { Server as SocketIOServer, type Socket } from 'socket.io'
import {
  assertConversationScope,
  isManagerOrAdmin,
  isStaff,
  loadActiveProfileByUid,
  type UserProfile,
} from '../auth/middleware.js'
import { verifySessionToken } from '../auth/jwt.js'
import { serverConfig } from '../config.js'
import { getDb } from '../db/pool.js'

let ioInstance: SocketIOServer | null = null

interface AuthedSocket extends Socket {
  data: {
    user?: UserProfile
  }
}

export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: serverConfig.corsOrigins,
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  })

  io.use(async (socket: AuthedSocket, next) => {
    try {
      const token =
        (typeof socket.handshake.auth?.token === 'string' && socket.handshake.auth.token) ||
        (typeof socket.handshake.headers.authorization === 'string' &&
        socket.handshake.headers.authorization.startsWith('Bearer ')
          ? socket.handshake.headers.authorization.slice(7).trim()
          : null)

      if (!token) {
        next(new Error('AUTHENTICATION_REQUIRED'))
        return
      }
      const payload = verifySessionToken(token)
      const profile = await loadActiveProfileByUid(payload.sub)
      socket.data.user = profile
      next()
    } catch (err) {
      next(err instanceof Error ? err : new Error('UNAUTHORIZED'))
    }
  })

  io.on('connection', (socket: AuthedSocket) => {
    const user = socket.data.user
    if (!user) {
      socket.disconnect(true)
      return
    }

    // Join strictly role-scoped rooms
    void socket.join(`user:${user.uid}`)
    if (isStaff(user)) {
      void socket.join('role:staff')
      if (isManagerOrAdmin(user)) {
        void socket.join('role:managers')
      }
    }
    if (user.role === 'customer' && user.customerId) {
      void socket.join(`customer:${user.customerId}`)
    }

    socket.on('conversation:join', async (conversationId: unknown) => {
      if (typeof conversationId !== 'string' || !conversationId.trim()) return
      try {
        const db = getDb()
        const res = await db.query<{
          customer_id: string
          assigned_agent_id: string | null
          status: string
        }>('SELECT customer_id, assigned_agent_id, status FROM conversations WHERE id = $1', [
          conversationId,
        ])
        const conv = res.rows[0]
        if (!conv) return
        assertConversationScope(user, conv)
        await socket.join(`conversation:${conversationId}`)
        if (isStaff(user)) {
          await socket.join(`conversation_staff:${conversationId}`)
        }
      } catch {
        // Silently ignore unauthorized room join attempts
      }
    })

    socket.on('conversation:leave', (conversationId: unknown) => {
      if (typeof conversationId !== 'string' || !conversationId.trim()) return
      void socket.leave(`conversation:${conversationId}`)
      void socket.leave(`conversation_staff:${conversationId}`)
    })
  })

  ioInstance = io
  return io
}

export function getSocketServer(): SocketIOServer | null {
  return ioInstance
}

export function emitConversationListChanged(meta: {
  conversationId: string
  customerId: string
  assignedAgentId: string | null
}): void {
  if (!ioInstance) return
  ioInstance.to('role:managers').emit('conversations:changed', { conversationId: meta.conversationId })
  ioInstance.to('role:staff').emit('conversations:changed', { conversationId: meta.conversationId })
  ioInstance
    .to(`customer:${meta.customerId}`)
    .emit('conversations:changed', { conversationId: meta.conversationId })
}

export function emitConversationDetailUpdated(conversation: Record<string, unknown>): void {
  if (!ioInstance) return
  const id = String(conversation.id ?? '')
  if (!id) return
  ioInstance.to(`conversation:${id}`).emit('conversation:updated', conversation)
}

export function emitConversationMessageCreated(
  conversationId: string,
  message: Record<string, unknown> & { isInternal: boolean },
): void {
  if (!ioInstance) return
  if (message.isInternal) {
    // Strictly isolate internal notes to staff sockets only!
    ioInstance.to(`conversation_staff:${conversationId}`).emit('conversation:message', message)
  } else {
    ioInstance.to(`conversation:${conversationId}`).emit('conversation:message', message)
  }
}

export function emitVoiceStateChanged(targets: {
  uids?: string[]
  includeManagers?: boolean
  includeAllStaff?: boolean
  callId?: string
}): void {
  if (!ioInstance) return
  const payload = { callId: targets.callId ?? null, ts: Date.now() }
  if (targets.includeAllStaff) {
    ioInstance.to('role:staff').emit('voice:state_changed', payload)
  } else if (targets.includeManagers) {
    ioInstance.to('role:managers').emit('voice:state_changed', payload)
  }
  const uniqueUids = new Set((targets.uids ?? []).filter(Boolean))
  for (const uid of uniqueUids) {
    ioInstance.to(`user:${uid}`).emit('voice:state_changed', payload)
  }
}
