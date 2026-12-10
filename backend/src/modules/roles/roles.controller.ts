import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../../core/decorators/permissions.decorator';
import type { Request } from 'express';
import { RequestUser } from '../../core/strategies/jwt.strategy';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';
import { RolesService } from './roles.service';

@ApiTags('roles')
@ApiBearerAuth()
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('permissions')
  @RequirePermissions('users:read')
  @ApiOperation({ summary: 'Catálogo de permisos disponibles' })
  listPermissions() {
    return this.roles.listPermissions();
  }

  @Get()
  @RequirePermissions('users:read')
  @ApiOperation({ summary: 'Listar roles de la organización' })
  findAll(@Req() req: Request & { user: RequestUser }) {
    return this.roles.findAll(req.user.organizationId, {
      role: req.user.role,
      permissions: req.user.permissions,
    });
  }

  @Post()
  @RequirePermissions('roles:write')
  @ApiOperation({ summary: 'Crear un rol por debajo del propio' })
  create(@Req() req: Request & { user: RequestUser }, @Body() dto: CreateRoleDto) {
    return this.roles.create(req.user.organizationId, dto, {
      role: req.user.role,
      permissions: req.user.permissions,
    });
  }

  @Patch(':id')
  @RequirePermissions('roles:write')
  @ApiOperation({ summary: 'Actualizar nombre o permisos del rol' })
  update(
    @Req() req: Request & { user: RequestUser },
    @Param('id') id: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.roles.update(req.user.organizationId, id, dto, {
      role: req.user.role,
      permissions: req.user.permissions,
    });
  }

  @Delete(':id')
  @RequirePermissions('roles:write')
  @ApiOperation({ summary: 'Eliminar un rol sin usuarios por debajo del propio' })
  remove(@Req() req: Request & { user: RequestUser }, @Param('id') id: string) {
    return this.roles.remove(req.user.organizationId, id, {
      role: req.user.role,
      permissions: req.user.permissions,
    });
  }
}
