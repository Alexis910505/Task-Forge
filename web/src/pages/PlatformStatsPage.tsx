import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { PageHeader } from '@/components/ui/PageHeader';
import { apiFetch, resolveUploadUrl } from '@/lib/api';
import { isAllowedBrandingFile, uploadOrgBranding, type OrgBrandingKind } from '@/lib/orgBranding';
import { timezoneOptionsIncluding } from '@/lib/timezones';

type ItUser = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  isActive: boolean;
  invitePending: boolean;
};

type InviteLink = { url: string; emailSent: boolean; mailConfigured: boolean; email: string };

type Stats = {
  users: number;
  usersActive: number;
  tasks: number;
  tasksOpen: number;
  tasksDone: number;
  tasksOverdue: number;
  projects: number;
  teams: number;
  departments: number;
  assets: number;
  activity: number;
  itUsers: ItUser[];
  company: {
    name: string;
    slug: string;
    logoUrl: string | null;
    faviconUrl: string | null;
    timezone: string;
    requireMicrosoft: boolean;
  };
  changes: { id: string; summary: string; createdAt: string; actor: string }[];
};

type StatCount = {
  [K in keyof Stats]: Stats[K] extends number ? K : never;
}[keyof Stats];

const CARDS: { key: StatCount; label: string; hint?: StatCount }[] = [
  { key: 'users', label: 'stats.users', hint: 'usersActive' },
  { key: 'tasks', label: 'stats.tasks' },
  { key: 'tasksOpen', label: 'stats.tasksOpen' },
  { key: 'tasksDone', label: 'stats.tasksDone' },
  { key: 'tasksOverdue', label: 'stats.tasksOverdue' },
  { key: 'projects', label: 'stats.projects' },
  { key: 'teams', label: 'stats.teams' },
  { key: 'departments', label: 'stats.departments' },
  { key: 'assets', label: 'stats.assets' },
  { key: 'activity', label: 'stats.activity' },
];

export function PlatformStatsPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState(false);
  const [form, setForm] = useState({ firstName: '', lastName: '', email: '' });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [invite, setInvite] = useState<InviteLink | null>(null);
  const [copied, setCopied] = useState(false);
  const [companyName, setCompanyName] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [nameSaving, setNameSaving] = useState(false);
  const [nameMessage, setNameMessage] = useState<string | null>(null);
  const [nameOk, setNameOk] = useState(false);
  const [uploading, setUploading] = useState<OrgBrandingKind | null>(null);
  const [brandError, setBrandError] = useState<string | null>(null);
  const [cacheBust, setCacheBust] = useState(0);
  const logoRef = useRef<HTMLInputElement>(null);
  const iconRef = useRef<HTMLInputElement>(null);

  function load() {
    setError(false);
    void apiFetch('/platform/stats')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('stats'))))
      .then((data: Stats) => {
        setStats(data);
        setCompanyName(data.company.name);
        setTimezone(data.company.timezone || 'UTC');
      })
      .catch(() => setError(true));
  }

  useEffect(() => {
    load();
  }, []);

  async function createIt(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setInvite(null);
    const res = await apiFetch('/platform/it-user', {
      method: 'POST',
      body: JSON.stringify(form),
    });
    setSaving(false);
    if (!res.ok) {
      setFormError(t('stats.itFailed'));
      return;
    }
    const data = (await res.json()) as { email: string; invitation?: Omit<InviteLink, 'email'> };
    setForm({ firstName: '', lastName: '', email: '' });
    if (data.invitation) setInvite({ ...data.invitation, email: data.email });
    load();
  }

  async function saveName(event: FormEvent) {
    event.preventDefault();
    setNameSaving(true);
    setNameMessage(null);
    setNameOk(false);
    const res = await apiFetch('/platform/company', {
      method: 'PATCH',
      body: JSON.stringify({ name: companyName, timezone }),
    });
    setNameSaving(false);
    if (!res.ok) {
      setNameMessage(t('stats.companyNameFailed'));
      return;
    }
    setNameOk(true);
    load();
  }

  async function upload(kind: OrgBrandingKind, file: File | undefined) {
    if (!file) return;
    setBrandError(null);
    if (!isAllowedBrandingFile(file, kind)) {
      setBrandError(t('settings.brandingInvalidFile'));
      return;
    }
    setUploading(kind);
    const res = await uploadOrgBranding(kind, file, `/platform/branding/${kind}`);
    setUploading(null);
    if (!res.ok) {
      setBrandError(res.message ?? t('settings.brandingUploadFailed'));
      return;
    }
    setCacheBust(Date.now());
    load();
  }

  const zones = timezoneOptionsIncluding(i18n.language, timezone);

  async function setItActive(id: string, isActive: boolean) {
    setFormError(null);
    const res = await apiFetch(`/platform/it-user/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    });
    if (!res.ok) {
      setFormError(t('stats.itFailed'));
      return;
    }
    load();
  }

  async function resendIt(id: string) {
    setFormError(null);
    setInvite(null);
    const res = await apiFetch(`/platform/it-user/${id}/invite`, { method: 'POST' });
    if (!res.ok) {
      setFormError(t('stats.itFailed'));
      return;
    }
    const data = (await res.json()) as { email: string; invitation?: Omit<InviteLink, 'email'> };
    if (data.invitation) setInvite({ ...data.invitation, email: data.email });
    load();
  }

  async function allowPassword() {
    setFormError(null);
    const res = await apiFetch('/platform/security/password-login', { method: 'POST' });
    if (!res.ok) {
      setFormError(t('stats.microsoftOffFailed'));
      return;
    }
    load();
  }

  const logoSrc = stats?.company.logoUrl ? `${resolveUploadUrl(stats.company.logoUrl)}?v=${cacheBust}` : null;
  const iconSrc = stats?.company.faviconUrl ? `${resolveUploadUrl(stats.company.faviconUrl)}?v=${cacheBust}` : null;

  return (
    <div className="mx-auto max-w-container">
      <PageHeader title={t('stats.title')} subtitle={t('stats.subtitle')} />
      {error ? <p className="text-sm text-error">{t('stats.loadFailed')}</p> : null}
      {!stats && !error ? <p className="text-sm text-on-surface-variant">{t('common.loading')}</p> : null}
      {stats ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {CARDS.map((card) => (
            <article key={card.key} className="rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
              <p className="text-xs font-bold uppercase tracking-wide text-on-surface-variant">{t(card.label)}</p>
              <p className="mt-2 text-4xl font-semibold text-on-surface">{stats[card.key]}</p>
              {card.hint ? (
                <p className="mt-2 text-sm text-on-surface-variant">
                  {t('stats.usersActive', { count: stats[card.hint] })}
                </p>
              ) : null}
            </article>
          ))}
        </div>
      ) : null}
      <section className="mt-8 rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
        <h2 className="text-lg font-semibold text-on-surface">{t('stats.companyTitle')}</h2>
        <p className="mt-1 text-sm text-on-surface-variant">{t('stats.companyDesc')}</p>
        <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(event) => void saveName(event)}>
          <label className="min-w-64 flex-1 text-sm">
            <span className="font-medium text-on-surface">{t('stats.companyName')}</span>
            <input
              required
              minLength={2}
              value={companyName}
              onChange={(ev) => setCompanyName(ev.target.value)}
              className="mt-1 w-full rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm"
            />
          </label>
          <label className="min-w-64 flex-1 text-sm">
            <span className="font-medium text-on-surface">{t('stats.companyTimezone')}</span>
            <select
              value={timezone}
              onChange={(ev) => setTimezone(ev.target.value)}
              className="mt-1 w-full rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm"
            >
              {zones.map((zone) => (
                <option key={zone.value} value={zone.value}>
                  {zone.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            disabled={nameSaving || companyName.trim().length < 2}
            className="rounded-lg bg-primary px-6 py-2 text-xs font-bold uppercase text-on-primary disabled:opacity-50"
          >
            {nameSaving ? t('stats.itSaving') : t('settings.save')}
          </button>
        </form>
        {nameOk ? <p className="mt-3 text-sm text-on-surface-variant">{t('stats.companyNameSaved')}</p> : null}
        {nameMessage ? <p className="mt-3 text-sm text-error">{nameMessage}</p> : null}
        <div className="mt-6 flex flex-wrap gap-8">
          <div>
            <p className="text-xs font-bold uppercase text-on-surface-variant">{t('settings.logoLabel')}</p>
            <button
              type="button"
              disabled={uploading !== null}
              onClick={() => logoRef.current?.click()}
              className="mt-2 flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border-2 border-dashed border-outline-variant bg-surface-container-high disabled:opacity-60"
            >
              {logoSrc ? <img src={logoSrc} alt="" className="h-full w-full object-cover" /> : <BrandLogo className="h-14 w-14" alt="" />}
            </button>
            <input
              ref={logoRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
              className="hidden"
              onChange={(ev) => {
                void upload('logo', ev.target.files?.[0]);
                ev.target.value = '';
              }}
            />
          </div>
          <div>
            <p className="text-xs font-bold uppercase text-on-surface-variant">{t('settings.iconLabel')}</p>
            <button
              type="button"
              disabled={uploading !== null}
              onClick={() => iconRef.current?.click()}
              className="mt-2 flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg border-2 border-dashed border-outline-variant bg-surface-container-high disabled:opacity-60"
            >
              {iconSrc ? <img src={iconSrc} alt="" className="h-full w-full object-cover" /> : <BrandLogo className="h-8 w-8" alt="" />}
            </button>
            <input
              ref={iconRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
              className="hidden"
              onChange={(ev) => {
                void upload('favicon', ev.target.files?.[0]);
                ev.target.value = '';
              }}
            />
          </div>
        </div>
        {brandError ? <p className="mt-3 text-sm text-error">{brandError}</p> : null}
      </section>
      {user ? (
        <section className="mt-8 rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
          <h2 className="text-lg font-semibold text-on-surface">{t('stats.accountTitle')}</h2>
          <p className="mt-1 text-sm text-on-surface-variant">{t('stats.accountDesc')}</p>
          <p className="mt-4 text-sm text-on-surface">
            {`${user.firstName} ${user.lastName}`.trim() || user.email}
            <span className="ml-2 text-on-surface-variant">{user.email}</span>
          </p>
        </section>
      ) : null}
      <section className="mt-8 rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
        <h2 className="text-lg font-semibold text-on-surface">{t('stats.itTitle')}</h2>
        <p className="mt-1 text-sm text-on-surface-variant">{t('stats.itDesc')}</p>
        {stats && stats.itUsers.length > 0 ? (
          <ul className="mt-4 space-y-2 text-sm">
            {stats.itUsers.map((person) => (
              <li key={person.id} className="flex flex-wrap items-baseline justify-between gap-2 border-t border-outline-variant/30 pt-2">
                <span>
                  {person.firstName} {person.lastName}
                  <span className="ml-2 text-on-surface-variant">{person.email}</span>
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold uppercase text-on-surface-variant">
                    {person.invitePending
                      ? t('users.invitation.pendingBadge')
                      : person.isActive
                        ? t('stats.itActive')
                        : t('stats.itInactive')}
                  </span>
                  <button
                    type="button"
                    className="text-xs font-bold uppercase text-primary"
                    onClick={() => void setItActive(person.id, !person.isActive)}
                  >
                    {person.isActive ? t('stats.itDeactivate') : t('stats.itActivate')}
                  </button>
                  {person.isActive || person.invitePending ? (
                    <button type="button" className="text-xs font-bold uppercase text-primary" onClick={() => void resendIt(person.id)}>
                      {t('stats.itResend')}
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <form className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={(event) => void createIt(event)}>
          <input
            required
            value={form.firstName}
            onChange={(ev) => setForm((current) => ({ ...current, firstName: ev.target.value }))}
            placeholder={t('stats.itFirstName')}
            className="rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm"
          />
          <input
            required
            value={form.lastName}
            onChange={(ev) => setForm((current) => ({ ...current, lastName: ev.target.value }))}
            placeholder={t('stats.itLastName')}
            className="rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm"
          />
          <input
            required
            type="email"
            value={form.email}
            onChange={(ev) => setForm((current) => ({ ...current, email: ev.target.value }))}
            placeholder={t('stats.itEmail')}
            className="rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm"
          />
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-primary px-6 py-2 text-xs font-bold uppercase text-on-primary disabled:opacity-50"
            >
              {saving ? t('stats.itSaving') : t('stats.itCreate')}
            </button>
            {invite ? (
              <div className="mt-4 space-y-2">
                <p className="text-sm text-on-surface-variant">
                  {invite.emailSent
                    ? t('users.invitation.resultSent', { email: invite.email })
                    : invite.mailConfigured
                      ? t('users.invitation.resultMailFailed', { email: invite.email })
                      : t('users.invitation.resultNoMail', { email: invite.email })}
                </p>
                <div className="flex flex-wrap gap-2">
                  <input readOnly value={invite.url} className="min-w-48 flex-1 rounded border border-outline-variant bg-surface-container-low px-3 py-2 font-mono text-xs" />
                  <button
                    type="button"
                    className="rounded-lg border border-outline-variant px-4 py-2 text-xs font-bold uppercase"
                    onClick={() => {
                      void navigator.clipboard.writeText(invite.url).then(() => setCopied(true));
                    }}
                  >
                    {copied ? t('users.invitation.copied') : t('users.invitation.copy')}
                  </button>
                </div>
                <p className="text-xs text-on-surface-variant">{t('users.invitation.validity')}</p>
              </div>
            ) : null}
            {formError ? <p className="mt-3 text-sm text-error">{formError}</p> : null}
          </div>
        </form>
      </section>
      {stats?.company.requireMicrosoft ? (
        <section className="mt-8 rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
          <h2 className="text-lg font-semibold text-on-surface">{t('stats.microsoftTitle')}</h2>
          <p className="mt-1 text-sm text-on-surface-variant">{t('stats.microsoftDesc')}</p>
          <button
            type="button"
            onClick={() => void allowPassword()}
            className="mt-4 rounded-lg border border-outline-variant px-6 py-2 text-xs font-bold uppercase"
          >
            {t('stats.microsoftOff')}
          </button>
        </section>
      ) : null}
      <section className="mt-8 rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
        <h2 className="text-lg font-semibold text-on-surface">{t('stats.changesTitle')}</h2>
        <p className="mt-1 text-sm text-on-surface-variant">{t('stats.changesDesc')}</p>
        {stats && stats.changes.length > 0 ? (
          <ul className="mt-4 space-y-2 text-sm">
            {stats.changes.map((change) => (
              <li key={change.id} className="border-t border-outline-variant/30 pt-2">
                <p className="text-on-surface">{change.summary}</p>
                <p className="text-xs text-on-surface-variant">
                  {change.actor ? `${change.actor} · ` : ''}
                  {new Date(change.createdAt).toLocaleString(i18n.language)}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-on-surface-variant">{t('stats.changesEmpty')}</p>
        )}
      </section>
    </div>
  );
}
