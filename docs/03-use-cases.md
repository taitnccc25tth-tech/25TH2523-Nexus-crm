# 03 — Use case và tác nhân

## 1. Tác nhân

| Tác nhân | Mô tả | Xác thực |
|---|---|---|
| Admin | Quản trị hệ thống, provision user (trừ admin), quản lý knowledge | Auth + `users.role = admin` |
| Manager | Quản lý ticket/conversation, mở lại ticket, xuất bản knowledge | Auth + role `manager` |
| Agent | Xử lý ticket/conversation trong scope được giao | Auth + role `agent` |
| Customer | Chỉ thấy dữ liệu của mình | Auth + role `customer` + `customerId` |
| Chatbot/AI | Trả lời có grounding, không phải tác nhân đăng nhập | Cloud Functions + Gemini |
| Operator | Bootstrap admin/backfill bằng ADC | Ngoài ứng dụng |

## 2. Use case

### UC-01 Đăng nhập và nạp hồ sơ
- **Tác nhân:** mọi role.
- **Luồng:** đăng nhập Email/Password → `getMyProfile` → `requireActiveProfile` kiểm tra Auth user, profile, email khớp, `isActive`.
- **Lỗi:** `AUTHENTICATION_REQUIRED`, `PROFILE_NOT_PROVISIONED`, `PROFILE_INVALID`, `ACCOUNT_DISABLED`, `PROFILE_AUTH_EMAIL_MISMATCH`.

### UC-02 Admin provision user
- **Luồng:** `provisionUser` → tạo Auth user → tạo `users/{uid}` → trả `passwordResetLink`.
- **Ràng buộc:** chỉ `manager|agent|customer`; customer không có `teamId`; staff không có `customerId`; lỗi giữa chừng thì xóa Auth + profile vừa tạo.
- **Lỗi:** `EMAIL_ALREADY_REGISTERED`, `USER_PROVISIONING_FAILED_CLEANUP_REQUIRED`.

### UC-03 Tạo khách hàng
- **Luồng:** `createCustomer` → chuẩn hóa email/tags → kiểm tra agent được giao active → batch create customer + event `customer_created`.
- **Ràng buộc:** agent chỉ gán chính mình.
- **Lỗi:** `ASSIGNED_AGENT_NOT_FOUND`, `AGENTS_MAY_ONLY_ASSIGN_THEMSELVES`.

### UC-04 Cập nhật khách hàng
- **Luồng:** `updateCustomer` → transaction đọc bản ghi → agent phải phụ trách customer → tính diff → update + event `customer_updated`.
- **Lỗi:** `CUSTOMER_NOT_FOUND`, `CUSTOMER_OUT_OF_SCOPE`; không đổi gì thì không ghi event.

### UC-05 Tạo ticket
- **Luồng:** validate Zod → kiểm tra role/scope → `assertCustomerExists` → cấp số `NX-{year}-{seq}` → tạo ticket `new` → event `ticket_created` (+ `assigned` nếu có).
- **Ràng buộc:** customer không gán agent; nguồn `chatbot` chỉ staff; `firstResponseDueAt` theo SLA; `assignedAgentId` (nếu có) phải là staff đang hoạt động (`assertAssignableStaff`).
- **Lỗi:** `CUSTOMER_CANNOT_CREATE_FOR_OTHERS`, `CUSTOMER_CANNOT_ASSIGN_AGENT`, `CUSTOMER_ID_REQUIRED`, `CHATBOT_SOURCE_REQUIRES_STAFF`, `AGENT_NOT_FOUND`, `ASSIGNEE_NOT_STAFF`, `ASSIGNEE_NOT_ACTIVE`.

### UC-06 Gán / bỏ gán ticket
- **Luồng:** `assignTicket` → kiểm tra scope → `assertAssignableStaff` (tồn tại, role staff, `isActive = true`) → update + event `assigned`/`unassigned`.
- **Lỗi:** `AGENT_CANNOT_ASSIGN_OTHERS`, `AGENT_CANNOT_UNASSIGN_OTHERS`, `AGENT_NOT_FOUND`, `ASSIGNEE_NOT_STAFF`, `ASSIGNEE_NOT_ACTIVE`.

### UC-07 Đổi trạng thái ticket
- **Luồng:** `changeTicketStatus` → kiểm tra transition → chặn customer → chặn agent mở lại ticket resolved/closed → set `resolvedAt`/`firstResponseAt` → event `status_changed`.
- **Lỗi:** `INVALID_STATUS_TRANSITION`, `CUSTOMER_CANNOT_CHANGE_STATUS`, `MANAGER_ROLE_REQUIRED_TO_REOPEN`.

### UC-08 Bình luận / ghi chú nội bộ
- **Luồng:** `addTicketComment` → customer không được `isInternal` → tạo comment → comment công khai đầu tiên của staff set `firstResponseAt` → event.
- **Lỗi:** `CUSTOMER_CANNOT_WRITE_INTERNAL_NOTE`.

### UC-09 Danh sách ticket
- **Luồng:** `listTickets` → agent luôn lọc `assignedAgentId = uid`; manager/admin lọc tùy chọn; `createdAt desc`, tối đa 50.
- **Lỗi:** `STAFF_ROLE_REQUIRED`, `TICKET_OUT_OF_SCOPE`.

### UC-10 Mở hội thoại
- **Luồng:** `ensureConversation` → customer chỉ mở cho `customerId` của mình → tìm conversation đang mở theo `customerId+channel` → tái sử dụng hoặc tạo mới (`bot` cho chatbot, `waiting_agent` cho kênh khác).
- **Lỗi:** `CUSTOMER_CANNOT_OPEN_FOR_OTHERS`, `CUSTOMER_NOT_FOUND`.

### UC-11 Gửi tin nhắn
- **Luồng:** `sendMessage` → chặn internal note cho customer → chặn conversation closed → ghi message với `senderId/senderType` từ profile → cập nhật `lastMessageAt`, `unreadCount`; staff trả lời thread `waiting_agent` nhận thread.
- **Lỗi:** `CONVERSATION_CLOSED`, `CUSTOMER_CANNOT_WRITE_INTERNAL_NOTE`.

### UC-12 Escalate / đóng / mở lại hội thoại
- **Escalate:** customer yêu cầu người thật (không gán agent); agent tự nhận; manager/admin gán staff bất kỳ.
- **Đóng:** người có quyền truy cập được đóng; idempotent nếu đã closed.
- **Mở lại:** chỉ manager/admin, về `waiting_agent`.
- **Đánh dấu đã đọc:** `markConversationRead` reset `unreadCount`, ghi `lastReadAt/lastReadBy`; hiện không giới hạn staff.

### UC-13 Chatbot trả lời có grounding
- **Luồng:** `askAssistant` → rate limit 10/phút → phân loại intent → injection/ambiguous trả lời cố định, không gọi model → retrieval bài published → không có bài đạt ngưỡng thì `requiresHandoff = true` → ngược lại gọi Gemini với context → trả `citations`.
- **Lỗi:** `RATE_LIMIT_EXCEEDED`, `AI_QUOTA_EXCEEDED`, `AI_TIMEOUT`, `AI_OVERLOADED`, `AI_UNAVAILABLE`.

### UC-14 Handoff sang người thật
- **Luồng:** `requestAssistantHandoff` → kiểm tra conversation chưa closed → lấy `customerId` từ document → nếu `createTicket` (mặc định true) và chưa có ticket thì tạo ticket nguồn `chatbot` + event → conversation `waiting_agent` + `handoffRequestedAt/By` → AI log.
- **Lỗi:** `CONVERSATION_CLOSED`, `CONVERSATION_MISSING_CUSTOMER`.

### UC-15 Knowledge và tiện ích AI
- **Knowledge:** admin/manager tạo, sửa, archive; retrieval chỉ dùng `published`.
- **Classify:** admin/manager/agent; trả `{category, priority, suggestionOnly: true}`; output sai enum fallback `general/normal`.
- **Summarize:** admin/manager/agent có quyền truy cập conversation; loại bỏ tin `isInternal`; tối đa 40 tin gần nhất.
- **Team:** admin/manager xem `listTeamMembers`; staff xem `listCustomerStaff` để chọn agent.
