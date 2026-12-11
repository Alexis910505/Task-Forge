import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:get/get.dart' hide FormData, MultipartFile, Response, Value;
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:task_forge_app/l10n/gen/app_localizations.dart';

import '../../../core/i18n/relative_time.dart';
import '../../../core/i18n/role_label.dart';
import '../../../core/layout/app_mobile_top_bar.dart';
import '../../../core/network/dio_provider.dart';
import '../../auth/application/auth_repository.dart';
import '../../tasks/presentation/task_status_presentation.dart';
import '../application/person_connection.dart';

/// Última conexión de las personas con un rol por debajo. La actividad reciente está en el panel.
class ActivityPage extends StatefulWidget {
  const ActivityPage({super.key});

  @override
  State<ActivityPage> createState() => _ActivityPageState();
}

class _ActivityPageState extends State<ActivityPage> {
  List<PersonConnection> _people = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    try {
      final res = await Get.find<ApiClient>().dio.get<List<dynamic>>('/activity/connections');
      final people =
          (res.data ?? const [])
              .whereType<Map>()
              .map((m) => PersonConnection.fromJson(Map<String, dynamic>.from(m)))
              .toList();
      if (!mounted) return;
      setState(() {
        _people = people;
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      final l10n = AppLocalizations.of(context)!;
      final offline = e is DioException && e.response == null;
      setState(() {
        _loading = false;
        _error = offline ? l10n.loginNoServer : l10n.genericRequestError;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final l10n = AppLocalizations.of(context)!;
    final wide = MediaQuery.sizeOf(context).width >= 900;
    final profile = Get.find<AuthController>().currentSession?.profile;

    return ColoredBox(
      color: scheme.surface,
      child: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.fromLTRB(20, wide ? 16 : 8, 20, 120),
          children: [
            if (!wide) AppMobileTopBar(profile: profile),
            Text(
              l10n.activityTitle,
              style: theme.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 4),
            Text(
              l10n.activitySubtitle,
              style: theme.textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
            ),
            const SizedBox(height: 16),
            if (_loading)
              Padding(
                padding: const EdgeInsets.only(top: 48),
                child: Center(child: CircularProgressIndicator(color: scheme.primary)),
              )
            else if (_error != null) ...[
              Text(_error!, style: TextStyle(color: scheme.error)),
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton(
                  onPressed: () {
                    setState(() => _loading = true);
                    _load();
                  },
                  child: Text(l10n.dashboardRetry),
                ),
              ),
            ] else
              ConnectionsView(
                people: _people,
                onOpenTask: (id) async {
                  await context.push('/tasks/$id');
                  if (mounted) await _load();
                },
              ),
          ],
        ),
      ),
    );
  }
}

/// Tarjetas que filtran y lista de personas. Separada de la carga para poder probarla.
class ConnectionsView extends StatefulWidget {
  const ConnectionsView({super.key, required this.people, required this.onOpenTask, this.now});

  final List<PersonConnection> people;
  final ValueChanged<String> onOpenTask;
  final DateTime? now;

  @override
  State<ConnectionsView> createState() => _ConnectionsViewState();
}

class _ConnectionsViewState extends State<ConnectionsView> {
  ConnectionFilter? _filter;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final l10n = AppLocalizations.of(context)!;
    final now = widget.now ?? DateTime.now();

    if (widget.people.isEmpty) {
      return _Message(text: l10n.activityEmpty);
    }
    final filter = _filter;
    final shown =
        filter == null ? widget.people : widget.people.where((p) => filter.matches(p, now)).toList();

    (String, IconData, Color, Color) look(ConnectionFilter f) => switch (f) {
      ConnectionFilter.today => (
        l10n.activityCardToday,
        Icons.how_to_reg_outlined,
        scheme.tertiary.withValues(alpha: 0.15),
        scheme.tertiary,
      ),
      ConnectionFilter.inactive => (
        l10n.activityCardInactive(kInactiveDays),
        Icons.schedule,
        Colors.amber.shade100,
        Colors.brown.shade800,
      ),
      ConnectionFilter.never => (
        l10n.activityNeverSeen,
        Icons.person_off_outlined,
        scheme.surfaceContainerHigh,
        scheme.onSurfaceVariant,
      ),
    };

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final f in ConnectionFilter.values) ...[
                if (f != ConnectionFilter.values.first) const SizedBox(width: 8),
                Expanded(
                  child: _FilterCard(
                    key: ValueKey('filter-${f.name}'),
                    look: look(f),
                    count: widget.people.where((p) => f.matches(p, now)).length,
                    selected: _filter == f,
                    onTap: () => setState(() => _filter = _filter == f ? null : f),
                  ),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 16),
        if (shown.isEmpty)
          _Message(text: l10n.activityFilterEmpty)
        else
          for (final p in shown)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Semantics(
                container: true,
                child: _PersonCard(
                  key: ValueKey(p.id),
                  person: p,
                  now: now,
                  onOpenTask: widget.onOpenTask,
                ),
              ),
            ),
      ],
    );
  }
}

class _Message extends StatelessWidget {
  const _Message({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 32),
      child: Text(
        text,
        textAlign: TextAlign.center,
        style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant),
      ),
    );
  }
}

class _FilterCard extends StatelessWidget {
  const _FilterCard({
    super.key,
    required this.look,
    required this.count,
    required this.selected,
    required this.onTap,
  });

  final (String, IconData, Color, Color) look;
  final int count;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final (label, icon, background, foreground) = look;
    return Semantics(
      button: true,
      selected: selected,
      child: Material(
        color: scheme.surfaceContainerLowest,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: BorderSide(
            color: selected ? scheme.primary : scheme.outlineVariant,
            width: selected ? 2 : 1,
          ),
        ),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  padding: const EdgeInsets.all(6),
                  decoration: BoxDecoration(color: background, borderRadius: BorderRadius.circular(8)),
                  child: Icon(icon, color: foreground, size: 20),
                ),
                const SizedBox(height: 8),
                Text(
                  '$count',
                  style: theme.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w700),
                ),
                Text(
                  label,
                  style: theme.textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _PersonCard extends StatefulWidget {
  const _PersonCard({super.key, required this.person, required this.now, required this.onOpenTask});

  final PersonConnection person;
  final DateTime now;
  final ValueChanged<String> onOpenTask;

  @override
  State<_PersonCard> createState() => _PersonCardState();
}

class _PersonCardState extends State<_PersonCard> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final l10n = AppLocalizations.of(context)!;
    final locale = Localizations.localeOf(context).languageCode;
    final p = widget.person;
    final tasks = p.tasks;
    final pending = tasks?.pending ?? 0;
    final overdue = tasks?.overdue ?? 0;
    final seen = p.lastSeenAt;
    final days = p.daysAway(widget.now);
    final away = seen == null || days >= kInactiveDays;
    final muted = theme.textTheme.bodySmall?.copyWith(color: scheme.onSurfaceVariant);

    return Material(
      color: scheme.surfaceContainerLowest,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(color: scheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            onTap: pending > 0 ? () => setState(() => _open = !_open) : null,
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  CircleAvatar(
                    radius: 20,
                    backgroundColor: scheme.secondaryContainer,
                    child: Text(
                      p.initials,
                      style: TextStyle(
                        color: scheme.onSecondaryContainer,
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          p.fullName,
                          style: theme.textTheme.bodyLarge?.copyWith(fontWeight: FontWeight.w600),
                        ),
                        Text(roleLabel(p.role, l10n), style: muted),
                        const SizedBox(height: 4),
                        Text(
                          seen == null
                              ? l10n.activityNeverSeen
                              : '${formatRelativeTime(seen, locale)} · ${DateFormat.yMd(locale).add_Hm().format(seen)}',
                          style: muted?.copyWith(color: scheme.onSurface),
                        ),
                        if (tasks != null) ...[
                          const SizedBox(height: 4),
                          Text.rich(
                            TextSpan(
                              text: l10n.activityPending(pending),
                              children: [
                                if (overdue > 0)
                                  TextSpan(
                                    text: ' · ${l10n.activityOverdue(overdue)}',
                                    style: TextStyle(color: scheme.error, fontWeight: FontWeight.w700),
                                  ),
                              ],
                            ),
                            style: muted,
                          ),
                        ],
                        if (away && (pending > 0 || seen != null)) ...[
                          const SizedBox(height: 6),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                            decoration: BoxDecoration(
                              color: pending > 0 ? scheme.errorContainer : Colors.amber.shade100,
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: Text(
                              [
                                seen == null ? l10n.activityNeverSeen : l10n.activityAwayDays(days),
                                if (pending > 0) l10n.activityAwayWithTasks,
                              ].join(' · '),
                              style: theme.textTheme.labelSmall?.copyWith(
                                color: pending > 0 ? scheme.onErrorContainer : Colors.brown.shade800,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  if (pending > 0)
                    Icon(_open ? Icons.expand_less : Icons.expand_more, color: scheme.onSurfaceVariant),
                ],
              ),
            ),
          ),
          if (_open && tasks != null) ...[
            Divider(height: 1, color: scheme.outlineVariant),
            for (final task in tasks.items) _taskTile(task, locale, scheme, l10n),
            if (pending > tasks.items.length)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                child: Text(l10n.activityMoreTasks(pending - tasks.items.length), style: muted),
              ),
          ],
        ],
      ),
    );
  }

  Widget _taskTile(PersonTask task, String locale, ColorScheme scheme, AppLocalizations l10n) {
    final status = taskStatusVisual(task.status, scheme, l10n);
    final due = task.dueDate;
    final late = due != null && due.isBefore(widget.now);
    return ListTile(
      dense: true,
      title: Text(task.title, maxLines: 2, overflow: TextOverflow.ellipsis),
      subtitle: Text.rich(
        TextSpan(
          text: status.label,
          style: TextStyle(color: status.color),
          children: [
            if (due != null)
              TextSpan(
                text: ' · ${DateFormat.MMMd(locale).format(due)}',
                style: TextStyle(
                  color: late ? scheme.error : scheme.onSurfaceVariant,
                  fontWeight: late ? FontWeight.w700 : null,
                ),
              ),
          ],
        ),
      ),
      trailing: const Icon(Icons.chevron_right),
      onTap: () => widget.onOpenTask(task.id),
    );
  }
}
