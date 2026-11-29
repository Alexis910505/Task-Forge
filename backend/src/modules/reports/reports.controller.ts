import { Controller, ForbiddenException, Get, Query, Req, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { RequirePermissions } from '../../core/decorators/permissions.decorator';
import { PrismaService } from '../../core/prisma/prisma.service';
import { resolveAccessScope, teamListWhere } from '../../core/security/access-scope';
import { rolesStrictlyBelow, userCan } from '../../core/security/role-permissions';
import { RequestUser } from '../../core/strategies/jwt.strategy';
import { ReportRangeDto } from './dto/report-range.dto';
import { ReportsService } from './reports.service';

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly prisma: PrismaService,
  ) {}

  private async organizationName(organizationId: string): Promise<string> {
    const o = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { name: true },
    });
    return o?.name ?? 'Organización';
  }

  /** Equipos que esta persona puede mirar en un informe. */
  private async visibleTeams(user: RequestUser): Promise<{ id: string; name: string }[]> {
    const scope = await resolveAccessScope(this.prisma, user.userId, user.organizationId, user.role);
    const where =
      userCan(user, 'reports:read_all') && !scope.departmentBound
        ? { organizationId: user.organizationId }
        : teamListWhere(scope);
    return this.prisma.team.findMany({
      where,
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  private belowRoles(user: RequestUser): string[] {
    return rolesStrictlyBelow(user.role);
  }

  /** null = toda la empresa. Una lista = esos equipos. teamId pide uno solo, si puede verlo. */
  private async audience(user: RequestUser, teamId?: string) {
    const belowRoles = this.belowRoles(user);
    const scope = await resolveAccessScope(this.prisma, user.userId, user.organizationId, user.role);
    const departmentId = scope.departmentBound ? scope.departmentId : null;
    const teams = await this.visibleTeams(user);
    if (teamId) {
      if (!teams.some((team) => team.id === teamId)) {
        throw new ForbiddenException('No tienes acceso a este equipo');
      }
      return { teamIds: [teamId] as string[] | null, belowRoles, departmentId };
    }
    if (userCan(user, 'reports:read_all') && !scope.departmentBound) {
      return { teamIds: null, belowRoles, departmentId: null };
    }
    return {
      teamIds: userCan(user, 'reports:read_all') ? null : teams.map((team) => team.id),
      belowRoles,
      departmentId,
    };
  }

  @Get('teams')
  @RequirePermissions('reports:read')
  @ApiOperation({ summary: 'Equipos que se pueden elegir en el informe' })
  teams(@Req() req: Request & { user: RequestUser }) {
    return this.visibleTeams(req.user);
  }

  @Get('productivity')
  @RequirePermissions('reports:read')
  @ApiOperation({ summary: 'Productividad del periodo (creadas, completadas, tasa, asignados activos)' })
  async productivity(@Req() req: Request & { user: RequestUser }, @Query() query: ReportRangeDto) {
    const range = this.reports.resolveRange(query.from, query.to);
    const scope = await this.audience(req.user, query.teamId);
    return this.reports.productivity(req.user.organizationId, range, scope.teamIds, scope.belowRoles, scope.departmentId);
  }

  @Get('completed-tasks')
  @RequirePermissions('reports:read')
  @ApiOperation({ summary: 'Tareas completadas en el periodo (conteo y muestras recientes)' })
  async completedTasks(@Req() req: Request & { user: RequestUser }, @Query() query: ReportRangeDto) {
    const range = this.reports.resolveRange(query.from, query.to);
    const scope = await this.audience(req.user, query.teamId);
    return this.reports.completedTasks(req.user.organizationId, range, scope.teamIds, scope.belowRoles, scope.departmentId);
  }

  @Get('average-completion-hours')
  @RequirePermissions('reports:read')
  @ApiOperation({ summary: 'Tiempo promedio hasta completar (horas) en el periodo' })
  async averageCompletionHours(
    @Req() req: Request & { user: RequestUser },
    @Query() query: ReportRangeDto,
  ) {
    const range = this.reports.resolveRange(query.from, query.to);
    const scope = await this.audience(req.user, query.teamId);
    const hours = await this.reports.averageCompletionHours(
      req.user.organizationId,
      range,
      scope.teamIds,
      scope.belowRoles, scope.departmentId,
    );
    return {
      period: { from: range.from.toISOString(), to: range.to.toISOString() },
      averageCompletionHours: hours,
    };
  }

  @Get('overdue-tasks')
  @RequirePermissions('reports:read')
  @ApiOperation({ summary: 'Tareas vencidas no completadas (snapshot actual)' })
  async overdueTasks(@Req() req: Request & { user: RequestUser }, @Query() query: ReportRangeDto) {
    const scope = await this.audience(req.user, query.teamId);
    return this.reports.overdueTasks(req.user.organizationId, scope.teamIds, scope.belowRoles, scope.departmentId);
  }

  @Get('performance-by-user')
  @RequirePermissions('reports:read')
  @ApiOperation({ summary: 'Rendimiento por usuario en el periodo' })
  async performanceByUser(@Req() req: Request & { user: RequestUser }, @Query() query: ReportRangeDto) {
    const range = this.reports.resolveRange(query.from, query.to);
    const scope = await this.audience(req.user, query.teamId);
    return this.reports.performanceByUser(
      req.user.organizationId,
      range,
      scope.teamIds,
      scope.belowRoles, scope.departmentId,
    );
  }

  @Get('performance-by-department')
  @RequirePermissions('reports:read')
  @ApiOperation({ summary: 'Rendimiento por departamento (según proyecto del tablero)' })
  async performanceByDepartment(
    @Req() req: Request & { user: RequestUser },
    @Query() query: ReportRangeDto,
  ) {
    const range = this.reports.resolveRange(query.from, query.to);
    const scope = await this.audience(req.user, query.teamId);
    if (scope.teamIds) {
      return this.reports.performanceByTeam(req.user.organizationId, range, scope.teamIds, scope.belowRoles, scope.departmentId);
    }
    return this.reports.performanceByDepartment(req.user.organizationId, range, scope.belowRoles, scope.departmentId);
  }

  @Get('overview')
  @RequirePermissions('reports:read')
  @ApiOperation({ summary: 'Resumen completo de reportes (todas las métricas)' })
  async overview(@Req() req: Request & { user: RequestUser }, @Query() query: ReportRangeDto) {
    const range = this.reports.resolveRange(query.from, query.to);
    const scope = await this.audience(req.user, query.teamId);
    return this.reports.overview(req.user.organizationId, range, scope.teamIds, scope.belowRoles, scope.departmentId);
  }

  @Get('export/pdf')
  @RequirePermissions('reports:export')
  @ApiOperation({ summary: 'Exportar informe en PDF' })
  async exportPdf(@Req() req: Request & { user: RequestUser }, @Query() query: ReportRangeDto) {
    const range = this.reports.resolveRange(query.from, query.to);
    const name = await this.organizationName(req.user.organizationId);
    const scope = await this.audience(req.user, query.teamId);
    const buf = await this.reports.buildPdfBuffer(
      req.user.organizationId,
      range,
      name,
      scope.teamIds,
      scope.belowRoles, scope.departmentId,
    );
    const slug = range.from.toISOString().slice(0, 10);
    return new StreamableFile(buf, {
      type: 'application/pdf',
      disposition: `attachment; filename="taskforge-reporte-${slug}.pdf"`,
    });
  }

  @Get('export/xlsx')
  @RequirePermissions('reports:export')
  @ApiOperation({ summary: 'Exportar informe en Excel (.xlsx)' })
  async exportXlsx(@Req() req: Request & { user: RequestUser }, @Query() query: ReportRangeDto) {
    const range = this.reports.resolveRange(query.from, query.to);
    const name = await this.organizationName(req.user.organizationId);
    const scope = await this.audience(req.user, query.teamId);
    const buf = await this.reports.buildExcelBuffer(
      req.user.organizationId,
      range,
      name,
      scope.teamIds,
      scope.belowRoles, scope.departmentId,
    );
    const slug = range.from.toISOString().slice(0, 10);
    return new StreamableFile(buf, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="taskforge-reporte-${slug}.xlsx"`,
    });
  }
}
