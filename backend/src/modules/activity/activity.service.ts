import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { isDepartmentBoundRole } from '../../core/security/role-chain';
import { canManageOtherUserByHierarchy, roleLevel } from '../../core/security/role-permissions';
import type { RequestUser } from '../../core/strategies/jwt.strategy';

export const DASHBOARD_RECENT_ACTIVITY_LIMIT = 10;
export const ACTIVITY_FEED_LIMIT = 50;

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
      },
    });
    return users.filter((u) => {
      const level = roleLevel(u.role);
      return level !== 'ADMIN' && level !== actor.role && canManageOtherUserByHierarchy(actor.role, level);
    });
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
