import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, TaskPriority, TaskStatus } from '@prisma/client';
import { MailService } from '../../core/mail/mail.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { asRecord, readEmailPreferences, readTimezone, zonedParts } from '../../core/security/org-policy';
import { userCan, type PermissionKey } from '../../core/security/role-permissions';
import { effectivePermissions } from '../../core/security/role-chain';
import { NotificationsService } from '../notifications/notifications.service';
import { WebhookDispatchService } from '../integrations/webhook-dispatch.service';

const HOUR_MS = 60 * 60 * 1000;

@Injectable()
export class WorkspaceAlertsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkspaceAlertsService.name);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
    private readonly webhooks: WebhookDispatchService,
  ) {}

  onModuleInit() {
    const kick = setTimeout(() => void this.run().catch((err) => this.logger.warn(String(err))), 20_000);
    this.timer = setInterval(() => void this.run().catch((err) => this.logger.warn(String(err))), HOUR_MS);
    kick.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async deploymentChanged(input: {
    organizationId: string;
    actorUserId?: string;
    personName: string;
    change: string;
  }) {
    const org = await this.prisma.organization.findUnique({
      where: { id: input.organizationId },
      select: { settings: true },
    });
    if (!org || !readEmailPreferences(org.settings).deploymentAlerts) return;
    const text = `${input.personName}: ${input.change}`;
    const recipients = await this.usersWith(input.organizationId, 'organizations:write', input.actorUserId);
    await this.notifications.notifyUsers(recipients.map((u) => u.id), 'SYSTEM', 'Alerta de despliegue', text);
    await this.mailEach(recipients, 'Alerta de despliegue', text, `<p>${escapeHtml(text)}</p>`);
    await this.webhooks.dispatch(input.organizationId, 'user.deployment', {
      person: input.personName,
      change: input.change,
    });
  }

  private async run() {
    const orgs = await this.prisma.organization.findMany({
      select: { id: true, name: true, settings: true },
    });
    for (const org of orgs) {
      const prefs = readEmailPreferences(org.settings);
      if (prefs.taskEscalations) await this.escalate(org.id, org.settings);
      if (prefs.weeklyAnalytics) await this.weekly(org.id, org.name, org.settings);
    }
  }

  private async escalate(organizationId: string, settings: unknown) {
    const today = zonedParts(readTimezone(settings)).ymd;
    const ledger = asRecord(asRecord(settings).mailLedger);
    const sent = asRecord(ledger.escalated);
    const tasks = await this.prisma.task.findMany({
      where: {
        board: { organizationId },
        priority: { in: [TaskPriority.HIGH, TaskPriority.CRITICAL] },
        dueDate: { lt: new Date() },
        status: { not: TaskStatus.COMPLETED },
        assigneeId: { not: null },
        assignee: { isActive: true },
      },
      select: {
        id: true,
        title: true,
        assignee: { select: { id: true, email: true, firstName: true, lastName: true } },
      },
    });
    const fresh = tasks.filter((task) => sent[task.id] !== today);
    if (fresh.length === 0) return;
    const nextSent = { ...sent };
    for (const task of fresh) {
      const person = task.assignee;
      if (!person) continue;
      const text = `La tarea «${task.title}» está vencida y es de prioridad alta.`;
      await this.notifications.createForUser(person.id, 'SYSTEM', 'Tarea vencida', text, { taskId: task.id });
      await this.mailEach(
        [{ email: person.email, firstName: person.firstName, lastName: person.lastName }],
        'Tarea de alta prioridad vencida',
        text,
        `<p>${escapeHtml(text)}</p>`,
      );
      await this.webhooks.dispatch(organizationId, 'task.overdue', { taskId: task.id, title: task.title });
      nextSent[task.id] = today;
    }
    await this.writeLedger(organizationId, settings, { ...ledger, escalated: prune(nextSent, today) });
  }

  private async weekly(organizationId: string, orgName: string, settings: unknown) {
    const clock = zonedParts(readTimezone(settings));
    if (clock.weekday !== 'Mon' || clock.hour < 8) return;
    const ledger = asRecord(asRecord(settings).mailLedger);
    if (ledger.weeklySentOn === clock.ymd) return;
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [completed, overdue, assets] = await Promise.all([
      this.prisma.task.count({
        where: { board: { organizationId }, status: TaskStatus.COMPLETED, completedAt: { gte: since } },
      }),
      this.prisma.task.count({
        where: {
          board: { organizationId },
          status: { not: TaskStatus.COMPLETED },
          dueDate: { lt: new Date() },
        },
      }),
      this.prisma.asset.count({ where: { organizationId, status: 'OPERATIONAL' } }),
    ]);
    const text = `${orgName}: ${completed} tareas completadas en 7 días, ${overdue} vencidas, ${assets} activos en uso.`;
    const recipients = await this.usersWith(organizationId, 'reports:read');
    await this.notifications.notifyUsers(recipients.map((u) => u.id), 'SYSTEM', 'Analítica semanal', text);
    await this.mailEach(recipients, 'Analítica semanal', text, `<p>${escapeHtml(text)}</p>`);
    await this.writeLedger(organizationId, settings, { ...ledger, weeklySentOn: clock.ymd });
  }

  private async usersWith(organizationId: string, permission: PermissionKey, exceptUserId?: string) {
    const users = await this.prisma.user.findMany({
      where: { organizationId, isActive: true, ...(exceptUserId ? { id: { not: exceptUserId } } : {}) },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: { select: { name: true, permissions: true } },
      },
    });
    const cache = new Map<string, string[]>();
    const kept = [];
    for (const user of users) {
      let permissions = cache.get(user.role.name);
      if (!permissions) {
        permissions = await effectivePermissions(
          this.prisma,
          organizationId,
          user.role.name,
          user.role.permissions ?? [],
        );
        cache.set(user.role.name, permissions);
      }
      if (userCan({ role: user.role.name, permissions }, permission)) kept.push(user);
    }
    return kept;
  }

  private async mailEach(
    people: { email: string; firstName: string; lastName: string }[],
    subject: string,
    text: string,
    html: string,
  ) {
    if (!this.mail.enabled) return;
    for (const person of people) {
      await this.mail.send({
        to: person.email,
        toName: `${person.firstName} ${person.lastName}`.trim(),
        subject,
        text,
        html,
      });
    }
  }

  private async writeLedger(organizationId: string, settings: unknown, mailLedger: Record<string, unknown>) {
    const stored = asRecord(settings);
    await this.prisma.organization.update({
      where: { id: organizationId },
      data: { settings: { ...stored, mailLedger } as Prisma.InputJsonValue },
    });
  }
}

function prune(sent: Record<string, unknown>, today: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, day] of Object.entries(sent)) {
    if (typeof day === 'string' && day >= shiftDays(today, -14)) out[id] = day;
  }
  return out;
}

function shiftDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const date = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char);
}
