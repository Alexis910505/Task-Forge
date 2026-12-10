import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { rolesStrictlyBelow, userCan } from './role-permissions';
import { effectivePermissions, isDepartmentBoundRole } from './role-chain';

export type AccessScope = {
  userId: string;
  organizationId: string;
  role: string;
  /** Sin tasks:read_all, tasks:read_department, tasks:read_below ni tasks:read_team: solo sus tareas, las «para todos» y las que creó. */
  selfOnly: boolean;
  /** tasks:read_department y no tasks:read_all: todas las tareas de su departamento. */
  departmentTasks: boolean;
  /** tasks:read_below y no tasks:read_all ni tasks:read_department: él y los roles por debajo. */
  belowTasks: boolean;
  /** tasks:read_team y no tasks:read_all ni tasks:read_below: él y quienes están en sus equipos. */
  teamTasks: boolean;
  /** teams:read_all: todos los equipos de la empresa. */
  teamsReadAll: boolean;
  /** teams:read_department y no teams:read_all: todos los equipos de su departamento. */
  teamsReadDepartment: boolean;
  /** departments:write_all: cualquier departamento. Sin él, «Gestionar departamentos» es solo el suyo. */
  departmentsWriteAll: boolean;
  /** departments:write y no departments:write_all: solo gestiona su departamento. */
  ownDepartment: boolean;
  /** Jefe de departamento hacia abajo: no ve nada de otros departamentos. */
  departmentBound: boolean;
  /** Sin filtro: ADMIN (u otros roles no acotados). */
  unrestricted: boolean;
  departmentId: string | null;
  teamIds: string[];
};

/** Roles con alcance limitado a su departamento / equipos. */
export function isScopedLeadRole(role: string): boolean {
  return role === 'DEPT_HEAD' || role === 'SUPERVISOR' || role === 'TEAM_LEAD';
}

/** Roles acotados por lista de equipos (no por departamento completo). */
export function isTeamScopedRole(role: string): boolean {
  return role === 'SUPERVISOR' || role === 'TEAM_LEAD';
}

export async function resolveAccessScope(
  prisma: PrismaService,
  userId: string,
  organizationId: string,
  role: string,
): Promise<AccessScope> {
  const user = await prisma.user.findFirst({
    where: { id: userId, organizationId },
    select: {
      departmentId: true,
      teamMembers: { select: { teamId: true } },
      role: { select: { permissions: true } },
    },
  });
  const permissions = await effectivePermissions(
    prisma,
    organizationId,
    role,
    user?.role.permissions ?? [],
  );

  const departmentId = user?.departmentId ?? null;
  const teamIds = user?.teamMembers.map((m) => m.teamId) ?? [];
  // Lo decide la tabla de Permisos del rol. «Ver tareas de otras personas» gana a «Ver las tareas de sus equipos».
  const seeAllTasks = userCan({ role, permissions }, 'tasks:read_all');
  const departmentTasks = !seeAllTasks && userCan({ role, permissions }, 'tasks:read_department');
  const belowTasks =
    !seeAllTasks && !departmentTasks && userCan({ role, permissions }, 'tasks:read_below');
  const teamTasks =
    !seeAllTasks && !departmentTasks && !belowTasks && userCan({ role, permissions }, 'tasks:read_team');
  const teamsReadAll = userCan({ role, permissions }, 'teams:read_all');
  const teamsReadDepartment =
    !teamsReadAll && userCan({ role, permissions }, 'teams:read_department');
  const departmentsWriteAll = userCan({ role, permissions }, 'departments:write_all');
  const ownDepartment =
    !departmentsWriteAll && userCan({ role, permissions }, 'departments:write');
  const departmentBound = isDepartmentBoundRole(role);

  return {
    userId,
    organizationId,
    role,
    selfOnly: !seeAllTasks && !departmentTasks && !belowTasks && !teamTasks,
    departmentTasks,
    belowTasks,
    teamTasks,
    teamsReadAll,
    teamsReadDepartment,
    departmentsWriteAll,
    ownDepartment,
    departmentBound,
    // Estructura (departamentos, equipos, proyectos): no depende de ver tareas ajenas.
    unrestricted: role === 'ADMIN' || !isScopedLeadRole(role),
    departmentId,
    teamIds,
  };
}

export function assertCanAccessDepartment(scope: AccessScope, departmentId: string) {
  if (scope.unrestricted) return;
  if (scope.role === 'DEPT_HEAD' && scope.departmentId === departmentId) return;
  throw new ForbiddenException('No tienes acceso a este departamento');
}

export function assertCanCreateDepartment(scope: AccessScope) {
  if (scope.unrestricted) return;
  throw new ForbiddenException('Solo un administrador puede crear departamentos');
}

export function assertCanManageDepartment(scope: AccessScope, departmentId: string) {
  if (scope.unrestricted) return;
  if (scope.role === 'DEPT_HEAD' && scope.departmentId === departmentId) return;
  throw new ForbiddenException('Solo el jefe de ese departamento puede gestionarlo');
}

export function assertCanAccessTeam(
  scope: AccessScope,
  team: { id: string; departmentId: string | null; createdById?: string | null },
) {
  if (scope.teamsReadAll) return;
  if (
    scope.teamsReadDepartment &&
    scope.departmentId &&
    team.departmentId === scope.departmentId
  ) {
    return;
  }
  if (scope.teamIds.includes(team.id)) return;
  if (team.createdById && team.createdById === scope.userId) return;
  throw new ForbiddenException('No tienes acceso a este equipo');
}

/** TEAM_LEAD no crea/elimina equipos; solo gestiona los suyos. DEPT_HEAD crea dentro de su depto. */
export function assertCanCreateTeam(scope: AccessScope, departmentId: string | null | undefined) {
  if (scope.unrestricted) return;
  if (scope.role === 'DEPT_HEAD' && departmentId && departmentId === scope.departmentId) return;
  throw new ForbiddenException(
    'Solo el jefe de departamento puede crear equipos en su departamento',
  );
}

export function assertCanDeleteTeam(
  scope: AccessScope,
  team: { id: string; departmentId: string | null },
) {
  if (scope.unrestricted) return;
  if (scope.role === 'DEPT_HEAD' && team.departmentId && team.departmentId === scope.departmentId) {
    return;
  }
  throw new ForbiddenException('No puedes eliminar este equipo');
}

export function departmentListWhere(scope: AccessScope): Prisma.DepartmentWhereInput {
  if (scope.departmentBound) {
    if (!scope.departmentId) return { organizationId: scope.organizationId, id: '__none__' };
    return { organizationId: scope.organizationId, id: scope.departmentId };
  }
  if (scope.departmentsWriteAll) return { organizationId: scope.organizationId };
  if (scope.departmentId) {
    return { organizationId: scope.organizationId, id: scope.departmentId };
  }
  return { organizationId: scope.organizationId, id: '__none__' };
}

export function teamListWhere(scope: AccessScope): Prisma.TeamWhereInput {
  if (scope.departmentBound && !scope.departmentId) {
    return { organizationId: scope.organizationId, id: '__none__' };
  }
  if (scope.teamsReadAll && scope.departmentBound && scope.departmentId) {
    return { organizationId: scope.organizationId, departmentId: scope.departmentId };
  }
  if (scope.teamsReadAll) return { organizationId: scope.organizationId };
  const visible: Prisma.TeamWhereInput[] = [
    { members: { some: { userId: scope.userId } } },
    { createdById: scope.userId },
  ];
  if ((scope.teamsReadDepartment || scope.departmentBound) && scope.departmentId) {
    visible.push({ departmentId: scope.departmentId });
  }
  const where: Prisma.TeamWhereInput = { organizationId: scope.organizationId, OR: visible };
  if (scope.departmentBound && scope.departmentId) {
    return { AND: [where, { departmentId: scope.departmentId }] };
  }
  return where;
}

export function projectListWhere(scope: AccessScope): Prisma.ProjectWhereInput {
  if ((scope.departmentBound || scope.ownDepartment) && scope.departmentId) {
    return { organizationId: scope.organizationId, departmentId: scope.departmentId };
  }
  if (scope.departmentBound) {
    return { organizationId: scope.organizationId, id: '__none__' };
  }
  return { organizationId: scope.organizationId };
}

/** Tareas que son del departamento: el proyecto, la persona o el equipo. */
export function departmentConcernWhere(scope: AccessScope): Prisma.TaskWhereInput | undefined {
  if (!scope.departmentBound) return undefined;
  if (!scope.departmentId) return { id: '__none__' };
  const departmentId = scope.departmentId;
  return {
    OR: [
      { board: { project: { departmentId } } },
      { assignee: { departmentId } },
      { teams: { some: { team: { departmentId } } } },
    ],
  };
}

/** Todas las de su departamento: el proyecto, la persona asignada o el equipo. */
function departmentTasksWhere(scope: AccessScope): Prisma.TaskWhereInput {
  const own: Prisma.TaskWhereInput[] = [
    { assigneeId: scope.userId },
    { createdById: scope.userId },
  ];
  if (!scope.departmentId) return { OR: own };
  const departmentId = scope.departmentId;
  return {
    OR: [
      ...own,
      { board: { project: { departmentId } } },
      { assignee: { departmentId } },
      { teams: { some: { team: { departmentId } } } },
    ],
  };
}

/** Él y los miembros de sus equipos (uno o varios). Sin equipos, solo las suyas. */
function teamTasksWhere(scope: AccessScope): Prisma.TaskWhereInput {
  const own: Prisma.TaskWhereInput = { assigneeId: scope.userId };
  if (!scope.teamIds.length) return own;
    return {
    OR: [
      own,
      { teams: { some: { teamId: { in: scope.teamIds } } } },
      { assignee: { teamMembers: { some: { teamId: { in: scope.teamIds } } } } },
      {
        AND: [
          { assigneeId: null, teams: { none: {} } },
          {
            board: {
              project: { department: { teams: { some: { id: { in: scope.teamIds } } } } },
            },
          },
        ],
      },
    ],
  };
}

/** Él y las tareas asignadas a roles estrictamente por debajo. */
function belowTasksWhere(scope: AccessScope): Prisma.TaskWhereInput {
  const below = rolesStrictlyBelow(scope.role);
  const own: Prisma.TaskWhereInput = { assigneeId: scope.userId };
  if (!below.length) return own;
  return {
    OR: [
      own,
      { assignee: { role: { level: { in: below } } } },
      {
        teams: {
          some: {
            team: { members: { some: { user: { role: { level: { in: below } } } } } },
          },
        },
      },
    ],
  };
}

function taskScopeWhereUncapped(scope: AccessScope): Prisma.TaskWhereInput | undefined {
  if (scope.departmentTasks) return departmentTasksWhere(scope);
  if (scope.belowTasks) return belowTasksWhere(scope);
  if (!scope.selfOnly && !scope.teamTasks) return undefined;

  if (scope.teamTasks) {
    return teamTasksWhere(scope);
  }

  if (scope.selfOnly) {
    // Suyas, «para todos» y las que creó; las subtareas siguen a su tarea padre.
    const mine: Prisma.TaskWhereInput[] = [
      { assigneeId: scope.userId },
      { assigneeId: null, teams: { none: {} } },
      { createdById: scope.userId },
    ];
    return {
      OR: [
        { assigneeId: scope.userId },
        { parentTaskId: null, OR: mine },
        { parentTask: { OR: mine } },
        {
          teams: {
            some: {
              OR: [
                { scope: 'ALL', team: { members: { some: { userId: scope.userId } } } },
                { members: { some: { userId: scope.userId } } },
                {
                  team: {
                    members: {
                      some: { userId: scope.userId, user: { role: { level: 'TEAM_LEAD' } } },
                    },
                  },
                },
              ],
            },
          },
        },
      ],
    };
  }

  return undefined;
}

export function taskScopeWhere(scope: AccessScope): Prisma.TaskWhereInput | undefined {
  const inner = taskScopeWhereUncapped(scope);
  const cap = departmentConcernWhere(scope);
  if (!cap) return inner;
  if (!inner) return cap;
  return { AND: [inner, cap] };
}

export async function assertCanAccessTask(
  prisma: PrismaService,
  scope: AccessScope,
  taskId: string,
) {
  const extra = taskScopeWhere(scope);
  if (!extra) return;
  const found = await prisma.task.findFirst({
    where: {
      id: taskId,
      board: { organizationId: scope.organizationId },
      ...(extra ?? {}),
    },
    select: { id: true },
  });
  if (!found) {
    throw new ForbiddenException('No tienes acceso a esta tarea');
  }
}
