/// Días sin entrar a partir de los que se avisa (igual que en la web).
const kInactiveDays = 7;

class PersonTask {
  const PersonTask({required this.id, required this.title, required this.status, this.dueDate});

  factory PersonTask.fromJson(Map<String, dynamic> json) => PersonTask(
    id: '${json['id']}',
    title: '${json['title'] ?? ''}',
    status: '${json['status'] ?? ''}',
    dueDate: DateTime.tryParse('${json['dueDate'] ?? ''}')?.toLocal(),
  );

  final String id;
  final String title;
  final String status;
  final DateTime? dueDate;
}

class PersonTasks {
  const PersonTasks({required this.pending, required this.overdue, required this.items});

  factory PersonTasks.fromJson(Map<String, dynamic> json) => PersonTasks(
    pending: (json['pending'] as num?)?.toInt() ?? 0,
    overdue: (json['overdue'] as num?)?.toInt() ?? 0,
    items:
        (json['items'] as List? ?? const [])
            .whereType<Map>()
            .map((m) => PersonTask.fromJson(Map<String, dynamic>.from(m)))
            .toList(),
  );

  final int pending;
  final int overdue;
  final List<PersonTask> items;
}

/// Última conexión de una persona con un rol por debajo del de quien mira.
class PersonConnection {
  const PersonConnection({
    required this.id,
    required this.firstName,
    required this.lastName,
    required this.role,
    this.lastSeenAt,
    this.tasks,
  });

  factory PersonConnection.fromJson(Map<String, dynamic> json) {
    final role = json['role'];
    final tasks = json['tasks'];
    return PersonConnection(
      id: '${json['id']}',
      firstName: '${json['firstName'] ?? ''}'.trim(),
      lastName: '${json['lastName'] ?? ''}'.trim(),
      role: role is Map ? '${role['name'] ?? ''}' : '',
      lastSeenAt: DateTime.tryParse('${json['lastSeenAt'] ?? ''}')?.toLocal(),
      tasks: tasks is Map ? PersonTasks.fromJson(Map<String, dynamic>.from(tasks)) : null,
    );
  }

  final String id;
  final String firstName;
  final String lastName;
  final String role;
  final DateTime? lastSeenAt;

  /// null: quien mira no puede ver las tareas de esa persona.
  final PersonTasks? tasks;

  String get fullName => [firstName, lastName].where((s) => s.isNotEmpty).join(' ');

  String get initials {
    final text = [firstName, lastName].where((s) => s.isNotEmpty).map((s) => s[0]).join().toUpperCase();
    return text.isEmpty ? '?' : text;
  }

  int daysAway(DateTime now) => lastSeenAt == null ? 0 : now.difference(lastSeenAt!).inDays;
}

enum ConnectionFilter {
  today,
  inactive,
  never;

  bool matches(PersonConnection p, DateTime now) {
    final seen = p.lastSeenAt;
    return switch (this) {
      ConnectionFilter.today =>
        seen != null && seen.year == now.year && seen.month == now.month && seen.day == now.day,
      ConnectionFilter.inactive => p.daysAway(now) >= kInactiveDays,
      ConnectionFilter.never => seen == null,
    };
  }
}
