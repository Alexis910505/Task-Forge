import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:task_forge_app/features/activity/application/person_connection.dart';
import 'package:task_forge_app/features/activity/presentation/activity_page.dart';
import 'package:task_forge_app/l10n/gen/app_localizations.dart';

void main() {
  final now = DateTime(2026, 12, 11, 12);

  Map<String, dynamic> person(String id, DateTime? seen, {Map<String, dynamic>? tasks, String role = 'WORKER'}) => {
    'id': id,
    'firstName': id,
    'lastName': 'Prueba',
    'role': {'name': role, 'level': 'WORKER'},
    'lastSeenAt': seen?.toUtc().toIso8601String(),
    'tasks': tasks,
  };

  final people =
      [
        person('Hoy', now.subtract(const Duration(hours: 1)), tasks: {'pending': 0, 'overdue': 0, 'items': []}),
        person(
          'Ausente',
          now.subtract(const Duration(days: 10)),
          tasks: {
            'pending': 12,
            'overdue': 1,
            'items': [
              {'id': 't1', 'title': 'Cambiar filtro', 'status': 'TODO', 'dueDate': '2026-12-01T12:00:00.000Z'},
            ],
          },
        ),
        person('Nunca', null, role: 'Electricista'),
      ].map(PersonConnection.fromJson).toList();

  Future<List<String>> pump(WidgetTester tester, {double width = 360, double textScale = 1}) async {
    await initializeDateFormatting('es');
    tester.view.physicalSize = Size(width, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final opened = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('es'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: MediaQuery.withClampedTextScaling(
          minScaleFactor: textScale,
          child: Scaffold(
            body: SingleChildScrollView(
              child: ConnectionsView(people: people, now: now, onOpenTask: opened.add),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    return opened;
  }

  test('cada persona cae en un solo grupo', () {
    List<String> ids(ConnectionFilter f) => [for (final p in people) if (f.matches(p, now)) p.id];
    expect(ids(ConnectionFilter.today), ['Hoy']);
    expect(ids(ConnectionFilter.inactive), ['Ausente']);
    expect(ids(ConnectionFilter.never), ['Nunca']);
  });

  testWidgets('avisa de quien falta con tareas y no inventa un cero', (tester) async {
    await pump(tester);
    expect(find.text('10 días sin entrar · tiene tareas pendientes'), findsOneWidget);
    expect(find.textContaining('12 tareas pendientes', findRichText: true), findsOneWidget);
    expect(find.textContaining('0 tareas pendientes', findRichText: true), findsOneWidget);
    expect(find.text('Electricista'), findsOneWidget);
  });

  testWidgets('las tarjetas filtran y vuelven a mostrar todo', (tester) async {
    await pump(tester);
    await tester.tap(find.byKey(const ValueKey('filter-inactive')));
    await tester.pumpAndSettle();
    expect(find.text('Ausente Prueba'), findsOneWidget);
    expect(find.text('Hoy Prueba'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('filter-inactive')));
    await tester.pumpAndSettle();
    expect(find.text('Hoy Prueba'), findsOneWidget);
  });

  testWidgets('al pulsar una persona se ven y se abren sus tareas', (tester) async {
    final opened = await pump(tester);
    await tester.tap(find.text('Ausente Prueba'));
    await tester.pumpAndSettle();
    expect(find.text('y 11 más'), findsOneWidget);
    await tester.tap(find.text('Cambiar filtro'));
    expect(opened, ['t1']);
  });

  testWidgets('cabe en un teléfono estrecho con letra grande', (tester) async {
    await pump(tester, width: 320, textScale: 1.6);
    expect(tester.takeException(), isNull);
  });
}
