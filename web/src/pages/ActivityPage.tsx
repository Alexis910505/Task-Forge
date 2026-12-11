import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/ui/Avatar';
import { PageHeader } from '@/components/ui/PageHeader';
import { apiJson } from '@/lib/api';
import { formatRelativeTime } from '@/lib/relativeTime';
import { roleLabel } from '@/lib/roleLabels';

type ConnectionRow = {
  id: string;
  firstName: string;
  lastName: string;
  lastSeenAt: string | null;
  role: { name: string };
};

/** Última conexión de los roles por debajo del propio. La actividad reciente está en Trabajo. */
export function ActivityPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language ?? 'es';
  const [people, setPeople] = useState<ConnectionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await apiJson<ConnectionRow[]>('/activity/connections');
    setLoading(false);
    setError(res.ok ? null : t('common.loadError', { status: res.status }));
    setPeople(res.ok ? (res.data ?? []) : []);
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <PageHeader title={t('activity.title')} subtitle={t('activity.subtitle')} />
      {loading ? <p className="text-sm text-on-surface-variant">{t('common.loading')}</p> : null}
      {error ? <p className="text-sm text-error" role="alert">{error}</p> : null}
      {!loading && !error ? (
        <ul className="mt-6 divide-y divide-outline-variant rounded-xl border border-outline-variant bg-surface-container-lowest">
          {people.length === 0 ? (
            <li className="p-6 text-center text-on-surface-variant">{t('activity.lastSeenEmpty')}</li>
          ) : null}
          {people.map((p) => (
            <li key={p.id} className="flex items-center gap-4 px-6 py-4">
              <Avatar
                initials={`${p.firstName[0] ?? ''}${p.lastName[0] ?? ''}`.toUpperCase() || '?'}
                className="h-10 w-10 shrink-0 text-sm"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-on-surface">{`${p.firstName} ${p.lastName}`.trim()}</p>
                <p className="text-xs text-on-surface-variant">{roleLabel(p.role, t)}</p>
              </div>
              {p.lastSeenAt ? (
                <div className="shrink-0 text-end">
                  <p className="text-sm font-semibold text-on-surface">{formatRelativeTime(p.lastSeenAt, locale)}</p>
                  <p className="text-xs text-on-surface-variant">
                    {new Date(p.lastSeenAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}
                  </p>
                </div>
              ) : (
                <p className="shrink-0 text-xs text-on-surface-variant">{t('activity.neverSeen')}</p>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
