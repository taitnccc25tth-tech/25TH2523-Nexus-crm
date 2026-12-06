import { randomBytes } from 'node:crypto'
import { z } from 'zod'

export function newId(prefix?: string): string {
  const hex = randomBytes(10).toString('hex')
  return prefix ? `${prefix}_${hex}` : hex
}

export const objectIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, 'INVALID_OBJECT_ID')

export function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

export function toMs(value: Date | string | null | undefined): number | null {
  if (!value) return null
  const d = value instanceof Date ? value : new Date(value)
  const ms = d.getTime()
  return Number.isFinite(ms) ? ms : null
}
