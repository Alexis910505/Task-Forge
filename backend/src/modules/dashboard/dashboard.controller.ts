import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { DashboardService, type DashboardPeriod } from './dashboard.service';
import { RequirePermissions } from '../../core/decorators/permissions.decorator';
import type { Request } from 'express';
import { RequestUser } from '../../core/strategies/jwt.strategy';
import { TaskAccessService } from '../../core/security/task-access.service';
import { isDepartmentBoundRole } from '../../core/security/role-chain';


const PERIODS: DashboardPeriod[] = ['daily', 'weekly', 'monthly'];

@ApiTags('dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly access: TaskAccessService,
  ) {}

  @Get('summary')
  @RequirePermissions('dashboard:read')
  @ApiOperation({ summary: 'Métricas y actividad para el dashboard' })
  @ApiQuery({ name: 'period', required: false, enum: PERIODS })
  async summary(
    @Req() req: Request & { user: RequestUser },
    @Query('period') period?: string,
  ) {
    const p = PERIODS.includes(period as DashboardPeriod) ? (period as DashboardPeriod) : 'daily';
    const taskWhere = await this.access.dashboardWhereFor(req.user);
    const scope = this.access.dashboardScope(req.user);
    const teamIds = await this.access.dashboardTeamIds(req.user);
    return this.dashboard.summary(
      req.user.organizationId,
      p,
      taskWhere ? { userId: req.user.userId, taskWhere } : undefined,
      scope,
      teamIds,
      scope === 'all' && isDepartmentBoundRole(req.user.role) ? req.user.departmentId : undefined,
    );
  }
}
