# 07 — Báo cáo kiểm thử

- **Ngày chạy:** 2026-10-17
- **Môi trường:** Windows/PowerShell; Node local `v24.21.0`; Functions runtime `nodejs22`; Firebase CLI `15.33.0`; Java `25.0.4` (Temurin).
- **Nguyên tắc:** chỉ ghi kết quả có log/exit code; phần chưa chạy ghi “NOT TESTED”.

## 1. Tổng hợp

| Hạng mục | Lệnh | Kết quả | Bằng chứng |
|---|---|---|---|
| Build frontend | `npm run build` | **PASS** (EXIT=0), cảnh báo bundle 977.78 kB | `acq-build.log` |
| Build functions | `npm run build:functions` | **PASS** (EXIT=0) | `acq-build-fn3.txt`, `functions/lib/index.js` |
| Lint | `npm run lint` | **PASS** 0 error, 8 warning | `acq-lint2.txt` |
| Unit test functions | `npm run test:functions` | **PASS** 36 pass / 0 fail | `acq-test-fn.log` |
| Firestore Rules | `npm run test:rules` | **PASS** 13/13, 0 fail | `acq-rules-fs.txt` |
| Storage Rules | `npm run test:storage-rules` | **PASS** 3/3, 0 fail | `acq-rules-st.txt` |
| Retrieval eval | `npm run eval:retrieval` | **PASS** chạy lại trong phiên; B2 P=0.9231, R=1.0000, Acc=0.9412 | `acq-eval.txt` |
| Preflight deploy | `npm run preflight:deploy` | **PASS** với 2 warning | `acq-preflight.txt` |
| Secret scan | `npm run check:secrets` | **PASS** 0 phát hiện | `acq-secrets2.txt` |
| E2E emulator 4 role | `npm run test:e2e` | **PASS** 10/10, 0 fail, exit 0 | `acq-e2e5.txt` (9 test cũ) + chạy lại 2026-10-25 (10 test) |
| E2E trình duyệt (UI) | — | **NOT TESTED** | Chưa có browser test suite |
| Gemini live | — | **NOT TESTED** | Cần key mới sau rotate |
| Deploy thật | — | **NOT TESTED** | Ngoài phạm vi audit |

## 2. Firestore Rules — 13 test

Chạy qua `firebase emulators:exec --only firestore`: 13/13 PASS, 0 fail. Phạm vi: customer chỉ đọc ticket/comment public của mình; không đọc profile khách khác, internal note, ticket event, ai log, ticket counter; agent chỉ đọc ticket trong scope; client không tạo/sửa ticket hay role. Các dòng `PERMISSION_DENIED` trong log là mong đợi của `assertFails`.

## 3. Storage Rules — 3 test

3/3 PASS: unauthenticated, customer và staff đều không đọc/ghi được object khi bucket đang khoá. Có cảnh báo JVM `sun.misc.Unsafe` từ Java 25; không ảnh hưởng kết quả.

## 4. Unit test functions

`tsx --test test/*.test.ts` với 7 file (`aiFailure`, `authorization`, `customerDomain`, `handoff`, `intent`, `knowledgeRetrieval`, `ticketDomain`): **36 pass / 0 fail**.

## 5. Retrieval & RAG Benchmark (170 câu hỏi, 20 bài KB)

Đánh giá thực nghiệm so sánh 3 baseline theo đề cương tốt nghiệp trên cùng bộ dữ liệu 170 câu hỏi tiếng Việt chia đều 9 nhóm kiểm thử:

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
| **Refusal F1 (Bảo mật/Chặn injection)** | 0.00% | 0.00% | **75.47%** |
| **Số ca trả lời ảo (Hallucinations)** | 22 | 58 | **32** |
| **Thời gian phản hồi Median (p50)** | 0.495 ms | 2.710 ms | 1.828 ms |
| **Thời gian phản hồi 95th (p95)** | 0.837 ms | 6.474 ms | 4.461 ms |
| **Tỷ lệ lỗi (Error Rate)** | **0.00%** | **0.00%** | **0.00%** |

Kết quả chi tiết xuất ra các file: `functions/eval/results-summary.csv`, `results-per-group.csv`, `results-per-question.csv`, `failure-cases.csv`.

## 6. E2E emulator — 4 role

`npm run test:e2e` build functions rồi chạy `firebase emulators:exec --only auth,firestore,functions "node --test tests/e2e.emulator.test.mjs"`. Suite tự tạo user/profile cho 5 tài khoản (admin, manager, agent, agent2, customer) bằng Admin SDK resolve từ `functions/node_modules`, seed customer/ticket chéo, gọi callable thật và đọc Firestore thật qua Rules: **10/10 pass, 0 fail, exit 0** (~83 s).

Các nhóm kiểm chứng: 4 role lấy đúng profile; gọi không token bị `unauthenticated`; customer tạo ticket cho mình nhưng không tạo hộ người khác; customer không ghi internal note, không đổi status, không gán agent; agent nhận ticket, comment internal/public, resolve, agent reopen bị chặn còn manager reopen PASS; Rules chặn đọc ticket/internal comment của người khác; `listTickets` scope đúng theo agent; handoff chatbot tạo ticket `source=chatbot` gắn conversation và agent claim được; customer không gửi internal message và chỉ thấy message public.

Đây là E2E qua callable + Rules trên emulator, **không phải** E2E trình duyệt (không chạy UI React). Gemini live vẫn **NOT TESTED** vì chưa có key mới.

## 7. Ghi nhận về build functions

`functions/lib` từng thiếu và `build:functions` từng EXIT=1 trong phiên trước; chạy trực tiếp `npx tsc` trong `functions` cho EXIT=0 và tạo `lib/index.js`. Trong phiên này `npm run build:functions` PASS ngay.

## 8. Cảnh báo và rủi ro

1. **Node local 24 vs runtime 22:** CI pin Node 22 (`.github/workflows/ci.yml`); log E2E local có cảnh báo `Using node@24 from host`, không đổi kết quả.
2. **Bundle 977.78 kB:** Vite cảnh báo chunk lớn; không chặn build.
3. **Java 25:** cảnh báo `sun.misc.Unsafe` của rules runtime; theo dõi khi nâng Firebase CLI.
4. **`predeploy` đã bật:** `firebase.json` build functions trước khi deploy functions và build frontend trước khi deploy hosting.
5. **Rules test trước đó fail:** do chạy `node --test` trực tiếp khi thiếu emulator (`ECONNREFUSED 127.0.0.1:8080`), không phải Rules sai.
6. **Artifact local:** `acq-*`, `*-debug.log`, `.env.local`, `functions/.secret.local` không được đóng gói.
7. **App Check mặc định tắt:** chỉ bật khi deploy với `ENFORCE_APP_CHECK=true`; bật trước khi đăng ký web app + reCAPTCHA key sẽ làm callable trả `appCheck/invalid-app-check-token`.

## 9. Bản bổ sung 2026-10-25 — vá lỗ hổng gán việc cho tài khoản inactive

- **Lỗ hổng:** `assignTicket` và `createTicket` chỉ kiểm tra role của assignee, không kiểm tra `isActive`; `escalateConversation` cũng chỉ kiểm tra role. Hệ quả: có thể gán ticket/hội thoại cho tài khoản đã bị vô hiệu hoá.
- **Bản vá:** thêm `assertAssignableStaff(userId)` trong `functions/src/shared/access.ts` (kiểm tra tồn tại → role staff → `isActive === true`), dùng chung cho cả 3 callable. Mã lỗi mới: `ASSIGNEE_NOT_STAFF`, `ASSIGNEE_NOT_ACTIVE` (giữ `AGENT_NOT_FOUND`).
- **Test hồi quy:** `tests/e2e.emulator.test.mjs` có thêm test thứ 10 `disabled staff and customer accounts can never be assigned work`.

Kết quả chạy lại sau bản vá (2026-10-25):

| Hạng mục | Lệnh | Kết quả |
|---|---|---|
| Build functions | `npm run build:functions` | **PASS** (EXIT=0) |
| Typecheck | `npx tsc --noEmit` (functions) | **PASS** (không lỗi) |
| Lint | `npm run lint` | **PASS** 0 error, 8 warning |
| Unit test functions | `npm run test:functions` | **PASS** 36 pass / 0 fail |
| Firestore Rules | `npm run test:rules` | **PASS** 13 pass / 0 fail |
| Storage Rules | `npm run test:storage-rules` | **PASS** 3 pass / 0 fail |
| E2E emulator | `npm run test:e2e` | **PASS** 10 pass / 0 fail (9 test cũ + 1 test hồi quy) |
| Retrieval eval | `npm run eval:retrieval` | **PASS** B2 P=0.9231, R=1.0000, Acc=0.9412 |
| Secret scan | `npm run check:secrets` | **PASS** 0 phát hiện; WARN 2 file local-only (`.env.local`, `functions/.secret.local`) |

> Ghi chú: mục 1 và mục 6 ở trên đã cập nhật theo số liệu hiện hành **10/10** (9 test gốc + 1 test hồi quy bảo mật).

## 10. Kết luận kiểm thử

- Toàn bộ phần tự động hóa được (build, lint, unit, Firestore rules, Storage rules, retrieval eval, E2E 4 role, preflight, secret scan) **PASS** với bằng chứng.
- CI Node 22 chạy lại các bước trên.
- Phần phụ thuộc secret/môi trường thật (Gemini live, deploy staging, E2E trình duyệt) **chưa kiểm chứng**; không tuyên bố pass.
