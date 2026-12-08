import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";

// docs/05 mục 10 và 11.7. Phạm vi lọc ngay trong truy vấn: Admin xem workspace, Agent chỉ ticket mình phụ trách.
export type ReportScope = { kind: "ALL" } | { kind: "AGENT"; agentId: string };

export const INTAKE_STATUSES = ["PENDING_REVIEW", "ACCEPTED", "REJECTED"] as const;
export const PROCESSING_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "RESOLVED", "CLOSED"] as const;
export const SLA_TYPES = ["FIRST_RESPONSE", "RESOLUTION"] as const;

export type IntakeStatus = (typeof INTAKE_STATUSES)[number];
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];
export type SlaType = (typeof SLA_TYPES)[number];

export interface TicketReport {
  total: number;
  byIntakeStatus: Record<IntakeStatus, number>;
  byProcessingStatus: Record<ProcessingStatus, number>;
}

export interface SlaReport {
  byType: Record<SlaType, { met: number; breachedCompleted: number; breachedIncomplete: number }>;
}

export interface ReportRepository {
  ticketReport(scope: ReportScope): Promise<TicketReport>;
  slaReport(scope: ReportScope): Promise<SlaReport>;
}

const ticketWhere = (scope: ReportScope): Prisma.TicketWhereInput =>
  scope.kind === "ALL" ? {} : { assignedAgentId: BigInt(scope.agentId) };

const zeroed = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;

export function createReportRepository(prisma: Pick<PrismaClient, "$transaction">): ReportRepository {
  return {
    // Mọi nhóm đều có giá trị, 0 khi chưa có bản ghi. Ticket chưa có trạng thái xử lý chỉ được đếm ở nhóm xét duyệt.
    ticketReport: (scope) =>
      prisma.$transaction(
        async (tx) => {
          const where = ticketWhere(scope);
          const byIntake = await tx.ticket.groupBy({ by: ["intakeStatus"], where, _count: { _all: true } });
          const byProcessing = await tx.ticket.groupBy({
            by: ["processingStatus"],
            where: { ...where, processingStatus: { not: null } },
            _count: { _all: true },
          });
          const byIntakeStatus = zeroed(INTAKE_STATUSES);
          for (const row of byIntake) byIntakeStatus[row.intakeStatus] = row._count._all;
          const byProcessingStatus = zeroed(PROCESSING_STATUSES);
          for (const row of byProcessing) if (row.processingStatus) byProcessingStatus[row.processingStatus] = row._count._all;
          const total = INTAKE_STATUSES.reduce((sum, key) => sum + byIntakeStatus[key], 0);
          return { total, byIntakeStatus, byProcessingStatus };
        },
        { isolationLevel: "RepeatableRead" },
      ),

    // Chỉ chu kỳ MET hoặc BREACHED (docs/05 mục 10). Chu kỳ ACTIVE, PAUSED hay CANCELLED không được đếm.
    // BREACHED tách theo completedAt: có giá trị là trễ đã hoàn thành, còn trống là trễ chưa hoàn thành.
    slaReport: (scope) =>
      prisma.$transaction(
        async (tx) => {
          const ticket = ticketWhere(scope);
          const base: Prisma.TicketSlaCycleWhereInput = { ticket };
          const met = await tx.ticketSlaCycle.groupBy({
            by: ["slaType"],
            where: { ...base, status: "MET" },
            _count: { _all: true },
          });
          const completed = await tx.ticketSlaCycle.groupBy({
            by: ["slaType"],
            where: { ...base, status: "BREACHED", completedAt: { not: null } },
            _count: { _all: true },
          });
          const incomplete = await tx.ticketSlaCycle.groupBy({
            by: ["slaType"],
            where: { ...base, status: "BREACHED", completedAt: null },
            _count: { _all: true },
          });
          const byType = Object.fromEntries(
            SLA_TYPES.map((type) => [type, { met: 0, breachedCompleted: 0, breachedIncomplete: 0 }]),
          ) as SlaReport["byType"];
          for (const row of met) byType[row.slaType].met = row._count._all;
          for (const row of completed) byType[row.slaType].breachedCompleted = row._count._all;
          for (const row of incomplete) byType[row.slaType].breachedIncomplete = row._count._all;
          return { byType };
        },
        { isolationLevel: "RepeatableRead" },
      ),
  };
}
