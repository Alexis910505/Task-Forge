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
import { logConfig } from '../../core/security/config-log';
import { asRecord, ipAllowed, isIpRule, readTimezone } from '../../core/security/org-policy';
import { publicApiUrl } from '../../core/config/app-urls';
import { isGuid, microsoftReady, TENANT_WORDS } from '../auth/microsoft-config';
import { effectiveMailTemplates, MAIL_TEMPLATE_KEYS, mailLanguage } from '../../core/mail/mail-templates';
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
    actorUserId?: string,
  ) {
    await this.ensureExists(organizationId);
    const publicUrl = await this.storage.persist('branding', file);
    const data =
      kind === 'logo' ? { logoUrl: publicUrl } : { faviconUrl: publicUrl };
    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data,
    });
    await logConfig(this.prisma, {
      organizationId,
      userId: actorUserId,
      summary: kind === 'logo' ? 'Cambió el logo de la empresa' : 'Cambió el icono de la empresa',
    }).catch(() => undefined);
    return updated;
  }

  async updateBranding(
    organizationId: string,
    dto: UpdateOrganizationBrandingDto,
    clientAddress = '',
    actorUserId?: string,
  ) {
    const data: Prisma.OrganizationUncheckedUpdateInput = {};
    const notes: string[] = [];
    if (dto.name !== undefined) {
      data.name = dto.name.trim();
      notes.push(`Cambió el nombre de la empresa a «${data.name}»`);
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
      if (patch.mail !== undefined) {
        const mail = this.cleanMail(patch.mail, stored);
        if (mail) merged.mail = mail;
        else delete merged.mail;
        notes.push(mail ? 'Guardó el correo de la empresa' : 'Quitó el correo de la empresa');
      } else {
        merged.mail = stored.mail;
      }
      if (patch.emailTemplates !== undefined) {
        merged.emailTemplates = this.cleanEmailTemplates(patch.emailTemplates, stored);
        notes.push('Cambió el texto de los correos');
      } else {
        merged.emailTemplates = stored.emailTemplates;
      }
      if (patch.mailLanguage !== undefined) {
        merged.mailLanguage = mailLanguage(patch.mailLanguage);
      }
      data.settings = merged as Prisma.InputJsonValue;
      if (typeof patch.timezone === 'string' && patch.timezone !== readTimezone(stored)) {
        notes.push(`Cambió la zona horaria a ${patch.timezone}`);
      }
      if (patch.security !== undefined) notes.push('Guardó las reglas de entrada');
      if (patch.microsoft !== undefined) {
        notes.push(merged.microsoft ? 'Conectó la cuenta de Microsoft' : 'Desconectó la cuenta de Microsoft');
      }
    }
    if (Object.keys(data).length === 0) {
      return this.getCurrent(organizationId);
    }
    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data,
    });
    await Promise.all(
      notes.map((summary) =>
        logConfig(this.prisma, { organizationId, userId: actorUserId, summary }).catch(() => undefined),
      ),
    );
    return this.present(updated);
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
    const mail = asRecord(settings.mail);
    const mailOn =
      typeof mail.host === 'string' &&
      mail.host.trim().length > 0 &&
      typeof mail.fromEmail === 'string' &&
      mail.fromEmail.includes('@') &&
      typeof mail.passwordSealed === 'string' &&
      mail.passwordSealed.length > 0;
    next.mail = mailOn
      ? {
          fromEmail: mail.fromEmail,
          fromName: typeof mail.fromName === 'string' && mail.fromName.trim() ? mail.fromName : 'Task Forge',
          host: mail.host,
          port: typeof mail.port === 'number' ? mail.port : 587,
          user: typeof mail.user === 'string' && mail.user.trim() ? mail.user : mail.fromEmail,
          connected: true,
        }
      : { connected: false };
    next.emailTemplates = {
      es: effectiveMailTemplates(settings, 'es'),
      en: effectiveMailTemplates(settings, 'en'),
    };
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
      throw new BadRequestException('Cada red tiene que ser una IP o un rango, en IPv4 o IPv6. Por ejemplo 10.0.0.0/24 o 2001:db8::/32');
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

  private cleanMail(value: unknown, stored: Record<string, unknown>): Record<string, unknown> | null {
    const raw = asRecord(value);
    if (raw.disconnect === true) return null;
    const fromEmail = typeof raw.fromEmail === 'string' ? raw.fromEmail.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromEmail)) {
      throw new BadRequestException('El correo remitente no es válido');
    }
    const host = typeof raw.host === 'string' ? raw.host.trim().toLowerCase() : '';
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) {
      throw new BadRequestException('El servidor de correo no es válido');
    }
    const portRaw = typeof raw.port === 'number' ? raw.port : Number(raw.port);
    const port = Number.isInteger(portRaw) && portRaw >= 1 && portRaw <= 65535 ? portRaw : 587;
    const user = typeof raw.user === 'string' && raw.user.trim() ? raw.user.trim() : fromEmail;
    const fromName = typeof raw.fromName === 'string' && raw.fromName.trim() ? raw.fromName.trim().slice(0, 80) : 'Task Forge';
    const previous = asRecord(stored.mail);
    const passwordInput = typeof raw.password === 'string' ? raw.password : '';
    const passwordSealed = passwordInput
      ? sealSecret(passwordInput)
      : typeof previous.passwordSealed === 'string'
        ? previous.passwordSealed
        : '';
    if (!passwordSealed) throw new BadRequestException('Hace falta la contraseña del buzón');
    return { fromEmail, fromName, host, port, user, passwordSealed };
  }

  private cleanEmailTemplates(value: unknown, stored: Record<string, unknown>): Record<string, unknown> {
    const raw = asRecord(value);
    const previous = asRecord(stored.emailTemplates);
    const legacy = !previous.es && !previous.en ? previous : {};
    const out: Record<string, unknown> = {
      es: this.cleanTemplateBucket(previous.es ?? legacy),
      en: this.cleanTemplateBucket(previous.en),
    };
    for (const lang of ['es', 'en'] as const) {
      if (raw[lang] !== undefined) out[lang] = this.cleanTemplateBucket(raw[lang], true);
    }
    return out;
  }

  private cleanTemplateBucket(value: unknown, required = false): Record<string, { subject: string; body: string }> {
    const raw = asRecord(value);
    const out: Record<string, { subject: string; body: string }> = {};
    for (const key of MAIL_TEMPLATE_KEYS) {
      const row = asRecord(raw[key]);
      const subject = typeof row.subject === 'string' ? row.subject.trim() : '';
      const body = typeof row.body === 'string' ? row.body.trim() : '';
      if (!subject || !body) {
        if (required) throw new BadRequestException('Cada correo necesita asunto y mensaje');
        continue;
      }
      if (subject.length > 200 || body.length > 4000) {
        throw new BadRequestException('El texto del correo es demasiado largo');
      }
      out[key] = { subject, body };
    }
    return out;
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
