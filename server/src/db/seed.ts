import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { hashPassword } from '../auth/jwt.js'
import { runMigrations } from './migrate.js'
import { closeDb, initDb, type DbBackend } from './pool.js'
import { computeFirstResponseDueAt } from '../routes/tickets.js'

export const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'NexusCRM@2026'

const HCM_OFFSET_MS = 7 * 60 * 60 * 1000

/**
 * Returns a UTC Date corresponding to day/hour in Asia/Ho_Chi_Minh (UTC+7),
 * `monthsBack` calendar months before `refNow`.
 */
function hcmMonthsAgoDate(refNow: Date, monthsBack: number, day: number, hourHcm = 10): Date {
  const hcm = new Date(refNow.getTime() + HCM_OFFSET_MS)
  const y = hcm.getUTCFullYear()
  const m = hcm.getUTCMonth() - monthsBack
  const targetUtcMs = Date.UTC(y, m, day, hourHcm, 0, 0) - HCM_OFFSET_MS
  if (monthsBack === 0) {
    const monthStartMs = Date.UTC(hcm.getUTCFullYear(), hcm.getUTCMonth(), 1, 0, 0, 0) - HCM_OFFSET_MS
    // Guarantee event falls inside (monthStart, refNow] even on day 1 of the month
    return new Date(Math.min(refNow.getTime(), Math.max(monthStartMs + 60_000, targetUtcMs)))
  }
  return new Date(targetUtcMs)
}

export async function seedDemoData(db?: DbBackend): Promise<void> {
  const conn = db ?? (await initDb())
  await runMigrations(conn)

  const passwordHash = await hashPassword(DEMO_PASSWORD)

  // 1. Seed Staff & Customer User Accounts
  const users = [
    {
      uid: 'usr_admin_demo',
      displayName: 'Quản trị viên NexusCRM',
      email: 'admin@nexuscrm.local',
      role: 'admin',
      teamId: 'team-core',
      customerId: null,
    },
    {
      uid: 'usr_manager_demo',
      displayName: 'Trưởng nhóm Hỗ trợ',
      email: 'manager@nexuscrm.local',
      role: 'manager',
      teamId: 'team-support',
      customerId: null,
    },
    {
      uid: 'usr_agent_demo',
      displayName: 'Nguyễn Minh An (Agent)',
      email: 'agent@nexuscrm.local',
      role: 'agent',
      teamId: 'team-support',
      customerId: null,
    },
    {
      uid: 'usr_customer_demo',
      displayName: 'Trần Gia Huy (Khách hàng)',
      email: 'customer@nexuscrm.local',
      role: 'customer',
      teamId: null,
      customerId: 'cust_demo_01',
    },
  ]

  for (const u of users) {
    await conn.query(
      `INSERT INTO users (uid, display_name, email, email_lower, password_hash, role, team_id, customer_id, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
       ON CONFLICT (uid) DO UPDATE SET
         display_name = EXCLUDED.display_name,
         role = EXCLUDED.role,
         team_id = EXCLUDED.team_id,
         customer_id = EXCLUDED.customer_id,
         is_active = TRUE`,
      [u.uid, u.displayName, u.email, u.email.toLowerCase(), passwordHash, u.role, u.teamId, u.customerId],
    )
  }

  // 2. Seed Core Demo Customers (kept untouched if already present)
  const now = new Date()
  await conn.query(
    `INSERT INTO customers (
       id, full_name, email, phone, company, tags, segment, assigned_agent_id,
       customer_status, activated_at, created_by, updated_by
     ) VALUES
       ('cust_demo_01', 'Công ty TNHH Công Nghệ Sao Việt', 'contact@saoviet.local', '0901234567',
        'Sao Việt Tech', ARRAY['vip','saas'], 'vip', 'usr_agent_demo', 'active', $1, 'usr_admin_demo', 'usr_admin_demo'),
       ('cust_demo_02', 'Cửa hàng Bán lẻ Minh Khang', 'billing@minhkhang.local', '0912345678',
        'Minh Khang Retail', ARRAY['trial'], 'trial', 'usr_agent_demo', 'lead', NULL, 'usr_admin_demo', 'usr_admin_demo')
     ON CONFLICT (id) DO NOTHING`,
    [now],
  )

  // 2b. Seed 16 Historical Customers & Lifecycle Events for Strict Cohort & Compounded Churn Analytics
  const historicalCustomers: Array<{
    id: string
    fullName: string
    email: string
    phone: string
    company: string
    tags: string[]
    segment: 'trial' | 'standard' | 'vip' | 'enterprise'
    status: 'lead' | 'active' | 'suspended' | 'churned'
    activatedAt: Date | null
    churnedAt: Date | null
    createdAt: Date
    events: Array<{
      id: string
      type: string
      summary: string
      effectiveAt: Date
      reason?: string | null
    }>
  }> = [
    // 8 paid active customers activated 6-7 months ago
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
      const id = `cust_hist_0${n}`
      const act = hcmMonthsAgoDate(now, n <= 4 ? 7 : 6, 4 + n)
      const segs = ['standard', 'vip', 'enterprise', 'standard'] as const
      return {
        id,
        fullName: `Doanh nghiệp Đối tác Số 0${n}`,
        email: `partner0${n}@nexuscrm-hist.local`,
        phone: `090200010${n}`,
        company: `Partner Corp 0${n}`,
        tags: ['cohort-base'],
        segment: segs[(n - 1) % segs.length],
        status: 'active' as const,
        activatedAt: act,
        churnedAt: null,
        createdAt: act,
        events: [
          {
            id: `cev_hist_${id}_act`,
            type: 'customer_activated',
            summary: `Kích hoạt gói trả phí cho ${id}.`,
            effectiveAt: act,
          },
        ],
      }
    }),
    // 3 paid churned customers (churned in months -4, -2, -1)
    {
      id: 'cust_hist_09',
      fullName: 'Công ty Vận tải Phương Nam',
      email: 'ops@phuongnam-hist.local',
      phone: '0902000109',
      company: 'Phương Nam Logistics',
      tags: ['logistics'],
      segment: 'standard',
      status: 'churned',
      activatedAt: hcmMonthsAgoDate(now, 6, 5),
      churnedAt: hcmMonthsAgoDate(now, 4, 15),
      createdAt: hcmMonthsAgoDate(now, 6, 5),
      events: [
        {
          id: 'cev_hist_09_act',
          type: 'customer_activated',
          summary: 'Kích hoạt gói Standard.',
          effectiveAt: hcmMonthsAgoDate(now, 6, 5),
        },
        {
          id: 'cev_hist_09_ch',
          type: 'customer_churned',
          summary: 'Khách hàng chủ động hủy gia hạn.',
          effectiveAt: hcmMonthsAgoDate(now, 4, 15),
          reason: 'voluntary',
        },
      ],
    },
    {
      id: 'cust_hist_10',
      fullName: 'Chuỗi Nhà thuốc An Tâm',
      email: 'finance@antam-hist.local',
      phone: '0902000110',
      company: 'An Tâm Pharma',
      tags: ['retail'],
      segment: 'vip',
      status: 'churned',
      activatedAt: hcmMonthsAgoDate(now, 6, 10),
      churnedAt: hcmMonthsAgoDate(now, 2, 18),
      createdAt: hcmMonthsAgoDate(now, 6, 10),
      events: [
        {
          id: 'cev_hist_10_act',
          type: 'customer_activated',
          summary: 'Kích hoạt gói VIP.',
          effectiveAt: hcmMonthsAgoDate(now, 6, 10),
        },
        {
          id: 'cev_hist_10_ch',
          type: 'customer_churned',
          summary: 'Gián đoạn thanh toán quá hạn.',
          effectiveAt: hcmMonthsAgoDate(now, 2, 18),
          reason: 'payment_failure',
        },
      ],
    },
    {
      id: 'cust_hist_11',
      fullName: 'Trung tâm Đào tạo Á Châu',
      email: 'admin@achau-hist.local',
      phone: '0902000111',
      company: 'Á Châu Edu',
      tags: ['education'],
      segment: 'standard',
      status: 'churned',
      activatedAt: hcmMonthsAgoDate(now, 5, 8),
      churnedAt: hcmMonthsAgoDate(now, 1, 20),
      createdAt: hcmMonthsAgoDate(now, 5, 8),
      events: [
        {
          id: 'cev_hist_11_act',
          type: 'customer_activated',
          summary: 'Kích hoạt gói Standard.',
          effectiveAt: hcmMonthsAgoDate(now, 5, 8),
        },
        {
          id: 'cev_hist_11_ch',
          type: 'customer_churned',
          summary: 'Hết hạn hợp đồng thường niên.',
          effectiveAt: hcmMonthsAgoDate(now, 1, 20),
          reason: 'contract_expired',
        },
      ],
    },
    // 1 reactivated customer: activated -6, churned -3, reactivated -1
    {
      id: 'cust_hist_12',
      fullName: 'Công ty Thương mại Đại Phát',
      email: 'contact@daiphat-hist.local',
      phone: '0902000112',
      company: 'Đại Phát Trading',
      tags: ['reactivated'],
      segment: 'vip',
      status: 'active',
      activatedAt: hcmMonthsAgoDate(now, 6, 15),
      churnedAt: null,
      createdAt: hcmMonthsAgoDate(now, 6, 15),
      events: [
        {
          id: 'cev_hist_12_act',
          type: 'customer_activated',
          summary: 'Kích hoạt gói VIP.',
          effectiveAt: hcmMonthsAgoDate(now, 6, 15),
        },
        {
          id: 'cev_hist_12_ch',
          type: 'customer_churned',
          summary: 'Tạm dừng hợp đồng tháng -3.',
          effectiveAt: hcmMonthsAgoDate(now, 3, 12),
          reason: 'voluntary',
        },
        {
          id: 'cev_hist_12_re',
          type: 'customer_reactivated',
          summary: 'Khách hàng quay lại gia hạn gói VIP.',
          effectiveAt: hcmMonthsAgoDate(now, 1, 10),
        },
      ],
    },
    // 1 suspended customer (still active interval in C_start, not churned)
    {
      id: 'cust_hist_13',
      fullName: 'Xưởng Cơ khí Tân Tiến',
      email: 'support@tantien-hist.local',
      phone: '0902000113',
      company: 'Tân Tiến Mech',
      tags: ['manufacturing'],
      segment: 'standard',
      status: 'suspended',
      activatedAt: hcmMonthsAgoDate(now, 5, 12),
      churnedAt: null,
      createdAt: hcmMonthsAgoDate(now, 5, 12),
      events: [
        {
          id: 'cev_hist_13_act',
          type: 'customer_activated',
          summary: 'Kích hoạt gói Standard.',
          effectiveAt: hcmMonthsAgoDate(now, 5, 12),
        },
        {
          id: 'cev_hist_13_susp',
          type: 'customer_suspended',
          summary: 'Tạm ngưng chờ gia hạn chu kỳ mới.',
          effectiveAt: hcmMonthsAgoDate(now, 2, 5),
        },
      ],
    },
    // 1 newly activated paid customer in the current month (anti-dilution test case)
    {
      id: 'cust_hist_14',
      fullName: 'Công ty Giải pháp Số Bình Minh',
      email: 'hello@binhminh-hist.local',
      phone: '0902000114',
      company: 'Bình Minh Digital',
      tags: ['new-this-month'],
      segment: 'enterprise',
      status: 'active',
      activatedAt: hcmMonthsAgoDate(now, 0, 1, 8),
      churnedAt: null,
      createdAt: hcmMonthsAgoDate(now, 0, 1, 8),
      events: [
        {
          id: 'cev_hist_14_act',
          type: 'customer_activated',
          summary: 'Khách hàng mới ký hợp đồng Enterprise trong kỳ hiện tại.',
          effectiveAt: hcmMonthsAgoDate(now, 0, 1, 8),
        },
      ],
    },
    // 2 unconverted expired trial leads (separated cleanly from paid churn)
    {
      id: 'cust_hist_15',
      fullName: 'Cửa hàng Thời trang Lavie (Trial)',
      email: 'trial15@lavie-hist.local',
      phone: '0902000115',
      company: 'Lavie Boutique',
      tags: ['trial-expired'],
      segment: 'trial',
      status: 'lead',
      activatedAt: null,
      churnedAt: null,
      createdAt: new Date(now.getTime() - 25 * 24 * 60 * 60 * 1000),
      events: [],
    },
    {
      id: 'cust_hist_16',
      fullName: 'Studio Thiết kế Kiến Việt (Trial)',
      email: 'trial16@kienviet-hist.local',
      phone: '0902000116',
      company: 'Kiến Việt Studio',
      tags: ['trial-expired'],
      segment: 'trial',
      status: 'lead',
      activatedAt: null,
      churnedAt: null,
      createdAt: new Date(now.getTime() - 35 * 24 * 60 * 60 * 1000),
      events: [],
    },
  ]

  for (const hc of historicalCustomers) {
    await conn.query(
      `INSERT INTO customers (
         id, full_name, email, phone, company, tags, segment, assigned_agent_id,
         customer_status, activated_at, churned_at, created_by, updated_by, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,'usr_agent_demo',$8,$9,$10,'usr_admin_demo','usr_admin_demo',$11,$11)
       ON CONFLICT (id) DO NOTHING`,
      [
        hc.id,
        hc.fullName,
        hc.email,
        hc.phone,
        hc.company,
        hc.tags,
        hc.segment,
        hc.status,
        hc.activatedAt,
        hc.churnedAt,
        hc.createdAt,
      ],
    )
    for (const ev of hc.events) {
      await conn.query(
        `INSERT INTO customer_events (
           id, customer_id, type, actor_uid, summary, effective_at, transition_reason, created_at
         ) VALUES ($1,$2,$3,'usr_admin_demo',$4,$5,$6,$5)
         ON CONFLICT (id) DO NOTHING`,
        [ev.id, hc.id, ev.type, ev.summary, ev.effectiveAt, ev.reason ?? null],
      )
    }
  }

  // 3. Seed Sample Ticket + Conversation
  await conn.query(
    `INSERT INTO ticket_counters (year, value) VALUES ($1, 1) ON CONFLICT (year) DO NOTHING`,
    [now.getUTCFullYear()],
  )

  await conn.query(
    `INSERT INTO tickets (
       id, ticket_number, customer_id, subject, description, category, priority,
       status, assigned_agent_id, source, conversation_id, created_by, first_response_due_at
     ) VALUES (
       'tkt_demo_01', $1, 'cust_demo_01',
       'Hỗ trợ cấu hình tổng đài WebRTC và phân quyền nhóm',
       'Khách hàng cần hướng dẫn thiết lập phân quyền nhân viên và kiểm thử cuộc gọi thoại trực tiếp trên portal.',
       'technical', 'high', 'in_progress', 'usr_agent_demo', 'portal', 'conv_demo_01',
       'usr_customer_demo', $2
     ) ON CONFLICT (id) DO NOTHING`,
    [`NX-${now.getUTCFullYear()}-000001`, computeFirstResponseDueAt('high', now)],
  )

  await conn.query(
    `INSERT INTO conversations (
       id, customer_id, participant_uids, assigned_agent_id, channel, status, ticket_id, unread_count
     ) VALUES (
       'conv_demo_01', 'cust_demo_01', ARRAY['usr_customer_demo','usr_agent_demo'],
       'usr_agent_demo', 'portal', 'assigned', 'tkt_demo_01', 0
     ) ON CONFLICT (id) DO NOTHING`,
  )

  await conn.query(
    `INSERT INTO conversation_messages (id, conversation_id, sender_id, sender_type, content, message_type, is_internal)
     VALUES (
       'msg_demo_01', 'conv_demo_01', 'usr_customer_demo', 'customer',
       'Xin chào đội ngũ hỗ trợ, mình cần hỗ trợ kiểm tra cuộc gọi thoại trên hệ thống.',
       'text', FALSE
     ) ON CONFLICT (id) DO NOTHING`,
  )

  // 4. Seed Published Knowledge Base Articles for AI Assistant grounding
  await conn.query(
    `INSERT INTO knowledge_articles (id, title, content, category, keywords, status, created_by, updated_by)
     VALUES
       ('kb_demo_01', 'Chính sách bảo hành và hỗ trợ kỹ thuật NexusCRM',
        'NexusCRM hỗ trợ kỹ thuật 24/7 cho gói Enterprise và từ 8:00 đến 22:00 (Thứ 2 - Chủ Nhật) cho gói Standard/VIP. Thời gian phản hồi SLA ban đầu: Khẩn cấp 4 giờ, Cao 8 giờ, Bình thường 24 giờ, Thấp 48 giờ.',
        'support', ARRAY['sla','ho tro','bao hanh','thoi gian phan hoi'], 'published', 'usr_admin_demo', 'usr_admin_demo'),
       ('kb_demo_02', 'Hướng dẫn đặt lại mật khẩu và bảo mật tài khoản',
        'Để đặt lại mật khẩu, truy cập màn hình Đăng nhập và chọn Quên mật khẩu, sau đó nhập email đã đăng ký. Liên kết khôi phục có hiệu lực trong 60 phút và chỉ sử dụng một lần.',
        'account', ARRAY['mat khau','quen mat khau','bao mat','tai khoan'], 'published', 'usr_admin_demo', 'usr_admin_demo')
     ON CONFLICT (id) DO NOTHING`,
  )
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  seedDemoData()
    .then(async () => {
      console.log('Seed completed! Demo accounts (password:', DEMO_PASSWORD, '):')
      console.log('  Admin:    admin@nexuscrm.local')
      console.log('  Manager:  manager@nexuscrm.local')
      console.log('  Agent:    agent@nexuscrm.local')
      console.log('  Customer: customer@nexuscrm.local')
      await closeDb()
    })
    .catch(async (err) => {
      console.error('Seed failed:', err)
      await closeDb().catch(() => undefined)
      process.exit(1)
    })
}
