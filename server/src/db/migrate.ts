import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { closeDb, initDb, type DbBackend } from './pool.js'

const here = dirname(fileURLToPath(import.meta.url))
const migrationsDir = resolve(here, '..', '..', 'migrations')

export async function runMigrations(db?: DbBackend): Promise<string[]> {
  const conn = db ?? (await initDb())
  await conn.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)

  const existing = await conn.query<{ version: string }>('SELECT version FROM schema_migrations')
  const appliedSet = new Set(existing.rows.map((r) => r.version))

  const files = (await readdir(migrationsDir))
    .filter((f) => f.endsWith('.sql'))
    .sort()

  const newlyApplied: string[] = []
  for (const file of files) {
    if (appliedSet.has(file)) continue
    const sql = await readFile(join(migrationsDir, file), 'utf8')
    await conn.exec(sql)
    await conn.query('INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING', [
      file,
    ])
    newlyApplied.push(file)
  }
  return newlyApplied
}

// Allow direct CLI execution via `npm --prefix server run db:migrate`
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  runMigrations()
    .then((applied) => {
      if (applied.length === 0) {
        console.log('PostgreSQL migrations: already up to date.')
      } else {
        console.log(`PostgreSQL migrations applied: ${applied.join(', ')}`)
      }
      return closeDb()
    })
    .catch(async (err) => {
      console.error('Migration failed:', err)
      await closeDb().catch(() => undefined)
      process.exit(1)
    })
}
