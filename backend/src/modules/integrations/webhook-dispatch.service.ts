import { Injectable, Logger } from '@nestjs/common';
import { createHmac } from 'crypto';
import { PrismaService } from '../../core/prisma/prisma.service';
import { openSecret } from './secret-box';

@Injectable()
export class WebhookDispatchService {
  private readonly logger = new Logger(WebhookDispatchService.name);

  constructor(private readonly prisma: PrismaService) {}

  async dispatch(organizationId: string, event: string, data: Record<string, unknown>) {
    const hooks = await this.prisma.webhookEndpoint.findMany({
      where: { organizationId, isActive: true },
    });
    const body = JSON.stringify({ event, sentAt: new Date().toISOString(), data });
    await Promise.all(hooks.map((hook) => this.attempt(hook, event, body, 1)));
  }

  /** Tres intentos. El mismo cuerpo y la misma firma. Un 4xx no se repite: el otro sistema rechazó el aviso. */
  private async attempt(
    hook: { id: string; url: string; secretSealed: string },
    event: string,
    body: string,
    tryNumber: number,
  ): Promise<void> {
    if (tryNumber > 1) {
      const still = await this.prisma.webhookEndpoint.findFirst({
        where: { id: hook.id, isActive: true },
        select: { id: true },
      });
      if (!still) return;
    }
    const delivered = await this.post(hook, event, body);
    if (delivered) return;
    const waitMs = [0, 30_000, 120_000][tryNumber];
    if (waitMs == null) {
      this.logger.warn(`Webhook ${hook.id} no se entregó tras ${tryNumber} intentos`);
      return;
    }
    setTimeout(
      () =>
        void this.attempt(hook, event, body, tryNumber + 1).catch((err) =>
          this.logger.warn(`Webhook ${hook.id}: reintento fallido: ${String(err)}`),
        ),
      waitMs,
    );
  }

  private async post(
    hook: { id: string; url: string; secretSealed: string },
    event: string,
    body: string,
  ): Promise<boolean> {
    try {
      const secret = openSecret(hook.secretSealed);
      const signature = createHmac('sha256', secret).update(body).digest('hex');
      const res = await fetch(hook.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-taskforge-event': event,
          'x-taskforge-signature': `sha256=${signature}`,
        },
        body,
        signal: AbortSignal.timeout(8_000),
        redirect: 'error',
      });
      if (res.ok) return true;
      if (res.status === 408 || res.status === 429 || res.status >= 500) {
        this.logger.warn(`Webhook ${hook.id} respondió ${res.status}. Se reintenta.`);
        return false;
      }
      this.logger.warn(`Webhook ${hook.id} rechazó el aviso (${res.status})`);
      return true;
    } catch (err) {
      this.logger.warn(`Webhook ${hook.id} no se pudo entregar: ${String(err)}`);
      return false;
    }
  }
}
