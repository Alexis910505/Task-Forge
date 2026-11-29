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
    await Promise.all(
      hooks.map(async (hook) => {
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
          });
          if (!res.ok) this.logger.warn(`Webhook ${hook.id} respondió ${res.status}`);
        } catch (err) {
          this.logger.warn(`Webhook ${hook.id} no se pudo entregar: ${String(err)}`);
        }
      }),
    );
  }
}
