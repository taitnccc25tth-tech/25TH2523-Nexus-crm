import { useState, type FormEvent, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Headphones,
  ShieldCheck,
  Ticket,
  TriangleAlert,
} from 'lucide-react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from './AuthContext'
import { LoadingState } from '../../components/feedback/States'

function AuthBrand() {
  return (
    <div className="brand">
      <div className="brand-mark" aria-hidden="true">
        <Headphones size={17} strokeWidth={2.2} />
      </div>
      <div>
        <div className="brand-title">
          NexusCRM <span className="text-indigo-300">AI</span>
        </div>
        <div className="brand-subtitle">Customer Platform</div>
      </div>
    </div>
  )
}

function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main className="auth-page">
      <aside className="auth-aside">
        <AuthBrand />
        <div className="auth-marketing">
          <h1>
            Kết nối khách hàng.
            <br />
            Tạo trải nghiệm tốt hơn.
          </h1>
          <p>
            Nền tảng chăm sóc khách hàng tập trung cho đội ngũ vận hành. Đăng nhập bằng tài khoản
            được quản trị viên cấp quyền trên máy chủ PostgreSQL.
          </p>

          <div className="auth-pillars">
            <div className="auth-pillar">
              <span className="auth-pillar-icon" aria-hidden="true">
                <Ticket size={15} />
              </span>
              <div>
                <div className="auth-pillar-title">Quản lý ticket & SLA minh bạch</div>
                <div className="auth-pillar-desc">
                  Theo dõi trạng thái xử lý, phân công nhân sự và hạn phản hồi đầu tiên theo thời gian thực.
                </div>
              </div>
            </div>
            <div className="auth-pillar">
              <span className="auth-pillar-icon" aria-hidden="true">
                <Bot size={15} />
              </span>
              <div>
                <div className="auth-pillar-title">Hộp thư đa kênh, AI & Voice Call</div>
                <div className="auth-pillar-desc">
                  Kết hợp trợ lý AI dựa trên Kho kiến thức với trao đổi trực tiếp và cuộc gọi thoại 1-1.
                </div>
              </div>
            </div>
            <div className="auth-pillar">
              <span className="auth-pillar-icon" aria-hidden="true">
                <ShieldCheck size={15} />
              </span>
              <div>
                <div className="auth-pillar-title">Phân quyền chặt chẽ theo vai trò</div>
                <div className="auth-pillar-desc">
                  Tách biệt không gian Quản trị, Quản lý, Nhân viên hỗ trợ và Cổng khách hàng.
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="auth-footnote">NexusCRM AI · Nền tảng quản lý quan hệ khách hàng</div>
      </aside>
      <section className="auth-main">{children}</section>
    </main>
  )
}

export function LoginPage() {
  const { status, user, profile, authNotice, clearAuthNotice, signIn } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  if (status === 'loading') return <LoadingState />
  if (user && profile?.isActive) {
    const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname
    return <Navigate to={from ?? (profile.role === 'customer' ? '/portal' : '/dashboard')} replace />
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    clearAuthNotice()
    setError(null)
    setSubmitting(true)
    try {
      await signIn(email.trim(), password)
      navigate('/dashboard', { replace: true })
    } catch (cause) {
      const code =
        typeof cause === 'object' && cause !== null && 'code' in cause
          ? String((cause as { code: string }).code)
          : ''
      const msg = cause instanceof Error ? cause.message : ''
      setError(
        code === 'permission-denied' || msg.includes('ACCOUNT_DISABLED')
          ? 'Tài khoản đã bị vô hiệu hóa. Hãy liên hệ quản trị viên.'
          : code === 'unauthenticated' || msg.includes('INVALID_CREDENTIALS')
            ? 'Email hoặc mật khẩu không chính xác.'
            : msg || 'Đăng nhập thất bại. Vui lòng thử lại.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthFrame>
      <form className="auth-form" onSubmit={handleSubmit}>
        <div className="eyebrow">Workspace Access</div>
        <h2>Chào mừng trở lại</h2>
        <p className="auth-intro">Đăng nhập vào không gian làm việc NexusCRM AI của bạn.</p>

        {error && (
          <div className="inline-alert mb-4" role="alert">
            <TriangleAlert size={16} />
            <span>{error}</span>
          </div>
        )}
        {authNotice && (
          <div className="inline-alert mb-4" role="alert">
            <TriangleAlert size={16} />
            <span>{authNotice}</span>
          </div>
        )}

        <div className="auth-field">
          <label className="form-label" htmlFor="email">
            Email công việc
          </label>
          <input
            className="form-input"
            id="email"
            type="email"
            autoComplete="username"
            placeholder="name@company.com"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <div className="auth-field">
          <label className="form-label" htmlFor="password">
            Mật khẩu
          </label>
          <input
            className="form-input"
            id="password"
            type="password"
            autoComplete="current-password"
            placeholder="Nhập mật khẩu"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>

        <div className="auth-foot">
          <span className="text-xs text-slate-500">Phiên đăng nhập bảo mật</span>
          <Link className="auth-link" to="/forgot-password">
            Quên mật khẩu?
          </Link>
        </div>

        <button className="primary-button auth-submit" type="submit" disabled={submitting}>
          {submitting ? (
            <span className="spinner" />
          ) : (
            <>
              <span>Đăng nhập</span>
              <ArrowRight size={15} />
            </>
          )}
        </button>

        <p className="mt-5 border-t border-slate-100 pt-4 text-center text-xs leading-relaxed text-slate-500">
          Tài khoản do quản trị viên cấp. Đăng ký tự chọn vai trò không được hỗ trợ.
        </p>
      </form>
    </AuthFrame>
  )
}

export function ForgotPasswordPage() {
  const { status, sendPasswordReset, confirmPasswordReset } = useAuth()
  const [searchParams] = useSearchParams()
  const resetToken = searchParams.get('token')?.trim() ?? ''
  const [email, setEmail] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  if (status === 'loading') return <LoadingState />

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage(null)
    setError(null)
    setSubmitting(true)
    try {
      if (resetToken) {
        await confirmPasswordReset(resetToken, newPassword)
        setMessage('Đã cập nhật mật khẩu mới thành công. Bạn có thể quay lại trang đăng nhập.')
        setNewPassword('')
      } else {
        const res = await sendPasswordReset(email.trim())
        setMessage(
          res.devResetLink
            ? `Liên kết đặt lại mật khẩu (dev): ${res.devResetLink}`
            : 'Nếu email thuộc tài khoản hợp lệ, hướng dẫn khôi phục đã được ghi nhận.',
        )
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể xử lý yêu cầu đặt lại mật khẩu.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthFrame>
      <form className="auth-form" onSubmit={handleSubmit}>
        <div className="eyebrow">Account Recovery</div>
        <h2>{resetToken ? 'Đặt mật khẩu mới' : 'Khôi phục mật khẩu'}</h2>
        <p className="auth-intro">
          {resetToken
            ? 'Nhập mật khẩu mới (tối thiểu 6 ký tự) cho tài khoản của bạn.'
            : 'Nhập email đã đăng ký để tạo liên kết đặt lại mật khẩu.'}
        </p>

        {message && (
          <div className="inline-alert inline-success mb-4 break-all" role="status">
            <span>{message}</span>
          </div>
        )}
        {error && (
          <div className="inline-alert mb-4" role="alert">
            <TriangleAlert size={16} />
            <span>{error}</span>
          </div>
        )}

        {resetToken ? (
          <div className="auth-field">
            <label className="form-label" htmlFor="new-password">
              Mật khẩu mới
            </label>
            <input
              className="form-input"
              id="new-password"
              type="password"
              autoComplete="new-password"
              placeholder="Tối thiểu 6 ký tự"
              minLength={6}
              required
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
            />
          </div>
        ) : (
          <div className="auth-field">
            <label className="form-label" htmlFor="recovery-email">
              Email công việc
            </label>
            <input
              className="form-input"
              id="recovery-email"
              type="email"
              autoComplete="email"
              placeholder="name@company.com"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
        )}

        <button className="primary-button auth-submit" type="submit" disabled={submitting}>
          {submitting ? <span className="spinner" /> : resetToken ? 'Cập nhật mật khẩu' : 'Tạo liên kết đặt lại'}
        </button>

        <div className="mt-5 border-t border-slate-100 pt-4 text-center">
          <Link className="auth-link inline-flex items-center gap-1.5" to="/login">
            <ArrowLeft size={14} />
            <span>Quay lại đăng nhập</span>
          </Link>
        </div>
      </form>
    </AuthFrame>
  )
}
