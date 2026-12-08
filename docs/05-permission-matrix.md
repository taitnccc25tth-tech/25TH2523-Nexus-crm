# 05 — Ma trận phân quyền (RBAC & Data Scope)

## 1. Hệ thống vai trò

Mọi kiểm tra phân quyền được thực thi trên backend tại `server/src/auth/middleware.ts` bằng cách đọc trực tiếp trạng thái tài khoản từ bảng `users` trong PostgreSQL trên mỗi request.

| Vai trò | `isStaff` | `isManagerOrAdmin` | Phạm vi dữ liệu |
|---|---|---|---|
| `admin` | Có | Có | Toàn quyền hệ thống, khởi tạo user (không tạo thêm `admin` qua API), quản trị Nhạc chờ cuộc gọi |
| `manager` | Có | Có | Quản lý toàn bộ khách hàng, ticket, hội thoại, Knowledge Base và xem báo cáo |
| `agent` | Có | Không | Chỉ thao tác khách hàng được gán, ticket được gán/chưa gán, hội thoại được gán/chờ tiếp nhận và cuộc gọi trong phạm vi |
| `customer` | Không | Không | Bắt buộc có `customer_id`; chỉ truy cập hồ sơ, ticket, hội thoại và cuộc gọi của chính mình; ghi chú nội bộ được lọc ở tầng truy vấn SQL |

## 2. Ma trận phân quyền toàn bộ 68 REST API Endpoints

Ký hiệu: ✅ được phép · ❌ bị chặn (`403`) · ⚠️ được phép theo phạm vi sở hữu/phân công (`assert*Scope`) · 🌐 công khai/xác thực bằng token riêng.

### 2.1. Xác thực & Nhân sự (`server/src/routes/auth.ts`)

| Endpoint | Admin | Manager | Agent | Customer | Kiểm tra chính |
|---|:---:|:---:|:---:|:---:|---|
| `POST /api/auth/login` | 🌐 | 🌐 | 🌐 | 🌐 | Kiểm `bcryptjs` + `is_active = TRUE` |
| `GET /api/auth/me` | ✅ | ✅ | ✅ | ✅ | `requireAuth` (live PostgreSQL lookup) |
| `POST /api/auth/logout` | ✅ | ✅ | ✅ | ✅ | `requireAuth` |
| `POST /api/auth/forgot-password` | 🌐 | 🌐 | 🌐 | 🌐 | Sinh token SHA-256 (không tiết lộ email tồn tại) |
| `POST /api/auth/reset-password` | 🌐 | 🌐 | 🌐 | 🌐 | Xác thực token dùng 1 lần trong transaction |
| `GET /api/team/members` | ✅ | ✅ | ❌ | ❌ | `requireRole('admin', 'manager')` |
| `POST /api/team/provision` | ✅ | ❌ | ❌ | ❌ | `requireRole('admin')`, chỉ tạo `manager/agent/customer` |

### 2.2. Khách hàng & Vòng đời (`server/src/routes/customers.ts`)

| Endpoint | Admin | Manager | Agent | Customer | Kiểm tra chính |
|---|:---:|:---:|:---:|:---:|---|
| `GET /api/customers/staff` | ✅ | ✅ | ✅ | ❌ | Trả danh sách Agent đang hoạt động |
| `GET /api/customers` | ✅ | ✅ | ⚠️ | ❌ | Agent chỉ thấy khách hàng `assigned_agent_id = uid` |
| `GET /api/customers/:id` | ✅ | ✅ | ⚠️ | ⚠️ | `assertCustomerScope` |
| `GET /api/customers/:id/events` | ✅ | ✅ | ⚠️ | ❌ | Staff trong scope; chặn Customer |
| `POST /api/customers` | ✅ | ✅ | ⚠️ | ❌ | Agent chỉ được gán cho chính mình; kiểm trùng email |
| `PATCH /api/customers/:id` | ✅ | ✅ | ⚠️ | ❌ | `assertCustomerScope` + audit diff |
| `POST /api/customers/:id/transition` | ✅ | ✅ | ❌ | ❌ | Chuyển trạng thái vòng đời (Lead/Active/Suspended/Churned) |
| `POST /api/customers/:id/extend-trial` | ✅ | ✅ | ❌ | ❌ | Chỉ áp dụng cho `segment = 'trial'` & `status = 'lead'` |

### 2.3. Ticket & SLA (`server/src/routes/tickets.ts`)

| Endpoint | Admin | Manager | Agent | Customer | Kiểm tra chính |
|---|:---:|:---:|:---:|:---:|---|
| `GET /api/tickets` | ✅ | ✅ | ⚠️ | ⚠️ | Lọc theo `customer_id` hoặc `assigned_agent_id` |
| `POST /api/tickets` | ✅ | ✅ | ✅ | ⚠️ | Customer chỉ tạo cho mình, không gán agent, không dùng nguồn `chatbot` |
| `GET /api/tickets/:id` | ✅ | ✅ | ⚠️ | ⚠️ | Customer chỉ nhận comment `is_internal = FALSE`, `events = []` |
| `PATCH /api/tickets/:id` | ✅ | ✅ | ⚠️ | ❌ | Chỉ staff trong phạm vi |
| `POST /api/tickets/:id/status` | ✅ | ✅ | ⚠️ | ❌ | Kiểm transition; mở lại `resolved`/`closed` chỉ Manager/Admin |
| `POST /api/tickets/:id/assign` | ✅ | ✅ | ⚠️ | ❌ | Agent chỉ tự nhận/tự bỏ; kiểm `assertAssignableStaff` |
| `POST /api/tickets/:id/comments` | ✅ | ✅ | ⚠️ | ⚠️ | Chặn Customer tạo `isInternal = true` |

### 2.4. Hội thoại Realtime (`server/src/routes/conversations.ts`)

| Endpoint | Admin | Manager | Agent | Customer | Kiểm tra chính |
|---|:---:|:---:|:---:|:---:|---|
| `GET /api/conversations` | ✅ | ✅ | ⚠️ | ⚠️ | Agent xem được giao/chưa giao/`waiting_agent`; Customer chỉ xem của mình |
| `POST /api/conversations/ensure` | ✅ | ✅ | ✅ | ⚠️ | Customer chỉ mở hội thoại cho `customer_id` của mình |
| `GET /api/conversations/:id` | ✅ | ✅ | ⚠️ | ⚠️ | Customer chỉ đọc tin `is_internal = FALSE` |
| `POST /api/conversations/:id/messages` | ✅ | ✅ | ⚠️ | ⚠️ | Chặn gửi khi `closed`; chặn Customer gửi `isInternal = true` |
| `POST /api/conversations/:id/read` | ✅ | ✅ | ⚠️ | ⚠️ | Mọi bên thuộc phạm vi hội thoại |
| `POST /api/conversations/:id/escalate` | ✅ | ✅ | ⚠️ | ⚠️ | Customer yêu cầu hỗ trợ; Agent tự nhận; Manager/Admin gán staff bất kỳ |
| `POST /api/conversations/:id/close` | ✅ | ✅ | ⚠️ | ⚠️ | Mọi bên thuộc phạm vi hội thoại |
| `POST /api/conversations/:id/reopen` | ✅ | ✅ | ❌ | ❌ | Chỉ Manager/Admin |
| `POST /api/conversations/:id/participants` | ✅ | ✅ | ⚠️ | ❌ | Staff trong scope |
| `DELETE /api/conversations/:id/participants/:participantId` | ✅ | ✅ | ⚠️ | ❌ | Staff trong scope |

### 2.5. Tri thức, AI & Báo cáo (`knowledge.ts`, `ai.ts`, `dashboard.ts`)

| Endpoint | Admin | Manager | Agent | Customer | Kiểm tra chính |
|---|:---:|:---:|:---:|:---:|---|
| `GET /api/knowledge-articles` | ✅ | ✅ | ✅ | ⚠️ | Customer chỉ đọc bài `status = 'published'` |
| `POST / PATCH / POST archive` `/api/knowledge-articles` | ✅ | ✅ | ❌ | ❌ | Chỉ Manager/Admin + quét nội dung nghi prompt-injection |
| `POST /api/ai/ask` | ✅ | ✅ | ✅ | ✅ | Mọi tài khoản active + rate limit + scope hội thoại |
| `POST /api/ai/classify-ticket` | ✅ | ✅ | ✅ | ❌ | Staff + rate limit |
| `POST /api/ai/summarize-conversation` | ✅ | ✅ | ⚠️ | ❌ | Staff trong scope + loại trừ tin nhắn nội bộ |
| `POST /api/ai/handoff` | ✅ | ✅ | ⚠️ | ⚠️ | Phạm vi hội thoại + rate limit 5/phút |
| `POST /api/ai/feedback` | ✅ | ✅ | ✅ | ⚠️ | Customer chỉ đánh giá tin nhắn `sender_type = 'bot'` trong hội thoại của mình |
| `GET /api/dashboard/summary` | ✅ | ✅ | ⚠️ | ❌ | Staff; Agent chỉ nhận số liệu trong phạm vi |
| `GET /api/reports/summary` | ✅ | ✅ | ❌ | ❌ | Chỉ Manager/Admin |
| `GET /api/reports/churn` | ✅ | ✅ | ❌ | ❌ | Chỉ Manager/Admin; tính Strict Cohort, Compounded & Trial Drop-off |

### 2.6. Tổng đài Voice WebRTC (`server/src/routes/voice.ts`)

| Nhóm Endpoint | Admin | Manager | Agent | Customer | Kiểm tra chính |
|---|:---:|:---:|:---:|:---:|---|
| `GET /api/voice/state` | ✅ | ✅ | ✅ | ✅ | Customer chỉ nhận Tầng 1 (`voice_calls`); Staff nhận Tầng 2 (`voice_call_routing`) |
| `POST /api/voice/agent-lease`, `agent-availability`, `agent-heartbeat` | ✅ | ✅ | ✅ | ❌ | Chống trùng tab bằng `sessionId` lease & chống trùng `activePeerId` |
| `POST /api/voice/request-customer-call`, `accept-incoming-agent-call`, `customer-handshake-credentials` | ❌ | ❌ | ❌ | ✅ | Customer gọi theo `ticketId XOR conversationId`, rate limit 3/phút |
| `POST /api/voice/accept-customer-call`, `initiate-agent-call`, `agent-peer-credentials` | ✅ | ✅ | ✅ | ❌ | Yêu cầu lease hợp lệ; `privilegedOverride` chỉ dành cho Manager/Admin kèm lý do |
| `POST /api/voice/authorize-outgoing-peer-call`, `authorize-incoming-peer-connection`, `retry-handshake`, `confirm-connected`, `heartbeat`, `reject`, `end`, `trigger-direct-fallback` | ⚠️ | ⚠️ | ⚠️ | ⚠️ | Xác thực đúng vai trò tham gia cuộc gọi, `attemptId`, `peerId` và trạng thái hợp lệ trong transaction |

### 2.7. Quản trị & Phát Nhạc chờ (`server/src/routes/waitingMusic.ts`)

| Endpoint | Admin | Manager | Agent | Customer | Kiểm tra chính |
|---|:---:|:---:|:---:|:---:|---|
| `GET /api/waiting-music/admin` | ✅ | ❌ | ❌ | ❌ | Chỉ Admin; trả metadata đầy đủ + signed `previewUrl` |
| `POST /api/waiting-music/admin/upload` | ✅ | ❌ | ❌ | ❌ | Chỉ Admin; kiểm tra MIME, ext, dung lượng ≤ 10 MB, magic bytes và thời lượng nhị phân ≤ 5 phút (`music-metadata`) |
| `PATCH /api/waiting-music/admin/enabled` | ✅ | ❌ | ❌ | ❌ | Chỉ Admin; từ chối bật khi chưa có file nhạc hợp lệ |
| `DELETE /api/waiting-music/admin` | ✅ | ❌ | ❌ | ❌ | Chỉ Admin; tắt nhạc chờ, xóa metadata trước rồi mới xóa file trên ổ đĩa |
| `GET /api/waiting-music/active` | ❌ | ❌ | ❌ | ⚠️ | Chỉ Customer đang sở hữu cuộc gọi chờ (`requested/ringing/accepted/connecting`); không lộ `updatedBy` Admin UID |
| `GET /api/waiting-music/stream?token=...` | ⚠️ | ❌ | ❌ | ⚠️ | Xác thực JWT stream token ngắn hạn **và kiểm tra lại trạng thái DB trực tiếp** (Admin active hoặc Customer còn khóa cuộc gọi chờ) |

## 3. Phân phòng Realtime Socket.IO (`server/src/realtime/socket.ts`)

- Kết nối Socket.IO bắt buộc đính kèm JWT hợp lệ ở `handshake.auth.token` (hoặc header `Authorization`).
- Máy chủ tự động gán socket vào các phòng được cấp phép:
  - `user:<uid>`: mọi người dùng (nhận thông báo trạng thái cuộc gọi riêng).
  - `customer:<customerId>`: chỉ `customer` (nhận cập nhật hội thoại của mình).
  - `staff`: `admin`, `manager`, `agent`.
  - `managers`: `admin`, `manager`.
- Tham gia phòng hội thoại (`conversation:join`) luôn kiểm tra lại `assertConversationScope` trên PostgreSQL trước khi cho phép join.
