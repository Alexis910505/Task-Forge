import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import i18n from '@/i18n/config';
import {
  API_UNREACHABLE_EVENT,
  AUTH_EXPIRED_EVENT,
  PERMISSIONS_STALE_EVENT,
  apiFetch,
  apiPath,
  clearStoredTokens,
  getStoredTokens,
  setStoredTokens,
} from '@/lib/api';
import { clientSessionPayload } from '@/lib/clientSession';

export type AuthUser = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: {
    id: string;
    name: string;
    /** Nivel en la cadena de mando (roles creados por la empresa). */
    level?: string | null;
    organizationId: string;
    permissions?: string[];
    isSystem?: boolean;
  };
  department?: { id: string; name: string } | null;
  organization?: { name: string; logoUrl?: string | null } | null;
};

type AuthContextValue = {
  ready: boolean;
  /** Un apartado devolvió 403: se están releyendo los permisos antes de seguir. */
  accessSyncing: boolean;
  user: AuthUser | null;
  isAuthenticated: boolean;
  login: (input: { organizationSlug: string; email: string; password: string; totp?: string }) => Promise<void>;
  /** Guarda una sesión ya emitida (Microsoft o invitación) y carga el perfil. */
  completeLogin: (tokens: { accessToken?: string; refreshToken?: string }) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [accessSyncing, setAccessSyncing] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const syncingRef = useRef(false);
  const heldPath = useRef<string | null>(null);

  const refreshProfile = useCallback(async () => {
    let res: Response;
    try {
      res = await apiFetch('/users/me');
    } catch {
      // Sin red / API caída: no borrar tokens, la sesión se restaura al volver la conexión.
      setUser(null);
      return;
    }
    if (res.status === 401 || res.status === 403) {
      setUser(null);
      clearStoredTokens();
      return;
    }
    if (!res.ok) {
      // Error temporal del servidor: conservar tokens.
      setUser(null);
      return;
    }
    setUser((await res.json()) as AuthUser);
  }, []);

  /** Relee el perfil sin echar al usuario si el servidor falla un momento. */
  const syncAccess = useCallback((hold: boolean) => {
    if (hold) {
      setAccessSyncing(true);
    }
    if (syncingRef.current) {
      return;
    }
    syncingRef.current = true;
    void (async () => {
      try {
        const res = await apiFetch('/users/me');
        if (res.status === 401 || res.status === 403) {
          setUser(null);
          clearStoredTokens();
          return;
        }
        if (!res.ok) {
          return;
        }
        const next = (await res.json()) as AuthUser;
        setUser((prev) => {
          const prevPerms = (prev?.role.permissions ?? []).join('|');
          const nextPerms = (next.role.permissions ?? []).join('|');
          if (prevPerms !== nextPerms) {
            heldPath.current = null;
          }
          return next;
        });
      } catch {
        /* sin red: se conserva la sesión que ya había */
      } finally {
        syncingRef.current = false;
        setAccessSyncing(false);
      }
    })();
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('tf_access');
    if (!token) {
      setReady(true);
      return;
    }
    void (async () => {
      await refreshProfile();
      setReady(true);
    })();
  }, [refreshProfile]);

  useEffect(() => {
    const onExpired = () => {
      setUser(null);
      clearStoredTokens();
    };
    // API inaccesible: sacar al login pero mantener los tokens guardados.
    const onUnreachable = () => {
      setUser(null);
    };
    const onPermissionsStale = (event: Event) => {
      const detail = (event as CustomEvent<{ method?: string; path?: string }>).detail;
      const method = detail?.method ?? 'GET';
      const path = detail?.path ?? '';
      const hold = method === 'GET' && heldPath.current !== path;
      if (hold) {
        heldPath.current = path;
      }
      syncAccess(hold);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        syncAccess(false);
      }
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    window.addEventListener(API_UNREACHABLE_EVENT, onUnreachable);
    window.addEventListener(PERMISSIONS_STALE_EVENT, onPermissionsStale);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
      window.removeEventListener(API_UNREACHABLE_EVENT, onUnreachable);
      window.removeEventListener(PERMISSIONS_STALE_EVENT, onPermissionsStale);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [syncAccess]);

  const completeLogin = useCallback(async (data: { accessToken?: string; refreshToken?: string }) => {
    if (!data.accessToken || !data.refreshToken) {
      throw new Error(i18n.t('errors.loginInvalidResponse'));
    }
    setStoredTokens(data.accessToken, data.refreshToken);
    const me = await apiFetch('/users/me');
    if (!me.ok) {
      clearStoredTokens();
      throw new Error(i18n.t('errors.profileLoadFailed'));
    }
    setUser((await me.json()) as AuthUser);
  }, []);

  const login = useCallback(async (input: { organizationSlug: string; email: string; password: string; totp?: string }) => {
    let res: Response;
    try {
      res = await fetch(apiPath('/auth/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          organizationSlug: input.organizationSlug.trim().toLowerCase(),
          email: input.email.trim().toLowerCase(),
          password: input.password,
          ...(input.totp ? { totp: input.totp } : {}),
          ...clientSessionPayload(),
        }),
      });
    } catch (e) {
      const net =
        e instanceof TypeError
          ? i18n.t('errors.networkUnreachable')
          : e instanceof Error
            ? e.message
            : String(e);
      throw new Error(net);
    }
    const data = (await res.json().catch(() => ({}))) as {
      accessToken?: string;
      refreshToken?: string;
      message?: string | string[] | { message?: string; code?: string };
      code?: string;
      enrollToken?: string;
      secret?: string;
      otpauthUrl?: string;
    };
    if (!res.ok) {
      const nested = data.message && typeof data.message === 'object' && !Array.isArray(data.message) ? data.message : null;
      const code = data.code ?? nested?.code;
      let msg: string | undefined;
      if (Array.isArray(data.message)) msg = data.message.join(', ');
      else if (typeof data.message === 'string') msg = data.message;
      else if (nested?.message) msg = nested.message;
      const err = new Error(msg || code || `HTTP ${res.status}`) as Error & {
        code?: string;
        enrollToken?: string;
        secret?: string;
        otpauthUrl?: string;
      };
      err.code = code;
      err.enrollToken = data.enrollToken;
      err.secret = data.secret;
      err.otpauthUrl = data.otpauthUrl;
      throw err;
    }
    await completeLogin(data);
  }, [completeLogin]);

  const logout = useCallback(async () => {
    const { refresh } = getStoredTokens();
    try {
      await apiFetch('/auth/logout', {
        method: 'POST',
        body: JSON.stringify(refresh ? { refreshToken: refresh } : {}),
      });
    } catch {
      /* ignorar red */
    }
    clearStoredTokens();
    setUser(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      ready,
      accessSyncing,
      user,
      isAuthenticated: user != null,
      login,
      completeLogin,
      logout,
      refreshProfile,
    }),
    [ready, accessSyncing, user, login, completeLogin, logout, refreshProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error(i18n.t('errors.useAuthOutsideProvider'));
  }
  return ctx;
}
