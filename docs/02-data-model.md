# 02 — Mô hình dữ liệu (PostgreSQL)

Cơ sở dữ liệu sử dụng **PostgreSQL** với lược đồ quan hệ chuẩn hóa được quản lý qua migration tại `server/migrations/001_initial_schema.sql` (tổng cộng **24 bảng**, gồm 23 bảng nghiệp vụ và bảng hệ thống `schema_migrations`). Mọi ràng buộc miền giá trị (`CHECK`), khóa ngoại (`FOREIGN KEY`) và chỉ mục (`INDEX`) đều được thực thi trực tiếp ở tầng cơ sở dữ liệu.

## 1. Sơ đồ thực thể liên kết (ERD)

```mermaid
erDiagram
  USERS ||--o{ PASSWORD_RESET_TOKENS : "uid"
  USERS ||--o{ CUSTOMERS : "assigned_agent_id"
  CUSTOMERS ||--o{ CUSTOMER_EVENTS : "customer_id"
  CUSTOMERS ||--o{ TICKETS : "customer_id"
  USERS ||--o{ TICKETS : "assigned_agent_id"
  TICKETS ||--o{ TICKET_COMMENTS : "ticket_id"
  TICKETS ||--o{ TICKET_EVENTS : "ticket_id"
  CUSTOMERS ||--o{ CONVERSATIONS : "customer_id"
  TICKETS o|--o{ CONVERSATIONS : "ticket_id"
  CONVERSATIONS ||--o{ CONVERSATION_MESSAGES : "conversation_id"
  CUSTOMERS ||--o{ VOICE_CALLS : "customer_id"
  USERS ||--o{ VOICE_CALLS : "customer_uid"
  VOICE_CALLS ||--|| VOICE_CALL_ROUTING : "call_id"
  VOICE_CALLS ||--|| VOICE_CALL_HANDSHAKES : "call_id"
  USERS ||--o| AGENT_CALL_STATUS : "agent_uid"
  USERS ||--o| CUSTOMER_CALL_STATUS : "customer_uid"
```

## 2. Phân nhóm 24 bảng PostgreSQL (23 bảng nghiệp vụ + 1 bảng hệ thống)

| Nhóm chức năng | Số bảng | Các bảng | Phạm vi truy cập |
|---|:---:|---|---|
| **Hệ thống & Xác thực** | 3 | `schema_migrations`, `users`, `password_reset_tokens` | Backend-only (`users` chỉ trả profile qua `/api/auth/me` hoặc `/api/team/members`) |
| **Khách hàng & Vòng đời** | 2 | `customers`, `customer_events` | Staff theo phạm vi phụ trách; Customer chỉ đọc hồ sơ của chính mình |
| **Ticket & SLA** | 4 | `ticket_counters`, `tickets`, `ticket_comments`, `ticket_events` | `ticket_counters` backend-only; Customer bị lọc `is_internal = FALSE` và không xem `ticket_events` |
| **Hội thoại Realtime** | 2 | `conversations`, `conversation_messages` | Đọc/ghi qua REST API, phát sự kiện qua Socket.IO phân phòng RBAC |
| **Tri thức & AI** | 4 | `knowledge_articles`, `ai_logs`, `ai_feedback`, `rate_limits` | Customer chỉ đọc bài `published`; `ai_logs`, `ai_feedback`, `rate_limits` backend-only |
| **Tổng đài Voice (3 tầng)** | 8 | `voice_calls`, `voice_call_routing`, `voice_call_handshakes`, `agent_call_status`, `customer_call_status`, `voice_call_audit_logs`, `used_customer_peer_ids`, `used_agent_peer_ids` | Tầng 1 (`voice_calls`) an toàn cho Customer; Tầng 2 (`voice_call_routing`) chỉ Staff; Tầng 3 (`voice_call_handshakes`, audit, peer receipts) chỉ dùng nội bộ backend |
| **Cấu hình Nhạc chờ** | 1 | `waiting_music_settings` | Admin đọc/ghi đầy đủ metadata; Customer chỉ nhận bản rút gọn kèm signed stream URL khi đang có cuộc gọi chờ |

## 3. Các bất biến dữ liệu ở tầng SQL & Transaction

1. **Ràng buộc vai trò người dùng (`users_role_scope_check`):** Tài khoản `customer` bắt buộc `team_id IS NULL`; tài khoản nhân viên (`admin`, `manager`, `agent`) bắt buộc `customer_id IS NULL`. Email duy nhất không phân biệt hoa thường qua cột `email_lower UNIQUE`.
2. **Cấp số ticket nguyên tử (`ticket_counters`):** Sử dụng `INSERT ... ON CONFLICT (year) DO UPDATE SET value = ticket_counters.value + 1 RETURNING value` trong cùng SQL transaction khi tạo ticket để sinh mã `NX-{year}-{000001}` duy nhất.
3. **Tính SLA & thời điểm phản hồi đầu tiên:** `first_response_due_at` được tính theo độ ưu tiên (`urgent`: 4h, `high`: 8h, `normal`: 24h, `low`: 48h). `first_response_at` chỉ được ghi nhận khi staff chuyển sang `in_progress` lần đầu hoặc gửi bình luận công khai đầu tiên (`is_internal = FALSE`).
4. **Kiểm soát đồng thời cuộc gọi (`FOR UPDATE`):** Mọi chuyển trạng thái cuộc gọi đều khóa hàng (`SELECT ... FOR UPDATE`) đồng bộ cả `voice_calls`, `voice_call_routing`, `voice_call_handshakes`, `agent_call_status` và `customer_call_status` trong một transaction nguyên tử.
5. **Chống tái sử dụng Peer ID:** Các bảng `used_customer_peer_ids` và `used_agent_peer_ids` lưu biên nhận Peer ID theo khóa chính để chặn mạo danh hoặc phát lại phiên cũ.
6. **Bản ghi nhạc chờ đơn nhất (`waiting_music_settings`):** Khóa chính cố định `id = 'voice_waiting_music'`, tăng `version` tuần tự theo mỗi lần thay tệp hoặc xóa; không lưu dữ liệu nhị phân audio hay base64 trong PostgreSQL.

## 4. Chỉ mục (Indexes) trọng tâm

- `idx_users_role_active`, `idx_users_customer_id`: tăng tốc kiểm tra phân quyền và tìm Agent trực tuyến.
- `idx_customers_assigned_agent`, `idx_customers_email`, `idx_customers_status`: hỗ trợ lọc phạm vi Agent, kiểm tra trùng email và thống kê vòng đời/Churn.
- `idx_tickets_customer_created`, `idx_tickets_assigned_status`, `idx_tickets_status_created`: tối ưu phân trang ticket theo `created_at DESC`.
- `idx_conversations_customer`, `idx_conversations_assigned`, `idx_conversations_status`, `idx_conv_messages_conv_created`: tối ưu inbox và tải tin nhắn cũ hơn theo con trỏ thời gian.
- `idx_vcr_eligible_gin` (GIN index trên mảng `eligible_agent_uids`): tăng tốc truy vấn danh sách cuộc gọi đang đổ chuông cho từng Agent.
- `idx_rate_limits_expire`, `idx_ai_logs_created`: phục vụ giới hạn tần suất và đối soát nhật ký AI.

## 5. Vòng đời thực thể chính

- **Khách hàng (`customer_status`):** `lead` → `active` → `suspended` / `churned`; hỗ trợ `suspended` → `active`/`churned` và tái kích hoạt `churned` → `active` (khách hàng kích hoạt không thể giữ phân khúc `trial`).
- **Ticket (`status`):** `new` → `in_progress` / `waiting_customer` / `resolved` / `closed`; mở lại từ `resolved`/`closed` về `in_progress` yêu cầu quyền `manager` hoặc `admin`.
- **Hội thoại (`status`):** `bot` (kênh chatbot) hoặc `waiting_agent` (portal/web) → `assigned` khi nhân viên nhận/trả lời → `closed`; chỉ `manager`/`admin` được `reopen` về `waiting_agent`.
- **Cuộc gọi (`voice_calls.status`):** `requested` / `ringing` → `accepted` → `connecting` → `connected` → `ended` (hoặc kết thúc sớm ở `rejected`, `missed`, `expired`, `failed`).
