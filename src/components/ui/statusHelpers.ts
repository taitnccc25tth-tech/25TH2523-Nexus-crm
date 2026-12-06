export type BadgeTone =
  | 'neutral'
  | 'indigo'
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'purple'

export function ticketStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'new':
      return 'indigo'
    case 'in_progress':
    case 'open':
      return 'info'
    case 'waiting_customer':
    case 'pending':
      return 'warning'
    case 'resolved':
      return 'success'
    case 'closed':
      return 'neutral'
    default:
      return 'neutral'
  }
}

export function ticketStatusLabel(status: string): string {
  switch (status) {
    case 'new':
      return 'Mới'
    case 'in_progress':
    case 'open':
      return 'Đang xử lý'
    case 'waiting_customer':
    case 'pending':
      return 'Chờ khách hàng'
    case 'resolved':
      return 'Đã giải quyết'
    case 'closed':
      return 'Đã đóng'
    default:
      return status
  }
}

export function ticketPriorityTone(priority: string): BadgeTone {
  switch (priority) {
    case 'urgent':
      return 'danger'
    case 'high':
      return 'warning'
    case 'normal':
      return 'indigo'
    case 'low':
      return 'neutral'
    default:
      return 'neutral'
  }
}

export function ticketPriorityLabel(priority: string): string {
  switch (priority) {
    case 'urgent':
      return 'Khẩn cấp'
    case 'high':
      return 'Cao'
    case 'normal':
      return 'Bình thường'
    case 'low':
      return 'Thấp'
    default:
      return priority
  }
}

export function conversationStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'bot':
      return 'purple'
    case 'waiting_agent':
      return 'warning'
    case 'assigned':
      return 'success'
    case 'closed':
      return 'neutral'
    default:
      return 'neutral'
  }
}

export function conversationStatusLabel(status: string): string {
  switch (status) {
    case 'bot':
      return 'AI Bot'
    case 'waiting_agent':
      return 'Chờ nhân viên'
    case 'assigned':
      return 'Đã phân công'
    case 'closed':
      return 'Đã đóng'
    default:
      return status
  }
}

export function roleBadgeTone(role: string): BadgeTone {
  switch (role) {
    case 'admin':
      return 'indigo'
    case 'manager':
      return 'purple'
    case 'agent':
      return 'info'
    case 'customer':
      return 'success'
    default:
      return 'neutral'
  }
}

export function roleDisplayLabel(role: string): string {
  switch (role) {
    case 'admin':
      return 'Quản trị viên'
    case 'manager':
      return 'Quản lý'
    case 'agent':
      return 'Nhân viên'
    case 'customer':
      return 'Khách hàng'
    default:
      return role
  }
}

export function customerSegmentTone(segment: string): BadgeTone {
  switch (segment) {
    case 'vip':
      return 'purple'
    case 'enterprise':
      return 'indigo'
    case 'sme':
      return 'info'
    case 'standard':
    default:
      return 'neutral'
  }
}

export function kbStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'published':
      return 'success'
    case 'draft':
      return 'warning'
    case 'archived':
      return 'neutral'
    default:
      return 'neutral'
  }
}

export function kbStatusLabel(status: string): string {
  switch (status) {
    case 'published':
      return 'Đã xuất bản'
    case 'draft':
      return 'Bản nháp'
    case 'archived':
      return 'Lưu trữ'
    default:
      return status
  }
}
