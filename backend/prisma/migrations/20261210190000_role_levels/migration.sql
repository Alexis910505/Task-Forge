-- Nivel de cada rol en la cadena de mando. Los de fábrica son su propio nivel.
ALTER TABLE "Role" ADD COLUMN "level" TEXT;
UPDATE "Role" SET "level" = "name" WHERE "isSystem" = true;

-- «Gestionar roles menores»: crear, editar y borrar roles por debajo del propio.
UPDATE "Role"
SET "permissions" = array_append("permissions", 'roles:write'),
    "updatedAt" = now()
WHERE "isSystem" = true
  AND "name" IN ('IT', 'DEPT_HEAD', 'SUPERVISOR', 'TEAM_LEAD')
  AND NOT ('roles:write' = ANY("permissions"));
