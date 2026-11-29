import { BadRequestException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { webAppUrl } from '../../core/config/app-urls';
import { MailLang, renderMailTemplate } from '../../core/mail/mail-templates';
import { MailService } from '../../core/mail/mail.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import type { ClientSessionDto } from './dto/client-session.dto';
import { AuthService } from './auth.service';
import { MicrosoftAuthService } from './microsoft-auth.service';

/** Días que vale un enlace de invitación. */
const INVITE_DAYS = 7;

export function hashInviteToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
    private readonly auth: AuthService,
    private readonly microsoft: MicrosoftAuthService,
  ) {}

  /**
   * Quien olvidó la contraseña pide un enlace. La respuesta no dice si el correo existe
   * y nunca incluye el enlace: si el servidor no envía correo, lo genera quien gestiona las cuentas.
   */
  async requestReset(organizationSlug: string, email: string, lang: MailLang = 'es') {
    const org = await this.prisma.organization.findUnique({
      where: { slug: organizationSlug.toLowerCase().trim() },
      select: { id: true, settings: true },
    });
    const user = org
      ? await this.prisma.user.findUnique({
          where: {
            organizationId_email: { organizationId: org.id, email: email.toLowerCase().trim() },
          },
          select: { id: true, isActive: true },
        })
      : null;
    if (user?.isActive && org) await this.invite(org.id, user.id, undefined, 'reset', 'company', lang);
    return { ok: true, mailConfigured: org ? this.mail.companyReady(org.settings) : false };
  }

  /** Genera (o regenera) el enlace de invitación y lo envía por correo si hay correo configurado. */
  async invite(
    organizationId: string,
    userId: string,
    invitedBy?: string,
    purpose: 'invite' | 'reset' = 'invite',
    channel: 'platform' | 'company' = 'company',
    lang: MailLang = 'es',
  ) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, organizationId },
      include: { organization: true },
    });
    if (!user) throw new NotFoundException();
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { inviteTokenHash: hashInviteToken(token), inviteExpiresAt: expiresAt },
    });
    const url = `${webAppUrl(this.config)}/invite/${token}`;
    const message = this.inviteEmail({
      to: user.email,
      name: `${user.firstName} ${user.lastName}`.trim(),
      org: user.organization.name,
      invitedBy,
      url,
      microsoft: await this.microsoft.isEnabled(user.organization.slug),
      purpose,
      settings: user.organization.settings,
      lang,
    });
    const emailSent =
      channel === 'platform'
        ? await this.mail.sendPlatform(message)
        : await this.mail.sendCompany(user.organization.settings, message);
    return {
      url,
      emailSent,
      expiresAt,
      mailConfigured: channel === 'platform' ? this.mail.platformEnabled : this.mail.companyReady(user.organization.settings),
    };
  }

  /** Datos que muestra la página del enlace (sin datos sensibles). */
  async describe(token: string) {
    const user = await this.findByToken(token);
    return {
      email: user.email,
      firstName: user.firstName,
      organizationName: user.organization.name,
      organizationSlug: user.organization.slug,
      microsoft: await this.microsoft.isEnabled(user.organization.slug),
    };
  }

  /** Activar la cuenta con una contraseña propia (para quien no usa Microsoft). */
  async acceptWithPassword(token: string, password: string, session: ClientSessionDto) {
    if (password.length < 8) throw new BadRequestException('La contraseña debe tener al menos 8 caracteres');
    const user = await this.findByToken(token);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await bcrypt.hash(password, 10),
        inviteTokenHash: null,
        inviteExpiresAt: null,
      },
    });
    return this.auth.issueTokensForUser(user.id, session);
  }

  private async findByToken(token: string) {
    const user = await this.prisma.user.findUnique({
      where: { inviteTokenHash: hashInviteToken(token) },
      include: { organization: true },
    });
    if (!user || !user.isActive) throw new NotFoundException('Invitación no válida');
    if (!user.inviteExpiresAt || user.inviteExpiresAt < new Date()) {
      throw new GoneException('La invitación caducó; pide que te la envíen de nuevo');
    }
    return user;
  }

  private inviteEmail(p: {
    to: string;
    name: string;
    org: string;
    invitedBy?: string;
    url: string;
    microsoft: boolean;
    purpose: 'invite' | 'reset';
    settings: unknown;
    lang: MailLang;
  }) {
    const english = p.lang === 'en';
    const rendered = renderMailTemplate(p.settings, p.purpose === 'reset' ? 'reset' : 'invite', {
      name: p.name || p.to,
      org: p.org,
      url: p.url,
      invitedBy: p.invitedBy ?? '',
      extra: p.microsoft
        ? english
          ? 'Then choose “Sign in with Microsoft”: it is the same account as your work computer.'
          : 'Luego pulsa «Entrar con Microsoft»: es el mismo usuario de tu computadora del trabajo.'
        : '',
    }, p.lang);
    return { to: p.to, toName: p.name, ...rendered };
  }
}
