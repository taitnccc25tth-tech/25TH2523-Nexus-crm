import cors from 'cors'
import express from 'express'
import { serverConfig } from './config.js'
import { getDb } from './db/pool.js'
import { errorMiddleware } from './errors.js'
import { aiRouter } from './routes/ai.js'
import { authRouter } from './routes/auth.js'
import { conversationsRouter } from './routes/conversations.js'
import { customersRouter } from './routes/customers.js'
import { dashboardRouter } from './routes/dashboard.js'
import { knowledgeRouter } from './routes/knowledge.js'
import { ticketsRouter } from './routes/tickets.js'
import { voiceRouter } from './routes/voice.js'
import { waitingMusicRouter } from './routes/waitingMusic.js'

export function createApp() {
  const app = express()

  app.use(
    cors({
      origin: serverConfig.corsOrigins,
      credentials: true,
    }),
  )
  app.use(express.json({ limit: '2mb' }))

  app.get('/favicon.ico', (_req, res) => {
    res
      .status(200)
      .setHeader('Content-Type', 'image/svg+xml')
      .setHeader('Cache-Control', 'no-store')
      .send(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#4f46e5"/><text x="16" y="21" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="14" font-weight="700">NX</text></svg>',
      )
  })

  app.get('/', (_req, res) => {
    res.json({
      service: 'NexusCRM AI — PostgreSQL API Server',
      health: '/api/health',
      frontendUrl: serverConfig.frontendUrl,
    })
  })

  app.get('/api/health', async (_req, res) => {
    try {
      const db = getDb()
      await db.query('SELECT 1')
      res.json({
        ok: true,
        database: db.driverName,
        storage: 'local_disk',
        realtime: 'socket.io',
        geminiConfigured: Boolean(serverConfig.geminiApiKey),
      })
    } catch {
      res.status(503).json({ ok: false, database: 'disconnected' })
    }
  })

  app.use('/api', authRouter)
  app.use('/api', customersRouter)
  app.use('/api', ticketsRouter)
  app.use('/api', conversationsRouter)
  app.use('/api', knowledgeRouter)
  app.use('/api', aiRouter)
  app.use('/api', dashboardRouter)
  app.use('/api', voiceRouter)
  app.use('/api', waitingMusicRouter)

  app.use(errorMiddleware)
  return app
}
