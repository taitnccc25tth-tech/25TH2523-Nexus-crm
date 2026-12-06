# 09 — Báo cáo nghiệm thu

- **Ngày:** 2026-10-17
- **Phạm vi:** mã nguồn NexusCRM AI trong `d:\testcrm`.
- **Phương pháp:** đọc mã nguồn, chạy build/lint/unit/rules/eval/E2E/preflight/secret scan, đối chiếu tài liệu với code; phần không chạy được ghi rõ.

## 1. Bảng nghiệm thu

| Mã | Tiêu chí | Kết quả | Bằng chứng / điều kiện |
|---|---|---|---|
| T1 | Build frontend + functions | **PASS** | EXIT=0; cảnh báo bundle 977.78 kB |
| T2 | Lint | **PASS** | 0 error, 8 warning |
| T3 | Unit test backend | **PASS** | 36 pass / 0 fail |
| T4 | Firestore Rules | **PASS** | 13/13 pass, 0 fail |
| T5 | Storage Rules | **PASS** | 3/3 pass, 0 fail |
| T6 | Tài liệu thiết kế | **PASS** | 10 file trong `docs/` (README + 01–09) |
| T7 | Đóng gói + git | **PASS** | `package:submission` + repo git + commit |
| T8 | Retrieval eval | **PASS** | Chạy lại trong phiên: B2 P=0.9231, R=1.0000, Acc=0.9412 |
| T9 | E2E emulator 4 role | **PASS** | 10/10 pass, 0 fail, exit 0 (chạy lại 2026-10-25; 9 test cũ trong `acq-e2e5.txt`) |
| T10 | E2E trình duyệt (UI) | **NOT TESTED** | Chưa có browser test suite |
| T11 | Chatbot live với Gemini | **NOT TESTED** | Cần key mới sau rotate |
| T12 | Deploy production | **NOT TESTED** | Ngoài phạm vi audit |
| T13 | CI Node 22 | **PASS** | `.github/workflows/ci.yml` chạy build/lint/unit/rules/eval/E2E |
| T14 | App Check | **PASS (opt-in)** | Client + Functions helper; enforcement tắt mặc định |
| T15 | Predeploy hooks | **PASS** | `firebase.json` build functions + hosting |
| T16 | Secret hygiene | **CHƯA ĐẠT** | Key cũ chưa revoke/rotate (chủ dự án hoãn) |

## 2. Trạng thái các blocker

| Blocker | Trạng thái | Ghi chú |
|---|---|---|
| B1. Gemini key lộ | **Chưa xử lý tại đây** | Cần chủ dự án revoke + tạo key mới + `firebase functions:secrets:set`. Runbook mục 2 |
| B2. Rules test fail do thiếu emulator | **Đã giải quyết** | Chạy qua `emulators:exec`: 13/13 và 3/3 pass |
| B3. Thiếu `docs/` | **Đã giải quyết** | README + 01–09 |
| B4. `.firebaserc` trỏ project demo | **Đã giảm thiểu** | Không đổi project id (không có id thật); `preflight:deploy` + quy trình `firebase use` |
| B5. Gói lẫn node_modules/dist/secret/log | **Đã giải quyết** | `package:submission` loại trừ; `check:secrets` |
| B6. Không có git | **Đã giải quyết** | `git init` + commit nội dung sạch |
| B7. Thiếu E2E 4 role | **Đã giải quyết** | `tests/e2e.emulator.test.mjs`, 10/10 pass |
| B8. Thiếu CI, App Check, predeploy | **Đã giải quyết** | `ci.yml`, `shared/appCheck.ts`, `firebase.json` predeploy |

## 2b. Bổ sung 2026-10-25 — lỗ hổng gán việc cho tài khoản inactive/customer

| Blocker | Trạng thái | Ghi chú |
|---|---|---|
| B9. Gán ticket/hội thoại cho tài khoản `isActive = false` hoặc tài khoản customer | **Đã giải quyết** | `assertAssignableStaff` dùng chung cho `assignTicket`, `createTicket`, `escalateConversation`; E2E 10/10 gồm test hồi quy |

| Mã | Tiêu chí | Kết quả | Bằng chứng |
|---|---|---|---|
| T9 | E2E emulator 4 role | **PASS** | 10/10 pass, 0 fail, exit 0 (chạy lại 2026-10-25) |

> Mục 1 và mục 2 ở trên đã cập nhật theo số liệu hiện hành: T9 = **10/10**, B7 = **10/10** (9 test gốc + 1 test hồi quy bảo mật).

## 3. Kết luận

### Đủ điều kiện nộp gói bài (source + docs + test evidence)

**CÓ**, với điều kiện:

1. Chủ dự án **revoke key Gemini cũ** trước khi gửi bài; nếu chưa, gói bài vẫn bị coi là có rủi ro bảo mật.
2. Gói nộp tạo bằng `npm run package:submission`, không zip thủ công cả workspace.
3. Người nhận hiểu T10–T12 là **NOT TESTED**, không phải pass.

### Đủ điều kiện vận hành production

**CHƯA**, vì còn:

- Key Gemini chưa rotate và chưa xác nhận key cũ bị vô hiệu.
- Chưa chạy E2E trình duyệt và chatbot với Gemini thật.
- Chưa deploy thử lên project thật; `.firebaserc` vẫn là project demo.
- Chưa cấu hình App Check enforcement, giám sát/alerting và budget.

## 4. Việc còn lại và người phụ trách

| # | Việc | Owner | Điều kiện hoàn thành |
|---|---|---|---|
| 1 | Revoke key cũ, tạo key mới, set Secret Manager | Chủ dự án | Key cũ trả 401/403; `ai_logs` success với key mới |
| 2 | Chạy E2E trình duyệt 4 role và chatbot live | QA | Có log/video + kết quả từng bước |
| 3 | Chọn project thật, `firebase use`, deploy staging | DevOps | `preflight:deploy` PASS + smoke test |
| 4 | Bật App Check enforcement, alerting, budget | DevOps | Cấu hình được xác nhận |

## 5. Checklist ký nghiệm thu

- [x] Build, lint, unit test có log
- [x] Firestore Rules 13/13, Storage Rules 3/3
- [x] E2E emulator 4 role 10/10 (gồm test hồi quy assignee inactive/customer)
- [x] Tài liệu kiến trúc, dữ liệu, use case, sequence, phân quyền, data dictionary
- [x] Báo cáo kiểm thử trung thực, có mục NOT TESTED
- [x] Script quét secret, preflight, packaging
- [x] CI Node 22 + predeploy hooks + App Check opt-in
- [x] Git repo + commit
- [ ] Key Gemini cũ đã revoke
- [ ] E2E trình duyệt và deploy staging đã chạy

**Verdict:** `READY_FOR_SOURCE_SUBMISSION` sau khi hoàn tất mục 1; `NOT_READY_FOR_PRODUCTION` cho đến khi hoàn tất mục 1–4.
