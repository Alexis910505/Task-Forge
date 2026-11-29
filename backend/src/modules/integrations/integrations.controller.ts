import { Body, Controller, Delete, Get, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsString, IsUrl, MinLength } from 'class-validator';
import type { Request } from 'express';
import { RequirePermissions } from '../../core/decorators/permissions.decorator';
import type { RequestUser } from '../../core/strategies/jwt.strategy';
import { IntegrationsService } from './integrations.service';

class CreateKeyDto {
  @IsString()
  @MinLength(2)
  name!: string;
}

class CreateWebhookDto {
  @IsUrl({ require_protocol: true, require_tld: false, protocols: ['http', 'https'] })
  url!: string;
}

@ApiTags('integrations')
@ApiBearerAuth()
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get('keys')
  @RequirePermissions('organizations:read')
  @ApiOperation({ summary: 'Claves API activas (sin el secreto)' })
  keys(@Req() req: Request & { user: RequestUser }) {
    return this.integrations.listKeys(req.user.organizationId);
  }

  @Post('keys')
  @RequirePermissions('organizations:write')
  @ApiOperation({ summary: 'Crear una clave. El secreto solo sale en esta respuesta.' })
  createKey(@Req() req: Request & { user: RequestUser }, @Body() dto: CreateKeyDto) {
    return this.integrations.createKey(req.user, dto.name);
  }

  @Delete('keys/:id')
  @RequirePermissions('organizations:write')
  @ApiOperation({ summary: 'Revocar una clave' })
  revoke(@Req() req: Request & { user: RequestUser }, @Param('id') id: string) {
    return this.integrations.revokeKey(req.user.organizationId, id);
  }

  @Get('webhooks')
  @RequirePermissions('organizations:read')
  @ApiOperation({ summary: 'Webhooks de la organización' })
  webhooks(@Req() req: Request & { user: RequestUser }) {
    return this.integrations.listWebhooks(req.user.organizationId);
  }

  @Post('webhooks')
  @RequirePermissions('organizations:write')
  @ApiOperation({ summary: 'Crear un webhook. El secreto para firmar solo sale en esta respuesta.' })
  createWebhook(@Req() req: Request & { user: RequestUser }, @Body() dto: CreateWebhookDto) {
    return this.integrations.createWebhook(req.user, dto.url);
  }

  @Delete('webhooks/:id')
  @RequirePermissions('organizations:write')
  @ApiOperation({ summary: 'Eliminar un webhook' })
  removeWebhook(@Req() req: Request & { user: RequestUser }, @Param('id') id: string) {
    return this.integrations.removeWebhook(req.user.organizationId, id);
  }
}
