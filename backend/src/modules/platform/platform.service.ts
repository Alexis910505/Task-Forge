import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TaskStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import type { Express } from 'express';
import { logConfig } from '../../core/security/config-log';
import { asRecord, readTimezone } from '../../core/security/org-policy';
import { PrismaService } from '../../core/prisma/prisma.service';
import { InvitationsService } from '../auth/invitations.service';
import { OrganizationsService, type OrganizationBrandingKind } from '../organizations/organizations.service';

@Injectable()
export class PlatformService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly organizations: OrganizationsService,
    private readonly invitations: InvitationsService,
  ) {}

  async stats(organizationId: string) {
    const now = new Date();
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const taskWhere = { board: { organizationId } };
    const [users, usersActive, tasks, tasksOpen, tasksDone, tasksOverdue, projects, teams, departments, assets, activity, itUsers, company, changes] =
      await Promise.all([
        this.prisma.user.count({ where: { organizationId } }),
        this.prisma.user.count({ where: { organizationId, isActive: true } }),
        this.prisma.task.count({ where: taskWhere }),
        this.prisma.task.count({ where: { ...taskWhere, status: { not: TaskStatus.COMPLETED } } }),
        this.prisma.task.count({ where: { ...taskWhere, status: TaskStatus.COMPLETED } }),
        this.prisma.task.count({
          where: { ...taskWhere, status: { not: TaskStatus.COMPLETED }, dueDate: { lt: now } },
        }),
        this.prisma.project.count({ where: { organizationId } }),
        this.prisma.team.count({ where: { organizationId } }),
        this.prisma.department.count({ where: { organizationId } }),
        this.prisma.asset.count({ where: { organizationId } }),
        this.prisma.activityLog.count({ where: { organizationId, createdAt: { gte: since } } }),
        this.prisma.user.findMany({
          where: { organizationId, role: { name: 'IT' } },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            isActive: true,
            inviteExpiresAt: true,
          },
          orderBy: { createdAt: 'asc' },
        }),
        this.prisma.organization.findUnique({
          where: { id: organizationId },
          select: { name: true, slug: true, logoUrl: true, faviconUrl: true, settings: true },
        }),
        this.prisma.activityLog.findMany({
          where: { organizationId, metadata: { path: ['kind'], equals: 'config' } },
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true,
            action: true,
            createdAt: true,
            user: { select: { firstName: true, lastName: true } },
          },
        }),
      ]);
    if (!company) throw new NotFoundException();
    return {
      users,
      usersActive,
      tasks,
      tasksOpen,
      tasksDone,
      tasksOverdue,
      projects,
      teams,
      departments,
      assets,
      activity,
      itUsers: itUsers.map(({ inviteExpiresAt, ...person }) => ({
        ...person,
        invitePending: inviteExpiresAt != null,
      })),
      company: {
        name: company.name,
        slug: company.slug,
        logoUrl: company.logoUrl,
        faviconUrl: company.faviconUrl,
        timezone: readTimezone(company.settings),
        requireMicrosoft: asRecord(asRecord(company.settings).security).requireMicrosoft === true,
      },
      changes: changes.map((row) => ({
        id: row.id,
        summary: row.action,
        createdAt: row.createdAt,
        actor: row.user ? `${row.user.firstName} ${row.user.lastName}`.trim() : '',
      })),
    };
  }

  async updateCompany(
    organizationId: string,
    input: { name?: string; timezone?: string },
    actorUserId?: string,
  ) {
    const data: { name?: string; settings?: Prisma.InputJsonValue } = {};
    const notes: string[] = [];
    if (input.name !== undefined) {
      const trimmed = input.name.trim();
      if (trimmed.length < 2) throw new BadRequestException('El nombre necesita al menos 2 caracteres');
      data.name = trimmed;
      notes.push(`Cambió el nombre de la empresa a «${trimmed}»`);
    }
    if (input.timezone !== undefined) {
      const timezone = input.timezone.trim();
      if (!/^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/.test(timezone)) {
        throw new BadRequestException('La zona horaria no es válida');
      }
      const current = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { settings: true },
      });
      const stored = asRecord(current?.settings);
      data.settings = { ...stored, timezone } as Prisma.InputJsonValue;
      notes.push(`Cambió la zona horaria a ${timezone}`);
    }
    if (!data.name && !data.settings) throw new BadRequestException('No hay cambios');
    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data,
      select: { name: true, slug: true, logoUrl: true, faviconUrl: true, settings: true },
    });
    await Promise.all(
      notes.map((summary) => logConfig(this.prisma, { organizationId, userId: actorUserId, summary })),
    );
    return {
      name: updated.name,
      slug: updated.slug,
      logoUrl: updated.logoUrl,
      faviconUrl: updated.faviconUrl,
      timezone: readTimezone(updated.settings),
    };
  }

  uploadBranding(organizationId: string, kind: OrganizationBrandingKind, file: Express.Multer.File, actorUserId?: string) {
    return this.organizations.uploadBrandingFile(organizationId, kind, file, actorUserId);
  }

  async setItActive(organizationId: string, userId: string, isActive: boolean, actorUserId?: string) {
    const user = await this.itUser(organizationId, userId);
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { isActive },
      select: { id: true, firstName: true, lastName: true, email: true, isActive: true },
    });
    const person = `${user.firstName} ${user.lastName}`.trim();
    await logConfig(this.prisma, {
      organizationId,
      userId: actorUserId,
      summary: isActive ? `Activó la cuenta de informática de ${person}` : `Desactivó la cuenta de informática de ${person}`,
    });
    return updated;
  }

  async resendItInvite(organizationId: string, userId: string, invitedBy?: string, actorUserId?: string, lang: 'es' | 'en' = 'es') {
    const user = await this.itUser(organizationId, userId);
    const invitation = await this.invitations.invite(
      organizationId,
      user.id,
      invitedBy,
      user.inviteExpiresAt == null ? 'reset' : 'invite',
      'platform',
      lang,
    );
    await logConfig(this.prisma, {
      organizationId,
      userId: actorUserId,
      summary: `Reenvió el enlace de entrada a ${user.email}`,
    });
    return { email: user.email, invitation };
  }

  async allowPasswordLogin(organizationId: string, actorUserId?: string) {
    const current = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    const stored = asRecord(current?.settings);
    const security = { ...asRecord(stored.security), requireMicrosoft: false };
    await this.prisma.organization.update({
      where: { id: organizationId },
      data: { settings: { ...stored, security } as Prisma.InputJsonValue },
    });
    await logConfig(this.prisma, {
      organizationId,
      userId: actorUserId,
      summary: 'Permitió entrar con contraseña. Ya no es obligatorio Microsoft.',
    });
    return { requireMicrosoft: false };
  }

  private async itUser(organizationId: string, userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, organizationId, role: { name: 'IT' } },
      select: { id: true, firstName: true, lastName: true, email: true, inviteExpiresAt: true },
    });
    if (!user) throw new NotFoundException('Esa cuenta de informática no existe');
    return user;
  }

  async createItUser(
    organizationId: string,
    input: { email: string; firstName: string; lastName: string },
    invitedBy?: string,
    actorUserId?: string,
    lang: 'es' | 'en' = 'es',
  ) {
    const role = await this.prisma.role.findFirst({
      where: { organizationId, name: 'IT', isSystem: true },
    });
    if (!role) throw new NotFoundException('No existe el rol de informática');
    const email = input.email.toLowerCase().trim();
    const taken = await this.prisma.user.findUnique({
      where: { organizationId_email: { organizationId, email } },
    });
    if (taken) throw new ConflictException('Ese correo ya está en uso');
    const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    const created = await this.prisma.user.create({
      data: {
        organizationId,
        email,
        passwordHash,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        roleId: role.id,
      },
      select: { id: true, firstName: true, lastName: true, email: true, isActive: true },
    });
    const invitation = await this.invitations.invite(organizationId, created.id, invitedBy, 'invite', 'platform', lang);
    const person = `${created.firstName} ${created.lastName}`.trim();
    await logConfig(this.prisma, {
      organizationId,
      userId: actorUserId,
      summary: `Creó la cuenta de informática de ${person} (${created.email})`,
    });
    return { ...created, invitation };
  }
}
