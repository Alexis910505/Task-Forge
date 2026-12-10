import { Link } from 'react-router-dom';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { userHasPermission } from '@/lib/rolePermissions';
import { Avatar } from '@/components/ui/Avatar';
import { PageHeader } from '@/components/ui/PageHeader';
import { activityIcon, activityTimelineMessage } from '@/lib/activityMessage';
import { apiJson } from '@/lib/api';
import { formatRelativeTime } from '@/lib/relativeTime';
import { roleLabel } from '@/lib/roleLabels';

type ActivityRow = {
  id: string;
  action: string;
  createdAt: string;
  user?: { id: string; firstName: string; lastName: string; email: string } | null;
  task?: { id: string; title: string } | null;
};

type ConnectionRow = {
  id: string;
  firstName: string;
  lastName: string;
  lastSeenAt: string | null;
  role: { name: string };
};

export function ActivityPage() {
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const locale = i18n.language ?? 'es';
  const [items, setItems] = useState<ActivityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const canSeeConnections = userHasPermission(user, 'activity:read_all');
  const [connections, setConnections] = useState<ConnectionRow[] | null>(null);
  const [connectionsError, setConnectionsError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [res, conn] = await Promise.all([
      apiJson<ActivityRow[]>('/activity/recent'),
      canSeeConnections ? apiJson<ConnectionRow[]>('/activity/connections') : null,
    ]);
    setLoading(false);
    setConnections(conn?.ok ? (conn.data ?? []) : null);
    setConnectionsError(conn && !conn.ok ? t('common.loadError', { status: conn.status }) : null);
    if (!res.ok) {
      setError(t('common.loadError', { status: res.status }));
      setItems([]);
      return;
    }
    setError(null);
    setItems(res.data ?? []);
  }, [t, canSeeConnections]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <PageHeader
        title={t('activity.title')}
        subtitle={canSeeConnections ? t('activity.subtitle') : t('activity.subtitleMine')}
        actions={
          <Link
            to="/dashboard"
            className="rounded-lg border border-outline-variant px-4 py-2 text-xs font-bold uppercase text-on-surface-variant hover:bg-surface-container-high"
          >
            {t('activity.backToDashboard')}
          </Link>
        }
      />
      {loading ? <p className="text-sm text-on-surface-variant">{t('common.loading')}</p> : null}
      {error ? <p className="text-sm text-error">{error}</p> : null}
      <div className={canSeeConnections ? 'mt-6 grid items-start gap-6 lg:grid-cols-3' : 'mt-6'}>
      {canSeeConnections ? (
        <section className="rounded-xl border border-outline-variant bg-surface-container-lowest lg:order-2">
          <h2 className="border-b border-outline-variant px-6 py-4 text-xs font-bold uppercase tracking-wide text-on-surface-variant">
            {t('activity.lastSeenTitle')}
          </h2>
          {connectionsError ? <p className="p-6 text-sm text-error">{connectionsError}</p> : null}
          {connections?.length === 0 ? (
            <p className="p-6 text-sm text-on-surface-variant">{t('activity.lastSeenEmpty')}</p>
          ) : null}
          <ul className="max-h-80 divide-y divide-outline-variant overflow-y-auto lg:max-h-[70vh]">
            {(connections ?? []).map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-6 py-3">
                <Avatar
                  initials={`${p.firstName[0] ?? ''}${p.lastName[0] ?? ''}`.toUpperCase() || '?'}
                  className="h-9 w-9 shrink-0 text-xs"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-on-surface">{`${p.firstName} ${p.lastName}`.trim()}</p>
                  <p className="text-xs text-on-surface-variant">{roleLabel(p.role, t)}</p>
                </div>
                {p.lastSeenAt ? (
                  <div className="shrink-0 text-end">
                    <p className="text-xs font-semibold text-on-surface">{formatRelativeTime(p.lastSeenAt, locale)}</p>
                    <p className="text-[11px] text-on-surface-variant">
                      {new Date(p.lastSeenAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}
                    </p>
                  </div>
                ) : (
                  <p className="shrink-0 text-xs text-on-surface-variant">{t('activity.neverSeen')}</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <ul className={`${canSeeConnections ? 'lg:col-span-2 ' : ''}divide-y divide-outline-variant rounded-xl border border-outline-variant bg-surface-container-lowest`}>
        {items.length === 0 && !loading ? (
          <li className="p-6 text-center text-on-surface-variant">{t('dashboard.noActivity')}</li>
        ) : null}
        {items.map((entry) => {
          const userName = entry.user
            ? `${entry.user.firstName} ${entry.user.lastName}`.trim()
            : t('taskDetail.system');
          const initials = entry.user
            ? `${entry.user.firstName?.[0] ?? ''}${entry.user.lastName?.[0] ?? ''}`.toUpperCase()
            : 'S';
          const { icon, className } = activityIcon(entry.action);
          const taskId = entry.task?.id;
          return (
            <li key={entry.id} className="flex gap-4 p-6">
              <Avatar initials={initials || '?'} className="h-10 w-10 shrink-0 text-sm" />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-on-surface">
                  <span className="font-semibold">{userName}</span>{' '}
                  <span className="text-on-surface-variant">{activityTimelineMessage(entry, t)}</span>
                </p>
                <p className="mt-1 flex items-center gap-1 text-xs text-on-surface-variant">
                  <span className={`material-symbols-outlined text-sm ${className}`}>{icon}</span>
                  {formatRelativeTime(entry.createdAt, locale)}
                </p>
                {taskId ? (
                  <Link
                    to={`/tasks/${taskId}`}
                    className="mt-2 inline-block text-xs font-bold uppercase text-primary hover:underline"
                  >
                    {t('dashboard.viewTask')}
                  </Link>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      </div>
    </div>
  );
}
