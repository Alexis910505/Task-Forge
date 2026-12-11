import 'package:get/get.dart' hide FormData, MultipartFile, Response, Value;

import '../../features/auth/application/auth_repository.dart';
import 'role_permissions.dart';

bool _can(String permission) => profileHasPermission(
  Get.find<AuthController>().currentSession?.profile,
  permission,
);

bool canReadReports() => _can('reports:read');

bool canExportReports() => _can('reports:export');

bool canReadOrganization() => _can('organizations:read');

bool canWriteOrganization() => _can('organizations:write');

bool canReadAssets() => _can('assets:read');

bool canWriteAssets() => _can('assets:write');

bool canReadDashboard() => _can('dashboard:read');

bool canReadTasks() => _can('tasks:read');

bool canWriteTasks() => _can('tasks:write');

bool canReadBoards() => _can('boards:read');

/// Apartado Actividad: última conexión de los roles por debajo.
bool canReadConnections() => _can('activity:read_all');

bool canReadNotifications() => _can('notifications:read');

/// Primera pantalla que esta persona puede abrir. Estadística y usuarios se quedan en la web.
String homePath() {
  if (canReadDashboard()) return '/dashboard';
  if (canReadTasks()) return '/my-tasks';
  if (canReadBoards()) return '/kanban';
  if (canReadAssets()) return '/assets';
  if (canReadConnections()) return '/activity';
  if (canReadNotifications()) return '/notifications';
  return '/profile';
}
