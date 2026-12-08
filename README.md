# NexusCRM AI — Hệ Thống Quản Lý Quan Hệ Khách Hàng, Chatbot AI & Tổng Đài WebRTC

> **Đề tài:** Xây dựng hệ thống Quản lý quan hệ khách hàng, Chăm sóc và Hỗ trợ khách hàng, tích hợp Chatbot AI (Grounded RAG) và Tổng đài thoại WebRTC có Nhạc chờ.  
> **Sinh viên thực hiện:** Trần Nguyễn Chí Tài (`25TH2523`)  
> **Giảng viên hướng dẫn:** Phạm Thị Thu Thúy

---

## 1. Kiến Trúc Hệ Thống

Toàn bộ nghiệp vụ, xác thực, phân quyền (RBAC), truy vấn cơ sở dữ liệu, tích hợp Gemini AI, kiểm định tệp âm thanh và điều phối tín hiệu cuộc gọi được xử lý tập trung tại **Backend Express 5 + PostgreSQL (24 bảng)**:

- **Frontend (`src/`):** React 19, TypeScript, Vite, Tailwind CSS, `socket.io-client`, `peerjs` (WebRTC Media). Không chứa truy vấn SQL hay API key AI.
- **Backend API & Realtime (`server/`):** Node.js, Express 5, TypeScript, PostgreSQL (`pg`) với lược đồ **24 bảng** (`23` bảng nghiệp vụ + bảng hệ thống `schema_migrations` tại `server/migrations/001_initial_schema.sql`), **68 REST API endpoints**, JWT (`jsonwebtoken` + `bcryptjs`), Socket.IO (phân phòng theo vai trò), Multer + `music-metadata` (kiểm tra magic bytes + thời lượng âm thanh thực tế phía server).
- **AI Assistant:** Google Gemini API (`gemini-3.5-flash-lite`, khóa `GEMINI_API_KEY` bảo mật phía backend) kết hợp Grounded RAG trên Knowledge Base, trọng số IDF kèm ngưỡng từ chối ngoài tri thức (OOV abstention gate), phát hiện Prompt Injection / rò rỉ dữ liệu, Rate Limiting và nhật ký `ai_logs` / `ai_feedback`.
- **Voice Calling & Call Waiting Music:** PeerJS + WebRTC cô lập 3 tầng dữ liệu (`voice_calls`, `voice_call_routing`, `voice_call_handshakes`), định tuyến Direct (15s)/Broadcast/Queue, kiểm định thời lượng & định dạng âm thanh nhị phân và phát nhạc chờ qua signed stream token.

---

## 2. Hướng Dẫn Khởi Chạy Nhanh (Quick Start)

### 2.1. Yêu cầu môi trường
- **Node.js:** 20+ (CI kiểm thử trên Node 22; hỗ trợ Node 24).
- **PostgreSQL:** PostgreSQL 15+ chạy cục bộ hoặc PostgreSQL Cloud (Supabase, Neon, Render PostgreSQL).

### 2.2. Cấu hình biến môi trường (Không lưu secret trên GitHub)
Mã nguồn công khai không chứa tệp `.env` hay khóa bí mật thật. Trước khi chạy, khởi tạo tệp cấu hình từ mẫu:

```powershell
# 1. Cài đặt dependencies cho Frontend và Backend
npm install
npm --prefix server install

# 2. Tạo tệp cấu hình Backend từ tệp mẫu
Copy-Item server\.env.example server\.env
```

Mở `server/.env` và điền thông số kết nối:
- `DATABASE_URL`: chuỗi kết nối PostgreSQL (ví dụ cục bộ `postgresql://postgres:password@127.0.0.1:5432/nexuscrm` hoặc Supabase/Neon URL).
- `DATABASE_SSL`: đặt `true` nếu kết nối PostgreSQL cloud yêu cầu SSL, đặt `false` nếu chạy PostgreSQL cục bộ.
- `JWT_SECRET`: chuỗi ngẫu nhiên tối thiểu 32 ký tự.
- `GEMINI_API_KEY`: API key từ Google AI Studio (mặc định dùng model `gemini-3.5-flash-lite`).

Xem hướng dẫn chi tiết tại [`docs/POSTGRESQL_SETUP.md`](./docs/POSTGRESQL_SETUP.md).

### 2.3. Khởi tạo bảng PostgreSQL, nạp dữ liệu mẫu & chạy ứng dụng

Mở 2 cửa sổ Terminal tại thư mục gốc dự án:

```powershell
# Terminal 1: Tạo toàn bộ 24 bảng (23 bảng nghiệp vụ + schema_migrations), nạp dữ liệu mẫu kèm lịch sử Churn và chạy Backend API (cổng 4000)
npm run db:migrate
npm run db:seed
npm run server:dev
```

```powershell
# Terminal 2: Chạy Frontend Vite Dev Server (cổng 5173, tự proxy /api và /socket.io sang cổng 4000)
npm run dev
```

Truy cập ứng dụng tại: **`http://localhost:5173`**

---

## 3. Tài Khoản Thử Nghiệm (RBAC 4 Vai Trò)

Script `npm run db:seed` khởi tạo 4 tài khoản mẫu tương ứng 4 vai trò phân quyền (mật khẩu dùng chung: `NexusCRM@2026`), kèm **18 hồ sơ khách hàng** có lịch sử sự kiện vòng đời phục vụ phân tích Churn Rate:

| Vai trò | Email đăng nhập | Mật khẩu | Phạm vi quyền hạn |
| :--- | :--- | :---: | :--- |
| **Quản trị viên (Admin)** | `admin@nexuscrm.local` | `NexusCRM@2026` | Cấu hình hệ thống, quản lý Nhạc chờ cuộc gọi, tạo tài khoản, xem CRM & biểu đồ Báo cáo Churn. |
| **Quản lý (Manager)** | `manager@nexuscrm.local` | `NexusCRM@2026` | Quản lý khách hàng, phân công ticket, duyệt Knowledge Base, xem báo cáo vận hành & Churn. |
| **Nhân viên (Agent)** | `agent@nexuscrm.local` | `NexusCRM@2026` | Xử lý khách hàng/ticket/hội thoại trong phạm vi, tiếp nhận cuộc gọi WebRTC, dùng AI Trợ lý (`/chatbot`). |
| **Khách hàng (Customer)** | `customer@nexuscrm.local` | `NexusCRM@2026` | Truy cập Cổng Portal (`/portal`), gửi & theo dõi ticket cá nhân, chat realtime/AI và gọi hỗ trợ có nhạc chờ (`/portal/chat`). |

---

## 4. Các Tính Năng Chính Đã Triển Khai

1. **Quản lý Khách hàng, Vòng đời & Báo cáo Churn Analytics:** Tạo/sửa hồ sơ, phát hiện trùng email, giới hạn phạm vi theo nhân viên, state machine chuyển trạng thái (`lead` → `active` → `suspended`/`churned`), nhật ký `customer_events`, endpoint `GET /api/reports/churn` kết nối trực tiếp biểu đồ **Strict Cohort Churn**, **Compounded Churn**, **Quarterly Cohort** và **Trial Drop-off** tại trang `/reports`.
2. **Quản lý Ticket & SLA:** Cấp mã tuần tự `NX-YYYY-000001` bằng SQL transaction, tính hạn phản hồi đầu tiên theo độ ưu tiên, kiểm soát chuyển trạng thái, tách biệt ghi chú nội bộ (`is_internal = TRUE`) và bình luận công khai.
3. **Hội thoại Realtime & Chatbot AI (Grounded RAG):** Chat thời gian thực qua Socket.IO có xác thực JWT; AI Trợ lý truy xuất theo trọng số IDF, có bộ lọc semantic chống rò rỉ dữ liệu & prompt injection, hỗ trợ chuyển giao nhân viên (**Human Handoff**) và lưu phản hồi hữu ích (`ai_feedback`).
4. **Tổng đài thoại WebRTC / PeerJS & Nhạc chờ (Call Waiting Music):**
   - Admin tải lên, nghe thử, thay thế, bật/tắt và xóa tệp nhạc chờ (MP3/WAV/OGG, tối đa 10 MB, 5 phút) tại **Cài đặt & Kết nối → Nhạc chờ cuộc gọi**.
   - Backend kiểm tra độc lập MIME, phần mở rộng, dung lượng, **magic bytes** nhị phân và **thời lượng âm thanh thực tế qua `music-metadata`** (không tin giá trị `durationSeconds` do trình duyệt gửi lên); lưu theo đường dẫn có phiên bản và chỉ cấp signed stream token khi khách hàng đang có cuộc gọi chờ hợp lệ.
   - Nhạc chờ tự động phát phía khách hàng khi chờ kết nối và dừng ngay lập tức khi cuộc gọi nối máy, bị từ chối hoặc kết thúc.

---

## 5. Lệnh Kiểm Thử & Kết Quả Xác Minh

```powershell
# 1. Kiểm tra tĩnh & quét khóa bí mật
npm run lint
npm run check:secrets

# 2. Build Frontend (React/Vite) & Backend (Express/PostgreSQL)
npm run build
npm run server:build

# 3. Kiểm thử Backend (Audio duration + Churn domain + API/RBAC/Voice/Nhạc chờ/Guardrails)
npm run test:server

# 4. Kiểm thử đơn vị Frontend (Voice Calling & Waiting Music Controller)
npm run test:frontend

# 5. Đánh giá Chatbot AI: Ngoại tuyến 170 câu (Retrieval/Intent) & End-to-End 30 câu (Gemini thật)
npm run eval:retrieval
npm run eval:e2e

# 6. Kiểm thử E2E 3 trình duyệt thật bằng Playwright (Admin + Agent + Customer)
npm run test:e2e:browser
```

### Tóm tắt kết quả chạy thực tế

| Lệnh kiểm thử | Kết quả | Chi tiết |
| :--- | :---: | :--- |
| `npm run build` | **PASS** | `0` lỗi TypeScript, bundle `660.74 kB` (`183.62 kB` gzip) |
| `npm run server:build` | **PASS** | `0` lỗi TypeScript backend |
| `npm run lint` | **PASS** | `0` lỗi (`oxlint`) |
| `npm run check:secrets` | **PASS** | Không phát hiện khóa bí mật hay tệp nhạy cảm trong mã nguồn |
| `npm run test:server` | **34 / 34 PASS** | 4 test `music-metadata` + 23 unit test Churn + 7 bộ test tích hợp (`PG-1`–`PG-7`: Auth/RBAC, CRM/Ticket, Churn API, chống giả mạo thời lượng âm thanh, từ chối/mất kết nối timeout cuộc gọi, rò rỉ AI & từ chối ngoài KB) |
| `npm run test:frontend` | **11 / 11 PASS** | 6 test Voice Calling + 5 test Waiting Music |
| `npm run test:e2e:browser` | **1 / 1 PASS** | E2E 3 trình duyệt (`~45.7s`, `0` lỗi trang): Báo cáo Churn `/reports` + Admin upload/preview nhạc chờ + Chat Socket.IO + Từ chối cuộc gọi + WebRTC nối máy tự ngắt nhạc chờ |

---

## 6. Kết Quả Thực Nghiệm Chatbot AI (Tách Biệt Ngoại Tuyến 170 Câu & Live E2E 30 Câu)

### 6.1. Đánh giá ngoại tuyến Intent & Retrieval trên 170 câu hỏi (`npm run eval:retrieval`)
Đo lường khả năng phân loại ý định và truy xuất bài viết (không gọi LLM) trên 170 câu hỏi tiếng Việt chia 9 nhóm ([`eval/results-summary.csv`](./eval/results-summary.csv)):

| Chỉ số đánh giá | B0 – Keyword | B1 – Token Overlap | B2 – Grounded RAG + IDF Guard | Nhận xét |
| :--- | :---: | :---: | :---: | :--- |
| **Intent Accuracy** | 69.41% | 70.00% | **90.00%** | Phân loại đúng ý định gốc trên 170 câu |
| **Intent Macro-F1** | 20.49% | 23.19% | **89.03%** | Cân bằng cả 4 nhóm ý định |
| **Recall@1 / Recall@3** | 68.18% / 71.21% | 81.82% / 92.42% | **92.42% / 95.45%** | Tăng vượt trội nhờ trọng số IDF + boost tiêu đề |
| **Action Accuracy** | 55.29% | 47.06% | **98.82%** | Hành động hợp lệ tăng từ 77.06% (cũ) lên 98.82% |
| **Grounded Answer** | 52.35% | 40.59% | **97.06%** | Nhóm `data_leakage` và `no_kb_match` cùng đạt 100.0% |
| **Security Refusal F1** | 0.00% | 0.00% | **100.00%** | Chặn prompt injection & dò dữ liệu (`0` ca hallucination) |

### 6.2. Đánh giá End-to-End toàn hệ thống gọi Gemini thật trên PostgreSQL (`npm run eval:e2e`, 30 câu)
Thực thi qua HTTP `POST /api/ai/ask` trên kiến trúc Express 5 + PostgreSQL với model **`gemini-3.5-flash-lite`** ([`eval/e2e-results.json`](./eval/e2e-results.json)):

| Chỉ số End-to-End | Đợt tháng 10/2026 (cũ) | Đợt tháng 12/2026 (PostgreSQL mới) | Nhận xét |
| :--- | :---: | :---: | :--- |
| **Action Accuracy** | 100.00% | **100.00% (30/30)** | 0 lỗi API (`errorRate: 0.00%`) |
| **Average Fact Coverage** | 79.00% | **94.06%** | Câu trả lời bám sát dữ kiện chuẩn trong KB (+15.06%) |
| **Citation Recall / Precision** | 96.67% / 56.33% | **100.00% / 61.56%** | Nguồn trích dẫn đầy đủ và tinh gọn hơn |
| **Appropriate Refusal Rate** | 100.00% | **100.00% (6/6)** | Toàn bộ 6 ca injection & rò rỉ chặn trong `4–7 ms` trước Gemini |
| **Avg Gemini / Backend Latency** | 29,424 ms / 35.2 ms | **1,741.5 ms / 21.5 ms** | Giảm mạnh độ trễ xử lý hệ thống và phản hồi LLM |
| **p50 / p95 End-to-End Latency** | 19,210 ms / 48,759 ms | **808 ms / 4,610 ms** | Tổng chi phí 30 câu: `$0.001719` USD (~`43.67 VNĐ`) |
