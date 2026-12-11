import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { homePathFor, userHasPermission } from '@/lib/rolePermissions';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { LanguageToggle } from '@/components/i18n/LanguageToggle';
import { AppShell } from '@/layouts/AppShell';
import { ActivityPage } from '@/pages/ActivityPage';
import { AssetsPage } from '@/pages/AssetsPage';
import { CreateTaskPage } from '@/pages/CreateTaskPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { DepartmentsPage } from '@/pages/DepartmentsPage';
import { KanbanPage } from '@/pages/KanbanPage';
import { LoginPage } from '@/pages/LoginPage';
import { MicrosoftCallbackPage } from '@/pages/MicrosoftCallbackPage';
import { InvitePage } from '@/pages/InvitePage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { NotificationsPage } from '@/pages/NotificationsPage';
import { EditProfilePage } from '@/pages/EditProfilePage';
import { PlatformStatsPage } from '@/pages/PlatformStatsPage';
import { ProfilePage } from '@/pages/ProfilePage';
import { ReportsPage } from '@/pages/ReportsPage';
import { RoutinesPage } from '@/pages/RoutinesPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { TaskDetailPage } from '@/pages/TaskDetailPage';
import { TeamsPage } from '@/pages/TeamsPage';
import { UsersRolesPage } from '@/pages/UsersRolesPage';

function Permit({ permission, children }: { permission: string; children: ReactNode }) {
  const { user } = useAuth();
  if (!userHasPermission(user, permission)) {
    return <Navigate to={homePathFor(user)} replace />;
  }
  return children;
}

function BootScreen() {
  const { t } = useTranslation();
  return (
    <div className="relative flex min-h-full items-center justify-center bg-background text-on-surface-variant">
      <div className="absolute end-4 top-4">
        <LanguageToggle />
      </div>
      <div className="text-center">
        <BrandLogo className="mx-auto mb-6 h-14 w-14" alt={t('app.brand')} />
        <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        <p className="text-sm font-bold uppercase tracking-wide">{t('boot.loadingSession')}</p>
      </div>
    </div>
  );
}

export default function App() {
  const { ready, accessSyncing, isAuthenticated, user } = useAuth();

  if (!ready || accessSyncing) {
    return <BootScreen />;
  }

  return (
    <Routes>
      <Route path="/login" element={isAuthenticated ? <Navigate to={homePathFor(user)} replace /> : <LoginPage />} />
      <Route path="/auth/callback" element={<MicrosoftCallbackPage />} />
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route element={isAuthenticated ? <AppShell /> : <Navigate to="/login" replace />}>
        <Route path="/" element={<Navigate to={homePathFor(user)} replace />} />
        <Route path="/stats" element={<Permit permission="platform:read"><PlatformStatsPage /></Permit>} />
        <Route path="/dashboard" element={<Permit permission="dashboard:read"><DashboardPage /></Permit>} />
        <Route path="/activity" element={<Permit permission="activity:read_all"><ActivityPage /></Permit>} />
        <Route path="/kanban" element={<Permit permission="boards:read"><KanbanPage /></Permit>} />
        <Route path="/teams" element={<Permit permission="teams:read"><TeamsPage /></Permit>} />
        <Route path="/departments" element={<Permit permission="departments:read"><DepartmentsPage /></Permit>} />
        <Route path="/assets" element={<Permit permission="assets:read"><AssetsPage /></Permit>} />
        <Route path="/users" element={<Permit permission="users:read"><UsersRolesPage /></Permit>} />
        <Route path="/reports" element={<Permit permission="reports:read"><ReportsPage /></Permit>} />
        <Route path="/routines" element={<Permit permission="tasks:read"><RoutinesPage /></Permit>} />
        <Route path="/tasks/new" element={<Permit permission="tasks:write"><CreateTaskPage /></Permit>} />
        <Route path="/tasks/:taskId/edit" element={<Permit permission="tasks:write"><CreateTaskPage /></Permit>} />
        <Route path="/tasks/:taskId" element={<Permit permission="tasks:read"><TaskDetailPage /></Permit>} />
        <Route path="/notifications" element={<Permit permission="notifications:read"><NotificationsPage /></Permit>} />
        <Route path="/settings" element={<Permit permission="organizations:write"><SettingsPage /></Permit>} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/profile/edit" element={<EditProfilePage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
