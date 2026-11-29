export const PASSWORD_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

export type EmailPreferences = {
  taskEscalations: boolean;
  weeklyAnalytics: boolean;
  deploymentAlerts: boolean;
};

export type SecuritySettings = {
  requireMicrosoft: boolean;
  requireTotp: boolean;
  passwordRotation: boolean;
  ipAllowlist: string[];
};

const DEFAULT_EMAIL: EmailPreferences = {
  taskEscalations: true,
  weeklyAnalytics: false,
  deploymentAlerts: true,
};

export function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

export function readEmailPreferences(settings: unknown): EmailPreferences {
  const email = asRecord(asRecord(settings).emailPreferences);
  return {
    taskEscalations:
      typeof email.taskEscalations === 'boolean' ? email.taskEscalations : DEFAULT_EMAIL.taskEscalations,
    weeklyAnalytics:
      typeof email.weeklyAnalytics === 'boolean' ? email.weeklyAnalytics : DEFAULT_EMAIL.weeklyAnalytics,
    deploymentAlerts:
      typeof email.deploymentAlerts === 'boolean' ? email.deploymentAlerts : DEFAULT_EMAIL.deploymentAlerts,
  };
}

export function readSecuritySettings(settings: unknown): SecuritySettings {
  const security = asRecord(asRecord(settings).security);
  const list = Array.isArray(security.ipAllowlist) ? security.ipAllowlist : [];
  return {
    requireMicrosoft: security.requireMicrosoft === true,
    requireTotp: security.requireTotp === true,
    passwordRotation: security.passwordRotation === true,
    ipAllowlist: list.filter((item): item is string => typeof item === 'string'),
  };
}

export function readTimezone(settings: unknown): string {
  const timezone = asRecord(settings).timezone;
  return typeof timezone === 'string' && timezone.trim() ? timezone : 'UTC';
}

export function clientIp(req: { ip?: string; headers?: Record<string, unknown> }): string {
  const forwarded = req.headers?.['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const first = typeof raw === 'string' ? raw.split(',')[0]?.trim() : '';
  const ip = first || req.ip || '';
  return ip.replace(/^::ffff:/, '');
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = (value << 8) | n;
  }
  return value >>> 0;
}

export function isIpRule(rule: string): boolean {
  const trimmed = rule.trim();
  if (ipv4ToInt(trimmed) != null) return true;
  const [base, bitsRaw] = trimmed.split('/');
  if (!base || bitsRaw == null || trimmed.split('/').length !== 2) return false;
  const bits = Number(bitsRaw);
  return ipv4ToInt(base) != null && Number.isInteger(bits) && bits >= 0 && bits <= 32;
}

/** Lista vacía: cualquier red. Si hay reglas, la IP tiene que coincidir con alguna. */
export function ipAllowed(list: string[], ip: string): boolean {
  if (list.length === 0) return true;
  const normalized = ip.replace(/^::ffff:/, '');
  return list.some((rule) => matchIp(rule.trim(), normalized));
}

function matchIp(rule: string, ip: string): boolean {
  if (!rule.includes('/')) return rule === ip;
  const [base, bitsRaw] = rule.split('/');
  const bits = Number(bitsRaw);
  const ipNum = ipv4ToInt(ip);
  const baseNum = ipv4ToInt(base ?? '');
  if (ipNum == null || baseNum == null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipNum & mask) === (baseNum & mask);
}

export function zonedParts(timeZone: string, date = new Date()): { ymd: string; weekday: string; hour: number } {
  let zone = timeZone;
  try {
    Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(date);
  } catch {
    zone = 'UTC';
  }
  const ymd = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(date);
  const hour = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(date),
  );
  return { ymd, weekday, hour };
}
