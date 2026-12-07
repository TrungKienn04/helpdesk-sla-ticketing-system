import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import type { AcceptanceMessages, SlaProposal } from "../sla/sla-decision.js";
import type { Priority } from "../sla/sla-options.js";
import { type ActiveSlaPolicy, findActivePolicy } from "../sla/sla.repository.js";
import { type AccessFacts, type TicketRelation, agentReadWhere, relationWhere } from "./ticket-access.js";
import type { IntakeStatus, ProcessingStatus, TicketRecord, TicketSummaryRecord } from "./ticket.mapper.js";

export const TICKET_SORTS = ["createdAt:desc", "createdAt:asc", "updatedAt:desc", "updatedAt:asc"] as const;
export type TicketSort = (typeof TICKET_SORTS)[number];

// Đã validate ở route: page và pageSize là số nguyên dương, offset nằm trong phạm vi kỹ thuật.
export interface TicketListQuery {
  page: number;
  pageSize: number;
  sort: TicketSort;
  q?: string;
  intakeStatus?: IntakeStatus;
  processingStatus?: ProcessingStatus;
  priority?: Priority;
  // Chỉ có tác dụng với phạm vi AGENT: thu hẹp thêm, không bao giờ mở rộng phạm vi.
  relation?: TicketRelation;
}

// Phạm vi đọc do service quyết định từ vai trò đã xác thực, không lấy từ input của client.
// ALL: Admin. AGENT: ticket giao cho chính Agent hoặc ứng viên (ticket-access.ts). Customer (requesterId) chưa có list.
export type TicketListScope = { kind: "ALL" } | { kind: "AGENT"; agentId: string };
export type TicketDetailScope = TicketListScope | { kind: "REQUESTER"; requesterId: string };

export interface TicketPage {
  items: TicketSummaryRecord[];
  total: number;
}

export const CLAIM_STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

// Đã validate ở route. `status` và `ticketId` chỉ thu hẹp danh sách claim của chính Agent, không bao giờ mở rộng.
export interface ClaimListQuery {
  page: number;
  pageSize: number;
  status?: ClaimStatus;
  ticketId?: string;
}

// docs/05 mục 1: đúng bảy trường của Claim. Không mang trường nội bộ hay dữ liệu ticket.
// Đã validate ở route. Chỉ có phân trang: ticketId nằm ở tham số riêng của repository.
export interface TicketClaimListQuery {
  page: number;
  pageSize: number;
}

export interface ClaimRecord {
  id: string;
  ticketId: string;
  agentId: string;
  status: ClaimStatus;
  requestedAt: Date;
  reviewedAt: Date | null;
  decisionReason: string | null;
}

export interface ClaimPage {
  items: ClaimRecord[];
  total: number;
}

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
  // Chuyển PENDING_REVIEW → REJECTED bằng cập nhật có điều kiện. Trả requester nếu giành được quyết định,
  // null nếu không có dòng nào khớp (ticket không tồn tại hoặc đã được xét duyệt).
  rejectIfPending(ticketId: string, decidedAt: Date): Promise<{ requesterId: string } | null>;
  ticketExists(ticketId: string): Promise<boolean>;
  // Chỉ gọi sau rejectIfPending thành công. Ghi review, event, notification rồi đọc lại chi tiết, theo đúng thứ tự đó.
  recordRejection(input: RejectionRecord): Promise<TicketRecord>;
  // Accept: khóa hàng ticket bằng SELECT ... FOR UPDATE (đọc bản mới nhất đã commit, không phải snapshot).
  // null khi ticket không tồn tại. Phải là lần truy cập ticket đầu tiên, trước khi đọc review.
  lockTicketForDecision(ticketId: string): Promise<LockedTicket | null>;
  // Đề xuất gốc của Customer. Chỉ gọi sau lockTicketForDecision.
  findIntakeProposal(ticketId: string): Promise<SlaProposal | null>;
  // Chỉ gọi sau khi service đã quyết định xong. Cập nhật có điều kiện PENDING_REVIEW trong MỘT lệnh, rồi ghi
  // review, hai SLA cycle, event, notification và đọc lại chi tiết, theo đúng thứ tự đó.
  // Trả null (chưa ghi gì) khi cập nhật có điều kiện không khớp dòng nào.
  recordAcceptance(input: AcceptanceRecord): Promise<TicketRecord | null>;
}

export interface LockedTicket {
  requesterId: string;
  intakeStatus: IntakeStatus;
}

// Mọi thời điểm của thao tác là cùng một giá trị acceptedAt do service lấy một lần.
export interface AcceptanceRecord {
  ticketId: string;
  requesterId: string;
  adminId: string;
  acceptedAt: Date;
  priority: Priority;
  slaPolicyId: string;
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
  firstResponseDueAt: Date;
  resolutionDueAt: Date;
  adjustmentReason: string | null;
  messages: AcceptanceMessages;
}

export interface RejectionRecord {
  ticketId: string;
  requesterId: string;
  adminId: string;
  rejectionReason: string;
  decidedAt: Date;
}

// Trạng thái ticket đọc sau khi khóa hàng. processingStatus và assignedAgentId là null khi chưa có giá trị.
export interface LockedAssignmentTicket {
  intakeStatus: IntakeStatus;
  processingStatus: ProcessingStatus | null;
  assignedAgentId: string | null;
}

export interface LockedAgentRow {
  role: "CUSTOMER" | "AGENT" | "ADMIN";
  status: "ACTIVE" | "INACTIVE";
}

// Dữ liệu sự kiện do service dựng sẵn. Repository chỉ ghi lại, không thêm trường nào.
export interface AssignmentEventInput {
  eventType: "CLAIM_APPROVED" | "TICKET_ASSIGNED" | "CLAIM_CANCELLED";
  beforeData: Record<string, string | number | null>;
  afterData: Record<string, string | number | null>;
  metadata: Record<string, string | number | null>;
}

export interface AssignmentRecord {
  ticketId: string;
  agentId: string;
  adminId: string;
  assignedAt: Date;
  // Lý do Admin nhập, chỉ lưu ở lịch sử phân công.
  reason: string | null;
  // Đã sắp theo thứ tự ghi. Mọi sự kiện STAFF_ONLY, actor là Admin, cùng thời điểm assignedAt.
  events: AssignmentEventInput[];
  notification: { title: string; body: string };
}

// Các thao tác của phân công trực tiếp, cùng một giao dịch. Service quyết định thứ tự và điều kiện (docs/04 mục 8.6).
export interface AssignmentOps {
  // SELECT ... FOR UPDATE. Phải là lần truy cập ticket đầu tiên. null khi ticket không tồn tại.
  lockTicketForAssignment(ticketId: string): Promise<LockedAssignmentTicket | null>;
  // SELECT ... FOR SHARE trên dòng user. Chỉ gọi sau khi đã khóa ticket. null khi không tồn tại.
  lockAgentForAssignment(agentId: string): Promise<LockedAgentRow | null>;
  // Cập nhật có điều kiện (ID, ACCEPTED/OPEN, assignee null). false khi không khớp dòng nào.
  assignIfUnassigned(input: { ticketId: string; agentId: string; assignedAt: Date }): Promise<boolean>;
  findPendingClaimIds(ticketId: string): Promise<string[]>;
  // Hủy đúng các claim PENDING được liệt kê. Trả số dòng thực sự cập nhật.
  cancelClaims(input: { claimIds: string[]; adminId: string; at: Date; reason: string }): Promise<number>;
  // Ghi lịch sử phân công, các sự kiện và đúng một thông báo cho Agent được giao.
  recordAssignment(input: AssignmentRecord): Promise<void>;
}

// Kết quả ghi claim. DUPLICATE_PENDING chỉ khi DB báo vi phạm đúng chỉ mục unique của (ticket, Agent, pending_marker).
export type InsertClaimResult = { kind: "CREATED"; claimId: string } | { kind: "DUPLICATE_PENDING" };

// Các thao tác của Agent tạo claim, cùng một giao dịch. Service quyết định thứ tự và điều kiện (docs/04 mục 8.4).
export interface ClaimOps {
  // SELECT ... FOR UPDATE. Phải là lần truy cập ticket đầu tiên. null khi ticket không tồn tại.
  lockTicketForClaim(ticketId: string): Promise<LockedAssignmentTicket | null>;
  // SELECT ... FOR SHARE trên dòng user. Chỉ gọi sau khi đã khóa ticket. null khi không tồn tại.
  lockAgentForClaim(agentId: string): Promise<LockedAgentRow | null>;
  // Đã có claim PENDING của chính Agent này trên ticket. Claim của Agent khác và claim đã kết thúc không tính.
  hasPendingClaim(ticketId: string, agentId: string): Promise<boolean>;
  // Chỉ INSERT một dòng PENDING, không đụng claim cũ. Mọi mốc thời gian là requestedAt.
  insertPendingClaim(input: { ticketId: string; agentId: string; requestedAt: Date }): Promise<InsertClaimResult>;
  // Một sự kiện CLAIM_REQUESTED, STAFF_ONLY, actor là Agent, createdAt là requestedAt. Không ghi gì khác.
  recordClaimRequested(input: { ticketId: string; agentId: string; claimId: string; requestedAt: Date }): Promise<void>;
}

// Claim đọc sau khi khóa hàng. Chỉ chứa dữ liệu service cần để quyết định.
export interface LockedClaim {
  agentId: string;
  status: ClaimStatus;
}

export interface ClaimRejectionInput {
  ticketId: string;
  claimId: string;
  // Agent gửi claim, người nhận thông báo.
  agentId: string;
  adminId: string;
  // Một mốc thời gian cho claim, sự kiện và thông báo.
  decidedAt: Date;
  // Đã trim, 1 đến 4000 code point. Chỉ lưu ở claim, không đưa vào sự kiện hay thông báo.
  decisionReason: string;
  notification: { title: string; body: string };
}

// Ghi lịch sử, sự kiện và thông báo của duyệt claim (docs/04 mục 8.5). Service dựng sẵn sự kiện; repository chỉ ghi lại.
export interface ClaimApprovalRecord {
  ticketId: string;
  // Claim được duyệt: lưu vào claim_request_id của lịch sử phân công.
  claimId: string;
  agentId: string;
  adminId: string;
  // Một mốc thời gian cho gán ticket, claim, lịch sử, sự kiện và thông báo.
  approvedAt: Date;
  // Đã sắp theo thứ tự ghi. Mọi sự kiện STAFF_ONLY, actor là Admin, createdAt là approvedAt.
  events: AssignmentEventInput[];
  notification: { title: string; body: string };
}

// Các thao tác của Admin quyết định claim, cùng một giao dịch. Service quyết định thứ tự và điều kiện (docs/04 mục 8.5).
export interface ClaimDecisionOps {
  // SELECT ... FOR UPDATE. Phải là lần truy cập ticket đầu tiên. null khi ticket không tồn tại.
  lockTicketForClaimDecision(ticketId: string): Promise<LockedAssignmentTicket | null>;
  // SELECT ... FOR UPDATE, chỉ sau khi đã khóa ticket. Điều kiện gồm cả ticket_id: null khi claim không tồn tại
  // hoặc thuộc ticket khác.
  lockClaim(ticketId: string, claimId: string): Promise<LockedClaim | null>;
  // Cập nhật có điều kiện (ID, ticket_id, PENDING) sang REJECTED rồi đọc lại. null khi không khớp dòng nào.
  rejectClaimIfPending(input: ClaimRejectionInput): Promise<ClaimRecord | null>;
  // Một sự kiện CLAIM_REJECTED (STAFF_ONLY, không chứa lý do) và đúng một thông báo cho Agent gửi claim.
  recordClaimRejected(input: ClaimRejectionInput): Promise<void>;
  // SELECT ... FOR SHARE trên dòng user của Agent đăng ký. Chỉ gọi sau khi đã khóa ticket và claim. null khi không tồn tại.
  lockAgentForClaimDecision(agentId: string): Promise<LockedAgentRow | null>;
  // Cập nhật có điều kiện (ID, ACCEPTED/OPEN, assignee null). false khi không khớp dòng nào.
  assignIfUnassigned(input: { ticketId: string; agentId: string; assignedAt: Date }): Promise<boolean>;
  // Cập nhật có điều kiện (ID, ticket_id, PENDING) sang APPROVED, decision_reason null, rồi đọc lại. null khi không khớp.
  approveClaimIfPending(input: { ticketId: string; claimId: string; adminId: string; approvedAt: Date }): Promise<ClaimRecord | null>;
  findPendingClaimIds(ticketId: string): Promise<string[]>;
  // Hủy đúng các claim PENDING được liệt kê. Trả số dòng thực sự cập nhật.
  cancelClaims(input: { claimIds: string[]; adminId: string; at: Date; reason: string }): Promise<number>;
  // Ghi lịch sử (source CLAIM_APPROVAL, claim_request_id), các sự kiện và đúng một thông báo cho Agent được giao.
  recordClaimApproval(input: ClaimApprovalRecord): Promise<void>;
}

export interface TicketRepository {
  inTransaction<T>(run: (ops: TicketOps) => Promise<T>): Promise<T>;
  inAssignmentTransaction<T>(run: (ops: AssignmentOps) => Promise<T>): Promise<T>;
  inClaimTransaction<T>(run: (ops: ClaimOps) => Promise<T>): Promise<T>;
  inClaimDecisionTransaction<T>(run: (ops: ClaimDecisionOps) => Promise<T>): Promise<T>;
  // Đọc KHÔNG khóa, NGOÀI giao dịch, áp agentReadWhere trong truy vấn. null: không tồn tại hoặc ngoài phạm vi đọc.
  findReadableFacts(ticketId: string, agentId: string): Promise<AccessFacts | null>;
  // Phạm vi quyền được áp ngay trong truy vấn DB. Ngoài phạm vi trả null, giống ticket không tồn tại.
  findDetail(ticketId: string, scope: TicketDetailScope): Promise<TicketRecord | null>;
  // Danh sách và tổng dùng chung một điều kiện lọc (quyền + bộ lọc) và cùng một snapshot.
  findPage(scope: TicketListScope, query: TicketListQuery): Promise<TicketPage>;
  // Claim của chính Agent, áp ngay trong truy vấn. KHÔNG nối với ticket và không kiểm quyền đọc ticket:
  // Agent vẫn xem được quyết định của claim cũ. Thứ tự cố định requestedAt giảm dần, id giảm dần.
  findClaimPage(agentId: string, query: ClaimListQuery): Promise<ClaimPage>;
  // Admin đọc mọi claim của một ticket, mọi trạng thái. Kiểm ticket, count và findMany cùng một giao dịch chỉ đọc.
  // null: ticket không tồn tại. Thứ tự cố định requestedAt giảm dần, id giảm dần. Trang vượt cuối: items rỗng, total giữ nguyên.
  findTicketClaimPage(ticketId: string, query: TicketClaimListQuery): Promise<ClaimPage | null>;
}

const claimSelect = {
  id: true,
  ticketId: true,
  agentId: true,
  status: true,
  requestedAt: true,
  reviewedAt: true,
  decisionReason: true,
} satisfies Prisma.TicketClaimRequestSelect;

// Một nơi duy nhất dựng điều kiện cho cả findMany lẫn count. agentId luôn là điều kiện đầu tiên.
function claimWhere(agentId: string, query: ClaimListQuery): Prisma.TicketClaimRequestWhereInput {
  return {
    agentId: BigInt(agentId),
    ...(query.status && { status: query.status }),
    ...(query.ticketId !== undefined && { ticketId: BigInt(query.ticketId) }),
  };
}

type ClaimRow = Prisma.TicketClaimRequestGetPayload<{ select: typeof claimSelect }>;

// Một nơi duy nhất ánh xạ dòng claim sang ClaimRecord, dùng chung cho danh sách của Agent và của Admin.
const toClaimRecord = (row: ClaimRow): ClaimRecord => ({
  id: String(row.id),
  ticketId: String(row.ticketId),
  agentId: String(row.agentId),
  status: row.status,
  requestedAt: row.requestedAt,
  reviewedAt: row.reviewedAt,
  decisionReason: row.decisionReason,
});

const claimOrderBy = [{ requestedAt: "desc" }, { id: "desc" }] satisfies Prisma.TicketClaimRequestOrderByWithRelationInput[];

const summarySelect = {
  id: true,
  assignedAgentId: true,
  subject: true,
  intakeStatus: true,
  processingStatus: true,
  priority: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.TicketSelect;

// Danh sách cho phép: client chỉ chọn một khóa, không bao giờ truyền tên cột. Id cùng chiều để phá hòa.
const ORDER_BY: Record<TicketSort, Prisma.TicketOrderByWithRelationInput[]> = {
  "createdAt:desc": [{ createdAt: "desc" }, { id: "desc" }],
  "createdAt:asc": [{ createdAt: "asc" }, { id: "asc" }],
  "updatedAt:desc": [{ updatedAt: "desc" }, { id: "desc" }],
  "updatedAt:asc": [{ updatedAt: "asc" }, { id: "asc" }],
};

// Prisma `contains` không escape ký tự wildcard của LIKE, nên `%` và `_` trong q sẽ khớp như wildcard.
// Thêm `\` trước `\`, `%` và `_` để q được tìm như chuỗi con theo nghĩa đen (MySQL dùng `\` làm escape mặc định).
function escapeLikeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function scopeFilter(scope: TicketListScope): Prisma.TicketWhereInput {
  switch (scope.kind) {
    case "ALL":
      return {};
    case "AGENT":
      return agentReadWhere(scope.agentId);
  }
}

// `relation` chỉ là bộ lọc thu hẹp, nằm trong AND cùng phạm vi quyền.
function relationFilter(scope: TicketListScope, query: TicketListQuery): Prisma.TicketWhereInput {
  return scope.kind === "AGENT" && query.relation ? relationWhere(scope.agentId, query.relation) : {};
}

function detailWhere(ticketId: string, scope: TicketDetailScope): Prisma.TicketWhereInput {
  const id = BigInt(ticketId);
  switch (scope.kind) {
    case "REQUESTER":
      return { id, requesterId: BigInt(scope.requesterId) };
    case "ALL":
    case "AGENT":
      return { AND: [{ id }, scopeFilter(scope)] };
  }
}

// Một nơi duy nhất dựng điều kiện lọc cho cả findMany lẫn count.
function buildWhere(scope: TicketListScope, query: TicketListQuery): Prisma.TicketWhereInput {
  return {
    AND: [
      scopeFilter(scope),
      relationFilter(scope, query),
      {
        ...(query.intakeStatus && { intakeStatus: query.intakeStatus }),
        ...(query.processingStatus && { processingStatus: query.processingStatus }),
        ...(query.priority && { priority: query.priority }),
        ...(query.q !== undefined && { subject: { contains: escapeLikeLiteral(query.q) } }),
      },
    ],
  };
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

    async rejectIfPending(ticketId, decidedAt) {
      const id = BigInt(ticketId);
      const { count } = await tx.ticket.updateMany({
        where: { id, intakeStatus: "PENDING_REVIEW" },
        data: { intakeStatus: "REJECTED", updatedAt: decidedAt },
      });
      if (count !== 1) return null;
      const ticket = await tx.ticket.findUniqueOrThrow({ where: { id }, select: { requesterId: true } });
      return { requesterId: String(ticket.requesterId) };
    },

    async ticketExists(ticketId) {
      return (await tx.ticket.count({ where: { id: BigInt(ticketId) } })) > 0;
    },

    async recordRejection(input) {
      const ticketId = BigInt(input.ticketId);
      await tx.ticketIntakeReview.update({
        where: { ticketId },
        data: {
          reviewedByUserId: BigInt(input.adminId),
          reviewedAt: input.decidedAt,
          rejectionReason: input.rejectionReason,
          updatedAt: input.decidedAt,
        },
      });
      await tx.ticketEvent.create({
        data: {
          ticketId,
          actorUserId: BigInt(input.adminId),
          eventType: "INTAKE_REJECTED",
          visibility: "CUSTOMER_VISIBLE",
          beforeData: { intakeStatus: "PENDING_REVIEW" },
          afterData: { intakeStatus: "REJECTED" },
          createdAt: input.decidedAt,
        },
      });
      // Tiêu đề cố định, không chép tiêu đề hay mô tả ticket. Lý do đã trim nằm trong body.
      await tx.userNotification.create({
        data: {
          recipientUserId: BigInt(input.requesterId),
          ticketId,
          eventType: "INTAKE_REJECTED",
          title: "Yêu cầu hỗ trợ của bạn đã bị từ chối",
          body: `Ticket #${input.ticketId} đã bị từ chối. Lý do: ${input.rejectionReason}`,
          createdAt: input.decidedAt,
        },
      });
      const row = await tx.ticket.findUniqueOrThrow({ where: { id: ticketId }, include: detailInclude });
      const record = toRecord(row);
      if (!record) throw new Error("Thiếu bản ghi xét duyệt của ticket vừa từ chối.");
      return record;
    },

    async lockTicketForDecision(ticketId) {
      // ID bind tham số. CAST sang CHAR để kiểu trả về không phụ thuộc cách driver đọc BIGINT UNSIGNED và ENUM.
      const rows = await tx.$queryRaw<{ requesterId: string; intakeStatus: IntakeStatus }[]>`
        SELECT CAST(requester_id AS CHAR) AS requesterId, CAST(intake_status AS CHAR) AS intakeStatus
        FROM tickets WHERE id = ${BigInt(ticketId)} FOR UPDATE`;
      const row = rows[0];
      return row ? { requesterId: row.requesterId, intakeStatus: row.intakeStatus } : null;
    },

    async findIntakeProposal(ticketId) {
      const review = await tx.ticketIntakeReview.findUnique({ where: { ticketId: BigInt(ticketId) } });
      if (!review) return null;
      return {
        priority: review.proposedPriority,
        firstResponseTargetMinutes: review.proposedFirstResponseTargetMinutes,
        resolutionTargetMinutes: review.proposedResolutionTargetMinutes,
      };
    },

    async recordAcceptance(input) {
      const ticketId = BigInt(input.ticketId);
      const adminId = BigInt(input.adminId);
      const at = input.acceptedAt;

      // Một lệnh ghi đủ mọi trường bắt buộc của ACCEPTED/OPEN (CHECK tickets_intake_fields_chk và tickets_intake_refs_chk).
      const { count } = await tx.ticket.updateMany({
        where: { id: ticketId, intakeStatus: "PENDING_REVIEW" },
        data: {
          intakeStatus: "ACCEPTED",
          processingStatus: "OPEN",
          priority: input.priority,
          slaPolicyId: BigInt(input.slaPolicyId),
          firstResponseTargetMinutes: input.firstResponseTargetMinutes,
          resolutionTargetMinutes: input.resolutionTargetMinutes,
          acceptedAt: at,
          updatedAt: at,
        },
      });
      if (count !== 1) return null;

      // Không ghi các cột proposed_*: đề xuất gốc giữ nguyên.
      await tx.ticketIntakeReview.update({
        where: { ticketId },
        data: { reviewedByUserId: adminId, reviewedAt: at, adjustmentReason: input.adjustmentReason, updatedAt: at },
      });

      const cycle = (
        slaType: "FIRST_RESPONSE" | "RESOLUTION",
        targetMinutes: number,
        dueAt: Date,
      ) =>
        tx.ticketSlaCycle.create({
          data: {
            ticketId,
            slaType,
            cycleNumber: 1,
            targetMinutes,
            startedAt: at,
            dueAt,
            status: "ACTIVE",
            createdAt: at,
            updatedAt: at,
          },
        });
      await cycle("FIRST_RESPONSE", input.firstResponseTargetMinutes, input.firstResponseDueAt);
      await cycle("RESOLUTION", input.resolutionTargetMinutes, input.resolutionDueAt);

      await tx.ticketEvent.create({
        data: {
          ticketId,
          actorUserId: adminId,
          eventType: input.messages.eventType,
          visibility: "CUSTOMER_VISIBLE",
          beforeData: input.messages.event.beforeData,
          afterData: input.messages.event.afterData,
          metadata: input.messages.event.metadata,
          createdAt: at,
        },
      });

      await tx.userNotification.create({
        data: {
          recipientUserId: BigInt(input.requesterId),
          ticketId,
          eventType: input.messages.eventType,
          title: input.messages.notification.title,
          body: input.messages.notification.body,
          payload: input.messages.notification.payload as Prisma.InputJsonObject,
          createdAt: at,
        },
      });

      const row = await tx.ticket.findUniqueOrThrow({ where: { id: ticketId }, include: detailInclude });
      const record = toRecord(row);
      if (!record) throw new Error("Thiếu bản ghi xét duyệt của ticket vừa chấp nhận.");
      return record;
    },
  };
}

// Khóa hàng ticket và đọc trạng thái mới nhất đã commit. Dùng chung cho phân công và claim.
async function lockTicketRow(tx: Prisma.TransactionClient, ticketId: string): Promise<LockedAssignmentTicket | null> {
  // ID bind tham số. CAST sang CHAR để kiểu trả về không phụ thuộc cách driver đọc BIGINT UNSIGNED và ENUM.
  const rows = await tx.$queryRaw<
    { intakeStatus: IntakeStatus; processingStatus: ProcessingStatus | null; assignedAgentId: string | null }[]
  >`
    SELECT CAST(intake_status AS CHAR) AS intakeStatus,
           CAST(processing_status AS CHAR) AS processingStatus,
           CAST(assigned_agent_id AS CHAR) AS assignedAgentId
    FROM tickets WHERE id = ${BigInt(ticketId)} FOR UPDATE`;
  const row = rows[0];
  return row
    ? { intakeStatus: row.intakeStatus, processingStatus: row.processingStatus, assignedAgentId: row.assignedAgentId }
    : null;
}

// Khóa chia sẻ dòng user. Dùng chung cho phân công và claim.
async function lockUserRow(tx: Prisma.TransactionClient, userId: string): Promise<LockedAgentRow | null> {
  const rows = await tx.$queryRaw<{ role: LockedAgentRow["role"]; status: LockedAgentRow["status"] }[]>`
    SELECT CAST(role AS CHAR) AS role, CAST(status AS CHAR) AS status
    FROM users WHERE id = ${BigInt(userId)} FOR SHARE`;
  const row = rows[0];
  return row ? { role: row.role, status: row.status } : null;
}

// Các thao tác ghi dùng chung cho phân công trực tiếp và duyệt claim. Chỉ di chuyển từ createAssignmentOps, không đổi nội dung.
async function assignIfUnassignedRow(
  tx: Prisma.TransactionClient,
  input: { ticketId: string; agentId: string; assignedAt: Date },
): Promise<boolean> {
  const { count } = await tx.ticket.updateMany({
    where: {
      id: BigInt(input.ticketId),
      intakeStatus: "ACCEPTED",
      processingStatus: "OPEN",
      assignedAgentId: null,
    },
    data: { assignedAgentId: BigInt(input.agentId), updatedAt: input.assignedAt },
  });
  return count === 1;
}

async function findPendingClaimIdRows(tx: Prisma.TransactionClient, ticketId: string): Promise<string[]> {
  const rows = await tx.ticketClaimRequest.findMany({
    where: { ticketId: BigInt(ticketId), status: "PENDING" },
    orderBy: { id: "asc" },
    select: { id: true },
  });
  return rows.map((row) => String(row.id));
}

async function cancelClaimRows(
  tx: Prisma.TransactionClient,
  input: { claimIds: string[]; adminId: string; at: Date; reason: string },
): Promise<number> {
  const { count } = await tx.ticketClaimRequest.updateMany({
    where: { id: { in: input.claimIds.map((id) => BigInt(id)) }, status: "PENDING" },
    data: {
      status: "CANCELLED",
      reviewedByUserId: BigInt(input.adminId),
      reviewedAt: input.at,
      decisionReason: input.reason,
      updatedAt: input.at,
    },
  });
  return count;
}

interface AssignmentRows {
  ticketId: string;
  agentId: string;
  adminId: string;
  changedAt: Date;
  source: "ADMIN_DIRECT_ASSIGNMENT" | "CLAIM_APPROVAL";
  // Chỉ điền khi phân công phát sinh từ duyệt claim (docs/04 mục 4.6).
  claimRequestId: string | null;
  reason: string | null;
  events: AssignmentEventInput[];
  notification: { title: string; body: string };
}

// Lịch sử phân công, các sự kiện STAFF_ONLY theo thứ tự và đúng một thông báo TICKET_ASSIGNED cho Agent được giao.
async function writeAssignmentRows(tx: Prisma.TransactionClient, input: AssignmentRows): Promise<void> {
  const ticketId = BigInt(input.ticketId);
  const adminId = BigInt(input.adminId);
  const agentId = BigInt(input.agentId);

  await tx.ticketAssignmentHistory.create({
    data: {
      ticketId,
      newAgentId: agentId,
      changedByUserId: adminId,
      ...(input.claimRequestId !== null && { claimRequestId: BigInt(input.claimRequestId) }),
      source: input.source,
      reason: input.reason,
      changedAt: input.changedAt,
    },
  });
  for (const event of input.events) {
    await tx.ticketEvent.create({
      data: {
        ticketId,
        actorUserId: adminId,
        eventType: event.eventType,
        visibility: "STAFF_ONLY",
        beforeData: event.beforeData,
        afterData: event.afterData,
        metadata: event.metadata,
        createdAt: input.changedAt,
      },
    });
  }
  await tx.userNotification.create({
    data: {
      recipientUserId: agentId,
      ticketId,
      eventType: "TICKET_ASSIGNED",
      title: input.notification.title,
      body: input.notification.body,
      createdAt: input.changedAt,
    },
  });
}

function createAssignmentOps(tx: Prisma.TransactionClient): AssignmentOps {
  return {
    lockTicketForAssignment: (ticketId) => lockTicketRow(tx, ticketId),
    lockAgentForAssignment: (agentId) => lockUserRow(tx, agentId),
    assignIfUnassigned: (input) => assignIfUnassignedRow(tx, input),
    findPendingClaimIds: (ticketId) => findPendingClaimIdRows(tx, ticketId),
    cancelClaims: (input) => cancelClaimRows(tx, input),
    recordAssignment: (input) =>
      writeAssignmentRows(tx, {
        ticketId: input.ticketId,
        agentId: input.agentId,
        adminId: input.adminId,
        changedAt: input.assignedAt,
        source: "ADMIN_DIRECT_ASSIGNMENT",
        claimRequestId: null,
        reason: input.reason,
        events: input.events,
        notification: input.notification,
      }),
  };
}

// Tên chỉ mục unique của (ticket_id, agent_id, pending_marker) trong migration init.
export const PENDING_CLAIM_INDEX = "ticket_claim_requests_ticket_id_agent_id_pending_marker_key";

// Giả định về lỗi P2002 qua @prisma/adapter-mariadb (CHƯA kiểm trên MySQL thật): adapter tách tên chỉ mục từ thông báo
// lỗi 1062 và Prisma đưa nó vào `meta` (có thể là meta.target, hoặc lồng trong meta.driverAdapterError). Vì chưa biết
// đúng vị trí, hàm duyệt mọi chuỗi trong `meta` và chỉ nhận khi có chuỗi BẰNG ĐÚNG tên chỉ mục, hoặc `target` là
// đúng bộ ba cột. Không khớp thì trả false và lỗi đi tiếp qua xử lý lỗi chung.
export function isPendingClaimViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, meta } = error as { code?: unknown; meta?: unknown };
  if (code !== "P2002") return false;
  const strings: string[] = [];
  const walk = (value: unknown, depth: number): void => {
    if (depth > 6) return;
    if (typeof value === "string") strings.push(value);
    else if (Array.isArray(value)) for (const item of value) walk(item, depth + 1);
    else if (typeof value === "object" && value !== null) for (const item of Object.values(value)) walk(item, depth + 1);
  };
  walk(meta, 0);
  if (strings.includes(PENDING_CLAIM_INDEX)) return true;
  const target = typeof meta === "object" && meta !== null ? (meta as { target?: unknown }).target : undefined;
  if (!Array.isArray(target) || target.length !== 3) return false;
  const columns = new Set(target.map(String));
  const wanted = (names: string[]) => names.every((name) => columns.has(name));
  return wanted(["ticket_id", "agent_id", "pending_marker"]) || wanted(["ticketId", "agentId", "pendingMarker"]);
}

function createClaimOps(tx: Prisma.TransactionClient): ClaimOps {
  return {
    // Cùng truy vấn khóa với phân công: hai luồng khóa ticket trước, nên không đảo thứ tự khóa.
    lockTicketForClaim: (ticketId) => lockTicketRow(tx, ticketId),
    lockAgentForClaim: (agentId) => lockUserRow(tx, agentId),

    async hasPendingClaim(ticketId, agentId) {
      const row = await tx.ticketClaimRequest.findFirst({
        where: { ticketId: BigInt(ticketId), agentId: BigInt(agentId), status: "PENDING" },
        select: { id: true },
      });
      return row !== null;
    },

    async insertPendingClaim(input) {
      try {
        const row = await tx.ticketClaimRequest.create({
          data: {
            ticketId: BigInt(input.ticketId),
            agentId: BigInt(input.agentId),
            status: "PENDING",
            requestedAt: input.requestedAt,
            createdAt: input.requestedAt,
            updatedAt: input.requestedAt,
          },
          select: { id: true },
        });
        return { kind: "CREATED", claimId: String(row.id) };
      } catch (error) {
        if (isPendingClaimViolation(error)) return { kind: "DUPLICATE_PENDING" };
        throw error;
      }
    },

    async recordClaimRequested(input) {
      await tx.ticketEvent.create({
        data: {
          ticketId: BigInt(input.ticketId),
          actorUserId: BigInt(input.agentId),
          eventType: "CLAIM_REQUESTED",
          visibility: "STAFF_ONLY",
          afterData: { claimStatus: "PENDING" },
          metadata: { claimRequestId: input.claimId },
          createdAt: input.requestedAt,
        },
      });
    },
  };
}

function createClaimDecisionOps(tx: Prisma.TransactionClient): ClaimDecisionOps {
  return {
    // Cùng truy vấn khóa với phân công và claim: mọi luồng khóa ticket trước, nên không đảo thứ tự khóa.
    lockTicketForClaimDecision: (ticketId) => lockTicketRow(tx, ticketId),

    async lockClaim(ticketId, claimId) {
      // ID bind tham số. ticket_id nằm trong điều kiện nên claim của ticket khác không bao giờ được khóa hay đọc.
      const rows = await tx.$queryRaw<{ agentId: string; status: ClaimStatus }[]>`
        SELECT CAST(agent_id AS CHAR) AS agentId, CAST(status AS CHAR) AS status
        FROM ticket_claim_requests
        WHERE id = ${BigInt(claimId)} AND ticket_id = ${BigInt(ticketId)} FOR UPDATE`;
      const row = rows[0];
      return row ? { agentId: row.agentId, status: row.status } : null;
    },

    async rejectClaimIfPending(input) {
      const id = BigInt(input.claimId);
      const { count } = await tx.ticketClaimRequest.updateMany({
        where: { id, ticketId: BigInt(input.ticketId), status: "PENDING" },
        data: {
          status: "REJECTED",
          reviewedByUserId: BigInt(input.adminId),
          reviewedAt: input.decidedAt,
          decisionReason: input.decisionReason,
          updatedAt: input.decidedAt,
        },
      });
      if (count !== 1) return null;
      const row = await tx.ticketClaimRequest.findUniqueOrThrow({ where: { id }, select: claimSelect });
      return toClaimRecord(row);
    },

    lockAgentForClaimDecision: (agentId) => lockUserRow(tx, agentId),
    assignIfUnassigned: (input) => assignIfUnassignedRow(tx, input),
    findPendingClaimIds: (ticketId) => findPendingClaimIdRows(tx, ticketId),
    cancelClaims: (input) => cancelClaimRows(tx, input),

    async approveClaimIfPending(input) {
      const id = BigInt(input.claimId);
      const { count } = await tx.ticketClaimRequest.updateMany({
        where: { id, ticketId: BigInt(input.ticketId), status: "PENDING" },
        data: {
          status: "APPROVED",
          reviewedByUserId: BigInt(input.adminId),
          reviewedAt: input.approvedAt,
          decisionReason: null,
          updatedAt: input.approvedAt,
        },
      });
      if (count !== 1) return null;
      const row = await tx.ticketClaimRequest.findUniqueOrThrow({ where: { id }, select: claimSelect });
      return toClaimRecord(row);
    },

    recordClaimApproval: (input) =>
      writeAssignmentRows(tx, {
        ticketId: input.ticketId,
        agentId: input.agentId,
        adminId: input.adminId,
        changedAt: input.approvedAt,
        source: "CLAIM_APPROVAL",
        claimRequestId: input.claimId,
        reason: null,
        events: input.events,
        notification: input.notification,
      }),

    async recordClaimRejected(input) {
      await tx.ticketEvent.create({
        data: {
          ticketId: BigInt(input.ticketId),
          actorUserId: BigInt(input.adminId),
          eventType: "CLAIM_REJECTED",
          visibility: "STAFF_ONLY",
          beforeData: { claimStatus: "PENDING" },
          afterData: { claimStatus: "REJECTED" },
          // Không đưa decisionReason vào sự kiện: lý do chỉ nằm ở claim.
          metadata: { claimRequestId: input.claimId, agentId: input.agentId },
          createdAt: input.decidedAt,
        },
      });
      await tx.userNotification.create({
        data: {
          recipientUserId: BigInt(input.agentId),
          ticketId: BigInt(input.ticketId),
          eventType: "CLAIM_REJECTED",
          title: input.notification.title,
          body: input.notification.body,
          createdAt: input.decidedAt,
        },
      });
    },
  };
}

export function createTicketRepository(
  prisma: Pick<PrismaClient, "$transaction" | "ticket" | "ticketClaimRequest">,
): TicketRepository {
  return {
    inTransaction: (run) => prisma.$transaction((tx) => run(createOps(tx))),
    inAssignmentTransaction: (run) => prisma.$transaction((tx) => run(createAssignmentOps(tx))),
    inClaimTransaction: (run) => prisma.$transaction((tx) => run(createClaimOps(tx))),
    inClaimDecisionTransaction: (run) => prisma.$transaction((tx) => run(createClaimDecisionOps(tx))),

    async findReadableFacts(ticketId, agentId) {
      const row = await prisma.ticket.findFirst({
        where: { AND: [{ id: BigInt(ticketId) }, agentReadWhere(agentId)] },
        select: { intakeStatus: true, processingStatus: true, assignedAgentId: true },
      });
      return row && { ...row, assignedAgentId: idOrNull(row.assignedAgentId) };
    },

    async findDetail(ticketId, scope) {
      const row = await prisma.ticket.findFirst({ where: detailWhere(ticketId, scope), include: detailInclude });
      return row && toRecord(row);
    },

    async findPage(scope, query) {
      const where = buildWhere(scope, query);
      // RepeatableRead để count và findMany đọc cùng một snapshot, total không lệch với trang vừa lấy.
      const [total, rows] = await prisma.$transaction(
        [
          prisma.ticket.count({ where }),
          prisma.ticket.findMany({
            where,
            orderBy: ORDER_BY[query.sort],
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
            select: summarySelect,
          }),
        ],
        { isolationLevel: "RepeatableRead" },
      );
      return {
        total,
        items: rows.map((row) => ({ ...row, id: String(row.id), assignedAgentId: idOrNull(row.assignedAgentId) })),
      };
    },

    async findClaimPage(agentId, query) {
      const where = claimWhere(agentId, query);
      // RepeatableRead để count và findMany đọc cùng một snapshot.
      const [total, rows] = await prisma.$transaction(
        [
          prisma.ticketClaimRequest.count({ where }),
          prisma.ticketClaimRequest.findMany({
            where,
            orderBy: claimOrderBy,
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
            select: claimSelect,
          }),
        ],
        { isolationLevel: "RepeatableRead" },
      );
      return { total, items: rows.map(toClaimRecord) };
    },

    async findTicketClaimPage(ticketId, query) {
      const id = BigInt(ticketId);
      // Cùng một điều kiện ticketId cho count và findMany. RepeatableRead: ticket, total và trang đọc cùng một snapshot.
      const where = { ticketId: id } satisfies Prisma.TicketClaimRequestWhereInput;
      const [ticketCount, total, rows] = await prisma.$transaction(
        [
          prisma.ticket.count({ where: { id } }),
          prisma.ticketClaimRequest.count({ where }),
          prisma.ticketClaimRequest.findMany({
            where,
            orderBy: claimOrderBy,
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
            select: claimSelect,
          }),
        ],
        { isolationLevel: "RepeatableRead" },
      );
      if (ticketCount === 0) return null;
      return { total, items: rows.map(toClaimRecord) };
    },
  };
}
