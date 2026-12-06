# 04 — Sequence diagram

Các sơ đồ dùng Mermaid, phản ánh đúng callable và collection trong mã nguồn.

## 1. Đăng nhập và nạp hồ sơ

```mermaid
sequenceDiagram
  actor U as Người dùng
  participant SPA as React SPA
  participant AUTH as Firebase Auth
  participant FN as getMyProfile
  participant FS as Firestore
  U->>SPA: email + password
  SPA->>AUTH: signInWithEmailAndPassword
  AUTH-->>SPA: ID token + uid
  SPA->>FN: callable (ID token)
  FN->>AUTH: getUser(uid)
  FN->>FS: users/{uid}.get()
  alt profile hợp lệ, active, email khớp
    FN-->>SPA: UserProfile
    SPA->>FS: đọc dữ liệu theo Rules
  else thiếu/sai profile hoặc disabled
    FN-->>SPA: HttpsError tương ứng
  end
```

## 2. Tạo khách hàng

```mermaid
sequenceDiagram
  actor A as Admin/Manager/Agent
  participant SPA
  participant FN as createCustomer
  participant FS as Firestore
  A->>SPA: nhập hồ sơ
  SPA->>FN: customerInputSchema
  FN->>FN: requireRole(staff)
  FN->>FN: chuẩn hóa email/tags
  FN->>FS: users/{assignedAgentId}.get()
  alt agent không tồn tại/inactive
    FN-->>SPA: ASSIGNED_AGENT_NOT_FOUND
  else hợp lệ
    FN->>FS: batch create customers/{id}
    FN->>FS: batch create customers/{id}/events
    FN-->>SPA: customerId
  end
```

## 3. Tạo ticket và cấp số

```mermaid
sequenceDiagram
  actor U as Customer/Staff
  participant SPA
  participant FN as createTicket
  participant CNT as allocateTicketNumber
  participant FS as Firestore
  U->>SPA: subject/description/priority
  SPA->>FN: createTicketSchema
  FN->>FN: requireActiveProfile + kiểm tra role/scope
  FN->>FS: customers/{customerId}.get()
  FN->>CNT: transaction ticket_counters/tickets
  CNT-->>FN: NX-YYYY-000001
  FN->>FS: create tickets/{id}
  FN->>FS: create tickets/{id}/events ticket_created
  opt có assignedAgentId
    FN->>FS: create events assigned
  end
  FN-->>SPA: ticketId + ticketNumber
```

## 4. Chat + AI + handoff

```mermaid
sequenceDiagram
  actor C as Customer
  participant SPA
  participant SM as sendMessage
  participant AA as askAssistant
  participant KR as retrieveKnowledge
  participant G as Gemini
  participant HH as requestAssistantHandoff
  participant FS as Firestore
  C->>SPA: gửi câu hỏi
  SPA->>SM: sendMessage(conversationId, content)
  SM->>FS: create messages + update lastMessageAt
  SPA->>AA: askAssistant(question)
  AA->>AA: rate limit + detectAssistantIntent
  alt injection/ambiguous
    AA-->>SPA: trả lời cố định, không gọi model
  else câu hỏi hợp lệ
    AA->>KR: retrieveKnowledge(question)
    KR->>FS: query knowledge_articles status=published limit 50
    alt không có snippet đạt ngưỡng 0.34
      AA-->>SPA: grounded=false, requiresHandoff=true
      SPA->>HH: requestAssistantHandoff
      HH->>FS: tạo ticket source=chatbot (nếu chưa có)
      HH->>FS: conversation status=waiting_agent
    else có snippet
      AA->>G: generateContent(context + question)
      G-->>AA: answer + usage
      AA->>FS: ai_logs (metadata)
      AA-->>SPA: answer + citations
    end
  end
```

## 5. Đổi trạng thái ticket

```mermaid
sequenceDiagram
  actor S as Staff
  participant FN as changeTicketStatus
  participant FS as Firestore
  S->>FN: ticketId + status mới
  FN->>FS: tickets/{id}.get()
  FN->>FN: assertTicketAccess + canTransitionTicketStatus
  alt transition không hợp lệ
    FN-->>S: INVALID_STATUS_TRANSITION
  else hợp lệ
    FN->>FS: update status, resolvedAt, firstResponseAt
    FN->>FS: create tickets/{id}/events status_changed
    FN-->>S: ok
  end
```

## 6. Provision user

```mermaid
sequenceDiagram
  actor A as Admin
  participant FN as provisionUser
  participant AUTH as Firebase Auth
  participant FS as Firestore
  A->>FN: email/displayName/role/teamId/customerId
  FN->>FN: requireRole(admin) + Zod strict
  FN->>AUTH: createUser
  FN->>FS: users/{uid}.create(profile)
  FN->>AUTH: generatePasswordResetLink
  alt lỗi sau khi tạo Auth
    FN->>FS: delete profile
    FN->>AUTH: deleteUser
    FN-->>A: USER_PROVISIONING_FAILED / CLEANUP_REQUIRED
  else thành công
    FN-->>A: uid + reset link
  end
```

## 7. Knowledge publish → retrieval

```mermaid
sequenceDiagram
  actor M as Manager/Admin
  participant KA as knowledgeArticles
  participant FS as Firestore
  participant AA as askAssistant
  M->>KA: create/update article status=published
  KA->>FS: knowledge_articles/{id}
  Note over AA: về sau
  AA->>FS: where status == published limit 50
  FS-->>AA: bài published
  AA->>AA: scoreArticle + ngưỡng 0.34
```
