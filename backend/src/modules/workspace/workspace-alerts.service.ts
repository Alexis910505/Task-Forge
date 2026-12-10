import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, TaskPriority, TaskStatus } from '@prisma/client';
import { MailService } from '../../core/mail/mail.service';
import { renderMailTemplate, storedMailLanguage } from '../../core/mail/mail-templates';
import { PrismaService } from '../../core/prisma/prisma.service';
import { asRecord, readEmailPreferences, readTimezone, zonedParts } from '../../core/security/org-policy';
import { roleLevel, userCan, type PermissionKey } from '../../core/security/role-permissions';
import { effectivePermissions } from '../../core/security/role-chain';
import { NotificationsService } from '../notifications/notifications.service';
import { WebhookDispatchService } from '../integrations/webhook-dispatch.service';

const MINUTE_MS = 60 * 1000;

type AlertPerson = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  isActive: boolean;
};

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
    this.timer = setInterval(() => void this.run().catch((err) => this.logger.warn(String(err))), MINUTE_MS);
    kick.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Avisa de un cambio de personal. Nunca lanza: quien la llama no espera el resultado,
   * y un error sin capturar aquí apagaría la API entera.
   */
  async deploymentChanged(input: {
    organizationId: string;
    actorUserId?: string;
    personName: string;
    change: string;
  }): Promise<void> {
    try {
      await this.sendDeploymentChanged(input);
    } catch (err) {
      this.logger.error(`No se pudo avisar del cambio de personal: ${String(err)}`);
    }
  }

  private async sendDeploymentChanged(input: {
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
    const lang = storedMailLanguage(org.settings);
    const message = renderMailTemplate(org.settings, 'deployment', {
      person: input.personName,
      change: input.change,
    }, lang);
    const recipients = await this.usersWith(input.organizationId, 'organizations:write', input.actorUserId);
    await this.notifications.notifyUsers(recipients.map((u) => u.id), 'SYSTEM', message.subject, message.text);
    await this.mailEach(org.settings, recipients, message);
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

  /**
   * Avisa ya si esta tarea está vencida y es de prioridad alta o crítica.
   * Nunca lanza: la tarea ya está guardada y un aviso fallido no debe dar error.
   */
  async remindIfOverdue(taskId: string): Promise<void> {
    try {
      await this.sendOverdueReminder(taskId);
    } catch (err) {
      this.logger.error(`No se pudo avisar de la tarea vencida ${taskId}: ${String(err)}`);
    }
  }

  private async sendOverdueReminder(taskId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { board: { select: { organizationId: true } } },
    });
    if (!task) return;
    const org = await this.prisma.organization.findUnique({
      where: { id: task.board.organizationId },
      select: { settings: true },
    });
    if (!org || !readEmailPreferences(org.settings).taskEscalations) return;
    await this.escalate(task.board.organizationId, org.settings, taskId);
  }

  private async escalate(organizationId: string, settings: unknown, onlyTaskId?: string) {
    const today = zonedParts(readTimezone(settings)).ymd;
    const ledger = asRecord(asRecord(settings).mailLedger);
    const sent = asRecord(ledger.escalated);
    const tasks = await this.prisma.task.findMany({
      where: {
        ...(onlyTaskId ? { id: onlyTaskId } : {}),
        board: { organizationId },
        priority: { in: [TaskPriority.HIGH, TaskPriority.CRITICAL] },
        dueDate: { lt: new Date() },
        status: { not: TaskStatus.COMPLETED },
      },
      select: {
        id: true,
        title: true,
        priority: true,
        assignee: { select: { id: true, email: true, firstName: true, lastName: true, isActive: true } },
        createdBy: { select: { id: true, email: true, firstName: true, lastName: true, isActive: true } },
        teams: {
          select: {
            scope: true,
            members: {
              select: {
                user: { select: { id: true, email: true, firstName: true, lastName: true, isActive: true } },
              },
            },
            team: {
              select: {
                members: {
                  select: {
                    user: {
                      select: {
                        id: true,
                        email: true,
                        firstName: true,
                        lastName: true,
                        isActive: true,
                        role: { select: { name: true, level: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    const pending = tasks.flatMap((task) =>
      this.overdueRecipients(task)
        .filter((person) => sent[`${task.id}:${person.id}`] !== today)
        .map((person) => ({ task, person })),
    );
    if (pending.length === 0) return;
    const nextSent = { ...sent };
    const hooked = new Set<string>();
    for (const { task, person } of pending) {
      const lang = storedMailLanguage(settings);
      const english = lang === 'en';
      const message = renderMailTemplate(settings, 'overdue', {
        title: task.title,
        priority: task.priority === TaskPriority.CRITICAL ? (english ? 'critical' : 'crítica') : english ? 'high' : 'alta',
        unassigned: task.assignee ? '' : english ? ' It is not assigned to anyone.' : ' No tiene una persona asignada.',
      }, lang);
      await this.notifications.createForUser(person.id, 'SYSTEM', message.subject, message.text, { taskId: task.id });
      await this.mailEach(settings, [person], message);
      if (!hooked.has(task.id)) {
        hooked.add(task.id);
        await this.webhooks.dispatch(organizationId, 'task.overdue', {
          taskId: task.id,
          title: task.title,
          assigneeId: task.assignee?.id ?? null,
        });
      }
      nextSent[`${task.id}:${person.id}`] = today;
    }
    await this.writeLedger(organizationId, settings, { ...ledger, escalated: prune(nextSent, today) });
  }

  /** Asignado: esa persona. Sin asignar: los operarios elegidos, o el jefe del equipo, o quien la creó. */
  private overdueRecipients(task: {
    assignee: AlertPerson | null;
    createdBy: AlertPerson;
    teams: {
      scope: 'ALL' | 'PICKED';
      members: { user: AlertPerson }[];
      team: { members: { user: AlertPerson & { role: { name: string; level: string | null } } }[] };
    }[];
  }): AlertPerson[] {
    const people = new Map<string, AlertPerson>();
    const add = (person: AlertPerson | null | undefined) => {
      if (person?.isActive) people.set(person.id, person);
    };
    if (task.assignee) {
      add(task.assignee);
      return [...people.values()];
    }
    for (const link of task.teams) {
      if (link.scope === 'PICKED') {
        for (const member of link.members) add(member.user);
        continue;
      }
      const members = link.team.members.map((member) => member.user);
      const leads = members.filter((member) => roleLevel(member.role) === 'TEAM_LEAD');
      for (const member of leads.length ? leads : members) add(member);
    }
    if (people.size === 0) add(task.createdBy);
    return [...people.values()];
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
    const message = renderMailTemplate(settings, 'weekly', {
      org: orgName,
      completed: String(completed),
      overdue: String(overdue),
      assets: String(assets),
    }, storedMailLanguage(settings));
    const recipients = await this.usersWith(organizationId, 'reports:read');
    await this.notifications.notifyUsers(recipients.map((u) => u.id), 'SYSTEM', message.subject, message.text);
    await this.mailEach(settings, recipients, message);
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
        role: { select: { name: true, level: true, permissions: true } },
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
          roleLevel(user.role),
          user.role.permissions ?? [],
        );
        cache.set(user.role.name, permissions);
      }
      if (userCan({ role: roleLevel(user.role), permissions }, permission)) kept.push(user);
    }
    return kept;
  }

  private async mailEach(
    settings: unknown,
    people: { email: string; firstName: string; lastName: string }[],
    message: { subject: string; text: string; html: string },
  ) {
    if (!this.mail.companyReady(settings)) return;
    for (const person of people) {
      await this.mail.sendCompany(settings, {
        to: person.email,
        toName: `${person.firstName} ${person.lastName}`.trim(),
        subject: message.subject,
        text: message.text,
        html: message.html,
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
