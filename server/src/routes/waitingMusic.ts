import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, extname, normalize, resolve } from 'node:path'
import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { signAudioStreamToken, verifyAudioStreamToken } from '../auth/jwt.js'
import { requireAuth, requireRole } from '../auth/middleware.js'
import { serverConfig } from '../config.js'
import { getDb } from '../db/pool.js'
import { AppError, asyncHandler } from '../errors.js'
import { objectIdSchema, toIso } from '../shared/ids.js'
import { extractVerifiedAudioDurationSeconds } from '../voice/audioDuration.js'

export const WAITING_MUSIC_LIMITS = {
  MAX_SIZE_BYTES: 10 * 1024 * 1024, // 10 MB
  MAX_DURATION_SECONDS: 300, // 5 minutes
  MAX_FILENAME_LENGTH: 120,
  STORAGE_PREFIX: 'settings/voice/waiting-music',
} as const

type CanonicalMime = 'audio/mpeg' | 'audio/wav' | 'audio/ogg'

const MIME_TO_CANONICAL: Record<string, CanonicalMime> = {
  'audio/mpeg': 'audio/mpeg',
  'audio/mp3': 'audio/mpeg',
  'audio/wav': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/ogg': 'audio/ogg',
}

const EXT_TO_CANONICAL: Record<string, CanonicalMime> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
}

export function isValidAudioMagicBytes(bytes: Buffer | Uint8Array, mime: CanonicalMime): boolean {
  if (bytes.length < 4) return false
  if (mime === 'audio/wav') {
    if (bytes.length < 12) return false
    return (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x41 &&
      bytes[10] === 0x56 &&
      bytes[11] === 0x45
    )
  }
  if (mime === 'audio/ogg') {
    return bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53
  }
  if (mime === 'audio/mpeg') {
    const isId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33
    const isMpegSync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0
    return isId3 || isMpegSync
  }
  return false
}

function sanitizeFileName(rawName: string, canonicalMime: CanonicalMime): string {
  const ext = canonicalMime === 'audio/mpeg' ? '.mp3' : canonicalMime === 'audio/wav' ? '.wav' : '.ogg'
  const base = rawName
    .replace(/\.[^/.]+$/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return `${base || 'waiting-music'}${ext}`
}

function resolveSafeDiskPath(storagePath: string): string {
  const normalizedRel = normalize(storagePath).replace(/^([/\\])+/, '')
  const rootDir = resolve(serverConfig.uploadDir)
  const fullPath = resolve(rootDir, normalizedRel)
  if (!fullPath.startsWith(rootDir)) {
    throw new AppError('invalid-argument', 'INVALID_STORAGE_PATH')
  }
  return fullPath
}

interface WaitingMusicRow {
  id: string
  enabled: boolean
  storage_path: string | null
  original_file_name: string | null
  content_type: string | null
  size_bytes: string | number
  duration_seconds: number
  version: number
  updated_by: string | null
  updated_at: Date | string
}

const DEFAULT_META = {
  enabled: false,
  storagePath: null as string | null,
  originalFileName: null as string | null,
  contentType: null as string | null,
  sizeBytes: 0,
  durationSeconds: 0,
  version: 0,
  updatedBy: null as string | null,
  updatedAt: null as string | null,
}

function mapAdminWaitingMusic(row: WaitingMusicRow | undefined, adminUid: string) {
  if (!row) {
    return { ...DEFAULT_META, previewUrl: null }
  }
  const previewUrl = row.storage_path
    ? `/api/waiting-music/stream?token=${encodeURIComponent(
        signAudioStreamToken({ uid: adminUid, role: 'admin', storagePath: row.storage_path }),
      )}`
    : null
  return {
    enabled: Boolean(row.enabled),
    storagePath: row.storage_path,
    originalFileName: row.original_file_name,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes ?? 0),
    durationSeconds: Number(row.duration_seconds ?? 0),
    version: Number(row.version ?? 0),
    updatedBy: row.updated_by,
    updatedAt: toIso(row.updated_at),
    previewUrl,
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: WAITING_MUSIC_LIMITS.MAX_SIZE_BYTES,
    files: 1,
  },
})

const toggleEnabledSchema = z
  .object({
    enabled: z.boolean(),
  })
  .strict()

export const waitingMusicRouter = Router()

waitingMusicRouter.get(
  '/waiting-music/admin',
  requireAuth,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const db = getDb()
    const rowRes = await db.query<WaitingMusicRow>(
      `SELECT * FROM waiting_music_settings WHERE id = 'voice_waiting_music'`,
    )
    res.json(mapAdminWaitingMusic(rowRes.rows[0], req.user!.uid))
  }),
)

waitingMusicRouter.post(
  '/waiting-music/admin/upload',
  requireAuth,
  requireRole('admin'),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const file = req.file
    if (!file || !file.buffer || file.buffer.byteLength === 0) {
      throw new AppError('invalid-argument', 'WAITING_MUSIC_FILE_REQUIRED')
    }
    if (file.buffer.byteLength > WAITING_MUSIC_LIMITS.MAX_SIZE_BYTES) {
      throw new AppError('invalid-argument', 'WAITING_MUSIC_FILE_TOO_LARGE')
    }

    const originalFileName = (
      typeof req.body?.originalFileName === 'string' && req.body.originalFileName.trim()
        ? req.body.originalFileName.trim()
        : file.originalname
    ).slice(0, WAITING_MUSIC_LIMITS.MAX_FILENAME_LENGTH)

    const ext = extname(originalFileName).toLowerCase()
    const mimeFromExt = EXT_TO_CANONICAL[ext]
    const declaredMime = MIME_TO_CANONICAL[(file.mimetype || '').toLowerCase()]
    if (!mimeFromExt || !declaredMime || mimeFromExt !== declaredMime) {
      throw new AppError('invalid-argument', 'INVALID_AUDIO_FILE_FORMAT')
    }

    if (!isValidAudioMagicBytes(file.buffer, declaredMime)) {
      throw new AppError('invalid-argument', 'INVALID_AUDIO_FILE_CONTENT')
    }

    // Ignore any client-supplied req.body.durationSeconds; always verify duration from binary frames/headers.
    const durationSeconds = await extractVerifiedAudioDurationSeconds(
      file.buffer,
      declaredMime,
      WAITING_MUSIC_LIMITS.MAX_DURATION_SECONDS,
    )

    const enabledOverride =
      typeof req.body?.enabled === 'string'
        ? req.body.enabled === 'true'
        : typeof req.body?.enabled === 'boolean'
          ? req.body.enabled
          : undefined

    const versionId = `wm_${randomBytes(8).toString('hex')}`
    const safeName = sanitizeFileName(originalFileName, declaredMime)
    const storagePath = `${WAITING_MUSIC_LIMITS.STORAGE_PREFIX}/${versionId}/${safeName}`
    const diskPath = resolveSafeDiskPath(storagePath)

    // 1. Write new versioned audio file to disk BEFORE touching DB
    await mkdir(dirname(diskPath), { recursive: true })
    await writeFile(diskPath, file.buffer)

    const db = getDb()
    let previousStoragePath: string | null = null
    let committedRow: WaitingMusicRow

    try {
      const txResult = await db.withTransaction(async (tx) => {
        const curRes = await tx.query<WaitingMusicRow>(
          `SELECT * FROM waiting_music_settings WHERE id = 'voice_waiting_music' FOR UPDATE`,
        )
        const current = curRes.rows[0]
        const nextVersion = (current?.version ?? 0) + 1
        const nextEnabled =
          enabledOverride !== undefined
            ? enabledOverride
            : current?.storage_path
              ? Boolean(current.enabled)
              : true

        const upRes = await tx.query<WaitingMusicRow>(
          `INSERT INTO waiting_music_settings (
             id, enabled, storage_path, original_file_name, content_type,
             size_bytes, duration_seconds, version, updated_by, updated_at
           ) VALUES ('voice_waiting_music', $1, $2, $3, $4, $5, $6, $7, $8, NOW())
           ON CONFLICT (id) DO UPDATE SET
             enabled = EXCLUDED.enabled,
             storage_path = EXCLUDED.storage_path,
             original_file_name = EXCLUDED.original_file_name,
             content_type = EXCLUDED.content_type,
             size_bytes = EXCLUDED.size_bytes,
             duration_seconds = EXCLUDED.duration_seconds,
             version = EXCLUDED.version,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()
           RETURNING *`,
          [
            nextEnabled,
            storagePath,
            originalFileName,
            declaredMime,
            file.buffer.byteLength,
            Number(durationSeconds.toFixed(2)),
            nextVersion,
            req.user!.uid,
          ],
        )

        return {
          previous: current?.storage_path ?? null,
          row: upRes.rows[0],
        }
      })
      previousStoragePath = txResult.previous
      committedRow = txResult.row
    } catch (err) {
      // Roll back newly written disk file if DB commit failed
      await unlink(diskPath).catch(() => undefined)
      throw err
    }

    // 2. Delete superseded previous audio file ONLY AFTER transaction committed!
    if (previousStoragePath && previousStoragePath !== storagePath) {
      try {
        await unlink(resolveSafeDiskPath(previousStoragePath))
      } catch {
        // Non-fatal cleanup miss
      }
    }

    res.status(201).json(mapAdminWaitingMusic(committedRow, req.user!.uid))
  }),
)

waitingMusicRouter.patch(
  '/waiting-music/admin/enabled',
  requireAuth,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const parsed = toggleEnabledSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_TOGGLE_PAYLOAD')

    const db = getDb()
    const row = await db.withTransaction(async (tx) => {
      const curRes = await tx.query<WaitingMusicRow>(
        `SELECT * FROM waiting_music_settings WHERE id = 'voice_waiting_music' FOR UPDATE`,
      )
      const current = curRes.rows[0]
      if (parsed.data.enabled && !current?.storage_path) {
        throw new AppError('failed-precondition', 'WAITING_MUSIC_AUDIO_NOT_CONFIGURED')
      }
      if (!current) {
        const ins = await tx.query<WaitingMusicRow>(
          `INSERT INTO waiting_music_settings (id, enabled, version, updated_by, updated_at)
           VALUES ('voice_waiting_music', FALSE, 0, $1, NOW()) RETURNING *`,
          [req.user!.uid],
        )
        return ins.rows[0]
      }
      const up = await tx.query<WaitingMusicRow>(
        `UPDATE waiting_music_settings
         SET enabled = $1, updated_by = $2, updated_at = NOW()
         WHERE id = 'voice_waiting_music'
         RETURNING *`,
        [parsed.data.enabled, req.user!.uid],
      )
      return up.rows[0]
    })

    res.json(mapAdminWaitingMusic(row, req.user!.uid))
  }),
)

waitingMusicRouter.delete(
  '/waiting-music/admin',
  requireAuth,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const db = getDb()
    const { previousPath, row } = await db.withTransaction(async (tx) => {
      const curRes = await tx.query<WaitingMusicRow>(
        `SELECT * FROM waiting_music_settings WHERE id = 'voice_waiting_music' FOR UPDATE`,
      )
      const current = curRes.rows[0]
      const nextVersion = (current?.version ?? 0) + (current?.storage_path ? 1 : 0)
      const upRes = await tx.query<WaitingMusicRow>(
        `INSERT INTO waiting_music_settings (
           id, enabled, storage_path, original_file_name, content_type,
           size_bytes, duration_seconds, version, updated_by, updated_at
         ) VALUES ('voice_waiting_music', FALSE, NULL, NULL, NULL, 0, 0, $1, $2, NOW())
         ON CONFLICT (id) DO UPDATE SET
           enabled = FALSE,
           storage_path = NULL,
           original_file_name = NULL,
           content_type = NULL,
           size_bytes = 0,
           duration_seconds = 0,
           version = EXCLUDED.version,
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()
         RETURNING *`,
        [nextVersion, req.user!.uid],
      )
      return {
        previousPath: current?.storage_path ?? null,
        row: upRes.rows[0],
      }
    })

    if (previousPath) {
      await unlink(resolveSafeDiskPath(previousPath)).catch(() => undefined)
    }

    res.json({ deleted: Boolean(previousPath), ...mapAdminWaitingMusic(row, req.user!.uid) })
  }),
)

waitingMusicRouter.get(
  '/waiting-music/active',
  requireAuth,
  requireRole('customer'),
  asyncHandler(async (req, res) => {
    const callIdParsed = objectIdSchema.safeParse(req.query.callId)
    if (!callIdParsed.success) {
      throw new AppError('invalid-argument', 'INVALID_CALL_ID')
    }
    const callId = callIdParsed.data
    const profile = req.user!
    const db = getDb()

    const callRes = await db.query<{
      customer_uid: string
      direction: string
      status: string
    }>('SELECT customer_uid, direction, status FROM voice_calls WHERE call_id = $1', [callId])
    const call = callRes.rows[0]
    if (!call) {
      throw new AppError('not-found', 'CALL_NOT_FOUND')
    }
    if (call.customer_uid !== profile.uid) {
      throw new AppError('permission-denied', 'CALL_ACCESS_DENIED')
    }

    const waitingStatuses = new Set(['requested', 'ringing', 'accepted', 'connecting'])
    if (call.direction !== 'customer_to_agent' || !waitingStatuses.has(call.status)) {
      res.json({
        enabled: false,
        storagePath: null,
        contentType: null,
        version: 0,
        durationSeconds: 0,
        streamUrl: null,
      })
      return
    }

    const wmRes = await db.query<WaitingMusicRow>(
      `SELECT * FROM waiting_music_settings WHERE id = 'voice_waiting_music'`,
    )
    const wm = wmRes.rows[0]
    if (!wm || !wm.enabled || !wm.storage_path) {
      res.json({
        enabled: false,
        storagePath: null,
        contentType: null,
        version: Number(wm?.version ?? 0),
        durationSeconds: 0,
        streamUrl: null,
      })
      return
    }

    const streamToken = signAudioStreamToken({
      uid: profile.uid,
      role: 'customer',
      storagePath: wm.storage_path,
      callId,
    })

    // Strictly sanitized response: ZERO updatedBy Admin UID leakage!
    res.json({
      enabled: true,
      storagePath: wm.storage_path,
      contentType: wm.content_type,
      version: Number(wm.version),
      durationSeconds: Number(wm.duration_seconds),
      streamUrl: `/api/waiting-music/stream?token=${encodeURIComponent(streamToken)}`,
    })
  }),
)

waitingMusicRouter.get(
  '/waiting-music/stream',
  asyncHandler(async (req, res) => {
    const rawToken = typeof req.query.token === 'string' ? req.query.token.trim() : ''
    if (!rawToken) {
      throw new AppError('unauthenticated', 'AUDIO_STREAM_TOKEN_REQUIRED')
    }

    const payload = verifyAudioStreamToken(rawToken)
    const db = getDb()

    // Verify user is still active and authorized in live PostgreSQL state
    const wmRes = await db.query<WaitingMusicRow>(
      `SELECT * FROM waiting_music_settings WHERE id = 'voice_waiting_music'`,
    )
    const wm = wmRes.rows[0]
    if (!wm || wm.storage_path !== payload.storagePath) {
      throw new AppError('not-found', 'WAITING_MUSIC_NOT_AVAILABLE')
    }

    if (payload.role === 'admin') {
      const userRes = await db.query<{ role: string; is_active: boolean }>(
        'SELECT role, is_active FROM users WHERE uid = $1',
        [payload.sub],
      )
      if (!userRes.rows[0] || userRes.rows[0].role !== 'admin' || !userRes.rows[0].is_active) {
        throw new AppError('permission-denied', 'ADMIN_REQUIRED')
      }
    } else if (payload.role === 'customer') {
      if (!wm.enabled || !payload.callId) {
        throw new AppError('permission-denied', 'WAITING_MUSIC_DISABLED')
      }
      const lockRes = await db.query<{ active_call_id: string | null }>(
        'SELECT active_call_id FROM customer_call_status WHERE customer_uid = $1',
        [payload.sub],
      )
      if (lockRes.rows[0]?.active_call_id !== payload.callId) {
        throw new AppError('permission-denied', 'CUSTOMER_NO_ACTIVE_WAITING_CALL')
      }
    } else {
      throw new AppError('permission-denied', 'ROLE_NOT_AUTHORIZED')
    }

    const diskPath = resolveSafeDiskPath(payload.storagePath)
    let fileStat
    try {
      fileStat = await stat(diskPath)
    } catch {
      throw new AppError('not-found', 'WAITING_MUSIC_FILE_MISSING')
    }

    const totalSize = fileStat.size
    const contentType = wm.content_type || 'audio/mpeg'
    const rangeHeader = req.headers.range

    res.setHeader('Content-Type', contentType)
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Cache-Control', 'private, no-store')

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader)
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end()
        return
      }
      const start = match[1] ? Number.parseInt(match[1], 10) : 0
      const end = match[2] ? Math.min(Number.parseInt(match[2], 10), totalSize - 1) : totalSize - 1
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
        res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end()
        return
      }
      res.status(206)
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`)
      res.setHeader('Content-Length', String(end - start + 1))
      createReadStream(diskPath, { start, end }).pipe(res)
      return
    }

    res.status(200)
    res.setHeader('Content-Length', String(totalSize))
    createReadStream(diskPath).pipe(res)
  }),
)
