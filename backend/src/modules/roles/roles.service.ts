import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  ALL_PERMISSIONS,
  canAssignRole,
  canSeeRole,
  isAccessManagerRole,
  roleLevel,
  sanitizePermissions,
  SYSTEM_ROLE_NAMES,
  SYSTEM_ROLE_PERMISSIONS,
  userCan,
  type PermissionKey,
} from '../../core/security/role-permissions';
import { isDepartmentBoundRole, rolesBelow } from '../../core/security/role-chain';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';

type RoleActor = { role: string; permissions?: readonly string[] };

/** Inventario: todos los roles pueden ver activos (editarlos depende del rol). */
const INVENTORY_PERMISSIONS: PermissionKey[] = ['assets:read'];

function withInventoryPermissions(permissions: PermissionKey[]): PermissionKey[] {
  const set = new Set(permissions);
  for (const p of INVENTORY_PERMISSIONS) {
    set.add(p);
  }
  return ALL_PERMISSIONS.filter((p) => set.has(p));
}

@Injectable()
export class RolesService {
  constructor(private readonly prisma: PrismaService) {}

  listPermissions() {
    return { permissions: ALL_PERMISSIONS };
  }

  async findAll(organizationId: string, actor?: { role: string; permissions?: readonly string[] }) {
    const roles = await this.prisma.role.findMany({
      where: { organizationId },
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        level: true,
        permissions: true,
        isSystem: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { users: true } },
      },
    });
    // Cadena de mando: qué permisos recibe cada rol de los de debajo (y de cuál).
    const byName = new Map(roles.filter((r) => r.isSystem).map((r) => [r.name, r.permissions]));
    const mapped = roles.map((r) => {
      const inherited: Record<string, string> = {};
      for (const below of rolesBelow(roleLevel(r))) {
        for (const p of byName.get(below) ?? []) {
          // También si el rol lo tiene marcado: quitárselo solo a él no tendría efecto.
          if (!(p in inherited)) inherited[p] = below;
        }
      }
      return { ...r, inheritedPermissions: inherited };
    });
    if (!actor) return mapped;
    return mapped.filter((r) => canSeeRole(actor, roleLevel(r)));
  }

  async create(organizationId: string, dto: CreateRoleDto, actor: RoleActor) {
    const name = dto.name.trim();
    if (name.length < 2) {
      throw new BadRequestException('El nombre debe tener al menos 2 caracteres');
    }
    const reserved = SYSTEM_ROLE_NAMES.some((n) => n === name.toUpperCase());
    if (reserved && name.toUpperCase() === name) {
      throw new ConflictException('Ese nombre está reservado para un rol de sistema');
    }
    const level = this.allowedLevel(dto.level ?? 'WORKER', actor);
    const permissions = this.limitForActor(
      withInventoryPermissions(sanitizePermissions(dto.permissions)),
      [],
      actor,
    );
    try {
      return await this.prisma.role.create({
        data: {
          organizationId,
          name,
          level,
          permissions,
          isSystem: false,
        },
        select: {
          id: true,
          name: true,
          level: true,
          permissions: true,
          isSystem: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { users: true } },
        },
      });
    } catch {
      throw new ConflictException('Ya existe un rol con ese nombre');
    }
  }

  async update(
    organizationId: string,
    id: string,
    dto: UpdateRoleDto,
    actor: RoleActor,
  ) {
    const role = await this.ensure(organizationId, id);
    this.assertActorCanEdit(role, actor);
    const data: { name?: string; level?: string; permissions?: string[] } = {};

    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (name.length < 2) {
        throw new BadRequestException('El nombre debe tener al menos 2 caracteres');
      }
      if (role.isSystem && name !== role.name) {
        throw new BadRequestException('No se puede renombrar un rol de sistema');
      }
      data.name = name;
    }

    if (dto.permissions !== undefined) {
      data.permissions = this.limitForActor(
        withInventoryPermissions(sanitizePermissions(dto.permissions)),
        role.permissions,
        actor,
      );
    }

    if (dto.level !== undefined && dto.level !== role.level) {
      if (role.isSystem) {
        throw new BadRequestException('El nivel de un rol de fábrica no se cambia');
      }
      data.level = this.allowedLevel(dto.level, actor);
    }

    try {
      return await this.prisma.role.update({
        where: { id },
        data,
        select: {
          id: true,
          name: true,
          level: true,
          permissions: true,
          isSystem: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { users: true } },
        },
      });
    } catch {
      throw new ConflictException('Ya existe un rol con ese nombre');
    }
  }

  async remove(organizationId: string, id: string, actor: RoleActor) {
    const role = await this.ensure(organizationId, id);
    this.assertActorCanEdit(role, actor);
    if (role.isSystem && !isAccessManagerRole(actor.role)) {
      throw new ForbiddenException('Los roles de fábrica no se borran. Solo los que creó la empresa');
    }
    if (role.name === 'ADMIN') {
      throw new BadRequestException(
        'El rol de administrador no se puede eliminar: la organización quedaría sin administración',
      );
    }
    const users = await this.prisma.user.count({ where: { roleId: id } });
    if (users > 0) {
      throw new ConflictException('Reasigna los usuarios de este rol antes de eliminarlo');
    }
    await this.prisma.role.delete({ where: { id } });
    return { deleted: true };
  }

  /** Crea los roles de sistema con permisos por defecto (bootstrap de org). */
  static systemRoleCreates(organizationId: string) {
    return SYSTEM_ROLE_NAMES.map((name) => ({
      organizationId,
      name,
      level: name,
      isSystem: true,
      permissions: [...SYSTEM_ROLE_PERMISSIONS[name]],
    }));
  }

  /** Nadie edita un rol de su mismo nivel ni uno por encima. Ver todos los roles no cambia eso. */
  private assertActorCanEdit(role: { name: string; level: string | null }, actor: RoleActor) {
    const level = roleLevel(role);
    if (level === actor.role) {
      throw new ForbiddenException('No puedes modificar un rol de tu mismo nivel');
    }
    if (!canAssignRole(actor.role, level)) {
      throw new ForbiddenException('Solo puedes modificar los roles que están por debajo del tuyo');
    }
  }

  /** El nivel de un rol nuevo: uno de la cadena de mando, por debajo de quien lo crea. */
  private allowedLevel(level: string, actor: RoleActor): string {
    if (!isDepartmentBoundRole(level) || level === actor.role || !canAssignRole(actor.role, level)) {
      throw new ForbiddenException('El nivel del rol tiene que estar por debajo del tuyo');
    }
    return level;
  }

  /**
   * Nadie marca ni desmarca un permiso que él no tiene: los permisos suben por la cadena y
   * darlo a un rol de debajo sería dárselo a uno mismo. Lo que el rol ya tenía se conserva.
   * Informática está fuera de la cadena y configura todos, menos los de la plataforma.
   */
  private limitForActor(
    requested: PermissionKey[],
    current: readonly string[],
    actor: RoleActor,
  ): PermissionKey[] {
    const wanted = new Set<string>(requested);
    const had = new Set(current);
    const canToggle = (p: PermissionKey) =>
      actor.role === 'ADMIN' ||
      (!p.startsWith('platform:') && (actor.role === 'IT' || userCan(actor, p)));
    return ALL_PERMISSIONS.filter((p) =>
      canToggle(p) || INVENTORY_PERMISSIONS.includes(p) ? wanted.has(p) : had.has(p),
    );
  }

  private async ensure(organizationId: string, id: string) {
    const role = await this.prisma.role.findFirst({ where: { id, organizationId } });
    if (!role) {
      throw new NotFoundException('Rol no encontrado');
    }
    return role;
  }
}
