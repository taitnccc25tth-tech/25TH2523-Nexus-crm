import { io, type Socket } from 'socket.io-client'
import { API_BASE_URL, getAuthToken } from './api'

let socket: Socket | null = null
let activeToken: string | null = null

const connectionListeners = new Set<(sock: Socket | null) => void>()

export function connectRealtime(token: string | null): Socket | null {
  if (!token) {
    disconnectRealtime()
    return null
  }
  if (socket && activeToken === token) {
    return socket
  }
  disconnectRealtime()
  activeToken = token

  const url = API_BASE_URL || undefined
  socket = io(url, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  })

  for (const listener of connectionListeners) {
    listener(socket)
  }
  return socket
}

export function disconnectRealtime(): void {
  if (socket) {
    socket.removeAllListeners()
    socket.disconnect()
    socket = null
  }
  activeToken = null
  for (const listener of connectionListeners) {
    listener(null)
  }
}

export function getRealtimeSocket(): Socket | null {
  if (!socket) {
    const token = getAuthToken()
    if (token) return connectRealtime(token)
  }
  return socket
}

export function onRealtimeEvent<T = unknown>(
  eventName: string,
  handler: (payload: T) => void,
): () => void {
  let boundSocket: Socket | null = null

  const bind = (sock: Socket | null) => {
    if (boundSocket) {
      boundSocket.off(eventName, handler as (...args: unknown[]) => void)
      boundSocket = null
    }
    if (sock) {
      sock.on(eventName, handler as (...args: unknown[]) => void)
      boundSocket = sock
    }
  }

  bind(getRealtimeSocket())
  connectionListeners.add(bind)

  return () => {
    connectionListeners.delete(bind)
    if (boundSocket) {
      boundSocket.off(eventName, handler as (...args: unknown[]) => void)
      boundSocket = null
    }
  }
}

export function joinConversationRoom(conversationId: string): () => void {
  let joinedSocket: Socket | null = null

  const attach = (sock: Socket | null) => {
    if (joinedSocket && joinedSocket !== sock) {
      joinedSocket.emit('conversation:leave', conversationId)
      joinedSocket.off('connect', reJoin)
    }
    joinedSocket = sock
    if (sock) {
      sock.on('connect', reJoin)
      if (sock.connected) {
        sock.emit('conversation:join', conversationId)
      }
    }
  }

  const reJoin = () => {
    joinedSocket?.emit('conversation:join', conversationId)
  }

  attach(getRealtimeSocket())
  connectionListeners.add(attach)

  return () => {
    connectionListeners.delete(attach)
    if (joinedSocket) {
      joinedSocket.off('connect', reJoin)
      joinedSocket.emit('conversation:leave', conversationId)
      joinedSocket = null
    }
  }
}
