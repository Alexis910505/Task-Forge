import { isIP } from 'node:net';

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

/** IP de la conexión. El encabezado reenviado solo cuenta si el servidor confía en el proxy. */
export function clientIp(req: { ip?: string; socket?: { remoteAddress?: string } }): string {
  return normalizeIp(req.ip || req.socket?.remoteAddress || '');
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

function normalizeIp(ip: string): string {
  let value = ip.trim().toLowerCase();
  if (value.startsWith('[') && value.includes(']')) value = value.slice(1, value.indexOf(']'));
  const zone = value.indexOf('%');
  if (zone >= 0) value = value.slice(0, zone);
  if (value.startsWith('::ffff:')) {
    const mapped = value.slice('::ffff:'.length);
    if (isIP(mapped) === 4) return mapped;
  }
  return value;
}

function splitRule(rule: string): { base: string; bits: number | null } | null {
  const trimmed = rule.trim();
  if (!trimmed) return null;
  if (!trimmed.includes('/')) return { base: normalizeIp(trimmed), bits: null };
  const slash = trimmed.lastIndexOf('/');
  const base = normalizeIp(trimmed.slice(0, slash));
  const bits = Number(trimmed.slice(slash + 1));
  if (!base || !Number.isInteger(bits)) return null;
  return { base, bits };
}

function ipv6ToInt(ip: string): bigint | null {
  if (isIP(ip) !== 6) return null;
  let value = ip;
  if (value.includes('.')) {
    const lastColon = value.lastIndexOf(':');
    const v4 = ipv4ToInt(value.slice(lastColon + 1));
    if (v4 == null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    value = `${value.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && left.length !== 8) return null;
  const missing = 8 - left.length - right.length;
  if (halves.length === 2 && missing < 0) return null;
  const parts = halves.length === 2 ? [...left, ...Array(missing).fill('0'), ...right] : left;
  if (parts.length !== 8) return null;
  let out = 0n;
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    out = (out << 16n) | BigInt(parseInt(part, 16));
  }
  return out;
}

export function isIpRule(rule: string): boolean {
  const parsed = splitRule(rule);
  if (!parsed) return false;
  const kind = isIP(parsed.base);
  if (parsed.bits == null) return kind === 4 || kind === 6;
  if (kind === 4) return parsed.bits >= 0 && parsed.bits <= 32;
  if (kind === 6) return parsed.bits >= 0 && parsed.bits <= 128;
  return false;
}

/** Lista vacía: cualquier red. Si hay reglas, la IP tiene que coincidir con alguna. */
export function ipAllowed(list: string[], ip: string): boolean {
  if (list.length === 0) return true;
  const normalized = normalizeIp(ip);
  return list.some((rule) => matchIp(rule, normalized));
}

function matchIp(rule: string, ip: string): boolean {
  const parsed = splitRule(rule);
  if (!parsed) return false;
  const kind = isIP(parsed.base);
  const clientKind = isIP(ip);
  if (kind !== clientKind || kind === 0) return false;
  if (kind === 4) {
    if (parsed.bits == null) return parsed.base === ip;
    const ipNum = ipv4ToInt(ip);
    const baseNum = ipv4ToInt(parsed.base);
    if (ipNum == null || baseNum == null || parsed.bits < 0 || parsed.bits > 32) return false;
    const mask = parsed.bits === 0 ? 0 : (~0 << (32 - parsed.bits)) >>> 0;
    return (ipNum & mask) === (baseNum & mask);
  }
  const bits = parsed.bits ?? 128;
  const ipNum = ipv6ToInt(ip);
  const baseNum = ipv6ToInt(parsed.base);
  if (ipNum == null || baseNum == null || bits < 0 || bits > 128) return false;
  if (bits === 0) return true;
  const shift = BigInt(128 - bits);
  return (ipNum >> shift) === (baseNum >> shift);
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
