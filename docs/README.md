# Tài liệu NexusCRM AI

Bộ tài liệu này mô tả hệ thống **đúng theo mã nguồn hiện tại** trong workspace, phục vụ nghiệm thu và bàn giao. Mọi hành vi được ghi kèm tên file/collection để người đọc đối chiếu.

## Danh mục

| # | Tài liệu | Nội dung |
|---|----------|----------|
| 01 | [Kiến trúc](01-architecture.md) | Thành phần, ranh giới tin cậy, luồng dữ liệu, giới hạn |
| 02 | [Mô hình dữ liệu](02-data-model.md) | ERD, quan hệ collection/subcollection |
| 03 | [Use case & tác nhân](03-use-cases.md) | UC-01…UC-15, điều kiện trước/sau, lỗi |
| 04 | [Sequence diagram](04-sequence-diagrams.md) | Đăng nhập, tạo ticket, chat + AI, handoff, đổi trạng thái, provisioning |
| 05 | [Ma trận phân quyền](05-permission-matrix.md) | 27 callables, đọc Firestore, Storage, collection backend-only |
| 06 | [Từ điển dữ liệu](06-data-dictionary.md) | Từng trường, kiểu, nơi ghi |
| 07 | [Báo cáo kiểm thử](07-test-report.md) | Bằng chứng build/lint/unit/rules/eval/E2E 4 role |
| 08 | [Runbook vận hành](08-operations-runbook.md) | Chọn project, rotate secret, deploy, seed, đóng gói |
| 09 | [Báo cáo nghiệm thu](09-acceptance-report.md) | Bảng T1–T16 và kết luận |

## Cách tái lập bằng chứng

```powershell
npm ci
npm --prefix functions ci
npm run build
npm run build:functions
npm run lint
npm run test:functions
npm run test:rules
npm run test:storage-rules
npm run eval:retrieval
npm run test:e2e
npm run check:secrets
npm run preflight:deploy
```

`npm run test:rules` và `npm run test:storage-rules` **bắt buộc** chạy qua `firebase emulators:exec` (đã cấu hình trong `package.json`). Chạy `node --test tests/*.mjs` trực tiếp sẽ thất bại vì không có emulator.

## Quy ước

- `functions/src` là backend Cloud Functions v2, runtime `nodejs22`.
- `src` là SPA React; mọi thao tác ghi nhạy cảm đi qua callable, không ghi trực tiếp Firestore.
- Firestore Rules chỉ bảo vệ **đọc phía client**; Admin SDK bỏ qua Rules nên kiểm tra quyền ở backend là bắt buộc.
- Các giá trị như `nexuscrm-ai-demo-1000` trong `.firebaserc` là project mặc định của workspace, **không** đồng nghĩa project triển khai thật. Xem [runbook](08-operations-runbook.md).
