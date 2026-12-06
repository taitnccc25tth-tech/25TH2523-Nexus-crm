# 03 — Use case và tác nhân

## 1. Tác nhân hệ thống

| Tác nhân | Mô tả | Cơ chế xác thực |
|---|---|---|
| **Admin** | Quản trị toàn hệ thống, tạo tài khoản nhân sự/khách hàng (trừ admin), quản lý Knowledge Base, cấu hình Nhạc chờ cuộc gọi, xem toàn bộ báo cáo | JWT hợp lệ + `users.role = 'admin'` và `is_active = TRUE` trong PostgreSQL |
| **Manager** | Quản lý khách hàng, chuyển trạng thái vòng đời khách hàng, phân công/mở lại ticket, quản lý hội thoại và Knowledge Base, xem báo cáo | JWT hợp lệ + `users.role = 'manager'` |
| **Agent** | Xử lý khách hàng/ticket/hội thoại trong phạm vi phụ trách, trực tổng đài nhận/gọi WebRTC, dùng AI Trợ lý nội bộ | JWT hợp lệ + `users.role = 'agent'` |
| **Customer** | Xem hồ sơ cá nhân, tạo/theo dõi ticket của mình, chat realtime với hỗ trợ/Chatbot AI, thực hiện cuộc gọi thoại WebRTC và nghe nhạc chờ | JWT hợp lệ + `users.role = 'customer'` + `customer_id IS NOT NULL` |
| **AI Assistant (Gemini)** | Trả lời theo ngữ cảnh Knowledge Base (Grounded RAG), phân loại ticket gợi ý, tóm tắt hội thoại | Chạy hoàn toàn phía backend (`server/src/ai/`) |
| **Voice Scheduler** | Tác vụ nền chạy định kỳ mỗi 2 giây xử lý fallback định tuyến 15s, hết hạn cuộc gọi, timeout handshake và lease nhân viên | Tác vụ nền trên tiến trình backend (`voiceScheduler.ts`) |

## 2. Danh sách Use Case

### UC-01: Đăng nhập, xác thực phiên và đặt lại mật khẩu
- **Endpoints:** `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`.
- **Luồng chính:** Xác minh mật khẩu bằng `bcryptjs`, cập nhật `last_sign_in_at`, cấp JWT session token. Khi quên mật khẩu, backend sinh token ngẫu nhiên, lưu bản băm SHA-256 vào `password_reset_tokens` (hiệu lực 1 giờ, dùng một lần trong SQL transaction `FOR UPDATE`).
- **Lỗi chuẩn:** `INVALID_CREDENTIALS`, `ACCOUNT_DISABLED`, `AUTHENTICATION_REQUIRED`, `RESET_TOKEN_INVALID_OR_EXPIRED`.

### UC-02: Admin khởi tạo tài khoản nhân sự & khách hàng
- **Endpoints:** `GET /api/team/members`, `POST /api/team/provision`.
- **Luồng chính:** Chỉ `admin` tạo mới tài khoản với vai trò `manager | agent | customer` (không cho phép tạo `admin` qua API). Ràng buộc `customer` không có `teamId`, nhân viên không có `customerId`. Tạo đồng thời bản ghi `users` và token đặt lại mật khẩu đầu tiên trong transaction.
- **Lỗi chuẩn:** `ROLE_NOT_AUTHORIZED`, `EMAIL_ALREADY_REGISTERED`, `INVALID_USER_PROFILE`.

### UC-03: Tạo và cập nhật hồ sơ khách hàng
- **Endpoints:** `GET /api/customers`, `GET /api/customers/staff`, `GET /api/customers/:id`, `GET /api/customers/:id/events`, `POST /api/customers`, `PATCH /api/customers/:id`.
- **Luồng chính:** Validate Zod, kiểm tra trùng email (yêu cầu `confirmDuplicate = true` nếu cố tình tạo bản ghi trùng), kiểm tra `assignedAgentId` là Agent đang hoạt động (`agent` chỉ được tự gán cho chính mình), tính danh sách trường thay đổi (`changes`) và ghi `customer_events` trong cùng transaction.
- **Lỗi chuẩn:** `AGENTS_MAY_ONLY_ASSIGN_THEMSELVES`, `ASSIGNED_AGENT_NOT_FOUND`, `CUSTOMER_OUT_OF_SCOPE`, `already-exists`.

### UC-04: Chuyển trạng thái vòng đời khách hàng & gia hạn dùng thử
- **Endpoints:** `POST /api/customers/:id/transition`, `POST /api/customers/:id/extend-trial`.
- **Luồng chính:** Chỉ `admin`/`manager` được chuyển `customer_status` (`lead` → `active` → `suspended`/`churned` → `active`), tự động cập nhật `activated_at` / `churned_at`, cấm khách hàng kích hoạt giữ phân khúc `trial`, và ghi sự kiện vào `customer_events` phục vụ phân tích Churn.
- **Lỗi chuẩn:** `INVALID_STATUS_TRANSITION`, `ACTIVATED_CUSTOMER_CANNOT_REMAIN_TRIAL`, `ONLY_ACTIVE_TRIALS_CAN_BE_EXTENDED`.

### UC-05: Tạo, cập nhật, gán và chuyển trạng thái Ticket
- **Endpoints:** `GET /api/tickets`, `POST /api/tickets`, `GET /api/tickets/:id`, `PATCH /api/tickets/:id`, `POST /api/tickets/:id/assign`, `POST /api/tickets/:id/status`.
- **Luồng chính:** Cấp số tuần tự `NX-YYYY-000001` từ `ticket_counters`, tính `first_response_due_at` theo SLA, kiểm soát bảng chuyển trạng thái hợp lệ, chỉ cho phép `manager`/`admin` mở lại ticket `resolved`/`closed`, và luôn ghi nhật ký `ticket_events`.
- **Lỗi chuẩn:** `CUSTOMER_CANNOT_CREATE_FOR_OTHERS`, `CUSTOMER_CANNOT_ASSIGN_AGENT`, `AGENT_CANNOT_ASSIGN_OTHERS`, `MANAGER_ROLE_REQUIRED_TO_REOPEN`, `INVALID_STATUS_TRANSITION`.

### UC-06: Bình luận công khai và ghi chú nội bộ trên Ticket
- **Endpoint:** `POST /api/tickets/:id/comments`.
- **Luồng chính:** Chặn `customer` đặt `isInternal = true`; bình luận công khai đầu tiên từ staff tự động thiết lập `first_response_at`; ghi sự kiện `comment_added` hoặc `internal_note_added`. Khi `customer` xem chi tiết ticket (`GET /api/tickets/:id`), backend lọc `is_internal = FALSE` và trả `events = []`.

### UC-07: Quản lý hội thoại & Chat Realtime qua Socket.IO
- **Endpoints:** `GET /api/conversations`, `POST /api/conversations/ensure`, `GET /api/conversations/:id`, `POST /api/conversations/:id/messages`, `POST /api/conversations/:id/read`, `POST /api/conversations/:id/escalate`, `POST /api/conversations/:id/close`, `POST /api/conversations/:id/reopen`, `POST/DELETE /api/conversations/:id/participants`.
- **Luồng chính:** Tin nhắn được lưu vào PostgreSQL trong transaction, cập nhật `unread_count` và trạng thái (`waiting_agent` → `assigned` khi staff phản hồi), sau đó máy chủ phát sự kiện thời gian thực `conversation:message`, `conversation:updated`, `conversations:changed` qua Socket.IO đúng phạm vi phòng.

### UC-08: Quản trị Kho tri thức (Knowledge Base)
- **Endpoints:** `GET /api/knowledge-articles`, `POST /api/knowledge-articles`, `PATCH /api/knowledge-articles/:id`, `POST /api/knowledge-articles/:id/archive`.
- **Luồng chính:** Chỉ `admin`/`manager` được tạo, sửa, lưu trữ bài viết; mọi nội dung lưu vào đều được quét `detectSuspiciousKBContent` để cảnh báo prompt-injection gián tiếp. `customer` chỉ đọc được bài có `status = 'published'`.

### UC-09: Trợ lý Chatbot AI (Grounded RAG), Chuyển nhân viên & Phản hồi
- **Endpoints:** `POST /api/ai/ask`, `POST /api/ai/handoff`, `POST /api/ai/feedback`.
- **Luồng chính:** Kiểm tra rate limit trên PostgreSQL → phân loại ý định (`injection`, `ambiguous`, `handoff`, `question`) → xếp hạng bài viết `published` → ghép ngữ cảnh tối đa 12.000 ký tự gọi Gemini → kiểm duyệt đầu ra (`validateAiOutput`) → ghi `ai_logs` và tự động nối tin nhắn bot vào hội thoại (nếu có `conversationId`). Khi khách bấm **Chuyển nhân viên**, `/api/ai/handoff` tự tạo ticket nguồn `chatbot` (nếu chưa có) và chuyển hội thoại sang `waiting_agent`.

### UC-10: Tiện ích AI cho nhân viên & Báo cáo vận hành
- **Endpoints:** `POST /api/ai/classify-ticket`, `POST /api/ai/summarize-conversation`, `GET /api/dashboard/summary`, `GET /api/reports/summary`.
- **Luồng chính:** Phân loại gợi ý `category`/`priority` bằng JSON schema của Gemini; tóm tắt tối đa 40 tin nhắn công khai gần nhất (loại trừ `is_internal = TRUE`); tổng hợp KPI và báo cáo trực tiếp từ SQL theo vai trò.

### UC-11: Tổng đài thoại WebRTC / PeerJS 2 chiều
- **Endpoints:** 18 endpoints dưới `/api/voice/*` kết hợp thông báo `voice:changed` qua Socket.IO.
- **Luồng chính:**
  - **Inbound (Khách → Nhân viên):** Khách bắt buộc gọi từ một Ticket hoặc Hội thoại hợp lệ (XOR). Hệ thống ưu tiên đổ chuông trực tiếp cho nhân viên phụ trách trong 15 giây (`direct`); nếu bận/offline/hết 15s sẽ tự fallback sang `broadcast` cho toàn bộ nhân viên đang bật trực và có lease hợp lệ.
  - **Outbound (Nhân viên → Khách):** Nhân viên có lease hợp lệ gọi ra cho khách từ Ticket/Hội thoại thuộc phạm vi.
  - **Xác thực 2 chiều & Kết nối thật:** Chỉ khi cả Caller (`/authorize-outgoing-peer-call`) và Callee (`/authorize-incoming-peer-connection`) vượt qua xác thực với đúng `callId`, `attemptId`, `peerId` và báo cáo luồng RTP thực tế (`/confirm-connected`), cuộc gọi mới chuyển sang trạng thái `connected`.

### UC-12: Quản trị và phát Nhạc chờ cuộc gọi (Call Waiting Music)
- **Endpoints:** `GET /api/waiting-music/admin`, `POST /api/waiting-music/admin/upload`, `PATCH /api/waiting-music/admin/enabled`, `DELETE /api/waiting-music/admin`, `GET /api/waiting-music/active`, `GET /api/waiting-music/stream`.
- **Luồng chính:**
  - **Phía Admin (`/settings`):** Tải lên/thay thế file âm thanh MP3/WAV/OGG (tối đa 10 MB, 5 phút). Backend kiểm tra MIME, đuôi file, kích thước, **magic bytes** nhị phân; ghi tệp phiên bản mới ra ổ đĩa trước, cập nhật metadata PostgreSQL trong transaction rồi mới dọn tệp cũ để không làm gián đoạn cấu hình đang chạy. Hỗ trợ nghe thử bằng signed URL, bật/tắt nhanh và xóa an toàn.
  - **Phía Khách hàng:** Khi khách gọi hỗ trợ và đang ở trạng thái chờ (`requested`, `ringing`, `accepted`, `connecting`), ứng dụng gọi `/api/waiting-music/active` nhận token stream ngắn hạn và phát nhạc chờ. Ngay khi cuộc gọi đạt `connected` hoặc bị hủy/từ chối/hết giờ/kết thúc, nhạc chờ dừng ngay lập tức. Không bao giờ phát nhạc chờ phía nhân viên.
