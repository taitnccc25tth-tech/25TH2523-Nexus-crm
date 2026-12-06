/**
 * Translates backend Voice Calling HttpsError codes and WebRTC/Browser errors
 * into clear Vietnamese UI messages. Pure function with zero runtime side effects.
 */
export function formatVoiceError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '')
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : ''
  const combined = `${code} ${message}`

  if (combined.includes('ACTIVE_CALL_EXISTS')) {
    return 'Bạn đang có một cuộc gọi hoạt động. Vui lòng kết thúc cuộc gọi hiện tại trước khi gọi mới.'
  }
  if (combined.includes('CUSTOMER_ALREADY_IN_CALL')) {
    return 'Khách hàng hiện đang bận trong một cuộc gọi khác.'
  }
  if (
    combined.includes('AGENT_ALREADY_IN_ANOTHER_CALL') ||
    combined.includes('AGENT_ALREADY_IN_CALL')
  ) {
    return 'Bạn đang xử lý một cuộc gọi khác và không thể nhận thêm cùng lúc.'
  }
  if (combined.includes('AMBIGUOUS_CUSTOMER_ACCOUNT_TARGET')) {
    return 'Tổ chức này có nhiều tài khoản Portal. Vui lòng chọn đúng người nhận trước khi gọi.'
  }
  if (combined.includes('CUSTOMER_PORTAL_ACCOUNT_NOT_FOUND')) {
    return 'Khách hàng chưa có tài khoản Cổng khách hàng đang hoạt động để nhận cuộc gọi.'
  }
  if (combined.includes('CANNOT_TAKEOVER_DURING_ACTIVE_CALL')) {
    return 'Tab khác đang có cuộc gọi đang diễn ra nên không thể chiếm quyền phiên trực lúc này.'
  }
  if (combined.includes('AGENT_SESSION_LEASE')) {
    return 'Phiên trực thoại của tab này đã hết hạn hoặc đã chuyển sang tab khác. Vui lòng bật lại phiên trực.'
  }
  if (combined.includes('TICKET_CLOSED') || combined.includes('CONVERSATION_CLOSED')) {
    return 'Hồ sơ này đã đóng nên không thể khởi tạo cuộc gọi thoại.'
  }
  if (combined.includes('RATE_LIMIT_EXCEEDED')) {
    return 'Bạn thao tác gọi quá nhanh. Vui lòng thử lại sau một phút.'
  }
  if (combined.includes('ACCOUNT_DISABLED')) {
    return 'Tài khoản đã bị vô hiệu hóa.'
  }
  if (combined.includes('CALL_ALREADY_ACCEPTED_OR_CLOSED')) {
    return 'Cuộc gọi này đã được nhân viên khác tiếp nhận hoặc đã kết thúc.'
  }
  if (combined.includes('CALL_EXPIRED')) {
    return 'Cuộc gọi đã hết thời gian chờ.'
  }
  if (
    combined.includes('HANDSHAKE_EXPIRED_OR_REVOKED') ||
    combined.includes('HANDSHAKE_RETRY_EXHAUSTED')
  ) {
    return 'Phiên xác thực kết nối âm thanh đã hết hạn. Vui lòng thử gọi lại.'
  }
  if (combined.includes('CALLER_NOT_BACKEND_AUTHORIZED')) {
    return 'Đang đồng bộ xác thực kết nối âm thanh. Vui lòng chờ giây lát hoặc thử gọi lại.'
  }
  if (combined.includes('CALL_NOT_READY_FOR_HANDSHAKE')) {
    return 'Cuộc gọi chưa sẵn sàng thiết lập kết nối âm thanh hoặc đã kết thúc.'
  }
  if (combined.includes('PEER_SIGNALING_OPEN_TIMEOUT')) {
    return 'Không thể kết nối máy chủ tín hiệu PeerJS. Vui lòng kiểm tra mạng và thử lại.'
  }
  if (combined.includes('deadline-exceeded')) {
    return 'Máy chủ phản hồi quá thời gian chờ. Vui lòng thử lại.'
  }
  if (combined.includes('NotAllowedError') || combined.includes('MIC_PERMISSION_DENIED')) {
    return 'Trình duyệt chưa được cấp quyền truy cập micro. Vui lòng cấp quyền micro rồi thử lại.'
  }
  if (combined.includes('NotFoundError') || combined.includes('MIC_NOT_FOUND')) {
    return 'Không tìm thấy thiết bị micro trên máy tính của bạn.'
  }
  if (combined.includes('permission-denied')) {
    return 'Bạn không có quyền thực hiện thao tác cuộc gọi này.'
  }
  return message || 'Đã xảy ra lỗi trong quá trình xử lý cuộc gọi thoại.'
}
