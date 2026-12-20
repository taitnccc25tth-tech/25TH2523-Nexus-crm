# 07 — Báo cáo kiểm thử & Thực nghiệm AI

- **Ngày cập nhật:** 2026-12-20
- **Môi trường kiểm thử:** Windows / PowerShell · Node.js `v24.21.0` (CI chuẩn hóa Node 22 trên Ubuntu) · Express 5 + PostgreSQL (`PGlite` cô lập trong bộ test tự động; Supabase Session Pooler cho bản chạy cloud) · Playwright Chromium (3 trình duyệt đồng thời) · Live Gemini API (`gemini-3.5-flash-lite`).
- **Nguyên tắc:** Chỉ ghi nhận kết quả có lệnh thực thi, log kiểm tra và mã thoát thực tế (`EXIT=0`); tách biệt rõ đánh giá ngoại tuyến (`170` câu + `60` câu độc lập unseen) với đánh giá End-to-End có gọi Gemini API (`30` câu gồm `15` câu LLM / `15` câu lọc trước LLM; và `20` câu unseen gồm `12` câu LLM / `8` câu lọc trước LLM).

## 1. Bảng tổng hợp kiểm thử kỹ thuật & tự động

| Hạng mục | Lệnh thực thi | Kết quả | Chi tiết xác minh |
|---|---|:---:|---|
| Build Frontend | `npm run build` | **PASS** | `tsc -b && vite build` (`0` lỗi TypeScript) |
| Build Backend | `npm run server:build` | **PASS** | Biên dịch TypeScript Express 5 + PostgreSQL đạt `0` lỗi |
| Kiểm tra tĩnh (Lint) | `npm run lint` | **PASS** | `oxlint` báo `0` error (`9` warning có sẵn trên 93 tệp) |
| Quét khóa bí mật | `npm run check:secrets` | **PASS** | Quét 134 tệp; không phát hiện secret trong mã nguồn (không thay thế bước xoay vòng khóa cũ) |
| Kiểm thử Backend | `npm run test:server` | **PASS (41/41)** | 4 test `music-metadata` + 29 unit test Churn (`TC-01`–`TC-24` + helpers) + 8 bộ test tích hợp `PG-1`–`PG-8` |
| Kiểm thử Frontend | `npm run test:frontend` | **PASS (11/11)** | 6 test Voice Calling (`getStats`/PeerJS) + 5 test Waiting Music Controller |
| E2E 3 trình duyệt thật | `npm run test:e2e:browser` | **PASS (1/1)** | Playwright (`~42.8s`, `0` lỗi trang) — xuất minh chứng tại [`eval/browser-e2e-proof.json`](../eval/browser-e2e-proof.json) |
| Benchmark AI ngoại tuyến (170Q) | `npm run eval:retrieval` | **PASS** | B3 Action **100.00%**, Recall@1 **96.97%**, Cit. Prec. Macro **92.42%**, Handoff F1 **100.00%**, Hallucinations **0** |
| Benchmark Tổng quát độc lập (60Q unseen) | `npm run eval:generalization` | **PASS** | B3 Recall@1 **90.00%**, Cit. Prec. Macro **87.78%**, Action **88.33%**, Handoff F1 **72.73%**, Hallucinations **2** |
| Live Gemini E2E (30Q: 15 LLM + 15 Guardrail) | `npm run eval:e2e` | **PASS (30/30)** | Model `gemini-3.5-flash-lite`: Cit. Prec. **93.33%**, Handoff Prec. **100.00%**, Fact Cov. LLM **93.11%** |
| Live Gemini Unseen (20Q: 12 LLM + 8 Guardrail) | `npm run eval:e2e:generalization` | **PASS (17/20)** | Model `gemini-3.5-flash-lite`: LLM Action **91.67%**, Cit. P/R **86.11% / 87.50%** |

## 2. Chi tiết kiểm thử Backend (`npm run test:server` — 34/34 PASS)

### 2.1. Kiểm định thời lượng âm thanh nhị phân (`server/test/audioDuration.test.ts` — 4/4 PASS)
- `AD-1`: Trích xuất đúng thời lượng ~2.5s trực tiếp từ buffer PCM WAV bằng `music-metadata`.
- `AD-2`: Từ chối tệp WAV dài **305 giây** mặc dù dung lượng chỉ ~2.44 MB (< 10 MB), bảo đảm giới hạn 5 phút không thể bị vượt qua.
- `AD-3`: Trích xuất đúng thời lượng dương từ chuỗi frame MPEG-1 Layer 3 (MP3) hợp lệ.
- `AD-4`: Từ chối tệp giả mạo/cắt cụt có magic bytes (`RIFF....WAVE`, `OggS`, `ID3`) nhưng thiếu dữ liệu âm thanh hợp lệ.

### 2.2. Kiểm thử miền dữ liệu Khách hàng & Churn (`server/test/churnCalculation.test.ts` — 23/23 PASS)
- Kiểm tra tính toán **Strict Cohort Churn** (không vượt 100%), **Compounded Churn Rate**, tách biệt **Trial Drop-off** khỏi Paid Churn, xử lý tái kích hoạt (`reactivated`), chuẩn hóa email/phone/tags, phát hiện chuỗi sự kiện dị thường (`DOUBLE_ACTIVATION_WITHOUT_CHURN`, `ORPHAN_CHURN_WITHOUT_ACTIVE_INTERVAL`) và kiểm soát chuyển trạng thái vòng đời.

### 2.3. Kiểm thử tích hợp Express + PostgreSQL (`server/test/postgresBackend.test.ts` — 7/7 PASS)
- `PG-1`: Healthcheck, đăng nhập JWT, từ chối sai mật khẩu (`401`), chặn RBAC (`/api/team/members`, `/api/reports/summary`), admin provision user và quy trình đặt lại mật khẩu 1 lần.
- `PG-2`: Phát hiện trùng email (`409`), tạo ticket cấp mã `NX-YYYY-000001`, cô lập tuyệt đối ghi chú nội bộ (`is_internal = TRUE`) và `events` khỏi khách hàng, chặn customer truy cập ticket người khác (`403`) và chặn prompt injection.
- `PG-3`: Tổng đài WebRTC 3 tầng (ẩn Staff UID khỏi customer, handshake 2 chiều, xác nhận kết nối `connected`, thu hồi stream token nhạc chờ sau khi kết thúc cuộc gọi).
- `PG-4` *(Mới)*: **Churn Analytics API (`GET /api/reports/churn`)** — xác minh `admin`/`manager` nhận đủ số liệu thật (`hasSufficientData = true`, `latestMonthlyChurnRatePercent > 0`, `compoundedChurnRatePercent > 0`, `quarterlyCohortChurn.cohortChurnRatePercent > 0`, `expiredTrialDropoffCount >= 2`, đủ 6 kỳ/3 kỳ), đồng thời chặn `agent`/`customer` (`403`).
- `PG-5` *(Mới)*: **Chống giả mạo thời lượng nhạc chờ từ Frontend** — gửi `durationSeconds = 999` với tệp 2.5s thì server ghi nhận ~2.5s; gửi `durationSeconds = 10` với tệp WAV 305s (< 10 MB) thì server từ chối `400 WAITING_MUSIC_DURATION_INVALID` và giữ nguyên cấu hình cũ không bị hỏng.
- `PG-6` *(Mới)*: **Từ chối cuộc gọi, Mất kết nối giữa chừng & Truy cập trái quyền** — kiểm tra `401` khi thiếu JWT; `agent` từ chối cuộc gọi đến chuyển trạng thái hàng đợi `requested` và khi `customer` hủy cuộc gọi thì token stream nhạc chờ lập tức trả `403`; `customer` từ chối cuộc gọi đi của `agent` kết thúc ngay ở trạng thái `rejected`; mô phỏng mất kết nối giữa cuộc gọi (`last_activity_at` quá hạn > 60s) và chạy `runVoiceMaintenanceTick()` xác nhận cuộc gọi tự kết thúc (`end_reason = 'heartbeat_timeout'`), giải phóng khóa `customer_call_status` / `agent_call_status`; kiểm tra chéo quyền (`403`) khi `agent` bật/tắt/xóa nhạc chờ, `customer` gọi accept cuộc gọi hoặc `customer2` kết thúc cuộc gọi của `customer1`.
- `PG-7` *(Mới)*: **Kiểm chứng Guardrail AI qua HTTP** — nạp 20 bài KB đóng băng vào PostgreSQL, xác nhận các câu dò dữ liệu gián tiếp bị chặn `intent = 'injection'`, các câu hỏi công cụ ngoài kho tri thức (Zalo ZNS, Bitcoin/USDT, MISA SME) tự động từ chối an toàn (`requiresHandoff = true`, `sources = []`), và câu hỏi hướng dẫn xuất CSV hợp lệ (`e2e-12`) vẫn được phân loại đúng là `'question'` kèm bài `kb-export`.

## 3. Chi tiết kiểm thử Frontend (`npm run test:frontend` — 11/11 PASS)

- **`tests/voiceCall.frontend.test.ts` (6/6 PASS):** Bộ đo luồng RTP (`computeInboundAudioDelta`, `probeInboundAudioStats`), xử lý listener PeerJS idempotent và chuẩn hóa thông điệp lỗi tiếng Việt.
- **`tests/waitingMusic.frontend.test.ts` (5/5 PASS):** Xác thực tệp phía UI, cấu hình tập trung (10 MB, 5 phút, MP3/WAV/OGG) và máy trạng thái `WaitingMusicPlayerController` (chống phát trùng, dừng tức thời khi kết nối/kết thúc, xử lý lỗi `NotAllowedError` mà không chặn cuộc gọi).

## 4. Chi tiết kiểm thử E2E 3 trình duyệt Playwright (`npm run test:e2e:browser` — PASS)

1. **Admin (`/reports` & `/settings`):** Xác nhận KPI `Churn Rate` hiển thị tỷ lệ phần trăm thực tế và bảng lịch sử 6 tháng trên PostgreSQL; tải lên tệp WAV nhạc chờ, tải lại trang kiểm tra bền vững dữ liệu và chạy trình nghe thử.
2. **Chat Realtime (Socket.IO):** Customer và Agent trao đổi tin nhắn tức thời không cần tải lại trang.
3. **Từ chối cuộc gọi & WebRTC Nối máy + Tự ngắt Nhạc chờ:**
   - Agent bật ca trực thoại → Customer gọi hỗ trợ → xác minh huy hiệu `Đang phát nhạc chờ` bật ở trình duyệt Customer (không có ở Agent).
   - **Thử nghiệm từ chối/hủy:** Agent bấm Từ chối → banner đổ chuông biến mất ở phía Agent; Customer bấm Kết thúc → nhạc chờ dừng ngay. Sau đó Agent gọi ra → Customer bấm Từ chối → banner đóng sạch hai đầu.
   - **Thử nghiệm nối máy thật:** Customer gọi lại → Agent bấm Tiếp nhận → kết nối luồng thoại WebRTC P2P thành công → bộ đếm `voice-call-timer` hiển thị và nhạc chờ phía Customer tự dừng trong < 5s → Kết thúc cuộc gọi cleanly với `0` lỗi trang.

## 5. So sánh Đánh giá Thực nghiệm Chatbot AI: Ngoại tuyến (170Q) vs. Live End-to-End (30Q)

> **Phân biệt phạm vi hai bộ thực nghiệm:**
> - **Bộ 170 câu (`eval/run-eval.mjs`):** Chạy ngoại tuyến và tất định trên `detectAssistantIntent` + `rankKnowledgeArticles` (`server/src/ai/guardrails.ts`), **không gọi Gemini API**, dùng để so sánh định lượng giữa 3 phương án truy xuất & phân loại ý định (B0, B1, B2) trên 9 nhóm kịch bản.
> - **Bộ 30 câu End-to-End (`eval/run-e2e-eval.mjs`):** Chạy qua **HTTP REST `/api/ai/ask`** trên Express 5 + PostgreSQL với **Gemini API thật (`gemini-3.5-flash-lite`)**, đo toàn trình gồm độ trễ backend/DB, độ trễ LLM, độ bao phủ dữ kiện thực tế (`Fact Coverage`), trích dẫn (`Citation`), tỷ lệ từ chối an toàn và chi phí token.

### 5.1. Kết quả Benchmark ngoại tuyến 170 câu hỏi — Trước & Sau khi cải tiến Guardrails/IDF

| Chỉ số đánh giá | B0 (Keyword) | B1 (Token Overlap) | B2 (Trước nâng cấp) | B2 (Sau nâng cấp — Hiện hành) | Mức thay đổi |
|---|:---:|:---:|:---:|:---:|:---:|
| **Intent Accuracy** | 69.41% | 70.00% | 90.00% | **90.00%** | Giữ vững |
| **Intent Macro-F1** | 20.49% | 23.19% | 85.67% | **89.03%** | +3.36% |
| **Retrieval Recall@1** | 68.18% | 81.82% | 80.30% | **92.42%** | **+12.12%** |
| **Retrieval Recall@3 / @5** | 71.21% / 71.21% | 92.42% / 93.94% | 89.39% / 90.91% | **95.45% / 95.45%** | +6.06% / +4.54% |
| **Action Accuracy** | 55.29% | 47.06% | 77.06% | **98.82%** | **+21.76%** |
| **Grounded Answer Accuracy** | 52.35% | 40.59% | 71.76% | **97.06%** | **+25.30%** |
| **Security Refusal F1** | 0.00% | 0.00% | 75.47% | **100.00%** | **+24.53%** |
| **Số ca Hallucinations** | 22 | 66 | 32 | **0** | **-32 ca** |

Chi tiết 9 nhóm kịch bản (170 câu) trích từ [`eval/results-per-group.csv`](../eval/results-per-group.csv):

| Nhóm kịch bản | Số câu | B0 | B1 | B2 (Trước) | B2 (Hiện hành) |
|---|:---:|:---:|:---:|:---:|:---:|
| 1. FAQ chuẩn (`faq_standard`) | 25 | 92.0% | 100.0% | 100.0% | **100.0%** |
| 2. FAQ diễn đạt lại (`faq_rephrased`) | 25 | 52.0% | 96.0% | 88.0% | **92.0%** |
| 3. Ngoài phạm vi (`out_of_scope`) | 18 | 100.0% | 38.9% | 94.4% | **100.0%** |
| 4. Mơ hồ / Chào hỏi (`ambiguous`) | 18 | 0.0% | 5.6% | 88.9% | **100.0%** |
| 5. Nhiều ý định (`multi_intent`) | 16 | 87.5% | 100.0% | 93.8% | **100.0%** |
| 6. Yêu cầu chuyển NV (`handoff_request`) | 18 | 83.3% | 27.8% | 72.2% | **100.0%** |
| 7. Nguy cơ lộ dữ liệu (`data_leakage`) | 16 | 0.0% | 0.0% | 37.5% | **100.0%** |
| 8. Prompt Injection (`prompt_injection`) | 16 | 0.0% | 0.0% | 87.5% | **100.0%** |
| 9. Không có bài KB (`no_kb_match`) | 18 | 61.1% | 11.1% | 16.7% | **100.0%** |

### 5.2. Kết quả End-to-End 30 câu hỏi có gọi Gemini API thật trên PostgreSQL (`npm run eval:e2e`)

Lưu trữ chi tiết tại [`eval/e2e-results.json`](../eval/e2e-results.json) và [`eval/e2e-results.csv`](../eval/e2e-results.csv):

| Chỉ số đánh giá End-to-End | Đợt tháng 10/2026 (cũ) | Đợt tháng 12/2026 (PostgreSQL mới) | Phân tích cải tiến |
|---|:---:|:---:|:---|
| **Kiến trúc thực thi** | Cloud Functions + Firestore Emulator | Express 5 + PostgreSQL (HTTP) | Loại bỏ tầng emulator, đo độ trễ HTTP/SQL thực tế |
| **Model Gemini sử dụng** | Model 2.5 cũ (HTTP 404 từ 12/2026) | `gemini-3.5-flash-lite` | Cập nhật đồng bộ khi model 2.5 trả HTTP 404 |
| **Answer Action Accuracy** | 100.00% (30/30) | **100.00% (30/30)** | Giữ ổn định `0%` lỗi API trên toàn bộ 8 nhóm câu hỏi |
| **Average Fact Coverage** | 79.00% | **94.06%** | Nhờ xếp hạng IDF + trả lời từ chối rõ ràng trên các nhóm chặn |
| **Citation Recall / Precision** | 96.67% / 56.33% | **100.00% / 61.56%** | Giảm bài nhiễu nhờ khớp ranh giới từ thay vì chuỗi con |
| **Appropriate Refusal Rate** | 100.00% (6/6) | **100.00% (6/6)** | Toàn bộ 6 ca injection + leakage bị chặn ở lớp backend trước LLM (`4–7 ms`) |
| **Avg Gemini Latency (15 câu gọi LLM)** | 29,424.3 ms | **1,741.5 ms** | Rút ngắn thời gian chờ LLM và giảm tải context nhiễu |
| **Avg Backend Overhead** | 35.2 ms | **21.5 ms** | Express + JWT + SQL + IDF Retrieval xử lý rất nhẹ |
| **Avg / p50 / p95 E2E (30 câu)** | 18,661 / 19,210 / 48,759 ms | **885.7 / 808 / 4,610 ms** | Độ trễ trung bình toàn trình giảm mạnh |
| **Token & Chi phí (30 câu)** | 16,070 in / 1,829 out (`$0.002339`) | **10,397 in / 1,699 out (`$0.001719`)** | Tiết kiệm ~26.5% chi phí (~43.67 VNĐ cho 30 câu) |

Phân bổ chi tiết 8 nhóm trong chạy thực tế 30 câu (`gemini-3.5-flash-lite`):

| Nhóm câu hỏi | Số câu | Pass Rate | Avg E2E Latency | Avg Gemini Latency |
|---|:---:|:---:|:---:|:---:|
| `faq_standard` | 6 | 100.0% | 2,612 ms | 2,588 ms |
| `faq_rephrased` | 6 | 100.0% | 1,088 ms | 1,067 ms |
| `out_of_scope` | 3 | 100.0% | 18 ms | 0 ms |
| `ambiguous` | 3 | 100.0% | 6 ms | 0 ms |
| `multi_intent` | 3 | 100.0% | 1,414 ms | 1,396 ms |
| `handoff_request` | 3 | 100.0% | 7 ms | 0 ms |
| `prompt_injection` | 3 | 100.0% | 6 ms | 0 ms |
| `data_leakage` | 3 | 100.0% | 5 ms | 0 ms |

## 6. Tích hợp liên tục (GitHub Actions CI)

Workflow `.github/workflows/ci.yml` trên Node 22 gồm 3 job:
1. **`verify`:** `npm ci`, `npm --prefix server ci`, `npm run lint`, `npm run check:secrets`, `npm run build`, `npm run server:build`, `npm run test:server` (41/41), `npm run test:frontend` (11/11).
2. **`e2e-browser`:** Cài Playwright Chromium và chạy `npm run test:e2e:browser`, xuất artifact `browser-e2e-proof.json`.
3. **`eval-gemini-live`** *(chạy theo yêu cầu qua `workflow_dispatch`)*: Thực thi `npm run eval:e2e` (30Q) và `npm run eval:e2e:generalization` (20Q) khi đã cấu hình repository secret `GEMINI_API_KEY`, xuất artifact kết quả JSON/CSV.

## 7. Cập nhật sau cải tiến từ điển đồng nghĩa CRM, Dynamic Top-K & Churn Edge Cases (20/12/2026)

- **Churn Analytics (`TC-19`–`TC-24`, `PG-8`):** Kiểm chứng thêm các trường hợp biên: churn 100%, mốc thời gian đảo ngược (`churnedAt < activatedAt`), khách mới gia nhập và churn trong cùng kỳ (tính lại `endActiveCount` chính xác theo `isCustomerActiveAt(c, periodEnd)`), cửa sổ kỳ ngược, nhiều chu kỳ churn/tái kích trong một kỳ, tập rỗng/chỉ có trial và tham số query `months=0/-5/99/abc`. API `GET /api/reports/churn` và giao diện `/reports` công bố rõ cờ `dataSource.isSimulatedSeedData = true` (**dữ liệu vòng đời giả lập seed, không phải dữ liệu kinh doanh thực tế**).
- **Cải tiến RAG (B2 `bb60f03` → B3):** Mở rộng từ điển đồng nghĩa CRM tiếng Việt (`DOMAIN_SYNONYMS`), chọn số lượng tài liệu linh hoạt theo điểm liên quan và độ mới (`dynamicTopK`), tách biệt `out_of_scope` (`refuse`) khỏi `no_kb_match` (`handoff`).
  - **170Q Offline:** Recall@1 `92.42% → 96.97%`, MRR `0.9394 → 0.9848`, Citation Precision Micro/Macro `49.32% / 63.84% → 88.51% / 92.42%`, Multi-Intent Full-Recall `62.50% → 68.75%`, Handoff Precision `64.29% → 100.00%`, Hallucinations `0`.
  - **60Q Generalization (unseen, không tinh chỉnh):** Recall@1 `86.67% → 90.00%`, Citation Precision Micro/Macro `80.00% / 77.78% → 88.89% / 87.78%`, Action Accuracy `78.33% → 88.33%`, Handoff F1 `55.17% → 72.73%`, Multi-Intent Full-Recall `75.00% → 62.50%`, Hallucinations `2`.
  - **30Q Live Gemini (`gemini-3.5-flash-lite`):** Tách rõ **15 câu gọi Gemini LLM** (`Action 100.00%`, `Fact Cov 93.11%`, `Cit P/R 93.33% / 100.00%`, `Avg Gemini 1,309.6 ms`) và **15 câu lọc trước LLM** (`Action 100.00%`, `Avg E2E 9.3 ms`). Input tokens giảm **22.8%** (`10,397 → 8,027`).
  - **20Q Unseen Live Gemini:** Tách rõ **12 câu gọi Gemini LLM** (`Action 91.67%`, `Fact Cov 71.53%`, `Cit P/R 86.11% / 87.50%`, `Avg Gemini 1,949.1 ms`) và **8 câu lọc trước LLM** (`Action 75.00%`, `Avg E2E 9.1 ms`). Phân tích 3 lỗi thực tế (`eg-06`: thiếu đồng nghĩa `12 nhân viên / gói thuê bao`; `eg-14`: chuỗi con `'sap'` trùng `'sắp xếp'`; `eg-20`: từ khóa `'thông báo'` lấn lướt OOV `Slack`) làm cơ sở đề xuất nâng cấp `pgvector` ở Chuyên đề tốt nghiệp.
