import { Router } from 'express'
import { z } from 'zod'
import { isStaff, requireAuth, requireRole } from '../auth/middleware.js'
import { getDb } from '../db/pool.js'
import { AppError, asyncHandler } from '../errors.js'
import { detectSuspiciousKBContent } from '../ai/guardrails.js'
import { newId, objectIdSchema, toIso } from '../shared/ids.js'

const articleStatusSchema = z.enum(['draft', 'published', 'archived'])

const createArticleSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    content: z.string().trim().min(10).max(20000),
    category: z.string().trim().min(1).max(60).optional().default('general'),
    keywords: z.array(z.string().trim().min(1).max(60)).max(20).optional().default([]),
    status: articleStatusSchema.optional().default('draft'),
  })
  .strict()

const updateArticleSchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    content: z.string().trim().min(10).max(20000).optional(),
    category: z.string().trim().min(1).max(60).optional(),
    keywords: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
    status: articleStatusSchema.optional(),
  })
  .strict()

interface KnowledgeRow {
  id: string
  title: string
  content: string
  category: string
  keywords: string[]
  status: 'draft' | 'published' | 'archived'
  created_by: string
  updated_by: string
  created_at: Date | string
  updated_at: Date | string
}

function mapArticleRow(row: KnowledgeRow) {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    category: row.category,
    keywords: Array.isArray(row.keywords) ? row.keywords : [],
    status: row.status,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }
}

export const knowledgeRouter = Router()

knowledgeRouter.get(
  '/knowledge-articles',
  requireAuth,
  asyncHandler(async (req, res) => {
    const profile = req.user!
    const db = getDb()
    const rows = isStaff(profile)
      ? await db.query<KnowledgeRow>('SELECT * FROM knowledge_articles ORDER BY title ASC')
      : await db.query<KnowledgeRow>(
          `SELECT * FROM knowledge_articles WHERE status = 'published' ORDER BY title ASC`,
        )
    res.json({ articles: rows.rows.map(mapArticleRow) })
  }),
)

knowledgeRouter.post(
  '/knowledge-articles',
  requireAuth,
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const parsed = createArticleSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_ARTICLE_INPUT', parsed.error.flatten())
    }
    const profile = req.user!
    const input = parsed.data
    const db = getDb()
    const articleId = newId('kb')

    const warnings = detectSuspiciousKBContent(input.title, input.content)
    if (warnings.length > 0) {
      await db.query(
        `INSERT INTO ai_logs (id, action, uid, status, model, duration_ms, error_code)
         VALUES ($1, 'kbIngestionScan', $2, 'blocked', 'none', 0, $3)`,
        [newId('ailog'), profile.uid, warnings.map((w) => w.type).join(',')],
      )
    }

    await db.query(
      `INSERT INTO knowledge_articles (id, title, content, category, keywords, status, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
      [
        articleId,
        input.title,
        input.content,
        input.category,
        Array.from(new Set(input.keywords)),
        input.status,
        profile.uid,
      ],
    )

    res.status(201).json({ articleId })
  }),
)

knowledgeRouter.patch(
  '/knowledge-articles/:id',
  requireAuth,
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_ARTICLE_ID')
    const parsed = updateArticleSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_ARTICLE_INPUT', parsed.error.flatten())
    }
    const profile = req.user!
    const db = getDb()

    const existing = await db.query<KnowledgeRow>('SELECT * FROM knowledge_articles WHERE id = $1', [
      id.data,
    ])
    const current = existing.rows[0]
    if (!current) throw new AppError('not-found', 'ARTICLE_NOT_FOUND')

    const nextTitle = parsed.data.title ?? current.title
    const nextContent = parsed.data.content ?? current.content
    const nextCategory = parsed.data.category ?? current.category
    const nextKeywords = parsed.data.keywords
      ? Array.from(new Set(parsed.data.keywords))
      : current.keywords
    const nextStatus = parsed.data.status ?? current.status

    const warnings = detectSuspiciousKBContent(nextTitle, nextContent)
    if (warnings.length > 0) {
      await db.query(
        `INSERT INTO ai_logs (id, action, uid, status, model, duration_ms, error_code)
         VALUES ($1, 'kbIngestionScan', $2, 'blocked', 'none', 0, $3)`,
        [newId('ailog'), profile.uid, warnings.map((w) => w.type).join(',')],
      )
    }

    await db.query(
      `UPDATE knowledge_articles
       SET title = $2, content = $3, category = $4, keywords = $5, status = $6,
           updated_by = $7, updated_at = NOW()
       WHERE id = $1`,
      [id.data, nextTitle, nextContent, nextCategory, nextKeywords, nextStatus, profile.uid],
    )

    res.json({ articleId: id.data })
  }),
)

knowledgeRouter.post(
  '/knowledge-articles/:id/archive',
  requireAuth,
  requireRole('admin', 'manager'),
  asyncHandler(async (req, res) => {
    const id = objectIdSchema.safeParse(req.params.id)
    if (!id.success) throw new AppError('invalid-argument', 'INVALID_ARTICLE_ID')
    const profile = req.user!
    const db = getDb()

    const updated = await db.query(
      `UPDATE knowledge_articles SET status = 'archived', updated_by = $2, updated_at = NOW()
       WHERE id = $1 RETURNING id`,
      [id.data, profile.uid],
    )
    if (updated.rowCount === 0) {
      throw new AppError('not-found', 'ARTICLE_NOT_FOUND')
    }
    res.json({ articleId: id.data, status: 'archived' })
  }),
)
