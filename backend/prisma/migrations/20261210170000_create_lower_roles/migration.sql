-- Jefe de departamento, supervisor y jefe de equipo pueden crear usuarios de los roles
-- que tienen por debajo. La jerarquía y el departamento los limita la aplicación.
UPDATE "Role"
SET "permissions" = array_append("permissions", 'users:assign_roles'),
    "updatedAt" = now()
WHERE "isSystem" = true
  AND "name" IN ('DEPT_HEAD', 'SUPERVISOR', 'TEAM_LEAD')
  AND NOT ('users:assign_roles' = ANY("permissions"));
