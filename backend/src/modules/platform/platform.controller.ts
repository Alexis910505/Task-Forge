import {
  BadRequestException,
  Body,
  Controller,
  FileTypeValidator,
  Get,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  Patch,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsOptional, IsString, MinLength } from 'class-validator';
import type { Express, Request } from 'express';
import { RequirePermissions } from '../../core/decorators/permissions.decorator';
import { mailLanguage } from '../../core/mail/mail-templates';
import type { RequestUser } from '../../core/strategies/jwt.strategy';
import {
  MAX_ORG_FAVICON_BYTES,
  MAX_ORG_LOGO_BYTES,
  ORG_BRANDING_MIME,
  organizationBrandingMulter,
  parseBrandingKind,
} from '../organizations/organization-branding.upload';
import { PlatformService } from './platform.service';

class CreateItUserDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(1)
  firstName!: string;

  @IsString()
  @MinLength(1)
  lastName!: string;
}

class RenameCompanyDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  timezone?: string;
}

class ItActiveDto {
  @IsBoolean()
  isActive!: boolean;
}

@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform')
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get('stats')
  @RequirePermissions('platform:read')
  @ApiOperation({ summary: 'Cifras de uso de la aplicación. No incluye el detalle de la empresa.' })
  stats(@Req() req: Request & { user: RequestUser }) {
    return this.platform.stats(req.user.organizationId);
  }

  @Post('it-user')
  @RequirePermissions('platform:read')
  @ApiOperation({ summary: 'Crear la cuenta de informática. No crea otros roles.' })
  createIt(@Req() req: Request & { user: RequestUser }, @Body() dto: CreateItUserDto) {
    return this.platform.createItUser(req.user.organizationId, dto, req.user.email, req.user.userId, mailLanguage(req.headers['accept-language']));
  }

  @Patch('it-user/:id')
  @RequirePermissions('platform:read')
  @ApiOperation({ summary: 'Activar o desactivar una cuenta de informática' })
  setItActive(
    @Req() req: Request & { user: RequestUser },
    @Param('id') id: string,
    @Body() dto: ItActiveDto,
  ) {
    return this.platform.setItActive(req.user.organizationId, id, dto.isActive, req.user.userId);
  }

  @Post('it-user/:id/invite')
  @RequirePermissions('platform:read')
  @ApiOperation({ summary: 'Reenviar el enlace de entrada de una cuenta de informática' })
  resendIt(@Req() req: Request & { user: RequestUser }, @Param('id') id: string) {
    return this.platform.resendItInvite(req.user.organizationId, id, req.user.email, req.user.userId, mailLanguage(req.headers['accept-language']));
  }

  @Post('security/password-login')
  @RequirePermissions('platform:read')
  @ApiOperation({ summary: 'Dejar de exigir Microsoft para entrar' })
  allowPassword(@Req() req: Request & { user: RequestUser }) {
    return this.platform.allowPasswordLogin(req.user.organizationId, req.user.userId);
  }

  @Patch('company')
  @RequirePermissions('platform:read')
  @ApiOperation({ summary: 'Cambiar el nombre o la zona horaria de la empresa' })
  rename(@Req() req: Request & { user: RequestUser }, @Body() dto: RenameCompanyDto) {
    return this.platform.updateCompany(req.user.organizationId, dto, req.user.userId);
  }

  @Post('branding/:kind')
  @RequirePermissions('platform:read')
  @ApiOperation({ summary: 'Subir el logo o el icono de la empresa' })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: organizationBrandingMulter,
      limits: { fileSize: MAX_ORG_LOGO_BYTES },
    }),
  )
  upload(
    @Req() req: Request & { user: RequestUser },
    @Param('kind') kindParam: string,
    @UploadedFile(
      new ParseFilePipe({
        fileIsRequired: true,
        validators: [
          new MaxFileSizeValidator({ maxSize: MAX_ORG_LOGO_BYTES }),
          new FileTypeValidator({ fileType: ORG_BRANDING_MIME, fallbackToMimetype: true }),
        ],
      }),
    )
    file: Express.Multer.File,
  ) {
    const kind = parseBrandingKind(kindParam);
    if (kind === 'favicon' && file.size > MAX_ORG_FAVICON_BYTES) {
      throw new BadRequestException('El icono no puede superar 1 MB');
    }
    return this.platform.uploadBranding(req.user.organizationId, kind, file, req.user.userId);
  }
}
