import type { Priority, SlaTargets } from "../sla/sla-options.js";
import type { Role } from "../../shared/auth/authenticate.js";
import { type TicketRelation, relationOf } from "./ticket-access.js";
import type { EventRecord, MessageRecord, NotificationRecord } from "./ticket.repository.js";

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

function effectiveSlaStatus(
  record: TicketRecord,
  cycle: SlaCycleRecord,
  at: Date,
): SlaStatus {
  if (
    record.intakeStatus !== "ACCEPTED" ||
    cycle.status !== "ACTIVE" ||
    cycle.completedAt !== null ||
    cycle.breachedAt !== null
  ) {
    return cycle.status;
  }

  const eligibleProcessingStatuses =
    cycle.slaType === "FIRST_RESPONSE"
      ? ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER"]
      : ["OPEN", "IN_PROGRESS"];
  if (!record.processingStatus || !eligibleProcessingStatuses.includes(record.processingStatus)) return cycle.status;

  // GET reports the effective overdue state without writing status/breachedAt.
  return cycle.dueAt.getTime() < at.getTime() ? "BREACHED" : cycle.status;
}

// Chọn trường theo danh sách cho phép: không trải nguyên bản ghi nên trường nội bộ không thể lọt ra.
export function toTicketDetail(record: TicketRecord, effectiveAt?: Date): TicketDetail {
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
      status: effectiveAt ? effectiveSlaStatus(record, cycle, effectiveAt) : cycle.status,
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
export function toAgentTicketDetail(record: TicketRecord, agentId: string, effectiveAt?: Date): AgentTicketDetail {
  const relation = relationOrThrow(record, agentId);
  if (relation === "ASSIGNED_TO_ME") return { ...toTicketDetail(record, effectiveAt), relation };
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

export function toAdminTicketDetail(record: TicketRecord, effectiveAt?: Date): AdminTicketDetail {
  const detail = toTicketDetail(record, effectiveAt);
  return {
    ...detail,
    requesterId: record.requesterId,
    assignedAgentId: record.assignedAgentId,
    review: { ...detail.review, reviewedByUserId: record.review.reviewedByUserId },
  };
}

// docs/05 mục 10: SlaCycle trong TransitionResult. `pausedAt` chỉ có khi chu kỳ đang PAUSED.
export interface ProcessingSlaCycleRecord extends SlaCycleRecord {
  // Thời điểm bắt đầu khoảng tạm dừng đang mở; null khi không có khoảng đang mở.
  pausedAt: Date | null;
}

export interface TransitionResultRecord {
  ticketId: string;
  processingStatus: ProcessingStatus;
  occurredAt: Date;
  messageId?: string;
  sla?: ProcessingSlaCycleRecord[];
}

export interface SlaCycleView {
  type: SlaType;
  status: SlaStatus;
  targetMinutes: number;
  startedAt: string;
  dueAt: string;
  completedAt: string | null;
  breachedAt: string | null;
  pausedAt?: string;
}

export interface TransitionResult {
  ticketId: string;
  processingStatus: ProcessingStatus;
  occurredAt: string;
  messageId?: string;
  sla?: SlaCycleView[];
}

// Chọn trường theo danh sách cho phép. `pausedAt` chỉ xuất hiện khi chu kỳ đang PAUSED và có khoảng tạm dừng mở.
export function toSlaCycleView(cycle: ProcessingSlaCycleRecord): SlaCycleView {
  return {
    type: cycle.slaType,
    status: cycle.status,
    targetMinutes: cycle.targetMinutes,
    startedAt: iso(cycle.startedAt),
    dueAt: iso(cycle.dueAt),
    completedAt: isoOrNull(cycle.completedAt),
    breachedAt: isoOrNull(cycle.breachedAt),
    ...(cycle.status === "PAUSED" && cycle.pausedAt !== null && { pausedAt: iso(cycle.pausedAt) }),
  };
}

export function toTransitionResult(record: TransitionResultRecord): TransitionResult {
  return {
    ticketId: record.ticketId,
    processingStatus: record.processingStatus,
    occurredAt: iso(record.occurredAt),
    ...(record.messageId !== undefined && { messageId: record.messageId }),
    ...(record.sla !== undefined && { sla: record.sla.map(toSlaCycleView) }),
  };
}

// docs/05 mục 10: Message. Customer không bao giờ nhận INTERNAL: nếu repository trả nhầm thì là lỗi hệ thống,
// không trả dữ liệu mà ném lỗi để error handler trả 500 đã lọc.
export interface MessageView {
  id: string;
  ticketId: string;
  body: string;
  visibility: MessageRecord["visibility"];
  createdAt: string;
  author: { fullName: string; role: Role };
}

export function toMessageView(record: MessageRecord, viewerRole: Role): MessageView {
  if (viewerRole === "CUSTOMER" && record.visibility !== "PUBLIC") {
    throw new Error("Tin nhắn nội bộ không được phép trả cho Customer.");
  }
  return {
    id: record.id,
    ticketId: record.ticketId,
    body: record.body,
    visibility: record.visibility,
    createdAt: iso(record.createdAt),
    author: { fullName: record.author.fullName, role: record.author.role },
  };
}

export interface TicketEventView {
  id: string;
  eventType: string;
  createdAt: string;
  relatedMessageId?: string;
  beforeStatus?: ProcessingStatus;
  afterStatus?: ProcessingStatus;
}

// docs/04 mục 4.10, bảng mức hiển thị theo loại sự kiện. Chọn trường theo danh sách cho phép; không trả
// before_data, after_data, metadata hay actor_user_id thô.
const EVENTS_WITH_STATUS: ReadonlySet<string> = new Set(["INTAKE_ACCEPTED", "INTAKE_ADJUSTED", "TICKET_CLOSED"]);
const EVENTS_WITH_STATUS_AND_MESSAGE: ReadonlySet<string> = new Set([
  "STATUS_CHANGED",
  "PUBLIC_REPLY_ADDED",
  "TICKET_RESOLVED",
]);
const PROCESSING_STATUSES: readonly string[] = ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "RESOLVED", "CLOSED"];

function processingStatusOf(data: unknown): ProcessingStatus | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const value = (data as Record<string, unknown>).processingStatus;
  return typeof value === "string" && PROCESSING_STATUSES.includes(value) ? (value as ProcessingStatus) : undefined;
}

export function toEventView(record: EventRecord, viewerRole: Role): TicketEventView {
  // Phòng thủ nhiều lớp: repository đã lọc trong truy vấn. Nếu sự kiện STAFF_ONLY tới được Customer thì là lỗi hệ thống.
  if (viewerRole === "CUSTOMER" && record.visibility !== "CUSTOMER_VISIBLE") {
    throw new Error("Sự kiện chỉ dành cho nhân viên không được phép trả cho Customer.");
  }
  const view: TicketEventView = { id: record.id, eventType: record.eventType, createdAt: iso(record.createdAt) };

  const withMessage =
    EVENTS_WITH_STATUS_AND_MESSAGE.has(record.eventType) ||
    // Ghi chú nội bộ chỉ tới được nhân viên (đã chặn ở trên); nhân viên được biết tin nhắn liên quan.
    record.eventType === "INTERNAL_NOTE_ADDED";
  if (EVENTS_WITH_STATUS.has(record.eventType) || EVENTS_WITH_STATUS_AND_MESSAGE.has(record.eventType)) {
    const beforeStatus = processingStatusOf(record.beforeData);
    const afterStatus = processingStatusOf(record.afterData);
    if (beforeStatus) view.beforeStatus = beforeStatus;
    if (afterStatus) view.afterStatus = afterStatus;
  }
  // relatedMessageId chỉ trả khi người xem được đọc chính tin nhắn đó: Customer chỉ đọc PUBLIC.
  const messageReadable = viewerRole !== "CUSTOMER" || record.relatedMessageVisibility === "PUBLIC";
  if (withMessage && record.relatedMessageId !== null && messageReadable) view.relatedMessageId = record.relatedMessageId;
  return view;
}

export interface NotificationView {
  id: string;
  eventType: string;
  title: string;
  body: string;
  ticketId: string | null;
  readAt: string | null;
  createdAt: string;
}

// Chọn đúng bảy trường theo docs/05 mục 10. payload là dữ liệu nội bộ, không bao giờ trả.
export function toNotificationView(record: NotificationRecord): NotificationView {
  return {
    id: record.id,
    eventType: record.eventType,
    title: record.title,
    body: record.body,
    ticketId: record.ticketId,
    readAt: isoOrNull(record.readAt),
    createdAt: iso(record.createdAt),
  };
}
