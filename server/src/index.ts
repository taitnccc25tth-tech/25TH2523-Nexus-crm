import { createServer } from 'node:http'
import { createApp } from './app.js'
import { serverConfig } from './config.js'
import { runMigrations } from './db/migrate.js'
import { closeDb, initDb } from './db/pool.js'
import { initSocketServer } from './realtime/socket.js'
import { startVoiceScheduler, stopVoiceScheduler } from './voice/voiceScheduler.js'

async function main() {
  const db = await initDb()
  const applied = await runMigrations(db)
  if (applied.length > 0) {
    console.log(`[db] Applied PostgreSQL migrations: ${applied.join(', ')}`)
  }

  const app = createApp()
  const httpServer = createServer(app)
  initSocketServer(httpServer)
  startVoiceScheduler(2000)

  httpServer.listen(serverConfig.port, '0.0.0.0', () => {
    console.log(
      `[nexuscrm-server] Listening on http://127.0.0.1:${serverConfig.port} (db=${db.driverName})`,
    )
  })

  const shutdown = async () => {
    stopVoiceScheduler()
    httpServer.close()
    await closeDb()
    process.exit(0)
  }

  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
}

main().catch((err) => {
  console.error('[nexuscrm-server] Fatal startup error:', err)
  process.exit(1)
})
