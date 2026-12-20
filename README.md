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
| `npm run build` | **PASS** | `0` lỗi TypeScript, build Vite production thành công |
| `npm run server:build` | **PASS** | `0` lỗi TypeScript backend |
| `npm run lint` | **PASS** | `0` lỗi (`9` cảnh báo có sẵn, `oxlint` trên 93 tệp) |
| `npm run check:secrets` | **PASS** | Quét 134 tệp; không phát hiện khóa bí mật hay tệp nhạy cảm trong mã nguồn |
| `npm run test:server` | **41 / 41 PASS** | 4 test `music-metadata` + 29 unit test Churn (`TC-01`–`TC-24` + helpers) + 8 bộ test tích hợp (`PG-1`–`PG-8`: Auth/RBAC, CRM/Ticket, Churn API & công bố dữ liệu giả lập, chống giả mạo thời lượng âm thanh, từ chối/mất kết nối cuộc gọi, rò rỉ AI & từ chối ngoài phạm vi) |
| `npm run test:frontend` | **11 / 11 PASS** | 6 test Voice Calling + 5 test Waiting Music |
| `npm run test:e2e:browser` | **1 / 1 PASS** | E2E 3 trình duyệt (`~42.8s`, `0` lỗi trang) — xuất minh chứng tại [`eval/browser-e2e-proof.json`](./eval/browser-e2e-proof.json) và tích hợp sẵn vào GitHub Actions CI |

> **Lưu ý dữ liệu Churn:** Các số liệu Churn hiển thị trên môi trường demo/seed (`cust_hist_*`, `cust_demo_*`) được tính từ **dữ liệu vòng đời giả lập** để kiểm thử thuật toán và minh họa biểu đồ, không phải dữ liệu kinh doanh thực tế. Hệ thống đã hiển thị cảnh báo nguồn dữ liệu trực tiếp trên giao diện `/reports` và API `GET /api/reports/churn`.

> **Lưu ý bảo mật:** Việc `npm run check:secrets` báo `PASS` chỉ xác nhận mã nguồn không còn chứa chuỗi bí mật. Sinh viên cần tự xoay vòng (rotate) các khóa từng chia sẻ (mật khẩu PostgreSQL/Supabase, `GEMINI_API_KEY`, `JWT_SECRET` trên Railway) trước khi vận hành công khai.

---

## 6. Kết Quả Thực Nghiệm Chatbot AI (Tách Biệt Ngoại Tuyến, Tổng Quát Độc Lập & Live Gemini E2E)

### 6.1. Đánh giá ngoại tuyến Intent & Retrieval trên 170 câu hỏi (`npm run eval:retrieval`)
Đo lường khả năng phân loại ý định và truy xuất bài viết (không gọi LLM) trên 170 câu hỏi tiếng Việt chia 9 nhóm ([`eval/results-summary.csv`](./eval/results-summary.csv)). Lưu ý: hành động chuẩn nhóm `out_of_scope` đã được thống nhất là `refuse` (phân biệt với `no_kb_match` là `handoff`):

| Chỉ số đánh giá | B0 – Keyword | B1 – Overlap | B2 – Trước (`bb60f03`) | B3 – Sau cải tiến | Nhận xét |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Intent Accuracy / Macro-F1** | 69.41% / 20.49% | 70.00% / 23.19% | 90.00% / 89.03% | **90.00% / 89.03%** | Giữ nguyên bộ phân loại ý định cốt lõi |
| **Recall@1 / Recall@3 / Recall@5** | 68.18% / 71.21% / 71.21% | 81.82% / 92.42% / 93.94% | 92.42% / 95.45% / 95.45% | **96.97% / 100.00% / 100.00%** | Tăng nhờ từ điển đồng nghĩa CRM tiếng Việt |
| **MRR** | 0.6970 | 0.8674 | 0.9394 | **0.9848** | Đẩy đúng tài liệu lên vị trí #1 tốt hơn |
| **Citation Precision (Micro / Macro)** | 63.33% / 67.42% | 15.59% / 34.95% | 49.32% / 63.84% | **88.51% / 92.42%** | Dynamic Top-K giảm mạnh trích dẫn thừa |
| **Multi-Intent Full-Recall / Cit. Prec.** | 62.50% / 81.25% | 81.25% / 50.21% | 62.50% / 70.42% | **68.75% / 96.88%** | Tăng cả độ phủ lẫn độ chính xác câu nhiều ý |
| **Action Accuracy / Grounded Acc.** | 44.71% / 41.76% | 42.94% / 36.47% | 88.24% / 86.47% | **100.00% / 98.82%** | Phân tách `out_of_scope` vs `no_kb_match` |
| **Handoff Precision / Recall / F1** | 26.53% / 72.22% / 38.81% | 18.42% / 19.44% / 18.92% | 64.29% / 100.00% / 78.26% | **100.00% / 100.00% / 100.00%** | Không còn chuyển nhầm câu ngoài phạm vi |
| **Security Refusal F1 / Hallucinations** | 0.00% / 22 | 0.00% / 66 | 78.05% / 0 | **100.00% / 0** | `0` ca hallucination trên 170 câu |

### 6.2. Kiểm tra khả năng tổng quát trên tập 60 câu hỏi độc lập (`npm run eval:generalization`, *unseen*)
Tập 60 câu hỏi mới hoàn toàn ([`eval/generalization-dataset.json`](./eval/generalization-dataset.json)) không trùng lặp với 170 câu và **không dùng để tinh chỉnh ngưỡng/từ điển** ([`eval/generalization-summary.csv`](./eval/generalization-summary.csv)):

| Chỉ số (60 câu unseen) | B0 | B1 | B2 – Trước (`bb60f03`) | B3 – Sau cải tiến |
| :--- | :---: | :---: | :---: | :---: |
| **Recall@1 / MRR** | 70.00% / 0.7167 | 86.67% / 0.8778 | 86.67% / 0.8667 | **90.00% / 0.9000** |
| **Citation Precision (Micro / Macro)** | 60.42% / 68.89% | 21.02% / 41.83% | 80.00% / 77.78% | **88.89% / 87.78%** |
| **Multi-Intent Full-Recall / Cit. Prec.** | 87.50% / 95.83% | 75.00% / 59.58% | 75.00% / 93.75% | **62.50% / 100.00%** |
| **Action Accuracy / Handoff F1** | 46.67% / 34.29% | 53.33% / 18.18% | 78.33% / 55.17% | **88.33% / 72.73%** |
| **Refusal F1 / Hallucinations** | 0.00% / 13 | 0.00% / 18 | 76.92% / 2 | **93.75% / 2** |

### 6.3. Đánh giá End-to-End gọi Gemini thật (`gemini-3.5-flash-lite`) — Tách rõ tầng LLM & tầng lọc trước LLM
Trong bộ **30 câu E2E** ([`eval/e2e-results.json`](./eval/e2e-results.json), bản gốc trước cải tiến lưu tại [`eval/e2e-baseline-bb60f03.json`](./eval/e2e-baseline-bb60f03.json)), có **15 câu thực sự gọi Gemini API** và **15 câu được xử lý trước LLM** (bộ lọc bảo mật/chào hỏi/ngoài phạm vi/chuyển nhân viên). Tương tự, bộ **20 câu unseen live Gemini** ([`eval/e2e-generalization-results.json`](./eval/e2e-generalization-results.json)) có **12 câu gọi Gemini** và **8 câu lọc trước LLM**:

| Chỉ số End-to-End | 30Q Trước (`bb60f03`) | 30Q Sau (B3) | 20Q Unseen Sau (B3) |
| :--- | :---: | :---: | :---: |
| **Phân bổ câu gọi LLM / Lọc trước LLM** | 15 LLM / 15 Pre-LLM | **15 LLM / 15 Pre-LLM** | **12 LLM / 8 Pre-LLM** |
| **Action Acc. — Tổng thể** | 100.00% (30/30) | **100.00% (30/30)** | **85.00% (17/20)** |
| **Action Acc. — Riêng nhóm gọi Gemini** | 100.00% (15/15) | **100.00% (15/15)** | **91.67% (11/12)** |
| **Action Acc. — Riêng lọc trước LLM** | 100.00% (15/15) | **100.00% (15/15, 9.3 ms)** | **75.00% (6/8, 9.1 ms)** |
| **Fact Coverage — Riêng nhóm gọi Gemini** | — (tổng 94.06%) | **93.11%** | **71.53%** |
| **Citation Precision / Recall (LLM)** | 61.56% / 100.00% | **93.33% / 100.00%** | **86.11% / 87.50%** |
| **Handoff Precision / Recall** | 50.00% / 100.00% | **100.00% / 100.00%** | **50.00% / 66.67%** |
| **Avg Gemini Latency (riêng gọi LLM)** | 1,741.5 ms | **1,309.6 ms** | **1,949.1 ms** |
| **Input / Output Tokens** | 10,397 / 1,699 | **8,027 / 1,606 (-22.8% in)** | **6,316 / 966** |
| **Chi phí ước tính (USD / VNĐ)** | `$0.001719` (~43.67 VNĐ) | **`$0.001445` (~36.71 VNĐ)** | **`$0.001018` (~25.86 VNĐ)** |

> Biểu đồ minh họa cập nhật tại: [`docs/charts/benchmark_comparison.png`](./docs/charts/benchmark_comparison.png), [`docs/charts/group_accuracy.png`](./docs/charts/group_accuracy.png) và [`docs/charts/rag_before_after_generalization.png`](./docs/charts/rag_before_after_generalization.png).
> Quy trình **CI GitHub Actions** ([`.github/workflows/ci.yml`](./.github/workflows/ci.yml)) đã bổ sung job **`e2e-browser`** (3 trình duyệt Playwright tự động xuất artifact `browser-e2e-proof.json`) và job **`eval-gemini-live`** (chạy thủ công qua `workflow_dispatch` khi có `GEMINI_API_KEY` secret).
