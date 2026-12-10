import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { TaskStatus } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  assertCanAccessTeam,
  resolveAccessScope,
  teamListWhere,
} from '../../core/security/access-scope';
import { userCan } from '../../core/security/role-permissions';
import type { RequestUser } from '../../core/strategies/jwt.strategy';
import { WorkspaceAlertsService } from '../workspace/workspace-alerts.service';
import { CreateTeamDto } from './dto/create-team.dto';
import { roleLevel } from '../../core/security/role-permissions';

@Injectable()
export class TeamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: WorkspaceAlertsService,
  ) {}

  private async assertUniqueName(organizationId: string, name: string, exceptId?: string) {
    const clash = await this.prisma.team.findFirst({
      where: {
        organizationId,
        name: { equals: name.trim(), mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (clash) throw new ConflictException('Ya hay un equipo con ese nombre');
  }

  private scope(user: RequestUser) {
    return resolveAccessScope(this.prisma, user.userId, user.organizationId, user.role);
  }

  /** Solo los equipos del usuario. No requiere «Ver equipos». */
  async findMine(user: RequestUser) {
    const teams = await this.prisma.team.findMany({
      where: {
        organizationId: user.organizationId,
        members: { some: { userId: user.userId } },
      },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, departmentId: true },
    });
    return teams.map((team) => ({
      id: team.id,
      name: team.name,
      departmentId: team.departmentId,
      members: [{ user: { id: user.userId } }],
    }));
  }

  async findAll(user: RequestUser) {
    const scope = await this.scope(user);
    const teams = await this.prisma.team.findMany({
      where: teamListWhere(scope),
      orderBy: { name: 'asc' },
      include: {
        department: { select: { id: true, name: true } },
        members: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                firstName: true,
                lastName: true,
                role: { select: { name: true, level: true } },
              },
            },
          },
        },
      },
    });

    return Promise.all(
      teams.map(async (team) => {
        const memberIds = team.members.map((m) => m.user.id);
        const activeTasks =
          memberIds.length > 0
            ? await this.prisma.task.count({
                where: {
                  status: { not: TaskStatus.COMPLETED },
                  assigneeId: { in: memberIds },
                  board: { organizationId: user.organizationId },
                },
              })
            : 0;

        const visibleMembers =
          user.role === 'ADMIN'
            ? team.members
            : team.members.filter((m) => m.user.role.name !== 'ADMIN');
        const leadUser =
          visibleMembers.find((m) => roleLevel(m.user.role) === 'TEAM_LEAD')?.user ??
          visibleMembers.find((m) => roleLevel(m.user.role) === 'SUPERVISOR')?.user ??
          visibleMembers.find((m) => roleLevel(m.user.role) === 'DEPT_HEAD')?.user ??
          (user.role === 'ADMIN'
            ? team.members.find((m) => m.user.role.name === 'ADMIN')?.user
            : undefined) ??
          visibleMembers[0]?.user ??
          null;

        return {
          id: team.id,
          name: team.name,
          department: team.department,
          memberCount: visibleMembers.length,
          activeTasks,
          lead: leadUser
            ? {
                id: leadUser.id,
                firstName: leadUser.firstName,
                lastName: leadUser.lastName,
                email: leadUser.email,
              }
            : null,
          members: visibleMembers.map((m) => ({
            id: m.id,
            user: {
              id: m.user.id,
              email: m.user.email,
              firstName: m.user.firstName,
              lastName: m.user.lastName,
              role: m.user.role.name,
            },
          })),
        };
      }),
    );
  }

  async create(user: RequestUser, dto: CreateTeamDto) {
    let departmentId = await this.resolveDepartmentId(user.organizationId, dto.departmentId);
    if (!userCan(user, 'departments:write_all')) {
      if (!user.departmentId) {
        throw new ForbiddenException('No tienes un departamento para crear el equipo');
      }
      departmentId = user.departmentId;
    }
    await this.assertUniqueName(user.organizationId, dto.name);
    const team = await this.prisma.team.create({
      data: {
        name: dto.name.trim(),
        organizationId: user.organizationId,
        departmentId,
        createdById: user.userId,
      },
      include: {
        department: { select: { id: true, name: true } },
        members: true,
      },
    });
    return {
      id: team.id,
      name: team.name,
      department: team.department,
      memberCount: team.members.length,
      activeTasks: 0,
      lead: null,
      members: [],
    };
  }

  async update(user: RequestUser, id: string, dto: Partial<CreateTeamDto>) {
    const scope = await this.scope(user);
    const team = await this.ensureTeam(user.organizationId, id);
    assertCanAccessTeam(scope, team);

    if (
      dto.departmentId !== undefined &&
      (dto.departmentId || null) !== team.departmentId &&
      !userCan(user, 'departments:write_all')
    ) {
      throw new ConflictException('No puedes cambiar el departamento del equipo');
    }

    const departmentId =
      dto.departmentId !== undefined
        ? await this.resolveDepartmentId(user.organizationId, dto.departmentId || null)
        : undefined;

    if (dto.name !== undefined) await this.assertUniqueName(user.organizationId, dto.name, id);

    await this.prisma.team.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(departmentId !== undefined ? { departmentId } : {}),
      },
    });
    const rows = await this.findAll(user);
    return rows.find((t) => t.id === id);
  }

  async remove(user: RequestUser, id: string) {
    const scope = await this.scope(user);
    const team = await this.ensureTeam(user.organizationId, id);
    assertCanAccessTeam(scope, team);
    await this.prisma.team.delete({ where: { id } });
    return { deleted: true };
  }

  async addMember(user: RequestUser, teamId: string, userId: string) {
    const scope = await this.scope(user);
    const team = await this.ensureTeam(user.organizationId, teamId);
    assertCanAccessTeam(scope, team);
    const member = await this.prisma.user.findFirst({
      where: { id: userId, organizationId: user.organizationId },
    });
    if (!member) {
      throw new NotFoundException('Usuario no encontrado en la organización');
    }
    if (!userCan(user, 'departments:write_all') && team.departmentId && member.departmentId !== team.departmentId) {
      throw new ForbiddenException('Solo puedes añadir personas del mismo departamento');
    }
    try {
      const created = await this.prisma.teamMember.create({
        data: { teamId, userId },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              role: { select: { name: true, level: true } },
            },
          },
        },
      });
      const person = `${created.user.firstName} ${created.user.lastName}`.trim();
      void this.alerts.deploymentChanged({
        organizationId: user.organizationId,
        actorUserId: user.userId,
        personName: person,
        change: `entró en el equipo ${team.name}`,
      });
      return created;
    } catch {
      throw new ConflictException('El usuario ya pertenece a este equipo');
    }
  }

  async removeMember(user: RequestUser, teamId: string, userId: string) {
    const scope = await this.scope(user);
    const team = await this.ensureTeam(user.organizationId, teamId);
    assertCanAccessTeam(scope, team);
    const member = await this.prisma.user.findFirst({
      where: { id: userId, organizationId: user.organizationId },
      select: { firstName: true, lastName: true },
    });
    await this.prisma.teamMember.deleteMany({ where: { teamId, userId } });
    if (member) {
      const person = `${member.firstName} ${member.lastName}`.trim();
      void this.alerts.deploymentChanged({
        organizationId: user.organizationId,
        actorUserId: user.userId,
        personName: person,
        change: `salió del equipo ${team.name}`,
      });
    }
    return { deleted: true };
  }

  private async resolveDepartmentId(
    organizationId: string,
    departmentId?: string | null,
  ): Promise<string | null> {
    if (!departmentId) {
      return null;
    }
    const d = await this.prisma.department.findFirst({
      where: { id: departmentId, organizationId },
    });
    if (!d) {
      throw new NotFoundException('Departamento no encontrado');
    }
    return d.id;
  }

  private async ensureTeam(organizationId: string, id: string) {
    const t = await this.prisma.team.findFirst({ where: { id, organizationId } });
    if (!t) {
      throw new NotFoundException();
    }
    return t;
  }
}
