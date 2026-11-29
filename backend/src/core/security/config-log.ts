import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/** Deja constancia de un cambio de configuración, no de una tarea. */
export function logConfig(
  prisma: Db,
  input: { organizationId: string; userId?: string | null; summary: string },
) {
  return prisma.activityLog.create({
    data: {
      organizationId: input.organizationId,
      userId: input.userId ?? null,
      action: input.summary,
      metadata: { kind: 'config' },
    },
  });
}
