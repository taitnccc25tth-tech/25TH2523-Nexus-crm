# 07 — Báo cáo kiểm thử

- **Ngày cập nhật:** 2026-12-06
- **Môi trường kiểm thử:** Windows / PowerShell · Node.js 24 (CI pin Node 22 trên Ubuntu) · PostgreSQL (Supabase live smoke test + PGlite cô lập trong bộ test tự động) · Playwright Chromium (3 phiên trình duyệt đồng thời).
- **Nguyên tắc:** Chỉ ghi nhận kết quả có lệnh thực thi và mã thoát thực tế (`EXIT=0`).

## 1. Bảng tổng hợp kết quả kiểm thử

| Hạng mục | Lệnh thực thi | Kết quả | Chi tiết xác minh |
|---|---|:---:|---|
| Build Frontend | `npm run build` | **PASS** | `tsc -b && vite build` đạt `0` lỗi TypeScript; bundle `653.77 kB` (`182.16 kB` gzip) |
| Build Backend | `npm run server:build` | **PASS** | Biên dịch TypeScript Express + PostgreSQL đạt `0` lỗi |
| Kiểm tra tĩnh (Lint) | `npm run lint` | **PASS** | `oxlint` báo `0` error |
| Quét khóa bí mật | `npm run check:secrets` | **PASS** | Quét 129 tệp nguồn, `0` mẫu secret bị rò rỉ |
| Test Backend (Unit + Integration) | `npm run test:server` | **PASS (26/26)** | 23 test nghiệp vụ Churn + 3 bộ test tích hợp đầy đủ PostgreSQL/RBAC/Voice/Nhạc chờ |
| Test Frontend (Voice & Nhạc chờ) | `npm run test:frontend` | **PASS (11/11)** | 6 test Voice Calling + 5 test Waiting Music Controller/Validation |
| Test E2E 3 trình duyệt thật | `npm run test:e2e:browser` | **PASS (1/1)** | Playwright 3 trình duyệt (Admin + Agent + Customer), `31.5s`, `0` page errors |
| Live PostgreSQL Smoke Test | `db:migrate` + `db:seed` + `/api/health` + `/api/auth/login` + `/api/dashboard/summary` | **PASS** | Kết nối thành công tới Supabase PostgreSQL thật (`database: "pg"`, `geminiConfigured: true`) |
| Benchmark Chatbot AI (170 câu) | `eval/results-summary.csv` | **PASS** | Bộ dữ liệu 170 câu tiếng Việt, B2 đạt Intent Accuracy 90.00%, Recall@3 89.39% |

## 2. Chi tiết kiểm thử Backend (`npm run test:server` — 26/26 PASS)

### 2.1. Kiểm thử miền dữ liệu Khách hàng & Churn (`server/test/churnCalculation.test.ts` — 23/23 PASS)
- Kiểm tra tính toán **Strict Cohort Churn** (đảm bảo tỷ lệ rời bỏ không vượt 100%), **Compounded Churn Rate** theo kỳ, tách biệt Trial Drop-off khỏi Paid Customer Churn, xử lý tái kích hoạt (`reactivated`), chuẩn hóa email/phone/tags và ràng buộc chuyển trạng thái vòng đời.

### 2.2. Kiểm thử tích hợp Express + PostgreSQL (`server/test/postgresBackend.test.ts` — 3/3 suites PASS)
- **Auth, RBAC & CRM Isolation:** Xác minh đăng nhập JWT, từ chối sai mật khẩu/tài khoản bị khóa, cô lập phạm vi Agent/Customer, chặn Customer xem ghi chú nội bộ và nhật ký ticket, phát hiện trùng email khách hàng (`409`), cấp số ticket tuần tự `NX-YYYY-000001`, gán việc chặn tài khoản inactive/customer, và kiểm soát chuyển trạng thái/mở lại ticket bởi Manager/Admin.
- **Voice Calling 3 tầng:** Xác minh Agent lease/heartbeat, định tuyến ưu tiên Direct (15s) → Fallback Broadcast, xác thực handshake 2 chiều (`authorize-outgoing` + `authorize-incoming`), xác nhận kết nối media (`confirm-connected`), và tách biệt tuyệt đối Staff UID khỏi payload trả về cho Customer.
- **Call Waiting Music:** Xác minh chỉ Admin được upload/bật-tắt/xóa; từ chối tệp giả mạo MIME/magic bytes/quá dung lượng/quá thời lượng; thay thế theo phiên bản không làm hỏng tệp đang hoạt động; Customer chỉ lấy được signed stream URL khi có cuộc gọi chờ hợp lệ và bị từ chối sau khi cuộc gọi kết thúc; không lộ `updatedBy` Admin UID.

## 3. Chi tiết kiểm thử Frontend (`npm run test:frontend` — 11/11 PASS)

- **`tests/voiceCall.frontend.test.ts` (6/6 PASS):** Kiểm tra bộ phân tích chỉ số RTP (`evaluateMediaStatsDelta`), chuẩn hóa thông điệp lỗi tiếng Việt và cấu hình signaling PeerJS.
- **`tests/waitingMusic.frontend.test.ts` (5/5 PASS):** Kiểm tra cấu hình giới hạn tập trung (10 MB, 5 phút, MP3/WAV/OGG), hàm xác thực tệp và vòng đời `WaitingMusicController` (chỉ phát khi chờ, dừng ngay khi `connected`/`ended`/hủy, chống phát trùng, xử lý lỗi autoplay an toàn mà không làm gián đoạn cuộc gọi).

## 4. Chi tiết kiểm thử E2E 3 trình duyệt Playwright (`npm run test:e2e:browser` — PASS)

Tệp kiểm thử `tests/postgres.browser.e2e.mjs` tự động khởi chạy máy chủ Express + Vite, mở đồng thời 3 trình duyệt Chromium độc lập (**Admin**, **Agent**, **Customer**) với fake audio media stream:

1. **Admin:** Đăng nhập `/settings`, tải lên tệp WAV nhạc chờ hợp lệ, tải lại trang kiểm tra bền vững dữ liệu từ PostgreSQL, nghe thử bằng signed stream URL và xác minh trạng thái bật.
2. **Realtime Chat (Socket.IO):** Customer gửi tin nhắn trong `/portal/chat` → tin nhắn xuất hiện tức thời trên hộp thư của Agent và ngược lại.
3. **WebRTC Voice Call + Tự ngắt Nhạc chờ:** Agent bật trạng thái trực nhận cuộc gọi → Customer bấm gọi hỗ trợ → xác nhận nhạc chờ tự động phát ở trình duyệt Customer (và KHÔNG phát ở trình duyệt Agent) → Agent bấm nghe máy → thiết lập luồng WebRTC 2 chiều thành công → xác nhận trạng thái `connected` và nhạc chờ phía Customer **dừng ngay lập tức** → kết thúc cuộc gọi sạch sẽ với `0` lỗi trang.

## 5. Kết quả thực nghiệm Benchmark Chatbot AI (170 câu hỏi tiếng Việt)

Lưu trữ tại thư mục `eval/` (`eval/dataset.json`, `eval/results-summary.csv`, `eval/results-per-group.csv`, `eval/results-per-question.csv`, `eval/failure-cases.csv`):

| Chỉ số | B0 (Keyword) | B1 (TF-IDF) | B2 (NexusCRM RAG) |
|---|:---:|:---:|:---:|
| **Số câu hỏi kiểm thử** | 170 | 170 | **170** |
| **Intent Accuracy** | 69.41% | 70.00% | **90.00%** |
| **Intent Macro-F1** | 20.49% | 23.19% | **85.67%** |
| **Retrieval Recall@1** | 68.18% | **81.82%** | 80.30% |
| **Retrieval Recall@3** | 71.21% | **90.91%** | 89.39% |
| **Retrieval Recall@5** | 71.21% | **92.42%** | 90.91% |
| **Mean Reciprocal Rank (MRR)** | 0.6970 | **0.8649** | 0.8497 |
| **Action Accuracy** | 55.29% | 52.35% | **77.06%** |
| **Grounded Answer Accuracy** | 52.35% | 47.06% | **71.76%** |
| **Handoff F1-score** | 57.89% | 49.02% | **70.97%** |
| **Refusal F1 (Chặn Prompt Injection)** | 0.00% | 0.00% | **75.47%** |
| **Độ trễ p95 (cục bộ)** | 0.837 ms | 6.474 ms | **4.461 ms** |
| **Tỷ lệ lỗi (Error Rate)** | **0.00%** | **0.00%** | **0.00%** |

## 6. Tích hợp liên tục (GitHub Actions CI)

Workflow `.github/workflows/ci.yml` chạy tự động trên Node 22 mỗi khi đẩy mã nguồn hoặc mở Pull Request:
- Cài đặt dependencies (`npm ci` + `npm ci --prefix server`).
- Chạy lần lượt `npm run lint`, `npm run check:secrets`, `npm run build`, `npm run server:build`, `npm run test:server` và `npm run test:frontend`.
