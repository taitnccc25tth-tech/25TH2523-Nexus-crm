# 08 — Runbook vận hành

## 1. Cấu hình môi trường cục bộ

Yêu cầu: **Node.js 20+** (CI sử dụng Node 22) và một phiên bản **PostgreSQL 15+** (chạy cục bộ trên máy hoặc PostgreSQL Cloud miễn phí như Supabase/Neon).

```powershell
# 1. Cài đặt gói phụ thuộc Frontend và Backend
npm ci
npm --prefix server ci

# 2. Tạo file cấu hình Backend (KHÔNG BAO GIỜ commit file này)
Copy-Item server\.env.example server\.env
```

Điền các biến trong `server/.env`:

| Biến môi trường | Bắt buộc | Mô tả |
|---|:---:|---|
| `PORT` | Không (mặc định `4000`) | Cổng lắng nghe của Express API & Socket.IO |
| `DATABASE_URL` | **Có** | Chuỗi kết nối PostgreSQL (`postgresql://user:pass@host:5432/db`). Lưu ý percent-encode các ký tự đặc biệt trong mật khẩu (`%`, `@`, `#`, `?`, `/`) |
| `DATABASE_SSL` | Có trên cloud | Đặt `true` với Supabase/Neon/Render PostgreSQL; đặt `false` với PostgreSQL local |
| `JWT_SECRET` | **Có (Production)** | Chuỗi ngẫu nhiên tối thiểu 32 ký tự để ký session JWT và audio stream token |
| `CORS_ORIGINS` | **Có** | Danh sách domain frontend được phép gọi API (phân cách bằng dấu phẩy) |
| `UPLOAD_DIR` | Không (mặc định `./uploads`) | Thư mục lưu tệp âm thanh nhạc chờ phía backend |
| `GEMINI_API_KEY` | Tùy chọn | API key từ Google AI Studio (chỉ nằm ở backend, không đặt vào `VITE_*`) |
| `GEMINI_MODEL` | Không (mặc định `gemini-3.5-flash-lite`) | Model Gemini sử dụng |
| `FRONTEND_URL` | **Có** | URL frontend công khai dùng để sinh liên kết đặt lại mật khẩu |

> Xem hướng dẫn tạo DB PostgreSQL local và cloud chi tiết tại [POSTGRESQL_SETUP.md](POSTGRESQL_SETUP.md).

## 2. Migration, Seed dữ liệu mẫu và Khởi chạy

```powershell
# Tạo 24 bảng (23 bảng nghiệp vụ + schema_migrations) và toàn bộ index trên PostgreSQL
npm run db:migrate

# Nạp 4 tài khoản demo (Admin, Manager, Agent, Customer), dữ liệu CRM và Knowledge Base mẫu
npm run db:seed
```

Mở 2 cửa sổ terminal để chạy ứng dụng:

```powershell
# Terminal 1: Backend Express + Socket.IO (cổng 4000)
npm run server:dev

# Terminal 2: Frontend React + Vite (cổng 5173)
npm run dev
```

Kiểm tra nhanh trạng thái backend tại `http://127.0.0.1:4000/api/health` (kỳ vọng `{"ok":true,"database":"pg","storage":"local_disk","realtime":"socket.io"}`) và mở giao diện tại `http://localhost:5173`.

## 3. Xoay vòng khóa bí mật (Secret Rotation)

### 3.1. Khi cần xoay vòng `GEMINI_API_KEY`
1. Tạo API key mới trong Google AI Studio / Google Cloud Console và thu hồi (revoke) key cũ.
2. Cập nhật biến `GEMINI_API_KEY` trong `server/.env` (local) hoặc bảng Environment Variables trên nền tảng host (Render/Koyeb).
3. Khởi động lại tiến trình backend và kiểm tra `geminiConfigured: true` tại `/api/health`.
4. Kiểm thử 1 câu hỏi AI có bài KB `published` và kiểm tra bản ghi mới trong bảng `ai_logs` có `status = 'success'`.

### 3.2. Khi cần xoay vòng `JWT_SECRET`
1. Sinh chuỗi ngẫu nhiên mới (ví dụ `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`).
2. Cập nhật `JWT_SECRET` trong `server/.env` / host environment và khởi động lại backend.
3. Mọi phiên đăng nhập JWT cũ và audio stream token cũ sẽ tự động hết hiệu lực ngay lập tức; người dùng đăng nhập lại bình thường.

> Lưu ý bảo mật: không đặt `DATABASE_URL`, `JWT_SECRET` hay `GEMINI_API_KEY` trong `VITE_*`, `README.md`, mã nguồn hoặc Git commit. Hãy thay mới (rotate) bất kỳ khóa nào từng xuất hiện trong trao đổi trước khi triển khai công khai.

## 4. Chạy toàn bộ bộ kiểm thử tự động

```powershell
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

## 5. Checklist triển khai Production

- [ ] Cơ sở dữ liệu PostgreSQL đã tạo và sao lưu tự động (Supabase / Neon / Render PostgreSQL).
- [ ] Nếu triển khai Backend trên môi trường IPv4-only (ví dụ Render Free) kết nối tới Supabase, sử dụng chuỗi **Session Pooler** của Supabase cho `DATABASE_URL`.
- [ ] Biến môi trường backend đã thiết lập đầy đủ (`NODE_ENV=production`, `DATABASE_URL`, `DATABASE_SSL=true`, `JWT_SECRET` ngẫu nhiên ≥ 32 ký tự, `CORS_ORIGINS`, `FRONTEND_URL`, `GEMINI_API_KEY`).
- [ ] Lệnh khởi động backend chạy `npm run db:migrate && npm run start` (từ `server/`).
- [ ] Frontend đã build với `VITE_API_BASE_URL` trỏ về URL HTTPS của backend.
- [ ] Nếu triển khai nhạc chờ trên container ổ đĩa tạm (ephemeral filesystem), gắn Persistent Disk cho `UPLOAD_DIR` hoặc nâng cấp lưu trữ đối tượng (S3/R2/Supabase Storage).
- [ ] Nếu cần gọi WebRTC vượt tường lửa doanh nghiệp nghiêm ngặt, cấu hình TURN server over TLS 443 và máy chủ PeerServer tự vận hành qua `VITE_PEERJS_*`.
- [ ] Đã chạy kiểm thử khói (smoke test): `/api/health`, đăng nhập 4 vai trò, chat realtime Socket.IO, upload/nghe thử nhạc chờ và thực hiện cuộc gọi thoại.

## 6. Đóng gói mã nguồn sạch nộp bài

```powershell
npm run check:secrets
npm run package:submission
```

Script `scripts/package-submission.ps1` tạo tệp zip tại `submission/nexuscrm-ai-submission-<timestamp>.zip`, tự động loại trừ `node_modules`, `server/node_modules`, `dist`, `server/dist`, `server/uploads`, `.git`, `shipcraft`, `.env`, `*.local`, `service-account*.json`, `*.log`, `acq-*` và in mã băm SHA-256.

## 7. Quy trình Rollback

- **Backend / Frontend:** Triển khai lại commit ổn định trước đó trên nền tảng host (Render/Koyeb/Vercel).
- **Cơ sở dữ liệu:** Các migration trong `server/migrations/` là cộng thêm (additive) và dùng `IF NOT EXISTS`; trước mọi thay đổi phá hủy schema cần chụp bản sao lưu `pg_dump`.
- **Tệp nhạc chờ:** Đường dẫn lưu trữ theo phiên bản (`settings/voice/waiting-music/{versionId}/{safeName}`) đảm bảo lỗi upload/replace không bao giờ làm hỏng tệp đang phục vụ.
