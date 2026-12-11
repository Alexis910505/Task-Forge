import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/ui/Avatar';
import { PageHeader } from '@/components/ui/PageHeader';
import { apiJson } from '@/lib/api';
import { isDueDateOverdue } from '@/lib/dueDates';
import { formatRelativeTime } from '@/lib/relativeTime';
import { roleLabel } from '@/lib/roleLabels';
import { taskStatusPillClass } from '@/lib/taskStatusColors';

type ConnectionRow = {
  id: string;
  firstName: string;
  lastName: string;
  lastSeenAt: string | null;
  role: { name: string };
  /** null: quien mira no puede ver las tareas de esa persona. */
  tasks: {
    pending: number;
    overdue: number;
    items: { id: string; title: string; status: string; dueDate: string | null }[];
  } | null;
};

const INACTIVE_DAYS = 7;
const DAY_MS = 86_400_000;

type Filter = 'today' | 'inactive' | 'never';

function seenToday(p: ConnectionRow): boolean {
  return p.lastSeenAt != null && new Date(p.lastSeenAt).toDateString() === new Date().toDateString();
}

function inactiveDays(p: ConnectionRow): number {
  return p.lastSeenAt ? Math.floor((Date.now() - new Date(p.lastSeenAt).getTime()) / DAY_MS) : 0;
}

const MATCHES: Record<Filter, (p: ConnectionRow) => boolean> = {
  today: seenToday,
  inactive: (p) => inactiveDays(p) >= INACTIVE_DAYS,
  never: (p) => p.lastSeenAt == null,
};

const CARDS: { key: Filter; icon: string; iconClass: string }[] = [
  { key: 'today', icon: 'how_to_reg', iconClass: 'bg-tertiary/15 text-tertiary' },
  { key: 'inactive', icon: 'schedule', iconClass: 'bg-amber-100 text-amber-950' },
  { key: 'never', icon: 'person_off', iconClass: 'bg-surface-container-high text-on-surface-variant' },
];

/** Última conexión de los roles por debajo del propio. La actividad reciente está en Trabajo. */
export function ActivityPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language ?? 'es';
  const [people, setPeople] = useState<ConnectionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const shown = useMemo(() => (filter ? people.filter(MATCHES[filter]) : people), [people, filter]);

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
      {!loading && !error && people.length > 0 ? (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          {CARDS.map((card) => (
            <button
              key={card.key}
              type="button"
              aria-pressed={filter === card.key}
              onClick={() => setFilter((f) => (f === card.key ? null : card.key))}
              className={`flex items-center gap-4 rounded-xl border bg-surface-container-lowest p-4 text-start transition-colors hover:border-primary ${filter === card.key ? 'border-primary ring-1 ring-primary' : 'border-outline-variant'}`}
            >
              <span className={`material-symbols-outlined rounded-xl p-3 ${card.iconClass}`}>{card.icon}</span>
              <span>
                <span className="block text-2xl font-semibold text-on-surface">
                  {people.filter(MATCHES[card.key]).length}
                </span>
                <span className="block text-xs text-on-surface-variant">
                  {t(`activity.card_${card.key}`, { days: INACTIVE_DAYS })}
                </span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {!loading && !error ? (
        <ul className="mt-6 divide-y divide-outline-variant rounded-xl border border-outline-variant bg-surface-container-lowest">
          {people.length === 0 ? (
            <li className="p-6 text-center text-on-surface-variant">{t('activity.lastSeenEmpty')}</li>
          ) : null}
          {people.length > 0 && shown.length === 0 ? (
            <li className="p-6 text-center text-on-surface-variant">{t('activity.filterEmpty')}</li>
          ) : null}
          {shown.map((p) => {
            const days = inactiveDays(p);
            const away = p.lastSeenAt == null || days >= INACTIVE_DAYS;
            const pending = p.tasks?.pending ?? 0;
            const overdue = p.tasks?.overdue ?? 0;
            const open = openId === p.id;
            return (
            <li key={p.id}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-4">
              <Avatar
                initials={`${p.firstName[0] ?? ''}${p.lastName[0] ?? ''}`.toUpperCase() || '?'}
                className="h-10 w-10 shrink-0 text-sm"
              />
              <div className="min-w-0 flex-1">
                {pending > 0 ? (
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenId(open ? null : p.id)}
                    className="flex max-w-full items-center gap-1 text-sm font-semibold text-on-surface hover:text-primary"
                  >
                    <span className="truncate">{`${p.firstName} ${p.lastName}`.trim()}</span>
                    <span className="material-symbols-outlined text-lg">{open ? 'expand_less' : 'expand_more'}</span>
                  </button>
                ) : (
                  <p className="truncate text-sm font-semibold text-on-surface">{`${p.firstName} ${p.lastName}`.trim()}</p>
                )}
                <p className="text-xs text-on-surface-variant">{roleLabel(p.role, t)}</p>
                {p.tasks ? (
                  <p className="mt-1 text-xs text-on-surface-variant">
                    {t('activity.pending', { count: pending })}
                    {overdue > 0 ? (
                      <span className="font-semibold text-error"> · {t('activity.overdue', { count: overdue })}</span>
                    ) : null}
                  </p>
                ) : null}
                {away && (pending > 0 || p.lastSeenAt) ? (
                  <span
                    className={`mt-1 inline-block rounded px-2 py-0.5 text-[11px] font-bold ${pending > 0 ? 'bg-error/10 text-error' : 'bg-amber-100 text-amber-950'}`}
                  >
                    {p.lastSeenAt ? t('activity.awayDays', { count: days }) : t('activity.awayNever')}
                    {pending > 0 ? ` · ${t('activity.awayWithTasks')}` : ''}
                  </span>
                ) : null}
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
            </div>
            {open && p.tasks ? (
              <ul className="space-y-1 bg-surface-container-low px-6 py-3">
                {p.tasks.items.map((task) => (
                  <li key={task.id}>
                    <Link
                      to={`/tasks/${task.id}`}
                      className="flex flex-wrap items-center gap-2 rounded-lg px-2 py-2 text-sm text-on-surface hover:bg-surface-container-high"
                    >
                      <span className="min-w-0 flex-1 truncate">{task.title}</span>
                      {task.dueDate ? (
                        <span
                          className={`text-xs ${isDueDateOverdue(task.dueDate, task.status) ? 'font-semibold text-error' : 'text-on-surface-variant'}`}
                        >
                          {new Date(task.dueDate).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}
                        </span>
                      ) : null}
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${taskStatusPillClass(task.status)}`}
                      >
                        {t(`dashboard.status.${task.status}`)}
                      </span>
                    </Link>
                  </li>
                ))}
                {pending > p.tasks.items.length ? (
                  <li className="px-2 py-1 text-xs text-on-surface-variant">
                    {t('activity.moreTasks', { count: pending - p.tasks.items.length })}
                  </li>
                ) : null}
              </ul>
            ) : null}
            </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
