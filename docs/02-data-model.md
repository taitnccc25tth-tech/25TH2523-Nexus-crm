# 02 — Mô hình dữ liệu

Firestore là schema-less; các trường dưới đây là **hợp đồng ứng dụng** được suy ra từ mã nguồn ghi/đọc. Backend dùng Admin SDK; client chỉ đọc theo Rules.

## 1. ERD

```mermaid
erDiagram
  AUTH ||--|| USERS : "uid"
  USERS }o--|| CUSTOMERS : "customerId (customer)"
  CUSTOMERS ||--o{ TICKETS : "customerId"
  CUSTOMERS ||--o{ CONVERSATIONS : "customerId"
  CUSTOMERS ||--o{ CUSTOMER_EVENTS : "events"
  TICKETS ||--o{ TICKET_COMMENTS : "comments"
  TICKETS ||--o{ TICKET_EVENTS : "events"
  TICKETS o|--o| CONVERSATIONS : "ticketId"
  CONVERSATIONS ||--o{ MESSAGES : "messages"
  USERS }o--o{ CONVERSATIONS : "participantUids / assignedAgentId"
  KNOWLEDGE_ARTICLES }o--o{ AI_LOGS : "articleId trong citations (không lưu FK)"
```

Ghi chú: `teamId` là chuỗi tự do, **không** có collection `teams`. `ai_logs` và `ai_rate_limits` là backend-only, client không đọc/ghi.

## 2. Cây collection

```
users/{uid}
customers/{customerId}
  events/{eventId}
tickets/{ticketId}
  comments/{commentId}
  events/{eventId}
conversations/{conversationId}
  messages/{messageId}
knowledge_articles/{articleId}
ticket_counters/tickets            # singleton counter theo năm
ai_logs/{logId}                    # backend-only
ai_rate_limits/{action_uid_window} # backend-only
```

## 3. Quan hệ và khóa

| Quan hệ | Khóa | Cardinality | Ghi chú |
|---|---|---|---|
| Auth ↔ users | `users/{uid}` = Auth UID | 1–1 | Thiếu profile ⇒ `PROFILE_NOT_PROVISIONED` |
| users → customers | `users.customerId` | N–1 | Chỉ role `customer` có giá trị; schema provisioning chặn staff có `customerId` |
| tickets → customers | `tickets.customerId` | N–1 | Bắt buộc; `createTicket` kiểm tra customer tồn tại |
| conversations → customers | `conversations.customerId` | N–1 | Lấy từ client khi tạo, nhưng handoff đọc lại từ document |
| tickets ↔ conversations | `tickets.conversationId`, `conversations.ticketId` | 0..1–0..1 | Handoff tái sử dụng `ticketId` nếu đã có |
| messages → conversations | subcollection | N–1 | `isInternal` quyết định khách có đọc được |
| comments/events → tickets | subcollection | N–1 | Events append-only |
| events → customers | subcollection | N–1 | `customer_created`, `customer_updated` |

## 4. Bất biến dữ liệu

1. `users.role` chỉ thuộc `admin | manager | agent | customer`; `provisionUser` không thể tạo `admin`.
2. `tickets.status` chỉ thuộc `new | in_progress | waiting_customer | resolved | closed`; chuyển trạng thái bị giới hạn bởi `TICKET_STATUS_TRANSITIONS`.
3. `tickets.ticketNumber` chỉ do `allocateTicketNumber()` cấp trong transaction, định dạng `NX-{year}-{000001}`.
4. `resolvedAt` chỉ được set khi status là `resolved` hoặc `closed`; ngược lại set `null`.
5. `firstResponseAt` được set bởi: lần đầu chuyển sang `in_progress`, hoặc comment công khai đầu tiên của staff. Internal note và reply của customer không tính.
6. `conversations.status` thuộc `bot | waiting_agent | assigned | closed`.
7. `messages.senderId`/`senderType` lấy từ profile đã xác thực, không lấy từ client.
8. `knowledge_articles.status` thuộc `draft | published | archived`; retrieval chỉ đọc `published`.
9. `ticket_counters/tickets` chỉ backend ghi; client bị deny.
10. `ai_logs` không chứa nội dung prompt/câu hỏi/câu trả lời.

## 5. Index

`firestore.indexes.json` khai báo 14 composite index cho các truy vấn:

- `conversations`: `customerId+channel+status`, `customerId+lastMessageAt`, `assignedAgentId+lastMessageAt`, `status+lastMessageAt`.
- `messages`: `isInternal+createdAt` (dùng cho summary).
- `tickets`: lọc theo `customerId`, `status`, `assignedAgentId`, `priority` kết hợp `createdAt`; biến thể 3–4 trường cho màn hình danh sách.

## 6. Vòng đời dữ liệu

- **Ticket**: `new` → `in_progress` / `waiting_customer` / `resolved` / `closed`; mở lại từ `resolved`/`closed` về `in_progress` chỉ manager/admin.
- **Conversation**: `bot` (chatbot) hoặc `waiting_agent` (portal/web) → `assigned` khi staff trả lời/claim → `closed`; manager/admin có thể `reopen` về `waiting_agent`.
- **Knowledge article**: `draft` → `published` → `archived`; archive không xóa dữ liệu.
- **Customer**: tạo/cập nhật qua callable; mỗi thay đổi ghi một event kèm diff các trường.
