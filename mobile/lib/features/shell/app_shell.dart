import 'package:flutter/material.dart';

import 'package:task_forge_app/l10n/gen/app_localizations.dart';

import 'package:get/get.dart' hide FormData, MultipartFile, Response, Value;

import 'package:go_router/go_router.dart';

import '../../core/branding/app_logo.dart';

import '../../core/layout/app_mobile_top_bar.dart';

import '../../core/offline/app_database.dart';
import '../../core/offline/local_data_service.dart';

import '../../core/security/user_permissions_provider.dart';

import '../auth/application/auth_repository.dart';

class AppShell extends StatelessWidget {
  const AppShell({super.key, required this.child});

  final Widget child;

  bool _showBottomNav(String location, List<String> paths) {
    return paths.any(location.startsWith);
  }

  @override
  Widget build(BuildContext context) {
    return Obx(() {
      Get.find<AuthController>().session.value;
      return _shell(context);
    });
  }

  Widget _shell(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final l10n = AppLocalizations.of(context)!;
    final location = GoRouterState.of(context).matchedLocation;
    final wide = MediaQuery.sizeOf(context).width >= 900;
    final canReports = canReadReports();
    final hasAssetsAccess = canReadAssets();
    final canSettings = canWriteOrganization();
    final canWork = canReadTasks();
    final canPanel = canReadDashboard();
    final canKanban = canReadBoards();
    final canAlerts = canReadNotifications();
    final canOrg = canReadOrganization();
    final canConnections = canReadConnections();

    void go(String path) => context.go(path);

    Future<void> signOut() async {
      await Get.find<LocalDataService>().clearAllUserData();
      await Get.find<AuthController>().logout();
      if (context.mounted) {
        context.go('/login');
      }
    }

    final railDestinations = <NavigationRailDestination>[
      if (canPanel)
        NavigationRailDestination(
          icon: const Icon(Icons.dashboard_outlined),
          selectedIcon: const Icon(Icons.dashboard),
          label: Text(l10n.navDashboard),
        ),
      if (canWork)
        NavigationRailDestination(
          icon: const Icon(Icons.assignment_outlined),
          selectedIcon: const Icon(Icons.assignment),
          label: Text(l10n.navRailTasks),
        ),
      if (canReports)
        NavigationRailDestination(
          icon: const Icon(Icons.bar_chart_outlined),
          selectedIcon: const Icon(Icons.bar_chart),
          label: Text(l10n.navRailReports),
        ),
      if (hasAssetsAccess)
        NavigationRailDestination(
          icon: const Icon(Icons.inventory_2_outlined),
          selectedIcon: const Icon(Icons.inventory_2),
          label: Text(l10n.navAssets),
        ),
      if (canKanban)
        NavigationRailDestination(
          icon: const Icon(Icons.view_kanban_outlined),
          selectedIcon: const Icon(Icons.view_kanban),
          label: Text(l10n.navKanban),
        ),
      if (canOrg)
        NavigationRailDestination(
          icon: const Icon(Icons.apartment_outlined),
          selectedIcon: const Icon(Icons.apartment),
          label: Text(l10n.navOrganization),
        ),
      if (canConnections)
        NavigationRailDestination(
          icon: const Icon(Icons.history_outlined),
          selectedIcon: const Icon(Icons.history),
          label: Text(l10n.activityTitle),
        ),
      NavigationRailDestination(
        icon: const Icon(Icons.person_outline),
        selectedIcon: const Icon(Icons.person),
        label: Text(l10n.navProfile),
      ),
      if (canSettings)
        NavigationRailDestination(
          icon: const Icon(Icons.settings_outlined),
          selectedIcon: const Icon(Icons.settings),
          label: Text(l10n.navRailSettings),
        ),
    ];

    final railPaths = <String>[
      if (canPanel) '/dashboard',
      if (canWork) '/my-tasks',
      if (canReports) '/reports',
      if (hasAssetsAccess) '/assets',
      if (canKanban) '/kanban',
      if (canOrg) '/organization',
      if (canConnections) '/activity',
      '/profile',
      if (canSettings) '/settings',
    ];

    var railSelected = 0;
    for (var i = 0; i < railPaths.length; i++) {
      if (location.startsWith(railPaths[i])) {
        railSelected = i;
        break;
      }
    }

    final bottomDestinations = <NavigationDestination>[
      if (canWork)
        NavigationDestination(
          icon: const Icon(Icons.assignment_outlined),
          selectedIcon: const Icon(Icons.assignment),
          label: l10n.navWork,
        ),
      if (canPanel)
        NavigationDestination(
          icon: const Icon(Icons.dashboard_outlined),
          selectedIcon: const Icon(Icons.dashboard),
          label: l10n.navDashboard,
        ),
      if (hasAssetsAccess)
        NavigationDestination(
          icon: const Icon(Icons.inventory_2_outlined),
          selectedIcon: const Icon(Icons.inventory_2),
          label: l10n.navAssets,
        ),
      if (canAlerts)
        NavigationDestination(
          icon: const Icon(Icons.notifications_outlined),
          selectedIcon: const Icon(Icons.notifications),
          label: l10n.navAlerts,
        ),
      NavigationDestination(
        icon: const Icon(Icons.person_outline),
        selectedIcon: const Icon(Icons.person),
        label: l10n.navProfile,
      ),
    ];

    final bottomPaths = <String>[
      if (canWork) '/my-tasks',
      if (canPanel) '/dashboard',
      if (hasAssetsAccess) '/assets',
      if (canAlerts) '/notifications',
      '/profile',
    ];

    // Actividad se abre desde la barra superior y conserva la barra de abajo.
    final showBottomNav =
        !wide &&
        bottomDestinations.length >= 2 &&
        _showBottomNav(location, [...bottomPaths, '/activity']);
    final matchedBottom = bottomPaths.indexWhere(location.startsWith);
    final bottomIndex = matchedBottom < 0 ? 0 : matchedBottom;

    final navTheme = theme.navigationBarTheme;

    return Scaffold(
      appBar:
          wide
              ? AppBar(
                automaticallyImplyLeading: false,
                title: Obx(() {
                  final profile = Get.find<AuthController>().session.value?.profile;
                  return CompanyMark(
                    profile: profile,
                    size: 28,
                    nameStyle: theme.appBarTheme.titleTextStyle,
                  );
                }),
                actions: [
                  Obx(() {
                    final profile =
                        Get.find<AuthController>().session.value?.profile;
                    return Padding(
                      padding: const EdgeInsets.only(right: 4),
                      child: AppProfileAvatarButton(profile: profile),
                    );
                  }),
                  StreamBuilder<int>(
                    stream: Get.find<LocalDataService>().watchOutboxCount(),
                    builder: (context, outSnapshot) {
                      final db = Get.find<AppDatabase>();
                      return StreamBuilder<int>(
                        stream: db
                            .select(db.evidenceUploadQueue)
                            .watch()
                            .map((rows) => rows.length),
                        builder: (context, evidenceSnapshot) {
                          final n =
                              (outSnapshot.data ?? 0) +
                              (evidenceSnapshot.data ?? 0);
                          if (n <= 0) {
                            return const SizedBox.shrink();
                          }
                          return Padding(
                            padding: const EdgeInsets.only(right: 8),
                            child: Tooltip(
                              message: l10n.syncPendingTooltip,
                              child: Chip(
                                backgroundColor: scheme.surfaceContainerHigh,
                                side: BorderSide(color: scheme.outlineVariant),
                                avatar: Icon(
                                  Icons.cloud_upload_outlined,
                                  size: 18,
                                  color: scheme.primary,
                                ),
                                label: Text(
                                  '$n',
                                  style: TextStyle(
                                    color: scheme.onSurface,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ),
                          );
                        },
                      );
                    },
                  ),
                ],
              )
              : null,
      bottomNavigationBar:
          showBottomNav
              ? NavigationBarTheme(
                // En Actividad no hay ninguna pestaña activa que resaltar.
                data:
                    matchedBottom < 0
                        ? navTheme.copyWith(
                          indicatorColor: Colors.transparent,
                          iconTheme: WidgetStatePropertyAll(navTheme.iconTheme?.resolve({})),
                          labelTextStyle: WidgetStatePropertyAll(navTheme.labelTextStyle?.resolve({})),
                        )
                        : navTheme,
                child: NavigationBar(
                  selectedIndex: bottomIndex.clamp(0, bottomDestinations.length - 1),
                  height: 72,
                  onDestinationSelected: (i) {
                    if (i >= 0 && i < bottomPaths.length) {
                      go(bottomPaths[i]);
                    }
                  },
                  destinations:
                      matchedBottom < 0
                          ? [
                            for (final d in bottomDestinations)
                              NavigationDestination(icon: d.icon, label: d.label),
                          ]
                          : bottomDestinations,
                ),
              )
              : null,
      body: Row(
        children: [
          if (wide)
            NavigationRail(
              selectedIndex: railSelected,
              onDestinationSelected: (i) {
                if (i >= 0 && i < railPaths.length) {
                  go(railPaths[i]);
                }
              },
              labelType: NavigationRailLabelType.all,
              trailing: IconButton(
                tooltip: l10n.signOut,
                onPressed: signOut,
                icon: Icon(Icons.logout, color: scheme.onInverseSurface),
              ),
              destinations: railDestinations,
            ),
          Expanded(child: wide ? child : SafeArea(bottom: false, child: child)),
        ],
      ),
    );
  }
}
