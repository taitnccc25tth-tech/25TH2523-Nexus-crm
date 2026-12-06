import { Pool, type PoolClient, type QueryResultRow } from 'pg'
import { serverConfig } from '../config.js'

export interface DbQueryResult<T extends QueryResultRow = QueryResultRow> {
  rows: T[]
  rowCount: number
}

export interface DbExecutor {
  query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: unknown[],
  ): Promise<DbQueryResult<T>>
}

export interface DbBackend extends DbExecutor {
  exec(sql: string): Promise<void>
  withTransaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>
  close(): Promise<void>
  readonly driverName: 'pg' | 'pglite'
}

class PgPoolBackend implements DbBackend {
  public readonly driverName = 'pg' as const
  private readonly pool: Pool

  constructor(connectionString: string, ssl: boolean) {
    this.pool = new Pool({
      connectionString,
      ...(ssl ? { ssl: { rejectUnauthorized: false } } : {}),
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    })
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: unknown[],
  ): Promise<DbQueryResult<T>> {
    const res = await this.pool.query<T>(sql, params)
    return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length }
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql)
  }

  async withTransaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect()
    try {
      await client.query('BEGIN')
      const tx: DbExecutor = {
        query: async <R extends QueryResultRow = QueryResultRow>(
          sql: string,
          params?: unknown[],
        ) => {
          const res = await client.query<R>(sql, params)
          return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length }
        },
      }
      const result = await fn(tx)
      await client.query('COMMIT')
      return result
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw err
    } finally {
      client.release()
    }
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}

interface PgliteLike {
  query<T = QueryResultRow>(sql: string, params?: unknown[]): Promise<{ rows: T[]; affectedRows?: number }>
  exec(sql: string): Promise<unknown>
  transaction<T>(fn: (tx: { query<R = QueryResultRow>(sql: string, params?: unknown[]): Promise<{ rows: R[]; affectedRows?: number }> }) => Promise<T>): Promise<T>
  close(): Promise<void>
}

class PgliteTestBackend implements DbBackend {
  public readonly driverName = 'pglite' as const
  private readonly instance: PgliteLike

  constructor(instance: PgliteLike) {
    this.instance = instance
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: unknown[],
  ): Promise<DbQueryResult<T>> {
    const res = await this.instance.query<T>(sql, params)
    const rowCount = res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0)
    return { rows: res.rows, rowCount }
  }

  async exec(sql: string): Promise<void> {
    await this.instance.exec(sql)
  }

  async withTransaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
    return this.instance.transaction(async (rawTx) => {
      const tx: DbExecutor = {
        query: async <R extends QueryResultRow = QueryResultRow>(
          sql: string,
          params?: unknown[],
        ) => {
          const res = await rawTx.query<R>(sql, params)
          const rowCount = res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0)
          return { rows: res.rows, rowCount }
        },
      }
      return fn(tx)
    })
  }

  async close(): Promise<void> {
    await this.instance.close()
  }
}

let activeBackend: DbBackend | null = null

export async function initDb(): Promise<DbBackend> {
  if (activeBackend) return activeBackend

  if (serverConfig.usePgliteForTests) {
    const mod = await import('@electric-sql/pglite')
    const instance = serverConfig.pgliteDataDir
      ? new mod.PGlite(serverConfig.pgliteDataDir)
      : new mod.PGlite()
    activeBackend = new PgliteTestBackend(instance as unknown as PgliteLike)
    return activeBackend
  }

  if (!serverConfig.databaseUrl) {
    throw new Error(
      'DATABASE_URL is not configured. Copy server/.env.example to server/.env and set DATABASE_URL to your PostgreSQL connection string.',
    )
  }

  const backend = new PgPoolBackend(serverConfig.databaseUrl, serverConfig.databaseSsl)
  // Verify live PostgreSQL connection immediately on startup
  await backend.query('SELECT 1')
  activeBackend = backend
  return activeBackend
}

export function getDb(): DbBackend {
  if (!activeBackend) {
    throw new Error('Database not initialized. Call initDb() before handling requests.')
  }
  return activeBackend
}

export async function closeDb(): Promise<void> {
  if (activeBackend) {
    const closing = activeBackend
    activeBackend = null
    await closing.close()
  }
}
