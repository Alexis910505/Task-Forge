import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { apiPath } from '@/lib/api';
import { clientSessionPayload } from '@/lib/clientSession';
import { MicrosoftButton } from '@/components/auth/MicrosoftButton';
import { TotpQr, totpUri } from '@/components/auth/TotpQr';
import { BrandLogo } from '@/components/branding/BrandLogo';
import { LanguageToggle } from '@/components/i18n/LanguageToggle';
import { ORGANIZATION_SLUG, startMicrosoftSignIn, useMicrosoftEnabled } from '@/lib/microsoftSignIn';

export function LoginPage() {
  const { t, i18n } = useTranslation();
  const { login, completeLogin } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const microsoft = useMicrosoftEnabled();
  // Datos de prueba solo en desarrollo; nunca en la versión publicada.
  const [email, setEmail] = useState(import.meta.env.DEV ? 'admin@taskforge.local' : '');
  const [password, setPassword] = useState(import.meta.env.DEV ? 'Admin123!' : '');
  const [showPassword, setShowPassword] = useState(false);
  const [step, setStep] = useState<'password' | 'totp' | 'enroll' | 'expired'>('password');
  const [totp, setTotp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [enroll, setEnroll] = useState<{ token: string; secret: string; otpauthUrl?: string } | null>(null);
  const msError = params.get('msError');
  const [error, setError] = useState<string | null>(msError ? t(`sso.errors.${msError}`, t('sso.errors.failed')) : null);
  const [forgotNote, setForgotNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function forgotPassword() {
    if (!email.trim()) return;
    setError(null);
    setForgotNote(null);
    setLoading(true);
    try {
      const res = await fetch(apiPath('/auth/forgot-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept-Language': i18n.language?.startsWith('en') ? 'en' : 'es' },
        body: JSON.stringify({ organizationSlug: ORGANIZATION_SLUG, email }),
      });
      const data = (await res.json().catch(() => ({}))) as { mailConfigured?: boolean };
      if (!res.ok) {
        setError(t('login.forgotFailed'));
        return;
      }
      setForgotNote(data.mailConfigured ? t('login.forgotSent') : t('login.forgotNoMail'));
    } finally {
      setLoading(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (step === 'expired') {
        const res = await fetch(apiPath('/auth/password-expired'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            organizationSlug: ORGANIZATION_SLUG,
            email,
            password,
            newPassword,
            ...(totp ? { totp } : {}),
            ...clientSessionPayload(),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { accessToken?: string; refreshToken?: string; message?: string; code?: string };
        if (!res.ok) throw Object.assign(new Error(typeof data.message === 'string' ? data.message : t('login.signIn')), { code: data.code });
        await completeLogin(data);
      } else if (step === 'enroll' && enroll) {
        const res = await fetch(apiPath('/auth/totp/enroll'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enrollToken: enroll.token, code: totp, ...clientSessionPayload() }),
        });
        const data = (await res.json().catch(() => ({}))) as { accessToken?: string; refreshToken?: string; message?: string };
        if (!res.ok) throw new Error(typeof data.message === 'string' ? data.message : t('login.confirmCode'));
        await completeLogin(data);
      } else {
        await login({ organizationSlug: ORGANIZATION_SLUG, email, password, totp: step === 'totp' ? totp : undefined });
      }
      navigate('/', { replace: true });
    } catch (err) {
      const coded = err as Error & { code?: string; enrollToken?: string; secret?: string; otpauthUrl?: string };
      if (coded.code === 'totp_required') {
        if (step === 'expired' && newPassword) setPassword(newPassword);
        setStep('totp');
      }
      else if (coded.code === 'totp_enroll' && coded.enrollToken && coded.secret) {
        setEnroll({ token: coded.enrollToken, secret: coded.secret, otpauthUrl: coded.otpauthUrl });
        setStep('enroll');
      } else if (coded.code === 'password_expired') setStep('expired');
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-background px-4 py-12">
      <div className="relative w-full max-w-md rounded-xl border border-outline-variant bg-surface-container-lowest p-8 shadow-sm">
        <LanguageToggle className="absolute end-6 top-6" />
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl bg-surface-container-high ring-1 ring-outline-variant/40">
            <BrandLogo className="h-12 w-12" alt={t('app.brand')} />
          </div>
          <h1 className="text-xl font-semibold text-on-surface">{t('login.title')}</h1>
          <p className="mt-1 text-sm text-on-surface-variant">{t('login.subtitle')}</p>
          {import.meta.env.DEV ? (
            <p className="mt-3 text-xs font-semibold text-on-surface">{t('login.devSuperAdmin')}</p>
          ) : null}
        </div>

        {error ? (
          <div className="mb-4 rounded-lg border border-error/30 bg-error-container/30 px-3 py-2 text-sm text-error" role="alert">
            {error}
          </div>
        ) : null}
        {forgotNote ? (
          <div className="mb-4 rounded-lg border border-outline-variant bg-surface-container-low px-3 py-2 text-sm text-on-surface" role="status">
            {forgotNote}
          </div>
        ) : null}

        <form className="space-y-4" onSubmit={onSubmit}>
          <div>
            <label htmlFor="email" className="mb-1 block text-xs font-bold uppercase text-on-surface-variant">
              {t('login.email')}
            </label>
            <input
              id="email"
              type="email"
              autoComplete="username"
              value={email}
              title={email}
              onChange={(ev) => setEmail(ev.target.value)}
              className="w-full rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm outline-none ring-primary focus:border-transparent focus:ring-2"
              placeholder={t('login.emailPlaceholder')}
            />
          </div>
          <div>
            <label htmlFor="password" className="mb-1 block text-xs font-bold uppercase text-on-surface-variant">
              {t('login.password')}
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(ev) => setPassword(ev.target.value)}
                className="w-full rounded border border-outline-variant bg-surface-container-low px-3 py-2 pe-10 text-sm outline-none ring-primary focus:border-transparent focus:ring-2"
                placeholder={t('login.passwordPlaceholder')}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute inset-y-0 end-0 flex w-10 items-center justify-center rounded text-on-surface-variant transition-colors hover:text-on-surface"
                aria-label={showPassword ? t('login.hidePassword') : t('login.showPassword')}
                title={showPassword ? t('login.hidePassword') : t('login.showPassword')}
              >
                <span className="material-symbols-outlined block text-[20px] leading-none">
                  {showPassword ? 'visibility_off' : 'visibility'}
                </span>
              </button>
            </div>
            {step === 'password' ? (
              <button
                type="button"
                onClick={() => void forgotPassword()}
                disabled={loading || !email.trim()}
                className="mt-2 text-xs font-bold uppercase text-primary disabled:opacity-50"
              >
                {t('login.forgot')}
              </button>
            ) : null}
          </div>
          {step === 'totp' || step === 'enroll' ? (
            <div>
              <label htmlFor="totp" className="mb-1 block text-xs font-bold uppercase text-on-surface-variant">
                {t('login.totp')}
              </label>
              {step === 'enroll' && enroll ? (
                <>
                  <p className="mb-2 text-xs text-on-surface-variant">{t('login.enrollHint')}</p>
                  <TotpQr value={enroll.otpauthUrl || totpUri(email, enroll.secret)} />
                  <p className="mb-2 break-all rounded bg-surface-container-low px-3 py-2 font-mono text-sm">{enroll.secret}</p>
                </>
              ) : null}
              <input
                id="totp"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={totp}
                onChange={(ev) => setTotp(ev.target.value)}
                className="w-full rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm outline-none ring-primary focus:border-transparent focus:ring-2"
                placeholder={t('login.totpPlaceholder')}
              />
            </div>
          ) : null}
          {step === 'expired' ? (
            <div>
              <label htmlFor="new-password" className="mb-1 block text-xs font-bold uppercase text-on-surface-variant">
                {t('login.newPassword')}
              </label>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(ev) => setNewPassword(ev.target.value)}
                className="w-full rounded border border-outline-variant bg-surface-container-low px-3 py-2 text-sm outline-none ring-primary focus:border-transparent focus:ring-2"
              />
            </div>
          ) : null}
          <button
            type="submit"
            disabled={loading}
            className="block w-full rounded bg-primary py-3 text-center text-sm font-bold uppercase text-on-primary transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {loading ? t('login.signingIn') : t('login.signIn')}
          </button>
        </form>

        {microsoft ? (
          <>
            <div className="my-6 flex items-center gap-3 text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
              <span className="h-px flex-1 bg-outline-variant" />
              {t('sso.or')}
              <span className="h-px flex-1 bg-outline-variant" />
            </div>
            <MicrosoftButton large onClick={() => startMicrosoftSignIn()} />
            <p className="mt-2 text-center text-xs text-on-surface-variant">{t('sso.microsoftHint')}</p>
          </>
        ) : null}
      </div>
    </div>
  );
}
