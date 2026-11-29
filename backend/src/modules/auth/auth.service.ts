import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { PrismaService } from '../../core/prisma/prisma.service';
import { ipAllowed, PASSWORD_MAX_AGE_MS, readSecuritySettings } from '../../core/security/org-policy';
import { microsoftReady } from './microsoft-config';
import { otpauthUrl, randomTotpSecret, totpMatches } from '../../core/security/totp';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import type { ClientSessionDto } from './dto/client-session.dto';
import { AuthTokensDto } from './dto/auth-tokens.dto';

type ClientSession = { clientId?: string; platform?: 'web' | 'mobile' };

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthTokensDto> {
    const slug = dto.organizationSlug.toLowerCase().trim();
    const org = await this.prisma.organization.findUnique({ where: { slug } });
    if (!org) {
      throw new NotFoundException('Organización no encontrada');
    }
    const existing = await this.prisma.user.findUnique({
      where: {
        organizationId_email: {
          organizationId: org.id,
          email: dto.email.toLowerCase().trim(),
        },
      },
    });
    if (existing) {
      throw new ConflictException('El correo ya está registrado en esta organización');
    }
    const role = await this.prisma.role.findUnique({
      where: {
        organizationId_name: {
          organizationId: org.id,
          name: 'WORKER',
        },
      },
    });
    if (!role) {
      throw new ConflictException('La organización no tiene roles configurados');
    }
    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.prisma.user.create({
      data: {
        organizationId: org.id,
        email: dto.email.toLowerCase().trim(),
        passwordHash,
        firstName: dto.firstName,
        lastName: dto.lastName,
        roleId: role.id,
      },
    });
    return this.issueTokens(
      user.id,
      user.email,
      'WORKER',
      org.id,
      org.slug,
      this.clientSessionFromDto(dto),
    );
  }

  async login(dto: LoginDto, ip = ''): Promise<AuthTokensDto> {
    const slug = dto.organizationSlug.toLowerCase().trim();
    const org = await this.prisma.organization.findUnique({ where: { slug } });
    if (!org) {
      throw new UnauthorizedException('Organización no válida');
    }
    const user = await this.prisma.user.findUnique({
      where: {
        organizationId_email: {
          organizationId: org.id,
          email: dto.email.toLowerCase().trim(),
        },
      },
      include: { role: true },
    });
    if (!user?.isActive) {
      throw new UnauthorizedException('Credenciales inválidas');
    }
    if (!user.passwordHash) {
      throw new UnauthorizedException('Credenciales inválidas');
    }
    let ok = false;
    try {
      ok = await bcrypt.compare(dto.password, user.passwordHash);
    } catch {
      throw new UnauthorizedException('Credenciales inválidas');
    }
    if (!ok) {
      throw new UnauthorizedException('Credenciales inválidas');
    }
    await this.assertEntryPolicy(user, org.settings, ip, dto.totp);
    return this.issueTokens(
      user.id,
      user.email,
      user.role.name,
      org.id,
      org.slug,
      this.clientSessionFromDto(dto),
    );
  }

  async replaceExpiredPassword(dto: LoginDto & { newPassword: string }, ip = ''): Promise<AuthTokensDto> {
    const slug = dto.organizationSlug.toLowerCase().trim();
    const org = await this.prisma.organization.findUnique({ where: { slug } });
    if (!org) throw new UnauthorizedException('Organización no válida');
    const user = await this.prisma.user.findUnique({
      where: { organizationId_email: { organizationId: org.id, email: dto.email.toLowerCase().trim() } },
      include: { role: true },
    });
    if (!user?.isActive || !user.passwordHash) throw new UnauthorizedException('Credenciales inválidas');
    const ok = await bcrypt.compare(dto.password, user.passwordHash).catch(() => false);
    if (!ok) throw new UnauthorizedException('Credenciales inválidas');
    const security = readSecuritySettings(org.settings);
    if (!security.passwordRotation || !this.passwordExpired(user)) {
      throw new BadRequestException('Esta contraseña todavía no pide cambio');
    }
    if (dto.newPassword.trim().length < 8) {
      throw new BadRequestException('La nueva contraseña necesita al menos 8 caracteres');
    }
    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, passwordChangedAt: new Date() },
      include: { role: true },
    });
    await this.assertEntryPolicy(updated, org.settings, ip, dto.totp);
    return this.issueTokens(
      updated.id,
      updated.email,
      updated.role.name,
      org.id,
      org.slug,
      this.clientSessionFromDto(dto),
    );
  }

  async confirmTotpEnroll(enrollToken: string, code: string, session?: ClientSessionDto): Promise<AuthTokensDto> {
    let sub = '';
    try {
      const payload = await this.jwt.verifyAsync<{ sub?: string; purpose?: string }>(enrollToken, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });
      if (payload.purpose !== 'totp_enroll' || !payload.sub) throw new Error('purpose');
      sub = payload.sub;
    } catch {
      throw new UnauthorizedException('El alta del código caducó. Vuelve a entrar.');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: sub },
      include: { role: true, organization: true },
    });
    if (!user?.isActive || !user.totpSecret || !totpMatches(user.totpSecret, code)) {
      throw new UnauthorizedException('El código no es válido');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { totpEnabled: true } });
    return this.issueTokens(
      user.id,
      user.email,
      user.role.name,
      user.organizationId,
      user.organization.slug,
      session ? this.clientSessionFromDto(session) : undefined,
    );
  }

  async startTotp(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException();
    if (user.totpEnabled) throw new BadRequestException('La verificación ya está activa');
    const secret = randomTotpSecret();
    await this.prisma.user.update({ where: { id: userId }, data: { totpSecret: secret, totpEnabled: false } });
    return { secret, otpauthUrl: otpauthUrl(user.email, secret) };
  }

  async confirmTotp(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.totpSecret || !totpMatches(user.totpSecret, code)) {
      throw new UnauthorizedException('El código no es válido');
    }
    await this.prisma.user.update({ where: { id: userId }, data: { totpEnabled: true } });
    return { enabled: true };
  }

  async disableTotp(userId: string, password: string, code: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { organization: true, role: true },
    });
    if (!user?.passwordHash) throw new UnauthorizedException('Credenciales inválidas');
    if (user.role.name !== 'ADMIN' && readSecuritySettings(user.organization.settings).requireTotp) {
      throw new BadRequestException('La empresa exige el código. No se puede desactivar.');
    }
    const ok = await bcrypt.compare(password, user.passwordHash).catch(() => false);
    if (!ok || !user.totpSecret || !totpMatches(user.totpSecret, code)) {
      throw new UnauthorizedException('Contraseña o código no válidos');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { totpEnabled: false, totpSecret: null },
    });
    return { enabled: false };
  }

  private async assertEntryPolicy(
    user: {
      id: string;
      email: string;
      totpEnabled: boolean;
      totpSecret: string | null;
      passwordChangedAt: Date;
      createdAt: Date;
      role: { name: string };
    },
    settings: unknown,
    ip: string,
    totp?: string,
  ) {
    const security = readSecuritySettings(settings);
    const superAdmin = user.role.name === 'ADMIN';
    if (!superAdmin && !ipAllowed(security.ipAllowlist, ip)) {
      throw new UnauthorizedException({ code: 'ip_blocked', message: 'Esta red no está autorizada' });
    }
    if (!superAdmin && security.requireMicrosoft && microsoftReady(settings, this.config)) {
      throw new UnauthorizedException({
        code: 'microsoft_required',
        message: 'Esta empresa entra solo con Microsoft',
      });
    }
    if (!superAdmin && security.passwordRotation && this.passwordExpired(user)) {
      throw new UnauthorizedException({
        code: 'password_expired',
        message: 'La contraseña lleva más de 90 días. Elige una nueva.',
      });
    }
    if (user.totpEnabled) {
      if (!totp) {
        throw new UnauthorizedException({
          code: 'totp_required',
          message: 'Introduce el código de la app de autenticación',
        });
      }
      if (!user.totpSecret || !totpMatches(user.totpSecret, totp)) {
        throw new UnauthorizedException({ code: 'totp_invalid', message: 'El código no es válido' });
      }
      return;
    }
    if (!superAdmin && security.requireTotp) {
      const secret = user.totpSecret ?? randomTotpSecret();
      if (!user.totpSecret) {
        await this.prisma.user.update({ where: { id: user.id }, data: { totpSecret: secret } });
      }
      const enrollToken = await this.jwt.signAsync(
        { sub: user.id, purpose: 'totp_enroll' },
        { secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'), expiresIn: 15 * 60 },
      );
      throw new UnauthorizedException({
        code: 'totp_enroll',
        message: 'Esta empresa exige un código. Añádelo a tu app y confírmalo.',
        enrollToken,
        secret,
        otpauthUrl: otpauthUrl(user.email, secret),
      });
    }
  }

  private passwordExpired(user: { passwordChangedAt: Date | null; createdAt: Date }): boolean {
    const changed = user.passwordChangedAt ?? user.createdAt;
    return Date.now() - changed.getTime() > PASSWORD_MAX_AGE_MS;
  }

  async refresh(userId: string, refreshToken: string): Promise<AuthTokensDto> {
    const tokenHash = hashToken(refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
    });
    if (!stored || stored.userId !== userId || stored.expiresAt < new Date()) {
      throw new UnauthorizedException('Sesión expirada');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { role: true, organization: true },
    });
    if (!user?.isActive) {
      throw new UnauthorizedException();
    }
    const session: ClientSession = {
      clientId: stored.clientId ?? undefined,
      platform: (stored.platform as 'web' | 'mobile' | null) ?? undefined,
    };
    await this.prisma.refreshToken.delete({ where: { id: stored.id } });
    return this.issueTokens(
      user.id,
      user.email,
      user.role.name,
      user.organizationId,
      user.organization.slug,
      session,
    );
  }

  async logout(userId: string, refreshToken?: string): Promise<void> {
    if (refreshToken) {
      await this.prisma.refreshToken.deleteMany({
        where: { userId, tokenHash: hashToken(refreshToken) },
      });
      return;
    }
    await this.prisma.refreshToken.deleteMany({ where: { userId } });
  }

  /** Sesión para un usuario ya identificado (invitación aceptada o entrada con Microsoft). */
  async issueTokensForUser(userId: string, session?: ClientSessionDto): Promise<AuthTokensDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { role: true, organization: true },
    });
    if (!user?.isActive) {
      throw new UnauthorizedException();
    }
    return this.issueTokens(
      user.id,
      user.email,
      user.role.name,
      user.organizationId,
      user.organization.slug,
      session ? this.clientSessionFromDto(session) : undefined,
    );
  }

  private clientSessionFromDto(dto: ClientSessionDto): ClientSession | undefined {
    const clientId = dto.clientId?.trim();
    const platform = dto.platform;
    if (!clientId && !platform) {
      return undefined;
    }
    return { clientId: clientId || undefined, platform };
  }

  private async issueTokens(
    userId: string,
    email: string,
    role: string,
    organizationId: string,
    organizationSlug: string,
    session?: ClientSession,
  ): Promise<AuthTokensDto> {
    const accessExpires = this.config.get<string>('JWT_ACCESS_EXPIRES') ?? '15m';
    const refreshExpires = this.config.get<string>('JWT_REFRESH_EXPIRES') ?? '7d';
    const accessSeconds = this.parseDurationToSeconds(accessExpires);
    const refreshSeconds = this.parseDurationToSeconds(refreshExpires);

    const payload = { sub: userId, email, role, organizationId, organizationSlug };

    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: accessSeconds,
    });

    const refreshToken = await this.jwt.signAsync(
      { ...payload, type: 'refresh' },
      {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
        expiresIn: refreshSeconds,
        // Identificador único: dos sesiones en el mismo segundo no generan el mismo token.
        jwtid: crypto.randomUUID(),
      },
    );

    const refreshMs = refreshSeconds * 1000;
    await this.prisma.refreshToken.deleteMany({
      where: { userId, expiresAt: { lt: new Date() } },
    });
    if (session?.clientId) {
      await this.prisma.refreshToken.deleteMany({
        where: { userId, clientId: session.clientId },
      });
    }
    await this.prisma.refreshToken.create({
      data: {
        tokenHash: hashToken(refreshToken),
        userId,
        clientId: session?.clientId ?? null,
        platform: session?.platform ?? null,
        expiresAt: new Date(Date.now() + refreshMs),
      },
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: accessExpires,
    };
  }

  private parseDurationToSeconds(input: string): number {
    const m = /^(\d+)([smhd])$/i.exec(input.trim());
    if (!m) {
      return 900;
    }
    const n = Number(m[1]);
    const u = m[2].toLowerCase();
    if (u === 's') {
      return n;
    }
    if (u === 'm') {
      return n * 60;
    }
    if (u === 'h') {
      return n * 3600;
    }
    return n * 86400;
  }
}
