# NEXUSCRM AI – VOICE CALLING IMPLEMENTATION REPORT

**Ngày hoàn tất:** 2026-12-04  
**Workspace:** `d:\testcrm`  
**Phạm vi hoàn thành:** Demo / Firebase Emulator Suite (`auth`, `firestore`, `functions`, `tasks`) + 2-Browser Playwright WebRTC E2E với PeerJS Cloud (`0.peerjs.com`)  
**Trạng thái Production Go-Live:** **BLOCKED BY ENVIRONMENT** (xem Mục 13 & Mục 14 — không đánh đồng Demo/Emulator với Production đã sẵn sàng)  
**Trạng thái Git / Deploy:** Chưa `git commit`, chưa `git push`, chưa deploy Firebase Production, chưa thay đổi billing; toàn bộ các thay đổi trước đó của CRM hiện hữu được giữ nguyên vẹn.

---

## Quy ước trạng thái đánh giá

- **PASS – TESTED:** Đã triển khai đầy đủ và xác minh thực tế bằng kiểm thử tự động trong phiên này.
- **IMPLEMENTED – NOT TESTED:** Đã triển khai trong source code nhưng chưa có test chuyên biệt chạy qua nhánh đó.
- **BLOCKED BY ENVIRONMENT:** Không thể kiểm chứng trong môi trường cục bộ/emulator hiện tại do thiếu hạ tầng/thiết bị ngoài (Blaze Plan, GCP IAM thật, Firestore TTL thật, TURN server over TLS 443, thiết bị loa/micro vật lý).
- **NOT IMPLEMENTED:** Chưa triển khai (ví dụ: dịch vụ cấp credential TURN ngắn hạn phía backend cho Production, máy chủ PeerServer self-hosted).

---

## 1. Kiến trúc cuối cùng đã triển khai

Tính năng **1-1 Voice Calling** sử dụng **PeerJS `1.5.5` + WebRTC + Firebase (Auth, Firestore, Cloud Functions v2, Eventarc Firestore Triggers, Cloud Tasks, Cloud Scheduler)** được tích hợp trực tiếp vào kiến trúc NexusCRM AI hiện hữu, tuân thủ đầy đủ các quyết định nghiệp vụ **D1–D4** và các bản chốt thiết kế **Stage 0.5.1 – 0.5.6**:

```mermaid
flowchart LR
  subgraph Client["Frontend (React 19 + Vite + PeerJS 1.5.5)"]
    CU["Customer UI<br/>Portal Ticket / Portal Chat / Ticket / Conv"]
    SU["Staff UI<br/>AppLayout Topbar + VoiceCallDock + Ticket / Conv"]
    VCP["VoiceCallProvider + VoicePeerClient<br/>2-Sample getStats() RTP Probe"]
  end

  subgraph Signaling["Signaling & Media (D4)"]
    PJS["PeerJS Cloud (0.peerjs.com)<br/>hoặc Self-Hosted qua VITE_PEERJS_*"]
    RTC["WebRTC P2P Audio (SRTP/DTLS)<br/>STUN (Demo) / TURN TLS 443 (Prod)"]
  end

  subgraph Backend["Firebase Backend (Cloud Functions v2)"]
    CALL["17 HTTPS Callables<br/>(Lifecycle, Handshake, Agent Lease)"]
    OBX["Transactional Outbox<br/>(onVoiceCallOutboxCreated + Inline Fast-Path)"]
    TSK["3 Cloud Tasks Handlers<br/>(Direct 15s, Expiry 45s, Handshake 20s)"]
    RPR["12-Branch Paginated Reaper<br/>(cleanupStaleVoiceCalls / executeReaperPass)"]
    PROF["onUserProfileEligibilityChanged"]
  end

  subgraph Data["Firestore 3-Tier Data Isolation"]
    T1["Tier 1: calls/{callId}<br/>Customer-Safe (0 Staff UIDs)"]
    T2["Tier 2: call_routing/{callId}<br/>Staff Queue & Projection"]
    T3["Tier 3: call_handshakes, voice_call_outbox,<br/>audit_logs, used_*_peer_ids (DENY ALL Client)"]
    CRM["Existing CRM Collections<br/>tickets, ticket events, conversations, messages"]
  end

  CU --> VCP
  SU --> VCP
  VCP <-->|"HTTPS Callables (Auth + RBAC)"| CALL
  VCP <-->|"Read-Only Realtime Snapshot"| T1
  VCP <-->|"Read-Only Scoped Snapshot"| T2
  VCP <-->|"Signaling Only (Zero Secrets)"| PJS
  VCP <-->|"Direct Encrypted Audio"| RTC

  CALL -->|"Atomic Tx"| T1
  CALL -->|"Atomic Tx"| T2
  CALL -->|"Atomic Tx"| T3
  CALL -->|"Atomic Audit"| CRM
  T3 -->|"Eventarc retry:true"| OBX
  OBX -->|"Deterministic Task ID"| TSK
  TSK --> T1
  TSK --> T2
  RPR --> T1
  RPR --> T2
  RPR --> T3
  PROF --> T3
```

### Các nguyên tắc kiến trúc cốt lõi đã thực thi
- **3-Tier Data Isolation:** Khách hàng chỉ đọc được `/calls/{callId}` của chính `customerUid && customerId` (tuyệt đối không có `assignedAgentId`, `callHandlerUid`, `originalContextOwnerUid`, `internalNotes`, hay Peer IDs). Nhân viên chỉ đọc được `/call_routing/{callId}` trong đúng phạm vi (`callHandlerUid == uid` hoặc `eligibleAgentUids` chứa `uid`, trừ Manager/Admin). Toàn bộ secret handshake, outbox, audit log, receipt Peer ID bị `allow read, write: if false` cho mọi client kể cả Admin.
- **Peer ID KHÔNG thay thế Firebase Identity:** Mọi hành động kết nối WebRTC phải đi qua cặp cổng xác thực song phương (`authorizeOutgoingPeerCall` cho Caller và `authorizeIncomingPeerConnection` cho Callee) có ràng buộc Firebase UID, `callId`, `attemptId`, Peer ID chống tái sử dụng và Session Lease (đối với Staff).
- **Zero Projection Drift:** Mọi thay đổi trạng thái cuộc gọi đều cập nhật đồng bộ `calls/{callId}` và `call_routing/{callId}` trong cùng một Firestore transaction thông qua `buildSynchronizedCallAndRoutingUpdate(...)`.
- **Client-Write Prohibition:** Client không có bất kỳ quyền ghi trực tiếp nào lên mọi collection của hệ thống voice.

---

## 2. Danh sách file đã tạo và sửa

### Files tạo mới (Backend, Frontend, Tests, Report)

| Nhóm | Đường dẫn | Vai trò |
|---|---|---|
| Backend Domain | `functions/src/shared/voiceCallDomain.ts` | Constants, strict XOR Zod schemas, PeerJS 1.5.5 regex, state machine, eligibility 6 điều kiện, duration clamp, deterministic task IDs, context allowlists, linked-context precedence, projection invariants, handshake scrubber |
| Backend Calls | `functions/src/calls/shared.ts` | Collection refs, rate-limit wrapper, pending outbox builders (`ttlDeleteAt: null`), paginated eligible-staff discovery (cap 500), atomic Ticket/Conversation audit writers, 4-mode lazy lock cleanup |
| Backend Calls | `functions/src/calls/dispatch.ts` | `dispatchSingleCallIfQueued`, `dispatchCallsForNewlyAvailableAgent`, `evictIneligibleAgentFromRingingCalls`, `executeDirectRoutingFallback`, `executeCallExpiryCheck`, `executeHandshakeTimeoutCheck`, `onUserProfileEligibilityChanged` |
| Backend Calls | `functions/src/calls/outbox.ts` | Transactional Outbox consumer (`processOutboxEvent`, claim 90s + `claimToken` fencing, `TASK_ALREADY_EXISTS` idempotency, atomic continuation, `ttlDeleteAt` chỉ đặt ở terminal), `onVoiceCallOutboxCreated` (`retry: true`) |
| Backend Calls | `functions/src/calls/tasks.ts` | 3 `onTaskDispatched` handlers (`invoker: 'private'`): `handleDirectRoutingTimeout`, `handleCallExpiryTimeout`, `handleHandshakeTimeout` |
| Backend Calls | `functions/src/calls/reaper.ts` | 12-branch paginated `executeReaperPass(db, nowMs?)` và `cleanupStaleVoiceCalls` (`onSchedule('every 1 minutes')`) |
| Backend Calls | `functions/src/calls/agentSession.ts` | 3 Staff session callables: `acquireAgentTabSessionLease`, `setAgentCallAvailability`, `pingAgentHeartbeat` |
| Backend Calls | `functions/src/calls/handshake.ts` | 7 Handshake & media callables: `getCustomerHandshakeCredentials`, `getAgentPeerCredentials`, `authorizeOutgoingPeerCall`, `authorizeIncomingPeerConnection`, `retryVoiceCallHandshake`, `confirmVoiceCallConnected`, `pingVoiceCallHeartbeat` |
| Backend Calls | `functions/src/calls/callLifecycle.ts` | 7 Call lifecycle callables: `requestCustomerVoiceCall`, `acceptCustomerVoiceCall`, `initiateAgentVoiceCall`, `acceptIncomingAgentVoiceCall`, `rejectVoiceCall`, `endVoiceCall`, `triggerDirectRoutingFallback` |
| Backend Calls | `functions/src/calls/index.ts` | Barrel export 23 Cloud Functions + core helpers phục vụ test |
| Frontend Voice | `src/features/voice/types.ts` | TypeScript interfaces cho `calls`, `call_routing`, `agent_call_status`, `MediaMetricsPayload`, `ConnectionDiagnostics` |
| Frontend Voice | `src/features/voice/mediaStats.ts` | 2-sample `RTCPeerConnection.getStats()` (`inbound-rtp` audio theo `report.id`, xử lý `rtp_flowing`, `no_delta`, `missing_report`, `counter_reset`, `pc_closed`) |
| Frontend Voice | `src/features/voice/errorFormatting.ts` | Pure Vietnamese error translator cho lỗi domain backend & WebRTC/Mic |
| Frontend Voice | `src/features/voice/voiceApi.ts` | Typed wrappers cho toàn bộ 17 voice callables |
| Frontend Voice | `src/features/voice/peerService.ts` | `VoicePeerClient`, `resolveVoicePeerConfig`, `generateValidPeerId`, `generateSessionId`, `parseIncomingPeerMetadata`, `requestMicrophoneStream`, `stopMediaStream`, `attachMediaConnectionListeners` (dùng `addEventListener`, an toàn với `peerConnection` `undefined`/`null`) |
| Frontend Voice | `src/features/voice/useVoiceCall.ts` | `VoiceCallContext`, `VoiceCallContextValue`, `useVoiceCall` hook (tách riêng tương thích React Fast Refresh) |
| Frontend Voice | `src/features/voice/VoiceCallContext.tsx` | `VoiceCallProvider` quản lý toàn bộ subscriptions, lease/call heartbeats 20s, 15s fallback fast-path, Caller/Callee mutual handshake, retry #2, bilateral confirm, StrictMode-safe teardown |
| Frontend Voice | `src/features/voice/VoiceCallDock.tsx` | `StaffVoiceStatusControl` (topbar ca trực thoại) & `VoiceCallDock` (banner cuộc gọi đến, Privileged Override cho Manager/Admin, thẻ đang gọi, mute/hangup, diagnostics badge, error toast) |
| Frontend Voice | `src/features/voice/VoiceCallButton.tsx` | Nút khởi tạo cuộc gọi strict XOR (`ticketId` vs `conversationId`), vô hiệu hóa khi đang có call hoặc hồ sơ đã đóng |
| Frontend Voice | `src/features/voice/index.ts` | Barrel export module voice |
| Tests | `functions/test/voiceCallDomain.test.ts` | Layer 1: 10 unit test suites cho `voiceCallDomain.ts` |
| Tests | `tests/voiceCall.rules.test.mjs` | Layer 2: 4 Firestore Security Rules suites cho toàn bộ collection voice |
| Tests | `tests/voiceCall.emulator.test.mjs` | Layer 3: 12 kịch bản tích hợp đầy đủ trên Auth + Firestore + Functions + Cloud Tasks Emulators |
| Tests | `tests/voiceCall.frontend.test.ts` | Layer 4: 6 unit/lifecycle test suites cho `mediaStats`, `peerService`, `errorFormatting`, `VoicePeerClient` |
| Tests | `tests/voiceCall.browser.e2e.mjs` | Layer 5: 3 Playwright E2E test suites 2 trình duyệt Chromium (bao gồm 4 luồng chính `L5-1`..`L5-4`) |
| Report | `docs/voice-calling/VOICE_CALLING_IMPLEMENTATION_REPORT.md` | Báo cáo nghiệm thu triển khai (tài liệu này) |

### Files hiện hữu đã chỉnh sửa (tích hợp không phá vỡ CRM)

| Đường dẫn | Thay đổi |
|---|---|
| `functions/src/shared/ticketDomain.ts` | Bổ sung `'voice_call_completed'` vào union type `TicketEventRecord['type']` |
| `functions/src/index.ts` | Export 23 Cloud Functions mới từ `./calls/index.js` |
| `firestore.rules` | Bổ sung Security Rules 3 tầng cho 9 collections/subcollections voice; giữ nguyên toàn bộ rules CRM hiện hữu |
| `firestore.indexes.json` | Giữ nguyên 14 composite indexes hiện hữu và nối thêm 19 composite indexes mới (tổng 33 indexes) |
| `firebase.json` | Thêm `"tasks": { "port": 9499 }` vào block `emulators` |
| `package.json`, `package-lock.json` | Cài `peerjs@1.5.5` (dependencies) và `playwright-core` (devDependencies) |
| `vite.config.ts` | Thêm `css: { postcss: { plugins: [] } }` để Vite không đọc nhầm file `D:\postcss.config.mjs` nằm ngoài repo |
| `.env.example` | Thêm biến môi trường không chứa bí mật cho PeerJS Cloud / Self-hosted (`VITE_PEERJS_*`, `VITE_VOICE_STUN_URLS`) |
| `src/App.tsx` | Bọc `<Routes>` trong `<VoiceCallProvider>` bên trong `<AuthProvider>` để giữ cuộc gọi liên tục khi chuyển trang |
| `src/components/layout/AppLayout.tsx` | Gắn `<StaffVoiceStatusControl />` trên topbar và `<VoiceCallDock />` trong shell |
| `src/features/portal/PortalTicketDetailPage.tsx` | Tích hợp `<VoiceCallButton mode="customer" ticketId={id} ... />` |
| `src/features/portal/PortalChatPage.tsx` | Tích hợp `<VoiceCallButton mode="customer" conversationId={conversationId} ... />` |
| `src/features/tickets/TicketDetailPage.tsx` | Tích hợp `<VoiceCallButton mode={staff ? 'staff' : 'customer'} ticketId={id} ... />` |
| `src/features/inbox/ConversationPage.tsx` | Tích hợp `<VoiceCallButton mode={isStaff ? 'staff' : 'customer'} conversationId={id} ... />` |

---

## 3. Danh sách Callable, Eventarc Trigger, Cloud Tasks & Scheduler đã triển khai (23 Functions)

### A. 17 HTTPS Callable Functions (`onCall`)
1. `requestCustomerVoiceCall` — Customer gọi từ Ticket XOR Conversation (D1), derive `customerId` từ hồ sơ, kiểm tra liên kết 2 chiều, đặt dual-lock + lazy cleanup, routing D2 (Direct 15s / Broadcast / Queued), ghi outbox.
2. `acceptCustomerVoiceCall` — Staff tiếp nhận cuộc gọi; xác thực active lease, `currentCallId === null`, `eligibleAgentUids` (hoặc Manager/Admin `privilegedOverride` kèm `overrideReason` + `voice_call_audit_logs`), đọc `customerPeerId` từ `call_handshakes/current`, auto-assign Ticket/Conversation chưa phân công, tạo attempt #1 + outbox `ENQUEUE_HANDSHAKE_TIMEOUT` + `REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`.
3. `initiateAgentVoiceCall` — Staff gọi ngược Customer từ Ticket XOR Conversation; xác thực scope, xử lý tổ chức nhiều tài khoản (`AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET`), xác thực `targetCustomerUid` trong transaction chống cross-tenant, Firebase Auth pre-check.
4. `acceptIncomingAgentVoiceCall` — Customer chấp nhận cuộc gọi đi từ Staff; kiểm tra `requireActiveProfile` (gồm live Firebase Auth disabled check), khóa `customerPeerId` chống tái sử dụng, tạo attempt #1 + outbox `ENQUEUE_HANDSHAKE_TIMEOUT`.
5. `getCustomerHandshakeCredentials` — Cấp `attemptId`, `attemptNumber`, `attemptExpireAtMs` cho Customer (không lộ `remotePeerId` trước khi Caller được ủy quyền).
6. `getAgentPeerCredentials` — Cấp `attemptId`, `attemptNumber`, `attemptExpireAtMs` cho Staff phụ trách cuộc gọi (xác thực lease).
7. `authorizeOutgoingPeerCall` — Cổng xác thực Caller trước `peer.call()`: kiểm tra UID, Peer ID, `attemptId`, lease (nếu Staff), đánh dấu `callerAuthorizedForCurrentAttempt` và mới trả về `remotePeerId`.
8. `authorizeIncomingPeerConnection` — Cổng xác thực Callee trước `mediaConnection.answer()`: bắt buộc Caller đã được backend ủy quyền cho đúng `attemptId`, kiểm tra anti-replay `consumedAttemptIds` / `consumedConnectionIds`, chuyển đồng bộ `calls` & `call_routing` sang `connecting`.
9. `retryVoiceCallHandshake` — Cấp attempt #2 (tối đa 2 attempt trong cửa sổ 35s), ghi outbox `ENQUEUE_HANDSHAKE_TIMEOUT` mới gắn `callId + attemptId`.
10. `confirmVoiceCallConnected` — Xác nhận kết nối media song phương kèm `mediaMetrics` (2-sample `getStats()`): chỉ chuyển sang `connected` khi **cả hai phía** `customerMediaConfirmed && agentMediaConfirmed` đều xác nhận; thiết lập `connectedAt`, hai timestamp heartbeat độc lập và `maxDurationAt = connectedAt + 2h`.
11. `pingVoiceCallHeartbeat` — Cập nhật độc lập `customerLastHeartbeatAt` hoặc `agentLastHeartbeatAt` mỗi 20s trong khi `connected`.
12. `rejectVoiceCall` — Từ chối cuộc gọi: nếu Staff từ chối cuộc gọi inbound, loại khỏi `eligibleAgentUids`, thêm vào `rejectedByAgentUids`, và chuyển sang broadcast cho đội ngũ còn lại (hoặc `queued` với `eligibleAgentUids: []` — không bao giờ giữ Agent đã từ chối); nếu Customer từ chối cuộc gọi outbound thì kết thúc `rejected` và nhả toàn bộ lock.
13. `endVoiceCall` — Kết thúc cuộc gọi (idempotent nếu đã terminal), thu hồi + xóa sạch `call_handshakes/current`, tính `durationSeconds` giới hạn `[0, 7200]`, nhả cả 2 lock, ghi audit Ticket/Conversation nguyên tử và enqueue dispatch cho Agent vừa rảnh.
14. `triggerDirectRoutingFallback` — Fast-path phía Customer sau 15s direct routing; backend kiểm tra lại `routingExpireAt <= nowMs` trong transaction, từ chối bằng `DIRECT_ROUTING_NOT_EXPIRED_YET` nếu gọi sớm.
15. `acquireAgentTabSessionLease` — Cấp hoặc chiếm quyền phiên trực thoại (`activeSessionId`, `activePeerId`, `leaseExpireAt = now + 60s`), chặn chiếm quyền nếu tab cũ đang có cuộc gọi hoạt động (`CANNOT_TAKEOVER_DURING_ACTIVE_CALL`), giữ receipt `used_agent_peer_ids` ở trạng thái `'active'`.
16. `setAgentCallAvailability` — Bật/tắt `isAcceptingCalls`; tăng `availabilityEpoch`, ghi outbox `DISPATCH_AVAILABLE_AGENT` khi bật hoặc `REMOVE_BUSY_AGENT_FROM_OTHER_CALLS` (`agent_unavailable`) khi tắt.
17. `pingAgentHeartbeat` — Gia hạn `leaseExpireAt` thêm 60s cho đúng tab đang giữ `activeSessionId`.

### B. 2 Eventarc Firestore Triggers (`retry: true`)
18. `onVoiceCallOutboxCreated` (`voice_call_outbox/{eventId}`) — Đảm bảo xử lý Outbox bền vững kể cả khi callable gốc bị ngắt ngay sau Firestore commit.
19. `onUserProfileEligibilityChanged` (`users/{uid}`) — Tự động loại Staff khỏi các cuộc gọi đang đổ chuông (`profile_disabled` / `role_demoted`) và vô hiệu hóa availability khi tài khoản bị tắt hoặc hạ quyền.

### C. 3 Cloud Tasks Handlers (`onTaskDispatched`, `invoker: 'private'`)
20. `handleDirectRoutingTimeout` — Fallback sau 15s Direct -> Broadcast / Queued.
21. `handleCallExpiryTimeout` — Hết hạn sau 45s nếu cuộc gọi vẫn ở `requested`/`ringing` -> `expired` (hoặc `missed` cho outbound).
22. `handleHandshakeTimeout` — Hết hạn attempt handshake (20s) có hàng rào `expectedAttemptId`: no-op an toàn nếu attempt #2 đã thay thế attempt #1.

### D. 1 Scheduled Reconciliation Function (`onSchedule`)
23. `cleanupStaleVoiceCalls` (`every 1 minutes`) — Chạy `executeReaperPass(db)` với 12 nhánh phân trang.

---

## 4. Data Schema, Composite Indexes & Security Rules

### 9 Collections / Subcollections mới
1. **`calls/{callId}` (Tier 1 – Customer-Safe):** Chứa `callId`, `direction`, `customerId`, `customerUid`, `customerDisplayName`, `ticketId`, `conversationId`, `customerContext` (allowlist 8 trường, không có `description` / `internalNotes` / Staff UID), `callHandlerDisplayName`, `status`, `routingState`, cờ `customerMediaConfirmed`/`agentMediaConfirmed`, các mốc thời gian và `durationSeconds`. **Rules:** `get`/`list` chỉ cho Admin, Manager, hoặc Customer có `resource.data.customerUid == request.auth.uid && resource.data.customerId == userCustomerId()`. Client write: `DENY ALL`.
2. **`call_routing/{callId}` (Tier 2 – Staff Queue & Projection):** Chứa `staffContext` (allowlist 10 trường), `callStatus`, `routingStatus`, `routingState`, `routingVersion`, `priorityAgentId`, `eligibleAgentUids`, `rejectedByAgentUids`, `callHandlerUid`, `acceptedViaPrivilegedOverride`, `overrideReason`. **Rules:** `get`/`list` chỉ cho Admin, Manager, hoặc Agent khi `resource.data.callHandlerUid == request.auth.uid || (resource.data.routingStatus == 'ringing' && request.auth.uid in resource.data.eligibleAgentUids)`. Customer & Agent ngoài phạm vi: `DENY`. Client write: `DENY ALL`.
3. **`agent_call_status/{agentUid}`:** Trạng thái trực thoại, `activeSessionId`, `activePeerId`, `leaseExpireAt`, `currentCallId`, `availabilityEpoch`. **Rules:** Admin, Manager, hoặc chính Staff (`request.auth.uid == agentUid`). Client write: `DENY ALL`.
4. **`customer_call_status/{customerUid}`:** Lock cuộc gọi hiện hoạt của Customer (`activeCallId`, `activeCounterpartAgentUid`). **Rules:** Admin, Manager, hoặc chính Customer (`request.auth.uid == customerUid && resource.data.customerId == userCustomerId()`). Client write: `DENY ALL`.
5. **`calls/{callId}/call_handshakes/current` (Tier 3 – Backend-Only):** Peer IDs, `expectedCallerUid`/`expectedCalleeUid`, `currentAttemptId`, `consumedAttemptIds`, `consumedConnectionIds`, trạng thái ủy quyền song phương, `isRevoked`. **Rules:** `allow read, write: if false`.
6. **`voice_call_outbox/{eventId}` (Tier 3 – Backend-Only):** Transactional Outbox events với claim lease 90s, `claimToken`, retry backoff, `ttlDeleteAt` (`null` khi non-terminal, `processedAt + 7d` khi terminal). **Rules:** `allow read, write: if false`.
7. **`voice_call_audit_logs/{logId}` (Tier 3 – Backend-Only):** Nhật ký Manager/Admin Privileged Override. **Rules:** `allow read, write: if false`.
8. **`used_customer_peer_ids/{peerId}` (Tier 3 – Backend-Only):** Chống tái sử dụng Customer Peer ID (giữ 7 ngày). **Rules:** `allow read, write: if false`.
9. **`used_agent_peer_ids/{peerId}` (Tier 3 – Backend-Only):** Chống tái sử dụng Agent Peer ID (`status: 'active'` có `ttlDeleteAt: null` suốt phiên hoạt động > 7 ngày, chỉ chuyển `'released'` +7d TTL sau khi phiên kết thúc). **Rules:** `allow read, write: if false`.

### Composite Indexes (`firestore.indexes.json`)
- Bảo toàn nguyên vẹn **14** composite indexes hiện hữu của CRM.
- Bổ sung **19** composite indexes mới (#1–#19) cho `call_routing`, `calls`, `agent_call_status`, `call_handshakes` (collectionGroup), `voice_call_outbox`, `users`, `used_agent_peer_ids`. Tổng cộng **33** indexes; cả 19 truy vấn index mới đều đã được thực thi thành công trên Firestore Emulator (`E2E #8`).

---

## 5. Luồng Customer-to-Agent (D1 + D2)

1. **Khởi tạo (D1):** Customer mở Ticket hoặc Chat đang mở, nhấn `VoiceCallButton` -> xin quyền micro -> mở `VoicePeerClient` với `customerPeerId` mới -> gọi `requestCustomerVoiceCall({ ticketId } | { conversationId })`.
2. **Định tuyến (D2):**
   - Nếu hồ sơ có `assignedAgentId` đang thỏa đủ 6 điều kiện eligibility -> `ringing` + `routingState: 'direct'` (`routingExpireAt = now + 15s`, `eligibleAgentUids = [priorityAgentId]`), đồng thời ghi Outbox `ENQUEUE_DIRECT_TIMEOUT` (15s) và `ENQUEUE_CALL_EXPIRY` (45s).
   - Nếu Agent phụ trách offline/bận/không đủ điều kiện -> broadcast ngay cho các Staff đang sẵn sàng (`routingState: 'broadcast'`), hoặc nếu không có ai sẵn sàng thì vào hàng đợi (`status: 'requested'`, `routingState: 'queued'`, `eligibleAgentUids: []`).
   - Sau 15s không nhận (hoặc bị Agent phụ trách từ chối) -> fallback sang broadcast cho các Staff khác (loại Agent đã từ chối) hoặc chuyển về `queued`.
3. **Tiếp nhận & Mutual Handshake:**
   - Staff đang giữ active lease nhấn **Tiếp nhận** -> `acceptCustomerVoiceCall` khóa cuộc gọi, tự động phân công Ticket/Conversation nếu chưa có người phụ trách (không cướp Ticket đã gán cho Agent A khi Agent B nhận fallback), phát attempt #1 (20s), ghi Outbox `ENQUEUE_HANDSHAKE_TIMEOUT` + `REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`.
   - Customer thấy `status === 'accepted'` -> gọi `getCustomerHandshakeCredentials` -> `authorizeOutgoingPeerCall` -> nhận `remotePeerId` -> `peer.call(remotePeerId, localStream, { callId, attemptId })` (không gửi bearer secret trong metadata).
   - Agent nhận `peer.on('call')` -> gọi `authorizeIncomingPeerConnection` (backend kiểm tra Caller đã được ủy quyền) -> chỉ khi được phép mới gọi `mc.answer(localStream)` -> trạng thái chuyển `connecting`.
   - Cả hai phía chạy 2-sample `getStats()` (1500ms) rồi gọi `confirmVoiceCallConnected` -> trạng thái chuyển `connected` khi cả 2 xác nhận.
4. **Kết thúc & CRM Audit:**
   - Khi một bên kết thúc (`endVoiceCall`), backend thu hồi & xóa sạch `call_handshakes/current`, nhả cả 2 lock, ghi đồng thời sự kiện `voice_call_completed` vào `tickets/{ticketId}/events` và tin nhắn hệ thống vào `conversations/{conversationId}/messages` (bảo toàn `unreadCount`, không mở lại hội thoại `closed`).

---

## 6. Luồng Agent-to-Customer

1. Staff mở Ticket Detail hoặc Conversation đang mở và nhấn `VoiceCallButton` (mode `staff`).
2. `initiateAgentVoiceCall` kiểm tra Staff session lease, quyền phạm vi Ticket/Conversation, rồi xác định `targetCustomerUid`:
   - Tổ chức có đúng 1 tài khoản Portal active -> chọn trực tiếp.
   - Tổ chức B2B có nhiều tài khoản Portal active -> giải nghĩa theo `ticket.createdBy` hoặc `conversation.participantUids`; nếu vẫn mơ hồ và client không chỉ định rõ -> trả lỗi `AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET`.
   - Nếu client truyền `targetCustomerUid` -> xác thực toàn bộ trong transaction (tồn tại, `isActive`, `role === 'customer'`, đúng `customerId` của Ticket/Conversation -> chặn cross-tenant `TARGET_CUSTOMER_CROSS_TENANT_MISMATCH`) kèm Auth pre-check (`getAuth().getUser`).
   - **Biên giới trung thực B-08:** Firebase Auth không thể tham gia Firestore transaction, nên nếu tài khoản Customer bị disable ngay sau pre-check, `acceptIncomingAgentVoiceCall` và `authorizeIncomingPeerConnection` tiếp tục kiểm tra `requireActiveProfile` ở bước chấp nhận và handshake để chặn kịp thời.
3. Customer nhận banner `customer-incoming-call-banner` theo thời gian thực -> chọn **Nghe máy** (`acceptIncomingAgentVoiceCall`, sau đó Agent là Caller quay số `peer.call`) hoặc **Từ chối** (`rejectVoiceCall` -> đóng cuộc gọi, nhả toàn bộ lock).

---

## 7. Transactional Outbox, Cloud Tasks & 12-Branch Reaper

- **Transactional Outbox (`voice_call_outbox`):** Được ghi **cùng transaction** với mọi chuyển trạng thái cần dispatch/timeout (`ENQUEUE_DIRECT_TIMEOUT`, `ENQUEUE_CALL_EXPIRY`, `ENQUEUE_HANDSHAKE_TIMEOUT`, `DISPATCH_QUEUED_CALL`, `DISPATCH_AVAILABLE_AGENT`, `REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`).
- **Độ tin cậy & Fencing:**
  - Claim lease 90s với `claimToken` ngẫu nhiên (Tx1); side effect chạy hoàn toàn ngoài transaction; Finalize (Tx2) kiểm tra nghiêm ngặt `status === 'processing' && claimToken === myClaimToken` (B-07). Worker chậm quá 90s bị fence out (`lost_claim_fenced`), không thể ghi đè hay sinh continuation trùng.
  - Task ID xác định (`24-hex SHA-256 + short suffix`, `<= 96` ký tự); xử lý `TASK_ALREADY_EXISTS` / `functions/task-already-exists` / HTTP 409 một cách idempotent thành `'enqueued'`.
  - `ttlDeleteAt` luôn là `null` khi `pending`/`processing`/`failed` (B-03), chỉ gán `processedAt + 7 ngày` khi đạt trạng thái kết thúc (`enqueued`, `completed`, `dead_letter`).
  - `onVoiceCallOutboxCreated` có grace poll ngắn khi đụng inline fast-path đang xử lý (~250ms/lần) để tránh crash/retry storm không cần thiết, nhưng **vẫn ném `RetryableOutboxError`** nếu claim vẫn còn treo ở `'processing'` sau grace window (đảm bảo tuyệt đối B-02).
  - Phân trang có giới hạn (`OUTBOX_WORK_PAGE_SIZE = 10`) kèm continuation event xác định (`p0 -> p1 -> ...`) ghi nguyên tử trong Finalize Tx2.
- **12-Branch Paginated Reaper (`executeReaperPass` / `cleanupStaleVoiceCalls`):**
  1. Queued call không còn Staff đủ điều kiện / dispatch bù.
  2. Direct routing fallback quá hạn 15s (backup cho Cloud Tasks).
  3. (3a) Hết hạn cuộc gọi quá 45s & (3b) Dọn `call_routing` mồ côi khi `calls` mất.
  4. Handshake timeout fallback reconciliation.
  5. Customer heartbeat stale (> 60s) -> kết thúc `network_interrupted`.
  6. Agent heartbeat stale (> 60s) -> kết thúc `network_interrupted`.
  7. Connected call vượt 2 giờ -> kết thúc `max_duration_exceeded` với `durationSeconds` kẹp chính xác `7200`.
  8. Stale Agent leases -> thu hồi lease, đánh dấu `used_agent_peer_ids` thành `'released'` (+7d TTL) và ghi outbox eviction `lease_expired`.
  9. (9a/9b/9c) Dọn vật lý các bản ghi hết hạn TTL (luôn tôn trọng `used_agent_peer_ids.status === 'active'`).
  10. (10a/10b/10c) Retry Outbox `pending`/`failed`, reclaim Outbox `processing` hết hạn lease 90s, dọn Outbox terminal hết TTL (tuyệt đối không xóa `pending`/`failed` > 7 ngày).
  11. Kiểm toán định kỳ danh sách `eligibleAgentUids` trên các cuộc gọi `ringing`.
  12. (12a/12b) Khôi phục chủ động các lock mồ côi hoặc lock kẹt ở trạng thái terminal trên cả `customer_call_status` lẫn `agent_call_status` (kể cả khi cả `calls` và `call_routing` đã bị xóa).

---

## 8. PeerJS / WebRTC Integration

- **Cấu hình D4 (`resolveVoicePeerConfig`):** Mặc định dùng **PeerJS Cloud (`0.peerjs.com`)** kèm STUN công khai (`stun.l.google.com:19302`, `stun1.l.google.com:19302`) khi `VITE_PEERJS_HOST` không đặt; hỗ trợ chuyển sang Self-Hosted PeerServer qua `VITE_PEERJS_HOST`, `VITE_PEERJS_PORT`, `VITE_PEERJS_PATH`, `VITE_PEERJS_SECURE`. Không đặt bất kỳ secret hay TURN credential nào trong client bundle.
- **An toàn vòng đời PeerJS `1.5.5`:**
  - `generateValidPeerId` sinh ID khớp đúng biểu thức `/^[A-Za-z0-9][A-Za-z0-9_-]{6,126}[A-Za-z0-9]$/`.
  - `attachMediaConnectionListeners` xử lý an toàn khi `mediaConnection.peerConnection` là `undefined` trước `.answer()` và `null` sau `Negotiator.cleanup()`, luôn dùng `pc.addEventListener('connectionstatechange', ...)` thay vì ghi đè handler nội bộ của thư viện.
  - `VoicePeerClient.destroy()` idempotent, dọn sạch listeners & tracks trong React StrictMode; unmount cục bộ không kết thúc nhầm cuộc gọi trên Firestore ở tab khác.
- **2-Sample `getStats()` Probe (`mediaStats.ts`):** Lấy 2 mẫu cách nhau 1500ms, lọc `type === 'inbound-rtp' && kind === 'audio'`, đối chiếu đúng theo `report.id` (không trừ chéo giữa hai `report.id` khác nhau), phân biệt rõ 5 trạng thái `rtp_flowing`, `no_delta`, `missing_report`, `counter_reset`, `pc_closed`.
- **Phân biệt trung thực các tầng kết nối:**
  - **Signaling established:** PeerJS Cloud `open` + truyền nhận `peer.call` thành công giữa 2 trình duyệt (`PASS – TESTED`).
  - **PeerConnection connected:** `RTCPeerConnection.connectionState === 'connected'` đạt được thực tế trên 2 trình duyệt (`PASS – TESTED`).
  - **RTP packets received:** `getStats()` đo được `rtp_flowing` thực tế (**3,887 bytes** phía Customer, **3,170 bytes** phía Agent trong cửa sổ 1500ms) trên luồng âm thanh giả lập của Chromium (`--use-fake-device-for-media-stream`) (`PASS – TESTED`).
  - **Physical speaker / hardware microphone audio:** Chưa thể nghe/kiểm chứng bằng thiết bị âm thanh vật lý trong môi trường headless (`BLOCKED BY ENVIRONMENT`).

---

## 9. UI Components & Tích hợp sản phẩm

- **`VoiceCallProvider` (`src/features/voice/VoiceCallContext.tsx`):** Bọc toàn ứng dụng trong `src/App.tsx` bên trong `AuthProvider`, duy trì cuộc gọi liên tục khi chuyển giữa các route Portal / Staff.
- **`StaffVoiceStatusControl` (`src/features/voice/VoiceCallDock.tsx`):** Gắn trên topbar `AppLayout.tsx`, hiển thị nút **Bật trực thoại**, chuyển đổi **Sẵn sàng nhận gọi / Tạm nghỉ nhận gọi**, nút đóng ca trực thoại, và nút **Chiếm quyền phiên trực** khi phát hiện xung đột lease đa tab.
- **`VoiceCallDock` (`src/features/voice/VoiceCallDock.tsx`):** Góc dưới phải `AppLayout.tsx`, hiển thị:
  - Banner cuộc gọi đến cho Staff (nhãn **Ưu tiên trực tiếp (15s)** vs **Broadcast đội ngũ**, thông tin Customer & ngữ cảnh cho phép, nút **Tiếp nhận / Từ chối**, form **Privileged Override** riêng cho Manager/Admin).
  - Banner cuộc gọi đến cho Customer (`Nghe máy` / `Từ chối`).
  - Thẻ cuộc gọi đang diễn ra (tên đối tác, ngữ cảnh Ticket/Chat, bộ đếm thời lượng, nhãn **Hỗ trợ thay thế (Fallback)** nếu có, thanh chẩn đoán minh bạch `Signaling / WebRTC / RTP`, nút **Tắt mic / Kết thúc**).
  - Toast lỗi tiếng Việt rõ ràng (từ chối quyền micro, mất lease, đang bận cuộc gọi khác, rate limit...).
- **`VoiceCallButton` (`src/features/voice/VoiceCallButton.tsx`):** Tích hợp trực tiếp vào 4 màn hình hiện hữu của NexusCRM:
  - `src/features/portal/PortalTicketDetailPage.tsx` (Customer gọi từ Ticket)
  - `src/features/portal/PortalChatPage.tsx` (Customer gọi từ Chat)
  - `src/features/tickets/TicketDetailPage.tsx` (Staff gọi ngược Customer / Customer gọi từ Ticket)
  - `src/features/inbox/ConversationPage.tsx` (Staff gọi ngược Customer / Customer gọi từ Hội thoại)

---

## 10. Các lệnh kiểm thử đã thực thi (Verbatim)

```powershell
# Build frontend & backend
npm run build
npm run build:functions

# Layer 1: Backend unit tests (existing + voice domain)
npm --prefix functions test

# Layer 2: All Firestore Security Rules suites (existing + voice + security canary)
npx firebase emulators:exec --project demo-nexuscrm --only firestore "node --test tests/firestore.rules.test.mjs tests/voiceCall.rules.test.mjs tests/dataSecurityCanary.rules.test.mjs"

# Layer 3: Full Voice Calling Firebase Emulator Integration (Auth + Firestore + Functions + Cloud Tasks)
npx firebase emulators:exec --project demo-nexuscrm --only auth,firestore,functions,tasks "node --test tests/voiceCall.emulator.test.mjs"

# Layer 4: Frontend unit & lifecycle tests (mediaStats, peerService, errorFormatting, VoicePeerClient)
.\functions\node_modules\.bin\tsx.cmd --test tests/voiceCall.frontend.test.ts

# Layer 5: Real 2-Browser Playwright WebRTC E2E (Chromium + Vite + Firebase Emulators + PeerJS Cloud)
npx firebase emulators:exec --project demo-nexuscrm --only auth,firestore,functions,tasks "node --test tests/voiceCall.browser.e2e.mjs"

# Layer 6: Existing CRM E2E Regression + Lint + Secret Scan + Preflight
npm run test:e2e
npm run lint
npx oxlint src/features/voice functions/src/calls functions/src/shared/voiceCallDomain.ts functions/test/voiceCallDomain.test.ts tests/voiceCall.rules.test.mjs tests/voiceCall.emulator.test.mjs tests/voiceCall.frontend.test.ts tests/voiceCall.browser.e2e.mjs
npm run check:secrets
npm run preflight:deploy
```

---

## 11. Kết quả từng nhóm kiểm thử & ma trận trạng thái

| Hạng mục / Layer | Kết quả đo thực tế | Trạng thái |
|---|---|---|
| Frontend Build (`tsc -b && vite build`) | Exit 0 (`✓ built in 2.13s`, 2,009 modules) | **PASS – TESTED** |
| Backend Build (`npm run build:functions`) | Exit 0 (0 lỗi TypeScript) | **PASS – TESTED** |
| Layer 1 – Backend Unit Tests (`functions/test/*.test.ts`) | **122 / 122 PASS** (112 CRM hiện hữu + 10 Voice Domain) | **PASS – TESTED** |
| Layer 2 – Firestore Security Rules (3 suites) | **29 / 29 PASS** (`13` firestore.rules + `12` dataSecurityCanary + `4` voiceCall.rules) | **PASS – TESTED** |
| Layer 3 – Firebase Emulator Integration (`voiceCall.emulator.test.mjs`) | **12 / 12 PASS** trên Auth + Firestore + Functions + Cloud Tasks Emulators (`E2E #1`..`#12`, gồm cả 19 composite index queries, concurrency races, Outbox retry/fencing, 12-branch Reaper, Privileged Override, pagination >10 calls) | **PASS – TESTED** |
| Layer 4 – Frontend Unit & Lifecycle (`voiceCall.frontend.test.ts`) | **6 / 6 PASS** (`L4-1`..`L4-6`: 2-sample RTP delta/probe, Peer config/ID/metadata, `attachMediaConnectionListeners`, mic-denied, `VoicePeerClient` StrictMode destroy idempotency) | **PASS – TESTED** |
| Layer 5 – 2-Browser Playwright WebRTC E2E (`voiceCall.browser.e2e.mjs`) | **3 / 3 PASS** (`L5-1` Customer->Agent WebRTC `Signaling: OK`, `WebRTC: connected`, `RTP: rtp_flowing` 3,887B/3,170B, mute, route navigation, hangup, atomic CRM audit; `L5-2` Agent Outbound->Customer Reject; `L5-3` Mic Denied; `L5-4` Multi-tab Session Takeover) | **PASS – TESTED** |
| Layer 6 – Existing CRM E2E Regression (`npm run test:e2e`) | **12 / 12 PASS** (zero regression trên Auth, Tickets, Conversations, Customers, AI Assistant, KB) | **PASS – TESTED** |
| Lint (`oxlint`) | Toàn repo: **0 errors, 18 warnings** (giữ nguyên baseline); 25 file voice: **0 errors, 0 warnings** | **PASS – TESTED** |
| Secret Scan (`npm run check:secrets`) | **PASS** (168 file, 0 secret pattern) | **PASS – TESTED** |
| Deploy Preflight (`npm run preflight:deploy`) | **PASS** (0 blocking errors, 2 cảnh báo chuẩn demo project ID / Node 24 vs 22) | **PASS – TESTED** |
| Automatic Handshake Retry #2 trên UI trình duyệt khi ICE `failed` | Đã triển khai trong `VoiceCallContext.tsx` và đã kiểm thử backend `retryVoiceCallHandshake` ở Layer 3 (`E2E #5`), chưa ép ICE `failed` giữa 2 trình duyệt Playwright | **IMPLEMENTED – NOT TESTED** (nhánh UI browser; backend là **PASS – TESTED**) |
| Manager/Admin Privileged Override qua form UI trình duyệt | Đã triển khai UI trong `VoiceCallDock.tsx` và kiểm thử đầy đủ backend + audit log ở Layer 3 (`E2E #11`), chưa click qua Playwright UI | **IMPLEMENTED – NOT TESTED** (nhánh UI browser; backend là **PASS – TESTED**) |
| Chất lượng âm thanh loa/micro vật lý thật | Headless Chromium dùng `--use-fake-device-for-media-stream`, không có thiết bị âm thanh phần cứng | **BLOCKED BY ENVIRONMENT** |
| Xuyên NAT đối xứng / tường lửa doanh nghiệp (TURN over TLS 443) | Không có TURN server / credential Production trong môi trường cục bộ | **BLOCKED BY ENVIRONMENT** / **NOT IMPLEMENTED** (dịch vụ cấp TURN ephemeral credential backend) |
| Production Blaze Plan, Cloud Tasks/Eventarc/Scheduler thật, GCP IAM, 6 Firestore TTL Policies | Không được phép thay đổi billing hoặc deploy Production | **BLOCKED BY ENVIRONMENT** |
| Self-hosted PeerServer Production | Đã hỗ trợ cấu hình qua `VITE_PEERJS_*` (đã test config parser ở `L4-3`), chưa dựng máy chủ PeerServer thật | **NOT IMPLEMENTED** (hạ tầng máy chủ) |

**Tổng kết kiểm thử tự động đã chạy thành công sau chỉnh sửa cuối cùng: 184 / 184 PASS (0 FAIL, 0 SKIP).**

---

## 12. Các vấn đề thực tế đã phát hiện và khắc phục trong quá trình tự kiểm thử

1. **Vite nạp nhầm `D:\postcss.config.mjs` bên ngoài repository:** Khi chạy baseline `npm run build`, Vite leo lên thư mục cha `D:\` và lỗi thiếu `@tailwindcss/postcss`. Đã xử lý sạch trong `vite.config.ts` bằng `css: { postcss: { plugins: [] } }`.
2. **TypeScript narrowing trên `RTCPeerConnection` getters (`mediaStats.ts`):** TypeScript thu hẹp `pc.connectionState` trước `await sleep(...)` và báo lỗi TS2367 khi kiểm tra lại `=== 'closed'` sau khi chờ 1500ms. Đã tách helper `isPeerConnectionClosed(pc)` đọc lại trạng thái DOM thực tế sau `await`.
3. **Outbox `nextAttemptAt` không được kiểm tra khi `status === 'pending'` (`functions/src/calls/outbox.ts`):** `processOutboxEvent` ban đầu chỉ kiểm tra `nextAttemptAt > nowMs` ở trạng thái `'failed'`. Đã mở rộng kiểm tra cho cả `'pending' || 'failed'`, đồng nhất 100% với Reaper Branch 10a.
4. **Va chạm tức thời giữa `runInlineOutboxFastPath` và Eventarc `onVoiceCallOutboxCreated`:** Trong Emulator (và tiềm ẩn cả Production), khi callable vừa commit Outbox vừa chạy fast-path, trigger `onVoiceCallOutboxCreated` chạm đúng claim `'processing'` trong cùng vài chục mili-giây và ném `RetryableOutboxError` ngay lập tức, gây restart worker Emulator và tạo độ trễ 15–20s. Đã bổ sung cơ chế grace poll ngắn có giới hạn trong `handleOutboxCreatedEvent`: nếu fast-path hoàn tất sang terminal trong cửa sổ ngắn thì ACK gọn; nếu vẫn kẹt `'processing'` thì **vẫn ném `RetryableOutboxError`** để giữ nguyên 100% cam kết B-02.
5. **Nút ca trực thoại nháy sang `"Tạm nghỉ nhận gọi"` (`VoiceCallContext.tsx`):** `enableAgentShift` ban đầu gọi `setAgentSessionId` trước khi `setAgentCallAvailability({ isAcceptingCalls: true })` hoàn tất. Playwright `L5-1` bắt được lỗi này; đã đảo thứ tự chờ `setAgentCallAvailability` thành công rồi mới kích hoạt state phiên trực.
6. **Effect quay số Caller bị hủy giữa chừng khi Firestore snapshot cập nhật (`VoiceCallContext.tsx`):** Dependency của `useEffect` quay số trước đó phụ thuộc vào nguyên object `customerActiveCall`/`staffActiveCall`, khiến các lần cập nhật field phụ làm chạy cleanup `cancelled = true` và có nguy cơ khóa vĩnh viễn `dialedAttemptKeyRef`. Đã thu hẹp dependency về các giá trị nguyên thủy (`callerCallId`, `callerHandshakeExpireMs`) và giải phóng `dialedAttemptKeyRef` khi bị hủy/lỗi.
7. **Serialize `undefined` thành `null` qua Firebase `httpsCallable` (`VoiceCallButton.tsx` & `VoiceCallContext.tsx`):** Khi Staff nhấn gọi ngược không truyền `targetCustomerUid`, `{ ticketId, targetCustomerUid: undefined }` bị Firebase Functions client SDK mã hóa thành `{ targetCustomerUid: null }` khiến Zod `.optional()` trên backend từ chối với HTTP 400 (`INVALID_OUTBOUND_CALL_INPUT`). Playwright `L5-2` phát hiện lỗi này; đã loại bỏ key `targetCustomerUid` khi không có giá trị ở cả `VoiceCallButton.tsx` và `VoiceCallContext.tsx`.
8. **Thiếu 2 trường timestamp tùy chọn trong `src/features/voice/types.ts`:** Kiểm tra build lại sau khi tối ưu `VoiceCallContext.tsx` phát hiện thiếu `acceptedAt` và `handshakeExpireAt` trên interface `CustomerVoiceCallDoc` / `StaffCallRoutingDoc`; đã bổ sung khớp với schema backend.

---

## 13. Giới hạn môi trường chưa kiểm chứng được cục bộ

1. **Âm thanh vật lý đầu cuối (Loa / Micro phần cứng):** Kiểm thử Playwright sử dụng thiết bị âm thanh giả lập của Chromium (`--use-fake-device-for-media-stream`), xác nhận được luồng RTP thật đi qua `RTCPeerConnection` nhưng không kiểm chứng được hiện tượng vọng âm (echo), nhiễu micro thật, hay việc người dùng nghe rõ giọng nói trên phần cứng thực tế.
2. **Mạng doanh nghiệp / Symmetric NAT / 4G-5G CGNAT:** Hai trình duyệt chạy trên cùng máy cục bộ thiết lập kết nối P2P trực tiếp qua host/STUN candidate; chưa kiểm chứng khả năng xuyên tường lửa TCP/TLS 443 cần TURN server.
3. **Hạ tầng GCP / Firebase Production thật:** Cloud Tasks Emulator, Eventarc Emulator và Firestore Emulator đã xác minh logic hàng đợi và trigger, nhưng chưa xác minh IAM thực tế, cold-start Cloud Run thật, quota Cloud Tasks, Cloud Scheduler cron thật, và Firestore TTL background deletion thật.
4. **Độ tin cậy dài hạn của PeerJS Cloud (`0.peerjs.com`):** Phù hợp cho Demo theo D4, nhưng là dịch vụ cộng đồng công khai không có SLA cho môi trường Production.

---

## 14. Các bước bắt buộc trước khi Production Go-Live

1. **Nâng cấp Firebase Blaze Plan & Chọn đúng Project thật:** Chạy `firebase use <PRODUCTION_PROJECT_ID>` (xác minh lại bằng `npm run preflight:deploy`).
2. **Thiết lập GCP IAM cho Cloud Functions v2, Cloud Tasks, Eventarc & Cloud Scheduler:**
   - Bật APIs: `cloudtasks.googleapis.com`, `eventarc.googleapis.com`, `cloudscheduler.googleapis.com`, `run.googleapis.com`.
   - Cấp quyền `roles/cloudtasks.enqueuer` và `roles/iam.serviceAccountUser` cho Service Account chạy Cloud Functions; cấp `roles/run.invoker` cho Service Account gọi 3 `onTaskDispatched` handlers (`invoker: 'private'`).
3. **Triển khai theo đúng thứ tự an toàn:**
   - Deploy `firestore.rules` và `firestore.indexes.json` (đợi toàn bộ 19 index mới chuyển trạng thái `READY`).
   - Deploy toàn bộ 23 Cloud Functions Voice (cùng các Functions CRM hiện hữu).
   - Xác minh Cloud Scheduler job `cleanupStaleVoiceCalls` (`every 1 minutes`) và Eventarc triggers (`onVoiceCallOutboxCreated`, `onUserProfileEligibilityChanged`) hoạt động không lỗi IAM.
4. **Bật 6 chính sách Firestore TTL trên Production:**
   - `calls` -> field `ttlDeleteAt`
   - `call_routing` -> field `ttlDeleteAt`
   - `call_handshakes` (collection group) -> field `ttlDeleteAt`
   - `voice_call_outbox` -> field `ttlDeleteAt`
   - `used_customer_peer_ids` -> field `ttlDeleteAt`
   - `used_agent_peer_ids` -> field `ttlDeleteAt`
5. **Bổ sung TURN Server over TLS 443 với Credential ngắn hạn:** Triển khai dịch vụ TURN (ví dụ Coturn / Cloudflare Calls TURN / Metered / Twilio NTS) và callable backend cấp `iceServers` tạm thời theo phiên (tuyệt đối không nhúng secret TURN vào biến `VITE_*`).
6. **Đánh giá và triển khai PeerServer Self-Hosted (theo D4):** Dựng PeerServer trên hạ tầng có HTTPS/WSS ổn định (Cloud Run / VPS + load balancer) và cấu hình `VITE_PEERJS_HOST`, `VITE_PEERJS_PORT`, `VITE_PEERJS_PATH`, `VITE_PEERJS_SECURE=true`.
7. **Bật App Check Enforcement & Kiểm thử phần cứng thật:** Kích hoạt App Check reCAPTCHA v3/Enterprise trên Production, rồi kiểm thử thực tế trên 2 thiết bị vật lý khác mạng (Wi-Fi doanh nghiệp ↔ 4G/5G) để xác nhận chất lượng thoại hai chiều trước khi mở rộng người dùng.
