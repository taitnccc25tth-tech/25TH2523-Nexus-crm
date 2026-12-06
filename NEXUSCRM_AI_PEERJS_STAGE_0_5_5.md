# NEXUSCRM AI – STAGE 0.5.5: FINAL DISPATCH RELIABILITY & DATA-CONSISTENCY CLOSURE

> **Trạng thái tài liệu:** KIỂM TOÁN ĐÓNG DỨT ĐIỂM ĐỘ TIN CẬY DISPATCH, NHẤT QUÁN DỮ LIỆU & PHẠM VI EMULATOR/IAM TRƯỚC STAGE 1 (STAGE 0.5.5 — CHỈ ĐỌC SOURCE CODE VÀ CẬP NHẬT TÀI LIỆU; TUYỆT ĐỐI KHÔNG SỬA SOURCE CODE, KHÔNG CÀI/NÂNG CẤP PACKAGE, KHÔNG SỬA `firestore.rules`, KHÔNG SỬA `firestore.indexes.json`, KHÔNG DEPLOY, KHÔNG TRIỂN KHAI STAGE 1)  
> **Tiếp nối từ:** `NEXUSCRM_AI_PEERJS_STAGE_0_5_4.md`  
> **Dự án:** NexusCRM AI (`d:\testcrm`)  
> **Kiến trúc giữ nguyên:** React 19 + TypeScript + Vite + Tailwind CSS + Firebase Auth + Cloud Firestore + Cloud Functions v2 + PeerJS (`1.5.5`) + WebRTC  
> **Quyết định nghiệp vụ đã thông qua (D1–D4):**
> - **D1:** Customer bắt buộc gọi từ **Ticket** hoặc **Conversation (Chat)** hiện có (input schema **strict XOR**: chỉ `ticketId` hoặc `conversationId`, cấm client gửi `customerId`).
> - **D2:** Ưu tiên Agent phụ trách **15 giây** (`routingState = 'direct'`); offline hoặc từ chối thì **fallback ngay**; quá 15 giây thì **broadcast** cho Agent đủ điều kiện; tuyệt đối không giữ Agent offline/bận/đã từ chối trong `eligibleAgentUids`.
> - **D3:** Dev/Test kết hợp test hàm lõi nội bộ trực tiếp + Cloud Tasks Emulator (`--only auth,firestore,functions,tasks`); Production dùng Transactional Outbox + Cloud Tasks (`onTaskDispatched`) + Firestore Trigger (`onDocumentCreated`) + Cloud Scheduler (`onSchedule`) cho reconciliation/cleanup.
> - **D4:** Demo dùng PeerJS Cloud (`0.peerjs.com`, cấu hình qua biến môi trường); Production đánh giá Self-hosted PeerServer và tích hợp TURN over TLS 443 cấp credential ngắn hạn.

---

## MỤC LỤC
1. [Bằng Chứng Kiểm Tra Trực Tiếp Từ Source Code, SDK & Hiệu Đính Stage 0.5.4 (`PASS – VERIFIED`)](#1-bằng-chứng-kiểm-tra-trực-tiếp-từ-source-code-sdk--hiệu-đính-stage-054)
2. [Phân Tích Lỗi & Điều Kiện Tái Hiện — Đóng Đủ 8 Nhóm Stage 0.5.5 (`#1` → `#8`)](#2-phân-tích-lỗi--điều-kiện-tái-hiện--đóng-đủ-8-nhóm-stage-055)
3. [Data Schema (3-Tier Isolation + Dual Locks + Outbox Schema + `staffContext` Allowlist)](#3-data-schema-3-tier-isolation--dual-locks--outbox-schema--staffcontext-allowlist)
4. [Phân Loại Endpoints & Callable Contracts Đầy Đủ](#4-phân-loại-endpoints--callable-contracts-đầy-đủ)
5. [Transaction Read/Write Ordering Chi Tiết (All Reads Before Writes)](#5-transaction-readwrite-ordering-chi-tiết-all-reads-before-writes)
6. [Task Lifecycle, Transactional Outbox, Retry & Idempotency](#6-task-lifecycle-transactional-outbox-retry--idempotency)
7. [State Machine, Projection Invariants & Exhaustive Writer Registry](#7-state-machine-projection-invariants--exhaustive-writer-registry)
8. [Firestore Security Rules, Index Manifest Cuối Cùng, TTL & IAM Checklist](#8-firestore-security-rules-index-manifest-cuối-cùng-ttl--iam-checklist)
9. [Test Plan Đầy Đủ (75 Discrete Test Cases / 63 Nhóm `TC-01` → `TC-63`)](#9-test-plan-đầy-đủ-75-discrete-test-cases--63-nhóm-tc-01--tc-63)
10. [Bảng Evidence Trung Thực, Blocker Còn Lại & Phạm Vi Stage 1](#10-bảng-evidence-trung-thực-blocker-còn-lại--phạm-vi-stage-1)

---

## 1. BẰNG CHỨNG KIỂM TRA TRỰC TIẾP TỪ SOURCE CODE, SDK & HIỆU ĐÍNH STAGE 0.5.4

Tất cả các tệp nguồn và định nghĩa SDK dưới đây đều đã được đọc trực tiếp từ `d:\testcrm` (không có tệp nào không đọc được):

| Thành phần đã kiểm tra trực tiếp | Sự thật kỹ thuật xác minh | Trạng thái |
| :--- | :--- | :---: |
| `functions/node_modules/firebase-admin/package.json` & `lib/functions/functions-api.d.ts`, `functions-api-client-internal.js` | Phiên bản cài thực tế là **`firebase-admin@13.10.0`** (hiệu đính con số `13.5.0` ở 0.5.4 vốn là range `^13.5.0` trong `package.json`). `TaskOptions` hỗ trợ sẵn `id?: string` (`[A-Za-z0-9_-]`, tối đa 500 ký tự, khuyến nghị hash prefix tránh hot-spotting), `scheduleTime?: Date` (absolute delivery), `scheduleDelaySeconds?: number`, `dispatchDeadlineSeconds` (`15..1800`). Khi HTTP 409 trùng Task ID, SDK ném `FirebaseFunctionsError` với **`err.code === 'functions/task-already-exists'`** (L145–146, L356–365). Khi có **`process.env.CLOUD_TASKS_EMULATOR_HOST`**, SDK tự định tuyến `POST`/`DELETE` về `http://${CLOUD_TASKS_EMULATOR_HOST}/projects/.../tasks` dùng token `'owner'` (L277–305, L330–372). | **PASS – VERIFIED** |
| `functions/node_modules/firebase-functions/package.json` (`7.4.0`), `lib/v2/providers/tasks.d.ts`, `lib/v2/providers/firestore.d.ts` | Xuất khẩu đầy đủ `onTaskDispatched` (`retryConfig`, `rateLimits`, `invoker?: 'private' \| string \| string[]` — L17–21 ghi rõ yêu cầu `roles/cloudtasks.enqueuer` và `roles/cloudfunctions.invoker`), `onDocumentCreated` (`firebase-functions/v2/firestore`, L120) và `onSchedule`. | **PASS – VERIFIED** |
| `firebase --version` & `firebase emulators:start --help` & `firebase.json` | Firebase CLI cài đặt là **`15.33.0`**. Danh sách emulator hợp lệ **có sẵn `tasks`** (`["apphosting","auth","functions","firestore","database","hosting","pubsub","storage","eventarc","dataconnect","tasks"]`). Hiện `firebase.json` (L33–53) mới cấu hình `auth` (`9099`), `functions` (`5001`), `firestore` (`8080`), `storage` (`9199`), `hosting` (`5000`), **chưa cấu hình `tasks`** (Stage 1 sẽ thêm `"tasks": { "port": 9499 }`). | **PASS – VERIFIED** |
| `functions/node_modules/@google-cloud/firestore/types/firestore.d.ts` (L773–786) | `Transaction.get(query: Query): Promise<QuerySnapshot>` được hỗ trợ gốc trong `@google-cloud/firestore` (`^7.11.0`) — cho phép chạy query khám phá portal user và fallback orphan lock ngay trong `READ PHASE` của `db.runTransaction`. | **PASS – VERIFIED** |
| `functions/src/chat/sendMessage.ts`, `ensureConversation.ts`, `escalateConversation.ts`, `closeConversation.ts`, `markConversationRead.ts`, `manageConversationParticipants.ts`, `functions/src/ai/askAssistant.ts` | Xác minh đầy đủ schema thực tế của `conversations/{id}`: `customerId`, `participantUids`, `assignedAgentId`, `channel`, `status`, `ticketId`, `lastMessageAt`, `unreadCount`, `lastReadAt`, `lastReadBy`, `createdAt`, `updatedAt`. **KHÔNG có** `lastMessagePreview` hay `messageCount`. Mọi tin nhắn mới (`sendMessage.ts` L49, `askAssistant.ts` L110) **bắt buộc cập nhật `lastMessageAt`**; `InboxPage.tsx` (L69, L77, L156) sắp xếp bằng `orderBy('lastMessageAt', 'desc')` và hiển thị badge `unreadCount`. | **PASS – VERIFIED** |
| `functions/src/shared/ticketDomain.ts`, `functions/src/tickets/createTicket.ts`, `assignTicket.ts`, `updateTicket.ts`, `addTicketComment.ts`, `changeTicketStatus.ts`, `functions/src/ai/requestAssistantHandoff.ts` | Xác minh `TicketRecord` gồm `ticketNumber`, `customerId`, `subject`, `description`, `category`, `priority`, `status`, `assignedAgentId`, `source`, `conversationId`, `createdBy`, `createdAt`, `updatedAt`, `resolvedAt`, `firstResponseAt`, `firstResponseDueAt`. Ghi chú nội bộ nằm ở `tickets/{id}/comments` (`isInternal: true`) và `conversations/{id}/messages` (`isInternal: true`). `TicketEventRecord['type']` chưa có `'voice_call_completed'`. | **PASS – VERIFIED** |
| `firestore.rules` (L43–122) & `functions/src/shared/access.ts` | Agent **KHÔNG** được đọc `/customers/{customerId}` nếu `assignedAgentId != uid` (L72); **KHÔNG** được đọc `tickets/{id}` và `comments`/`events` nếu ticket đã giao cho Agent khác (L46–48, L95–107); **KHÔNG** được đọc `conversations/{id}` nếu đã giao cho Agent khác (L56–59). Customer bị chặn tuyệt đối đọc `isInternal == true` (L98, L119). | **PASS – VERIFIED** |
| `firestore.indexes.json` (L1–229) | Đang có chính xác **14 composite indexes**: `conversations` (4), `messages` (1), `tickets` (9). Giữ nguyên 100%. | **PASS – VERIFIED** |
| `functions/src/shared/appCheck.ts` & `functions/src/index.ts` | `setGlobalOptions({ enforceAppCheck: isAppCheckEnforced() })` bật theo `ENFORCE_APP_CHECK === 'true'`; áp dụng cho `onCall` callables, không áp dụng cho GCP OIDC/Eventarc triggers (`onTaskDispatched`, `onSchedule`, `onDocumentCreated`). | **PASS – VERIFIED** |
| Tài liệu chính thức Google Cloud (Firestore TTL & Cloud Tasks `scheduleTime`) | (1) Firestore TTL xóa **bất đồng bộ, best-effort, thường trong vòng 24 giờ** sau mốc hết hạn — **hiệu đính và rút lại tuyên bố "72 giờ" không có căn cứ ở Stage 0.5.4**. (2) Cloud Tasks `scheduleTime` là **mốc sớm nhất (earliest eligible time), best-effort scheduled delivery**, không bảo đảm thực thi chính xác từng giây. | **PASS – VERIFIED** |
| `git diff` workspace (`firestore.rules`, `firestore.indexes.json`, `firebase.json`, `functions/package.json`, `src/`, `functions/src/`) | 0 thay đổi trên `firestore.rules`, `firestore.indexes.json`, `firebase.json`, `functions/package.json`; `src/`, `functions/src/` và `package.json` chỉ chứa các thay đổi chưa commit sẵn có từ các tính năng CRM trước đó (AI Security / Churn / E2E Eval), **0 file source được sửa hoặc tạo thêm cho Voice Calling**. | **PASS – VERIFIED** |

---

## 2. PHÂN TÍCH LỖI & ĐIỀU KIỆN TÁI HIỆN — ĐÓNG ĐỦ 8 NHÓM STAGE 0.5.5

### Lỗi #1: Khoảng Trống Commit ↔ Cloud Tasks Enqueue (Transactional Outbox)
- **Lỗi phát hiện & Điều kiện tái hiện:**
  - Ở Stage 0.5.4, `requestCustomerVoiceCall`, `initiateAgentVoiceCall` và `setAgentCallAvailability(true)` gọi `enqueueCallDelayedTasksIfProduction` hoặc `dispatch*` **sau khi `db.runTransaction` commit** mà không có bản ghi bền vững.
  - **Tái hiện:** Instance Cloud Function bị crash/OOM/timeout hoặc gặp lỗi mạng 5xx tới Cloud Tasks API ngay sau khi transaction Firestore commit → (a) tác vụ 15s (`handleDirectRoutingTimeout`) hoặc 45s (`handleCallExpiryTimeout`) **không bao giờ được enqueue**, khiến cuộc gọi `direct` bị kẹt tới tận vòng Scheduler 1 phút; (b) `dispatchSingleCallIfQueued` / `dispatchCallsForNewlyAvailableAgent` bị rơi mất.
- **Giải pháp chuẩn hóa Stage 0.5.5:**
  - Áp dụng mẫu **Transactional Outbox** trên collection backend-only **`/voice_call_outbox/{eventId}`** (xem Mục 3.2 & Mục 6):
    1. Ghi document outbox **cùng trong `db.runTransaction`** với tạo call (`ENQUEUE_DIRECT_TIMEOUT`, `ENQUEUE_CALL_EXPIRY`, `DISPATCH_QUEUED_CALL`), bật trực (`DISPATCH_AVAILABLE_AGENT`), nhận/tạo call làm Agent bận (`REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`), hoặc kết thúc call giải phóng Agent đang bật trực (`DISPATCH_AVAILABLE_AGENT`).
    2. Dùng **deterministic Task ID** có prefix hash SHA-256 (`sha256(eventId).slice(0,12)_${eventId}`) và `scheduleTime` tuyệt đối (tính từ `routingExpireAt` / `expireAt` gốc, tránh dời mốc khi retry).
    3. Xử lý `err.code === 'functions/task-already-exists'` (HTTP 409 / `TASK_ALREADY_EXISTS`) theo cách **idempotent** → coi như đã enqueue thành công.
    4. **Bất biến tuyệt đối:** Consumer chỉ chuyển outbox `status = 'enqueued'` **SAU KHI** lời gọi `taskQueue().enqueue(...)` trả về thành công hoặc trả `functions/task-already-exists`. Không bao giờ đánh dấu `enqueued` trước khi enqueue!
    5. Tiêu thụ 3 lớp độc lập: **(A) Inline fast-path** ngay sau commit → **(B) Firestore Trigger `onVoiceCallOutboxCreated`** (`onDocumentCreated('voice_call_outbox/{eventId}')`) cứu ngay trường hợp callable crash hậu commit (không phải chờ Scheduler 1 phút!) → **(C) Reaper Branch 10a/10b** đối soát retry `pending`/`failed` và reclaim `processing` bị treo quá `claimExpireAt`.
    6. **Ranh giới thời gian trung thực:** Cloud Tasks chỉ bảo đảm *best-effort scheduled delivery* (`scheduleTime` là mốc sớm nhất, có thể trễ do cold start/rate limit/ramp-up/bảo trì), **không bảo đảm chạy chính xác ở giây 15.000**. Kết hợp Outbox + Cloud Tasks + fast-path Client `triggerDirectRoutingFallback` + Reaper Branch 2 giúp không bao giờ phụ thuộc vào Scheduler 1 phút làm cơ chế duy nhất.
- **Test chứng minh:** **`TC-54`**, **`TC-55`**, `TC-37`, `TC-38`.

---

### Lỗi #2: Agent Eligibility & Broadcast Correctness (Đủ 6 Điều Kiện, Reaper Branch 1, Pagination > 20 / Cap 500, Busy-Agent Eviction)
- **Lỗi phát hiện & Điều kiện tái hiện:**
  1. Stage 0.5.4 `listActiveAvailableStaffUids` chỉ kiểm `users.isActive === true` mà quên kiểm **`isStaff(user)`** (`role in ['admin','manager','agent']`); `dispatchSingleCallIfQueued` đọc ứng viên ngoài tx mà không lọc lại `rejectedByAgentUids` hay xác minh lại trạng thái Agent.
  2. Stage 0.5.4 **Reaper Branch 1** không nêu điều kiện chặn khi `nextEligible.length === 0`, tiềm ẩn nguy cơ chuyển `queued → ringing` với `eligibleAgentUids = []`.
  3. `dispatchCallsForNewlyAvailableAgent` hardcode `limit(20)` không có phân trang/continuation → cuộc gọi thứ 21 trở đi bị bỏ rơi im lặng.
  4. Khi Agent A đang nằm trong `eligibleAgentUids` của Call #1, #2, #3 rồi nhận Call #1 (`currentCallId = 'call-1'`), Agent A vẫn bị giữ trong `eligibleAgentUids` của Call #2, #3 → hiển thị nhầm chuông và nếu A là ứng viên duy nhất thì Call #2 bị kẹt ở `ringing` mà không còn ai rảnh.
- **Giải pháp chuẩn hóa Stage 0.5.5:**
  1. **Hàm kiểm tra hợp lệ thống nhất `isEligibleStaffAgent(userSnap, statusSnap, rejectedUids, nowMs)`** bắt buộc ở **TẤT CẢ** các nhánh ghi vào `eligibleAgentUids`:
     - (1) `users/{uid}` tồn tại & `isActive === true`;
     - (2) `role in ['admin', 'manager', 'agent']` (`isStaff`);
     - (3) `agent_call_status/{uid}` tồn tại & `isAcceptingCalls === true`;
     - (4) `currentCallId === null`;
     - (5) Session Lease hợp lệ (`activeSessionId` non-empty, `activePeerId` non-empty, `leaseExpireAt > nowMs`);
     - (6) `!rejectedByAgentUids.includes(uid)`.
  2. **`dispatchSingleCallIfQueued` & In-Transaction Re-verification:**
     - Trước tx: gọi `listActiveAvailableStaffUids(db, nowMs, { excludeUids, maxResults: 500 })` (phân trang 100/trang theo `leaseExpireAt DESC`, batch `db.getAll` users từng lô 100, kiểm đủ 6 điều kiện).
     - **Trong tx:** đọc lại `callRef` + `routingRef` (lấy `rejectedByAgentUids` mới nhất). Nếu số ứng viên `<= 25` (`MAX_TX_REVERIFY_AGENTS`), dùng `tx.getAll` đọc lại toàn bộ `users/{uid}` + `agent_call_status/{uid}` ngay trong `READ PHASE` để kiểm tra lại đủ 6 điều kiện nguyên tử; nếu `26..500`, xác minh nguyên tử top 25 ứng viên có lease mới nhất trong tx (tránh contention khi > 25 heartbeat chạy song song) kết hợp kiểm tra tươi ngay trước tx + chốt chặn nguyên tử ở `acceptCustomerVoiceCall` + eviction tức thời khi bận.
     - **Nếu sau lọc `finalEligible.length === 0`:** giữ nguyên `calls.status = 'requested'`, `call_routing.routingStatus = 'queued'`, `call_routing.routingState = 'queued'`, `eligibleAgentUids = []` (`skippedNoOp++`).
  3. **Reaper Branch 1 — Cấm Tuyệt Đối `queued → ringing` Khi Rỗng:**
     - Short-circuit ngay nếu `listActiveAvailableStaffUids` trả `[]`.
     - Trong từng tx của Branch 1, tính `nextEligible` sau khi loại `routing.rejectedByAgentUids` và re-verify đủ 6 điều kiện; nếu `nextEligible.length === 0` → **KHÔNG GHI** (giữ nguyên `requested`/`queued`, `eligibleAgentUids = []`, tăng `skippedNoOp`).
  4. **Phân Trang / Continuation Vượt Mốc 20 & Cap 500:**
     - `dispatchCallsForNewlyAvailableAgent` dùng vòng lặp phân trang `PAGE_SIZE = 20` + `startAfter(lastDoc)` cho cả 2 pha (`queued` và `broadcast`), tối đa `MAX_CALLS_PER_INVOCATION = 100` call/pha; nếu còn trang kế tiếp **và** Agent vẫn rảnh (`currentCallId === null && isAcceptingCalls === true && activeSessionId === sessionId`), ghi tiếp outbox continuation `dispatch_agent_${agentUid}_e${epoch}_p${pageIndex + 1}` để xử lý hết không bỏ sót call #21+. Dừng sớm ngay nếu Agent trở nên bận giữa chừng!
     - `eligibleAgentUids` giới hạn cứng **`MAX_BROADCAST_ELIGIBLE_AGENTS = 500`** (ưu tiên `leaseExpireAt DESC`, ghi `logger.warn` khi chạm cap và hỗ trợ backfill khi có slot trống nhờ reject/eviction).
  5. **Cập Nhật Các Call Khác Khi Agent Trở Nên Bận (`REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`) hoặc Tắt Trực (`setAgentCallAvailability(false)`):**
     - Khi Agent A chuyển `currentCallId: null → activeCallId` (hoặc tắt trực `isAcceptingCalls: false`), tx ghi outbox event **`REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`** (dùng chung consumer `evictAgentFromOtherRingingCalls`).
     - Consumer phân trang `call_routing` bằng **Index #1** (`eligibleAgentUids array-contains agentUid && routingStatus == 'ringing' orderBy createdAt desc`), bỏ qua `activeCallId`. Với mỗi call khác:
       - Đọc `otherCallRef`, `otherRoutingRef`, `agent_call_status/{agentUid}` trong tx; xác nhận Agent vẫn bận (`currentCallId !== null`) hoặc tắt trực (`!isAcceptingCalls`).
       - Xóa `agentUid` khỏi `eligibleAgentUids` → `remaining`.
       - Nếu `remaining.length > 0`: cập nhật `otherRouting.eligibleAgentUids = remaining`.
       - Nếu `remaining.length === 0`:
         - Nếu `routingState === 'direct'`: fallback ngay sang `broadcast` với các Agent rảnh khác (nếu > 0) hoặc chuyển đồng bộ cả `otherCall` & `otherRouting` về `requested` / `queued`, `eligibleAgentUids = []`.
         - Nếu `routingState === 'broadcast'`: chuyển đồng bộ cả `otherCall` & `otherRouting` về `requested` / `queued`, `eligibleAgentUids = []` (tuyệt đối không để cuộc gọi `ringing` có `eligibleAgentUids = []`!).
- **Test chứng minh:** **`TC-56`**, **`TC-57`**, `TC-44`, `TC-46`, `TC-47`.

---

### Lỗi #3: Outbound Target Customer Authorization (`initiateAgentVoiceCall`)
- **Lỗi phát hiện & Điều kiện tái hiện:**
  - Stage 0.5.4 cho phép truyền tùy chọn `targetCustomerUid?` nhưng chưa quy định chặt kiểm tra chéo tenant (`targetUser.customerId === context.customerId`), `isActive`, `role === 'customer'`, hay cơ chế phát hiện `AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET` trong transaction.
  - **Tái hiện:** Staff truyền `ticketId` của Org A nhưng gài `targetCustomerUid` thuộc Org B → đổ chuông nhầm sang khách hàng khác tổ chức (cross-tenant violation); hoặc Org A có 2 tài khoản Portal (`uid-1`, `uid-2`) trên một Ticket do Staff tạo mà backend tự chọn bừa `docs[0]`.
- **Giải pháp chuẩn hóa Stage 0.5.5 (100% Trong `READ PHASE` Của Transaction):**
  1. Input schema `.strict()` **tuyệt đối cấm client gửi `customerId`**; `derivedCustomerId` luôn suy ra trực tiếp từ `primarySnap` (Ticket hoặc Conversation) đọc lại trong transaction.
  2. **Nhánh 1 — Có truyền `input.targetCustomerUid`:**
     - Trước tx: gọi `getAuth().getUser(targetCustomerUid)` kiểm tra `!authUser.disabled` (nếu không tồn tại → `not-found`, disabled → `failed-precondition: TARGET_CUSTOMER_USER_INACTIVE`).
     - Trong `READ PHASE` của tx: đọc `targetUserSnap = await tx.get(db.collection('users').doc(input.targetCustomerUid))`, bắt buộc đủ 4 điều kiện:
       1. `targetUserSnap.exists` (`not-found: TARGET_CUSTOMER_USER_NOT_FOUND`);
       2. `targetUser.isActive === true` (`failed-precondition: TARGET_CUSTOMER_USER_INACTIVE`);
       3. `targetUser.role === 'customer'` (`failed-precondition: TARGET_USER_NOT_CUSTOMER`);
       4. **`targetUser.customerId === derivedCustomerId`** (`permission-denied: TARGET_CUSTOMER_CROSS_TENANT_MISMATCH`).
  3. **Nhánh 2 — Không truyền `input.targetCustomerUid`:**
     - Trong `READ PHASE` của tx, chạy transactional query `tx.get(db.collection('users').where('customerId', '==', derivedCustomerId).where('role', '==', 'customer').where('isActive', '==', true).limit(2))` (dùng **Index #18**, đã xác minh `Transaction.get(query)` trong `@google-cloud/firestore`).
     - `size === 0` → `not-found: CUSTOMER_PORTAL_ACCOUNT_NOT_FOUND`.
     - `size === 1` → chọn duy nhất `docs[0].id`.
     - `size >= 2` (tổ chức có nhiều Portal account):
       - Nếu primary là **Ticket**: kiểm tra `primary.createdBy` qua `tx.get(users/{primary.createdBy})`; chỉ chấp nhận nếu tồn tại, `isActive === true`, `role === 'customer'`, `customerId === derivedCustomerId`. Nếu `createdBy` là Staff hoặc không active → ném **`failed-precondition: AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET`**.
       - Nếu primary là **Conversation**: kiểm tra các UID trong `primary.participantUids` (tối đa 10 phần tử qua `tx.get`) để lọc các user `role === 'customer' && isActive === true && customerId === derivedCustomerId`. Nếu có **đúng 1** Portal user → chọn UID đó; nếu **0 hoặc >= 2** → ném **`failed-precondition: AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET`**.
     - *(Auth disabled pre-check)*: Trước tx thực hiện một bước read-only resolve dự kiến để kiểm `getAuth().getUser(candidateUid).disabled !== true`; nếu kết quả resolve bên trong tx khác UID đã pre-check do thay đổi đồng thời → ném `aborted: CONCURRENT_TARGET_CHANGED_RETRY` để client thử lại an toàn.
- **Test chứng minh:** **`TC-58`**, `TC-34`, `TC-40`.

---

### Lỗi #4: Lazy Cleanup & Orphan Recovery Toàn Diện (Kể Cả Khi Mất Cả `calls` Lẫn `call_routing`)
- **Lỗi phát hiện & Điều kiện tái hiện:**
  - Ở Stage 0.5.4 (Mục 5.1, L367–408), khi `!oldCallSnap.exists` nhưng `oldRoutingSnap.exists` hoặc `oldHandshakeSnap.exists`, biến `needLazyCleanupOldCall` vẫn là `false` → **`oldRouting` không bị đóng và `oldHandshake` không bị revoke/scrub!**
  - Nghiêm trọng hơn: nếu **CẢ `calls/{oldCallId}` VÀ `call_routing/{oldCallId}` đều bị mất**, không có nguồn nào trên `customer_call_status` để tìm ra Agent đang giữ `currentCallId === oldCallId`!
- **Giải pháp chuẩn hóa Stage 0.5.5:**
  1. **Bổ sung con trỏ đối tác ngay trên 2 lock documents:**
     - `/customer_call_status/{customerUid}` lưu thêm **`activeCounterpartAgentUid: string | null`** (cập nhật nguyên tử khi tạo Outbound hoặc accept Inbound; reset `null` khi giải phóng lock).
     - `/agent_call_status/{agentUid}` lưu thêm **`currentCounterpartCustomerUid: string | null`** (cập nhật nguyên tử khi khóa `currentCallId`; reset `null` khi giải phóng lock).
  2. **Chuỗi 3 nguồn truy vết chủ sở hữu lock đối tác (hoạt động ngay cả khi mất cả `calls` lẫn `call_routing`):**
     - **Nguồn 1:** `oldRoutingSnap.data()?.callHandlerUid` và `oldCallSnap.data()?.customerUid`.
     - **Nguồn 2:** `customerLockSnap.data()?.activeCounterpartAgentUid`, `agentStatusSnap.data()?.currentCounterpartCustomerUid`, và `oldHandshakeSnap.data()?.expectedCallerUid / expectedCalleeUid`.
     - **Nguồn 3 (Fallback query trong tx — dùng single-field automatic index, 0 composite index mới):** `tx.get(db.collection('agent_call_status').where('currentCallId', '==', oldCallId).limit(1))` và `tx.get(db.collection('customer_call_status').where('activeCallId', '==', oldCallId).limit(1))`.
  3. **Ghi Đầy Đủ Trong `WRITE PHASE` Khi Phát Hiện Mồ Côi (`!oldCallSnap.exists`):**
     - Nếu `oldRoutingSnap?.exists`: đóng ngay `callStatus: 'failed'`, `routingStatus: 'closed'`, `routingState: 'closed'`, `eligibleAgentUids: []`, `endReason: 'orphan_call_doc_missing'`, `endedAt: serverTimestamp()`, `updatedAt: serverTimestamp()`.
     - Nếu `oldHandshakeSnap?.exists`: **revoke và scrub sạch toàn bộ 12 trường nhạy cảm** (`isRevoked: true`, `revokedAt`, `customerPeerId: null`, `agentPeerId: null`, `expectedCallerUid: null`, `expectedCalleeUid: null`, `expectedCallerPeerId: null`, `expectedCalleePeerId: null`, `calleeSessionId: null`, `callerAuthorizedForCurrentAttempt: false`, `callerAuthorizedByUid: null`, `callerAuthorizedAttemptId: null`, `calleeAuthorizedForCurrentAttempt: false`, `claimedConnectionId: null`, `ttlDeleteAt: +24h`).
     - **Giải phóng lock có điều kiện nghiêm ngặt:**
       - `agent_call_status/{oldAgentUid}`: **CHỈ** set `{ currentCallId: null, currentCounterpartCustomerUid: null }` nếu `oldAgentSnap.data()?.currentCallId === oldCallId`.
       - `customer_call_status/{oldCustomerUid}`: **CHỈ** set `{ activeCallId: null, activeCounterpartAgentUid: null }` nếu `oldCustomerSnap.data()?.activeCallId === oldCallId`.
       - Tuyệt đối không ghi đè/xóa lock nếu đang giữ `'call-NEW'`.
  4. **Bổ sung Reaper Branch 3b (quét nền `call_routing` mồ côi):** Tái sử dụng **Index #4** (`call_routing: routingStatus in ['queued','ringing'] && expireAt <= now`) để phát hiện và dọn sạch `call_routing` + `call_handshakes` mồ côi ngay cả khi Customer/Agent không gọi lại!
- **Test chứng minh:** **`TC-59`**, `TC-49`, `TC-31`, `TC-40b`.

---

### Lỗi #5: Data Projection, Staff Context Allowlist & Tách Biệt Thuật Ngữ `callHandlerUid`
- **Lỗi phát hiện & Điều kiện tái hiện:**
  1. Stage 0.5.4 chưa chuẩn hóa nguồn sự thật duy nhất (`calls.status` vs `call_routing.callStatus`), chưa có ma trận bất biến đầy đủ cho cả 10 trạng thái và danh sách mọi writer bắt buộc đồng bộ 2 document.
  2. `staffContext` chưa có allowlist cứng → nguy cơ rò rỉ `description`, `internalNotes`, bình luận nội bộ hoặc PII của `/customers/{customerId}` cho Agent fallback vốn **không có quyền đọc Ticket/Customer đó theo `firestore.rules` (L46–48, L72)**.
  3. Dùng chung tên `assignedAgentId` trên cả `call_routing` và `tickets`/`conversations` gây nhầm lẫn nghiêm trọng khi Agent B nhận cuộc gọi fallback trên Ticket đang giao cho Agent A (`call_routing.assignedAgentId = B` ≠ `tickets.assignedAgentId = A`).
- **Giải pháp chuẩn hóa Stage 0.5.5:**
  1. **Tách biệt định danh rõ ràng:**
     - Trên `/call_routing/{callId}`: dùng **`callHandlerUid: string | null`** và **`callHandlerDisplayName: string | null`** (người tiếp nhận/xử lý cuộc gọi thoại).
     - Trên `/calls/{callId}` (Customer-safe): dùng **`callHandlerDisplayName: string | null`** (**0 Staff UID**).
     - Trên `/tickets/{id}` và `/conversations/{id}`: giữ nguyên **`assignedAgentId`** (người phụ trách hồ sơ CRM) và trên `staffContext` đặt tên rõ là **`originalContextOwnerUid: string | null`**.
  2. **Chuẩn hóa Canonical State & Materialized Projection:**
     - **`/calls/{callId}`** là **Canonical Business State**; **`/call_routing/{callId}`** là **Staff Materialized Projection**.
     - Mọi mutation lifecycle đều đi qua 1 helper chung **`buildSynchronizedCallAndRoutingUpdate(...)`** để đảm bảo bất biến đồng bộ 100% giữa `status === callStatus`, `routingStatus`, `routingState`, `expireAt`, `routingExpireAt`, `acceptedAt`, `connectedAt`, `endedAt`, `durationSeconds`, `endReason`, `callHandlerDisplayName`, `updatedAt` (xem Ma trận bất biến & Danh sách toàn bộ Writer ở Mục 7).
  3. **`staffContext` Strict Allowlist (xác thực bằng Zod `.strict()` khi dựng snapshot trong tx):**
     - **CHỈ ĐƯỢC PHÉP** chứa 10 trường: `contextType`, `ticketNumber`, `subject` (cắt tối đa 120 ký tự), `category`, `priority`, `ticketStatus`, `conversationChannel`, `conversationStatus`, `originalContextOwnerUid`, `isFallbackCoverage`.
     - **CẤM TUYỆT ĐỐI:** `internalNotes`, `comments` (kể cả public/internal), `messages`/transcript chat, Ticket `description`, và toàn bộ trường PII/thương mại của `/customers/{customerId}` (`email`, `phone`, `company`, `tags`, `segment`, `customerStatus`, `churnedAt`, `events`).
- **Test chứng minh:** **`TC-60`**, **`TC-61`**, `TC-18`, `TC-51`.

---

### Lỗi #6: Emulator, Cloud Tasks, TTL Chính Xác & IAM Checklist
- **Lỗi phát hiện & Điều kiện tái hiện:**
  1. Stage 0.5.4 bỏ qua `taskQueue().enqueue()` mỗi khi `FUNCTIONS_EMULATOR === 'true'`, bỏ lỡ khả năng kiểm thử tích hợp với **Cloud Tasks Emulator** có sẵn trong Firebase CLI `15.33.0` (`--only tasks`, biến môi trường `CLOUD_TASKS_EMULATOR_HOST`).
  2. Stage 0.5.4 ghi *"độ trễ thực tế từ vài giờ đến 72 giờ"* cho Firestore TTL — **không có căn cứ từ tài liệu Google Cloud** (tài liệu chính thức nêu *"typically within 24 hours"*, bất đồng bộ, best-effort, không SLA tức thời).
  3. Thiếu chính sách TTL retention cho `used_customer_peer_ids`, `used_agent_peer_ids`, `voice_call_outbox` và thiếu **IAM Checklist** cho Enqueuer, Task OIDC Service Account và Cloud Run/Functions Invoker.
- **Giải pháp chuẩn hóa Stage 0.5.5:**
  - Thiết kế kiểm thử 2 tầng tách bạch (Direct Core Logic tests + Cloud Tasks Emulator Integration tests), ghi rõ giới hạn của Emulator (không mô phỏng trung thực delay `scheduleTime`, backoff Production, hay IAM), hiệu đính chuẩn Firestore TTL (thường trong vòng 24 giờ, không còn tuyên bố 72 giờ), chốt retention 7 ngày cho `used_*_peer_ids` & `voice_call_outbox`, và cung cấp **IAM Checklist Production đầy đủ** (xem chi tiết Mục 6 & Mục 8.3–8.4).
- **Test chứng minh:** **`TC-55`**, **`TC-63`**, `TC-42a`, `TC-42b`, `TC-42c`.

---

### Lỗi #7: Transaction & Audit Consistency (Linked Ticket ↔ Conversation, Precedence, Conversation Aggregates & Privileged Audit Logs)
- **Lỗi phát hiện & Điều kiện tái hiện:**
  1. Stage 0.5.4 kiểm tra `linkedSnap` chỉ dựa trên `customerId`, **không kiểm tra tính nhất quán liên kết 2 chiều** (`conv.ticketId === ticketId || null`, `ticket.conversationId === conversationId || null`) và **không kiểm tra `linked.status !== 'closed'`** → có thể auto-assign nhầm vào Conversation/Ticket đã đóng hoặc liên kết sai!
  2. Chưa có quy tắc ưu tiên xác định khi `primary` và `linked` cùng mở nhưng có `assignedAgentId` khác nhau (`A` vs `B`).
  3. Khi ghi `conversations/{id}/messages/voice_call_*_${callId}`, Stage 0.5.4 quên cập nhật aggregate fields **`lastMessageAt`** và **`updatedAt`** của `conversations/{id}` → `InboxPage.tsx` (sắp xếp `orderBy('lastMessageAt', 'desc')`) không đẩy hội thoại lên đầu!
  4. Chưa tuyên bố rõ chính sách đọc cho `/voice_call_audit_logs/{logId}`.
- **Giải pháp chuẩn hóa Stage 0.5.5:**
  1. **Xác minh liên kết 2 chiều & trạng thái trong `READ PHASE`:**
     - Linked doc chỉ được gắn vào call khi thỏa đủ 4 điều kiện: `exists`, `linked.customerId === derivedCustomerId`, liên kết ngược khớp hoặc `null` (`conv.ticketId === null || conv.ticketId === ticketId`; `ticket.conversationId === null || ticket.conversationId === conversationId`), và `linked.status !== 'closed'`. Nếu sai lệch hoặc đã đóng → bỏ qua gắn liên kết (`linkedId = null`) và ghi `logger.warn('voice_call_linked_context_skipped', ...)`.
  2. **Quy tắc ưu tiên Agent phụ trách (Deterministic Precedence):**
     - **Tài liệu khởi nguồn (`primary`, tức Ticket nếu gọi từ Ticket, hoặc Conversation nếu gọi từ Chat) LUÔN được ưu tiên trước:**
       `priorityAgentId = primary.assignedAgentId ?? validLinked?.assignedAgentId ?? null`.
     - Nếu cả `primary.assignedAgentId` và `validLinked.assignedAgentId` đều khác `null` và khác nhau → ghi `logger.warn('voice_call_linked_assignment_divergence', ...)`, lấy `primary.assignedAgentId` làm `priorityAgentId` và `staffContext.originalContextOwnerUid`.
     - Khi auto-assign ở `acceptCustomerVoiceCall`: **CHỈ** điền `assignedAgentId = handlerUid` nếu tài liệu đó đang `assignedAgentId === null && status !== 'closed'`; **TUYỆT ĐỐI KHÔNG** ghi đè `assignedAgentId` khác `null` hiện hữu.
  3. **Cập nhật đúng Conversation Aggregate Fields trong cùng transaction:**
     - Xác minh trực tiếp từ mã nguồn (`sendMessage.ts`, `ensureConversation.ts`, `closeConversation.ts`, `markConversationRead.ts`, `InboxPage.tsx`): `conversations/{id}` chỉ có các trường aggregate **`lastMessageAt`**, **`updatedAt`**, **`unreadCount`**, `status`, `assignedAgentId`, `participantUids` (không có `lastMessagePreview`/`messageCount`).
     - Khi ghi **public system message** (`voice_call_assign_${callId}`, `voice_call_end_${callId}`, `senderId: 'nexus-voice-system'`, `senderType: 'system'`, `messageType: 'system'`, `isInternal: false`): **bắt buộc cập nhật nguyên tử `lastMessageAt: FieldValue.serverTimestamp()`, `updatedAt: FieldValue.serverTimestamp()`** trên `conversations/{id}`, giữ nguyên `unreadCount` (không xóa nhầm tin nhắn chưa đọc của khách, không tạo badge ảo). Không bao giờ reopen một Conversation đã `closed` (khi `endVoiceCall` ghi biên bản kết thúc cuộc gọi vào Conversation vừa đóng giữa chừng, chỉ append message + `updatedAt`, giữ `status: 'closed'`).
     - Khi auto-assign Conversation đang mở & chưa giao (`acceptCustomerVoiceCall`): cập nhật đồng bộ `{ status: 'assigned', assignedAgentId: profile.uid, participantUids: FieldValue.arrayUnion(profile.uid), lastMessageAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }`.
     - Tin nhắn nội bộ fallback (`voice_call_fallback_${callId}`, `isInternal: true`) chỉ ghi kèm `voice_call_end_${callId}` khi `isFallbackCoverage === true`, không động vào `unreadCount`.
  4. **Chính sách đọc `/voice_call_audit_logs/{logId}`:**
     - **Tuyên bố tường minh:** `/voice_call_audit_logs/{logId}` là **backend-only immutable security audit logs** (`allow read, write: if false` cho mọi role kể cả Admin). Ở Stage 1–4 chỉ đọc qua Firebase Admin SDK / GCP Console / Cloud Logging export. Nếu Stage 5+ cần UI Admin/Manager xem danh sách privileged override, phải mở qua một callable phân trang riêng (`listVoiceCallAuditLogs`, `requireRole(['admin', 'manager'])`, `limit <= 100`), tuyệt đối không mở direct read trong Firestore Rules.
- **Test chứng minh:** **`TC-62`**, **`TC-63`**, `TC-53`.

---

### Lỗi #8: Test Plan & Index Manifest Consistency (Đối Chiếu 1-1 Toàn Bộ Index & Đếm Chính Xác Số Test Cases)
- **Lỗi phát hiện & Điều kiện tái hiện:**
  1. Ở Stage 0.5.4, `TC-52` tuyên bố *"khớp đủ 14 index mới"* nhưng kịch bản chỉ chạy 4 query!
  2. Stage 0.5.4 ghi *"53 Test Cases"* trong khi thực tế `TC-01`..`TC-45` có nhiều nhánh phụ (`TC-01b`, `TC-01c`, `TC-03a/b`, `TC-08b/c`, `TC-40b`, `TC-41a/b`, `TC-42a/b/c`, `TC-43a/b/c/d`) nâng tổng số test case độc lập lên **65 discrete cases** (chưa tính Stage 0.5.5)!
  3. Bổ sung Transactional Outbox (`voice_call_outbox`) và truy vấn Outbound target (`users`) đòi hỏi bổ sung đúng **4 composite indexes mới** (tổng **18 composite indexes mới** + **14 cũ giữ nguyên = 32**).
- **Giải pháp chuẩn hóa Stage 0.5.5:**
  - Đối chiếu tường minh 1-1 từng query với đúng composite index (Mục 8.2), nêu rõ các query chỉ dùng single-field automatic index (không tạo index thừa).
  - Mở rộng `TC-52` để chạy thực tế **toàn bộ 18 query ứng với đủ 18 composite index mới** + kiểm tra 14 index cũ giữ nguyên.
  - Liệt kê và đếm chính xác **75 discrete test cases** (trên **63 nhóm đánh số `TC-01` → `TC-63`**), bao gồm tường minh `TC-42c` và 10 test case mới `TC-54` → `TC-63` (Mục 9).

---

## 3. DATA SCHEMA (3-TIER ISOLATION + DUAL LOCKS + OUTBOX SCHEMA + `staffContext` ALLOWLIST)

### 3.1. Tổng Quan Collections & Phân Tầng Quyền

| Collection / Path | Trường dữ liệu chuẩn hóa Stage 0.5.5 | Truy cập Client |
| :--- | :--- | :--- |
| **`/calls/{callId}`** *(Tier 1 — Canonical Business State, Customer-Safe)* | `callId`, `direction`, `customerId`, `customerUid`, `customerDisplayName`, `ticketId`, `conversationId`, `customerContext` *(0 Staff UID)*, **`callHandlerDisplayName`** *(chỉ tên, 0 UID)*, `status` *(canonical)*, `routingState`, `customerMediaConfirmed`, `agentMediaConfirmed`, `createdAt`, `updatedAt`, `expireAt`, `routingExpireAt`, `acceptedAt`, `connectingStartedAt`, `handshakeExpireAt`, `connectedAt`, `lastActivityAt`, `customerLastHeartbeatAt`, `agentLastHeartbeatAt`, `maxDurationAt`, `endedAt`, `endedByRole`, `durationSeconds`, `endReason`, `ttlDeleteAt` *(+90d)*. **ZERO Staff UID!** | Admin/Manager; Customer đúng `customerUid == auth.uid && customerId == userCustomerId()`. Write: `false`. |
| **`/call_routing/{callId}`** *(Tier 2 — Staff Materialized Projection & Queue)* | `callId`, `direction`, `customerId`, `customerUid`, `customerDisplayName`, `ticketId`, `conversationId`, **`staffContext`** *(Allowlist 10 trường — Mục 3.3)*, **`callStatus`** *(projection của `calls.status`)*, `routingStatus` (`'queued'\|'ringing'\|'assigned'\|'closed'`), `routingState` (`'queued'\|'direct'\|'broadcast'\|'outbound'\|'assigned'\|'closed'`), **`routingVersion`** *(integer tăng đơn điệu)*, `priorityAgentId`, `eligibleAgentUids` *(max 500)*, `rejectedByAgentUids`, **`callHandlerUid`** *(đổi tên từ `assignedAgentId`)*, **`callHandlerDisplayName`**, `acceptedViaPrivilegedOverride`, `overrideReason`, `endedByUid`, `createdAt`, `updatedAt`, `expireAt`, `routingExpireAt`, `acceptedAt`, `connectedAt`, `endedAt`, `durationSeconds`, `endReason`, `ttlDeleteAt` *(+90d)*. | Admin/Manager; Agent (`callHandlerUid == uid` **OR** `routingStatus == 'ringing' && uid in eligibleAgentUids`). **Customer: `false`.** Write: `false`. |
| **`/calls/{callId}/call_handshakes/current`** *(Tier 3 — Handshake Secrets)* | `callId`, `direction`, `customerPeerId`, `agentPeerId`, `expectedCallerUid`, `expectedCalleeUid`, `expectedCallerPeerId`, `expectedCalleePeerId`, `calleeSessionId`, `currentAttemptNumber`, `maxAttempts` (`2`), `currentAttemptId`, `callerAuthorizedForCurrentAttempt`, `callerAuthorizedAttemptId`, `callerAuthorizedByUid`, `callerAuthorizationExpireAt`, `calleeAuthorizedForCurrentAttempt`, `claimedConnectionId`, `consumedAttemptIds`, `consumedConnectionIds`, `isRevoked`, `revokedAt`, `attemptExpireAt`, `handshakeWindowExpireAt`, `ttlDeleteAt` *(+24h sau revoke/end)*. | **DENY ALL (mọi role kể cả Admin).** |
| **`/agent_call_status/{agentUid}`** | `agentUid`, `displayName`, `isAcceptingCalls`, `currentCallId`, **`currentCounterpartCustomerUid`** *(mới — hỗ trợ orphan recovery)*, **`availabilityEpoch`** *(integer tăng đơn điệu cho outbox ID)*, `activeSessionId`, `activePeerId`, `leaseAcquiredAt`, `lastHeartbeatAt`, `leaseExpireAt` *(+75s)*, `updatedAt`. | Admin/Manager (`get`,`list`); Agent (`get` chính mình). Customer: `false`. Write: `false`. |
| **`/customer_call_status/{customerUid}`** | `customerUid`, `customerId`, `activeCallId`, **`activeCounterpartAgentUid`** *(mới — hỗ trợ orphan recovery)*, `updatedAt`. | Admin/Manager (`get`,`list`); Customer (`get` chính mình). Agent: `false`. Write: `false`. |
| **`/voice_call_outbox/{eventId}`** *(Mới — Transactional Outbox)* | Xem schema chi tiết tại Mục 3.2. | **DENY ALL (mọi role).** |
| **`/voice_call_audit_logs/{logId}`** *(Backend-Only Security Audit)* | `logId` (`privileged_pickup_${callId}`), `action`, `callId`, `actorUid`, `actorRole`, `overrideReason`, `previousRoutingStatus`, `ticketId`, `conversationId`, `createdAt`. | **DENY ALL (mọi role — backend-only).** |
| **`/used_customer_peer_ids/{peerId}`**, **`/used_agent_peer_ids/{peerId}`** | `peerId`, `ownerUid`, `callId` / `sessionId`, `createdAt`, **`ttlDeleteAt` (`+7 days`)**. | **DENY ALL (mọi role).** |

### 3.2. Schema Chi Tiết Transactional Outbox (`/voice_call_outbox/{eventId}`)

```typescript
export type VoiceCallOutboxEventType =
  | 'ENQUEUE_DIRECT_TIMEOUT'            // Cloud Tasks: handleDirectRoutingTimeout @ routingExpireAt
  | 'ENQUEUE_CALL_EXPIRY'               // Cloud Tasks: handleCallExpiryTimeout @ expireAt
  | 'DISPATCH_QUEUED_CALL'              // Immediate dispatch: dispatchSingleCallIfQueued
  | 'DISPATCH_AVAILABLE_AGENT'          // Immediate dispatch: dispatchCallsForNewlyAvailableAgent (có cursor pagination)
  | 'REMOVE_BUSY_AGENT_FROM_OTHER_CALLS'// Evict agent khỏi các call ringing khác khi bận / tắt trực

export type VoiceCallOutboxStatus =
  | 'pending'       // Vừa ghi cùng transaction nghiệp vụ; chưa xử lý
  | 'processing'    // Đã được 1 worker claim có lease claimExpireAt (+30s)
  | 'enqueued'      // Terminal thành công cho ENQUEUE_* (CHỈ ghi SAU KHI enqueue thành công hoặc functions/task-already-exists)
  | 'completed'     // Terminal thành công cho DISPATCH_* / REMOVE_BUSY_AGENT_*
  | 'failed'        // Lỗi tạm thời (attemptCount < maxAttempts); chờ retry tại nextAttemptAt
  | 'dead_letter'   // Hết lượt (attemptCount >= maxAttempts) hoặc lỗi payload không thể retry; bắn logger.error

export interface VoiceCallOutboxRecord {
  eventId: string                     // Deterministic ID: e.g. direct_timeout_${callId}, call_expiry_${callId},
                                      // dispatch_call_${callId}_v${routingVersion},
                                      // dispatch_agent_${agentUid}_e${availabilityEpoch}_p${pageIndex},
                                      // remove_busy_agent_${agentUid}_${triggerKey}
  eventType: VoiceCallOutboxEventType
  callId: string | null
  agentUid: string | null
  sessionId: string | null
  targetQueue: 'handleDirectRoutingTimeout' | 'handleCallExpiryTimeout' | null
  deterministicTaskId: string | null  // Format: `${sha256(eventId).slice(0,12)}_${sanitizedEventId}` (<=500 chars, [A-Za-z0-9_-])
  deliverAfterAt: Timestamp | null    // Mốc scheduleTime tuyệt đối (routingExpireAt hoặc expireAt)
  payload: Record<string, unknown>    // Ví dụ { callId } hoặc { agentUid, sessionId, cursorCallId?, phase? }
  status: VoiceCallOutboxStatus
  attemptCount: number                // Bắt đầu 0; tăng +1 mỗi lần claim vào 'processing'
  maxAttempts: number                 // Mặc định 5
  claimToken: string | null           // UUID ngẫu nhiên của worker đang giữ lease 'processing'
  claimExpireAt: Timestamp | null     // now + 30_000ms khi 'processing'; null khi rời 'processing'
  nextAttemptAt: Timestamp            // Khởi tạo = createdAt; khi failed = now + min(30_000, 2^attemptCount * 1000) + jitter
  lastError: string | null            // Chuỗi lỗi rút gọn <= 500 ký tự
  createdAt: Timestamp
  updatedAt: Timestamp
  processedAt: Timestamp | null       // Chỉ set khi đạt 'enqueued' | 'completed' | 'dead_letter'
  ttlDeleteAt: Timestamp              // Set +7 ngày từ processedAt (hoặc createdAt + 7d lúc khởi tạo, cập nhật lại khi terminal)
}
```

### 3.3. `staffContext` & `customerContext` Strict Allowlist (Phòng Chống Rò Rỉ Cho Fallback Agent)

| Context Object | Trường ĐƯỢC PHÉP (Allowlist tuyệt đối — Zod `.strict()`) | Trường BỊ CẤM TUYỆT ĐỐI (Denylist) |
| :--- | :--- | :--- |
| **`customerContext`** *(trên `/calls/{callId}`)* | `contextType` (`'ticket' \| 'conversation'`), `ticketNumber` (`string \| null`), `subject` (`string \| null`, <= 120 chars), `category`, `priority`, `ticketStatus`, `conversationChannel`, `conversationStatus` | Mọi Staff UID (`assignedAgentId`, `originalContextOwnerUid`), `isFallbackCoverage`, `internalNotes`, `comments`, `messages`, `description`, PII khách hàng |
| **`staffContext`** *(trên `/call_routing/{callId}`)* | 8 trường trên **+** `originalContextOwnerUid: string \| null` (chủ sở hữu Ticket/Conversation gốc theo quy tắc ưu tiên Primary) **+** `isFallbackCoverage: boolean` (`callHandlerUid !== null && originalContextOwnerUid !== null && callHandlerUid !== originalContextOwnerUid`) | **`internalNotes`**, toàn bộ `tickets/{id}/comments` (cả internal lẫn public), toàn bộ `conversations/{id}/messages` & chat transcript, Ticket **`description`**, mọi trường của `/customers/{customerId}` (`email`, `phone`, `company`, `tags`, `segment`, `customerStatus`, `churnedAt`, `events`), Peer IDs & tokens |

*(Cơ sở từ `firestore.rules` L46–48 & L72: Fallback Agent B không sở hữu Ticket/Customer của Agent A, nên chỉ được cấp thẻ ngữ cảnh tối thiểu để tiếp nhận cuộc gọi thoại, không thể dùng `staffContext` để vượt rào đọc ghi chú nội bộ hay hồ sơ khách hàng riêng của A.)*

---

## 4. PHÂN LOẠI ENDPOINTS & CALLABLE CONTRACTS ĐẦY ĐỦ

### 4.1. Phân Loại Kiến Trúc (4 Nhóm Tách Biệt)
- **A. HTTPS Callable Endpoints (`onCall` — 17 endpoints):** Giữ đủ 17 callable từ Stage 0.5.4, cập nhật contract Stage 0.5.5 (bên dưới).
- **B. Firestore Event Trigger (`onDocumentCreated` — 1 trigger mới):** `onVoiceCallOutboxCreated` lắng nghe `voice_call_outbox/{eventId}` → gọi `processOutboxEvent(db, eventId)`.
- **C. Cloud Tasks Delayed Handlers (`onTaskDispatched` — 2 handlers):** `handleDirectRoutingTimeout` và `handleCallExpiryTimeout` (bắt buộc `invoker: 'private'`).
- **D. Scheduled Reconciliation Job (`onSchedule` — 1 job):** `cleanupStaleVoiceCalls` (`every 1 minutes`) chạy `executeReaperPass(db)`.
- **E. Internal Core Functions (không mở HTTP — 8 hàm):**
  1. `executeReaperPass(db, nowMs?)` (10 nhánh chuẩn hóa)
  2. `processOutboxEvent(db, eventId, options?)` (Claim → External/Dispatch → Finalize)
  3. `executeDirectRoutingFallback(db, callId, nowMs?)`
  4. `executeCallExpiryCheck(db, callId, nowMs?)`
  5. `dispatchSingleCallIfQueued(db, callId, nowMs?)`
  6. `dispatchCallsForNewlyAvailableAgent(db, agentUid, sessionId, options?)` (phân trang > 20 + continuation)
  7. `evictAgentFromOtherRingingCalls(db, agentUid, activeCallId, nowMs?)` (xóa Agent bận/offline khỏi call khác)
  8. `listActiveAvailableStaffUids(db, nowMs, options?)` (đủ 6 điều kiện, phân trang 100, cap 500)

### 4.2. Hợp Đồng Chi Tiết 17 HTTPS Callable Endpoints (Cập Nhật Stage 0.5.5)

| # | Callable (`onCall`) | Roles | Input (`.strict()`) | Authorization, Transaction & Outbox Summary | Output | Mã lỗi chính (`HttpsError`) |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | `requestCustomerVoiceCall` | `customer` | `{ ticketId, customerPeerId }` XOR `{ conversationId, customerPeerId }` *(cấm `customerId`)* | Rate limit 3/m; tx đọc lại `primary` + kiểm tra 2 chiều & non-closed `linked` + quy tắc ưu tiên `primary.assignedAgentId` + kiểm `used_customer_peer_ids` + **lazy cleanup/orphan recovery toàn diện** (`calls` + `routing` + `handshakes` + dual lock) + kiểm 6 điều kiện `priorityAgent`; ghi đồng bộ `calls` + `call_routing` (`routingVersion=1`) + `call_handshakes/current` + `customer_call_status` + `used_customer_peer_ids` (`ttl=+7d`) + **outbox events (`ENQUEUE_DIRECT_TIMEOUT` nếu direct, `ENQUEUE_CALL_EXPIRY`, `DISPATCH_QUEUED_CALL` nếu queued)**. Hậu commit: inline fast-path `processOutboxEvent` (best-effort; crash đã có trigger + Reaper). | `{ callId, status, routingState, expireAtMs }` | `permission-denied`, `invalid-argument`, `not-found`, `resource-exhausted`, `failed-precondition` (`ACTIVE_CALL_EXISTS`, `PEER_ID_ALREADY_USED`, `TICKET_CLOSED`, `CONVERSATION_CLOSED`) |
| **2** | `acceptCustomerVoiceCall` | Staff | `{ callId, sessionId, agentPeerId, privilegedOverride?: boolean, overrideReason?: string(5..200) }` | Kiểm tra đủ 6 điều kiện eligibility (trừ override hợp lệ của Manager/Admin + `overrideReason`); tx: đồng bộ `calls` (`callHandlerDisplayName`) & `call_routing` (`callHandlerUid = uid`, `routingStatus='assigned'`, `eligibleAgentUids=[]`), cập nhật `agent_call_status` (`currentCallId`, `currentCounterpartCustomerUid`) & `customer_call_status` (`activeCounterpartAgentUid`), ghi `call_handshakes/current` (`attemptId` #1), auto-assign Ticket/Conv đang mở & `assignedAgentId == null` (cập nhật `lastMessageAt`, `updatedAt`, `participantUids`), ghi deterministic audit (`voice_call_assign_${callId}`, `privileged_pickup_${callId}`), **và ghi outbox `REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`**. | `{ callId, status: 'accepted', attemptId, handshakeExpireAtMs, ticketAutoAssigned }` | `permission-denied` (`CALL_NOT_ROUTED_TO_AGENT`, `PRIVILEGED_OVERRIDE_REQUIRES_MANAGER_OR_ADMIN`), `failed-precondition` (`CALL_ALREADY_ACCEPTED_OR_CLOSED`, `CALL_EXPIRED`, `AGENT_SESSION_LEASE_*`, `AGENT_ALREADY_IN_ANOTHER_CALL`) |
| **3** | `initiateAgentVoiceCall` | Staff | `{ ticketId, sessionId, agentPeerId, targetCustomerUid? }` XOR `{ conversationId, sessionId, agentPeerId, targetCustomerUid? }` *(cấm `customerId`)* | Rate limit 5/m; pre-check Auth `disabled` cho target; tx: đọc `primary` + xác minh `linked`, suy ra `derivedCustomerId` từ `primary`, **xác minh toàn bộ `targetCustomerUid` trong tx** (tồn tại, active, `role=='customer'`, `customerId===derivedCustomerId`, hoặc resolve duy nhất / ném `AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET`), lazy cleanup & orphan recovery cho cả 2 lock, khóa đồng thời `agent_call_status` + `customer_call_status` kèm con trỏ counterpart, ghi `calls` + `call_routing` (`callHandlerUid=uid`, `routingState='outbound'`) + `call_handshakes/current` + **outbox `ENQUEUE_CALL_EXPIRY` + `REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`**. | `{ callId, status: 'ringing', expireAtMs }` | `permission-denied` (`TICKET_OUT_OF_SCOPE`, `TARGET_CUSTOMER_CROSS_TENANT_MISMATCH`), `not-found` (`CUSTOMER_PORTAL_ACCOUNT_NOT_FOUND`, `TARGET_CUSTOMER_USER_NOT_FOUND`), `failed-precondition` (`AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET`, `TARGET_CUSTOMER_USER_INACTIVE`, `TARGET_USER_NOT_CUSTOMER`, `CUSTOMER_ALREADY_IN_CALL`, `AGENT_ALREADY_IN_ANOTHER_CALL`), `aborted` (`CONCURRENT_TARGET_CHANGED_RETRY`) |
| **4** | `acceptIncomingAgentVoiceCall` | `customer` | `{ callId, customerPeerId }` | Tx: xác minh `customerUid == auth.uid`, `status == 'ringing'`, `expireAt > now`, `used_customer_peer_ids` chưa dùng; đồng bộ `calls` & `call_routing` → `accepted`, `routingStatus='assigned'`, lưu `used_customer_peer_ids` (`+7d`) + `attemptId` #1. | `{ callId, status: 'accepted', attemptId, handshakeExpireAtMs }` | `permission-denied`, `not-found`, `failed-precondition` (`CALL_EXPIRED`, `PEER_ID_ALREADY_USED`) |
| **5** | `getCustomerHandshakeCredentials` | `customer` | `{ callId }` | Đọc `calls`, `call_handshakes/current`: đúng `customerUid`, `status=='accepted'`; KHÔNG trả `remotePeerId` trước `authorizeOutgoingPeerCall`. | `{ callId, attemptId, attemptNumber, attemptExpireAtMs }` | `permission-denied`, `not-found`, `failed-precondition` |
| **6** | `getAgentPeerCredentials` | Staff | `{ callId, sessionId }` | Đọc `calls`, `call_routing` (`callHandlerUid == uid`), `call_handshakes/current`, `agent_call_status` (Session Lease); KHÔNG trả `remotePeerId` trước `authorizeOutgoingPeerCall`. | `{ callId, attemptId, attemptNumber, attemptExpireAtMs }` | `permission-denied`, `not-found`, `failed-precondition` |
| **7** | `authorizeOutgoingPeerCall` | Caller | `{ callId, attemptId, callerPeerId, callerSessionId? }` | Rate limit 15/m. Tx: xác thực Firebase UID === `expectedCallerUid`, `callerPeerId === expectedCallerPeerId`, `attemptId === currentAttemptId`, `!consumedAttemptIds`, `!callerAuthorizedForCurrentAttempt` (+ Session Lease nếu Outbound Staff). Ghi `callerAuthorizedForCurrentAttempt = true` (+15s), rồi mới trả `remotePeerId`. | `{ authorized: true, callId, attemptId, remotePeerId, authorizationExpireAtMs }` | `permission-denied` (`NOT_EXPECTED_CALLER`, `CALLER_PEER_ID_MISMATCH`), `failed-precondition` (`CALLER_ALREADY_AUTHORIZED`, `ATTEMPT_ALREADY_CONSUMED`, `HANDSHAKE_EXPIRED_OR_REVOKED`) |
| **8** | `authorizeIncomingPeerConnection` | Callee | `{ callId, attemptId, callerPeerId, calleePeerId, peerConnectionId, calleeSessionId? }` | Rate limit 15/m. Tx: bắt buộc Caller đã xác thực (`CALLER_NOT_BACKEND_AUTHORIZED`), Callee UID + cặp Peer ID + anti-replay + Session Lease; đồng bộ `calls` & `call_routing` → `connecting` trước `.answer()`. | `{ authorized: true, callId, attemptId }` | `permission-denied`, `failed-precondition` (`CALLER_NOT_BACKEND_AUTHORIZED`, `HANDSHAKE_ALREADY_CLAIMED`, `ATTEMPT_ALREADY_CONSUMED`) |
| **9** | `retryVoiceCallHandshake` | Participant | `{ callId, failedAttemptId, sessionId? }` | Tx: `status=='connecting'`. Nếu còn attempt (`< 2`) & trong cửa sổ 35s → reset auth, sinh `attemptId` #2, đồng bộ `calls` & `call_routing` → `accepted`. Hết lượt → đồng bộ `failed`, scrub handshake, giải phóng có điều kiện 2 lock (+ ghi outbox `DISPATCH_AVAILABLE_AGENT` nếu Agent vẫn bật trực!). | `{ retryAllowed, status, attemptNumber?, attemptId?, attemptExpireAtMs? }` | `permission-denied`, `not-found`, `failed-precondition` |
| **10** | `confirmVoiceCallConnected` | Participant | `{ callId, sessionId?, mediaMetrics }` | Participant theo Firebase Auth; idempotent 1 lần/phía; đủ 2 phía → đồng bộ `calls` & `call_routing` → `connected`, khởi tạo `customerLastHeartbeatAt`, `agentLastHeartbeatAt`, `maxDurationAt = +2h`. | `{ callId, status, customerMediaConfirmed, agentMediaConfirmed, alreadyConfirmed }` | `permission-denied`, `invalid-argument`, `failed-precondition` |
| **11** | `pingVoiceCallHeartbeat` | Participant | `{ callId, sessionId? }` | Cập nhật độc lập `customerLastHeartbeatAt` (Customer) hoặc `agentLastHeartbeatAt` (Staff + gia hạn lease). | `{ ok: true, serverNowMs }` | `permission-denied` (`ACCOUNT_DISABLED`), `failed-precondition` |
| **12** | `rejectVoiceCall` | Staff (in) / Customer (out) | `{ callId, sessionId? }` | Inbound: lọc `eligibleAgentUids` theo đủ 6 điều kiện + loại `rejectedByAgentUids`; nếu > 0 → đồng bộ `broadcast`; nếu 0 → đồng bộ `rejected`, scrub handshake, mở lock Customer. Outbound: đồng bộ `rejected`, scrub handshake, mở 2 lock (+ outbox `DISPATCH_AVAILABLE_AGENT` nếu Agent vẫn bật trực). | `{ callId, status, fallbackBroadcasted }` | `permission-denied`, `not-found`, `failed-precondition` |
| **13** | `endVoiceCall` | Participant / Admin / Manager | `{ callId, reason?, sessionId? }` | Tx: idempotent; `durationSeconds` clamp `<= 7200s`; đồng bộ `calls` & `call_routing` → `ended`; scrub 12 trường `call_handshakes/current` (`+24h`); giải phóng có điều kiện 2 lock (`=== callId`, xóa cả counterpart pointer); ghi nguyên tử `voice_call_end_${callId}` trên Ticket & Conversation (**cập nhật `lastMessageAt` & `updatedAt` của Conversation**, giữ `unreadCount`, ghi thêm `voice_call_fallback_${callId}` `isInternal: true` nếu fallback); nếu Agent vẫn `isAcceptingCalls === true`, tăng `availabilityEpoch` & ghi outbox `DISPATCH_AVAILABLE_AGENT`. | `{ callId, status, endReason, durationSeconds, alreadyEnded }` | `permission-denied`, `not-found`, `invalid-argument` |
| **14** | `triggerDirectRoutingFallback` | `customer` | `{ callId }` | Rate limit 10/m; gọi lõi `executeDirectRoutingFallback(db, callId, Date.now())` sau khi xác minh `call.customerUid === auth.uid` và `routing.routingExpireAt <= nowMs`. | `{ callId, status, routingState, eligibleCount }` | `permission-denied`, `resource-exhausted`, `failed-precondition` (`DIRECT_ROUTING_NOT_EXPIRED_YET`) |
| **15** | `acquireAgentTabSessionLease` | Staff | `{ sessionId, activePeerId, forceTakeover?: boolean }` | Tx: kiểm tra `used_agent_peer_ids/{activePeerId}` (lưu `ttl=+7d`), chặn takeover khi `currentCallId !== null`, cấp lease 75s. | `{ acquired, conflict, leaseExpireAtMs }` | `permission-denied`, `failed-precondition` (`CANNOT_TAKEOVER_DURING_ACTIVE_CALL`, `PEER_ID_ALREADY_USED`) |
| **16** | `setAgentCallAvailability` | Staff | `{ isAcceptingCalls: boolean, sessionId }` | Tx kiểm tra lease: khi `true && currentCallId == null` tăng `availabilityEpoch`, ghi outbox **`DISPATCH_AVAILABLE_AGENT`** (`pageIndex=0`); khi `false` ghi outbox **`REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`** để rút ngay Agent khỏi các call đang ringing. Hậu commit: inline fast-path `processOutboxEvent`. | `{ isAcceptingCalls, availabilityEpoch, outboxEventId }` | `permission-denied`, `failed-precondition` (`AGENT_SESSION_LEASE_INVALID`) |
| **17** | `pingAgentHeartbeat` | Staff | `{ sessionId }` | Tx xác minh `activeSessionId === sessionId` → gia hạn `leaseExpireAt = +75s`. | `{ ok: true, leaseExpireAtMs }` | `permission-denied` (`ACCOUNT_DISABLED`), `failed-precondition` (`AGENT_SESSION_LEASE_LOST`) |

---

## 5. TRANSACTION READ/WRITE ORDERING CHI TIẾT (ALL READS BEFORE WRITES)

### 5.1. `requestCustomerVoiceCall` (Linked Validation + Precedence + Complete Orphan Cleanup + Transactional Outbox)

```typescript
// Pre-tx: requireRole(['customer']), enforceRateLimit(3/m),
//         preFetchedStaffUids = await listActiveAvailableStaffUids(db, Date.now())
const txResult = await db.runTransaction(async (tx) => {
  const nowMs = Date.now()
  const customerId = requireCustomerId(profile)
  const customerLockRef = db.collection('customer_call_status').doc(profile.uid)
  const usedPeerRef = db.collection('used_customer_peer_ids').doc(customerPeerId)
  const primaryRef = 'ticketId' in input
    ? db.collection('tickets').doc(input.ticketId)
    : db.collection('conversations').doc(input.conversationId)

  // === PHASE 1A: INITIAL READS ===
  const [primarySnap, lockSnap, usedPeerSnap] = await Promise.all([
    tx.get(primaryRef),
    tx.get(customerLockRef),
    tx.get(usedPeerRef),
  ])
  if (usedPeerSnap.exists) throw new HttpsError('failed-precondition', 'PEER_ID_ALREADY_USED')
  if (!primarySnap.exists) throw new HttpsError('not-found', 'ticketId' in input ? 'TICKET_NOT_FOUND' : 'CONVERSATION_NOT_FOUND')

  const primary = primarySnap.data() as Record<string, unknown>
  if (primary.customerId !== customerId) throw new HttpsError('permission-denied', 'CONTEXT_ACCESS_DENIED')
  if (primary.status === 'closed') throw new HttpsError('failed-precondition', 'ticketId' in input ? 'TICKET_CLOSED' : 'CONVERSATION_CLOSED')

  // === PHASE 1B: LINKED CONTEXT & OLD CALL / ORPHAN DISCOVERY READS ===
  const linkedRef = 'ticketId' in input
    ? (typeof primary.conversationId === 'string' ? db.collection('conversations').doc(primary.conversationId) : null)
    : (typeof primary.ticketId === 'string' ? db.collection('tickets').doc(primary.ticketId) : null)
  const oldCallId = lockSnap.exists ? (lockSnap.data()?.activeCallId as string | null) : null
  const lockCounterpartAgentUid = lockSnap.exists ? (lockSnap.data()?.activeCounterpartAgentUid as string | null) : null

  const oldCallRef = oldCallId ? db.collection('calls').doc(oldCallId) : null
  const oldRoutingRef = oldCallId ? db.collection('call_routing').doc(oldCallId) : null
  const oldHandshakeRef = oldCallRef ? oldCallRef.collection('call_handshakes').doc('current') : null

  const [linkedSnap, oldCallSnap, oldRoutingSnap, oldHandshakeSnap] = await Promise.all([
    linkedRef ? tx.get(linkedRef) : Promise.resolve(null),
    oldCallRef ? tx.get(oldCallRef) : Promise.resolve(null),
    oldRoutingRef ? tx.get(oldRoutingRef) : Promise.resolve(null),
    oldHandshakeRef ? tx.get(oldHandshakeRef) : Promise.resolve(null),
  ])

  // Xác định tình trạng oldCall: active / terminal / expired-waiting / orphan-missing-doc
  let cleanupMode: 'none' | 'expired_waiting' | 'orphan_missing_call' = 'none'
  let oldAgentUid: string | null = null
  if (oldCallId) {
    if (oldCallSnap?.exists) {
      const oldCall = oldCallSnap.data() as VoiceCallRecord
      const isTerminal = TERMINAL_STATUSES.includes(oldCall.status)
      const isExpiredWaiting = (oldCall.status === 'requested' || oldCall.status === 'ringing') && oldCall.expireAt.toMillis() <= nowMs
      if (!isTerminal && !isExpiredWaiting) throw new HttpsError('failed-precondition', 'ACTIVE_CALL_EXISTS')
      if (isExpiredWaiting) {
        cleanupMode = 'expired_waiting'
        oldAgentUid = (oldRoutingSnap?.data()?.callHandlerUid as string | null) ?? lockCounterpartAgentUid ?? null
      }
    } else {
      // Call doc bị mất -> BẮT BUỘC đóng orphan routing, scrub orphan handshake và truy vết Agent owner!
      cleanupMode = 'orphan_missing_call'
      oldAgentUid =
        (oldRoutingSnap?.data()?.callHandlerUid as string | null) ??
        lockCounterpartAgentUid ??
        extractStaffUidFromHandshake(oldHandshakeSnap?.data()) ??
        null
    }
  }

  // Nguồn 3 (Fallback query trong tx) nếu mất cả calls lẫn call_routing & counterpart pointer bị null
  let fallbackOldAgentRef: DocumentReference | null = null
  let fallbackOldAgentSnap: DocumentSnapshot | null = null
  if (cleanupMode !== 'none' && oldCallId && !oldAgentUid) {
    const qSnap = await tx.get(db.collection('agent_call_status').where('currentCallId', '==', oldCallId).limit(1))
    if (!qSnap.empty) {
      fallbackOldAgentRef = qSnap.docs[0].ref
      fallbackOldAgentSnap = qSnap.docs[0]
    }
  }

  // Kiểm tra 2 chiều & non-closed cho linked doc + Quy tắc ưu tiên Primary
  const validLinked = validateLinkedContext('ticketId' in input ? 'ticket' : 'conversation', primarySnap.id, customerId, linkedSnap)
  const freshPriorityAgentId =
    (primary.assignedAgentId as string | null) ?? (validLinked?.assignedAgentId as string | null) ?? null

  // === PHASE 1C: AGENT STATUS & ELIGIBILITY READS (STILL BEFORE ANY WRITE!) ===
  const oldAgentRef = oldAgentUid ? db.collection('agent_call_status').doc(oldAgentUid) : fallbackOldAgentRef
  const priorityStatusRef = freshPriorityAgentId ? db.collection('agent_call_status').doc(freshPriorityAgentId) : null
  const priorityUserRef = freshPriorityAgentId ? db.collection('users').doc(freshPriorityAgentId) : null
  // Nếu không có priorityAgent hoặc priority không ready và preFetched <= 25: re-verify in-tx!
  const verifyCandidates = preFetchedStaffUids.slice(0, MAX_TX_REVERIFY_AGENTS)

  const [oldAgentSnapDirect, priorityStatusSnap, priorityUserSnap, ...candidateSnaps] = await Promise.all([
    oldAgentUid && oldAgentRef ? tx.get(oldAgentRef) : Promise.resolve(fallbackOldAgentSnap),
    priorityStatusRef ? tx.get(priorityStatusRef) : Promise.resolve(null),
    priorityUserRef ? tx.get(priorityUserRef) : Promise.resolve(null),
    ...verifyCandidates.flatMap((uid) => [
      tx.get(db.collection('users').doc(uid)),
      tx.get(db.collection('agent_call_status').doc(uid)),
    ]),
  ])
  const oldAgentSnap = oldAgentSnapDirect
  const priorityReady = Boolean(
    freshPriorityAgentId && isEligibleStaffAgent(priorityUserSnap, priorityStatusSnap, [], nowMs),
  )
  // Tính verifiedBroadcastUids (đủ 6 điều kiện; nếu priorityReady -> direct, ngược lại -> broadcast hoặc queued)

  // === PHASE 2: ALL ATOMIC WRITES ===
  if (cleanupMode === 'expired_waiting' && oldCallRef && oldCallSnap?.exists) {
    const endStatus = (oldCallSnap.data() as VoiceCallRecord).status === 'ringing' ? 'missed' : 'expired'
    const sync = buildSynchronizedCallAndRoutingUpdate({ status: endStatus, routingStatus: 'closed', routingState: 'closed', eligibleAgentUids: [], endReason: 'timeout', endedByRole: 'system', durationSeconds: 0, nowTs: FieldValue.serverTimestamp() })
    tx.update(oldCallRef, sync.callPatch)
    if (oldRoutingRef && oldRoutingSnap?.exists) tx.update(oldRoutingRef, sync.routingPatch)
    if (oldHandshakeRef && oldHandshakeSnap?.exists) tx.update(oldHandshakeRef, buildRevokedScrubbedHandshakePatch(nowMs))
  } else if (cleanupMode === 'orphan_missing_call') {
    if (oldRoutingRef && oldRoutingSnap?.exists) {
      tx.update(oldRoutingRef, { callStatus: 'failed', routingStatus: 'closed', routingState: 'closed', eligibleAgentUids: [], endReason: 'orphan_call_doc_missing', endedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() })
    }
    if (oldHandshakeRef && oldHandshakeSnap?.exists) {
      tx.update(oldHandshakeRef, buildRevokedScrubbedHandshakePatch(nowMs))
    }
  }
  // Giải phóng Agent lock CÓ ĐIỀU KIỆN tuyệt đối (CHỈ KHI === oldCallId!)
  if (oldCallId && oldAgentRef && oldAgentSnap?.exists && oldAgentSnap.data()?.currentCallId === oldCallId) {
    tx.update(oldAgentRef, { currentCallId: null, currentCounterpartCustomerUid: null, updatedAt: FieldValue.serverTimestamp() })
  }

  // Tạo calls/{id} (0 Staff UIDs), call_routing/{id} (staffContext allowlist, routingVersion=1),
  // call_handshakes/current, customer_call_status (activeCallId=newCallId, activeCounterpartAgentUid=null),
  // used_customer_peer_ids (ttlDeleteAt=+7d)
  // VÀ ghi Transactional Outbox events cùng tx:
  //   - ENQUEUE_DIRECT_TIMEOUT (nếu routingState === 'direct', deliverAfterAt = routingExpireAt)
  //   - ENQUEUE_CALL_EXPIRY (luôn ghi, deliverAfterAt = expireAt)
  //   - DISPATCH_QUEUED_CALL (nếu initialStatus === 'requested', eventId = dispatch_call_${callId}_v1)
  return { callId, status, routingState, expireAtMs, outboxEventIds }
})

// === PHASE 3: BEST-EFFORT INLINE FAST-PATH (không làm fail callable; crash đã có Trigger + Reaper) ===
await Promise.allSettled(txResult.outboxEventIds.map((eventId) => processOutboxEvent(db, eventId)))
return { callId: txResult.callId, status: txResult.status, routingState: txResult.routingState, expireAtMs: txResult.expireAtMs }
```

### 5.2. `initiateAgentVoiceCall` (Transactional Outbound Target Auth + Dual-Lock Orphan Cleanup + Outbox)

1. **Pre-tx:** `requireRole(['admin','manager','agent'])`, rate limit 5/m, pre-resolve candidate `targetUid` (nếu có thể) để xác minh `getAuth().getUser(targetUid)` (`disabled !== true`).
2. **`READ PHASE` (ALL READS FIRST):**
   - `tx.get(primaryRef)`, `tx.get(agentStatusRef)` (kiểm Session Lease 4 điều kiện + `activePeerId === input.agentPeerId`).
   - Suy ra **`derivedCustomerId = primary.customerId`** (cấm lấy từ client); kiểm `primary.status !== 'closed'` và phạm vi Staff (`isManagerOrAdmin` hoặc Ticket/Conv thuộc scope).
   - Xác minh `linkedRef` (2 chiều + non-closed).
   - **Xác minh Target Customer trong tx:**
     - Nếu `input.targetCustomerUid` được truyền: `tx.get(users/{targetCustomerUid})` → kiểm `exists`, `isActive === true`, `role === 'customer'`, **`customerId === derivedCustomerId`** (sai → `TARGET_CUSTOMER_CROSS_TENANT_MISMATCH`).
     - Nếu bỏ trống: `tx.get(users.where('customerId','==',derivedCustomerId).where('role','==','customer').where('isActive','==',true).limit(2))` (Index #18); nếu `0` → `CUSTOMER_PORTAL_ACCOUNT_NOT_FOUND`; nếu `>= 2` → kiểm `primary.createdBy` (Ticket) hoặc `primary.participantUids` (Conv) qua `tx.get`; không duy nhất → `AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET`.
     - Đối chiếu UID vừa resolve với Auth pre-check (nếu lệch do concurrent change → `CONCURRENT_TARGET_CHANGED_RETRY`).
   - Đọc `customer_call_status/{resolvedTargetUid}`.
   - Nếu `agentStatus.currentCallId !== null` hoặc `customerLock.activeCallId !== null`: đọc đủ `oldCallSnap`, `oldRoutingSnap`, `oldHandshakeSnap` và counterpart lock (kể cả fallback query nguồn 3) cho cả 2 phía để áp dụng **Lazy Cleanup & Orphan Recovery** giống hệt Mục 5.1 (chỉ cho phép ghi đè nếu terminal, `expired_waiting`, hoặc `orphan_missing_call`; tuyệt đối từ chối nếu call cũ còn sống!).
3. **`WRITE PHASE`:**
   - Đóng/scrub mọi orphan hoặc expired-waiting call cũ và mở có điều kiện lock đối tác (`=== oldCallId`).
   - Tạo đồng bộ `calls/{id}` (0 Staff UID, `direction='agent_to_customer'`, `status='ringing'`, `routingState='outbound'`, `callHandlerDisplayName`), `call_routing/{id}` (`callHandlerUid=profile.uid`, `routingStatus='ringing'`, `routingState='outbound'`, `eligibleAgentUids=[]`, `staffContext` allowlist), `call_handshakes/current`.
   - Khóa đồng thời `agent_call_status/{profile.uid}` (`currentCallId=callId, currentCounterpartCustomerUid=resolvedTargetUid`) và `customer_call_status/{resolvedTargetUid}` (`activeCallId=callId, activeCounterpartAgentUid=profile.uid`).
   - Ghi 2 outbox events trong cùng tx: **`ENQUEUE_CALL_EXPIRY`** (`deliverAfterAt = expireAt`) và **`REMOVE_BUSY_AGENT_FROM_OTHER_CALLS`** (`triggerKey = callId`).
4. **Post-commit:** `Promise.allSettled` chạy inline fast-path `processOutboxEvent` cho cả 2 outbox events.

### 5.3. `processOutboxEvent(db, eventId)` (Claim → External/Dispatch → Finalize)

```typescript
// STEP 1 (Tx1 — Claim ngắn gọn):
//   READ: tx.get(outboxRef)
//   GUARD: nếu !exists || status in ['enqueued','completed','dead_letter'] -> return 'noop'
//          nếu status === 'processing' && claimExpireAt > now -> return 'already_claimed'
//          nếu nextAttemptAt > now -> return 'not_due_yet'
//   WRITE: status='processing', claimToken=uuid(), claimExpireAt=now+30s, attemptCount+=1, updatedAt=serverTimestamp()
//
// STEP 2 (Side effect NGOÀI Firestore transaction):
//   - Nếu eventType in ['ENQUEUE_DIRECT_TIMEOUT', 'ENQUEUE_CALL_EXPIRY']:
//       Nếu CLOUD_TASKS_EMULATOR_HOST tồn tại HOẶC FUNCTIONS_EMULATOR !== 'true':
//         Gọi getFunctions().taskQueue(targetQueue).enqueue(payload, {
//           id: deterministicTaskId,
//           scheduleTime: new Date(Math.max(Date.now(), deliverAfterAt.toMillis())),
//           dispatchDeadlineSeconds: 30,
//         })
//         Catch err: nếu err.code === 'functions/task-already-exists' -> coi là THÀNH CÔNG (idempotent)!
//                    ngược lại -> ghi nhận lỗi để chuyển 'failed'/'dead_letter' ở STEP 3.
//       Nếu FUNCTIONS_EMULATOR === 'true' && !CLOUD_TASKS_EMULATOR_HOST:
//         Không giả đánh dấu 'enqueued'; nhả claim về 'pending' + log warning (để test direct core xử lý rõ ràng).
//   - Nếu eventType === 'DISPATCH_QUEUED_CALL' -> gọi dispatchSingleCallIfQueued(db, callId)
//   - Nếu eventType === 'DISPATCH_AVAILABLE_AGENT' -> gọi dispatchCallsForNewlyAvailableAgent(db, agentUid, sessionId, payload)
//   - Nếu eventType === 'REMOVE_BUSY_AGENT_FROM_OTHER_CALLS' -> gọi evictAgentFromOtherRingingCalls(db, agentUid, callId)
//
// STEP 3 (Tx2 — Finalize):
//   READ: tx.get(outboxRef)
//   GUARD: chỉ cập nhật nếu outbox.claimToken === myClaimToken && status === 'processing'
//   WRITE:
//     - Thành công: status = isEnqueueType ? 'enqueued' : 'completed', processedAt=serverTimestamp(),
//                   claimToken=null, claimExpireAt=null, lastError=null, ttlDeleteAt=+7d
//     - Thất bại:   nextStatus = attemptCount >= maxAttempts ? 'dead_letter' : 'failed',
//                   lastError=truncate(err), claimToken=null, claimExpireAt=null,
//                   nextAttemptAt = now + min(30_000, (2 ** attemptCount) * 1000) + randomJitter(0..500),
//                   processedAt = nextStatus === 'dead_letter' ? serverTimestamp() : null
```

---

## 6. TASK LIFECYCLE, TRANSACTIONAL OUTBOX, RETRY & IDEMPOTENCY

### 6.1. Chu Trình Sống Của Tác Vụ Hẹn Giờ (15s Direct Fallback & 45s Call Expiry)

```mermaid
flowchart LR
  TX["Callable Tx Commit (calls + call_routing + outbox:pending)"] --> FAST["Layer A: Inline Fast-Path processOutboxEvent()"]
  TX --> TRIG["Layer B: Firestore Trigger onVoiceCallOutboxCreated"]
  FAST -->|"Error / Crash"| REAP["Layer C: Reaper Branch 10a/10b (failed / stale processing)"]
  TRIG -->|"Claim + Enqueue"| CT["Cloud Tasks Queue (SHA-256 Task ID + Absolute scheduleTime)"]
  FAST -->|"Claim + Enqueue"| CT
  REAP -->|"Retry <= 5"| CT
  CT -->|"HTTP 409 functions/task-already-exists"| IDEM["Idempotent Success (outbox -> enqueued)"]
  CT -->|"Best-effort delivery >= scheduleTime"| HAND["onTaskDispatched Handler (invoker: private)"]
  HAND -->|"ACID Tx Recheck"| CORE["executeDirectRoutingFallback / executeCallExpiryCheck"]
  CORE -->|"Call đã accept/end hoặc chưa tới hạn"| NOOP["Clean NO-OP"]
  CORE -->|"Đúng trạng thái & quá hạn"| MUT["Cập nhật đồng bộ calls + call_routing"]
```

### 6.2. Các Cam Kết Kỹ Thuật & Giới Hạn Trung Thực
1. **Không mất sự kiện khi crash sau commit:** Outbox nằm cùng transaction với `calls`/`call_routing`; nếu callable sập ngay sau commit, `onVoiceCallOutboxCreated` kích hoạt qua Eventarc trong vài giây để enqueue mà **không phụ thuộc Scheduler 1 phút**.
2. **Idempotency hai lớp:**
   - Lớp Enqueue: `deterministicTaskId` (prefix SHA-256 12 hex tránh hot-spotting theo đúng tài liệu `functions-api.d.ts` L66–75) + xử lý `functions/task-already-exists` như thành công.
   - Lớp Execution: `onTaskDispatched` (`retryConfig: { maxAttempts: 3, minBackoffSeconds: 2 }`, `rateLimits: { maxConcurrentDispatches: 50 }`, `invoker: 'private'`) chạy ACID transaction kiểm tra lại trạng thái hiện tại & mốc thời gian (`routingExpireAt <= nowMs` / `expireAt <= nowMs`); mọi delivery sớm (như trên Cloud Tasks Emulator), delivery lặp, hoặc call đã được accept/end sớm đều **no-op sạch sẽ**.
3. **Giới hạn thời gian (KHÔNG hứa sai):** Cloud Tasks `scheduleTime` là *earliest eligible attempt time* (scheduled delivery best-effort), chịu ảnh hưởng của cold start Cloud Run, queue ramp-up, rate limit và độ trễ Eventarc nếu chạy qua fallback trigger. Do đó, hệ thống không tuyên bố handler chạy chính xác ở giây thứ 15.000; thay vào đó kết hợp **Cloud Tasks + Client fast-path `triggerDirectRoutingFallback` (t=15s) + Reaper Branch 2** làm lưới bảo vệ nhiều tầng.
4. **Chiến lược Kiểm Thử Emulator vs Production (Trung Thực):**
   - **Tầng 1 — Core Logic Deterministic Tests (Firestore Emulator):** Gọi trực tiếp `executeDirectRoutingFallback(db, callId, simNow)`, `executeCallExpiryCheck(db, callId, simNow)`, `processOutboxEvent(db, eventId)`, `executeReaperPass(db, simNow)` để xác minh chính xác các mốc 15s, 20s, 45s, 60s, 7200s, 24h, 7d mà không phụ thuộc đồng hồ thật.
   - **Tầng 2 — Cloud Tasks Emulator Integration Tests (`firebase emulators:exec --only auth,firestore,functions,tasks`):** Bật `tasks` emulator (port `9499` trong `firebase.json`, biến `CLOUD_TASKS_EMULATOR_HOST=127.0.0.1:9499`) để kiểm thử đường dây thật `outbox → taskQueue().enqueue() → HTTP 409 task-already-exists → onTaskDispatched`.
   - **Giới hạn bắt buộc nêu rõ:** Cloud Tasks Emulator **không mô phỏng chính xác delay `scheduleTime`** (thường dispatch ngay lập tức — cũng là cơ hội kiểm chứng guard `routingExpireAt <= nowMs` no-op an toàn!), không kiểm tra IAM Production (`roles/cloudtasks.enqueuer`, `roles/run.invoker`, `roles/iam.serviceAccountUser`) và không tái hiện chính xác retry backoff / rate-limit Production.

---

## 7. STATE MACHINE, PROJECTION INVARIANTS & EXHAUSTIVE WRITER REGISTRY

### 7.1. Ma Trận Bất Biến Canonical (`calls`) ↔ Staff Projection (`call_routing`)

**Nguồn sự thật nghiệp vụ (Canonical):** `/calls/{callId}` (`status`, timestamps, `durationSeconds`, `endReason`).  
**Bản chiếu phục vụ Staff (Projection):** `/call_routing/{callId}` (`callStatus`, `routingStatus`, `routingState`, timestamps, `durationSeconds`, `endReason`).

| `calls.status` (Canonical) | `call_routing.callStatus` | `call_routing.routingStatus` | `call_routing.routingState` | `call_routing.callHandlerUid` | `call_routing.eligibleAgentUids` | Bất biến Timestamps & Fields đồng bộ |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `requested` | `'requested'` | `'queued'` | `'queued'` | `null` | **`[]` (BẮT BUỘC rỗng)** | `expireAt != null`, `routingExpireAt == null`, `acceptedAt == null`, `endedAt == null` |
| `ringing` *(In direct)* | `'ringing'` | `'ringing'` | `'direct'` | `null` | `[priorityAgentId]` *(len = 1)* | `expireAt != null`, `routingExpireAt != null` (`<= expireAt`), `acceptedAt == null` |
| `ringing` *(In broadcast)* | `'ringing'` | `'ringing'` | `'broadcast'` | `null` | **Non-empty (`1..500`)** | `expireAt != null`, `routingExpireAt == null`, `acceptedAt == null` |
| `ringing` *(Outbound)* | `'ringing'` | `'ringing'` | `'outbound'` | `agentUid` *(non-null)* | `[]` | `expireAt != null`, `routingExpireAt == null`, `acceptedAt == null` |
| `accepted` | `'accepted'` | `'assigned'` | `'assigned'` | `agentUid` *(non-null)* | `[]` | `acceptedAt != null`, `handshakeExpireAt != null`, `endedAt == null` |
| `connecting` | `'connecting'` | `'assigned'` | `'assigned'` | `agentUid` *(non-null)* | `[]` | `acceptedAt != null`, `connectingStartedAt != null`, `endedAt == null` |
| `connected` | `'connected'` | `'assigned'` | `'assigned'` | `agentUid` *(non-null)* | `[]` | `connectedAt != null`, `maxDurationAt != null`, `customerLastHeartbeatAt != null`, `agentLastHeartbeatAt != null` |
| `rejected` | `'rejected'` | `'closed'` | `'closed'` | `null` *(in)* / `agentUid` *(out)* | `[]` | `endedAt != null`, `endReason != null`, `durationSeconds === 0` |
| `missed` | `'missed'` | `'closed'` | `'closed'` | `null` *(in)* / `agentUid` *(out)* | `[]` | `endedAt != null`, `endReason === 'timeout'`, `durationSeconds === 0` |
| `expired` | `'expired'` | `'closed'` | `'closed'` | `null` | `[]` | `endedAt != null`, `endReason === 'timeout'`, `durationSeconds === 0` |
| `failed` | `'failed'` | `'closed'` | `'closed'` | `agentUid \| null` | `[]` | `endedAt != null`, `endReason != null`, `durationSeconds === 0` |
| `ended` | `'ended'` | `'closed'` | `'closed'` | `agentUid \| null` | `[]` | `endedAt != null`, `endReason != null`, `0 <= durationSeconds <= 7200` |

**Các bất biến đồng bộ bắt buộc trong mọi transaction:**
1. `calls.status === call_routing.callStatus`
2. `calls.routingState === call_routing.routingState`
3. `calls.expireAt`, `calls.routingExpireAt`, `calls.acceptedAt`, `calls.connectedAt`, `calls.endedAt`, `calls.durationSeconds`, `calls.endReason`, `calls.callHandlerDisplayName` khớp chính xác với trường tương ứng trên `call_routing`.
4. **Không bao giờ tồn tại** bản ghi `routingStatus === 'ringing' && routingState in ['direct','broadcast'] && eligibleAgentUids.length === 0`.
5. `getStats()` giữ nguyên chuẩn Stage 0.5.3/0.5.4 (đối chiếu 2 mẫu cách 1500ms theo từng `report.id` của `inbound-rtp` audio; hiệu chỉnh thực nghiệm ngưỡng ở Stage 4).

### 7.2. Danh Sách Toàn Bộ Writers Bắt Buộc Cập Nhật Đồng Bộ Cả `calls` & `call_routing`

| Nhóm | Thành phần cụ thể (bắt buộc gọi `buildSynchronizedCallAndRoutingUpdate`) |
| :--- | :--- |
| **HTTPS Callables (10/17)** | `requestCustomerVoiceCall`, `acceptCustomerVoiceCall`, `initiateAgentVoiceCall`, `acceptIncomingAgentVoiceCall`, `authorizeIncomingPeerConnection` (`accepted → connecting`), `retryVoiceCallHandshake` (`connecting → accepted` hoặc `failed`), `confirmVoiceCallConnected` (`connecting → connected`), `rejectVoiceCall`, `endVoiceCall`, `triggerDirectRoutingFallback` |
| **Cloud Tasks Handlers (2/2)** | `handleDirectRoutingTimeout` (qua `executeDirectRoutingFallback`), `handleCallExpiryTimeout` (qua `executeCallExpiryCheck`) |
| **Outbox Consumers (3/3)** | `dispatchSingleCallIfQueued`, `dispatchCallsForNewlyAvailableAgent` (pha `queued → ringing`), `evictAgentFromOtherRingingCalls` (khi `remaining.length === 0` chuyển `direct → broadcast` hoặc `ringing → requested/queued`) |
| **Reaper Branches (7/10)** | **Branch 1** (`queued → ringing`), **Branch 2** (`direct → broadcast/queued`), **Branch 3a** (`requested/ringing → expired/missed`) & **Branch 3b** (orphan `call_routing` khi `calls` mất), **Branch 4** (`accepted/connecting → failed`), **Branch 5** (Customer stale `→ ended`), **Branch 6** (Agent stale `→ ended`), **Branch 7** (Max 2h `→ ended`) |
| **Không đổi trạng thái call (chỉ cập nhật 1 miền riêng)** | `getCustomerHandshakeCredentials`, `getAgentPeerCredentials` (read-only), `authorizeOutgoingPeerCall` (chỉ `call_handshakes/current`), `pingVoiceCallHeartbeat` (chỉ timestamps heartbeat trên `calls` + lease trên `agent_call_status`), `acquireAgentTabSessionLease`, `setAgentCallAvailability`, `pingAgentHeartbeat` (`agent_call_status` + outbox), Reaper **Branch 8** (leases), **Branch 9** (handshakes + peer receipts delete), **Branch 10** (outbox retry/reclaim/cleanup) |

### 7.3. Reaper 10 Nhánh Tuần Tự (`executeReaperPass(db, nowMs?)`)

Tất cả nhánh đều phân trang `forEachPaginatedDoc` (`BATCH_SIZE = 50`, `startAfter`), tuân thủ `ALL READS BEFORE WRITES`, đọc `call_routing` & con trỏ counterpart, giải phóng có điều kiện 2 lock (`=== callId`), đếm riêng `skippedNoOp`, và `catch (err)` ghi `logger.error('voice_call_reaper_doc_failed', { branch, docId, error })`:

| Branch | Query mục tiêu (Index) | Hành động Transaction & Bộ đếm Summary |
| :---: | :--- | :--- |
| **Branch 1** | `call_routing`: `routingStatus=='queued' && expireAt > now` *(Index #4)* | Short-circuit nếu 0 Staff hợp lệ; kiểm đủ 6 điều kiện + loại `rejectedByAgentUids`; **nếu `nextEligible.length === 0` giữ nguyên `requested`/`queued` (`skippedNoOp++`)**; nếu `> 0` đẩy đồng bộ `requested → ringing` (`broadcast`) → `queuedDispatched` |
| **Branch 2** | `call_routing`: `routingStatus=='ringing' && routingState=='direct' && routingExpireAt <= now` *(Index #3)* | Gọi `executeDirectRoutingFallback`: `nextEligible > 0` → `broadcast` (`fallbackBroadcasted`); `0` → đồng bộ `requested`/`queued`, `eligibleAgentUids=[]` (`fallbackRequeued`) |
| **Branch 3a** | `calls`: `status in ['requested','ringing'] && expireAt <= now` *(Index #7)* | Gọi `executeCallExpiryCheck`: đồng bộ `expired`/`missed`, scrub 12 trường `call_handshakes/current` (`+24h`), mở có điều kiện 2 lock → `expiredOrMissed` |
| **Branch 3b** | `call_routing`: `routingStatus in ['queued','ringing'] && expireAt <= now` *(Tái sử dụng Index #4)* | Quét orphan `call_routing` có `!callSnap.exists`: đóng routing (`orphan_call_doc_missing`), scrub handshake, mở có điều kiện 2 lock (kể cả fallback query nguồn 3) → `orphanRoutingsClosed` |
| **Branch 4** | `calls`: `status in ['accepted','connecting'] && handshakeExpireAt <= now` *(Index #8)* | Hết hạn 20s handshake: đồng bộ `failed` (`connection_timeout`, `duration=0`), scrub handshake, mở có điều kiện 2 lock → `handshakeTimedOut` |
| **Branch 5** | `calls`: `status=='connected' && customerLastHeartbeatAt <= now - 60s` *(Index #9)* | Customer mất mạng: đồng bộ `ended` (`network_interrupted`), `duration = calc(connectedAt, min(cHb, aHb), 7200)`, scrub handshake, mở 2 lock, ghi audit nguyên tử Ticket & Conversation (`lastMessageAt`, `updatedAt`) → `connectedCustomerStaleEnded` |
| **Branch 6** | `calls`: `status=='connected' && agentLastHeartbeatAt <= now - 60s` *(Index #10)* | Agent mất mạng: tương tự Branch 5 → `connectedAgentStaleEnded` |
| **Branch 7** | `calls`: `status=='connected' && maxDurationAt <= now` *(Index #11)* | Chạm trần 2 giờ: đồng bộ `ended` (`max_duration_exceeded`, `anchorEnd = maxDurationAt`, clamp `<= 7200s`), scrub handshake, mở 2 lock, ghi audit nguyên tử → `connectedMaxDurationEnded` |
| **Branch 8** | `agent_call_status`: `currentCallId==null && leaseExpireAt <= now` *(Index #13)* | Xóa `activeSessionId=null, activePeerId=null, leaseExpireAt=null` (giữ `isAcceptingCalls`) → `staleLeasesCleared` |
| **Branch 9** | **9a:** `collectionGroup('call_handshakes')`: `isRevoked==true && ttlDeleteAt <= now` *(Index #14)*; **9b/9c:** `used_customer_peer_ids` & `used_agent_peer_ids`: `ttlDeleteAt <= now` *(single-field)* | Xóa vật lý `tx.delete(doc.ref)` kể cả khi parent `calls/{id}` đã bị xóa trước → `handshakesDeleted`, `peerIdReceiptsDeleted` |
| **Branch 10** | **10a:** `voice_call_outbox`: `status in ['pending','failed'] && nextAttemptAt <= now` *(Index #15)*; **10b:** `status=='processing' && claimExpireAt <= now` *(Index #16)*; **10c:** `status in ['enqueued','completed','dead_letter'] && ttlDeleteAt <= now` *(Index #17)* | **10a/10b:** gọi `processOutboxEvent(db, doc.id)` để retry/reclaim → `outboxRetried`, `outboxReclaimed`; **10c:** xóa vật lý outbox terminal quá 7 ngày → `outboxDeleted` |

---

## 8. FIRESTORE SECURITY RULES, INDEX MANIFEST CUỐI CÙNG, TTL & IAM CHECKLIST

### 8.1. Firestore Security Rules Hoàn Chỉnh (Đề Xuất Cho Stage 1 — Chưa Sửa File Thực Tế)

```javascript
    function userCustomerId() {
      return get(userProfilePath(request.auth.uid)).data.customerId;
    }

    // TIER 1: Canonical Call Doc (Customer-Safe — Chính sách theo Customer UID, ZERO Staff UID!)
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

      // TIER 3: Handshake Secrets (DENY ALL kể cả Admin)
      match /call_handshakes/{docId} {
        allow read, write: if false;
      }
    }

    // TIER 2: Staff-Only Materialized Projection & Queue (Customer DENY ALL; dùng callHandlerUid!)
    match /call_routing/{callId} {
      allow get: if isAdmin() || isManager()
        || (isAgent() && (
          resource.data.callHandlerUid == request.auth.uid
          || (resource.data.routingStatus == 'ringing' && request.auth.uid in resource.data.eligibleAgentUids)
        ));
      allow list: if isAdmin() || isManager()
        || (isAgent() && (
          resource.data.callHandlerUid == request.auth.uid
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

    // Backend-Only Collections (DENY ALL mọi role kể cả Admin)
    match /voice_call_outbox/{eventId} { allow read, write: if false; }
    match /voice_call_audit_logs/{logId} { allow read, write: if false; }
    match /used_customer_peer_ids/{peerId} { allow read, write: if false; }
    match /used_agent_peer_ids/{peerId} { allow read, write: if false; }
```

### 8.2. Index Manifest Cuối Cùng (Đối Chiếu 1-1 Từng Query)

- **Giữ nguyên 100% 14 Composite Indexes hiện có trong `firestore.indexes.json` (`PASS – VERIFIED`):** `conversations` (4), `messages` (1), `tickets` (9). **KHÔNG SỬA, KHÔNG XÓA.**
- **Bổ sung chính xác 18 Composite Indexes mới (tổng 32 composite indexes):**

| # | Collection / Group | Scope | Fields | Query Chính Xác Sử Dụng |
| :---: | :--- | :--- | :--- | :--- |
| **1** | `call_routing` | `COLLECTION` | `eligibleAgentUids (CONTAINS)`, `routingStatus (ASC)`, `createdAt (DESC)` | Agent incoming queue & `evictAgentFromOtherRingingCalls`: `where('eligibleAgentUids','array-contains',uid).where('routingStatus','==','ringing').orderBy('createdAt','desc')` |
| **2** | `call_routing` | `COLLECTION` | `callHandlerUid (ASC)`, `callStatus (ASC)`, `updatedAt (DESC)` | Agent active/assigned calls: `where('callHandlerUid','==',uid).where('callStatus','in',[...]).orderBy('updatedAt','desc')` |
| **3** | `call_routing` | `COLLECTION` | `routingStatus (ASC)`, `routingState (ASC)`, `routingExpireAt (ASC)` | Reaper Branch 2: `where('routingStatus','==','ringing').where('routingState','==','direct').where('routingExpireAt','<=',now).orderBy('routingExpireAt','asc')` |
| **4** | `call_routing` | `COLLECTION` | `routingStatus (ASC)`, `expireAt (ASC)` | `dispatchCallsForNewlyAvailableAgent` (Phase A), Reaper Branch 1 (`=='queued' && > now`), **và Reaper Branch 3b** (`in ['queued','ringing'] && <= now`) |
| **5** | `call_routing` | `COLLECTION` | `routingStatus (ASC)`, `routingState (ASC)`, `expireAt (ASC)` | `dispatchCallsForNewlyAvailableAgent` (Phase B): `where('routingStatus','==','ringing').where('routingState','==','broadcast').where('expireAt','>',now).orderBy('expireAt','asc')` |
| **6** | `calls` | `COLLECTION` | `customerUid (ASC)`, `customerId (ASC)`, `status (ASC)`, `createdAt (DESC)` | Customer Portal active calls: `where('customerUid','==',uid).where('customerId','==',cid).where('status','in',[...]).orderBy('createdAt','desc')` |
| **7** | `calls` | `COLLECTION` | `status (ASC)`, `expireAt (ASC)` | Reaper Branch 3a: `where('status','in',['requested','ringing']).where('expireAt','<=',now).orderBy('expireAt','asc')` |
| **8** | `calls` | `COLLECTION` | `status (ASC)`, `handshakeExpireAt (ASC)` | Reaper Branch 4: `where('status','in',['accepted','connecting']).where('handshakeExpireAt','<=',now).orderBy('handshakeExpireAt','asc')` |
| **9** | `calls` | `COLLECTION` | `status (ASC)`, `customerLastHeartbeatAt (ASC)` | Reaper Branch 5: `where('status','==','connected').where('customerLastHeartbeatAt','<=',cutoff).orderBy('customerLastHeartbeatAt','asc')` |
| **10** | `calls` | `COLLECTION` | `status (ASC)`, `agentLastHeartbeatAt (ASC)` | Reaper Branch 6: `where('status','==','connected').where('agentLastHeartbeatAt','<=',cutoff).orderBy('agentLastHeartbeatAt','asc')` |
| **11** | `calls` | `COLLECTION` | `status (ASC)`, `maxDurationAt (ASC)` | Reaper Branch 7: `where('status','==','connected').where('maxDurationAt','<=',now).orderBy('maxDurationAt','asc')` |
| **12** | `agent_call_status` | `COLLECTION` | `isAcceptingCalls (ASC)`, `currentCallId (ASC)`, `leaseExpireAt (DESC)` | `listActiveAvailableStaffUids`: `where('isAcceptingCalls','==',true).where('currentCallId','==',null).where('leaseExpireAt','>',now).orderBy('leaseExpireAt','desc')` |
| **13** | `agent_call_status` | `COLLECTION` | `currentCallId (ASC)`, `leaseExpireAt (ASC)` | Reaper Branch 8: `where('currentCallId','==',null).where('leaseExpireAt','<=',now).orderBy('leaseExpireAt','asc')` |
| **14** | `call_handshakes` | `COLLECTION_GROUP` | `isRevoked (ASC)`, `ttlDeleteAt (ASC)` | Reaper Branch 9a: `collectionGroup('call_handshakes').where('isRevoked','==',true).where('ttlDeleteAt','<=',now).orderBy('ttlDeleteAt','asc')` |
| **15** | **`voice_call_outbox`** | `COLLECTION` | `status (ASC)`, `nextAttemptAt (ASC)` | Reaper Branch 10a: `where('status','in',['pending','failed']).where('nextAttemptAt','<=',now).orderBy('nextAttemptAt','asc')` |
| **16** | **`voice_call_outbox`** | `COLLECTION` | `status (ASC)`, `claimExpireAt (ASC)` | Reaper Branch 10b: `where('status','==','processing').where('claimExpireAt','<=',now).orderBy('claimExpireAt','asc')` |
| **17** | **`voice_call_outbox`** | `COLLECTION` | `status (ASC)`, `ttlDeleteAt (ASC)` | Reaper Branch 10c: `where('status','in',['enqueued','completed','dead_letter']).where('ttlDeleteAt','<=',now).orderBy('ttlDeleteAt','asc')` |
| **18** | **`users`** | `COLLECTION` | `customerId (ASC)`, `role (ASC)`, `isActive (ASC)` | `initiateAgentVoiceCall` (truy vấn trong tx khi bỏ trống `targetCustomerUid`): `where('customerId','==',cid).where('role','==','customer').where('isActive','==',true).limit(2)` |

*(Các truy vấn chỉ cần **Single-Field Automatic Index** của Firestore — KHÔNG tạo composite index thừa: `used_customer_peer_ids.ttlDeleteAt <= now`, `used_agent_peer_ids.ttlDeleteAt <= now`, `agent_call_status.currentCallId == oldCallId`, `customer_call_status.activeCallId == oldCallId`.)*

### 8.3. Bảng Chính Sách Retention & Firestore TTL Chính Xác

> **Định nghĩa chuẩn từ tài liệu chính thức Google Cloud Firestore TTL:** `ttlDeleteAt` là mốc sớm nhất một document đủ điều kiện bị xóa nền bất đồng bộ. Theo tài liệu chính thức, dữ liệu **thường được xóa trong vòng 24 giờ** sau mốc hết hạn (best-effort, không tức thời, không có SLA đúng giờ; document quá hạn vẫn đọc/query được cho đến khi tiến trình nền xóa xong). **Rút lại hoàn toàn con số "72 giờ" không có căn cứ ở Stage 0.5.4.**

| Collection / Group | Trường TTL | Thời hạn lưu giữ (`ttlDeleteAt`) | Xóa chủ động bằng Reaper? | Cấu hình GCP TTL Policy |
| :--- | :--- | :--- | :--- | :--- |
| `calls` | `ttlDeleteAt` | `+90 days` từ lúc terminal | Không | Bắt buộc ở Production |
| `call_routing` | `ttlDeleteAt` | `+90 days` (đồng bộ với `calls`) | Không | Bắt buộc ở Production |
| `collectionGroup('call_handshakes')` | `ttlDeleteAt` | `+24 hours` sau revoke/end | **CÓ (Reaper Branch 9a)** | Bắt buộc (defense-in-depth) |
| `used_customer_peer_ids` | `ttlDeleteAt` | **`+7 days`** từ lúc tạo *(vượt xa vòng đời call tối đa ~2.1 giờ, chống replay Peer ID)* | **CÓ (Reaper Branch 9b)** | Bắt buộc ở Production |
| `used_agent_peer_ids` | `ttlDeleteAt` | **`+7 days`** từ lúc cấp session lease | **CÓ (Reaper Branch 9c)** | Bắt buộc ở Production |
| `voice_call_outbox` | `ttlDeleteAt` | **`+7 days`** sau khi terminal (`enqueued`/`completed`/`dead_letter`) | **CÓ (Reaper Branch 10c)** | Bắt buộc ở Production |
| `voice_call_audit_logs` | *(Không TTL ngắn hạn)* | Giữ phục vụ kiểm toán bảo mật (chính sách lưu trữ/archive riêng nếu cần tuân thủ) | Không | Tùy chọn tuân thủ (>= 365d) |

### 8.4. Production IAM Checklist (Cloud Tasks, Gen 2 Cloud Run, Scheduler & Eventarc)

| Định danh (Principal / Service Account) | Quyền IAM bắt buộc | Phạm vi & Lý do kỹ thuật |
| :--- | :--- | :--- |
| **1. Enqueuer Service Account** *(Runtime SA của Callables, `onVoiceCallOutboxCreated`, `cleanupStaleVoiceCalls`; khuyến nghị SA riêng tối thiểu quyền thay vì default compute SA)* | `roles/cloudtasks.enqueuer`<br/>`roles/iam.serviceAccountUser` *(trên Task OIDC SA)*<br/>`roles/datastore.user` | Đẩy task vào queue `handleDirectRoutingTimeout` & `handleCallExpiryTimeout`; `iam.serviceAccountUser` bắt buộc để đính `httpRequest.oidcToken.serviceAccountEmail` (xác minh tại `functions-api-client-internal.js` L295). |
| **2. Task OIDC Service Account** *(SA gắn trong OIDC token của Cloud Tasks HTTP request)* | `roles/run.invoker`<br/>`roles/cloudfunctions.invoker` | Cloud Functions v2 chạy trên Cloud Run; bắt buộc `roles/run.invoker` trên 2 service `handleDirectRoutingTimeout` và `handleCallExpiryTimeout`. Đặt **`invoker: 'private'`** trên `onTaskDispatched` (cấm tuyệt đối `'public'`). |
| **3. Cloud Tasks Service Agent** (`service-PROJECT_NUMBER@gcp-sa-cloudtasks.iam.gserviceaccount.com`) | `roles/cloudtasks.serviceAgent` | Bật `cloudtasks.googleapis.com`; cấp phép GCP tạo OIDC token thay mặt Task SA khi dispatch. |
| **4. Cloud Scheduler Service Agent & OIDC SA** | `roles/cloudscheduler.serviceAgent`<br/>`roles/run.invoker` *(trên `cleanupStaleVoiceCalls`)* | Kích hoạt job `cleanupStaleVoiceCalls` mỗi phút an toàn qua OIDC. |
| **5. Eventarc / Firestore Trigger SA** (`onVoiceCallOutboxCreated`) | `roles/eventarc.eventReceiver`<br/>`roles/run.invoker` *(trên `onVoiceCallOutboxCreated`)* | Bật `eventarc.googleapis.com`; kích hoạt consumer ngay khi `voice_call_outbox/{eventId}` được tạo. |

---

## 9. TEST PLAN ĐẦY ĐỦ (75 DISCRETE TEST CASES / 63 NHÓM `TC-01` → `TC-63`)

*(Phân tầng: **U** Unit, **R** Rules Emulator, **E** Firestore/Functions Emulator, **ET** Cloud Tasks Emulator `--only tasks`, **B** Browser/Hook, **W** Live WebRTC 2 trình duyệt, **P** Production/GCP Console)*

### 9.1. 10 Test Cases Mới Của Stage 0.5.5 (`TC-54` → `TC-63`)

| Mã TC | Tên kịch bản | Tầng | Kịch bản kiểm thử & Khẳng định (Assertions) |
| :---: | :--- | :---: | :--- |
| **`TC-54`** | **Outbox failure, retry, `task-already-exists` & dead-letter** | E | (a) Giả lập lỗi enqueue ở inline fast-path → outbox ở `'failed'` (**KHÔNG** `'enqueued'`), `attemptCount=1`, `nextAttemptAt` > now, `lastError != null`; (b) Retry qua `processOutboxEvent` / Reaper Branch 10a thành công → `'enqueued'`, `processedAt != null`; (c) Trùng `deterministicTaskId` trả `functions/task-already-exists` → chuyển `'enqueued'` idempotent; (d) Lỗi 5 lần liên tiếp → `'dead_letter'` + `logger.error`; (e) Outbox treo `'processing'` quá `claimExpireAt` được Branch 10b reclaim. |
| **`TC-55`** | **Cloud Tasks Emulator integration** | ET | Chạy `--only auth,firestore,functions,tasks` (`CLOUD_TASKS_EMULATOR_HOST=127.0.0.1:9499`): xác minh `taskQueue().enqueue()` thực thi qua Tasks Emulator, gửi payload tới `handleDirectRoutingTimeout` & `handleCallExpiryTimeout`, xác minh HTTP 409 `functions/task-already-exists` khi enqueue trùng ID, và xác minh nếu Tasks Emulator bắn sớm trước `routingExpireAt` thì tx recheck trả no-op sạch sẽ. *(Ghi rõ: KHÔNG đại diện cho delay/IAM/backoff Production.)* |
| **`TC-56`** | **Stale Agent eligibility (đủ 6 điều kiện)** | E | Trên tất cả các đường dispatch (`requestCustomerVoiceCall`, `dispatchSingleCallIfQueued`, `dispatchCallsForNewlyAvailableAgent`, `executeDirectRoutingFallback`, `rejectVoiceCall`, Reaper Branch 1 & 2): xác nhận từ chối mọi Agent vi phạm 1 trong 6 điều kiện (`users.isActive=false`, `role='customer'`, `isAcceptingCalls=false`, `currentCallId!=null`, `leaseExpireAt<=now`, hoặc nằm trong `rejectedByAgentUids`). |
| **`TC-57`** | **No-eligible Reaper Branch 1, Pagination > 20, Cap 500 & Busy-Agent Eviction Race** | E | (a) Reaper Branch 1 khi 0 Agent đủ điều kiện → call giữ nguyên `requested`/`queued`, `eligibleAgentUids=[]`, `skippedNoOp++` (KHÔNG chuyển `ringing`); (b) 25 queued + 25 broadcast call chờ khi Agent A bật trực → pagination/continuation xử lý trọn vẹn vượt mốc 20; (c) Agent A nhận Call #1 khi đang thuộc `eligibleAgentUids` của Call #2 & #3 → `REMOVE_BUSY_AGENT_FROM_OTHER_CALLS` loại A khỏi Call #2/#3 (nếu A là người cuối cùng → fallback hoặc đưa về `requested`/`queued`); (d) Chạy đồng thời tạo call + Agent online + Agent busy + broadcast (race stress test). |
| **`TC-58`** | **Outbound target customer auth & cross-tenant block** | E | (a) `targetCustomerUid` thuộc tổ chức `customerId` khác → `permission-denied` (`TARGET_CUSTOMER_CROSS_TENANT_MISMATCH`); (b) `targetCustomerUid` bị disable hoặc `role='agent'` → `failed-precondition`; (c) Client gửi thêm `customerId` → `invalid-argument`; (d) Tổ chức có 2 Portal accounts, Ticket do Staff tạo, không truyền `targetCustomerUid` → `AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET`; (e) TOCTOU: đổi `customerId` hoặc disable `targetCustomerUid` ngay trước commit tx → bị chặn trong tx. |
| **`TC-59`** | **Orphan recovery (missing `calls` & missing both `calls`+`call_routing`)** | E | (a) Xóa `calls/{old}` giữ lại `call_routing/{old}` & `call_handshakes/current` → lazy cleanup VÀ Reaper Branch 3b đóng `call_routing` (`orphan_call_doc_missing`), revoke/scrub 12 trường `call_handshakes/current`, giải phóng lock đối tác khi `=== old`; (b) Xóa CẢ `calls/{old}` lẫn `call_routing/{old}` → vẫn tìm và giải phóng Agent lock cũ qua `activeCounterpartAgentUid` (và fallback query nguồn 3 `currentCallId==old`), đồng thời KHÔNG chạm vào lock nếu Agent đã chuyển sang `'call-NEW'`. |
| **`TC-60`** | **Projection invariant & zero drift (`calls` vs `call_routing`)** | U/E | Xác minh sau MỌI chuyển trạng thái qua đủ 10 callable mutation, 2 task handlers, 3 outbox consumers và 7 Reaper branches: `calls.status === call_routing.callStatus`, `routingStatus`, `routingState`, `callHandlerUid`, `eligibleAgentUids`, `expireAt`, `routingExpireAt`, `acceptedAt`, `connectedAt`, `endedAt`, `durationSeconds`, `endReason` khớp 100% Ma trận Mục 7.1, 0 drift. |
| **`TC-61`** | **`staffContext` allowlist & fallback least-privilege** | R/E | Kiểm tra snapshot `call_routing.staffContext` chỉ chứa đúng 10 trường allowlist (vắng mặt 100% `internalNotes`, `comments`, `messages`, `description`, Customer PII); xác nhận khi Fallback Agent B nhận cuộc gọi trên Ticket của A thì `call_routing.callHandlerUid === B`, `tickets.assignedAgentId === A`, và `firestore.rules` tiếp tục DENY Agent B đọc Ticket A / internal notes / Customer A. |
| **`TC-62`** | **Linked Ticket ↔ Conversation integrity, precedence & Conversation aggregates** | E | (a) Liên kết ngược lệch (`conv.ticketId != ticketId`) hoặc linked doc `status='closed'` bị bỏ qua an toàn, không bao giờ auto-assign doc đã đóng; (b) Primary Ticket (`assignedAgentId=A`) + Linked Conv (`assignedAgentId=B`) → Primary `A` thắng `priorityAgentId` & `originalContextOwnerUid`, ghi cảnh báo phân kỳ, không ghi đè assignee khác `null`; (c) System message `voice_call_assign_${callId}` & `voice_call_end_${callId}` cập nhật nguyên tử `conversations.lastMessageAt` & `updatedAt` trong khi giữ nguyên `unreadCount`; `voice_call_fallback_${callId}` có `isInternal=true` (Customer bị Rules chặn đọc). |
| **`TC-63`** | **Peer ID 7d retention & backend-only audit/outbox rules** | R/E | (a) `used_customer_peer_ids` & `used_agent_peer_ids` đặt `ttlDeleteAt = +7d` và Reaper Branch 9b/9c xóa sạch bản ghi quá hạn; (b) Rules test xác nhận 4 role (kể cả Admin) bị DENY đọc/ghi hoàn toàn trên `voice_call_audit_logs`, `voice_call_outbox`, `used_customer_peer_ids`, `used_agent_peer_ids`. |

### 9.2. Cập Nhật `TC-52` (Kiểm Đủ 18 Composite Index Mới + 14 Index Cũ) & Kiểm Đếm Đầy Đủ `TC-01` → `TC-53`

- **`TC-52` (R/E — cập nhật chính xác):** Chạy thực tế trên Firestore Emulator **toàn bộ 18 câu query ứng với đủ 18 Composite Index mới (#1 → #18 ở Mục 8.2)** (bao gồm 5 query `call_routing`, 6 query `calls`, 2 query `agent_call_status`, 1 query `collectionGroup('call_handshakes')`, 3 query `voice_call_outbox`, 1 query `users` outbound) **+** xác nhận không sửa/xóa bất kỳ index nào trong **14 index cũ** (`conversations` 4, `messages` 1, `tickets` 9).
- **Bảng kiểm đếm chính xác 100% số lượng Test Cases (không lệch số):**

| Nhóm nguồn | Danh sách mã TC chi tiết | Số nhóm | Số Discrete TC |
| :--- | :--- | :---: | :---: |
| **Kế thừa 0.5.1–0.5.3 (`TC-01`–`TC-45`)** | `TC-01`, `TC-01b`, `TC-01c`, `TC-02`, `TC-03a`, `TC-03b`, `TC-04`..`TC-07` (4), `TC-08`, `TC-08b`, `TC-08c`, `TC-09`..`TC-39` (31), `TC-40`, `TC-40b`, `TC-41a`, `TC-41b`, `TC-42a` (scrub 12 trường), `TC-42b` (Emulator Reaper Branch 9a xóa vật lý `call_handshakes` kể cả khi parent đã xóa), **`TC-42c`** *(P — cấu hình 6 GCP Firestore TTL Policies trên Console, tách riêng khỏi Emulator)*, `TC-43a`, `TC-43b`, `TC-43c`, `TC-43d`, `TC-44`, `TC-45` | 45 | **57** |
| **Stage 0.5.4 (`TC-46`–`TC-53`)** | `TC-46`, `TC-47`, `TC-48`, `TC-49`, `TC-50`, `TC-51`, `TC-52` *(mở rộng đủ 18/18 index mới)*, `TC-53` | 8 | **8** |
| **Stage 0.5.5 (`TC-54`–`TC-63`)** | `TC-54`, `TC-55`, `TC-56`, `TC-57`, `TC-58`, `TC-59`, `TC-60`, `TC-61`, `TC-62`, `TC-63` | 10 | **10** |
| **TỔNG CỘNG** | **`TC-01` → `TC-63` (mọi nhánh `a/b/c/d` đều được kiểm đếm tường minh)** | **63** | **75** |

---

## 10. BẢNG EVIDENCE TRUNG THỰC, BLOCKER CÒN LẠI & PHẠM VI STAGE 1

### 10.1. Bảng Evidence (4 trạng thái: `PASS – VERIFIED` | `DESIGN SPECIFIED` | `NOT VERIFIED` | `BLOCKED`)

| # | Hạng mục | Trạng thái | Bằng chứng / Căn cứ |
| :---: | :--- | :---: | :--- |
| 1 | Đối soát trực tiếp toàn bộ source code CRM (`auth.ts`, `access.ts`, `audit.ts`, `ticketDomain.ts`, `userProfile.ts`, `customerDomain.ts`, `sendMessage.ts`, `ensureConversation.ts`, `escalateConversation.ts`, `closeConversation.ts`, `markConversationRead.ts`, `manageConversationParticipants.ts`, `createTicket.ts`, `assignTicket.ts`, `updateTicket.ts`, `addTicketComment.ts`, `changeTicketStatus.ts`, `requestAssistantHandoff.ts`, `askAssistant.ts`, `provisionUser.ts`, `appCheck.ts`, `index.ts`, `firestore.rules`, `firestore.indexes.json`, `firebase.json`, `InboxPage.tsx`, `ConversationPage.tsx`, `TicketDetailPage.tsx`, `PortalChatPage.tsx`, `PortalTicketDetailPage.tsx`) | **PASS – VERIFIED** | Đã đọc trực tiếp toàn bộ các tệp nguồn trong `d:\testcrm`; không có tệp nào không đọc được. |
| 2 | Đối soát trực tiếp SDK & CLI: `firebase-admin@13.10.0` (`functions-api.d.ts`, `functions-api-client-internal.js`), `firebase-functions@7.4.0` (`tasks.d.ts`, `firestore.d.ts`), `@google-cloud/firestore` (`Transaction.get(query)`), `firebase-tools@15.33.0` (`--only tasks`), `peerjs@1.5.5`, tài liệu chính thức Firestore TTL (thường trong 24h) & Cloud Tasks `scheduleTime`, và `git diff` (0 file source sửa) | **PASS – VERIFIED** | Đã chạy lệnh kiểm tra cục bộ và tra cứu tài liệu chính thức Google Cloud. |
| 3 | Nhóm #1: Transactional Outbox (`/voice_call_outbox/{eventId}`, SHA-256 deterministic Task ID, idempotent `functions/task-already-exists`, 3 lớp tiêu thụ Inline + `onDocumentCreated` + Reaper Branch 10, ranh giới thời gian best-effort) | **DESIGN SPECIFIED** | Mục 2 (#1), 3.2, 5.3, 6; chờ thực thi `TC-54`, `TC-55` (`NOT VERIFIED`). |
| 4 | Nhóm #2: Agent Eligibility 6 điều kiện, Reaper Branch 1 no-eligible guard, pagination > 20 + continuation, cap 500 & `REMOVE_BUSY_AGENT_FROM_OTHER_CALLS` | **DESIGN SPECIFIED** | Mục 2 (#2), 5.1, 7.3; chờ thực thi `TC-56`, `TC-57` (`NOT VERIFIED`). |
| 5 | Nhóm #3: Outbound Target Customer Authorization (chống cross-tenant, kiểm tra active/role/org trong tx, `AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET`, cấm `customerId` từ client) | **DESIGN SPECIFIED** | Mục 2 (#3), 4.2 (#3), 5.2; chờ thực thi `TC-58` (`NOT VERIFIED`). |
| 6 | Nhóm #4: Lazy Cleanup & Orphan Recovery (đóng orphan `call_routing`, revoke/scrub 12 trường `call_handshakes`, 3 nguồn truy vết kể cả khi mất cả `calls`+`call_routing`, conditional lock release `=== callId`, Reaper Branch 3b) | **DESIGN SPECIFIED** | Mục 2 (#4), 3.1, 5.1, 7.3; chờ thực thi `TC-59` (`NOT VERIFIED`). |
| 7 | Nhóm #5: Canonical State vs Staff Projection Invariants, Writer Registry đầy đủ, `staffContext` Allowlist 10 trường & đổi tên `callHandlerUid` | **DESIGN SPECIFIED** | Mục 2 (#5), 3.3, 7.1, 7.2, 8.1; chờ thực thi `TC-60`, `TC-61` (`NOT VERIFIED`). |
| 8 | Nhóm #6: Cloud Tasks Emulator dual-tier testing, hiệu đính Firestore TTL (thường trong 24h), retention 7d cho `used_*_peer_ids` & `voice_call_outbox`, Production IAM Checklist | **DESIGN SPECIFIED** | Mục 2 (#6), 6.2, 8.3, 8.4; chờ thực thi `TC-55`, `TC-63`, `TC-42c` (`NOT VERIFIED`). |
| 9 | Nhóm #7: Linked Ticket ↔ Conversation 2-chiều & non-closed, Precedence theo Primary, Conversation aggregates (`lastMessageAt`, `updatedAt`, giữ `unreadCount`), chính sách backend-only cho `voice_call_audit_logs` | **DESIGN SPECIFIED** | Mục 2 (#7), 4.2, 5.1, 8.1; chờ thực thi `TC-62`, `TC-63` (`NOT VERIFIED`). |
| 10 | Nhóm #8: Index Manifest đối chiếu 1-1 (14 cũ + 18 mới = 32), mở rộng `TC-52` đủ 18 query, kiểm đếm chính xác 75 discrete test cases / 63 nhóm (gồm `TC-42c`) | **DESIGN SPECIFIED** | Mục 2 (#8), 8.2, 9; chờ thực thi `TC-52` (`NOT VERIFIED`). |
| 11 | Thực thi toàn bộ 75 Discrete Test Cases (`TC-01` → `TC-63`: Unit, Rules, Firestore/Functions/Tasks Emulators, Browser `getStats()`, Live WebRTC) | **NOT VERIFIED** | Chưa triển khai source code Stage 1–4. |
| 12 | Triển khai & Kiểm chứng Production (GCP Blaze Plan, Cloud Tasks thật + IAM bindings, Eventarc, Cloud Scheduler, 6 Firestore TTL Policies & TURN over TLS 443 cho 4G Symmetric NAT) | **BLOCKED** | Bị chặn cho **Production Go-Live** do hạ tầng GCP/TURN chưa cấp phát: (1) Blaze Plan + bật `cloudtasks.googleapis.com` / `eventarc.googleapis.com`, (2) gán IAM checklist Mục 8.4, (3) cấu hình 6 Firestore TTL Policies trên GCP Console, (4) máy chủ TURN Production + secret HMAC & đánh giá Self-hosted PeerServer (D4). **KHÔNG chặn Stage 1 trên Emulator.** |

### 10.2. Đánh Giá Blocker Còn Lại
- **Mâu thuẫn nội tại hoặc blocker thiết kế chặn Stage 1 (Backend + Rules + Indexes + Emulator Tests):** **0 BLOCKER.** Toàn bộ 8 nhóm vấn đề độ tin cậy dispatch, tính nhất quán dữ liệu, bảo mật cross-tenant, orphan recovery, projection invariant, allowlist ngữ cảnh, kiểm thử Tasks Emulator, TTL & IAM đã được khép kín thống nhất, khớp trực tiếp với mã nguồn thực tế `d:\testcrm`.
- **Blocker hạ tầng chặn Production Go-Live (không chặn Stage 1–4 Demo/Emulator):** Blaze Plan + IAM checklist Mục 8.4 + xác minh Cloud Tasks/Eventarc/TTL trên GCP Staging + TURN over TLS 443 (4G Symmetric NAT) + đánh giá Self-hosted PeerServer (D4).

### 10.3. Phạm Vi Triển Khai Stage 1 (Chỉ Bắt Đầu Sau Khi Có Phê Duyệt Chính Thức)
1. **Domain & Validation:** Tạo `functions/src/shared/voiceCallDomain.ts` (Zod `.strict()` XOR, cấm `customerId`, `staffContext`/`customerContext` allowlist builder, `isEligibleStaffAgent`, `buildSynchronizedCallAndRoutingUpdate`, `calculateCallDurationSeconds` clamp `<= 7200s`, deterministic outbox/task ID & SHA-256 prefix helper, deterministic transactional Ticket/Conversation audit writers có cập nhật `lastMessageAt`/`updatedAt`); bổ sung `'voice_call_completed'` vào `TicketEventRecord['type']` trong `functions/src/shared/ticketDomain.ts`.
2. **Backend Calls Module (`functions/src/calls/`):** Triển khai 17 `onCall`, 1 `onDocumentCreated` (`onVoiceCallOutboxCreated`), 2 `onTaskDispatched` (`invoker: 'private'`), 1 `onSchedule` (`cleanupStaleVoiceCalls`), và 8 hàm lõi nội bộ (gồm `processOutboxEvent`, `executeReaperPass` 10 nhánh, `evictAgentFromOtherRingingCalls`, `dispatchCallsForNewlyAvailableAgent` phân trang > 20 + continuation); export trong `functions/src/index.ts`.
3. **Config, Rules & Indexes:** Thêm `"tasks": { "port": 9499 }` vào `emulators` của `firebase.json`, cập nhật `firestore.rules` (Mục 8.1), và nối thêm 18 composite indexes mới vào `firestore.indexes.json` (giữ nguyên 14 index cũ, Mục 8.2).
4. **Kiểm Thử Xác Minh Stage 1:**
   - Unit tests (`functions/test/voiceCallDomain.test.ts`).
   - Rules tests (`tests/voiceCall.rules.test.mjs`): đủ ma trận 4 role + `TC-51`, `TC-61`, `TC-63`.
   - Emulator Integration tests (`tests/voiceCall.emulator.test.mjs` — chạy kèm `--only auth,firestore,functions,tasks`): kiểm chứng toàn bộ backend cases gồm `TC-46` → `TC-63` (đặc biệt `TC-52` đủ 18/18 index mới, `TC-54` outbox retry/dead-letter, `TC-55` Tasks Emulator, `TC-56`–`TC-63`).
   - Hồi quy: `npm run build:functions`, `npm --prefix functions test`, `npm run test:rules`, `npm run test:e2e`.

---

> [!IMPORTANT]
> **DỪNG TẠI STAGE 0.5.5 VÀ CHỜ PHÊ DUYỆT STAGE 1:**  
> Tài liệu `NEXUSCRM_AI_PEERJS_STAGE_0_5_5.md` đã hoàn tất việc đóng 8 nhóm vấn đề về độ tin cậy dispatch và tính nhất quán dữ liệu. Tuyệt đối không có bất kỳ thay đổi nào trên source code (`src/`, `functions/src/`), `package.json`, `functions/package.json`, `firestore.rules`, `firestore.indexes.json` hay `firebase.json`. Vui lòng rà soát và xác nhận phê duyệt nếu bạn muốn tôi bắt đầu triển khai **Stage 1**.
