import type { NextFunction, Request, Response } from 'express'

export type AppErrorCode =
  | 'unauthenticated'
  | 'permission-denied'
  | 'invalid-argument'
  | 'not-found'
  | 'already-exists'
  | 'failed-precondition'
  | 'resource-exhausted'
  | 'deadline-exceeded'
  | 'unavailable'
  | 'internal'

const STATUS_MAP: Record<AppErrorCode, number> = {
  unauthenticated: 401,
  'permission-denied': 403,
  'invalid-argument': 400,
  'not-found': 404,
  'already-exists': 409,
  'failed-precondition': 400,
  'resource-exhausted': 429,
  'deadline-exceeded': 504,
  unavailable: 503,
  internal: 500,
}

export class AppError extends Error {
  public readonly code: AppErrorCode
  public readonly statusCode: number
  public readonly details?: unknown

  constructor(code: AppErrorCode, message: string, details?: unknown) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.statusCode = STATUS_MAP[code] ?? 500
    this.details = details
  }
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next)
  }
}

export function errorMiddleware(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    })
    return
  }

  // Handle Multer upload size errors gracefully
  if (err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === 'LIMIT_FILE_SIZE') {
    res.status(400).json({
      error: {
        code: 'invalid-argument',
        message: 'WAITING_MUSIC_FILE_TOO_LARGE',
      },
    })
    return
  }

  // Handle PostgreSQL unique violation cleanly
  if (err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === '23505') {
    res.status(409).json({
      error: {
        code: 'already-exists',
        message: 'RESOURCE_ALREADY_EXISTS',
      },
    })
    return
  }

  const message = err instanceof Error ? err.message : 'INTERNAL_SERVER_ERROR'
  if (process.env.NODE_ENV !== 'test') {
    console.error('[server error]', err)
  }
  res.status(500).json({
    error: {
      code: 'internal',
      message: process.env.NODE_ENV === 'production' ? 'INTERNAL_SERVER_ERROR' : message,
    },
  })
}
