# 08 — Runbook vận hành

## 1. Chọn Firebase project (bắt buộc)

`.firebaserc` hiện tại là `nexuscrm-ai-demo-1000`, chỉ là project mặc định của workspace và **không** đảm bảo là project triển khai thật. Trước mọi lệnh deploy/seed:

```powershell
firebase login
firebase use <PROJECT_ID_THAT>
firebase use            # xác nhận lại
npm run preflight:deploy
```

`preflight:deploy` cảnh báo nếu project id trông như demo/example hoặc thiếu artifact build. Không deploy khi chưa xác nhận.

## 2. Rotate Gemini API key (ưu tiên P0)

Key cũ đã từng xuất hiện trong lịch sử trao đổi, phải coi là **đã lộ**. Chỉ chủ dự án/operator có quyền Google Cloud mới thực hiện được:

1. Vào Google AI Studio / Google Cloud Console → **revoke** key cũ `AQ.Ab8RN6JZ…`.
2. Tạo key mới, giới hạn quyền và ngân sách nếu có thể.
3. `firebase functions:secrets:set GEMINI_API_KEY`.
4. Cập nhật local **không commit**: `functions/.secret.local` (copy từ `.secret.local.example`).
5. Khởi động lại Functions emulator để nạp secret mới.
6. Kiểm tra bằng câu hỏi có knowledge published; xem `ai_logs` có `status=success` và không có `MISSING_API_KEY`.
7. Kiểm tra key cũ đã bị vô hiệu (gọi API bằng key cũ phải 401/403).

Không bao giờ đặt key trong `VITE_*`, README, commit, screenshot hay chat.

## 3. Cài đặt local

```powershell
npm ci
npm --prefix functions ci
copy .env.example .env.local
copy functions\.secret.local.example functions\.secret.local
# điền VITE_FIREBASE_* và GEMINI_API_KEY, không commit
npm run dev
```

Yêu cầu: Node 22 (CI pin Node 22; local đang 24 nên có cảnh báo), Java (cho emulator), Firebase CLI 15.

## 4. Emulator và seed

```powershell
npm run emulators
# terminal khác
npm --prefix functions run seed:emulator
```

Seed chỉ chạy khi phát hiện Auth 9099 và Firestore 8080 trên `127.0.0.1`; tạo 4 tài khoản test (admin, manager, agent, customer), 2 customer, 1 ticket, 1 conversation, comment/message public + internal và 1 bài knowledge published. Mật khẩu in một lần, chỉ dùng local. Bật frontend dùng emulator bằng `VITE_USE_FIREBASE_EMULATORS=true` trong `.env.local` rồi restart Vite.

## 5. Chạy kiểm thử

```powershell
npm run build
npm run build:functions
npm run lint
npm run test:functions
npm run test:rules
npm run test:storage-rules
npm run eval:retrieval
npm run test:e2e
```

`test:rules`/`test:storage-rules`/`test:e2e` đã bọc `firebase emulators:exec`; không chạy `node --test` trực tiếp. `test:e2e` build functions rồi chạy 9 test 4 role trên Auth/Firestore/Functions emulator, mất khoảng 90 giây và tự seed dữ liệu riêng (không dùng `seed:emulator`). Test resolve `firebase-admin` từ `functions/node_modules` nên không cần cài thêm dependency ở root.

## 6. Bootstrap admin đầu tiên

```powershell
gcloud auth application-default login
gcloud config set project <PROJECT_ID>
npm run build:functions
npm run bootstrap:admin -- <PROJECT_ID> admin@example.com
```

Script từ chối user disabled, từ chối ghi đè profile tồn tại, luôn tạo đúng một role `admin`. Gửi password reset trước lần đăng nhập đầu; không dùng chung mật khẩu tạm.

## 7. Backfill phoneNormalized

```powershell
node functions/scripts/backfill-customer-phone-normalized.mjs <PROJECT_ID>
node functions/scripts/backfill-customer-phone-normalized.mjs <PROJECT_ID> --apply
```

Dry-run trước rồi mới `--apply`. Script idempotent, chỉ `merge: true` trường `phoneNormalized`, không đổi `updatedAt`. Với emulator thêm `--emulator`.

## 8. App Check (tuỳ chọn, khuyến nghị production)

Enforcement phía Functions là **opt-in** để không phá local/emulator:

1. Đăng ký web app với reCAPTCHA v3 trong Firebase Console → App Check, lấy site key.
2. Đặt `VITE_FIREBASE_APPCHECK_SITE_KEY=<site-key>` trong `.env.local`/build env; client chỉ khởi tạo App Check khi biến này có giá trị và không ở emulator mode.
3. Deploy Functions với `ENFORCE_APP_CHECK=true`. `functions/src/shared/appCheck.ts` gọi `setGlobalOptions({ enforceAppCheck })` trước khi callable được đăng ký.
4. Kiểm tra: gọi từ app có token → PASS; thiếu token/sai site key → `appCheck/invalid-app-check-token`.
5. Debug token chỉ dùng ở Vite dev (`VITE_FIREBASE_APPCHECK_DEBUG_TOKEN`), không bao giờ bật trong production build.

Mặc định (không đặt `ENFORCE_APP_CHECK`) hệ thống giữ hành vi cũ, nên emulator, rules test và E2E không cần App Check.

## 9. Deploy checklist

- [ ] `firebase use` đúng project, không phải demo.
- [ ] `npm ci && npm --prefix functions ci` sạch.
- [ ] `npm run build && npm run build:functions` PASS.
- [ ] `npm run lint && npm run test:functions` PASS.
- [ ] `npm run test:rules && npm run test:storage-rules && npm run test:e2e` PASS.
- [ ] `GEMINI_API_KEY` đã set bằng Secret Manager, key cũ đã revoke.
- [ ] Review `firebase.json`: hosting `dist`, functions `nodejs22`, rules đúng file, `predeploy` build functions + hosting.
- [ ] Nếu bật App Check: đã đăng ký web app + reCAPTCHA site key và đặt `ENFORCE_APP_CHECK=true`.
- [ ] `npm run preflight:deploy` PASS.
- [ ] Deploy: `firebase deploy --only firestore:rules,storage,functions,hosting`.
- [ ] Smoke test đăng nhập, tạo ticket, chat, handoff, đọc internal note bị chặn.

## 10. Đóng gói bài nộp

```powershell
npm run check:secrets
npm run package:submission
```

Script tạo `submission/nexuscrm-ai-submission-<timestamp>.zip`, loại `node_modules`, `dist`, `functions/lib`, `.git`, `.firebase`, `.env.local`, `functions/.secret.local`, log và artifact audit; sau đó in SHA-256.

## 11. Rollback

- Rules: `firebase deploy --only firestore:rules,storage` từ commit đã biết tốt.
- Functions: deploy lại commit trước; giữ secret hiện hành.
- Dữ liệu: không có migration phá hủy; `phoneNormalized` là trường additive nên rollback code không cần xóa.
- Nếu lộ secret: revoke ngay, set key mới, kiểm tra `ai_logs` bất thường.
