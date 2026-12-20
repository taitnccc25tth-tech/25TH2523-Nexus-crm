import { useEffect, useState } from 'react'
import {
  BarChart3,
  BookOpen,
  Bot,
  ChevronLeft,
  ChevronRight,
  Contact,
  Headphones,
  Inbox,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  MessageSquareText,
  Settings2,
  Ticket,
  UsersRound,
  X,
} from 'lucide-react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../features/auth/AuthContext'
import { StaffVoiceStatusControl, VoiceCallDock } from '../../features/voice'
import type { UserRole } from '../../types/auth'
import { Badge, roleBadgeTone, roleDisplayLabel } from '../ui'

interface NavigationItem {
  label: string
  to: string
  icon: typeof LayoutDashboard
  roles: UserRole[]
  section: 'operations' | 'intelligence' | 'admin' | 'portal'
}

const navigation: NavigationItem[] = [
  { label: 'Tổng quan', to: '/dashboard', icon: LayoutDashboard, roles: ['admin', 'manager', 'agent'], section: 'operations' },
  { label: 'Khách hàng', to: '/customers', icon: Contact, roles: ['admin', 'manager', 'agent'], section: 'operations' },
  { label: 'Yêu cầu hỗ trợ', to: '/tickets', icon: Ticket, roles: ['admin', 'manager', 'agent'], section: 'operations' },
  { label: 'Hộp thư', to: '/inbox', icon: Inbox, roles: ['admin', 'manager', 'agent'], section: 'operations' },
  { label: 'Trợ lý AI', to: '/chatbot', icon: Bot, roles: ['admin', 'manager', 'agent'], section: 'intelligence' },
  { label: 'Kho kiến thức', to: '/knowledge-base', icon: BookOpen, roles: ['admin', 'manager', 'agent'], section: 'intelligence' },
  { label: 'Báo cáo', to: '/reports', icon: BarChart3, roles: ['admin', 'manager'], section: 'admin' },
  { label: 'Đội ngũ', to: '/team', icon: UsersRound, roles: ['admin', 'manager'], section: 'admin' },
  { label: 'Cài đặt', to: '/settings', icon: Settings2, roles: ['admin'], section: 'admin' },
  { label: 'Cổng khách hàng', to: '/portal', icon: LifeBuoy, roles: ['customer'], section: 'portal' },
  { label: 'Yêu cầu của tôi', to: '/portal/tickets', icon: Ticket, roles: ['customer'], section: 'portal' },
  { label: 'Trò chuyện hỗ trợ', to: '/portal/chat', icon: MessageSquareText, roles: ['customer'], section: 'portal' },
]

const sectionOrder: Array<{ key: NavigationItem['section']; label: string }> = [
  { key: 'operations', label: 'Vận hành' },
  { key: 'intelligence', label: 'Tri thức & AI' },
  { key: 'admin', label: 'Quản trị' },
  { key: 'portal', label: 'Hỗ trợ khách hàng' },
]

const routeMeta: Record<string, { section: string; title: string }> = {
  '/dashboard': { section: 'Vận hành', title: 'Tổng quan' },
  '/customers': { section: 'Vận hành', title: 'Khách hàng' },
  '/customers/new': { section: 'Khách hàng', title: 'Thêm khách hàng' },
  '/tickets': { section: 'Vận hành', title: 'Yêu cầu hỗ trợ' },
  '/inbox': { section: 'Vận hành', title: 'Hộp thư' },
  '/chatbot': { section: 'Tri thức & AI', title: 'Trợ lý AI' },
  '/knowledge-base': { section: 'Tri thức & AI', title: 'Kho kiến thức' },
  '/reports': { section: 'Quản trị', title: 'Báo cáo' },
  '/team': { section: 'Quản trị', title: 'Đội ngũ' },
  '/settings': { section: 'Quản trị', title: 'Cài đặt' },
  '/portal': { section: 'Cổng khách hàng', title: 'Tổng quan' },
  '/portal/tickets': { section: 'Cổng khách hàng', title: 'Yêu cầu của tôi' },
  '/portal/chat': { section: 'Cổng khách hàng', title: 'Trò chuyện hỗ trợ' },
}

function resolveRouteBreadcrumb(pathname: string): { section: string; title: string } {
  const exact = routeMeta[pathname]
  if (exact) return exact
  if (pathname.startsWith('/customers/') && pathname.endsWith('/edit')) {
    return { section: 'Khách hàng', title: 'Chỉnh sửa hồ sơ' }
  }
  if (pathname.startsWith('/customers/')) {
    return { section: 'Khách hàng', title: 'Hồ sơ khách hàng' }
  }
  if (pathname.startsWith('/tickets/')) {
    return { section: 'Yêu cầu hỗ trợ', title: 'Chi tiết yêu cầu' }
  }
  if (pathname.startsWith('/inbox/')) {
    return { section: 'Hộp thư', title: 'Chi tiết hội thoại' }
  }
  if (pathname.startsWith('/portal/tickets/')) {
    return { section: 'Yêu cầu của tôi', title: 'Chi tiết yêu cầu' }
  }
  return { section: 'NexusCRM AI', title: 'Không tìm thấy trang' }
}

export function AppLayout() {
  const { profile, signOut } = useAuth()
  const location = useLocation()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)

  const breadcrumb = resolveRouteBreadcrumb(location.pathname)
  const initials =
    profile?.displayName
      .trim()
      .split(/\s+/)
      .slice(-2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || 'NX'

  const dataSourceLabel = 'Hệ thống trực tuyến'

  useEffect(() => {
    if (!mobileOpen) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setMobileOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileOpen])

  async function handleSignOut() {
    setSignOutError(null)
    try {
      await signOut()
    } catch (cause) {
      setSignOutError(cause instanceof Error ? cause.message : 'Không thể đăng xuất.')
    }
  }

  const visibleItems = navigation.filter((item) => profile && item.roles.includes(profile.role))
  const groupedSections = sectionOrder
    .map((group) => ({
      ...group,
      items: visibleItems.filter((item) => item.section === group.key),
    }))
    .filter((group) => group.items.length > 0)

  return (
    <div className="app-shell">
      <button
        aria-label="Đóng menu"
        className={`mobile-overlay ${mobileOpen ? 'visible' : ''}`}
        onClick={() => setMobileOpen(false)}
        type="button"
      />

      <aside className={`sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="brand flex-1">
            <div className="brand-mark" aria-hidden="true">
              <Headphones size={17} strokeWidth={2.2} />
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="brand-title">
                  NexusCRM <span className="text-indigo-600">AI</span>
                </div>
                <div className="brand-subtitle">Customer Platform</div>
              </div>
            )}
          </div>
          {mobileOpen && (
            <button
              className="icon-button mb-4 md:hidden"
              onClick={() => setMobileOpen(false)}
              type="button"
              aria-label="Đóng điều hướng"
            >
              <X size={16} />
            </button>
          )}
        </div>

        <nav className="sidebar-nav-scroll" aria-label="Điều hướng chính">
          {groupedSections.map((group) => (
            <div key={group.key} className="nav-group">
              {!collapsed && <div className="nav-label">{group.label}</div>}
              <div className="nav-list">
                {group.items.map(({ label, to, icon: Icon }) => {
                  const isExactPortalRoot = to === '/portal'
                  const matchesChild =
                    !isExactPortalRoot &&
                    to !== '/dashboard' &&
                    location.pathname.startsWith(`${to}/`)

                  return (
                    <NavLink
                      key={to}
                      to={to}
                      end={isExactPortalRoot}
                      title={collapsed ? label : undefined}
                      className={({ isActive }) =>
                        `nav-link ${isActive || matchesChild ? 'active' : ''}`
                      }
                      onClick={() => setMobileOpen(false)}
                    >
                      <Icon size={17} strokeWidth={1.85} />
                      {!collapsed && <span className="truncate">{label}</span>}
                    </NavLink>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="sidebar-user">
            <div className="avatar" aria-hidden="true">
              {initials}
            </div>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <div className="user-name">{profile?.displayName}</div>
                <div className="mt-1">
                  {profile && (
                    <Badge tone={roleBadgeTone(profile.role)} className="px-2 py-0 text-[11px]">
                      {roleDisplayLabel(profile.role)}
                    </Badge>
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            className={`signout-button ${collapsed ? 'justify-center px-0' : ''}`}
            onClick={handleSignOut}
            title="Đăng xuất"
            type="button"
          >
            <LogOut size={16} />
            {!collapsed && <span>Đăng xuất</span>}
          </button>

          {signOutError && !collapsed && (
            <p className="mt-1.5 px-2 text-xs text-rose-600" role="alert">
              {signOutError}
            </p>
          )}
        </div>

        <button
          className="icon-button sidebar-collapse-btn absolute -right-3.5 top-[22px] hidden h-7 w-7 rounded-full shadow-xs md:grid"
          onClick={() => setCollapsed((current) => !current)}
          type="button"
          aria-label={collapsed ? 'Mở rộng menu' : 'Thu gọn menu'}
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </aside>

      <div className={`main-area ${collapsed ? 'sidebar-collapsed' : ''}`}>
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="icon-button mobile-menu"
              onClick={() => setMobileOpen(true)}
              type="button"
              aria-label="Mở menu"
            >
              <Menu size={17} />
            </button>
            <div className="breadcrumb" aria-label="Đường dẫn trang">
              <span className="hidden sm:inline">{breadcrumb.section}</span>
              <span className="hidden text-slate-300 sm:inline">/</span>
              <strong className="truncate">{breadcrumb.title}</strong>
            </div>
          </div>

          <div className="topbar-actions">
            <StaffVoiceStatusControl />
            <span
              className="status-pill topbar-env-pill"
              title={`Nguồn dữ liệu: ${dataSourceLabel}`}
            >
              <span
                className="status-dot text-emerald-500"
                aria-hidden="true"
              />
              <span>{dataSourceLabel}</span>
            </span>
            <div
              className="avatar"
              title={`${profile?.displayName ?? ''} (${profile ? roleDisplayLabel(profile.role) : ''})`}
            >
              {initials}
            </div>
          </div>
        </header>

        <main className="page-content">
          <Outlet />
        </main>
      </div>

      <VoiceCallDock />
    </div>
  )
}
