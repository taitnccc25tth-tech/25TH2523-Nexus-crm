# NEXUSCRM AI – STAGE 0.5.1: ARCHITECTURE DEFECT CORRECTION
## BÁO CÁO THẨM ĐỊNH & KHẮC PHỤC LỖ HỔNG THIẾT KẾ KIẾN TRÚC GỌI THOẠI 1-1 (PEERJS + WEBRTC)

> **Trạng thái:** BẢN CHUẨN HÓA THIẾT KẾ CUỐI CÙNG (STAGE 0.5.1 - CHỈ PHÂN TÍCH & CẬP NHẬT TÀI LIỆU, CHƯA SỬA SOURCE CODE)  
> **Dự án:** NexusCRM AI (`d:\testcrm`)  
> **Phiên bản:** v0.5.1-final-architecture  
> **Nguyên tắc:** Phân biệt rõ dữ liệu kiểm tra từ mã nguồn thực tế và đề xuất thiết kế mới; khắc phục toàn bộ 7 nhóm khiếm khuyết của bản Stage 0.5 trước khi chuyển sang triển khai Stage 1.

---

## MỤC LỤC
1. [Danh Sách Lỗ Hổng Thiết Kế Stage 0.5 & Phương Án Khắc Phục](#1-danh-sách-lỗ-hổng-thiết-kế-stage-05--phương-án-khắc-phục)
2. [Kiến Trúc Cuối Cùng (Final Target Architecture)](#2-kiến-trúc-cuối-cùng-final-target-architecture)
3. [Hai Luồng Gọi Hoàn Chỉnh (Customer $\rightarrow$ Agent & Agent $\rightarrow$ Customer)](#3-hai-luồng-gọi-hoàn-chỉnh-customer--agent--agent--customer)
   - 3.1. Luồng gọi Inbound: Customer $\rightarrow$ Agent
   - 3.2. Luồng gọi Outbound: Agent $\rightarrow$ Customer
4. [Mô Hình Phân Quyền Peer ID & Token Xác Thực Handshake](#4-mô-hình-phân-quyền-peer-id--token-xác-thực-handshake)
5. [Thiết Kế Agent Presence & Kiểm Soát Tương Tranh (Concurrency)](#5-thiết-kế-agent-presence--kiểm-soát-tương-tranh-concurrency)
   - 5.1. Tách biệt Ý định trực (Intent) khỏi Trạng thái bận (Busy)
   - 5.2. Giải quyết vấn đề Multi-Tab / Multi-Peer instances qua Session Lease
   - 5.3. Chiến lược Transaction nguyên tử hai chiều
6. [Call State Machine Hoàn Chỉnh, Tiêu Chí WebRTC Connected & Scheduled Reaper](#6-call-state-machine-hoàn-chỉnh-tiêu-chí-webrtc-connected--scheduled-reaper)
   - 6.1. State Machine & Danh mục trạng thái / endReason đồng bộ
   - 6.2. Tiêu chí chuyển trạng thái Connected dựa trên getStats() thực tế
   - 6.3. Kiến trúc Scheduled Reaper ba tầng (Sửa lỗi logic Stage 0.5)
   - 6.4. Yêu cầu Index Firestore & Phân tích Chi phí Cloud Scheduler / Blaze Plan
7. [Rà Soát & Chuẩn Hóa Firestore Security Rules (Tách biệt Get & List)](#7-rà-soát--chuẩn-hóa-firestore-security-rules-tách-biệt-get--list)
8. [Đánh Giá Khả Năng Kết Nối Thực Tế Của STUN / TURN (Bỏ Số Liệu Ước Tính)](#8-đánh-giá-khả-năng-kết-nối-thực-tế-của-stun--turn-bỏ-số-liệu-ước-tính)
9. [Bộ Kế Hoạch Kiểm Thử Cập Nhật Toàn Diện (22 Test Cases)](#9-bộ-kế-hoạch-kiểm-thử-cập-nhật-toàn-diện-22-test-cases)
10. [Danh Sách Quyết Định Nghiệp Vụ Cần Người Dùng Phê Duyệt](#10-danh-sách-quyết-định-nghiệp-vụ-cần-người-dùng-phê-duyệt)

---

## 1. DANH SÁCH LỖ HỔNG THIẾT KẾ STAGE 0.5 & PHƯƠNG ÁN KHẮC PHỤC

Bảng dưới đây liệt kê chi tiết các khiếm khuyết được phát hiện trong bản Stage 0.5 và giải pháp sửa đổi ở bản Stage 0.5.1:

| STT | Lỗ hổng phát hiện ở Stage 0.5 | Phân tích rủi ro kỹ thuật | Phương án khắc phục ở Stage 0.5.1 |
| :---: | :--- | :--- | :--- |
| **L-01** | **Mâu thuẫn lộ Nonce & Peer ID trong Rules:** Quy định "chỉ 2 bên đọc Nonce" mâu thuẫn với Rule cho phép mọi Agent đọc cuộc gọi `requested`/`ringing`. | Bất kỳ Agent nào đang online đều có thể nghe lén Nonce và Peer ID của Customer trước khi cuộc gọi được nhận, dẫn đến nguy cơ mạo danh Agent nhận cuộc gọi. | **Tách biệt Metadata công khai và Credentials mật:** Document `calls/{callId}` chỉ chứa metadata công khai. Toàn bộ Peer ID và Nonce mật mã được lưu tại subcollection riêng `calls/{callId}/private/handshake` (`allow read: if false;`) và chỉ được cấp qua response của Cloud Function cho đúng 2 bên tham gia. |
| **L-02** | **Thiếu phân quyền Callables giữa các Role:** Customer và Agent dùng chung callable hoặc chưa có callable riêng biệt cho từng hành động. | Customer có thể gọi nhầm callable của Agent hoặc cố tình truyền các tham số đặc quyền. | **Tách bạch Callables theo Role:** `requestCustomerVoiceCall` (chỉ Customer), `acceptCustomerVoiceCall` (chỉ Agent), `initiateAgentVoiceCall` (chỉ Agent), `acceptIncomingAgentVoiceCall` (chỉ Customer). |
| **L-03** | **Lỗi logic lặp biến trong Scheduled Reaper:** Đoạn code Stage 0.5 vô tình duyệt `staleCalls.docs` cho cả phần xử lý `stuckConnecting`. | Cuộc gọi kẹt ở `connecting` không được dọn dẹp, trong khi cuộc gọi `staleCalls` bị cập nhật 2 lần với các trường đè nhau. | **Sửa lỗi biến:** Tách biệt rõ ràng 2 vòng lặp; sử dụng Firestore Transaction kiểm tra điều kiện (Conditional Update) trước khi ghi; bổ sung xử lý phân trang (> 50 calls) và chống overlap. |
| **L-04** | **Nhầm lẫn Intent và Busy trong Agent Presence:** Dùng một cờ duy nhất `isAvailable: false` khi đang nghe máy. | Sau khi cuộc gọi kết thúc, hệ thống không biết Agent trước đó có muốn trực tiếp hay không, dẫn đến việc Agent bị kẹt ở trạng thái tắt trực mãi mãi. | **Tách hai trường độc lập:** `isAcceptingCalls: boolean` (Ý định của Agent: Bật/Tắt ca trực) và `currentCallId: string \| null` (Khóa bận thực tế). Agent sẵn sàng khi: `isAcceptingCalls === true && currentCallId === null && heartbeat còn mới`. |
| **L-05** | **Xung đột Multi-Tab / Multi-Peer instances:** Một Agent mở 2 tab CRM trên cùng trình duyệt. | Hai tab tranh chấp cùng một tài khoản, tạo 2 Peer ID khác nhau hoặc bị PeerJS báo lỗi `ID already taken`, gây loạn chuông cuộc gọi. | **Bổ sung Session Lease:** Quản lý `activeSessionId` có thời hạn 30s. Tab nào giữ lease mới được phép đăng ký PeerJS và nhận popup chuông. Tab thứ hai hiển thị thông báo chuyển giao quyền tiếp quản. |
| **L-06** | **Tiêu chí WebRTC Connected chưa kiểm chứng luồng media:** Chỉ kiểm tra track tồn tại mà chưa kiểm tra luồng gói tin thực tế. | Trình duyệt báo `connectionState === 'connected'` nhưng luồng RTP âm thanh bị tường lửa chặn hoặc driver mic bị câm mà hệ thống không biết. | **Bổ sung `getStats()` RTP verification:** Kiểm tra `inbound-rtp` có `packetsReceived > 0` và `bytesReceived > 0` từ cả 2 đầu trước khi backend ghi nhận `connected`. |
| **L-07** | **Số liệu STUN/TURN phỏng đoán thiếu căn cứ:** Đưa ra tỷ lệ phần trăm (98%, 80-85%) không dựa trên đo kiểm thực nghiệm. | Tạo kỳ vọng sai lệch về chất lượng kết nối mạng thực tế. | **Loại bỏ hoàn toàn các con số phần trăm ước đoán;** phân loại rõ giới hạn kỹ thuật của STUN (chỉ cho mạng gia đình/LAN không có Symmetric NAT) và điều kiện bắt buộc phải dùng TURN cho Production. |
| **L-08** | **Chưa làm rõ điều kiện Firebase Blaze Plan:** Sử dụng `onSchedule` mà không cảnh báo ràng buộc chi phí. | Cloud Functions v2 `onSchedule` bắt buộc phải kích hoạt gói trả phí Blaze (dùng Cloud Scheduler + Pub/Sub), không chạy được trên gói miễn phí Spark. | **Bổ sung cảnh báo Blaze Plan,** bảng chi phí Cloud Scheduler ($0.10/job/tháng sau 3 jobs miễn phí) và giải pháp giả lập Reaper trong Emulator bằng script nội bộ. |

---

## 2. KIẾN TRÚC CUỐI CÙNG (FINAL TARGET ARCHITECTURE)

```
                              ┌────────────────────────────────────────┐
                              │          PEERJS SIGNALING              │
                              │    (PeerJS Cloud / Self-hosted)        │
                              │  - Trao đổi SDP Offer / Answer         │
                              │  - Trao đổi ICE Candidates             │
                              │  - Hoàn toàn KHÔNG lưu bí mật CRM      │
                              └───────▲────────────────────────▲───────┘
                                      │                        │
                             WebSocket│(Signaling)    WebSocket│(Signaling)
                                      │                        │
        ┌─────────────────────────────┴──────┐          ┌──────┴─────────────────────────────┐
        │          CUSTOMER CLIENT           │  WebRTC  │            AGENT CLIENT            │
        │  - Role: 'customer'                │◄────────►│  - Role: 'agent' / 'manager'       │
        │  - Ephemeral Customer Peer ID      │ (Audio)  │  - Ephemeral Agent Peer ID         │
        │  - Handshake Credential Token      │          │  - Active Tab Session Lease        │
        │  - RTP getStats() Monitor          │          │  - RTP getStats() Monitor          │
        └──────────────┬─────────────────────┘          └─────────────┬──────────────────────┘
                       │                                              │
               HTTPS   │ onCall (Role Gated)                  HTTPS   │ onCall (Role Gated)
           (Xác thực / │ Quản lý phiên gọi)               (Xác thực / │ Quản lý phiên gọi)
                       ▼                                              ▼
        ┌────────────────────────────────────────────────────────────────────────────────────┐
        │                            FIREBASE CLOUD FUNCTIONS v2                             │
        │  [Inbound Flow]                                                                    │
        │  - requestCustomerVoiceCall (Customer tạo call, rate limit, kiểm tra scope)        │
        │  - acceptCustomerVoiceCall (Agent nhận, Atomic 2-Doc Transaction, cấp Handshake)   │
        │  - getCustomerHandshakeCredentials (Customer lấy Peer ID đối phương + Secret Nonce)│
        │                                                                                    │
        │  [Outbound Flow]                                                                   │
        │  - initiateAgentVoiceCall (Agent gọi khách, kiểm tra ticket scope, khóa agent bận) │
        │  - acceptIncomingAgentVoiceCall (Customer nghe máy, cấp Handshake Credentials)     │
        │                                                                                    │
        │  [Chung & Giám sát]                                                                │
        │  - confirmVoiceCallConnected (Xác nhận 2 đầu đã có lưu lượng RTP bytesReceived > 0)│
        │  - endVoiceCall (Đóng phiên, tính durationSeconds, giải phóng agent currentCallId) │
        │  - setAgentCallAvailability (Bật/Tắt ca trực isAcceptingCalls + Ping heartbeat)    │
        │  - acquireAgentTabSessionLease (Khóa tab đang mở, chống xung đột nhiều tab)        │
        │  - cleanupStaleVoiceCalls (Reaper định kỳ: phân trang, conditional update)         │
        └──────────────────────────────────────────┬─────────────────────────────────────────┘
                                                   │
                                     ACID Database │ Writes
                                                   ▼
        ┌────────────────────────────────────────────────────────────────────────────────────┐
        │                                  CLOUD FIRESTORE                                   │
        │  - /calls/{callId} (Chỉ lưu Metadata công khai; Rules: Tách biệt Get & List)       │
        │  - /calls/{callId}/private/handshake (Chứa Nonce mật mã; allow read: if false;)    │
        │  - /agent_call_status/{agentUid} (isAcceptingCalls, currentCallId, activeSessionId)│
        └────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 3. HAI LUỒNG GỌI HOÀN CHỈNH (CUSTOMER $\rightarrow$ AGENT & AGENT $\rightarrow$ CUSTOMER)

### 3.1. Luồng gọi Inbound: Customer $\rightarrow$ Agent

```mermaid
sequenceDiagram
    autonumber
    actor C as Khách hàng (Customer)
    participant CF as Cloud Functions
    participant FS as Cloud Firestore
    actor A as Nhân viên (Agent)
    participant P as PeerJS Server

    Note over A,FS: Agent Tab giữ lease: isAcceptingCalls = true, currentCallId = null
    C->>P: 1. Khởi tạo new Peer(customerPeerId) [UUID]
    C->>CF: 2. requestCustomerVoiceCall({ ticketId, customerPeerId })
    CF->>CF: Kiểm tra: role=='customer', assertTicketAccess, enforceRateLimit(3/min)
    CF->>FS: 3. Ghi doc calls/{callId}: status='requested', customerId, ticketId, expireAt=now+45s
    Note over FS: Chú ý: KHÔNG lưu Nonce vào doc công khai này!
    FS-->>A: 4. Snapshot listener phát hiện cuộc gọi mới
    A->>P: 5. Khởi tạo new Peer(agentPeerId) [UUID]
    A->>CF: 6. acceptCustomerVoiceCall({ callId, agentPeerId })
    rect rgb(240, 248, 255)
        Note over CF,FS: FIRESTORE ATOMIC TRANSACTION:
        CF->>FS: Đọc calls/{callId} và agent_call_status/{agentUid}
        CF->>CF: Kiểm tra: status=='requested', chưa hết hạn, Agent không bận cuộc khác
        CF->>FS: Ghi calls/{callId}: status='accepted', assignedAgentId=agentUid
        CF->>FS: Ghi subcollection calls/{callId}/private/handshake: Nonce, agentPeerId, customerPeerId
        CF->>FS: Ghi agent_call_status/{agentUid}: currentCallId=callId (isAcceptingCalls vẫn giữ true)
    end
    CF-->>A: 7. Trả về cho Agent: { handshakeToken, customerPeerId }
    FS-->>C: 8. Snapshot listener: Call chuyển sang 'accepted'
    C->>CF: 9. getCustomerHandshakeCredentials({ callId })
    CF->>CF: Kiểm tra: role=='customer', customerId khớp với call.customerId
    CF-->>C: 10. Trả về cho Customer: { handshakeToken, agentPeerId }
    C->>P: 11. peer.call(agentPeerId, localStream, { metadata: { callId, token: handshakeToken } })
    P->>A: 12. Sự kiện peer.on('call', incomingConnection)
    A->>A: 13. Callee Gate: Kiểm tra incomingConnection.peer == customerPeerId && metadata.token == handshakeToken
    alt Token & Peer ID khớp
        A->>P: 14. incomingConnection.answer(localStream)
        Note over C,A: 15. WebRTC thiết lập kênh P2P -> Kiểm tra getStats() bytesReceived > 0 ở cả 2 đầu
        C->>CF: 16. confirmVoiceCallConnected({ callId })
        A->>CF: 17. confirmVoiceCallConnected({ callId })
        CF->>FS: Cập nhật calls/{callId}: status='connected', connectedAt=now
    else Mạo danh / Sai Nonce
        A->>P: incomingConnection.close() (Hủy lập tức)
    end
```

---

### 3.2. Luồng gọi Outbound: Agent $\rightarrow$ Customer

1. **Khởi tạo cuộc gọi (Agent Call Out):**
   - Agent đang xem một Ticket/Hội thoại và bấm nút "Gọi cho khách hàng".
   - Client Agent sinh `agentPeerId = crypto.randomUUID()` và kết nối PeerJS.
   - Agent gọi Cloud Function: `initiateAgentVoiceCall({ ticketId, customerId, agentPeerId })`.
   - **Backend xác thực:**
     - `requireRole(request, ['agent', 'manager', 'admin'])`.
     - `assertTicketAccess(profile, ticketId)` (bảo đảm Ticket thuộc phạm vi phụ trách).
     - Kiểm tra `agent_call_status/{agentUid}`: Phải có `currentCallId === null`.
     - Sinh `handshakeToken = crypto.randomBytes(32).toString('hex')`.
     - Ghi document `calls/{callId}`: `direction = 'agent_to_customer'`, `status = 'ringing'`, `assignedAgentId = profile.uid`, `customerId`, `ticketId`, `expireAt = now + 45s`.
     - Ghi subcollection `calls/{callId}/private/handshake`: `{ handshakeToken, agentPeerId, customerPeerId: null }` (Bảo vệ bí mật tuyệt đối).
     - Khóa Agent status: `currentCallId = callId`.
     - Trả về cho Agent: `{ callId, handshakeToken }`.
2. **Khách hàng nhận chuông & Chấp nhận (Customer Pick Up):**
   - Khách hàng trên Customer Portal lắng nghe `calls` qua Firestore snapshot (`where('customerId', '==', myCustomerId).where('status', '==', 'ringing')`).
   - Màn hình Portal hiện chuông thông báo cuộc gọi đến từ nhân viên CRM.
   - Khách hàng bấm nút "Nghe máy":
     - Trình duyệt yêu cầu quyền microphone $\rightarrow$ Khách hàng đồng ý (Allow).
     - Client khách sinh `customerPeerId = crypto.randomUUID()` và kết nối PeerJS.
     - Khách hàng gọi Cloud Function: `acceptIncomingAgentVoiceCall({ callId, customerPeerId })`.
     - **Backend xác thực:**
       - `requireRole(request, ['customer'])`.
       - Đối soát `call.customerId === profile.customerId`, `status === 'ringing'`, chưa hết hạn `expireAt`.
       - Cập nhật `calls/{callId}`: `status = 'accepted'`.
       - Cập nhật `calls/{callId}/private/handshake`: `customerPeerId = customerPeerId`.
       - Trả về cho Customer: `{ handshakeToken, agentPeerId }`.
3. **Bắt tay âm thanh & Kiểm chứng hai đầu (P2P Handshake):**
   - Phía Agent nhận snapshot `calls/{callId}` chuyển sang `accepted`, gọi callable `getAgentPeerCredentials({ callId })` để lấy `customerPeerId`.
   - Agent gọi `peer.call(customerPeerId, localStream, { metadata: { callId, token: handshakeToken } })`.
   - Phía Customer nhận sự kiện `peer.on('call', incomingConnection)`:
     - **Kiểm tra an ninh:** `incomingConnection.peer === agentPeerId` VÀ `metadata.token === handshakeToken`.
     - Nếu khớp: Customer gọi `incomingConnection.answer(localStream)`.
     - Hai bên thiết lập luồng WebRTC $\rightarrow$ kiểm tra RTP `bytesReceived > 0` $\rightarrow$ gọi `confirmVoiceCallConnected` để bắt đầu tính thời lượng.

---

## 4. MÔ HÌNH PHÂN QUYỀN PEER ID & TOKEN XÁC THỰC HANDSHAKE

### 4.1. Cấu trúc Token xác thực phiên gọi (Call Handshake Token)
Token xác thực được sinh bằng thuật toán mật mã phía máy chủ:
- **Định dạng:** Chuỗi hex ngẫu nhiên có độ entropy cao (256-bit):
  `handshakeToken = crypto.randomBytes(32).toString('hex')`.
- **Ràng buộc ngữ cảnh (Context Binding):**
  Token được lưu kèm trong document bí mật với các thông tin:
  ```typescript
  export interface CallHandshakeRecord {
    callId: string
    handshakeToken: string
    callerUid: string
    calleeUid: string
    agentPeerId: string
    customerPeerId: string | null
    expireAt: Timestamp
    isConsumed: boolean // Đánh dấu đã sử dụng (chống replay)
  }
  ```
- **Vị trí lưu trữ:** Subcollection `/calls/{callId}/private/handshake`.
- **Firestore Security Rule:**
  ```javascript
  match /calls/{callId}/private/{document=**} {
    // Tuyệt đối không cho bất kỳ client nào đọc hoặc ghi trực tiếp
    allow read, write: if false;
  }
  ```
- **Kênh phân phối:** Chỉ được trả về qua kết quả của Cloud Functions HTTPS Callable có xác thực Firebase Auth ID Token. Kẻ tấn công hoặc các Agent khác hoàn toàn không thể đọc trộm qua Firestore Client SDK.

### 4.2. Cơ chế chống Replay & Xác thực Handshake trước `answer()`
1. **Thời hạn hiệu lực:** `handshakeToken` chỉ có hiệu lực trong vòng **60 giây** kể từ khi được sinh ra. Nếu quá 60s mà WebRTC chưa thiết lập xong, token sẽ vô hiệu.
2. **Sử dụng một lần (Single-Use Consumed Token):**
   Khi hai bên bắt tay thành công và gửi `confirmVoiceCallConnected`, backend cập nhật `isConsumed = true`. Token này không bao giờ được chấp nhận lần thứ hai.
3. **Quy tắc từ chối lập tức:**
   Nếu receiver phát hiện bất kỳ dấu hiệu nào sau đây:
   - `metadata.token` không có hoặc không khớp.
   - `incomingConnection.peer` khác với Peer ID đã nhận từ backend.
   - `metadata.callId` khác với `callId` đang đàm thoại.  
   $\rightarrow$ Receiver gọi ngay `incomingConnection.close()`, kích hoạt cảnh báo an ninh nội bộ và không gọi `getUserMedia` để trả lời.

---

## 5. THIẾT KẾ AGENT PRESENCE & KIỂM SOÁT TƯƠNG TRANH (CONCURRENCY)

### 5.1. Tách biệt Ý định trực (Intent) khỏi Trạng thái bận (Busy)

Schema của `agent_call_status/{agentUid}` được thiết kế lại để giải quyết dứt điểm lỗi kẹt trạng thái bận:

```typescript
export interface AgentCallStatusRecord {
  agentUid: string
  displayName: string
  // Ý ĐỊNH CỦA AGENT: Do Agent chủ động bật/tắt (Ca trực)
  isAcceptingCalls: boolean
  // TRẠNG THÁI VẬN HÀNH THỰC TẾ: Do hệ thống quản lý
  currentCallId: string | null          // null = Rảnh rỗi; string = Đang xử lý cuộc gọi
  activeSessionId: string | null        // ID của Tab đang giữ quyền trực
  activePeerId: string | null           // Peer ID của Tab đang giữ quyền trực
  lastHeartbeatAt: Timestamp            // Client ping định kỳ mỗi 30s
  updatedAt: Timestamp
}
```

#### Quy tắc tính trạng thái sẵn sàng (Derived Readiness Predicate):
Một Agent được hệ thống coi là **"Sẵn sàng nhận cuộc gọi mới"** khi và chỉ khi thỏa mãn đồng thời 4 điều kiện:
$$\text{isReadyForCall} = (\text{isAcceptingCalls} == \text{true}) \land (\text{currentCallId} == \text{null}) \land (\text{activeSessionId} \neq \text{null}) \land (\text{now} - \text{lastHeartbeatAt} < 60\,\text{giây})$$

- **Khi Agent nhận cuộc gọi:** Backend gán `currentCallId = callId`. Trường `isAcceptingCalls` **vẫn giữ nguyên là `true`**.
- **Khi cuộc gọi kết thúc:** Backend chỉ cần gán `currentCallId = null`. Ngay lập tức Agent tự động quay lại trạng thái sẵn sàng đón cuộc gọi tiếp theo mà không cần phải bấm lại công tắc trực!

---

### 5.2. Giải quyết vấn đề Multi-Tab / Multi-Peer instances qua Session Lease

Khi một Agent mở nhiều tab trình duyệt (hoặc mở lại tab sau khi refresh):
1. Mỗi tab khi tải lên sẽ sinh một `sessionId = crypto.randomUUID()` và lưu vào `window.sessionStorage`.
2. Tab muốn trực cuộc gọi phải gọi callable `acquireAgentTabSessionLease({ sessionId })`.
3. Backend kiểm tra:
   - Nếu `activeSessionId === null` hoặc `lastHeartbeatAt` của session cũ đã quá 60s $\rightarrow$ Cấp lease cho `sessionId` mới, gán `activeSessionId = sessionId`.
   - Nếu một session khác đang giữ lease còn mới $\rightarrow$ Tab mới hiển thị thông báo:  
     *"Tài khoản của bạn đang mở trực cuộc gọi ở một cửa sổ khác. Bạn có muốn tiếp quản quyền trực ở cửa sổ này không?"*
   - Nếu Agent bấm "Tiếp quản" $\rightarrow$ Backend cập nhật `activeSessionId = newSessionId`, thu hồi quyền của tab cũ. Tab cũ sẽ tự động đóng kết nối PeerJS để tránh nhận cuộc gọi trùng lặp.

---

### 5.3. Chiến lược Transaction nguyên tử hai chiều

Trong Cloud Function `acceptCustomerVoiceCall`, transaction đọc và ghi đồng thời trên 2 document:

```typescript
await db.runTransaction(async (transaction) => {
  const callRef = db.collection('calls').doc(callId)
  const agentStatusRef = db.collection('agent_call_status').doc(profile.uid)

  const [callSnap, agentSnap] = await Promise.all([
    transaction.get(callRef),
    transaction.get(agentStatusRef),
  ])

  if (!callSnap.exists) throw new HttpsError('not-found', 'CALL_NOT_FOUND')
  const callData = callSnap.data() as VoiceCallRecord

  // 1. Kiểm tra trạng thái cuộc gọi
  if (callData.status !== 'requested') {
    throw new HttpsError('failed-precondition', 'CALL_ALREADY_ACCEPTED_OR_EXPIRED')
  }
  if ((callData.expireAt as Timestamp).toMillis() <= Date.now()) {
    throw new HttpsError('failed-precondition', 'CALL_EXPIRED')
  }

  // 2. Kiểm tra trạng thái Agent
  const agentStatus = agentSnap.data() as AgentCallStatusRecord | undefined
  if (!agentStatus || !agentStatus.isAcceptingCalls) {
    throw new HttpsError('failed-precondition', 'AGENT_NOT_ACCEPTING_CALLS')
  }
  if (agentStatus.currentCallId != null && agentStatus.currentCallId !== callId) {
    throw new HttpsError('failed-precondition', 'AGENT_ALREADY_IN_ANOTHER_CALL')
  }

  // 3. Thực hiện cập nhật đồng thời (Writes)
  const handshakeToken = crypto.randomBytes(32).toString('hex')
  const handshakeRef = db.collection('calls').doc(callId).collection('private').doc('handshake')

  transaction.update(callRef, {
    status: 'accepted',
    assignedAgentId: profile.uid,
    assignedAgentName: profile.displayName,
    acceptedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  })

  transaction.set(handshakeRef, {
    callId,
    handshakeToken,
    agentPeerId,
    customerPeerId: callData.customerPeerId,
    expireAt: Timestamp.fromMillis(Date.now() + 60_000),
    isConsumed: false,
    createdAt: FieldValue.serverTimestamp(),
  })

  transaction.update(agentStatusRef, {
    currentCallId: callId,
    lastHeartbeatAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  })

  return { handshakeToken, customerPeerId: callData.customerPeerId }
})
```

---

## 6. CALL STATE MACHINE HOÀN CHỈNH, TIÊU CHÍ WEBRTC CONNECTED & SCHEDULED REAPER

### 6.1. State Machine & Danh mục trạng thái / endReason đồng bộ

Hệ thống quy chuẩn thống nhất **10 trạng thái cuộc gọi** và **7 lý do kết thúc (endReason)**:

```typescript
export const VOICE_CALL_STATUSES = [
  'requested',    // Khách hàng vừa tạo yêu cầu
  'ringing',      // Đang đổ chuông trên thiết bị nhận
  'accepted',     // Bên nhận đã đồng ý, đang trao đổi credentials
  'connecting',   // Đang bắt tay WebRTC P2P qua PeerJS
  'connected',    // Cả 2 bên đã xác nhận lưu lượng audio thực tế
  'rejected',     // Bên nhận chủ động bấm từ chối
  'missed',       // Đổ chuông hết thời gian (45s) không ai bắt máy
  'failed',       // Lỗi ICE, lỗi mic, hoặc bắt tay thất bại
  'ended',        // Kết thúc đàm thoại thành công
  'expired',      // Yêu cầu hết hạn trước khi có người nhận
] as const

export type VoiceCallStatus = (typeof VOICE_CALL_STATUSES)[number]

export const VOICE_CALL_END_REASONS = [
  'customer_hangup',     // Khách hàng bấm cúp máy
  'agent_hangup',        // Nhân viên bấm cúp máy
  'rejected',            // Từ chối cuộc gọi
  'timeout',             // Hết hạn chờ nhận máy (45s)
  'connection_timeout',  // Hết hạn bắt tay WebRTC (20s)
  'handshake_failed',    // Sai token hoặc lỗi cấp phép mic
  'network_interrupted', // Mất mạng / ngắt kết nối đột ngột
] as const

export type VoiceCallEndReason = (typeof VOICE_CALL_END_REASONS)[number]
```

---

### 6.2. Tiêu chí chuyển trạng thái Connected dựa trên getStats() thực tế

Để loại trừ khả năng "kết nối ma" (WebRTC báo connected nhưng không có tiếng), client sử dụng API chuẩn `RTCPeerConnection.getStats()` để kiểm tra thông lượng RTP:

```typescript
// Trong PeerJS, mediaConnection.peerConnection là đối tượng RTCPeerConnection chuẩn
async function verifyActiveMediaFlow(peerConnection: RTCPeerConnection): Promise<boolean> {
  const maxWaitMs = 5000
  const intervalMs = 500
  const startTime = Date.now()

  while (Date.now() - startTime < maxWaitMs) {
    const stats = await peerConnection.getStats()
    let bytesReceived = 0
    let packetsReceived = 0

    stats.forEach((report) => {
      if (report.type === 'inbound-rtp' && report.kind === 'audio') {
        bytesReceived = report.bytesReceived ?? 0
        packetsReceived = report.packetsReceived ?? 0
      }
    })

    if (packetsReceived > 5 && bytesReceived > 500) {
      return true // Thực sự có các gói tin âm thanh đang được truyền tải
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  return false
}
```

- **Quy tắc xác nhận hai đầu (Bilateral Confirmation):**
  Khi `verifyActiveMediaFlow()` trả về `true` trên cả Client A và Client B, cả hai bên gửi callable `confirmVoiceCallConnected({ callId })`. Khi nhận đủ xác nhận từ cả 2 phía, backend mới chuyển trạng thái cuộc gọi sang `connected` và bắt đầu tính cước/thời lượng.
- **Tuyên bố trung thực:** Kiểm tra `bytesReceived > 0` xác nhận các gói tin âm thanh đã đến trình duyệt, nhưng không thể can thiệp nếu loa của người dùng bị hỏng hoặc bị vặn nhỏ âm lượng vật lý.

---

### 6.3. Kiến trúc Scheduled Reaper ba tầng (Sửa lỗi logic Stage 0.5)

Đoạn mã Reaper của Cloud Function được sửa đổi triệt để: **sửa lỗi lặp biến**, **áp dụng Conditional Update**, **bổ sung phân trang**, và **tự động giải phóng `currentCallId` của Agent**:

```typescript
export const cleanupStaleVoiceCalls = onSchedule('every 1 minutes', async () => {
  const db = getFirestore()
  const now = Timestamp.now()
  const BATCH_LIMIT = 50

  // ========================================================
  // NHÁNH 1: QUÉT CUỘC GỌI 'requested' / 'ringing' QUÁ HẠN
  // ========================================================
  let lastVisibleDoc = null
  let hasMore = true

  while (hasMore) {
    let q = db.collection('calls')
      .where('status', 'in', ['requested', 'ringing'])
      .where('expireAt', '<=', now)
      .orderBy('expireAt')
      .limit(BATCH_LIMIT)

    if (lastVisibleDoc) {
      q = q.startAfter(lastVisibleDoc)
    }

    const snapshot = await q.get()
    if (snapshot.empty) break

    for (const callDoc of snapshot.docs) {
      const callData = callDoc.data() as VoiceCallRecord

      // SỬ DỤNG TRANSACTION ĐỂ CHỐNG GHI ĐÈ CUỘC GỌI VỪA ĐƯỢC NHẬN
      await db.runTransaction(async (transaction) => {
        const freshSnap = await transaction.get(callDoc.ref)
        if (!freshSnap.exists) return
        const freshStatus = freshSnap.data()?.status
        if (freshStatus !== 'requested' && freshStatus !== 'ringing') return

        // 1. Cập nhật trạng thái cuộc gọi thành expired/missed
        const nextStatus = freshStatus === 'ringing' ? 'missed' : 'expired'
        transaction.update(callDoc.ref, {
          status: nextStatus,
          endedAt: FieldValue.serverTimestamp(),
          endReason: 'timeout',
          updatedAt: FieldValue.serverTimestamp(),
        })

        // 2. GIẢI PHÓNG AGENT NẾU ĐÃ TỪNG GÁN (Chống kẹt Agent bận)
        if (callData.assignedAgentId) {
          const agentRef = db.collection('agent_call_status').doc(callData.assignedAgentId)
          transaction.update(agentRef, {
            currentCallId: null,
            updatedAt: FieldValue.serverTimestamp(),
          })
        }
      })
    }

    lastVisibleDoc = snapshot.docs[snapshot.docs.length - 1]
    hasMore = snapshot.docs.length === BATCH_LIMIT
  }

  // ========================================================
  // NHÁNH 2: QUÉT CUỘC GỌI 'connecting' BỊ KẸT (SỬA LỖI BIẾN)
  // ========================================================
  const stuckConnectingThreshold = Timestamp.fromMillis(Date.now() - 20_000)
  const stuckConnectingSnapshot = await db.collection('calls')
    .where('status', '==', 'connecting')
    .where('updatedAt', '<=', stuckConnectingThreshold)
    .limit(BATCH_LIMIT)
    .get()

  // SỬA LỖI: DUYỆT stuckConnectingSnapshot.docs THAY VÌ staleCalls.docs
  for (const doc of stuckConnectingSnapshot.docs) {
    const data = doc.data() as VoiceCallRecord
    await db.runTransaction(async (transaction) => {
      const fresh = await transaction.get(doc.ref)
      if (fresh.data()?.status !== 'connecting') return

      transaction.update(doc.ref, {
        status: 'failed',
        endedAt: FieldValue.serverTimestamp(),
        endReason: 'connection_timeout',
        updatedAt: FieldValue.serverTimestamp(),
      })

      if (data.assignedAgentId) {
        transaction.update(db.collection('agent_call_status').doc(data.assignedAgentId), {
          currentCallId: null,
          updatedAt: FieldValue.serverTimestamp(),
        })
      }
    })
  }
})
```

---

### 6.4. Yêu cầu Index Firestore & Phân tích Chi phí Cloud Scheduler / Blaze Plan

#### A. Các chỉ mục kết hợp bắt buộc (Composite Indexes trong `firestore.indexes.json`):
Để Cloud Function Reaper và các query giao diện chạy được mà không gặp lỗi `FAILED_PRECONDITION: The query requires an index`, bắt buộc phải bổ sung 4 composite indexes sau:

```json
{
  "indexes": [
    {
      "collectionGroup": "calls",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "status", "order": "ASCENDING" },
        { "fieldPath": "expireAt", "order": "ASCENDING" }
      ]
    },
    {
      "collectionGroup": "calls",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "status", "order": "ASCENDING" },
        { "fieldPath": "updatedAt", "order": "ASCENDING" }
      ]
    },
    {
      "collectionGroup": "calls",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "customerId", "order": "ASCENDING" },
        { "fieldPath": "status", "order": "ASCENDING" }
      ]
    },
    {
      "collectionGroup": "calls",
      "queryScope": "COLLECTION",
      "fields": [
        { "fieldPath": "assignedAgentId", "order": "ASCENDING" },
        { "fieldPath": "status", "order": "ASCENDING" }
      ]
    }
  ]
}
```

#### B. Phân tích chi phí & Yêu cầu Firebase Blaze Plan:
- **Ràng buộc Cloud Functions v2:** Việc triển khai `onSchedule` sử dụng hạ tầng của Google Cloud Scheduler và Google Cloud Pub/Sub. Do đó, dự án Firebase **bắt buộc phải nâng cấp lên gói Blaze (Pay-as-you-go)**. Hệ thống không thể deploy function scheduled trên gói Spark (miễn phí).
- **Chi phí dự toán của Cloud Scheduler:**
  - Google Cloud miễn phí **3 jobs đầu tiên** trên mỗi billing account mỗi tháng.
  - Từ job thứ 4 trở đi, chi phí là **$0.10 / job / tháng**.
  - Tần suất chạy 1 phút/lần tạo ra ~43,200 lần gọi/tháng, hoàn toàn nằm trọn trong hạn mức miễn phí 2,000,000 lượt gọi Cloud Functions mỗi tháng của Google Cloud.
- **Phương án kiểm thử nội bộ trên Emulator (Không tốn chi phí):**
  Trong quá trình phát triển cục bộ và chạy test tự động (`npm run test:e2e`), Firebase Emulator không tự động kích hoạt Cloud Scheduler theo thời gian thực.
  $\rightarrow$ **Giải pháp:** Tách phần logic xử lý cốt lõi của Reaper thành hàm `executeReaperPass(db)`. Trong suite test, ta chỉ cần gọi trực tiếp hàm này để kiểm tra logic dọn dẹp mà không cần phụ thuộc vào Cloud Scheduler hay tài khoản thẻ tín dụng.

---

## 7. RÀ SOÁT & CHUẨN HÓA FIRESTORE SECURITY RULES (TÁCH BIỆT GET & LIST)

Quy tắc bảo mật được viết lại tách bạch hoàn toàn `get` và `list`, đồng thời khóa chặt subcollection chứa mã bí mật:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    
    // ... Giữ nguyên các hàm helper hiện tại: signedIn, activeProfile, isAdmin, isManager, isAgent, isCustomer, isStaff ...

    function userCustomerId() {
      return get(userProfilePath(request.auth.uid)).data.customerId;
    }

    // ==========================================
    // 1. COLLECTION: calls (Metadata công khai)
    // ==========================================
    match /calls/{callId} {
      // Quyền GET: Đọc 1 document cụ thể
      allow get: if activeProfile() && (
        isAdmin() ||
        isManager() ||
        (isAgent() && (
          resource.data.assignedAgentId == request.auth.uid ||
          resource.data.assignedAgentId == null ||
          resource.data.status in ['requested', 'ringing']
        )) ||
        (isCustomer() && resource.data.customerId == userCustomerId())
      );

      // Quyền LIST: Truy vấn danh sách
      // Khách hàng BẮT BUỘC phải kèm filter customerId == userCustomerId()
      allow list: if activeProfile() && (
        isAdmin() ||
        isManager() ||
        isAgent() ||
        (isCustomer() && resource.data.customerId == userCustomerId())
      );

      // Cấm client sửa dữ liệu cuộc gọi trực tiếp; mọi thay đổi qua Cloud Functions
      allow create, update, delete: if false;

      // ==========================================
      // SUBCOLLECTION: calls/{callId}/private
      // ==========================================
      match /private/{secretDoc} {
        // Khóa tuyệt đối: Chứa handshakeToken, chỉ Cloud Functions Admin SDK được truy cập
        allow read, write: if false;
      }
    }

    // ==========================================
    // 2. COLLECTION: agent_call_status
    // ==========================================
    match /agent_call_status/{agentUid} {
      // Quyền GET: Agent chỉ xem trạng thái của mình; Manager/Admin xem được tất cả
      allow get: if activeProfile() && (
        isAdmin() ||
        isManager() ||
        (isAgent() && request.auth.uid == agentUid)
      );

      // Quyền LIST: Chỉ Admin và Manager được phép list
      // Customer và Agent thông thường TUYỆT ĐỐI KHÔNG ĐƯỢC LIST
      allow list: if activeProfile() && (isAdmin() || isManager());

      // Cấm client tự cập nhật trạng thái trực tiếp
      allow create, update, delete: if false;
    }
  }
}
```

---

## 8. ĐÁNH GIÁ KHẢ NĂNG KẾT NỐI THỰC TẾ CỦA STUN / TURN (BỎ SỐ LIỆU ƯỚC TÍNH)

> [!CAUTION]
> **Loại bỏ hoàn toàn các tỷ lệ phần trăm phỏng đoán:**  
> Bản Stage 0.5 đã đưa ra các con số ước lượng (98%, 80-85%) mà không có dữ liệu đo kiểm thực nghiệm. Bản Stage 0.5.1 loại bỏ hoàn toàn các con số này và thay thế bằng đánh giá điều kiện kỹ thuật khách quan theo chuẩn RFC 5389 (STUN) và RFC 5766 (TURN).

### Phân tích điều kiện kỹ thuật & Ranh giới hoạt động:

1. **Cấu hình STUN-only (Giai đoạn Demo / Staging):**
   - **Cơ chế:** Dùng STUN của Google (`stun:stun.l.google.com:19302`) để xác định địa chỉ phản xạ (Server Reflexive Candidate).
   - **Điều kiện hoạt động được:** Thiết bị nằm trong cùng mạng cục bộ (LAN), hoặc sau các loại NAT độc lập (Endpoint-Independent Mapping - NAT hình nón).
   - **Điều kiện thất bại chắc chắn:**
     - Mạng di động 4G/5G sử dụng Carrier-Grade NAT (CGNAT) áp dụng cơ chế NAT đối xứng (Symmetric NAT) làm thay đổi số port trên mỗi đích đến khác nhau.
     - Mạng Wi-Fi văn phòng, doanh nghiệp, bệnh viện hoặc ngân hàng có tường lửa chặn giao thức UDP.
   - **Tuyên bố phạm vi:** STUN-only **chỉ là cấu hình thử nghiệm nội bộ**. Không cam kết cuộc gọi thực hiện được trên môi trường mạng ngoài Internet thực tế.
2. **Cấu hình TURN Relay (Bắt buộc cho Production):**
   - **Cơ chế:** Khi kết nối P2P trực tiếp bị chặn, dữ liệu âm thanh được mã hóa và chuyển tiếp qua máy chủ TURN trung gian (Relay Candidate).
   - **Điều kiện chuyển sang TURN Production:**
     - Phải dựng cụm máy chủ coturn tự host hoặc đăng ký dịch vụ managed TURN (Cloudflare Calls / Metered.ca).
     - Bắt buộc phải có backend Cloud Function cấp phát tài khoản TURN ngắn hạn (Ephemeral HMAC-SHA1 credentials) có thời hạn 15 phút, không nhúng tài khoản tĩnh vào frontend.
     - Phải hỗ trợ giao thức TURN qua cổng **TCP port 443 (TLS)** để có thể xuyên qua các tường lửa doanh nghiệp chặn UDP.
   - **Giới hạn không thể vượt qua (Không cam kết 100%):** Ngay cả khi có TURN, cuộc gọi vẫn sẽ thất bại nếu mạng của khách hàng nằm sau hệ thống Deep Packet Inspection (DPI) chặn lọc giao thức WebRTC/DTLS, hoặc khi người dùng bị mất kết nối mạng hoàn toàn.

---

## 9. BỘ KẾ HOẠCH KIỂM THỬ CẬP NHẬT TOÀN DIỆN (22 TEST CASES)

Bộ test plan được mở rộng từ 18 lên **22 test cases chuyên sâu**, bảo đảm bao phủ toàn bộ các khiếm khuyết vừa được khắc phục:

| Mã TC | Tên kịch bản kiểm thử | Tầng kiểm thử | Điều kiện kiểm thử | Kết quả kỳ vọng |
| :---: | :--- | :--- | :--- | :--- |
| **TC-01** | Customer hợp lệ yêu cầu gọi trong ticket của mình | Callable / Unit | Customer đã đăng nhập, ticket thuộc sở hữu của mình. | Yêu cầu thành công, tạo `calls/{callId}` với status `requested`. |
| **TC-02** | Customer gọi vào ticket của Customer khác | Callable / Unit | Customer A truyền `ticketId` của Customer B. | Backend ném lỗi `permission-denied` (`TICKET_ACCESS_DENIED`). |
| **TC-03** | Customer đọc trộm document cuộc gọi của người khác | Security Rules | Customer A chạy `getDoc(calls/{callBId})`. | Firestore Rules chặn truy cập với lỗi `Permission Denied`. |
| **TC-04** | Agent hợp lệ, đang active và available nhận cuộc gọi | Callable / Unit | Agent có `isActive = true`, `isAcceptingCalls = true`, `currentCallId = null`. | Nhận cuộc gọi thành công, chuyển status sang `accepted`. |
| **TC-05** | Agent đã bị vô hiệu hóa cố nhận cuộc gọi | Callable / Unit | Profile Agent có `isActive = false` hoặc Auth user disabled. | Backend ném lỗi ngay lập tức `ACCOUNT_DISABLED`. |
| **TC-06** | Agent ngoài phạm vi (out-of-scope) cố nhận cuộc gọi | Callable / Unit | Ticket đã gán cho Agent A, Agent B gửi request nhận. | Backend ném lỗi `permission-denied` (`TICKET_OUT_OF_SCOPE`). |
| **TC-07** | **Hai Agent cùng bấm nhận 1 cuộc gọi đồng thời** | Concurrency Test | Hai callable `acceptCustomerVoiceCall` gửi cùng lúc trên cùng 1 `callId`. | Đúng 1 Agent thành công; Agent còn lại nhận lỗi `CALL_ALREADY_ACCEPTED_OR_EXPIRED`. |
| **TC-08** | Cuộc gọi quá 45 giây không ai nhận | State Machine / Unit | Thời gian hiện tại $> expireAt$. | Lazy check hoặc Reaper chuyển trạng thái sang `expired` / `missed`. |
| **TC-09** | Chuyển trạng thái bất hợp lệ | Domain / Validation | Client yêu cầu chuyển từ `requested` nhảy cóc sang `connected`. | Validator từ chối với lỗi `INVALID_STATUS_TRANSITION`. |
| **TC-10** | Người dùng tắt tab khi đang gọi điện | Client / Integration | Kích hoạt sự kiện `window.beforeunload` khi call đang `connected`. | Client kích hoạt `endVoiceCall`, trạng thái chuyển sang `ended`. |
| **TC-11** | Dọn dẹp Microphone & MediaStream triệt để | Client / Browser | Kết thúc cuộc gọi hoặc component unmount. | Tất cả audio tracks được `track.stop()`, đèn báo mic trên tab trình duyệt tắt hoàn toàn. |
| **TC-12** | Kiểm tra hồi quy toàn bộ hệ thống | Regression Suite | Chạy lại toàn bộ test suite của CRM. | Toàn bộ **112 unit tests hiện có và rules tests** PASS 100%. |
| **TC-13** | **Peer ID giả mạo / Attacker gọi trộm Agent** | Security / WebRTC | Kẻ tấn công gọi tới `agentPeerId` với Nonce sai hoặc thiếu. | Callee Gate đối soát thất bại $\rightarrow$ lập tức gọi `incomingConnection.close()`, không bao giờ gọi `.answer()`. |
| **TC-14** | **Một Agent nhận hai cuộc gọi đồng thời** | Concurrency Test | Agent đang có `currentCallId !== null`, gửi request nhận tiếp cuộc gọi khác. | Transaction chặn đứng với lỗi `AGENT_ALREADY_IN_ANOTHER_CALL`. |
| **TC-15** | **Token hết hạn / Account bị disable giữa chừng** | Auth / Security | Token hết hạn hoặc tài khoản bị Admin disable khi đang gọi. | Mọi thao tác callable tiếp theo bị chặn với `ACCOUNT_DISABLED` / `UNAUTHENTICATED`. |
| **TC-16** | **Timeout Backend thực tế (Active Reaper)** | Scheduled Function | Chạy hàm `cleanupStaleVoiceCalls` với dữ liệu test quá hạn. | Tự động quét và chuyển toàn bộ cuộc gọi quá hạn sang `expired` / `failed`. |
| **TC-17** | **Kết nối một chiều (One-way Audio / ICE Fail)**| WebRTC / Error | Một bên nhận được stream nhưng bên kia lỗi mic hoặc ICE kẹt. | `connectionState` không đạt `connected` trong 20s $\rightarrow$ chuyển sang `failed`, dọn dẹp cả 2 đầu. |
| **TC-18** | **Ngắt mạng đột ngột khi đang đàm thoại** | Network Disruption | Giả lập ngắt kết nối mạng trên 1 client (Offline mode). | WebRTC phát hiện `disconnected`, sau 10s grace period chuyển sang `ended` với lý do `network_interrupted`. |
| **TC-19** | **Agent mở 2 tab cạnh tranh Session Lease** | Multi-Tab Test | Tab A đang giữ lease, Tab B gửi `acquireAgentTabSessionLease`. | Tab B bị từ chối trừ khi bấm "Tiếp quản"; khi Tab B tiếp quản, Tab A tự động hủy kết nối PeerJS. |
| **TC-20** | **Bảo vệ Subcollection bí mật `/private/handshake`** | Security Rules | Client thử gọi `getDoc(calls/{callId}/private/handshake)`. | Bị Firestore Rules chặn 100% với lỗi `Permission Denied` (`allow read: if false;`). |
| **TC-21** | **Xác nhận lưu lượng âm thanh thực qua getStats()** | WebRTC / Media | Giả lập `peerConnection` có track nhưng `bytesReceived === 0`. | Client phát hiện không có dữ liệu âm thanh $\rightarrow$ không kích hoạt `confirmVoiceCallConnected`. |
| **TC-22** | **Phân trang Reaper (> 50 cuộc gọi hết hạn)** | Scalability Test | Tạo 120 cuộc gọi hết hạn trong database test emulator. | Reaper xử lý phân trang qua các vòng lặp, cập nhật trọn vẹn 120 cuộc gọi mà không bị tràn bộ nhớ. |

---

## 10. DANH SÁCH QUYẾT ĐỊNH NGHIỆP VỤ CẦN NGƯỜI DÙNG PHÊ DUYỆT

Kính đề nghị Bạn xem xét và cho ý kiến chính thức về **4 quyết định nghiệp vụ và triển khai** sau để chốt hạ Stage 0.5.1:

| Mã QĐ | Nội dung quyết định | Phương án 1 (Khuyến nghị của Assistant) | Phương án 2 (Phương án thay thế) |
| :---: | :--- | :--- | :--- |
| **D1** | **Ràng buộc cuộc gọi của Khách hàng** | **Bắt buộc gắn với Ticket hoặc Chat:** Khách hàng chỉ được bấm gọi từ Ticket của mình hoặc phiên Chat đang có. Đảm bảo 100% phân quyền và lưu vết lịch sử hỗ trợ. | **Cho phép gọi tự do từ Portal:** Khách bấm gọi chung, hệ thống tự động sinh một Ticket rỗng có category là "Voice Call". |
| **D2** | **Cơ chế đổ chuông cho Agent** | **Ưu tiên Agent phụ trách ticket:** Nếu Agent phụ trách đang `isAcceptingCalls == true`, chỉ đổ chuông cho người đó. Sau 15s không bắt máy mới đổ chuông toàn bộ Agent trực. | **Đổ chuông Broadcast đồng thời:** Rung chuông tất cả Agent đang online; ai bấm trước nhận trước (First-come, first-served via Transaction). |
| **D3** | **Cơ chế Reaper trên Emulator vs Production** | **Môi trường Dev/Test dùng Trigger Script nội bộ; Production dùng Cloud Scheduler:** Không ép dự án phải bật thẻ tín dụng/Blaze Plan khi đang phát triển trên máy local. | **Bắt buộc bật Blaze Plan ngay từ giai đoạn demo:** Cấu hình Cloud Scheduler thật trên Firebase Cloud ngay từ ngày đầu. |
| **D4** | **Chính sách Signaling Server** | **Dùng PeerJS Cloud (`0.peerjs.com`) cho Demo; cấu hình tham số qua file `.env`:** Giữ môi trường gọn nhẹ, dễ dàng trỏ sang Self-hosted PeerServer trên Docker khi lên Production. | **Tự dựng Docker PeerServer ngay từ giai đoạn Demo:** Cần thêm cấu hình chạy container và mở port trên máy local. |

---

> [!IMPORTANT]
> **KẾT THÚC GIAI ĐOẠN STAGE 0.5.1:**  
> Toàn bộ 7 nhóm khiếm khuyết kiến trúc đã được xử lý triệt để, không còn mâu thuẫn bảo mật giữa Rules và Nonce, khắc phục lỗi Reaper, hoàn thiện mô hình Presence và 2 luồng gọi. Mã nguồn dự án vẫn được bảo toàn nguyên vẹn.  
> **Hệ thống đã hoàn toàn sẵn sàng chuyển sang Giai đoạn 1 (Triển khai Backend Authorization & Models) ngay khi bạn duyệt các quyết định trên.**
