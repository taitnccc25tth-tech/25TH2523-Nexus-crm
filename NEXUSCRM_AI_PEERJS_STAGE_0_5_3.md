# NEXUSCRM AI – STAGE 0.5.3: FINAL RUNTIME-LOGIC CONSISTENCY & IMPLEMENTATION-READINESS REVIEW

> **Trạng thái tài liệu:** BẢN RÀ SOÁT NHẤT QUÁN LOGIC VẬN HÀNH & SẴN SÀNG TRIỂN KHAI (STAGE 0.5.3 — CHỈ AUDIT VÀ CẬP NHẬT TÀI LIỆU, KHÔNG SỬA SOURCE CODE, KHÔNG CÀI PACKAGE, KHÔNG SỬA FIRESTORE RULES, KHÔNG TRIỂN KHAI STAGE 1)  
> **Dự án:** NexusCRM AI (`d:\testcrm`)  
> **Kiến trúc giữ nguyên:** React 19 + TypeScript + Vite + Tailwind CSS + Firebase Auth + Cloud Firestore + Cloud Functions v2 + PeerJS (`1.5.5`) + WebRTC  
> **Quyết định nghiệp vụ đã thông qua (D1–D4):**
> - **D1:** Customer bắt buộc gọi từ **Ticket** hoặc **Conversation (Chat)** hiện có (input schema khóa chặt **XOR**: chỉ truyền `ticketId` hoặc `conversationId`, cấm client gửi `customerId`).
> - **D2:** Ưu tiên Agent phụ trách **15 giây** (`routingState = 'direct'`); nếu Agent phụ trách offline/bận/disabled hoặc bấm từ chối thì **fallback ngay**; sau 15 giây không nhận thì **broadcast** cho Agent đủ điều kiện.
> - **D3:** Dev/Test chạy `executeReaperPass(db, nowMs?)` trên Firebase Emulator; Production dùng Cloud Scheduler (`onSchedule`).
> - **D4:** Demo dùng PeerJS Cloud (`0.peerjs.com`, cấu hình qua biến môi trường); Production đánh giá Self-hosted PeerServer và bổ sung TURN over TLS 443 cấp credential ngắn hạn.

---

## MỤC LỤC
- **PHẦN A — PHÂN TÍCH & KHẮC PHỤC 7 NHÓM LỖI RUNTIME-LOGIC (ĐẦY ĐỦ 6 KHỐI/MỤC)**
  1. [Mục 1: Fallback Dispatch D2 & Xử Lý Quyền Ticket Khi Agent B Nhận Thay Agent A](#1-fallback-dispatch-d2--xử-lý-quyền-ticket-khi-agent-b-nhận-thay-agent-a)
  2. [Mục 2: Immediate Dispatch (`setAgentCallAvailability(true)` & `triggerDirectRoutingFallback`)](#2-immediate-dispatch-setagentcallavailabilitytrue--triggerdirectroutingfallback)
  3. [Mục 3: Customer Concurrency Lock (`customer_call_status/{customerUid}`)](#3-customer-concurrency-lock-customer_call_statuscustomeruid)
  4. [Mục 4: Per-Participant Heartbeat & Phát Hiện Đứt Mạng Một Chiều](#4-per-participant-heartbeat--phát-hiện-đứt-mạng-một-chiều)
  5. [Mục 5: Firestore TTL & Private Handshake Subcollection Retention](#5-firestore-ttl--private-handshake-subcollection-retention)
  6. [Mục 6: Role Authorization (`Agent` / `Manager` / `Admin` & Privileged Override Policy)](#6-role-authorization-agent--manager--admin--privileged-override-policy)
  7. [Mục 7: Các Vấn Đề Bổ Trợ (Phân Trang Eligible Staff, Tách `call_routing`, Retry Handshake, Trần 2 Giờ, `getStats()` Theo `report.id`)](#7-các-vấn-đề-bổ-trợ)
- **PHẦN B — ĐẶC TẢ KIẾN TRÚC, CONTRACTS, TRANSACTIONS, RULES, INDEXES & TEST PLAN ĐỒNG BỘ**
  8. [Mục 8: Kiến Trúc, Callable Contracts, Transaction Logic, State Machine, Rules, Indexes & Test Plan](#8-kiến-trúc-contracts-transactions-state-machine-rules-indexes--test-plan)
- **PHẦN C — TỰ ĐÁNH GIÁ TRUNG THỰC, BLOCKER, QUYẾT ĐỊNH & PHẠM VI STAGE 1**
  9. [Mục 9: Bảng Tự Đánh Giá, Blocker Còn Lại, Quyết Định Cần Xác Nhận & Phạm Vi Stage 1](#9-bảng-tự-đánh-giá-blocker-còn-lại-quyết-định-cần-xác-nhận--phạm-vi-stage-1)

---

### Bằng chứng kiểm tra trực tiếp từ Source Code & Registry (`PASS – VERIFIED`)
Các dữ kiện dưới đây đã được đọc trực tiếp từ workspace `d:\testcrm` và registry (chế độ chỉ đọc):
- `functions/src/shared/auth.ts`: `requireActiveProfile` đối soát song song Firebase Auth (`disabled !== true`) và `users/{uid}` (`exists`, `isActive === true`, email khớp Auth).
- `functions/src/shared/access.ts`: `assertTicketAccess` (agent: `assignedAgentId == uid || assignedAgentId == null`), `assertConversationAccess` (agent: `assignedAgentId == uid || assignedAgentId == null || status == 'waiting_agent'`), `requireCustomerId`, `assertAssignableStaff`.
- `functions/src/tickets/assignTicket.ts` & `functions/src/shared/audit.ts`: Agent chỉ tự nhận ticket `assignedAgentId == null`, không được chiếm ticket của đồng nghiệp (`AGENT_CANNOT_ASSIGN_OTHERS`); ghi audit qua `writeTicketEvent(ticketId, buildTicketEvent(...))`.
- `functions/src/users/provisionUser.ts`: Sử dụng `import { logger } from 'firebase-functions'`; không có ràng buộc 1-1 duy nhất giữa `customerId` và `uid` (một tổ chức B2B có thể có nhiều user cùng `customerId`).
- `functions/src/shared/rateLimit.ts` & `functions/src/ai/requestAssistantHandoff.ts`: `enforceRateLimit` ném `Error('RATE_LIMIT_EXCEEDED')`, caller wrap sang `HttpsError('resource-exhausted', 'RATE_LIMIT_EXCEEDED')`.
- `functions/src/shared/appCheck.ts` & `functions/src/index.ts`: App Check opt-in toàn cục qua `setGlobalOptions`; hiện export 30 callables.
- `firestore.rules` & `firestore.indexes.json`: Default-deny client writes; 14 composite indexes trên `conversations` (4), `messages` (1), `tickets` (9).
- `functions/node_modules/firebase-functions/package.json` (`7.4.0`): Có export `./v2/scheduler` (`onSchedule`).
- `peerjs@1.5.5` (`dist/types.d.ts` & `dist/bundler.mjs`): `MediaConnection` kế thừa `BaseConnection` có `peerConnection: RTCPeerConnection` và event `iceStateChanged`; ở runtime `peerConnection` là `undefined` trước `.answer()` và bị gán `null` trong `cleanup()`.

---

## 1. FALLBACK DISPATCH D2 & XỬ LÝ QUYỀN TICKET KHI AGENT B NHẬN THAY AGENT A

### 1.1. Lỗi phát hiện
1. Trong mã Reaper bản `0.5.2-rev2`, dòng `eligibleAgentUids: nextEligible.length > 0 ? nextEligible : fresh.eligibleAgentUids` **giữ lại Agent đã offline hoặc đã từ chối** trong `eligibleAgentUids` khi đội ngũ không còn ai online.
2. Chưa khóa quy tắc rõ ràng khi Agent B nhận cuộc gọi fallback cho Ticket vốn đang gán cho Agent A so với `assertTicketAccess` và `assignTicket.ts` hiện có.

### 1.2. Điều kiện tái hiện
- **Kịch bản A:** Ticket gán cho Agent A (`direct`, `eligibleAgentUids = [A]`). Trong 15s, Agent A đóng tab (lease hết hạn) hoặc bấm `rejectVoiceCall`, đồng thời không có Agent B nào đang online (`onlineStaffUids = []`). Sau 15s, nhánh fallback cũ giữ nguyên `eligibleAgentUids = [A]`, khiến Agent A (đã từ chối/offline) vẫn nằm trong danh sách đổ chuông.
- **Kịch bản B:** Ticket đã gán cho Agent A; sau 15s fallback sang Agent B. Agent B accept cuộc gọi rồi mở Ticket thì bị `assertTicketAccess` chặn `TICKET_OUT_OF_SCOPE`, hoặc nếu tự ghi đè `ticket.assignedAgentId = B` thì vi phạm RBAC `AGENT_CANNOT_ASSIGN_OTHERS`.

### 1.3. Phương án sửa
1. **Định nghĩa 6 điều kiện bắt buộc của Agent đủ điều kiện:** `users/{uid}.isActive === true` + role thuộc staff (`agent`/`manager`/`admin`) + `agent_call_status`: `isAcceptingCalls === true`, `currentCallId === null`, `activeSessionId !== null`, `activePeerId !== null`, `leaseExpireAt > now` + `uid` **không** thuộc `rejectedByAgentUids`.
2. **Xử lý khi không còn Agent đủ điều kiện (`nextEligible.length === 0`):**
   - Trong `rejectVoiceCall`: chuyển ngay `calls.status = 'rejected'`, `endReason = 'rejected'`, đóng `call_routing` (`status = 'closed', eligibleAgentUids = []`), thu hồi + xóa sạch trường định danh trên `private/handshake`, và giải phóng có điều kiện `customer_call_status/{customerUid}.activeCallId = null`.
   - Trong fallback 15s (`triggerDirectRoutingFallback` hoặc Reaper Nhánh 1): chuyển `calls.status = 'requested'`, `call_routing.status = 'queued'`, `routingState = 'queued'`, `routingExpireAt = null`, **`eligibleAgentUids = []`** (tuyệt đối không giữ lại `priorityAgentId` offline/đã từ chối!). Nếu có Agent lên ca trước mốc 45s thì `setAgentCallAvailability(true)` sẽ đẩy ngay sang `ringing`; quá 45s thì chuyển `expired`.
3. **Quyền truy cập Ticket/Conversation khi Agent B nhận fallback:**
   - Nếu Ticket/Conversation ban đầu **chưa gán (`assignedAgentId == null`)**: `acceptCustomerVoiceCall` tự động gán `assignedAgentId = AgentB` (đúng quy tắc `assignTicket.ts` / `escalateConversation.ts`) + ghi audit event `assigned` qua `writeTicketEvent`.
   - Nếu Ticket/Conversation **đã gán cho Agent A**: **KHÔNG** cướp `ticket.assignedAgentId` của Agent A; cấp **Call-Scoped Context Snapshot tối thiểu** (`ticketNumber`, `subject`, `category`, `priority`, `status`, `isFallbackCoverage: true` — không lộ internal notes của Agent A) ngay trên `calls/{callId}` (đọc được vì `calls.assignedAgentId == AgentB`), và sau `endVoiceCall` ghi một system event kiểm toán vào `tickets/{ticketId}/events` (`voice_call_fallback_handled`).

### 1.4. Luồng dữ liệu Trước / Sau
- **Trước (lỗi):** `ringing (direct, eligible=[A])` $\xrightarrow{\text{A offline/reject, 0 khác}}$ `ringing (broadcast, eligible=[A])` *(Agent A vẫn nhận chuông!)*.
- **Sau (đã sửa):**
  - `rejectVoiceCall` (còn B): `call_routing`: `direct [A]` $\rightarrow$ `broadcast [B]`, `rejectedByAgentUids=[A]` (A lập tức mất chuông).
  - `rejectVoiceCall` (0 người còn lại): `calls.status='rejected'`, `call_routing.eligibleAgentUids=[]`, `customer_call_status.activeCallId=null`.
  - Fallback 15s (0 người online): `calls.status='requested'`, `call_routing.status='queued'`, `call_routing.eligibleAgentUids=[]`.

### 1.5. Test Case
- **TC-17:** Agent A từ chối ở `direct` khi Agent B online $\rightarrow$ fallback ngay sang `[B]` (không còn A); sau đó B cũng từ chối $\rightarrow$ `status='rejected'`, `eligibleAgentUids=[]`, giải phóng `customer_call_status`.
- **TC-18:** Agent B nhận fallback cho (a) ticket đã gán Agent A (chỉ thấy `contextSnapshot`, không cướp `assignedAgentId`, không đọc được internal notes của A) và (b) ticket unassigned (được gán tự động + ghi event `assigned`).
- **TC-32:** Toàn bộ Agent offline sau 15s $\rightarrow$ `status='requested'`, `call_routing.status='queued'`, `eligibleAgentUids=[]`.

### 1.6. Trạng thái
- **`DESIGN SPECIFIED`** *(cần kiểm chứng Emulator ở Stage 1: `NOT VERIFIED`)*.

---

## 2. IMMEDIATE DISPATCH (`setAgentCallAvailability(true)` & `triggerDirectRoutingFallback`)

### 2.1. Lỗi phát hiện
1. Cuộc gọi chỉ sống **45 giây**, cửa sổ ưu tiên direct chỉ dài **15 giây**, trong khi Cloud Scheduler chỉ chạy tối thiểu **1 phút/lần**. Nếu chỉ trông chờ Reaper, cuộc gọi ở trạng thái `requested`/`queued` hoặc cần fallback 15s sẽ bị trễ nghiêm trọng hoặc hết hạn trước khi Agent kịp thấy chuông.
2. `triggerDirectRoutingFallback({ callId })` ở bản `0.5.2-rev2` mới được nêu ở mục Rủi ro, chưa có hợp đồng API, transaction logic và test case đồng bộ.

### 2.2. Điều kiện tái hiện
- **Kịch bản A:** Tại `t = 0s`, 0 Agent online $\rightarrow$ Customer gọi $\rightarrow$ `status = 'requested'`, `expireAt = t + 45s`. Tại `t = 5s`, Agent A bật `setAgentCallAvailability(true)`. Nếu không dispatch tức thời, Reaper có thể tới `t = 55s` mới chạy $\rightarrow$ cuộc gọi đã hết hạn dù Agent online suốt 40 giây.
- **Kịch bản B:** Tại `t = 0s`, call vào `direct` cho Agent A (`routingExpireAt = t + 15s`). Agent A không bấm gì. Nếu không có `triggerDirectRoutingFallback`, Agent B phải đợi tới chu kỳ cron tiếp theo (có thể 45–55s) mới thấy chuông.

### 2.3. Phương án sửa
1. **`setAgentCallAvailability({ isAcceptingCalls: true, sessionId })` bắt buộc dispatch ngay lập tức:**
   - Sau khi xác minh lease và cập nhật `isAcceptingCalls = true` (khi `currentCallId === null`), callable truy vấn `call_routing` với `status == 'queued' && expireAt > now` (order `expireAt asc`, limit 10) **và** các cuộc gọi `status == 'ringing' && routingState == 'broadcast' && expireAt > now` (limit 10).
   - Với từng cuộc gọi hợp lệ (`!rejectedByAgentUids.includes(profile.uid)`), chạy transaction đọc `callRef`, `routingRef`, `agentStatusRef` (**ALL READS BEFORE WRITES**):
     - Nếu `call.status === 'requested' && routing.status === 'queued' && call.expireAt > now`: chuyển ngay `call.status = 'ringing'`, `routing.status = 'ringing'`, `routingState = 'broadcast'`, `eligibleAgentUids = [profile.uid]`.
     - Nếu `call.status === 'ringing' && routing.routingState === 'broadcast' && call.expireAt > now`: thêm `profile.uid` vào `routing.eligibleAgentUids` (tối đa `MAX_BROADCAST_ELIGIBLE_AGENTS`).
2. **Chuẩn hóa đầy đủ `triggerDirectRoutingFallback({ callId })`:**
   - Client Customer đặt timer chính xác 15 giây khi thấy cuộc gọi ở `direct`. Khi chạm mốc 15s, gọi `triggerDirectRoutingFallback({ callId })`.
   - Backend query `onlineStaffUids` ngoài transaction; trong transaction đọc `callRef`, `routingRef` (**ALL READS BEFORE WRITES**), **bắt buộc xác minh `routing.routingExpireAt.toMillis() <= nowMs`** (chống client gọi sớm trước 15s!), `call.expireAt.toMillis() > nowMs`, `call.status === 'ringing'`, `routing.routingState === 'direct'`, rồi chuyển sang `broadcast` hoặc `queued` (`eligibleAgentUids = []`).
   - **Dự phòng khi Customer đóng tab trước 15s:** `executeReaperPass` Nhánh 1 thực hiện cùng logic trên để đảm bảo cuộc gọi không bao giờ treo khi tab Customer bị đóng/mất mạng.

### 2.4. Luồng dữ liệu Trước / Sau
- **Trước:** `setAgentCallAvailability(true)` chỉ set cờ boolean $\rightarrow$ đợi Reaper 60s. Fallback 15s chỉ trông vào Reaper 60s.
- **Sau:**
  - `setAgentCallAvailability(true)` $\rightarrow$ đọc hàng đợi `queued` còn hạn $\rightarrow$ transaction đẩy ngay `requested -> ringing` trong < 1 giây.
  - Tại `t = 15s`: Customer timer $\rightarrow$ `triggerDirectRoutingFallback({ callId })` $\rightarrow$ backend xác minh `routingExpireAt <= now` $\rightarrow$ `broadcast` tức thời đúng giây 15; nếu tab Customer đóng trước 15s $\rightarrow$ Reaper Nhánh 1 xử lý dự phòng.

### 2.5. Test Case
- **TC-08c:** Gọi khi 0 Agent online (`requested`); 3 giây sau Agent bật `setAgentCallAvailability(true)` (KHÔNG chạy Reaper) $\rightarrow$ cuộc gọi lập tức chuyển `ringing` với `eligibleAgentUids = [Agent]`.
- **TC-37:** Gọi `triggerDirectRoutingFallback` ở `t = 10s` (< 15s) $\rightarrow$ bị chặn `DIRECT_ROUTING_NOT_EXPIRED_YET`; gọi ở `t = 15.1s` $\rightarrow$ chuyển ngay sang `broadcast` cho Agent B.
- **TC-38:** Tab Customer đóng ngay sau khi tạo cuộc gọi (không gọi `triggerDirectRoutingFallback`) $\rightarrow$ `executeReaperPass(db, t + 16s)` vẫn chuyển `direct -> broadcast` và `executeReaperPass(db, t + 46s)` chuyển `missed` + giải phóng `customer_call_status`.

### 2.6. Trạng thái
- **`DESIGN SPECIFIED`** *(cần kiểm chứng Emulator ở Stage 1: `NOT VERIFIED`)*.

---

## 3. CUSTOMER CONCURRENCY LOCK (`customer_call_status/{customerUid}`)

### 3.1. Lỗi phát hiện
Ở bản `0.5.2-rev2`, kiểm tra `ACTIVE_CALL_EXISTS` cho Customer chỉ là một query đọc `calls` nằm **bên ngoài transaction**. Do Firestore không khóa tập kết quả của query đọc ngoài transaction, hai yêu cầu đồng thời vẫn vượt qua kiểm tra cùng lúc.

### 3.2. Điều kiện tái hiện
- **Tái hiện A (2 tab Customer):** Customer mở 2 tab Portal và bấm "Gọi hỗ trợ" cùng lúc $\rightarrow$ cả 2 request query `calls` thấy 0 active call $\rightarrow$ tạo ra 2 cuộc gọi active song song cho cùng 1 khách hàng.
- **Tái hiện B (2 Agent gọi cùng 1 Customer):** Agent 1 (mở Ticket #1) và Agent 2 (mở Ticket #2 của cùng Customer X) đồng thời gọi `initiateAgentVoiceCall` $\rightarrow$ cả 2 cùng thấy 0 active call $\rightarrow$ tạo 2 cuộc gọi đổ chuông chồng nhau trên Portal của Customer X và khóa cả 2 Agent.

### 3.3. Phương án sửa
Bổ sung collection khóa nguyên tử **`customer_call_status/{customerUid}`**:
```typescript
export interface CustomerCallStatusRecord {
  customerUid: string
  customerId: string
  activeCallId: string | null
  updatedAt: Timestamp
}
```
1. **`requestCustomerVoiceCall`:** Đọc `customerLockRef = db.collection('customer_call_status').doc(profile.uid)` **bên trong transaction tạo cuộc gọi**. Nếu `activeCallId !== null`, đọc tiếp `existingCallRef = db.collection('calls').doc(activeCallId)` trong cùng `READ PHASE`:
   - Nếu `existingCall` còn active và chưa quá hạn (`expireAt > now` với `requested`/`ringing`, hoặc đang `accepted`/`connecting`/`connected`) $\rightarrow$ ném `HttpsError('failed-precondition', 'ACTIVE_CALL_EXISTS')`.
   - Nếu `existingCall` đã ở trạng thái cuối (hoặc `requested`/`ringing` đã quá `expireAt <= now`) $\rightarrow$ cho phép dọn lazy (đóng call cũ nếu quá hạn) và cấp lock `activeCallId = newCallId` trong cùng transaction!
2. **`initiateAgentVoiceCall`:** Giải quyết `customerUid` hợp lệ (ưu tiên `createdBy` nếu là customer active thuộc `customerId`, hoặc tra `users` có `role == 'customer' && customerId == resolvedCustomerId && isActive == true`; nếu B2B có > 1 tài khoản Portal active mà chưa chỉ định rõ thì trả `AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET`). Trong cùng transaction đọc **CẢ** `agentStatusRef` (`agent_call_status/{profile.uid}`) **VÀ** `customerLockRef` (`customer_call_status/{customerUid}`) trước mọi write; chỉ commit khi `agentStatus.currentCallId === null && (customerLock.activeCallId === null || existingCall đã kết thúc/hết hạn)` và khóa nguyên tử cả hai (`agent.currentCallId = callId`, `customer.activeCallId = callId`).
3. **Giải phóng có điều kiện ở mọi nhánh kết thúc:** `endVoiceCall`, `rejectVoiceCall`, `retryVoiceCallHandshake` (khi fail), và mọi nhánh terminal của `executeReaperPass` (Nhánh 2, 3, 4a, 4b, 4c) đều đọc `customerLockRef` trong `READ PHASE` và **chỉ đặt `activeCallId = null` khi `customerLockSnap.data()?.activeCallId === callId`**.

### 3.4. Luồng dữ liệu Trước / Sau
- **Trước (lỗi):** `query(calls, customerId)` (ngoài tx) $\rightarrow$ `writeBatch(create call)` *(2 request song song đều tạo call!)*.
- **Sau (đã sửa):** `db.runTransaction` đọc `customer_call_status/{customerUid}` (+ `agent_call_status/{agentUid}` nếu outbound) $\rightarrow$ Firestore tuần tự hóa contention trên cùng 1 document lock $\rightarrow$ đúng 1 request tạo call & set `activeCallId = callId`; request còn lại retry tx, thấy `activeCallId != null` $\rightarrow$ bị chặn ngay `ACTIVE_CALL_EXISTS` / `CUSTOMER_ALREADY_IN_CALL`.

### 3.5. Test Case
- **TC-39:** 2 tab Customer gửi `Promise.all([requestCustomerVoiceCall(tab1), requestCustomerVoiceCall(tab2)])` $\rightarrow$ đúng 1 call được tạo, request kia nhận `ACTIVE_CALL_EXISTS`, `customer_call_status.activeCallId` trỏ đúng call thắng.
- **TC-40:** Agent 1 (Ticket #1) và Agent 2 (Ticket #2 của cùng Customer X) gửi `Promise.all([initiateAgentVoiceCall(A1), initiateAgentVoiceCall(A2)])` $\rightarrow$ đúng 1 Agent thành công, Agent thua nhận `CUSTOMER_ALREADY_IN_CALL` và `agent_call_status` của Agent thua giữ nguyên `currentCallId = null`.
- **TC-40b:** `endVoiceCall` / Reaper trên `call-OLD` khi `customer_call_status.activeCallId === 'call-NEW'` $\rightarrow$ không xóa khóa của `call-NEW`.

### 3.6. Trạng thái
- **`DESIGN SPECIFIED`** *(cần kiểm chứng Emulator concurrency ở Stage 1: `NOT VERIFIED`)*.

---

## 4. PER-PARTICIPANT HEARTBEAT & PHÁT HIỆN ĐỨT MẠNG MỘT CHIỀU

### 4.1. Lỗi phát hiện
Trong `0.5.2-rev2`, Reaper Nhánh 4a chỉ query trường gộp `lastActivityAt <= now - 60s`. Khi một đầu mất mạng nhưng đầu kia vẫn online và gửi `pingVoiceCallHeartbeat` mỗi 20s, `lastActivityAt` liên tục được làm mới, khiến Reaper **không bao giờ phát hiện** cuộc gọi đã đứt mạng một chiều!

### 4.2. Điều kiện tái hiện
Cuộc gọi đang `connected`. Tại `t = 100s`, Customer rớt mạng 4G (không đóng trình duyệt, không gửi được `endVoiceCall`). Agent vẫn online và trình duyệt Agent tiếp tục ping mỗi 20s (`t = 120s, 140s, 160s, ...`). `lastActivityAt` luôn `< 20s` trước `now`, nên Nhánh 4a cũ không bao giờ khớp và cuộc gọi treo đến tận trần 2 giờ!

### 4.3. Phương án sửa
1. **Khởi tạo bắt buộc 2 mốc khi vào `connected`:** Khi `confirmVoiceCallConnected` chuyển cuộc gọi sang `status = 'connected'`, ghi đồng thời **cả hai** `customerLastHeartbeatAt = serverTimestamp()` và `agentLastHeartbeatAt = serverTimestamp()`.
2. **Cập nhật tách biệt theo participant trong `pingVoiceCallHeartbeat`:**
   - Customer ping $\rightarrow$ chỉ cập nhật `customerLastHeartbeatAt = serverTimestamp()` (và `lastActivityAt`). **Không đụng tới `agentLastHeartbeatAt`.**
   - Agent ping $\rightarrow$ chỉ cập nhật `agentLastHeartbeatAt = serverTimestamp()` (và `lastActivityAt` + `agent_call_status.leaseExpireAt`). **Không đụng tới `customerLastHeartbeatAt`.**
3. **Reaper tách 3 nhánh query độc lập cho `connected`:**
   - **Nhánh 4a (Customer mất heartbeat > 60s):** `calls.where('status','==','connected').where('customerLastHeartbeatAt','<=', now - 60_000).orderBy('customerLastHeartbeatAt','asc')`.
   - **Nhánh 4b (Agent mất heartbeat > 60s):** `calls.where('status','==','connected').where('agentLastHeartbeatAt','<=', now - 60_000).orderBy('agentLastHeartbeatAt','asc')`.
   - **Nhánh 4c (Trần 2 giờ):** `calls.where('status','==','connected').where('maxDurationAt','<=', now).orderBy('maxDurationAt','asc')`.
4. **Thống nhất `endReason` & công thức `durationSeconds`:**
   - Cả Nhánh 4a và 4b đều đặt `status = 'ended'`, **`endReason = 'network_interrupted'`**, ghi thêm `interruptedBy: 'customer' | 'agent' | 'both'` để truy vết.
   - Mốc kết thúc tính thời lượng cho `network_interrupted`: `anchorEndMs = Math.min(customerLastHeartbeatAtMs, agentLastHeartbeatAtMs)` (thời điểm cuối cùng **cả hai đầu** còn xác nhận sống), sau đó qua `calculateCallDurationSeconds(connectedAtMs, anchorEndMs, 7200)`.
   - Giải phóng có điều kiện cả `agent_call_status.currentCallId` và `customer_call_status.activeCallId`.

### 4.4. Luồng dữ liệu Trước / Sau
- **Trước (lỗi):** Customer mất mạng $\rightarrow$ Agent vẫn ping $\rightarrow$ `lastActivityAt` luôn mới $\rightarrow$ cuộc gọi treo 2 giờ.
- **Sau (đã sửa):** Customer mất mạng tại `t = 100s` $\rightarrow$ Agent vẫn ping (`agentLastHeartbeatAt = t + 65s`), nhưng `customerLastHeartbeatAt` đứng ở `t = 100s` $\rightarrow$ tại `t = 165s`, Reaper Nhánh 4a khớp `customerLastHeartbeatAt <= now - 60s` $\rightarrow$ kết thúc `ended` (`endReason = 'network_interrupted'`, `interruptedBy = 'customer'`), `durationSeconds` tính tới `t = 100s`, giải phóng cả Agent lock & Customer lock.

### 4.5. Test Case
- **TC-41a:** Cuộc gọi `connected`; Customer ngừng heartbeat > 60s trong khi Agent vẫn gọi `pingVoiceCallHeartbeat` đều đặn $\rightarrow$ `executeReaperPass` kết thúc cuộc gọi với `status = 'ended'`, `endReason = 'network_interrupted'`, `durationSeconds` neo theo `customerLastHeartbeatAt`, giải phóng cả 2 lock.
- **TC-41b:** Ngược lại — Agent ngừng heartbeat > 60s trong khi Customer vẫn ping $\rightarrow$ `executeReaperPass` kết thúc cuộc gọi với `endReason = 'network_interrupted'`, `durationSeconds` neo theo `agentLastHeartbeatAt`, giải phóng cả 2 lock.

### 4.6. Trạng thái
- **`DESIGN SPECIFIED`** *(cần kiểm chứng Emulator ở Stage 1: `NOT VERIFIED`)*.

---

## 5. FIRESTORE TTL & PRIVATE HANDSHAKE SUBCOLLECTION RETENTION

### 5.1. Lỗi phát hiện
Firestore TTL policy trên collection cha `/calls/{callId}` **KHÔNG tự động xóa subcollection con** `/calls/{callId}/private/handshake`. Ngoài ra, khi cuộc gọi kết thúc ở `0.5.2-rev2`, mới xóa `customerPeerId` và `agentPeerId`, chưa xóa các trường `expectedCallerUid`, `expectedCalleeUid`, `expectedCallerPeerId`, `expectedCalleePeerId`, `calleeSessionId`.

### 5.2. Điều kiện tái hiện
Sau 90 ngày, Firestore TTL xóa `/calls/{callId}`. Subcollection `/calls/{callId}/private/handshake` không có TTL riêng và không có tiến trình dọn nên tồn tại mồ côi vô thời hạn trong Firestore, vẫn lưu `expectedCallerUid`, `expectedCalleeUid`, `expectedCallerPeerId`, `expectedCalleePeerId`.

### 5.3. Phương án sửa (3 lớp bảo vệ)
1. **Xóa sạch dữ liệu nhạy cảm ngay khi cuộc gọi kết thúc (Immediate Scrubbing):**
   Trong mọi nhánh terminal (`endVoiceCall`, `rejectVoiceCall`, `retryVoiceCallHandshake` fail, Reaper Nhánh 2/3/4), cập nhật `/calls/{callId}/private/handshake`:
   - `isRevoked: true`, `revokedAt: serverTimestamp()`
   - Xóa sạch toàn bộ 7 trường định danh/định tuyến: `customerPeerId: null`, `agentPeerId: null`, `expectedCallerUid: null`, `expectedCalleeUid: null`, `expectedCallerPeerId: null`, `expectedCalleePeerId: null`, `calleeSessionId: null`.
   - Đặt `ttlDeleteAt: Timestamp.fromMillis(nowMs + 24 * 60 * 60 * 1000)` (**24 giờ** sau kết thúc — ngắn hơn rất nhiều so với 90 ngày của parent `calls/{callId}`!).
   - Khi mới tạo `private/handshake`, đặt sẵn `ttlDeleteAt = createdAt + 24h` làm hạn mặc định an toàn.
2. **Chính sách Firestore TTL độc lập cho 3 collection/group (Production):**
   - Collection `calls` (field `ttlDeleteAt`): **90 ngày** (lưu lịch sử nghiệp vụ).
   - Collection `call_routing` (field `ttlDeleteAt`): **7 ngày**.
   - Collection group `private` (field `ttlDeleteAt`): **24 giờ** (bảo đảm document con bị xóa trước parent 89 ngày!).
3. **Reaper Nhánh 6 — Active Subcollection Cleanup (bảo đảm cho cả môi trường không bật TTL / Emulator):**
   - `executeReaperPass` quét phân trang `db.collectionGroup('private').where('isRevoked', '==', true).where('ttlDeleteAt', '<=', nowTs).orderBy('ttlDeleteAt', 'asc')` $\rightarrow$ transaction recheck `isRevoked === true && ttlDeleteAt <= nowMs` $\rightarrow$ `tx.delete(doc.ref)`.

### 5.4. Luồng dữ liệu Trước / Sau
- **Trước (lỗi):** Call kết thúc $\rightarrow$ `private/handshake` vẫn giữ `expected*Uid/PeerId`, không có `ttlDeleteAt` $\rightarrow$ sau 90 ngày parent bị xóa nhưng subcollection sống mãi.
- **Sau (đã sửa):** Call kết thúc $\rightarrow$ scrub 7 trường về `null` + đặt `ttlDeleteAt = +24h` $\rightarrow$ sau 24 giờ bị xóa bởi Firestore TTL (Collection Group `private`) và/hoặc Reaper Nhánh 6 $\rightarrow$ 0 document mồ côi khi parent bị xóa sau 90 ngày.

### 5.5. Test Case
- **TC-42a:** Sau `endVoiceCall` / `rejectVoiceCall` / Reaper expire, đọc `calls/{id}/private/handshake` bằng Admin SDK $\rightarrow$ xác minh toàn bộ 7 trường (`customerPeerId`, `agentPeerId`, `expectedCallerUid`, `expectedCalleeUid`, `expectedCallerPeerId`, `expectedCalleePeerId`, `calleeSessionId`) đều là `null`, `isRevoked === true`, và có `ttlDeleteAt` hợp lệ.
- **TC-42b:** Chạy `executeReaperPass(db, nowMs + 25h)` $\rightarrow$ document `calls/{id}/private/handshake` bị xóa hoàn toàn (`!snap.exists`), trong khi `calls/{id}` lịch sử 90 ngày vẫn nguyên vẹn.

### 5.6. Trạng thái
- **`DESIGN SPECIFIED`** *(cần kiểm chứng Emulator ở Stage 1: `NOT VERIFIED`; TTL policy Production chỉ cấu hình khi deploy `NOT VERIFIED`)*.

---

## 6. ROLE AUTHORIZATION (`AGENT` / `MANAGER` / `ADMIN` & PRIVILEGED OVERRIDE POLICY)

### 6.1. Lỗi phát hiện
Ở bản `0.5.2-rev2`, đoạn `if (profile.role === 'agent') { check eligibleAgentUids }` vô tình cho phép `manager` và `admin` nhận cuộc gọi nằm ngoài `eligibleAgentUids` một cách âm thầm mà không có cờ ý định rõ ràng và không có audit log.

### 6.2. Điều kiện tái hiện
Cuộc gọi đang `direct` 15s cho Agent A (`eligibleAgentUids = [AgentA]`). Một Manager không bật ca trực gọi `acceptCustomerVoiceCall({ callId, sessionId, agentPeerId })` thông thường và vô tình giành mất cuộc gọi đang ưu tiên của Agent A mà không để lại dấu vết kiểm toán.

### 6.3. Phương án sửa (Chính sách Strict Default + Explicit Privileged Override)
1. **Quy tắc mặc định cho MỌI Staff (`agent`, `manager`, `admin`):**
   Khi gọi `acceptCustomerVoiceCall` bình thường (`privilegedOverride` không đặt hoặc `false`), **MỌI role (kể cả Admin & Manager) đều BẮT BUỘC** thỏa `routing.status === 'ringing' && routing.eligibleAgentUids.includes(profile.uid)` và `agentStatus.isAcceptingCalls === true`.
2. **Chính sách Privileged Override (CHỈ `manager` và `admin`):**
   - Để tiếp nhận khẩn cấp cuộc gọi đang `requested` (0 agent online) hoặc `ringing` ngoài `eligibleAgentUids`, Manager/Admin phải truyền tường minh `{ privilegedOverride: true, overrideReason: string (5–200 ký tự) }`.
   - Nếu `agent` truyền `privilegedOverride: true` $\rightarrow$ ném ngay `permission-denied` (`PRIVILEGED_OVERRIDE_REQUIRES_MANAGER_OR_ADMIN`).
   - Manager/Admin dùng `privilegedOverride: true` **VẪN BẮT BUỘC** thỏa toàn bộ Session Lease (`activeSessionId === sessionId`, `activePeerId === agentPeerId`, `leaseExpireAt > now`, `currentCallId === null`) — không bao giờ bypass an toàn phiên hay concurrency lock!
   - **Audit Log bắt buộc:** Trong cùng transaction, đánh dấu `calls/{callId}.acceptedViaPrivilegedOverride = true` và tạo 1 document append-only trong **`voice_call_audit_logs`** (`allow read, write: if false;` trên client) chứa `{ eventType: 'privileged_call_pickup', callId, actorUid, actorRole, previousStatus, previousEligibleAgentUids, priorityAgentId, overrideReason, createdAt }`.

### 6.4. Luồng dữ liệu Trước / Sau
- **Trước (lỗi):** Manager/Admin mặc định vượt qua kiểm tra `eligibleAgentUids` không cần khai báo, không có audit log.
- **Sau (đã sửa):**
  - `Agent` ngoài `eligibleAgentUids` (dù bật `privilegedOverride: true`) $\rightarrow$ `DENY`.
  - `Manager`/`Admin` ngoài `eligibleAgentUids` với `privilegedOverride: false/undefined` $\rightarrow$ `DENY (CALL_NOT_ROUTED_TO_AGENT)`.
  - `Manager`/`Admin` ngoài `eligibleAgentUids` với `privilegedOverride: true` + `overrideReason` + Session Lease hợp lệ $\rightarrow$ `ALLOW` + ghi bất biến `voice_call_audit_logs`.

### 6.5. Test Case
- **TC-43a:** `Agent` ngoài `eligibleAgentUids` gọi `acceptCustomerVoiceCall` (cả có và không có `privilegedOverride: true`) $\rightarrow$ bị từ chối `permission-denied`.
- **TC-43b:** `Manager` / `Admin` ngoài `eligibleAgentUids` gọi bình thường (`privilegedOverride` bỏ trống) $\rightarrow$ bị từ chối `CALL_NOT_ROUTED_TO_AGENT`.
- **TC-43c:** `Manager` / `Admin` gọi với `privilegedOverride: true, overrideReason: 'Khách VIP cần hỗ trợ gấp'` (có Session Lease hợp lệ) $\rightarrow$ thành công, `calls.acceptedViaPrivilegedOverride === true`, và có bản ghi trong `voice_call_audit_logs`.
- **TC-43d:** `Manager` / `Admin` dùng `privilegedOverride: true` nhưng thiếu `overrideReason` hoặc đang có `currentCallId !== null` $\rightarrow$ bị từ chối.

### 6.6. Trạng thái
- **`DESIGN SPECIFIED`** *(cần kiểm chứng Emulator ở Stage 1: `NOT VERIFIED`)*.

---

## 7. CÁC VẤN ĐỀ BỔ TRỢ

### 7.1. Phân trang `listActiveAvailableStaffUids` (thay `limit(200)` cố định)
- **Lỗi phát hiện:** `listActiveAvailableStaffUids` dùng `.limit(200)` cố định; nếu vượt quá 200 agent trực sẽ cắt cụt im lặng và gọi `db.getAll(...200 refs)` trong một lần.
- **Điều kiện tái hiện:** Hệ thống mở rộng > 200 nhân viên trực đồng thời.
- **Phương án sửa:** Dùng vòng lặp phân trang `pageSize = 100` (`startAfter`, order `leaseExpireAt desc` — ưu tiên heartbeat mới nhất), mỗi trang đối soát `users/{uid}` theo chunk 100 refs (`db.getAll`), dừng khi đạt giới hạn kiến trúc công khai **`MAX_BROADCAST_ELIGIBLE_AGENTS = 500`** (giữ kích thước array ~15 KB, xa giới hạn 1 MiB của Firestore document). Nếu vượt ngưỡng 500, ghi `logger.warn('voice_call_eligible_staff_cap_reached', { cap: 500 })`.
- **Luồng dữ liệu Trước / Sau:** Trước: 1 query `.limit(200)` cắt ngầm $\rightarrow$ Sau: phân trang 100/trang, chunked `getAll`, giới hạn tường minh 500 có cảnh báo log.
- **Test Case:** **TC-44** (unit/emulator test với danh sách ứng viên vượt qua 1 trang phân trang và test hành vi chạm cap có log cảnh báo).
- **Trạng thái:** **`DESIGN SPECIFIED`**.

### 7.2. Tách `eligibleAgentUids` / `rejectedByAgentUids` khỏi document Customer đọc được
- **Lỗi phát hiện:** Đặt mảng `eligibleAgentUids`/`rejectedByAgentUids` trên `/calls/{callId}` làm Customer đọc được UID nhân viên nội bộ và biết ai từ chối mình.
- **Điều kiện tái hiện:** Customer mở DevTools đọc snapshot `/calls/{callId}` của chính mình.
- **Phương án sửa:** Tách hoàn toàn sang collection **`/call_routing/{callId}`** (Staff-only; Customer bị Rules chặn 100%). Document `/calls/{callId}` chỉ giữ dữ liệu cuộc gọi mà Customer được phép thấy.
- **Luồng dữ liệu Trước / Sau:** Trước: Customer đọc `calls/{id}` thấy `eligibleAgentUids: ['uid-a', 'uid-b']` $\rightarrow$ Sau: Customer đọc `calls/{id}` không có mảng UID nào; đọc `call_routing/{id}` bị `PERMISSION_DENIED`.
- **Test Case:** **TC-03**, **TC-28**.
- **Trạng thái:** **`DESIGN SPECIFIED`**.

### 7.3. Chính sách Retry Handshake khi `authorizeIncomingPeerConnection` thành công nhưng Media thất bại
- **Lỗi phát hiện:** Sau khi `authorizeIncomingPeerConnection` khóa `isHandshakeClaimed = true`, nếu WebRTC ICE/SDP lỗi thoáng qua trước `connected` thì không thể retry an toàn.
- **Điều kiện tái hiện:** `authorizeIncomingPeerConnection` trả `{ authorized: true }`, Callee gọi `answer()`, nhưng ICE gặp lỗi tạm thời trước khi đạt `connected`.
- **Phương án sửa:** Mỗi lần thử có `attemptId` (UUID) riêng, `maxAttempts = 2` trong cửa sổ cứng `handshakeWindowExpireAt = acceptedAt + 35s`. Callable `retryVoiceCallHandshake({ callId, failedAttemptId, sessionId? })` kiểm tra `currentAttemptNumber < 2 && now < handshakeWindowExpireAt`, cấp `attemptId` #2 và quay `connecting -> accepted`, giữ nguyên `attemptId` #1 và `connectionId` #1 trong `consumedAttemptIds` / `consumedConnectionIds` để cấm replay. Nếu hết lượt $\rightarrow$ chuyển `failed`, thu hồi handshake, giải phóng cả Agent lock & Customer lock. *(Giới hạn: chỉ áp dụng khi PeerJS socket 2 đầu vẫn mở trên Peer ID đã đăng ký; nếu socket đã chết thì gọi `endVoiceCall({ reason: 'connection_failed' })`.)*
- **Luồng dữ liệu Trước / Sau:** Trước: `connecting` lỗi $\rightarrow$ fail ngay $\rightarrow$ Sau: `connecting (attempt #1)` $\xrightarrow{\text{retry}}$ `accepted (attempt #2, new attemptId)` $\xrightarrow{\text{authorize}}$ `connecting (attempt #2)`; mọi replay attempt #1 bị từ chối `ATTEMPT_MISMATCH`/`ATTEMPT_ALREADY_CONSUMED`.
- **Test Case:** **TC-23**.
- **Trạng thái:** **`DESIGN SPECIFIED`**.

### 7.4. Trần `durationSeconds` khi `maxDurationAt` bị trễ do Cloud Scheduler
- **Lỗi phát hiện:** Nếu cuộc gọi chạm trần `maxDurationAt` (2 giờ = 7.200s) nhưng Cloud Scheduler chạy trễ 45 giây, tính `nowMs - connectedAtMs` sẽ ra `7245s` (> trần quy định 2 giờ!).
- **Điều kiện tái hiện:** `connectedAt = T`, `maxDurationAt = T + 7200s`, Reaper chạy lúc `T + 7245s`.
- **Phương án sửa:**
  1. Trong Reaper Nhánh 4c (`max_duration_exceeded`), dùng `anchorEndMs = fresh.maxDurationAt.toMillis()` (KHÔNG dùng `nowMs`).
  2. Tách hàm thuần `calculateCallDurationSeconds(connectedAtMs, endedAtMs, MAX_CALL_DURATION_SECONDS = 7200)` luôn clamp kết quả về `[0, 7200]` ở cả `endVoiceCall` và `executeReaperPass`.
- **Luồng dữ liệu Trước / Sau:** Trước: `durationSeconds = 7245` $\rightarrow$ Sau: `anchorEndMs = maxDurationAt` và clamp `<= 7200` $\rightarrow$ `durationSeconds === 7200`.
- **Test Case:** **TC-45** (unit + emulator test: Reaper chạy trễ 50s sau `maxDurationAt` $\rightarrow$ `durationSeconds === 7200`, không bao giờ vượt 7200).
- **Trạng thái:** **`DESIGN SPECIFIED`**.

### 7.5. WebRTC `getStats()` theo `report.id` & Xử lý Counter Reset (giữ nguyên chuẩn Stage 0.5.3)
- **Lỗi phát hiện:** Cộng gộp mù `inbound-rtp` không theo `report.id`; chưa xử lý counter reset (`s2 < s1`), missing report, `pc` đóng giữa `await`; ngưỡng 1000B/10pkt chưa được hiệu chỉnh thực nghiệm.
- **Điều kiện tái hiện:** SSRC đổi/reset giữa 2 mẫu hoặc bộ đếm tích lũy cũ đứng yên (`delta = 0`) hoặc `pc` đóng trong lúc `await pc.getStats()`.
- **Phương án sửa:** Thu thập `Map<string, { bytesReceived, packetsReceived }>` theo `report.id` cho tất cả `inbound-rtp` (`kind === 'audio'`), đối chiếu từng `report.id` giữa Mẫu 1 và Mẫu 2 (cách nhau 1500ms); bắt `counter_reset` (`s2 < s1`), `missing_report`, `pc_closed` (`try/catch`), `no_delta` (`deltaBytes === 0 || deltaPackets === 0`). Ghi rõ `deltaBytes > 0` chỉ xác nhận gói tin SRTP audio đến trình duyệt, **không** chứng minh người dùng nghe được âm thanh vật lý; ngưỡng nâng cao (như 1000B/10pkt) **không phải hằng số chuẩn WebRTC** và phải hiệu chỉnh thực nghiệm ở Stage 4.
- **Luồng dữ liệu Trước / Sau:** Trước: cộng tổng đơn lẻ, dễ âm/lỗi khi reset $\rightarrow$ Sau: đối chiếu `Map` theo `report.id`, phân loại rõ 6 kết quả (`ok`, `pc_not_connected`, `missing_report`, `counter_reset`, `no_delta`, `pc_closed`).
- **Test Case:** **TC-27** (5 nhánh mock `getStats()`), **TC-36** (đo thực tế trên 2 browser ở Stage 4).
- **Trạng thái:** **`DESIGN SPECIFIED`** *(hiệu chỉnh ngưỡng thực tế trên trình duyệt: `NOT VERIFIED`)*.

---

## 8. KIẾN TRÚC, CONTRACTS, TRANSACTIONS, STATE MACHINE, RULES, INDEXES & TEST PLAN

### 8.1. Sơ đồ kiến trúc cuối cùng (5 Collections + Subcollection Private)

```
                         ┌──────────────────────────────────────────────┐
                         │         PEERJS SIGNALING SERVER              │
                         │  Demo: 0.peerjs.com | Prod: Self-hosted      │
                         │  - Metadata chỉ chứa { callId, attemptId }   │
                         │  - KHÔNG chứa bearer secret / bí mật CRM     │
                         └──────────▲───────────────────────▲───────────┘
                                    │ WebSocket             │ WebSocket
       ┌────────────────────────────┴────────┐     ┌────────┴────────────────────────────┐
       │          CUSTOMER BROWSER           │◄───►│            AGENT BROWSER            │
       │  - Role='customer', 1 Peer/cuộc gọi │SRTP │  - Staff active, 1 Peer/ca trực     │
       │  - Timer 15s -> triggerFallback     │Audio│  - Session Lease (20s ping / 75s)   │
       │  - 2-sample getStats() theo ID      │     │  - 2-sample getStats() theo ID      │
       └──────────────────┬──────────────────┘     └──────────────────┬──────────────────┘
                          │ HTTPS onCall (Firebase Auth)              │ HTTPS onCall
                          ▼                                           ▼
       ┌─────────────────────────────────────────────────────────────────────────────────┐
       │                       FIREBASE CLOUD FUNCTIONS v2 (17)                          │
       │  [Presence]   acquireAgentTabSessionLease | setAgentCallAvailability (dispatch) │
       │               pingAgentHeartbeat                                                │
       │  [Inbound]    requestCustomerVoiceCall | acceptCustomerVoiceCall (override opt) │
       │               getCustomerHandshakeCredentials | triggerDirectRoutingFallback    │
       │  [Outbound]   initiateAgentVoiceCall | acceptIncomingAgentVoiceCall             │
       │               getAgentPeerCredentials                                           │
       │  [Handshake]  authorizeIncomingPeerConnection | retryVoiceCallHandshake         │
       │  [Lifecycle]  confirmVoiceCallConnected | pingVoiceCallHeartbeat                │
       │               rejectVoiceCall | endVoiceCall                                    │
       │  [Reaper]     executeReaperPass(db, nowMs?) | cleanupStaleVoiceCalls (1m cron)  │
       └─────────────────────────────────────┬───────────────────────────────────────────┘
                                             │ Admin SDK (ACID Transactions)
                                             ▼
       ┌─────────────────────────────────────────────────────────────────────────────────┐
       │                                CLOUD FIRESTORE                                  │
       │  1. /calls/{callId}                    [Participant view, TTL 90d, NO PeerID]   │
       │  2. /calls/{callId}/private/handshake  [PeerIDs & attempts, TTL 24h, DENY ALL]  │
       │  3. /call_routing/{callId}             [Staff-only queue, TTL 7d, Customer DENY]│
       │  4. /agent_call_status/{agentUid}      [Intent + Busy lock + Session Lease]     │
       │  5. /customer_call_status/{customerUid}[Customer atomic activeCallId lock]      │
       │  6. /voice_call_audit_logs/{logId}     [Privileged override audit, DENY ALL]    │
       └─────────────────────────────────────────────────────────────────────────────────┘
```

### 8.2. Bảng Callable Contracts thống nhất (17 Callables / Jobs)

| # | Callable / Job | Allowed Roles | Input Schema (`.strict()`) | Backend Authorization & Transaction Checks | Output | Lỗi có thể trả về (`HttpsError`) |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | `requestCustomerVoiceCall` | `customer` | `{ ticketId, customerPeerId }` **XOR** `{ conversationId, customerPeerId }` *(cấm `customerId`)* | `requireRole(['customer'])`, `enforceRateLimit(3/m)`, `requireCustomerId`, `assertTicketAccess` / `assertConversationAccess` (chặn `closed`), `listActiveAvailableStaffUids` (phân trang, ngoài tx). **Transaction:** đọc `customer_call_status/{uid}` (+ `existingCall` nếu `activeCallId != null`); chặn nếu còn active (`ACTIVE_CALL_EXISTS`); ghi nguyên tử `calls`, `call_routing`, `private/handshake` (`ttlDeleteAt=+24h`), `customer_call_status.activeCallId = callId`. | `{ callId, status, routingState, expireAtMs }` | `unauthenticated`, `permission-denied`, `invalid-argument`, `not-found`, `resource-exhausted`, `failed-precondition` (`TICKET_CLOSED`, `CONVERSATION_CLOSED`, `ACTIVE_CALL_EXISTS`) |
| **2** | `acceptCustomerVoiceCall` | `admin`, `manager`, `agent` | `{ callId, sessionId, agentPeerId, privilegedOverride?: boolean, overrideReason?: string(5..200) }` | `requireRole(staff)`. Nếu `privilegedOverride === true`: bắt buộc `isManagerOrAdmin` + có `overrideReason` (`agent` bị chặn `PRIVILEGED_OVERRIDE_REQUIRES_MANAGER_OR_ADMIN`). **Transaction (ALL READS FIRST):** đọc `call`, `routing`, `handshake`, `agentStatus`, `[ticket]`, `[conv]`. Kiểm tra `direction=='customer_to_agent'`, `expireAt > now`, Session Lease 4 điều kiện + `currentCallId == null`. Nếu `!privilegedOverride`: bắt buộc `routing.status=='ringing' && uid in routing.eligibleAgentUids && agent.isAcceptingCalls==true`. Đọc `customerPeerId` từ `private/handshake`. Ghi `accepted`, đóng `call_routing`, sinh `attemptId` #1, khóa `agent.currentCallId = callId` (giữ `isAcceptingCalls`), auto-assign nếu ticket/conv unassigned, ghi `voice_call_audit_logs` nếu override. | `{ callId, status: 'accepted', customerPeerId, attemptId, handshakeExpireAtMs, ticketAutoAssigned }` | `unauthenticated`, `permission-denied` (`CALL_NOT_ROUTED_TO_AGENT`, `PRIVILEGED_OVERRIDE_REQUIRES_MANAGER_OR_ADMIN`), `invalid-argument`, `not-found`, `failed-precondition` (`CALL_ALREADY_ACCEPTED_OR_CLOSED`, `CALL_EXPIRED`, `AGENT_NOT_ACCEPTING_CALLS`, `AGENT_SESSION_LEASE_MISMATCH`, `AGENT_PEER_ID_MISMATCH`, `AGENT_SESSION_LEASE_EXPIRED`, `AGENT_ALREADY_IN_ANOTHER_CALL`, `CUSTOMER_PEER_ID_MISSING`) |
| **3** | `initiateAgentVoiceCall` | `admin`, `manager`, `agent` | `{ ticketId, sessionId, agentPeerId, targetCustomerUid? }` **XOR** `{ conversationId, sessionId, agentPeerId, targetCustomerUid? }` *(cấm `customerId`)* | `requireRole(staff)`, `enforceRateLimit(5/m)`, `assertTicketAccess` / `assertConversationAccess` (chặn `closed`), xác định `customerUid` active từ `doc.customerId` (chống B2B mơ hồ). **Transaction (ALL READS FIRST):** đọc `agentStatusRef` VÀ `customer_call_status/{customerUid}` (+ `existingCall` nếu có). Kiểm tra Session Lease + `agent.currentCallId == null` + `customer.activeCallId` rảnh. Ghi nguyên tử `calls` (`agent_to_customer`, `ringing`), `private/handshake`, khóa cả `agent.currentCallId = callId` và `customer.activeCallId = callId`. | `{ callId, status: 'ringing', expireAtMs }` | `unauthenticated`, `permission-denied` (`TICKET_OUT_OF_SCOPE`, `CONVERSATION_OUT_OF_SCOPE`), `not-found` (`CUSTOMER_PORTAL_ACCOUNT_NOT_FOUND`), `resource-exhausted`, `failed-precondition` (`AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET`, `CUSTOMER_ALREADY_IN_CALL`, `AGENT_SESSION_LEASE_*`, `AGENT_ALREADY_IN_ANOTHER_CALL`) |
| **4** | `acceptIncomingAgentVoiceCall` | `customer` | `{ callId, customerPeerId }` | `requireRole(['customer'])`. **Transaction:** đọc `call`, `handshake`. Kiểm tra `direction=='agent_to_customer'`, `customerUid==profile.uid && customerId==profile.customerId`, `status=='ringing'`, `expireAt > now`, `!isRevoked`. Lưu `customerPeerId` + sinh `attemptId` #1 trong `private/handshake`, chuyển `accepted`. | `{ callId, status: 'accepted', attemptId, handshakeExpireAtMs }` | `unauthenticated`, `permission-denied`, `not-found`, `failed-precondition` (`INVALID_CALL_DIRECTION`, `CALL_ALREADY_ACCEPTED_OR_CLOSED`, `CALL_EXPIRED`) |
| **5** | `getCustomerHandshakeCredentials` | `customer` | `{ callId }` | `requireRole(['customer'])`. Đọc `call`, `handshake`: `direction=='customer_to_agent'`, đúng `customerUid`/`customerId`, `status=='accepted'`, `!isRevoked`, `!currentAttemptClaimed`, `attemptExpireAt > now`, `agentPeerId != null`. | `{ callId, remotePeerId, attemptId, attemptNumber, attemptExpireAtMs }` | `unauthenticated`, `permission-denied`, `not-found`, `failed-precondition` (`CALL_NOT_ACCEPTED`, `HANDSHAKE_EXPIRED_OR_REVOKED`) |
| **6** | `getAgentPeerCredentials` | `admin`, `manager`, `agent` | `{ callId, sessionId }` | `requireRole(staff)`. Đọc `call`, `handshake`, `agentStatus`: `direction=='agent_to_customer'`, `assignedAgentId==uid`, `status=='accepted'`, `activeSessionId==sessionId`, `currentCallId==callId`, `leaseExpireAt > now`, `!isRevoked`, `!currentAttemptClaimed`, `attemptExpireAt > now`, `customerPeerId != null`. | `{ callId, remotePeerId, attemptId, attemptNumber, attemptExpireAtMs }` | `unauthenticated`, `permission-denied`, `not-found`, `failed-precondition` (`AGENT_SESSION_LEASE_INVALID`, `CALL_NOT_ACCEPTED`, `HANDSHAKE_EXPIRED_OR_REVOKED`) |
| **7** | `authorizeIncomingPeerConnection` | `admin`, `manager`, `agent`, `customer` | `{ callId, attemptId, callerPeerId, calleePeerId, peerConnectionId, calleeSessionId? }` | `requireActiveProfile`, `enforceRateLimit(15/m)`. **Transaction (ALL READS FIRST):** đọc `call`, `handshake`, `[agentStatus]`. Kiểm tra 11 điều kiện: `status=='accepted'`, `acceptedAt <= call.expireAt`, `attemptExpireAt > now`, `handshakeWindowExpireAt > now`, `!isRevoked`, `attemptId==currentAttemptId`, `!consumedAttemptIds.includes(attemptId)`, `!consumedConnectionIds.includes(peerConnectionId)`, `!currentAttemptClaimed`, `uid==expectedCalleeUid`, `callerPeerId==expectedCallerPeerId`, `calleePeerId==expectedCalleePeerId`, + đủ Session Lease nếu Staff. Khóa nguyên tử `currentAttemptClaimed=true`, ghi vào `consumed*`, chuyển `connecting` **trước `answer()`**. | `{ authorized: true, callId, attemptId }` | `unauthenticated`, `permission-denied` (`NOT_EXPECTED_CALLEE`, `CALLER_PEER_ID_MISMATCH`, `CALLEE_PEER_ID_MISMATCH`, `CUSTOMER_IDENTITY_MISMATCH`, `AGENT_NOT_ASSIGNED_TO_CALL`), `not-found`, `resource-exhausted`, `failed-precondition` (`CALL_NOT_AWAITING_HANDSHAKE`, `CALL_EXPIRED`, `HANDSHAKE_EXPIRED_OR_REVOKED`, `ATTEMPT_MISMATCH`, `ATTEMPT_ALREADY_CONSUMED`, `HANDSHAKE_ALREADY_CLAIMED`, `AGENT_SESSION_LEASE_INVALID`) |
| **8** | `retryVoiceCallHandshake` | `admin`, `manager`, `agent`, `customer` | `{ callId, failedAttemptId, sessionId? }` | Participant hợp lệ (+ Session Lease nếu Staff). **Transaction (ALL READS FIRST):** đọc `call`, `handshake`, `[agentStatus]`, `customerLock`. Kiểm tra `status=='connecting'`, `failedAttemptId==currentAttemptId`, `!isRevoked`. Nếu `currentAttemptNumber < 2 && now < handshakeWindowExpireAt`: sinh `attemptId` #2, `currentAttemptClaimed=false`, chuyển `accepted`. Nếu hết lượt/hết cửa sổ: chuyển `failed`, scrub handshake (`ttlDeleteAt=+24h`), giải phóng có điều kiện cả `agentStatus.currentCallId` và `customerLock.activeCallId`. | `{ retryAllowed, status, attemptNumber?, attemptId?, attemptExpireAtMs? }` | `unauthenticated`, `permission-denied`, `not-found`, `failed-precondition` (`CALL_NOT_CONNECTING`, `ATTEMPT_MISMATCH`, `AGENT_SESSION_LEASE_INVALID`) |
| **9** | `confirmVoiceCallConnected` | `admin`, `manager`, `agent`, `customer` | `{ callId, sessionId?, mediaMetrics }` *(cấm `role`/`uid`)* | `requireActiveProfile` (xác định participant 100% từ Firebase Auth). **Transaction:** đọc `call`, `handshake`, `[agentStatus]`. Kiểm tra `status in ['connecting','connected']`, `currentAttemptClaimed==true`, `!isRevoked`, Session Lease nếu Staff. Mỗi phía chỉ xác nhận 1 lần (lần 2 trả `alreadyConfirmed: true`, NO-OP). Khi cả 2 xác nhận $\rightarrow$ `status='connected'`, `connectedAt=now`, **khởi tạo cả `customerLastHeartbeatAt = now` và `agentLastHeartbeatAt = now`**, `maxDurationAt = now + 2h`, `handshakeExpireAt = null`. | `{ callId, status, customerMediaConfirmed, agentMediaConfirmed, alreadyConfirmed }` | `unauthenticated`, `permission-denied`, `invalid-argument`, `not-found`, `failed-precondition` (`CALL_NOT_CONNECTING`, `HANDSHAKE_NOT_CLAIMED`, `AGENT_SESSION_LEASE_INVALID`) |
| **10** | `pingVoiceCallHeartbeat` | `admin`, `manager`, `agent`, `customer` | `{ callId, sessionId? }` | Participant của call đang `connecting`/`connected`. **Cập nhật tách biệt:** Customer chỉ cập nhật `customerLastHeartbeatAt` (+ `lastActivityAt`); Staff chỉ cập nhật `agentLastHeartbeatAt` (+ `lastActivityAt` + gia hạn `agent_call_status.leaseExpireAt`). Nếu tài khoản bị disable $\rightarrow$ `ACCOUNT_DISABLED`. | `{ ok: true, serverNowMs }` | `unauthenticated`, `permission-denied` (`ACCOUNT_DISABLED`), `not-found`, `failed-precondition` |
| **11** | `rejectVoiceCall` | `admin`, `manager`, `agent`, `customer` | `{ callId, sessionId? }` | **Inbound:** Staff thuộc `routing.eligibleAgentUids` (+ khớp `sessionId`) $\rightarrow$ query `onlineStaffUids` ngoài tx $\rightarrow$ tx thêm vào `rejectedByAgentUids`; nếu còn ứng viên $\rightarrow$ fallback ngay sang `broadcast` (`eligibleAgentUids = nextEligible`); nếu 0 người $\rightarrow$ `calls.status='rejected'`, đóng `call_routing` (`[]`), scrub handshake (`ttlDeleteAt=+24h`), giải phóng có điều kiện `customer_call_status`. **Outbound:** Customer chủ sở hữu $\rightarrow$ `rejected`, scrub handshake, giải phóng có điều kiện cả `agent_call_status` & `customer_call_status`. | `{ callId, status, fallbackBroadcasted }` | `unauthenticated`, `permission-denied`, `not-found`, `failed-precondition` (`CALL_NOT_RINGING`, `AGENT_SESSION_LEASE_MISMATCH`) |
| **12** | `endVoiceCall` | `admin`, `manager`, `agent`, `customer` | `{ callId, reason?: 'hangup' \| 'connection_failed' \| 'network_interrupted' \| 'media_error', sessionId? }` | Participant hoặc Admin/Manager. **Transaction (ALL READS FIRST):** đọc `call`, `routing`, `handshake`, `agentStatus(fresh.assignedAgentId)`, `customerLock(fresh.customerUid)`. Idempotent nếu đã terminal. Tính `durationSeconds = calculateCallDurationSeconds(connectedAtMs, nowMs, 7200)`. Đóng `call_routing`, scrub 7 trường trên `private/handshake` + `ttlDeleteAt=+24h`, giải phóng có điều kiện cả `agentStatus.currentCallId` và `customerLock.activeCallId`. Ghi audit event vào ticket/chat sau tx. | `{ callId, status, endReason, durationSeconds, alreadyEnded }` | `unauthenticated`, `permission-denied`, `not-found`, `invalid-argument` |
| **13** | `triggerDirectRoutingFallback` | `customer` | `{ callId }` | `requireRole(['customer'])`, `enforceRateLimit(10/m)`. Query `onlineStaffUids` ngoài tx. **Transaction (ALL READS FIRST):** đọc `call`, `routing`. Kiểm tra chủ sở hữu, `call.status=='ringing'`, `routing.routingState=='direct'`, **`routing.routingExpireAt <= nowMs`**, `call.expireAt > nowMs`. Tính `nextEligible = onlineStaffUids \ rejectedByAgentUids`. Nếu > 0 $\rightarrow$ `broadcast`; nếu 0 $\rightarrow$ `call.status='requested'`, `routing.status='queued'`, `eligibleAgentUids=[]`. | `{ callId, status, routingState, eligibleCount }` | `unauthenticated`, `permission-denied`, `not-found`, `resource-exhausted`, `failed-precondition` (`DIRECT_ROUTING_NOT_EXPIRED_YET`, `CALL_NOT_DIRECT_RINGING`, `CALL_EXPIRED`) |
| **14** | `acquireAgentTabSessionLease` | `admin`, `manager`, `agent` | `{ sessionId, activePeerId, forceTakeover?: boolean }` | `requireRole(staff)`. **Transaction:** đọc `agentStatus`. Chặn takeover nếu `currentCallId !== null && activeSessionId !== sessionId` (`CANNOT_TAKEOVER_DURING_ACTIVE_CALL`). Nếu có tab khác giữ lease còn hạn & `!forceTakeover` $\rightarrow$ trả `{ acquired: false, conflict: true }`. Nếu hợp lệ $\rightarrow$ cập nhật `activeSessionId`, `activePeerId`, `lastHeartbeatAt`, `leaseExpireAt = now + 75s`. | `{ acquired, conflict, leaseExpireAtMs }` | `unauthenticated`, `permission-denied`, `invalid-argument`, `failed-precondition` (`CANNOT_TAKEOVER_DURING_ACTIVE_CALL`) |
| **15** | `setAgentCallAvailability` | `admin`, `manager`, `agent` | `{ isAcceptingCalls: boolean, sessionId }` | `requireRole(staff)`. Transaction xác minh `activeSessionId === sessionId && activePeerId != null && leaseExpireAt > now` và cập nhật `isAcceptingCalls`. **Khi `isAcceptingCalls === true && currentCallId === null`:** bắt buộc query ngay các `call_routing` đang `queued` (còn hạn `expireAt > now`) và `broadcast` còn hạn, chạy tx đẩy ngay `requested -> ringing` / bổ sung vào `eligibleAgentUids` (tối đa cap). | `{ isAcceptingCalls, dispatchedQueuedCalls }` | `unauthenticated`, `permission-denied`, `failed-precondition` (`AGENT_SESSION_LEASE_INVALID`) |
| **16** | `pingAgentHeartbeat` | `admin`, `manager`, `agent` | `{ sessionId }` | `requireRole(staff)`. Transaction xác minh `activeSessionId === sessionId` $\rightarrow$ gia hạn `lastHeartbeatAt = now`, `leaseExpireAt = now + 75s`. | `{ ok: true, leaseExpireAtMs }` | `unauthenticated`, `permission-denied` (`ACCOUNT_DISABLED`), `failed-precondition` (`AGENT_SESSION_LEASE_LOST`) |
| **17** | `cleanupStaleVoiceCalls` / `executeReaperPass(db, nowMs?)` | System / Emulator | `onSchedule('every 1 minutes')` / `executeReaperPass(db, nowMs?)` | Admin SDK. Phân trang (`BATCH_SIZE=50`, `startAfter`) đủ **7 nhánh**: (0) `queued` dispatch, (1) `direct` 15s fallback (0 agent $\rightarrow$ `queued`, `[]`), (2) `requested`/`ringing` 45s timeout, (3) `accepted`/`connecting` 20s timeout, (4a) `connected` customer stale >60s, (4b) `connected` agent stale >60s, (4c) `connected` max 2h (clamp `7200s`), (5) stale agent leases, (6) xóa `collectionGroup('private')` có `isRevoked==true && ttlDeleteAt<=now`. ALL READS BEFORE WRITES, giải phóng có điều kiện cả Agent lock & Customer lock, scrub 7 trường handshake, log lỗi gắn `callId`, không đếm no-op. | `ReaperExecutionSummary` | Cô lập lỗi theo từng `callId`, ghi `logger.error` và tăng `errorsCount` |

---

### 8.3. Transaction Logic Cốt Lõi (ALL READS BEFORE WRITES)

#### A. `requestCustomerVoiceCall` (Customer Concurrency Lock + D1 XOR + 3-Tier Creation)
```typescript
// Pre-tx: requireRole(['customer']), enforceRateLimit(3/m), assertTicket/ConversationAccess (XOR),
//         onlineStaffUids = await listActiveAvailableStaffUids(db, nowMs)
return db.runTransaction(async (tx) => {
  const nowMs = Date.now()
  // === PHASE 1: ALL READS ===
  const customerLockRef = db.collection('customer_call_status').doc(profile.uid)
  const lockSnap = await tx.get(customerLockRef)
  const existingCallId = lockSnap.exists ? (lockSnap.data()?.activeCallId as string | null) : null

  let existingCallRef: DocumentReference | null = null
  let existingRoutingRef: DocumentReference | null = null
  let existingHandshakeRef: DocumentReference | null = null
  let existingCallData: VoiceCallRecord | null = null

  if (existingCallId) {
    existingCallRef = db.collection('calls').doc(existingCallId)
    existingRoutingRef = db.collection('call_routing').doc(existingCallId)
    existingHandshakeRef = existingCallRef.collection('private').doc('handshake')
    const existingSnap = await tx.get(existingCallRef)
    if (existingSnap.exists) {
      existingCallData = existingSnap.data() as VoiceCallRecord
      const isTerminal = ['ended', 'rejected', 'missed', 'expired', 'failed'].includes(existingCallData.status)
      const isExpiredRinging =
        (existingCallData.status === 'requested' || existingCallData.status === 'ringing') &&
        existingCallData.expireAt.toMillis() <= nowMs
      if (!isTerminal && !isExpiredRinging) {
        throw new HttpsError('failed-precondition', 'ACTIVE_CALL_EXISTS')
      }
    }
  }

  // === PHASE 2: ALL WRITES ===
  // Lazy cleanup nếu activeCallId cũ là requested/ringing đã quá 45s
  if (existingCallRef && existingCallData && (existingCallData.status === 'requested' || existingCallData.status === 'ringing')) {
    const nextStatus = existingCallData.status === 'ringing' ? 'missed' : 'expired'
    tx.update(existingCallRef, { status: nextStatus, endReason: 'timeout', endedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() })
    if (existingRoutingRef) tx.set(existingRoutingRef, { status: 'closed', routingState: 'closed', eligibleAgentUids: [], updatedAt: FieldValue.serverTimestamp() }, { merge: true })
    if (existingHandshakeRef) tx.set(existingHandshakeRef, { isRevoked: true, customerPeerId: null, agentPeerId: null, expectedCallerUid: null, expectedCalleeUid: null, expectedCallerPeerId: null, expectedCalleePeerId: null, calleeSessionId: null, ttlDeleteAt: Timestamp.fromMillis(nowMs + 86_400_000) }, { merge: true })
  }

  const callRef = db.collection('calls').doc()
  const routingRef = db.collection('call_routing').doc(callRef.id)
  const handshakeRef = callRef.collection('private').doc('handshake')
  const expireAt = Timestamp.fromMillis(nowMs + 45_000)
  const priorityOnline = priorityAgentId !== null && onlineStaffUids.includes(priorityAgentId)
  const initialCallStatus = priorityOnline || onlineStaffUids.length > 0 ? 'ringing' : 'requested'
  const initialRoutingStatus = initialCallStatus === 'ringing' ? 'ringing' : 'queued'
  const routingState = priorityOnline ? 'direct' : onlineStaffUids.length > 0 ? 'broadcast' : 'queued'
  const eligibleAgentUids = priorityOnline ? [priorityAgentId!] : onlineStaffUids

  // 1. Public Participant View (KHÔNG Peer ID, KHÔNG eligibleAgentUids)
  tx.create(callRef, {
    direction: 'customer_to_agent', customerId, customerUid: profile.uid, customerDisplayName: profile.displayName,
    ticketId: resolvedTicketId, conversationId: resolvedConversationId, contextSnapshot,
    status: initialCallStatus, assignedAgentId: null, assignedAgentName: null, acceptedViaPrivilegedOverride: false,
    customerMediaConfirmed: false, agentMediaConfirmed: false,
    createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), expireAt,
    acceptedAt: null, connectingStartedAt: null, handshakeExpireAt: null, connectedAt: null,
    lastActivityAt: FieldValue.serverTimestamp(), customerLastHeartbeatAt: null, agentLastHeartbeatAt: null,
    maxDurationAt: null, endedAt: null, endedByUid: null, durationSeconds: 0, endReason: null,
    ttlDeleteAt: Timestamp.fromMillis(nowMs + 90 * 86_400_000),
  })
  // 2. Staff-Only Routing Queue
  tx.create(routingRef, {
    callId: callRef.id, customerDisplayName: profile.displayName, ticketId: resolvedTicketId, conversationId: resolvedConversationId,
    contextSummary, status: initialRoutingStatus, routingState, priorityAgentId, eligibleAgentUids, rejectedByAgentUids: [],
    createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), expireAt,
    routingExpireAt: priorityOnline ? Timestamp.fromMillis(nowMs + 15_000) : null,
    ttlDeleteAt: Timestamp.fromMillis(nowMs + 7 * 86_400_000),
  })
  // 3. Private Handshake (Backend-Only)
  tx.create(handshakeRef, {
    callId: callRef.id, direction: 'customer_to_agent', customerPeerId, agentPeerId: null,
    expectedCallerUid: profile.uid, expectedCalleeUid: null, expectedCallerPeerId: customerPeerId, expectedCalleePeerId: null, calleeSessionId: null,
    currentAttemptNumber: 0, maxAttempts: 2, currentAttemptId: null, currentAttemptClaimed: false, claimedConnectionId: null,
    consumedAttemptIds: [], consumedConnectionIds: [], isRevoked: false, revokedAt: null,
    attemptExpireAt: expireAt, handshakeWindowExpireAt: expireAt,
    createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    ttlDeleteAt: Timestamp.fromMillis(nowMs + 86_400_000),
  })
  // 4. Customer Atomic Concurrency Lock
  tx.set(customerLockRef, { customerUid: profile.uid, customerId, activeCallId: callRef.id, updatedAt: FieldValue.serverTimestamp() })

  return { callId: callRef.id, status: initialCallStatus, routingState, expireAtMs: expireAt.toMillis() }
})
```

#### B. `acceptCustomerVoiceCall` (Privileged Override Policy + Private Handshake + Session Lease + Ticket RBAC)
```typescript
// Trong PHASE 1 (ALL READS): đọc callRef, routingRef, handshakeRef, agentStatusRef, [ticketRef], [convRef]
const isOverride = privilegedOverride === true
if (isOverride) {
  if (!isManagerOrAdmin(profile)) {
    throw new HttpsError('permission-denied', 'PRIVILEGED_OVERRIDE_REQUIRES_MANAGER_OR_ADMIN')
  }
  if (!overrideReason || overrideReason.trim().length < 5) {
    throw new HttpsError('invalid-argument', 'OVERRIDE_REASON_REQUIRED')
  }
} else {
  // MỌI Staff (kể cả Admin & Manager) mặc định BẮT BUỘC nằm trong eligibleAgentUids & đang trực!
  if (routing.status !== 'ringing' || !routing.eligibleAgentUids.includes(profile.uid)) {
    throw new HttpsError('permission-denied', 'CALL_NOT_ROUTED_TO_AGENT')
  }
  if (!agent || agent.isAcceptingCalls !== true) {
    throw new HttpsError('failed-precondition', 'AGENT_NOT_ACCEPTING_CALLS')
  }
}
// Session Lease & Concurrency BẮT BUỘC cho cả luồng thường lẫn Privileged Override:
if (!agent || agent.activeSessionId !== sessionId) throw new HttpsError('failed-precondition', 'AGENT_SESSION_LEASE_MISMATCH')
if (!agent.activePeerId || agent.activePeerId !== agentPeerId) throw new HttpsError('failed-precondition', 'AGENT_PEER_ID_MISMATCH')
if (!agent.leaseExpireAt || agent.leaseExpireAt.toMillis() <= nowMs) throw new HttpsError('failed-precondition', 'AGENT_SESSION_LEASE_EXPIRED')
if (agent.currentCallId !== null) throw new HttpsError('failed-precondition', 'AGENT_ALREADY_IN_ANOTHER_CALL')

// Đọc customerPeerId DUY NHẤT từ private/handshake:
const customerPeerId = handshake.customerPeerId
if (!customerPeerId) throw new HttpsError('failed-precondition', 'CUSTOMER_PEER_ID_MISSING')

// Trong PHASE 2 (WRITES): nếu isOverride === true -> ghi audit vào voice_call_audit_logs/{autoId}
if (isOverride) {
  tx.create(db.collection('voice_call_audit_logs').doc(), {
    eventType: 'privileged_call_pickup', callId, actorUid: profile.uid, actorRole: profile.role,
    previousStatus: call.status, previousEligibleAgentUids: routing.eligibleAgentUids,
    priorityAgentId: routing.priorityAgentId, overrideReason: overrideReason!.trim(),
    createdAt: FieldValue.serverTimestamp(),
  })
}
```

#### C. `executeReaperPass(db, nowMs?)` — 7 Nhánh Đầy Đủ (Per-Participant Heartbeat + Subcollection Cleanup + Conditional Dual Locks)
1. **Ngoài Transaction:** `onlineStaffUids = await listActiveAvailableStaffUids(db, nowMs)` (phân trang 100/trang, chunked `db.getAll`, cap 500 có `logger.warn`).
2. **Nhánh 0 (`call_routing`: `status=='queued' && expireAt > now`):** đẩy `requested -> ringing` (`broadcast`).
3. **Nhánh 1 (`call_routing`: `status=='ringing' && routingState=='direct' && routingExpireAt <= now`):** nếu `nextEligible.length > 0` $\rightarrow$ `broadcast`; nếu `0` $\rightarrow$ `call.status='requested'`, `routing.status='queued'`, **`eligibleAgentUids=[]`**.
4. **Nhánh 2 (`calls`: `status in ['requested','ringing'] && expireAt <= now`):** ALL READS (`call`, `routing`, `handshake`, `agentStatus(fresh.assignedAgentId)`, `customerLock(fresh.customerUid)`) $\rightarrow$ chuyển `expired`/`missed`, `endReason='timeout'`, đóng `routing`, scrub 7 trường `handshake` + `ttlDeleteAt=+24h`, giải phóng có điều kiện `agent.currentCallId` (nếu `=== callId`) và `customer.activeCallId` (nếu `=== callId`).
5. **Nhánh 3 (`calls`: `status in ['accepted','connecting'] && handshakeExpireAt <= now`):** ALL READS $\rightarrow$ `failed` (`connection_timeout`, `durationSeconds=0`), scrub `handshake`, giải phóng có điều kiện cả 2 lock.
6. **Nhánh 4a (`connected`, `customerLastHeartbeatAt <= now - 60s`), Nhánh 4b (`connected`, `agentLastHeartbeatAt <= now - 60s`), Nhánh 4c (`connected`, `maxDurationAt <= now`):** ALL READS (`call`, `handshake`, `agentStatus`, `customerLock`) $\rightarrow$
   - 4a/4b: `status='ended'`, `endReason='network_interrupted'`, `anchorEndMs = Math.min(customerHbMs, agentHbMs)`, `durationSeconds = calculateCallDurationSeconds(connectedAtMs, anchorEndMs, 7200)`.
   - 4c: `status='ended'`, `endReason='max_duration_exceeded'`, `anchorEndMs = fresh.maxDurationAt.toMillis()`, `durationSeconds = calculateCallDurationSeconds(connectedAtMs, anchorEndMs, 7200)` (luôn `<= 7200`).
   - Scrub 7 trường `handshake` + `ttlDeleteAt=+24h`, giải phóng có điều kiện cả 2 lock.
7. **Nhánh 5 (`agent_call_status`: `currentCallId==null && leaseExpireAt <= now`):** xóa `activeSessionId=null, activePeerId=null, leaseExpireAt=null` (giữ `isAcceptingCalls`).
8. **Nhánh 6 (`collectionGroup('private')`: `isRevoked==true && ttlDeleteAt <= now`):** transaction recheck `isRevoked===true && ttlDeleteAt<=nowMs` $\rightarrow$ `tx.delete(doc.ref)` (chống subcollection mồ côi!).
9. **Observability:** Mọi nhánh dùng `forEachPaginatedDoc` (`BATCH_SIZE=50`, `startAfter`), tách `mutated === true` khỏi `skippedNoOp`, và `catch (err)` ghi `logger.error('voice_call_reaper_doc_failed', { branch, callId: doc.id, error })`.

---

### 8.4. State Machine Hợp Nhất (10 Trạng Thái Chuẩn)

```mermaid
stateDiagram-v2
    [*] --> requested: Inbound & 0 eligible staff online (routing=queued)
    [*] --> ringing: Inbound >=1 eligible staff online (direct 15s / broadcast) OR Outbound Agent->Customer

    requested --> ringing: Immediate dispatch via setAgentCallAvailability(true) OR Reaper
    requested --> expired: expireAt <= now (45s) [endReason=timeout]
    requested --> ended: Customer cancels [endReason=customer_hangup]
    requested --> accepted: Manager/Admin explicit privilegedOverride + audit

    ringing --> ringing: D2 Fallback (direct -> broadcast on rejectVoiceCall / triggerDirectRoutingFallback 15s / Reaper)
    ringing --> requested: D2 Fallback 15s & 0 eligible staff left (eligibleAgentUids=[])
    ringing --> missed: expireAt <= now (45s) [endReason=timeout]
    ringing --> rejected: Inbound 0 eligible left on reject OR Outbound customer rejects [endReason=rejected]
    ringing --> ended: Caller cancels before accept [endReason=customer_hangup / agent_hangup]
    ringing --> accepted: acceptCustomerVoiceCall OR acceptIncomingAgentVoiceCall

    accepted --> connecting: authorizeIncomingPeerConnection (claim attemptId once BEFORE answer)
    accepted --> failed: attemptExpireAt / handshakeWindowExpireAt expired OR mic error [endReason=connection_timeout / media_error]
    accepted --> ended: Participant cancels [endReason=customer_hangup / agent_hangup]

    connecting --> accepted: retryVoiceCallHandshake (attempt #1 -> #2 within 35s, new attemptId)
    connecting --> failed: Retry exhausted / handshakeExpireAt expired [endReason=handshake_failed / connection_timeout]
    connecting --> connected: confirmVoiceCallConnected by BOTH customer AND agent (init both heartbeats)
    connecting --> ended: Participant cancels [endReason=customer_hangup / agent_hangup]

    connected --> ended: Hangup / customer or agent heartbeat stale >60s / max 2h [endReason=customer_hangup / agent_hangup / network_interrupted / max_duration_exceeded]
```

---

### 8.5. Firestore Security Rules Hoàn Chỉnh (Tách `get` & `list`, 6 Paths)

```javascript
    function userCustomerId() {
      return get(userProfilePath(request.auth.uid)).data.customerId;
    }

    match /calls/{callId} {
      allow get: if isAdmin() || isManager()
        || (isAgent() && resource.data.assignedAgentId == request.auth.uid)
        || (isCustomer() && resource.data.customerId == userCustomerId());
      allow list: if isAdmin() || isManager()
        || (isAgent() && resource.data.assignedAgentId == request.auth.uid)
        || (isCustomer() && resource.data.customerId == userCustomerId());
      allow create, update, delete: if false;

      match /private/{secretDoc} {
        allow read, write: if false;
      }
    }

    match /call_routing/{callId} {
      allow get: if isAdmin() || isManager()
        || (isAgent() && resource.data.status == 'ringing' && request.auth.uid in resource.data.eligibleAgentUids);
      allow list: if isAdmin() || isManager()
        || (isAgent() && resource.data.status == 'ringing' && request.auth.uid in resource.data.eligibleAgentUids);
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

    match /voice_call_audit_logs/{logId} {
      allow read, write: if false;
    }
```

### 8.6. 13 Composite Indexes (`firestore.indexes.json`) & 3 TTL Policies

| # | Collection / Group | Scope | Fields | Truy vấn sử dụng |
| :---: | :--- | :--- | :--- | :--- |
| **1** | `call_routing` | `COLLECTION` | `eligibleAgentUids (CONTAINS)`, `status (ASC)`, `createdAt (DESC)` | Agent incoming queue |
| **2** | `call_routing` | `COLLECTION` | `status (ASC)`, `routingState (ASC)`, `routingExpireAt (ASC)` | Reaper Nhánh 1 (D2 fallback 15s) |
| **3** | `call_routing` | `COLLECTION` | `status (ASC)`, `expireAt (ASC)` | `setAgentCallAvailability(true)` & Reaper Nhánh 0 (`queued`) |
| **4** | `calls` | `COLLECTION` | `assignedAgentId (ASC)`, `status (ASC)`, `updatedAt (DESC)` | Agent active/assigned calls |
| **5** | `calls` | `COLLECTION` | `customerId (ASC)`, `status (ASC)`, `createdAt (DESC)` | Customer Portal calls |
| **6** | `calls` | `COLLECTION` | `status (ASC)`, `expireAt (ASC)` | Reaper Nhánh 2 (`requested`/`ringing` 45s) |
| **7** | `calls` | `COLLECTION` | `status (ASC)`, `handshakeExpireAt (ASC)` | Reaper Nhánh 3 (`accepted`/`connecting` 20s) |
| **8** | `calls` | `COLLECTION` | `status (ASC)`, `customerLastHeartbeatAt (ASC)` | Reaper Nhánh 4a (Customer mất heartbeat >60s) |
| **9** | `calls` | `COLLECTION` | `status (ASC)`, `agentLastHeartbeatAt (ASC)` | Reaper Nhánh 4b (Agent mất heartbeat >60s) |
| **10** | `calls` | `COLLECTION` | `status (ASC)`, `maxDurationAt (ASC)` | Reaper Nhánh 4c (Trần 2 giờ) |
| **11** | `agent_call_status` | `COLLECTION` | `isAcceptingCalls (ASC)`, `currentCallId (ASC)`, `leaseExpireAt (DESC)` | `listActiveAvailableStaffUids` (phân trang, mới nhất trước) |
| **12** | `agent_call_status` | `COLLECTION` | `currentCallId (ASC)`, `leaseExpireAt (ASC)` | Reaper Nhánh 5 (Stale leases) |
| **13** | `private` | `COLLECTION_GROUP` | `isRevoked (ASC)`, `ttlDeleteAt (ASC)` | Reaper Nhánh 6 (Xóa subcollection handshake hết hạn 24h) |

**Firestore TTL Policies (Production):** `calls.ttlDeleteAt` (90 ngày), `call_routing.ttlDeleteAt` (7 ngày), `collectionGroup('private').ttlDeleteAt` (24 giờ).

### 8.7. Test Plan Toàn Diện (45 Test Cases — Ánh Xạ Đủ Mọi Yêu Cầu)

*(Phân tầng: **U** Unit, **R** Rules Emulator, **E** Emulator Integration, **B** Browser/Hook, **W** Live WebRTC 2 trình duyệt)*

- **Nhóm D1, Auth, Scope & Regression (`TC-01`–`TC-15`):**
  - `TC-01` (E) Ticket XOR hợp lệ; `TC-01b` (U/E) từ chối truyền cả 2 / thiếu cả 2 / chèn `customerId`; `TC-01c` (E) Chat XOR, chat `closed`, rate limit 3/phút; `TC-02` (E) Cross-tenant ticket/chat; `TC-03` (R) Customer đọc call người khác / `call_routing` / `agent_call_status` / `customer_call_status` người khác bị DENY; `TC-04` (E) Agent accept hợp lệ; `TC-05` (E) Disabled agent bị chặn `ACCOUNT_DISABLED`; `TC-06` (E) Out-of-scope agent; `TC-07` (E) 2 Agents race accept; `TC-08`/`TC-08b` (E) Timeout 45s & `requested -> ringing`; **`TC-08c` (E) `setAgentCallAvailability(true)` dispatch tức thời cuộc gọi `requested` không cần Reaper**; `TC-09` (U) Invalid transitions; `TC-10` (B/E) Tab unload/disconnect; `TC-11` (B) Mic/StrictMode cleanup; `TC-12` (U/R/E) Hồi quy 112 unit tests + rules/E2E hiện có; `TC-13` (E) Spoofed Peer ID không tiêu thụ slot & Caller tự claim bị chặn; `TC-14` (E) 1 Agent nhận 2 calls cùng lúc; `TC-15` (E) Account disabled giữa cuộc gọi.
- **Nhóm Reaper, Fallback D2, Lease, Retry, Bilateral Confirm & `getStats()` (`TC-16`–`TC-36`):**
  - `TC-16` (E) Reaper 7 nhánh + structured log có `callId` + đếm `skippedNoOp`; `TC-17` (E) Agent reject immediate fallback & toàn bộ Agent reject $\rightarrow$ `rejected` + giải phóng `customer_call_status`; `TC-18` (E) Agent B nhận fallback trên Ticket của A (call-scoped snapshot, không cướp `assignedAgentId`) vs Ticket unassigned (auto-assign + audit); `TC-19` (E) Multi-tab lease takeover & cấm takeover khi `currentCallId != null`; `TC-20` (E) `activePeerId` mismatch; `TC-21` (E) Expired handshake & `call.expireAt`; `TC-22` (E) 2 PeerJS connections claim cùng 1 `attemptId`; `TC-23` (E) `retryVoiceCallHandshake` Attempt #1 $\rightarrow$ #2, cấm replay #1, fail sau 2 lượt; `TC-24` (E) 1 participant confirm lặp nhiều lần (NO-OP); `TC-25` (E) 1 bên confirm, bên kia không confirm $\rightarrow$ `failed` (`connection_timeout`, `duration=0`); `TC-26` (E) Bilateral confirm + server `durationSeconds`; `TC-27` (U/B) `getStats()` 2 reports theo `report.id`, `no_delta`, `counter_reset`, `missing_report`, `pc_closed`; `TC-28` (R) Agent bị chặn list toàn bộ `calls` & `call_routing` & đọc call định tuyến cho Agent khác; `TC-29` (R) `/private/handshake` & `/voice_call_audit_logs` DENY ALL; `TC-30` (E) Transaction chỉ đọc Peer ID từ `/private/handshake`; `TC-31` (E) Reaper không xóa `currentCallId` của `call-NEW`; `TC-32` (E) Fallback 15s khi 0 Agent online $\rightarrow$ `queued`, `eligibleAgentUids=[]`; `TC-33` (E) Reaper phân trang >50 (120 expired + 65 fallback) & chạy chồng chéo song song; `TC-34` (E) Outbound flow đầy đủ + Customer reject; `TC-35` (E) Role separation giữa callables Customer & Staff; `TC-36` (W) 2 browser context WebRTC thực tế trên LAN/Wi-Fi.
- **Nhóm Runtime-Logic Bổ Sung Của Stage 0.5.3 (`TC-37`–`TC-45`):**
  - **`TC-37` (E):** `triggerDirectRoutingFallback` gọi sớm (<15s) bị chặn `DIRECT_ROUTING_NOT_EXPIRED_YET`; gọi đúng >=15s chuyển ngay `broadcast`.
  - **`TC-38` (E):** Customer đóng tab trước 15s $\rightarrow$ Reaper Nhánh 1 fallback dự phòng và Nhánh 2 hết hạn sau 45s + giải phóng `customer_call_status`.
  - **`TC-39` (E):** 2 tab Customer đồng thời gọi `requestCustomerVoiceCall` $\rightarrow$ đúng 1 call tạo thành công qua `customer_call_status` lock, tab kia nhận `ACTIVE_CALL_EXISTS`.
  - **`TC-40` (E):** 2 Agent đồng thời gọi `initiateAgentVoiceCall` tới cùng 1 Customer trên 2 Ticket khác nhau $\rightarrow$ đúng 1 Agent thành công, Agent kia nhận `CUSTOMER_ALREADY_IN_CALL` và `currentCallId` vẫn `null`.
  - **`TC-40b` (E):** `endVoiceCall` / Reaper trên `call-OLD` không xóa `customer_call_status.activeCallId` khi đang bằng `'call-NEW'`.
  - **`TC-41a` (E):** Customer mất mạng >60s trong khi Agent vẫn gọi `pingVoiceCallHeartbeat` $\rightarrow$ Reaper Nhánh 4a kết thúc `ended` (`network_interrupted`), `durationSeconds` theo `customerLastHeartbeatAt`, giải phóng cả 2 lock.
  - **`TC-41b` (E):** Agent mất mạng >60s trong khi Customer vẫn ping $\rightarrow$ Reaper Nhánh 4b kết thúc `ended` (`network_interrupted`), `durationSeconds` theo `agentLastHeartbeatAt`, giải phóng cả 2 lock.
  - **`TC-42a` / `TC-42b` (E):** Scrub 7 trường định danh/Peer ID trên `private/handshake` ngay khi kết thúc + Reaper Nhánh 6 xóa hẳn subcollection doc sau 24h (`ttlDeleteAt`), giữ nguyên `calls/{id}`.
  - **`TC-43a`–`TC-43d` (E):** Phân quyền `Agent` / `Manager` / `Admin` trên `eligibleAgentUids` và `privilegedOverride` + kiểm tra bản ghi `voice_call_audit_logs`.
  - **`TC-44` (U/E):** Phân trang `listActiveAvailableStaffUids` (>100 ứng viên) và kiểm tra cảnh báo khi chạm cap 500.
  - **`TC-45` (U/E):** `maxDurationAt` bị Cloud Scheduler xử lý trễ 50s $\rightarrow$ `durationSeconds` vẫn bằng chính xác `7200` (không vượt trần 2 giờ).

---

## 9. BẢNG TỰ ĐÁNH GIÁ, BLOCKER CÒN LẠI, QUYẾT ĐỊNH CẦN XÁC NHẬN & PHẠM VI STAGE 1

### 9.1. Bảng tự đánh giá trung thực (chỉ dùng 4 mức chuẩn)

| # | Hạng mục kiểm định | Trạng thái | Căn cứ |
| :---: | :--- | :---: | :--- |
| 1 | Đối soát trực tiếp source code NexusCRM AI (`auth.ts`, `access.ts`, `assignTicket.ts`, `provisionUser.ts`, `rateLimit.ts`, `firestore.rules`, `firestore.indexes.json`) | **PASS – VERIFIED** | Đã đọc trực tiếp từng file nguồn trong `d:\testcrm`. |
| 2 | Đối soát API & runtime `peerjs@1.5.5` + `firebase-functions@7.4.0` scheduler | **PASS – VERIFIED** | Đọc trực tiếp `peerjs@1.5.5/dist/types.d.ts`, `dist/bundler.mjs` và `functions/node_modules/firebase-functions/package.json`. |
| 3 | Không sửa source code, không cài package, không sửa Firestore Rules | **PASS – VERIFIED** | Xác minh trực tiếp bằng `git diff`. |
| 4 | Mục 1: Sửa Fallback Dispatch D2 (`eligibleAgentUids=[]` khi 0 agent) & quyền Ticket Agent B | **DESIGN SPECIFIED** | Chưa chạy Emulator (`TC-17`, `TC-18`, `TC-32`: `NOT VERIFIED`). |
| 5 | Mục 2: Immediate Dispatch (`setAgentCallAvailability(true)` & `triggerDirectRoutingFallback`) | **DESIGN SPECIFIED** | Chưa chạy Emulator (`TC-08c`, `TC-37`, `TC-38`: `NOT VERIFIED`). |
| 6 | Mục 3: Customer Concurrency Lock (`customer_call_status/{customerUid}`) | **DESIGN SPECIFIED** | Chưa chạy Emulator concurrency (`TC-39`, `TC-40`, `TC-40b`: `NOT VERIFIED`). |
| 7 | Mục 4: Per-Participant Heartbeat (`customerLastHeartbeatAt` & `agentLastHeartbeatAt`) | **DESIGN SPECIFIED** | Chưa chạy Emulator (`TC-41a`, `TC-41b`: `NOT VERIFIED`). |
| 8 | Mục 5: Subcollection Retention (scrub 7 trường + TTL 24h + Reaper Nhánh 6) | **DESIGN SPECIFIED** | Chưa chạy Emulator (`TC-42a`, `TC-42b`: `NOT VERIFIED`). |
| 9 | Mục 6: Role Authorization (`Agent`/`Manager`/`Admin` + Explicit Privileged Override + Audit) | **DESIGN SPECIFIED** | Chưa chạy Emulator (`TC-43a`–`TC-43d`: `NOT VERIFIED`). |
| 10 | Mục 7: Phân trang eligible staff (cap 500), tách `call_routing`, retry handshake 2 attempts, clamp 7200s, `getStats()` theo `report.id` | **DESIGN SPECIFIED** | Chưa chạy test (`TC-23`, `TC-27`, `TC-44`, `TC-45`: `NOT VERIFIED`). |
| 11 | Kiểm thử thực thi Rules Emulator, Functions Emulator & WebRTC mạng thực tế / TURN | **NOT VERIFIED** | Chưa triển khai Stage 1–4; STUN-only không cam kết kết nối 4G Symmetric NAT. |

### 9.2. Danh sách Blocker còn lại
- **Blocker chặn Stage 1 (Backend + Rules + Emulator Tests):** **KHÔNG CÒN BLOCKER KIẾN TRÚC.** Toàn bộ mâu thuẫn giữa Rules, Private Handshake, Customer/Agent Concurrency Locks, Per-Participant Heartbeats, Immediate Dispatch, Subcollection Retention và Role Authorization đã được giải quyết nhất quán.
- **Blocker chặn Production Go-Live (không chặn Stage 1–4 Demo/Emulator):**
  1. Cần kích hoạt **Firebase Blaze Plan** khi deploy Cloud Functions v2 & Cloud Scheduler lên Cloud.
  2. Cần triển khai **TURN over TLS (TCP 443)** với credential ngắn hạn (HMAC-SHA1) trước khi hỗ trợ khách hàng trên mạng di động 4G/5G (Symmetric NAT) hoặc mạng văn phòng chặn UDP.
  3. Cần đánh giá triển khai **Self-hosted PeerServer** thay thế PeerJS Cloud (`0.peerjs.com`) cho môi trường tải thực tế (theo D4).
  4. Cần cấu hình 3 **Firestore TTL Policies** trên GCP Console (`calls.ttlDeleteAt`, `call_routing.ttlDeleteAt`, `collectionGroup('private').ttlDeleteAt`).

### 9.3. Quyết định nhỏ cần người dùng xác nhận trước khi chạy Stage 1
1. **Chính sách Privileged Override (Mục 6):** Xác nhận cho phép Manager/Admin nhận cuộc gọi ngoài `eligibleAgentUids` **chỉ khi truyền tường minh `privilegedOverride: true` + `overrideReason`** và ghi `voice_call_audit_logs` (hay muốn chặn tuyệt đối ngay cả Manager/Admin nếu không có trong `eligibleAgentUids`)? *(Khuyến nghị: cho phép kèm cờ tường minh + audit log như đã thiết kế.)*
2. **Tách 3 collection bổ sung (`call_routing`, `customer_call_status`, `voice_call_audit_logs`):** Xác nhận đồng ý bổ sung cùng `calls` và `agent_call_status` để đảm bảo zero leak UID nội bộ và khóa tương tranh nguyên tử cho Customer. *(Khuyến nghị: đồng ý.)*

### 9.4. Đề xuất phạm vi triển khai Stage 1 (chỉ bắt đầu sau khi bạn phê duyệt)
1. **Backend Domain & Validation:** Tạo `functions/src/shared/voiceCallDomain.ts` (schemas strict XOR, Peer ID regex đối chiếu `peerjs@1.5.5`, state transition validator, `calculateCallDurationSeconds`).
2. **Backend Callables & Reaper:** Tạo module `functions/src/calls/` triển khai đủ 17 callables/jobs (tách `executeReaperPass(db, nowMs?)` khỏi wrapper `onSchedule`), export trong `functions/src/index.ts`.
3. **Security Rules & Indexes:** Cập nhật `firestore.rules` (tách `get`/`list`, khóa `/private` & `/voice_call_audit_logs`) và bổ sung 13 composite indexes trong `firestore.indexes.json`.
4. **Kiểm thử xác minh Stage 1:**
   - Unit tests (`functions/test/voiceCallDomain.test.ts`): XOR validation, transitions, duration clamp 7200s.
   - Rules tests (`tests/voiceCall.rules.test.mjs`): kiểm chứng toàn bộ ma trận ALLOW/DENY cho 4 role.
   - Emulator Integration tests (`tests/voiceCall.emulator.test.mjs`): kiểm chứng concurrency (2 tab Customer, 2 Agent gọi 1 Customer, 2 Agent accept 1 call), Immediate Dispatch, Fallback 15s, Per-Participant Heartbeat, Retry & Anti-Replay, Private Handshake scrubbing & deletion, Privileged Override + audit, và Reaper phân trang + overlap.
   - Hồi quy: chạy lại toàn bộ `npm --prefix functions test`, `npm run test:rules`, `npm run test:e2e`, `npm run build:functions`.

---

> [!IMPORTANT]
> **DỪNG TẠI STAGE 0.5.3 VÀ CHỜ PHÊ DUYỆT:**  
> Toàn bộ source code, package và `firestore.rules` vẫn nguyên vẹn 100%. Khi bạn xác nhận 2 quyết định nhỏ ở Mục 9.3 và phê duyệt Stage 1, tôi sẽ bắt đầu triển khai đúng phạm vi Mục 9.4.
