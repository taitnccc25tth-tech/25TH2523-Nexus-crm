import { getDb } from '../db/pool.js'
import { AppError } from '../errors.js'

export async function enforceRateLimit(
  uid: string,
  action: string,
  maxPerMinute: number,
): Promise<void> {
  const windowKey = Math.floor(Date.now() / 60_000)
  const key = `${action}_${uid}_${windowKey}`
  const expireAt = new Date((windowKey + 1) * 60_000 + 24 * 60 * 60 * 1000)
  const db = getDb()

  const result = await db.query<{ count: number }>(
    `INSERT INTO rate_limits (key, uid, action, window_key, count, expire_at, updated_at)
     VALUES ($1, $2, $3, $4, 1, $5, NOW())
     ON CONFLICT (key)
     DO UPDATE SET count = rate_limits.count + 1, updated_at = NOW()
     RETURNING count`,
    [key, uid, action, windowKey, expireAt],
  )

  const count = result.rows[0]?.count ?? 1
  if (count > maxPerMinute) {
    throw new AppError('resource-exhausted', 'RATE_LIMIT_EXCEEDED')
  }
}
