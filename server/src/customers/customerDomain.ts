/**
 * Pure customer-domain helpers shared by validation, the callables and the unit
 * tests. Keeping normalisation here (instead of inline in the callable) makes the
 * duplicate-detection rules testable without booting the Firestore emulator.
 */
export const CUSTOMER_SEGMENTS = ['trial', 'standard', 'vip', 'enterprise'] as const
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number]

export const CUSTOMER_STATUSES = ['lead', 'active', 'suspended', 'churned'] as const
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number]

export const CUSTOMER_TRANSITION_REASONS = [
  'voluntary',
  'involuntary',
  'payment_failure',
  'contract_expired',
] as const
export type CustomerTransitionReason = (typeof CUSTOMER_TRANSITION_REASONS)[number]

export const CUSTOMER_EVENT_TYPES = [
  'customer_created',
  'customer_updated',
  'customer_activated',
  'customer_suspended',
  'customer_resumed',
  'customer_churned',
  'customer_reactivated',
  'trial_extended',
] as const
export type CustomerEventType = (typeof CUSTOMER_EVENT_TYPES)[number]

/**
 * Permissive international phone shape: an optional leading "+", then 7-20
 * digits interspersed with the usual human separators (space, dot, dash,
 * parentheses). "" is allowed because the field is optional.
 */
const PHONE_PATTERN = /^\+?[0-9][0-9\s().-]{6,19}$/

export interface CustomerInput {
  fullName: string
  email: string
  phone: string
  company: string
  tags: string[]
  segment: CustomerSegment
  assignedAgentId: string | null
  customerStatus?: CustomerStatus
  activatedAt?: Date | null
  churnedAt?: Date | null
  subscriptionEndAt?: Date | null
}

export interface LifecycleInterval {
  startAt: Date
  endAt: Date | null
}

export interface CustomerLifecycle {
  customerId: string
  intervals: LifecycleInterval[]
}

export interface CustomerEventRecord {
  id?: string
  type: CustomerEventType
  actorUid?: string
  summary?: string
  effectiveAt?: Date | null
  transitionReason?: CustomerTransitionReason
  trialExtensionDays?: number
  changes?: Array<{ field: string; from: unknown; to: unknown }>
  createdAt?: Date | null
}

export interface RawCustomerData {
  segment?: string | null
  customerStatus?: string | null
  createdAt?: unknown
  activatedAt?: unknown
  churnedAt?: unknown
  subscriptionEndAt?: unknown
}

export interface InferredCustomerStatus {
  customerStatus: CustomerStatus
  activatedAt: Date | null
  churnedAt: Date | null
  subscriptionEndAt: Date | null
  isBackfilled: boolean
  isMalformed: boolean
}

export interface ExtractedLifecycle {
  intervals: LifecycleInterval[]
  hasIntegrityError: boolean
  errorReason?: string
}

export function toDateOrNull(val: unknown): Date | null {
  if (!val) return null
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => unknown }).toDate === 'function'
  ) {
    const d = (val as { toDate: () => unknown }).toDate()
    return d instanceof Date && !isNaN(d.getTime()) ? d : null
  }
  if (typeof val === 'string' || typeof val === 'number') {
    const d = new Date(val)
    return isNaN(d.getTime()) ? null : d
  }
  return null
}

/**
 * Transforms append-only customer lifecycle events into continuous or closed
 * LifecycleIntervals.
 * - An interval begins at customer_activated or customer_reactivated.
 * - An interval is closed at customer_churned (endAt = effectiveAt || createdAt).
 * - customer_suspended and customer_resumed do NOT close the interval
 *   (the customer relationship is ongoing, satisfying suspended in C_start).
 * - Detects anomalies (P3): double activation without churn (TC-17) or orphan churn
 *   without prior activation (TC-18), marking hasIntegrityError = true.
 */
export function buildLifecycleIntervals(events: CustomerEventRecord[]): ExtractedLifecycle {
  const sorted = [...events]
    .map((e) => ({
      ...e,
      time: toDateOrNull(e.effectiveAt) ?? toDateOrNull(e.createdAt) ?? new Date(0),
    }))
    .sort((a, b) => a.time.getTime() - b.time.getTime())

  const intervals: LifecycleInterval[] = []
  let currentOpen: LifecycleInterval | null = null
  let hasIntegrityError = false
  let errorReason: string | undefined

  for (const event of sorted) {
    if (event.type === 'customer_activated' || event.type === 'customer_reactivated') {
      if (currentOpen && !currentOpen.endAt) {
        // Double open without closing previous interval! (TC-17)
        hasIntegrityError = true
        errorReason = 'DOUBLE_ACTIVATION_WITHOUT_CHURN'
        break
      }
      currentOpen = {
        startAt: event.time,
        endAt: null,
      }
      intervals.push(currentOpen)
    } else if (event.type === 'customer_churned') {
      if (!currentOpen || currentOpen.endAt !== null) {
        // Orphan churn without an open active interval! (TC-18)
        hasIntegrityError = true
        errorReason = 'ORPHAN_CHURN_WITHOUT_ACTIVE_INTERVAL'
        break
      }
      currentOpen.endAt = event.time
      currentOpen = null
    }
  }

  return {
    intervals: hasIntegrityError ? [] : intervals,
    hasIntegrityError,
    errorReason,
  }
}

/**
 * Derived check: Trial is expired if segment === 'trial', customerStatus === 'lead',
 * and the elapsed time exceeds (trialDays + totalExtensionDays) (P2). Default 14 days.
 */
export function isExpiredTrial(
  customer: { segment?: string; customerStatus?: string; createdAt?: Date | null },
  trialDays = 14,
  extensionDaysOrNow: number | Date = 0,
  maybeNow: Date = new Date(),
): boolean {
  if (customer.segment !== 'trial' || customer.customerStatus !== 'lead' || !customer.createdAt) {
    return false
  }
  const totalExtensionDays = typeof extensionDaysOrNow === 'number' ? extensionDaysOrNow : 0
  const now = extensionDaysOrNow instanceof Date ? extensionDaysOrNow : maybeNow
  const effectiveTrialDays = trialDays + totalExtensionDays
  const expiryDate = new Date(customer.createdAt.getTime() + effectiveTrialDays * 24 * 60 * 60 * 1000)
  return now.getTime() > expiryDate.getTime()
}

/**
 * Safe Default / Lazy Backfill helper for historical or unpopulated customer records.
 * Rules:
 * - If segment === 'trial' -> defaults to 'lead', activatedAt = null, churnedAt = null.
 * - If segment is in paid tiers ('standard' | 'vip' | 'enterprise') and no customerStatus ->
 *   defaults to 'active', activatedAt = createdAt.
 * - Detects malformed records (e.g. churned without churnedAt) to flag Data Completeness Warnings.
 */
export function inferCustomerStatus(data: RawCustomerData): InferredCustomerStatus {
  const rawStatus =
    typeof data.customerStatus === 'string' ? data.customerStatus.trim().toLowerCase() : ''
  const rawSegment =
    typeof data.segment === 'string' ? data.segment.trim().toLowerCase() : 'standard'
  const createdAt = toDateOrNull(data.createdAt)
  const activatedAt = toDateOrNull(data.activatedAt)
  const churnedAt = toDateOrNull(data.churnedAt)
  const subscriptionEndAt = toDateOrNull(data.subscriptionEndAt)

  // Explicit status provided
  if (CUSTOMER_STATUSES.includes(rawStatus as CustomerStatus)) {
    const status = rawStatus as CustomerStatus
    let isMalformed = false
    if (status === 'churned' && !churnedAt) {
      isMalformed = true
    }
    return {
      customerStatus: status,
      activatedAt,
      churnedAt,
      subscriptionEndAt,
      isBackfilled: false,
      isMalformed,
    }
  }

  // Legacy fallback: trial -> lead (not churned)
  if (rawSegment === 'trial') {
    return {
      customerStatus: 'lead',
      activatedAt: null,
      churnedAt: null,
      subscriptionEndAt,
      isBackfilled: true,
      isMalformed: false,
    }
  }

  // Legacy fallback: paid tiers
  return {
    customerStatus: 'active',
    activatedAt: activatedAt ?? createdAt ?? new Date(),
    churnedAt: null,
    subscriptionEndAt,
    isBackfilled: true,
    isMalformed: false,
  }
}

/** Trims and lower-cases an email so equality and uniqueness checks are stable. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

/**
 * Reduces a phone number to a comparable key. "090 123-4567", "090.123.4567"
 * and "0901234567" all collapse to "0901234567", so duplicate detection is not
 * defeated by formatting. A leading "+" is preserved to keep the country code
 * distinguishable; an empty input stays empty.
 */
export function normalizePhone(phone: string): string {
  const trimmed = phone.trim()
  if (!trimmed) return ''
  const digits = trimmed.replace(/\D/g, '')
  if (!digits) return ''
  return trimmed.startsWith('+') ? `+${digits}` : digits
}

/** Returns true for an empty phone (optional field) or a plausible phone shape. */
export function isValidPhone(phone: string): boolean {
  const trimmed = phone.trim()
  if (!trimmed) return true
  return PHONE_PATTERN.test(trimmed)
}

/** Trims tags, drops blanks and de-duplicates while preserving first-seen order. */
export function normalizeTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))]
}

/** Applies every normalisation rule to a raw customer payload. */
export function normalizeCustomerInput(input: CustomerInput): CustomerInput {
  return {
    ...input,
    fullName: input.fullName.trim(),
    email: normalizeEmail(input.email),
    phone: input.phone.trim(),
    company: input.company.trim(),
    tags: normalizeTags(input.tags),
    assignedAgentId: input.assignedAgentId ?? null,
  }
}
