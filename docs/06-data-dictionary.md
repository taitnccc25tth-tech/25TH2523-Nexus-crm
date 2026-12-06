# 06 — Từ điển dữ liệu (PostgreSQL)

Tất cả cột thời gian đều dùng kiểu `TIMESTAMPTZ` (mặc định `NOW()` phía máy chủ PostgreSQL) và trả về API ở định dạng ISO-8601 UTC. Nguồn chân lý của lược đồ nằm tại `server/migrations/001_initial_schema.sql`.

## 1. `users` và `password_reset_tokens`

| Bảng / Cột | Kiểu SQL | Ràng buộc | Mô tả |
|---|---|---|---|
| `users.uid` | `TEXT` | `PRIMARY KEY` | Mã định danh người dùng (`usr_*`) |
| `users.display_name` | `TEXT` | `NOT NULL` | Tên hiển thị |
| `users.email` / `email_lower` | `TEXT` | `NOT NULL`, `email_lower UNIQUE` | Email gốc và email chữ thường chống trùng |
| `users.password_hash` | `TEXT` | `NOT NULL` | Chuỗi băm `bcryptjs` (không bao giờ trả ra API) |
| `users.role` | `TEXT` | `CHECK IN ('admin','manager','agent','customer')` | Vai trò phân quyền RBAC |
| `users.team_id` | `TEXT` | `NULL` nếu `customer` | Mã nhóm nhân sự |
| `users.customer_id` | `TEXT` | `NULL` nếu staff | Liên kết hồ sơ khách hàng cho vai trò `customer` |
| `users.is_active` | `BOOLEAN` | `DEFAULT TRUE` | `FALSE` sẽ chặn đăng nhập và vô hiệu JWT ngay lập tức |
| `users.last_sign_in_at`, `created_at`, `updated_at` | `TIMESTAMPTZ` | — | Dấu thời gian quản trị |
| `password_reset_tokens` | `token_hash (PK)`, `uid (FK)`, `expires_at`, `used_at`, `created_at` | `ON DELETE CASCADE` | Lưu bản băm SHA-256 của token đặt lại mật khẩu dùng 1 lần |

## 2. `customers` và `customer_events`

| Cột (`customers`) | Kiểu SQL | Ràng buộc / Ghi chú |
|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` (`cust_*`) |
| `full_name`, `email`, `phone`, `company` | `TEXT` | Thông tin liên hệ khách hàng |
| `tags` | `TEXT[]` | Mảng nhãn đã lọc trùng |
| `segment` | `TEXT` | `CHECK IN ('trial','standard','vip','enterprise')` |
| `assigned_agent_id` | `TEXT` | `FK -> users(uid) ON DELETE SET NULL` |
| `customer_status` | `TEXT` | `CHECK IN ('lead','active','suspended','churned')` |
| `activated_at`, `churned_at`, `subscription_end_at` | `TIMESTAMPTZ` | Mốc vòng đời phục vụ tính Churn Rate |
| `created_by`, `updated_by`, `created_at`, `updated_at` | `TEXT` / `TIMESTAMPTZ` | Dấu vết người tạo/cập nhật |

Bảng `customer_events`: `id (PK)`, `customer_id (FK CASCADE)`, `type` (`customer_created`, `customer_updated`, `customer_activated`, `customer_suspended`, `customer_resumed`, `customer_churned`, `customer_reactivated`, `trial_extended`), `actor_uid`, `summary`, `changes (JSONB)`, `effective_at`, `transition_reason`, `trial_extension_days`, `created_at`.

## 3. `ticket_counters`, `tickets`, `ticket_comments`, `ticket_events`

- `ticket_counters`: `year (INTEGER PK)`, `value (INTEGER)`, `updated_at (TIMESTAMPTZ)` — bộ đếm nguyên tử cấp mã `NX-{year}-{000001}`.
- `tickets`:
  - `id (PK)`, `ticket_number (UNIQUE)`, `customer_id (FK CASCADE)`, `subject`, `description`.
  - `category`: `general | billing | technical | account | other`.
  - `priority`: `low | normal | high | urgent` (SLA lần lượt 48h / 24h / 8h / 4h).
  - `status`: `new | in_progress | waiting_customer | resolved | closed`.
  - `assigned_agent_id (FK SET NULL)`, `source` (`portal | chatbot | email | phone | staff`), `conversation_id`, `created_by`.
  - `resolved_at`, `first_response_at`, `first_response_due_at (NOT NULL)`, `created_at`, `updated_at`.
- `ticket_comments`: `id (PK)`, `ticket_id (FK CASCADE)`, `author_uid`, `author_role`, `body`, `is_internal (BOOLEAN)`, `created_at`.
- `ticket_events`: `id (PK)`, `ticket_id (FK CASCADE)`, `type` (`ticket_created`, `ticket_updated`, `status_changed`, `assigned`, `unassigned`, `comment_added`, `internal_note_added`), `actor_uid`, `from_value`, `to_value`, `metadata (JSONB)`, `created_at`.

## 4. `conversations` và `conversation_messages`

- `conversations`: `id (PK)`, `customer_id (FK CASCADE)`, `participant_uids (TEXT[])`, `assigned_agent_id (FK SET NULL)`, `channel` (`web | portal | chatbot`), `status` (`bot | waiting_agent | assigned | closed`), `ticket_id (FK SET NULL)`, `unread_count`, `last_message_at`, `last_read_at`, `last_read_by`, `closed_at`, `closed_by`, `reopened_at`, `reopened_by`, `handoff_requested_at`, `handoff_requested_by`, `created_at`, `updated_at`.
- `conversation_messages`: `id (PK)`, `conversation_id (FK CASCADE)`, `sender_id`, `sender_type` (`customer | agent | bot | system`), `content`, `message_type` (`text | attachment | system`), `is_internal (BOOLEAN)`, `created_at`.

## 5. `knowledge_articles`, `ai_logs`, `ai_feedback`, `rate_limits`

- `knowledge_articles`: `id (PK)`, `title`, `content`, `category`, `keywords (TEXT[])`, `status` (`draft | published | archived`), `created_by`, `updated_by`, `created_at`, `updated_at`.
- `ai_logs`: `id (PK)`, `action`, `uid`, `status`, `model`, `duration_ms`, `input_tokens`, `output_tokens`, `error_code`, `conversation_id`, `source_ids (TEXT[])`, `intent`, `confidence`, `handoff_reason`, `question_length`, `created_at` (tuyệt đối không lưu nội dung prompt, câu trả lời hay API key).
- `ai_feedback`: `id (PK)`, `uid`, `log_id`, `message_id`, `conversation_id`, `helpful (BOOLEAN)`, `comment`, `created_at`.
- `rate_limits`: `key (PK)`, `uid`, `action`, `window_key (BIGINT)`, `count (INTEGER)`, `expire_at`, `updated_at`.

## 6. Nhóm bảng Tổng đài Voice Calling (8 bảng — Cô lập 3 tầng)

| Bảng | Tầng | Vai trò & các cột trọng tâm |
|---|---|---|
| `voice_calls` | Tầng 1 (Customer-safe) | `call_id (PK)`, `direction`, `customer_id`, `customer_uid`, `customer_display_name`, `ticket_id`, `conversation_id`, `customer_context (JSONB)`, `call_handler_display_name` (chỉ tên hiển thị, **không có Staff UID**), `status`, `routing_state`, `customer_media_confirmed`, `agent_media_confirmed`, `customer_media_metrics`, `agent_media_metrics`, các mốc timeout/heartbeat, `duration_seconds`, `end_reason` |
| `voice_call_routing` | Tầng 2 (Staff-only) | `call_id (PK/FK)`, `staff_context (JSONB)`, `call_status`, `routing_status` (`queued/ringing/assigned/closed`), `routing_version`, `priority_agent_id`, `eligible_agent_uids (TEXT[])`, `rejected_by_agent_uids (TEXT[])`, `call_handler_uid`, `accepted_via_privileged_override`, `override_reason`, `ended_by_uid` |
| `voice_call_handshakes` | Tầng 3 (Backend-only) | `call_id (PK/FK)`, `customer_peer_id`, `agent_peer_id`, `expected_caller_uid`, `expected_callee_uid`, `expected_caller_peer_id`, `expected_callee_peer_id`, `callee_session_id`, `current_attempt_number`, `max_attempts`, `current_attempt_id`, cờ `caller_authorized_*` / `callee_authorized_*`, `claimed_connection_id`, `consumed_attempt_ids`, `consumed_connection_ids`, `is_revoked` |
| `agent_call_status` | Điều phối Staff | `agent_uid (PK/FK)`, `display_name`, `is_accepting_calls`, `current_call_id`, `current_counterpart_customer_uid`, `availability_epoch`, `active_session_id`, `active_peer_id`, `lease_acquired_at`, `last_heartbeat_at`, `lease_expire_at` |
| `customer_call_status` | Khóa cuộc gọi Khách | `customer_uid (PK/FK)`, `customer_id`, `active_call_id`, `active_counterpart_agent_uid`, `updated_at` |
| `voice_call_audit_logs` | Kiểm toán | `log_id (PK)`, `action`, `call_id`, `actor_uid`, `actor_role`, `override_reason`, `previous_routing_status`, `ticket_id`, `conversation_id`, `created_at` |
| `used_customer_peer_ids` | Chống phát lại | `peer_id (PK)`, `owner_uid`, `call_id`, `created_at`, `expire_at` |
| `used_agent_peer_ids` | Chống phát lại | `peer_id (PK)`, `owner_uid`, `session_id`, `status` (`active/released`), `created_at`, `released_at`, `expire_at` |

## 7. `waiting_music_settings`

| Cột | Kiểu SQL | Mô tả |
|---|---|---|
| `id` | `TEXT PRIMARY KEY` | Mặc định cố định `'voice_waiting_music'` |
| `enabled` | `BOOLEAN NOT NULL DEFAULT FALSE` | Bật/tắt phát nhạc chờ phía khách hàng |
| `storage_path` | `TEXT` | Đường dẫn tương đối có phiên bản (`settings/voice/waiting-music/{versionId}/{safeName}`) |
| `original_file_name` | `TEXT` | Tên tệp gốc do Admin tải lên |
| `content_type` | `TEXT` | `audio/mpeg`, `audio/wav` hoặc `audio/ogg` |
| `size_bytes` | `BIGINT` | Kích thước tệp tính theo byte (≤ 10 MB) |
| `duration_seconds` | `DOUBLE PRECISION` | Thời lượng âm thanh theo giây (≤ 300s) |
| `version` | `INTEGER` | Số phiên bản tăng dần sau mỗi lần cập nhật/xóa |
| `updated_by` | `TEXT` | UID quản trị viên cập nhật gần nhất (chỉ trả về cho Admin, ẩn khỏi Customer) |
| `updated_at` | `TIMESTAMPTZ` | Thời điểm cập nhật phía máy chủ |
