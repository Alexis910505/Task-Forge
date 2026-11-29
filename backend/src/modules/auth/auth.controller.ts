import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { IsString, MinLength } from 'class-validator';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { LogoutDto } from './dto/logout.dto';
import { Public } from '../../core/decorators/public.decorator';
import { PublicSignupGuard } from '../../core/guards/public-signup.guard';
import { JwtRefreshGuard } from '../../core/guards/jwt-refresh.guard';
import type { Request } from 'express';
import { RequestUser } from '../../core/strategies/jwt.strategy';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { clientIp } from '../../core/security/org-policy';
import { ClientSessionDto } from './dto/client-session.dto';

class ReplacePasswordDto extends LoginDto {
  @IsString()
  @MinLength(8)
  newPassword!: string;
}

class TotpCodeDto {
  @IsString()
  @MinLength(6)
  code!: string;
}

class TotpEnrollDto extends ClientSessionDto {
  @IsString()
  enrollToken!: string;

  @IsString()
  @MinLength(6)
  code!: string;
}

class DisableTotpDto {
  @IsString()
  @MinLength(1)
  password!: string;

  @IsString()
  @MinLength(6)
  code!: string;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @UseGuards(PublicSignupGuard)
  @Post('register')
  @ApiOperation({ summary: 'Registro público (rol Worker por defecto)' })
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public()
  @Post('login')
  @ApiOperation({ summary: 'Login con email y contraseña' })
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.auth.login(dto, clientIp(req));
  }

  @Public()
  @Post('password-expired')
  @ApiOperation({ summary: 'Cambiar una contraseña que ya cumplió 90 días y entrar' })
  replaceExpired(@Body() dto: ReplacePasswordDto, @Req() req: Request) {
    return this.auth.replaceExpiredPassword(dto, clientIp(req));
  }

  @Public()
  @Post('totp/enroll')
  @ApiOperation({ summary: 'Confirmar el código exigido por la empresa y entrar' })
  enrollTotp(@Body() dto: TotpEnrollDto) {
    return this.auth.confirmTotpEnroll(dto.enrollToken, dto.code, dto);
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('totp/start')
  @ApiOperation({ summary: 'Empezar a configurar el código de autenticación' })
  startTotp(@Req() req: Request & { user: RequestUser }) {
    return this.auth.startTotp(req.user.userId);
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('totp/confirm')
  @ApiOperation({ summary: 'Activar el código de autenticación' })
  confirmTotp(@Req() req: Request & { user: RequestUser }, @Body() dto: TotpCodeDto) {
    return this.auth.confirmTotp(req.user.userId, dto.code);
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('totp/disable')
  @ApiOperation({ summary: 'Desactivar el código de autenticación' })
  disableTotp(@Req() req: Request & { user: RequestUser }, @Body() dto: DisableTotpDto) {
    return this.auth.disableTotp(req.user.userId, dto.password, dto.code);
  }

  @Public()
  @UseGuards(JwtRefreshGuard)
  @Post('refresh')
  @ApiOperation({ summary: 'Renovar access token' })
  refresh(
    @Body() _dto: RefreshTokenDto,
    @Req() req: Request & { user: RequestUser & { refreshToken: string } },
  ) {
    return this.auth.refresh(req.user.userId, req.user.refreshToken);
  }

  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Post('logout')
  @ApiOperation({
    summary:
      'Cerrar sesión. Con refreshToken en el body solo invalida ese dispositivo; sin él, todas las sesiones.',
  })
  logout(
    @Req() req: Request & { user: RequestUser },
    @Body() dto: LogoutDto,
  ) {
    return this.auth.logout(req.user.userId, dto.refreshToken);
  }
}
