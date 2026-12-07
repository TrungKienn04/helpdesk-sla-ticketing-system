import type { Priority, SlaTargets } from "../sla/sla-options.js";
import { type TicketRelation, relationOf } from "./ticket-access.js";

export type IntakeStatus = "PENDING_REVIEW" | "ACCEPTED" | "REJECTED";
export type ProcessingStatus = "OPEN" | "IN_PROGRESS" | "WAITING_FOR_CUSTOMER" | "RESOLVED" | "CLOSED";
export type SlaType = "FIRST_RESPONSE" | "RESOLUTION";
export type SlaStatus = "ACTIVE" | "PAUSED" | "MET" | "BREACHED" | "CANCELLED";

export interface SlaCycleRecord {
  slaType: SlaType;
  status: SlaStatus;
  targetMinutes: number;
  startedAt: Date;
  dueAt: Date;
  completedAt: Date | null;
  breachedAt: Date | null;
}

// Bản ghi nội bộ của repository. Chứa cả trường chỉ dành cho Admin; mapper quyết định phần được trả.
export interface TicketRecord {
  id: string;
  requesterId: string;
  assignedAgentId: string | null;
  subject: string;
  description: string;
  intakeStatus: IntakeStatus;
  processingStatus: ProcessingStatus | null;
  priority: Priority | null;
  firstResponseTargetMinutes: number | null;
  resolutionTargetMinutes: number | null;
  acceptedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  project: { code: string; name: string; handedOverAt: Date | null };
  review: {
    proposedPriority: Priority;
    proposedFirstResponseTargetMinutes: number;
    proposedResolutionTargetMinutes: number;
    reviewedByUserId: string | null;
    reviewedAt: Date | null;
    adjustmentReason: string | null;
    rejectionReason: string | null;
  };
  slaCycles: SlaCycleRecord[];
}

type Targets = SlaTargets & { priority: Priority };

export interface TicketDetail {
  id: string;
  subject: string;
  intakeStatus: IntakeStatus;
  processingStatus: ProcessingStatus | null;
  priority: Priority | null;
  createdAt: string;
  updatedAt: string;
  description: string;
  project: { code: string; name: string; handedOverAt: string | null };
  acceptedAt: string | null;
  review: {
    proposed: Targets;
    confirmed: Targets | null;
    reviewedAt: string | null;
    adjustmentReason: string | null;
    rejectionReason: string | null;
  };
  sla: {
    type: SlaType;
    status: SlaStatus;
    targetMinutes: number;
    startedAt: string;
    dueAt: string;
    completedAt: string | null;
    breachedAt: string | null;
  }[];
}

// Phần chung của ticket theo docs/05 mục 10 (TicketSummary). Dùng cho danh sách.
// assignedAgentId là trường nội bộ để tính quan hệ của Agent, không bao giờ nằm trong response của Admin.
export interface TicketSummaryRecord {
  id: string;
  assignedAgentId: string | null;
  subject: string;
  intakeStatus: IntakeStatus;
  processingStatus: ProcessingStatus | null;
  priority: Priority | null;
  createdAt: Date;
  updatedAt: Date;
}

export type TicketSummary = Omit<TicketSummaryRecord, "assignedAgentId" | "createdAt" | "updatedAt"> & {
  createdAt: string;
  updatedAt: string;
};

export type AdminTicketDetail = Omit<TicketDetail, "review"> & {
  requesterId: string;
  assignedAgentId: string | null;
  review: TicketDetail["review"] & { reviewedByUserId: string | null };
};

const iso = (value: Date) => value.toISOString();
const isoOrNull = (value: Date | null) => (value ? value.toISOString() : null);

// Chọn trường theo danh sách cho phép: không trải nguyên bản ghi nên trường nội bộ không thể lọt ra.
export function toTicketDetail(record: TicketRecord): TicketDetail {
  const { review } = record;
  const confirmed: Targets | null =
    record.priority && record.firstResponseTargetMinutes !== null && record.resolutionTargetMinutes !== null
      ? {
          priority: record.priority,
          firstResponseTargetMinutes: record.firstResponseTargetMinutes,
          resolutionTargetMinutes: record.resolutionTargetMinutes,
        }
      : null;

  return {
    id: record.id,
    subject: record.subject,
    intakeStatus: record.intakeStatus,
    processingStatus: record.processingStatus,
    priority: record.priority,
    createdAt: iso(record.createdAt),
    updatedAt: iso(record.updatedAt),
    description: record.description,
    project: {
      code: record.project.code,
      name: record.project.name,
      handedOverAt: isoOrNull(record.project.handedOverAt),
    },
    acceptedAt: isoOrNull(record.acceptedAt),
    review: {
      proposed: {
        priority: review.proposedPriority,
        firstResponseTargetMinutes: review.proposedFirstResponseTargetMinutes,
        resolutionTargetMinutes: review.proposedResolutionTargetMinutes,
      },
      confirmed,
      reviewedAt: isoOrNull(review.reviewedAt),
      adjustmentReason: review.adjustmentReason,
      rejectionReason: review.rejectionReason,
    },
    sla: record.slaCycles.map((cycle) => ({
      type: cycle.slaType,
      status: cycle.status,
      targetMinutes: cycle.targetMinutes,
      startedAt: iso(cycle.startedAt),
      dueAt: iso(cycle.dueAt),
      completedAt: isoOrNull(cycle.completedAt),
      breachedAt: isoOrNull(cycle.breachedAt),
    })),
  };
}

// Chọn đúng 7 trường theo danh sách cho phép, không trải nguyên bản ghi.
export function toTicketSummary(record: TicketSummaryRecord): TicketSummary {
  return {
    id: record.id,
    subject: record.subject,
    intakeStatus: record.intakeStatus,
    processingStatus: record.processingStatus,
    priority: record.priority,
    createdAt: iso(record.createdAt),
    updatedAt: iso(record.updatedAt),
  };
}

// Agent xem trước khi nhận (docs/05 mục 10). Chỉ dùng cho ticket ACCEPTED/OPEN chưa có người phụ trách.
export interface TicketCandidate {
  id: string;
  subject: string;
  description: string;
  priority: Priority;
  processingStatus: "OPEN";
  relation: "CANDIDATE";
}

export type AgentTicketSummary = TicketSummary & { relation: TicketRelation };
export type AgentAssignedTicketDetail = TicketDetail & { relation: "ASSIGNED_TO_ME" };
export type AgentTicketDetail = TicketCandidate | AgentAssignedTicketDetail;

// Bản ghi ngoài phạm vi đọc không được tới đây (repository đã lọc trong DB). Nếu tới được thì là lỗi hệ thống:
// không trả dữ liệu, ném lỗi để error handler trả 500 đã lọc.
function relationOrThrow(record: Parameters<typeof relationOf>[0], agentId: string): TicketRelation {
  const relation = relationOf(record, agentId);
  if (relation === null) throw new Error("Bản ghi ngoài phạm vi đọc của Agent không được phép trả ra.");
  return relation;
}

export function toAgentTicketSummary(record: TicketSummaryRecord, agentId: string): AgentTicketSummary {
  return { ...toTicketSummary(record), relation: relationOrThrow(record, agentId) };
}

// Chọn trường theo danh sách cho phép. Ứng viên không có dự án, xét duyệt, SLA, người yêu cầu hay người phụ trách.
export function toAgentTicketDetail(record: TicketRecord, agentId: string): AgentTicketDetail {
  const relation = relationOrThrow(record, agentId);
  if (relation === "ASSIGNED_TO_ME") return { ...toTicketDetail(record), relation };
  if (record.priority === null) throw new Error("Ứng viên phải có Priority.");
  return {
    id: record.id,
    subject: record.subject,
    description: record.description,
    priority: record.priority,
    processingStatus: "OPEN",
    relation,
  };
}

export function toAdminTicketDetail(record: TicketRecord): AdminTicketDetail {
  const detail = toTicketDetail(record);
  return {
    ...detail,
    requesterId: record.requesterId,
    assignedAgentId: record.assignedAgentId,
    review: { ...detail.review, reviewedByUserId: record.review.reviewedByUserId },
  };
}
