import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TaskStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { InvitationsService } from '../auth/invitations.service';
import { logConfig } from '../../core/security/config-log';
import { effectivePermissions, isDepartmentBoundRole } from '../../core/security/role-chain';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  roleLevel,
  isAccessManagerRole,
  canAssignRole,
  canSeeRole,
  canManageOtherUserByHierarchy,
  canManageUserByHierarchy,
  managesOperatorsOnly,
  userCan,
} from '../../core/security/role-permissions';
import { WorkspaceAlertsService } from '../workspace/workspace-alerts.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdateUserDto } from './dto/update-user.dto';

type ActorRef = {
  userId: string;
  role: string;
  permissions?: readonly string[];
  departmentId?: string | null;
};

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invitations: InvitationsService,
    private readonly alerts: WorkspaceAlertsService,
  ) {}

  async findAll(
    organizationId: string,
    actor?: { role: string; permissions?: readonly string[]; departmentId?: string | null },
  ) {
    const ownDepartment =
      !!actor &&
      (isDepartmentBoundRole(actor.role) ||
        (userCan(actor, 'departments:write') && !userCan(actor, 'departments:write_all')));
    const users = await this.prisma.user.findMany({
      where: {
        organizationId,
        ...(ownDepartment ? { departmentId: actor?.departmentId ?? '__none__' } : {}),
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isActive: true,
        employmentType: true,
        createdAt: true,
        role: true,
        department: true,
        inviteExpiresAt: true,
        microsoftOid: true,
      },
    });
    return users
      .filter((u) => !actor || canSeeRole(actor, roleLevel(u.role)))
      .map(({ inviteExpiresAt, microsoftOid, ...u }) => ({
        ...u,
        invitationPending: inviteExpiresAt != null,
        invitationExpired: inviteExpiresAt != null && inviteExpiresAt < new Date(),
        microsoftLinked: microsoftOid != null,
      }));
  }

  async displayName(userId: string): Promise<string | undefined> {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } });
    return u ? `${u.firstName} ${u.lastName}`.trim() || undefined : undefined;
  }

  /** (Re)envía el enlace de invitación a un usuario. */
  async invite(organizationId: string, id: string, actor: ActorRef & { name?: string }, lang: 'es' | 'en' = 'es') {
    const target = await this.prisma.user.findFirst({
      where: { id, organizationId },
      select: { id: true, inviteExpiresAt: true, departmentId: true, role: { select: { name: true, level: true } } },
    });
    if (!target) throw new NotFoundException();
    if (!canManageUserByHierarchy(actor.role, actor.userId, roleLevel(target.role), target.id)) {
      throw new ForbiddenException();
    }
    this.assertSameDepartment(actor, target);
    const invitation = await this.invitations.invite(
      organizationId,
      id,
      actor.name,
      target.inviteExpiresAt == null ? 'reset' : 'invite',
      'company',
      lang,
    );
    await logConfig(this.prisma, {
      organizationId,
      userId: actor.userId,
      summary: 'Reenvió un enlace de entrada',
    }).catch(() => undefined);
    return invitation;
  }

  async findOne(
    organizationId: string,
    id: string,
    actor?: { role: string; permissions?: readonly string[] },
  ) {
    const user = await this.prisma.user.findFirst({
      where: { id, organizationId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isActive: true,
        employmentType: true,
        createdAt: true,
        role: true,
        department: true,
        teamMembers: { include: { team: true } },
      },
    });
    if (!user || (actor && !canSeeRole(actor, roleLevel(user.role)))) {
      throw new NotFoundException();
    }
    return user;
  }

  /** Perfil sesión: sin equipos anidados (menos payload y menos riesgo de errores al serializar). */
  async findMe(organizationId: string, id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, organizationId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isActive: true,
        totpEnabled: true,
        createdAt: true,
        role: {
          select: {
            id: true,
            name: true,
            level: true,
            organizationId: true,
            permissions: true,
            isSystem: true,
          },
        },
        department: true,
        organization: { select: { name: true, logoUrl: true } },
      },
    });
    if (!user) {
      throw new NotFoundException();
    }
    return {
      ...user,
      role: {
        ...user.role,
        permissions: await effectivePermissions(
          this.prisma,
          organizationId,
          roleLevel(user.role),
          user.role.permissions,
        ),
      },
    };
  }

  async getMyProfile(organizationId: string, userId: string) {
    const user = await this.findMe(organizationId, userId);
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    monthStart.setHours(0, 0, 0, 0);
    const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    prevMonthStart.setHours(0, 0, 0, 0);
    const prevMonthEnd = new Date(monthStart.getTime() - 1);

    const assigneeFilter = {
      assigneeId: userId,
      board: { organizationId },
    };

    const [
      tasksCompleted,
      completedMonth,
      completedPrevMonth,
      overdueOpen,
      openAssigned,
      avgRows,
      activeTasks,
      locationTask,
    ] = await Promise.all([
      this.prisma.task.count({
        where: { ...assigneeFilter, status: TaskStatus.COMPLETED },
      }),
      this.prisma.task.count({
        where: {
          ...assigneeFilter,
          status: TaskStatus.COMPLETED,
          updatedAt: { gte: monthStart },
        },
      }),
      this.prisma.task.count({
        where: {
          ...assigneeFilter,
          status: TaskStatus.COMPLETED,
          updatedAt: { gte: prevMonthStart, lte: prevMonthEnd },
        },
      }),
      this.prisma.task.count({
        where: {
          ...assigneeFilter,
          status: { not: TaskStatus.COMPLETED },
          dueDate: { lt: now },
        },
      }),
      this.prisma.task.count({
        where: {
          ...assigneeFilter,
          status: { not: TaskStatus.COMPLETED },
        },
      }),
      this.prisma.$queryRaw<{ avg: Prisma.Decimal | null }[]>`
        SELECT AVG(EXTRACT(EPOCH FROM (t."updatedAt" - t."createdAt")) / 3600.0) AS avg
        FROM "Task" t
        INNER JOIN "Board" b ON b.id = t."boardId"
        WHERE b."organizationId" = ${organizationId}
          AND t."assigneeId" = ${userId}
          AND t.status = 'COMPLETED'::"TaskStatus"
      `,
      this.prisma.task.findMany({
        where: {
          ...assigneeFilter,
          status: { not: TaskStatus.COMPLETED },
        },
        orderBy: [{ priority: 'desc' }, { dueDate: 'asc' }, { updatedAt: 'desc' }],
        take: 20,
        select: {
          id: true,
          title: true,
          status: true,
          priority: true,
          dueDate: true,
          board: { select: { name: true, project: { select: { name: true } } } },
        },
      }),
      this.prisma.task.findFirst({
        where: {
          ...assigneeFilter,
          location: { not: null },
        },
        orderBy: { updatedAt: 'desc' },
        select: { location: true },
      }),
    ]);

    const avgRaw = avgRows[0]?.avg;
    const avgResolutionHours =
      avgRaw != null && Number.isFinite(Number(avgRaw))
        ? Math.round(Number(avgRaw) * 10) / 10
        : null;

    const denom = completedMonth + overdueOpen;
    const efficiencyPercent =
      denom > 0 ? Math.round((completedMonth / denom) * 1000) / 10 : null;

    let monthTrendPercent: number | null = null;
    if (completedPrevMonth > 0) {
      monthTrendPercent = Math.round(
        ((completedMonth - completedPrevMonth) / completedPrevMonth) * 100,
      );
    } else if (completedMonth > 0) {
      monthTrendPercent = 100;
    }

    return {
      user,
      location: locationTask?.location ?? null,
      stats: {
        tasksCompleted,
        tasksCompletedMonth: completedMonth,
        monthTrendPercent,
        efficiencyPercent,
        avgResolutionHours,
        resolutionStable:
          monthTrendPercent == null || Math.abs(monthTrendPercent) < 5,
        openAssignments: openAssigned,
      },
      activeTasks: activeTasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        priority: t.priority,
        dueDate: t.dueDate,
        projectName: t.board.project?.name ?? t.board.name,
      })),
    };
  }

  async updateMe(organizationId: string, userId: string, dto: UpdateProfileDto) {
    await this.ensureExists(organizationId, userId);
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.firstName !== undefined ? { firstName: dto.firstName } : {}),
        ...(dto.lastName !== undefined ? { lastName: dto.lastName } : {}),
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isActive: true,
        role: {
          select: {
            id: true,
            name: true,
            organizationId: true,
          },
        },
        department: true,
      },
    });
  }

  async create(
    organizationId: string,
    dto: CreateUserDto,
    inviterName?: string,
    actor: { role: string; permissions?: readonly string[]; departmentId?: string | null; userId?: string } = {
      role: 'ADMIN',
    },
    lang: 'es' | 'en' = 'es',
  ) {
    const role = await this.prisma.role.findFirst({
      where: { id: dto.roleId, organizationId },
    });
    if (!role) {
      throw new NotFoundException('Rol no válido para la organización');
    }
    const operatorOnly = managesOperatorsOnly(actor);
    const canCreate =
      operatorOnly || isAccessManagerRole(actor.role) || userCan(actor, 'users:assign_roles');
    if (!canCreate) {
      throw new ForbiddenException('No puedes crear usuarios');
    }
    if (operatorOnly && roleLevel(role) !== 'WORKER') {
      throw new ForbiddenException('Solo puedes crear usuarios operario');
    }
    if (!canAssignRole(actor.role, roleLevel(role))) {
      throw new ForbiddenException('No puedes crear usuarios con ese rol');
    }
    if (
      isDepartmentBoundRole(actor.role) ||
      (userCan(actor, 'departments:write') && !userCan(actor, 'departments:write_all'))
    ) {
      if (!actor.departmentId) {
        throw new ForbiddenException('No tienes un departamento');
      }
      dto.departmentId = actor.departmentId;
    }
    if (dto.departmentId) {
      const dept = await this.prisma.department.findFirst({
        where: { id: dto.departmentId, organizationId },
      });
      if (!dept) {
        throw new NotFoundException('Departamento no encontrado');
      }
    }
    // Sin contraseña: contraseña aleatoria inservible + enlace de invitación.
    const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    const created = await this.prisma.user.create({
      data: {
        organizationId,
        email: dto.email.toLowerCase().trim(),
        passwordHash,
        firstName: dto.firstName,
        lastName: dto.lastName,
        roleId: dto.roleId,
        departmentId: dto.departmentId,
        employmentType: dto.employmentType,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isActive: true,
        employmentType: true,
        role: true,
        department: true,
      },
    });
    const invitation = await this.invitations.invite(organizationId, created.id, inviterName, 'invite', 'company', lang);
    const person = `${created.firstName} ${created.lastName}`.trim();
    await logConfig(this.prisma, {
      organizationId,
      userId: actor.userId,
      summary: `Creó la cuenta de ${person} (${created.email})`,
    }).catch(() => undefined);
    return { ...created, invitation };
  }

  async update(organizationId: string, id: string, dto: UpdateUserDto, actor: ActorRef) {
    const target = await this.prisma.user.findFirst({
      where: { id, organizationId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isActive: true,
        departmentId: true,
        role: { select: { id: true, name: true, level: true } },
      },
    });
    if (!target) {
      throw new NotFoundException();
    }

    if (managesOperatorsOnly(actor) && roleLevel(target.role) !== 'WORKER') {
      throw new ForbiddenException('Solo puedes modificar el estado de los operarios');
    }
    if (
      isDepartmentBoundRole(actor.role) ||
      (userCan(actor, 'departments:write') && !userCan(actor, 'departments:write_all'))
    ) {
      if (!actor.departmentId || target.departmentId !== actor.departmentId) {
        throw new ForbiddenException('Solo puedes gestionar personas de tu departamento');
      }
      if (dto.departmentId !== undefined && dto.departmentId !== actor.departmentId) {
        throw new ForbiddenException('Solo puedes asignar personas a tu departamento');
      }
    }

    if (
      !canManageUserByHierarchy(actor.role, actor.userId, roleLevel(target.role), target.id)
    ) {
      throw new ForbiddenException(
        'Solo puedes modificar usuarios con un rol inferior al tuyo, o tu propio usuario',
      );
    }

    const isSelf = actor.userId === id;
    const isAdmin = actor.role === 'ADMIN';
    /** Super Admin o IT: pueden cambiar correo y contraseña de quien gestionan. */
    const managesAccess = isAccessManagerRole(actor.role);

    let nextRoleId = target.role.id;
    if (dto.roleId) {
      const role = await this.prisma.role.findFirst({
        where: { id: dto.roleId, organizationId },
      });
      if (!role) {
        throw new NotFoundException('Rol no válido');
      }
      if (isSelf && !isAdmin && dto.roleId !== target.role.id) {
        throw new ForbiddenException('No puedes cambiar tu propio rol');
      }
      if (managesOperatorsOnly(actor) && (roleLevel(target.role) !== 'WORKER' || roleLevel(role) !== 'WORKER')) {
        throw new ForbiddenException('Solo puedes mantener como operario a quien ya lo es');
      }
      if (!canAssignRole(actor.role, roleLevel(role))) {
        throw new ForbiddenException('Solo puedes asignar roles inferiores al tuyo');
      }
      nextRoleId = role.id;
    }

    if (dto.departmentId) {
      const dept = await this.prisma.department.findFirst({
        where: { id: dto.departmentId, organizationId },
      });
      if (!dept) {
        throw new NotFoundException('Departamento no encontrado');
      }
    }

    const { password, email, ...rest } = dto;
    const data: Prisma.UserUncheckedUpdateInput = { ...rest };

    if (isSelf && !isAdmin) {
      // Evitar auto-escalada o auto-bloqueo desde Usuarios/Roles.
      delete data.roleId;
      delete data.isActive;
    } else if (dto.roleId) {
      data.roleId = nextRoleId;
    }

    if (email !== undefined) {
      if (!managesAccess) {
        throw new ForbiddenException('Solo el Super Admin o IT pueden cambiar el correo');
      }
      const normalized = email.toLowerCase().trim();
      const clash = await this.prisma.user.findFirst({
        where: {
          organizationId,
          email: normalized,
          NOT: { id },
        },
        select: { id: true },
      });
      if (clash) {
        throw new ConflictException('Ese correo ya está en uso en la organización');
      }
      data.email = normalized;
    }

    if (password) {
      if (!managesAccess) {
        throw new ForbiddenException(
          'Solo el Super Admin o IT pueden cambiar la contraseña de otros usuarios',
        );
      }
      data.passwordHash = await bcrypt.hash(password, 10);
      data.passwordChangedAt = new Date();
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data,
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isActive: true,
        employmentType: true,
        role: true,
        department: true,
      },
    });
    if (dto.isActive !== undefined && dto.isActive !== target.isActive) {
      const person = `${target.firstName} ${target.lastName}`.trim();
      await logConfig(this.prisma, {
        organizationId,
        userId: actor.userId,
        summary: dto.isActive ? `Activó a ${person}` : `Desactivó a ${person}`,
      }).catch(() => undefined);
      void this.alerts.deploymentChanged({
        organizationId,
        actorUserId: actor.userId,
        personName: person,
        change: dto.isActive ? 'pasó a activo' : 'pasó a inactivo',
      });
    }
    return updated;
  }

  /** Quien está limitado a su departamento no gestiona a personas de otro. */
  private assertSameDepartment(actor: ActorRef, target: { id: string; departmentId: string | null }) {
    if (actor.userId === target.id) return;
    const bound =
      isDepartmentBoundRole(actor.role) ||
      (userCan(actor, 'departments:write') && !userCan(actor, 'departments:write_all'));
    if (bound && (!actor.departmentId || target.departmentId !== actor.departmentId)) {
      throw new ForbiddenException('Solo puedes gestionar personas de tu departamento');
    }
  }

  async remove(organizationId: string, id: string, actor: ActorRef) {
    if (actor.userId === id) {
      throw new ForbiddenException('No puedes eliminar tu propia cuenta');
    }
    const target = await this.prisma.user.findFirst({
      where: { id, organizationId },
      select: {
        id: true,
        departmentId: true,
        role: { select: { name: true, level: true } },
      },
    });
    if (!target) {
      throw new NotFoundException();
    }
    if (managesOperatorsOnly(actor)) {
      throw new ForbiddenException('No puedes eliminar usuarios. Cambia el estado del operario');
    }
    if (!canManageOtherUserByHierarchy(actor.role, roleLevel(target.role))) {
      throw new ForbiddenException(
        'Solo puedes eliminar usuarios con un rol inferior al tuyo',
      );
    }
    this.assertSameDepartment(actor, target);
    // Las tareas que creó no se pierden: con ellas, se desactiva en lugar de borrar.
    const createdTasks = await this.prisma.task.count({ where: { createdById: id } });
    if (createdTasks > 0) {
      throw new ConflictException('Esta persona creó tareas y no se puede borrar. Desactívala para quitarle el acceso');
    }
    await this.prisma.user.delete({ where: { id } });
    return { deleted: true };
  }

  listRoles(organizationId: string) {
    return this.prisma.role.findMany({
      where: { organizationId },
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        level: true,
        permissions: true,
        isSystem: true,
        _count: { select: { users: true } },
      },
    });
  }

  private async ensureExists(organizationId: string, id: string) {
    const u = await this.prisma.user.findFirst({ where: { id, organizationId } });
    if (!u) {
      throw new NotFoundException();
    }
  }
}
