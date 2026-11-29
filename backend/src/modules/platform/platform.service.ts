import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { TaskStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import type { Express } from 'express';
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
    const [users, usersActive, tasks, tasksOpen, tasksDone, tasksOverdue, projects, teams, departments, assets, activity, itUsers, company] =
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
          select: { name: true, slug: true, logoUrl: true, faviconUrl: true },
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
      company,
    };
  }

  async rename(organizationId: string, name: string) {
    const trimmed = name.trim();
    if (trimmed.length < 2) throw new BadRequestException('El nombre necesita al menos 2 caracteres');
    return this.prisma.organization.update({
      where: { id: organizationId },
      data: { name: trimmed },
      select: { name: true, slug: true, logoUrl: true, faviconUrl: true },
    });
  }

  uploadBranding(organizationId: string, kind: OrganizationBrandingKind, file: Express.Multer.File) {
    return this.organizations.uploadBrandingFile(organizationId, kind, file);
  }

  async createItUser(
    organizationId: string,
    input: { email: string; firstName: string; lastName: string },
    invitedBy?: string,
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
    const invitation = await this.invitations.invite(organizationId, created.id, invitedBy);
    return { ...created, invitation };
  }
}
