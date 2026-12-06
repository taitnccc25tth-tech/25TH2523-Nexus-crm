import { AlertTriangle } from 'lucide-react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import type { UserRole } from '../../types/auth'
import { useAuth } from '../../features/auth/AuthContext'
import { BackendSetupState, ErrorState, LoadingState } from '../feedback/States'

export function ProtectedRoute({ allowedRoles }: { allowedRoles?: UserRole[] }) {
  const { status, user, profile, profileError, signOut } = useAuth()
  const location = useLocation()

  if (status === 'loading') return <LoadingState />
  if (status === 'unconfigured') return <BackendSetupState />
  if (profileError) {
    return (
      <main className="state-page">
        <section className="state-card">
          <span className="empty-icon bg-rose-50 text-rose-600" aria-hidden="true">
            <AlertTriangle size={20} />
          </span>
          <h2>Không tải được hồ sơ</h2>
          <p>{profileError}</p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button className="primary-button" onClick={() => window.location.reload()} type="button">
              Tải lại trang
            </button>
            {user && (
              <button
                className="secondary-button"
                onClick={async () => {
                  try {
                    await signOut()
                  } finally {
                    window.location.href = '/login'
                  }
                }}
                type="button"
              >
                Đăng xuất
              </button>
            )}
          </div>
        </section>
      </main>
    )
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />
  if (!profile) {
    return (
      <ErrorState
        title="Tài khoản chưa được cấp quyền sử dụng CRM"
        message="Không tìm thấy hồ sơ users/{uid} hợp lệ. Quản trị viên cần khởi tạo hồ sơ bằng quy trình tin cậy; ứng dụng không tự gán vai trò."
      />
    )
  }
  if (!profile.isActive) {
    return (
      <ErrorState
        title="Tài khoản đã bị vô hiệu hóa"
        message="Hãy liên hệ quản trị viên hệ thống để được hỗ trợ."
      />
    )
  }
  if (allowedRoles && !allowedRoles.includes(profile.role)) {
    return <Navigate to={profile.role === 'customer' ? '/portal' : '/dashboard'} replace />
  }

  return <Outlet />
}
