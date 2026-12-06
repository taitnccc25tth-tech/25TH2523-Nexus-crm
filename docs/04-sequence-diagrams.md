# 04 — Sequence diagram

Các sơ đồ tuần tự dưới đây phản ánh đúng luồng gọi REST API, Socket.IO và truy vấn PostgreSQL trong mã nguồn hiện tại (`server/src/` và `src/`).

## 1. Đăng nhập và xác thực JWT

```mermaid
sequenceDiagram
  actor U as Người dùng
  participant SPA as React SPA
  participant API as Express Auth Router
  participant PG as PostgreSQL
  U->>SPA: Nhập email + mật khẩu
  SPA->>API: POST /api/auth/login
  API->>PG: SELECT users WHERE email_lower = $1
  API->>API: bcrypt.compare(password, password_hash)
  alt Mật khẩu đúng & is_active = TRUE
    API->>PG: UPDATE users SET last_sign_in_at = NOW()
    API->>API: signSessionToken(uid, role)
    API-->>SPA: 200 { token, profile }
    SPA->>SPA: Lưu token & mở kết nối Socket.IO (Bearer JWT)
  else Sai thông tin hoặc tài khoản bị khóa
    API-->>SPA: 401 INVALID_CREDENTIALS / 403 ACCOUNT_DISABLED
  end
```

## 2. Tạo khách hàng và ghi nhật ký kiểm toán

```mermaid
sequenceDiagram
  actor S as Admin/Manager/Agent
  participant SPA as React SPA
  participant API as POST /api/customers
  participant PG as PostgreSQL
  S->>SPA: Nhập hồ sơ khách hàng
  SPA->>API: JSON payload + Bearer JWT
  API->>API: requireAuth + requireRole + Zod strict
  API->>PG: Kiểm tra assigned_agent_id active & kiểm tra trùng email
  alt Trùng email và chưa confirmDuplicate
    API-->>SPA: 409 already-exists
  else Hợp lệ
    API->>PG: BEGIN TRANSACTION
    API->>PG: INSERT INTO customers (...)
    API->>PG: INSERT INTO customer_events (customer_created)
    API->>PG: COMMIT
    API-->>SPA: 201 { customerId }
  end
```

## 3. Tạo ticket, cấp số tuần tự và tính SLA

```mermaid
sequenceDiagram
  actor U as Customer/Staff
  participant SPA as React SPA
  participant API as POST /api/tickets
  participant PG as PostgreSQL
  U->>SPA: Gửi subject, description, priority
  SPA->>API: JSON payload + Bearer JWT
  API->>API: requireAuth + kiểm tra phạm vi vai trò
  API->>PG: BEGIN TRANSACTION
  API->>PG: SELECT id FROM customers WHERE id = $1
  API->>PG: INSERT/ON CONFLICT ticket_counters RETURNING value
  API->>API: Tạo mã NX-YYYY-000001 & tính first_response_due_at
  API->>PG: INSERT INTO tickets (...)
  API->>PG: INSERT INTO ticket_events (ticket_created)
  API->>PG: COMMIT
  API-->>SPA: 201 { ticketId, ticketNumber }
```

## 4. Chat Realtime + Trợ lý AI (Grounded RAG) + Chuyển nhân viên

```mermaid
sequenceDiagram
  actor C as Customer
  participant SPA as Portal Chat UI
  participant API as Express AI/Chat Routers
  participant PG as PostgreSQL
  participant G as Google Gemini API
  participant SIO as Socket.IO Server
  C->>SPA: Gửi câu hỏi
  SPA->>API: POST /api/conversations/:id/messages
  API->>PG: INSERT conversation_messages + UPDATE conversations
  API->>SIO: emit conversation:message (theo phòng RBAC)
  SPA->>API: POST /api/ai/ask { question, conversationId }
  API->>PG: enforceRateLimit (bảng rate_limits)
  API->>API: detectAssistantIntent(question)
  alt Prompt Injection / Câu hỏi mơ hồ / Yêu cầu gặp nhân viên
    API->>PG: INSERT ai_logs + appendBotReply
    API-->>SPA: Phản hồi an toàn (không gọi LLM)
  else Câu hỏi hợp lệ
    API->>PG: SELECT knowledge_articles WHERE status = 'published'
    API->>API: rankKnowledgeArticles(question)
    alt Không có bài viết đạt ngưỡng
      API->>PG: INSERT ai_logs (insufficient_data)
      API-->>SPA: grounded = false, requiresHandoff = true
      SPA->>API: POST /api/ai/handoff
      API->>PG: Tạo ticket (source = 'chatbot') + chuyển status = 'waiting_agent'
      API->>SIO: emit conversations:changed
    else Có bài viết phù hợp
      API->>G: generateContent(KNOWLEDGE_GROUNDING_INSTRUCTION + context)
      G-->>API: answer + token usage
      API->>API: validateAiOutput(answer)
      API->>PG: INSERT ai_logs + appendBotReply
      API->>SIO: emit conversation:message
      API-->>SPA: { answer, grounded: true, citations }
    end
  end
```

## 5. Admin tải lên Nhạc chờ cuộc gọi (Thay thế an toàn theo phiên bản)

```mermaid
sequenceDiagram
  actor A as Admin
  participant SPA as WaitingMusicPanel
  participant API as POST /api/waiting-music/admin/upload
  participant DISK as Local Disk Storage
  participant PG as PostgreSQL
  A->>SPA: Chọn file MP3/WAV/OGG (<= 10 MB, <= 5 phút)
  SPA->>SPA: Kiểm tra sơ bộ định dạng & đọc thời lượng audio
  SPA->>API: multipart/form-data + Bearer JWT
  API->>API: requireRole('admin') + kiểm tra MIME, ext, size, magic bytes
  API->>DISK: Ghi file mới vào settings/voice/waiting-music/{versionId}/{safeName}
  API->>PG: BEGIN TRANSACTION (SELECT ... FOR UPDATE)
  API->>PG: UPSERT waiting_music_settings (version + 1)
  API->>PG: COMMIT
  API->>DISK: Chỉ xóa file phiên bản cũ sau khi DB commit thành công
  API-->>SPA: 201 { metadata + signed previewUrl }
```

## 6. Cuộc gọi thoại WebRTC (Khách → Nhân viên) & Tự ngắt Nhạc chờ

```mermaid
sequenceDiagram
  actor C as Customer Browser
  participant API as Voice & Waiting Music API
  participant PG as PostgreSQL
  participant SIO as Socket.IO
  actor AG as Agent Browser
  C->>API: POST /api/voice/request-customer-call (ticketId XOR conversationId)
  API->>PG: Tạo voice_calls + voice_call_routing + voice_call_handshakes + lock
  API->>SIO: emit voice:changed tới Customer & Eligible Agents
  C->>API: GET /api/waiting-music/active?callId=...
  API->>PG: Xác nhận cuộc gọi chờ hợp lệ & nhạc chờ đang bật
  API-->>C: { enabled: true, streamUrl (signed JWT) }
  C->>API: GET /api/waiting-music/stream?token=... (HTTP Range)
  Note over C: Phát nhạc chờ phía khách hàng (nhân viên KHÔNG nghe)
  AG->>API: POST /api/voice/accept-customer-call
  API->>PG: Cập nhật status = 'accepted' & cấp attemptId
  API->>SIO: emit voice:changed
  C->>API: POST /api/voice/authorize-outgoing-peer-call
  AG->>API: POST /api/voice/authorize-incoming-peer-connection
  C<<->>AG: Thiết lập luồng âm thanh WebRTC P2P (PeerJS)
  C->>API: POST /api/voice/confirm-connected (mediaMetrics RTP)
  AG->>API: POST /api/voice/confirm-connected (mediaMetrics RTP)
  API->>PG: Cập nhật status = 'connected'
  Note over C: Dừng nhạc chờ ngay lập tức khi có audio đàm thoại thật
```
