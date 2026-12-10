-- Última vez que cada persona usó la aplicación.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lastSeenAt" TIMESTAMP(3);

-- Punto de partida: la sesión más reciente que sigue guardada.
UPDATE "User" u
SET "lastSeenAt" = s."last"
FROM (SELECT "userId", MAX("createdAt") AS "last" FROM "RefreshToken" GROUP BY "userId") s
WHERE s."userId" = u."id" AND u."lastSeenAt" IS NULL;
