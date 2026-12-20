import {
  type CustomerSegment,
  type CustomerStatus,
  type LifecycleInterval,
} from './customerDomain.js'

export interface CustomerChurnRecord {
  id: string
  segment?: CustomerSegment | string
  customerStatus?: CustomerStatus | string
  createdAt?: Date | null
  activatedAt?: Date | null
  churnedAt?: Date | null
  subscriptionEndAt?: Date | null
}

export interface CustomerLifecycleRecord {
  customerId: string
  segment?: CustomerSegment | string
  customerStatus?: CustomerStatus | string
  intervals: LifecycleInterval[]
  isMalformed?: boolean
}

export type ChurnInputCustomer = CustomerLifecycleRecord | CustomerChurnRecord

export interface MonthlyChurnMetric {
  periodKey: string
  startActiveCount: number
  newCustomersCount: number
  churnedCount: number
  reactivatedCount: number
  endActiveCount: number
  churnRatePercent: number
  hasSufficientData: boolean
  unconvertedTrialDropoffCount: number
  malformedRecordCount: number
}

export interface QuarterlyCohortChurnMetric {
  quarterKey: string
  startActiveCount: number
  cohortChurnedCount: number
  cohortChurnRatePercent: number
  newCustomersInQuarterCount: number
  hasSufficientData: boolean
}

export interface CompoundedChurnMetric {
  compoundedRatePercent: number
  hasSufficientData: boolean
}

/**
 * Normalizes input customer records (document snapshot or event intervals)
 * into a uniform CustomerLifecycleRecord for the Pure Calculation Engine.
 */
export function normalizeToLifecycleRecord(input: ChurnInputCustomer): CustomerLifecycleRecord {
  if ('intervals' in input && Array.isArray(input.intervals)) {
    return {
      customerId: input.customerId,
      segment: input.segment,
      customerStatus: input.customerStatus,
      intervals: input.intervals,
      isMalformed: Boolean(input.isMalformed),
    }
  }

  const record = input as CustomerChurnRecord
  const customerId = record.id || 'unknown'
  const segment = record.segment
  const customerStatus = record.customerStatus

  // 1. Trial / Lead records have NO paid active intervals
  if (segment === 'trial' || customerStatus === 'lead') {
    return {
      customerId,
      segment,
      customerStatus,
      intervals: [],
      isMalformed: false,
    }
  }

  // 2. Data integrity: Churned status MUST have churnedAt
  if (customerStatus === 'churned' && !record.churnedAt) {
    return {
      customerId,
      segment,
      customerStatus,
      intervals: [],
      isMalformed: true,
    }
  }

  // 3. Paid record missing activatedAt
  if (!record.activatedAt) {
    return {
      customerId,
      segment,
      customerStatus,
      intervals: [],
      isMalformed: true,
    }
  }

  // 4. Inverted lifecycle timestamps (churnedAt < activatedAt)
  if (record.churnedAt && record.churnedAt.getTime() < record.activatedAt.getTime()) {
    return {
      customerId,
      segment,
      customerStatus,
      intervals: [],
      isMalformed: true,
    }
  }

  // Single interval from document timestamps
  return {
    customerId,
    segment,
    customerStatus,
    intervals: [
      {
        startAt: record.activatedAt,
        endAt: record.churnedAt ?? null,
      },
    ],
    isMalformed: false,
  }
}

/**
 * Checks if a customer lifecycle was active at timestamp T (P10):
 * activeAt(c, T) <=> exists I_k in c.intervals: startAt <= T && (endAt === null || T < endAt)
 * Note: Suspended customers are included because their interval is still open.
 */
export function isCustomerActiveAt(
  lifecycle: CustomerLifecycleRecord,
  timestamp: Date,
): boolean {
  if (lifecycle.isMalformed) return false
  const t = timestamp.getTime()
  return lifecycle.intervals.some((interval) => {
    const startMs = interval.startAt.getTime()
    if (startMs > t) return false
    if (interval.endAt === null) return true
    const endMs = interval.endAt.getTime()
    return t < endMs
  })
}

/**
 * Pure calculation engine for Monthly Customer Churn Rate (v2.1):
 * - Timezone: Asia/Ho_Chi_Minh (UTC+7) boundary convention.
 * - Churn window: (P_start, P_end] (left half-open).
 * - C_start = active U suspended at P_start.
 * - C_churned: only customers in C_start who churn in (P_start, P_end].
 * - Division-by-Zero Safety: If C_start === 0, returns 0.0% and hasSufficientData: false.
 * - Reactivation: tracked separately, never subtracts from churned count.
 */
export function calculateMonthlyChurnRate(
  customers: readonly ChurnInputCustomer[],
  periodStart: Date,
  periodEnd: Date,
  periodKey = `${periodStart.getUTCFullYear()}-${String(periodStart.getUTCMonth() + 1).padStart(2, '0')}`,
): MonthlyChurnMetric {
  const pStartMs = periodStart.getTime()
  const pEndMs = periodEnd.getTime()
  if (pEndMs < pStartMs) {
    return {
      periodKey,
      startActiveCount: 0,
      newCustomersCount: 0,
      churnedCount: 0,
      reactivatedCount: 0,
      endActiveCount: 0,
      churnRatePercent: 0,
      hasSufficientData: false,
      unconvertedTrialDropoffCount: 0,
      malformedRecordCount: 0,
    }
  }

  let startActiveCount = 0
  let newCustomersCount = 0
  let churnedCount = 0
  let reactivatedCount = 0
  let endActiveCount = 0
  let unconvertedTrialDropoffCount = 0
  let malformedRecordCount = 0

  for (const raw of customers) {
    const c = normalizeToLifecycleRecord(raw)

    if (c.isMalformed) {
      malformedRecordCount++
      continue
    }

    if (c.segment === 'trial' || c.customerStatus === 'lead') {
      unconvertedTrialDropoffCount++
      continue
    }

    if (isCustomerActiveAt(c, periodEnd)) {
      endActiveCount++
    }

    // Check membership in C_start
    const wasActiveAtStart = isCustomerActiveAt(c, periodStart)
    if (wasActiveAtStart) {
      startActiveCount++

      // Did this customer churn during the window (P_start, P_end]?
      const churnedInPeriod = c.intervals.some((interval) => {
        if (!interval.endAt) return false
        const endMs = interval.endAt.getTime()
        return endMs > pStartMs && endMs <= pEndMs
      })

      if (churnedInPeriod) {
        churnedCount++
      }
    } else {
      // Not active at start. Check if newly activated or reactivated in (P_start, P_end]
      c.intervals.forEach((interval, idx) => {
        const startMs = interval.startAt.getTime()
        if (startMs > pStartMs && startMs <= pEndMs) {
          if (idx === 0) {
            newCustomersCount++
          } else {
            reactivatedCount++
          }
        }
      })
    }

    // Check if customer had a churn followed by reactivation within the same period (TC-08)
    if (wasActiveAtStart && c.intervals.length > 1) {
      c.intervals.slice(1).forEach((interval) => {
        const startMs = interval.startAt.getTime()
        if (startMs > pStartMs && startMs <= pEndMs) {
          reactivatedCount++
        }
      })
    }
  }

  const hasSufficientData = startActiveCount > 0
  const churnRatePercent =
    startActiveCount === 0 ? 0 : Math.round((churnedCount / startActiveCount) * 10000) / 100

  return {
    periodKey,
    startActiveCount,
    newCustomersCount,
    churnedCount,
    reactivatedCount,
    endActiveCount,
    churnRatePercent,
    hasSufficientData,
    unconvertedTrialDropoffCount,
    malformedRecordCount,
  }
}

/**
 * Method 1 — Strict Cohort Churn (Quarterly/Annual):
 * Measures attrition exclusively against the cohort active at quarterStart (C_start).
 * Numerator: Only customers in C_start who churned during (Q_start, Q_end].
 * Strictly capped <= 100%.
 */
export function calculateQuarterlyCohortChurn(
  customers: readonly ChurnInputCustomer[],
  quarterStart: Date,
  quarterEnd: Date,
  quarterKey = `${quarterStart.getUTCFullYear()}-Q${Math.floor(quarterStart.getUTCMonth() / 3) + 1}`,
): QuarterlyCohortChurnMetric {
  const qStartMs = quarterStart.getTime()
  const qEndMs = quarterEnd.getTime()
  if (qEndMs < qStartMs) {
    return {
      quarterKey,
      startActiveCount: 0,
      cohortChurnedCount: 0,
      cohortChurnRatePercent: 0,
      newCustomersInQuarterCount: 0,
      hasSufficientData: false,
    }
  }

  let startActiveCount = 0
  let cohortChurnedCount = 0
  let newCustomersInQuarterCount = 0

  for (const raw of customers) {
    const c = normalizeToLifecycleRecord(raw)
    if (c.isMalformed || c.segment === 'trial' || c.customerStatus === 'lead') {
      continue
    }

    const wasActiveAtStart = isCustomerActiveAt(c, quarterStart)
    if (wasActiveAtStart) {
      startActiveCount++

      // Only count churn if customer belonged to C_start
      const churnedInQuarter = c.intervals.some((interval) => {
        if (!interval.endAt) return false
        const endMs = interval.endAt.getTime()
        return endMs > qStartMs && endMs <= qEndMs
      })

      if (churnedInQuarter) {
        cohortChurnedCount++
      }
    } else {
      const firstStart = c.intervals[0]?.startAt?.getTime()
      if (firstStart && firstStart > qStartMs && firstStart <= qEndMs) {
        newCustomersInQuarterCount++
      }
    }
  }

  const hasSufficientData = startActiveCount > 0
  const cohortChurnRatePercent =
    startActiveCount === 0 ? 0 : Math.round((cohortChurnedCount / startActiveCount) * 10000) / 100

  return {
    quarterKey,
    startActiveCount,
    cohortChurnedCount,
    cohortChurnRatePercent,
    newCustomersInQuarterCount,
    hasSufficientData,
  }
}

/**
 * Method 2 — Compounded Churn Rate (v2.1):
 * Calculates multi-period compounding from exact counts or fractional rates (TC-16, N4).
 * Compounded Churn = 1 - product(1 - r_i)
 * Inherits hasSufficientData: false if any constituent period lacks data (P4).
 */
export function calculateCompoundedChurnMetric(
  periods: ReadonlyArray<number | { churnedCount: number; startActiveCount: number; hasSufficientData?: boolean }>,
): CompoundedChurnMetric {
  if (periods.length === 0) {
    return { compoundedRatePercent: 0, hasSufficientData: false }
  }

  let retentionProduct = 1.0
  let hasSufficientData = true

  for (const period of periods) {
    if (typeof period === 'number') {
      retentionProduct *= 1.0 - period / 100.0
    } else {
      if (period.hasSufficientData === false || period.startActiveCount === 0) {
        hasSufficientData = false
      }
      if (period.startActiveCount > 0) {
        const rate = period.churnedCount / period.startActiveCount
        retentionProduct *= 1.0 - rate
      }
    }
  }

  const compoundedChurn = 1.0 - retentionProduct
  return {
    compoundedRatePercent: Math.round(compoundedChurn * 10000) / 100,
    hasSufficientData,
  }
}

export function calculateCompoundedChurnRate(
  periods: ReadonlyArray<number | { churnedCount: number; startActiveCount: number; hasSufficientData?: boolean }>,
): number {
  return calculateCompoundedChurnMetric(periods).compoundedRatePercent
}
