import 'package:task_forge_app/l10n/gen/app_localizations.dart';

/// Traduce los roles de fábrica; los creados por la empresa conservan su nombre.
String roleLabel(String role, AppLocalizations l10n) {
  switch (role) {
    case 'ADMIN':
      return l10n.profileRoleAdmin;
    case 'IT':
      return l10n.profileRoleIt;
    case 'DEPT_HEAD':
      return l10n.profileRoleDeptHead;
    case 'SUPERVISOR':
      return l10n.profileRoleSupervisor;
    case 'TEAM_LEAD':
      return l10n.profileRoleTeamLead;
    case 'WORKER':
      return l10n.profileRoleWorker;
    case 'MANAGER':
      return l10n.profileRoleManager;
    case 'INSPECTOR':
      return l10n.profileRoleInspector;
    case 'VIEWER':
      return l10n.profileRoleViewer;
    default:
      return role;
  }
}
