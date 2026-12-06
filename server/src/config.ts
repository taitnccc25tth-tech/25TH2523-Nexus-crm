import dotenv from 'dotenv'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: resolve(here, '..', '.env') })
// Also load root .env as optional fallback for GEMINI_API_KEY
dotenv.config({ path: resolve(here, '..', '..', '.env') })

export interface ServerConfig {
  port: number
  databaseUrl: string
  databaseSsl: boolean
  usePgliteForTests: boolean
  pgliteDataDir: string | null
  jwtSecret: string
  corsOrigins: string[]
  uploadDir: string
  geminiApiKey: string
  geminiModel: string
  frontendUrl: string
  nodeEnv: string
}

const DEFAULT_DEV_JWT_SECRET = 'nexuscrm-dev-only-jwt-secret-change-in-production-2026'

export function loadConfig(): ServerConfig {
  const nodeEnv = process.env.NODE_ENV ?? 'development'
  const usePgliteForTests = process.env.TEST_USE_PGLITE === 'true'
  const databaseUrl = (process.env.DATABASE_URL ?? '').trim()
  const jwtSecret = (process.env.JWT_SECRET ?? '').trim() || DEFAULT_DEV_JWT_SECRET

  if (nodeEnv === 'production' && jwtSecret === DEFAULT_DEV_JWT_SECRET) {
    throw new Error('JWT_SECRET must be set to a strong random value in production.')
  }

  const rawCors = process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173'
  const corsOrigins = rawCors
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

  const rawUploadDir = (process.env.UPLOAD_DIR ?? './uploads').trim()
  const uploadDir = resolve(here, '..', rawUploadDir)

  return {
    port: Number(process.env.PORT) || 4000,
    databaseUrl,
    databaseSsl: process.env.DATABASE_SSL === 'true',
    usePgliteForTests,
    pgliteDataDir: process.env.TEST_PGLITE_DATA_DIR?.trim() || null,
    jwtSecret,
    corsOrigins,
    uploadDir,
    geminiApiKey: (process.env.GEMINI_API_KEY ?? '').trim(),
    geminiModel: (process.env.GEMINI_MODEL ?? 'gemini-2.5-flash-lite').trim(),
    frontendUrl: (process.env.FRONTEND_URL ?? 'http://localhost:5173').trim().replace(/\/+$/, ''),
    nodeEnv,
  }
}

export const serverConfig = loadConfig()
