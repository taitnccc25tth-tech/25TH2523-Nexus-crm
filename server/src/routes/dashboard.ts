import { Router } from 'express'
import { isManagerOrAdmin, requireAuth, requireRole } from '../auth/middleware.js'
import { getDb } from '../db/pool.js'
import { asyncHandler } from '../errors.js'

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
