# NEXUSCRM AI – STAGE 0.5.4: RUNTIME BLOCKER CLOSURE AUDIT

> **Trạng thái tài liệu:** KIỂM ĐỊNH ĐÓNG TOÀN BỘ BLOCKER VẬN HÀNH & BẢO MẬT TRƯỚC STAGE 1 (STAGE 0.5.4 — CHỈ ĐỌC SOURCE CODE VÀ CẬP NHẬT TÀI LIỆU; TUYỆT ĐỐI KHÔNG SỬA SOURCE CODE, KHÔNG CÀI/NÂNG CẤP PACKAGE, KHÔNG SỬA `firestore.rules` HAY `firestore.indexes.json`, KHÔNG DEPLOY, KHÔNG TRIỂN KHAI STAGE 1)  
> **Dự án:** NexusCRM AI (`d:\testcrm`)  
> **Kiến trúc giữ nguyên:** React 19 + TypeScript + Vite + Tailwind CSS + Firebase Auth + Cloud Firestore + Cloud Functions v2 + PeerJS (`1.5.5`) + WebRTC  
> **Quyết định nghiệp vụ đã thông qua (D1–D4):**
> - **D1:** Customer bắt buộc gọi từ **Ticket** hoặc **Conversation (Chat)** hiện có (input schema **strict XOR**: chỉ `ticketId` hoặc `conversationId`, cấm client gửi `customerId`).
> - **D2:** Ưu tiên Agent phụ trách **15 giây** (`routingState = 'direct'`); offline hoặc từ chối thì **fallback ngay**; quá 15 giây thì **broadcast** cho Agent đủ điều kiện; tuyệt đối không giữ Agent offline/đã từ chối trong `eligibleAgentUids`.
> - **D3:** Dev/Test chạy hàm lõi nội bộ trên Firebase Emulator; Production dùng Cloud Tasks (`onTaskDispatched`) cho mốc 15s/45s và Cloud Scheduler (`onSchedule`) cho reconciliation/cleanup.
> - **D4:** Demo dùng PeerJS Cloud (`0.peerjs.com`, cấu hình qua biến môi trường); Production đánh giá Self-hosted PeerServer và tích hợp TURN over TLS 443 cấp credential ngắn hạn.

---

## MỤC LỤC
1. [Bằng Chứng Kiểm Tra Trực Tiếp Từ Source Code & SDK (`PASS – VERIFIED`)](#1-bằng-chứng-kiểm-tra-trực-tiếp-từ-source-code--sdk)
2. [Phân Tích & Khắc Phục Đủ 9 Nhóm Blocker Vận Hành (`#1` $\rightarrow$ `#9`)](#2-phân-tích--khắc-phục-đủ-9-nhóm-blocker-vận-hành)
3. [Firestore Data Schema (3-Tier Isolation) & Security Rules Hoàn Chỉnh](#3-firestore-data-schema-3-tier-isolation--security-rules-hoàn-chỉnh)
4. [Danh Mục Endpoints Tách Biệt & Callable Contracts Đầy Đủ](#4-danh-mục-endpoints-tách-biệt--callable-contracts-đầy-đủ)
5. [Transaction Read/Write Ordering Chi Tiết (All Reads Before Writes)](#5-transaction-readwrite-ordering-chi-tiết-all-reads-before-writes)
6. [State Machine Hợp Nhất & Thuật Toán `getStats()`](#6-state-machine-hợp-nhất--thuật-toán-getstats)
7. [Cloud Tasks Delayed Execution, Post-Commit Dispatcher & Reaper 9 Nhánh](#7-cloud-tasks-delayed-execution-post-commit-dispatcher--reaper-9-nhánh)
8. [Index Manifest Cuối Cùng (Giữ Nguyên 14 Index Cũ + Bổ Sung 14 Index Mới)](#8-index-manifest-cuối-cùng)
9. [Test Plan Đầy Đủ (53 Test Cases — Bổ Sung `TC-46` $\rightarrow$ `TC-53`)](#9-test-plan-đầy-đủ-53-test-cases)
10. [Bảng Evidence Trung Thực, Blocker Còn Lại & Phạm Vi Stage 1](#10-bảng-evidence-trung-thực-blocker-còn-lại--phạm-vi-stage-1)

---

## 1. BẰNG CHỨNG KIỂM TRA TRỰC TIẾP TỪ SOURCE CODE & SDK

Mọi dòng dưới đây được đọc trực tiếp từ `d:\testcrm` và `node_modules` / npm registry ở chế độ chỉ đọc:

| Thành phần đã kiểm tra | Sự thật ghi nhận trực tiếp | Trạng thái |
| :--- | :--- | :---: |
| `functions/src/shared/auth.ts` | `requireActiveProfile` kiểm tra song song `getAuth().getUser(uid)` (`disabled !== true`) và `users/{uid}` (`exists`, `isActive === true`, email khớp Auth). | **PASS – VERIFIED** |
| `functions/src/shared/access.ts` | `assertTicketAccess` (agent: `assignedAgentId == uid \|\| null`); `assertConversationAccess` (agent: `assignedAgentId == uid \|\| null \|\| status == 'waiting_agent'`). | **PASS – VERIFIED** |
| `functions/src/tickets/assignTicket.ts` & `functions/src/shared/audit.ts` | Agent chỉ tự nhận ticket `assignedAgentId == null`; `buildTicketEvent(type, actorUid, fromValue, toValue)` trả object thuần dùng được trong transaction. | **PASS – VERIFIED** |
| `functions/src/ai/requestAssistantHandoff.ts` (L163–168) | Đã dùng pattern ghi `tickets/{id}/events` ngay trong `db.runTransaction` và wrap `enforceRateLimit` sang `HttpsError('resource-exhausted', 'RATE_LIMIT_EXCEEDED')`. | **PASS – VERIFIED** |
| `functions/src/shared/ticketDomain.ts` (L103–116) | `TicketEventRecord['type']` có `'assigned'`, chưa có `'voice_call_completed'` $\rightarrow$ Stage 1 cần bổ sung vào union type này. | **PASS – VERIFIED** |
| `functions/src/users/provisionUser.ts` | Dùng `import { logger } from 'firebase-functions'`. Không có ràng buộc duy nhất 1-1 giữa `customerId` và `uid` (một khách hàng B2B có thể có nhiều user Portal chung `customerId`). | **PASS – VERIFIED** |
| `functions/node_modules/firebase-functions/package.json` (`7.4.0`) & `firebase-admin/package.json` (`13.5.0`) | `firebase-functions@7.4.0` xuất khẩu sẵn `./v2/scheduler` (`onSchedule`) **và `./v2/tasks` (`onTaskDispatched`)**; `firebase-admin@13.5.0` xuất khẩu sẵn `./functions` (`getFunctions().taskQueue`). **Không cần cài thêm thư viện Cloud Tasks ngoài.** | **PASS – VERIFIED** |
| `git grep -n "private" firestore.rules functions/src src/` | Trả về **0 kết quả** (chưa có collection `private` nào trong repo), nhưng tên `private` quá chung cho `collectionGroup` về dài hạn $\rightarrow$ đổi sang tên miền riêng **`call_handshakes`**. | **PASS – VERIFIED** |
| `firestore.indexes.json` | Hiện có **14 composite indexes**: `conversations` (4), `messages` (1), `tickets` (9). Giữ nguyên toàn bộ 14 index này. | **PASS – VERIFIED** |
| `peerjs@1.5.5` (`dist/types.d.ts`, `dist/bundler.mjs`) | `MediaConnection` kế thừa `BaseConnection` có `peerConnection: RTCPeerConnection` và `iceStateChanged`; ở runtime `peerConnection` là `undefined` trước `.answer()` và `null` trong `cleanup()`. | **PASS – VERIFIED** |
| `git diff` workspace | 0 thay đổi trong `src/`, `functions/src/`, `firestore.rules`, `firestore.indexes.json`, `package.json`, `functions/package.json`. | **PASS – VERIFIED** |

---

## 2. PHÂN TÍCH & KHẮC PHỤC ĐỦ 9 NHÓM BLOCKER VẬN HÀNH

### Lỗi #1: Customer Data Isolation (UID nội bộ & Chính sách truy cập theo `customerUid` vs Tổ chức)
- **Lỗi phát hiện & Điều kiện tái hiện:**
  1. Ở Stage 0.5.3, `/calls/{callId}` vẫn chứa `assignedAgentId`, `contextSnapshot.originalAssignedAgentId` và `endedByUid` $\rightarrow$ Customer mở DevTools đọc snapshot là thấy ngay Firebase Auth UID của nhân viên hỗ trợ.
  2. Firestore Security Rules **chỉ phân quyền ở mức document, không hỗ trợ ẩn/che riêng từng field** bên trong document đã cho phép đọc.
  3. Theo kiểm tra `provisionUser.ts`, một tổ chức B2B (`customerId`) có thể có nhiều tài khoản Portal (`uid-1`, `uid-2`). Nếu Rule của `/calls/{callId}` chỉ kiểm tra `resource.data.customerId == userCustomerId()`, thì `uid-2` sẽ đọc nhầm cuộc gọi thoại 1-1 riêng tư của `uid-1` và làm nhiễu UI đổ chuông.
- **Thiết kế sửa chuẩn hóa:**
  1. **Chính sách truy cập tường minh cho cuộc gọi thoại:**
     - Ticket/Conversation/Customer vẫn giữ chính sách **theo tổ chức (`customerId`)** như `firestore.rules` hiện hữu.
     - **Cuộc gọi thoại 1-1 (`/calls/{callId}`) áp dụng chính sách nghiêm ngặt theo cá nhân người tham gia (`customerUid == request.auth.uid && customerId == userCustomerId()`):** chỉ đúng tài khoản Customer tạo/nhận cuộc gọi mới đọc được `/calls/{callId}` (ngay cả người khác cùng tổ chức `customerId` cũng không thấy phiên thoại đang diễn ra của đồng nghiệp).
  2. **Loại bỏ 100% Staff UID khỏi `/calls/{callId}`:**
     - Xóa hoàn toàn: `assignedAgentId`, `originalAssignedAgentId`, `priorityAgentId`, `eligibleAgentUids`, `rejectedByAgentUids`, `endedByUid`.
     - Chỉ giữ các trường an toàn cho UI Customer: `customerUid`, `customerId`, `customerDisplayName`, `ticketId`, `conversationId`, `customerContext` (`{ contextType, ticketNumber?, subject?, category?, priority?, status?, channel? }` — 0 Staff UID), `assignedAgentDisplayName` (chỉ tên hiển thị, 0 UID), `endedByRole: 'customer' | 'staff' | 'system' | null`.
  3. **Tách toàn bộ Staff UID & Staff Call View sang `/call_routing/{callId}` (Customer `DENY ALL`):** Agent chỉ đọc `/call_routing/{callId}` (không cần đọc `/calls/{callId}`); mọi transaction cập nhật đồng bộ cả 2 document.
- **Test chứng minh:** `TC-03a`, `TC-03b`, **`TC-51`**.
- **Trạng thái:** **`DESIGN SPECIFIED`**.

---

### Lỗi #2: Production 15-Second Fallback (Cloud Tasks Delayed Execution vs Scheduler 1 phút)
- **Lỗi phát hiện & Điều kiện tái hiện:**
  - Mốc ưu tiên direct là **15 giây**, hạn cuộc gọi là **45 giây**, nhưng Cloud Scheduler (`onSchedule`) có độ phân giải tối thiểu **1 phút (`every 1 minutes`)**.
  - Nếu Customer tắt trình duyệt ở giây thứ 2 (nên timer client 15s không bắn `triggerDirectRoutingFallback`), cuộc gọi có thể bị kẹt ở `direct` suốt 45 giây mà không bao giờ broadcast sang Agent B!
- **Thiết kế sửa chuẩn hóa (Kiến trúc 3 tầng thời gian chính xác):**
  1. **Đường thực thi máy chủ chính xác trên Production — Firebase Task Queue / Cloud Tasks (`firebase-functions/v2/tasks` + `firebase-admin/functions`, ĐÃ XÁC MINH CÓ SẴN TRONG SDK):**
     - Khi `requestCustomerVoiceCall` tạo cuộc gọi `direct`: sau commit transaction, enqueue tác vụ **`handleDirectRoutingTimeout`** với `{ scheduleDelaySeconds: 15, dispatchDeadlineSeconds: 30 }` (payload `{ callId }`) và **`handleCallExpiryTimeout`** với `{ scheduleDelaySeconds: 45 }`. Khi tạo ở trạng thái `broadcast` hoặc `queued`: enqueue **`handleCallExpiryTimeout`** với `{ scheduleDelaySeconds: 45 }`.
     - Khi `initiateAgentVoiceCall` tạo cuộc gọi outbound `ringing`: enqueue **`handleCallExpiryTimeout`** với `{ scheduleDelaySeconds: 45 }`.
  2. **Đường kích hoạt nhanh phía Client (Fast-path, KHÔNG phải cơ chế duy nhất):**
     - Customer timer 15s gọi `triggerDirectRoutingFallback({ callId })` để rút ngắn độ trễ mạng nếu task queue trễ nhẹ; backend transaction luôn recheck `routingExpireAt <= nowMs`.
  3. **Reconciliation & Cleanup dự phòng (Scheduler / Reaper):**
     - `cleanupStaleVoiceCalls` (`onSchedule('every 1 minutes')`) chạy `executeReaperPass(db)` để quét đối soát mọi cuộc gọi bị sót nếu enqueue Cloud Tasks thất bại, đồng thời xử lý heartbeat stale, handshake timeout, lease stale và dọn `call_handshakes`.
  4. **Idempotency, Retry, Cancellation & Transaction Recheck:**
     - **Cancellation an toàn không cần xóa task:** Khi call được accept/reject/end sớm hơn 15s/45s, ta không phụ thuộc vào việc hủy task trên hàng đợi; khi task bắn tới, lõi `executeDirectRoutingFallback(db, callId)` / `executeCallExpiryCheck(db, callId)` chạy ACID transaction, re-read `call` & `routing` và **no-op sạch sẽ** (`mutated = false`) nếu trạng thái không còn khớp hoặc chưa tới mốc thời gian!
     - **Retry:** Cấu hình `retryConfig: { maxAttempts: 3, minBackoffSeconds: 2 }` an toàn tuyệt đối nhờ tính idempotent của transaction recheck.
     - **Môi trường Emulator (trung thực):** Firebase Functions Emulator không chạy Cloud Tasks scheduler thực theo delay wall-clock $\rightarrow$ tách lõi `executeDirectRoutingFallback(db, callId, nowMs?)` và `executeCallExpiryCheck(db, callId, nowMs?)` để Emulator tests gọi trực tiếp xác minh hành vi; nếu `taskQueue().enqueue()` chạy trong Emulator mode (`process.env.FUNCTIONS_EMULATOR === 'true'`), bỏ qua enqueue GCP thực và log debug rõ ràng.
- **Test chứng minh:** `TC-37`, `TC-38`.
- **Trạng thái:** **`DESIGN SPECIFIED`** *(triển khai Cloud Tasks thực tế trên GCP Blaze Plan: `NOT VERIFIED`)*.

---

### Lỗi #3: Immediate Dispatch Race (`requestCustomerVoiceCall` vs `setAgentCallAvailability(true)`) & Broadcast Semantics
- **Lỗi phát hiện & Điều kiện tái hiện:**
  - Tại `t = 0ms`: `requestCustomerVoiceCall` gọi `listActiveAvailableStaffUids` thấy `[]` (Agent A chưa bật xong).
  - Tại `t = 5ms`: Agent A chạy `setAgentCallAvailability(true)` commit `isAcceptingCalls = true`, rồi query `call_routing` thấy 0 cuộc gọi `queued` (vì call chưa commit).
  - Tại `t = 10ms`: `requestCustomerVoiceCall` commit call ở `status = 'requested'`, `routingStatus = 'queued'`, `eligibleAgentUids = []`.
  - **Kết quả:** Cả Agent A online lẫn Call queued đều tồn tại nhưng **bị bỏ sót nhau** cho đến tận vòng Reaper sau!
- **Thiết kế sửa chuẩn hóa (Symmetric Post-Commit Reconciling Dispatcher — nguyên lý Dekker Store-Load):**
  1. **Mọi actor đều tuân theo thứ tự `(1) COMMIT trạng thái của mình -> (2) RE-QUERY phía đối diện -> (3) TRANSACTIONAL DISPATCH`:**
     - **Phía Call (`requestCustomerVoiceCall`):** Nếu transaction vừa tạo call ở `requested`/`queued`, **NGAY SAU KHI TRANSACTION COMMIT** phải gọi `dispatchSingleCallIfQueued(db, callId)` — hàm này query lại `listActiveAvailableStaffUids(db, Date.now())` (sau khi call đã hiển thị trong DB); nếu thấy Agent A vừa bật trực, lập tức chạy transaction chuyển `requested/queued -> ringing/broadcast`!
     - **Phía Agent (`setAgentCallAvailability(true)`):** Sau khi transaction commit `isAcceptingCalls = true`, **NGAY LẬP TỨC** gọi `dispatchCallsForNewlyAvailableAgent(db, profile.uid, sessionId)` — hàm này query `call_routing` theo 2 truy vấn phân trang nhỏ (tối đa 20 cuộc gọi cũ nhất còn hạn `expireAt > now`):
       - (a) `routingStatus == 'queued' && expireAt > now` $\rightarrow$ đẩy ngay `requested -> ringing` (`broadcast`).
       - (b) `routingStatus == 'ringing' && routingState == 'broadcast' && expireAt > now` $\rightarrow$ bổ sung `profile.uid` vào `eligibleAgentUids` (nếu chưa có, không thuộc `rejectedByAgentUids`, và `eligibleAgentUids.length < MAX_BROADCAST_ELIGIBLE_AGENTS`).
     - **Chứng minh loại trừ race:** Bất kể `requestCustomerVoiceCall` hay `setAgentCallAvailability(true)` commit sau, tiến trình commit **SAU** luôn quan sát được bản ghi đã commit của tiến trình **TRƯỚC** trong bước re-query hậu commit và dispatch ngay lập tức!
  2. **Kiểm tra trạng thái Agent tại đúng thời điểm ghi `eligibleAgentUids` & Xử lý Agent đã bận:**
     - Trong `dispatchCallsForNewlyAvailableAgent` (1 Agent cụ thể): **đọc lại `agent_call_status/{agentUid}` bên trong transaction dispatch** để chắc chắn Agent vẫn `isAcceptingCalls === true && currentCallId === null && activeSessionId === sessionId && leaseExpireAt > now` tại thời điểm ghi vào `eligibleAgentUids`!
     - Trong `dispatchSingleCallIfQueued` / `broadcast` nhiều Agent: phân trang `listActiveAvailableStaffUids` (100/trang, order `leaseExpireAt desc`, chunked `db.getAll` kiểm tra `users.isActive === true`, giới hạn cứng **`MAX_BROADCAST_ELIGIBLE_AGENTS = 500`** kèm `logger.warn` khi chạm cap). Nếu 1 Agent bận sau thời điểm query vài mili-giây, `acceptCustomerVoiceCall` vẫn đọc lại `agent_call_status` trong transaction và chặn 100% (`AGENT_ALREADY_IN_ANOTHER_CALL`).
- **Test chứng minh:** **`TC-46`** (Dispatch race), **`TC-47`** (Broadcast race & Agent vừa bận), `TC-08c`, `TC-44`.
- **Trạng thái:** **`DESIGN SPECIFIED`**.

---

### Lỗi #4: Transaction TOCTOU (Ticket / Conversation thay đổi giữa Pre-check và Transaction)
- **Lỗi phát hiện & Điều kiện tái hiện:**
  - Nếu chỉ gọi `assertTicketAccess(profile, ticketId)` / `assertConversationAccess(profile, conversationId)` trước `db.runTransaction(...)`, thì trong khoảng giữa pre-check và lúc transaction commit, một Manager có thể vừa đóng Ticket (`status = 'closed'`) hoặc chuyển Ticket từ Agent A sang Agent B (`assignedAgentId = B`). Call tạo ra sẽ mang `priorityAgentId` sai, `contextSnapshot` cũ, hoặc gắn vào Ticket đã đóng!
- **Thiết kế sửa chuẩn hóa:**
  - Trong **CẢ `requestCustomerVoiceCall` VÀ `initiateAgentVoiceCall`**, di chuyển việc đọc & xác minh `ticketRef` (hoặc `convRef`) và document liên kết (`linkedConvRef` / `linkedTicketRef`) **VÀO TRONG `READ PHASE` CỦA `db.runTransaction`**:
    1. Đọc lại `freshTicketSnap` (hoặc `freshConvSnap`) bên trong transaction.
    2. Xác minh ngay trên `freshDoc`: tồn tại, `customerId` khớp (Customer: `freshDoc.customerId === requireCustomerId(profile)`; Outbound Staff: kiểm tra scope `assignedAgentId == uid || null` / `waiting_agent` ngay trong tx), `freshDoc.status !== 'closed'`.
    3. Lấy `freshPriorityAgentId = freshDoc.assignedAgentId` trực tiếp từ `freshDoc`. Nếu `freshPriorityAgentId !== null` và `requestCustomerVoiceCall` là inbound, đọc thêm `agent_call_status/{freshPriorityAgentId}` và `users/{freshPriorityAgentId}` ngay trong `READ PHASE` để quyết định chính xác có đổ chuông `direct` cho `freshPriorityAgentId` hay fallback `broadcast` ngay!
    4. Xây dựng `customerContext` và `staffContext` **100% từ `freshDoc` vừa đọc trong transaction** — tuyệt đối không dùng snapshot đọc ngoài transaction!
- **Test chứng minh:** **`TC-48`** (Context TOCTOU: Ticket đổi `status = 'closed'` hoặc đổi `assignedAgentId` trước khi transaction commit).
- **Trạng thái:** **`DESIGN SPECIFIED`**.

---

### Lỗi #5: Lazy Cleanup & Dual Locks (`customer_call_status` + `agent_call_status` + Missing Call Doc)
- **Lỗi phát hiện & Điều kiện tái hiện:**
  - Agent A tạo Outbound call `'call-OUT'` khóa cả `customer_call_status/C.activeCallId = 'call-OUT'` và `agent_call_status/A.currentCallId = 'call-OUT'`.
  - `'call-OUT'` quá hạn 45s (Reaper chưa kịp chạy). Customer C bấm gọi mới (`requestCustomerVoiceCall`) $\rightarrow$ lazy cleanup ở bản 0.5.3 chỉ đóng `'call-OUT'` và ghi đè `customer_call_status/C = 'call-NEW'` **nhưng quên giải phóng `agent_call_status/A.currentCallId`**, làm Agent A bị treo bận oan!
  - Ngoài ra, nếu `activeCallId` hoặc `currentCallId` trỏ tới 1 call document đã bị xóa (`!existingCallSnap.exists`), hệ thống cần tự phục hồi lock an toàn mà không chạm vào lock của call mới.
- **Thiết kế sửa chuẩn hóa (Symmetric Conditional Dual-Lock Lazy Cleanup):**
  - Áp dụng đồng nhất trong `READ PHASE` của cả **`requestCustomerVoiceCall`** (kiểm tra `customerLock.activeCallId`) và **`initiateAgentVoiceCall`** (kiểm tra **cả** `agentStatus.currentCallId` của Agent gọi **và** `customerLock.activeCallId` của Customer đích):
    1. Nếu lock đang trỏ tới `oldCallId !== null`: đọc `oldCallSnap`, `oldRoutingSnap`, `oldHandshakeSnap` trong `READ PHASE`.
    2. **Trường hợp `!oldCallSnap.exists` (missing/stale doc):** Coi là lock mồ côi an toàn để ghi đè sang `newCallId` trên chính lock đang xét; nếu `oldRoutingSnap.exists` có `oldAgentId` (hoặc `oldCustomerUid`), đọc thêm lock phía kia và **chỉ set `null` nếu phía kia vẫn trỏ đúng `oldCallId`**.
    3. **Trường hợp `oldCallSnap.exists`:**
       - Nếu đã terminal (`ended`/`rejected`/`missed`/`expired`/`failed`) $\rightarrow$ được phép ghi đè lock sang `newCallId` (không mutate `oldCall`).
       - Nếu `status in ['requested','ringing'] && expireAt <= nowMs` (quá hạn 45s chưa được Reaper dọn) $\rightarrow$ lấy `oldAssignedAgentId = oldRoutingSnap.data()?.assignedAgentId ?? null` và `oldCustomerUid = oldCallSnap.data()?.customerUid ?? null`; đọc `oldAgentStatusSnap` (và `oldCustomerLockSnap` nếu khác lock hiện tại) **trong `READ PHASE` trước mọi write**!
       - Trong `WRITE PHASE`: đóng `oldCall` (`missed`/`expired`, `endReason='timeout'`), đóng `oldRouting` (`eligibleAgentUids=[]`), scrub `oldHandshake` (`ttlDeleteAt=+24h`), **VÀ giải phóng có điều kiện lock phía đối diện CHỈ KHI `=== oldCallId`** (`oldAgentSnap.data()?.currentCallId === oldCallId` / `oldCustomerSnap.data()?.activeCallId === oldCallId`)!
       - Nếu `oldCall` vẫn còn sống $\rightarrow$ từ chối `ACTIVE_CALL_EXISTS` / `CUSTOMER_ALREADY_IN_CALL` / `AGENT_ALREADY_IN_ANOTHER_CALL`.
- **Test chứng minh:** **`TC-49`** (Outbound expired lazy cleanup giải phóng cả Agent lock cũ + không xóa lock nếu Agent đã có `call-NEW` + xử lý missing call doc), `TC-39`, `TC-40`, `TC-40b`.
- **Trạng thái:** **`DESIGN SPECIFIED`**.

---

### Lỗi #6: Caller Identity Binding (`authorizeOutgoingPeerCall` + Peer ID Anti-Reuse)
- **Lỗi phát hiện & Điều kiện tái hiện:** Peer ID chỉ là định danh trung gian (brokering identifier) của PeerJS, không chứng minh Firebase Auth UID. Nếu không có bước xác thực Caller bằng Firebase Auth ngay trước `peer.call()`, Caller bị disable sau khi tạo call hoặc một Peer bị lộ/tái sử dụng vẫn có thể kích hoạt `peer.on('call')` phía Callee.
- **Thiết kế sửa chuẩn hóa:**
  1. **Chống tái sử dụng Peer ID:** Transaction kiểm tra `used_customer_peer_ids/{customerPeerId}` (mỗi call Customer phải dùng Peer ID mới) và `used_agent_peer_ids/{activePeerId}` (mỗi session Agent dùng Peer ID riêng); trùng $\rightarrow$ `PEER_ID_ALREADY_USED`.
  2. **Bước 1 — `authorizeOutgoingPeerCall({ callId, attemptId, callerPeerId, callerSessionId? })`:** Caller gọi bằng Firebase Auth ID Token **trước `peer.call()`**. Transaction xác minh: `requireActiveProfile` (chưa bị disable), `call.status === 'accepted'`, `profile.uid === hs.expectedCallerUid`, `callerPeerId === hs.expectedCallerPeerId`, `attemptId === hs.currentAttemptId`, `!consumedAttemptIds`, `!callerAuthorizedForCurrentAttempt`, hạn `attemptExpireAt`/`handshakeWindowExpireAt` (+ Session Lease 4 điều kiện nếu Staff Outbound). Ghi nguyên tử `callerAuthorizedForCurrentAttempt = true`, `callerAuthorizedAttemptId = attemptId`, `callerAuthorizedByUid = profile.uid`, `callerAuthorizationExpireAt = min(now + 15s, attemptExpireAt)` vào `call_handshakes/current`, rồi mới trả `{ authorized: true, remotePeerId }` qua HTTPS!
  3. **Signaling Zero-Secret:** `peer.call(remotePeerId, localStream, { metadata: { callId, attemptId } })` — không bearer secret trong PeerJS metadata.
  4. **Bước 2 — `authorizeIncomingPeerConnection`:** Callee chỉ claim thành công khi **CẢ Caller đã được backend xác thực cho đúng `attemptId`** (`callerAuthorizedForCurrentAttempt === true && callerAuthorizedAttemptId === attemptId && callerAuthorizedByUid === expectedCallerUid && callerAuthorizationExpireAt > now`) **VÀ** Callee UID + cặp Peer ID + chống replay (`!calleeAuthorizedForCurrentAttempt`, `!consumedAttemptIds`, `!consumedConnectionIds`) + Session Lease đều hợp lệ. Khóa nguyên tử `calleeAuthorizedForCurrentAttempt = true` trước `.answer()`.
  5. **Retry (`retryVoiceCallHandshake`, tối đa 2 attempts trong 35s):** Reset cả 2 cờ `callerAuthorized` & `calleeAuthorized` với `attemptId` mới; mọi replay `attemptId`/`connectionId` cũ bị chặn 100%.
- **Test chứng minh:** **`TC-50`**, `TC-13`, `TC-22`, `TC-23`.
- **Trạng thái:** **`DESIGN SPECIFIED`**.

---

### Lỗi #7: Atomic CRM Audit (Ticket & Conversation — Zero Lost / Zero Duplicate Events)
- **Lỗi phát hiện & Điều kiện tái hiện:** Ghi `writeTicketEvent` bên ngoài transaction dẫn tới nguy cơ Ticket đã đổi `assignedAgentId` (hoặc cuộc gọi fallback đã kết thúc) nhưng Cloud Function crash trước khi ghi event $\rightarrow$ mất vĩnh viễn lịch sử kiểm toán.
- **Thiết kế sửa chuẩn hóa (Transaction-Aware Deterministic Event Writer):**
  - Tạo helper dùng chung **`writeTicketEventInTransaction(tx, ticketId, deterministicEventId, eventPayload)`** và **`writeConversationSystemMessageInTransaction(tx, conversationId, deterministicMessageId, payload)`** sử dụng `tx.set(docRef, { ...payload, createdAt: FieldValue.serverTimestamp() })` **ngay trong `WRITE PHASE` của cùng `db.runTransaction`** (đối soát pattern đã kiểm chứng ở `functions/src/ai/requestAssistantHandoff.ts`):
    - **Auto-assign Ticket unassigned (`acceptCustomerVoiceCall`):** `tickets/{ticketId}/events/voice_call_assign_${callId}` (`type: 'assigned'`).
    - **Auto-assign Conversation unassigned (`acceptCustomerVoiceCall`):** `conversations/{convId}/messages/voice_call_assign_${callId}` (`senderType: 'system'`, `isInternal: false`).
    - **Privileged Override (`acceptCustomerVoiceCall`):** `voice_call_audit_logs/privileged_pickup_${callId}`.
    - **Kết thúc cuộc gọi & Fallback coverage (`endVoiceCall` & Reaper Branches 5/6/7):**
      - `tickets/{ticketId}/events/voice_call_end_${callId}` (`type: 'voice_call_completed'`, lưu `isFallbackCoverage`, `originalAssignedAgentId`, `assignedAgentId`, `durationSeconds`, `endReason`).
      - `conversations/{convId}/messages/voice_call_end_${callId}` (`isInternal: false`, nội dung trung tính không chứa Staff UID) + nếu `isFallbackCoverage === true` ghi thêm `voice_call_fallback_${callId}` (`isInternal: true`, chỉ Staff xem được).
  - **Đảm bảo Atomicity + Retry Idempotency:** Mutation + Audit cùng commit hoặc cùng rollback; ID xác định (`voice_call_*_${callId}`) đảm bảo khi Firestore retry transaction do conflict tuyệt đối **không mất event và không nhân đôi event**!
- **Test chứng minh:** **`TC-53`**, `TC-18`, `TC-43c`.
- **Trạng thái:** **`DESIGN SPECIFIED`**.

---

### Lỗi #8: Index & Contract Consistency (Broadcast Index, Phân Loại Endpoints, Set Difference, Đếm Reaper Branches)
- **Các lỗi phát hiện ở 0.5.3:**
  1. `setAgentCallAvailability(true)` truy vấn `call_routing` với `routingStatus == 'ringing' && routingState == 'broadcast' && expireAt > now`, nhưng thiếu composite index `(routingStatus ASC, routingState ASC, expireAt ASC)`.
  2. Gộp chung callables và cron job vào một nhóm "17 Callables / Jobs" mà không phân tách rõ **HTTPS Callables**, **Cloud Tasks Handlers**, **Scheduled Job**, và **Internal Core Functions**.
  3. Dùng ký hiệu toán học `onlineStaffUids \ rejectedByAgentUids` (dấu `\` dễ lỗi cú pháp) thay cho biểu thức TypeScript hợp lệ.
  4. Ghi "7 nhánh Reaper" trong khi đánh số `0, 1, 2, 3, 4a, 4b, 4c, 5, 6` (= 9 nhánh thực tế).
- **Thiết kế sửa chuẩn hóa:**
  1. Bổ sung **Index #5**: `call_routing: routingStatus (ASC), routingState (ASC), expireAt (ASC)` (Mục 8), giữ nguyên toàn bộ 14 index cũ của dự án.
  2. Phân tách rõ 4 loại tại Mục 4: **17 HTTPS Callable endpoints** *(16 từ 0.5.3 + 1 mới `authorizeOutgoingPeerCall` cho B-05)*, **2 Cloud Tasks delayed handlers**, **1 Scheduled reconciliation job** (`cleanupStaleVoiceCalls`), và **6 internal core functions** (gồm `executeReaperPass`).
  3. Chuẩn hóa mọi biểu thức lọc về TypeScript hợp lệ: `onlineStaffUids.filter((uid) => !routing.rejectedByAgentUids.includes(uid))`.
  4. Chuẩn hóa đánh số Reaper tuần tự **Branch 1 $\rightarrow$ Branch 9** (đúng 9 nhánh, khớp 1-1 với 9 bộ đếm trong `ReaperExecutionSummary`, Mục 7.3).
- **Test chứng minh:** **`TC-52`**, `TC-16`, `TC-33`.
- **Trạng thái:** **`DESIGN SPECIFIED`**.

---

### Lỗi #9: TTL Accuracy & An Toàn Collection Group (Đổi tên `private` $\rightarrow$ `call_handshakes`)
- **Lỗi phát hiện & Điều kiện tái hiện:**
  1. Dễ gây hiểu nhầm rằng `ttlDeleteAt` xóa ngay đúng giây hết hạn hoặc được kiểm chứng bằng Emulator.
  2. Dùng tên collection-group chung là `private` có thể vô tình trùng với subcollection `private` của module CRM khác trong tương lai nếu cấu hình TTL hoặc `collectionGroup('private')` delete!
- **Thiết kế sửa chuẩn hóa:**
  1. **Đổi tên subcollection thành domain-namespaced `call_handshakes`:** đường dẫn **`/calls/{callId}/call_handshakes/current`**. Tuyệt đối không ảnh hưởng bất kỳ collection hiện có hay tương lai nào của CRM (đã `git grep` kiểm chứng không trùng tên trong toàn repo).
  2. **Khẳng định trung thực về Firestore TTL:** `ttlDeleteAt` **CHỈ là mốc sớm nhất** một document đủ điều kiện để tiến trình nền GCP TTL xóa bất đồng bộ (độ trễ thực tế từ vài giờ đến 72 giờ). **Tuyệt đối không dùng TTL để chuyển trạng thái cuộc gọi và không coi là cam kết xóa đúng giờ.**
  3. **Tách bạch 2 lớp kiểm thử:**
     - **Kiểm thử Reaper active cleanup (`TC-42b`, chạy trên Emulator):** Gọi trực tiếp `executeReaperPass` Branch 9 với `nowMs = endedAt + 25h` (kể cả khi parent `calls/{id}` đã bị xóa trước) để chứng minh xóa vật lý sạch sẽ `call_handshakes/current` (gồm cả `consumedAttemptIds`, `consumedConnectionIds`) và `used_*_peer_ids`.
     - **Kiểm thử kích hoạt Firestore TTL Policy (`TC-42c`, cấu hình GCP Production, trạng thái `NOT VERIFIED`):** Xác minh trên GCP Console sau khi deploy; không bao giờ dùng Emulator để tuyên bố đã test Firestore TTL.
- **Test chứng minh:** `TC-42a`, `TC-42b` (Reaper cleanup), `TC-42c` (GCP TTL policy — tách riêng).
- **Trạng thái:** **`DESIGN SPECIFIED`** *(kiểm tra `git grep` không trùng tên: `PASS – VERIFIED`; GCP TTL runtime: `NOT VERIFIED`)*.

---

## 3. FIRESTORE DATA SCHEMA (3-TIER ISOLATION) & SECURITY RULES HOÀN CHỈNH

### 3.1. Schema 3-Tier + Locks + Anti-Reuse

| Collection / Path | Trường dữ liệu chuẩn hóa | Truy cập Client |
| :--- | :--- | :--- |
| **`/calls/{callId}`** *(Tier 1 — Customer-Safe)* | `callId`, `direction`, `customerId`, `customerUid`, `customerDisplayName`, `ticketId`, `conversationId`, `customerContext` *(0 Staff UID)*, `assignedAgentDisplayName`, `status`, `routingState`, `customerMediaConfirmed`, `agentMediaConfirmed`, `createdAt`, `updatedAt`, `expireAt`, `routingExpireAt`, `acceptedAt`, `connectingStartedAt`, `handshakeExpireAt`, `connectedAt`, `lastActivityAt`, `customerLastHeartbeatAt`, `agentLastHeartbeatAt`, `maxDurationAt`, `endedAt`, `endedByRole`, `durationSeconds`, `endReason`, `ttlDeleteAt` *(+90d)*. **0 Staff UID!** | Admin/Manager; Customer sở hữu **đúng `customerUid == auth.uid && customerId == userCustomerId()`**. Write: `false`. |
| **`/call_routing/{callId}`** *(Tier 2 — Staff-Only View & Queue)* | `callId`, `direction`, `customerId`, `customerUid`, `customerDisplayName`, `ticketId`, `conversationId`, `staffContext` *(gồm `originalAssignedAgentId`, `isFallbackCoverage`)*, `callStatus`, `routingStatus` (`'queued'\|'ringing'\|'assigned'\|'closed'`), `routingState`, `priorityAgentId`, `eligibleAgentUids`, `rejectedByAgentUids`, `assignedAgentId`, `assignedAgentDisplayName`, `acceptedViaPrivilegedOverride`, `overrideReason`, `endedByUid`, `createdAt`, `updatedAt`, `expireAt`, `routingExpireAt`, `acceptedAt`, `connectedAt`, `endedAt`, `durationSeconds`, `endReason`, `ttlDeleteAt` *(+90d)*. | Admin/Manager; Agent (`assignedAgentId == uid` **OR** `routingStatus == 'ringing' && uid in eligibleAgentUids`). **Customer: `false`.** Write: `false`. |
| **`/calls/{callId}/call_handshakes/current`** *(Tier 3 — Backend-Only)* | `callId`, `direction`, `customerPeerId`, `agentPeerId`, `expectedCallerUid`, `expectedCalleeUid`, `expectedCallerPeerId`, `expectedCalleePeerId`, `calleeSessionId`, `currentAttemptNumber`, `maxAttempts` (`2`), `currentAttemptId`, `callerAuthorizedForCurrentAttempt`, `callerAuthorizedAttemptId`, `callerAuthorizedByUid`, `callerAuthorizationExpireAt`, `calleeAuthorizedForCurrentAttempt`, `claimedConnectionId`, `consumedAttemptIds`, `consumedConnectionIds`, `isRevoked`, `revokedAt`, `attemptExpireAt`, `handshakeWindowExpireAt`, `ttlDeleteAt` *(+24h)*. | **DENY ALL (mọi role kể cả Admin).** |
| **`/agent_call_status/{agentUid}`** | `agentUid`, `displayName`, `isAcceptingCalls`, `currentCallId`, `activeSessionId`, `activePeerId`, `leaseAcquiredAt`, `lastHeartbeatAt`, `leaseExpireAt` *(+75s)*, `updatedAt`. | Admin/Manager (`get`,`list`); Agent (`get` chính mình). Customer: `false`. Write: `false`. |
| **`/customer_call_status/{customerUid}`** | `customerUid`, `customerId`, `activeCallId`, `updatedAt`. | Admin/Manager (`get`,`list`); Customer (`get` chính mình). Agent: `false`. Write: `false`. |
| **`/voice_call_audit_logs/{logId}`**, **`/used_customer_peer_ids/{peerId}`**, **`/used_agent_peer_ids/{peerId}`** | Audit privileged override (`privileged_pickup_${callId}`); Anti-reuse receipts (`{ ownerUid, callId/sessionId, createdAt, ttlDeleteAt }`). | **DENY ALL (mọi role).** |

### 3.2. Firestore Security Rules chuẩn hóa

```javascript
    function userCustomerId() {
      return get(userProfilePath(request.auth.uid)).data.customerId;
    }

    // TIER 1: Customer-Safe Participant View — Chính sách theo Customer UID (ZERO Staff UID!)
    match /calls/{callId} {
      allow get: if isAdmin() || isManager()
        || (isCustomer()
          && resource.data.customerUid == request.auth.uid
          && resource.data.customerId == userCustomerId());
      allow list: if isAdmin() || isManager()
        || (isCustomer()
          && resource.data.customerUid == request.auth.uid
          && resource.data.customerId == userCustomerId());
      allow create, update, delete: if false;

      // TIER 3: Domain-namespaced Handshake Secrets (DENY ALL kể cả Admin)
      match /call_handshakes/{docId} {
        allow read, write: if false;
      }
    }

    // TIER 2: Staff-Only Routing Queue & Assigned Call View (Customer DENY ALL)
    match /call_routing/{callId} {
      allow get: if isAdmin() || isManager()
        || (isAgent() && (
          resource.data.assignedAgentId == request.auth.uid
          || (resource.data.routingStatus == 'ringing' && request.auth.uid in resource.data.eligibleAgentUids)
        ));
      allow list: if isAdmin() || isManager()
        || (isAgent() && (
          resource.data.assignedAgentId == request.auth.uid
          || (resource.data.routingStatus == 'ringing' && request.auth.uid in resource.data.eligibleAgentUids)
        ));
      allow create, update, delete: if false;
    }

    match /agent_call_status/{agentUid} {
      allow get: if isAdmin() || isManager() || (isAgent() && request.auth.uid == agentUid);
      allow list: if isAdmin() || isManager();
      allow create, update, delete: if false;
    }

    match /customer_call_status/{customerUid} {
      allow get: if isAdmin() || isManager() || (isCustomer() && request.auth.uid == customerUid);
      allow list: if isAdmin() || isManager();
      allow create, update, delete: if false;
    }

    match /voice_call_audit_logs/{logId} { allow read, write: if false; }
    match /used_customer_peer_ids/{peerId} { allow read, write: if false; }
    match /used_agent_peer_ids/{peerId} { allow read, write: if false; }
```
*(Ghi chú truy vấn Customer tương ứng: `query(collection(db,'calls'), where('customerUid','==',user.uid), where('customerId','==',profile.customerId), where('status','in',['requested','ringing','accepted','connecting','connected']), orderBy('createdAt','desc'))` — khớp tĩnh 100% Rule `allow list` và Index #6!)*

---

## 4. DANH MỤC ENDPOINTS TÁCH BIỆT & CALLABLE CONTRACTS ĐẦY ĐỦ

### 4.1. Phân loại tường minh (Không trộn lẫn loại function)
- **A. HTTPS Callable Endpoints (`onCall` — 17 endpoints):** 16 callable từ Stage 0.5.3 + **1 callable mới `authorizeOutgoingPeerCall`** đóng B-05 (Caller Identity Binding).
- **B. Cloud Tasks Delayed Handlers (`onTaskDispatched` — 2 handlers):** `handleDirectRoutingTimeout` (+15s) và `handleCallExpiryTimeout` (+45s).
- **C. Scheduled Reconciliation Job (`onSchedule` — 1 job):** `cleanupStaleVoiceCalls` (`every 1 minutes`).
- **D. Internal Core Functions (không mở HTTP — 6 hàm):** `executeReaperPass(db, nowMs?)`, `executeDirectRoutingFallback(db, callId, nowMs?)`, `executeCallExpiryCheck(db, callId, nowMs?)`, `dispatchSingleCallIfQueued(db, callId, nowMs?)`, `dispatchCallsForNewlyAvailableAgent(db, agentUid, sessionId, nowMs?)`, `listActiveAvailableStaffUids(db, nowMs)`.

### 4.2. Hợp đồng chi tiết 17 HTTPS Callable Endpoints

| # | Callable (`onCall`) | Roles | Input (`.strict()`) | Authorization & Transaction Summary | Output | Mã lỗi chính (`HttpsError`) |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | `requestCustomerVoiceCall` | `customer` | `{ ticketId, customerPeerId }` XOR `{ conversationId, customerPeerId }` | Rate limit 3/m; tx đọc lại Ticket/Conv (chống TOCTOU) + `customer_call_status` + dual-lock lazy cleanup nếu call cũ quá hạn + `used_customer_peer_ids`; ghi `calls` (0 Staff UID) + `call_routing` + `call_handshakes/current` + locks. Hậu commit: gọi `dispatchSingleCallIfQueued` (nếu `queued`) + enqueue Cloud Tasks 15s/45s. | `{ callId, status, routingState, expireAtMs }` | `permission-denied`, `invalid-argument`, `not-found`, `resource-exhausted`, `failed-precondition` (`ACTIVE_CALL_EXISTS`, `PEER_ID_ALREADY_USED`, `TICKET_CLOSED`, `CONVERSATION_CLOSED`) |
| **2** | `acceptCustomerVoiceCall` | Staff | `{ callId, sessionId, agentPeerId, privilegedOverride?: boolean, overrideReason?: string(5..200) }` | Mặc định mọi Staff bắt buộc thuộc `eligibleAgentUids` & `isAcceptingCalls`. Override: chỉ Manager/Admin + `overrideReason`. Tx: kiểm tra Session Lease + `currentCallId==null`; đọc `customerPeerId` từ `call_handshakes/current`; cập nhật `calls` (chỉ tên) + `call_routing` (`assignedAgentId`) + `call_handshakes` (`attemptId` #1) + auto-assign Ticket/Conv unassigned + **ghi audit nguyên tử** (`voice_call_assign_${callId}`, `privileged_pickup_${callId}`). | `{ callId, status: 'accepted', attemptId, handshakeExpireAtMs, ticketAutoAssigned }` | `permission-denied` (`CALL_NOT_ROUTED_TO_AGENT`, `PRIVILEGED_OVERRIDE_REQUIRES_MANAGER_OR_ADMIN`), `failed-precondition` (`CALL_ALREADY_ACCEPTED_OR_CLOSED`, `CALL_EXPIRED`, `AGENT_SESSION_LEASE_*`, `AGENT_ALREADY_IN_ANOTHER_CALL`) |
| **3** | `initiateAgentVoiceCall` | Staff | `{ ticketId, sessionId, agentPeerId, targetCustomerUid? }` XOR `{ conversationId, sessionId, agentPeerId, targetCustomerUid? }` | Rate limit 5/m; tx đọc lại Ticket/Conv (chống TOCTOU & kiểm tra scope) + `agent_call_status` + `customer_call_status` + dual-lock lazy cleanup; khóa đồng thời cả 2 lock; tạo `calls` (0 Staff UID) + `call_routing` + `call_handshakes/current`. Hậu commit: enqueue Cloud Tasks 45s. | `{ callId, status: 'ringing', expireAtMs }` | `permission-denied` (`TICKET_OUT_OF_SCOPE`), `not-found` (`CUSTOMER_PORTAL_ACCOUNT_NOT_FOUND`), `failed-precondition` (`CUSTOMER_ALREADY_IN_CALL`, `AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET`, `AGENT_SESSION_LEASE_*`, `AGENT_ALREADY_IN_ANOTHER_CALL`) |
| **4** | `acceptIncomingAgentVoiceCall` | `customer` | `{ callId, customerPeerId }` | Tx: `call`, `routing`, `call_handshakes/current`, `used_customer_peer_ids`; xác minh `customerUid == auth.uid`, `status=='ringing'`, `expireAt > now`, Peer ID chưa dùng; lưu `customerPeerId` + `attemptId` #1, chuyển `accepted`. | `{ callId, status: 'accepted', attemptId, handshakeExpireAtMs }` | `permission-denied`, `not-found`, `failed-precondition` (`CALL_EXPIRED`, `PEER_ID_ALREADY_USED`) |
| **5** | `getCustomerHandshakeCredentials` | `customer` | `{ callId }` | Đọc `call`, `call_handshakes/current`: đúng `customerUid`, `status=='accepted'`. Trả thông tin attempt (KHÔNG trả `remotePeerId` trước B-05). | `{ callId, attemptId, attemptNumber, attemptExpireAtMs }` | `permission-denied`, `not-found`, `failed-precondition` |
| **6** | `getAgentPeerCredentials` | Staff | `{ callId, sessionId }` | Đọc `call`, `routing`, `call_handshakes/current`, `agentStatus`: đúng `routing.assignedAgentId` + Session Lease. Trả thông tin attempt (KHÔNG trả `remotePeerId` trước B-05). | `{ callId, attemptId, attemptNumber, attemptExpireAtMs }` | `permission-denied`, `not-found`, `failed-precondition` |
| **7** | **`authorizeOutgoingPeerCall`** | Caller (Customer / Staff) | `{ callId, attemptId, callerPeerId, callerSessionId? }` | Rate limit 15/m. Tx: xác thực Firebase UID === `expectedCallerUid`, `callerPeerId === expectedCallerPeerId`, `attemptId === currentAttemptId`, `!consumedAttemptIds`, `!callerAuthorizedForCurrentAttempt` (+ Session Lease nếu Outbound Staff). Ghi `callerAuthorizedForCurrentAttempt = true` + `callerAuthorizationExpireAt = +15s`, rồi mới trả `remotePeerId`. | `{ authorized: true, callId, attemptId, remotePeerId, authorizationExpireAtMs }` | `permission-denied` (`NOT_EXPECTED_CALLER`, `CALLER_PEER_ID_MISMATCH`), `failed-precondition` (`CALLER_ALREADY_AUTHORIZED`, `ATTEMPT_ALREADY_CONSUMED`, `HANDSHAKE_EXPIRED_OR_REVOKED`, `AGENT_SESSION_LEASE_INVALID`) |
| **8** | `authorizeIncomingPeerConnection` | Callee (Staff / Customer) | `{ callId, attemptId, callerPeerId, calleePeerId, peerConnectionId, calleeSessionId? }` | Rate limit 15/m. Tx: bắt buộc Caller đã xác thực cho đúng `attemptId` (`CALLER_NOT_BACKEND_AUTHORIZED`), Callee UID + cặp Peer ID + `!calleeAuthorizedForCurrentAttempt` + `!consumedAttemptIds` + `!consumedConnectionIds` + Session Lease (nếu Staff). Khóa nguyên tử `calleeAuthorized = true`, chuyển `connecting` **trước `.answer()`**. | `{ authorized: true, callId, attemptId }` | `permission-denied` (`NOT_EXPECTED_CALLEE`, `CALLER_PEER_ID_MISMATCH`, `CALLEE_PEER_ID_MISMATCH`), `failed-precondition` (`CALLER_NOT_BACKEND_AUTHORIZED`, `HANDSHAKE_ALREADY_CLAIMED`, `ATTEMPT_ALREADY_CONSUMED`, `AGENT_SESSION_LEASE_INVALID`) |
| **9** | `retryVoiceCallHandshake` | Participant | `{ callId, failedAttemptId, sessionId? }` | Tx: `status=='connecting'`, `failedAttemptId==currentAttemptId`. Nếu `attemptNumber < 2 && now < windowExpireAt`: reset cả `callerAuthorized` & `calleeAuthorized`, sinh `attemptId` #2, quay `accepted`. Hết lượt $\rightarrow$ `failed`, scrub handshake, giải phóng có điều kiện 2 lock. | `{ retryAllowed, status, attemptNumber?, attemptId?, attemptExpireAtMs? }` | `permission-denied`, `not-found`, `failed-precondition` |
| **10** | `confirmVoiceCallConnected` | Participant | `{ callId, sessionId?, mediaMetrics }` | Participant theo Firebase Auth; mỗi phía 1 lần (lặp = NO-OP); đủ 2 phía $\rightarrow$ `connected`, khởi tạo đồng thời `customerLastHeartbeatAt` & `agentLastHeartbeatAt`, `maxDurationAt = +2h`. | `{ callId, status, customerMediaConfirmed, agentMediaConfirmed, alreadyConfirmed }` | `permission-denied`, `invalid-argument`, `failed-precondition` |
| **11** | `pingVoiceCallHeartbeat` | Participant | `{ callId, sessionId? }` | Cập nhật độc lập `customerLastHeartbeatAt` (Customer) hoặc `agentLastHeartbeatAt` (Staff + gia hạn lease). | `{ ok: true, serverNowMs }` | `permission-denied` (`ACCOUNT_DISABLED`), `failed-precondition` |
| **12** | `rejectVoiceCall` | Staff (in) / Customer (out) | `{ callId, sessionId? }` | Inbound: fallback ngay (`nextEligible > 0` $\rightarrow$ `broadcast` không còn agent từ chối; `0` $\rightarrow$ `rejected`, scrub handshake, giải phóng `customer_call_status`). Outbound: `rejected`, scrub handshake, giải phóng 2 lock. | `{ callId, status, fallbackBroadcasted }` | `permission-denied`, `not-found`, `failed-precondition` |
| **13** | `endVoiceCall` | Participant / Admin / Manager | `{ callId, reason?, sessionId? }` | Tx: idempotent; `durationSeconds` clamp `<= 7200s`; scrub 10 trường `call_handshakes/current` (`ttlDeleteAt=+24h`); giải phóng có điều kiện 2 lock; **ghi nguyên tử** audit `voice_call_end_${callId}` vào Ticket & Conversation. | `{ callId, status, endReason, durationSeconds, alreadyEnded }` | `permission-denied`, `not-found`, `invalid-argument` |
| **14** | `triggerDirectRoutingFallback` | `customer` | `{ callId }` | Rate limit 10/m; gọi lõi `executeDirectRoutingFallback` sau khi xác minh `call.customerUid === auth.uid` và `routing.routingExpireAt <= nowMs`. | `{ callId, status, routingState, eligibleCount }` | `permission-denied`, `resource-exhausted`, `failed-precondition` (`DIRECT_ROUTING_NOT_EXPIRED_YET`) |
| **15** | `acquireAgentTabSessionLease` | Staff | `{ sessionId, activePeerId, forceTakeover?: boolean }` | Tx: kiểm tra `used_agent_peer_ids/{activePeerId}` (chống tái sử dụng Peer ID), chặn takeover khi `currentCallId !== null`, cấp lease 75s. | `{ acquired, conflict, leaseExpireAtMs }` | `permission-denied`, `failed-precondition` (`CANNOT_TAKEOVER_DURING_ACTIVE_CALL`, `PEER_ID_ALREADY_USED`) |
| **16** | `setAgentCallAvailability` | Staff | `{ isAcceptingCalls: boolean, sessionId }` | Tx cập nhật `isAcceptingCalls` (kiểm tra lease). Hậu commit khi `true && currentCallId == null`: gọi ngay `dispatchCallsForNewlyAvailableAgent` đẩy `queued` & bổ sung `broadcast`. | `{ isAcceptingCalls, dispatchedQueuedCalls, joinedBroadcastCalls }` | `permission-denied`, `failed-precondition` (`AGENT_SESSION_LEASE_INVALID`) |
| **17** | `pingAgentHeartbeat` | Staff | `{ sessionId }` | Tx xác minh `activeSessionId === sessionId` $\rightarrow$ gia hạn `leaseExpireAt = +75s`. | `{ ok: true, leaseExpireAtMs }` | `permission-denied` (`ACCOUNT_DISABLED`), `failed-precondition` (`AGENT_SESSION_LEASE_LOST`) |

---

## 5. TRANSACTION READ/WRITE ORDERING CHI TIẾT (ALL READS BEFORE WRITES)

### 5.1. `requestCustomerVoiceCall` (TOCTOU Read-in-Tx + Dual-Lock Lazy Cleanup + Peer ID Anti-Reuse + Post-Commit Dispatch)
```typescript
// Pre-tx: requireRole(['customer']), enforceRateLimit(3/m), onlineStaffUids = await listActiveAvailableStaffUids(db, nowMs)
const txResult = await db.runTransaction(async (tx) => {
  const nowMs = Date.now()
  const customerId = requireCustomerId(profile)
  const customerLockRef = db.collection('customer_call_status').doc(profile.uid)
  const usedPeerRef = db.collection('used_customer_peer_ids').doc(customerPeerId)
  const primaryRef = 'ticketId' in input
    ? db.collection('tickets').doc(input.ticketId)
    : db.collection('conversations').doc(input.conversationId)

  // === PHASE 1A: INITIAL PARALLEL READS ===
  const [primarySnap, lockSnap, usedPeerSnap] = await Promise.all([
    tx.get(primaryRef),
    tx.get(customerLockRef),
    tx.get(usedPeerRef),
  ])
  if (usedPeerSnap.exists) throw new HttpsError('failed-precondition', 'PEER_ID_ALREADY_USED')
  if (!primarySnap.exists) throw new HttpsError('not-found', 'ticketId' in input ? 'TICKET_NOT_FOUND' : 'CONVERSATION_NOT_FOUND')

  // TOCTOU Check trực tiếp trên dữ liệu mới đọc TRONG TRANSACTION
  const primary = primarySnap.data() as Record<string, unknown>
  if (primary.customerId !== customerId) {
    throw new HttpsError('permission-denied', 'ticketId' in input ? 'TICKET_ACCESS_DENIED' : 'CONVERSATION_ACCESS_DENIED')
  }
  if (primary.status === 'closed') {
    throw new HttpsError('failed-precondition', 'ticketId' in input ? 'TICKET_CLOSED' : 'CONVERSATION_CLOSED')
  }

  // === PHASE 1B: CONDITIONAL FOLLOW-UP READS (STILL BEFORE ANY WRITE!) ===
  const linkedRef = 'ticketId' in input
    ? (typeof primary.conversationId === 'string' ? db.collection('conversations').doc(primary.conversationId) : null)
    : (typeof primary.ticketId === 'string' ? db.collection('tickets').doc(primary.ticketId) : null)
  const oldCallId = lockSnap.exists ? (lockSnap.data()?.activeCallId as string | null) : null
  const oldCallRef = oldCallId ? db.collection('calls').doc(oldCallId) : null
  const oldRoutingRef = oldCallId ? db.collection('call_routing').doc(oldCallId) : null
  const oldHandshakeRef = oldCallRef ? oldCallRef.collection('call_handshakes').doc('current') : null

  const [linkedSnap, oldCallSnap, oldRoutingSnap, oldHandshakeSnap] = await Promise.all([
    linkedRef ? tx.get(linkedRef) : Promise.resolve(null),
    oldCallRef ? tx.get(oldCallRef) : Promise.resolve(null),
    oldRoutingRef ? tx.get(oldRoutingRef) : Promise.resolve(null),
    oldHandshakeRef ? tx.get(oldHandshakeRef) : Promise.resolve(null),
  ])

  let needLazyCleanupOldCall = false
  let oldAssignedAgentId: string | null = null
  if (oldCallId && oldCallSnap?.exists) {
    const oldCall = oldCallSnap.data() as VoiceCallRecord
    const isTerminal = ['ended', 'rejected', 'missed', 'expired', 'failed'].includes(oldCall.status)
    const isExpiredWaiting = (oldCall.status === 'requested' || oldCall.status === 'ringing') && oldCall.expireAt.toMillis() <= nowMs
    if (!isTerminal && !isExpiredWaiting) throw new HttpsError('failed-precondition', 'ACTIVE_CALL_EXISTS')
    if (isExpiredWaiting) {
      needLazyCleanupOldCall = true
      oldAssignedAgentId = (oldRoutingSnap?.data()?.assignedAgentId as string | null) ?? null
    }
  } else if (oldCallId && oldRoutingSnap?.exists) {
    // Call doc missing nhưng routing còn sót -> kiểm tra có Agent lock mồ côi không
    oldAssignedAgentId = (oldRoutingSnap.data()?.assignedAgentId as string | null) ?? null
  }

  // Xác định priorityAgentId mới nhất từ fresh primary/linked doc & đọc live status của priorityAgent + oldAssignedAgent
  const linkedValid = linkedSnap?.exists && linkedSnap.data()?.customerId === customerId ? linkedSnap.data()! : null
  const freshPriorityAgentId =
    (primary.assignedAgentId as string | null) ?? (linkedValid?.assignedAgentId as string | null) ?? null

  const oldAgentRef = oldAssignedAgentId ? db.collection('agent_call_status').doc(oldAssignedAgentId) : null
  const priorityStatusRef = freshPriorityAgentId ? db.collection('agent_call_status').doc(freshPriorityAgentId) : null
  const priorityUserRef = freshPriorityAgentId ? db.collection('users').doc(freshPriorityAgentId) : null

  const [oldAgentSnap, priorityStatusSnap, priorityUserSnap] = await Promise.all([
    oldAgentRef ? tx.get(oldAgentRef) : Promise.resolve(null),
    priorityStatusRef ? tx.get(priorityStatusRef) : Promise.resolve(null),
    priorityUserRef ? tx.get(priorityUserRef) : Promise.resolve(null),
  ])

  const priorityReady = Boolean(
    freshPriorityAgentId &&
    priorityUserSnap?.exists && priorityUserSnap.data()?.isActive === true &&
    priorityStatusSnap?.exists &&
    priorityStatusSnap.data()?.isAcceptingCalls === true &&
    priorityStatusSnap.data()?.currentCallId === null &&
    typeof priorityStatusSnap.data()?.activeSessionId === 'string' &&
    typeof priorityStatusSnap.data()?.activePeerId === 'string' &&
    (priorityStatusSnap.data()?.leaseExpireAt as Timestamp | null)?.toMillis()! > nowMs,
  )

  // === PHASE 2: ALL ATOMIC WRITES ===
  if (needLazyCleanupOldCall && oldCallRef && oldCallSnap?.exists) {
    const oldStatus = (oldCallSnap.data() as VoiceCallRecord).status
    tx.update(oldCallRef, { status: oldStatus === 'ringing' ? 'missed' : 'expired', endReason: 'timeout', endedByRole: 'system', endedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() })
    if (oldRoutingRef && oldRoutingSnap?.exists) {
      tx.update(oldRoutingRef, { callStatus: oldStatus === 'ringing' ? 'missed' : 'expired', routingStatus: 'closed', routingState: 'closed', eligibleAgentUids: [], endReason: 'timeout', endedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() })
    }
    if (oldHandshakeRef && oldHandshakeSnap?.exists) {
      tx.update(oldHandshakeRef, { isRevoked: true, revokedAt: FieldValue.serverTimestamp(), customerPeerId: null, agentPeerId: null, expectedCallerUid: null, expectedCalleeUid: null, expectedCallerPeerId: null, expectedCalleePeerId: null, calleeSessionId: null, callerAuthorizedForCurrentAttempt: false, callerAuthorizedByUid: null, callerAuthorizedAttemptId: null, ttlDeleteAt: Timestamp.fromMillis(nowMs + 86_400_000), updatedAt: FieldValue.serverTimestamp() })
    }
  }
  // Dual-lock conditional release: CHỈ mở Agent lock nếu vẫn trỏ đúng oldCallId!
  if (oldCallId && oldAgentRef && oldAgentSnap?.exists && oldAgentSnap.data()?.currentCallId === oldCallId) {
    tx.update(oldAgentRef, { currentCallId: null, updatedAt: FieldValue.serverTimestamp() })
  }

  // Tạo calls/{id} (0 Staff UIDs), call_routing/{id}, call_handshakes/current, customer_call_status, used_customer_peer_ids
  // (customerContext & staffContext dựng 100% từ primary/linkedValid vừa đọc trong tx!)
  // ...
  return { callId: callRef.id, status: initialCallStatus, routingState, expireAtMs: expireAt.toMillis() }
})

// === PHASE 3: POST-COMMIT IMMEDIATE DISPATCH & CLOUD TASKS ENQUEUE ===
if (txResult.status === 'requested') {
  await dispatchSingleCallIfQueued(db, txResult.callId)
}
await enqueueCallDelayedTasksIfProduction(txResult.callId, txResult.routingState === 'direct')
return txResult
```

---

## 6. STATE MACHINE HỢP NHẤT & THUẬT TOÁN `getStats()`

- **10 trạng thái chuẩn:** `requested`, `ringing`, `accepted`, `connecting`, `connected`, `rejected`, `missed`, `failed`, `ended`, `expired`.
  - `requested` (`routingStatus='queued'`, `eligibleAgentUids=[]`) $\rightarrow$ `ringing` (post-commit `dispatchSingleCallIfQueued` / `setAgentCallAvailability(true)` / Reaper Branch 1), `accepted` (Manager/Admin `privilegedOverride`), `expired` (45s), `ended` (Customer hủy).
  - `ringing` (`direct` 15s / `broadcast` / Outbound) $\rightarrow$ `ringing` (`direct -> broadcast` qua `rejectVoiceCall`, `triggerDirectRoutingFallback`, Cloud Tasks `handleDirectRoutingTimeout` hoặc Reaper Branch 2), `requested` (hết 15s & 0 Agent online, `eligibleAgentUids=[]`), `rejected` (tất cả Agent reject hoặc Outbound Customer reject), `missed` (45s), `ended`, `accepted`.
  - `accepted` $\rightarrow$ Caller gọi `authorizeOutgoingPeerCall` $\rightarrow$ Callee gọi `authorizeIncomingPeerConnection` $\rightarrow$ `connecting` (hoặc `failed` / `ended`).
  - `connecting` $\rightarrow$ `accepted` (`retryVoiceCallHandshake`, max 2 attempts trong 35s, reset cả Caller & Callee auth), `connected` (2 bên `confirmVoiceCallConnected`, khởi tạo đồng thời 2 mốc heartbeat), `failed`, `ended`.
  - `connected` $\rightarrow$ `ended` (`customer_hangup`, `agent_hangup`, `network_interrupted` khi 1 bên mất heartbeat >60s, `max_duration_exceeded` clamp `7200s`).
- **`getStats()` (kế thừa chuẩn 0.5.3):** Đối chiếu 2 mẫu cách 1500ms theo từng `report.id` của `inbound-rtp` (`kind === 'audio'`); xử lý `counter_reset`, `missing_report`, `pc_closed`, `no_delta`; không tuyên bố `deltaBytes > 0` chứng minh loa vật lý phát tiếng; ngưỡng 1000B/10pkt không phải hằng số chuẩn WebRTC và cần hiệu chỉnh thực nghiệm ở Stage 4.

---

## 7. CLOUD TASKS DELAYED EXECUTION, POST-COMMIT DISPATCHER & REAPER 9 NHÁNH

### 7.1. Cloud Tasks Handlers (`onTaskDispatched` — Production 15s & 45s)
```typescript
export const handleDirectRoutingTimeout = onTaskDispatched(
  { retryConfig: { maxAttempts: 3, minBackoffSeconds: 2 }, rateLimits: { maxConcurrentDispatches: 50 } },
  async (req) => {
    const callId = objectIdSchema.parse(req.data?.callId)
    await executeDirectRoutingFallback(getFirestore(), callId, Date.now())
  },
)

export const handleCallExpiryTimeout = onTaskDispatched(
  { retryConfig: { maxAttempts: 3, minBackoffSeconds: 2 }, rateLimits: { maxConcurrentDispatches: 50 } },
  async (req) => {
    const callId = objectIdSchema.parse(req.data?.callId)
    await executeCallExpiryCheck(getFirestore(), callId, Date.now())
  },
)
```
- **Hàm lõi `executeDirectRoutingFallback(db, callId, nowMs)`:** Query `onlineStaffUids` ngoài tx; tx đọc `callRef` + `routingRef`; recheck `call.status === 'ringing' && routing.routingState === 'direct' && routing.routingExpireAt <= nowMs && call.expireAt > nowMs`; tính `nextEligible = onlineStaffUids.filter((uid) => !routing.rejectedByAgentUids.includes(uid))`; nếu `> 0` $\rightarrow$ `broadcast`, nếu `0` $\rightarrow$ `calls.status='requested'`, `call_routing.routingStatus='queued'`, `eligibleAgentUids=[]`. Dùng chung cho `triggerDirectRoutingFallback`, `handleDirectRoutingTimeout` và Reaper Branch 2!

### 7.2. Symmetric Post-Commit Dispatcher (`dispatchSingleCallIfQueued` & `dispatchCallsForNewlyAvailableAgent`)
- **`dispatchSingleCallIfQueued(db, callId)`:** Gọi ngay sau commit `requestCustomerVoiceCall` nếu call ở `requested`. Re-query `onlineStaffUids`; nếu `> 0`, chạy tx đọc `callRef` + `routingRef`, recheck `status === 'requested' && expireAt > now`, chuyển ngay `ringing` (`broadcast`).
- **`dispatchCallsForNewlyAvailableAgent(db, agentUid, sessionId)`:** Gọi ngay sau commit `setAgentCallAvailability(true)`. Query tối đa 20 `call_routing` (`routingStatus == 'queued' && expireAt > now`, dùng Index #4) và tối đa 20 `call_routing` (`routingStatus == 'ringing' && routingState == 'broadcast' && expireAt > now`, dùng Index #5). Với mỗi doc, chạy tx đọc `callRef`, `routingRef`, **VÀ `agent_call_status/{agentUid}`** (xác minh Agent vẫn rảnh & lease hợp lệ tại thời điểm ghi!) rồi đẩy `queued -> ringing` hoặc thêm `agentUid` vào `eligibleAgentUids` (nếu `!rejectedByAgentUids.includes(agentUid)` và `< 500`).

### 7.3. Reaper 9 Nhánh Tuần Tự (`executeReaperPass(db, nowMs?)`)
Tất cả 9 nhánh đều dùng `forEachPaginatedDoc` (`BATCH_SIZE = 50`, `startAfter`), ALL READS BEFORE WRITES, đọc `call_routing` lấy `assignedAgentId`, giải phóng có điều kiện cả 2 lock (`agent.currentCallId === callId` & `customer.activeCallId === callId`), tách riêng `skippedNoOp`, và `catch (err)` ghi `logger.error('voice_call_reaper_doc_failed', { branch, docId: doc.id, error })`:

| Branch | Query mục tiêu (Index) | Hành động Transaction & Bộ đếm Summary |
| :---: | :--- | :--- |
| **Branch 1** | `call_routing`: `routingStatus=='queued' && expireAt > now` *(Index #4)* | Đẩy `requested -> ringing` (`broadcast`) $\rightarrow$ `queuedDispatched` |
| **Branch 2** | `call_routing`: `routingStatus=='ringing' && routingState=='direct' && routingExpireAt <= now` *(Index #3)* | Dự phòng 15s: `nextEligible > 0` $\rightarrow$ `broadcast` (`fallbackBroadcasted`); `0` $\rightarrow$ `requested`/`queued`, `eligibleAgentUids=[]` (`fallbackRequeued`) |
| **Branch 3** | `calls`: `status in ['requested','ringing'] && expireAt <= now` *(Index #7)* | Dự phòng 45s: `expired`/`missed`, đóng `routing`, scrub 10 trường `call_handshakes/current` (`ttlDeleteAt=+24h`), mở có điều kiện 2 lock $\rightarrow$ `expiredOrMissed` |
| **Branch 4** | `calls`: `status in ['accepted','connecting'] && handshakeExpireAt <= now` *(Index #8)* | Hết hạn 20s handshake: `failed` (`connection_timeout`, `duration=0`), scrub handshake, mở có điều kiện 2 lock $\rightarrow$ `handshakeTimedOut` |
| **Branch 5** | `calls`: `status=='connected' && customerLastHeartbeatAt <= now - 60s` *(Index #9)* | Customer mất mạng: `ended` (`network_interrupted`), `duration = calc(connectedAt, min(cHb, aHb), 7200)`, scrub handshake, mở 2 lock, ghi audit nguyên tử `voice_call_end_${callId}` $\rightarrow$ `connectedCustomerStaleEnded` |
| **Branch 6** | `calls`: `status=='connected' && agentLastHeartbeatAt <= now - 60s` *(Index #10)* | Agent mất mạng: `ended` (`network_interrupted`), `duration = calc(connectedAt, min(cHb, aHb), 7200)`, scrub handshake, mở 2 lock, ghi audit nguyên tử $\rightarrow$ `connectedAgentStaleEnded` |
| **Branch 7** | `calls`: `status=='connected' && maxDurationAt <= now` *(Index #11)* | Chạm trần 2 giờ: `ended` (`max_duration_exceeded`), `anchorEnd = maxDurationAt` (clamp `<= 7200s`), scrub handshake, mở 2 lock, ghi audit nguyên tử $\rightarrow$ `connectedMaxDurationEnded` |
| **Branch 8** | `agent_call_status`: `currentCallId==null && leaseExpireAt <= now` *(Index #13)* | Xóa `activeSessionId=null, activePeerId=null, leaseExpireAt=null` (giữ `isAcceptingCalls`) $\rightarrow$ `staleLeasesCleared` |
| **Branch 9** | `collectionGroup('call_handshakes')`: `isRevoked==true && ttlDeleteAt <= now` *(Index #14)* + `used_*_peer_ids`: `ttlDeleteAt <= now` *(single-field)* | Xóa vật lý `tx.delete(doc.ref)` kể cả khi parent `calls/{id}` đã bị TTL xóa trước $\rightarrow$ `handshakesDeleted`, `peerIdReceiptsDeleted` |

---

## 8. INDEX MANIFEST CUỐI CÙNG

### 8.1. Giữ nguyên 100% 14 Composite Indexes hiện có trong `firestore.indexes.json` (`PASS – VERIFIED`)
- `conversations` (4 indexes), `messages` (1 index), `tickets` (9 indexes): **KHÔNG SỬA, KHÔNG XÓA.**

### 8.2. Bổ sung chính xác 14 Composite Indexes mới cho Voice Calling (tổng 28 indexes)

| # | Collection / Group | Scope | Fields | Truy vấn sử dụng |
| :---: | :--- | :--- | :--- | :--- |
| **1** | `call_routing` | `COLLECTION` | `eligibleAgentUids (CONTAINS)`, `routingStatus (ASC)`, `createdAt (DESC)` | Agent incoming ringing queue |
| **2** | `call_routing` | `COLLECTION` | `assignedAgentId (ASC)`, `callStatus (ASC)`, `updatedAt (DESC)` | Agent active / assigned calls (Inbound & Outbound) |
| **3** | `call_routing` | `COLLECTION` | `routingStatus (ASC)`, `routingState (ASC)`, `routingExpireAt (ASC)` | Reaper Branch 2 (D2 fallback 15s) |
| **4** | `call_routing` | `COLLECTION` | `routingStatus (ASC)`, `expireAt (ASC)` | `dispatchCallsForNewlyAvailableAgent` (`queued`) & Reaper Branch 1 |
| **5** | `call_routing` | `COLLECTION` | `routingStatus (ASC)`, `routingState (ASC)`, `expireAt (ASC)` | **`dispatchCallsForNewlyAvailableAgent` (`ringing` + `broadcast` + `expireAt > now`)** |
| **6** | `calls` | `COLLECTION` | `customerUid (ASC)`, `customerId (ASC)`, `status (ASC)`, `createdAt (DESC)` | Customer Portal active calls (khớp Rule theo `customerUid` + `customerId`!) |
| **7** | `calls` | `COLLECTION` | `status (ASC)`, `expireAt (ASC)` | Reaper Branch 3 (`requested`/`ringing` 45s) |
| **8** | `calls` | `COLLECTION` | `status (ASC)`, `handshakeExpireAt (ASC)` | Reaper Branch 4 (`accepted`/`connecting` 20s) |
| **9** | `calls` | `COLLECTION` | `status (ASC)`, `customerLastHeartbeatAt (ASC)` | Reaper Branch 5 (Customer stale >60s) |
| **10** | `calls` | `COLLECTION` | `status (ASC)`, `agentLastHeartbeatAt (ASC)` | Reaper Branch 6 (Agent stale >60s) |
| **11** | `calls` | `COLLECTION` | `status (ASC)`, `maxDurationAt (ASC)` | Reaper Branch 7 (Trần 2 giờ) |
| **12** | `agent_call_status` | `COLLECTION` | `isAcceptingCalls (ASC)`, `currentCallId (ASC)`, `leaseExpireAt (DESC)` | `listActiveAvailableStaffUids` (phân trang, cap 500) |
| **13** | `agent_call_status` | `COLLECTION` | `currentCallId (ASC)`, `leaseExpireAt (ASC)` | Reaper Branch 8 (Stale leases) |
| **14** | `call_handshakes` | `COLLECTION_GROUP` | `isRevoked (ASC)`, `ttlDeleteAt (ASC)` | Reaper Branch 9 (Xóa vật lý subcollection handshake, chống orphan) |

---

## 9. TEST PLAN ĐẦY ĐỦ (53 TEST CASES)

### 9.1. 8 Test Cases Bắt Buộc Mới Của Stage 0.5.4 (`TC-46` $\rightarrow$ `TC-53`)

| Mã TC | Tên kịch bản | Tầng | Kịch bản kiểm thử & Khẳng định (Assertions) |
| :---: | :--- | :---: | :--- |
| **`TC-46`** | **Dispatch race** | E | Chạy đồng thời `Promise.all([requestCustomerVoiceCall(C), setAgentCallAvailability(A, true)])` khi ban đầu 0 Agent online. Xác nhận post-commit dispatcher bảo đảm cuộc gọi kết thúc ở `status='ringing'`, `call_routing.eligibleAgentUids` chứa `A` (không bị bỏ sót ở `queued`). |
| **`TC-47`** | **Broadcast race** | E | (a) Agent A1 vừa bật trực trong khi call `broadcast` đang mở $\rightarrow$ `dispatchCallsForNewlyAvailableAgent` thêm A1 vào `eligibleAgentUids` (không vượt cap 500, loại agent đã reject). (b) Agent A1 vừa nhận call khác (`currentCallId != null`) ngay trước bước dispatch $\rightarrow$ tx kiểm tra lại `agent_call_status` và không thêm A1 đang bận vào `eligibleAgentUids`. |
| **`TC-48`** | **Context TOCTOU** | E | (a) Ticket bị đóng (`status='closed'`) ngay trước khi transaction `requestCustomerVoiceCall`/`initiateAgentVoiceCall` commit $\rightarrow$ bị từ chối `TICKET_CLOSED`. (b) Ticket bị đổi `assignedAgentId` từ A sang B ngay trước commit $\rightarrow$ `priorityAgentId` và `staffContext` phản ánh đúng B (dữ liệu đọc trong tx). |
| **`TC-49`** | **Outbound lazy cleanup** | E | (a) Outbound call `'call-OUT'` quá 45s (khóa cả Agent A và Customer C); Customer C gọi `requestCustomerVoiceCall` $\rightarrow$ `'call-OUT'` chuyển `missed`, giải phóng `agent_call_status/A.currentCallId = null` và cấp `'call-NEW'` cho C. (b) Nếu Agent A đã chuyển sang `'call-A2'`, lazy cleanup `'call-OUT'` KHÔNG chạm vào `'call-A2'`. (c) Nếu `activeCallId` trỏ tới call doc bị thiếu (`!exists`), hệ thống vẫn phục hồi lock an toàn. |
| **`TC-50`** | **Caller identity binding** | E | (a) User giả mạo gọi `authorizeOutgoingPeerCall` $\rightarrow$ `NOT_EXPECTED_CALLER`. (b) Callee gọi `authorizeIncomingPeerConnection` trước khi Caller gọi `authorizeOutgoingPeerCall` $\rightarrow$ `CALLER_NOT_BACKEND_AUTHORIZED`. (c) Customer/Agent tái sử dụng Peer ID cũ $\rightarrow$ `PEER_ID_ALREADY_USED`. (d) Replay `attemptId`/`connectionId` cũ $\rightarrow$ `ATTEMPT_ALREADY_CONSUMED`. |
| **`TC-51`** | **Customer data visibility** | R/E | (a) Customer U1 đọc `/calls/{id}`: có `assignedAgentDisplayName`, **0 Staff UID** (`assignedAgentId`, `originalAssignedAgentId`, `endedByUid`, `eligibleAgentUids` đều vắng mặt). (b) Customer U2 cùng tổ chức `customerId` thử `getDoc`/`list` trên `/calls/{id}` của U1 $\rightarrow$ `PERMISSION_DENIED`. (c) Customer U1 thử đọc `/call_routing/{id}` $\rightarrow$ `PERMISSION_DENIED`. |
| **`TC-52`** | **Routing index & query** | R/E | Chạy thực tế trên Emulator: query broadcast (`routingStatus=='ringing' && routingState=='broadcast' && expireAt > now`), Agent incoming queue (`eligibleAgentUids array-contains uid`), Agent assigned calls (`assignedAgentId==uid && callStatus in [...]`), Customer active calls (`customerUid==uid && customerId==cid && status in [...]`) $\rightarrow$ khớp đủ 14 index mới, giữ nguyên 14 index cũ. |
| **`TC-53`** | **CRM audit consistency** | E | (a) Ticket unassigned auto-assign + `tickets/{id}/events/voice_call_assign_${callId}` ghi cùng tx; (b) `endVoiceCall` + `voice_call_end_${callId}` (và fallback internal message trên Conversation) ghi cùng tx; (c) Mô phỏng contention/retry transaction không làm mất hay tạo trùng audit event. |

### 9.2. Các Test Cases kế thừa từ Stage 0.5.3 (`TC-01` $\rightarrow$ `TC-45`)
- Toàn bộ 45 test cases từ Stage 0.5.3 được giữ nguyên và đồng bộ tên subcollection `call_handshakes`, tách riêng `TC-42b` (Emulator Reaper Branch 9 xóa vật lý kể cả khi parent bị xóa trước) và `TC-42c` (xác minh cấu hình Firestore TTL trên GCP Production — `NOT VERIFIED`).

---

## 10. BẢNG EVIDENCE TRUNG THỰC, BLOCKER CÒN LẠI & PHẠM VI STAGE 1

### 10.1. Bảng Evidence (4 trạng thái: `PASS – VERIFIED` | `DESIGN SPECIFIED` | `NOT VERIFIED` | `BLOCKED`)

| # | Hạng mục | Trạng thái | Bằng chứng / Ghi chú |
| :---: | :--- | :---: | :--- |
| 1 | Kiểm tra trực tiếp source code (`auth.ts`, `access.ts`, `assignTicket.ts`, `audit.ts`, `requestAssistantHandoff.ts`, `ticketDomain.ts`, `provisionUser.ts`, `firestore.rules`, `firestore.indexes.json`), `firebase-functions@7.4.0` (`v2/tasks`, `v2/scheduler`), `firebase-admin@13.5.0` (`./functions`), `peerjs@1.5.5` (`dist/types.d.ts`, `dist/bundler.mjs`) và `git diff` (0 file source sửa) | **PASS – VERIFIED** | Đã chạy lệnh đọc trực tiếp trên workspace và registry/node_modules trong phiên này. |
| 2 | Lỗi #1: Customer Data Isolation (0 Staff UID trên `/calls`, chính sách per-`customerUid`, Rules tách `/call_routing`) | **DESIGN SPECIFIED** | Mục 2 (#1), 3.1, 3.2; chờ test Emulator (`TC-03a`, `TC-51`: `NOT VERIFIED`). |
| 3 | Lỗi #2: Production 15s Fallback (Cloud Tasks `onTaskDispatched` + fast-path `triggerDirectRoutingFallback` + Reaper reconciliation) | **DESIGN SPECIFIED** | Mục 2 (#2), 7.1; chờ test Emulator (`TC-37`, `TC-38`: `NOT VERIFIED`); deploy Cloud Tasks thật phụ thuộc Blaze Plan. |
| 4 | Lỗi #3: Immediate Dispatch Race (Symmetric post-commit dispatcher + broadcast cap 500 + re-read `agent_call_status` trong tx) | **DESIGN SPECIFIED** | Mục 2 (#3), 7.2; chờ test Emulator (`TC-46`, `TC-47`: `NOT VERIFIED`). |
| 5 | Lỗi #4: Transaction TOCTOU (Đọc lại Ticket/Conv và dựng `context` ngay trong `READ PHASE` của tx) | **DESIGN SPECIFIED** | Mục 2 (#4), 5.1; chờ test Emulator (`TC-48`: `NOT VERIFIED`). |
| 6 | Lỗi #5: Lazy Cleanup & Dual Locks (giải phóng có điều kiện cả Agent & Customer lock khi outbound quá hạn hoặc call doc missing) | **DESIGN SPECIFIED** | Mục 2 (#5), 5.1; chờ test Emulator (`TC-49`: `NOT VERIFIED`). |
| 7 | Lỗi #6: Caller Identity Binding (`authorizeOutgoingPeerCall` + Callee Gate + `used_*_peer_ids` anti-reuse) | **DESIGN SPECIFIED** | Mục 2 (#6), 4.2; chờ test Emulator (`TC-50`, `TC-22`, `TC-23`: `NOT VERIFIED`). |
| 8 | Lỗi #7: Atomic CRM Audit (Deterministic-ID `voice_call_assign_${callId}` / `voice_call_end_${callId}` / `privileged_pickup_${callId}` trong cùng tx) | **DESIGN SPECIFIED** | Mục 2 (#7), 4.2; chờ test Emulator (`TC-53`: `NOT VERIFIED`). |
| 9 | Lỗi #8: Index & Contract Consistency (14 index cũ + 14 index mới gồm Index #5 broadcast; phân loại 17 `onCall` / 2 `onTaskDispatched` / 1 `onSchedule` / 6 internal; sửa set difference; Reaper Branch 1–9) | **DESIGN SPECIFIED** | Mục 2 (#8), 4.1, 7.3, 8; chờ test Emulator (`TC-52`: `NOT VERIFIED`). |
| 10 | Lỗi #9: TTL Accuracy & đổi tên `call_handshakes` (tách Reaper cleanup khỏi GCP TTL test) | **DESIGN SPECIFIED** | Mục 2 (#9), 7.3 (`TC-42b`: `NOT VERIFIED`; `TC-42c` GCP TTL: `NOT VERIFIED`). |
| 11 | Thực thi toàn bộ 53 Test Cases (Unit, Rules Emulator, Functions Emulator, Browser `getStats()`, Live WebRTC) | **NOT VERIFIED** | Chưa triển khai code Stage 1–4. |
| 12 | Triển khai Production (Cloud Tasks, Cloud Scheduler, GCP TTL Policies & TURN over TLS 443 cho 4G Symmetric NAT) | **BLOCKED** | Bị chặn cho Production Go-Live bởi hạ tầng chưa cấp phát: (1) Firebase Blaze Plan, (2) máy chủ TURN Production + secret HMAC, (3) cấu hình TTL trên GCP Console. **KHÔNG chặn Stage 1 trên Emulator.** |

### 10.2. Danh sách Blocker còn lại
- **Blocker kiến trúc / thiết kế chặn Stage 1 (Emulator + Backend + Rules):** **0 BLOCKER.** Tất cả 9 lỗi vận hành & bảo mật của Stage 0.5.4 đã có đặc tả thống nhất, không mâu thuẫn nội tại và đối chiếu trực tiếp với mã nguồn hiện có.
- **Blocker hạ tầng chặn Production Go-Live (không chặn Stage 1–4 Demo/Emulator):** Blaze Plan cho Cloud Functions v2 / Cloud Tasks / Cloud Scheduler; TURN over TLS 443 cho mạng 4G/Symmetric NAT; đánh giá Self-hosted PeerServer (D4); cấu hình 5 Firestore TTL Policies trên GCP Console.

### 10.3. Đề xuất phạm vi triển khai Stage 1 (chỉ bắt đầu khi được phê duyệt)
1. **Domain & Validation:** Tạo `functions/src/shared/voiceCallDomain.ts` (Zod strict XOR, Peer ID regex đối chiếu `peerjs@1.5.5`, state transition validator, `calculateCallDurationSeconds` clamp `<= 7200s`, deterministic audit helpers); thêm `'voice_call_completed'` vào `TicketEventRecord['type']` trong `functions/src/shared/ticketDomain.ts`.
2. **Backend Endpoints & Core Logic (`functions/src/calls/`):** Triển khai 17 `onCall` endpoints, 2 `onTaskDispatched` wrappers (bypass enqueue khi `FUNCTIONS_EMULATOR === 'true'`), 1 `onSchedule` wrapper (`cleanupStaleVoiceCalls`), và 6 hàm lõi nội bộ (gồm `executeReaperPass` 9 nhánh, symmetric post-commit dispatcher, `executeDirectRoutingFallback`, `executeCallExpiryCheck`), export trong `functions/src/index.ts`.
3. **Rules & Indexes:** Cập nhật `firestore.rules` (Mục 3.2) và thêm 14 composite indexes mới vào `firestore.indexes.json` (giữ nguyên 14 index cũ, Mục 8).
4. **Kiểm thử Stage 1:**
   - Unit tests (`functions/test/voiceCallDomain.test.ts`).
   - Rules tests (`tests/voiceCall.rules.test.mjs`): đủ ma trận 4 role + `TC-51` (per-`customerUid` & 0 Staff UID) + `TC-52`.
   - Emulator Integration tests (`tests/voiceCall.emulator.test.mjs`): đủ `TC-46`–`TC-53` và các kịch bản concurrency, heartbeat độc lập, retry, anti-replay, Reaper 9 nhánh phân trang & overlap.
   - Hồi quy: `npm run build:functions`, `npm --prefix functions test`, `npm run test:rules`, `npm run test:e2e`.

---

> [!IMPORTANT]
> **DỪNG TẠI STAGE 0.5.4 VÀ CHỜ PHÊ DUYỆT:**  
> Tài liệu `NEXUSCRM_AI_PEERJS_STAGE_0_5_4.md` đã đóng đủ cả 9 nhóm blocker vận hành & bảo mật. Không có bất kỳ file source code, package, `firestore.rules` hay `firestore.indexes.json` nào bị thay đổi. Chờ lệnh phê duyệt chính thức của bạn để bắt đầu triển khai **Stage 1**.
