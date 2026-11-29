import { ForbiddenException, Global, Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../strategies/jwt.strategy';
import { resolveAccessScope, taskScopeWhere } from './access-scope';
import { isDepartmentBoundRole } from './role-chain';
import { userCan } from './role-permissions';

/**
 * Qué tareas puede ver cada usuario (un solo sitio para lista, kanban, panel,
 * actividad, detalle, comentarios y adjuntos).
 */
@Injectable()
export class TaskAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /** Filtro extra de tareas para este usuario; undefined = sin límite. */
  async whereFor(user: RequestUser): Promise<Prisma.TaskWhereInput | undefined> {
    const scope = await resolveAccessScope(this.prisma, user.userId, user.organizationId, user.role);
    return taskScopeWhere(scope);
  }

  /**
   * Página «Trabajo».
   * dashboard:read_all: toda la organización.
   * dashboard:read_team: lo suyo y lo de quienes están en los equipos a los que pertenece (uno o varios).
   * Si no tiene ninguno: solo las tareas asignadas a él.
   */
  async dashboardWhereFor(user: RequestUser): Promise<Prisma.TaskWhereInput | undefined> {
    const cap = departmentTaskCap(user);
    if (userCan(user, 'dashboard:read_all')) return cap;
    if (!userCan(user, 'dashboard:read_team')) return andCap({ assigneeId: user.userId }, cap);
    let teamIds = user.teamIds ?? [];
    if (isDepartmentBoundRole(user.role)) {
      const teams = teamIds.length
        ? await this.prisma.team.findMany({
            where: {
              organizationId: user.organizationId,
              id: { in: teamIds },
              departmentId: user.departmentId ?? '__none__',
            },
            select: { id: true },
          })
        : [];
      teamIds = teams.map((team) => team.id);
    }
    if (!teamIds.length) return andCap({ assigneeId: user.userId }, cap);
    const members = await this.prisma.teamMember.findMany({
      where: {
        teamId: { in: teamIds },
        team: { organizationId: user.organizationId },
      },
      select: { userId: true },
    });
    const assigneeIds = [...new Set([user.userId, ...members.map((member) => member.userId)])];
    return andCap(
      {
        OR: [
          { assigneeId: { in: assigneeIds } },
          { teams: { some: { teamId: { in: teamIds } } } },
        ],
      },
      cap,
    );
  }

  /** `all` empresa, `team` sus equipos, `mine` solo él. */
  dashboardScope(user: RequestUser): 'all' | 'team' | 'mine' {
    if (userCan(user, 'dashboard:read_all')) return 'all';
    if (userCan(user, 'dashboard:read_team')) return 'team';
    return 'mine';
  }

  /** Feed de actividad. Sin permiso activity:read_all: solo la de sus tareas. */
  activityWhereFor(user: RequestUser): Prisma.TaskWhereInput | undefined {
    const cap = departmentTaskCap(user);
    if (!userCan(user, 'activity:read_all')) return andCap({ assigneeId: user.userId }, cap);
    return cap;
  }

  /** Equipos del panel Trabajo, sin los de otro departamento. */
  async dashboardTeamIds(user: RequestUser): Promise<string[] | undefined> {
    if (this.dashboardScope(user) !== 'team') return undefined;
    const ids = user.teamIds ?? [];
    if (!isDepartmentBoundRole(user.role)) return ids;
    if (!user.departmentId || !ids.length) return [];
    const teams = await this.prisma.team.findMany({
      where: {
        organizationId: user.organizationId,
        id: { in: ids },
        departmentId: user.departmentId,
      },
      select: { id: true },
    });
    return teams.map((team) => team.id);
  }

  /** Lanza 403 si el usuario no puede ver esa tarea (404 si no existe en su organización). */
  async assert(user: RequestUser, taskId: string): Promise<void> {
    const extra = await this.whereFor(user);
    if (!extra) return;
    const found = await this.prisma.task.findFirst({
      where: { id: taskId, board: { organizationId: user.organizationId }, ...extra },
      select: { id: true },
    });
    if (!found) {
      const exists = await this.prisma.task.count({
        where: { id: taskId, board: { organizationId: user.organizationId } },
      });
      if (exists) throw new ForbiddenException('No tienes acceso a esta tarea');
    }
  }

  /**
   * Sin «Asignar tareas» la tarea queda solo para quien la crea.
   * Ni otra persona ni «para todos». Si no manda asignado, se queda él.
   */
  async resolveCreateAssignee(user: RequestUser, assigneeId: string | null | undefined): Promise<string | undefined> {
    if (this.canAssign(user)) {
      await this.assertTeamAssignee(user, assigneeId);
      return assigneeId || undefined;
    }
    if (assigneeId && assigneeId !== user.userId) {
      throw new ForbiddenException('No puedes asignar tareas a otras personas');
    }
    return user.userId;
  }

  /**
   * Edición de una tarea por quien no puede asignar (Operario):
   * - siempre puede trabajarla (estado, orden) si la ve;
   * - solo cambia título, descripción, prioridad, ubicación, fecha o repetición si la creó él;
   * - no puede dejarla «para todos» ni pasársela a otra persona.
   */
  async assertCanEdit(
    user: RequestUser,
    taskId: string,
    dto: {
      title?: unknown;
      description?: unknown;
      priority?: unknown;
      location?: unknown;
      dueDate?: unknown;
      recurrence?: unknown;
      assigneeId?: string | null;
    },
  ): Promise<void> {
    await this.assert(user, taskId);
    if (dto.assigneeId !== undefined) {
      await this.assertTeamAssignee(user, dto.assigneeId);
    }
    const editAll = userCan(user, 'tasks:edit_all');
    const assign = this.canAssign(user);
    if (editAll && assign) return;
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, board: { organizationId: user.organizationId } },
      select: { createdById: true, assigneeId: true },
    });
    if (!task) return;
    const detail = ['title', 'description', 'priority', 'location', 'dueDate', 'recurrence'] as const;
    if (!editAll && task.createdById !== user.userId && detail.some((k) => dto[k] !== undefined)) {
      throw new ForbiddenException('Solo puedes cambiar los datos de las tareas que creaste');
    }
    if (!assign && dto.assigneeId !== undefined) {
      const next = dto.assigneeId || null;
      if (next !== user.userId) {
        throw new ForbiddenException('No puedes asignar tareas a otras personas');
      }
      if (task.assigneeId && task.assigneeId !== user.userId) {
        throw new ForbiddenException('Esta tarea está asignada a otra persona');
      }
    }
  }

  /**
   * Equipos que puede marcar al crear una tarea.
   * Toda la empresa, o los de su departamento, o los suyos y los que creó.
   */
  async filterCreateTeamIds(user: RequestUser, teamIds: string[]): Promise<string[]> {
    if (!teamIds.length) return [];
    if (userCan(user, 'teams:read_all') || userCan(user, 'tasks:read_all')) return teamIds;
    const visible: Prisma.TeamWhereInput[] = [
      { members: { some: { userId: user.userId } } },
      { createdById: user.userId },
    ];
    if (userCan(user, 'teams:read_department') && user.departmentId) {
      visible.push({ departmentId: user.departmentId });
    }
    const teams = await this.prisma.team.findMany({
      where: { organizationId: user.organizationId, id: { in: teamIds }, OR: visible },
      select: { id: true },
    });
    return teams.map((team) => team.id);
  }

  /** ¿Puede asignar tareas a otras personas? (permiso tasks:assign) */
  canAssign(user: RequestUser): boolean {
    return userCan(user, 'tasks:assign');
  }

  /**
   * Con «Asignar tareas» y sin «Ver tareas de otras personas»:
   * solo personas de los equipos a los que pertenece. Vacío sigue siendo «para todos».
   */
  private async assertTeamAssignee(user: RequestUser, assigneeId: string | null | undefined): Promise<void> {
    if (!this.canAssign(user) || userCan(user, 'tasks:read_all')) return;
    if (!assigneeId) return;
    if (userCan(user, 'tasks:read_department')) {
      const member = await this.prisma.user.findFirst({
        where: {
          id: assigneeId,
          organizationId: user.organizationId,
          isActive: true,
          departmentId: user.departmentId ?? '__none__',
        },
        select: { id: true },
      });
      if (!member) {
        throw new ForbiddenException('Solo puedes asignar tareas a personas de tu departamento');
      }
      return;
    }
    const teamIds = user.teamIds ?? [];
    const member = await this.prisma.user.findFirst({
      where: {
        id: assigneeId,
        organizationId: user.organizationId,
        isActive: true,
        teamMembers: { some: { teamId: { in: teamIds.length ? teamIds : ['__none__'] } } },
      },
      select: { id: true },
    });
    if (!member) {
      throw new ForbiddenException('Solo puedes asignar tareas a personas de tus equipos');
    }
  }
}

function departmentTaskCap(user: RequestUser): Prisma.TaskWhereInput | undefined {
  if (!isDepartmentBoundRole(user.role)) return undefined;
  if (!user.departmentId) return { id: '__none__' };
  const departmentId = user.departmentId;
  return {
    OR: [
      { board: { project: { departmentId } } },
      { assignee: { departmentId } },
      { teams: { some: { team: { departmentId } } } },
    ],
  };
}

function andCap(
  where: Prisma.TaskWhereInput,
  cap: Prisma.TaskWhereInput | undefined,
): Prisma.TaskWhereInput {
  if (!cap) return where;
  return { AND: [where, cap] };
}

@Global()
@Module({
  providers: [TaskAccessService],
  exports: [TaskAccessService],
})
export class TaskAccessModule {}
