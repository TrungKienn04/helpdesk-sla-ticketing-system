import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Priority } from "./sla-options.js";

export interface ActiveSlaPolicy {
  id: string;
  priority: Priority;
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
}

export interface SlaRepository {
  findActivePolicy(priority: Priority): Promise<ActiveSlaPolicy | null>;
}

// Dùng được với cả PrismaClient lẫn tx client để ticket đọc policy trong cùng giao dịch.
export async function findActivePolicy(
  db: Pick<PrismaClient, "slaPolicy">,
  priority: Priority,
): Promise<ActiveSlaPolicy | null> {
  const policy = await db.slaPolicy.findFirst({
    where: { priority, status: "ACTIVE" },
    select: { id: true, priority: true, firstResponseTargetMinutes: true, resolutionTargetMinutes: true },
  });
  return policy && { ...policy, id: String(policy.id) };
}

export function createSlaRepository(prisma: Pick<PrismaClient, "slaPolicy">): SlaRepository {
  return { findActivePolicy: (priority) => findActivePolicy(prisma, priority) };
}
