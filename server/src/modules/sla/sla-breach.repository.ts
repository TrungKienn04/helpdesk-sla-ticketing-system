import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";

import { breachedEvent } from "../tickets/ticket.service.js";

export interface SlaBreachBatchResult {
  scanned: number;
  marked: number;
  failed: number;
  nextCursor: SlaBreachCursor | null;
}

export interface SlaBreachCursor {
  dueAt: Date;
  id: bigint;
}

export interface SlaBreachRepository {
  markDueCycles(at: Date, limit: number, after?: SlaBreachCursor | null): Promise<SlaBreachBatchResult>;
}

type Candidate = { id: bigint; ticketId: bigint; dueAt: Date };

type LockedTicket = {
  intakeStatus: string;
  processingStatus: string | null;
};

function canHaveActiveCycle(slaType: "FIRST_RESPONSE" | "RESOLUTION", ticket: LockedTicket): boolean {
  if (ticket.intakeStatus !== "ACCEPTED") return false;
  if (slaType === "RESOLUTION") {
    return ticket.processingStatus === "OPEN" || ticket.processingStatus === "IN_PROGRESS";
  }
  return (
    ticket.processingStatus === "OPEN" ||
    ticket.processingStatus === "IN_PROGRESS" ||
    ticket.processingStatus === "WAITING_FOR_CUSTOMER"
  );
}

async function markCandidate(
  tx: Prisma.TransactionClient,
  candidate: Candidate,
  at: Date,
): Promise<boolean> {
  // Match the lock order used by ticket mutations: ticket first, then its SLA cycle.
  const tickets = await tx.$queryRaw<LockedTicket[]>`
    SELECT CAST(intake_status AS CHAR) AS intakeStatus,
           CAST(processing_status AS CHAR) AS processingStatus
    FROM tickets WHERE id = ${candidate.ticketId} FOR UPDATE`;
  const ticket = tickets[0];
  if (!ticket) return false;

  const cycleIds = await tx.$queryRaw<{ id: string }[]>`
    SELECT CAST(id AS CHAR) AS id
    FROM ticket_sla_cycles
    WHERE id = ${candidate.id} AND ticket_id = ${candidate.ticketId}
    FOR UPDATE`;
  const lockedId = cycleIds[0]?.id;
  if (!lockedId) return false;

  const cycle = await tx.ticketSlaCycle.findUniqueOrThrow({
    where: { id: BigInt(lockedId) },
    select: { id: true, slaType: true, status: true, dueAt: true, completedAt: true, breachedAt: true },
  });
  if (
    cycle.status !== "ACTIVE" ||
    cycle.completedAt !== null ||
    cycle.breachedAt !== null ||
    cycle.dueAt.getTime() >= at.getTime() ||
    !canHaveActiveCycle(cycle.slaType, ticket)
  ) {
    return false;
  }

  const updated = await tx.ticketSlaCycle.updateMany({
    where: {
      id: cycle.id,
      status: "ACTIVE",
      completedAt: null,
      breachedAt: null,
      dueAt: { lt: at },
    },
    data: { status: "BREACHED", breachedAt: at, updatedAt: at },
  });
  if (updated.count !== 1) return false;

  const event = breachedEvent({
    id: String(cycle.id),
    slaType: cycle.slaType,
    status: cycle.status,
    dueAt: cycle.dueAt,
    completedAt: cycle.completedAt,
    breachedAt: cycle.breachedAt,
  });
  await tx.ticketEvent.create({
    data: {
      ticketId: candidate.ticketId,
      actorUserId: null,
      eventType: event.eventType,
      visibility: event.visibility,
      beforeData: event.beforeData,
      afterData: event.afterData,
      metadata: event.metadata,
      createdAt: at,
    },
  });
  return true;
}

export function createSlaBreachRepository(
  prisma: Pick<PrismaClient, "$transaction" | "ticketSlaCycle">,
): SlaBreachRepository {
  return {
    async markDueCycles(at, limit, after) {
      const candidates = await prisma.ticketSlaCycle.findMany({
        where: {
          status: "ACTIVE",
          completedAt: null,
          breachedAt: null,
          dueAt: { lt: at },
          AND: [
            {
              OR: [
                {
                  slaType: "FIRST_RESPONSE",
                  ticket: {
                    is: {
                      intakeStatus: "ACCEPTED",
                      processingStatus: { in: ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER"] },
                    },
                  },
                },
                {
                  slaType: "RESOLUTION",
                  ticket: {
                    is: {
                      intakeStatus: "ACCEPTED",
                      processingStatus: { in: ["OPEN", "IN_PROGRESS"] },
                    },
                  },
                },
              ],
            },
            ...(after
              ? [
                  {
                    OR: [
                      { dueAt: { gt: after.dueAt } },
                      { dueAt: after.dueAt, id: { gt: after.id } },
                    ],
                  },
                ]
              : []),
          ],
        },
        orderBy: [{ dueAt: "asc" }, { id: "asc" }],
        take: limit,
        select: { id: true, ticketId: true, dueAt: true },
      });

      let marked = 0;
      let failed = 0;
      for (const candidate of candidates) {
        try {
          const changed = await prisma.$transaction((tx) => markCandidate(tx, candidate, at));
          if (changed) marked += 1;
        } catch {
          // A failing candidate rolls back its own transaction; keep processing this bounded batch.
          failed += 1;
        }
      }
      const last = candidates.at(-1);
      return {
        scanned: candidates.length,
        marked,
        failed,
        nextCursor: last ? { dueAt: last.dueAt, id: last.id } : null,
      };
    },
  };
}
