import { apiGet, apiPatch, apiPost } from '../../lib/api'
import { parseApiDate } from '../../lib/timestamps'

export const CUSTOMER_SEGMENTS = ['trial', 'standard', 'vip', 'enterprise'] as const
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number]

export const CUSTOMER_STATUSES = ['lead', 'active', 'suspended', 'churned'] as const
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number]

export interface CustomerRecord {
  id: string
  fullName: string
  email: string
  phone: string
  company: string
  tags: string[]
  segment: string
  customerStatus?: CustomerStatus
  activatedAt?: Date | null
  churnedAt?: Date | null
  subscriptionEndAt?: Date | null
  assignedAgentId: string | null
  createdAt: Date | null
  updatedAt: Date | null
}

export interface CustomerInput {
  fullName: string
  email: string
  phone: string
  company: string
  tags: string[]
  segment: CustomerSegment
  customerStatus?: CustomerStatus
  activatedAt?: Date | null
  churnedAt?: Date | null
  subscriptionEndAt?: Date | null
  assignedAgentId: string | null
}

export interface CustomerStaff {
  uid: string
  displayName: string
  teamId: string | null
}

export interface CustomerActivity {
  id: string
  type: string
  actorUid: string
  summary: string
  changes: Array<{ field: string; from: unknown; to: unknown }>
  createdAt: Date | null
}

function mapCustomerApi(raw: Record<string, unknown>): CustomerRecord {
  return {
    id: String(raw.id ?? ''),
    fullName: typeof raw.fullName === 'string' ? raw.fullName : '',
    email: typeof raw.email === 'string' ? raw.email : '',
    phone: typeof raw.phone === 'string' ? raw.phone : '',
    company: typeof raw.company === 'string' ? raw.company : '',
    tags: Array.isArray(raw.tags)
      ? raw.tags.filter((tag: unknown): tag is string => typeof tag === 'string')
      : [],
    segment: typeof raw.segment === 'string' ? raw.segment : 'standard',
    customerStatus:
      typeof raw.customerStatus === 'string' &&
      CUSTOMER_STATUSES.includes(raw.customerStatus as CustomerStatus)
        ? (raw.customerStatus as CustomerStatus)
        : undefined,
    activatedAt: parseApiDate(raw.activatedAt as string | null),
    churnedAt: parseApiDate(raw.churnedAt as string | null),
    subscriptionEndAt: parseApiDate(raw.subscriptionEndAt as string | null),
    assignedAgentId: typeof raw.assignedAgentId === 'string' ? raw.assignedAgentId : null,
    createdAt: parseApiDate(raw.createdAt as string | null),
    updatedAt: parseApiDate(raw.updatedAt as string | null),
  }
}

export async function listCustomers(_agentUid: string | null): Promise<CustomerRecord[]> {
  const data = await apiGet<{ customers: Array<Record<string, unknown>> }>('/api/customers')
  return data.customers
    .map(mapCustomerApi)
    .sort((left, right) => left.fullName.localeCompare(right.fullName, 'vi'))
}

export async function getCustomer(customerId: string): Promise<CustomerRecord | null> {
  try {
    const data = await apiGet<{ customer: Record<string, unknown> }>(
      `/api/customers/${encodeURIComponent(customerId)}`,
    )
    return data.customer ? mapCustomerApi(data.customer) : null
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'not-found') {
      return null
    }
    throw err
  }
}

export async function getCustomerActivity(customerId: string): Promise<CustomerActivity[]> {
  const data = await apiGet<{
    events: Array<{
      id: string
      type: string
      actorUid: string
      summary: string
      changes: Array<{ field: string; from: unknown; to: unknown }>
      createdAt: string | null
    }>
  }>(`/api/customers/${encodeURIComponent(customerId)}/events`)

  return data.events.map((item) => ({
    id: item.id,
    type: item.type,
    actorUid: item.actorUid,
    summary: item.summary,
    changes: Array.isArray(item.changes) ? item.changes : [],
    createdAt: parseApiDate(item.createdAt),
  }))
}

export async function listCustomerStaff(): Promise<CustomerStaff[]> {
  const data = await apiGet<{ staff: CustomerStaff[] }>('/api/customers/staff')
  return data.staff
}

export async function createCustomer(
  input: CustomerInput,
  confirmDuplicate = false,
): Promise<string> {
  const data = await apiPost<{ customerId: string }>('/api/customers', {
    ...input,
    confirmDuplicate,
  })
  return data.customerId
}

export async function updateCustomer(customerId: string, input: CustomerInput): Promise<void> {
  await apiPatch(`/api/customers/${encodeURIComponent(customerId)}`, {
    fullName: input.fullName,
    email: input.email,
    phone: input.phone,
    company: input.company,
    tags: input.tags,
    segment: input.segment,
    assignedAgentId: input.assignedAgentId,
  })
}

export function errorMessage(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : ''
  if (code.includes('permission-denied')) {
    return 'Bạn không có quyền xem hoặc thay đổi dữ liệu này.'
  }
  if (code.includes('unauthenticated')) {
    return 'Phiên đăng nhập không còn hợp lệ. Vui lòng đăng nhập lại.'
  }
  if (code.includes('unavailable') || code.includes('deadline-exceeded')) {
    return 'Không thể kết nối dịch vụ. Hãy kiểm tra mạng và thử lại.'
  }
  if (code.includes('already-exists')) {
    return 'Thông tin trùng với một khách hàng đã có (email hoặc số điện thoại). Hãy xác nhận để tiếp tục.'
  }
  if (code.includes('not-found')) {
    return 'Không tìm thấy hồ sơ khách hàng hoặc nhân viên được chọn.'
  }
  if (error instanceof Error && error.message) return error.message
  return 'Đã xảy ra lỗi không xác định. Vui lòng thử lại.'
}

export function displayDate(value: Date | null): string {
  return value
    ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(value)
    : '—'
}
