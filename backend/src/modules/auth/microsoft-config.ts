import type { ConfigService } from '@nestjs/config';
import { asRecord } from '../../core/security/org-policy';
import { openSecret } from '../integrations/secret-box';
import type { PrismaService } from '../../core/prisma/prisma.service';

export type MicrosoftCredentials = {
  clientId: string;
  clientSecret: string;
  tenant: string;
  allowedTenants: string[];
};

const TENANT_WORDS = new Set(['common', 'organizations', 'consumers']);

export function isGuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function microsoftReady(
  settings: unknown,
  config: { get: (key: string) => string | undefined },
): boolean {
  const ms = asRecord(asRecord(settings).microsoft);
  if (typeof ms.clientId === 'string' && ms.clientId && typeof ms.secretSealed === 'string' && ms.secretSealed) {
    return true;
  }
  return Boolean(config.get('MS_CLIENT_ID') && config.get('MS_CLIENT_SECRET'));
}

export async function resolveMicrosoftCredentials(
  prisma: PrismaService,
  config: ConfigService,
  orgSlug: string,
): Promise<MicrosoftCredentials | null> {
  const org = await prisma.organization.findUnique({
    where: { slug: orgSlug.toLowerCase().trim() },
    select: { settings: true },
  });
  const ms = asRecord(asRecord(org?.settings).microsoft);
  const clientId = typeof ms.clientId === 'string' ? ms.clientId.trim() : '';
  const sealed = typeof ms.secretSealed === 'string' ? ms.secretSealed : '';
  if (clientId && sealed) {
    const tenant = normalizeTenant(ms.tenant);
    return {
      clientId,
      clientSecret: openSecret(sealed),
      tenant,
      allowedTenants: isGuid(tenant) ? [tenant.toLowerCase()] : [],
    };
  }
  const envId = config.get<string>('MS_CLIENT_ID')?.trim();
  const envSecret = config.get<string>('MS_CLIENT_SECRET')?.trim();
  if (!envId || !envSecret) return null;
  const tenant = normalizeTenant(config.get<string>('MS_TENANT'));
  const allowed = (config.get<string>('MS_ALLOWED_TENANTS') ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return { clientId: envId, clientSecret: envSecret, tenant, allowedTenants: allowed };
}

function normalizeTenant(value: unknown): string {
  const tenant = typeof value === 'string' ? value.trim() : '';
  if (!tenant) return 'common';
  return tenant;
}

export { TENANT_WORDS };
