import { useEffect, useState } from 'react'
import { Cloud, LogOut, Mail, RotateCcw, Shield, UserRound } from 'lucide-react'
import { Alert, Badge, PageHeader, roleBadgeTone, roleDisplayLabel } from '../../components/ui'
import { apiGet } from '../../lib/api'
import { useAuth } from '../auth/AuthContext'
import { WaitingMusicPanel } from './WaitingMusicPanel'

interface ServerHealth {
  ok: boolean
  database?: string
  storage?: string
  realtime?: string
  geminiConfigured?: boolean
}

export function SettingsPage() {
  const { profile, user, sendPasswordReset, signOut } = useAuth()
  const [health, setHealth] = useState<ServerHealth | null>(null)
  const [resetBusy, setResetBusy] = useState(false)
  const [signOutBusy, setSignOutBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void apiGet<ServerHealth>('/api/health', { skipAuth: true })
      .then((res) => {
        if (!cancelled) setHealth(res)
      })
      .catch(() => {
        if (!cancelled) setHealth({ ok: false })
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function resetPassword() {
    if (!profile?.email || resetBusy) return
    setResetBusy(true)
    setMessage(null)
    setError(null)
    try {
      const res = await sendPasswordReset(profile.email)
      setMessage(
        res.devResetLink
          ? `Liên kết đặt lại mật khẩu (dev): ${res.devResetLink}`
          : 'Nếu tài khoản hợp lệ, hệ thống sẽ gửi hướng dẫn đặt lại mật khẩu tới email của bạn.',
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể yêu cầu đặt lại mật khẩu.')
    } finally {
      setResetBusy(false)
    }
  }

  async function handleSignOut() {
    if (signOutBusy) return
    setSignOutBusy(true)
    setError(null)
    try {
      await signOut()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể đăng xuất.')
      setSignOutBusy(false)
    }
  }

  const apiConnected = Boolean(health?.ok)

  return (
    <section className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        eyebrow="Workspace Settings"
        title="Cài đặt & Kết nối"
        description="Thông tin tài khoản đang đăng nhập và trạng thái kết nối máy chủ PostgreSQL API."
      />

      {error && <Alert tone="error">{error}</Alert>}
      {message && <Alert tone="success">{message}</Alert>}

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card p-6">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-4">
            <h2 className="panel-title flex items-center gap-2">
              <UserRound size={16} className="text-indigo-600" />
              <span>Tài khoản đang đăng nhập</span>
            </h2>
            {profile && (
              <Badge tone={roleBadgeTone(profile.role)}>{roleDisplayLabel(profile.role)}</Badge>
            )}
          </div>

          <dl className="mt-4 divide-y divide-slate-100 text-sm">
            <InfoRow label="Họ và tên" value={profile?.displayName ?? 'Chưa có'} />
            <InfoRow label="Email" value={profile?.email ?? user?.email ?? 'Chưa có'} />
            <InfoRow
              label="Trạng thái hồ sơ"
              value={profile?.isActive ? 'Đang hoạt động · Đã xác thực backend' : 'Không khả dụng'}
            />
            <InfoRow label="Team ID" value={profile?.teamId ?? 'Chưa gán'} mono />
            <InfoRow label="Customer ID" value={profile?.customerId ?? 'Chưa gán'} mono />
            <InfoRow
              label="Xác thực"
              value={user ? 'Đã đăng nhập (JWT)' : 'Chưa có phiên đăng nhập'}
            />
            <InfoRow
              label="Đăng nhập gần nhất"
              value={user?.metadata.lastSignInTime ?? 'Không khả dụng'}
            />
          </dl>
        </section>

        <section className="card p-6">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-4">
            <h2 className="panel-title flex items-center gap-2">
              <Cloud size={16} className="text-indigo-600" />
              <span>Kết nối hệ thống PostgreSQL</span>
            </h2>
            <Badge tone={apiConnected ? 'success' : 'warning'} dot>
              {apiConnected ? 'Đã kết nối' : 'Đang kiểm tra'}
            </Badge>
          </div>

          <dl className="mt-4 divide-y divide-slate-100 text-sm">
            <InfoRow
              label="Cơ sở dữ liệu"
              value={apiConnected ? `PostgreSQL (${health?.database ?? 'pg'})` : 'Chưa kết nối'}
            />
            <InfoRow
              label="Thời gian thực (Realtime)"
              value={apiConnected ? 'Socket.IO đã sẵn sàng' : 'Không khả dụng'}
            />
            <InfoRow
              label="Lưu trữ nhạc chờ"
              value={apiConnected ? 'Local Disk Storage (Signed Stream)' : 'Không khả dụng'}
            />
            <InfoRow
              label="Gemini AI"
              value={health?.geminiConfigured ? 'Đã cấu hình API key' : 'Chưa cấu hình GEMINI_API_KEY'}
            />
            <InfoRow
              label="Xác minh hồ sơ backend"
              value={profile?.uid ? 'Thành công trong phiên này' : 'Chưa xác nhận'}
            />
          </dl>
        </section>
      </div>

      {profile?.role === 'admin' && <WaitingMusicPanel />}

      <section className="card p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="panel-title flex items-center gap-2">
              <Shield size={16} className="text-indigo-600" />
              <span>Thao tác tài khoản</span>
            </h2>
            <p className="panel-subtitle">
              Tạo liên kết đặt lại mật khẩu an toàn được xác thực trực tiếp trên máy chủ PostgreSQL.
            </p>
          </div>
          {profile?.email && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-600">
              <Mail size={13} className="text-slate-400" />
              {profile.email}
            </span>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5">
          <button
            className="secondary-button"
            type="button"
            onClick={() => void resetPassword()}
            disabled={resetBusy || !profile?.email}
          >
            <RotateCcw size={15} />
            <span>{resetBusy ? 'Đang gửi yêu cầu…' : 'Gửi email đặt lại mật khẩu'}</span>
          </button>
          <button
            className="danger-button"
            type="button"
            onClick={() => void handleSignOut()}
            disabled={signOutBusy}
          >
            <LogOut size={15} />
            <span>{signOutBusy ? 'Đang đăng xuất…' : 'Đăng xuất'}</span>
          </button>
        </div>
      </section>
    </section>
  )
}

function InfoRow({
  label,
  value,
  mono = false,
}: {
  label: string
  value: string
  mono?: boolean
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 py-2.5">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd
        className={`text-right text-slate-900 break-all ${
          mono ? 'font-mono text-xs' : 'text-sm font-medium'
        }`}
      >
        {value}
      </dd>
    </div>
  )
}
