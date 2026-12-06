import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { hashPassword } from '../auth/jwt.js'
import { runMigrations } from './migrate.js'
import { closeDb, initDb, type DbBackend } from './pool.js'
import { computeFirstResponseDueAt } from '../routes/tickets.js'

export const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'NexusCRM@2026'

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

  // 2. Seed Customers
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
