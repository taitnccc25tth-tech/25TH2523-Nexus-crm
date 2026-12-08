# 01 — Kiến trúc hệ thống

## 1. Tổng quan

NexusCRM AI là hệ thống Quản lý quan hệ khách hàng (CRM), hỗ trợ đa kênh, tích hợp Trợ lý Chatbot AI (Grounded RAG) và Tổng đài thoại WebRTC/PeerJS kèm Nhạc chờ. Toàn bộ nghiệp vụ chạy trên kiến trúc **Client–Server tách biệt**, dùng **PostgreSQL** làm cơ sở dữ liệu quan hệ duy nhất.

| Thành phần | Công nghệ | Phiên bản khai báo |
|---|---|---|
| Frontend SPA | React + TypeScript + Vite + Tailwind CSS v4 + React Router | React `^19.2.8`, Vite `^8.3.0`, TS `~6.0.2`, Tailwind `^4.3.3` |
| Realtime Client | `socket.io-client` | `^4.8.4` |
| WebRTC Media | `peerjs` | `^1.5.5` |
| Backend API | Node.js + Express 5 + TypeScript (`tsx`) | Express `^5.1.0`, TS `^5.8.3`, Node `>=20` (CI Node 22) |
| Cơ sở dữ liệu | PostgreSQL (`pg`) · PGlite cho kiểm thử tự động | `pg ^8.16.0`, `@electric-sql/pglite ^0.3.14` |
| Xác thực & Bảo mật | JWT (`jsonwebtoken`) + Password Hash (`bcryptjs`) + Zod | `jsonwebtoken ^9.0.2`, `bcryptjs ^3.0.2`, `zod ^4.1.12` |
| Realtime Server | `socket.io` (phân phòng theo vai trò RBAC) | `^4.8.1` |
| Lưu trữ tệp âm thanh | `multer` + Local Disk Storage + Signed JWT Stream Token | `multer ^2.0.2` |
| AI SDK | `@google/genai` (Gemini API chạy hoàn toàn phía server) | `^2.29.0` |
| Kiểm thử | `node:test`, `tsx`, `playwright-core`, `oxlint` | Playwright `^1.65.2`, oxlint `^1.81.0` |

## 2. Ranh giới tin cậy (Trust Boundaries)

```mermaid
flowchart LR
  subgraph Client["Trình duyệt — KHÔNG tin cậy (React SPA)"]
    UI["Giao diện CRM / Portal / Admin Settings"]
    SIO_C["Socket.IO Client (Bearer JWT)"]
    RTC_C["PeerJS + WebRTC Audio & Waiting Music Player"]
  end

  subgraph Backend["Backend Express + Socket.IO (Cổng 4000)"]
    AUTH["Auth & RBAC Middleware<br/>verifySessionToken + live DB lookup"]
    ROUTES["9 Nhóm REST Routers (68 endpoints)<br/>Zod .strict() + Transactions"]
    SIO_S["Socket.IO Server<br/>Rooms: user / customer / staff / managers"]
    SCHED["Voice Maintenance Scheduler (2s)"]
    AI_SVC["AI Guardrails + Retrieval + Gemini Client"]
  end

  subgraph Storage["Hạ tầng dữ liệu & dịch vụ ngoài"]
    PG[("PostgreSQL (24 bảng)<br/>Local hoặc Supabase / Neon")]
    DISK[("Local Disk Storage<br/>server/uploads/settings/voice/waiting-music")]
    GEMINI["Google Gemini API<br/>(GEMINI_API_KEY chỉ ở server/.env)"]
    PJS["PeerJS Signaling Server<br/>(Chỉ định tuyến tín hiệu WebRTC)"]
  end

  UI -->|"HTTPS REST + Bearer JWT"| AUTH
  AUTH --> ROUTES
  SIO_C <-->|"JWT Handshake"| SIO_S
  RTC_C <-->|"WebRTC P2P Audio"| PJS
  RTC_C -->|"Signed Stream Token (HTTP Range)"| ROUTES
  ROUTES --> PG
  ROUTES --> DISK
  ROUTES --> AI_SVC
  ROUTES --> SIO_S
  SCHED --> PG
  AI_SVC --> GEMINI
```

Nguyên tắc bảo mật bắt buộc:

1. **Không có đăng ký công khai và không tin cậy role từ client:** Mọi tài khoản đều do Admin khởi tạo (`/api/team/provision`) hoặc seed hệ thống. Trên mọi request, middleware `requireAuth` (`server/src/auth/middleware.ts`) xác minh chữ ký JWT **và truy vấn lại bảng `users` trực tiếp trong PostgreSQL** để kiểm tra `is_active = TRUE` và vai trò hiện hành.
2. **Zero Direct Database Access từ trình duyệt:** Frontend chỉ giao tiếp qua REST API (`/api/*`) và WebSocket (`/socket.io`). Không có chuỗi kết nối database, không có câu lệnh SQL và không có API key AI nào tồn tại trong bundle frontend.
3. **Kiểm soát phạm vi dữ liệu (Row-level Scope Enforcement):** Mọi thao tác đọc/ghi khách hàng, ticket, hội thoại đều đi qua `assertCustomerScope`, `assertTicketScope`, `assertConversationScope`. Ghi chú nội bộ (`is_internal = TRUE`) và nhật ký hệ thống bị lọc tuyệt đối khỏi phản hồi trả về cho `customer`.
4. **Cô lập 3 tầng cho Voice Calling:** Tách riêng `voice_calls` (dữ liệu an toàn cho khách hàng, không chứa Staff UID), `voice_call_routing` (hàng đợi điều phối cho nhân viên) và `voice_call_handshakes` (dữ liệu xác thực phiên kết nối chỉ dùng nội bộ backend).
5. **Lưu trữ nhạc chờ an toàn:** Chỉ Admin được tải lên/bật-tắt/xóa tệp âm thanh. Backend xác thực lại phần mở rộng, MIME type, kích thước tối đa 10 MB, **magic bytes** nhị phân và **thời lượng âm thanh thực tế (`music-metadata`, tối đa 300 giây)** mà không tin dữ liệu thời lượng từ frontend; tệp được lưu tại đường dẫn gắn phiên bản (`settings/voice/waiting-music/{versionId}/{safeName}`) và chỉ được stream qua token JWT ngắn hạn kèm kiểm tra trạng thái cuộc gọi thực tế trong PostgreSQL.

## 3. Phân lớp Backend (`server/src/`)

| Lớp | Vị trí | Trách nhiệm |
|---|---|---|
| Entrypoint & App | `index.ts`, `app.ts`, `config.ts`, `errors.ts` | Khởi tạo Express, CORS, JSON parser, `/api/health`, gắn 9 routers, xử lý lỗi chuẩn hóa `AppError` |
| Database | `db/pool.ts`, `db/migrate.ts`, `db/seed.ts`, `migrations/001_initial_schema.sql` | Quản lý connection pool `pg.Pool` (hỗ trợ SSL cho cloud), `withTransaction`, migration 24 bảng và seed demo (kèm lịch sử Churn) |
| Auth & RBAC | `auth/jwt.ts`, `auth/middleware.ts` | Hash `bcryptjs`, ký/kiểm JWT session & signed audio stream token, kiểm tra role và scope |
| Realtime | `realtime/socket.ts` | Xác thực JWT khi kết nối Socket.IO, phân phòng `user:<uid>`, `customer:<cid>`, `staff`, `managers` |
| REST Routers | `routes/{auth,customers,tickets,conversations,knowledge,ai,dashboard,voice,waitingMusic}.ts` | 68 API endpoints với Zod `.strict()` validation, transaction `FOR UPDATE` và audit log |
| Domain & Churn | `customers/{churnCalculation,customerDomain,customerValidation}.ts` | Chuẩn hóa dữ liệu khách hàng, vòng đời hợp đồng và tính toán tỷ lệ rời bỏ (Strict Cohort & Compounded Churn) |
| AI & Guardrails | `ai/gemini.ts`, `ai/guardrails.ts`, `shared/rateLimit.ts` | Phân loại ý định, chặn Prompt Injection, quét nội dung KB nghi vấn, xếp hạng tri thức, gọi Gemini có retry, kiểm duyệt đầu ra và rate limit theo bảng `rate_limits` |
| Voice & Audio Engine | `voice/voiceService.ts`, `voice/voiceScheduler.ts`, `voice/audioDuration.ts` | Điều phối định tuyến Direct (15s) → Broadcast → Queue, xác thực handshake 2 chiều, vòng lặp bảo trì 2 giây dọn timeout/lease, kiểm định thời lượng audio nhị phân bằng `music-metadata` |

## 4. Cấu hình AI & Guardrails

Từ `server/src/config.ts`, `server/src/ai/gemini.ts`, `server/src/ai/guardrails.ts` và `server/src/routes/ai.ts`:

| Tham số | Giá trị |
|---|---|
| Model mặc định | `gemini-3.5-flash-lite` (tùy biến qua `GEMINI_MODEL`) |
| Temperature | `0.2` |
| Max output tokens | `1.024` |
| Retry khi gặp lỗi tạm thời | Tối đa 3 lần với backoff |
| Max độ dài câu hỏi | `2.000` ký tự |
| Max ngữ cảnh KB ghép prompt | `12.000` ký tự (tối đa `2.400` ký tự/bài, đọc từ tối đa `150` bài `published`) |
| Rate limit | `askAssistant`, `classifyTicket`, `summarizeConversation`, `submitFeedback`: 10 req/phút/UID · `handoff`: 5 req/phút/UID |
| Bảo vệ Prompt Injection | Phát hiện mẫu tấn công tiếng Việt/tiếng Anh (có dấu & không dấu), chặn gọi LLM và ghi `ai_logs (status = 'blocked')` |

## 5. Kiến trúc triển khai

- **Môi trường phát triển (Local Dev):**
  - Backend Express + Socket.IO chạy tại `http://127.0.0.1:4000` (`npm run server:dev`).
  - Frontend Vite chạy tại `http://localhost:5173` (`npm run dev`), tự proxy `/api` và `/socket.io` sang cổng `4000` (`vite.config.ts`).
- **Môi trường Production (Triển khai miễn phí hoặc VPS):**
  - Database: PostgreSQL quản lý (Supabase, Neon, Render PostgreSQL) hoặc PostgreSQL tự vận hành.
  - Backend (`server/`): Render, Koyeb, Railway hoặc Docker/VPS (`npm run db:migrate && npm run start`).
  - Frontend (root): Vercel, Cloudflare Pages hoặc Nginx phục vụ thư mục `dist/` với biến `VITE_API_BASE_URL`.
