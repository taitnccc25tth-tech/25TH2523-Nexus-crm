import { createHash, randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { serverConfig } from '../config.js'
import { AppError } from '../errors.js'

export type UserRole = 'admin' | 'manager' | 'agent' | 'customer'

export interface SessionTokenPayload {
  sub: string
  role: UserRole
  purpose: 'session'
}

export interface AudioStreamTokenPayload {
  sub: string
  role: UserRole
  purpose: 'waiting_music_stream'
  storagePath: string
  callId?: string
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10)
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash)
}

export function signSessionToken(uid: string, role: UserRole): string {
  const payload: SessionTokenPayload = { sub: uid, role, purpose: 'session' }
  return jwt.sign(payload, serverConfig.jwtSecret, { expiresIn: '7d' })
}

export function verifySessionToken(token: string): SessionTokenPayload {
  try {
    const decoded = jwt.verify(token, serverConfig.jwtSecret) as Partial<SessionTokenPayload>
    if (!decoded?.sub || decoded.purpose !== 'session') {
      throw new AppError('unauthenticated', 'INVALID_SESSION_TOKEN')
    }
    return decoded as SessionTokenPayload
  } catch (err) {
    if (err instanceof AppError) throw err
    throw new AppError('unauthenticated', 'INVALID_OR_EXPIRED_TOKEN')
  }
}

export function signAudioStreamToken(input: {
  uid: string
  role: UserRole
  storagePath: string
  callId?: string
}): string {
  const payload: AudioStreamTokenPayload = {
    sub: input.uid,
    role: input.role,
    purpose: 'waiting_music_stream',
    storagePath: input.storagePath,
    ...(input.callId ? { callId: input.callId } : {}),
  }
  // Short-lived 10-minute signed playback URL token
  return jwt.sign(payload, serverConfig.jwtSecret, { expiresIn: '10m' })
}

export function verifyAudioStreamToken(token: string): AudioStreamTokenPayload {
  try {
    const decoded = jwt.verify(token, serverConfig.jwtSecret) as Partial<AudioStreamTokenPayload>
    if (!decoded?.sub || decoded.purpose !== 'waiting_music_stream' || !decoded.storagePath) {
      throw new AppError('permission-denied', 'INVALID_AUDIO_STREAM_TOKEN')
    }
    return decoded as AudioStreamTokenPayload
  } catch (err) {
    if (err instanceof AppError) throw err
    throw new AppError('permission-denied', 'EXPIRED_OR_INVALID_AUDIO_STREAM_TOKEN')
  }
}

export function generateResetToken(): { rawToken: string; tokenHash: string } {
  const rawToken = randomBytes(24).toString('hex')
  const tokenHash = hashResetToken(rawToken)
  return { rawToken, tokenHash }
}

export function hashResetToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex')
}
