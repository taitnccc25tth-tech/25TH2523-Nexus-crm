# 01 — Kiến trúc hệ thống

## 1. Tổng quan

NexusCRM AI là ứng dụng CRM hỗ trợ khách hàng, gồm SPA React và backend Cloud Functions v2, dùng Firebase Authentication, Cloud Firestore, Cloud Storage (đang khóa) và Gemini qua `@google/genai`.

| Thành phần | Công nghệ | Phiên bản khai báo |
|---|---|---|
| Frontend | React + TypeScript + Vite + Tailwind v4 + React Router | React `^19.2.8`, Vite `^8.3.0`, TS `~6.0.2`, Tailwind `^4.3.3` |
| Firebase client | `firebase` | `^13.0.0` |
| Backend | `firebase-functions` v2, `firebase-admin` | `^7.0.0`, `^13.5.0` |
| AI SDK | `@google/genai` | `^2.29.0` |
| Validation | `zod` | `^4.1.12` |
| Runtime Functions | Node.js | `nodejs22` (`firebase.json`, `functions/package.json`) |
| Test rules | `@firebase/rules-unit-testing` + `node:test` | `^6.0.0` |

## 2. Ranh giới tin cậy

```
[Trình duyệt — KHÔNG tin cậy]
   │  Firebase Auth ID token
   ├── ĐỌC trực tiếp Firestore  ──► Firestore Rules (deny-by-default)
   └── GỌI callable             ──► Cloud Functions (Admin SDK)
                                        │ requireActiveProfile / requireRole
                                        ├── Firestore (ghi)
                                        ├── Auth (provision, disable check)
                                        └── Gemini (secret GEMINI_API_KEY)
```

Nguyên tắc bắt buộc:

1. **Không có đăng ký công khai** và không có form chọn role. Role lấy từ `users/{uid}` do backend quản lý.
2. Mọi callable gọi `requireActiveProfile` hoặc `requireRole` (`functions/src/shared/auth.ts`). Hàm này kiểm tra: có Auth UID, Auth user không bị disabled, profile tồn tại và hợp lệ, `isActive === true`, email profile khớp email Auth.
3. Admin SDK **bỏ qua** Firestore Rules. Vì vậy mọi kiểm tra scope (agent/customer) nằm ở `functions/src/shared/access.ts`.
4. Client không được ghi trực tiếp collection nhạy cảm: `users`, `customers`, `tickets`, `conversations`, `knowledge_articles`, `ticket_counters`, `ai_logs` đều `allow create, update, delete: if false`.
5. Storage deny-all; hiện chưa có tính năng tệp đính kèm.

## 3. Phân lớp backend

| Lớp | Vị trí | Trách nhiệm |
|---|---|---|
| Entrypoint | `functions/src/index.ts` | Export 27 callables, `initializeApp()` |
| Auth/scope | `shared/auth.ts`, `shared/access.ts`, `shared/userProfile.ts` | Xác thực, role, scope ticket/conversation/customer |
| Domain | `shared/ticketDomain.ts`, `customers/customerDomain.ts` | Trạng thái, SLA, chuẩn hóa email/phone/tags |
| Validation | `shared/ticketValidation.ts`, `customers/customerValidation.ts`, `shared/provisioningValidation.ts` | Zod schema, `.strict()` chống field lạ |
| Audit | `shared/audit.ts` | Ghi `tickets/{id}/events`, `customers/{id}/events` |
| Counter | `shared/ticketCounter.ts` | Cấp số ticket trong transaction |
| AI | `ai/*` | Retrieval, prompt, Gemini wrapper, intent, rate limit, AI log |

## 4. Luồng dữ liệu chính

- **Đọc danh sách/chi tiết**: SPA dùng Firebase SDK đọc Firestore; Rules quyết định quyền. Ví dụ agent chỉ đọc ticket được giao hoặc chưa giao; customer chỉ đọc ticket của `customerId` mình.
- **Ghi nghiệp vụ**: SPA gọi callable → backend kiểm tra role/scope → Admin SDK ghi → ghi audit event.
- **Chatbot**: `askAssistant` → `detectAssistantIntent` → `retrieveKnowledge` (chỉ bài `published`, tối đa 50 bài) → `generateText` → trả `citations`, `grounded`, `requiresHandoff`.
- **Handoff**: `requestAssistantHandoff` xác thực quyền với conversation, lấy `customerId` **từ document**, tạo ticket nguồn `chatbot` nếu `createTicket = true` (mặc định) và chưa có `ticketId`, rồi chuyển conversation sang `waiting_agent`.

## 5. Cấu hình AI

Từ `functions/src/shared/aiConfig.ts`:

| Tham số | Giá trị |
|---|---|
| Model mặc định | `gemini-3.6-flash` (override `GEMINI_MODEL`) |
| Timeout | 20.000 ms |
| Max output tokens | 1.024 |
| Max độ dài câu hỏi | 2.000 ký tự |
| Max context | 12.000 ký tự |
| Max snippets | 5 |
| Ngưỡng retrieval | 0.34 (tỉ lệ token khớp) |
| Độ dài excerpt | 240 ký tự |
| Rate limit | 10 request/phút/UID |

Ba callable dùng secret `GEMINI_API_KEY`: `askAssistant`, `classifyTicket`, `summarizeConversation`.

## 6. Triển khai

- Hosting: `dist` (rewrite mọi route về `/index.html`).
- Functions: `functions` → `functions/lib/index.js`.
- Firestore: `firestore.rules` + `firestore.indexes.json` (14 composite index).
- Storage: `storage.rules` deny-all.
- Emulator ports: Auth 9099, Functions 5001, Firestore 8080, Storage 9199, Hosting 5000, UI bật.

## 7. Giới hạn đã biết

- Không có App Check, không có bộ test E2E trình duyệt.
- Dashboard charts/CSAT chưa có dữ liệu tổng hợp/đánh giá.
- `markConversationRead` hiện cho phép **mọi profile có quyền truy cập conversation** (không chỉ staff như comment mô tả). Xem [ma trận phân quyền](05-permission-matrix.md).
- Duplicate-detection schema (`createCustomerInputSchema`) tồn tại nhưng callable đang dùng `customerInputSchema`; trường `phoneNormalized` chỉ được thêm bởi script backfill. Hệ thống **chưa chặn trùng** ở thời điểm hiện tại.
- Chưa cấu hình region riêng; dùng mặc định của Functions v2.
