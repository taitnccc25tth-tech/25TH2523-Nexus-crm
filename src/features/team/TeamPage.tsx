import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ExternalLink, UserPlus, UsersRound } from 'lucide-react'
import { EmptyState } from '../../components/feedback/States'
import {
  Alert,
  Badge,
  PageHeader,
  TableSkeleton,
  roleBadgeTone,
  roleDisplayLabel,
} from '../../components/ui'
import { apiGet, apiPost } from '../../lib/api'
import { useAuth } from '../auth/AuthContext'

type ProvisionRole = 'manager' | 'agent' | 'customer'
type TeamMember = {
  uid: string
  displayName: string
  email: string
  role: string
  teamId?: string | null
  customerId?: string | null
  isActive: boolean
}

function errorMessage(cause: unknown) {
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause
      ? String((cause as { code: unknown }).code)
      : ''
  if (code.includes('permission-denied'))
    return 'Tài khoản không được phép liệt kê danh sách người dùng. Vui lòng kiểm tra quyền truy cập ở backend.'
  if (code.includes('already-exists')) return 'Email này đã được đăng ký trong hệ thống.'
  return cause instanceof Error ? cause.message : 'Thao tác không thể hoàn tất.'
}

function memberInitials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(-2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || 'U'
  )
}

export function TeamPage() {
  const { profile } = useAuth()
  const [members, setMembers] = useState<TeamMember[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [role, setRole] = useState<ProvisionRole>('agent')
  const [teamId, setTeamId] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [success, setSuccess] = useState<{ email: string; passwordResetLink: string } | null>(null)

  const loadMembers = useCallback(async () => {
    if (!profile) {
      setLoadError('Hồ sơ người dùng chưa sẵn sàng.')
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError(null)
    try {
      const data = await apiGet<{ members: TeamMember[] }>('/api/team/members')
      setMembers(data.members)
    } catch (cause) {
      setMembers([])
      setLoadError(errorMessage(cause))
    } finally {
      setLoading(false)
    }
  }, [profile])

  useEffect(() => {
    void Promise.resolve().then(loadMembers)
  }, [loadMembers])

  async function provision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting || profile?.role !== 'admin') return
    setFormError(null)
    setSuccess(null)
    setSubmitting(true)
    try {
      const result = await apiPost<{ uid: string; email: string; passwordResetLink: string }>(
        '/api/team/provision',
        {
          email: email.trim(),
          displayName: displayName.trim(),
          role,
          ...(role === 'customer'
            ? { customerId: customerId.trim() || null, teamId: null }
            : { teamId: teamId.trim() || null, customerId: null }),
        },
      )
      setSuccess({
        email: result.email,
        passwordResetLink: result.passwordResetLink,
      })
      setEmail('')
      setDisplayName('')
      setTeamId('')
      setCustomerId('')
      await loadMembers()
    } catch (cause) {
      setFormError(errorMessage(cause))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="space-y-6">
      <PageHeader
        eyebrow="Access Management"
        title="Đội ngũ & Phân quyền"
        description="Quản lý danh sách nhân viên và tài khoản khách hàng được cấp quyền trong hệ thống."
        meta={
          !loading && !loadError ? (
            <Badge tone="neutral" className="tabular-nums">
              {members.length} tài khoản
            </Badge>
          ) : undefined
        }
      />

      {profile?.role === 'admin' ? (
        <form className="card space-y-5 p-6" onSubmit={provision}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="panel-title flex items-center gap-2">
                <UserPlus size={16} className="text-indigo-600" />
                <span>Cấp tài khoản mới</span>
              </h2>
              <p className="panel-subtitle">
                Hỗ trợ tạo tài khoản Quản lý (manager), Nhân viên (agent) hoặc Khách hàng
                (customer). Tài khoản Admin không tạo qua biểu mẫu này.
              </p>
            </div>
            <Badge tone="indigo">Chỉ quản trị viên</Badge>
          </div>

          {formError && <Alert tone="error">{formError}</Alert>}
          {success && (
            <Alert tone="success">
              <p className="font-medium">
                Đã tạo tài khoản cho <strong>{success.email}</strong>. Gửi liên kết đặt mật khẩu qua
                kênh riêng tư và không ghi vào ticket hoặc kênh công khai.
              </p>
              <a
                className="mt-2 inline-flex items-center gap-1.5 break-all text-xs font-semibold text-emerald-900 underline"
                href={success.passwordResetLink}
                rel="noreferrer"
                target="_blank"
              >
                <ExternalLink size={13} />
                <span>Mở liên kết đặt mật khẩu</span>
              </a>
            </Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="form-label" htmlFor="team-display-name">
                Họ và tên <span className="text-rose-600">*</span>
              </label>
              <input
                id="team-display-name"
                className="form-input"
                maxLength={120}
                required
                placeholder="Nguyễn Văn A"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
            </div>

            <div>
              <label className="form-label" htmlFor="team-email">
                Email <span className="text-rose-600">*</span>
              </label>
              <input
                id="team-email"
                className="form-input"
                type="email"
                maxLength={254}
                required
                placeholder="member@company.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>

            <div>
              <label className="form-label" htmlFor="team-role">
                Vai trò được cấp
              </label>
              <select
                id="team-role"
                className="form-select"
                value={role}
                onChange={(event) => setRole(event.target.value as ProvisionRole)}
              >
                <option value="agent">Nhân viên (Agent)</option>
                <option value="manager">Quản lý (Manager)</option>
                <option value="customer">Khách hàng (Customer)</option>
              </select>
            </div>

            {role === 'customer' ? (
              <div>
                <label className="form-label" htmlFor="team-customer-id">
                  Customer ID <span className="text-rose-600">*</span>
                </label>
                <input
                  id="team-customer-id"
                  className="form-input"
                  maxLength={128}
                  required
                  placeholder="Mã hồ sơ khách hàng liên kết"
                  value={customerId}
                  onChange={(event) => setCustomerId(event.target.value)}
                />
              </div>
            ) : (
              <div>
                <label className="form-label" htmlFor="team-group-id">
                  Team ID (tùy chọn)
                </label>
                <input
                  id="team-group-id"
                  className="form-input"
                  maxLength={128}
                  placeholder="support-tier-1"
                  value={teamId}
                  onChange={(event) => setTeamId(event.target.value)}
                />
              </div>
            )}
          </div>

          <div className="flex justify-end border-t border-slate-100 pt-4">
            <button className="primary-button" type="submit" disabled={submitting}>
              <UserPlus size={15} />
              <span>{submitting ? 'Đang khởi tạo…' : 'Cấp tài khoản'}</span>
            </button>
          </div>
        </form>
      ) : (
        <Alert tone="info">
          Chức năng cấp tài khoản chỉ dành cho Quản trị viên, tương ứng với quyền gọi hàm{' '}
          <code>provisionUser</code> ở backend.
        </Alert>
      )}

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
          <h2 className="panel-title flex items-center gap-2">
            <UsersRound size={17} className="text-indigo-600" />
            <span>Hồ sơ người dùng</span>
          </h2>
          {!loading && !loadError && (
            <Badge tone="neutral" className="tabular-nums">
              {members.length} thành viên
            </Badge>
          )}
        </div>

        {loading ? (
          <div className="p-4">
            <TableSkeleton rows={5} columns={4} />
          </div>
        ) : loadError ? (
          <div className="p-5">
            <Alert tone="warning">{loadError}</Alert>
          </div>
        ) : members.length === 0 ? (
          <div className="py-12">
            <EmptyState
              icon={<UsersRound size={20} />}
              title="Chưa có hồ sơ người dùng"
              description="Chưa có tài khoản nào khả dụng để hiển thị."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table min-w-[680px]">
              <thead>
                <tr>
                  <th>Thành viên</th>
                  <th>Vai trò</th>
                  <th>Trạng thái</th>
                  <th>Phạm vi liên kết</th>
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr key={member.uid}>
                    <td>
                      <div className="flex items-center gap-3">
                        <span className="avatar h-9 w-9 text-xs">
                          {memberInitials(member.displayName)}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-slate-900">
                            {member.displayName}
                          </div>
                          <div className="truncate text-xs text-slate-500">{member.email}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <Badge tone={roleBadgeTone(member.role)}>
                        {roleDisplayLabel(member.role)}
                      </Badge>
                    </td>
                    <td>
                      <Badge tone={member.isActive ? 'success' : 'danger'} dot>
                        {member.isActive ? 'Đang hoạt động' : 'Vô hiệu hóa'}
                      </Badge>
                    </td>
                    <td className="font-mono text-xs text-slate-600">
                      {member.role === 'customer'
                        ? `Customer: ${member.customerId ?? 'Chưa gán'}`
                        : `Team: ${member.teamId ?? 'Chưa gán'}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  )
}
