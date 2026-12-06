# NexusCRM AI — Hướng dẫn cài đặt & triển khai PostgreSQL (Không cần Firebase Blaze)

Dự án chạy hoàn toàn độc lập không dùng Firebase, trên kiến trúc **React + Vite + Express + PostgreSQL + JWT + Socket.IO + PeerJS/WebRTC + Local Disk Storage** (thư mục `server/`).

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

### Cách B — Dùng PostgreSQL Cloud miễn phí (Neon hoặc Supabase — Không cần thẻ tín dụng)
1. Tạo project miễn phí tại [neon.tech](https://neon.tech) hoặc [supabase.com](https://supabase.com) và lấy chuỗi kết nối `DATABASE_URL`.
2. Sao chép `server/.env.example` thành `server/.env`:
   ```env
   DATABASE_URL=postgresql://user:pass@ep-xxxx.aws.neon.tech/neondb?sslmode=require
   DATABASE_SSL=true
   JWT_SECRET=thay-bang-chuoi-ngau-nhien-toi-thieu-32-ky-tu
   ```

*(Tùy chọn AI Gemini)*: Nếu muốn dùng Trợ lý AI tạo câu trả lời bằng Gemini, thêm `GEMINI_API_KEY=...` vào `server/.env` (lấy miễn phí tại Google AI Studio).

---

## 2. Khởi tạo bảng (Migration), Seed dữ liệu & Chạy ứng dụng

```powershell
# 1. Cài dependencies (nếu chưa cài)
npm install
npm --prefix server install

# 2. Tạo toàn bộ bảng & index PostgreSQL
npm run db:migrate

# 3. Nạp dữ liệu & tài khoản demo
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

1. **Database:** Tạo PostgreSQL miễn phí trên **Neon** hoặc **Supabase**.
2. **Backend (`server/`):** Deploy thư mục `server/` lên **Render** hoặc **Koyeb**:
   - Build command: `npm install && npm run build`
   - Start command: `npm run db:migrate && npm run start`
   - Biến môi trường: `DATABASE_URL`, `DATABASE_SSL=true`, `JWT_SECRET`, `CORS_ORIGINS=https://your-frontend.vercel.app`, `FRONTEND_URL=https://your-frontend.vercel.app`, `GEMINI_API_KEY`.
3. **Frontend (root):** Deploy lên **Vercel** hoặc **Cloudflare Pages**:
   - Build command: `npm run build` · Output directory: `dist`
   - Biến môi trường: `VITE_API_BASE_URL=https://your-backend.onrender.com`
4. **Lưu ý về file nhạc chờ trên host miễn phí:** Trên máy local hoặc VPS, file nhạc chờ được lưu tại `server/uploads/`. Nếu chạy trên container có ổ đĩa tạm (ephemeral disk như Render Free), hãy gắn Persistent Disk hoặc đổi lưu trữ file sang Supabase Storage / Cloudinary.
