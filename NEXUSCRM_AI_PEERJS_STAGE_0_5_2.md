# NEXUSCRM AI – STAGE 0.5.2: FINAL CONSISTENCY & SECURITY AUDIT

> **Trạng thái tài liệu:** BẢN THẨM ĐỊNH & CHUẨN HÓA KIẾN TRÚC CUỐI CÙNG (STAGE 0.5.2 — CHỈ TÀI LIỆU, CHƯA SỬA SOURCE CODE, CHƯA CÀI PACKAGE, CHƯA SỬA FIRESTORE RULES, CHƯA TRIỂN KHAI STAGE 1)  
> **Dự án:** NexusCRM AI (`d:\testcrm`)  
> **Phiên bản tài liệu:** `v0.5.2-rev2` (bổ sung chứng minh đầy đủ bằng luồng dữ liệu, hợp đồng callable, mã transaction chuẩn hóa ALL-READS-BEFORE-WRITES, composite indexes và test case cụ thể cho từng lỗi)  
> **Định hướng nghiệp vụ đã thống nhất (D1–D4):**
> - **D1:** Customer bắt buộc khởi tạo cuộc gọi từ **Ticket** hoặc **Conversation (Chat)** hiện có thuộc sở hữu của mình.
> - **D2:** Ưu tiên Agent phụ trách trong **15 giây** (`routingState = 'direct'`); nếu Agent phụ trách offline/bận/không trực hoặc bấm từ chối thì fallback ngay sang đội ngũ đủ điều kiện (`routingState = 'broadcast'`); nếu không nhận sau 15 giây thì broadcast cho đội ngũ đủ điều kiện.
> - **D3:** Môi trường Dev/Test chạy `executeReaperPass(db, nowMs?)` trên Firebase Emulator; Production dùng Cloud Functions v2 `onSchedule` (Cloud Scheduler, yêu cầu Blaze plan).
> - **D4:** Demo dùng PeerJS Cloud (`0.peerjs.com`, cấu hình qua biến môi trường); Production sẽ đánh giá Self-hosted PeerServer và bổ sung TURN relay cấp phát credential ngắn hạn.

---

## MỤC LỤC
1. [Kết Quả Kiểm Tra Trực Tiếp Từ Source Code vs Đề Xuất Thiết Kế](#1-kết-quả-kiểm-tra-trực-tiếp-từ-source-code-vs-đề-xuất-thiết-kế)
2. [Chứng Minh Khắc Phục 5 Lỗi Tồn Đọng & Các Lỗi Phát Hiện Thêm](#2-chứng-minh-khắc-phục-5-lỗi-tồn-đọng--các-lỗi-phát-hiện-thêm)
3. [Kiến Trúc Cuối Cùng & Mô Hình Dữ Liệu (Public vs Private Isolation)](#3-kiến-trúc-cuối-cùng--mô-hình-dữ-liệu-public-vs-private-isolation)
4. [Hai Luồng Gọi Hoàn Chỉnh (Inbound & Outbound)](#4-hai-luồng-gọi-hoàn-chỉnh-inbound--outbound)
5. [Firestore Security Rules & Ma Trận Kiểm Chứng Quyền `get` / `list`](#5-firestore-security-rules--ma-trận-kiểm-chứng-quyền-get--list)
6. [Hợp Đồng Callables & Logic Transaction Chi Tiết (All Reads Before Writes)](#6-hợp-đồng-callables--logic-transaction-chi-tiết-all-reads-before-writes)
7. [Agent Presence & Session Lease (Một PeerJS Instance / Ca Trực)](#7-agent-presence--session-lease-một-peerjs-instance--ca-trực)
8. [State Machine Chuẩn Hóa, Fallback D2 & Ma Trận `endReason`](#8-state-machine-chuẩn-hóa-fallback-d2--ma-trận-endreason)
9. [Scheduled Reaper, Backend Timeout, Composite Indexes & Chi Phí Blaze](#9-scheduled-reaper-backend-timeout-composite-indexes--chi-phí-blaze)
10. [WebRTC Media Verification (Delta `getStats()`) & PeerJS v1.5.5 Typings](#10-webrtc-media-verification-delta-getstats--peerjs-v155-typings)
11. [Đánh Giá Khách Quan STUN / TURN](#11-đánh-giá-khách-quan-stun--turn)
12. [Kế Hoạch Kiểm Thử Toàn Diện (30 Test Cases)](#12-kế-hoạch-kiểm-thử-toàn-diện-30-test-cases)
13. [Các Rủi Ro & Giới Hạn Còn Tồn Tại](#13-các-rủi-ro--giới-hạn-còn-tồn-tại)
14. [Bảng Tự Đánh Giá Trung Thực (PASS / FAIL / NOT VERIFIED)](#14-bảng-tự-đánh-giá-trung-thực-pass--fail--not-verified)

---

## 1. KẾT QUẢ KIỂM TRA TRỰC TIẾP TỪ SOURCE CODE VS ĐỀ XUẤT THIẾT KẾ

Mọi dòng ở cột **"Kiểm tra trực tiếp từ source"** đều được đọc trực tiếp từ workspace `d:\testcrm` hoặc registry/gói `peerjs@1.5.5` (chế độ chỉ đọc, không cài đặt):

| Hạng mục | Kiểm tra trực tiếp từ source (`d:\testcrm`) | Đề xuất thiết kế mới (Stage 0.5.2) |
| :--- | :--- | :--- |
| **Frontend stack** | `package.json`: `react@^19.2.8`, `react-dom@^19.2.8`, `vite@^8.3.0`, `typescript@~6.0.2`, `firebase@^13.0.0`, `tailwindcss@^4.3.3`, `lucide-react@^1.56.0`. **Chưa cài `peerjs`.** `tsconfig.app.json` bật `"lib": ["ES2023", "DOM"]` và `"strict"`/linting. | Ở Stage 2 mới cài `peerjs@^1.5.5` (phiên bản mới nhất đã kiểm tra trên npm registry, có sẵn `dist/types.d.ts`). |
| **Backend stack** | `functions/package.json`: `firebase-admin@^13.5.0`, `firebase-functions@^7.0.0` (đã cài `7.4.0`, xuất khẩu `./v2/scheduler`), `zod@^4.1.12`, `tsx@^4.20.6`, Node `22`. `functions/src/index.ts` hiện export **30 callables**. | Thêm nhóm callables trong `functions/src/calls/` + domain thuần trong `functions/src/shared/voiceCallDomain.ts`. |
| **App Check** | `functions/src/shared/appCheck.ts`: gọi `setGlobalOptions({ enforceAppCheck: isAppCheckEnforced() })` (opt-in qua `ENFORCE_APP_CHECK=true`), được import đầu tiên tại `functions/src/index.ts`. | Toàn bộ callables gọi thoại tự động kế thừa cấu hình App Check này mà không cần cấu hình trùng. |
| **Authentication** | `functions/src/shared/auth.ts`: `requireActiveProfile(request)` đối soát song song `getAuth().getUser(uid)` (`disabled !== true`) và `users/{uid}` (`exists`, `parseUserProfile`, `isActive === true`, email khớp Auth). | Tái sử dụng 100% `requireActiveProfile` và `requireRole` trong mọi callable gọi thoại. |
| **Access Control** | `functions/src/shared/access.ts`: có sẵn `isStaff`, `isManagerOrAdmin`, `requireCustomerId`, `assertCustomerExists`, `assertAssignableStaff`, `assertTicketAccess` (agent: `assignedAgentId == uid \|\| assignedAgentId == null`), `assertConversationAccess` (agent: `assignedAgentId == uid \|\| assignedAgentId == null \|\| status == 'waiting_agent'`). | Tái sử dụng để xác minh D1 khi khởi tạo cuộc gọi. Riêng **D2 fallback broadcast** cho cuộc gọi inbound của ticket đã gán cho Agent A (đang offline/từ chối/quá 15s) được cấp quyền đọc hẹp trên đúng `calls/{callId}` qua `eligibleAgentUids` — **không mở rộng quyền đọc ticket/hồ sơ customer trái RBAC hiện hành** (xem Mục 8.2). |
| **Rate Limiting** | `functions/src/shared/rateLimit.ts`: `enforceRateLimit(uid, action, maxPerMinute)` dùng Firestore transaction trên `ai_rate_limits/{action}_{uid}_{windowKey}` và ném `new Error('RATE_LIMIT_EXCEEDED')`. `requestAssistantHandoff.ts` bắt lỗi này và chuyển thành `HttpsError('resource-exhausted', 'RATE_LIMIT_EXCEEDED')`. | Tái sử dụng đúng pattern `try { await enforceRateLimit(...) } catch { throw new HttpsError('resource-exhausted', 'RATE_LIMIT_EXCEEDED') }` cho `requestCustomerVoiceCall`, `initiateAgentVoiceCall` và `authorizeIncomingPeerConnection`. |
| **Firestore Rules** | `firestore.rules`: nguyên tắc default-deny mọi write client (`allow create, update, delete: if false;`), catch-all `match /{document=**} { allow read, write: if false; }`. `users/{uid}` chỉ cho `allow get` chính mình, cấm `list`. | Bổ sung rules cho `calls/{callId}` (tách `get` và `list`, ràng buộc `eligibleAgentUids`), `calls/{callId}/private/{secretDoc}` (`allow read, write: if false`), và `agent_call_status/{agentUid}`. |
| **Firestore Indexes** | `firestore.indexes.json`: hiện có **14 composite indexes** trên 3 collection group: `conversations` (4), `messages` (1), `tickets` (9). Chưa có index cho `calls` hay `agent_call_status`. | Bổ sung **10 composite indexes** phục vụ đủ mọi truy vấn của Client Queue, Customer Portal, Available Agents và 5 nhánh của Scheduled Reaper (Mục 9.3). |
| **Agent Presence** | `git grep -i presence` và `availability` trong repo trả về **0 kết quả**. `users/{uid}` chỉ có `isActive: boolean` (trạng thái kích hoạt tài khoản). | Thiết kế mới collection `agent_call_status/{agentUid}` tách biệt `isAcceptingCalls`, `currentCallId`, `activeSessionId`, `activePeerId`, `lastHeartbeatAt`, `leaseExpireAt`. |
| **Test Suite hiện tại** | `npm --prefix functions test`: **112/112 unit tests PASS**. Emulator rules tests (`tests/firestore.rules.test.mjs`, `tests/dataSecurityCanary.rules.test.mjs`) và E2E (`tests/e2e.emulator.test.mjs`) chạy qua `firebase.json` emulators (`auth:9099`, `functions:5001`, `firestore:8080`, `storage:9199`). | Không sửa/xóa test cũ; bổ sung unit test domain, Firestore rules test cho `get`/`list`/`private`, và Emulator integration test cho transactions + `executeReaperPass`. |
| **PeerJS v1.5.5 API** | Đọc trực tiếp `unpkg.com/peerjs@1.5.5/dist/types.d.ts` & `dist/bundler.mjs`: `MediaConnection extends BaseConnection<MediaConnectionEvents>`; `BaseConnection` khai báo `peerConnection: RTCPeerConnection`, `readonly peer: string`, `readonly metadata: any`, `connectionId: string`, event `iceStateChanged`. **Phát hiện runtime trong `dist/bundler.mjs`:** `this.connection.peerConnection` chỉ được gán trong `Negotiator.startConnection()` (nên là `undefined` trước `.answer()`) và bị gán `null` trong `Negotiator.cleanup()`. | Client bắt buộc guard `peerConnection` là nullable/optional ở runtime, không ghi đè `pc.oniceconnectionstatechange` (dùng `addEventListener('connectionstatechange', ...)` + `mc.on('iceStateChanged', ...)`), và validate Peer ID khớp quy tắc ký tự đầu/cuối alphanumeric của PeerJS. |

---

## 2. CHỨNG MINH KHẮC PHỤC 5 LỖI TỒN ĐỌNG & CÁC LỖI PHÁT HIỆN THÊM

Phần này giải trình trực diện **5 lỗi bị từ chối** ở lượt đánh giá trước **cộng thêm 4 lỗi ẩn** phát hiện khi audit sâu bản nháp 0.5.2, kèm **vị trí chứng minh cụ thể trong tài liệu** (luồng dữ liệu, điều kiện transaction và test case):

| # | Lỗi ở bản trước | Nguyên nhân gốc rễ | Chứng minh đã sửa trong bản 0.5.2-rev2 này | Test Case chứng minh |
| :---: | :--- | :--- | :--- | :--- |
| **1** | **Firestore Rules:** `allow list: ... isAgent()` cho phép mọi Agent list toàn bộ `calls`. | Viết nhánh `isAgent()` đứng một mình trong `allow list` không kèm ràng buộc `resource.data`. | **Mục 5:** Đã **xóa hoàn toàn** `isAgent()` trần trong `allow list`. Agent chỉ được `list` khi query chứng minh được `resource.data.assignedAgentId == request.auth.uid` **HOẶC** `(resource.data.status == 'ringing' && request.auth.uid in resource.data.eligibleAgentUids)`. Khi cuộc gọi chuyển `accepted` hoặc kết thúc, backend xóa `eligibleAgentUids = []`. | **TC-23, TC-24, TC-24b** |
| **2** | **Private Handshake:** Transaction `acceptCustomerVoiceCall` đọc `callData.customerPeerId` từ public document. | Vẫn giữ `customerPeerId` trên `calls/{callId}` hoặc không đọc `private/handshake` khi accept. | **Mục 3.2 & Mục 6.2:** Public schema `VoiceCallRecord` **không có bất kỳ trường Peer ID nào**. `requestCustomerVoiceCall` ghi `customerPeerId` thẳng vào `calls/{callId}/private/handshake`. `acceptCustomerVoiceCall` gọi `transaction.get(handshakeRef)` để đọc `handshakeData.customerPeerId` và trả qua HTTPS response cho riêng Agent được nhận. | **TC-20, TC-25, TC-25b** |
| **3** | **Reaper:** Dùng `callData` đọc ngoài transaction, xóa `currentCallId = null` không kiểm tra xem Agent có đang ở cuộc gọi mới hay không; bản nháp 0.5.2 trước còn mắc lỗi **read-after-write** trong Firestore transaction và thiếu timeout cho `accepted`/`connected`. | Ghi `transaction.update(callRef)` trước khi `transaction.get(agentRef)` (crash runtime Firestore); không đối soát `agentData.currentCallId === callId`; thiếu phân trang ở nhánh fallback/connecting và thiếu nhánh `connected` stale. | **Mục 9.1 & 9.2:** Viết lại hoàn chỉnh `executeReaperPass(db, nowMs?)` gồm **5 nhánh có phân trang (`BATCH_SIZE = 50`, `startAfter`)**. Trong MỌI transaction: đọc `callSnap`, `handshakeSnap`, và `agentSnap` **trước mọi lệnh write**; re-check toàn bộ điều kiện thời gian (`expireAt`, `routingExpireAt`, `handshakeExpireAt`, `lastActivityAt`, `maxDurationAt`) trên `freshData`; **chỉ xóa `currentCallId = null` khi `agentData.currentCallId === callId`**. | **TC-16, TC-22, TC-27, TC-28, TC-29** |
| **4** | **Session Lease:** Có `activeSessionId`, `activePeerId` trong schema nhưng chưa kiểm tra trong transaction nhận/gọi/authorize. | Thiếu tham số `sessionId` và thiếu điều kiện kiểm tra trong `acceptCustomerVoiceCall`, `initiateAgentVoiceCall`, `authorizeIncomingPeerConnection`. | **Mục 6.2, 6.4, 6.5 & Mục 7:** Mọi callable của Agent đều bắt buộc gửi `sessionId` (và `agentPeerId` đã đăng ký sau `peer.on('open')`). Trong transaction, backend đối soát cả **4 điều kiện lease**: `activeSessionId === sessionId`, `activePeerId === agentPeerId && activePeerId !== null`, `leaseExpireAt.toMillis() > nowMs`, và `currentCallId === null` (khi nhận/gọi) hoặc `=== callId` (khi authorize/confirm). Cấm takeover khi `currentCallId !== null`. | **TC-14, TC-19, TC-19b, TC-19c** |
| **5** | **Handshake Security:** Truyền `handshakeToken` trong PeerJS metadata và chỉ đánh dấu `isConsumed` sau khi connected. | Để signaling server bên thứ 3 (`0.peerjs.com`) nhìn thấy bearer secret; tồn tại cửa sổ replay giữa lúc `answer()` và `connected`. | **Mục 4 & Mục 6.5:** **Xóa bỏ hoàn toàn `handshakeToken` khỏi PeerJS metadata.** `peer.call(remotePeerId, localStream, { metadata: { callId } })` chỉ truyền `callId` công khai. Callee **không gọi `.answer()` ngay** mà gọi callable `authorizeIncomingPeerConnection` qua HTTPS (Firebase Auth). Backend transaction xác minh UID, `expectedCalleeUid`, `expectedCallerPeerId`, `expectedCalleePeerId`, `expireAt > now`, `isRevoked === false`, `isHandshakeClaimed === false` + Session Lease, rồi **khóa nguyên tử `isHandshakeClaimed = true` ngay trước khi trả `{ authorized: true }` để Callee gọi `.answer()`**. | **TC-13, TC-13b, TC-26, TC-26b** |
| **6 (mới phát hiện)** | **Read-after-write & lỗi `enforceRateLimit`:** Bản nháp 0.5.2 đặt `transaction.get(agentRef)` sau `transaction.update(callRef)` và chưa map `Error('RATE_LIMIT_EXCEEDED')` sang `HttpsError`. | Vi phạm quy tắc Firestore transaction (all reads before writes); `rateLimit.ts` ném plain `Error`. | Đã kiểm tra trực tiếp `functions/src/shared/rateLimit.ts` và `requestAssistantHandoff.ts`. Mọi transaction đều tách khối `READ PHASE` trước `WRITE PHASE`; rate limit được wrap chuyển sang `HttpsError('resource-exhausted', 'RATE_LIMIT_EXCEEDED')`. | **TC-01b, TC-27** |
| **7 (mới phát hiện)** | **Định tuyến `requested` $\rightarrow$ `ringing` chưa rõ & thiếu `conversationId`:** D1 cho phép gọi từ Ticket **hoặc** Chat nhưng nháp 0.5.2 chỉ mô tả `ticketId` và nhảy thẳng vào `ringing`. | Thiếu nhánh khi 0 Agent online lúc gọi và thiếu xác thực `conversationId`. | **Mục 6.1 & Mục 8:** Hỗ trợ `ticketId` hoặc `conversationId` (bắt buộc có ít nhất 1, nếu có cả 2 phải khớp nhau trong DB). Định nghĩa tường minh `requested` (0 agent online) $\rightarrow$ `ringing` ($\ge 1$ agent lên ca trực trong 45s) $\rightarrow$ `expired`. | **TC-01, TC-01c, TC-08, TC-08b** |
| **8 (mới phát hiện)** | **Ngưỡng `getStats()` quá cao (`deltaBytes >= 1000`) & bỏ qua PeerJS runtime nullability:** Phòng yên tĩnh có Opus DTX có thể tạo < 1000 bytes/1.5s; `mediaConnection.peerConnection` là `undefined` trước `.answer()`. | Nguy cơ false-negative khi người dùng im lặng/mute; nguy cơ `TypeError` nếu đọc `peerConnection` sớm. | **Mục 10:** Kiểm tra 2 mẫu cách nhau 1500ms với điều kiện `deltaPackets > 0 && deltaBytes > 0` kết hợp `connectionState === 'connected'` & `iceConnectionState in ['connected', 'completed']`. Guard nullable cho `mediaConnection.peerConnection` và dùng `addEventListener` thay vì gán `oniceconnectionstatechange`. | **TC-17, TC-21, TC-21b** |
| **9 (mới phát hiện)** | **Cơ chế `sendBeacon` khi đóng tab:** Bản trước ghi "gửi beacon `endVoiceCall`", nhưng `navigator.sendBeacon` không gửi được header `Authorization: Bearer` cho Firebase `onCall`. | Nếu dựa vào `sendBeacon`, đóng tab sẽ không xác thực được với `onCall`. | **Mục 9.4:** Nêu rõ `beforeunload`/`pagehide` chỉ là best-effort (dọn local + gọi `endVoiceCall`), còn chốt chặn tin cậy thực sự là Remote PeerJS `close`/`iceStateChanged('failed')` + Heartbeat 20s + Backend Reaper. | **TC-10, TC-18** |

---

## 3. KIẾN TRÚC CUỐI CÙNG & MÔ HÌNH DỮ LIỆU (PUBLIC VS PRIVATE ISOLATION)

### 3.1. Sơ đồ kiến trúc tổng thể (Zero-Trust Signaling)

```
                         ┌──────────────────────────────────────────────┐
                         │         PEERJS SIGNALING SERVER              │
                         │  Demo: 0.peerjs.com | Prod: Self-hosted      │
                         │  - Chỉ định tuyến WebSocket SDP / ICE        │
                         │  - Metadata chỉ chứa { callId } công khai    │
                         │  - KHÔNG tiếp xúc bất kỳ bí mật CRM nào      │
                         └──────────▲───────────────────────▲───────────┘
                                    │ WebSocket             │ WebSocket
                                    │ (Signaling)           │ (Signaling)
       ┌────────────────────────────┴────────┐     ┌────────┴────────────────────────────┐
       │          CUSTOMER BROWSER           │     │            AGENT BROWSER            │
       │  - Firebase Auth (role='customer')  │◄───►│  - Firebase Auth (staff + active)   │
       │  - 1 PeerJS instance / cuộc gọi     │SRTP │  - 1 PeerJS instance / ca trực      │
       │  - Mở peer.on('open') trước khi gọi │Audio│  - Giữ Session Lease (sessionId)    │
       │  - 2-sample Delta RTP getStats()    │     │  - 2-sample Delta RTP getStats()    │
       └──────────────────┬──────────────────┘     └──────────────────┬──────────────────┘
                          │ HTTPS onCall (Firebase ID Token)          │ HTTPS onCall
                          ▼                                           ▼
       ┌─────────────────────────────────────────────────────────────────────────────────┐
       │                       FIREBASE CLOUD FUNCTIONS v2                               │
       │  [Agent Presence & Lease]                                                       │
       │   • acquireAgentTabSessionLease   • setAgentCallAvailability                    │
       │   • pingAgentHeartbeat                                                          │
       │  [Inbound: Customer -> Agent]                                                   │
       │   • requestCustomerVoiceCall      • acceptCustomerVoiceCall                     │
       │   • getCustomerHandshakeCredentials                                             │
       │  [Outbound: Agent -> Customer]                                                  │
       │   • initiateAgentVoiceCall        • acceptIncomingAgentVoiceCall                │
       │   • getAgentPeerCredentials                                                     │
       │  [Zero-Trust Handshake, Lifecycle & Reaper]                                     │
       │   • authorizeIncomingPeerConnection (Transaction claim 1 lần TRƯỚC answer())    │
       │   • confirmVoiceCallConnected       • pingVoiceCallHeartbeat                    │
       │   • rejectVoiceCall                 • endVoiceCall                              │
       │   • executeReaperPass(db, nowMs?)   • cleanupStaleVoiceCalls (onSchedule 1m)    │
       └─────────────────────────────────────┬───────────────────────────────────────────┘
                                             │ Admin SDK (ACID Transactions)
                                             ▼
       ┌─────────────────────────────────────────────────────────────────────────────────┐
       │                                CLOUD FIRESTORE                                  │
       │  • /calls/{callId}                    [Public metadata — KHÔNG có Peer ID!]     │
       │  • /calls/{callId}/private/handshake  [Peer IDs & Claim lock — DENY ALL CLIENT] │
       │  • /agent_call_status/{agentUid}      [Intent + Busy lock + Session Lease]      │
       └─────────────────────────────────────────────────────────────────────────────────┘
```

### 3.2. Schema dữ liệu chuẩn hóa (Tách tuyệt đối Public Metadata vs Private Handshake)

#### A. Public Call Document: `/calls/{callId}` (Client đọc theo Rules, cấm ghi trực tiếp)
> **BẤT BIẾN BẢO MẬT:** Document `/calls/{callId}` **TUYỆT ĐỐI KHÔNG CHỨA** `customerPeerId`, `agentPeerId`, `handshakeToken`, hay bất kỳ địa chỉ/bí mật kết nối WebRTC nào.

```typescript
export interface VoiceCallRecord {
  // Định danh & ngữ cảnh nghiệp vụ (D1)
  direction: 'customer_to_agent' | 'agent_to_customer'
  customerId: string
  customerUid: string                  // UID Firebase của tài khoản customer tham gia
  customerDisplayName: string
  ticketId: string | null              // Ít nhất 1 trong 2 (ticketId / conversationId) phải khác null
  conversationId: string | null

  // Trạng thái & định tuyến (D2)
  status: VoiceCallStatus
  routingState: 'queued' | 'direct' | 'broadcast' | 'assigned'
  priorityAgentId: string | null       // Agent phụ trách ticket/chat (nếu có)
  eligibleAgentUids: string[]          // Rỗng [] khi queued / accepted / connecting / connected / terminal
  rejectedByAgentUids: string[]        // Các agent đã từ chối cuộc gọi này
  assignedAgentId: string | null       // UID nhân viên đã nhận (inbound) hoặc khởi tạo (outbound)
  assignedAgentName: string | null

  // Xác nhận media hai đầu (Mục 10)
  customerMediaConfirmed: boolean
  agentMediaConfirmed: boolean

  // Mốc thời gian & Backend Timeout (Mục 9)
  createdAt: Timestamp
  updatedAt: Timestamp
  expireAt: Timestamp                  // Hạn tối đa cho requested/ringing (createdAt + 45s)
  routingExpireAt: Timestamp | null    // Hạn ưu tiên direct cho priorityAgentId (createdAt + 15s)
  acceptedAt: Timestamp | null
  connectingStartedAt: Timestamp | null
  handshakeExpireAt: Timestamp | null  // Hạn tối đa cho accepted/connecting (+20s)
  connectedAt: Timestamp | null
  lastActivityAt: Timestamp            // Cập nhật bởi pingVoiceCallHeartbeat (20s/lần)
  customerLastHeartbeatAt: Timestamp | null
  agentLastHeartbeatAt: Timestamp | null
  maxDurationAt: Timestamp | null      // Trần an toàn tối đa (connectedAt + 2 giờ)
  endedAt: Timestamp | null
  endedByUid: string | null
  durationSeconds: number              // Chỉ > 0 khi từng đạt connectedAt
  endReason: VoiceCallEndReason | null
  ttlDeleteAt: Timestamp               // Chỉ phục vụ chính sách dọn rác lưu trữ dài hạn (createdAt + 90 ngày)
}
```

#### B. Private Handshake Document: `/calls/{callId}/private/handshake` (Client DENY ALL `read, write: if false`)
```typescript
export interface CallHandshakeRecord {
  callId: string
  direction: 'customer_to_agent' | 'agent_to_customer'

  // Địa chỉ PeerJS định tuyến tạm thời (chỉ lưu ở đây, KHÔNG lưu ở public doc)
  customerPeerId: string | null
  agentPeerId: string | null

  // Ràng buộc chiều gọi PeerJS (chống Caller tự gọi authorizeIncomingPeerConnection)
  // Inbound (customer_to_agent): Caller = customerUid/customerPeerId, Callee = agentUid/agentPeerId
  // Outbound (agent_to_customer): Caller = agentUid/agentPeerId, Callee = customerUid/customerPeerId
  expectedCallerUid: string
  expectedCalleeUid: string | null
  expectedCallerPeerId: string | null
  expectedCalleePeerId: string | null
  calleeSessionId: string | null       // Bắt buộc khớp nếu Callee là Staff

  // Chống Replay & Chống 2 kết nối đồng thời (Single-Use Atomic Claim)
  isHandshakeClaimed: boolean          // Đánh dấu true NGAY TRƯỚC khi answer()
  claimedAt: Timestamp | null
  claimedByUid: string | null
  claimedConnectionId: string | null   // mediaConnection.connectionId của PeerJS
  isRevoked: boolean                   // Đánh dấu true ngay khi call kết thúc/hết hạn/hủy
  revokedAt: Timestamp | null

  expireAt: Timestamp                  // Hạn hiệu lực handshake (acceptedAt + 20s)
  createdAt: Timestamp
  updatedAt: Timestamp
}
```

#### C. Agent Presence & Session Lease Document: `/agent_call_status/{agentUid}`
```typescript
export interface AgentCallStatusRecord {
  agentUid: string
  displayName: string
  // 1. Ý định trực (Intent): Do Agent bật/tắt ca trực; KHÔNG bị ghi đè thành false khi nhận cuộc gọi
  isAcceptingCalls: boolean
  // 2. Khóa bận thực tế (Busy Lock): null = rảnh; callId = đang trong 1 cuộc gọi
  currentCallId: string | null
  // 3. Session Lease cho 1 PeerJS instance / ca trực (chống Multi-Tab)
  activeSessionId: string | null
  activePeerId: string | null          // Chỉ đăng ký SAU sự kiện peer.on('open')
  leaseAcquiredAt: Timestamp | null
  lastHeartbeatAt: Timestamp | null
  leaseExpireAt: Timestamp | null      // lastHeartbeatAt + 75_000 ms
  updatedAt: Timestamp
}
```

---

## 4. HAI LUỒNG GỌI HOÀN CHỈNH (INBOUND & OUTBOUND)

### 4.1. Luồng Inbound: Customer $\rightarrow$ Agent (Kèm D1 Scope, D2 Fallback 15s & Zero-Trust Handshake)

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer Browser
    participant P as PeerJS Server (Signaling Only)
    participant CF as Cloud Functions v2
    participant FS as Firestore (Public + Private)
    actor A1 as Agent phụ trách (A1)
    actor A2 as Agent đội ngũ (A2)

    Note over A1,FS: A1 & A2 đã mở 1 PeerJS/ca trực -> acquireAgentTabSessionLease -> setAgentCallAvailability(true)
    C->>C: 1. Khách bấm "Gọi hỗ trợ" trên Ticket/Chat -> xin quyền Mic (explicit click)
    C->>P: 2. new Peer(ephemeralCustomerPeerId) -> chờ sự kiện peer.on('open', customerPeerId)
    C->>CF: 3. requestCustomerVoiceCall({ ticketId | conversationId, customerPeerId })
    CF->>CF: 4. requireRole(['customer']), enforceRateLimit(3/phút), assertTicket/ConversationAccess, kiểm tra active call & agent online
    alt A1 (priorityAgent) active & sẵn sàng (lease < 75s, currentCallId == null)
        CF->>FS: 5a. Batch/Tx: tạo calls/{id} (status='ringing', routingState='direct', eligibleAgentUids=[A1], routingExpireAt=+15s, expireAt=+45s) + private/handshake (customerPeerId)
    else A1 offline/bận HOẶC ticket chưa gán, nhưng có đội ngũ online
        CF->>FS: 5b. tạo calls/{id} (status='ringing', routingState='broadcast', eligibleAgentUids=[A2,...], expireAt=+45s) + private/handshake (customerPeerId)
    else 0 Agent đủ điều kiện đang online
        CF->>FS: 5c. tạo calls/{id} (status='requested', routingState='queued', eligibleAgentUids=[], expireAt=+45s) + private/handshake (customerPeerId)
    end

    Note over A1,A2: 6. Nếu 5a: A1 thấy chuông qua query(status=='ringing' && eligibleAgentUids array-contains uid). Nếu A1 rejectVoiceCall hoặc quá 15s (Reaper) -> broadcast sang A2!
    A2->>CF: 7. acceptCustomerVoiceCall({ callId, sessionId: sA2, agentPeerId: peerA2 })
    rect rgb(235, 246, 255)
        Note over CF,FS: ATOMIC TRANSACTION (ALL READS BEFORE WRITES):
        CF->>FS: READ: callRef, private/handshakeRef, agentStatusRef(A2)
        CF->>CF: CHECK: status=='ringing', expireAt>now, A2 in eligibleAgentUids, sessionId==activeSessionId, peerA2==activePeerId, leaseExpireAt>now, isAcceptingCalls==true, currentCallId==null, handshake.customerPeerId!=null
        CF->>FS: WRITE calls/{id}: status='accepted', assignedAgentId=A2, eligibleAgentUids=[], handshakeExpireAt=+20s
        CF->>FS: WRITE private/handshake: agentPeerId=peerA2, expectedCalleeUid=A2, expectedCalleePeerId=peerA2, calleeSessionId=sA2, expireAt=+20s
        CF->>FS: WRITE agent_call_status/A2: currentCallId=callId (giữ nguyên isAcceptingCalls=true)
    end
    CF-->>A2: 8. HTTPS response: { callId, status:'accepted', customerPeerId }

    FS-->>C: 9. Snapshot calls/{id}: status chuyển sang 'accepted'
    C->>CF: 10. getCustomerHandshakeCredentials({ callId })
    CF->>CF: Kiểm tra role=='customer', call.customerId==profile.customerId, status=='accepted', handshake chưa hết hạn/revoked
    CF-->>C: 11. HTTPS response: { callId, remotePeerId: peerA2 }

    C->>P: 12. peer.call(peerA2, localStream, { metadata: { callId } }) [ZERO SECRET IN METADATA!]
    P->>A2: 13. peer.on('call', incomingConn) — A2 CHƯA gọi answer()!
    A2->>CF: 14. authorizeIncomingPeerConnection({ callId, callerPeerId: incomingConn.peer, calleePeerId: peerA2, peerConnectionId: incomingConn.connectionId, calleeSessionId: sA2 })
    rect rgb(255, 248, 235)
        Note over CF,FS: ZERO-TRUST CLAIM TRANSACTION (ALL READS BEFORE WRITES):
        CF->>FS: READ: callRef, private/handshakeRef, agentStatusRef(A2)
        CF->>CF: CHECK: status=='accepted', !isHandshakeClaimed, !isRevoked, expireAt>now, uid==expectedCalleeUid, callerPeerId==expectedCallerPeerId, calleePeerId==expectedCalleePeerId, lease & currentCallId==callId
        CF->>FS: WRITE private/handshake: isHandshakeClaimed=true, claimedConnectionId, claimedByUid=A2
        CF->>FS: WRITE calls/{id}: status='connecting', connectingStartedAt=now, handshakeExpireAt=+20s
    end
    CF-->>A2: 15. HTTPS response: { authorized: true }
    A2->>P: 16. incomingConn.answer(agentLocalStream)
    Note over C,A2: 17. WebRTC P2P thông -> Cả 2 đầu lấy 2 mẫu getStats() (1500ms) -> deltaBytes>0 & deltaPackets>0
    C->>CF: 18. confirmVoiceCallConnected({ callId, mediaMetrics })
    A2->>CF: 19. confirmVoiceCallConnected({ callId, sessionId: sA2, mediaMetrics })
    CF->>FS: 20. Khi cả customerMediaConfirmed && agentMediaConfirmed == true -> status='connected', connectedAt=now
```

### 4.2. Luồng Outbound: Agent $\rightarrow$ Customer (Phân tách rõ quyền theo Role)

1. **Khởi tạo cuộc gọi (chỉ Staff — `initiateAgentVoiceCall`):**
   - Agent đang mở trang chi tiết Ticket hoặc Conversation của khách hàng, bấm nút **"Gọi cho khách hàng"**, cấp quyền mic.
   - Tab Agent đã có `sessionId` và `activePeerId` (sau `peer.on('open')`).
   - Agent gọi `initiateAgentVoiceCall({ ticketId?, conversationId?, sessionId, agentPeerId })`.
   - **Backend kiểm tra & Transaction (ALL READS BEFORE WRITES):**
     - `requireRole(request, ['admin', 'manager', 'agent'])` + `enforceRateLimit(uid, 'voice_call_outbound', 5)`.
     - **Kiểm tra scope CRM nghiêm ngặt:** `assertTicketAccess(profile, ticketId)` hoặc `assertConversationAccess(profile, conversationId)`. Agent tuyệt đối không được gọi cho khách hàng thuộc ticket/chat của Agent khác.
     - Tra cứu `customerUid` hợp lệ của khách hàng (`users` có `role == 'customer' && customerId == targetCustomerId && isActive == true`) — đảm bảo khách hàng có tài khoản Portal đang hoạt động.
     - Kiểm tra khách hàng chưa có cuộc gọi active.
     - Transaction đọc `agentStatusRef`: xác minh `activeSessionId === sessionId`, `activePeerId === agentPeerId`, `leaseExpireAt > now`, `currentCallId === null`. *(Lưu ý: Agent có thể gọi outbound kể cả khi `isAcceptingCalls === false`, miễn là giữ session lease hợp lệ và `currentCallId === null`!)*
     - Ghi nguyên tử:
       - `calls/{callId}`: `direction: 'agent_to_customer'`, `status: 'ringing'`, `routingState: 'assigned'`, `assignedAgentId: profile.uid`, `eligibleAgentUids: []`, `expireAt: now + 45s`, `handshakeExpireAt: null`.
       - `calls/{callId}/private/handshake`: `direction: 'agent_to_customer'`, `agentPeerId`, `customerPeerId: null`, `expectedCallerUid: profile.uid`, `expectedCalleeUid: customerUid`, `expectedCallerPeerId: agentPeerId`, `expectedCalleePeerId: null`, `isHandshakeClaimed: false`, `isRevoked: false`, `expireAt: now + 45s`.
       - `agent_call_status/{profile.uid}`: `currentCallId: callId`, gia hạn `lastHeartbeatAt` & `leaseExpireAt`.
2. **Khách hàng nhận chuông & Chấp nhận (chỉ Customer — `acceptIncomingAgentVoiceCall`):**
   - Portal Customer lắng nghe `query(collection(db, 'calls'), where('customerId', '==', profile.customerId), where('status', '==', 'ringing'))`.
   - Nếu khách bấm **"Từ chối"** $\rightarrow$ gọi `rejectVoiceCall({ callId })` $\rightarrow$ backend chuyển `status = 'rejected'`, `endReason = 'rejected'`, thu hồi handshake và giải phóng `agent_call_status.currentCallId = null` (chỉ khi `=== callId`).
   - Nếu khách bấm **"Nghe máy"**:
     - Xin quyền mic (explicit click), khởi tạo `new Peer(ephemeralCustomerPeerId)` và chờ `peer.on('open', customerPeerId)`.
     - Gọi `acceptIncomingAgentVoiceCall({ callId, customerPeerId })` (**chỉ dành cho role `'customer'`** — Agent gọi sẽ nhận `ROLE_NOT_AUTHORIZED`).
     - Transaction đọc `callRef`, `handshakeRef` (ALL READS BEFORE WRITES): kiểm tra `call.direction === 'agent_to_customer'`, `call.customerId === profile.customerId`, `call.status === 'ringing'`, `call.expireAt > now`, `!handshake.isRevoked`.
     - Ghi nguyên tử:
       - `calls/{callId}`: `status: 'accepted'`, `acceptedAt: serverTimestamp()`, `handshakeExpireAt: now + 20s`.
       - `calls/{callId}/private/handshake`: `customerPeerId`, `expectedCalleeUid: profile.uid`, `expectedCalleePeerId: customerPeerId`, `expireAt: now + 20s`.
     - Trả HTTPS response cho Customer: `{ callId, status: 'accepted' }`.
3. **Agent lấy Customer Peer ID & Bắt tay Zero-Trust (`getAgentPeerCredentials` + `authorizeIncomingPeerConnection`):**
   - Agent nhận snapshot `calls/{callId}` chuyển `status = 'accepted'`.
   - Agent gọi `getAgentPeerCredentials({ callId, sessionId })` (**chỉ dành cho Staff được gán vào cuộc gọi**):
     - Backend xác minh `profile.uid === call.assignedAgentId`, `call.direction === 'agent_to_customer'`, `call.status === 'accepted'`, `agentStatus.activeSessionId === sessionId`, `agentStatus.currentCallId === callId`, `leaseExpireAt > now`, handshake chưa hết hạn/revoked.
     - Trả HTTPS response: `{ callId, remotePeerId: handshake.customerPeerId }`.
   - Agent gọi `peer.call(remotePeerId, agentLocalStream, { metadata: { callId } })` (**không có bí mật trong metadata**).
   - Customer nhận `peer.on('call', incomingConn)` $\rightarrow$ gọi `authorizeIncomingPeerConnection({ callId, callerPeerId: incomingConn.peer, calleePeerId: customerPeerId, peerConnectionId: incomingConn.connectionId })`.
   - Backend transaction xác minh `profile.uid === handshake.expectedCalleeUid`, `callerPeerId === handshake.expectedCallerPeerId` (`agentPeerId`), `calleePeerId === handshake.expectedCalleePeerId` (`customerPeerId`), `!isHandshakeClaimed`, khóa `isHandshakeClaimed = true`, chuyển `status = 'connecting'`, trả `{ authorized: true }`.
   - Customer gọi `incomingConn.answer(customerLocalStream)`.
   - Cả 2 đầu kiểm chứng 2 mẫu Delta `getStats()` $\rightarrow$ gọi `confirmVoiceCallConnected` $\rightarrow$ `status = 'connected'`.

---

## 5. FIRESTORE SECURITY RULES & MA TRẬN KIỂM CHỨNG QUYỀN `get` / `list`

### 5.1. Rules đề xuất cho `firestore.rules` (tách biệt `get` và `list`, loại bỏ hoàn toàn `isAgent()` list toàn bộ)

```javascript
    // Helper bổ sung (dùng cùng userProfilePath(request.auth.uid) đã cache 1 lần trong firestore.rules)
    function userCustomerId() {
      return get(userProfilePath(request.auth.uid)).data.customerId;
    }

    function isAssignedAgentOfCall(call) {
      return isAgent() && call.assignedAgentId == request.auth.uid;
    }

    function isEligibleRingingAgentOfCall(call) {
      return isAgent()
        && call.status == 'ringing'
        && request.auth.uid in call.eligibleAgentUids;
    }

    function isOwnerCustomerOfCall(call) {
      return isCustomer() && call.customerId == userCustomerId();
    }

    // ========================================================
    // 1. COLLECTION: calls (Public Metadata — KHÔNG có Peer ID)
    // ========================================================
    match /calls/{callId} {
      // Tách riêng GET: chỉ Admin/Manager, Agent được gán hoặc đang nằm trong
      // eligibleAgentUids của cuộc gọi 'ringing', hoặc Customer chủ sở hữu.
      allow get: if isAdmin()
        || isManager()
        || isAssignedAgentOfCall(resource.data)
        || isEligibleRingingAgentOfCall(resource.data)
        || isOwnerCustomerOfCall(resource.data);

      // Tách riêng LIST: TUYỆT ĐỐI KHÔNG có điều kiện `isAgent()` trần!
      // Mọi query list của Agent BẮT BUỘC có filter khớp 1 trong 2 nhánh:
      //   (a) where('assignedAgentId', '==', uid)
      //   (b) where('status', '==', 'ringing') + where('eligibleAgentUids', 'array-contains', uid)
      // Mọi query list của Customer BẮT BUỘC có filter:
      //   where('customerId', '==', userCustomerId())
      allow list: if isAdmin()
        || isManager()
        || isAssignedAgentOfCall(resource.data)
        || isEligibleRingingAgentOfCall(resource.data)
        || isOwnerCustomerOfCall(resource.data);

      // Mọi thao tác tạo/sửa/xóa phải đi qua Cloud Functions v2
      allow create, update, delete: if false;

      // ========================================================
      // 2. SUBCOLLECTION: calls/{callId}/private/{secretDoc}
      // ========================================================
      match /private/{secretDoc} {
        // KHÓA TUYỆT ĐỐI: Chứa customerPeerId, agentPeerId, claim lock.
        // KHÔNG BẤT KỲ ROLE NÀO (kể cả Admin) được đọc/ghi qua Client SDK.
        allow read, write: if false;
      }
    }

    // ========================================================
    // 3. COLLECTION: agent_call_status
    // ========================================================
    match /agent_call_status/{agentUid} {
      // GET: Admin/Manager đọc mọi nhân viên; Agent chỉ đọc chính document của mình
      // để theo dõi activeSessionId (tab takeover) và currentCallId.
      // Customer bị từ chối tuyệt đối.
      allow get: if isAdmin()
        || isManager()
        || (isAgent() && request.auth.uid == agentUid);

      // LIST: Chỉ Admin/Manager được xem bảng trạng thái trực toàn đội.
      // Agent và Customer KHÔNG được list.
      allow list: if isAdmin() || isManager();

      allow create, update, delete: if false;
    }
```

### 5.2. Ma trận kiểm chứng tĩnh các truy vấn (Chứng minh sửa Lỗi #1)

| Người gọi | Truy vấn Client SDK | Kết quả Rules | Lý do kỹ thuật (Static Query Rules Proof) |
| :--- | :--- | :---: | :--- |
| **Agent A** | `getDocs(collection(db, 'calls'))` *(không filter)* | **DENY** | Rules không còn nhánh `isAgent()` trần; bộ phân tích tĩnh không chứng minh được `assignedAgentId == uid` hay `uid in eligibleAgentUids`. |
| **Agent A** | `getDocs(query(calls, where('status','==','ringing')))` *(thiếu `eligibleAgentUids`)* | **DENY** | Không chứng minh được `request.auth.uid in resource.data.eligibleAgentUids`. |
| **Agent A** | `getDocs(query(calls, where('status','==','ringing'), where('eligibleAgentUids','array-contains','agent-B')))` | **DENY** | `'agent-B' != request.auth.uid`. |
| **Agent A** | `getDoc(doc(db, 'calls', callRoutedOnlyToAgentB))` | **DENY** | `assignedAgentId != 'agent-A'` và `'agent-A' in ['agent-B']` là `false`. |
| **Agent A** | `getDocs(query(calls, where('status','==','ringing'), where('eligibleAgentUids','array-contains','agent-A')))` | **ALLOW** | Khớp tĩnh 100% nhánh `isEligibleRingingAgentOfCall(resource.data)`. Chỉ trả về cuộc gọi đang ringing định tuyến cho Agent A. |
| **Agent A** | `getDocs(query(calls, where('assignedAgentId','==','agent-A')))` | **ALLOW** | Khớp tĩnh 100% nhánh `isAssignedAgentOfCall(resource.data)`. |
| **Customer A** | `getDocs(query(calls, where('customerId','==','cust-A')))` | **ALLOW** | Khớp tĩnh 100% nhánh `isOwnerCustomerOfCall(resource.data)`. |
| **Customer A** | `getDoc(doc(db, 'calls', callOfCustB))` hoặc `getDocs(collection(db,'calls'))` | **DENY** | `cust-B != userCustomerId()` / thiếu filter. |
| **Mọi Role (kể cả Admin)** | `getDoc(doc(db, 'calls', id, 'private', 'handshake'))` | **DENY** | `allow read, write: if false;` tuyệt đối. |
| **Agent A / Customer A** | `getDocs(collection(db, 'agent_call_status'))` | **DENY** | `allow list` chỉ mở cho `isAdmin() \|\| isManager()`. |
| **User `isActive=false`** | Mọi `get` / `list` | **DENY** | Mọi hàm role (`isAdmin`, `isManager`, `isAgent`, `isCustomer`) đều gọi `activeProfile()` kiểm tra `isActive == true`. |

---

## 6. HỢP ĐỒNG CALLABLES & LOGIC TRANSACTION CHI TIẾT (ALL READS BEFORE WRITES)

Tất cả Zod schemas đều dùng `.strict()` (theo đúng quy ước `functions/src/shared/ticketValidation.ts`) và chuẩn hóa Peer ID theo đúng đặc tả của `peerjs@1.5.5/dist/types.d.ts`:

```typescript
// Đã xác minh với peerjs@1.5.5/dist/types.d.ts:
// "The ID must start and end with an alphanumeric character... dashes (-) and underscores (_) are allowed."
export const peerIdSchema = z
  .string()
  .trim()
  .min(12)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{10,126}[A-Za-z0-9]$/, 'INVALID_PEER_ID')

export const sessionIdSchema = z
  .string()
  .trim()
  .min(16)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, 'INVALID_SESSION_ID')
```

### 6.1. `requestCustomerVoiceCall` (Customer-only — Tạo call & lưu `customerPeerId` vào Private Handshake)
- **Allowed Roles:** `['customer']` (qua `requireRole(request, ['customer'])`).
- **Input Schema:** `{ ticketId?: objectId, conversationId?: objectId, customerPeerId: peerIdSchema }` (strict; `.refine` yêu cầu có ít nhất `ticketId` hoặc `conversationId`).
- **Kiểm tra trước Transaction:**
  1. `enforceRateLimit(profile.uid, 'voice_call_request', 3)` $\rightarrow$ catch thành `HttpsError('resource-exhausted', 'RATE_LIMIT_EXCEEDED')`.
  2. `customerId = requireCustomerId(profile)`.
  3. **D1 Scope Check:**
     - Nếu có `ticketId`: gọi `ticket = await assertTicketAccess(profile, ticketId)` (bảo đảm `ticket.customerId === customerId`, từ chối nếu ticket đã `closed`?). *(Ghi chú: không chặn gọi ở ticket `resolved`/`waiting_customer`, chỉ chặn nếu `ticket.status === 'closed'` hoặc `conversation.status === 'closed'`!)*
     - Nếu có `conversationId`: gọi `conversation = await assertConversationAccess(profile, conversationId)` (từ chối nếu `conversation.status === 'closed'`).
     - Nếu truyền cả hai: đối soát `ticket.conversationId === conversationId || conversation.ticketId === ticketId`, nếu không khớp ném `INVALID_CALL_CONTEXT`.
     - Xác định `priorityAgentId = (ticket?.assignedAgentId ?? conversation?.assignedAgentId ?? null) as string | null`.
  4. **Chống tạo nhiều cuộc gọi đồng thời:** Kiểm tra query `calls` với `customerId == customerId` và `status in ['requested', 'ringing', 'accepted', 'connecting', 'connected']`. Nếu tồn tại bản ghi chưa hết hạn (`expireAt > now` với `requested`/`ringing`, hoặc đang `accepted`/`connecting`/`connected`) $\rightarrow$ ném `HttpsError('failed-precondition', 'ACTIVE_CALL_EXISTS')`.
  5. **Tính toán định tuyến D2 (có kiểm tra chéo `users/{uid}.isActive === true`):**
     - Lấy danh sách ứng viên từ `agent_call_status` thỏa: `isAcceptingCalls == true`, `currentCallId == null`, `leaseExpireAt > now`, `activeSessionId != null`, `activePeerId != null`.
     - Đối soát chéo mỗi ứng viên với `users/{uid}` để loại bỏ tài khoản đã bị vô hiệu hóa (`isActive !== true`) hoặc không còn là staff.
     - Nếu `priorityAgentId` nằm trong tập ứng viên hợp lệ $\rightarrow$ `status = 'ringing'`, `routingState = 'direct'`, `eligibleAgentUids = [priorityAgentId]`, `routingExpireAt = now + 15_000`.
     - Ngược lại, nếu tập ứng viên hợp lệ có $\ge 1$ người $\rightarrow$ `status = 'ringing'`, `routingState = 'broadcast'`, `eligibleAgentUids = allValidCandidates`, `routingExpireAt = null`.
     - Ngược lại (0 người online) $\rightarrow$ `status = 'requested'`, `routingState = 'queued'`, `eligibleAgentUids = []`, `routingExpireAt = null`.
- **Ghi nguyên tử (`WriteBatch` hoặc `runTransaction` tạo mới 2 doc cùng lúc):**
  - `calls/{callId}`: **KHÔNG CÓ `customerPeerId`**.
  - `calls/{callId}/private/handshake`: lưu `customerPeerId`, `agentPeerId: null`, `expectedCallerUid: profile.uid`, `expectedCallerPeerId: customerPeerId`, `expectedCalleeUid: null`, `expectedCalleePeerId: null`, `isHandshakeClaimed: false`, `isRevoked: false`, `expireAt: now + 45_000`.
- **Output:** `{ callId, status, routingState, expireAtMs }`.

---

### 6.2. `acceptCustomerVoiceCall` (Staff-only — Chứng minh sửa Lỗi #2 và Lỗi #4)

```typescript
export const acceptCustomerVoiceCall = onCall(async (request) => {
  const profile = await requireRole(request, ['admin', 'manager', 'agent'])
  const parsed = acceptCustomerVoiceCallSchema.safeParse(request.data)
  if (!parsed.success) {
    throw new HttpsError('invalid-argument', 'INVALID_CALL_ACCEPT_INPUT')
  }
  const { callId, sessionId, agentPeerId } = parsed.data
  const db = getFirestore()
  const callRef = db.collection('calls').doc(callId)
  const handshakeRef = callRef.collection('private').doc('handshake')
  const agentStatusRef = db.collection('agent_call_status').doc(profile.uid)

  return db.runTransaction(async (transaction) => {
    const nowMs = Date.now()

    // =========================================================================
    // PHASE 1: ALL READS BEFORE ANY WRITE (Strict Firestore Transaction Order)
    // =========================================================================
    const [callSnap, handshakeSnap, agentStatusSnap] = await Promise.all([
      transaction.get(callRef),
      transaction.get(handshakeRef),
      transaction.get(agentStatusRef),
    ])

    if (!callSnap.exists || !handshakeSnap.exists) {
      throw new HttpsError('not-found', 'CALL_NOT_FOUND')
    }

    const callData = callSnap.data() as VoiceCallRecord
    const handshakeData = handshakeSnap.data() as CallHandshakeRecord
    const agentStatus = agentStatusSnap.exists
      ? (agentStatusSnap.data() as AgentCallStatusRecord)
      : null

    // 1. Xác minh chiều gọi & trạng thái cuộc gọi
    if (callData.direction !== 'customer_to_agent') {
      throw new HttpsError('failed-precondition', 'INVALID_CALL_DIRECTION')
    }
    if (callData.status !== 'ringing' && callData.status !== 'requested') {
      throw new HttpsError('failed-precondition', 'CALL_ALREADY_ACCEPTED_OR_CLOSED')
    }
    // Lazy timeout enforcement (tức thời 0ms, không phụ thuộc Reaper/TTL)
    if (callData.expireAt.toMillis() <= nowMs) {
      throw new HttpsError('failed-precondition', 'CALL_EXPIRED')
    }

    // 2. Xác minh quyền nhận cuộc gọi của Agent theo định tuyến D2
    if (profile.role === 'agent') {
      if (callData.status !== 'ringing' || !callData.eligibleAgentUids.includes(profile.uid)) {
        throw new HttpsError('permission-denied', 'CALL_NOT_ROUTED_TO_AGENT')
      }
    }

    // 3. CHỨNG MINH SỬA LỖI #4: Kiểm tra đầy đủ Session Lease & Presence TRONG TRANSACTION
    if (!agentStatus) {
      throw new HttpsError('failed-precondition', 'AGENT_SESSION_NOT_INITIALIZED')
    }
    if (agentStatus.isAcceptingCalls !== true) {
      throw new HttpsError('failed-precondition', 'AGENT_NOT_ACCEPTING_CALLS')
    }
    if (agentStatus.activeSessionId !== sessionId) {
      throw new HttpsError('failed-precondition', 'AGENT_SESSION_LEASE_MISMATCH')
    }
    if (!agentStatus.activePeerId || agentStatus.activePeerId !== agentPeerId) {
      throw new HttpsError('failed-precondition', 'AGENT_PEER_ID_MISMATCH')
    }
    if (!agentStatus.leaseExpireAt || agentStatus.leaseExpireAt.toMillis() <= nowMs) {
      throw new HttpsError('failed-precondition', 'AGENT_SESSION_LEASE_EXPIRED')
    }
    // Chống 1 Agent nhận đồng thời 2 cuộc gọi
    if (agentStatus.currentCallId !== null) {
      throw new HttpsError('failed-precondition', 'AGENT_ALREADY_IN_ANOTHER_CALL')
    }

    // 4. CHỨNG MINH SỬA LỖI #2: Đọc customerPeerId DUY NHẤT từ private/handshake
    if (handshakeData.isRevoked || handshakeData.isHandshakeClaimed) {
      throw new HttpsError('failed-precondition', 'HANDSHAKE_NOT_AVAILABLE')
    }
    const customerPeerId = handshakeData.customerPeerId
    if (typeof customerPeerId !== 'string' || customerPeerId.length === 0) {
      throw new HttpsError('failed-precondition', 'CUSTOMER_PEER_ID_MISSING')
    }

    const handshakeExpireAt = Timestamp.fromMillis(nowMs + 20_000)
    const nextLeaseExpireAt = Timestamp.fromMillis(nowMs + 75_000)

    // =========================================================================
    // PHASE 2: ATOMIC WRITES (Public Call + Private Handshake + Agent Busy Lock)
    // =========================================================================
    transaction.update(callRef, {
      status: 'accepted',
      routingState: 'assigned',
      assignedAgentId: profile.uid,
      assignedAgentName: profile.displayName,
      eligibleAgentUids: [], // Xóa danh sách hàng đợi để các Agent khác mất quyền đọc
      acceptedAt: FieldValue.serverTimestamp(),
      handshakeExpireAt,
      lastActivityAt: FieldValue.serverTimestamp(),
      agentLastHeartbeatAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })

    transaction.update(handshakeRef, {
      agentPeerId: agentStatus.activePeerId,
      expectedCalleeUid: profile.uid,
      expectedCalleePeerId: agentStatus.activePeerId,
      calleeSessionId: sessionId,
      expireAt: handshakeExpireAt,
      updatedAt: FieldValue.serverTimestamp(),
    })

    // Chỉ gán currentCallId; TUYỆT ĐỐI giữ nguyên isAcceptingCalls = true
    transaction.update(agentStatusRef, {
      currentCallId: callId,
      lastHeartbeatAt: FieldValue.serverTimestamp(),
      leaseExpireAt: nextLeaseExpireAt,
      updatedAt: FieldValue.serverTimestamp(),
    })

    return {
      callId,
      status: 'accepted' as const,
      customerPeerId, // Trả trực tiếp qua HTTPS cho đúng Agent nhận cuộc gọi
      handshakeExpireAtMs: handshakeExpireAt.toMillis(),
    }
  })
})
```

### 6.3. `getCustomerHandshakeCredentials` (Customer-only — Lấy `agentPeerId` sau khi được chấp nhận)
- **Allowed Roles:** `['customer']`.
- **Input:** `{ callId: objectIdSchema }`.
- **Logic:** Đọc `callRef` và `handshakeRef` $\rightarrow$ xác minh `call.direction === 'customer_to_agent'`, `call.customerId === requireCustomerId(profile)`, `call.customerUid === profile.uid`, `call.status === 'accepted'`, `!handshake.isRevoked`, `!handshake.isHandshakeClaimed`, `handshake.expireAt.toMillis() > Date.now()`, `typeof handshake.agentPeerId === 'string'`.
- **Output:** `{ callId, remotePeerId: handshake.agentPeerId }` (KHÔNG trả secret token).

### 6.4. `initiateAgentVoiceCall`, `acceptIncomingAgentVoiceCall`, `getAgentPeerCredentials` (Luồng Outbound)
- **`initiateAgentVoiceCall` (`['admin', 'manager', 'agent']`):**
  - Input: `{ ticketId?: objectId, conversationId?: objectId, sessionId: sessionIdSchema, agentPeerId: peerIdSchema }`.
  - Xác minh `assertTicketAccess` / `assertConversationAccess`, kiểm tra khách hàng có tài khoản Portal active và không có cuộc gọi active.
  - Transaction đọc `agentStatusRef`: xác minh `activeSessionId === sessionId`, `activePeerId === agentPeerId`, `leaseExpireAt > now`, `currentCallId === null`.
  - Ghi đồng thời `calls/{callId}` (`direction: 'agent_to_customer'`, `status: 'ringing'`, `assignedAgentId: profile.uid`, `eligibleAgentUids: []`, `expireAt: +45s`), `private/handshake` (`agentPeerId`, `expectedCallerUid: profile.uid`, `expectedCallerPeerId: agentPeerId`, `expectedCalleeUid: customerUid`), và `agent_call_status/{uid}` (`currentCallId: callId`).
- **`acceptIncomingAgentVoiceCall` (`['customer']`):**
  - Input: `{ callId: objectIdSchema, customerPeerId: peerIdSchema }`.
  - Transaction đọc `callRef` + `handshakeRef`: xác minh `direction === 'agent_to_customer'`, `customerId === profile.customerId`, `status === 'ringing'`, `expireAt > now`, `!isRevoked`.
  - Ghi `callRef` (`status: 'accepted'`, `acceptedAt`, `handshakeExpireAt: +20s`) và `handshakeRef` (`customerPeerId`, `expectedCalleeUid: profile.uid`, `expectedCalleePeerId: customerPeerId`, `expireAt: +20s`).
- **`getAgentPeerCredentials` (`['admin', 'manager', 'agent']`):**
  - Input: `{ callId: objectIdSchema, sessionId: sessionIdSchema }`.
  - Đọc `callRef`, `handshakeRef`, `agentStatusRef`: xác minh `call.direction === 'agent_to_customer'`, `call.assignedAgentId === profile.uid`, `call.status === 'accepted'`, `agentStatus.activeSessionId === sessionId`, `agentStatus.currentCallId === callId`, `leaseExpireAt > now`, `!handshake.isRevoked`, `!handshake.isHandshakeClaimed`, `handshake.expireAt > now`.
  - Output: `{ callId, remotePeerId: handshake.customerPeerId }`.

### 6.5. `authorizeIncomingPeerConnection` (Zero-Trust Handshake Claim — Chứng minh sửa Lỗi #5)

```typescript
export const authorizeIncomingPeerConnection = onCall(async (request) => {
  const profile = await requireActiveProfile(request)
  try {
    await enforceRateLimit(profile.uid, 'voice_call_authorize_peer', 15)
  } catch {
    throw new HttpsError('resource-exhausted', 'RATE_LIMIT_EXCEEDED')
  }

  const parsed = authorizeIncomingPeerConnectionSchema.safeParse(request.data)
  if (!parsed.success) {
    throw new HttpsError('invalid-argument', 'INVALID_HANDSHAKE_INPUT')
  }
  const { callId, callerPeerId, calleePeerId, peerConnectionId, calleeSessionId } = parsed.data
  const db = getFirestore()
  const callRef = db.collection('calls').doc(callId)
  const handshakeRef = callRef.collection('private').doc('handshake')
  const isStaffCaller = isStaff(profile)
  const agentStatusRef = isStaffCaller ? db.collection('agent_call_status').doc(profile.uid) : null

  return db.runTransaction(async (transaction) => {
    const nowMs = Date.now()

    // =========================================================================
    // PHASE 1: ALL READS BEFORE ANY WRITE
    // =========================================================================
    const [callSnap, handshakeSnap, agentStatusSnap] = await Promise.all([
      transaction.get(callRef),
      transaction.get(handshakeRef),
      agentStatusRef ? transaction.get(agentStatusRef) : Promise.resolve(null),
    ])

    if (!callSnap.exists || !handshakeSnap.exists) {
      throw new HttpsError('not-found', 'CALL_OR_HANDSHAKE_NOT_FOUND')
    }

    const callData = callSnap.data() as VoiceCallRecord
    const handshake = handshakeSnap.data() as CallHandshakeRecord

    // 1. Phải đang đúng trạng thái 'accepted' (chưa từng claim)
    if (callData.status !== 'accepted') {
      throw new HttpsError('failed-precondition', 'CALL_NOT_AWAITING_HANDSHAKE')
    }
    if (handshake.isRevoked || handshake.expireAt.toMillis() <= nowMs) {
      throw new HttpsError('failed-precondition', 'HANDSHAKE_EXPIRED_OR_REVOKED')
    }
    // 2. CHỐNG REPLAY & CHỐNG 2 KẾT NỐI ĐỒNG THỜI (Atomic Single-Use Claim)
    if (handshake.isHandshakeClaimed === true) {
      throw new HttpsError('failed-precondition', 'HANDSHAKE_ALREADY_CLAIMED')
    }

    // 3. Xác minh đúng Callee theo chiều cuộc gọi (chống Caller tự claim)
    if (profile.uid !== handshake.expectedCalleeUid) {
      throw new HttpsError('permission-denied', 'NOT_EXPECTED_CALLEE')
    }
    // 4. Xác minh chính xác cặp Peer ID (không tiêu thụ slot nếu attacker gọi sai Peer ID!)
    if (callerPeerId !== handshake.expectedCallerPeerId) {
      throw new HttpsError('permission-denied', 'CALLER_PEER_ID_MISMATCH')
    }
    if (calleePeerId !== handshake.expectedCalleePeerId) {
      throw new HttpsError('permission-denied', 'CALLEE_PEER_ID_MISMATCH')
    }

    // 5. Ràng buộc riêng theo role
    if (profile.role === 'customer') {
      if (callData.direction !== 'agent_to_customer' || profile.customerId !== callData.customerId) {
        throw new HttpsError('permission-denied', 'CUSTOMER_IDENTITY_MISMATCH')
      }
    } else {
      if (callData.direction !== 'customer_to_agent' || profile.uid !== callData.assignedAgentId) {
        throw new HttpsError('permission-denied', 'AGENT_NOT_ASSIGNED_TO_CALL')
      }
      const agentStatus = agentStatusSnap?.exists
        ? (agentStatusSnap.data() as AgentCallStatusRecord)
        : null
      if (
        !agentStatus ||
        !calleeSessionId ||
        agentStatus.activeSessionId !== calleeSessionId ||
        agentStatus.activePeerId !== calleePeerId ||
        agentStatus.currentCallId !== callId ||
        !agentStatus.leaseExpireAt ||
        agentStatus.leaseExpireAt.toMillis() <= nowMs
      ) {
        throw new HttpsError('failed-precondition', 'AGENT_SESSION_LEASE_INVALID')
      }
    }

    const connectingExpireAt = Timestamp.fromMillis(nowMs + 20_000)

    // =========================================================================
    // PHASE 2: ATOMIC WRITES — Đánh dấu claimed NGAY TRƯỚC KHI client answer()
    // =========================================================================
    transaction.update(handshakeRef, {
      isHandshakeClaimed: true,
      claimedAt: FieldValue.serverTimestamp(),
      claimedByUid: profile.uid,
      claimedConnectionId: peerConnectionId,
      expireAt: connectingExpireAt,
      updatedAt: FieldValue.serverTimestamp(),
    })

    transaction.update(callRef, {
      status: 'connecting',
      connectingStartedAt: FieldValue.serverTimestamp(),
      handshakeExpireAt: connectingExpireAt,
      lastActivityAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })

    return { authorized: true as const, callId }
  })
})
```

> **Chứng minh tính chống tấn công của `authorizeIncomingPeerConnection`:**
> 1. **Kẻ tấn công biết `callId` và `agentPeerId`, gọi `peer.call(agentPeerId, fakeStream, { metadata: { callId } })`:** Vì Customer thật đã đăng ký `customerPeerId` trên PeerJS Server trước đó, PeerJS từ chối attacker dùng trùng ID $\rightarrow$ `attackerPeerId !== expectedCallerPeerId`. Backend trả `CALLER_PEER_ID_MISMATCH` **mà không ghi `isHandshakeClaimed = true`**. Callee gọi `incomingConn.close()`, không gọi `.answer()`, và cuộc gọi thật của Customer vẫn tiếp tục bình thường!
> 2. **Hai kết nối PeerJS song song cùng `callId` & cùng `callerPeerId`:** Chỉ 1 transaction đọc thấy `isHandshakeClaimed === false` và commit thành công; kết nối thứ 2 chắc chắn gặp `HANDSHAKE_ALREADY_CLAIMED` và bị Callee đóng ngay.
> 3. **Dùng lại phiên cũ sau khi hết hạn/kết thúc:** Bị chặn bởi `CALL_NOT_AWAITING_HANDSHAKE` + `HANDSHAKE_EXPIRED_OR_REVOKED` + `HANDSHAKE_ALREADY_CLAIMED`.
> 4. **Chống DoS local trên Callee:** Trước khi gọi callable, Callee kiểm tra nhanh trạng thái local (`incomingConn.metadata?.callId === activeLocalCallId && activeLocalStatus === 'accepted'`); nếu không khớp thì `incomingConn.close()` ngay tại trình duyệt mà không tốn lượt gọi Cloud Function.

### 6.6. Các Callables còn lại (Tóm tắt hợp đồng & Transaction)
| Callable | Allowed Roles | Transaction & Điều kiện cốt lõi (ALL READS BEFORE WRITES) |
| :--- | :--- | :--- |
| **`confirmVoiceCallConnected`** | Participant (`customer` hoặc `assignedAgent`) | Input: `{ callId, sessionId?, mediaMetrics: { sampleIntervalMs >= 1000, deltaBytesReceived > 0, deltaPacketsReceived > 0, connectionState: 'connected', iceConnectionState: 'connected' \| 'completed' } }`. Đọc `callRef`, `handshakeRef`, `[agentStatusRef]`; xác minh `status in ['connecting', 'connected']`, `isHandshakeClaimed === true`, `!isRevoked`, và (nếu staff) `sessionId === activeSessionId`. Ghi `customerMediaConfirmed = true` hoặc `agentMediaConfirmed = true`. **Chỉ khi cả hai đầu đều `true`**, chuyển `status = 'connected'`, `connectedAt = serverTimestamp()`, `maxDurationAt = now + 2h`, `handshakeExpireAt = null`. |
| **`pingVoiceCallHeartbeat`** | Participant | Input: `{ callId, sessionId? }`. Cập nhật `lastActivityAt` và `customerLastHeartbeatAt` / `agentLastHeartbeatAt` (nếu `status === 'connected'`). Nếu staff, gia hạn luôn `agent_call_status.lastHeartbeatAt` & `leaseExpireAt`. Nếu tài khoản bị disable giữa cuộc gọi, `requireActiveProfile` lập tức từ chối `ACCOUNT_DISABLED`. |
| **`rejectVoiceCall`** | Staff (inbound) / Customer (outbound) | **Inbound (`ringing`):** Đọc `callRef`, `handshakeRef`, `agentStatusRef` (xác minh `sessionId`). Thêm `uid` vào `rejectedByAgentUids`. Nếu đang `direct` hoặc còn ứng viên hợp lệ khác (đã đối soát `users/{uid}.isActive == true`, trừ `rejectedByAgentUids`) $\rightarrow$ fallback `routingState = 'broadcast'`, cập nhật `eligibleAgentUids` mới, giữ `status = 'ringing'`. Nếu danh sách còn lại rỗng $\rightarrow$ chuyển `status = 'rejected'`, `endReason = 'rejected'`, `eligibleAgentUids = []`, `handshake.isRevoked = true`. **Outbound (`ringing`):** Customer chủ sở hữu từ chối $\rightarrow$ đọc `callRef`, `handshakeRef`, `agentStatusRef(assignedAgentId)` $\rightarrow$ chuyển `rejected`, `isRevoked = true`, và **chỉ set `currentCallId = null` khi `agentStatus.currentCallId === callId`**. |
| **`endVoiceCall`** | Participant hoặc Admin/Manager | Input: `{ callId, reason?: 'hangup' \| 'connection_failed' \| 'network_interrupted', sessionId? }`. Đọc `callRef`, `handshakeRef`, và `agentStatusRef(call.assignedAgentId)` **trước khi ghi**. Idempotent nếu call đã ở trạng thái cuối. Chuyển `ended` (hoặc `failed` nếu `connection_failed` ở `accepted`/`connecting`), tính `durationSeconds` từ `connectedAt` (hoặc `0`), xóa `eligibleAgentUids = []`, cập nhật `handshakeRef` (`isRevoked: true, customerPeerId: null, agentPeerId: null`), và **chỉ set `agentStatus.currentCallId = null` khi `agentStatus.currentCallId === callId`** (giữ nguyên `isAcceptingCalls`). |

---

## 7. AGENT PRESENCE & SESSION LEASE (MỘT PEERJS INSTANCE / CA TRỰC)

### 7.1. Đồng bộ toàn bộ hằng số thời gian

| Tham số | Giá trị chuẩn hóa | Lý do kỹ thuật |
| :--- | :---: | :--- |
| `AGENT_HEARTBEAT_INTERVAL_MS` | **20.000 ms (20s)** | Đủ nhanh để giữ lease tươi mới trong tab active mà không gây tải Firestore. |
| `AGENT_SESSION_LEASE_TTL_MS` | **75.000 ms (75s)** | **Đồng bộ 100% với ngưỡng stale!** Chrome/Edge throttle `setInterval` trên tab chạy nền xuống 60s; đặt 75s = 60s (1 chu kỳ nền) + 15s biên mạng giúp tab nền không bị rớt ca trực oan, đồng thời kết hợp `visibilitychange` ping bù ngay khi quay lại tab. |
| `AGENT_STALE_THRESHOLD_MS` | **75.000 ms (75s)** | Dùng duy nhất một điều kiện nhất quán ở mọi nơi: `leaseExpireAt.toMillis() > nowMs`. |
| `CALL_DIRECT_ROUTING_MS` | **15.000 ms (15s)** | Thời gian ưu tiên cho `priorityAgentId` theo quyết định **D2**. |
| `CALL_RINGING_TIMEOUT_MS` | **45.000 ms (45s)** | Hạn tối đa cho `requested` + `ringing` (`expireAt`). |
| `CALL_HANDSHAKE_TIMEOUT_MS` | **20.000 ms (20s)** | Hạn tối đa cho `accepted` $\rightarrow$ `connecting` $\rightarrow$ `connected` (`handshakeExpireAt`). |
| `CALL_CONNECTED_STALE_MS` | **60.000 ms (60s)** | Hạn mất heartbeat của cả hai bên khi đang `connected` (`lastActivityAt`). |
| `CALL_MAX_DURATION_MS` | **7.200.000 ms (2 giờ)** | Trần an toàn tuyệt đối chống cuộc gọi treo vô hạn. |

### 7.2. Quy trình Session Lease & Chống xung đột Multi-Tab

1. **Một PeerJS instance / ca trực:** Khi tab Agent bật chế độ trực (hoặc khởi tạo gọi outbound), tab sinh `sessionId = crypto.randomUUID()` (lưu trong `sessionStorage`), tạo duy nhất 1 `new Peer(ephemeralAgentPeerId, peerOptions)` và **chờ sự kiện `peer.on('open', activePeerId)` thành công**.
2. **`acquireAgentTabSessionLease({ sessionId, activePeerId, forceTakeover?: boolean })`:**
   - Transaction đọc `agent_call_status/{profile.uid}`:
     - **Chặn takeover khi đang có cuộc gọi active:** Nếu `currentCallId !== null && activeSessionId !== sessionId` $\rightarrow$ ném `HttpsError('failed-precondition', 'CANNOT_TAKEOVER_DURING_ACTIVE_CALL')` (kể cả khi `forceTakeover === true`! Không cho tiếp quản tùy ý khi chưa có giao thức khôi phục WebRTC media session).
     - Nếu `activeSessionId !== null && activeSessionId !== sessionId && leaseExpireAt > now && !forceTakeover` $\rightarrow$ trả về `{ acquired: false, conflict: true, activeLeaseExpireAtMs }` để UI Tab B hiện hộp thoại hỏi: *"Ca trực đang mở ở cửa sổ khác. Tiếp quản tại cửa sổ này?"*.
     - Nếu không xung đột (hoặc `forceTakeover === true` và `currentCallId === null`): cập nhật `activeSessionId = sessionId`, `activePeerId`, `leaseAcquiredAt = now`, `lastHeartbeatAt = now`, `leaseExpireAt = now + 75s`. Giữ nguyên `isAcceptingCalls` hiện có.
3. **Thu hồi tức thời ở Tab cũ:**
   - Tab A đăng ký `onSnapshot(doc(db, 'agent_call_status', uid))` (hợp lệ theo Rules Mục 5.1).
   - Ngay khi Tab A thấy `data.activeSessionId !== mySessionId`:
     - Dừng timer heartbeat của Tab A.
     - Gọi `peer.destroy()` để ngắt WebSocket PeerJS ngay lập tức.
     - Vô hiệu hóa nút nhận/gọi và hiện banner *"Ca trực của bạn đã chuyển sang cửa sổ khác"*.
   - Kể cả khi Tab A bị đóng băng hoặc bị sửa client cố gọi `acceptCustomerVoiceCall` bằng `sessionId` cũ, transaction Mục 6.2 vẫn **chặn 100%** với mã lỗi `AGENT_SESSION_LEASE_MISMATCH`.
4. **`setAgentCallAvailability({ isAcceptingCalls, sessionId })`:**
   - Xác minh `requireRole(['admin', 'manager', 'agent'])`, kiểm tra `activeSessionId === sessionId`, `activePeerId !== null`, `leaseExpireAt > now`.
   - Cập nhật `isAcceptingCalls` (boolean). Khi `isAcceptingCalls` chuyển từ `false` $\rightarrow$ `true` và `currentCallId === null`, backend có thể kiểm tra xem có cuộc gọi inbound nào đang ở trạng thái `requested` (`routingState == 'queued'`, `expireAt > now`) để đẩy ngay sang `ringing` cho Agent này (hoặc để `executeReaperPass` đẩy).
5. **`pingAgentHeartbeat({ sessionId })`:**
   - Transaction kiểm tra `activeSessionId === sessionId`; chỉ gia hạn `lastHeartbeatAt = now`, `leaseExpireAt = now + 75s` nếu khớp `sessionId`. Nếu không khớp, trả `AGENT_SESSION_LEASE_LOST`.

---

## 8. STATE MACHINE CHUẨN HÓA, FALLBACK D2 & MA TRẬN `endReason`

### 8.1. Sơ đồ State Machine hoàn chỉnh (10 trạng thái chuẩn, đồng bộ Inbound & Outbound)

```
                               ┌──────────────────────────────────────────┐
                               │ (Customer/Agent hủy trước khi kết nối)  │
                               ▼                                          │
 [Khởi tạo Inbound,        [Khởi tạo Inbound có >=1 Agent                 │
  0 Agent online]           online HOẶC Outbound Agent->Customer]         │
        │                                  │                              │
        ▼                                  ▼                              │
   (requested) ──[Agent lên ca]──►     (ringing) ─────────────────────────┤
        │                           │      │      │                       │
  [Hết 45s]                   [Hết 45s] [Hết đối  [Chấp nhận]             │
        │                           │   tượng/TC]     │                   │
        ▼                           ▼      ▼          ▼                   │
    (expired)                   (missed) (rejected) (accepted) ───────────┤
                                                    │      │              │
                                              [Hết 20s/   [authorizeIncoming
                                               lỗi mic]    PeerConnection] │
                                                    │      │              │
                                                    ▼      ▼              │
                                                (failed) (connecting) ────┤
                                                    ▲      │              │
                                                    │  [Cả 2 đầu confirm  │
                                              [Hết 20s/ Delta getStats()] │
                                               ICE fail]   │              │
                                                    └──────┤              │
                                                           ▼              │
                                                      (connected) ────────┘
                                                           │
                                                 [Hangup / Stale 60s / Max 2h]
                                                           ▼
                                                        (ended)
```

### 8.2. Quy tắc chi tiết chuyển trạng thái & đồng bộ Inbound vs Outbound

| Chuyển trạng thái | Áp dụng hướng | Tác nhân | Điều kiện bắt buộc | `endReason` (nếu cuối) |
| :--- | :---: | :--- | :--- | :--- |
| `none` $\rightarrow$ `requested` | Inbound | Customer | 0 Agent đủ điều kiện đang online lúc gọi (`routingState = 'queued'`, `eligibleAgentUids = []`). | — |
| `none` $\rightarrow$ `ringing` | Inbound / Outbound | Customer / Staff | **Inbound:** $\ge 1$ Agent đủ điều kiện online (`direct` 15s cho `priorityAgentId` nếu online, hoặc `broadcast` ngay). **Outbound:** Agent tạo cuộc gọi trực tiếp cho Customer (`routingState = 'assigned'`). | — |
| `requested` $\rightarrow$ `ringing` | Inbound | `setAgentCallAvailability` / `Reaper` | Có $\ge 1$ Agent đủ điều kiện vừa lên ca trực trong cửa sổ `expireAt > now`. | — |
| `ringing (direct)` $\rightarrow$ `ringing (broadcast)` | Inbound | `rejectVoiceCall` / `Reaper` | Agent ưu tiên bấm từ chối **hoặc** `routingExpireAt <= now` (hết 15s) và còn $\ge 1$ Agent hợp lệ khác (không thuộc `rejectedByAgentUids`). | — |
| `requested` $\rightarrow$ `expired` | Inbound | `Reaper` / Lazy check | `expireAt <= now` (hết 45s vẫn không có Agent nào để đổ chuông). | `'timeout'` |
| `ringing` $\rightarrow$ `missed` | Inbound / Outbound | `Reaper` / Lazy check | `expireAt <= now` (hết 45s đổ chuông không ai nhận). | `'timeout'` |
| `ringing` $\rightarrow$ `rejected` | Inbound / Outbound | `rejectVoiceCall` | **Inbound:** không còn Agent hợp lệ nào khác sau khi từ chối. **Outbound:** Customer bấm từ chối. | `'rejected'` |
| `ringing` $\rightarrow$ `accepted` | Inbound / Outbound | `acceptCustomerVoiceCall` / `acceptIncomingAgentVoiceCall` | Transaction hợp lệ, `expireAt > now`, khóa `currentCallId` (nếu inbound). | — |
| `accepted` $\rightarrow$ `connecting` | Inbound / Outbound | `authorizeIncomingPeerConnection` | Transaction claim handshake 1 lần duy nhất (`isHandshakeClaimed: false -> true`). | — |
| `accepted` / `connecting` $\rightarrow$ `failed` | Inbound / Outbound | `Reaper` / `endVoiceCall` | Quá `handshakeExpireAt` (20s), lỗi ICE/media, hoặc lỗi cấp quyền mic. | `'connection_timeout'`, `'handshake_failed'`, `'media_error'` |
| `connecting` $\rightarrow$ `connected` | Inbound / Outbound | `confirmVoiceCallConnected` | **Cả 2 đầu** đã báo cáo `deltaBytesReceived > 0 && deltaPacketsReceived > 0` & `connectionState === 'connected'`. | — |
| `requested` / `ringing` / `accepted` / `connecting` $\rightarrow$ `ended` | Inbound / Outbound | `endVoiceCall` | Caller/Callee chủ động hủy trước khi thông thoại (`durationSeconds = 0`). | `'customer_hangup'`, `'agent_hangup'` |
| `connected` $\rightarrow$ `ended` | Inbound / Outbound | `endVoiceCall` / `Reaper` | Cúp máy bình thường, mất mạng/stale heartbeat 60s, hoặc chạm trần 2 giờ. | `'customer_hangup'`, `'agent_hangup'`, `'network_interrupted'`, `'max_duration_exceeded'` |

> **Lưu ý về RBAC của D2 Broadcast đối với Ticket đã gán Agent A:**
> Theo kiểm tra thực tế `functions/src/shared/access.ts`, `assertTicketAccess` hiện giới hạn `agent` vào `ticket.assignedAgentId == uid || ticket.assignedAgentId == null`. Khi cuộc gọi inbound của Ticket đã gán cho Agent A bị fallback broadcast sang Agent B (do A offline hoặc quá 15s):
> - Agent B được cấp quyền đọc hẹp trên **duy nhất document `calls/{callId}`** (hiển thị tên khách hàng và mã/tiêu đề ticket tóm tắt) và được phép đàm thoại hỗ trợ qua `acceptCustomerVoiceCall` (dựa trên `eligibleAgentUids`).
> - Agent B **KHÔNG** tự động nhận quyền đọc/sửa toàn bộ hồ sơ khách hàng hay các ticket khác của Agent A — bảo toàn nguyên vẹn bất biến bảo mật số 3 của `docs/05-permission-matrix.md`.

### 8.3. Danh mục `VOICE_CALL_END_REASONS` đồng bộ duy nhất
```typescript
export const VOICE_CALL_STATUSES = [
  'requested', 'ringing', 'accepted', 'connecting', 'connected',
  'rejected', 'missed', 'failed', 'ended', 'expired',
] as const

export const VOICE_CALL_END_REASONS = [
  'customer_hangup',       // -> ended
  'agent_hangup',          // -> ended
  'network_interrupted',   // -> ended (khi đã connected)
  'max_duration_exceeded', // -> ended (trần 2 giờ)
  'rejected',              // -> rejected
  'timeout',               // -> expired (từ requested) hoặc missed (từ ringing)
  'connection_timeout',    // -> failed (quá 20s ở accepted/connecting)
  'handshake_failed',      // -> failed (lỗi xác thực/PeerJS error trước connected)
  'media_error',           // -> failed (không có mic / bị từ chối quyền mic)
] as const
```

---

## 9. SCHEDULED REAPER, BACKEND TIMEOUT, COMPOSITE INDEXES & CHI PHÍ BLAZE

### 9.1. Kiến trúc Timeout thực sự (Phân biệt hoàn toàn với Firestore TTL)

| Cơ chế | Độ trễ thực tế | Vai trò trong kiến trúc |
| :--- | :---: | :--- |
| **Tầng 1 — Lazy Timeout Check (trong mọi Callable)** | **0 ms (tức thời)** | Mọi callable kiểm tra `expireAt <= nowMs` / `handshakeExpireAt <= nowMs` / `leaseExpireAt <= nowMs` ngay trong transaction. Ngăn 100% thao tác lên cuộc gọi đã hết hạn dù Reaper chưa kịp chạy. |
| **Tầng 2 — Active Reaper (`executeReaperPass`)** | **≤ 60 giây** (Production) / **tức thời theo lệnh gọi** (Dev/Emulator) | Chuyển trạng thái thực tế trong Firestore cho `requested`, `ringing` (cả fallback 15s & tổng 45s), `accepted`/`connecting` (20s), `connected` (stale 60s / max 2h), và giải phóng có điều kiện `currentCallId` + stale session leases. |
| **Tầng 3 — Client Timers & PeerJS Disconnect Events** | **Tức thời trên UI** | Hiển thị đếm ngược 45s, gửi `endVoiceCall` khi hết giờ hoặc khi remote PeerJS phát `close` / `iceStateChanged('failed')`. |
| **Firestore TTL Policy (`ttlDeleteAt = +90 ngày`)** | **Vài giờ đến 48 giờ** | **TUYỆT ĐỐI KHÔNG dùng để chuyển trạng thái cuộc gọi!** Chỉ dùng để tự động xóa bản ghi lịch sử đã kết thúc sau 90 ngày nhằm tối ưu dung lượng lưu trữ. |

### 9.2. Mã chuẩn hóa `executeReaperPass(db, nowMs?)` (Chứng minh sửa Lỗi #3)

Mọi nhánh dưới đây đều tuân thủ 4 bất biến:
1. **Phân trang đầy đủ** (`while (hasMore)` với `BATCH_SIZE = 50` + `startAfter(lastDoc)`).
2. **Xử lý lỗi cô lập từng document** (`try/catch` bên trong vòng `for`), 1 doc lỗi không làm dừng toàn bộ đợt quét.
3. **ALL READS BEFORE WRITES** bên trong mọi `db.runTransaction(...)`.
4. **Đọc lại `freshData` + re-check mốc thời gian + chỉ giải phóng `currentCallId` khi `agentData.currentCallId === doc.id`**.

```typescript
import { FieldValue, Timestamp, type Firestore, type QueryDocumentSnapshot } from 'firebase-admin/firestore'
import { onSchedule } from 'firebase-functions/v2/scheduler' // Đã xác minh tồn tại ở firebase-functions@7.4.0

const REAPER_BATCH_SIZE = 50
const CONNECTED_STALE_MS = 60_000

export interface ReaperExecutionSummary {
  queuedDispatched: number
  fallbackBroadcasted: number
  expiredOrMissed: number
  handshakeTimedOut: number
  connectedStaleEnded: number
  connectedMaxDurationEnded: number
  staleLeasesCleared: number
  errorsCount: number
}

/** Lấy danh sách UID staff đang online hợp lệ (có đối soát chéo users/{uid}.isActive === true). */
async function listActiveAvailableStaffUids(db: Firestore, nowMs: number): Promise<string[]> {
  const nowTs = Timestamp.fromMillis(nowMs)
  const statusSnap = await db
    .collection('agent_call_status')
    .where('isAcceptingCalls', '==', true)
    .where('currentCallId', '==', null)
    .where('leaseExpireAt', '>', nowTs)
    .limit(200)
    .get()

  if (statusSnap.empty) return []

  const candidates = statusSnap.docs.filter((doc) => {
    const data = doc.data()
    return typeof data.activeSessionId === 'string' && typeof data.activePeerId === 'string'
  })
  if (candidates.length === 0) return []

  const userRefs = candidates.map((doc) => db.collection('users').doc(doc.id))
  const userSnaps = await db.getAll(...userRefs)
  const activeUids: string[] = []
  for (let i = 0; i < userSnaps.length; i++) {
    const u = userSnaps[i].data()
    if (
      userSnaps[i].exists &&
      u?.isActive === true &&
      (u?.role === 'agent' || u?.role === 'manager' || u?.role === 'admin')
    ) {
      activeUids.push(candidates[i].id)
    }
  }
  return activeUids
}

/** Helper phân trang dùng chung cho mọi nhánh Reaper. */
async function forEachPaginatedDoc(
  buildQuery: (after: QueryDocumentSnapshot | null) => FirebaseFirestore.Query,
  onDoc: (doc: QueryDocumentSnapshot) => Promise<void>,
  onError: () => void,
): Promise<void> {
  let cursor: QueryDocumentSnapshot | null = null
  while (true) {
    const snap = await buildQuery(cursor).limit(REAPER_BATCH_SIZE).get()
    if (snap.empty) break
    for (const doc of snap.docs) {
      try {
        await onDoc(doc)
      } catch {
        onError()
      }
    }
    if (snap.docs.length < REAPER_BATCH_SIZE) break
    cursor = snap.docs[snap.docs.length - 1]
  }
}

export async function executeReaperPass(
  db: Firestore,
  nowMs: number = Date.now(),
): Promise<ReaperExecutionSummary> {
  const nowTs = Timestamp.fromMillis(nowMs)
  const summary: ReaperExecutionSummary = {
    queuedDispatched: 0,
    fallbackBroadcasted: 0,
    expiredOrMissed: 0,
    handshakeTimedOut: 0,
    connectedStaleEnded: 0,
    connectedMaxDurationEnded: 0,
    staleLeasesCleared: 0,
    errorsCount: 0,
  }

  // Nạp sẵn danh sách agent sẵn sàng hợp lệ cho Nhánh 0 & Nhánh 1
  const onlineStaffUids = await listActiveAvailableStaffUids(db, nowMs)

  // =========================================================================
  // NHÁNH 0: Đẩy cuộc gọi 'requested' (queued) sang 'ringing' nếu có Agent online
  // =========================================================================
  if (onlineStaffUids.length > 0) {
    await forEachPaginatedDoc(
      (after) => {
        let q = db
          .collection('calls')
          .where('status', '==', 'requested')
          .where('expireAt', '>', nowTs)
          .orderBy('expireAt', 'asc')
        return after ? q.startAfter(after) : q
      },
      async (doc) => {
        const mutated = await db.runTransaction(async (tx) => {
          const freshSnap = await tx.get(doc.ref)
          if (!freshSnap.exists) return false
          const fresh = freshSnap.data() as VoiceCallRecord
          if (fresh.status !== 'requested' || fresh.expireAt.toMillis() <= nowMs) return false
          const eligible = onlineStaffUids.filter((u) => !fresh.rejectedByAgentUids.includes(u))
          if (eligible.length === 0) return false

          tx.update(doc.ref, {
            status: 'ringing',
            routingState: 'broadcast',
            eligibleAgentUids: eligible,
            updatedAt: FieldValue.serverTimestamp(),
          })
          return true
        })
        if (mutated) summary.queuedDispatched++
      },
      () => { summary.errorsCount++ },
    )
  }

  // =========================================================================
  // NHÁNH 1: Fallback D2 — Hết 15s ưu tiên 'direct' -> chuyển 'broadcast'
  // =========================================================================
  await forEachPaginatedDoc(
    (after) => {
      let q = db
        .collection('calls')
        .where('status', '==', 'ringing')
        .where('routingState', '==', 'direct')
        .where('routingExpireAt', '<=', nowTs)
        .orderBy('routingExpireAt', 'asc')
      return after ? q.startAfter(after) : q
    },
    async (doc) => {
      const mutated = await db.runTransaction(async (tx) => {
        const freshSnap = await tx.get(doc.ref)
        if (!freshSnap.exists) return false
        const fresh = freshSnap.data() as VoiceCallRecord
        // Recheck mọi điều kiện bên trong transaction
        if (fresh.status !== 'ringing' || fresh.routingState !== 'direct') return false
        if (!fresh.routingExpireAt || fresh.routingExpireAt.toMillis() > nowMs) return false
        if (fresh.expireAt.toMillis() <= nowMs) return false // Nhường Nhánh 2 hết hạn luôn

        const nextEligible = onlineStaffUids.filter((u) => !fresh.rejectedByAgentUids.includes(u))
        tx.update(doc.ref, {
          routingState: 'broadcast',
          routingExpireAt: null,
          eligibleAgentUids: nextEligible.length > 0 ? nextEligible : fresh.eligibleAgentUids,
          updatedAt: FieldValue.serverTimestamp(),
        })
        return true
      })
      if (mutated) summary.fallbackBroadcasted++
    },
    () => { summary.errorsCount++ },
  )

  // =========================================================================
  // NHÁNH 2: Quá hạn tổng 45s cho 'requested' (-> expired) / 'ringing' (-> missed)
  // =========================================================================
  await forEachPaginatedDoc(
    (after) => {
      let q = db
        .collection('calls')
        .where('status', 'in', ['requested', 'ringing'])
        .where('expireAt', '<=', nowTs)
        .orderBy('expireAt', 'asc')
      return after ? q.startAfter(after) : q
    },
    async (doc) => {
      const mutated = await db.runTransaction(async (tx) => {
        // --- READ PHASE: Đọc call, handshake VÀ agentStatus TRƯỚC BẤT KỲ WRITE NÀO ---
        const handshakeRef = doc.ref.collection('private').doc('handshake')
        const [freshSnap, handshakeSnap] = await Promise.all([
          tx.get(doc.ref),
          tx.get(handshakeRef),
        ])
        if (!freshSnap.exists) return false
        const fresh = freshSnap.data() as VoiceCallRecord
        if (fresh.status !== 'requested' && fresh.status !== 'ringing') return false
        if (fresh.expireAt.toMillis() > nowMs) return false

        // Đọc agentStatusRef dùng assignedAgentId TỪ freshSnap (outbound call có gán agent ngay khi ringing!)
        const agentRef = fresh.assignedAgentId
          ? db.collection('agent_call_status').doc(fresh.assignedAgentId)
          : null
        const agentSnap = agentRef ? await tx.get(agentRef) : null

        // --- WRITE PHASE ---
        const nextStatus = fresh.status === 'ringing' ? 'missed' : 'expired'
        tx.update(doc.ref, {
          status: nextStatus,
          eligibleAgentUids: [],
          endedAt: FieldValue.serverTimestamp(),
          endReason: 'timeout',
          updatedAt: FieldValue.serverTimestamp(),
        })
        if (handshakeSnap.exists) {
          tx.update(handshakeRef, {
            isRevoked: true,
            revokedAt: FieldValue.serverTimestamp(),
            customerPeerId: null,
            agentPeerId: null,
            updatedAt: FieldValue.serverTimestamp(),
          })
        }
        // CHỈ XÓA currentCallId KHI NÓ VẪN BẰNG ĐÚNG doc.id (Chống xóa khóa cuộc gọi mới!)
        if (agentRef && agentSnap?.exists && agentSnap.data()?.currentCallId === doc.id) {
          tx.update(agentRef, {
            currentCallId: null,
            updatedAt: FieldValue.serverTimestamp(),
          })
        }
        return true
      })
      if (mutated) summary.expiredOrMissed++
    },
    () => { summary.errorsCount++ },
  )

  // =========================================================================
  // NHÁNH 3: Quá hạn handshake 20s cho 'accepted' & 'connecting' (-> failed)
  // =========================================================================
  await forEachPaginatedDoc(
    (after) => {
      let q = db
        .collection('calls')
        .where('status', 'in', ['accepted', 'connecting'])
        .where('handshakeExpireAt', '<=', nowTs)
        .orderBy('handshakeExpireAt', 'asc')
      return after ? q.startAfter(after) : q
    },
    async (doc) => {
      const mutated = await db.runTransaction(async (tx) => {
        // --- READ PHASE ---
        const handshakeRef = doc.ref.collection('private').doc('handshake')
        const [freshSnap, handshakeSnap] = await Promise.all([
          tx.get(doc.ref),
          tx.get(handshakeRef),
        ])
        if (!freshSnap.exists) return false
        const fresh = freshSnap.data() as VoiceCallRecord
        // Recheck trạng thái và ngưỡng thời gian ngay trong transaction
        if (fresh.status !== 'accepted' && fresh.status !== 'connecting') return false
        if (!fresh.handshakeExpireAt || fresh.handshakeExpireAt.toMillis() > nowMs) return false

        const agentRef = fresh.assignedAgentId
          ? db.collection('agent_call_status').doc(fresh.assignedAgentId)
          : null
        const agentSnap = agentRef ? await tx.get(agentRef) : null

        // --- WRITE PHASE ---
        tx.update(doc.ref, {
          status: 'failed',
          eligibleAgentUids: [],
          endedAt: FieldValue.serverTimestamp(),
          endReason: 'connection_timeout',
          updatedAt: FieldValue.serverTimestamp(),
        })
        if (handshakeSnap.exists) {
          tx.update(handshakeRef, {
            isRevoked: true,
            revokedAt: FieldValue.serverTimestamp(),
            customerPeerId: null,
            agentPeerId: null,
            updatedAt: FieldValue.serverTimestamp(),
          })
        }
        if (agentRef && agentSnap?.exists && agentSnap.data()?.currentCallId === doc.id) {
          tx.update(agentRef, {
            currentCallId: null,
            updatedAt: FieldValue.serverTimestamp(),
          })
        }
        return true
      })
      if (mutated) summary.handshakeTimedOut++
    },
    () => { summary.errorsCount++ },
  )

  // =========================================================================
  // NHÁNH 4a & 4b: Cuộc gọi 'connected' bị mất heartbeat (>60s) hoặc chạm trần 2h
  // =========================================================================
  const staleCutoffTs = Timestamp.fromMillis(nowMs - CONNECTED_STALE_MS)
  const closeConnectedDoc = async (
    doc: QueryDocumentSnapshot,
    reason: 'network_interrupted' | 'max_duration_exceeded',
  ): Promise<boolean> => {
    return db.runTransaction(async (tx) => {
      // --- READ PHASE ---
      const handshakeRef = doc.ref.collection('private').doc('handshake')
      const [freshSnap, handshakeSnap] = await Promise.all([
        tx.get(doc.ref),
        tx.get(handshakeRef),
      ])
      if (!freshSnap.exists) return false
      const fresh = freshSnap.data() as VoiceCallRecord
      if (fresh.status !== 'connected') return false

      if (reason === 'network_interrupted' && fresh.lastActivityAt.toMillis() > nowMs - CONNECTED_STALE_MS) {
        return false
      }
      if (reason === 'max_duration_exceeded' && (!fresh.maxDurationAt || fresh.maxDurationAt.toMillis() > nowMs)) {
        return false
      }

      const agentRef = fresh.assignedAgentId
        ? db.collection('agent_call_status').doc(fresh.assignedAgentId)
        : null
      const agentSnap = agentRef ? await tx.get(agentRef) : null

      const endAnchorMs = reason === 'network_interrupted' ? fresh.lastActivityAt.toMillis() : nowMs
      const durationSeconds = fresh.connectedAt
        ? Math.max(0, Math.round((endAnchorMs - fresh.connectedAt.toMillis()) / 1000))
        : 0

      // --- WRITE PHASE ---
      tx.update(doc.ref, {
        status: 'ended',
        eligibleAgentUids: [],
        endedAt: FieldValue.serverTimestamp(),
        endReason: reason,
        durationSeconds,
        updatedAt: FieldValue.serverTimestamp(),
      })
      if (handshakeSnap.exists) {
        tx.update(handshakeRef, {
          isRevoked: true,
          revokedAt: FieldValue.serverTimestamp(),
          customerPeerId: null,
          agentPeerId: null,
          updatedAt: FieldValue.serverTimestamp(),
        })
      }
      if (agentRef && agentSnap?.exists && agentSnap.data()?.currentCallId === doc.id) {
        tx.update(agentRef, {
          currentCallId: null,
          updatedAt: FieldValue.serverTimestamp(),
        })
      }
      return true
    })
  }

  await forEachPaginatedDoc(
    (after) => {
      let q = db
        .collection('calls')
        .where('status', '==', 'connected')
        .where('lastActivityAt', '<=', staleCutoffTs)
        .orderBy('lastActivityAt', 'asc')
      return after ? q.startAfter(after) : q
    },
    async (doc) => {
      if (await closeConnectedDoc(doc, 'network_interrupted')) summary.connectedStaleEnded++
    },
    () => { summary.errorsCount++ },
  )

  await forEachPaginatedDoc(
    (after) => {
      let q = db
        .collection('calls')
        .where('status', '==', 'connected')
        .where('maxDurationAt', '<=', nowTs)
        .orderBy('maxDurationAt', 'asc')
      return after ? q.startAfter(after) : q
    },
    async (doc) => {
      if (await closeConnectedDoc(doc, 'max_duration_exceeded')) summary.connectedMaxDurationEnded++
    },
    () => { summary.errorsCount++ },
  )

  // =========================================================================
  // NHÁNH 5: Dọn dẹp Session Lease hết hạn của Agent đang rảnh (currentCallId == null)
  // =========================================================================
  await forEachPaginatedDoc(
    (after) => {
      let q = db
        .collection('agent_call_status')
        .where('currentCallId', '==', null)
        .where('leaseExpireAt', '<=', nowTs)
        .orderBy('leaseExpireAt', 'asc')
      return after ? q.startAfter(after) : q
    },
    async (doc) => {
      const mutated = await db.runTransaction(async (tx) => {
        const freshSnap = await tx.get(doc.ref)
        if (!freshSnap.exists) return false
        const fresh = freshSnap.data() as AgentCallStatusRecord
        if (fresh.currentCallId !== null) return false
        if (!fresh.leaseExpireAt || fresh.leaseExpireAt.toMillis() > nowMs) return false
        if (fresh.activeSessionId === null && fresh.activePeerId === null) return false

        tx.update(doc.ref, {
          activeSessionId: null,
          activePeerId: null,
          leaseExpireAt: null,
          updatedAt: FieldValue.serverTimestamp(),
        })
        return true
      })
      if (mutated) summary.staleLeasesCleared++
    },
    () => { summary.errorsCount++ },
  )

  return summary
}

// Production wrapper (chỉ deploy khi dự án chạy Blaze Plan)
export const cleanupStaleVoiceCalls = onSchedule('every 1 minutes', async () => {
  await executeReaperPass(getFirestore())
})
```

### 9.3. Danh sách 10 Composite Indexes bắt buộc (`firestore.indexes.json`)

| # | Collection | Fields (Thứ tự & Chiều) | Phục vụ truy vấn |
| :---: | :--- | :--- | :--- |
| 1 | `calls` | `eligibleAgentUids (ARRAY_CONTAINS)`, `status (ASC)`, `createdAt (DESC)` | Agent incoming ringing queue (Client) |
| 2 | `calls` | `assignedAgentId (ASC)`, `status (ASC)`, `updatedAt (DESC)` | Agent active/assigned calls (Client) |
| 3 | `calls` | `customerId (ASC)`, `status (ASC)`, `createdAt (DESC)` | Customer Portal calls & active-call check |
| 4 | `calls` | `status (ASC)`, `routingState (ASC)`, `routingExpireAt (ASC)` | Reaper Nhánh 1 (D2 fallback 15s) |
| 5 | `calls` | `status (ASC)`, `expireAt (ASC)` | Reaper Nhánh 0 (`requested`) & Nhánh 2 (`requested`/`ringing` 45s) |
| 6 | `calls` | `status (ASC)`, `handshakeExpireAt (ASC)` | Reaper Nhánh 3 (`accepted`/`connecting` 20s) |
| 7 | `calls` | `status (ASC)`, `lastActivityAt (ASC)` | Reaper Nhánh 4a (`connected` stale 60s) |
| 8 | `calls` | `status (ASC)`, `maxDurationAt (ASC)` | Reaper Nhánh 4b (`connected` max 2h) |
| 9 | `agent_call_status` | `isAcceptingCalls (ASC)`, `currentCallId (ASC)`, `leaseExpireAt (ASC)` | `listActiveAvailableStaffUids` |
| 10 | `agent_call_status` | `currentCallId (ASC)`, `leaseExpireAt (ASC)` | Reaper Nhánh 5 (Stale session leases) |

### 9.4. Firebase Billing (Blaze Plan), Kiểm thử Emulator & Xử lý đóng tab
- **Yêu cầu Blaze Plan:** Cloud Functions v2 (cả `onCall` và `onSchedule`) khi deploy lên Google Cloud đều yêu cầu dự án Firebase bật gói **Blaze (Pay-as-you-go)** vì sử dụng Artifact Registry, Cloud Run, Cloud Build, Pub/Sub và Cloud Scheduler.
- **Chi phí Cloud Scheduler:** Google Cloud miễn phí 3 Cloud Scheduler jobs/billing account/tháng; từ job thứ 4 trở đi là \$0.10/job/tháng. Một cron chạy 1 phút/lần phát sinh ~43.200 invocations/tháng (nhỏ hơn nhiều so với free tier 2.000.000 invocations/tháng của Cloud Functions), nhưng cần giám sát số lượt Firestore reads trong trường hợp bảng `calls` có nhiều bản ghi quá hạn.
- **Kiểm thử trên Emulator (không tốn chi phí — D3):** Vì `executeReaperPass(db, nowMs)` tách rời hoàn toàn khỏi `onSchedule` và cho phép truyền `nowMs` tường minh, test suite E2E trên Emulator có thể seed 120 bản ghi quá hạn, gọi `await executeReaperPass(adminDb, fakeFutureMs)` (kể cả `Promise.all([executeReaperPass(...), executeReaperPass(...)])` để test chạy chồng chéo) mà **không cần `sleep` và không cần Cloud Scheduler**.
- **Đóng tab / `beforeunload`:** Vì `navigator.sendBeacon` không hỗ trợ header `Authorization: Bearer` mà Firebase `onCall` yêu cầu, sự kiện `pagehide`/`beforeunload` chỉ là lớp best-effort (dọn local `MediaStream` + `peer.destroy()` và gọi `endVoiceCall` không đảm bảo hoàn tất nếu trình duyệt kill tiến trình). Độ tin cậy khi người dùng đóng tab đột ngột được đảm bảo bởi: (1) đầu bên kia nhận PeerJS `close`/`iceStateChanged('disconnected'/'failed')` và gọi `endVoiceCall`, và (2) Reaper Nhánh 4a đóng cuộc gọi sau 60s mất heartbeat.

---

## 10. WEBRTC MEDIA VERIFICATION (DELTA `getStats()`) & PEERJS V1.5.5 TYPINGS

### 10.1. Kết quả kiểm tra trực tiếp `peerjs@1.5.5` (`dist/types.d.ts` & `dist/bundler.mjs`)
- **Phiên bản mới nhất trên npm:** `peerjs@1.5.5` (kèm sẵn typings `dist/types.d.ts`, không cần `@types/peerjs`).
- **Kiểu tĩnh (`dist/types.d.ts`):** `MediaConnection extends BaseConnection<MediaConnectionEvents>`; `BaseConnection` khai báo `peerConnection: RTCPeerConnection`, `readonly peer: string`, `readonly metadata: any`, `connectionId: string`, và sự kiện `iceStateChanged: (state: RTCIceConnectionState) => void`.
- **Hành vi runtime (`dist/bundler.mjs`):** `this.connection.peerConnection` chỉ được khởi tạo bên trong `Negotiator.startConnection()` (tức trên incoming `MediaConnection` tại `peer.on('call')`, `peerConnection` là **`undefined`** trước khi gọi `.answer(localStream)`), và bị đặt lại thành **`null`** trong `Negotiator.cleanup()`.
- **Ràng buộc lập trình an toàn:**
  1. Chỉ đọc `mediaConnection.peerConnection` **sau khi** gọi `peer.call()` (Caller) hoặc `mediaConnection.answer()` (Callee), và luôn guard `const pc = mediaConnection.peerConnection as RTCPeerConnection | null | undefined; if (!pc) ...`.
  2. **Không ghi đè** `pc.oniceconnectionstatechange = ...` vì sẽ đè mất listener nội bộ của `Negotiator`; thay vào đó đăng ký `pc.addEventListener('connectionstatechange', ...)` và `mediaConnection.on('iceStateChanged', ...)`.

### 10.2. Thuật toán đo kiểm 2 mẫu Delta RTP `getStats()`

```typescript
export interface InboundAudioSample {
  timestampMs: number
  bytesReceived: number
  packetsReceived: number
}

export async function readInboundAudioSample(
  pc: RTCPeerConnection,
): Promise<InboundAudioSample | null> {
  const stats = await pc.getStats()
  let totalBytes = 0
  let totalPackets = 0
  let found = false

  stats.forEach((report) => {
    if (report.type === 'inbound-rtp' && report.kind === 'audio') {
      found = true
      totalBytes += typeof report.bytesReceived === 'number' ? report.bytesReceived : 0
      totalPackets += typeof report.packetsReceived === 'number' ? report.packetsReceived : 0
    }
  })

  return found
    ? { timestampMs: Date.now(), bytesReceived: totalBytes, packetsReceived: totalPackets }
    : null
}

export interface MediaVerificationResult {
  verified: boolean
  sampleIntervalMs: number
  deltaBytesReceived: number
  deltaPacketsReceived: number
  connectionState: RTCPeerConnectionState
  iceConnectionState: RTCIceConnectionState
}

/**
 * Lấy ít nhất 2 mẫu inbound audio RTP cách nhau `sampleDelayMs` (1500ms) và so sánh DELTA.
 * Nếu bộ đếm tích lũy cũ > 0 nhưng không có gói mới (delta == 0) -> trả verified = false.
 */
export async function verifyLiveInboundAudio(
  pc: RTCPeerConnection,
  sampleDelayMs = 1500,
): Promise<MediaVerificationResult> {
  const fail = (deltaBytes = 0, deltaPackets = 0, interval = 0): MediaVerificationResult => ({
    verified: false,
    sampleIntervalMs: interval,
    deltaBytesReceived: deltaBytes,
    deltaPacketsReceived: deltaPackets,
    connectionState: pc.connectionState,
    iceConnectionState: pc.iceConnectionState,
  })

  const iceReady =
    pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed'
  if (pc.connectionState !== 'connected' || !iceReady) {
    return fail()
  }

  const s1 = await readInboundAudioSample(pc)
  if (!s1) return fail()

  await new Promise((resolve) => setTimeout(resolve, sampleDelayMs))

  const iceStillReady =
    pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed'
  if (pc.connectionState !== 'connected' || !iceStillReady) {
    return fail()
  }

  const s2 = await readInboundAudioSample(pc)
  if (!s2) return fail()

  const deltaBytes = s2.bytesReceived - s1.bytesReceived
  const deltaPackets = s2.packetsReceived - s1.packetsReceived
  const interval = s2.timestampMs - s1.timestampMs

  // Yêu cầu delta dương thực sự (tránh false-negative khi phòng yên tĩnh/Opus DTX,
  // đồng thời chặn triệt để bộ đếm tích lũy cũ có delta == 0)
  return {
    verified: deltaBytes > 0 && deltaPackets > 0 && interval >= 1000,
    sampleIntervalMs: interval,
    deltaBytesReceived: deltaBytes,
    deltaPacketsReceived: deltaPackets,
    connectionState: pc.connectionState,
    iceConnectionState: pc.iceConnectionState,
  }
}
```

> **Giới hạn minh bạch về kiểm chứng âm thanh:**
> 1. Backend **không** đi qua đường truyền media WebRTC nên **không tự quan sát được gói tin RTP**; backend chỉ xác thực báo cáo độc lập từ **cả hai client** đã xác thực Firebase Auth (`customerMediaConfirmed && agentMediaConfirmed`).
> 2. `deltaBytesReceived > 0 && deltaPacketsReceived > 0` chứng minh các gói tin SRTP audio đang thực sự chảy tới trình duyệt ở tầng vận chuyển, **không** chứng minh loa vật lý của người dùng đang bật tiếng hay người dùng thực sự nghe thấy âm thanh.

---

## 11. ĐÁNH GIÁ KHÁCH QUAN STUN / TURN

*(Không sử dụng bất kỳ con số tỷ lệ phần trăm nào khi chưa có phép đo thực nghiệm.)*

1. **Phân biệt vai trò:**
   - **Signaling (PeerJS Server):** Chỉ truyền SDP Offer/Answer và ICE Candidates; không truyền âm thanh.
   - **STUN (`stun:stun.l.google.com:19302`):** Cho phép trình duyệt tìm địa chỉ phản xạ IP/Port công khai (Server Reflexive Candidate) để thiết lập P2P trực tiếp.
   - **TURN:** Máy chủ trung chuyển (Relay Candidate) chuyển tiếp trực tiếp các gói tin media SRTP đã mã hóa khi P2P trực tiếp bị chặn.
2. **STUN-only là cấu hình DEMO có giới hạn rõ ràng:**
   - **Hoạt động được khi:** hai thiết bị cùng mạng LAN, trên cùng máy (2 browser context), hoặc sau NAT dạng Endpoint-Independent Mapping (NAT gia đình thông thường cho phép UDP).
   - **Sẽ thất bại khi:** một hoặc hai bên nằm sau **Symmetric NAT** (phổ biến trên CGNAT mạng di động 4G/5G) hoặc tường lửa doanh nghiệp/ngân hàng chặn lưu lượng UDP ra ngoài.
3. **Điều kiện bắt buộc để chuyển sang TURN Production:**
   - Triển khai máy chủ TURN (coturn self-hosted hoặc dịch vụ managed TURN hỗ trợ **TURN over TLS trên TCP port 443** để vượt tường lửa chặn UDP).
   - Cấp phát credential TURN ngắn hạn (Ephemeral HMAC-SHA1 TTL 10–15 phút) từ một Cloud Function `getIceServers` chỉ phục vụ user có phiên gọi hợp lệ — **tuyệt đối không nhúng credential TURN tĩnh/dài hạn vào frontend Vite**.
   - **Không cam kết kết nối 100%:** Ngay cả khi có TURN over TLS 443, kết nối vẫn có thể thất bại dưới hệ thống Deep Packet Inspection (DPI) chặn giao thức WebRTC/DTLS hoặc proxy HTTP bắt buộc không hỗ trợ WebRTC.

---

## 12. KẾ HOẠCH KIỂM THỬ TOÀN DIỆN (30 TEST CASES)

Phân tầng kiểm thử rõ ràng: **(U)** Unit test thuần (`tsx --test`), **(R)** Firestore Rules Emulator (`@firebase/rules-unit-testing`), **(E)** Firebase Emulator Integration (`auth + firestore + functions`), **(B)** Browser / Client Hook test, **(W)** Kiểm thử WebRTC mạng thực tế (không dùng Emulator để tuyên bố đã kiểm chứng WebRTC ngoài Internet).

| Mã TC | Nhóm / Lỗi chứng minh | Tầng | Kịch bản kiểm thử cụ thể | Kết quả kỳ vọng |
| :---: | :--- | :---: | :--- | :--- |
| **TC-01** | Inbound D1 (Ticket) | E | Customer A gọi `requestCustomerVoiceCall({ ticketId: ticketOfA, customerPeerId })` với Agent A1 đang sẵn sàng. | Tạo `calls/{id}` (`status='ringing'`, `routingState='direct'`, `eligibleAgentUids=[A1]`, không có Peer ID) + `private/handshake` có `customerPeerId`. |
| **TC-01b** | Rate Limit & Active Call | E | Customer A gửi liên tiếp 4 request trong 1 phút, hoặc gửi request thứ 2 khi đang có call active. | Request bị chặn với `resource-exhausted` (`RATE_LIMIT_EXCEEDED`) hoặc `failed-precondition` (`ACTIVE_CALL_EXISTS`). |
| **TC-01c** | Inbound D1 (Chat) | E | Customer A gọi `requestCustomerVoiceCall({ conversationId: convOfA, customerPeerId })` không truyền `ticketId`; thử gọi trên conversation đã `closed`. | Conversation mở thành công; conversation `closed` bị từ chối `CONVERSATION_CLOSED`. |
| **TC-02** | Cross-tenant Request | E | Customer A truyền `ticketId` hoặc `conversationId` của Customer B. | Bị chặn với `permission-denied` (`TICKET_ACCESS_DENIED` / `CONVERSATION_ACCESS_DENIED`). |
| **TC-03** | Cross-tenant Read | R | Customer A gọi `getDoc` trên `calls/{callOfB}` và `getDocs(query(calls, where('customerId','==','cust-B')))`. | Cả hai bị Firestore Rules từ chối (`PERMISSION_DENIED`). |
| **TC-04** | Inbound Accept (Full) | E | Agent A1 (active, có session lease hợp lệ) gọi `acceptCustomerVoiceCall({ callId, sessionId, agentPeerId })`. | Transaction chuyển `status='accepted'`, xóa `eligibleAgentUids=[]`, ghi `agentPeerId` vào `private/handshake`, đặt `currentCallId=callId` (giữ `isAcceptingCalls=true`), trả `customerPeerId`. |
| **TC-05** | Disabled Agent | E | Agent bị đặt `users/{uid}.isActive = false` (hoặc Auth `disabled = true`) gọi `acceptCustomerVoiceCall` hoặc `initiateAgentVoiceCall`. | Bị `requireActiveProfile` từ chối ngay lập tức với `ACCOUNT_DISABLED`. |
| **TC-06** | Out-of-Scope Agent | E | Call đang `direct` chỉ định tuyến cho Agent A1; Agent A2 (không có trong `eligibleAgentUids`) cố gọi `acceptCustomerVoiceCall`; hoặc Agent A2 cố `initiateAgentVoiceCall` trên ticket của A1. | Bị từ chối `permission-denied` (`CALL_NOT_ROUTED_TO_AGENT` / `TICKET_OUT_OF_SCOPE`). |
| **TC-07** | 2 Agents Race Condition | E | Agent A1 và Agent A2 (cùng thuộc `broadcast`) đồng thời gửi `Promise.all([acceptCustomerVoiceCall(A1), acceptCustomerVoiceCall(A2)])`. | Đúng **1** Agent thành công; Agent còn lại nhận `CALL_ALREADY_ACCEPTED_OR_CLOSED` và `currentCallId` của Agent thua vẫn là `null`. |
| **TC-08** | Ringing Timeout 45s | E | Call quá `expireAt` 45s; Agent thử gọi `acceptCustomerVoiceCall` (trước khi Reaper chạy). | Lazy check từ chối ngay `CALL_EXPIRED`. |
| **TC-08b** | `requested` $\rightarrow$ `ringing` & D2 Fallback 15s | E | (a) Gọi khi 0 Agent online $\rightarrow$ `requested`; sau đó Agent lên ca + Reaper chạy $\rightarrow$ `ringing`. (b) Call `direct` cho A1, sau 15s (hoặc A1 bấm `rejectVoiceCall`) $\rightarrow$ `broadcast` cho A2. | Chuyển trạng thái chính xác; nếu không còn ai sau reject $\rightarrow$ `rejected`. |
| **TC-09** | Invalid Transition | U | Kiểm tra validator chuyển trạng thái bất hợp lệ (`requested -> connected`, `ended -> accepted`, `ringing -> connected`). | Bị pure domain validator từ chối 100%. |
| **TC-10** | Unload / Disconnect | B/E | Giả lập tab tắt đột ngột khi đang `connected`; đầu còn lại nhận `close`/ICE fail hoặc heartbeat ngừng > 60s. | Call chuyển `ended` (`network_interrupted`), giải phóng `currentCallId` của Agent. |
| **TC-11** | Mic & MediaStream Cleanup | B | Kết thúc cuộc gọi, đổi route, React 19 StrictMode double-mount, component unmount. | Mọi `MediaStreamTrack` đều `readyState === 'ended'` (đã gọi `track.stop()`), `MediaConnection.close()`, `Peer.destroy()`, tắt biểu tượng mic trình duyệt. |
| **TC-12** | Regression Suite | U/R/E | Chạy toàn bộ test hiện có (`npm --prefix functions test`, `npm run test:rules`, `npm run test:e2e`). | 112/112 unit tests + toàn bộ rules/E2E tests hiện có tiếp tục PASS 100%. |
| **TC-13** | **Lỗi #5:** Spoofed Peer ID | E | Kẻ tấn công gọi PeerJS bằng `attackerPeerId` với `metadata: { callId }`; Agent gọi `authorizeIncomingPeerConnection`. | Backend từ chối `CALLER_PEER_ID_MISMATCH` **và KHÔNG set `isHandshakeClaimed=true`**; Agent đóng kết nối giả; khách hàng thật vẫn kết nối được ngay sau đó! |
| **TC-13b** | **Lỗi #5:** Caller tự claim Handshake | E | Trong cuộc gọi Inbound, Customer cố tự gọi `authorizeIncomingPeerConnection` để chiếm slot. | Backend từ chối `NOT_EXPECTED_CALLEE` (vì `uid !== expectedCalleeUid`). |
| **TC-14** | **Lỗi #4:** 1 Agent nhận 2 calls cùng lúc | E | Agent A1 đang có `currentCallId === 'call-1'`, cố gọi `acceptCustomerVoiceCall` trên `'call-2'` hoặc `initiateAgentVoiceCall`. | Transaction từ chối `AGENT_ALREADY_IN_ANOTHER_CALL`. |
| **TC-15** | Account Disabled Mid-Call | E | Admin disable tài khoản Agent/Customer giữa lúc đang gọi; client gọi `pingVoiceCallHeartbeat` hoặc `confirmVoiceCallConnected`. | Bị từ chối `ACCOUNT_DISABLED`; Agent bị disable cũng bị loại khỏi `listActiveAvailableStaffUids` ở các cuộc gọi mới. |
| **TC-16** | **Lỗi #3:** Reaper 4 trạng thái timeout | E | Seed call quá hạn ở `requested` (45s), `ringing` (45s), `accepted` (20s), `connecting` (20s), `connected` (stale 60s & max 2h) rồi gọi `executeReaperPass(db, nowMs)`. | Đổi đúng sang `expired`, `missed`, `failed` (`connection_timeout`), `ended` (`network_interrupted` / `max_duration_exceeded`), thu hồi handshake. |
| **TC-17** | One-way Audio / ICE Stall | B/E | Một đầu không có `inbound-rtp` hoặc `iceConnectionState` kẹt ở `checking` quá 20s. | Không gọi `confirmVoiceCallConnected`; Reaper/client chuyển `failed` (`connection_timeout`). |
| **TC-18** | Outbound Flow hoàn chỉnh | E | Chạy trọn luồng `initiateAgentVoiceCall` $\rightarrow$ `acceptIncomingAgentVoiceCall` $\rightarrow$ `getAgentPeerCredentials` $\rightarrow$ `authorizeIncomingPeerConnection` $\rightarrow$ `confirmVoiceCallConnected` (2 đầu) $\rightarrow$ `endVoiceCall` (kèm nhánh Customer `rejectVoiceCall`). | Cả luồng thành công và luồng Customer reject đều cập nhật đúng `status`, `endReason`, `durationSeconds`, và giải phóng `currentCallId`. |
| **TC-19** | **Lỗi #4:** Multi-Tab Session Lease | E | Tab A giữ lease (`sA`, `peerA`). Tab B gọi `acquireAgentTabSessionLease` khi rảnh (`forceTakeover=true` $\rightarrow$ `sB`, `peerB`). Sau đó Tab A cố dùng `sA` gọi `acceptCustomerVoiceCall` / `initiateAgentVoiceCall` / `authorizeIncomingPeerConnection`. | Mọi callable từ Tab A bị chặn với `AGENT_SESSION_LEASE_MISMATCH` / `AGENT_SESSION_LEASE_INVALID`. |
| **TC-19b** | **Lỗi #4:** Cấm Takeover khi đang gọi | E | Tab A đang có `currentCallId === 'call-1'`; Tab B gọi `acquireAgentTabSessionLease({ forceTakeover: true })`. | Bị chặn với `CANNOT_TAKEOVER_DURING_ACTIVE_CALL`. |
| **TC-19c** | **Lỗi #4:** Peer ID & Lease Stale | E | Agent gọi `acceptCustomerVoiceCall` với `agentPeerId` khác `activePeerId` hoặc khi `leaseExpireAt <= now`. | Bị chặn với `AGENT_PEER_ID_MISMATCH` hoặc `AGENT_SESSION_LEASE_EXPIRED`. |
| **TC-20** | **Lỗi #2:** Rules chặn `/private/handshake` | R | Customer, Agent, Manager và Admin gọi `getDoc`/`setDoc` trên `calls/{id}/private/handshake`. | Tất cả 4 role đều bị Firestore Rules từ chối (`PERMISSION_DENIED`). |
| **TC-21** | **Lỗi #8:** `getStats()` bộ đếm tích lũy cũ nhưng Delta = 0 | U/B | Mock `RTCPeerConnection.getStats()` trả về `bytesReceived: 50000, packetsReceived: 400` ở cả Mẫu 1 và Mẫu 2 (`deltaBytes = 0, deltaPackets = 0`). | `verifyLiveInboundAudio` trả `verified: false`; client KHÔNG gọi `confirmVoiceCallConnected`. |
| **TC-21b** | `getStats()` 2 đầu độc lập | E | Chỉ 1 đầu (Customer) gọi `confirmVoiceCallConnected`; Agent chưa gọi. | Call vẫn ở `'connecting'` (`customerMediaConfirmed=true, agentMediaConfirmed=false`); chỉ chuyển `'connected'` khi Agent cũng xác nhận. |
| **TC-22** | **Lỗi #3:** Reaper phân trang > 50 calls | E | Seed **120** cuộc gọi `ringing` quá hạn `expireAt` và chạy `executeReaperPass(db, nowMs)`. | Xử lý trọn vẹn 120/120 calls qua 3 trang (50+50+20), `summary.expiredOrMissed === 120`, `errorsCount === 0`. |
| **TC-23** | **Lỗi #1:** Agent không thể list toàn bộ `calls` | R | Agent A gọi `getDocs(collection(db, 'calls'))` và `getDocs(query(calls, where('status','==','ringing')))`. | Cả hai bị Firestore Rules từ chối (`PERMISSION_DENIED`). |
| **TC-24** | **Lỗi #1:** Agent A không đọc được call định tuyến riêng cho Agent B | R | Call ở trạng thái `ringing` với `eligibleAgentUids: ['agent-B']`. Agent A thử `getDoc(call)` và `getDocs(query(..., array-contains 'agent-B'))`. | Bị Firestore Rules từ chối (`PERMISSION_DENIED`); Agent B query `array-contains 'agent-B'` thành công. |
| **TC-24b** | **Lỗi #1:** Agent khác mất quyền đọc sau khi Call `accepted` | R | Call từng `broadcast` `[A1, A2]`; A1 nhận cuộc gọi (`eligibleAgentUids = []`, `assignedAgentId = A1`). A2 thử `getDoc(call)`. | A2 bị từ chối (`PERMISSION_DENIED`); A1 đọc thành công. |
| **TC-25** | **Lỗi #2:** `customerPeerId` chỉ lưu ở `/private/handshake` | E | Sau `requestCustomerVoiceCall`, đọc trực tiếp document `calls/{id}` và `calls/{id}/private/handshake` bằng Admin SDK. | `calls/{id}` KHÔNG chứa trường `customerPeerId`/`agentPeerId`; `private/handshake` chứa `customerPeerId`. |
| **TC-25b** | **Lỗi #2:** Transaction đọc Peer ID từ `/private/handshake` | E | Xóa/làm rỗng `customerPeerId` trong `private/handshake` (dù nhét trường giả vào public doc) rồi gọi `acceptCustomerVoiceCall`. | Transaction thất bại với `CUSTOMER_PEER_ID_MISSING` — chứng minh transaction không hề đọc từ public doc. |
| **TC-26** | **Lỗi #5:** 2 PeerJS connections cùng claim 1 `callId` | E | Gửi đồng thời `Promise.all([authorizeIncomingPeerConnection(conn1), authorizeIncomingPeerConnection(conn2)])` với cùng `callId` & `callerPeerId`. | Đúng **1** request trả `{ authorized: true }`; request còn lại nhận `HANDSHAKE_ALREADY_CLAIMED` (hoặc `CALL_NOT_AWAITING_HANDSHAKE`). |
| **TC-26b** | **Lỗi #5:** Handshake hết hạn / đã thu hồi không thể replay | E | Gọi `authorizeIncomingPeerConnection` sau khi `handshake.expireAt <= now` hoặc sau `endVoiceCall` (`isRevoked === true`). | Bị từ chối `HANDSHAKE_EXPIRED_OR_REVOKED` / `CALL_NOT_AWAITING_HANDSHAKE`. |
| **TC-27** | **Lỗi #3:** Reaper không xóa `currentCallId` của cuộc gọi mới | E | Seed `call-OLD` (`assignedAgentId: A1`, quá hạn) VÀ `agent_call_status/A1` đang giữ `currentCallId: 'call-NEW'`. Chạy `executeReaperPass`. | `call-OLD` chuyển `missed`/`failed`, nhưng `agent_call_status/A1.currentCallId` **vẫn giữ nguyên `'call-NEW'`**! |
| **TC-28** | **Lỗi #3:** Reaper không ghi đè `connecting` call vừa gia hạn/chuyển `connected` | E | Seed `call-1` có `handshakeExpireAt` còn hạn (hoặc vừa chuyển `connected` ngay trước khi transaction Reaper chạy). | Reaper re-check trong transaction và bỏ qua (`mutated = false`), không ghi đè sang `failed`. |
| **TC-29** | **Lỗi #3:** Reaper chạy chồng chéo song song (Idempotency) | E | Chạy đồng thời `Promise.all([executeReaperPass(db, nowMs), executeReaperPass(db, nowMs)])` trên cùng tập 20 calls quá hạn. | Không lỗi transaction chưa bắt, tổng `expiredOrMissed` của cả 2 lần cộng lại đúng bằng 20 (không double-transition). |
| **TC-30** | Kiểm thử WebRTC 2 trình duyệt thực tế | W | 2 tài khoản (Agent + Customer) trên 2 browser context độc lập (Chrome chuẩn + Incognito) cùng mạng LAN/Wi-Fi. | Gọi đi/gọi đến, mute/unmute, xác nhận nghe được 2 chiều, đóng cuộc gọi tắt đèn mic. *(Ghi rõ phạm vi LAN/Wi-Fi STUN-only; chưa kiểm chứng 4G Symmetric NAT cho tới khi tích hợp TURN.)* |

---

## 13. CÁC RỦI RO & GIỚI HẠN CÒN TỒN TẠI

1. **Giới hạn độ tin cậy của PeerJS Cloud (`0.peerjs.com`) trong Demo:** Máy chủ miễn phí công khai có thể bị giới hạn kết nối hoặc chập chờn; cần tự host PeerServer cho môi trường Production (theo D4).
2. **Giới hạn NAT traversal khi chỉ dùng STUN (Demo):** Không thể xuyên qua Symmetric NAT (4G/5G CGNAT) hoặc tường lửa chặn UDP cho đến khi bổ sung TURN over TLS 443 với credential ngắn hạn.
3. **Background Tab Throttling trên trình duyệt:** Dù đã đồng bộ `SESSION_LEASE_TTL_MS = 75s` (> mức throttle 60s của Chrome/Edge) kết hợp `visibilitychange`, nếu hệ điều hành đưa máy tính vào chế độ ngủ (Sleep/Suspend) hoặc trình duyệt đóng băng hoàn toàn tab (Tab Discard), lease sẽ hết hạn sau 75s và Agent cần mở lại tab để tái cấp lease.
4. **Hiệu năng Fallback 15s khi dùng Cloud Scheduler 1 phút (D2 vs D3):**
   - **Rủi ro nhất quán cần nêu thẳng thắn:** Cloud Scheduler của GCP có độ phân giải tối thiểu là **1 phút (`every 1 minutes`)** — không thể chạy cron mỗi 5 giây. Do đó, nếu chỉ dựa vào `cleanupStaleVoiceCalls` (1 phút/lần), thời điểm chuyển fallback `direct -> broadcast` sau 15s thực tế có thể trễ từ 15s đến 60s!
   - **Biện pháp giảm thiểu ở Stage 1/2 (không cần dịch vụ ngoài):** Client Customer đang chờ ở trạng thái `ringing (direct)` đặt timer đúng **15 giây**; khi chạm mốc 15s mà cuộc gọi vẫn là `ringing (direct)`, Customer gọi callable nhẹ `triggerDirectRoutingFallback({ callId })` — backend chạy đúng transaction re-check `routingExpireAt <= now` để chuyển ngay sang `broadcast` ở đúng giây thứ 15! Cloud Scheduler Reaper đóng vai trò dự phòng khi client mất kết nối.
5. **Xác nhận media phụ thuộc báo cáo từ 2 client:** Backend không trực tiếp quan sát luồng RTP; hai client độc lập cùng báo cáo `deltaBytes > 0` làm giảm mạnh nguy cơ sai lệch so với kiểm tra 1 phía, nhưng không thể phát hiện lỗi phần cứng loa/tai nghe ở phía người dùng.
6. **Chi phí Blaze Plan:** Bắt buộc kích hoạt Blaze khi deploy Cloud Functions v2 / Cloud Scheduler lên Firebase Cloud.

---

## 14. BẢNG TỰ ĐÁNH GIÁ TRUNG THỰC (PASS / FAIL / NOT VERIFIED)

> **Nguyên tắc đánh giá:** Chỉ đánh **PASS (Thiết kế)** khi có đầy đủ bằng chứng (schema, rules, mã transaction/logic cụ thể, test case) ngay trong tài liệu này. Mọi hạng mục đòi hỏi thực thi trên Emulator, trình duyệt hoặc mạng thật đều được đánh dấu trung thực là **NOT VERIFIED** cho tới Stage 1–4.

| # | Yêu cầu Stage 0.5.2 | Đánh giá Thiết kế (Doc) | Đánh giá Thực thi (Runtime) | Bằng chứng / Lý do |
| :---: | :--- | :---: | :---: | :--- |
| 1 | Sửa Firestore Rules: bỏ `isAgent()` list toàn bộ, phân tách `get`/`list`, hàng đợi `eligibleAgentUids`, khóa `/private` | **PASS** | **NOT VERIFIED** | Mục 5.1 & 5.2 đã xóa `isAgent()` trần và chứng minh 11 truy vấn; cần chạy `@firebase/rules-unit-testing` ở Stage 1 (TC-20, TC-23, TC-24, TC-24b). |
| 2 | Private Handshake: `customerPeerId` tạo trong `/private/handshake`; `acceptCustomerVoiceCall` đọc từ private doc; bổ sung `getAgentPeerCredentials` | **PASS** | **NOT VERIFIED** | Mục 3.2, 6.1, 6.2, 6.4 chứng minh public schema không có Peer ID và transaction đọc `handshakeSnap`; cần kiểm thử Emulator ở Stage 1 (TC-25, TC-25b). |
| 3 | Session Lease: 1 PeerJS/ca trực, đăng ký sau `open`, kiểm tra `activeSessionId` + `activePeerId` + `leaseExpireAt` trong transaction, cấm takeover khi active call, đồng bộ 20s/75s | **PASS** | **NOT VERIFIED** | Mục 6.2, 6.4, 6.5 & Mục 7; cần kiểm thử Emulator ở Stage 1 (TC-19, TC-19b, TC-19c). |
| 4 | Zero-Trust Handshake: bỏ `handshakeToken` khỏi PeerJS metadata; thêm `authorizeIncomingPeerConnection` claim 1 lần trước `answer()` | **PASS** | **NOT VERIFIED** | Mục 4 & Mục 6.5 chứng minh metadata chỉ có `{ callId }` và transaction khóa `isHandshakeClaimed=true` trước `answer()`; cần test Emulator ở Stage 1 (TC-13, TC-13b, TC-26, TC-26b). |
| 5 | Scheduled Reaper: all reads before writes, recheck điều kiện trong tx, chỉ xóa `currentCallId` khi `=== callId`, phân trang >50, tách `executeReaperPass(db)` | **PASS** | **NOT VERIFIED** | Mục 9.2 đã sửa triệt để lỗi read-after-write, bổ sung đủ 5 nhánh (gồm `accepted`/`connecting`/`connected` & D2 fallback) và phân trang 50/lần; cần test Emulator ở Stage 1 (TC-16, TC-22, TC-27, TC-28, TC-29). |
| 6 | WebRTC Media Verification: 2 mẫu `getStats()` tính delta, xác nhận 2 đầu, đối soát trực tiếp `peerjs@1.5.5` typings & runtime | **PASS** | **NOT VERIFIED** | Đã kiểm tra trực tiếp `peerjs@1.5.5/dist/types.d.ts` & `dist/bundler.mjs` (Mục 10.1), thuật toán delta ở Mục 10.2; cần test Browser/WebRTC ở Stage 2–4 (TC-17, TC-21, TC-30). |
| 7 | State Machine chuẩn hóa: định nghĩa `requested -> ringing`, reject/fallback D2, đồng bộ Inbound/Outbound & `endReason` | **PASS** | **NOT VERIFIED** | Mục 8.1, 8.2, 8.3 & ghi nhận rủi ro độ phân giải 1 phút của Cloud Scheduler kèm giải pháp `triggerDirectRoutingFallback` ở Mục 13.4. |
| 8 | Bảo toàn nguyên trạng source code, package và `firestore.rules` trong Stage 0.5.2 | **PASS** | **PASS** | Xác minh bằng `git diff` / `git status`: 0 file source code, 0 package, 0 dòng `firestore.rules` bị thay đổi. |
| 9 | Kết nối WebRTC âm thanh 2 chiều ngoài Internet / 4G Symmetric NAT | **NOT VERIFIED** | **NOT VERIFIED** | Chưa cài PeerJS, chưa triển khai code và chưa cấu hình TURN production. |

---

> [!IMPORTANT]
> **TRẠNG THÁI DỪNG CHỜ PHÊ DUYỆT:**  
> Tài liệu `NEXUSCRM_AI_PEERJS_STAGE_0_5_2.md` đã khắc phục đầy đủ cả 5 lỗi từ phản hồi thẩm định cùng 4 lỗi kỹ thuật bổ sung phát hiện trong quá trình kiểm tra sâu. Toàn bộ source code dự án NexusCRM AI vẫn nguyên vẹn 100%.  
> **Dừng tại đây và chờ phê duyệt chính thức của bạn trước khi bắt đầu Stage 1 (Backend Authorization, Rules, Indexes & Emulator Tests).**
