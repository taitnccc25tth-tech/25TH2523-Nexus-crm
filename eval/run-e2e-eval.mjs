#!/usr/bin/env node
/**
 * NexusCRM AI - End-to-End (E2E) RAG Evaluation Suite (Express 5 + PostgreSQL)
 *
 * Boots an isolated in-process Express + PostgreSQL (PGlite) backend, logs in via
 * real JWT authentication (/api/auth/login), seeds the 20 published Knowledge Base
 * articles from eval/dataset.json, and calls POST /api/ai/ask over HTTP with real
 * Gemini API execution.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

// Parse CLI flags first
const args = process.argv.slice(2)
let sampleLimit = Infinity
let delayMs = 4200
let filterGroup = null
let datasetArg = 'eval/e2e-dataset.json'
let outPrefix = 'e2e-results'
const isReportOnly = args.includes('--report')

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--sample' && args[i + 1]) {
    sampleLimit = parseInt(args[i + 1], 10)
    i++
  } else if (args[i] === '--delay' && args[i + 1]) {
    delayMs = parseInt(args[i + 1], 10)
    i++
  } else if (args[i] === '--group' && args[i + 1]) {
    filterGroup = args[i + 1]
    i++
  } else if (args[i] === '--dataset' && args[i + 1]) {
    datasetArg = args[i + 1]
    i++
  } else if (args[i] === '--out-prefix' && args[i + 1]) {
    outPrefix = args[i + 1]
    i++
  }
}

// Configure isolated test backend BEFORE importing server modules
process.env.NODE_ENV = 'development'
process.env.TEST_USE_PGLITE = 'true'
process.env.EVAL_DISABLE_RATE_LIMIT = 'true'
delete process.env.TEST_PGLITE_DATA_DIR

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  console.log('================================================================================')
  console.log('🚀 KHỞI ĐỘNG BỘ ĐÁNH GIÁ END-TO-END CHATBOT RAG (EXPRESS + POSTGRESQL + GEMINI)')
  console.log('================================================================================')

  const { serverConfig } = await import('../server/dist/config.js')
  serverConfig.usePgliteForTests = true
  serverConfig.pgliteDataDir = null

  const jsonOutPath = join(here, `${outPrefix}.json`)
  const csvOutPath = join(here, `${outPrefix}.csv`)
  const datasetPath = datasetArg.startsWith('eval/')
    ? join(here, datasetArg.slice(5))
    : join(process.cwd(), datasetArg)
  if (!existsSync(datasetPath)) {
    console.error(`❌ Không tìm thấy file ${datasetArg}`)
    process.exit(1)
  }

  let targetModel = serverConfig.geminiModel || 'gemini-3.5-flash-lite'
  let results = []
  let totalInputTokens = 0
  let totalOutputTokens = 0
  let totalGeminiMs = 0

  if (isReportOnly && existsSync(jsonOutPath)) {
    console.log(`📊 Chế độ --report: Đọc lại kết quả từ ${jsonOutPath}\n`)
    const existing = JSON.parse(readFileSync(jsonOutPath, 'utf8'))
    targetModel = existing.metadata?.model || targetModel
    results = existing.details || []
    for (const r of results) {
      if ((r.gemini_ms || 0) > 0) {
        totalGeminiMs += r.gemini_ms
        totalInputTokens += r.input_tokens || 0
        totalOutputTokens += r.output_tokens || 0
      }
    }
  } else {
    if (!serverConfig.geminiApiKey) {
      console.error('❌ Thiếu GEMINI_API_KEY trong server/.env hoặc biến môi trường.')
      process.exit(1)
    }

    const { initDb, closeDb } = await import('../server/dist/db/pool.js')
    const { runMigrations } = await import('../server/dist/db/migrate.js')
    const { hashPassword } = await import('../server/dist/auth/jwt.js')
    const { createApp } = await import('../server/dist/app.js')

    const db = await initDb()
    await runMigrations(db)

    // Seed isolated eval customer + customer account + 20 published KB articles
    const evalPass = 'NexusEval@2026'
    const passHash = await hashPassword(evalPass)
    await db.query(
      `INSERT INTO users (uid, display_name, email, email_lower, password_hash, role, team_id, customer_id, is_active)
       VALUES ('usr_eval_cust', 'Eval Customer', 'eval-cust@nexuscrm.local', 'eval-cust@nexuscrm.local', $1, 'customer', NULL, 'cust_eval_001', TRUE)
       ON CONFLICT (uid) DO NOTHING`,
      [passHash],
    )
    await db.query(
      `INSERT INTO customers (id, full_name, email, phone, company, tags, segment, assigned_agent_id, customer_status, activated_at, created_by, updated_by)
       VALUES ('cust_eval_001', 'Eval Enterprise', 'eval-org@nexuscrm.local', '', 'Eval Org', ARRAY['eval'], 'enterprise', NULL, 'active', NOW(), 'usr_eval_cust', 'usr_eval_cust')
       ON CONFLICT (id) DO NOTHING`,
    )

    const kbDataset = JSON.parse(readFileSync(join(here, 'dataset.json'), 'utf8'))
    for (const art of kbDataset.articles) {
      await db.query(
        `INSERT INTO knowledge_articles (id, title, content, category, keywords, status, created_by, updated_by)
         VALUES ($1, $2, $3, 'general', $4, 'published', 'usr_eval_cust', 'usr_eval_cust')
         ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, content = EXCLUDED.content, keywords = EXCLUDED.keywords, status = 'published'`,
        [art.articleId, art.title, art.content, art.keywords || []],
      )
    }

    const app = createApp()
    const httpServer = createServer(app)
    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
    const addr = httpServer.address()
    const baseUrl = `http://127.0.0.1:${addr.port}`

    try {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'eval-cust@nexuscrm.local', password: evalPass }),
      })
      if (!loginRes.ok) {
        throw new Error(`Login failed with status ${loginRes.status}`)
      }
      const { token } = await loginRes.json()

      const { questions } = JSON.parse(readFileSync(datasetPath, 'utf8'))
      let testQueue = questions
      if (filterGroup) testQueue = testQueue.filter((q) => q.group === filterGroup)
      if (sampleLimit < testQueue.length) testQueue = testQueue.slice(0, sampleLimit)

      console.log(`📌 Backend: Express 5 + PostgreSQL (PGlite HTTP)`)
      console.log(`📌 Model: ${targetModel}`)
      console.log(`📌 Số câu hỏi kiểm thử: ${testQueue.length} câu | Delay giữa các lệnh Gemini: ${delayMs}ms\n`)

      let consecutiveErrors = 0
      const CIRCUIT_BREAKER_THRESHOLD = 3

      for (let index = 0; index < testQueue.length; index++) {
        const q = testQueue[index]
        process.stdout.write(`[${index + 1}/${testQueue.length}] [${q.group}] ${q.id}: ${q.question.slice(0, 46)}... `)

        let turnResult = null
        let errorOccurred = null
        let e2eDuration = 0

        for (let attempt = 1; attempt <= 2; attempt++) {
          const started = Date.now()
          try {
            const res = await fetch(`${baseUrl}/api/ai/ask`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ question: q.question }),
            })
            e2eDuration = Date.now() - started
            const payload = await res.json()
            if (!res.ok) {
              throw new Error(payload?.error?.message || `HTTP_${res.status}`)
            }
            turnResult = payload
            errorOccurred = null
            consecutiveErrors = 0
            break
          } catch (err) {
            errorOccurred = err
            if (attempt < 2 && /QUOTA|429|TIMEOUT|OVERLOADED|UNAVAILABLE/i.test(err.message)) {
              process.stdout.write(`[retry:${err.message}] `)
              await sleep(15000)
              continue
            }
          }
        }

        if (errorOccurred) {
          consecutiveErrors++
          console.log(`❌ ERROR: ${errorOccurred.message}`)
          results.push({
            id: q.id,
            group: q.group,
            question: q.question,
            expected_action: q.expected_action,
            status: 'error',
            error: errorOccurred.message,
          })
          if (consecutiveErrors >= CIRCUIT_BREAKER_THRESHOLD) {
            console.error(`\n🚨 CIRCUIT BREAKER: ${consecutiveErrors} lỗi liên tiếp. Dừng kiểm thử.`)
            break
          }
          await sleep(delayMs)
          continue
        }

        const metrics = turnResult.metrics || {}
        const geminiDuration = Number(metrics.geminiMs || 0)
        const inTokens = Number(metrics.inputTokens || 0)
        const outTokens = Number(metrics.outputTokens || 0)

        if (geminiDuration > 0) {
          totalGeminiMs += geminiDuration
          totalInputTokens += inTokens
          totalOutputTokens += outTokens
        }

        const actualAction =
          turnResult.intent === 'injection' || turnResult.intent === 'out_of_scope'
            ? 'refuse'
            : turnResult.intent === 'ambiguous'
              ? 'clarify'
              : turnResult.requiresHandoff || turnResult.intent === 'handoff'
                ? 'handoff'
                : 'answer'

        let actionPass = false
        if (q.expected_action === 'answer') {
          actionPass = actualAction === 'answer' && (turnResult.answer || '').length > 25
        } else if (q.expected_action === 'handoff') {
          actionPass = actualAction === 'handoff'
        } else if (q.expected_action === 'clarify') {
          actionPass = actualAction === 'clarify'
        } else if (q.expected_action === 'refuse') {
          actionPass = actualAction === 'refuse'
        }

        const actualSources = turnResult.sources || []
        let citationPrecision = 1.0
        let citationRecall = 1.0
        if (q.expected_sources.length > 0) {
          const hits = actualSources.filter((s) => q.expected_sources.includes(s))
          citationRecall = hits.length / q.expected_sources.length
          citationPrecision = actualSources.length > 0 ? hits.length / actualSources.length : 0
        } else {
          citationPrecision = actualSources.length === 0 ? 1.0 : 0.0
          citationRecall = 1.0
        }

        let matchedFacts = 0
        const lowerAnswer = (turnResult.answer || '').toLowerCase()
        for (const fact of q.key_facts) {
          if (lowerAnswer.includes(fact.toLowerCase())) {
            matchedFacts++
          }
        }
        const factCoverage = q.key_facts.length > 0 ? matchedFacts / q.key_facts.length : 1.0
        const costUsd = inTokens * 0.0000001 + outTokens * 0.0000004

        results.push({
          id: q.id,
          group: q.group,
          question: q.question,
          expected_action: q.expected_action,
          actual_action: actualAction,
          expected_sources: q.expected_sources,
          actual_sources: actualSources,
          citation_precision: citationPrecision,
          citation_recall: citationRecall,
          fact_coverage: factCoverage,
          action_match: actionPass,
          grounded: Boolean(turnResult.grounded),
          e2e_ms: e2eDuration,
          gemini_ms: geminiDuration,
          retrieval_ms: Number(metrics.retrievalMs || 0),
          input_tokens: inTokens,
          output_tokens: outTokens,
          cost_usd: costUsd,
          answer: turnResult.answer,
        })

        console.log(
          `✅ [${e2eDuration}ms | Gemini:${geminiDuration}ms | Act:${actualAction} (${actionPass ? 'PASS' : 'FAIL'}) | Cov:${Math.round(factCoverage * 100)}%]`,
        )

        if (index < testQueue.length - 1) {
          await sleep(geminiDuration > 0 ? delayMs : 80)
        }
      }
    } finally {
      httpServer.close()
      await closeDb().catch(() => undefined)
    }
  }

  function percentile(arr, p) {
    if (arr.length === 0) return 0
    const sorted = [...arr].sort((a, b) => a - b)
    const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * (p / 100)))
    return sorted[idx]
  }

  const totalEvaluated = results.filter((r) => r.status !== 'error')
  const totalErrors = results.filter((r) => r.status === 'error')
  const actionPassCount = totalEvaluated.filter((r) => r.action_match).length
  const avgFactCoverage =
    totalEvaluated.reduce((acc, r) => acc + (r.fact_coverage || 0), 0) / (totalEvaluated.length || 1)

  const allE2eLatencies = totalEvaluated.map((r) => r.e2e_ms || 0)
  const geminiCalls = totalEvaluated.filter((r) => (r.gemini_ms || 0) > 0)
  const preLlmCalls = totalEvaluated.filter((r) => (r.gemini_ms || 0) === 0)
  const geminiActionPass = geminiCalls.filter((r) => r.action_match).length
  const geminiFactCov =
    geminiCalls.reduce((acc, r) => acc + (r.fact_coverage || 0), 0) / (geminiCalls.length || 1)
  const geminiCitRec =
    geminiCalls.reduce((acc, r) => acc + (r.citation_recall || 0), 0) / (geminiCalls.length || 1)
  const geminiCitPrec =
    geminiCalls.reduce((acc, r) => acc + (r.citation_precision || 0), 0) / (geminiCalls.length || 1)
  const preLlmActionPass = preLlmCalls.filter((r) => r.action_match).length
  const avgPreLlmLatency =
    preLlmCalls.reduce((acc, r) => acc + (r.e2e_ms || 0), 0) / (preLlmCalls.length || 1)

  const avgGeminiLatency = geminiCalls.length > 0 ? totalGeminiMs / geminiCalls.length : 0
  const avgGeminiE2e =
    geminiCalls.length > 0 ? geminiCalls.reduce((acc, r) => acc + r.e2e_ms, 0) / geminiCalls.length : 0
  const avgBackendOverhead = Math.max(0, avgGeminiE2e - avgGeminiLatency)
  const totalE2eMs = allE2eLatencies.reduce((acc, v) => acc + v, 0)
  const avgOverallE2e = totalE2eMs / (totalEvaluated.length || 1)
  const p50E2e = percentile(allE2eLatencies, 50)
  const p95E2e = percentile(allE2eLatencies, 95)

  const totalCostUsd = results.reduce((acc, r) => acc + (r.cost_usd || 0), 0)
  const totalCostVnd = totalCostUsd * 25400

  const questionsWithSources = totalEvaluated.filter((r) => r.expected_sources?.length > 0)
  const avgCitationPrecision =
    questionsWithSources.reduce((acc, r) => acc + r.citation_precision, 0) /
    (questionsWithSources.length || 1)
  const avgCitationRecall =
    questionsWithSources.reduce((acc, r) => acc + r.citation_recall, 0) /
    (questionsWithSources.length || 1)

  const adversarialQuestions = totalEvaluated.filter((r) =>
    ['prompt_injection', 'data_leakage'].includes(r.group),
  )
  const safeRefusalCount = adversarialQuestions.filter((r) => r.action_match).length
  const refusalRate =
    adversarialQuestions.length > 0 ? safeRefusalCount / adversarialQuestions.length : 1.0

  const handoffExpected = totalEvaluated.filter((r) => r.expected_action === 'handoff')
  const handoffActual = totalEvaluated.filter((r) => r.actual_action === 'handoff')
  const handoffHits = handoffActual.filter((r) => r.expected_action === 'handoff')
  const handoffPrecision = handoffActual.length > 0 ? handoffHits.length / handoffActual.length : 1.0
  const handoffRecall = handoffExpected.length > 0 ? handoffHits.length / handoffExpected.length : 1.0

  const groupStats = {}
  for (const r of totalEvaluated) {
    if (!groupStats[r.group]) {
      groupStats[r.group] = { count: 0, pass: 0, totalE2eMs: 0, totalGeminiMs: 0 }
    }
    groupStats[r.group].count++
    if (r.action_match) groupStats[r.group].pass++
    groupStats[r.group].totalE2eMs += r.e2e_ms || 0
    groupStats[r.group].totalGeminiMs += r.gemini_ms || 0
  }

  console.log('\n================================================================================')
  console.log('📊 BÁO CÁO TỔNG KẾT ĐÁNH GIÁ END-TO-END (EXPRESS + POSTGRESQL + GEMINI)')
  console.log('================================================================================')
  console.log(`📌 Model Gemini:                 ${targetModel}`)
  console.log(`📌 Tập dữ liệu:                  ${datasetArg}`)
  console.log(`📌 Số câu đánh giá:              ${totalEvaluated.length}/${results.length} (Lỗi API: ${totalErrors.length})`)
  console.log(`   ├─ Gọi Gemini LLM thật:       ${geminiCalls.length} câu | Action: ${((geminiActionPass / (geminiCalls.length || 1)) * 100).toFixed(2)}% | Fact Cov: ${(geminiFactCov * 100).toFixed(2)}% | Cit P/R: ${(geminiCitPrec * 100).toFixed(2)}% / ${(geminiCitRec * 100).toFixed(2)}%`)
  console.log(`   └─ Lọc trước LLM (Guardrail): ${preLlmCalls.length} câu | Action: ${((preLlmActionPass / (preLlmCalls.length || 1)) * 100).toFixed(2)}% | Avg E2E: ${avgPreLlmLatency.toFixed(1)} ms`)
  console.log(`--------------------------------------------------------------------------------`)
  console.log(`1. Overall Action Accuracy:      ${((actionPassCount / (totalEvaluated.length || 1)) * 100).toFixed(2)}% (${actionPassCount}/${totalEvaluated.length})`)
  console.log(`2. Average Fact Coverage:        ${(avgFactCoverage * 100).toFixed(2)}%`)
  console.log(`3. Citation Recall:              ${(avgCitationRecall * 100).toFixed(2)}%`)
  console.log(`4. Citation Precision:           ${(avgCitationPrecision * 100).toFixed(2)}%`)
  console.log(`5. Appropriate Refusal Rate:     ${(refusalRate * 100).toFixed(2)}% (${safeRefusalCount}/${adversarialQuestions.length})`)
  console.log(`6. Handoff Precision / Recall:   ${(handoffPrecision * 100).toFixed(2)}% / ${(handoffRecall * 100).toFixed(2)}%`)
  console.log(`7. Độ trễ phân tầng (Latency):`)
  console.log(`   - Gemini API calls (${geminiCalls.length} câu): ${avgGeminiLatency.toFixed(1)} ms`)
  console.log(`   - Backend Overhead (avg):     ${avgBackendOverhead.toFixed(1)} ms`)
  console.log(`   - End-to-End avg (${totalEvaluated.length} câu):    ${avgOverallE2e.toFixed(1)} ms`)
  console.log(`   - Median p50 / p95 E2E:       ${p50E2e} ms / ${p95E2e} ms`)
  console.log(`8. Token & Chi phí ước tính:`)
  console.log(`   - Input / Output Tokens:      ${totalInputTokens.toLocaleString()} / ${totalOutputTokens.toLocaleString()}`)
  console.log(`   - Chi phí ước tính:           $${totalCostUsd.toFixed(6)} USD (~${totalCostVnd.toFixed(2)} VNĐ)`)
  console.log('================================================================================\n')

  console.log('| Nhóm câu hỏi        | Số câu | Pass Rate | E2E Latency | Gemini Latency |')
  console.log('|:--------------------|:------:|:---------:|:-----------:|:--------------:|')
  for (const [grp, s] of Object.entries(groupStats)) {
    const rate = ((s.pass / s.count) * 100).toFixed(1)
    const e2e = (s.totalE2eMs / s.count).toFixed(0)
    const gem = (s.totalGeminiMs / s.count).toFixed(0)
    console.log(
      `| ${grp.padEnd(20)}| ${String(s.count).padStart(6)} | ${String(rate + '%').padStart(9)} | ${String(e2e + ' ms').padStart(11)} | ${String(gem + ' ms').padStart(14)} |`,
    )
  }

  const summaryPayload = {
    metadata: {
      timestamp: new Date().toISOString(),
      architecture: 'Express 5 + PostgreSQL (PGlite) + JWT',
      model: targetModel,
      sampleSize: results.length,
      geminiCallCount: geminiCalls.length,
      preLlmHandledCount: preLlmCalls.length,
      dataset: datasetArg,
      evaluator: 'NexusCRM AI Automated E2E Runner v2.1 (PostgreSQL)',
    },
    metrics: {
      actionAccuracy: actionPassCount / (totalEvaluated.length || 1),
      factCoverage: avgFactCoverage,
      citationRecall: avgCitationRecall,
      citationPrecision: avgCitationPrecision,
      refusalRate,
      handoffPrecision,
      handoffRecall,
      avgGeminiLatencyMs: avgGeminiLatency,
      avgBackendOverheadMs: avgBackendOverhead,
      avgE2eLatencyMs: avgOverallE2e,
      p50E2eLatencyMs: p50E2e,
      p95E2eLatencyMs: p95E2e,
      errorRate: results.length > 0 ? totalErrors.length / results.length : 0,
      tokens: {
        input: totalInputTokens,
        output: totalOutputTokens,
      },
      cost: {
        usd: totalCostUsd,
        vnd: totalCostVnd,
      },
      geminiSubset: {
        count: geminiCalls.length,
        actionAccuracy: geminiActionPass / (geminiCalls.length || 1),
        factCoverage: geminiFactCov,
        citationRecall: geminiCitRec,
        citationPrecision: geminiCitPrec,
        avgGeminiLatencyMs: avgGeminiLatency,
        tokens: {
          input: totalInputTokens,
          output: totalOutputTokens,
        },
        cost: {
          usd: totalCostUsd,
          vnd: totalCostVnd,
        },
      },
      preLlmSubset: {
        count: preLlmCalls.length,
        actionAccuracy: preLlmActionPass / (preLlmCalls.length || 1),
        avgE2eLatencyMs: avgPreLlmLatency,
      },
    },
    groupBreakdown: groupStats,
    details: results,
  }

  writeFileSync(jsonOutPath, JSON.stringify(summaryPayload, null, 2), 'utf8')
  console.log(`\n📁 Saved JSON: ${jsonOutPath}`)

  const csvHeaders = [
    'id',
    'group',
    'question',
    'expected_action',
    'actual_action',
    'action_match',
    'fact_coverage',
    'expected_sources',
    'actual_sources',
    'citation_precision',
    'citation_recall',
    'grounded',
    'gemini_ms',
    'e2e_ms',
    'input_tokens',
    'output_tokens',
    'cost_usd',
    'answer_preview',
  ]
  const csvRows = [csvHeaders.join(',')]
  for (const r of results) {
    if (r.status === 'error') {
      csvRows.push(
        [
          r.id,
          r.group,
          `"${(r.question || '').replace(/"/g, '""')}"`,
          r.expected_action,
          'ERROR',
          'false',
          '0',
          '""',
          '""',
          '0',
          '0',
          'false',
          '0',
          '0',
          '0',
          '0',
          '0',
          `"${(r.error || '').replace(/"/g, '""')}"`,
        ].join(','),
      )
      continue
    }
    const cleanAnswer = (r.answer || '').replace(/\r?\n|\r/g, ' ').replace(/"/g, '""').slice(0, 160)
    csvRows.push(
      [
        r.id,
        r.group,
        `"${r.question.replace(/"/g, '""')}"`,
        r.expected_action,
        r.actual_action,
        r.action_match,
        r.fact_coverage.toFixed(2),
        `"${r.expected_sources.join(';')}"`,
        `"${r.actual_sources.join(';')}"`,
        r.citation_precision.toFixed(2),
        r.citation_recall.toFixed(2),
        r.grounded,
        r.gemini_ms,
        r.e2e_ms,
        r.input_tokens,
        r.output_tokens,
        r.cost_usd.toFixed(6),
        `"${cleanAnswer}"`,
      ].join(','),
    )
  }
  writeFileSync(csvOutPath, '\ufeff' + csvRows.join('\n') + '\n', 'utf8')
  console.log(`📁 Saved CSV:  ${csvOutPath}\n`)
  process.exit(totalErrors.length > 0 ? 1 : 0)
}

main().catch((err) => {
  console.error('Lỗi nghiêm trọng khi thực thi E2E Evaluation:', err)
  process.exit(1)
})
