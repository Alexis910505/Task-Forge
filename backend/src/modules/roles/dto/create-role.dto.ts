import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayUnique, IsArray, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { COMMAND_CHAIN } from '../../../core/security/role-chain';

export class CreateRoleDto {
  @ApiProperty({ example: 'Supervisor de planta' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({ type: [String], example: ['tasks:read', 'tasks:write'] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  permissions?: string[];

  @ApiPropertyOptional({
    example: 'WORKER',
    description: 'Nivel en la cadena: DEPT_HEAD, SUPERVISOR, TEAM_LEAD o WORKER. Tiene que ser menor que el propio',
  })
  @IsOptional()
  @IsIn(COMMAND_CHAIN)
  level?: string;
}
