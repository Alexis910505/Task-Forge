import { Injectable } from '@nestjs/common';
import { Prisma, TaskStatus } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { resolveAccessScope, taskScopeWhere } from '../../core/security/access-scope';
import { isDepartmentBoundRole } from '../../core/security/role-chain';
import { canManageOtherUserByHierarchy, roleLevel, userCan } from '../../core/security/role-permissions';
import type { RequestUser } from '../../core/strategies/jwt.strategy';

export const DASHBOARD_RECENT_ACTIVITY_LIMIT = 10;
export const ACTIVITY_FEED_LIMIT = 50;
/** Tareas que se listan por persona en Actividad; el número total va aparte. */
const PERSON_TASKS_LIMIT = 10;

type PersonTasks = {
  pending: number;
  overdue: number;
  items: { id: string; title: string; status: TaskStatus; dueDate: Date | null }[];
};

@Injectable()
export class ActivityService {
  constructor(private readonly prisma: PrismaService) {}

  log(
    userId: string | undefined,
    taskId: string | undefined,
    action: string,
    metadata?: Record<string, unknown>,
    organizationId?: string | null,
  ) {
    return this.prisma.activityLog.create({
      data: {
        userId: userId ?? null,
        taskId: taskId ?? null,
        action,
        metadata: metadata ? (metadata as Prisma.InputJsonValue) : undefined,
        organizationId: organizationId ?? undefined,
      },
    });
  }

  /** Solo roles por debajo del propio y, en la cadena de mando, solo de su departamento. */
  async findConnections(actor: RequestUser) {
    const users = await this.prisma.user.findMany({
      where: {
        organizationId: actor.organizationId,
        isActive: true,
        id: { not: actor.userId },
        ...(isDepartmentBoundRole(actor.role) ? { departmentId: actor.departmentId ?? '__none__' } : {}),
      },
      orderBy: [{ lastSeenAt: { sort: 'desc', nulls: 'last' } }, { firstName: 'asc' }],
      select: {
        id: true,
        firstName: true,
        lastName: true,
        lastSeenAt: true,
        role: { select: { name: true, level: true } },
        teamMembers: { select: { teamId: true } },
      },
    });
    const below = users.filter((u) => {
      const level = roleLevel(u.role);
      return level !== 'ADMIN' && level !== actor.role && canManageOtherUserByHierarchy(actor.role, level);
    });
    const tasks = await this.openTasksByPerson(actor, below);
    return below.map(({ teamMembers: _teams, ...u }) => ({ ...u, tasks: tasks.get(u.id) ?? null }));
  }

  /**
   * Tareas abiertas de cada persona, solo las que quien mira puede ver. Cuenta como Trabajo: sin
   * subtareas. Si no puede ver las tareas de alguien, esa persona no sale en el mapa: un 0 engañaría.
   */
  private async openTasksByPerson(
    actor: RequestUser,
    people: { id: string; teamMembers: { teamId: string }[] }[],
  ): Promise<Map<string, PersonTasks>> {
    const result = new Map<string, PersonTasks>();
    if (!userCan(actor, 'tasks:read')) return result;
    const scope = await resolveAccessScope(this.prisma, actor.userId, actor.organizationId, actor.role);
    if (scope.selfOnly) return result;
    const visible = scope.teamTasks
      ? people.filter((p) => p.teamMembers.some((m) => scope.teamIds.includes(m.teamId)))
      : people;
    for (const p of visible) result.set(p.id, { pending: 0, overdue: 0, items: [] });
    if (!result.size) return result;

    const ids = [...result.keys()];
    const scopeWhere = taskScopeWhere(scope);
    const tasks = await this.prisma.task.findMany({
      where: {
        AND: [
          {
            board: { organizationId: actor.organizationId },
            parentTaskId: null,
            status: { not: TaskStatus.COMPLETED },
          },
          {
            OR: [
              { assigneeId: { in: ids } },
              { teams: { some: { members: { some: { userId: { in: ids } } } } } },
            ],
          },
          ...(scopeWhere ? [scopeWhere] : []),
        ],
      },
      orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
      select: {
        id: true,
        title: true,
        status: true,
        dueDate: true,
        assigneeId: true,
        teams: { select: { members: { select: { userId: true } } } },
      },
    });
    const now = new Date();
    for (const { assigneeId, teams, ...task } of tasks) {
      const owners = new Set([assigneeId, ...teams.flatMap((t) => t.members.map((m) => m.userId))]);
      for (const owner of owners) {
        const entry = owner ? result.get(owner) : undefined;
        if (!entry) continue;
        entry.pending += 1;
        if (task.dueDate && task.dueDate < now) entry.overdue += 1;
        if (entry.items.length < PERSON_TASKS_LIMIT) entry.items.push(task);
      }
    }
    return result;
  }

  findForTask(organizationId: string, taskId: string) {
    return this.prisma.activityLog.findMany({
      where: {
        taskId,
        task: { board: { organizationId } },
      },
      orderBy: { createdAt: 'desc' },
      include: { user: { select: { id: true, email: true, firstName: true, lastName: true } } },
    });
  }

  /** Timeline cronológico (más antiguo primero), para UI estilo GitHub. */
  findTaskTimeline(organizationId: string, taskId: string) {
    return this.prisma.activityLog.findMany({
      where: {
        taskId,
        task: { board: { organizationId } },
      },
      orderBy: { createdAt: 'asc' },
      include: { user: { select: { id: true, email: true, firstName: true, lastName: true } } },
    });
  }

  findRecent(organizationId: string, organizationLimit = 50) {
    return this.findRecentForOrganization(organizationId, organizationLimit);
  }

  /** Incluye registros con organizationId o tareas de la org (datos históricos sin org en el log). */
  findRecentForOrganization(
    organizationId: string,
    limit = 50,
    since?: Date,
    /** Acotar a lo que ve el usuario: sus propias acciones o actividad de tareas visibles. */
    restrict?: { userId: string; taskWhere: Prisma.TaskWhereInput },
  ) {
    return this.prisma.activityLog.findMany({
      where: {
        AND: [
          {
            OR: [
              { organizationId },
              { task: { board: { organizationId } } },
            ],
          },
          ...(since ? [{ createdAt: { gte: since } }] : []),
          ...(restrict
            ? [{ OR: [{ userId: restrict.userId }, { task: restrict.taskWhere }] }]
            : []),
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        user: { select: { id: true, email: true, firstName: true, lastName: true } },
        task: { select: { id: true, title: true, boardId: true } },
      },
    });
  }
}
