import { Global, Module } from '@nestjs/common';
import { IntegrationsModule } from '../integrations/integrations.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WorkspaceAlertsService } from './workspace-alerts.service';

@Global()
@Module({
  imports: [NotificationsModule, IntegrationsModule],
  providers: [WorkspaceAlertsService],
  exports: [WorkspaceAlertsService],
})
export class WorkspaceAlertsModule {}
