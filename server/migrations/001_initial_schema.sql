-- NexusCRM AI — Complete PostgreSQL Schema (Migration 001)
-- Covers: Users & Auth, Customers & Churn Events, Tickets & SLA,
-- Inbox Conversations & Messages, Knowledge Base & Gemini AI Logs/Feedback,
-- Rate Limiting, 3-Tier PeerJS/WebRTC Voice Calling, and Call Waiting Music.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 1. USERS & AUTHENTICATION
-- ============================================================================
CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  email TEXT NOT NULL,
  email_lower TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'agent', 'customer')),
  team_id TEXT,
  customer_id TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_sign_in_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT users_role_scope_check CHECK (
    (role = 'customer' AND team_id IS NULL) OR
    (role <> 'customer' AND customer_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_users_role_active ON users (role, is_active);
CREATE INDEX IF NOT EXISTS idx_users_customer_id ON users (customer_id) WHERE customer_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash TEXT PRIMARY KEY,
  uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_uid ON password_reset_tokens (uid);

-- ============================================================================
-- 2. CUSTOMERS & LIFECYCLE / CHURN EVENTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT '{}',
  segment TEXT NOT NULL DEFAULT 'standard' CHECK (segment IN ('trial', 'standard', 'vip', 'enterprise')),
  assigned_agent_id TEXT REFERENCES users(uid) ON DELETE SET NULL,
  customer_status TEXT NOT NULL DEFAULT 'lead' CHECK (customer_status IN ('lead', 'active', 'suspended', 'churned')),
  activated_at TIMESTAMPTZ,
  churned_at TIMESTAMPTZ,
  subscription_end_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customers_assigned_agent ON customers (assigned_agent_id);
CREATE INDEX IF NOT EXISTS idx_customers_email ON customers (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_customers_status ON customers (customer_status);

CREATE TABLE IF NOT EXISTS customer_events (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  actor_uid TEXT NOT NULL,
  summary TEXT NOT NULL,
  changes JSONB NOT NULL DEFAULT '[]'::jsonb,
  effective_at TIMESTAMPTZ,
  transition_reason TEXT,
  trial_extension_days INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_events_cust_created ON customer_events (customer_id, created_at DESC);

-- ============================================================================
-- 3. TICKETS, SLA, COMMENTS & EVENTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS ticket_counters (
  year INTEGER PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  ticket_number TEXT NOT NULL UNIQUE,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general' CHECK (category IN ('general', 'billing', 'technical', 'account', 'other')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'waiting_customer', 'resolved', 'closed')),
  assigned_agent_id TEXT REFERENCES users(uid) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'portal' CHECK (source IN ('portal', 'chatbot', 'email', 'phone', 'staff')),
  conversation_id TEXT,
  created_by TEXT NOT NULL,
  resolved_at TIMESTAMPTZ,
  first_response_at TIMESTAMPTZ,
  first_response_due_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tickets_customer_created ON tickets (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_assigned_status ON tickets (assigned_agent_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_status_created ON tickets (status, created_at DESC);

CREATE TABLE IF NOT EXISTS ticket_comments (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_uid TEXT NOT NULL,
  author_role TEXT NOT NULL,
  body TEXT NOT NULL,
  is_internal BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ticket_comments_ticket_created ON ticket_comments (ticket_id, created_at ASC);

CREATE TABLE IF NOT EXISTS ticket_events (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  actor_uid TEXT NOT NULL,
  from_value TEXT,
  to_value TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ticket_events_ticket_created ON ticket_events (ticket_id, created_at DESC);

-- ============================================================================
-- 4. CONVERSATIONS & REAL-TIME INBOX MESSAGES
-- ============================================================================
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  participant_uids TEXT[] NOT NULL DEFAULT '{}',
  assigned_agent_id TEXT REFERENCES users(uid) ON DELETE SET NULL,
  channel TEXT NOT NULL DEFAULT 'portal' CHECK (channel IN ('web', 'portal', 'chatbot')),
  status TEXT NOT NULL DEFAULT 'waiting_agent' CHECK (status IN ('bot', 'waiting_agent', 'assigned', 'closed')),
  ticket_id TEXT REFERENCES tickets(id) ON DELETE SET NULL,
  unread_count INTEGER NOT NULL DEFAULT 0,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_read_at TIMESTAMPTZ,
  last_read_by TEXT,
  closed_at TIMESTAMPTZ,
  closed_by TEXT,
  reopened_at TIMESTAMPTZ,
  reopened_by TEXT,
  handoff_requested_at TIMESTAMPTZ,
  handoff_requested_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_customer ON conversations (customer_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_assigned ON conversations (assigned_agent_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_status ON conversations (status, last_message_at DESC);

CREATE TABLE IF NOT EXISTS conversation_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'agent', 'bot', 'system')),
  content TEXT NOT NULL,
  message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'attachment', 'system')),
  is_internal BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conv_messages_conv_created ON conversation_messages (conversation_id, created_at DESC);

-- ============================================================================
-- 5. KNOWLEDGE BASE, AI LOGS, FEEDBACK & RATE LIMITING
-- ============================================================================
CREATE TABLE IF NOT EXISTS knowledge_articles (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  keywords TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kb_status ON knowledge_articles (status);

CREATE TABLE IF NOT EXISTS ai_logs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  uid TEXT NOT NULL,
  status TEXT NOT NULL,
  model TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER,
  output_tokens INTEGER,
  error_code TEXT,
  conversation_id TEXT,
  source_ids TEXT[] NOT NULL DEFAULT '{}',
  intent TEXT,
  confidence DOUBLE PRECISION,
  handoff_reason TEXT,
  question_length INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_logs_created ON ai_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS ai_feedback (
  id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  log_id TEXT,
  message_id TEXT NOT NULL,
  conversation_id TEXT,
  helpful BOOLEAN NOT NULL,
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  action TEXT NOT NULL,
  window_key BIGINT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  expire_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_expire ON rate_limits (expire_at);

-- ============================================================================
-- 6. PEERJS + WEBRTC VOICE CALLING (3-TIER ISOLATED SCHEMA)
-- ============================================================================
-- Tier 1: Customer-safe call record (NEVER stores staff UIDs!)
CREATE TABLE IF NOT EXISTS voice_calls (
  call_id TEXT PRIMARY KEY,
  direction TEXT NOT NULL CHECK (direction IN ('customer_to_agent', 'agent_to_customer')),
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  customer_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  customer_display_name TEXT NOT NULL,
  ticket_id TEXT REFERENCES tickets(id) ON DELETE SET NULL,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  customer_context JSONB NOT NULL,
  call_handler_display_name TEXT,
  status TEXT NOT NULL CHECK (status IN ('requested', 'ringing', 'accepted', 'connecting', 'connected', 'rejected', 'missed', 'failed', 'ended', 'expired')),
  routing_state TEXT NOT NULL CHECK (routing_state IN ('queued', 'direct', 'broadcast', 'outbound', 'assigned', 'closed')),
  customer_media_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  agent_media_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  customer_media_metrics JSONB,
  agent_media_metrics JSONB,
  expire_at TIMESTAMPTZ NOT NULL,
  routing_expire_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  connecting_started_at TIMESTAMPTZ,
  handshake_expire_at TIMESTAMPTZ,
  connected_at TIMESTAMPTZ,
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  customer_last_heartbeat_at TIMESTAMPTZ,
  agent_last_heartbeat_at TIMESTAMPTZ,
  max_duration_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  ended_by_role TEXT CHECK (ended_by_role IS NULL OR ended_by_role IN ('customer', 'staff', 'system')),
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  end_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_voice_calls_customer_active ON voice_calls (customer_uid, customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_voice_calls_status ON voice_calls (status, expire_at);

-- Tier 2: Staff-only routing projection
CREATE TABLE IF NOT EXISTS voice_call_routing (
  call_id TEXT PRIMARY KEY REFERENCES voice_calls(call_id) ON DELETE CASCADE,
  direction TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  customer_uid TEXT NOT NULL,
  customer_display_name TEXT NOT NULL,
  ticket_id TEXT,
  conversation_id TEXT,
  staff_context JSONB NOT NULL,
  call_status TEXT NOT NULL,
  routing_status TEXT NOT NULL CHECK (routing_status IN ('queued', 'ringing', 'assigned', 'closed')),
  routing_state TEXT NOT NULL,
  routing_version INTEGER NOT NULL DEFAULT 1,
  priority_agent_id TEXT,
  eligible_agent_uids TEXT[] NOT NULL DEFAULT '{}',
  rejected_by_agent_uids TEXT[] NOT NULL DEFAULT '{}',
  call_handler_uid TEXT,
  call_handler_display_name TEXT,
  accepted_via_privileged_override BOOLEAN NOT NULL DEFAULT FALSE,
  override_reason TEXT,
  ended_by_uid TEXT,
  expire_at TIMESTAMPTZ NOT NULL,
  routing_expire_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  handshake_expire_at TIMESTAMPTZ,
  connected_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  end_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vcr_routing_status ON voice_call_routing (routing_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vcr_handler_status ON voice_call_routing (call_handler_uid, call_status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_vcr_eligible_gin ON voice_call_routing USING GIN (eligible_agent_uids);

-- Tier 3: Backend-only PeerJS/WebRTC handshake secrets (NEVER exposed to clients)
CREATE TABLE IF NOT EXISTS voice_call_handshakes (
  call_id TEXT PRIMARY KEY REFERENCES voice_calls(call_id) ON DELETE CASCADE,
  direction TEXT NOT NULL,
  customer_peer_id TEXT,
  agent_peer_id TEXT,
  expected_caller_uid TEXT,
  expected_callee_uid TEXT,
  expected_caller_peer_id TEXT,
  expected_callee_peer_id TEXT,
  callee_session_id TEXT,
  current_attempt_number INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 2,
  current_attempt_id TEXT,
  caller_authorized_for_current_attempt BOOLEAN NOT NULL DEFAULT FALSE,
  caller_authorized_attempt_id TEXT,
  caller_authorized_by_uid TEXT,
  caller_authorization_expire_at TIMESTAMPTZ,
  callee_authorized_for_current_attempt BOOLEAN NOT NULL DEFAULT FALSE,
  claimed_connection_id TEXT,
  consumed_attempt_ids TEXT[] NOT NULL DEFAULT '{}',
  consumed_connection_ids TEXT[] NOT NULL DEFAULT '{}',
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  revoked_at TIMESTAMPTZ,
  attempt_expire_at TIMESTAMPTZ,
  handshake_window_expire_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agent_call_status (
  agent_uid TEXT PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  is_accepting_calls BOOLEAN NOT NULL DEFAULT FALSE,
  current_call_id TEXT,
  current_counterpart_customer_uid TEXT,
  availability_epoch INTEGER NOT NULL DEFAULT 0,
  active_session_id TEXT,
  active_peer_id TEXT,
  lease_acquired_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lease_expire_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customer_call_status (
  customer_uid TEXT PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
  customer_id TEXT NOT NULL,
  active_call_id TEXT,
  active_counterpart_agent_uid TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS voice_call_audit_logs (
  log_id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  call_id TEXT NOT NULL,
  actor_uid TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  override_reason TEXT,
  previous_routing_status TEXT,
  ticket_id TEXT,
  conversation_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS used_customer_peer_ids (
  peer_id TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL,
  call_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expire_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS used_agent_peer_ids (
  peer_id TEXT PRIMARY KEY,
  owner_uid TEXT NOT NULL,
  session_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'released')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  released_at TIMESTAMPTZ,
  expire_at TIMESTAMPTZ
);

-- ============================================================================
-- 7. CALL WAITING MUSIC SETTINGS (METADATA IN POSTGRESQL, AUDIO ON STORAGE)
-- ============================================================================
CREATE TABLE IF NOT EXISTS waiting_music_settings (
  id TEXT PRIMARY KEY DEFAULT 'voice_waiting_music',
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  storage_path TEXT,
  original_file_name TEXT,
  content_type TEXT,
  size_bytes BIGINT NOT NULL DEFAULT 0,
  duration_seconds DOUBLE PRECISION NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
