/** Claves de permiso canónicas (allowlist). */
export type PermissionKey =
  | 'users:read'
  | 'users:write'
  /** Crear usuarios de cualquier rol inferior. Sin él, «Gestionar operarios» solo crea operarios. */
  | 'users:assign_roles'
  /** Crear usuarios operario y cambiar los permisos de ese rol. */
  | 'users:manage_operators'
  /** Crear, editar y borrar roles por debajo del suyo. */
  | 'roles:write'
  /** Ver y editar todos los roles. Sin él, solo los que están por debajo. */
  | 'roles:read_all'
  | 'departments:read'
  /** Editar su propio departamento. No crea, no elimina y no elige otro. */
  | 'departments:write'
  /** Crear, eliminar y editar cualquier departamento, y elegir el de un proyecto, equipo o persona. */
  | 'departments:write_all'
  | 'teams:read'
  /** Ver todos los equipos de su departamento. */
  | 'teams:read_department'
  /** Ver todos los equipos de la empresa. Sin él, manda el del departamento o solo los suyos y los que crea. */
  | 'teams:read_all'
  | 'teams:write'
  | 'projects:read'
  | 'projects:write'
  | 'boards:read'
  | 'boards:write'
  | 'tasks:read'
  /** Ver las tareas de quienes están en sus equipos, además de las suyas. */
  | 'tasks:read_team'
  /** Sus tareas y las asignadas a roles estrictamente por debajo. */
  | 'tasks:read_below'
  /** Todas las tareas de su departamento: proyectos, gente y equipos de ese departamento. */
  | 'tasks:read_department'
  /** Ver tareas de otras personas (sin él: manda el del departamento, el de roles de debajo o el de equipos). */
  | 'tasks:read_all'
  | 'tasks:write'
  /** Cambiar datos (título, fecha…) de tareas que no creó. */
  | 'tasks:edit_all'
  /** Asignar a otra persona o dejar la tarea «para todos». Sin él, solo para quien la crea. */
  | 'tasks:assign'
  | 'comments:write'
  | 'attachments:write'
  | 'notifications:read'
  | 'dashboard:read'
  /** Trabajo: sus tareas y las de quienes comparten alguno de sus equipos. */
  | 'dashboard:read_team'
  /** Trabajo/panel con datos de toda la organización. */
  | 'dashboard:read_all'
  | 'reports:read'
  /** Informe de toda la empresa, por departamento. Sin él, el informe es de los equipos que puede ver. */
  | 'reports:read_all'
  | 'reports:export'
  | 'activity:read'
  /** Actividad de toda la organización (sin él: solo la de sus tareas). */
  | 'activity:read_all'
  | 'assets:read'
  | 'assets:write'
  | 'organizations:read'
  | 'organizations:write'
  /** Cifras de uso de la aplicación. No abre la gestión de la empresa. */
  | 'platform:read';

/** Códigos de los roles sembrados al crear una organización (orden jerárquico). */
export const SYSTEM_ROLE_NAMES = [
  'ADMIN',
  'IT',
  'DEPT_HEAD',
  'SUPERVISOR',
  'TEAM_LEAD',
  'WORKER',
] as const;

export type SystemRoleName = (typeof SYSTEM_ROLE_NAMES)[number];

/**
 * Rank jerárquico: menor número = más autoridad.
 * Roles personalizados no tienen rank (solo ADMIN los gestiona).
 */
export const SYSTEM_ROLE_RANK: Record<SystemRoleName, number> = {
  ADMIN: 0,
  IT: 1,
  DEPT_HEAD: 2,
  SUPERVISOR: 3,
  TEAM_LEAD: 4,
  WORKER: 5,
};

/**
 * Roles que administran accesos: crean usuarios, cambian correo/contraseña y
 * gestionan roles personalizados. IT no puede tocar al Super Admin ni a otro IT.
 */
export function isAccessManagerRole(role: string | undefined): boolean {
  return role === 'ADMIN' || role === 'IT';
}

/** Puede dar de alta operarios y editar sus permisos, pero no asignar otros roles. */
export function managesOperatorsOnly(user: {
  role: string;
  permissions?: readonly string[];
}): boolean {
  return (
    userCan(user, 'users:manage_operators') &&
    !userCan(user, 'users:assign_roles') &&
    !isAccessManagerRole(user.role)
  );
}

/** Nivel con el que se aplican las reglas: un rol propio cuenta como el de fábrica al que equivale. */
export function roleLevel(role: { name: string; level: string | null }): string {
  return role.level ?? role.name;
}

export function getRoleRank(role: string | undefined): number | null {
  if (!role || !(role in SYSTEM_ROLE_RANK)) {
    return null;
  }
  return SYSTEM_ROLE_RANK[role as SystemRoleName];
}

/** Puede gestionar a otro usuario si es el propio o el target tiene rol estrictamente inferior. */
export function canManageUserByHierarchy(
  actorRole: string,
  actorUserId: string,
  targetRole: string,
  targetUserId: string,
): boolean {
  if (actorUserId === targetUserId) {
    return true;
  }
  return canManageOtherUserByHierarchy(actorRole, targetRole);
}

/**
 * Gestión de terceros: ADMIN cualquiera; IT cualquiera salvo ADMIN/IT (incluidos roles
 * personalizados); resto solo roles de sistema estrictamente inferiores.
 */
export function canManageOtherUserByHierarchy(
  actorRole: string,
  targetRole: string,
): boolean {
  if (actorRole === 'ADMIN') {
    return true;
  }
  if (actorRole === 'IT') {
    return targetRole !== 'ADMIN' && targetRole !== 'IT';
  }
  const actorRank = getRoleRank(actorRole);
  const targetRank = getRoleRank(targetRole);
  if (actorRank == null || targetRank == null) {
    return false;
  }
  return actorRank < targetRank;
}

/** Puede asignar un rol si es estrictamente inferior al del actor (ADMIN: cualquiera). */
export function canAssignRole(actorRole: string, newRoleName: string): boolean {
  if (actorRole === 'ADMIN') {
    return true;
  }
  if (actorRole === 'IT') {
    // Cualquier rol por debajo de IT, incluidos los personalizados.
    return newRoleName !== 'ADMIN' && newRoleName !== 'IT';
  }
  const actorRank = getRoleRank(actorRole);
  const newRank = getRoleRank(newRoleName);
  if (actorRank == null || newRank == null) {
    return false;
  }
  return actorRank < newRank;
}

/** Nombres de roles de sistema con menos autoridad que este. */
export function rolesStrictlyBelow(role: string): string[] {
  const rank = getRoleRank(role);
  if (rank == null) return [];
  return (Object.keys(SYSTEM_ROLE_RANK) as SystemRoleName[]).filter(
    (name) => SYSTEM_ROLE_RANK[name] > rank,
  );
}

/** Sin «Ver todos los roles», solo los que están estrictamente por debajo. El super admin solo lo ve el propio super admin. */
export function canSeeRole(
  actor: { role: string; permissions?: readonly string[] },
  roleName: string,
): boolean {
  if (roleName === 'ADMIN') return actor.role === 'ADMIN';
  if (userCan(actor, 'roles:read_all')) return true;
  return canAssignRole(actor.role, roleName);
}

export const ALL_PERMISSIONS: PermissionKey[] = [
  'users:read',
  'users:write',
  'users:assign_roles',
  'users:manage_operators',
  'roles:write',
  'roles:read_all',
  'departments:read',
  'departments:write',
  'departments:write_all',
  'teams:read',
  'teams:read_department',
  'teams:read_all',
  'teams:write',
  'projects:read',
  'projects:write',
  'boards:read',
  'boards:write',
  'tasks:read',
  'tasks:read_team',
  'tasks:read_below',
  'tasks:read_department',
  'tasks:read_all',
  'tasks:write',
  'tasks:edit_all',
  'tasks:assign',
  'comments:write',
  'attachments:write',
  'notifications:read',
  'dashboard:read',
  'dashboard:read_team',
  'dashboard:read_all',
  'reports:read',
  'reports:read_all',
  'reports:export',
  'activity:read',
  'activity:read_all',
  'assets:read',
  'assets:write',
  'organizations:read',
  'organizations:write',
  'platform:read',
];

const PERM_SET = new Set<string>(ALL_PERMISSIONS);

/** Permisos por defecto de cada rol de sistema (seed / bootstrap). */
export const SYSTEM_ROLE_PERMISSIONS: Record<SystemRoleName, PermissionKey[]> = {
  /** Super Admin: solo las cifras de la aplicación. No gestiona la empresa. */
  ADMIN: ['platform:read'],
  /**
   * IT: control informático. Usuarios y accesos, roles personalizados, departamentos,
   * ajustes de la organización y auditoría. No ve equipos, inventario, tareas,
   * proyectos ni reportes.
   */
  IT: [
    'users:read',
    'users:write',
    'users:assign_roles',
    'roles:write',
    'roles:read_all',
    'departments:read',
    'departments:write',
    'departments:write_all',
    'notifications:read',
    'activity:read',
    'activity:read_all',
    'organizations:read',
    'organizations:write',
  ],
  /** Jefe de departamento: gestiona su depto y todos sus equipos. */
  DEPT_HEAD: [
    'users:read',
    'users:write',
    'users:assign_roles',
    'roles:write',
    'users:manage_operators',
    'departments:read',
    'departments:write',
    'teams:read',
    'teams:read_department',
    'teams:write',
    'projects:read',
    'projects:write',
    'boards:read',
    'boards:write',
    'tasks:read',
    'tasks:read_department',
    'tasks:write',
    'tasks:edit_all',
    'tasks:assign',
    'comments:write',
    'attachments:write',
    'notifications:read',
    'dashboard:read',
    'dashboard:read_all',
    'reports:read',
    'reports:read_all',
    'reports:export',
    'activity:read',
    'activity:read_all',
    'assets:read',
    'assets:write',
    'organizations:read',
  ],
  /** Supervisor: ve los equipos de su departamento y puede gestionarlos. */
  SUPERVISOR: [
    'users:read',
    'users:write',
    'users:assign_roles',
    'roles:write',
    'teams:read',
    'teams:read_department',
    'teams:write',
    'projects:read',
    'boards:read',
    'boards:write',
    'tasks:read',
    'tasks:read_below',
    'tasks:write',
    'tasks:edit_all',
    'tasks:assign',
    'comments:write',
    'attachments:write',
    'notifications:read',
    'dashboard:read',
    'dashboard:read_team',
    'reports:read',
    'activity:read',
    'activity:read_all',
    'assets:read',
    'assets:write',
    'organizations:read',
  ],
  /** Jefe de equipo: en Trabajo y en el listado ve lo suyo y lo de sus equipos. Puede crear proyectos. Puede estar en uno o en varios equipos. */
  TEAM_LEAD: [
    'users:read',
    'users:write',
    'users:assign_roles',
    'roles:write',
    'teams:read',
    'teams:write',
    'projects:read',
    'projects:write',
    'boards:read',
    'boards:write',
    'tasks:read',
    'tasks:read_team',
    'tasks:write',
    'tasks:edit_all',
    'tasks:assign',
    'comments:write',
    'attachments:write',
    'notifications:read',
    'dashboard:read',
    'dashboard:read_team',
    'activity:read',
    'activity:read_all',
    'assets:read',
    'assets:write',
    'organizations:read',
  ],
  /** Operario: sus tareas y las «para todos»; activos solo lectura. Sin «Ver departamentos» ni «Ver equipos». */
  WORKER: [
    'projects:read',
    'boards:read',
    'tasks:read',
    'tasks:write',
    'comments:write',
    'attachments:write',
    'notifications:read',
    'dashboard:read',
    'activity:read',
    'assets:read',
    'organizations:read',
  ],
};

/** @deprecated Usar SYSTEM_ROLE_PERMISSIONS; se mantiene por compatibilidad con clientes. */
export const ROLE_PERMISSIONS = SYSTEM_ROLE_PERMISSIONS;

export function isPermissionKey(value: string): value is PermissionKey {
  return PERM_SET.has(value);
}

export function sanitizePermissions(input: string[] | undefined): PermissionKey[] {
  if (!input?.length) return [];
  const unique = new Set<PermissionKey>();
  for (const p of input) {
    if (isPermissionKey(p)) unique.add(p);
  }
  return [...unique];
}

export function hasPermission(
  permissions: readonly string[] | undefined,
  permission: PermissionKey,
): boolean {
  return permissions?.includes(permission) ?? false;
}

/**
 * ¿El usuario tiene este permiso? Manda lo guardado en su rol (tabla de Permisos).
 * Solo si el rol no tiene ningún permiso guardado se usan los de fábrica por nombre.
 */
export function userCan(
  user: { role: string; permissions?: readonly string[] },
  permission: PermissionKey,
): boolean {
  if (user.permissions && user.permissions.length > 0) {
    return user.permissions.includes(permission);
  }
  return roleHasPermission(user.role, permission);
}

/** Fallback por nombre de rol de sistema (p. ej. JWT antiguo sin permissions en DB). */
export function roleHasPermission(
  role: string | undefined,
  permission: PermissionKey,
): boolean {
  if (!role || !(role in SYSTEM_ROLE_PERMISSIONS)) {
    return false;
  }
  return SYSTEM_ROLE_PERMISSIONS[role as SystemRoleName].includes(permission);
}
