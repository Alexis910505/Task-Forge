import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { clientIp, ipAllowed, readSecuritySettings } from '../security/org-policy';
import { effectivePermissions } from '../security/role-chain';
import { roleLevel } from '../security/role-permissions';

export type RequestUser = {
  userId: string;
  email: string;
  role: string;
  permissions: string[];
  organizationId: string;
  organizationSlug: string;
  departmentId: string | null;
  teamIds: string[];
};

/** Cada cuánto, como mucho, se anota la última conexión de una persona. */
const LAST_SEEN_EVERY_MS = 60_000;

type JwtPayload = {
  sub: string;
  email: string;
  role: string;
  organizationId: string;
  organizationSlug: string;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  private readonly logger = new Logger(JwtStrategy.name);

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      passReqToCallback: true,
    });
  }

  async validate(req: Request, payload: JwtPayload): Promise<RequestUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: {
        role: true,
        organization: true,
        teamMembers: { select: { teamId: true } },
      },
    });
    if (!user?.isActive) {
      throw new UnauthorizedException();
    }
    if (user.organizationId !== payload.organizationId) {
      throw new UnauthorizedException();
    }
    if (user.organization.slug !== payload.organizationSlug) {
      throw new UnauthorizedException();
    }
    if (
      user.role.name !== 'ADMIN' &&
      !ipAllowed(readSecuritySettings(user.organization.settings).ipAllowlist, clientIp(req))
    ) {
      throw new UnauthorizedException('Esta red no está autorizada');
    }
    this.touchLastSeen(user);
    return {
      userId: user.id,
      email: user.email,
      role: roleLevel(user.role),
      // Cadena de mando: propios + heredados de los roles de debajo.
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

  /** Sin esperar y sin romper la petición si falla: es solo informativo. */
  private touchLastSeen(user: { id: string; lastSeenAt: Date | null; updatedAt: Date }): void {
    const now = new Date();
    if (user.lastSeenAt && now.getTime() - user.lastSeenAt.getTime() < LAST_SEEN_EVERY_MS) return;
    this.prisma.user
      .updateMany({ where: { id: user.id }, data: { lastSeenAt: now, updatedAt: user.updatedAt } })
      .catch((err: unknown) => this.logger.warn(`No se anotó la última conexión: ${String(err)}`));
  }
}
