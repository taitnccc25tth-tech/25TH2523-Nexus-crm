# NEXUSCRM AI – STAGE 0.5.6: FINAL TIMEOUT, OUTBOX & ORPHAN-RECOVERY CLOSURE

> **Trạng thái tài liệu:** KIỂM TOÁN ĐÓNG DỨT ĐIỂM HANDSHAKE TIMEOUT, OUTBOX RETRY/LEASE/TTL, ELIGIBILITY RECONCILIATION, ORPHAN & TERMINAL LOCK RECOVERY VÀ RANH GIỚI AUTH/FIRESTORE TRƯỚC STAGE 1 (STAGE 0.5.6 — CHỈ ĐỌC SOURCE CODE VÀ CẬP NHẬT TÀI LIỆU; TUYỆT ĐỐI KHÔNG SỬA SOURCE CODE, KHÔNG CÀI/NÂNG CẤP PACKAGE, KHÔNG SỬA `firestore.rules`, KHÔNG SỬA `firestore.indexes.json`, KHÔNG SỬA `firebase.json`, KHÔNG DEPLOY, KHÔNG BẮT ĐẦU STAGE 1)  
> **Tiếp nối từ:** `NEXUSCRM_AI_PEERJS_STAGE_0_5_5.md`  
> **Dự án:** NexusCRM AI (`d:\testcrm`)  
> **Kiến trúc giữ nguyên:** React 19 + TypeScript + Vite + Tailwind CSS + Firebase Auth + Cloud Firestore + Cloud Functions v2 + PeerJS (`1.5.5`) + WebRTC  
> **Quyết định nghiệp vụ đã thông qua (D1–D4):**
> - **D1:** Customer bắt buộc gọi từ **Ticket** hoặc **Conversation (Chat)** hiện có (input schema **strict XOR**, cấm client gửi `customerId`).
> - **D2:** Ưu tiên Agent phụ trách **15 giây** (`routingState = 'direct'`); offline hoặc từ chối thì **fallback ngay**; quá 15 giây thì **broadcast** cho Agent đủ điều kiện; tuyệt đối không giữ Agent không đủ điều kiện trong `eligibleAgentUids`.
> - **D3:** Dev/Test kết hợp test hàm lõi trực tiếp + Cloud Tasks Emulator (`--only auth,firestore,functions,tasks`); Production dùng Transactional Outbox + Cloud Tasks (`onTaskDispatched`) + Eventarc Triggers (`retry: true`) + Cloud Scheduler (`onSchedule`) làm reconciliation fallback.
> - **D4:** Demo dùng PeerJS Cloud (`0.peerjs.com`, cấu hình qua biến môi trường); Production đánh giá Self-hosted PeerServer và tích hợp TURN over TLS 443 cấp credential ngắn hạn.

---

## MỤC LỤC
1. [Bằng Chứng Kiểm Tra Trực Tiếp Từ Source Code, SDK & Tài Liệu Chính Thức (`PASS – VERIFIED`)](#1-bằng-chứng-kiểm-tra-trực-tiếp-từ-source-code-sdk--tài-liệu-chính-thức)
2. [Phân Tích Lỗi & Điều Kiện Tái Hiện — Đóng Đủ `B-01` → `B-10`](#2-phân-tích-lỗi--điều-kiện-tái-hiện--đóng-đủ-b-01--b-10)
3. [Data Schema Hoàn Chỉnh (3-Tier + Locks + Outbox TTL-Safe + Agent Peer Receipt Lifecycle)](#3-data-schema-hoàn-chỉnh-3-tier--locks--outbox-ttl-safe--agent-peer-receipt-lifecycle)
4. [Outbox Event Registry, Task Contracts & Lifecycle](#4-outbox-event-registry-task-contracts--lifecycle)
5. [Thuật Toán Claim / Lease, Fencing & Reclaim Cho Outbox Worker (`B-02` & `B-07`)](#5-thuật-toán-claim--lease-fencing--reclaim-cho-outbox-worker-b-02--b-07)
6. [Transaction Read/Write Ordering Chi Tiết (All Reads Before Writes)](#6-transaction-readwrite-ordering-chi-tiết-all-reads-before-writes)
7. [Reaper 12-Branch Registry & Projection Invariants](#7-reaper-12-branch-registry--projection-invariants)
8. [Firestore Rules, Index Manifest (14 Cũ + 19 Mới = 33), IAM & Emulator Strategy](#8-firestore-rules-index-manifest-14-cũ--19-mới--33-iam--emulator-strategy)
9. [Test Matrix Đầy Đủ (86 Discrete Test Cases / 74 Nhóm `TC-01` → `TC-74`)](#9-test-matrix-đầy-đủ-86-discrete-test-cases--74-nhóm-tc-01--tc-74)
10. [Bảng Evidence Trung Thực, Blocker Còn Lại & Phạm Vi Stage 1](#10-bảng-evidence-trung-thực-blocker-còn-lại--phạm-vi-stage-1)

---

## 1. BẰNG CHỨNG KIỂM TRA TRỰC TIẾP TỪ SOURCE CODE, SDK & TÀI LIỆU CHÍNH THỨC

Toàn bộ các tệp nguồn, định nghĩa SDK và tài liệu chính thức dưới đây đã được kiểm tra trực tiếp (không có tệp nào không đọc được):

| Thành phần đã kiểm tra trực tiếp | Sự thật kỹ thuật ghi nhận | Trạng thái |
| :--- | :--- | :---: |
| `functions/src/shared/auth.ts` (L12–54) | `requireActiveProfile` gọi `Promise.allSettled([getAuth().getUser(uid), getFirestore().collection('users').doc(uid).get()])` **ngoài Firestore transaction**, kiểm tra `authUser.disabled`, `userProfileSnapshot.exists`, `profile.isActive === true`, và email khớp Auth. Xác nhận **không tồn tại transaction nguyên tử xuyên Firebase Auth và Cloud Firestore**. | **PASS – VERIFIED** |
| `functions/node_modules/firebase-functions/lib/v2/options.d.ts` (L173–199) & `lib/v2/providers/firestore.d.ts` (L120–233) | `DocumentOptions extends EventHandlerOptions` (loại trừ `enforceAppCheck`), hỗ trợ gốc **`retry?: boolean`**, `timeoutSeconds` (`1..540s`, mặc định `60s`), `maxInstances`, `serviceAccount` cho cả `onDocumentCreated` và `onDocumentUpdated`. L195 ghi rõ Eventarc P4SA cần quyền ActAs (`roles/iam.serviceAccountUser`) trên `serviceAccount` của trigger. | **PASS – VERIFIED** |
| `functions/node_modules/firebase-admin/lib/utils/validator.js` (L283–289) & `lib/functions/functions-api.d.ts` (L58–77) | `isTaskId` chỉ kiểm regex `/^[A-Za-z0-9_-]+$/` (không tự kiểm tra giới hạn 500 ký tự của Cloud Tasks server → backend phải tự cắt/ràng buộc cứng độ dài). `functions-api.d.ts` L62–63 xác nhận: cửa sổ chống trùng Task ID (`functions/task-already-exists`) chỉ tồn tại **~1 giờ** sau khi task gốc bị xóa hoặc thực thi xong → handler bắt buộc idempotent vĩnh viễn dựa trên trạng thái Firestore. | **PASS – VERIFIED** |
| `functions/src/users/` (`provisionUser.ts`, `getMyProfile.ts`, `listTeamMembers.ts`) | Hiện chỉ có `provisionUser.ts` tạo/xóa `users/{uid}`, chưa có callable `updateUserProfile`/`disableUser` riêng → mọi thay đổi `users.isActive` hoặc `users.role` có thể đến từ Admin SDK / Firebase Console / callable tương lai → **bắt buộc dùng Firestore Trigger `onDocumentUpdated('users/{uid}', { retry: true })` kết hợp Reaper đối soát**. | **PASS – VERIFIED** |
| Tài liệu chính thức Firebase Functions v2 / Eventarc `retry: true` | Delivery là *at-least-once* với exponential backoff (~10s → ~600s); cửa sổ retry của **Gen 2 (Eventarc/Cloud Run) là 24 giờ** (không phải 7 ngày như Gen 1). Lỗi permanent phải được bắt, đưa `dead_letter` và ACK để tránh vòng lặp retry 24 giờ. | **PASS – VERIFIED** |
| `git diff` workspace (`firestore.rules`, `firestore.indexes.json`, `firebase.json`, `functions/package.json`) | 0 thay đổi trên các file cấu hình/rules/indexes/packages; 0 file source được sửa hoặc tạo cho Voice Calling (chỉ tạo tài liệu audit `NEXUSCRM_AI_PEERJS_STAGE_0_5_1..6.md`). | **PASS – VERIFIED** |

---

## 2. PHÂN TÍCH LỖI & ĐIỀU KIỆN TÁI HIỆN — ĐÓNG ĐỦ `B-01` → `B-10`

### `B-01`: Handshake Timeout Task (`ENQUEUE_HANDSHAKE_TIMEOUT`)
- **Lỗi phát hiện ở 0.5.5 & Điều kiện tái hiện:** Handshake có hạn 20s/attempt (cửa sổ tổng 35s), nhưng Stage 0.5.5 chỉ enqueue Cloud Tasks cho mốc 15s direct fallback và 45s ringing expiry; handshake timeout vẫn phụ thuộc hoàn toàn vào Cloud Scheduler 1 phút (Reaper Branch 4) → khi 1 bên rớt mạng ở trạng thái `accepted`/`connecting`, cuộc gọi và cả 2 lock có thể bị treo tới 60–80 giây mới fail!
- **Thiết kế khắc phục chuẩn hóa:**
  1. Bổ sung Outbox event **`ENQUEUE_HANDSHAKE_TIMEOUT`** và Cloud Tasks handler **`handleHandshakeTimeout`** (`onTaskDispatched`, `invoker: 'private'`).
  2. Ghi Outbox cùng transaction khi:
     - `acceptCustomerVoiceCall` cấp Attempt #1 (`deliverAfterAt = attemptExpireAt`, tức `+20s`);
     - `acceptIncomingAgentVoiceCall` cấp Attempt #1 (`deliverAfterAt = attemptExpireAt`);
     - `retryVoiceCallHandshake` cấp Attempt #2 (`deliverAfterAt = min(now + 20s, handshakeWindowExpireAt)` — tạo eventId & Task ID mới tách biệt hoàn toàn với Attempt #1!).
  3. **Deterministic Task ID theo `callId + attemptId`:** `buildDeterministicTaskId('hst', callId + '_' + attemptId)`.
  4. **Lõi dùng chung `executeHandshakeTimeoutCheck(db, callId, expectedAttemptId, nowMs?)`:**
     - Kiểm tra nguyên tử trong transaction: `call.status in ['accepted','connecting']`, `hs.isRevoked === false`, **nếu `expectedAttemptId !== null && hs.currentAttemptId !== expectedAttemptId` → NO-OP sạch (`attempt_superseded`)**, và ít nhất một mốc hết hạn (`attemptExpireAt <= nowMs || handshakeWindowExpireAt <= nowMs || call.handshakeExpireAt <= nowMs`).
     - Khi hết hạn thực sự: cập nhật đồng bộ **`calls` & `call_routing`** (`status = 'failed'`, `callStatus = 'failed'`, `routingStatus = 'closed'`, `routingState = 'closed'`, `eligibleAgentUids = []`, `endReason = 'connection_timeout'`, `durationSeconds = 0`), revoke/scrub đủ 12 trường `call_handshakes/current` (`+24h`), giải phóng có điều kiện **cả 2 lock** (`agent.currentCallId === callId` & `customer.activeCallId === callId`, cộng outbox `DISPATCH_AVAILABLE_AGENT` nếu Agent vẫn `isAcceptingCalls === true`).
  5. **Phân vai rõ ràng:** Cloud Tasks (`handleHandshakeTimeout`) là nguồn định thời chính phía server; Reaper Branch 4 (`expectedAttemptId = null`) chỉ là lớp dự phòng đối soát.
- **Test chứng minh:** **`TC-64`**, **`TC-65`**.

---

### `B-02`: Eventarc Trigger Retry Policy (`onVoiceCallOutboxCreated`)
- **Lỗi phát hiện ở 0.5.5 & Điều kiện tái hiện:** Stage 0.5.5 không bật `retry: true`, chưa phân loại lỗi transient vs permanent, và đặc biệt nếu Layer A (inline fast-path) vừa claim `processing` rồi **crash** trước khi Layer B (`onVoiceCallOutboxCreated`) chạy 1 giây sau, việc Layer B thấy `status === 'processing'` và trả `200 OK` (ACK) sẽ **đánh rơi sự kiện khỏi Eventarc**, buộc cuộc gọi phải đợi Reaper 1 phút!
- **Thiết kế khắc phục chuẩn hóa:**
  - Bật **`retry: true`** trên `onVoiceCallOutboxCreated` (`timeoutSeconds: 60`, `maxInstances: 50`), kết hợp quy tắc ACK vs THROW tuyệt đối chặt chẽ (xem chi tiết Mục 5.2):
    - **Duplicate event khi đã terminal (`enqueued`/`completed`/`dead_letter`) hoặc doc không tồn tại:** Idempotent **ACK**.
    - **Lỗi Permanent (payload/schema sai, `INVALID_ARGUMENT`, `eventType` lạ, hoặc `attemptCount >= maxAttempts`):** Chuyển ngay **`dead_letter`** (gán `processedAt`, `ttlDeleteAt = +7d`, `logger.error`) rồi **ACK** (không gây bão retry 24h!).
    - **Lỗi Transient (lỗi mạng/5xx/429 Cloud Tasks, Firestore `ABORTED`/`UNAVAILABLE`, lỗi trước claim hoặc trước finalize):** Giữ `pending`/`failed`, ghi log có cấu trúc, và **THROW** để Eventarc retry theo exponential backoff (~10s → ~600s, tối đa 24h).
    - **Khi thấy `status === 'processing'` còn hạn (`claimExpireAt > now`) hoặc `failed` chưa đến `nextAttemptAt`:** **KHÔNG ĐƯỢC ACK!** Ném lỗi retryable (`RetryableClaimInProgressError`) để Eventarc gọi lại sau backoff; nếu worker kia xong rồi thì lần gọi sau ACK tức thời trong 1 lần đọc, nếu worker kia đã crash thì lần gọi sau vượt `claimExpireAt` sẽ tự reclaim và hoàn tất ngay!
    - **Chặn retry quá tuổi Eventarc:** Nếu `now - Date.parse(event.time) > 23h` và chưa terminal → chuyển `dead_letter` + `logger.error` cảnh báo vận hành rồi ACK.
- **Test chứng minh:** **`TC-66`**, `TC-54`, **`TC-72`**.

---

### `B-03`: Outbox TTL Safety
- **Lỗi phát hiện ở 0.5.5 & Điều kiện tái hiện:** Stage 0.5.5 (Mục 3.2) gán `ttlDeleteAt = createdAt + 7d` ngay lúc khởi tạo Outbox `pending` → nếu hệ thống gián đoạn hoặc record ở `pending`/`failed` kéo dài > 7 ngày, Firestore TTL sẽ **xóa mất record chưa xử lý**!
- **Thiết kế khắc phục chuẩn hóa:**
  - **`pending`, `processing`, `failed`:** Bắt buộc **`ttlDeleteAt: null`** và **`processedAt: null`** (Firestore TTL bỏ qua tuyệt đối mọi document có trường TTL là `null`).
  - **Chỉ gán `ttlDeleteAt`** trong transaction chuyển sang trạng thái terminal (**`enqueued`**, **`completed`**, **`dead_letter`**): `processedAt = Timestamp.fromMillis(nowMs)`, **`ttlDeleteAt = Timestamp.fromMillis(nowMs + 7 * 86_400_000)`** (`processedAt + 7 days`).
  - **Reaper Branch 10c:** Query cứng `status in ['enqueued','completed','dead_letter'] && ttlDeleteAt <= now` (Index #17) và recheck cả `status` lẫn `ttlDeleteAt !== null` trong tx trước khi xóa.
- **Test chứng minh:** **`TC-67`**.

---

### `B-04`: Agent Eligibility Reconciliation (Đủ 5 Nguồn Mất Điều Kiện)
- **Lỗi phát hiện ở 0.5.5 & Điều kiện tái hiện:** Stage 0.5.5 chỉ eviction khi Agent bận (`accept`/`initiate`) hoặc tự tắt trực (`setAgentCallAvailability(false)`), bỏ sót 3 trường hợp Agent đang nằm trong `eligibleAgentUids` của call `ringing` bị: (1) **hết hạn lease** (Reaper Branch 8), (2) **`users.isActive` chuyển `false`**, (3) **`users.role` bị hạ từ Staff sang `customer`**.
- **Thiết kế khắc phục chuẩn hóa (5 đường đồng nhất + 2 lớp chống sót):**
  1. Chuẩn hóa 1 loại Outbox eviction duy nhất **`REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`** mang trường `evictionReason: 'agent_busy' | 'availability_off' | 'lease_expired' | 'profile_disabled' | 'role_demoted'` (consumer `evictIneligibleAgentFromRingingCalls`, phân trang 10 call/trang + continuation).
  2. **5 đường phát sinh:**
     - `agent_busy`: ghi cùng tx trong `acceptCustomerVoiceCall` & `initiateAgentVoiceCall`.
     - `availability_off`: ghi cùng tx trong `setAgentCallAvailability(false)`.
     - `lease_expired`: ghi cùng tx trong **Reaper Branch 8** ngay khi xóa stale lease trên `agent_call_status/{uid}` (đồng thời đánh dấu `used_agent_peer_ids` sang `'released'`, xem `B-09`).
     - `profile_disabled` & `role_demoted`:
       - **Lớp 1 (Event-driven tức thời, chống mất sự kiện):** Trigger mới **`onUserProfileEligibilityChanged`** (`onDocumentUpdated({ document: 'users/{uid}', retry: true, timeoutSeconds: 60 })`). Khi phát hiện `wasActiveStaff && !isNowActiveStaff`: chạy tx đọc lại `users/{uid}` mới nhất (chống out-of-order event) + `agent_call_status/{uid}` + `used_agent_peer_ids/{oldPeerId}` → đặt `isAcceptingCalls = false`, xóa lease (`activeSessionId=null, activePeerId=null, leaseExpireAt=null`), giải phóng `used_agent_peer_ids` (`status='released'`, `ttl=+7d`), **VÀ ghi Outbox `evict_agent_${uid}_profile_${event.id}` cùng tx** (kết hợp `retry: true` đảm bảo không mất sự kiện!).
       - **Lớp 2 (Reconciliation dự phòng — Reaper Branch 11):** Quét `call_routing` (`routingStatus == 'ringing' && expireAt > now`, tái sử dụng **Index #4**), kiểm tra batch `users/{uid}` & `agent_call_status/{uid}` cho từng UID trong `eligibleAgentUids`, loại bỏ mọi UID vi phạm 1 trong 6 điều kiện.
  3. **Bất biến khi danh sách rỗng (`remaining.length === 0`):** Nếu đang `direct` → fallback ngay sang `broadcast` nếu còn Staff đủ điều kiện; nếu không còn ai (hoặc đang `broadcast`) → chuyển **đồng bộ cả `calls` & `call_routing`** về **`requested` / `queued`**, `routingState = 'queued'`, `eligibleAgentUids = []`, `routingExpireAt = null`. Tuyệt đối không để `ringing` với `eligibleAgentUids = []`.
- **Test chứng minh:** **`TC-68`**, **`TC-69`**, `TC-56`, `TC-57`.

---

### `B-05`: Orphan Lock Reconciliation (Reaper Chủ Động — Không Chờ Request Mới)
- **Lỗi phát hiện ở 0.5.5 & Điều kiện tái hiện:** Nếu **cả `calls/{old}` lẫn `call_routing/{old}` đều bị xóa/mất** nhưng `agent_call_status/{A}.currentCallId = old` và `customer_call_status/{C}.activeCallId = old` còn nguyên, Stage 0.5.5 chỉ giải phóng khi một bên thử gọi mới → Agent A bị khóa `currentCallId != null` vĩnh viễn và không bao giờ nhận được cuộc gọi đến nào nữa!
- **Thiết kế khắc phục chuẩn hóa — Reaper Branch 12 (`12a` Agent Locks + `12b` Customer Locks):**
  - Chạy định kỳ trong `executeReaperPass(db, nowMs?)` mà **không cần chờ Customer hay Agent gửi bất kỳ request nào**:
    - **Branch 12a:** Quét phân trang `agent_call_status` có `currentCallId != null` *(single-field automatic index, 0 composite index mới)*. Batch `db.getAll(calls/{currentCallId})` để lọc các mục có **`!callSnap.exists`** (call doc mất) HOẶC **`call.status` đã terminal** (lock tồn dư).
    - **Branch 12b:** Quét phân trang đối xứng `customer_call_status` có `activeCallId != null` *(single-field automatic index)*, lọc các mục có `!callSnap.exists` HOẶC `call.status` đã terminal.
  - Với từng ứng viên `(ownerUid, oldCallId)`, chạy 1 ACID transaction tuân thủ tuyệt đối **ALL READS BEFORE WRITES**:
    1. Đọc lock hiện tại, `oldCallRef`, `oldRoutingRef`, `oldHandshakeRef`.
    2. Recheck lock vẫn trỏ đúng `oldCallId` và call vẫn missing hoặc terminal (nếu call còn sống hoặc lock đã đổi sang `'call-NEW'` → **NO-OP**!).
    3. Truy tìm counterpart UID theo chuỗi 3 nguồn: (`oldCall`/`oldRouting`) → (`currentCounterpartCustomerUid` / `activeCounterpartAgentUid` / `oldHandshake`) → query fallback trong tx (`agent_call_status.where('currentCallId','==',oldCallId).limit(1)` hoặc `customer_call_status.where('activeCallId','==',oldCallId).limit(1)`). Đọc counterpart lock ngay trong `READ PHASE`!
    4. Trong `WRITE PHASE`: đóng `oldRoutingRef` nếu còn mở (`orphan_call_doc_missing` hoặc đồng bộ terminal), revoke/scrub 12 trường `oldHandshakeRef` nếu còn, giải phóng lock chính **CHỈ KHI `=== oldCallId`**, giải phóng lock đối tác **CHỈ KHI `=== oldCallId`** (tuyệt đối không đụng `'call-NEW'`), và nếu Agent vẫn `isAcceptingCalls === true` + lease hợp lệ thì tăng `availabilityEpoch` + ghi Outbox `DISPATCH_AVAILABLE_AGENT`.
- **Test chứng minh:** **`TC-70`**, `TC-59`.

---

### `B-06`: Terminal Lazy Cleanup (Chế Độ `terminal_stale_lock` Chuyên Biệt)
- **Lỗi phát hiện ở 0.5.5 & Điều kiện tái hiện:** Ở Stage 0.5.5 Mục 5.1, khi `oldCallSnap.exists && TERMINAL_STATUSES.includes(oldCall.status)`, code để `cleanupMode = 'none'` và ghi đè lock của người gọi mà **không đọc/kiểm tra lock đối tác và trạng thái handshake** → nếu trước đó có tồn dư `agent_call_status.currentCallId === oldCallId` hoặc `call_handshakes/current` chưa scrub, tồn dư đó bị bỏ sót vĩnh viễn!
- **Thiết kế khắc phục chuẩn hóa:**
  - Trong cả `requestCustomerVoiceCall` và `initiateAgentVoiceCall`, định nghĩa tường minh 4 chế độ cleanup: `'none' | 'terminal_stale_lock' | 'expired_waiting' | 'orphan_missing_call'`.
  - Khi `oldCallSnap.exists && TERMINAL_STATUSES.includes(oldCall.status)` → **bắt buộc vào `cleanupMode = 'terminal_stale_lock'`** (không bao giờ giả định terminal = đã sạch!):
    - **`READ PHASE`:** Lấy đủ `callHandlerUid` (từ `oldRouting`), `activeCounterpartAgentUid` (từ `customerLock`), `currentCounterpartCustomerUid` (từ `agentStatus`), fallback query nếu cần; đọc lock đối tác + `oldRoutingSnap` + `oldHandshakeSnap` trước mọi lệnh ghi.
    - **`WRITE PHASE`:** (1) Nếu `oldRouting` chưa `closed` → đồng bộ đóng khớp `oldCall.status`; (2) Nếu `oldHandshake` chưa `isRevoked === true` hoặc còn trường chưa scrub → revoke/scrub 12 trường (`+24h`); (3) Chỉ giải phóng lock đối tác khi `=== oldCallId` (bảo vệ tuyệt đối `'call-NEW'`).
- **Test chứng minh:** **`TC-71`**, `TC-49`.

---

### `B-07`: Outbox Claim Lease (Page-Sized Units + 90s Lease + Fencing Token + Atomic Continuation)
- **Lỗi phát hiện ở 0.5.5 & Điều kiện tái hiện:** Stage 0.5.5 đặt `claimExpireAt = +30s` nhưng cho phép `dispatchCallsForNewlyAvailableAgent` chạy tới 200 transaction tuần tự trong 1 invocation → dễ vượt 30s khiến Worker 2 reclaim trong khi Worker 1 vẫn chạy và cả hai cùng tạo continuation hoặc đè `Finalize`!
- **Thiết kế khắc phục chuẩn hóa (xem đầy đủ thuật toán ở Mục 5):**
  1. **Chia nhỏ mọi worker thành đơn vị 1 trang cố định (Page-Sized Units):** `DISPATCH_AVAILABLE_AGENT` và `REMOVE_BUSY_AGENT_FROM_OTHER_CALLS` chỉ xử lý tối đa **`OUTBOX_WORK_PAGE_SIZE = 10` calls/outbox event** (~1–3 giây thực thi).
  2. **Claim Lease 90s (`OUTBOX_CLAIM_LEASE_MS = 90_000`) > Function Timeout (`60s`)** kèm **soft-deadline guard** (`claimExpireAt - 15_000`) và helper `renewOutboxClaimLease` nếu một bước bất thường kéo dài.
  3. **Claim Token ổn định & Fenced Finalize:** Worker sinh 1 `claimToken = crypto.randomUUID()` ổn định trong suốt lượt chạy. Ở Tx2 (`Finalize`), nếu `outbox.status !== 'processing' || outbox.claimToken !== myClaimToken`, Worker cũ **dừng ngay và không ghi bất kỳ trường nào** (kể cả không được phép tạo outbox continuation!).
  4. **Atomic Deterministic Continuation:** Outbox cho trang kế tiếp (`pageIndex + 1`) chỉ được ghi **ngay bên trong Tx2 (Fenced Finalize)** với ID xác định theo `epoch + phase + pageIndex`, đảm bảo 2 worker tranh chấp **không bao giờ** tạo 2 continuation trùng nhau hay gây trùng business mutation (vì mỗi call mutation & Cloud Tasks enqueue đều idempotent).
- **Test chứng minh:** **`TC-72`**, `TC-54`, `TC-57`.

---

### `B-08`: Ranh Giới Nhất Quán Firebase Auth / Cloud Firestore
- **Lỗi phát hiện ở 0.5.5 & Điều kiện tái hiện:** Stage 0.5.5 chưa tách bạch rõ ranh giới kỹ thuật rằng `getAuth().getUser(uid)` không thể nằm chung transaction nguyên tử với Cloud Firestore. Nếu tài khoản bị disable trên Firebase Auth sau bước pre-check của `initiateAgentVoiceCall`/`requestCustomerVoiceCall` nhưng trước khi `users.isActive` đổi sang `false`, cần bảo đảm tài khoản đó không thể tiếp tục tham gia cuộc gọi.
- **Thiết kế khắc phục chuẩn hóa:**
  1. **Tuyên bố kiến trúc minh bạch:** **KHÔNG có transaction nguyên tử xuyên Firebase Auth và Cloud Firestore.** Mọi lệnh `getAuth().getUser(uid)` trước transaction chỉ là kiểm tra tại một thời điểm (point-in-time pre-check).
  2. **Kiểm tra nguyên tử trong Firestore Transaction:** `users/{uid}.isActive === true`, `users/{uid}.role`, và `users/{uid}.customerId === derivedCustomerId` luôn được đọc & xác minh nguyên tử trong `READ PHASE`.
  3. **Chốt chặn bắt buộc `requireActiveProfile` tại mọi bước kế tiếp:** `acceptCustomerVoiceCall`, `acceptIncomingAgentVoiceCall`, `authorizeOutgoingPeerCall`, `authorizeIncomingPeerConnection`, `retryVoiceCallHandshake`, `confirmVoiceCallConnected`, `pingVoiceCallHeartbeat` và `pingAgentHeartbeat` **bắt buộc gọi `requireActiveProfile(request)`** (đọc sống `getAuth().getUser(uid).disabled` + `users/{uid}.isActive` + email khớp). Tài khoản bị disable sau lúc tạo call sẽ bị chặn lập tức với **`permission-denied: ACCOUNT_DISABLED`** ở bước accept và handshake — không bao giờ thiết lập được phiên thoại WebRTC.
- **Test chứng minh:** **`TC-73`**, `TC-05`, `TC-15`.

---

### `B-09`: Retention Của Peer ID Receipts & An Toàn Task ID
- **Lỗi phát hiện ở 0.5.5 & Điều kiện tái hiện:**
  1. Stage 0.5.5 đặt `used_agent_peer_ids.ttlDeleteAt = createdAt + 7 days` ngay khi tạo session → nếu Agent mở tab làm việc liên tục > 7 ngày (heartbeat gia hạn lease đều đặn), receipt `used_agent_peer_ids/{activePeerId}` bị TTL/Reaper xóa **ngay khi session vẫn đang hoạt động**!
  2. Prefix SHA-256 12 hex + nối chuỗi không cắt giới hạn độ dài có thể vượt 500 ký tự (giới hạn server Cloud Tasks mà `validator.js` không kiểm tra).
- **Thiết kế khắc phục chuẩn hóa:**
  1. **Customer Peer ID (`used_customer_peer_ids/{peerId}`):** Một Customer Peer ID chỉ gắn với đúng 1 cuộc gọi (vòng đời tối đa 45s + 35s + 7200s ≈ 2.1 giờ). Giữ `ttlDeleteAt = createdAt + 7 days` (đủ vòng đời call + gần 7 ngày quarantine).
  2. **Agent Peer ID (`used_agent_peer_ids/{peerId}`):** Thêm `status: 'active' | 'released'` và `releasedAt: Timestamp | null`.
     - Khi cấp session (`acquireAgentTabSessionLease`): `status = 'active'`, `releasedAt = null`, **`ttlDeleteAt = null`** → **bất khả xâm phạm với Firestore TTL và Reaper Branch 9c khi session còn hoạt động!**
     - Chỉ khi session kết thúc (takeover trong `acquireAgentTabSessionLease`, hết lease trong **Reaper Branch 8**, hoặc bị disable/hạ role trong **`onUserProfileEligibilityChanged`**): cập nhật cùng transaction thành `status = 'released'`, `releasedAt = serverTimestamp()`, **`ttlDeleteAt = Timestamp.fromMillis(nowMs + 7 * 86_400_000)`** (`session end + 7 ngày quarantine`).
     - Reaper Branch 9c chỉ xóa `where('status','==','released').where('ttlDeleteAt','<=',now)` (**Index #19**).
  3. **Task ID chuẩn hóa `buildDeterministicTaskId(kindPrefix, keyMaterial)`:**
     - Format: **`${sha256Hex.slice(0, 24)}_${kindPrefix}_${sanitizedSuffix.slice(0, 64)}`** (prefix **24 hex = 96 bit** chống hot-spotting/va chạm, tổng độ dài tối đa **<= 96 ký tự** << 500 ký tự, khớp chặt `/^[A-Za-z0-9_-]+$/`).
     - **Idempotency hậu cửa sổ dedup (~1 giờ):** Vì Cloud Tasks chỉ chống trùng Task ID trong ~1 giờ sau thực thi/xóa (`functions-api.d.ts` L63), mọi handler `onTaskDispatched` luôn kiểm tra trạng thái & hạn trong ACID Firestore transaction nên vẫn idempotent 100% dù bị gọi lại sau 1 giờ hay 24 giờ.
- **Test chứng minh:** **`TC-74`**, `TC-54`, `TC-55`, `TC-63`.

---

## 3. DATA SCHEMA HOÀN CHỈNH (3-TIER + LOCKS + OUTBOX TTL-SAFE + AGENT PEER RECEIPT LIFECYCLE)

| Collection / Path | Trường dữ liệu chuẩn hóa Stage 0.5.6 | Truy cập Client |
| :--- | :--- | :--- |
| **`/calls/{callId}`** *(Tier 1 — Canonical, Customer-Safe)* | `callId`, `direction`, `customerId`, `customerUid`, `customerDisplayName`, `ticketId`, `conversationId`, `customerContext` *(Allowlist 8 trường, 0 Staff UID)*, `callHandlerDisplayName` *(0 UID)*, `status` *(canonical)*, `routingState`, `customerMediaConfirmed`, `agentMediaConfirmed`, `createdAt`, `updatedAt`, `expireAt`, `routingExpireAt`, `acceptedAt`, `connectingStartedAt`, `handshakeExpireAt`, `connectedAt`, `lastActivityAt`, `customerLastHeartbeatAt`, `agentLastHeartbeatAt`, `maxDurationAt`, `endedAt`, `endedByRole`, `durationSeconds`, `endReason`, `ttlDeleteAt` *(+90d sau terminal; `null` khi còn active)*. **0 Staff UID.** | Admin/Manager; Customer đúng `customerUid == auth.uid && customerId == userCustomerId()`. Write: `false`. |
| **`/call_routing/{callId}`** *(Tier 2 — Staff Projection & Queue)* | `callId`, `direction`, `customerId`, `customerUid`, `customerDisplayName`, `ticketId`, `conversationId`, `staffContext` *(Allowlist 10 trường — cấm `internalNotes`/`comments`/`messages`/`description`/Customer PII)*, `callStatus`, `routingStatus` (`'queued'\|'ringing'\|'assigned'\|'closed'`), `routingState`, `routingVersion`, `priorityAgentId`, `eligibleAgentUids` *(cap 500)*, `rejectedByAgentUids`, `callHandlerUid`, `callHandlerDisplayName`, `acceptedViaPrivilegedOverride`, `overrideReason`, `endedByUid`, `createdAt`, `updatedAt`, `expireAt`, `routingExpireAt`, `acceptedAt`, `connectedAt`, `endedAt`, `durationSeconds`, `endReason`, `ttlDeleteAt` *(+90d sau terminal; `null` khi còn active)*. | Admin/Manager; Agent (`callHandlerUid == uid` OR `routingStatus == 'ringing' && uid in eligibleAgentUids`). Customer: `false`. Write: `false`. |
| **`/calls/{callId}/call_handshakes/current`** *(Tier 3 — Secrets)* | `callId`, `direction`, `customerPeerId`, `agentPeerId`, `expectedCallerUid`, `expectedCalleeUid`, `expectedCallerPeerId`, `expectedCalleePeerId`, `calleeSessionId`, `currentAttemptNumber`, `maxAttempts` (`2`), `currentAttemptId`, `callerAuthorizedForCurrentAttempt`, `callerAuthorizedAttemptId`, `callerAuthorizedByUid`, `callerAuthorizationExpireAt`, `calleeAuthorizedForCurrentAttempt`, `claimedConnectionId`, `consumedAttemptIds`, `consumedConnectionIds`, `isRevoked`, `revokedAt`, `attemptExpireAt`, `handshakeWindowExpireAt`, `ttlDeleteAt` *(`null` khi chưa revoke; `+24h` sau revoke/end)*. | **DENY ALL (mọi role kể cả Admin).** |
| **`/agent_call_status/{agentUid}`** | `agentUid`, `displayName`, `isAcceptingCalls`, `currentCallId`, `currentCounterpartCustomerUid`, `availabilityEpoch`, `activeSessionId`, `activePeerId`, `leaseAcquiredAt`, `lastHeartbeatAt`, `leaseExpireAt` *(+75s)*, `updatedAt`. | Admin/Manager (`get`,`list`); Agent (`get` chính mình). Write: `false`. |
| **`/customer_call_status/{customerUid}`** | `customerUid`, `customerId`, `activeCallId`, `activeCounterpartAgentUid`, `updatedAt`. | Admin/Manager (`get`,`list`); Customer (`get` chính mình). Write: `false`. |
| **`/voice_call_outbox/{eventId}`** *(TTL-Safe)* | `eventId`, `eventType` *(6 loại — Mục 4.1)*, `callId`, `agentUid`, `sessionId`, `evictionReason`, `targetQueue`, `deterministicTaskId`, `deliverAfterAt`, `payload`, `status` (`'pending'\|'processing'\|'enqueued'\|'completed'\|'failed'\|'dead_letter'`), `attemptCount`, `maxAttempts` (`5`), `claimToken`, `claimedAt`, `claimExpireAt` *(+90s khi `processing`)*, `nextAttemptAt`, `lastError`, `createdAt`, `updatedAt`, **`processedAt` (`null` cho tới khi terminal)**, **`ttlDeleteAt` (`null` ở `pending`/`processing`/`failed`; `processedAt + 7d` CHỈ khi `enqueued`/`completed`/`dead_letter`)**. | **DENY ALL (mọi role).** |
| **`/used_customer_peer_ids/{peerId}`** | `peerId`, `ownerUid`, `callId`, `createdAt`, `ttlDeleteAt` *(`createdAt + 7d`)*. | **DENY ALL (mọi role).** |
| **`/used_agent_peer_ids/{peerId}`** *(Session-Aware)* | `peerId`, `ownerUid`, `sessionId`, **`status` (`'active' \| 'released'`)**, `createdAt`, **`releasedAt` (`Timestamp \| null`)**, **`ttlDeleteAt` (`null` khi `'active'`; `releasedAt + 7d` CHỈ khi `'released'`)**. | **DENY ALL (mọi role).** |
| **`/voice_call_audit_logs/{logId}`** *(Backend-Only)* | `logId` (`privileged_pickup_${callId}`), `action`, `callId`, `actorUid`, `actorRole`, `overrideReason`, `previousRoutingStatus`, `ticketId`, `conversationId`, `createdAt`. | **DENY ALL (mọi role — backend-only).** |

---

## 4. OUTBOX EVENT REGISTRY, TASK CONTRACTS & LIFECYCLE

### 4.1. Outbox Event Registry (Đầy Đủ 6 Loại Sự Kiện)

| `eventType` | Nguồn phát sinh (cùng tx) | Deterministic `eventId` | Target Queue / Consumer | Task ID (`buildDeterministicTaskId`) | `deliverAfterAt` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`ENQUEUE_DIRECT_TIMEOUT`** | `requestCustomerVoiceCall` (khi `direct`) | `direct_timeout_${callId}` | Queue `handleDirectRoutingTimeout` | `h24_drt_${callId}` | `routingExpireAt` (+15s) |
| **`ENQUEUE_CALL_EXPIRY`** | `requestCustomerVoiceCall`, `initiateAgentVoiceCall` | `call_expiry_${callId}` | Queue `handleCallExpiryTimeout` | `h24_cex_${callId}` | `expireAt` (+45s) |
| **`ENQUEUE_HANDSHAKE_TIMEOUT`** *(Mới — `B-01`)* | `acceptCustomerVoiceCall` (Attempt #1), `acceptIncomingAgentVoiceCall` (Attempt #1), `retryVoiceCallHandshake` (Attempt #2) | `handshake_timeout_${callId}_${attemptId}` | Queue `handleHandshakeTimeout` | `h24_hst_${callId}_${attemptId}` | `attemptExpireAt` (clamp `<= handshakeWindowExpireAt`) |
| **`DISPATCH_QUEUED_CALL`** | `requestCustomerVoiceCall` (khi `queued`), `executeDirectRoutingFallback` (khi về `queued`) | `dispatch_call_${callId}_v${routingVersion}` | `dispatchSingleCallIfQueued` | `null` | `null` (ngay lập tức) |
| **`DISPATCH_AVAILABLE_AGENT`** | `setAgentCallAvailability(true)`, `endVoiceCall` / `rejectVoiceCall` / `retryVoiceCallHandshake` / `executeHandshakeTimeoutCheck` / Reaper Branch 12 (khi Agent vẫn `isAcceptingCalls && lease > now`), và Tx2 continuation | `dispatch_agent_${agentUid}_e${epoch}_${phase}_p${pageIndex}` | `dispatchCallsForNewlyAvailableAgent` *(10 calls/trang)* | `null` | `null` (ngay lập tức) |
| **`REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`** *(Mở rộng — `B-04`)* | `acceptCustomerVoiceCall` (`agent_busy`), `initiateAgentVoiceCall` (`agent_busy`), `setAgentCallAvailability(false)` (`availability_off`), Reaper Branch 8 (`lease_expired`), `onUserProfileEligibilityChanged` (`profile_disabled`/`role_demoted`), và Tx2 continuation | `evict_agent_${agentUid}_${reason}_${triggerKey}_p${pageIndex}` | `evictIneligibleAgentFromRingingCalls` *(10 calls/trang)* | `null` | `null` (ngay lập tức) |

### 4.2. Cloud Tasks Handler Contracts (3 `onTaskDispatched` Handlers, All `invoker: 'private'`)

| Handler (`onTaskDispatched`) | Config | Payload (Zod `.strict()`) | Core Function & Idempotent Guards |
| :--- | :--- | :--- | :--- |
| **`handleDirectRoutingTimeout`** | `invoker: 'private'`, `retryConfig: { maxAttempts: 3, minBackoffSeconds: 2 }`, `rateLimits: { maxConcurrentDispatches: 50 }` | `{ callId }` | `executeDirectRoutingFallback(db, callId, nowMs)`: recheck `status=='ringing' && routingState=='direct' && routingExpireAt <= nowMs && expireAt > nowMs`; sai → no-op; hết hạn → `broadcast` hoặc `requested/queued` (`eligibleAgentUids=[]`). |
| **`handleCallExpiryTimeout`** | Như trên | `{ callId }` | `executeCallExpiryCheck(db, callId, nowMs)`: recheck `status in ['requested','ringing'] && expireAt <= nowMs`; sai → no-op; hết hạn → đồng bộ `expired`/`missed`, scrub 12 trường handshake, mở 2 lock có điều kiện (`=== callId`). |
| **`handleHandshakeTimeout`** *(Mới — `B-01`)* | Như trên | `{ callId, attemptId }` | `executeHandshakeTimeoutCheck(db, callId, attemptId, nowMs)`: recheck `status in ['accepted','connecting']`, `hs.isRevoked === false`, **`hs.currentAttemptId === attemptId`** (attempt cũ → no-op!), và `attemptExpireAt <= nowMs \|\| handshakeWindowExpireAt <= nowMs \|\| call.handshakeExpireAt <= nowMs`; hết hạn → đồng bộ `calls` & `call_routing` sang `failed` (`connection_timeout`, `duration=0`), scrub 12 trường handshake (`+24h`), giải phóng có điều kiện 2 lock (+ `DISPATCH_AVAILABLE_AGENT` nếu Agent vẫn bật trực). |

### 4.3. Tổng Kiểm Kê Endpoints & Core Functions Stage 0.5.6
- **A. HTTPS Callables (`onCall` — 17 endpoints):** Giữ đủ 17 callable từ Stage 0.5.5, bổ sung: `ENQUEUE_HANDSHAKE_TIMEOUT` (#2, #4, #9), `terminal_stale_lock` cleanup (#1, #3), `used_agent_peer_ids` lifecycle `active/released` (#15), bắt buộc `requireActiveProfile` tại mọi callable (`B-08`).
- **B. Firestore Eventarc Triggers (`retry: true` — 2 triggers):** `onVoiceCallOutboxCreated` (`voice_call_outbox/{eventId}`) và `onUserProfileEligibilityChanged` (`users/{uid}`).
- **C. Cloud Tasks Delayed Handlers (`onTaskDispatched`, `invoker: 'private'` — 3 handlers):** `handleDirectRoutingTimeout`, `handleCallExpiryTimeout`, `handleHandshakeTimeout`.
- **D. Scheduled Reconciliation Job (`onSchedule` — 1 job):** `cleanupStaleVoiceCalls` (`every 1 minutes`).
- **E. Internal Core Functions (9 hàm):** `executeReaperPass` (12 nhánh), `processOutboxEvent`, `executeDirectRoutingFallback`, `executeCallExpiryCheck`, `executeHandshakeTimeoutCheck`, `dispatchSingleCallIfQueued`, `dispatchCallsForNewlyAvailableAgent`, `evictIneligibleAgentFromRingingCalls`, `listActiveAvailableStaffUids`.

---

## 5. THUẬT TOÁN CLAIM / LEASE, FENCING & RECLAIM CHO OUTBOX WORKER (`B-02` & `B-07`)

### 5.1. Chuẩn Hóa Claim Lease & Fenced Finalize (`processOutboxEvent`)

```typescript
const OUTBOX_CLAIM_LEASE_MS = 90_000   // > 60s function timeout
const OUTBOX_SOFT_MARGIN_MS = 15_000   // dừng sớm ở 75s trước khi hết claim
const OUTBOX_WORK_PAGE_SIZE = 10       // tối đa 10 call / 1 outbox event
const OUTBOX_MAX_ATTEMPTS = 5
const OUTBOX_TERMINAL_TTL_MS = 7 * 86_400_000

export type ProcessOutboxOutcome =
  | { kind: 'terminal_noop' }
  | { kind: 'completed_or_enqueued' }
  | { kind: 'dead_letter_permanent'; error: string }
  | { kind: 'retryable_claim_held'; claimExpireAtMs: number }
  | { kind: 'retryable_backoff_not_due'; nextAttemptAtMs: number }
  | { kind: 'retryable_transient_failed'; error: string }
  | { kind: 'lost_claim_fenced' }

// === STEP 1 (Tx1: Atomic Claim hoặc Reclaim hết hạn) ===
// READ: outboxSnap = await tx.get(outboxRef)
//   - Nếu !exists hoặc status in ['enqueued','completed','dead_letter'] -> return 'terminal_noop'
//   - Nếu status === 'processing' && claimExpireAt.toMillis() > nowMs -> return 'retryable_claim_held'
//   - Nếu status === 'failed' && nextAttemptAt.toMillis() > nowMs -> return 'retryable_backoff_not_due'
//   - Nếu attemptCount >= maxAttempts (ví dụ reclaim sau lần 5 crash):
//       WRITE: status='dead_letter', processedAt=Timestamp.fromMillis(nowMs),
//              ttlDeleteAt=Timestamp.fromMillis(nowMs + OUTBOX_TERMINAL_TTL_MS),
//              claimToken=null, claimExpireAt=null, lastError='MAX_ATTEMPTS_EXCEEDED_ON_RECLAIM'
//       return 'dead_letter_permanent'
//   - Ngược lại (pending | due failed | expired processing):
//       myClaimToken = crypto.randomUUID()
//       claimExpireAtMs = nowMs + OUTBOX_CLAIM_LEASE_MS
//       WRITE: status='processing', claimToken=myClaimToken, claimedAt=Timestamp.fromMillis(nowMs),
//              claimExpireAt=Timestamp.fromMillis(claimExpireAtMs), attemptCount=attemptCount+1,
//              ttlDeleteAt=null, processedAt=null, updatedAt=FieldValue.serverTimestamp()
//
// === STEP 2 (Side Effect NGOÀI Tx — Bounded Page <= 10 items, softDeadline = claimExpireAtMs - 15s) ===
//   - ENQUEUE_* -> taskQueue(targetQueue).enqueue(payload, { id: deterministicTaskId, scheduleTime, dispatchDeadlineSeconds: 30 })
//       * HTTP 409 err.code === 'functions/task-already-exists' -> THÀNH CÔNG idempotent!
//       * Lỗi schema/invalid-argument -> phân loại PERMANENT
//       * Lỗi mạng / 5xx / 429 / deadline -> phân loại TRANSIENT
//   - DISPATCH_AVAILABLE_AGENT / REMOVE_BUSY_AGENT_FROM_OTHER_CALLS:
//       * Chạy tối đa 10 call/page; trước mỗi call kiểm tra Date.now() < softDeadlineMs (hoặc gọi renewOutboxClaimLease nếu cần).
//       * Trả về { continuation?: NextPageOutboxSpec } thay vì tự tạo outbox ngoài tx!
//
// === STEP 3 (Tx2: Fenced Finalize + Atomic Deterministic Continuation) ===
// READ: freshSnap = await tx.get(outboxRef)
// FENCING GUARD: nếu !freshSnap.exists || fresh.status !== 'processing' || fresh.claimToken !== myClaimToken
//   -> ABORT KHÔNG GHI GÌ CẢ! return 'lost_claim_fenced' (Worker cũ đã mất claim, KHÔNG được finalize hay tạo continuation!)
// WRITE (khi vẫn sở hữu claimToken):
//   - Thành công:
//       status = isEnqueueType ? 'enqueued' : 'completed',
//       processedAt = Timestamp.fromMillis(nowMs),
//       ttlDeleteAt = Timestamp.fromMillis(nowMs + OUTBOX_TERMINAL_TTL_MS),
//       claimToken = null, claimExpireAt = null, lastError = null, updatedAt = serverTimestamp()
//       NẾU có continuation -> tx.set(db.collection('voice_call_outbox').doc(continuation.eventId), {
//         ...continuation, status: 'pending', attemptCount: 0, processedAt: null, ttlDeleteAt: null, ...
//       })
//   - Lỗi Permanent HOẶC attemptCount >= maxAttempts:
//       status = 'dead_letter', processedAt = Timestamp.fromMillis(nowMs),
//       ttlDeleteAt = Timestamp.fromMillis(nowMs + OUTBOX_TERMINAL_TTL_MS),
//       claimToken = null, claimExpireAt = null, lastError = truncate(err, 500)
//   - Lỗi Transient (attemptCount < maxAttempts):
//       status = 'failed', processedAt = null, ttlDeleteAt = null, // TUYỆT ĐỐI KHÔNG GÁN TTL!
//       claimToken = null, claimExpireAt = null, lastError = truncate(err, 500),
//       nextAttemptAt = Timestamp.fromMillis(nowMs + min(30_000, (2 ** attemptCount) * 1000) + jitter(0..500))
```

### 5.2. Quy Tắc ACK vs THROW Của Eventarc Trigger (`onVoiceCallOutboxCreated`, `retry: true`)

| Kết quả từ `processOutboxEvent` / Tình huống Eventarc | Hành động của Trigger | Lý do bảo đảm không mất sự kiện & không lặp vô hạn |
| :--- | :--- | :--- |
| `terminal_noop` / `completed_or_enqueued` / `lost_claim_fenced` *(nếu doc đã terminal)* | **ACK** *(return resolved)* | Idempotent với duplicate delivery từ Eventarc hoặc Inline Fast-Path đã làm xong. |
| `dead_letter_permanent` hoặc tuổi event `> 23 giờ` | Ghi `logger.error` + **ACK** | Chặn bão retry 24h với lỗi permanent; cảnh báo observability. |
| `retryable_transient_failed` hoặc exception bất ngờ trước claim/finalize | Ghi `logger.warn` + **THROW** | Eventarc Gen 2 tự retry với exponential backoff (~10s → ~600s). |
| `retryable_claim_held` (`status=='processing'` còn hạn) hoặc `retryable_backoff_not_due` | **THROW** `RetryableClaimInProgressError` | **CẤM ACK khi chưa có bảo đảm tiếp tục!** Nếu Worker A hoàn tất sau 200ms, lần redelivery sau sẽ ACK ngay trong 1 lần đọc; nếu Worker A crash, lần redelivery sau vượt `claimExpireAt` sẽ tự reclaim. |

---

## 6. TRANSACTION READ/WRITE ORDERING CHI TIẾT (ALL READS BEFORE WRITES)

### 6.1. Chuẩn Hóa 4 Chế Độ Lazy Cleanup Trong `requestCustomerVoiceCall` & `initiateAgentVoiceCall` (`B-06`)

```typescript
// Trong READ PHASE (sau khi đọc primary, lockSnap, oldCallSnap, oldRoutingSnap, oldHandshakeSnap):
type LazyCleanupMode = 'none' | 'terminal_stale_lock' | 'expired_waiting' | 'orphan_missing_call'

let cleanupMode: LazyCleanupMode = 'none'
if (oldCallId) {
  if (oldCallSnap?.exists) {
    const oldCall = oldCallSnap.data() as VoiceCallRecord
    const isTerminal = TERMINAL_STATUSES.includes(oldCall.status)
    const isExpiredWaiting =
      (oldCall.status === 'requested' || oldCall.status === 'ringing') &&
      oldCall.expireAt.toMillis() <= nowMs
    if (!isTerminal && !isExpiredWaiting) {
      throw new HttpsError('failed-precondition', 'ACTIVE_CALL_EXISTS') // hoặc CUSTOMER_ALREADY_IN_CALL / AGENT_ALREADY_IN_ANOTHER_CALL
    }
    cleanupMode = isTerminal ? 'terminal_stale_lock' : 'expired_waiting'
  } else {
    cleanupMode = 'orphan_missing_call'
  }
}

// Khi cleanupMode !== 'none' (GỒM CẢ 'terminal_stale_lock'!):
//   1. Lấy counterpart UID từ đủ 3 nguồn:
//      - oldRoutingSnap?.data()?.callHandlerUid (và oldCallSnap?.data()?.customerUid)
//      - customerLockSnap?.data()?.activeCounterpartAgentUid / agentStatusSnap?.data()?.currentCounterpartCustomerUid
//      - extractUidFromHandshake(oldHandshakeSnap?.data())
//      - Fallback query trong tx (single-field index): agent_call_status.where('currentCallId','==',oldCallId).limit(1)
//        hoặc customer_call_status.where('activeCallId','==',oldCallId).limit(1)
//   2. Đọc counterpartLockSnap ngay trong READ PHASE (TRƯỚC MỌI LỆNH GHI!).
//
// Trong WRITE PHASE:
//   - 'expired_waiting': đóng đồng bộ oldCall + oldRouting (missed/expired), scrub 12 trường oldHandshake (+24h), mở lock đối tác NẾU === oldCallId.
//   - 'orphan_missing_call': đóng oldRouting (orphan_call_doc_missing), scrub 12 trường oldHandshake (+24h), mở lock đối tác NẾU === oldCallId.
//   - 'terminal_stale_lock': KHÔNG sửa oldCall (đã terminal); đồng bộ đóng oldRouting nếu chưa 'closed';
//       revoke & scrub 12 trường oldHandshake nếu chưa revoke hoặc còn trường nhạy cảm;
//       mở lock đối tác CHỈ KHI counterpart.currentCallId === oldCallId (hoặc activeCallId === oldCallId)!
```

### 6.2. `acceptCustomerVoiceCall` & `retryVoiceCallHandshake` (Ghi `ENQUEUE_HANDSHAKE_TIMEOUT` Cùng Tx)
- **`acceptCustomerVoiceCall`:** `requireActiveProfile` (kiểm Auth live `B-08`) → `READ PHASE`: `callRef`, `routingRef`, `handshakeRef`, `agentStatusRef`, `agentUserRef`, `customerLockRef`, `ticketRef`/`convRef` → `WRITE PHASE`: đồng bộ `calls` & `call_routing` (`accepted`, `callHandlerUid`), cập nhật 2 lock kèm counterpart pointers, ghi `call_handshakes/current` (`attemptId` #1, `attemptExpireAt = +20s`, `handshakeWindowExpireAt = +35s`, `ttlDeleteAt = null`), auto-assign Ticket/Conv mở & `assignedAgentId == null` (cập nhật `lastMessageAt`/`updatedAt`), deterministic audit (`voice_call_assign_${callId}`, `privileged_pickup_${callId}`), **và ghi 2 Outbox events cùng tx:** **`ENQUEUE_HANDSHAKE_TIMEOUT`** (`handshake_timeout_${callId}_${attemptId1}`, `deliverAfterAt = attemptExpireAt`, `ttlDeleteAt = null`) + **`REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`** (`agent_busy`).
- **`retryVoiceCallHandshake`:** `requireActiveProfile` (`B-08`) → `READ PHASE`: `callRef`, `routingRef`, `handshakeRef`, `agentStatusRef`, `customerLockRef` → `WRITE PHASE`: nếu `attemptNumber < 2 && now < handshakeWindowExpireAt`: sinh `attemptId2`, reset `callerAuthorized`/`calleeAuthorized`, đồng bộ `calls` & `call_routing` → `accepted`, **ghi Outbox mới `ENQUEUE_HANDSHAKE_TIMEOUT`** (`handshake_timeout_${callId}_${attemptId2}`, `deliverAfterAt = min(now + 20s, handshakeWindowExpireAt)`, `ttlDeleteAt = null`). Nếu hết lượt → đồng bộ `failed`, scrub handshake, giải phóng có điều kiện 2 lock (+ `DISPATCH_AVAILABLE_AGENT` nếu Agent vẫn bật trực).

### 6.3. `executeHandshakeTimeoutCheck(db, callId, expectedAttemptId, nowMs)` (`B-01`)
- **`READ PHASE`:** `tx.get(callRef)`, `tx.get(routingRef)`, `tx.get(handshakeRef)`; từ đó lấy `oldAgentUid = routing.callHandlerUid`, `oldCustomerUid = call.customerUid`; đọc `oldAgentStatusRef` và `oldCustomerLockRef` (trước mọi write!).
- **Guards:** `call.status in ['accepted','connecting']`, `hs.isRevoked === false`, `expectedAttemptId === null || hs.currentAttemptId === expectedAttemptId`, và `hs.attemptExpireAt <= nowMs || hs.handshakeWindowExpireAt <= nowMs || call.handshakeExpireAt <= nowMs`. Vi phạm bất kỳ guard nào → **NO-OP** (`mutated: false`).
- **`WRITE PHASE`:** Đồng bộ `calls` & `call_routing` → `failed` (`endReason: 'connection_timeout'`, `durationSeconds: 0`, `routingStatus: 'closed'`, `eligibleAgentUids: []`), scrub 12 trường `call_handshakes/current` (`isRevoked: true`, `ttlDeleteAt: +24h`), giải phóng có điều kiện `customer_call_status` (`=== callId`) và `agent_call_status` (`=== callId`, nếu `isAcceptingCalls && leaseExpireAt > nowMs` thì tăng `availabilityEpoch` + ghi Outbox `DISPATCH_AVAILABLE_AGENT`).

---

## 7. REAPER 12-BRANCH REGISTRY & PROJECTION INVARIANTS

### 7.1. Projection Invariants (Không Thay Đổi Quy Tắc Cốt Lõi, Bổ Sung Writers Mới)
- Giữ nguyên **Ma trận bất biến Canonical (`calls.status`) ↔ Projection (`call_routing.callStatus`, `routingStatus`, `routingState`, `callHandlerUid`, `eligibleAgentUids`, timestamps)** từ Stage 0.5.5 Mục 7.1.
- Bổ sung vào **Exhaustive Writer Registry** (bắt buộc gọi `buildSynchronizedCallAndRoutingUpdate`):
  - Cloud Tasks Handler #3: **`handleHandshakeTimeout`** (qua `executeHandshakeTimeoutCheck`);
  - Outbox Eviction Consumer: **`evictIneligibleAgentFromRingingCalls`** (khi `remaining.length === 0`);
  - Reaper Branches mới: **Branch 11** (ringing eligibility reconciliation) & **Branch 12a/12b** (proactive orphan/terminal lock reconciliation).

### 7.2. Reaper 12 Nhánh Tuần Tự (`executeReaperPass(db, nowMs?)`)

Tất cả 12 nhánh dùng phân trang `BATCH_SIZE = 50` + `startAfter`, `ALL READS BEFORE WRITES`, giải phóng lock có điều kiện (`=== callId`), đếm riêng `skippedNoOp`, và `catch (err)` ghi `logger.error('voice_call_reaper_doc_failed', { branch, docId, error })`:

| Branch | Query mục tiêu (Index) | Hành động Transaction & Bộ đếm Summary |
| :---: | :--- | :--- |
| **Branch 1** | `call_routing`: `routingStatus=='queued' && expireAt > now` *(Index #4)* | Short-circuit nếu 0 Staff hợp lệ; kiểm 6 điều kiện + loại `rejectedByAgentUids`; nếu `nextEligible.length === 0` giữ nguyên `requested`/`queued` (`skippedNoOp++`); nếu `> 0` đẩy đồng bộ `ringing`/`broadcast` → `queuedDispatched` |
| **Branch 2** | `call_routing`: `routingStatus=='ringing' && routingState=='direct' && routingExpireAt <= now` *(Index #3)* | Fallback 15s dự phòng: gọi `executeDirectRoutingFallback` → `fallbackBroadcasted` / `fallbackRequeued` |
| **Branch 3a** | `calls`: `status in ['requested','ringing'] && expireAt <= now` *(Index #7)* | Fallback 45s dự phòng: gọi `executeCallExpiryCheck` → `expiredOrMissed` |
| **Branch 3b** | `call_routing`: `routingStatus in ['queued','ringing'] && expireAt <= now` *(Index #4)* | Dọn orphan `call_routing` có `!callSnap.exists`: đóng routing, scrub handshake, mở 2 lock có điều kiện → `orphanRoutingsClosed` |
| **Branch 4** | `calls`: `status in ['accepted','connecting'] && handshakeExpireAt <= now` *(Index #8)* | Fallback dự phòng cho `handleHandshakeTimeout`: gọi `executeHandshakeTimeoutCheck(db, callId, null, nowMs)` → `handshakeTimedOut` |
| **Branch 5** | `calls`: `status=='connected' && customerLastHeartbeatAt <= now - 60s` *(Index #9)* | Customer mất mạng > 60s: đồng bộ `ended` (`network_interrupted`), scrub, mở 2 lock, audit nguyên tử Ticket & Conversation (`lastMessageAt`, `updatedAt`) → `connectedCustomerStaleEnded` |
| **Branch 6** | `calls`: `status=='connected' && agentLastHeartbeatAt <= now - 60s` *(Index #10)* | Agent mất mạng > 60s: tương tự Branch 5 → `connectedAgentStaleEnded` |
| **Branch 7** | `calls`: `status=='connected' && maxDurationAt <= now` *(Index #11)* | Trần 2 giờ (`anchorEnd = maxDurationAt`, clamp `<= 7200s`): đồng bộ `ended`, scrub, mở 2 lock, audit nguyên tử → `connectedMaxDurationEnded` |
| **Branch 8** | `agent_call_status`: `currentCallId==null && leaseExpireAt <= now` *(Index #13)* | Xóa stale lease (`activeSessionId/activePeerId/leaseExpireAt = null`), **cập nhật `used_agent_peer_ids/{oldPeerId}` sang `status='released', ttlDeleteAt=+7d` (`B-09`)**, **VÀ ghi Outbox `REMOVE_BUSY_AGENT_FROM_OTHER_CALLS` (`lease_expired`, `B-04`)** cùng tx → `staleLeasesCleared` |
| **Branch 9** | **9a:** `collectionGroup('call_handshakes')`: `isRevoked==true && ttlDeleteAt<=now` *(Index #14)*; **9b:** `used_customer_peer_ids`: `ttlDeleteAt<=now` *(single-field)*; **9c:** `used_agent_peer_ids`: **`status=='released' && ttlDeleteAt<=now`** *(Index #19 — `B-09`)* | Xóa vật lý `tx.delete(doc.ref)` (không bao giờ chạm `used_agent_peer_ids` đang `'active'`) → `handshakesDeleted`, `peerIdReceiptsDeleted` |
| **Branch 10** | **10a:** `voice_call_outbox`: `status in ['pending','failed'] && nextAttemptAt<=now` *(Index #15)*; **10b:** `status=='processing' && claimExpireAt<=now` *(Index #16)*; **10c:** **`status in ['enqueued','completed','dead_letter'] && ttlDeleteAt<=now`** *(Index #17 — `B-03`)* | **10a/10b:** gọi `processOutboxEvent(db, doc.id)` → `outboxRetried`, `outboxReclaimed`; **10c:** chỉ xóa terminal docs có `ttlDeleteAt != null && <= now` (tuyệt đối không xóa `pending`/`failed`) → `outboxDeleted` |
| **Branch 11** *(Mới — `B-04`)* | `call_routing`: `routingStatus=='ringing' && expireAt > now` *(Tái sử dụng Index #4)* | Đối soát định kỳ 6 điều kiện cho các UID trong `eligibleAgentUids`; loại mọi UID đã disable/demote/hết lease/bận; nếu rỗng → fallback hoặc đồng bộ về `requested`/`queued` → `ineligibleAgentsEvicted` |
| **Branch 12** *(Mới — `B-05`)* | **12a:** `agent_call_status`: `currentCallId != null` *(single-field)*; **12b:** `customer_call_status`: `activeCallId != null` *(single-field)* | Chủ động phát hiện lock trỏ tới `calls/{id}` **không tồn tại** (kể cả khi `call_routing` cũng mất!) hoặc **đã terminal**: đóng orphan routing, scrub handshake, mở có điều kiện cả 2 lock (`=== oldCallId`) không cần chờ request mới → `orphanLocksRecovered` |

---

## 8. FIRESTORE RULES, INDEX MANIFEST (14 CŨ + 19 MỚI = 33), IAM & EMULATOR STRATEGY

### 8.1. Firestore Security Rules
- Giữ nguyên trọn vẹn đặc tả Rules tại `NEXUSCRM_AI_PEERJS_STAGE_0_5_5.md` Mục 8.1 (`calls` theo `customerUid && customerId` 0 Staff UID; `call_routing` theo `callHandlerUid` và `eligibleAgentUids`; `call_handshakes`, `voice_call_outbox`, `voice_call_audit_logs`, `used_customer_peer_ids`, `used_agent_peer_ids` đều **`allow read, write: if false`**). Không phát sinh collection mới.

### 8.2. Index Manifest Cuối Cùng (14 Cũ Giữ Nguyên + 19 Mới = 33 Composite Indexes)
- **Giữ nguyên 100% 14 index cũ** trong `firestore.indexes.json` (`conversations` 4, `messages` 1, `tickets` 9).
- **Giữ nguyên 18 index mới `#1` → `#18`** từ Stage 0.5.5 Mục 8.2 (lưu ý: Index #4 được tái sử dụng cho cả Reaper Branch 1, Branch 3b và Branch 11; Branch 12a/12b dùng single-field automatic index).
- **Bổ sung đúng 1 Composite Index mới (`#19`, cho `B-09`):**

| # | Collection / Group | Scope | Fields | Query Chính Xác Sử Dụng |
| :---: | :--- | :--- | :--- | :--- |
| **19** | **`used_agent_peer_ids`** | `COLLECTION` | `status (ASC)`, `ttlDeleteAt (ASC)` | Reaper Branch 9c (`B-09`): `where('status','==','released').where('ttlDeleteAt','<=',now).orderBy('ttlDeleteAt','asc')` — đảm bảo receipt `'active'` không bao giờ bị xóa khi session còn mở. |

### 8.3. IAM Checklist & Chiến Lược Emulator (Cập Nhật Stage 0.5.6)
- **Cập nhật IAM Production (bổ sung cho `B-01` và `B-04`):**
  1. **Enqueuer SA:** `roles/cloudtasks.enqueuer` trên đủ **3 queues** (`handleDirectRoutingTimeout`, `handleCallExpiryTimeout`, **`handleHandshakeTimeout`**) + `roles/iam.serviceAccountUser` trên Task OIDC SA + `roles/datastore.user`.
  2. **Task OIDC SA:** `roles/run.invoker` + `roles/cloudfunctions.invoker` trên đủ **3 Cloud Run services** (`handleDirectRoutingTimeout`, `handleCallExpiryTimeout`, **`handleHandshakeTimeout`**); tất cả đặt **`invoker: 'private'`**.
  3. **Eventarc / Firestore Triggers SA:** `roles/eventarc.eventReceiver` + `roles/run.invoker` (và Eventarc P4SA có quyền `roles/iam.serviceAccountUser` trên SA của trigger theo `options.d.ts` L195) cho đủ **2 triggers (`retry: true`)**: `onVoiceCallOutboxCreated` và **`onUserProfileEligibilityChanged`**.
  4. **Cloud Tasks Service Agent & Cloud Scheduler Service Agent:** `roles/cloudtasks.serviceAgent`, `roles/cloudscheduler.serviceAgent`, `roles/run.invoker` trên `cleanupStaleVoiceCalls`.
- **Chiến lược Emulator 2 tầng (Trung Thực):**
  - **Tầng 1 (Core Deterministic Tests — Firestore/Auth Emulator):** Gọi trực tiếp `executeDirectRoutingFallback`, `executeCallExpiryCheck`, `executeHandshakeTimeoutCheck`, `processOutboxEvent`, `evictIneligibleAgentFromRingingCalls`, `executeReaperPass` (12 nhánh) với clock giả lập để kiểm chứng chính xác mọi mốc thời gian, claim lease timeout, orphan lock recovery và terminal stale lock.
  - **Tầng 2 (Cloud Tasks Emulator Integration — `--only auth,firestore,functions,tasks`, port `9499`):** Xác minh đường enqueue thực tới cả 3 `onTaskDispatched` handlers (`handleDirectRoutingTimeout`, `handleCallExpiryTimeout`, `handleHandshakeTimeout`), xác minh HTTP 409 `functions/task-already-exists`, và xác minh no-op khi Tasks Emulator bắn sớm trước hạn. Ghi rõ: Emulator không mô phỏng trung thực delay `scheduleTime`, Eventarc Gen 2 24h retry backoff hay IAM Production.
  - **Firestore TTL (Trung Thực):** Khẳng định nhất quán theo tài liệu chính thức Google Cloud: TTL xóa bất đồng bộ, best-effort, thường trong vòng 24 giờ sau mốc `ttlDeleteAt` (chỉ áp dụng khi `ttlDeleteAt` là `Timestamp` khác `null`); cấu hình trên 6 collection/group ở Production (`calls`, `call_routing`, `call_handshakes`, `used_customer_peer_ids`, `used_agent_peer_ids`, `voice_call_outbox`).

---

## 9. TEST MATRIX ĐẦY ĐỦ (86 DISCRETE TEST CASES / 74 NHÓM `TC-01` → `TC-74`)

*(Phân tầng: **U** Unit, **R** Rules Emulator, **E** Firestore/Functions/Auth Emulator, **ET** Cloud Tasks Emulator `--only tasks`, **B** Browser/Hook, **W** Live WebRTC 2 trình duyệt, **P** Production/GCP Console)*

### 9.1. 11 Test Cases Mới Của Stage 0.5.6 (`TC-64` → `TC-74`)

| Mã TC | Tên kịch bản (`B-01`–`B-09`) | Tầng | Kịch bản kiểm thử & Khẳng định (Assertions) |
| :---: | :--- | :---: | :--- |
| **`TC-64`** | **Handshake timeout Task attempt #1 (`B-01`)** | E/ET | `acceptCustomerVoiceCall` (và `acceptIncomingAgentVoiceCall`) ghi `ENQUEUE_HANDSHAKE_TIMEOUT` cùng tx với Task ID theo `callId + attemptId_1`. Khi `handleHandshakeTimeout` (`executeHandshakeTimeoutCheck`) chạy ở `t >= attemptExpireAt` (+20s): đồng bộ `calls` & `call_routing` → `failed` (`connection_timeout`, `duration=0`), scrub 12 trường handshake (`+24h`), giải phóng có điều kiện cả 2 lock (+ phát `DISPATCH_AVAILABLE_AGENT` nếu Agent còn bật trực). |
| **`TC-65`** | **Retry attempt #2 task mới & attempt #1 no-op (`B-01`)** | E/ET | `retryVoiceCallHandshake` cấp `attemptId_2` và ghi Outbox `ENQUEUE_HANDSHAKE_TIMEOUT` mới (`callId + attemptId_2`). Cho task cũ của `attemptId_1` chạy sau khi `attemptId_2` đã được cấp → trả **no-op (`attempt_superseded`)**, không fail cuộc gọi; chỉ task `attemptId_2` (khi hết hạn thực sự) mới đóng cuộc gọi. |
| **`TC-66`** | **Outbox trigger retry policy & active-claim handling (`B-02`)** | E | (a) Lỗi transient trước claim hoặc trước finalize → `onVoiceCallOutboxCreated` ném lỗi để Eventarc retry (không mất sự kiện); (b) Event thấy `status=='processing'` còn hạn → **KHÔNG ACK** (ném `RetryableClaimInProgressError`); (c) Lỗi permanent (payload hỏng) → chuyển `dead_letter` + `ttlDeleteAt=+7d` + `logger.error` rồi **ACK** (không lặp vô hạn); (d) Duplicate delivery sau khi đã `enqueued`/`completed` → idempotent ACK. |
| **`TC-67`** | **Outbox `pending`/`failed` > 7 ngày không bị TTL xóa (`B-03`)** | E | Tạo outbox `pending` và `failed` có `createdAt = now - 8 days`. Xác nhận `ttlDeleteAt === null` & `processedAt === null` (không đủ điều kiện Firestore TTL); chạy Reaper Branch 10c xác nhận **KHÔNG bị xóa** (ngược lại, record terminal `enqueued`/`completed`/`dead_letter` có `processedAt = now - 8 days` thì có `ttlDeleteAt <= now` và bị Branch 10c xóa sạch). |
| **`TC-68`** | **Agent lease expiry eviction (`B-04`)** | E | Agent A có mặt trong `eligibleAgentUids` của Call #1 (`direct`) và Call #2 (`broadcast`). Lease của A hết hạn → Reaper Branch 8 xóa lease + ghi Outbox `REMOVE_BUSY_AGENT_FROM_OTHER_CALLS` (`lease_expired`) → A bị loại khỏi cả Call #1 và Call #2; nếu A là ứng viên duy nhất, Call chuyển đồng bộ về `requested`/`queued` với `eligibleAgentUids=[]` (không bao giờ để `ringing` rỗng). |
| **`TC-69`** | **User profile disabled / role changed reconciliation (`B-04`)** | E | (a) Đổi `users/{A}.isActive = false` và (b) đổi `users/{B}.role = 'customer'` trong khi A, B đang ở `eligibleAgentUids` của các call `ringing` → `onUserProfileEligibilityChanged` (`retry: true`) xóa lease, đặt `isAcceptingCalls=false`, ghi Outbox eviction và loại A, B khỏi mọi call ringing; (c) Giả lập trigger bỏ sót → Reaper Branch 11 phát hiện và loại A, B, giữ bất biến không có `ringing` rỗng. |
| **`TC-70`** | **Proactive Reaper orphan lock recovery khi mất cả `calls` & `call_routing` (`B-05`)** | E | Xóa hoàn toàn **CẢ `calls/{old}` LẪN `call_routing/{old}`**, giữ lại `agent_call_status/A.currentCallId = old`, `customer_call_status/C.activeCallId = old`, và `call_handshakes/current`. **KHÔNG gửi thêm request mới từ Customer/Agent** — chạy trực tiếp `executeReaperPass(db)` (Branch 12a/12b) → xác nhận cả 2 lock được giải phóng sạch, handshake bị revoke/scrub; lặp lại kịch bản khi Agent A đã chuyển sang `'call-NEW'` → xác nhận `'call-NEW'` hoàn toàn nguyên vẹn. |
| **`TC-71`** | **Terminal stale lock lazy cleanup (`B-06`)** | E | Tạo `calls/{old}` đã `status='ended'` nhưng vẫn còn tồn dư `agent_call_status/A.currentCallId = old`, `customer_call_status/C.activeCallId = old`, và `call_handshakes/current` chưa scrub. Customer C gọi `requestCustomerVoiceCall` (và kịch bản đối xứng với `initiateAgentVoiceCall`) → vào `terminal_stale_lock`, đọc lock đối tác trong `READ PHASE`, giải phóng có điều kiện `agent_call_status/A` (`=== old`), scrub handshake, cấp `'call-NEW'`, và không chạm nếu A đang giữ `'call-A2'`. |
| **`TC-72`** | **Outbox claim lease expiration & worker reclaim fencing (`B-07`)** | E | Worker 1 claim Outbox với `claimToken_1` nhưng vượt `claimExpireAt` (+90s). Worker 2 reclaim thành công với `claimToken_2`, hoàn tất page và tạo continuation `p1`. Worker 1 tỉnh lại thử chạy Tx2 Finalize (và thử tạo continuation) → **bị fence out bởi `claimToken !== claimToken_1`** (`lost_claim_fenced`), 0 ghi đè, 0 duplicate continuation, 0 duplicate mutation. |
| **`TC-73`** | **Firebase Auth disabled sau pre-check nhưng trước accept/handshake (`B-08`)** | E | `initiateAgentVoiceCall` (hoặc `requestCustomerVoiceCall`) tạo call thành công. Ngay sau đó disable tài khoản đích trên Firebase Auth (`getAuth().updateUser(uid, { disabled: true })`) trong khi `users/{uid}.isActive` vẫn tạm là `true` → gọi `acceptIncomingAgentVoiceCall`, `acceptCustomerVoiceCall`, `authorizeOutgoingPeerCall`, `authorizeIncomingPeerConnection` đều bị `requireActiveProfile` chặn 100% với **`permission-denied: ACCOUNT_DISABLED`**. |
| **`TC-74`** | **Agent Peer ID receipt retention khi session còn active (`B-09`)** | E | Agent A mở session liên tục 10 ngày (gia hạn heartbeat đều đặn). Xác nhận `used_agent_peer_ids/{activePeerId}` có `status='active'`, `ttlDeleteAt=null` và **KHÔNG bị Reaper Branch 9c xóa** ở ngày thứ 10. Sau khi session kết thúc (takeover / Reaper Branch 8 / disable), xác nhận `status='released'`, `ttlDeleteAt = releasedAt + 7d`; ở ngày thứ 16 vẫn còn (chống reuse), ở ngày thứ 18 bị Reaper Branch 9c xóa sạch. |

### 9.2. Bảng Tổng Hợp Chính Xác Toàn Bộ Test Matrix (86 Discrete Test Cases / 74 Nhóm)

- **`TC-52` (cập nhật Stage 0.5.6):** Chạy thực tế trên Firestore Emulator đủ **19/19 query ứng với 19 Composite Index mới (`#1` → `#19`, bao gồm Index #19 `used_agent_peer_ids: status + ttlDeleteAt`)** + xác nhận 14 index cũ giữ nguyên.

| Nhóm nguồn | Mã TC bao gồm | Số nhóm | Số Discrete TC |
| :--- | :--- | :---: | :---: |
| **Stage 0.5.1–0.5.3 (`TC-01`–`TC-45`)** | `TC-01`, `TC-01b`, `TC-01c`, `TC-02`, `TC-03a`, `TC-03b`, `TC-04`..`TC-07` (4), `TC-08`, `TC-08b`, `TC-08c`, `TC-09`..`TC-39` (31), `TC-40`, `TC-40b`, `TC-41a`, `TC-41b`, `TC-42a`, `TC-42b`, **`TC-42c`** *(P — GCP TTL)*, `TC-43a`, `TC-43b`, `TC-43c`, `TC-43d`, `TC-44`, `TC-45` | 45 | **57** |
| **Stage 0.5.4 (`TC-46`–`TC-53`)** | `TC-46`, `TC-47`, `TC-48`, `TC-49`, `TC-50`, `TC-51`, `TC-52` *(19/19 index mới)*, `TC-53` | 8 | **8** |
| **Stage 0.5.5 (`TC-54`–`TC-63`)** | `TC-54`, `TC-55`, `TC-56`, `TC-57`, `TC-58`, `TC-59`, `TC-60`, `TC-61`, `TC-62`, `TC-63` | 10 | **10** |
| **Stage 0.5.6 (`TC-64`–`TC-74`)** | `TC-64`, `TC-65`, `TC-66`, `TC-67`, `TC-68`, `TC-69`, `TC-70`, `TC-71`, `TC-72`, `TC-73`, `TC-74` | 11 | **11** |
| **TỔNG CỘNG** | **`TC-01` → `TC-74` (đã xác minh số học từng nhánh phụ)** | **74** | **86** |

---

## 10. BẢNG EVIDENCE TRUNG THỰC, BLOCKER CÒN LẠI & PHẠM VI STAGE 1

### 10.1. Bảng Evidence (`PASS – VERIFIED` | `DESIGN SPECIFIED` | `NOT VERIFIED` | `BLOCKED`)

| # | Hạng mục | Trạng thái | Bằng chứng / Căn cứ |
| :---: | :--- | :---: | :--- |
| 1 | Kiểm tra trực tiếp mã nguồn & SDK (`functions/src/shared/auth.ts`, `functions/src/users/*`, `firebase-functions@7.4.0` `options.d.ts` & `firestore.d.ts`, `firebase-admin@13.10.0` `validator.js` & `functions-api.d.ts`, `firebase-tools@15.33.0`, tài liệu chính thức Eventarc Gen 2 `retry: true` 24h & Firestore TTL 24h, và `git diff` 0 thay đổi code/rules/indexes/firebase.json) | **PASS – VERIFIED** | Đọc và chạy kiểm tra trực tiếp trên `d:\testcrm` và tra cứu tài liệu chính thức Google Cloud. |
| 2 | `B-01`: Handshake Timeout Task (`ENQUEUE_HANDSHAKE_TIMEOUT`, `handleHandshakeTimeout`, Task ID `callId + attemptId`, stale-attempt no-op, đồng bộ `calls`+`call_routing`+dual-lock) | **DESIGN SPECIFIED** | Mục 2 (`B-01`), 4.1, 4.2, 6.2, 6.3; chờ chạy `TC-64`, `TC-65` (`NOT VERIFIED`). |
| 3 | `B-02` & `B-07`: Eventarc Trigger Retry Policy (`retry: true`, ACK vs THROW, active-claim handling) & Outbox Claim Lease (90s, 10-call page unit, stable `claimToken`, fenced finalize & atomic continuation) | **DESIGN SPECIFIED** | Mục 2 (`B-02`, `B-07`), 5.1, 5.2; chờ chạy `TC-66`, `TC-72` (`NOT VERIFIED`). |
| 4 | `B-03`: Outbox TTL Safety (`ttlDeleteAt: null` cho `pending`/`processing`/`failed`; chỉ set `processedAt + 7d` ở terminal; Reaper 10c chỉ xóa terminal) | **DESIGN SPECIFIED** | Mục 2 (`B-03`), 3, 7.2; chờ chạy `TC-67` (`NOT VERIFIED`). |
| 5 | `B-04`: Agent Eligibility Reconciliation đủ 5 nguồn (bận, tắt trực, hết lease qua Branch 8, profile disable/role demote qua `onUserProfileEligibilityChanged` `retry: true` + Reaper Branch 11; cấm `ringing` rỗng) | **DESIGN SPECIFIED** | Mục 2 (`B-04`), 4.1, 7.2; chờ chạy `TC-68`, `TC-69` (`NOT VERIFIED`). |
| 6 | `B-05` & `B-06`: Proactive Orphan Lock Reconciliation (Reaper Branch 12a/12b khi mất cả `calls`+`call_routing`) & Terminal Lazy Cleanup (`terminal_stale_lock` trong `request`/`initiate`) | **DESIGN SPECIFIED** | Mục 2 (`B-05`, `B-06`), 6.1, 7.2; chờ chạy `TC-70`, `TC-71` (`NOT VERIFIED`). |
| 7 | `B-08`: Ranh giới Firebase Auth / Cloud Firestore (không có cross-service transaction; `requireActiveProfile` bắt buộc tại mọi bước accept/handshake/heartbeat) | **DESIGN SPECIFIED** | Mục 2 (`B-08`), 6.2; chờ chạy `TC-73` (`NOT VERIFIED`). |
| 8 | `B-09`: Retention `used_customer_peer_ids` (+7d) & `used_agent_peer_ids` (`active` → `ttlDeleteAt=null`, `released` → `+7d`, Index #19) + Task ID 24-hex SHA-256 <= 96 chars + post-1h idempotency | **DESIGN SPECIFIED** | Mục 2 (`B-09`), 3, 4.1, 8.2; chờ chạy `TC-74`, `TC-52` (`NOT VERIFIED`). |
| 9 | Thực thi toàn bộ 86 Discrete Test Cases (`TC-01` → `TC-74`: Unit, Rules, Firestore/Auth/Functions/Tasks Emulators, Browser `getStats()`, Live WebRTC) | **NOT VERIFIED** | Chưa triển khai source code Stage 1–4. |
| 10 | Triển khai & Kiểm chứng Production (GCP Blaze Plan, Cloud Tasks 3 queues + IAM checklist, 2 Eventarc triggers, Cloud Scheduler, 6 Firestore TTL Policies & TURN over TLS 443 cho 4G Symmetric NAT) | **BLOCKED** | Bị chặn cho **Production Go-Live** do hạ tầng GCP/TURN chưa cấp phát. **KHÔNG chặn triển khai & kiểm thử Stage 1 trên Emulator.** |

### 10.2. Đánh Giá Blocker Còn Lại
- **Blocker thiết kế / nhất quán chặn Stage 1 (Emulator + Backend + Rules + Indexes):** **0 BLOCKER.** Toàn bộ `B-01` → `B-10` đã được đóng triệt để, không còn khoảng trống định thời handshake, mất event khi crash/processing, TTL xóa nhầm outbox sống hay Agent Peer ID đang active, rò rỉ Agent mất điều kiện, lock mồ côi vĩnh viễn hay tuyên bố quá phạm vi về Auth/Firestore transaction.
- **Blocker hạ tầng chặn Production Go-Live (không chặn Stage 1–4):** GCP Blaze Plan + IAM Checklist Mục 8.3 + xác minh Cloud Tasks/Eventarc/TTL trên staging + TURN over TLS 443 + đánh giá Self-hosted PeerServer (D4).

### 10.3. Phạm Vi Triển Khai Stage 1 (Chỉ Bắt Đầu Khi Được Phê Duyệt Chính Thức)
1. **Domain & Shared Helpers:** Tạo `functions/src/shared/voiceCallDomain.ts` (Zod `.strict()`, `staffContext`/`customerContext` allowlist, `isEligibleStaffAgent`, `buildSynchronizedCallAndRoutingUpdate`, `buildDeterministicTaskId` 24-hex <= 96 chars, `calculateCallDurationSeconds` clamp `<= 7200s`, deterministic transactional Ticket/Conversation audit writers có cập nhật `lastMessageAt`/`updatedAt`); bổ sung `'voice_call_completed'` vào `TicketEventRecord['type']` trong `functions/src/shared/ticketDomain.ts`.
2. **Backend Calls Module (`functions/src/calls/`):** Triển khai đủ **17 `onCall`**, **2 Eventarc triggers (`retry: true`: `onVoiceCallOutboxCreated`, `onUserProfileEligibilityChanged`)**, **3 `onTaskDispatched` (`invoker: 'private'`: `handleDirectRoutingTimeout`, `handleCallExpiryTimeout`, `handleHandshakeTimeout`)**, **1 `onSchedule` (`cleanupStaleVoiceCalls`)**, và **9 hàm lõi nội bộ** (gồm `processOutboxEvent` 90s lease + fencing, `executeHandshakeTimeoutCheck`, `evictIneligibleAgentFromRingingCalls` 10/page, `executeReaperPass` 12 nhánh); export trong `functions/src/index.ts`.
3. **Config, Rules & Indexes:** Thêm `"tasks": { "port": 9499 }` vào `firebase.json`, cập nhật `firestore.rules` (Mục 8.1), nối thêm **19 composite indexes mới** vào `firestore.indexes.json` (giữ nguyên 14 index cũ, tổng 33).
4. **Kiểm Thử Xác Minh Stage 1:** Unit (`functions/test/voiceCallDomain.test.ts`), Rules (`tests/voiceCall.rules.test.mjs`), Emulator + Tasks Emulator Integration (`tests/voiceCall.emulator.test.mjs`, bao gồm `TC-46` → `TC-74`, đặc biệt `TC-52` đủ 19/19 index mới), cùng hồi quy toàn bộ `npm run build:functions`, `npm --prefix functions test`, `npm run test:rules`, `npm run test:e2e`.

---

> [!IMPORTANT]
> **DỪNG TẠI STAGE 0.5.6 VÀ CHỜ PHÊ DUYỆT CHÍNH THỨC CHO STAGE 1:**  
> Tài liệu `NEXUSCRM_AI_PEERJS_STAGE_0_5_6.md` đã đóng đủ toàn bộ `B-01` → `B-10`. Không có bất kỳ thay đổi nào trên source code (`src/`, `functions/src/`), `package.json`, `functions/package.json`, `firestore.rules`, `firestore.indexes.json` hay `firebase.json`. Vui lòng rà soát và xác nhận nếu phê duyệt bắt đầu triển khai **Stage 1**.
