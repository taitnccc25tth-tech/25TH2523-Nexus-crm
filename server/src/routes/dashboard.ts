import { Router } from 'express'
import { isManagerOrAdmin, requireAuth, requireRole } from '../auth/middleware.js'
import {
  calculateCompoundedChurnMetric,
  calculateMonthlyChurnRate,
  calculateQuarterlyCohortChurn,
  normalizeToLifecycleRecord,
  type ChurnInputCustomer,
} from '../customers/churnCalculation.js'
import {
  buildLifecycleIntervals,
  isExpiredTrial,
  toDateOrNull,
  type CustomerEventRecord,
  type CustomerEventType,
} from '../customers/customerDomain.js'
import { getDb } from '../db/pool.js'
import { asyncHandler } from '../errors.js'

const HCM_OFFSET_MS = 7 * 60 * 60 * 1000

function getHcmMonthWindow(refNow: Date, monthsBack: number): {
  periodKey: string
  start: Date
  end: Date
  isCurrentPeriod: boolean
} {
  const hcm = new Date(refNow.getTime() + HCM_OFFSET_MS)
  const target = new Date(Date.UTC(hcm.getUTCFullYear(), hcm.getUTCMonth() - monthsBack, 1, 0, 0, 0))
  const year = target.getUTCFullYear()
  const monthIdx = target.getUTCMonth()
  const periodKey = `${year}-${String(monthIdx + 1).padStart(2, '0')}`
  const start = new Date(Date.UTC(year, monthIdx, 1, 0, 0, 0, 0) - HCM_OFFSET_MS)
  const end = new Date(Date.UTC(year, monthIdx + 1, 1, 0, 0, 0, 0) - 1 - HCM_OFFSET_MS)
  return {
    periodKey,
    start,
    end,
    isCurrentPeriod: monthsBack === 0,
  }
}

export const dashboardRouter = Router()

dashboardRouter.get(
  '/dashboard/summary',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const profile = req.user!
    const db = getDb()

    if (isManagerOrAdmin(profile)) {
      const [custRes, tktRes, convRes] = await Promise.all([
        db.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM customers'),
        db.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM tickets WHERE status IN ('new', 'in_progress', 'waiting_customer')`,
        ),
        db.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM conversations'),
      ])
      res.json({
        customers: Number(custRes.rows[0]?.cnt ?? 0),
        openTickets: Number(tktRes.rows[0]?.cnt ?? 0),
        conversations: Number(convRes.rows[0]?.cnt ?? 0),
      })
      return
    }

    const [custRes, tktRes, convRes] = await Promise.all([
      db.query<{ cnt: string }>(
        'SELECT COUNT(*)::text AS cnt FROM customers WHERE assigned_agent_id = $1',
        [profile.uid],
      ),
      db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM tickets
         WHERE (assigned_agent_id = $1 OR assigned_agent_id IS NULL)
           AND status IN ('new', 'in_progress', 'waiting_customer')`,
        [profile.uid],
      ),
      db.query<{ cnt: string }>(
        'SELECT COUNT(*)::text AS cnt FROM conversations WHERE assigned_agent_id = $1',
        [profile.uid],
      ),
    ])

    res.json({
      customers: Number(custRes.rows[0]?.cnt ?? 0),
      openTickets: Number(tktRes.rows[0]?.cnt ?? 0),
      conversations: Number(convRes.rows[0]?.cnt ?? 0),
    })
  }),
)

dashboardRouter.get(
  '/reports/summary',
  requireAuth,
  requireRole('admin', 'manager'),
  asyncHandler(async (_req, res) => {
    const db = getDb()
    const [ticketsRes, customersRes] = await Promise.all([
      db.query<{ status: string; priority: string }>('SELECT status, priority FROM tickets'),
      db.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM customers'),
    ])

    const byStatus: Record<string, number> = {}
    const byPriority: Record<string, number> = {}
    for (const row of ticketsRes.rows) {
      byStatus[row.status] = (byStatus[row.status] ?? 0) + 1
      byPriority[row.priority] = (byPriority[row.priority] ?? 0) + 1
    }

    res.json({
      totalTickets: ticketsRes.rows.length,
      totalCustomers: Number(customersRes.rows[0]?.cnt ?? 0),
      byStatus,
      byPriority,
    })
  }),
)

dashboardRouter.get(
  '/reports/churn',
  requireAuth,
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const rawMonths = Number(req.query.months ?? 6)
    const monthsCount = Math.min(Math.max(Number.isFinite(rawMonths) ? Math.trunc(rawMonths) : 6, 3), 12)

    const db = getDb()
    const [custRes, eventsRes] = await Promise.all([
      db.query<{
        id: string
        segment: string
        customer_status: string
        activated_at: Date | string | null
        churned_at: Date | string | null
        subscription_end_at: Date | string | null
        created_at: Date | string
      }>(
        `SELECT id, segment, customer_status, activated_at, churned_at, subscription_end_at, created_at
         FROM customers`,
      ),
      db.query<{
        customer_id: string
        type: string
        effective_at: Date | string | null
        trial_extension_days: number | null
        created_at: Date | string
      }>(
        `SELECT customer_id, type, effective_at, trial_extension_days, created_at
         FROM customer_events
         WHERE type IN (
           'customer_activated',
           'customer_suspended',
           'customer_resumed',
           'customer_churned',
           'customer_reactivated',
           'trial_extended'
         )
         ORDER BY created_at ASC`,
      ),
    ])

    const eventsByCustomer = new Map<
      string,
      Array<{
        type: CustomerEventType
        effectiveAt: Date | null
        createdAt: Date | null
        trialExtensionDays: number
      }>
    >()
    for (const ev of eventsRes.rows) {
      const list = eventsByCustomer.get(ev.customer_id) ?? []
      list.push({
        type: ev.type as CustomerEventType,
        effectiveAt: toDateOrNull(ev.effective_at),
        createdAt: toDateOrNull(ev.created_at),
        trialExtensionDays: Number(ev.trial_extension_days ?? 0),
      })
      eventsByCustomer.set(ev.customer_id, list)
    }

    const now = new Date()
    const churnInputs: ChurnInputCustomer[] = []
    let totalPaidActive = 0
    let totalPaidSuspended = 0
    let totalPaidChurned = 0
    let totalTrialLeads = 0
    let expiredTrialDropoffCount = 0

    for (const row of custRes.rows) {
      const custEvents = eventsByCustomer.get(row.id) ?? []
      const totalExtensionDays = custEvents.reduce((sum, ev) => sum + ev.trialExtensionDays, 0)
      const createdAt = toDateOrNull(row.created_at)
      const activatedAt = toDateOrNull(row.activated_at)
      const churnedAt = toDateOrNull(row.churned_at)
      const subscriptionEndAt = toDateOrNull(row.subscription_end_at)

      if (row.segment === 'trial' || row.customer_status === 'lead') {
        totalTrialLeads++
        if (
          isExpiredTrial(
            { segment: row.segment, customerStatus: row.customer_status, createdAt },
            14,
            totalExtensionDays,
            now,
          )
        ) {
          expiredTrialDropoffCount++
        }
      } else if (row.customer_status === 'active') {
        totalPaidActive++
      } else if (row.customer_status === 'suspended') {
        totalPaidSuspended++
      } else if (row.customer_status === 'churned') {
        totalPaidChurned++
      }

      const lifecycleEvents: CustomerEventRecord[] = custEvents.filter((ev) =>
        [
          'customer_activated',
          'customer_suspended',
          'customer_resumed',
          'customer_churned',
          'customer_reactivated',
        ].includes(ev.type),
      )

      const hasActivationEvent = lifecycleEvents.some(
        (e) => e.type === 'customer_activated' || e.type === 'customer_reactivated',
      )

      if (hasActivationEvent) {
        const extracted = buildLifecycleIntervals(lifecycleEvents)
        churnInputs.push({
          customerId: row.id,
          segment: row.segment,
          customerStatus: row.customer_status,
          intervals: extracted.intervals,
          isMalformed: extracted.hasIntegrityError,
        })
      } else if (lifecycleEvents.some((e) => e.type === 'customer_churned') && activatedAt) {
        const extracted = buildLifecycleIntervals([
          { type: 'customer_activated', effectiveAt: activatedAt, createdAt: activatedAt },
          ...lifecycleEvents,
        ])
        churnInputs.push({
          customerId: row.id,
          segment: row.segment,
          customerStatus: row.customer_status,
          intervals: extracted.intervals,
          isMalformed: extracted.hasIntegrityError,
        })
      } else {
        churnInputs.push(
          normalizeToLifecycleRecord({
            id: row.id,
            segment: row.segment,
            customerStatus: row.customer_status,
            createdAt,
            activatedAt,
            churnedAt,
            subscriptionEndAt,
          }),
        )
      }
    }

    const monthly = []
    for (let back = monthsCount - 1; back >= 0; back--) {
      const win = getHcmMonthWindow(now, back)
      const metric = calculateMonthlyChurnRate(churnInputs, win.start, win.end, win.periodKey)
      monthly.push({
        ...metric,
        isCurrentPeriod: win.isCurrentPeriod,
      })
    }

    // Prefer the latest completed period when current month (MTD) has 0 churns,
    // while immediately reflecting churns that occur during the current month.
    const validMonths = monthly.filter((m) => m.hasSufficientData)
    const completedMonths = validMonths.filter((m) => !m.isCurrentPeriod)
    const currentBucket = validMonths.find((m) => m.isCurrentPeriod)
    const headlinePeriod =
      currentBucket && currentBucket.churnedCount > 0
        ? currentBucket
        : (completedMonths[completedMonths.length - 1] ?? validMonths[validMonths.length - 1] ?? null)

    const compounded = calculateCompoundedChurnMetric(validMonths)

    // Last 3 calendar months window for strict quarterly cohort churn
    const qStartWin = getHcmMonthWindow(now, 2)
    const qEndWin = getHcmMonthWindow(now, 0)
    const quarterlyCohortChurn = calculateQuarterlyCohortChurn(
      churnInputs,
      qStartWin.start,
      qEndWin.end,
      `${qStartWin.periodKey}..${qEndWin.periodKey}`,
    )

    const latestMonthlyRate = headlinePeriod?.churnRatePercent ?? 0
    const latestRetentionRate =
      headlinePeriod?.hasSufficientData ? Math.round((100 - latestMonthlyRate) * 100) / 100 : 0
    const malformedRecordCount = monthly[monthly.length - 1]?.malformedRecordCount ?? 0
    const simulatedRecordCount = custRes.rows.filter(
      (r) => r.id.startsWith('cust_hist_') || r.id.startsWith('cust_demo_'),
    ).length

    res.json({
      timezone: 'Asia/Ho_Chi_Minh',
      methodology: {
        headline: 'strict_cohort',
        multiPeriod: 'compounded',
        scope: 'logo_churn',
      },
      dataSource: {
        isSimulatedSeedData: simulatedRecordCount > 0,
        simulatedRecordCount,
        totalCustomerCount: custRes.rows.length,
        note:
          simulatedRecordCount > 0
            ? 'Số liệu bao gồm dữ liệu vòng đời khách hàng giả lập (seed) phục vụ kiểm thử và minh họa, không phải dữ liệu kinh doanh thực tế.'
            : 'Số liệu tổng hợp trực tiếp từ hồ sơ khách hàng trong CSDL.',
      },
      summary: {
        hasSufficientData: Boolean(headlinePeriod?.hasSufficientData),
        latestPeriodKey: headlinePeriod?.periodKey ?? null,
        latestIsCurrentPeriod: Boolean(headlinePeriod?.isCurrentPeriod),
        latestMonthlyChurnRatePercent: latestMonthlyRate,
        latestRetentionRatePercent: latestRetentionRate,
        compoundedChurnRatePercent: compounded.compoundedRatePercent,
        compoundedHasSufficientData: compounded.hasSufficientData,
        quarterlyCohortChurn,
        totalPaidActive,
        totalPaidSuspended,
        totalPaidChurned,
        totalTrialLeads,
        expiredTrialDropoffCount,
        malformedRecordCount,
      },
      monthly,
    })
  }),
)
