# NexusCRM AI — Hệ Thống Quản Lý Quan Hệ Khách Hàng, Chatbot AI & Tổng Đài WebRTC

> **Đề tài:** Xây dựng hệ thống Quản lý quan hệ khách hàng, Chăm sóc và Hỗ trợ khách hàng, tích hợp Chatbot AI (Grounded RAG) và Tổng đài thoại WebRTC có Nhạc chờ.  
> **Sinh viên thực hiện:** Trần Nguyễn Chí Tài (`25TH2523`)  
> **Báo cáo đính kèm:** [`BaoCao_TienDo_NexusCRM_AI.docx`](./BaoCao_TienDo_NexusCRM_AI.docx) · [`INS304_BaiTap_ChuDe01_TranNguyenChiTai_25TH2523.docx`](./INS304_BaiTap_ChuDe01_TranNguyenChiTai_25TH2523.docx)

---

## 1. Kiến Trúc Hệ Thống

Toàn bộ nghiệp vụ, xác thực, phân quyền (RBAC), truy vấn cơ sở dữ liệu, tích hợp Gemini AI, lưu trữ tệp âm thanh và điều phối tín hiệu cuộc gọi được xử lý tập trung tại **Backend Express + PostgreSQL**:

- **Frontend (`src/`):** React 19, TypeScript, Vite, Tailwind CSS, `socket.io-client`, `peerjs` (WebRTC Media).
- **Backend API & Realtime (`server/`):** Node.js, Express 5, TypeScript, PostgreSQL (`pg`), JWT (`jsonwebtoken` + `bcryptjs`), Socket.IO (phân phòng theo vai trò), Multer + Local Disk Storage (phát nhạc chờ bằng signed JWT stream token).
- **AI Assistant:** Gemini API (`GEMINI_API_KEY` bảo mật hoàn toàn trên backend) với cơ chế Grounded RAG trên Knowledge Base, chặn Prompt Injection, giới hạn tần suất (Rate Limiting) và ghi nhật ký `ai_logs` / `ai_feedback`.
- **Voice Calling & Call Waiting Music:** PeerJS + WebRTC với kiến trúc tách 3 tầng (`voice_calls`, `voice_call_routing`, `voice_call_handshakes`), định tuyến Direct/Broadcast/Queue, xác nhận media RTP thực tế và hệ thống quản trị nhạc chờ do Admin cấu hình.

---

## 2. Hướng Dẫn Khởi Chạy Nhanh (Quick Start)

### 2.1. Yêu cầu môi trường
- **Node.js:** 20+ (đã kiểm thử đầy đủ trên Node 22/24).
- **PostgreSQL:** PostgreSQL 15+ chạy cục bộ hoặc cloud miễn phí (Supabase, Neon, Render PostgreSQL).

### 2.2. Cấu hình biến môi trường (Không lưu secret trên GitHub)
Mã nguồn công khai **đã loại bỏ hoàn toàn file `.env` và khóa bí mật thật**. Trước khi chạy, tạo file cấu hình từ file mẫu:

```powershell
# 1. Cài đặt dependencies cho Frontend và Backend
npm install
npm --prefix server install

# 2. Tạo file cấu hình Backend từ file mẫu
Copy-Item server\.env.example server\.env
```

Mở `server/.env` và điền thông số kết nối của bạn:
- `DATABASE_URL`: chuỗi kết nối PostgreSQL (ví dụ cục bộ `postgresql://postgres:password@127.0.0.1:5432/nexuscrm` hoặc Supabase/Neon URL).
- `DATABASE_SSL`: đặt `true` nếu kết nối PostgreSQL cloud yêu cầu SSL (Supabase/Neon/Render), đặt `false` nếu chạy PostgreSQL cục bộ.
- `JWT_SECRET`: chuỗi ngẫu nhiên dài ít nhất 32 ký tự.
- `GEMINI_API_KEY`: *(tùy chọn)* API key từ Google AI Studio để bật sinh câu trả lời AI thật.

Xem thêm hướng dẫn chi tiết tại [`docs/POSTGRESQL_SETUP.md`](./docs/POSTGRESQL_SETUP.md).

### 2.3. Khởi tạo bảng PostgreSQL, nạp dữ liệu mẫu & chạy ứng dụng

Mở 2 cửa sổ Terminal tại thư mục gốc dự án:

```powershell
# Terminal 1: Tạo bảng (21 bảng), nạp dữ liệu mẫu và chạy Backend API (cổng 4000)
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

Script `npm run db:seed` khởi tạo sẵn 4 tài khoản mẫu tương ứng 4 vai trò phân quyền (mật khẩu dùng chung: `NexusCRM@2026`):

| Vai trò | Email đăng nhập | Mật khẩu | Phạm vi quyền hạn |
| :--- | :--- | :---: | :--- |
| **Quản trị viên (Admin)** | `admin@nexuscrm.local` | `NexusCRM@2026` | Toàn quyền cấu hình hệ thống, quản lý Nhạc chờ cuộc gọi, tạo nhân sự, xem toàn bộ CRM & báo cáo. |
| **Quản lý (Manager)** | `manager@nexuscrm.local` | `NexusCRM@2026` | Quản lý khách hàng, phân công ticket, duyệt Knowledge Base, xem báo cáo vận hành. |
| **Nhân viên (Agent)** | `agent@nexuscrm.local` | `NexusCRM@2026` | Xử lý khách hàng/ticket/hội thoại trong phạm vi, tiếp nhận cuộc gọi WebRTC, dùng AI Trợ lý (`/chatbot`). |
| **Khách hàng (Customer)** | `customer@nexuscrm.local` | `NexusCRM@2026` | Truy cập Cổng Portal (`/portal`), gửi & theo dõi ticket cá nhân, chat realtime/AI và gọi hỗ trợ có nhạc chờ (`/portal/chat`). |

---

## 4. Các Tính Năng Chính Đã Triển Khai

1. **Quản lý Khách hàng & Vòng đời (CRM):** Tạo/sửa hồ sơ, phát hiện trùng email, giới hạn phạm vi theo nhân viên, state machine chuyển trạng thái (`lead` → `active` → `suspended`/`churned`), nhật ký `customer_events` và module tính toán Churn chuẩn backend (`server/src/customers/churnCalculation.ts`).
2. **Quản lý Ticket & SLA:** Cấp mã tuần tự `NX-YYYY-000001` bằng SQL transaction, tự tính hạn phản hồi đầu tiên theo độ ưu tiên, kiểm soát chuyển trạng thái, tách biệt ghi chú nội bộ và bình luận công khai.
3. **Hội thoại Realtime & Chatbot AI (Grounded RAG):** Chat thời gian thực qua Socket.IO có xác thực JWT; AI Trợ lý trả lời có trích dẫn nguồn từ Knowledge Base, tự phát hiện Prompt Injection, hỗ trợ chuyển giao nhân viên (**Human Handoff**) và lưu phản hồi hữu ích (`ai_feedback`).
4. **Tổng đài thoại WebRTC / PeerJS & Nhạc chờ (Call Waiting Music):**
   - Admin tải lên, nghe thử, thay thế, bật/tắt và xóa tệp nhạc chờ (MP3/WAV/OGG, tối đa 10 MB, 5 phút) tại **Cài đặt & Kết nối → Nhạc chờ cuộc gọi**.
   - Backend kiểm tra định dạng, MIME, dung lượng và **magic bytes** nhị phân; lưu theo đường dẫn có phiên bản và chỉ cấp signed stream token cho khách hàng đang trong cuộc gọi chờ hợp lệ.
   - Nhạc chờ tự động phát phía khách hàng khi chờ kết nối và ngắt ngay lập tức khi cuộc gọi được nối máy hoặc kết thúc.

---

## 5. Lệnh Kiểm Thử & Kết Quả Xác Minh

```powershell
# 1. Build TypeScript & đóng gói Frontend
npm run build

# 2. Build TypeScript Backend Express + PostgreSQL
npm run server:build

# 3. Kiểm tra tĩnh mã nguồn (oxlint)
npm run lint

# 4. Quét rò rỉ khóa bí mật / thông tin nhạy cảm
npm run check:secrets

# 5. Kiểm thử Backend (Churn domain + API/Auth/RBAC/Voice/Waiting Music)
npm run test:server

# 6. Kiểm thử đơn vị Frontend (Voice Calling & Waiting Music Controller)
npm run test:frontend

# 7. Kiểm thử E2E 3 trình duyệt thật bằng Playwright (Admin + Agent + Customer)
npm run test:e2e:browser
```

### Tóm tắt kết quả chạy thực tế

| Lệnh kiểm thử | Kết quả | Chi tiết |
| :--- | :---: | :--- |
| `npm run build` | **PASS** | `0` lỗi TypeScript, bundle `653.77 kB` (`182.16 kB` gzip) |
| `npm run server:build` | **PASS** | `0` lỗi TypeScript backend |
| `npm run lint` | **PASS** | `0` lỗi |
| `npm run check:secrets` | **PASS** | Không phát hiện khóa bí mật hay tệp nhạy cảm |
| `npm run test:server` | **26 / 26 PASS** | 23 unit test Churn + 3 bộ integration test PostgreSQL/RBAC/Voice/Waiting Music |
| `npm run test:frontend` | **11 / 11 PASS** | 6 test Voice Calling + 5 test Waiting Music |
| `npm run test:e2e:browser` | **1 / 1 PASS** | Luồng E2E 3 trình duyệt: Admin upload nhạc chờ + Socket.IO chat realtime + WebRTC call tự ngắt nhạc chờ khi kết nối |

---

## 6. Kết Quả Thực Nghiệm Benchmark Chatbot AI

Bộ dữ liệu và kết quả thực nghiệm đánh giá trên 170 câu hỏi tiếng Việt được lưu trong thư mục [`eval/`](./eval/) (trích từ [`eval/results-summary.csv`](./eval/results-summary.csv)):

| Chỉ số đánh giá | B0 – FAQ Keyword | B1 – TF-IDF / BM25 | B2 – NexusCRM Grounded RAG | Nhận xét |
| :--- | :---: | :---: | :---: | :--- |
| **Intent Accuracy** | 69.41% | 70.00% | **90.00%** | B2 vượt trội (+20%) |
| **Intent Macro-F1** | 20.49% | 23.19% | **85.67%** | Nhận diện cân bằng các lớp ý định |
| **Recall@1** | 68.18% | **81.82%** | 80.30% | Trích xuất đúng bài ngay vị trí đầu tiên |
| **Recall@3** | 71.21% | **90.91%** | 89.39% | Bao phủ bài đúng trong top-3 đạt ~90% |
| **Action Accuracy** | 55.29% | 52.35% | **77.06%** | Hành vi trả lời / từ chối / handoff hợp lệ |
| **Grounded Answer** | 52.35% | 47.06% | **71.76%** | Câu trả lời bám sát tài liệu tri thức |
| **Security Refusal F1** | 0.00% | 0.00% | **75.47%** | Chặn prompt injection & rò rỉ dữ liệu |
| **Latency p95** | 1.21 ms | 6.77 ms | 4.62 ms | Độ trễ pipeline cục bộ thấp |
