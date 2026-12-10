/** Espejo del catálogo de permisos del backend (`role-permissions.ts`). */
export const ALL_PERMISSIONS = [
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
] as const;

export type PermissionKey = (typeof ALL_PERMISSIONS)[number];

/** Permisos por defecto de roles de sistema (fallback / documentación). */
export const ROLE_PERMISSIONS = {
  ADMIN: ['platform:read'],
  /** Control informático: usuarios y accesos, departamentos, organización y auditoría. No ve equipos ni inventario. */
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
} as const;

export type RoleNameKey = keyof typeof ROLE_PERMISSIONS;

type LeveledRole = { name?: string; level?: string | null } | null | undefined;

/** Nivel en la cadena de mando: un rol propio cuenta como el de fábrica al que equivale. */
export function roleLevel(role: LeveledRole): string | undefined {
  return role?.level ?? role?.name;
}

/** Niveles que puede tener un rol creado por la empresa, de mayor a menor. */
export const ROLE_LEVELS = ['DEPT_HEAD', 'SUPERVISOR', 'TEAM_LEAD', 'WORKER'] as const;

/** Rank: menor número = más autoridad. Roles personalizados no tienen rank. */
export const SYSTEM_ROLE_RANK: Record<RoleNameKey, number> = {
  ADMIN: 0,
  IT: 1,
  DEPT_HEAD: 2,
  SUPERVISOR: 3,
  TEAM_LEAD: 4,
  WORKER: 5,
};

/** Super Admin o IT: crean usuarios, cambian correo/contraseña y gestionan roles personalizados. */
export function isAccessManagerRole(role: string | undefined): boolean {
  return role === 'ADMIN' || role === 'IT';
}

/** Primera página a la que puede entrar el usuario (IT no tiene Panel: va a Usuarios). */
export function homePathFor(user: PermissionBearer): string {
  if (userHasPermission(user, 'platform:read')) return '/stats';
  if (userHasPermission(user, 'dashboard:read')) return '/dashboard';
  if (userHasPermission(user, 'users:read')) return '/users';
  return '/profile';
}

export function getRoleRank(role: string | undefined): number | null {
  if (!role || !(role in SYSTEM_ROLE_RANK)) {
    return null;
  }
  return SYSTEM_ROLE_RANK[role as RoleNameKey];
}

export function canManageOtherUserByHierarchy(
  actorRole: string | undefined,
  targetRole: string | undefined,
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

/** Editar: propio usuario o rol estrictamente inferior. */
export function canEditUserByHierarchy(
  actor: { id?: string; role?: LeveledRole } | null | undefined,
  target: { id: string; role?: LeveledRole },
): boolean {
  if (!actor?.id || !actor.role?.name) {
    return false;
  }
  if (actor.id === target.id) {
    return true;
  }
  return canManageOtherUserByHierarchy(roleLevel(actor.role), roleLevel(target.role));
}

/** Eliminar: solo roles inferiores (nunca a sí mismo). */
export function canDeleteUserByHierarchy(
  actor: { id?: string; role?: LeveledRole } | null | undefined,
  target: { id: string; role?: LeveledRole },
): boolean {
  if (!actor?.id || !actor.role?.name) {
    return false;
  }
  if (actor.id === target.id) {
    return false;
  }
  return canManageOtherUserByHierarchy(roleLevel(actor.role), roleLevel(target.role));
}

/** Asignar rol: ADMIN cualquiera; resto solo roles de sistema inferiores. */
export function canAssignRoleByHierarchy(
  actorRole: string | undefined,
  newRoleName: string | undefined,
): boolean {
  if (actorRole === 'ADMIN') {
    return true;
  }
  if (actorRole === 'IT') {
    return newRoleName !== 'ADMIN' && newRoleName !== 'IT';
  }
  const actorRank = getRoleRank(actorRole);
  const newRank = getRoleRank(newRoleName);
  if (actorRank == null || newRank == null) {
    return false;
  }
  return actorRank < newRank;
}

type PermissionBearer = {
  role?: {
    name?: string;
    permissions?: string[];
  } | null;
} | null | undefined;

/** Preferir permisos del rol en sesión; fallback al mapa de roles de sistema. */
export function userHasPermission(
  user: PermissionBearer,
  permission: string,
): boolean {
  const perms = user?.role?.permissions;
  if (Array.isArray(perms) && perms.length > 0) {
    return perms.includes(permission);
  }
  return roleHasPermission(user?.role?.name, permission);
}

export function roleHasPermission(
  role: RoleNameKey | string | undefined,
  permission: string,
): boolean {
  if (!role || !(role in ROLE_PERMISSIONS)) {
    return false;
  }
  return (ROLE_PERMISSIONS[role as RoleNameKey] as readonly string[]).includes(permission);
}
