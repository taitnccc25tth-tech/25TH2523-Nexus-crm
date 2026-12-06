# 06 — Từ điển dữ liệu

Kiểu thời gian là Firestore `Timestamp` (server timestamp trừ khi ghi chú khác). Trường `?` là optional.

## 1. `users/{uid}`

| Trường | Kiểu | Bắt buộc | Ghi bởi | Ghi chú |
|---|---|---|---|---|
| `uid` | string | Có | provision/bootstrap/seed | Bằng document id và Auth UID |
| `displayName` | string | Có | nt | 1–120 khi provision |
| `email` | string | Có | nt | Phải khớp email Auth (lowercase) |
| `role` | enum | Có | nt | `admin|manager|agent|customer` |
| `teamId` | string\|null | Có | nt | Customer không được có; không có collection teams |
| `customerId` | string\|null | Có | nt | Chỉ customer; dùng cho Rules và scope |
| `isActive` | boolean | Có | nt | `false` ⇒ mọi callable từ chối |
| `createdAt` | timestamp | Có* | nt | *Bootstrap/seed/provision ghi |
| `updatedAt` | timestamp | Có* | nt | *Provision ghi |

## 2. `customers/{customerId}`

| Trường | Kiểu | Bắt buộc | Ghi bởi | Ghi chú |
|---|---|---|---|---|
| `fullName` | string | Có | create/updateCustomer | 1–120 |
| `email` | string | Có | nt | lowercase, tối đa 254 |
| `phone` | string | Có (mặc định `''`) | nt | Regex quốc tế, tối đa 40 |
| `company` | string | Có (mặc định `''`) | nt | Tối đa 160 |
| `tags` | string[] | Có (mặc định `[]`) | nt | Tối đa 20, mỗi tag ≤ 40, dedupe |
| `segment` | enum | Có | nt | `trial|standard|vip|enterprise` |
| `assignedAgentId` | string\|null | Có | nt | Phải là user role agent active |
| `createdBy` | string | Có | nt | UID người tạo |
| `updatedBy` | string | Có | nt | UID người sửa cuối |
| `createdAt` | timestamp | Có | nt | Server timestamp |
| `updatedAt` | timestamp | Có | nt | Server timestamp |
| `phoneNormalized` | string | Không | script backfill | Chỉ thêm, không thay đổi trường khác |

## 3. `customers/{id}/events/{eventId}`

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `type` | string | `customer_created` hoặc `customer_updated` |
| `actorUid` | string | Người thực hiện |
| `summary` | string | Mô tả tiếng Việt |
| `changes` | array | `{field, from, to}`; rỗng khi tạo |
| `createdAt` | timestamp | Server timestamp |

## 4. `tickets/{ticketId}`

| Trường | Kiểu | Bắt buộc | Ghi bởi | Ghi chú |
|---|---|---|---|---|
| `ticketNumber` | string | Có | server | `NX-{year}-{6 chữ số}` |
| `customerId` | string | Có | createTicket/handoff | Phải tồn tại |
| `subject` | string | Có | nt | 3–200 |
| `description` | string | Có | nt | 1–5000 |
| `category` | enum | Có | nt | `general|billing|technical|account|other` |
| `priority` | enum | Có | nt | `low|normal|high|urgent` |
| `status` | enum | Có | nt + changeStatus | `new|in_progress|waiting_customer|resolved|closed` |
| `assignedAgentId` | string\|null | Có | create/assign | Staff active |
| `source` | enum | Có | create/handoff | `portal|chatbot|email|phone|staff` |
| `conversationId` | string\|null | Có | create/handoff | Liên kết 0..1 |
| `createdBy` | string | Có | nt | UID |
| `createdAt` | timestamp | Có | nt | Server timestamp |
| `updatedAt` | timestamp | Có | mọi thao tác sửa | Server timestamp |
| `resolvedAt` | timestamp\|null | Có | changeStatus | Set khi resolved/closed, else null |
| `firstResponseAt` | timestamp\|null | Có | changeStatus/comment | Lần phản hồi công khai đầu tiên |
| `firstResponseDueAt` | timestamp\|null | Có | create/handoff | Theo SLA priority |

SLA: urgent 4h, high 8h, normal 24h, low 48h.

## 5. `tickets/{id}/comments/{commentId}`

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `authorUid` | string | UID người viết |
| `authorRole` | string | Role tại thời điểm viết |
| `body` | string | 1–3000 |
| `isInternal` | boolean | Customer luôn `false` |
| `createdAt` | timestamp | Server timestamp |

## 6. `tickets/{id}/events/{eventId}`

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `type` | enum | `ticket_created|status_changed|assigned|unassigned|comment_added|internal_note_added|ticket_updated` |
| `actorUid` | string | Người thực hiện |
| `fromValue` | string\|null | Giá trị cũ |
| `toValue` | string\|null | Giá trị mới |
| `createdAt` | timestamp | Server timestamp |

## 7. `conversations/{conversationId}`

| Trường | Kiểu | Bắt buộc | Ghi bởi | Ghi chú |
|---|---|---|---|---|
| `customerId` | string | Có | ensureConversation | Phải tồn tại |
| `participantUids` | string[] | Có | ensure/add/remove | Danh sách UID tham gia |
| `assignedAgentId` | string\|null | Có | ensure/escalate/sendMessage | Staff active |
| `channel` | enum | Có | ensure | `web|portal|chatbot` |
| `status` | enum | Có | ensure/escalate/close/reopen | `bot|waiting_agent|assigned|closed` |
| `ticketId` | string\|null | Có | ensure/handoff | Liên kết ticket |
| `lastMessageAt` | timestamp | Có | ensure/sendMessage | Dùng sắp xếp inbox |
| `unreadCount` | number | Không* | ensure/sendMessage/markRead | *Ensure khởi tạo 0 |
| `lastReadAt` | timestamp\|null | Không | markConversationRead | |
| `lastReadBy` | string | Không | markConversationRead | UID |
| `createdAt` | timestamp | Có | ensure | Server timestamp |
| `updatedAt` | timestamp | Không | close/reopen/markRead/participants | |
| `handoffRequestedAt` | timestamp | Không | handoff | |
| `handoffRequestedBy` | string | Không | handoff | UID |
| `closedAt` / `closedBy` | timestamp / string | Không | closeConversation | |
| `reopenedAt` / `reopenedBy` | timestamp / string | Không | reopenConversation | |

## 8. `conversations/{id}/messages/{messageId}`

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `senderId` | string | Lấy từ profile, không từ client |
| `senderType` | enum | `customer|agent|bot|system` |
| `content` | string | 1–4000 |
| `messageType` | enum | `text|attachment|system` |
| `isInternal` | boolean | Customer không được tạo `true` |
| `createdAt` | timestamp | Server timestamp |

## 9. `knowledge_articles/{articleId}`

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `title` | string | 3–200 |
| `content` | string | 10–20.000 |
| `category` | string | Mặc định `general`, tối đa 60 |
| `keywords` | string[] | Tối đa 20, mỗi từ ≤ 60 |
| `status` | enum | `draft|published|archived` |
| `createdBy` / `updatedBy` | string | UID |
| `createdAt` / `updatedAt` | timestamp | Server timestamp |

## 10. `ticket_counters/tickets`

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `year` | number | Năm hiện tại; sang năm reset `value = 1` |
| `value` | number | Số ticket đã cấp trong năm |
| `updatedAt` | timestamp | Server timestamp |

Document id cố định `tickets`; ghi trong transaction nên không trùng số.

## 11. `ai_logs/{logId}`

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `action` | enum | `askAssistant|classifyTicket|summarizeConversation|requestAssistantHandoff` |
| `uid` | string | Người gọi |
| `status` | enum | `success|insufficient_data|timeout|quota_exceeded|error|blocked` |
| `model` | string | Tên model hoặc `none`/`unknown` |
| `durationMs` | number | Thời gian xử lý |
| `inputTokens` / `outputTokens` | number? | Nếu SDK trả về |
| `errorCode` | string? | `TIMEOUT|QUOTA|...` |
| `conversationId` | string? | Nếu có |
| `createdAt` | timestamp | `writeAiLog` thêm |

Không lưu prompt, câu trả lời, API key hay PII.

## 12. `ai_rate_limits/{action_uid_window}`

| Trường | Kiểu | Ghi chú |
|---|---|---|
| `count` | number | Số request trong cửa sổ 1 phút |
| `uid` | string | Người gọi |
| `action` | string | Tên callable |
| `windowKey` | number | `floor(Date.now()/60000)` |
| `updatedAt` | timestamp | Server timestamp |
