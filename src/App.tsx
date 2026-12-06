import { Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from './components/layout/AppLayout'
import { ProtectedRoute } from './components/layout/ProtectedRoute'
import { AuthProvider } from './features/auth/AuthProvider'
import { ForgotPasswordPage, LoginPage } from './features/auth/AuthPages'
import {
  CustomerCreatePage,
  CustomerDetailPage,
  CustomerEditPage,
  CustomerListPage,
} from './features/customers/CustomerPages'
import { DashboardPage } from './features/dashboard/DashboardPage'
import { AssistantPage } from './features/ai/AssistantPage'
import { KnowledgeBasePage } from './features/knowledge/KnowledgeBasePage'
import { ConversationPage } from './features/inbox/ConversationPage'
import { InboxPage } from './features/inbox/InboxPage'
import { TicketDetailPage } from './features/tickets/TicketDetailPage'
import { TicketsPage } from './features/tickets/TicketsPage'
import { ReportsPage } from './features/reports'
import { TeamPage } from './features/team'
import { SettingsPage } from './features/settings'
import {
  PortalChatPage,
  PortalPage,
  PortalTicketDetailPage,
  PortalTicketsPage,
} from './features/portal'
import { PlaceholderPage } from './features/shared/PlaceholderPage'
import { VoiceCallProvider } from './features/voice'

export default function App() {
  return (
    <AuthProvider>
      <VoiceCallProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route element={<ProtectedRoute allowedRoles={['admin', 'manager', 'agent']} />}>
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/customers" element={<CustomerListPage />} />
              <Route path="/customers/new" element={<CustomerCreatePage />} />
              <Route path="/customers/:id/edit" element={<CustomerEditPage />} />
              <Route path="/customers/:id" element={<CustomerDetailPage />} />
              <Route path="/tickets" element={<TicketsPage />} />
              <Route path="/tickets/:id" element={<TicketDetailPage />} />
              <Route path="/inbox" element={<InboxPage />} />
              <Route path="/inbox/:id" element={<ConversationPage />} />
              <Route path="/chatbot" element={<AssistantPage />} />
              <Route path="/knowledge-base" element={<KnowledgeBasePage />} />
              <Route element={<ProtectedRoute allowedRoles={['admin', 'manager']} />}>
                <Route path="/reports" element={<ReportsPage />} />
                <Route path="/team" element={<TeamPage />} />
              </Route>
              <Route element={<ProtectedRoute allowedRoles={['admin']} />}>
                <Route path="/settings" element={<SettingsPage />} />
              </Route>
            </Route>
            <Route element={<ProtectedRoute allowedRoles={['customer']} />}>
              <Route path="/portal" element={<PortalPage />} />
              <Route path="/portal/chat" element={<PortalChatPage />} />
              <Route path="/portal/tickets" element={<PortalTicketsPage />} />
              <Route path="/portal/tickets/:id" element={<PortalTicketDetailPage />} />
            </Route>
            <Route path="*" element={<PlaceholderPage title="Không tìm thấy trang" description="Đường dẫn này không tồn tại trong ứng dụng." />} />
          </Route>
        </Route>
      </Routes>
      </VoiceCallProvider>
    </AuthProvider>
  )
}
