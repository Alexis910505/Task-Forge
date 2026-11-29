import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { TotpQr } from '@/components/auth/TotpQr';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { resolveUploadUrl } from '@/lib/api';
import { apiFetch, apiJson } from '@/lib/api';
import { isAllowedBrandingFile, uploadOrgBranding } from '@/lib/orgBranding';
import {
  mergeOrgSettings,
  parseOrgSettings,
  type EmailPreferences,
  type OrganizationSettings,
} from '@/lib/orgSettings';
import { userHasPermission } from '@/lib/rolePermissions';
import { timezoneOptionsIncluding } from '@/lib/timezones';

type SettingsTab = 'workspace' | 'notifications' | 'security' | 'api';

type OrgRow = {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string | null;
  faviconUrl?: string | null;
  settings?: unknown;
};

async function parseApiError(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { message?: string | string[] };
    if (Array.isArray(data.message)) return data.message.join(', ');
    if (typeof data.message === 'string' && data.message.trim()) return data.message;
  } catch {
    /* ignore */
  }
  return fallback;
}

export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const { user, refreshProfile } = useAuth();
  const canWrite = userHasPermission(user, 'organizations:write');

  const [tab, setTab] = useState<SettingsTab>('workspace');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editingGeneral, setEditingGeneral] = useState(false);

  const [org, setOrg] = useState<OrgRow | null>(null);
  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [emailPrefs, setEmailPrefs] = useState<EmailPreferences>({
    taskEscalations: true,
    weeklyAnalytics: false,
    deploymentAlerts: true,
  });

  const timezoneOptions = useMemo(
    () => timezoneOptionsIncluding(i18n.resolvedLanguage ?? 'es', timezone),
    [i18n.resolvedLanguage, timezone],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await apiJson<OrgRow>('/organizations/current');
    setLoading(false);
    if (!res.ok) {
      setError(t('common.loadError', { status: res.status }));
      return;
    }
    const row = res.data;
    if (!row) return;
    setOrg(row);
    setName(row.name);
    const parsed = parseOrgSettings(row.settings);
    setTimezone(parsed.timezone ?? 'UTC');
    setEmailPrefs({
      taskEscalations: parsed.emailPreferences?.taskEscalations ?? true,
      weeklyAnalytics: parsed.emailPreferences?.weeklyAnalytics ?? false,
      deploymentAlerts: parsed.emailPreferences?.deploymentAlerts ?? true,
    });
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function persist(patch: {
    name?: string;
    settings?: OrganizationSettings;
  }) {
    if (!canWrite) return false;
    setSaving(true);
    setSaveError(null);
    const currentSettings = parseOrgSettings(org?.settings);
    const nextSettings = patch.settings ?? currentSettings;
    const res = await apiFetch('/organizations/current', {
      method: 'PATCH',
      body: JSON.stringify({
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        settings: {
          timezone: nextSettings.timezone ?? timezone,
          emailPreferences: nextSettings.emailPreferences ?? emailPrefs,
        },
      }),
    });
    setSaving(false);
    if (!res.ok) {
      setSaveError(await parseApiError(res, t('settings.saveFailed')));
      return false;
    }
    const updated = (await res.json()) as OrgRow;
    setOrg(updated);
    setName(updated.name);
    void refreshProfile();
    return true;
  }

  async function saveGeneral() {
    const ok = await persist({ name, settings: mergeOrgSettings(parseOrgSettings(org?.settings), { timezone }) });
    if (ok) setEditingGeneral(false);
  }

  async function updateEmailPref(key: keyof EmailPreferences, value: boolean) {
    const next = { ...emailPrefs, [key]: value };
    setEmailPrefs(next);
    if (!canWrite) return;
    const parsed = parseOrgSettings(org?.settings);
    await persist({
      settings: mergeOrgSettings(parsed, {
        timezone: parsed.timezone ?? timezone,
        emailPreferences: next,
      }),
    });
  }

  const tabs: { id: SettingsTab; icon: string; label: string }[] = [
    { id: 'workspace', icon: 'business', label: t('settings.tabWorkspace') },
    { id: 'notifications', icon: 'notifications_active', label: t('settings.tabNotifications') },
    { id: 'security', icon: 'security', label: t('settings.tabSecurity') },
    { id: 'api', icon: 'integration_instructions', label: t('settings.tabApi') },
  ];
  const activeTab: SettingsTab = tab;

  return (
    <div className="mx-auto max-w-container">
      <div className="mb-8">
        <h1 className="text-2xl font-semibold text-on-surface md:text-[32px] md:leading-10">
          {t('settings.title')}
        </h1>
        <p className="mt-1 text-sm text-on-surface-variant">{t('settings.subtitle')}</p>
      </div>

      {loading ? <p className="text-sm text-on-surface-variant">{t('common.loading')}</p> : null}
      {error ? (
        <p className="text-sm text-error" role="alert">
          {error}
        </p>
      ) : null}
      {saveError ? (
        <p className="mb-4 text-sm text-error" role="alert">
          {saveError}
        </p>
      ) : null}

      {!loading && !error ? (
        <div className="flex flex-col gap-8 lg:flex-row">
          <nav
            className="flex shrink-0 flex-row gap-1 overflow-x-auto pb-2 lg:w-64 lg:flex-col lg:pb-0"
            aria-label={t('settings.navLabel')}
          >
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={[
                  'flex items-center gap-3 whitespace-nowrap rounded-xl px-4 py-3 text-xs font-bold uppercase tracking-wide transition-colors',
                  activeTab === item.id
                    ? 'bg-primary-container text-on-primary'
                    : 'text-on-surface-variant hover:bg-surface-container-high',
                ].join(' ')}
              >
                <span className="material-symbols-outlined text-xl">{item.icon}</span>
                {item.label}
              </button>
            ))}
          </nav>

          <div className="min-w-0 flex-1">
            {activeTab === 'workspace' ? (
              <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
                <WorkspaceGeneralCard
                  t={t}
                  canWrite={canWrite}
                  editingGeneral={editingGeneral}
                  saving={saving}
                  name={name}
                  timezone={timezone}
                  timezoneOptions={timezoneOptions}
                  companyName={org?.name ?? ''}
                  onNameChange={setName}
                  onTimezoneChange={setTimezone}
                  onStartEdit={() => setEditingGeneral(true)}
                  onCancelEdit={() => {
                    setEditingGeneral(false);
                    setName(org?.name ?? '');
                    setTimezone(parseOrgSettings(org?.settings).timezone ?? 'UTC');
                  }}
                  onSaveGeneral={() => void saveGeneral()}
                />
                <WorkspaceLogoCard
                  t={t}
                  canWrite={canWrite}
                  logoUrl={org?.logoUrl}
                  faviconUrl={org?.faviconUrl}
                  onUploaded={() => {
                    void load();
                    void refreshProfile();
                  }}
                  onError={setSaveError}
                />
              </div>
            ) : null}

            {activeTab === 'notifications' ? (
              <div className="grid grid-cols-1 gap-6">
                <CompanyMailCard t={t} canWrite={canWrite} settings={org?.settings} onSaved={() => void load()} />
                <EmailTemplatesCard t={t} canWrite={canWrite} settings={org?.settings} onSaved={() => void load()} />
                <EmailPreferencesCard
                  t={t}
                  canWrite={canWrite}
                  saving={saving}
                  emailPrefs={emailPrefs}
                  onToggle={(k, v) => void updateEmailPref(k, v)}
                />
              </div>
            ) : null}

            {activeTab === 'security' ? (
              <SecurityPanel t={t} canWrite={canWrite} settings={org?.settings} onSaved={() => void load()} />
            ) : null}
            {activeTab === 'api' ? <ApiPanel t={t} canWrite={canWrite} /> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function WorkspaceGeneralCard({
  t,
  canWrite,
  editingGeneral,
  saving,
  name,
  timezone,
  timezoneOptions,
  companyName,
  onNameChange,
  onTimezoneChange,
  onStartEdit,
  onCancelEdit,
  onSaveGeneral,
}: {
  t: (key: string) => string;
  canWrite: boolean;
  editingGeneral: boolean;
  saving: boolean;
  name: string;
  timezone: string;
  timezoneOptions: { value: string; label: string }[];
  companyName: string;
  onNameChange: (v: string) => void;
  onTimezoneChange: (v: string) => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveGeneral: () => void;
}) {
  const readOnly = !editingGeneral || !canWrite;

  return (
      <section className="md:col-span-8 rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-on-surface">{t('settings.generalInfo')}</h2>
            <p className="mt-1 text-sm text-on-surface-variant">
              {companyName
                ? t('settings.workspaceScope').replace('{{company}}', companyName)
                : t('settings.workspaceScopeFallback')}
            </p>
          </div>
          {canWrite && !editingGeneral ? (
            <button
              type="button"
              onClick={onStartEdit}
              className="text-xs font-bold uppercase text-primary hover:underline"
            >
              {t('settings.editInfo')}
            </button>
          ) : null}
        </div>
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block space-y-2">
              <span className="text-xs font-bold uppercase text-on-surface-variant">
                {t('settings.workspaceName')}
              </span>
              <input
                type="text"
                value={name}
                onChange={(e) => onNameChange(e.target.value)}
                readOnly={readOnly}
                className="w-full rounded-lg border border-outline-variant bg-surface px-4 py-2 text-sm outline-none read-only:opacity-80 focus:ring-2 focus:ring-primary disabled:opacity-60"
              />
            </label>
            <label className="block space-y-2">
              <span className="text-xs font-bold uppercase text-on-surface-variant">
                {t('settings.timezone')}
              </span>
              <select
                value={timezone}
                onChange={(e) => onTimezoneChange(e.target.value)}
                disabled={readOnly}
                className="w-full rounded-lg border border-outline-variant bg-surface px-4 py-2 text-sm outline-none focus:ring-2 focus:ring-primary disabled:opacity-60"
              >
                {timezoneOptions.map((tz) => (
                  <option key={tz.value} value={tz.value}>
                    {tz.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {editingGeneral && canWrite ? (
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={onCancelEdit}
                className="flex-1 rounded-lg border border-outline-variant py-2.5 text-xs font-bold uppercase"
              >
                {t('settings.cancel')}
              </button>
              <button
                type="button"
                disabled={saving || name.trim().length < 2}
                onClick={onSaveGeneral}
                className="flex-1 rounded-lg bg-primary py-2.5 text-xs font-bold uppercase text-on-primary disabled:opacity-50"
              >
                {saving ? t('settings.saving') : t('settings.save')}
              </button>
            </div>
          ) : null}
        </div>
      </section>
  );
}

function WorkspaceLogoCard({
  t,
  canWrite,
  logoUrl,
  faviconUrl,
  onUploaded,
  onError,
}: {
  t: (key: string) => string;
  canWrite: boolean;
  logoUrl?: string | null;
  faviconUrl?: string | null;
  onUploaded: () => void;
  onError: (msg: string | null) => void;
}) {
  const logoInputRef = useRef<HTMLInputElement>(null);
  const faviconInputRef = useRef<HTMLInputElement>(null);
  const [cacheBust, setCacheBust] = useState(0);
  const [uploading, setUploading] = useState<'logo' | 'favicon' | null>(null);

  async function handleFile(kind: 'logo' | 'favicon', file: File | undefined) {
    if (!file) return;
    onError(null);
    if (!isAllowedBrandingFile(file, kind)) {
      onError(t('settings.brandingInvalidFile'));
      return;
    }
    setUploading(kind);
    const res = await uploadOrgBranding(kind, file);
    setUploading(null);
    if (!res.ok) {
      onError(res.message ?? t('settings.brandingUploadFailed'));
      return;
    }
    setCacheBust(Date.now());
    onUploaded();
  }

  const logoSrc = logoUrl ? `${resolveUploadUrl(logoUrl)}?v=${cacheBust}` : null;
  const faviconSrc = faviconUrl ? `${resolveUploadUrl(faviconUrl)}?v=${cacheBust}` : null;

  return (
    <section className="md:col-span-4 flex flex-col rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
      <h2 className="mb-4 w-full text-left text-xs font-bold uppercase text-on-surface-variant">
        {t('settings.logoSection')}
      </h2>
      <div className="flex flex-1 flex-col items-center text-center">
        <p className="mb-2 w-full text-left text-[10px] font-bold uppercase text-on-surface-variant">
          {t('settings.logoLabel')}
        </p>
        <button
          type="button"
          disabled={!canWrite || uploading !== null}
          onClick={() => logoInputRef.current?.click()}
          className="relative mb-3 flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border-2 border-dashed border-outline-variant bg-surface-container-high transition-colors hover:border-primary disabled:opacity-60"
        >
          {logoSrc ? (
            <img src={logoSrc} alt="" className="h-full w-full object-cover" />
          ) : (
            <BrandLogo className="h-14 w-14" alt="" />
          )}
        </button>
        <input
          ref={logoInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
          className="hidden"
          onChange={(e) => {
            void handleFile('logo', e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        <p className="mb-2 w-full text-left text-[10px] font-bold uppercase text-on-surface-variant">
          {t('settings.iconLabel')}
        </p>
        <button
          type="button"
          disabled={!canWrite || uploading !== null}
          onClick={() => faviconInputRef.current?.click()}
          className="group mb-3 flex h-14 w-14 items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-outline-variant bg-surface-container-high transition-colors hover:border-primary disabled:opacity-60"
        >
          {faviconSrc ? (
            <img src={faviconSrc} alt="" className="h-full w-full object-contain p-1" />
          ) : (
            <span className="material-symbols-outlined text-2xl text-outline">web_asset</span>
          )}
        </button>
        <input
          ref={faviconInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
          className="hidden"
          onChange={(e) => {
            void handleFile('favicon', e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        <p className="mb-4 text-sm text-on-surface-variant">{t('settings.logoHint')}</p>
        {canWrite ? (
          <div className="flex w-full flex-col gap-2">
            <button
              type="button"
              disabled={uploading !== null}
              onClick={() => logoInputRef.current?.click()}
              className="w-full rounded-lg border border-outline-variant py-2 text-xs font-bold uppercase transition-colors hover:bg-surface-container disabled:opacity-50"
            >
              {uploading === 'logo' ? t('settings.uploading') : t('settings.uploadLogo')}
            </button>
            <button
              type="button"
              disabled={uploading !== null}
              onClick={() => faviconInputRef.current?.click()}
              className="w-full rounded-lg border border-outline-variant py-2 text-xs font-bold uppercase transition-colors hover:bg-surface-container disabled:opacity-50"
            >
              {uploading === 'favicon' ? t('settings.uploading') : t('settings.uploadIcon')}
            </button>
          </div>
        ) : (
          <p className="text-xs text-on-surface-variant">{t('settings.readOnlyHint')}</p>
        )}
        <p className="mt-2 text-[10px] text-on-surface-variant">{t('settings.brandingFormats')}</p>
      </div>
    </section>
  );
}

function CompanyMailCard({
  t,
  canWrite,
  settings,
  onSaved,
}: {
  t: (key: string, options?: Record<string, unknown>) => string;
  canWrite: boolean;
  settings: unknown;
  onSaved: () => void;
}) {
  const stored =
    settings && typeof settings === 'object' && 'mail' in settings
      ? (settings as { mail?: { fromEmail?: string; fromName?: string; host?: string; port?: number; user?: string; connected?: boolean } }).mail
      : undefined;
  const connected = stored?.connected === true;
  const [fromEmail, setFromEmail] = useState(stored?.fromEmail ?? '');
  const [fromName, setFromName] = useState(stored?.fromName ?? 'Task Forge');
  const [host, setHost] = useState(stored?.host ?? '');
  const [port, setPort] = useState(String(stored?.port ?? 587));
  const [user, setUser] = useState(stored?.user ?? '');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setFromEmail(stored?.fromEmail ?? '');
    setFromName(stored?.fromName ?? 'Task Forge');
    setHost(stored?.host ?? '');
    setPort(String(stored?.port ?? 587));
    setUser(stored?.user ?? '');
  }, [stored?.fromEmail, stored?.fromName, stored?.host, stored?.port, stored?.user]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const res = await apiFetch('/organizations/current', {
      method: 'PATCH',
      body: JSON.stringify({
        settings: { mail: { fromEmail, fromName, host, port: Number(port) || 587, user: user || fromEmail, password } },
      }),
    });
    setSaving(false);
    if (!res.ok) {
      setError(await parseApiError(res, t('settings.companyMailFailed')));
      return;
    }
    setPassword('');
    onSaved();
  }

  async function disconnect() {
    setSaving(true);
    setError(null);
    const res = await apiFetch('/organizations/current', {
      method: 'PATCH',
      body: JSON.stringify({ settings: { mail: { disconnect: true } } }),
    });
    setSaving(false);
    if (!res.ok) {
      setError(await parseApiError(res, t('settings.companyMailFailed')));
      return;
    }
    onSaved();
  }

  return (
    <section className="rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
      <h2 className="text-lg font-semibold text-on-surface">{t('settings.companyMailTitle')}</h2>
      <p className="mt-1 text-sm text-on-surface-variant">{t('settings.companyMailDesc')}</p>
      <p className="mt-2 text-sm text-on-surface">{connected ? t('settings.companyMailConnected') : t('settings.companyMailDisconnected')}</p>
      {canWrite ? (
        <form className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={(event) => void save(event)}>
          <input
            required
            type="email"
            value={fromEmail}
            onChange={(ev) => setFromEmail(ev.target.value)}
            placeholder={t('settings.companyMailFrom')}
            className="rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm"
          />
          <input
            value={fromName}
            onChange={(ev) => setFromName(ev.target.value)}
            placeholder={t('settings.companyMailName')}
            className="rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm"
          />
          <input
            required
            value={host}
            onChange={(ev) => setHost(ev.target.value)}
            placeholder={t('settings.companyMailHost')}
            className="rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm"
          />
          <input
            required
            inputMode="numeric"
            value={port}
            onChange={(ev) => setPort(ev.target.value)}
            placeholder={t('settings.companyMailPort')}
            className="rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm"
          />
          <input
            value={user}
            onChange={(ev) => setUser(ev.target.value)}
            placeholder={t('settings.companyMailUser')}
            className="rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm sm:col-span-2"
          />
          <input
            type="password"
            value={password}
            onChange={(ev) => setPassword(ev.target.value)}
            placeholder={connected ? t('settings.companyMailPasswordKeep') : t('settings.companyMailPassword')}
            autoComplete="new-password"
            className="rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm sm:col-span-2"
          />
          <p className="text-xs text-on-surface-variant sm:col-span-2">{t('settings.companyMailHint')}</p>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button type="submit" disabled={saving} className="rounded-lg bg-primary px-6 py-2 text-xs font-bold uppercase text-on-primary disabled:opacity-50">
              {t('settings.companyMailSave')}
            </button>
            {connected ? (
              <button type="button" disabled={saving} onClick={() => void disconnect()} className="rounded-lg border border-outline-variant px-6 py-2 text-xs font-bold uppercase">
                {t('settings.companyMailDisconnect')}
              </button>
            ) : null}
          </div>
          {error ? <p className="text-sm text-error sm:col-span-2">{error}</p> : null}
        </form>
      ) : null}
    </section>
  );
}

function EmailTemplatesCard({
  t,
  canWrite,
  settings,
  onSaved,
}: {
  t: (key: string) => string;
  canWrite: boolean;
  settings: unknown;
  onSaved: () => void;
}) {
  const { i18n } = useTranslation();
  const lang = i18n.language?.startsWith('en') ? 'en' : 'es';
  const stored =
    settings && typeof settings === 'object' && 'emailTemplates' in settings
      ? (settings as { emailTemplates?: Record<string, Record<string, { subject?: string; body?: string }>> }).emailTemplates
      : undefined;
  const pack = stored?.[lang];
  const keys = ['invite', 'reset', 'overdue', 'weekly', 'deployment'] as const;
  const [draft, setDraft] = useState<Record<string, { subject: string; body: string }>>(() =>
    Object.fromEntries(keys.map((key) => [key, { subject: pack?.[key]?.subject ?? '', body: pack?.[key]?.body ?? '' }])),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const next = stored?.[lang];
    setDraft(Object.fromEntries(keys.map((key) => [key, { subject: next?.[key]?.subject ?? '', body: next?.[key]?.body ?? '' }])));
  }, [settings, lang]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const res = await apiFetch('/organizations/current', {
      method: 'PATCH',
      body: JSON.stringify({ settings: { emailTemplates: { [lang]: draft }, mailLanguage: lang } }),
    });
    setSaving(false);
    if (!res.ok) {
      setError(await parseApiError(res, t('settings.emailTemplatesFailed')));
      return;
    }
    onSaved();
  }

  return (
    <section className="rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
      <h2 className="text-lg font-semibold text-on-surface">{t('settings.emailTemplatesTitle')}</h2>
      <p className="mt-1 text-sm text-on-surface-variant">{t('settings.emailTemplatesDesc')}</p>
      <form className="mt-4 space-y-6" onSubmit={(event) => void save(event)}>
        {keys.map((key) => (
          <div key={key} className="space-y-3 border-t border-outline-variant/40 pt-4">
            <div>
              <p className="text-sm font-semibold text-on-surface">{t(`settings.emailTemplate.${key}`)}</p>
              <p className="mt-1 text-xs text-on-surface-variant">{t(`settings.emailTemplate.${key}Hint`)}</p>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-bold uppercase text-on-surface-variant">{t('settings.emailSubject')}</span>
              <input
                required
                disabled={!canWrite}
                value={draft[key]?.subject ?? ''}
                onChange={(ev) => setDraft((current) => ({ ...current, [key]: { subject: ev.target.value, body: current[key]?.body ?? '' } }))}
                className="block w-full rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 text-sm text-on-surface"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-bold uppercase text-on-surface-variant">{t('settings.emailBody')}</span>
              <textarea
                required
                disabled={!canWrite}
                rows={6}
                value={draft[key]?.body ?? ''}
                onChange={(ev) => setDraft((current) => ({ ...current, [key]: { subject: current[key]?.subject ?? '', body: ev.target.value } }))}
                className="block min-h-32 w-full resize-y overflow-auto rounded border border-outline-variant bg-surface-container-lowest px-3 py-2 text-sm leading-6 text-on-surface"
              />
            </label>
          </div>
        ))}
        {canWrite ? (
          <button type="submit" disabled={saving} className="rounded-lg bg-primary px-6 py-2 text-xs font-bold uppercase text-on-primary disabled:opacity-50">
            {t('settings.emailTemplatesSave')}
          </button>
        ) : null}
        {error ? <p className="text-sm text-error">{error}</p> : null}
      </form>
    </section>
  );
}

function EmailPreferencesCard({
  t,
  canWrite,
  saving,
  emailPrefs,
  onToggle,
}: {
  t: (key: string) => string;
  canWrite: boolean;
  saving: boolean;
  emailPrefs: EmailPreferences;
  onToggle: (key: keyof EmailPreferences, value: boolean) => void;
}) {
  return (
    <section className="md:col-span-12 rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
      <h2 className="mb-6 text-lg font-semibold text-on-surface">{t('settings.emailPreferences')}</h2>
      <ToggleRow
        label={t('settings.taskEscalations')}
        description={t('settings.taskEscalationsDesc')}
        checked={emailPrefs.taskEscalations}
        disabled={!canWrite || saving}
        onChange={(v) => onToggle('taskEscalations', v)}
      />
      <ToggleRow
        label={t('settings.weeklyAnalytics')}
        description={t('settings.weeklyAnalyticsDesc')}
        checked={emailPrefs.weeklyAnalytics}
        disabled={!canWrite || saving}
        onChange={(v) => onToggle('weeklyAnalytics', v)}
      />
      <ToggleRow
        label={t('settings.deploymentAlerts')}
        description={t('settings.deploymentAlertsDesc')}
        checked={emailPrefs.deploymentAlerts}
        disabled={!canWrite || saving}
        onChange={(v) => onToggle('deploymentAlerts', v)}
      />
      <p className="mt-4 text-xs text-on-surface-variant">{t('settings.emailHow')}</p>
      {!canWrite ? (
        <p className="mt-2 text-xs text-on-surface-variant">{t('settings.readOnlyHint')}</p>
      ) : null}
    </section>
  );
}

type SecurityForm = {
  requireMicrosoft: boolean;
  requireTotp: boolean;
  passwordRotation: boolean;
  ipAllowlist: string;
};

function readSecurity(raw: unknown): SecurityForm {
  const security =
    raw && typeof raw === 'object' && 'security' in raw
      ? (raw as { security?: Record<string, unknown> }).security
      : undefined;
  const list = Array.isArray(security?.ipAllowlist) ? security.ipAllowlist.filter((item) => typeof item === 'string') : [];
  return {
    requireMicrosoft: security?.requireMicrosoft === true,
    requireTotp: security?.requireTotp === true,
    passwordRotation: security?.passwordRotation === true,
    ipAllowlist: list.join('\n'),
  };
}

function SecurityPanel({
  t,
  canWrite,
  settings,
  onSaved,
}: {
  t: (key: string) => string;
  canWrite: boolean;
  settings: unknown;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<SecurityForm>(() => readSecurity(settings));
  const [microsoftConnected, setMicrosoftConnected] = useState(false);
  const [redirectUri, setRedirectUri] = useState('');
  const [msClientId, setMsClientId] = useState('');
  const [msTenant, setMsTenant] = useState('common');
  const [msSecret, setMsSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [totp, setTotp] = useState<{ enabled: boolean; secret?: string; otpauthUrl?: string }>({ enabled: false });
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    setForm(readSecurity(settings));
  }, [settings]);

  useEffect(() => {
    const ms =
      settings && typeof settings === 'object' && 'microsoft' in settings
        ? (settings as { microsoft?: { clientId?: string; tenant?: string; connected?: boolean } }).microsoft
        : undefined;
    setMicrosoftConnected(Boolean(ms?.connected || ms?.clientId));
    if (typeof ms?.clientId === 'string') setMsClientId(ms.clientId);
    if (typeof ms?.tenant === 'string') setMsTenant(ms.tenant);
  }, [settings]);

  useEffect(() => {
    void apiFetch('/auth/providers')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { redirectUri?: string; microsoft?: boolean } | null) => {
        if (data?.redirectUri) setRedirectUri(data.redirectUri);
        if (data?.microsoft) setMicrosoftConnected(true);
      });
    void apiFetch('/users/me')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { totpEnabled?: boolean } | null) => {
        if (data) setTotp((current) => ({ ...current, enabled: Boolean(data.totpEnabled) }));
      });
  }, []);

  async function save() {
    setSaving(true);
    setError(null);
    setSaved(false);
    const res = await apiFetch('/organizations/current', {
      method: 'PATCH',
      body: JSON.stringify({
        settings: {
          security: {
            requireMicrosoft: form.requireMicrosoft,
            requireTotp: form.requireTotp,
            passwordRotation: form.passwordRotation,
            ipAllowlist: form.ipAllowlist.split(/[\s,]+/).filter(Boolean),
          },
        },
      }),
    });
    setSaving(false);
    if (!res.ok) {
      setError(await parseApiError(res, t('settings.saveFailed')));
      return;
    }
    setSaved(true);
    onSaved();
  }

  async function startTotp() {
    setError(null);
    const res = await apiFetch('/auth/totp/start', { method: 'POST' });
    if (!res.ok) {
      setError(await parseApiError(res, t('settings.saveFailed')));
      return;
    }
    const data = (await res.json()) as { secret: string; otpauthUrl: string };
    setTotp({ enabled: false, secret: data.secret, otpauthUrl: data.otpauthUrl });
  }

  async function confirmOwnTotp() {
    setError(null);
    const res = await apiFetch('/auth/totp/confirm', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    if (!res.ok) {
      setError(await parseApiError(res, t('settings.totpInvalid')));
      return;
    }
    setTotp({ enabled: true });
    setCode('');
  }

  async function disableOwnTotp() {
    setError(null);
    const res = await apiFetch('/auth/totp/disable', {
      method: 'POST',
      body: JSON.stringify({ password, code }),
    });
    if (!res.ok) {
      setError(await parseApiError(res, t('settings.totpInvalid')));
      return;
    }
    setTotp({ enabled: false });
    setCode('');
    setPassword('');
  }

  async function saveMicrosoft() {
    setSaving(true);
    setError(null);
    setSaved(false);
    const res = await apiFetch('/organizations/current', {
      method: 'PATCH',
      body: JSON.stringify({
        settings: {
          microsoft: {
            clientId: msClientId.trim(),
            tenant: msTenant.trim() || 'common',
            ...(msSecret.trim() ? { clientSecret: msSecret.trim() } : {}),
          },
        },
      }),
    });
    setSaving(false);
    if (!res.ok) {
      setError(await parseApiError(res, t('settings.saveFailed')));
      return;
    }
    setMsSecret('');
    setSaved(true);
    onSaved();
  }

  async function disconnectMicrosoft() {
    setSaving(true);
    setError(null);
    const res = await apiFetch('/organizations/current', {
      method: 'PATCH',
      body: JSON.stringify({ settings: { microsoft: { disconnect: true } } }),
    });
    setSaving(false);
    if (!res.ok) {
      setError(await parseApiError(res, t('settings.saveFailed')));
      return;
    }
    setMicrosoftConnected(false);
    setMsClientId('');
    setMsTenant('common');
    setMsSecret('');
    onSaved();
  }

  return (
    <section className="space-y-6">
      <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
        <h2 className="text-lg font-semibold text-on-surface">{t('settings.microsoftConnectTitle')}</h2>
        <p className="mt-1 text-sm text-on-surface-variant">{t('settings.microsoftConnectDesc')}</p>
        <p className="mt-4 text-xs font-bold uppercase text-on-surface-variant">{t('settings.microsoftRedirect')}</p>
        <p className="mt-1 break-all rounded bg-surface-container-low px-3 py-2 font-mono text-sm">{redirectUri || '…'}</p>
        <label className="mt-4 block text-sm">
          <span className="font-medium text-on-surface">{t('settings.microsoftClientId')}</span>
          <input
            value={msClientId}
            disabled={!canWrite || saving}
            onChange={(ev) => setMsClientId(ev.target.value)}
            className="mt-1 w-full rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm outline-none ring-primary focus:ring-2"
            placeholder="00000000-0000-0000-0000-000000000000"
          />
        </label>
        <label className="mt-4 block text-sm">
          <span className="font-medium text-on-surface">{t('settings.microsoftTenant')}</span>
          <input
            value={msTenant}
            disabled={!canWrite || saving}
            onChange={(ev) => setMsTenant(ev.target.value)}
            className="mt-1 w-full rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm outline-none ring-primary focus:ring-2"
            placeholder="common"
          />
        </label>
        <label className="mt-4 block text-sm">
          <span className="font-medium text-on-surface">{t('settings.microsoftSecret')}</span>
          <input
            type="password"
            value={msSecret}
            disabled={!canWrite || saving}
            onChange={(ev) => setMsSecret(ev.target.value)}
            className="mt-1 w-full rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm outline-none ring-primary focus:ring-2"
            placeholder={microsoftConnected ? t('settings.microsoftSecretKeep') : ''}
            autoComplete="off"
          />
        </label>
        <p className="mt-3 text-sm text-on-surface-variant">
          {microsoftConnected ? t('settings.microsoftConnected') : t('settings.microsoftDisconnected')}
        </p>
        {canWrite ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveMicrosoft()}
              className="rounded-lg bg-primary px-6 py-2 text-xs font-bold uppercase text-on-primary disabled:opacity-50"
            >
              {t('settings.microsoftSave')}
            </button>
            {microsoftConnected ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void disconnectMicrosoft()}
                className="rounded-lg border border-outline-variant px-6 py-2 text-xs font-bold uppercase"
              >
                {t('settings.microsoftDisconnect')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
        <h2 className="text-lg font-semibold text-on-surface">{t('settings.ssoTitle')}</h2>
        <p className="mt-1 text-sm text-on-surface-variant">{t('settings.ssoDesc')}</p>
        <div className="mt-6 space-y-4">
          <ToggleRow
            label={t('settings.requireMicrosoft')}
            description={microsoftConnected ? t('settings.requireMicrosoftOn') : t('settings.requireMicrosoftOff')}
            checked={form.requireMicrosoft}
            disabled={!canWrite || saving || !microsoftConnected}
            onChange={(value) => setForm((current) => ({ ...current, requireMicrosoft: value }))}
          />
          <ToggleRow
            label={t('settings.feature2fa')}
            description={t('settings.feature2faDesc')}
            checked={form.requireTotp}
            disabled={!canWrite || saving}
            onChange={(value) => setForm((current) => ({ ...current, requireTotp: value }))}
          />
          <ToggleRow
            label={t('settings.featureRotation')}
            description={t('settings.featureRotationDesc')}
            checked={form.passwordRotation}
            disabled={!canWrite || saving}
            onChange={(value) => setForm((current) => ({ ...current, passwordRotation: value }))}
          />
          <label className="block text-sm">
            <span className="font-medium text-on-surface">{t('settings.featureIp')}</span>
            <p className="text-sm text-on-surface-variant">{t('settings.featureIpDesc')}</p>
            <textarea
              value={form.ipAllowlist}
              disabled={!canWrite || saving}
              onChange={(ev) => setForm((current) => ({ ...current, ipAllowlist: ev.target.value }))}
              rows={3}
              className="mt-2 w-full rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm outline-none ring-primary focus:ring-2"
              placeholder="203.0.113.10"
            />
          </label>
        </div>
        {error ? <p className="mt-4 text-sm text-error">{error}</p> : null}
        {saved ? <p className="mt-4 text-sm text-on-surface-variant">{t('settings.saved')}</p> : null}
        {canWrite ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => void save()}
            className="mt-6 rounded-lg bg-primary px-6 py-2 text-xs font-bold uppercase text-on-primary disabled:opacity-50"
          >
            {saving ? t('settings.saving') : t('settings.save')}
          </button>
        ) : (
          <p className="mt-4 text-xs text-on-surface-variant">{t('settings.readOnlyHint')}</p>
        )}
      </div>

      <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
        <h2 className="text-lg font-semibold text-on-surface">{t('settings.myTotpTitle')}</h2>
        <p className="mt-1 text-sm text-on-surface-variant">
          {totp.enabled ? t('settings.myTotpOn') : t('settings.myTotpOff')}
        </p>
        {totp.secret ? (
          <div className="mt-3">
            {totp.otpauthUrl ? <TotpQr value={totp.otpauthUrl} /> : null}
            <p className="break-all rounded bg-surface-container-low px-3 py-2 font-mono text-sm">{totp.secret}</p>
          </div>
        ) : null}
        {!totp.enabled ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void startTotp()} className="rounded-lg border border-outline-variant px-4 py-2 text-xs font-bold uppercase">
              {t('settings.myTotpStart')}
            </button>
            {totp.secret ? (
              <>
                <input
                  value={code}
                  onChange={(ev) => setCode(ev.target.value)}
                  inputMode="numeric"
                  className="w-32 rounded border border-outline-variant px-3 py-2 text-sm"
                  placeholder="000000"
                />
                <button type="button" onClick={() => void confirmOwnTotp()} className="rounded-lg bg-primary px-4 py-2 text-xs font-bold uppercase text-on-primary">
                  {t('settings.myTotpConfirm')}
                </button>
              </>
            ) : null}
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <input
              type="password"
              value={password}
              onChange={(ev) => setPassword(ev.target.value)}
              className="rounded border border-outline-variant px-3 py-2 text-sm"
              placeholder={t('login.password')}
            />
            <input
              value={code}
              onChange={(ev) => setCode(ev.target.value)}
              inputMode="numeric"
              className="w-32 rounded border border-outline-variant px-3 py-2 text-sm"
              placeholder="000000"
            />
            <button type="button" onClick={() => void disableOwnTotp()} className="rounded-lg border border-outline-variant px-4 py-2 text-xs font-bold uppercase">
              {t('settings.myTotpDisable')}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function ApiPanel({ t, canWrite }: { t: (key: string) => string; canWrite: boolean }) {
  const [keys, setKeys] = useState<{ id: string; name: string; prefix: string; createdAt: string }[]>([]);
  const [hooks, setHooks] = useState<{ id: string; url: string; createdAt: string }[]>([]);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [keyRes, hookRes] = await Promise.all([apiFetch('/integrations/keys'), apiFetch('/integrations/webhooks')]);
    if (keyRes.ok) setKeys(await keyRes.json());
    if (hookRes.ok) setHooks(await hookRes.json());
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createKey() {
    setError(null);
    setSecret(null);
    const res = await apiFetch('/integrations/keys', { method: 'POST', body: JSON.stringify({ name }) });
    if (!res.ok) {
      setError(await parseApiError(res, t('settings.saveFailed')));
      return;
    }
    const data = (await res.json()) as { token: string };
    setSecret(data.token);
    setName('');
    await load();
  }

  async function createHook() {
    setError(null);
    setSecret(null);
    const res = await apiFetch('/integrations/webhooks', { method: 'POST', body: JSON.stringify({ url }) });
    if (!res.ok) {
      setError(await parseApiError(res, t('settings.saveFailed')));
      return;
    }
    const data = (await res.json()) as { secret: string };
    setSecret(data.secret);
    setUrl('');
    await load();
  }

  return (
    <section className="space-y-6">
      <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
        <h2 className="text-lg font-semibold text-on-surface">{t('settings.apiTitle')}</h2>
        <p className="mt-1 text-sm text-on-surface-variant">{t('settings.apiDesc')}</p>
        {canWrite ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <input
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              className="min-w-48 flex-1 rounded border border-outline-variant px-3 py-2 text-sm"
              placeholder={t('settings.keyName')}
            />
            <button type="button" onClick={() => void createKey()} className="rounded-lg bg-primary px-4 py-2 text-xs font-bold uppercase text-on-primary">
              {t('settings.generateKey')}
            </button>
          </div>
        ) : null}
        <ul className="mt-4 space-y-2 text-sm">
          {keys.map((key) => (
            <li key={key.id} className="flex items-center justify-between gap-3 border-t border-outline-variant/30 pt-2">
              <span>
                {key.name} <span className="font-mono text-on-surface-variant">{key.prefix}…</span>
              </span>
              {canWrite ? (
                <button
                  type="button"
                  className="text-xs font-bold uppercase text-error"
                  onClick={() => void apiFetch(`/integrations/keys/${key.id}`, { method: 'DELETE' }).then(() => load())}
                >
                  {t('settings.revokeKey')}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded-xl border border-outline-variant bg-surface-container-lowest p-6">
        <h2 className="text-lg font-semibold text-on-surface">{t('settings.webhooksTitle')}</h2>
        <p className="mt-1 text-sm text-on-surface-variant">{t('settings.webhooksDesc')}</p>
        {canWrite ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <input
              value={url}
              onChange={(ev) => setUrl(ev.target.value)}
              className="min-w-48 flex-1 rounded border border-outline-variant px-3 py-2 text-sm"
              placeholder="https://ejemplo.com/taskforge"
            />
            <button type="button" onClick={() => void createHook()} className="rounded-lg bg-primary px-4 py-2 text-xs font-bold uppercase text-on-primary">
              {t('settings.addWebhook')}
            </button>
          </div>
        ) : null}
        <ul className="mt-4 space-y-2 text-sm">
          {hooks.map((hook) => (
            <li key={hook.id} className="flex items-center justify-between gap-3 border-t border-outline-variant/30 pt-2">
              <span className="truncate">{hook.url}</span>
              {canWrite ? (
                <button
                  type="button"
                  className="text-xs font-bold uppercase text-error"
                  onClick={() => void apiFetch(`/integrations/webhooks/${hook.id}`, { method: 'DELETE' }).then(() => load())}
                >
                  {t('settings.removeWebhook')}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        {secret ? <p className="mt-4 break-all rounded bg-surface-container-low px-3 py-2 font-mono text-sm">{secret}</p> : null}
        {secret ? <p className="mt-2 text-xs text-on-surface-variant">{t('settings.secretOnce')}</p> : null}
        {error ? <p className="mt-3 text-sm text-error">{error}</p> : null}
      </div>
    </section>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="mt-4 flex items-center justify-between gap-4 border-t border-outline-variant/30 pt-4 first:mt-0 first:border-t-0 first:pt-0">
      <div>
        <p className="font-medium text-on-surface">{label}</p>
        <p className="text-sm text-on-surface-variant">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={[
          'relative h-6 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50',
          checked ? 'bg-primary' : 'bg-surface-container-highest',
        ].join(' ')}
      >
        <span
          className={[
            'absolute top-1 h-4 w-4 rounded-full bg-white shadow transition-transform',
            checked ? 'right-1' : 'left-1',
          ].join(' ')}
        />
      </button>
    </div>
  );
}
