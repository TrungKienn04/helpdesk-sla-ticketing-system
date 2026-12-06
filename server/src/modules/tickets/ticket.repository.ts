import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import type { Priority } from "../sla/sla-options.js";
import { type ActiveSlaPolicy, findActivePolicy } from "../sla/sla.repository.js";
import type { TicketRecord } from "./ticket.mapper.js";

export interface ProjectForCustomer {
  id: string;
  code: string;
  name: string;
  handedOverAt: Date | null;
  supportPolicyStatus: "ACTIVE" | "INACTIVE";
  warrantyDurationDays: number | null;
}

export interface NewPendingTicket {
  project: ProjectForCustomer;
  requesterId: string;
  subject: string;
  description: string;
  priority: Priority;
  slaPolicyId: string;
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
  createdAt: Date;
}

// Các thao tác chạy trong cùng một giao dịch. Service quyết định thứ tự và điều kiện.
export interface TicketOps {
  // Tra theo mã và ID Customer đã xác thực. Mã không tồn tại và mã của Customer khác cùng trả null.
  findProjectForCustomer(code: string, customerId: string): Promise<ProjectForCustomer | null>;
  findActiveSlaPolicy(priority: Priority): Promise<ActiveSlaPolicy | null>;
  // Ghi ticket, bản ghi xét duyệt và sự kiện TICKET_CREATED, theo đúng thứ tự đó.
  insertPendingTicket(input: NewPendingTicket): Promise<TicketRecord>;
}

export interface TicketRepository {
  inTransaction<T>(run: (ops: TicketOps) => Promise<T>): Promise<T>;
  // requesterId có giá trị thì lọc theo chủ sở hữu ngay trong truy vấn. Bỏ trống là phạm vi Admin.
  findDetail(ticketId: string, requesterId?: string): Promise<TicketRecord | null>;
}

const detailInclude = {
  project: { select: { code: true, name: true, handedOverAt: true } },
  intakeReview: true,
  slaCycles: { orderBy: [{ slaType: "asc" }, { cycleNumber: "asc" }] },
} satisfies Prisma.TicketInclude;

type TicketWithDetail = Prisma.TicketGetPayload<{ include: typeof detailInclude }>;

const idOrNull = (value: bigint | null) => (value === null ? null : String(value));

function toRecord(row: TicketWithDetail): TicketRecord | null {
  const { intakeReview } = row;
  // Mỗi ticket luôn có đúng một bản ghi xét duyệt (docs/04 mục 4.4).
  if (!intakeReview) return null;
  return {
    id: String(row.id),
    requesterId: String(row.requesterId),
    assignedAgentId: idOrNull(row.assignedAgentId),
    subject: row.subject,
    description: row.description,
    intakeStatus: row.intakeStatus,
    processingStatus: row.processingStatus,
    priority: row.priority,
    firstResponseTargetMinutes: row.firstResponseTargetMinutes,
    resolutionTargetMinutes: row.resolutionTargetMinutes,
    acceptedAt: row.acceptedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    project: row.project,
    review: {
      proposedPriority: intakeReview.proposedPriority,
      proposedFirstResponseTargetMinutes: intakeReview.proposedFirstResponseTargetMinutes,
      proposedResolutionTargetMinutes: intakeReview.proposedResolutionTargetMinutes,
      reviewedByUserId: idOrNull(intakeReview.reviewedByUserId),
      reviewedAt: intakeReview.reviewedAt,
      adjustmentReason: intakeReview.adjustmentReason,
      rejectionReason: intakeReview.rejectionReason,
    },
    slaCycles: row.slaCycles,
  };
}

function createOps(tx: Prisma.TransactionClient): TicketOps {
  return {
    async findProjectForCustomer(code, customerId) {
      const project = await tx.project.findFirst({
        where: { code, customerId: BigInt(customerId) },
        select: {
          id: true,
          code: true,
          name: true,
          handedOverAt: true,
          supportPolicy: { select: { status: true, warrantyDurationDays: true } },
        },
      });
      if (!project) return null;
      return {
        id: String(project.id),
        code: project.code,
        name: project.name,
        handedOverAt: project.handedOverAt,
        supportPolicyStatus: project.supportPolicy.status,
        warrantyDurationDays: project.supportPolicy.warrantyDurationDays,
      };
    },

    findActiveSlaPolicy: (priority) => findActivePolicy(tx, priority),

    async insertPendingTicket(input) {
      const requesterId = BigInt(input.requesterId);
      const ticket = await tx.ticket.create({
        data: {
          projectId: BigInt(input.project.id),
          requesterId,
          createdByUserId: requesterId,
          subject: input.subject,
          description: input.description,
          intakeStatus: "PENDING_REVIEW",
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        },
      });
      const review = await tx.ticketIntakeReview.create({
        data: {
          ticketId: ticket.id,
          proposedPriority: input.priority,
          proposedSlaPolicyId: BigInt(input.slaPolicyId),
          proposedFirstResponseTargetMinutes: input.firstResponseTargetMinutes,
          proposedResolutionTargetMinutes: input.resolutionTargetMinutes,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        },
      });
      await tx.ticketEvent.create({
        data: {
          ticketId: ticket.id,
          actorUserId: requesterId,
          eventType: "TICKET_CREATED",
          visibility: "CUSTOMER_VISIBLE",
          createdAt: input.createdAt,
        },
      });
      const record = toRecord({
        ...ticket,
        project: {
          code: input.project.code,
          name: input.project.name,
          handedOverAt: input.project.handedOverAt,
        },
        intakeReview: review,
        slaCycles: [],
      });
      // intakeReview vừa được truyền vào nên không thể thiếu.
      if (!record) throw new Error("Thiếu bản ghi xét duyệt vừa tạo.");
      return record;
    },
  };
}

export function createTicketRepository(prisma: Pick<PrismaClient, "$transaction" | "ticket">): TicketRepository {
  return {
    inTransaction: (run) => prisma.$transaction((tx) => run(createOps(tx))),

    async findDetail(ticketId, requesterId) {
      const row = await prisma.ticket.findFirst({
        where: { id: BigInt(ticketId), ...(requesterId !== undefined && { requesterId: BigInt(requesterId) }) },
        include: detailInclude,
      });
      return row && toRecord(row);
    },
  };
}
