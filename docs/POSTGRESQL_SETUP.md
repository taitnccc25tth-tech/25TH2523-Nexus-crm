# NexusCRM AI — Hướng dẫn cài đặt & triển khai PostgreSQL

Dự án chạy hoàn toàn độc lập trên kiến trúc **React 19 + Vite + Express 5 + PostgreSQL + JWT + Socket.IO + PeerJS/WebRTC + Local Disk Storage** (backend trong thư mục `server/`).

---

## 1. Cấu hình PostgreSQL (Chọn 1 trong 2 cách)

### Cách A — Cài PostgreSQL trên máy Windows
1. Tải và cài đặt PostgreSQL (bản 16 hoặc 17) từ [postgresql.org/download/windows](https://www.postgresql.org/download/windows/).
2. Tạo database trống tên `nexuscrm` (bằng pgAdmin hoặc `psql`):
   ```sql
   CREATE DATABASE nexuscrm;
   ```
3. Sao chép `server/.env.example` thành `server/.env` và cập nhật dòng `DATABASE_URL`:
   ```env
   DATABASE_URL=postgresql://postgres:MAT_KHAU_CUA_BAN@127.0.0.1:5432/nexuscrm
   DATABASE_SSL=false
   JWT_SECRET=thay-bang-chuoi-ngau-nhien-toi-thieu-32-ky-tu
   ```

### Cách B — Dùng PostgreSQL Cloud miễn phí (Supabase hoặc Neon — Không cần thẻ tín dụng)
1. Tạo project miễn phí tại [supabase.com](https://supabase.com) hoặc [neon.tech](https://neon.tech) và lấy chuỗi kết nối `DATABASE_URL`.
2. Sao chép `server/.env.example` thành `server/.env`:
   ```env
   DATABASE_URL=postgresql://user:pass@host.supabase.co:5432/postgres
   DATABASE_SSL=true
   JWT_SECRET=thay-bang-chuoi-ngau-nhien-toi-thieu-32-ky-tu
   ```
   *(Lưu ý: nếu mật khẩu chứa ký tự đặc biệt như `%`, `@`, `#`, `?`, `/` hãy mã hóa URL percent-encoding trước khi điền vào `DATABASE_URL`.)*

*(Tùy chọn AI Gemini)*: Nếu muốn dùng Trợ lý AI sinh câu trả lời từ Gemini, thêm `GEMINI_API_KEY=...` vào `server/.env` (lấy miễn phí tại Google AI Studio).

---

## 2. Khởi tạo bảng (Migration), Seed dữ liệu & Chạy ứng dụng

```powershell
# 1. Cài dependencies (nếu chưa cài)
npm install
npm --prefix server install

# 2. Tạo toàn bộ 24 bảng & index PostgreSQL (23 bảng nghiệp vụ + schema_migrations)
npm run db:migrate

# 3. Nạp dữ liệu & 4 tài khoản demo
npm run db:seed
```

Mở **2 cửa sổ terminal**:
- Terminal 1 (Backend PostgreSQL API + Socket.IO ở cổng `4000`):
  ```powershell
  npm run server:dev
  ```
- Terminal 2 (Frontend React + Vite ở cổng `5173`, tự proxy `/api` và `/socket.io` sang cổng `4000`):
  ```powershell
  npm run dev
  ```

Truy cập `http://localhost:5173` và đăng nhập bằng 1 trong 4 tài khoản mẫu (mật khẩu mặc định `NexusCRM@2026`):
- **Admin:** `admin@nexuscrm.local` (quản trị hệ thống, cấp tài khoản, tải lên/nghe thử/bật-tắt/xóa **Nhạc chờ cuộc gọi** tại `/settings`)
- **Manager:** `manager@nexuscrm.local`
- **Agent:** `agent@nexuscrm.local`
- **Customer:** `customer@nexuscrm.local`

---

## 3. Đưa lên Host miễn phí sau này (100% không cần thẻ tín dụng)

1. **Database:** Tạo PostgreSQL miễn phí trên **Supabase** hoặc **Neon**.
2. **Backend (`server/`):** Deploy thư mục `server/` lên **Render** hoặc **Koyeb**:
   - Build command: `npm install && npm run build`
   - Start command: `npm run db:migrate && npm run start`
   - Biến môi trường: `NODE_ENV=production`, `DATABASE_URL`, `DATABASE_SSL=true`, `JWT_SECRET`, `CORS_ORIGINS=https://your-frontend.vercel.app`, `FRONTEND_URL=https://your-frontend.vercel.app`, `GEMINI_API_KEY`.
   - *(Lưu ý với Supabase trên host IPv4-only như Render Free: ưu tiên dùng chuỗi **Session Pooler** của Supabase cho `DATABASE_URL`.)*
3. **Frontend (root):** Deploy lên **Vercel** hoặc **Cloudflare Pages**:
   - Build command: `npm run build` · Output directory: `dist`
   - Biến môi trường: `VITE_API_BASE_URL=https://your-backend.onrender.com`
4. **Lưu ý về file nhạc chờ trên host miễn phí:** Trên máy local hoặc VPS, tệp nhạc chờ được lưu tại `server/uploads/`. Nếu chạy trên container có ổ đĩa tạm (ephemeral disk như Render Free), hãy gắn Persistent Disk hoặc chuyển lưu trữ tệp sang Supabase Storage / S3 / R2.
