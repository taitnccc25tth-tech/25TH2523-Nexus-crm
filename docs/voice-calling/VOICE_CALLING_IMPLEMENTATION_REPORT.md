# NEXUSCRM AI — BÁO CÁO TRIỂN KHAI TỔNG ĐÀI THOẠI WEBRTC & NHẠC CHỜ CUỘC GỌI

**Ngày cập nhật:** 2026-12-07  
**Kiến trúc thực thi:** React 19 + TypeScript + Vite + Tailwind CSS · Express 5 + PostgreSQL (`pg`, 24 bảng) + JWT + Socket.IO + Multer + `music-metadata` · PeerJS `1.5.5` + WebRTC  
**Kiểm thử xác minh:** Backend PostgreSQL/PGlite (`34/34 PASS`, gồm `AD-1..4`, `23` Churn tests, `PG-1..7`), Frontend Unit Test (`11/11 PASS`) và Playwright E2E 3 trình duyệt (`Admin` + `Agent` + `Customer` — `PASS`, `0` lỗi trang).

---

## 1. Kiến trúc tổng thể đã triển khai

Hệ thống tích hợp **Tổng đài thoại 1-1 (PeerJS + WebRTC)** và **Quản trị Nhạc chờ cuộc gọi (Call Waiting Music)** trực tiếp vào NexusCRM AI mà không ảnh hưởng tới các luồng CRM, Ticket, Chat hay Chatbot AI hiện có:

```mermaid
flowchart LR
  subgraph Client["Frontend SPA (React 19 + Vite + PeerJS 1.5.5)"]
    CU["Customer UI<br/>Portal Chat / Portal Ticket + WaitingMusicController"]
    SU["Staff UI<br/>AppLayout Topbar + VoiceCallDock + Inbox / Ticket"]
    AD["Admin Settings UI<br/>WaitingMusicPanel (Upload / Preview / Toggle / Delete)"]
    VCP["VoiceCallProvider + VoicePeerClient<br/>2-Sample getStats() RTP Probe"]
  end

  subgraph Signaling["Signaling & Media P2P"]
    PJS["PeerJS Signaling<br/>(0.peerjs.com hoặc Self-Hosted qua VITE_PEERJS_*)"]
    RTC["WebRTC P2P Audio (SRTP/DTLS)<br/>STUN / TURN"]
  end

  subgraph Backend["Express 5 + Socket.IO Backend (server/src/)"]
    VR["Voice Router (18 REST Endpoints)<br/>Auth JWT + RBAC + Zod .strict()"]
    WMR["Waiting Music Router (6 REST Endpoints)<br/>Magic Bytes + music-metadata Duration + Signed Stream"]
    SIO["Socket.IO Server<br/>emit voice:changed theo phòng RBAC"]
    SCH["Voice Maintenance Scheduler (2s)<br/>Fallback 15s / Expiry 45s / Handshake / Heartbeat / Lease"]
  end

  subgraph Data["PostgreSQL (24 bảng · Cô lập 3 tầng) & Local Disk"]
    T1["Tầng 1: voice_calls<br/>Customer-Safe (0 Staff UIDs)"]
    T2["Tầng 2: voice_call_routing<br/>Staff Queue & Projection"]
    T3["Tầng 3: voice_call_handshakes,<br/>audit_logs, used_*_peer_ids (Backend-only)"]
    WMDB["waiting_music_settings<br/>Metadata có version"]
    DISK["server/uploads/settings/voice/waiting-music/<br/>{versionId}/{safeName}"]
  end

  CU --> VCP
  SU --> VCP
  AD -->|"Admin JWT + Multipart"| WMR
  VCP <-->|"REST API (Bearer JWT)"| VR
  VCP <-->|"Socket.IO voice:changed"| SIO
  CU -->|"Signed Stream Token (HTTP Range)"| WMR
  VCP <-->|"Signaling Only (Zero Secrets)"| PJS
  VCP <-->|"Encrypted P2P Audio"| RTC

  VR -->|"SQL Transaction FOR UPDATE"| T1
  VR -->|"SQL Transaction FOR UPDATE"| T2
  VR -->|"SQL Transaction FOR UPDATE"| T3
  VR --> SIO
  SCH --> T1
  SCH --> T2
  SCH --> T3
  WMR --> WMDB
  WMR --> DISK
```

---

## 2. Các nguyên tắc bảo mật & cô lập dữ liệu

1. **Cô lập dữ liệu 3 tầng trên PostgreSQL (3-Tier Data Isolation):**
   - **Tầng 1 (`voice_calls`):** Chỉ chứa dữ liệu an toàn cho khách hàng (`customer_uid`, `customer_id`, `customer_context`, `call_handler_display_name`, trạng thái cuộc gọi). Không đưa `assigned_agent_id`, `call_handler_uid`, `originalContextOwnerUid`, ghi chú nội bộ hay Peer ID vào phản hồi trả cho khách hàng.
   - **Tầng 2 (`voice_call_routing`):** Chỉ trả về cho Staff theo đúng phạm vi (`eligible_agent_uids` chứa UID hoặc `call_handler_uid = UID`; Manager/Admin xem toàn bộ).
   - **Tầng 3 (`voice_call_handshakes`, `voice_call_audit_logs`, `used_customer_peer_ids`, `used_agent_peer_ids`):** Chỉ truy cập nội bộ backend trong SQL transaction, không cung cấp endpoint đọc thô ra client.
2. **Peer ID không thay thế danh tính JWT:** Mọi kết nối WebRTC đều phải vượt qua cặp cổng xác thực 2 chiều trên backend:
   - Caller gọi `POST /api/voice/authorize-outgoing-peer-call` (xác minh UID, `callId`, `attemptId`, `callerPeerId`, session lease nếu là Staff).
   - Callee gọi `POST /api/voice/authorize-incoming-peer-connection` (xác minh `calleePeerId`, `peerConnectionId` chống phát lại, trạng thái attempt chưa hết hạn và chưa bị thu hồi).
3. **Đồng bộ giao dịch nguyên tử (Zero Projection Drift):** Mọi thay đổi trạng thái cuộc gọi đều cập nhật đồng thời `voice_calls`, `voice_call_routing`, `voice_call_handshakes`, `agent_call_status` và `customer_call_status` trong một PostgreSQL transaction có khóa `FOR UPDATE`.
4. **Kiểm soát đa tab (Single-Tab Agent Lease):** Mỗi tab nhân viên phải xin cấp lease qua `POST /api/voice/agent-lease` kèm `sessionId` và duy trì bằng `POST /api/voice/agent-heartbeat`. Mở tab thứ hai sẽ phát hiện xung đột lease (`conflict: true`) trừ khi xác nhận `forceTakeover`.

---

## 3. Luồng nghiệp vụ Voice Calling (18 Endpoints)

| Nhóm | Endpoint | Mô tả ngắn |
|---|---|---|
| Trạng thái trực tiếp | `GET /api/voice/state` | Trả trạng thái cuộc gọi theo vai trò (Customer nhận Tầng 1; Staff nhận `agentStatus`, `incomingCalls`, `staffActiveCall` từ Tầng 2) |
| Phiên trực Staff | `POST /api/voice/agent-lease`, `agent-availability`, `agent-heartbeat` | Cấp/gia hạn lease tab, bật/tắt nhận cuộc gọi (tự phát cuộc gọi đang chờ khi bật và loại khỏi hàng chuông khi tắt) |
| Gọi Inbound (Khách → Agent) | `POST /api/voice/request-customer-call`, `accept-customer-call` | Ràng buộc `ticketId XOR conversationId`; ưu tiên `direct` 15s cho Agent phụ trách → fallback `broadcast` → `queued` |
| Gọi Outbound (Agent → Khách) | `POST /api/voice/initiate-agent-call`, `accept-incoming-agent-call` | Staff có lease hợp lệ gọi ra cho khách từ Ticket/Hội thoại thuộc phạm vi |
| Handshake 2 chiều | `POST /api/voice/customer-handshake-credentials`, `agent-peer-credentials`, `authorize-outgoing-peer-call`, `authorize-incoming-peer-connection`, `retry-handshake` | Cấp thông tin đích có kiểm soát, xác thực song phương trước khi thiết lập audio và hỗ trợ thử lại tối đa `max_attempts = 2` |
| Xác nhận Media & Kết thúc | `POST /api/voice/confirm-connected`, `heartbeat`, `reject`, `end`, `trigger-direct-fallback` | Chỉ chuyển `connected` sau khi trình duyệt xác nhận luồng RTP thực tế qua `getStats()`, duy trì heartbeat và giải phóng khóa nguyên tử khi kết thúc |

### Tác vụ nền bảo trì (`server/src/voice/voiceScheduler.ts`)
Chạy định kỳ mỗi **2 giây** trên backend để xử lý timeout và dọn khóa cuộc gọi:
1. Chuyển cuộc gọi `direct` quá **15 giây** sang `broadcast`.
2. Đóng các cuộc gọi chờ không ai nhận quá **45 giây** (`expired` / `missed`).
3. Thu hồi và đánh dấu `failed` (`handshake_timeout`) khi handshake quá hạn.
4. Kết thúc cuộc gọi `connected` vượt thời lượng tối đa hoặc mất heartbeat quá **60 giây** (`heartbeat_timeout`).
5. Tự động tắt nhận cuộc gọi và loại khỏi hàng đổ chuông đối với các Agent lease đã hết hạn.

---

## 4. Hệ thống Quản trị & Phát Nhạc chờ cuộc gọi (Call Waiting Music)

### 4.1. Giao diện quản trị Admin (`/settings` → `WaitingMusicPanel.tsx`)
- Chỉ hiển thị và cho phép thao tác với tài khoản vai trò `admin` (bảo vệ song song bằng `requireRole('admin')` trên backend).
- Đầy đủ chức năng: công tắc bật/tắt nhạc chờ, thông tin tệp hiện hành (tên tệp, định dạng, dung lượng, thời lượng, phiên bản, thời điểm cập nhật), kéo-thả hoặc chọn tệp tải lên/thay thế, thanh tiến trình upload (`XMLHttpRequest`), trình phát nghe thử tích hợp, hộp thoại xác nhận trước khi xóa và thông báo lỗi tiếng Việt rõ ràng.

### 4.2. Xác thực tệp và lưu trữ an toàn (`server/src/routes/waitingMusic.ts` & `server/src/voice/audioDuration.ts`)
- **Giới hạn tập trung:** Tối đa **10 MB**, thời lượng tối đa **5 phút (300 giây)**, chấp nhận 3 định dạng chuẩn trình duyệt: **MP3 (`audio/mpeg`)**, **WAV (`audio/wav`)**, **OGG (`audio/ogg`)**.
- **Kiểm tra đa lớp trên Backend:** Không tin tưởng phần mở rộng tệp hay thời lượng do trình duyệt gửi lên — backend kiểm tra độc lập dung lượng, đối chiếu đuôi tệp với MIME type, kiểm tra **magic bytes nhị phân** (`ID3` / MPEG sync cho MP3, `RIFF....WAVE` cho WAV, `OggS` cho OGG) và phân tích trực tiếp khung/header âm thanh bằng **`music-metadata`** (`extractVerifiedAudioDurationSeconds`) để từ chối mọi tệp vượt quá 300 giây ngay cả khi request bị chỉnh sửa từ client.
- **Thay thế & xóa không gián đoạn:**
  - Khi thay thế: ghi tệp vào đường dẫn phiên bản mới `settings/voice/waiting-music/wm_<random>/<safeName>` trước → cập nhật `waiting_music_settings` trong SQL transaction (`version + 1`) → chỉ xóa tệp phiên bản cũ sau khi DB commit thành công (nếu DB lỗi sẽ rollback và xóa tệp mới vừa ghi).
  - Khi xóa: tắt `enabled = FALSE` và xóa metadata trong transaction trước → sau đó mới dọn tệp vật lý trên ổ đĩa.
- **Phát nhạc an toàn cho Khách hàng:**
  - Endpoint `GET /api/waiting-music/active?callId=...` chỉ cho phép `customer` đang sở hữu cuộc gọi hướng `customer_to_agent` ở trạng thái chờ (`requested`, `ringing`, `accepted`, `connecting`); phản hồi được lọc sạch, **không rò rỉ `updatedBy` (Admin UID)** và cấp `streamUrl` chứa JWT ngắn hạn gắn với `callId` + `storagePath`.
  - Endpoint `GET /api/waiting-music/stream?token=...` giải mã token, **kiểm tra lại trạng thái trực tiếp trên PostgreSQL** (`customer_call_status.active_call_id === callId` và `waiting_music_settings.enabled = TRUE`) rồi stream tệp có hỗ trợ `HTTP 206 Partial Content (Range)`.

### 4.3. Vòng đời phát nhạc phía Khách hàng (`WaitingMusicController.ts` & `VoiceCallContext.tsx`)
- Chỉ kích hoạt ở trình duyệt **Customer** khi chờ nhân viên bắt máy; **không phát nhạc chờ ở phía Agent** và không thay thế chuông báo cuộc gọi đến của Agent.
- Tự động dừng ngay lập tức và giải phóng bộ đệm `<audio>` khi:
  - Luồng thoại đàm thoại với nhân viên được kết nối (`connected` hoặc có remote audio track hoạt động).
  - Cuộc gọi bị hủy, bị từ chối, hết thời gian chờ (`expired`/`missed`), lỗi hoặc kết thúc (`ended`/`failed`).
  - Nhạc chờ bị tắt hoặc tệp không khả dụng (lỗi tải/phát audio hoặc bị trình duyệt chặn autoplay được xử lý êm, không làm gián đoạn cuộc gọi thoại).

---

## 5. Kết quả kiểm thử đã xác minh

| Bộ kiểm thử | Lệnh | Kết quả | Phạm vi xác minh |
|---|---|:---:|---|
| Backend PostgreSQL Integration | `npm run test:server` | **34/34 PASS** | 4 test `music-metadata` binary duration, 23 test Churn, vòng đời cuộc gọi 3 tầng, từ chối/mất kết nối/mất heartbeat 120s, kiểm định magic bytes & anti-spoofing |
| Frontend Unit Tests | `npm run test:frontend` | **11/11 PASS** | RTP stats probe, format lỗi tiếng Việt, validation tệp âm thanh và máy trạng thái `WaitingMusicController` |
| Playwright 3-Browser E2E | `npm run test:e2e:browser` | **1/1 PASS** (~45.7s) | Admin xem Churn `/reports` + upload/preview nhạc chờ → Customer nghe nhạc chờ → Agent reject/outbound reject → WebRTC nối máy tự dừng nhạc chờ (`0` lỗi trang) |
