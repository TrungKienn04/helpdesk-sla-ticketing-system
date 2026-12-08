// Kiểu theo docs/05 mục 10. ID luôn là chuỗi. Thời điểm là chuỗi ISO 8601 UTC, chỉ định dạng ở lớp hiển thị.
export type Role = "CUSTOMER" | "AGENT" | "ADMIN";

export interface User {
  id: string;
  fullName: string;
  email: string;
  role: Role;
}

export interface LoginResult {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  user: User;
}

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
}

export interface ApiSuccess<T> {
  data: T;
  pagination?: Pagination;
}

export interface FieldIssue {
  field: string;
  message: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: FieldIssue[];
  };
}

// ---- Tickets và SLA (theo handler của backend; docs/05 mục 10 và 11.2–11.3) ----
export type Priority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";
export type IntakeStatus = "PENDING_REVIEW" | "ACCEPTED" | "REJECTED";
export type ProcessingStatus = "OPEN" | "IN_PROGRESS" | "WAITING_FOR_CUSTOMER" | "RESOLVED" | "CLOSED";
export type SlaType = "FIRST_RESPONSE" | "RESOLUTION";
export type SlaStatus = "ACTIVE" | "PAUSED" | "MET" | "BREACHED" | "CANCELLED";

export const PRIORITIES: readonly Priority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];

export interface SlaOption {
  adjustmentPercent: number;
  targetMinutes: number;
}

export interface SlaTargets {
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
}

// `GET /sla-options`: 41 mức từ −20 đến +20, bước 1, theo thứ tự tăng dần. Client không tự tính công thức.
export interface SlaOptions {
  priority: Priority;
  defaults: SlaTargets;
  options: {
    firstResponseMinutes: SlaOption[];
    resolutionMinutes: SlaOption[];
  };
}

export interface TicketSummary {
  id: string;
  subject: string;
  intakeStatus: IntakeStatus;
  processingStatus: ProcessingStatus | null;
  priority: Priority | null;
  createdAt: string;
  updatedAt: string;
}

export interface SlaCycle {
  type: SlaType;
  status: SlaStatus;
  targetMinutes: number;
  startedAt: string;
  dueAt: string;
  completedAt: string | null;
  breachedAt: string | null;
}

export type ProposedTargets = SlaTargets & { priority: Priority };

// Customer và Admin cùng nhận dạng này; Admin có thêm requesterId, assignedAgentId, reviewedByUserId.
export interface TicketDetail {
  id: string;
  subject: string;
  description: string;
  intakeStatus: IntakeStatus;
  processingStatus: ProcessingStatus | null;
  priority: Priority | null;
  createdAt: string;
  updatedAt: string;
  acceptedAt: string | null;
  project: { code: string; name: string; handedOverAt: string | null };
  review: {
    proposed: ProposedTargets;
    confirmed: ProposedTargets | null;
    reviewedAt: string | null;
    adjustmentReason: string | null;
    rejectionReason: string | null;
  };
  sla: SlaCycle[];
}

export type AdminTicketDetail = Omit<TicketDetail, "review"> & {
  requesterId: string;
  assignedAgentId: string | null;
  review: TicketDetail["review"] & { reviewedByUserId: string | null };
};

// GET /projects/eligible-for-ticket (Customer): dự án của chính Customer đang đủ điều kiện tạo ticket. Dùng `code` làm projectCode.
export interface EligibleProject {
  id: string;
  code: string;
  name: string;
}

export interface CreateTicketBody {
  projectCode: string;
  subject: string;
  description: string;
  priority: Priority;
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
}

export interface AcceptTicketBody {
  priority: Priority;
  slaDecision: "PROPOSED" | "DEFAULT";
  adjustmentReason?: string;
}

// ---- Agent (docs/05 mục 10, handler ở server/src/modules/tickets) ----
export type TicketRelation = "CANDIDATE" | "ASSIGNED_TO_ME";
export type AgentTicketSummary = TicketSummary & { relation: TicketRelation };

// Ticket có thể đăng ký nhận: chỉ các trường này, không có project, SLA hay ngày.
export interface TicketCandidate {
  id: string;
  subject: string;
  description: string;
  priority: Priority;
  processingStatus: "OPEN";
  relation: "CANDIDATE";
}
export type AgentAssignedTicketDetail = TicketDetail & { relation: "ASSIGNED_TO_ME" };
export type AgentTicketDetail = TicketCandidate | AgentAssignedTicketDetail;

export type ClaimStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
export interface Claim {
  id: string;
  ticketId: string;
  agentId: string;
  status: ClaimStatus;
  requestedAt: string;
  reviewedAt: string | null;
  decisionReason: string | null;
}
export interface ClaimListQuery {
  page: number;
  pageSize: number;
  status?: ClaimStatus;
  ticketId?: string;
}

export type TicketSort = "createdAt:desc" | "createdAt:asc" | "updatedAt:desc" | "updatedAt:asc";

export interface TicketListQuery {
  page: number;
  pageSize: number;
  q?: string;
  intakeStatus?: IntakeStatus;
  processingStatus?: ProcessingStatus;
  priority?: Priority;
  sort: TicketSort;
  // Chỉ Agent: Admin gửi tham số này sẽ bị từ chối.
  relation?: TicketRelation;
}

// ---- Phân công, xử lý, trao đổi, thông báo (docs/05 mục 10, 11.3–11.6) ----
export interface Assignment {
  ticketId: string;
  assignedAgentId: string;
  assignedAt: string;
}
export interface ClaimApproval {
  claim: Claim;
  assignment: Assignment;
}
export interface TransitionResult {
  ticketId: string;
  processingStatus: ProcessingStatus;
  occurredAt: string;
  messageId?: string;
  sla?: SlaCycle[];
}
export type MessageVisibility = "PUBLIC" | "INTERNAL";
export interface Message {
  id: string;
  ticketId: string;
  body: string;
  visibility: MessageVisibility;
  createdAt: string;
  author: { fullName: string; role: Role };
}
// GET /tickets/:id/events (docs/05 mục 10). Backend chỉ trả các trường này; before/after chỉ có với một số loại sự kiện.
export interface TicketEvent {
  id: string;
  eventType: string;
  createdAt: string;
  relatedMessageId?: string;
  beforeStatus?: ProcessingStatus;
  afterStatus?: ProcessingStatus;
}
export interface Notification {
  id: string;
  eventType: string;
  title: string;
  body: string;
  ticketId: string | null;
  readAt: string | null;
  createdAt: string;
}
export interface AdminUser extends User {
  status: "ACTIVE" | "INACTIVE";
}
export interface PageQuery {
  page: number;
  pageSize: number;
}

// ---- Báo cáo (docs/05 mục 11.7; server/src/modules/reports/report.repository.ts) ----
// Phạm vi theo vai trò do server quyết định: Admin toàn workspace, Agent chỉ ticket mình phụ trách. Mọi nhóm đều có giá trị (0 khi trống).
export interface TicketReport {
  total: number;
  byIntakeStatus: Record<IntakeStatus, number>;
  byProcessingStatus: Record<ProcessingStatus, number>;
}
export interface SlaTally {
  met: number;
  breachedCompleted: number;
  breachedIncomplete: number;
}
export interface SlaReport {
  byType: Record<SlaType, SlaTally>;
}

// ---- Quản trị (docs/05 mục 11.6; server/src/modules/admin/admin.controller.ts, SHA 1936715) ----
export type AccountStatus = "ACTIVE" | "INACTIVE";
export interface AdminProject {
  id: string;
  code: string;
  name: string;
  customerId: string;
  supportPolicyId: string;
  completedAt: string | null;
  handedOverAt: string | null;
}
export interface SupportPolicy {
  id: string;
  name: string;
  coverageScope: string;
  exclusions: string | null;
  warrantyDurationDays: number | null;
  status: AccountStatus;
}
export interface SlaPolicy {
  id: string;
  priority: Priority;
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
  status: AccountStatus;
}
export interface AuditLog {
  id: string;
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  createdAt: string;
}
