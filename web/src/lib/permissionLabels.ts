import type { TFunction } from 'i18next';
import { ALL_PERMISSIONS } from '@/lib/rolePermissions';

/** Agrupados por el apartado de la aplicación que modifican. */
const PERMISSION_GROUPS: { id: string; labelKey: string; permissions: readonly string[] }[] = [
  {
    id: 'work',
    labelKey: 'nav.work',
    permissions: ['dashboard:read', 'dashboard:read_team', 'dashboard:read_all'],
  },
  {
    id: 'projects',
    labelKey: 'users.permissionGroups.projects',
    permissions: ['projects:read', 'projects:write'],
  },
  {
    id: 'boards',
    labelKey: 'users.permissionGroups.boards',
    permissions: ['boards:read', 'boards:write'],
  },
  {
    id: 'tasks',
    labelKey: 'users.permissionGroups.tasks',
    permissions: [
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
    ],
  },
  {
    id: 'teams',
    labelKey: 'teams.title',
    permissions: ['teams:read', 'teams:read_department', 'teams:read_all', 'teams:write'],
  },
  {
    id: 'departments',
    labelKey: 'departments.title',
    permissions: ['departments:read', 'departments:write', 'departments:write_all'],
  },
  {
    id: 'inventory',
    labelKey: 'users.permissionGroups.inventory',
    permissions: ['assets:read', 'assets:write'],
  },
  {
    id: 'users',
    labelKey: 'nav.users',
    permissions: ['users:read', 'users:write', 'users:assign_roles', 'users:manage_operators', 'roles:write', 'roles:read_all'],
  },
  {
    id: 'reports',
    labelKey: 'nav.reports',
    permissions: ['reports:read', 'reports:read_all', 'reports:export'],
  },
  {
    id: 'activity',
    labelKey: 'activity.title',
    permissions: ['activity:read', 'activity:read_all'],
  },
  {
    id: 'notifications',
    labelKey: 'notifications.title',
    permissions: ['notifications:read'],
  },
  {
    id: 'settings',
    labelKey: 'nav.settings',
    permissions: ['organizations:read', 'organizations:write'],
  },
];

export type PermissionGroup = {
  id: string;
  labelKey: string;
  permissions: string[];
};

export function permissionGroups(): PermissionGroup[] {
  const known = new Set<string>(ALL_PERMISSIONS);
  const used = new Set<string>();
  const groups: PermissionGroup[] = [];
  for (const group of PERMISSION_GROUPS) {
    const permissions = group.permissions.filter((perm) => known.has(perm));
    for (const perm of permissions) used.add(perm);
    if (permissions.length) groups.push({ id: group.id, labelKey: group.labelKey, permissions });
  }
  const rest = ALL_PERMISSIONS.filter((perm) => !used.has(perm) && perm !== 'platform:read');
  if (rest.length) {
    groups.push({ id: 'other', labelKey: 'users.permissionGroups.other', permissions: [...rest] });
  }
  return groups;
}

function permI18nKey(perm: string): string {
  return perm.replace(':', '_');
}

export function permissionLabel(perm: string, t: TFunction): string {
  const key = permI18nKey(perm);
  return t(`users.permissionLabels.${key}.label`, { defaultValue: perm });
}

export function permissionHint(perm: string, t: TFunction): string {
  const key = permI18nKey(perm);
  return t(`users.permissionLabels.${key}.hint`, { defaultValue: '' });
}
