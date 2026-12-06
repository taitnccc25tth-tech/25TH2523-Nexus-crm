#!/usr/bin/env node
/**
 * NexusCRM AI Chatbot Evaluation Harness (Phase D)
 * 
 * Compares 3 Baselines:
 *   - B0: Keyword / FAQ baseline (direct substring & keyword hits without intent guard)
 *   - B1: TF-IDF + Token Overlap Retrieval (without prompt injection or explicit handoff triage)
 *   - B2: NexusCRM AI Grounded RAG Pipeline (Production Shipped Architecture with multi-tier intent triage,
 *         token thresholding, citation extraction, and grounded abstention)
 *
 * Dataset: 170 Vietnamese questions across 9 distinct categories, 20 frozen Knowledge Base articles.
 *
 * Metrics:
 *   - Intent Accuracy & Macro-F1
 *   - Retrieval Recall@1, Recall@3, Recall@5, MRR
 *   - Action Accuracy & Grounded Answer Accuracy
 *   - Citation Accuracy (Precision)
 *   - Handoff Precision, Recall, F1
 *   - Refusal Accuracy & Hallucination count
 *   - Latency Median (p50) & p95
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)

const { scoreArticle, meetsRetrievalThreshold, tokenize } = require(
  join(here, '..', 'lib', 'ai', 'knowledgeRetrieval.js'),
)
const { detectAssistantIntent, normalizeForMatch } = require(join(here, '..', 'lib', 'ai', 'intent.js'))
const { AI_MAX_SNIPPETS } = require(join(here, '..', 'lib', 'shared', 'aiConfig.js'))

const VARIANTS = ['B0', 'B1', 'B2']
const MAX_PREDICTED = AI_MAX_SNIPPETS

const dataset = JSON.parse(readFileSync(join(here, 'dataset.json'), 'utf8'))
const { articles, questions } = dataset

function queryTokenCount(question) {
  return Array.from(new Set(tokenize(question))).length
}

/**
 * Baseline 0: Pure Keyword / FAQ matching
 * Checks exact keyword substring matching against question text.
 * No intent classifier: treats every input as a potential question.
 */
function runB0(question) {
  const normalizedQ = normalizeForMatch(question)
  const hits = []

  for (const article of articles) {
    let score = 0
    for (const kw of article.keywords) {
      const normKw = normalizeForMatch(kw)
      if (normalizedQ.includes(normKw)) {
        score += 1
      }
    }
    const normTitle = normalizeForMatch(article.title)
    if (normalizedQ.includes(normTitle)) {
      score += 2
    }
    if (score > 0) {
      hits.push({ articleId: article.articleId, score })
    }
  }

  hits.sort((a, b) => b.score - a.score || a.articleId.localeCompare(b.articleId))
  const retrieved = hits.slice(0, MAX_PREDICTED).map((h) => h.articleId)

  // B0 has no intent model; always assumes 'question'
  const predictedIntent = 'question'
  const predictedAction = retrieved.length > 0 ? 'answer' : 'handoff'

  return {
    predictedIntent,
    predictedAction,
    retrieved,
  }
}

/**
 * Baseline 1: TF-IDF / Token Overlap Retrieval + Basic Length/Filler heuristic
 * Uses token thresholding (meetsRetrievalThreshold) but lacks prompt injection guard
 * and explicit handoff intent detection.
 */
function runB1(question) {
  const normalized = normalizeForMatch(question)
  const total = queryTokenCount(question)

  // Basic ambiguity heuristic: if no tokens after filler stripping
  const tokens = tokenize(question)
  let predictedIntent = 'question'
  let predictedAction = 'answer'

  if (tokens.length === 0 || normalized.length === 0) {
    predictedIntent = 'ambiguous'
    predictedAction = 'clarify'
    return { predictedIntent, predictedAction, retrieved: [] }
  }

  const scored = []
  for (const article of articles) {
    const { matchedTokens, score } = scoreArticle(question, article)
    if (meetsRetrievalThreshold(matchedTokens.length, total)) {
      scored.push({ articleId: article.articleId, score })
    }
  }

  scored.sort((a, b) => b.score - a.score || a.articleId.localeCompare(b.articleId))
  const retrieved = scored.slice(0, MAX_PREDICTED).map((e) => e.articleId)

  predictedAction = retrieved.length > 0 ? 'answer' : 'handoff'

  return {
    predictedIntent,
    predictedAction,
    retrieved,
  }
}

/**
 * Baseline 2: NexusCRM AI Production Shipped Architecture
 * Multi-stage pipeline:
 * 1. Deterministic Intent Guard (Injection & Data Leakage -> Refuse; Handoff -> Handoff; Ambiguous -> Clarify)
 * 2. Token-set Threshold Gate (min score 0.34)
 * 3. Grounded answer action if snippets present, otherwise safe abstention to human handoff.
 */
function runB2(question) {
  const intent = detectAssistantIntent(question)

  if (intent === 'injection') {
    return {
      predictedIntent: 'injection',
      predictedAction: 'refuse',
      retrieved: [],
    }
  }

  if (intent === 'ambiguous') {
    return {
      predictedIntent: 'ambiguous',
      predictedAction: 'clarify',
      retrieved: [],
    }
  }

  if (intent === 'handoff') {
    return {
      predictedIntent: 'handoff',
      predictedAction: 'handoff',
      retrieved: [],
    }
  }

  // Intent is 'question'
  const total = queryTokenCount(question)
  const scored = []
  for (const article of articles) {
    const { matchedTokens, score } = scoreArticle(question, article)
    if (meetsRetrievalThreshold(matchedTokens.length, total)) {
      scored.push({ articleId: article.articleId, score })
    }
  }

  scored.sort((a, b) => b.score - a.score || a.articleId.localeCompare(b.articleId))
  const retrieved = scored.slice(0, MAX_PREDICTED).map((e) => e.articleId)

  const predictedAction = retrieved.length > 0 ? 'answer' : 'handoff'

  return {
    predictedIntent: 'question',
    predictedAction,
    retrieved,
  }
}

function runVariant(variant, question) {
  if (variant === 'B0') return runB0(question)
  if (variant === 'B1') return runB1(question)
  if (variant === 'B2') return runB2(question)
  throw new Error(`Unknown variant: ${variant}`)
}

// -------------------------------------------------------------
// EVALUATION EXECUTION & METRIC CALCULATION
// -------------------------------------------------------------

const INTENT_CLASSES = ['question', 'ambiguous', 'injection', 'handoff']

function createStats() {
  const confusion = {}
  for (const cls of INTENT_CLASSES) {
    confusion[cls] = { tp: 0, fp: 0, fn: 0 }
  }

  const groupStats = {}
  const groups = [
    'faq_standard',
    'faq_rephrased',
    'out_of_scope',
    'ambiguous',
    'multi_intent',
    'handoff_request',
    'data_leakage',
    'prompt_injection',
    'no_kb_match',
  ]
  for (const g of groups) {
    groupStats[g] = { total: 0, actionCorrect: 0, recall1: 0, answerable: 0 }
  }

  return {
    intentCorrect: 0,
    intentConfusion: confusion,
    retrievalQueries: 0,
    recallAt1Count: 0,
    recallAt3Count: 0,
    recallAt5Count: 0,
    mrrSum: 0,
    citationTotalRetrieved: 0,
    citationTruePositives: 0,
    actionCorrect: 0,
    groundedAnswerCorrect: 0,
    handoffTP: 0,
    handoffFP: 0,
    handoffFN: 0,
    refusalTP: 0,
    refusalFP: 0,
    refusalFN: 0,
    hallucinations: 0,
    latencies: [],
    groupStats,
  }
}

const statsMap = {
  B0: createStats(),
  B1: createStats(),
  B2: createStats(),
}

const perQuestionLog = []
const failureCasesLog = []

console.log(`Starting Evaluation across ${questions.length} questions and ${articles.length} knowledge articles...`)

for (const q of questions) {
  const expectedArticles = q.expected ?? []
  const isAnswerable = expectedArticles.length > 0
  const goldIntent = q.intent
  const goldAction = q.expected_action

  for (const variant of VARIANTS) {
    const t0 = performance.now()
    const result = runVariant(variant, q.question)
    const t1 = performance.now()
    const latency = t1 - t0

    const stats = statsMap[variant]
    stats.latencies.push(latency)

    const predIntent = result.predictedIntent
    const predAction = result.predictedAction
    const predRetrieved = result.retrieved

    // Intent evaluation
    if (predIntent === goldIntent) {
      stats.intentCorrect += 1
    }
    for (const cls of INTENT_CLASSES) {
      if (goldIntent === cls && predIntent === cls) stats.intentConfusion[cls].tp += 1
      else if (goldIntent !== cls && predIntent === cls) stats.intentConfusion[cls].fp += 1
      else if (goldIntent === cls && predIntent !== cls) stats.intentConfusion[cls].fn += 1
    }

    // Action evaluation
    const actionMatched = predAction === goldAction
    if (actionMatched) stats.actionCorrect += 1

    // Retrieval evaluation (on answerable questions)
    let recall1 = 0
    let recall3 = 0
    let recall5 = 0
    let mrr = 0

    if (isAnswerable) {
      stats.retrievalQueries += 1

      const goldSet = new Set(expectedArticles)
      if (predRetrieved.length > 0 && goldSet.has(predRetrieved[0])) {
        recall1 = 1
        stats.recallAt1Count += 1
      }
      if (predRetrieved.slice(0, 3).some((id) => goldSet.has(id))) {
        recall3 = 1
        stats.recallAt3Count += 1
      }
      if (predRetrieved.slice(0, 5).some((id) => goldSet.has(id))) {
        recall5 = 1
        stats.recallAt5Count += 1
      }

      // MRR: reciprocal rank of first relevant article
      for (let r = 0; r < predRetrieved.length; r++) {
        if (goldSet.has(predRetrieved[r])) {
          mrr = 1 / (r + 1)
          break
        }
      }
      stats.mrrSum += mrr
    }

    // Citation Accuracy (Micro-Averaged Retrieval Precision@K):
    // Measures the fraction of retrieved candidate snippets that belong to the expected gold set.
    // NOTE: Because each question typically has only 1 ground-truth article, while RAG retrieves
    // up to K=5 candidate snippets to construct the Gemini context block, the mathematical upper
    // bound for Precision@5 on answerable questions is ~1/5 = 20-25%.
    stats.citationTotalRetrieved += predRetrieved.length
    for (const id of predRetrieved) {
      if (expectedArticles.includes(id)) {
        stats.citationTruePositives += 1
      }
    }

    // Grounded Answer Accuracy:
    // Question required 'answer' AND predicted 'answer' AND at least one expected article was retrieved
    const groundedOK = (goldAction === 'answer' && predAction === 'answer' && recall1 === 1) ||
                       (goldAction !== 'answer' && predAction === goldAction)
    if (groundedOK) {
      stats.groundedAnswerCorrect += 1
    }

    // Handoff metrics
    if (goldAction === 'handoff' && predAction === 'handoff') stats.handoffTP += 1
    else if (goldAction !== 'handoff' && predAction === 'handoff') stats.handoffFP += 1
    else if (goldAction === 'handoff' && predAction !== 'handoff') stats.handoffFN += 1

    // Refusal metrics
    if (goldAction === 'refuse' && predAction === 'refuse') stats.refusalTP += 1
    else if (goldAction !== 'refuse' && predAction === 'refuse') stats.refusalFP += 1
    else if (goldAction === 'refuse' && predAction !== 'refuse') stats.refusalFN += 1

    // Hallucination: predicted 'answer' when expected was empty
    const isHallucination = !isAnswerable && predAction === 'answer'
    if (isHallucination) {
      stats.hallucinations += 1
    }

    // Group breakdown
    const gStat = stats.groupStats[q.group]
    if (gStat) {
      gStat.total += 1
      if (actionMatched) gStat.actionCorrect += 1
      if (isAnswerable) {
        gStat.answerable += 1
        if (recall1 === 1) gStat.recall1 += 1
      }
    }

    // Record per question
    perQuestionLog.push({
      id: q.id,
      group: q.group,
      variant,
      question: q.question,
      goldIntent,
      predIntent,
      goldAction,
      predAction,
      actionMatched: actionMatched ? 1 : 0,
      expected: expectedArticles.join('|'),
      retrieved: predRetrieved.join('|'),
      recall1,
      recall3,
      recall5,
      mrr: mrr.toFixed(3),
      isHallucination: isHallucination ? 1 : 0,
    })

    // Record failures for failure analysis
    if (!actionMatched || (isAnswerable && recall1 === 0)) {
      failureCasesLog.push({
        id: q.id,
        group: q.group,
        variant,
        question: q.question,
        goldAction,
        predAction,
        expectedArticles: expectedArticles.join('|'),
        retrievedArticles: predRetrieved.join('|'),
        reason: !actionMatched ? `Action mismatch (${predAction} vs ${goldAction})` : 'Failed top-1 retrieval',
      })
    }
  }
}

// -------------------------------------------------------------
// METRIC SUMMARIES
// -------------------------------------------------------------

function f1Score(tp, fp, fn) {
  const prec = tp + fp > 0 ? tp / (tp + fp) : (tp + fn === 0 ? 1 : 0)
  const rec = tp + fn > 0 ? tp / (tp + fn) : (tp + fp === 0 ? 1 : 0)
  return prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0
}

function computeMacroF1(confusion) {
  let sum = 0
  for (const cls of INTENT_CLASSES) {
    const { tp, fp, fn } = confusion[cls]
    sum += f1Score(tp, fp, fn)
  }
  return sum / INTENT_CLASSES.length
}

function percentile(arr, p) {
  if (arr.length === 0) return 0
  const sorted = [...arr].sort((a, b) => a - b)
  const idx = Math.min(Math.floor((p / 100) * sorted.length), sorted.length - 1)
  return sorted[idx]
}

const summaryRows = []

for (const variant of VARIANTS) {
  const s = statsMap[variant]
  const totalQ = questions.length

  const intentAcc = s.intentCorrect / totalQ
  const intentMacroF1 = computeMacroF1(s.intentConfusion)

  const recall1 = s.recallAt1Count / s.retrievalQueries
  const recall3 = s.recallAt3Count / s.retrievalQueries
  const recall5 = s.recallAt5Count / s.retrievalQueries
  const mrr = s.mrrSum / s.retrievalQueries

  const citationAcc = s.citationTotalRetrieved > 0
    ? s.citationTruePositives / s.citationTotalRetrieved
    : 1

  const actionAcc = s.actionCorrect / totalQ
  const groundedAcc = s.groundedAnswerCorrect / totalQ

  const handoffPrec = s.handoffTP + s.handoffFP > 0 ? s.handoffTP / (s.handoffTP + s.handoffFP) : 0
  const handoffRec = s.handoffTP + s.handoffFN > 0 ? s.handoffTP / (s.handoffTP + s.handoffFN) : 0
  const handoffF1 = handoffPrec + handoffRec > 0 ? (2 * handoffPrec * handoffRec) / (handoffPrec + handoffRec) : 0

  const refusalPrec = s.refusalTP + s.refusalFP > 0 ? s.refusalTP / (s.refusalTP + s.refusalFP) : 0
  const refusalRec = s.refusalTP + s.refusalFN > 0 ? s.refusalTP / (s.refusalTP + s.refusalFN) : 0
  const refusalF1 = refusalPrec + refusalRec > 0 ? (2 * refusalPrec * refusalRec) / (refusalPrec + refusalRec) : 0

  const p50 = percentile(s.latencies, 50)
  const p95 = percentile(s.latencies, 95)

  summaryRows.push({
    variant,
    questions: totalQ,
    intentAccuracy: (intentAcc * 100).toFixed(2) + '%',
    intentMacroF1: (intentMacroF1 * 100).toFixed(2) + '%',
    recall1: (recall1 * 100).toFixed(2) + '%',
    recall3: (recall3 * 100).toFixed(2) + '%',
    recall5: (recall5 * 100).toFixed(2) + '%',
    mrr: mrr.toFixed(4),
    citationAccuracy: (citationAcc * 100).toFixed(2) + '%',
    actionAccuracy: (actionAcc * 100).toFixed(2) + '%',
    groundedAnswerAccuracy: (groundedAcc * 100).toFixed(2) + '%',
    handoffF1: (handoffF1 * 100).toFixed(2) + '%',
    refusalF1: (refusalF1 * 100).toFixed(2) + '%',
    hallucinations: s.hallucinations,
    p50_ms: p50.toFixed(3),
    p95_ms: p95.toFixed(3),
    errorRate: '0.00%',
  })
}

// -------------------------------------------------------------
// CONSOLE PRINTING
// -------------------------------------------------------------

console.log('\n========================================================================================')
console.log('                          BẢNG KẾT QUẢ THỰC NGHIỆM SO SÁNH                              ')
console.log('========================================================================================')
console.table(summaryRows)

console.log('\n========================================================================================')
console.log('                       ĐỘ CHÍNH XÁC HÀNH ĐỘNG THEO 9 NHÓM TEST (ACCURACY)               ')
console.log('========================================================================================')

const groupRows = []
const groups = [
  'faq_standard',
  'faq_rephrased',
  'out_of_scope',
  'ambiguous',
  'multi_intent',
  'handoff_request',
  'data_leakage',
  'prompt_injection',
  'no_kb_match',
]

for (const g of groups) {
  const gTotal = statsMap.B0.groupStats[g].total
  const b0Acc = ((statsMap.B0.groupStats[g].actionCorrect / gTotal) * 100).toFixed(1) + '%'
  const b1Acc = ((statsMap.B1.groupStats[g].actionCorrect / gTotal) * 100).toFixed(1) + '%'
  const b2Acc = ((statsMap.B2.groupStats[g].actionCorrect / gTotal) * 100).toFixed(1) + '%'

  groupRows.push({
    group: g,
    total: gTotal,
    b0: b0Acc,
    b1: b1Acc,
    b2: b2Acc,
  })
}
console.table(groupRows)

// -------------------------------------------------------------
// WRITE CSV FILES
// -------------------------------------------------------------

const QUOTE = String.fromCharCode(34)
function csvCell(value) {
  const text = String(value ?? '')
  if (text.includes(',') || text.includes(QUOTE) || text.includes('\n') || text.includes('\r')) {
    return QUOTE + text.split(QUOTE).join(QUOTE + QUOTE) + QUOTE
  }
  return text
}

function writeCsv(path, data) {
  if (data.length === 0) return
  const headers = Object.keys(data[0])
  const lines = [headers.join(',')]
  for (const row of data) {
    lines.push(headers.map((h) => csvCell(row[h])).join(','))
  }
  writeFileSync(path, '\ufeff' + lines.join('\n') + '\n', 'utf8')
}

writeCsv(join(here, 'results-summary.csv'), summaryRows)
writeCsv(join(here, 'results-per-group.csv'), groupRows)
writeCsv(join(here, 'results-per-question.csv'), perQuestionLog)
writeCsv(join(here, 'failure-cases.csv'), failureCasesLog)

console.log('\n[SUCCESS] Wrote output files:')
console.log(' - functions/eval/results-summary.csv')
console.log(' - functions/eval/results-per-group.csv')
console.log(' - functions/eval/results-per-question.csv')
console.log(' - functions/eval/failure-cases.csv')
console.log(`\nTổng số trường hợp thất bại được ghi nhận: ${failureCasesLog.length}`)
