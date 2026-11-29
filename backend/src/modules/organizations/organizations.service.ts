import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { extname } from 'path';
import type { Express } from 'express';
import { PrismaService } from '../../core/prisma/prisma.service';
import { StorageService } from '../../core/storage/storage.service';
import { RolesService } from '../roles/roles.service';
import { BootstrapOrganizationDto, UpdateOrganizationBrandingDto } from './dto/organization.dto';
import { asRecord, ipAllowed, isIpRule } from '../../core/security/org-policy';
import { publicApiUrl } from '../../core/config/app-urls';
import { isGuid, microsoftReady, TENANT_WORDS } from '../auth/microsoft-config';
import { sealSecret } from '../integrations/secret-box';

export type OrganizationBrandingKind = 'logo' | 'favicon';

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {}

  async resolveBySlug(slug: string) {
    const org = await this.prisma.organization.findUnique({
      where: { slug: slug.toLowerCase().trim() },
      select: {
        id: true,
        name: true,
        slug: true,
        logoUrl: true,
        faviconUrl: true,
        primaryColor: true,
        secondaryColor: true,
        accentColor: true,
      },
    });
    if (!org) {
      throw new NotFoundException('Organización no encontrada');
    }
    return org;
  }

  async getCurrent(organizationId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
    });
    if (!org) {
      throw new NotFoundException();
    }
    return this.present(org);
  }

  async uploadBrandingFile(
    organizationId: string,
    kind: OrganizationBrandingKind,
    file: Express.Multer.File,
  ) {
    await this.ensureExists(organizationId);
    const publicUrl = await this.storage.persist('branding', file);
    const data =
      kind === 'logo' ? { logoUrl: publicUrl } : { faviconUrl: publicUrl };
    return this.prisma.organization.update({
      where: { id: organizationId },
      data,
    });
  }

  async updateBranding(
    organizationId: string,
    dto: UpdateOrganizationBrandingDto,
    clientAddress = '',
  ) {
    const data: Prisma.OrganizationUncheckedUpdateInput = {};
    if (dto.name !== undefined) {
      data.name = dto.name.trim();
    }
    if (dto.logoUrl !== undefined) {
      data.logoUrl = dto.logoUrl;
    }
    if (dto.faviconUrl !== undefined) {
      data.faviconUrl = dto.faviconUrl;
    }
    if (dto.primaryColor !== undefined) {
      data.primaryColor = dto.primaryColor;
    }
    if (dto.secondaryColor !== undefined) {
      data.secondaryColor = dto.secondaryColor;
    }
    if (dto.accentColor !== undefined) {
      data.accentColor = dto.accentColor;
    }
    if (dto.customCss !== undefined) {
      data.customCss = dto.customCss;
    }
    if (dto.settings !== undefined) {
      const current = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { settings: true },
      });
      const stored = asRecord(current?.settings);
      const patch = { ...dto.settings };
      delete patch.mailLedger;
      if (patch.security !== undefined) {
        patch.security = this.cleanSecurity(patch.security, clientAddress, stored);
      }
      const emailPatch = asRecord(patch.emailPreferences);
      const merged: Record<string, unknown> = {
        ...stored,
        ...patch,
        emailPreferences: { ...asRecord(stored.emailPreferences), ...emailPatch },
      };
      if (patch.security === undefined) merged.security = stored.security;
      if (patch.microsoft !== undefined) {
        const microsoft = this.cleanMicrosoft(patch.microsoft, stored);
        if (microsoft) merged.microsoft = microsoft;
        else delete merged.microsoft;
      } else {
        merged.microsoft = stored.microsoft;
      }
      data.settings = merged as Prisma.InputJsonValue;
    }
    if (Object.keys(data).length === 0) {
      return this.getCurrent(organizationId);
    }
    return this.present(
      await this.prisma.organization.update({
        where: { id: organizationId },
        data,
      }),
    );
  }

  private present<T extends { settings: unknown }>(org: T) {
    const settings = asRecord(org.settings);
    const ms = asRecord(settings.microsoft);
    const connected =
      typeof ms.clientId === 'string' &&
      ms.clientId.length > 0 &&
      typeof ms.secretSealed === 'string' &&
      ms.secretSealed.length > 0;
    const next = { ...settings };
    delete next.mailLedger;
    next.microsoft = connected
      ? { clientId: ms.clientId, tenant: typeof ms.tenant === 'string' ? ms.tenant : 'common', connected: true }
      : { connected: false };
    return {
      ...org,
      settings: next,
      microsoftRedirectUri: `${publicApiUrl(this.config)}/auth/microsoft/callback`,
    };
  }

  private cleanSecurity(value: unknown, clientAddress: string, stored: Record<string, unknown>): Record<string, unknown> {
    const raw = asRecord(value);
    const list = Array.isArray(raw.ipAllowlist)
      ? [...new Set(raw.ipAllowlist.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean))]
      : [];
    if (list.length > 50) throw new BadRequestException('La lista de IP es demasiado larga');
    if (list.some((rule) => !isIpRule(rule))) {
      throw new BadRequestException('Cada IP tiene que ser IPv4, o IPv4 con máscara (por ejemplo 10.0.0.0/24)');
    }
    if (list.length > 0 && !ipAllowed(list, clientAddress)) {
      throw new BadRequestException('Tu IP actual tiene que estar en la lista. Si no, te quedas fuera.');
    }
    if (raw.requireMicrosoft === true && !microsoftReady(stored, this.config)) {
      throw new BadRequestException('Primero conecta la cuenta de Microsoft');
    }
    return {
      requireMicrosoft: raw.requireMicrosoft === true,
      requireTotp: raw.requireTotp === true,
      passwordRotation: raw.passwordRotation === true,
      ipAllowlist: list,
    };
  }

  private cleanMicrosoft(value: unknown, stored: Record<string, unknown>): Record<string, unknown> | null {
    const raw = asRecord(value);
    if (raw.disconnect === true) return null;
    const clientId = typeof raw.clientId === 'string' ? raw.clientId.trim() : '';
    if (!isGuid(clientId)) throw new BadRequestException('El id de aplicación de Microsoft no es válido');
    const tenantRaw = typeof raw.tenant === 'string' && raw.tenant.trim() ? raw.tenant.trim() : 'common';
    if (!TENANT_WORDS.has(tenantRaw.toLowerCase()) && !isGuid(tenantRaw)) {
      throw new BadRequestException('El id de directorio no es válido. Usa common o el id del directorio.');
    }
    const previous = asRecord(stored.microsoft);
    const secretInput = typeof raw.clientSecret === 'string' ? raw.clientSecret.trim() : '';
    const secretSealed = secretInput
      ? sealSecret(secretInput)
      : typeof previous.secretSealed === 'string'
        ? previous.secretSealed
        : '';
    if (!secretSealed) throw new BadRequestException('Hace falta el secreto de cliente de Microsoft');
    return { clientId, tenant: tenantRaw, secretSealed };
  }

  private async ensureExists(organizationId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!org) {
      throw new NotFoundException();
    }
  }

  static brandingFilename(
    organizationId: string,
    kind: OrganizationBrandingKind,
    originalName: string,
  ): string {
    const ext = extname(originalName).toLowerCase();
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext) ? ext : '.png';
    return `${organizationId}-${kind}${safeExt}`;
  }

  async bootstrap(dto: BootstrapOrganizationDto) {
    const slug = dto.slug.toLowerCase().trim();
    const existing = await this.prisma.organization.findUnique({ where: { slug } });
    if (existing) {
      throw new ConflictException('El slug ya está en uso');
    }

    const passwordHash = await bcrypt.hash(dto.adminPassword, 10);

    return this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: dto.name.trim(),
          slug,
        },
      });

      const roleRows = await Promise.all(
        RolesService.systemRoleCreates(org.id).map((data) => tx.role.create({ data })),
      );
      const adminRole = roleRows.find((r) => r.name === 'ADMIN');
      if (!adminRole) {
        throw new ConflictException('No se pudo crear rol admin');
      }

      await tx.user.create({
        data: {
          organizationId: org.id,
          email: dto.adminEmail.toLowerCase().trim(),
          passwordHash,
          firstName: dto.adminFirstName.trim(),
          lastName: dto.adminLastName.trim(),
          roleId: adminRole.id,
        },
      });

      return {
        organizationId: org.id,
        slug: org.slug,
        name: org.name,
      };
    });
  }
}
