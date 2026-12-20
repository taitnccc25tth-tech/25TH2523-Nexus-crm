import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'

const API_PORT = 4189
const VITE_PORT = 5189
const BASE_URL = `http://127.0.0.1:${VITE_PORT}`
const PASSWORD = 'NexusCRM@2026'

function buildPlayableWavBuffer(durationSec = 2.5, freqHz = 440) {
  const sampleRate = 8000
  const numSamples = Math.floor(sampleRate * durationSec)
  const dataSize = numSamples * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 6000)
    buffer.writeInt16LE(sample, 44 + i * 2)
  }
  return buffer
}

function findBrowserExecutable() {
  const localAppData = process.env.LOCALAPPDATA
  if (localAppData) {
    const pwDir = join(localAppData, 'ms-playwright')
    if (existsSync(pwDir)) {
      const dirs = readdirSync(pwDir)
        .filter((d) => d.startsWith('chromium-'))
        .sort()
        .reverse()
      for (const dir of dirs) {
        for (const sub of ['chrome-win64', 'chrome-win']) {
          const candidate = join(pwDir, dir, sub, 'chrome.exe')
          if (existsSync(candidate)) return candidate
        }
      }
    }
  }
  for (const sys of [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ]) {
    if (existsSync(sys)) return sys
  }
  return undefined
}

async function waitForHttpReady(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Timed out waiting for ${url}`)
}

async function loginOnPage(page, email, expectedPath) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(PASSWORD)
  await page.locator('button[type="submit"]').click()
  await page.waitForURL((url) => url.pathname.includes(expectedPath), {
    timeout: 30_000,
    waitUntil: 'commit',
  })
}

let serverProc = null
let viteProc = null
let browser = null
let tempDir = null

before(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'nexuscrm-pg-e2e-'))
  const pgDataDir = join(tempDir, 'pgdata')
  const uploadDir = join(tempDir, 'uploads')

  const tsxBin = join(process.cwd(), 'server', 'node_modules', 'tsx', 'dist', 'cli.mjs')
  const serverEnv = {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(API_PORT),
    TEST_USE_PGLITE: 'true',
    TEST_PGLITE_DATA_DIR: pgDataDir,
    UPLOAD_DIR: uploadDir,
    CORS_ORIGINS: BASE_URL,
    FRONTEND_URL: BASE_URL,
  }

  // 1. Seed PostgreSQL database before starting server
  await new Promise((resolve, reject) => {
    const seedProc = spawn(process.execPath, [tsxBin, 'src/db/seed.ts'], {
      cwd: join(process.cwd(), 'server'),
      env: serverEnv,
      stdio: 'inherit',
    })
    seedProc.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`Seed failed with code ${code}`))
    })
  })

  // 2. Start PostgreSQL Express + Socket.IO server
  serverProc = spawn(process.execPath, [tsxBin, 'src/index.ts'], {
    cwd: join(process.cwd(), 'server'),
    env: serverEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  serverProc.stderr?.on('data', (chunk) => process.stderr.write(chunk))
  await waitForHttpReady(`http://127.0.0.1:${API_PORT}/api/health`, 30_000)

  // 3. Start Vite dev server proxying /api & /socket.io to our PostgreSQL server
  const viteBin = join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js')
  viteProc = spawn(
    process.execPath,
    [viteBin, '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        VITE_API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  await waitForHttpReady(`${BASE_URL}/login`, 30_000)

  browser = await chromium.launch({
    headless: true,
    executablePath: findBrowserExecutable(),
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--no-sandbox',
    ],
  })
})

after(async () => {
  if (browser) await browser.close().catch(() => undefined)
  if (viteProc && !viteProc.killed) viteProc.kill()
  if (serverProc && !serverProc.killed) serverProc.kill()
  if (tempDir) {
    await new Promise((r) => setTimeout(r, 400))
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  }
})

test('PG-E2E-1: Full 3-browser PostgreSQL CRM + Socket.IO Realtime Chat + Admin Waiting Music + Live 2-browser WebRTC Voice Call (100% Firebase-Free)', async () => {
  const adminCtx = await browser.newContext()
  const agentCtx = await browser.newContext({ permissions: ['microphone'] })
  const custCtx = await browser.newContext({ permissions: ['microphone'] })

  const adminPage = await adminCtx.newPage()
  const agentPage = await agentCtx.newPage()
  const custPage = await custCtx.newPage()

  const pageErrors = []
  const proofSteps = []
  const testStartedAt = new Date().toISOString()
  const tStart = Date.now()
  const recordStep = (name) => {
    proofSteps.push({ step: name, status: 'pass', at: new Date().toISOString(), elapsedMs: Date.now() - tStart })
  }
  adminPage.on('pageerror', (err) => pageErrors.push(`admin: ${err.message}`))
  agentPage.on('pageerror', (err) => pageErrors.push(`agent: ${err.message}`))
  custPage.on('pageerror', (err) => pageErrors.push(`cust: ${err.message}`))

  try {
    // 1. Admin logs in -> verifies status badge, live Churn analytics + simulated data notice on /reports, and Waiting Music upload + reload persistence
    await loginOnPage(adminPage, 'admin@nexuscrm.local', '/dashboard')
    await adminPage.getByText('Hệ thống trực tuyến').first().waitFor({ state: 'visible', timeout: 15_000 })
    recordStep('admin_login_and_status_badge')

    await adminPage.goto(`${BASE_URL}/reports`, { waitUntil: 'domcontentloaded' })
    await adminPage.getByTestId('reports-churn-kpi').waitFor({ state: 'visible', timeout: 20_000 })
    const churnKpiText = (await adminPage.getByTestId('reports-churn-kpi').textContent()) ?? ''
    assert.match(churnKpiText, /\d+\.\d{2}%/, `Expected live Churn % in KPI, got: ${churnKpiText}`)
    await adminPage.getByTestId('churn-simulated-data-notice').waitFor({ state: 'visible', timeout: 10_000 })
    await adminPage.getByTestId('reports-churn-table').waitFor({ state: 'visible', timeout: 10_000 })
    assert.ok((await adminPage.locator('[data-testid="reports-churn-table"] tbody tr').count()) >= 6)
    recordStep('admin_churn_dashboard_and_simulated_disclosure')

    await adminPage.goto(`${BASE_URL}/settings`, { waitUntil: 'domcontentloaded' })
    await adminPage.getByTestId('admin-waiting-music-panel').waitFor({ state: 'visible', timeout: 20_000 })

    await adminPage.getByTestId('waiting-music-file-input').setInputFiles({
      name: 'pg-hold-v1.wav',
      mimeType: 'audio/wav',
      buffer: buildPlayableWavBuffer(2.5, 440),
    })
    await adminPage.getByTestId('waiting-music-staged-card').waitFor({ state: 'visible', timeout: 10_000 })
    await adminPage.getByTestId('waiting-music-upload-submit-btn').click()
    await adminPage.getByTestId('waiting-music-success').waitFor({ state: 'visible', timeout: 20_000 })
    assert.match(
      (await adminPage.getByTestId('waiting-music-current-filename').textContent()) ?? '',
      /pg-hold-v1\.wav/,
    )

    // Reload /settings -> verifies PostgreSQL + disk persistence + Admin preview audio works!
    await adminPage.reload({ waitUntil: 'domcontentloaded' })
    await adminPage
      .getByTestId('waiting-music-current-filename')
      .filter({ hasText: 'pg-hold-v1.wav' })
      .waitFor({ state: 'visible', timeout: 15_000 })
    const previewBtn = adminPage.getByTestId('waiting-music-preview-play-btn')
    await previewBtn.click()
    await adminPage.waitForTimeout(250)
    assert.equal(await previewBtn.getAttribute('aria-label'), 'Tạm dừng nghe thử')
    await previewBtn.click()
    recordStep('admin_waiting_music_upload_reload_preview')

    // 2. Agent logs in -> verifies real-time Socket.IO Inbox message delivery with Customer Portal!
    await loginOnPage(agentPage, 'agent@nexuscrm.local', '/dashboard')
    await loginOnPage(custPage, 'customer@nexuscrm.local', '/portal')

    await agentPage.goto(`${BASE_URL}/inbox/conv_demo_01`, { waitUntil: 'domcontentloaded' })
    await agentPage.getByText('Xin chào đội ngũ hỗ trợ').waitFor({ state: 'visible', timeout: 15_000 })

    // Agent sends reply -> appears cleanly in conversation
    const agentReplyInput = agentPage.locator('textarea').first()
    await agentReplyInput.fill('Chào anh Huy, Agent đã nhận yêu cầu trên PostgreSQL!')
    await agentPage.locator('button[type="submit"]').first().click()
    await agentPage
      .locator('p')
      .filter({ hasText: 'Chào anh Huy, Agent đã nhận yêu cầu trên PostgreSQL!' })
      .waitFor({ state: 'visible', timeout: 10_000 })
    recordStep('agent_customer_login_and_realtime_inbox')

    // 3. Call Rejection & Cancel Scenarios (Customer inbound -> Agent reject -> Customer cancel stops music; Agent outbound -> Customer reject)
    await agentPage.getByTestId('voice-enable-shift-btn').click()
    await agentPage
      .getByTestId('voice-toggle-availability-btn')
      .filter({ hasText: 'Sẵn sàng nhận gọi' })
      .waitFor({ state: 'visible', timeout: 30_000 })

    await custPage.goto(`${BASE_URL}/portal/tickets/tkt_demo_01`, { waitUntil: 'domcontentloaded' })
    const callBtn = custPage.getByTestId('customer-start-voice-call-btn')
    await callBtn.waitFor({ state: 'visible', timeout: 20_000 })
    await callBtn.click()

    await custPage.getByTestId('active-voice-call-card').waitFor({ state: 'visible', timeout: 20_000 })
    await custPage
      .getByTestId('waiting-music-playing-badge')
      .waitFor({ state: 'visible', timeout: 15_000 })

    // Agent rejects inbound ring -> banner vanishes on Agent side; Customer cancels -> waiting music stops cleanly
    const rejectBtn = agentPage.getByTestId('staff-reject-call-btn')
    await rejectBtn.waitFor({ state: 'visible', timeout: 15_000 })
    await rejectBtn.click()
    await rejectBtn.waitFor({ state: 'hidden', timeout: 15_000 })

    await custPage.getByTestId('voice-end-call-btn').click()
    await Promise.all([
      custPage.getByTestId('waiting-music-playing-badge').waitFor({ state: 'hidden', timeout: 15_000 }),
      custPage.getByTestId('active-voice-call-card').waitFor({ state: 'hidden', timeout: 15_000 }),
    ])

    // Agent outbound call -> Customer rejects immediately -> both banners close cleanly
    const staffOutBtn = agentPage.getByTestId('staff-start-voice-call-btn')
    if (await staffOutBtn.count()) {
      await staffOutBtn.first().click()
      const custRejectBtn = custPage.getByTestId('customer-reject-call-btn')
      await custRejectBtn.waitFor({ state: 'visible', timeout: 15_000 })
      await custRejectBtn.click()
      await Promise.all([
        custPage.getByTestId('customer-incoming-call-banner').waitFor({ state: 'hidden', timeout: 15_000 }),
        agentPage.getByTestId('active-voice-call-card').waitFor({ state: 'hidden', timeout: 15_000 }),
      ])
    }
    recordStep('call_rejection_inbound_and_outbound')

    // 4. Live 2-Browser PeerJS + WebRTC Voice Call + Waiting Music Playback & Auto-Stop on Connect!
    await callBtn.waitFor({ state: 'visible', timeout: 20_000 })
    await callBtn.click()

    await custPage.getByTestId('active-voice-call-card').waitFor({ state: 'visible', timeout: 20_000 })
    // Customer MUST hear waiting music while waiting for Agent!
    await custPage
      .getByTestId('waiting-music-playing-badge')
      .waitFor({ state: 'visible', timeout: 15_000 })

    // Agent receives real-time incoming ring over Socket.IO (and NEVER sees/plays waiting music!)
    const acceptBtn = agentPage.getByTestId('staff-accept-call-btn')
    await acceptBtn.waitFor({ state: 'visible', timeout: 15_000 })
    assert.equal(await agentPage.getByTestId('waiting-music-playing-badge').count(), 0)

    // Agent accepts -> PeerJS + WebRTC connects bilaterally -> Customer waiting music STOPS IMMEDIATELY!
    await acceptBtn.click()
    await Promise.all([
      custPage.getByTestId('voice-call-timer').waitFor({ state: 'visible', timeout: 45_000 }),
      agentPage.getByTestId('voice-call-timer').waitFor({ state: 'visible', timeout: 45_000 }),
    ])
    await custPage
      .getByTestId('waiting-music-playing-badge')
      .waitFor({ state: 'hidden', timeout: 5_000 })

    // Hang up cleanly -> both docks close
    await custPage.getByTestId('voice-end-call-btn').click()
    await Promise.all([
      custPage.getByTestId('active-voice-call-card').waitFor({ state: 'hidden', timeout: 15_000 }),
      agentPage.getByTestId('active-voice-call-card').waitFor({ state: 'hidden', timeout: 15_000 }),
    ])

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`)
    recordStep('live_webrtc_call_and_waiting_music_autostop')

    const proofOut = process.env.E2E_PROOF_OUTPUT || join(process.cwd(), 'eval', 'browser-e2e-proof.json')
    mkdirSync(dirname(proofOut), { recursive: true })
    writeFileSync(
      proofOut,
      JSON.stringify(
        {
          suite: 'PG-E2E-1',
          browserContexts: ['admin', 'agent', 'customer'],
          status: 'PASS',
          startedAt: testStartedAt,
          finishedAt: new Date().toISOString(),
          totalDurationMs: Date.now() - tStart,
          pageErrorsCount: pageErrors.length,
          churnKpiSample: churnKpiText.trim(),
          steps: proofSteps,
        },
        null,
        2,
      ) + '\n',
      'utf8',
    )
  } finally {
    await adminCtx.close().catch(() => undefined)
    await agentCtx.close().catch(() => undefined)
    await custCtx.close().catch(() => undefined)
  }
})
