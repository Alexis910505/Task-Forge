import { Injectable, UnauthorizedException } from '@nestjs/common';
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

type JwtPayload = {
  sub: string;
  email: string;
  role: string;
  organizationId: string;
  organizationSlug: string;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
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
}
