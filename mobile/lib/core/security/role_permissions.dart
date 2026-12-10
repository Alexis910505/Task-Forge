/// Espejo de `backend/src/core/security/role-permissions.ts`.
const _rolePermissions = <String, List<String>>{
  'ADMIN': [
    'platform:read',
  ],
  'IT': [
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
  'DEPT_HEAD': [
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
  'SUPERVISOR': [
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
  'TEAM_LEAD': [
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
  'WORKER': [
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

bool roleHasPermission(String? role, String permission) {
  if (role == null || role.isEmpty) {
    return false;
  }
  final perms = _rolePermissions[role];
  return perms?.contains(permission) ?? false;
}

String? roleNameFromProfile(Map<String, dynamic>? profile) {
  final role = profile?['role'];
  if (role is Map) {
    return role['name']?.toString();
  }
  return null;
}

bool profileHasPermission(
  Map<String, dynamic>? profile,
  String permission,
) {
  final role = profile?['role'];
  if (role is Map) {
    final permissions = role['permissions'];
    if (permissions is List) {
      return permissions.map((value) => value.toString()).contains(permission);
    }
  }
  return roleHasPermission(roleNameFromProfile(profile), permission);
}
