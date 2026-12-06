# 05 — Ma trận phân quyền

## 1. Role

| Role | `isStaff` | `isManagerOrAdmin` | Ghi chú |
|---|---|---|---|
| `admin` | Có | Có | Toàn quyền backend; không tạo thêm admin qua `provisionUser` |
| `manager` | Có | Có | Quản lý ticket/conversation, knowledge |
| `agent` | Có | Không | Giới hạn theo `assignedAgentId` / customer được giao |
| `customer` | Không | Không | Bắt buộc `customerId`, chỉ thấy dữ liệu của mình |

## 2. Callables (27)

Ký hiệu: ✅ được phép; ❌ từ chối; ⚠️ có điều kiện scope.

| Callable | Admin | Manager | Agent | Customer | Kiểm tra chính |
|---|---|---|---|---|---|
| `getMyProfile` | ✅ | ✅ | ✅ | ✅ | `requireActiveProfile` |
| `provisionUser` | ✅ | ❌ | ❌ | ❌ | `requireRole(['admin'])` |
| `listTeamMembers` | ✅ | ✅ | ❌ | ❌ | admin/manager |
| `listCustomerStaff` | ✅ | ✅ | ✅ | ❌ | staff; trả agent active |
| `createCustomer` | ✅ | ✅ | ⚠️ | ❌ | agent chỉ gán chính mình |
| `updateCustomer` | ✅ | ✅ | ⚠️ | ❌ | agent chỉ sửa customer mình phụ trách |
| `createTicket` | ✅ | ✅ | ✅ | ⚠️ | customer chỉ ticket của mình; chatbot source staff-only |
| `listTickets` | ✅ | ✅ | ⚠️ | ❌ | agent luôn lọc theo uid |
| `updateTicket` | ✅ | ✅ | ⚠️ | ❌ | customer bị chặn; agent theo scope |
| `assignTicket` | ✅ | ✅ | ⚠️ | ❌ | agent chỉ tự nhận/tự bỏ |
| `changeTicketStatus` | ✅ | ✅ | ⚠️ | ❌ | transition + manager khi mở lại |
| `addTicketComment` | ✅ | ✅ | ⚠️ | ⚠️ | customer không được internal note |
| `ensureConversation` | ✅ | ✅ | ✅ | ⚠️ | customer chỉ conversation của mình |
| `sendMessage` | ✅ | ✅ | ⚠️ | ⚠️ | customer không internal; không gửi khi closed |
| `escalateConversation` | ✅ | ✅ | ⚠️ | ⚠️ | customer không gán agent; agent tự nhận |
| `closeConversation` | ✅ | ✅ | ⚠️ | ⚠️ | mọi người có quyền truy cập |
| `reopenConversation` | ✅ | ✅ | ❌ | ❌ | manager/admin |
| `markConversationRead` | ✅ | ✅ | ⚠️ | ⚠️ | chỉ cần quyền truy cập, không giới hạn staff |
| `addConversationParticipant` | ✅ | ✅ | ⚠️ | ❌ | staff + quyền truy cập |
| `removeConversationParticipant` | ✅ | ✅ | ⚠️ | ❌ | staff + quyền truy cập |
| `askAssistant` | ✅ | ✅ | ✅ | ✅ | mọi profile active; rate limit 10/phút |
| `classifyTicket` | ✅ | ✅ | ✅ | ❌ | staff; rate limit |
| `summarizeConversation` | ✅ | ✅ | ⚠️ | ❌ | staff + quyền truy cập; loại internal |
| `requestAssistantHandoff` | ✅ | ✅ | ⚠️ | ⚠️ | quyền truy cập conversation |
| `createKnowledgeArticle` | ✅ | ✅ | ❌ | ❌ | manager/admin |
| `updateKnowledgeArticle` | ✅ | ✅ | ❌ | ❌ | manager/admin |
| `archiveKnowledgeArticle` | ✅ | ✅ | ❌ | ❌ | manager/admin |

`⚠️` không có nghĩa role đó luôn được phép; backend còn gọi `assertTicketAccess` / `assertConversationAccess` và có thể trả `*_OUT_OF_SCOPE`.

## 3. Đọc Firestore trực tiếp (Rules)

| Collection | Admin | Manager | Agent | Customer |
|---|---|---|---|---|
| `users/{uid}` | chỉ chính mình (`get`) | chính mình | chính mình | chính mình |
| `customers` | tất cả | tất cả | `assignedAgentId == uid` | `customerId` của mình |
| `customers/{id}/events` | tất cả | tất cả | customer mình phụ trách | ❌ |
| `tickets` | tất cả | tất cả | được giao hoặc chưa giao | `customerId` của mình |
| `tickets/{id}/comments` | tất cả | tất cả | theo ticket + internal | theo ticket, chỉ `isInternal == false` |
| `tickets/{id}/events` | tất cả | tất cả | theo ticket | ❌ |
| `conversations` | tất cả | tất cả | được giao / chưa giao / `waiting_agent` | `customerId` của mình |
| `conversations/{id}/messages` | tất cả | tất cả | theo conversation + internal | theo conversation, chỉ public |
| `knowledge_articles` | tất cả | tất cả | staff: tất cả | chỉ `published` |
| `ticket_counters` | ❌ | ❌ | ❌ | ❌ |
| `ai_logs` | ❌ | ❌ | ❌ | ❌ |
| collection khác | ❌ | ❌ | ❌ | ❌ |

`users` không có `list`; không ai đọc profile người khác trực tiếp. `customers` không có quyền ghi cho bất kỳ role nào.

## 4. Storage

`storage.rules` deny-all:

```
match /{allPaths=**} { allow read, write: if false; }
```

Áp dụng cho khách chưa đăng nhập, customer và staff. Ứng dụng chỉ tạo handle Storage trong `src/lib/firebase.ts`, không đọc/ghi object.

## 5. Collection backend-only

| Collection | Mục đích | Client |
|---|---|---|
| `ticket_counters/tickets` | Cấp số ticket trong transaction | deny |
| `ai_logs` | Metadata chi phí/lỗi AI, không chứa prompt/PII | deny |
| `ai_rate_limits` | Fixed-window rate limit | deny (catch-all) |

## 6. Bất biến bảo mật

1. Client không thể tạo/sửa `users`, `customers`, `tickets`, `conversations`, `knowledge_articles` trực tiếp.
2. Internal note/message bị lọc ở cả Rules (đọc) và callable (ghi).
3. Agent chỉ đọc ticket được giao hoặc chưa giao; không đọc ticket của agent khác.
4. Customer không đọc được event xử lý nội bộ của ticket.
5. `provisionUser` không thể tạo `admin`; bootstrap admin là quy trình operator riêng.
6. Mọi callable kiểm tra `isActive` và email khớp Auth, nên user bị disable mất quyền ngay.
7. `requestAssistantHandoff` lấy `customerId` từ conversation, không tin client.

## 7. Sai lệch đã ghi nhận

- `markConversationRead`: comment nói staff-only nhưng code chỉ gọi `assertConversationAccess`, nên customer cũng gọi được cho conversation của mình.
- `closeConversation`: cho phép customer đóng conversation của mình (theo thiết kế “anyone with access”).
