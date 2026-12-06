export type TimestampInput =
  | Date
  | string
  | number
  | { toDate?: () => Date; toMillis?: () => number }
  | null
  | undefined

export function parseApiDate(value: TimestampInput): Date | null {
  if (value == null) return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  if (typeof value === 'number') {
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? null : d
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    const d = new Date(trimmed)
    return Number.isNaN(d.getTime()) ? null : d
  }
  if (typeof value === 'object') {
    if (typeof value.toDate === 'function') {
      const d = value.toDate()
      return Number.isNaN(d.getTime()) ? null : d
    }
    if (typeof value.toMillis === 'function') {
      const d = new Date(value.toMillis())
      return Number.isNaN(d.getTime()) ? null : d
    }
  }
  return null
}

export function toTimestampMs(value: TimestampInput): number | null {
  const date = parseApiDate(value)
  return date ? date.getTime() : null
}
