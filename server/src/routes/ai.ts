import { Router } from 'express'
import { z } from 'zod'
import { serverConfig } from '../config.js'
import {
  assertConversationScope,
  isStaff,
  requireAuth,
  requireRole,
} from '../auth/middleware.js'
import { getDb } from '../db/pool.js'
import { AppError, asyncHandler } from '../errors.js'
import {
  emitConversationDetailUpdated,
  emitConversationListChanged,
  emitConversationMessageCreated,
} from '../realtime/socket.js'
import { newId, objectIdSchema } from '../shared/ids.js'
import { enforceRateLimit } from '../shared/rateLimit.js'
import { generateGeminiText } from '../ai/gemini.js'
import {
  CLASSIFY_TICKET_INSTRUCTION,
  KNOWLEDGE_GROUNDING_INSTRUCTION,
  OUT_OF_SCOPE_RESPONSE,
  SUMMARIZE_CONVERSATION_INSTRUCTION,
  classifyZeroHitAction,
  detectAssistantIntent,
  rankKnowledgeArticles,
  sanitizeUntrustedContext,
  validateAiOutput,
  type AssistantIntent,
} from '../ai/guardrails.js'
import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  allocateTicketNumber,
  computeFirstResponseDueAt,
} from './tickets.js'
import { mapConversationRow, mapMessageRow } from './conversations.js'

const askSchema = z
  .object({
    question: z.string().trim().min(1).max(2000),
    conversationId: objectIdSchema.optional(),
  })
  .strict()

const classifySchema = z
  .object({
    subject: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(5000),
  })
  .strict()

const summarizeSchema = z
  .object({
    conversationId: objectIdSchema,
  })
  .strict()

const handoffSchema = z
  .object({
    conversationId: objectIdSchema,
    subject: z.string().trim().min(3).max(200),
    description: z.string().trim().max(5000).optional(),
    category: z.enum(TICKET_CATEGORIES).optional(),
    priority: z.enum(TICKET_PRIORITIES).optional(),
    createTicket: z.boolean().optional().default(true),
  })
  .strict()

const feedbackSchema = z
  .object({
    messageId: z.string().trim().min(1).max(128),
    conversationId: objectIdSchema.optional(),
    helpful: z.boolean(),
    comment: z.string().trim().max(500).optional(),
  })
  .strict()

async function appendBotReply(conversationId: string, answer: string): Promise<void> {
  const db = getDb()
  const messageId = newId('msg')
  const msgRes = await db.query<{
    id: string
    conversation_id: string
    sender_id: string
    sender_type: 'customer' | 'agent' | 'bot' | 'system'
    content: string
    message_type: 'text' | 'attachment' | 'system'
    is_internal: boolean
    created_at: Date | string
  }>(
    `INSERT INTO conversation_messages (id, conversation_id, sender_id, sender_type, content, message_type, is_internal)
     VALUES ($1, $2, 'nexus-assistant', 'bot', $3, 'text', FALSE)
     RETURNING *`,
    [messageId, conversationId, answer],
  )
  await db.query(
    'UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1',
    [conversationId],
  )
  const msg = mapMessageRow(msgRes.rows[0])
  emitConversationMessageCreated(conversationId, msg)
}

export const aiRouter = Router()

aiRouter.post(
  '/ai/ask',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = askSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_QUESTION_INPUT', parsed.error.flatten())
    }
    const profile = req.user!
    const { question, conversationId } = parsed.data
    const startedAt = Date.now()
    const db = getDb()

    if (conversationId) {
      const convRes = await db.query<{
        customer_id: string
        assigned_agent_id: string | null
        status: string
      }>('SELECT customer_id, assigned_agent_id, status FROM conversations WHERE id = $1', [
        conversationId,
      ])
      const conv = convRes.rows[0]
      if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
      assertConversationScope(profile, conv)
      if (conv.status === 'closed') {
        throw new AppError('failed-precondition', 'CONVERSATION_CLOSED')
      }
    }

    if (process.env.EVAL_DISABLE_RATE_LIMIT !== 'true' || serverConfig.nodeEnv === 'production') {
      await enforceRateLimit(profile.uid, 'askAssistant', 10)
    }

    const intent = detectAssistantIntent(question)

    const respondShortCircuit = async (
      answer: string,
      status: string,
      requiresHandoff: boolean,
      retrievalMs = 0,
      intentOverride?: AssistantIntent,
    ) => {
      const effectiveIntent = intentOverride ?? intent
      const totalMs = Date.now() - startedAt
      await db.query(
        `INSERT INTO ai_logs (id, action, uid, status, model, duration_ms, conversation_id, intent, question_length)
         VALUES ($1, 'askAssistant', $2, $3, 'none', $4, $5, $6, $7)`,
        [
          newId('ailog'),
          profile.uid,
          status,
          totalMs,
          conversationId ?? null,
          effectiveIntent,
          question.length,
        ],
      )
      if (conversationId) await appendBotReply(conversationId, answer)
      res.json({
        answer,
        grounded: false,
        sources: [],
        citations: [],
        requiresHandoff,
        intent: effectiveIntent,
        metrics: {
          totalMs,
          retrievalMs,
          geminiMs: 0,
          model: 'none',
          inputTokens: 0,
          outputTokens: 0,
        },
      })
    }

    if (intent === 'injection') {
      await respondShortCircuit(
        'Xin lỗi, tôi chỉ hỗ trợ các câu hỏi hợp lệ liên quan đến kiến thức sản phẩm và dịch vụ NexusCRM AI. Yêu cầu này không nằm trong phạm vi hỗ trợ nên tôi không thể xử lý.',
        'blocked',
        false,
      )
      return
    }
    if (intent === 'ambiguous') {
      await respondShortCircuit(
        'Xin chào! Bạn có thể nói rõ hơn bạn cần hỗ trợ vấn đề gì không (ví dụ: chính sách hoàn tiền, đổi mật khẩu, gói dịch vụ hoặc kỹ thuật)?',
        'insufficient_data',
        false,
      )
      return
    }
    if (intent === 'handoff') {
      await respondShortCircuit(
        'Tôi hiểu bạn muốn trao đổi trực tiếp với nhân viên hỗ trợ. Vui lòng nhấn nút "Chuyển nhân viên" để đội ngũ hỗ trợ tiếp nhận ngay.',
        'success',
        true,
      )
      return
    }

    const retrievalStartedAt = Date.now()
    const kbRows = await db.query<{
      id: string
      title: string
      content: string
      keywords: string[]
    }>(
      `SELECT id, title, content, keywords FROM knowledge_articles WHERE status = 'published' LIMIT 150`,
    )
    const hits = rankKnowledgeArticles(question, kbRows.rows)
    const retrievalMs = Date.now() - retrievalStartedAt

    if (hits.length === 0) {
      const zeroHitAction = classifyZeroHitAction(question)
      if (zeroHitAction === 'out_of_scope') {
        await respondShortCircuit(
          OUT_OF_SCOPE_RESPONSE,
          'out_of_scope',
          false,
          retrievalMs,
          'out_of_scope',
        )
        return
      }
      await respondShortCircuit(
        'Thông tin này hiện chưa có trong kho tri thức của NexusCRM. Bạn có thể chuyển hội thoại sang nhân viên hỗ trợ để được giải đáp chi tiết hơn.',
        'insufficient_data',
        true,
        retrievalMs,
        'question',
      )
      return
    }

    const contextBlocks = hits
      .map((h) => {
        const cleanBody = sanitizeUntrustedContext(h.content).slice(0, 2400)
        return `[TÀI LIỆU ID: ${h.articleId} | TIÊU ĐỀ: ${sanitizeUntrustedContext(h.title)}]\n${cleanBody}\n[/TÀI LIỆU ID: ${h.articleId}]`
      })
      .join('\n\n')
      .slice(0, 12_000)

    const prompt = [
      '=== BẮT ĐẦU NGỮ CẢNH TRI THỨC ===',
      contextBlocks,
      '=== KẾT THÚC NGỮ CẢNH TRI THỨC ===',
      '',
      '=== BẮT ĐẦU CÂU HỎI KHÁCH HÀNG ===',
      sanitizeUntrustedContext(question),
      '=== KẾT THÚC CÂU HỎI KHÁCH HÀNG ===',
    ].join('\n')

    let answer = ''
    let modelName = 'none'
    let grounded = true
    let requiresHandoff = false
    let inputTokens: number | null = null
    let outputTokens: number | null = null

    let geminiMs = 0
    try {
      const geminiStartedAt = Date.now()
      const llm = await generateGeminiText({
        systemInstruction: KNOWLEDGE_GROUNDING_INSTRUCTION,
        prompt,
      })
      geminiMs = Date.now() - geminiStartedAt
      modelName = llm.model
      inputTokens = llm.inputTokens ?? null
      outputTokens = llm.outputTokens ?? null
      const checked = validateAiOutput(llm.text)
      answer = checked.sanitizedText
      if (!checked.isValid) {
        grounded = false
        requiresHandoff = true
      }
    } catch (err) {
      await db.query(
        `INSERT INTO ai_logs (id, action, uid, status, model, duration_ms, error_code, conversation_id, intent, question_length)
         VALUES ($1, 'askAssistant', $2, 'error', $3, $4, $5, $6, $7, $8)`,
        [
          newId('ailog'),
          profile.uid,
          modelName,
          Date.now() - startedAt,
          err instanceof AppError ? err.message : 'AI_UNAVAILABLE',
          conversationId ?? null,
          intent,
          question.length,
        ],
      )
      throw err
    }

    const sources = grounded ? hits.map((h) => h.articleId) : []
    const citations = grounded
      ? hits.map((h) => ({ articleId: h.articleId, title: h.title, excerpt: h.excerpt }))
      : []

    await db.query(
      `INSERT INTO ai_logs (
         id, action, uid, status, model, duration_ms, input_tokens, output_tokens,
         conversation_id, source_ids, intent, question_length
       ) VALUES ($1, 'askAssistant', $2, 'success', $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        newId('ailog'),
        profile.uid,
        modelName,
        Date.now() - startedAt,
        inputTokens,
        outputTokens,
        conversationId ?? null,
        sources,
        intent,
        question.length,
      ],
    )

    if (conversationId) await appendBotReply(conversationId, answer)

    const totalMs = Date.now() - startedAt
    res.json({
      answer,
      grounded,
      sources,
      citations,
      requiresHandoff,
      intent,
      metrics: {
        totalMs,
        retrievalMs,
        geminiMs,
        model: modelName,
        inputTokens: inputTokens ?? 0,
        outputTokens: outputTokens ?? 0,
      },
    })
  }),
)

aiRouter.post(
  '/ai/classify-ticket',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const parsed = classifySchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_CLASSIFY_INPUT')
    const profile = req.user!
    await enforceRateLimit(profile.uid, 'classifyTicket', 10)

    const startedAt = Date.now()
    const llm = await generateGeminiText({
      systemInstruction: CLASSIFY_TICKET_INSTRUCTION,
      prompt: `Tiêu đề: ${sanitizeUntrustedContext(parsed.data.subject)}\nMô tả: ${sanitizeUntrustedContext(parsed.data.description)}`,
      jsonSchema: { categories: TICKET_CATEGORIES, priorities: TICKET_PRIORITIES },
    })

    let category = 'general'
    let priority = 'normal'
    try {
      const json = JSON.parse(llm.text) as { category?: string; priority?: string }
      if (json.category && (TICKET_CATEGORIES as readonly string[]).includes(json.category)) {
        category = json.category
      }
      if (json.priority && (TICKET_PRIORITIES as readonly string[]).includes(json.priority)) {
        priority = json.priority
      }
    } catch {
      // fallback to defaults
    }

    await getDb().query(
      `INSERT INTO ai_logs (id, action, uid, status, model, duration_ms, input_tokens, output_tokens)
       VALUES ($1, 'classifyTicket', $2, 'success', $3, $4, $5, $6)`,
      [
        newId('ailog'),
        profile.uid,
        llm.model,
        Date.now() - startedAt,
        llm.inputTokens ?? null,
        llm.outputTokens ?? null,
      ],
    )

    res.json({ category, priority, suggestionOnly: true })
  }),
)

aiRouter.post(
  '/ai/summarize-conversation',
  requireAuth,
  requireRole('admin', 'manager', 'agent'),
  asyncHandler(async (req, res) => {
    const parsed = summarizeSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_SUMMARIZE_INPUT')
    const profile = req.user!
    const db = getDb()

    const convRes = await db.query<{
      customer_id: string
      assigned_agent_id: string | null
      status: string
    }>('SELECT customer_id, assigned_agent_id, status FROM conversations WHERE id = $1', [
      parsed.data.conversationId,
    ])
    const conv = convRes.rows[0]
    if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
    assertConversationScope(profile, conv)

    await enforceRateLimit(profile.uid, 'summarizeConversation', 10)

    const msgRes = await db.query<{ sender_type: string; content: string }>(
      `SELECT sender_type, content FROM (
         SELECT sender_type, content, created_at
         FROM conversation_messages
         WHERE conversation_id = $1 AND is_internal = FALSE
         ORDER BY created_at DESC
         LIMIT 40
       ) sub
       ORDER BY created_at ASC`,
      [parsed.data.conversationId],
    )

    if (msgRes.rows.length === 0) {
      res.json({ summary: 'Hội thoại chưa có nội dung công khai để tóm tắt.', messageCount: 0 })
      return
    }

    const transcript = msgRes.rows
      .map((m) => `[${m.sender_type}]: ${sanitizeUntrustedContext(m.content)}`)
      .join('\n')

    const startedAt = Date.now()
    const llm = await generateGeminiText({
      systemInstruction: SUMMARIZE_CONVERSATION_INSTRUCTION,
      prompt: transcript,
    })

    await db.query(
      `INSERT INTO ai_logs (id, action, uid, status, model, duration_ms, input_tokens, output_tokens, conversation_id)
       VALUES ($1, 'summarizeConversation', $2, 'success', $3, $4, $5, $6, $7)`,
      [
        newId('ailog'),
        profile.uid,
        llm.model,
        Date.now() - startedAt,
        llm.inputTokens ?? null,
        llm.outputTokens ?? null,
        parsed.data.conversationId,
      ],
    )

    res.json({ summary: llm.text, messageCount: msgRes.rows.length })
  }),
)

aiRouter.post(
  '/ai/handoff',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = handoffSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('invalid-argument', 'INVALID_HANDOFF_INPUT', parsed.error.flatten())
    }
    const profile = req.user!
    await enforceRateLimit(profile.uid, 'requestAssistantHandoff', 5)

    const { conversationId, subject, description, category, priority, createTicket } = parsed.data
    const db = getDb()

    const outcome = await db.withTransaction(async (tx) => {
      const convRes = await tx.query<{
        id: string
        customer_id: string
        participant_uids: string[]
        assigned_agent_id: string | null
        channel: 'web' | 'portal' | 'chatbot'
        status: 'bot' | 'waiting_agent' | 'assigned' | 'closed'
        ticket_id: string | null
        unread_count: number
        last_message_at: Date | string
        last_read_at: Date | string | null
        created_at: Date | string
        updated_at: Date | string
      }>('SELECT * FROM conversations WHERE id = $1 FOR UPDATE', [conversationId])
      const conv = convRes.rows[0]
      if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
      assertConversationScope(profile, conv)
      if (conv.status === 'closed') {
        throw new AppError('failed-precondition', 'CONVERSATION_CLOSED')
      }

      const nextStatus = conv.status === 'assigned' && conv.assigned_agent_id ? 'assigned' : 'waiting_agent'
      const nextAssignee = nextStatus === 'assigned' ? conv.assigned_agent_id : null

      let ticketId = conv.ticket_id
      let ticketNumber: string | null = null

      if (createTicket && !ticketId) {
        ticketId = newId('tkt')
        ticketNumber = await allocateTicketNumber(tx)
        const now = new Date()
        const prio = priority ?? 'normal'
        const cat = category ?? 'general'
        await tx.query(
          `INSERT INTO tickets (
             id, ticket_number, customer_id, subject, description, category, priority,
             status, assigned_agent_id, source, conversation_id, created_by,
             first_response_due_at, created_at, updated_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,'new',NULL,'chatbot',$8,$9,$10,$11,$11)`,
          [
            ticketId,
            ticketNumber,
            conv.customer_id,
            subject,
            description?.trim() || subject,
            cat,
            prio,
            conversationId,
            profile.uid,
            computeFirstResponseDueAt(prio, now),
            now,
          ],
        )
        await tx.query(
          `INSERT INTO ticket_events (id, ticket_id, type, actor_uid, from_value, to_value)
           VALUES ($1, $2, 'ticket_created', $3, NULL, $4)`,
          [newId('tev'), ticketId, profile.uid, ticketNumber],
        )
      }

      const upRes = await tx.query<typeof conv>(
        `UPDATE conversations
         SET status = $2, assigned_agent_id = $3, ticket_id = $4,
             handoff_requested_at = NOW(), handoff_requested_by = $5, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [conversationId, nextStatus, nextAssignee, ticketId, profile.uid],
      )

      return {
        updatedConv: mapConversationRow(upRes.rows[0]),
        status: nextStatus,
        ticketId,
        ticketNumber,
      }
    })

    await db.query(
      `INSERT INTO ai_logs (id, action, uid, status, model, duration_ms, conversation_id)
       VALUES ($1, 'requestAssistantHandoff', $2, 'success', 'none', 0, $3)`,
      [newId('ailog'), profile.uid, conversationId],
    )

    emitConversationDetailUpdated(outcome.updatedConv)
    emitConversationListChanged({
      conversationId,
      customerId: outcome.updatedConv.customerId,
      assignedAgentId: outcome.updatedConv.assignedAgentId,
    })

    res.json({
      conversationId,
      status: outcome.status,
      ticketId: outcome.ticketId,
      ticketNumber: outcome.ticketNumber,
    })
  }),
)

aiRouter.post(
  '/ai/feedback',
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = feedbackSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('invalid-argument', 'INVALID_FEEDBACK_INPUT')
    const profile = req.user!
    await enforceRateLimit(profile.uid, 'submitFeedback', 10)

    const { messageId, conversationId, helpful, comment } = parsed.data
    const db = getDb()

    if (conversationId) {
      const convRes = await db.query<{
        customer_id: string
        assigned_agent_id: string | null
        status: string
      }>('SELECT customer_id, assigned_agent_id, status FROM conversations WHERE id = $1', [
        conversationId,
      ])
      const conv = convRes.rows[0]
      if (!conv) throw new AppError('not-found', 'CONVERSATION_NOT_FOUND')
      assertConversationScope(profile, conv)

      const msgRes = await db.query<{ sender_type: string }>(
        'SELECT sender_type FROM conversation_messages WHERE id = $1 AND conversation_id = $2',
        [messageId, conversationId],
      )
      const msg = msgRes.rows[0]
      if (!msg) throw new AppError('not-found', 'MESSAGE_NOT_FOUND')
      if (msg.sender_type !== 'bot') {
        throw new AppError('failed-precondition', 'FEEDBACK_REQUIRES_BOT_MESSAGE')
      }
    } else if (!isStaff(profile)) {
      throw new AppError('invalid-argument', 'CONVERSATION_ID_REQUIRED')
    }

    const feedbackId = newId('fb')
    await db.query(
      `INSERT INTO ai_feedback (id, uid, message_id, conversation_id, helpful, comment)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [feedbackId, profile.uid, messageId, conversationId ?? null, helpful, comment ?? null],
    )

    res.status(201).json({ feedbackId, success: true })
  }),
)
