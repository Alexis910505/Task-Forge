import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import type { Request } from 'express';
import { PrismaService } from '../../core/prisma/prisma.service';
import { clientIp, ipAllowed, readSecuritySettings } from '../../core/security/org-policy';
import { effectivePermissions } from '../../core/security/role-chain';
import type { RequestUser } from '../../core/strategies/jwt.strategy';
import { sealSecret } from './secret-box';
import { roleLevel } from '../../core/security/role-permissions';

@Injectable()
export class IntegrationsService {
  constructor(private readonly prisma: PrismaService) {}

  async listKeys(organizationId: string) {
    const rows = await this.prisma.apiKey.findMany({
      where: { organizationId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        prefix: true,
        createdAt: true,
        lastUsedAt: true,
        createdBy: { select: { firstName: true, lastName: true } },
      },
    });
    return rows;
  }

  async createKey(user: RequestUser, name: string) {
    const label = name.trim();
    if (label.length < 2) throw new BadRequestException('Ponle un nombre de al menos 2 caracteres');
    const token = `tfk_${randomBytes(24).toString('base64url')}`;
    const row = await this.prisma.apiKey.create({
      data: {
        organizationId: user.organizationId,
        name: label,
        prefix: token.slice(0, 12),
        keyHash: hashKey(token),
        createdById: user.userId,
      },
      select: { id: true, name: true, prefix: true, createdAt: true },
    });
    return { ...row, token };
  }

  async revokeKey(organizationId: string, id: string) {
    const row = await this.prisma.apiKey.findFirst({ where: { id, organizationId, revokedAt: null } });
    if (!row) throw new NotFoundException();
    await this.prisma.apiKey.update({ where: { id }, data: { revokedAt: new Date() } });
    return { revoked: true };
  }

  async listWebhooks(organizationId: string) {
    const rows = await this.prisma.webhookEndpoint.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, url: true, isActive: true, createdAt: true },
    });
    return rows;
  }

  async createWebhook(user: RequestUser, url: string) {
    let parsed: URL;
    try {
      parsed = new URL(url.trim());
    } catch {
      throw new BadRequestException('La URL no es válida');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new BadRequestException('La URL tiene que ser http o https');
    }
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const row = await this.prisma.webhookEndpoint.create({
      data: {
        organizationId: user.organizationId,
        url: parsed.toString(),
        secretSealed: sealSecret(secret),
        createdById: user.userId,
      },
      select: { id: true, url: true, createdAt: true },
    });
    return { ...row, secret };
  }

  async removeWebhook(organizationId: string, id: string) {
    const row = await this.prisma.webhookEndpoint.findFirst({ where: { id, organizationId } });
    if (!row) throw new NotFoundException();
    await this.prisma.webhookEndpoint.delete({ where: { id } });
    return { deleted: true };
  }

  /** La clave actúa como la persona que la creó. */
  async authenticate(token: string, req: Request): Promise<RequestUser> {
    const row = await this.prisma.apiKey.findUnique({
      where: { keyHash: hashKey(token) },
      include: {
        createdBy: {
          include: {
            role: true,
            organization: true,
            teamMembers: { select: { teamId: true } },
          },
        },
      },
    });
    if (!row || row.revokedAt || !row.createdBy.isActive) {
      throw new UnauthorizedException('Clave API no válida');
    }
    const security = readSecuritySettings(row.createdBy.organization.settings);
    if (row.createdBy.role.name !== 'ADMIN' && !ipAllowed(security.ipAllowlist, clientIp(req))) {
      throw new UnauthorizedException('Esta red no está autorizada');
    }
    void this.prisma.apiKey.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
    const user = row.createdBy;
    return {
      userId: user.id,
      email: user.email,
      role: roleLevel(user.role),
      permissions: await effectivePermissions(
        this.prisma,
        user.organizationId,
        roleLevel(user.role),
        user.role.permissions ?? [],
      ),
      organizationId: user.organizationId,
      organizationSlug: user.organization.slug,
      departmentId: user.departmentId ?? null,
      teamIds: user.teamMembers.map((m) => m.teamId),
    };
  }
}

function hashKey(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
