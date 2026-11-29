import { Module } from '@nestjs/common';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { WebhookDispatchService } from './webhook-dispatch.service';

@Module({
  controllers: [IntegrationsController],
  providers: [IntegrationsService, WebhookDispatchService],
  exports: [IntegrationsService, WebhookDispatchService],
})
export class IntegrationsModule {}
