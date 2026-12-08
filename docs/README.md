# Tài liệu hệ thống NexusCRM AI

Bộ tài liệu này mô tả hệ thống **đúng theo mã nguồn hiện tại** trên nền tảng **React 19 + Express 5 + PostgreSQL + JWT + Socket.IO + PeerJS/WebRTC + Gemini AI**, phục vụ báo cáo, kiểm thử và nghiệm thu.

## Danh mục

| # | Tài liệu | Nội dung |
|---|---|---|
| 00 | [Cài đặt & Triển khai PostgreSQL](POSTGRESQL_SETUP.md) | Cài PostgreSQL cục bộ / cloud (Supabase, Neon), migration, seed và deploy miễn phí |
| 01 | [Kiến trúc hệ thống](01-architecture.md) | Thành phần, ranh giới tin cậy, phân lớp backend Express, cấu hình AI & Realtime |
| 02 | [Mô hình dữ liệu](02-data-model.md) | ERD quan hệ 24 bảng PostgreSQL (23 bảng nghiệp vụ + `schema_migrations`), cô lập 3 tầng Voice Calling |
| 03 | [Use case & tác nhân](03-use-cases.md) | UC-01…UC-18 gồm CRM, Ticket, Chat Realtime, Chatbot AI, Voice Call và Nhạc chờ |
| 04 | [Sequence diagram](04-sequence-diagrams.md) | Sơ đồ tuần tự đăng nhập JWT, tạo ticket, chat + AI + handoff, gọi thoại & nhạc chờ |
| 05 | [Ma trận phân quyền](05-permission-matrix.md) | Toàn bộ 68 REST API endpoints, phòng Socket.IO theo vai trò, signed audio stream |
| 06 | [Từ điển dữ liệu](06-data-dictionary.md) | Chi tiết từng cột, kiểu SQL, ràng buộc CHECK/FK trên cả 24 bảng PostgreSQL |
| 07 | [Báo cáo kiểm thử](07-test-report.md) | Kết quả build, lint, unit/integration PostgreSQL, frontend test, Playwright E2E 3 trình duyệt & Benchmark AI |
| 08 | [Runbook vận hành](08-operations-runbook.md) | Cấu hình `.env`, xoay vòng secret, migration/seed, kiểm thử, triển khai và đóng gói |
| 09 | [Báo cáo nghiệm thu](09-acceptance-report.md) | Bảng tiêu chí nghiệm thu T1–T14 và kết luận bàn giao |
| 10 | [Báo cáo Voice Calling & Nhạc chờ](voice-calling/VOICE_CALLING_IMPLEMENTATION_REPORT.md) | Thiết kế chi tiết tổng đài WebRTC/PeerJS 3 tầng và quản trị nhạc chờ phía Admin |

## Cách tái lập bằng chứng kiểm thử

```powershell
npm ci
npm --prefix server ci
npm run lint
npm run check:secrets
npm run build
npm run server:build
npm run test:server
npm run test:frontend
npm run eval:retrieval
npm run eval:e2e
npm run test:e2e:browser
```

## Quy ước kiến trúc

- `server/src/` là backend **Express 5 + TypeScript + PostgreSQL (`pg`) + Socket.IO**, chạy trên Node.js 20+ (CI chuẩn hóa Node 22).
- `src/` là ứng dụng SPA React 19 + Vite; toàn bộ thao tác đọc/ghi dữ liệu, phân quyền (RBAC), gọi Gemini AI và kiểm soát cuộc gọi đều đi qua Backend API, không truy vấn cơ sở dữ liệu hay lưu API key trên trình duyệt.
- Các bài kiểm thử tự động (`npm run test:server`, `npm run test:e2e:browser`) dùng `PGlite` (`TEST_USE_PGLITE=true`) hoàn toàn cô lập trong bộ nhớ để đảm bảo tái lập nhanh và không ảnh hưởng dữ liệu PostgreSQL thật.
