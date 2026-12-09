import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import type { AcceptanceMessages, SlaProposal } from "../sla/sla-decision.js";
import type { Priority } from "../sla/sla-options.js";
import { type ActiveSlaPolicy, findActivePolicy } from "../sla/sla.repository.js";
import type { Role } from "../../shared/auth/authenticate.js";
import {
  type AccessFacts,
  type TicketRelation,
  agentReadWhere,
  assignedToWhere,
  relationOf,
  relationWhere,
} from "./ticket-access.js";
import type {
  IntakeStatus,
  ProcessingSlaCycleRecord,
  ProcessingStatus,
  SlaStatus,
  SlaType,
  TicketRecord,
  TicketSummaryRecord,
} from "./ticket.mapper.js";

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
// REQUESTER: Customer chỉ thấy ticket do chính mình gửi.
export type TicketListScope = { kind: "ALL" } | { kind: "AGENT"; agentId: string } | { kind: "REQUESTER"; requesterId: string };
export type TicketDetailScope = TicketListScope;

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

// Người xem đã xác thực. Phạm vi đọc luôn suy ra từ đây, không từ input của client.
export interface Viewer {
  role: Role;
  userId: string;
}

export interface PageQuery {
  page: number;
  pageSize: number;
}

export type MessageVisibility = "PUBLIC" | "INTERNAL";

// docs/05 mục 10: Message.
export interface MessageRecord {
  id: string;
  ticketId: string;
  body: string;
  visibility: MessageVisibility;
  createdAt: Date;
  author: { fullName: string; role: Role };
}

export interface MessagePage {
  items: MessageRecord[];
  total: number;
}

// Bản ghi sự kiện thô cho mapper chọn trường theo vai trò. Không bao giờ trả thẳng ra API.
export interface EventRecord {
  id: string;
  eventType: string;
  visibility: "CUSTOMER_VISIBLE" | "STAFF_ONLY";
  createdAt: Date;
  relatedMessageId: string | null;
  // Mức hiển thị của tin nhắn liên quan, để chỉ trả relatedMessageId khi người xem được đọc tin nhắn đó.
  relatedMessageVisibility: MessageVisibility | null;
  beforeData: unknown;
  afterData: unknown;
}

export interface EventPage {
  items: EventRecord[];
  total: number;
}

export interface NotificationListQuery extends PageQuery {
  unreadOnly: boolean;
}

// docs/05 mục 10: Notification. Không có payload. ticketId null khi người nhận không còn quyền xem ticket.
export interface NotificationRecord {
  id: string;
  eventType: string;
  title: string;
  body: string;
  ticketId: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface NotificationPage {
  items: NotificationRecord[];
  total: number;
}

// Ticket đọc sau khi khóa hàng cho thao tác xử lý của Agent. Chứa Customer gửi ticket để dành cho thông báo.
export interface LockedProcessingTicket {
  requesterId: string;
  intakeStatus: IntakeStatus;
  processingStatus: ProcessingStatus | null;
  assignedAgentId: string | null;
}

// Chu kỳ SLA đọc sau khi khóa hàng. Chỉ chứa dữ liệu service cần để đánh giá.
export interface LockedSlaCycle {
  id: string;
  slaType: SlaType;
  status: SlaStatus;
  dueAt: Date;
  completedAt: Date | null;
  breachedAt: Date | null;
}

export interface LockedSlaPause {
  id: string;
  pausedAt: Date;
}

// docs/04 mục 4.10. Giá trị là chuỗi kiểm soát trong cột VARCHAR, không phải enum DB.
export type ProcessingEventType =
  | "STATUS_CHANGED"
  | "SLA_PAUSED"
  | "SLA_RESUMED"
  | "SLA_BREACHED"
  | "TICKET_RESOLVED"
  | "TICKET_CLOSED"
  | "PUBLIC_REPLY_ADDED"
  | "INTERNAL_NOTE_ADDED";

// Dữ liệu sự kiện do service dựng sẵn. Repository chỉ ghi lại, không thêm trường nào.
export interface ProcessingEventInput {
  eventType: ProcessingEventType;
  visibility: "CUSTOMER_VISIBLE" | "STAFF_ONLY";
  relatedMessageId?: string;
  beforeData: Record<string, string | number | null>;
  afterData: Record<string, string | number | null>;
  metadata?: Record<string, string | number | null>;
}

export interface CycleUpdate {
  cycleId: string;
  // Chỉ cập nhật khi chu kỳ đang ở một trong các trạng thái này.
  from: readonly SlaStatus[];
  // Chỉ cập nhật khi completed_at còn trống (First Response và Resolution chỉ hoàn tất một lần).
  requireIncomplete: boolean;
  status: SlaStatus;
  // Chỉ ghi trường nào có mặt. breachedAt chỉ được truyền khi lần đầu ghi nhận vi phạm, để giữ giá trị đã có.
  dueAt?: Date;
  completedAt?: Date;
  breachedAt?: Date;
  qualifyingMessageId?: string;
  at: Date;
}

// Các thao tác của Agent xử lý ticket, cùng một giao dịch (docs/04 mục 8.7 đến 8.9). Service quyết định thứ tự và điều kiện.
export interface ProcessingOps {
  // SELECT ... FOR UPDATE. Phải là lần truy cập ticket đầu tiên. null khi ticket không tồn tại.
  lockTicketForProcessing(ticketId: string): Promise<LockedProcessingTicket | null>;
  // SELECT ... FOR SHARE trên dòng user. Chỉ gọi sau khi đã khóa ticket. null khi không tồn tại.
  lockAgentForProcessing(agentId: string): Promise<LockedAgentRow | null>;
  // Khóa chu kỳ của ticket theo loại (cycle_number 1) rồi đọc. Chỉ gọi sau khi đã khóa ticket. null khi không có.
  lockSlaCycle(ticketId: string, slaType: SlaType): Promise<LockedSlaCycle | null>;
  // Khóa khoảng tạm dừng đang mở của chu kỳ. null khi không có.
  lockOpenPause(cycleId: string): Promise<LockedSlaPause | null>;
  // Cập nhật có điều kiện (ID, ACCEPTED, from, assignee). false khi không khớp dòng nào.
  transitionStatus(input: {
    ticketId: string;
    agentId: string;
    from: ProcessingStatus;
    to: ProcessingStatus;
    at: Date;
  }): Promise<boolean>;
  // Tin nhắn của người dùng với mức hiển thị cho trước. Trả bản ghi kèm tác giả.
  insertMessage(input: {
    ticketId: string;
    authorId: string;
    visibility: MessageVisibility;
    body: string;
    at: Date;
  }): Promise<MessageRecord>;
  // Đã có sự kiện TICKET_RESOLVED tham chiếu một tóm tắt công khai (điều kiện đóng ticket).
  hasResolutionSummary(ticketId: string): Promise<boolean>;
  // Cập nhật có điều kiện (ID, ACCEPTED, RESOLVED) sang CLOSED. false khi không khớp dòng nào.
  closeResolved(input: { ticketId: string; at: Date }): Promise<boolean>;
  // Tin nhắn PUBLIC của Agent. Trả ID tin nhắn.
  insertPublicMessage(input: { ticketId: string; authorId: string; body: string; at: Date }): Promise<string>;
  // Mở khoảng tạm dừng cho chu kỳ Resolution. Chỉ gọi khi chưa có khoảng nào đang mở (unique open_marker là lớp chặn cuối).
  openPause(input: { cycleId: string; pausedAt: Date }): Promise<void>;
  // Đúng một thông báo trong ứng dụng cho người nhận, thời điểm `at`. Nội dung do service dựng sẵn.
  insertNotification(input: {
    recipientId: string;
    ticketId: string;
    eventType: string;
    title: string;
    body: string;
    at: Date;
  }): Promise<void>;
  // Đóng khoảng tạm dừng còn mở. false khi khoảng đó không còn mở.
  closePause(input: { pauseId: string; resumedAt: Date }): Promise<boolean>;
  // Cập nhật chu kỳ có điều kiện. false khi không khớp dòng nào.
  updateCycle(input: CycleUpdate): Promise<boolean>;
  // Ghi các sự kiện theo thứ tự, actor là Agent, cùng thời điểm `at`.
  recordEvents(input: { ticketId: string; actorId: string; at: Date; events: ProcessingEventInput[] }): Promise<void>;
  // Đọc lại các chu kỳ của ticket (First Response trước, Resolution sau), kèm thời điểm bắt đầu tạm dừng đang mở.
  readCycles(ticketId: string): Promise<ProcessingSlaCycleRecord[]>;
}

export interface TicketRepository {
  inTransaction<T>(run: (ops: TicketOps) => Promise<T>): Promise<T>;
  inProcessingTransaction<T>(run: (ops: ProcessingOps) => Promise<T>): Promise<T>;
  // Phạm vi đọc trao đổi áp ngay trong truy vấn: Customer sở hữu (chỉ PUBLIC), Agent đang phụ trách, Admin. Ngoài phạm vi
  // hoặc không tồn tại: null. Lọc mức hiển thị trước khi đếm và phân trang nên total khớp với quyền của người xem.
  findMessagePage(ticketId: string, viewer: Viewer, query: PageQuery): Promise<MessagePage | null>;
  // Như findMessagePage, cho sự kiện: Customer chỉ thấy CUSTOMER_VISIBLE.
  findEventPage(ticketId: string, viewer: Viewer, query: PageQuery): Promise<EventPage | null>;
  // Thông báo của chính người dùng, mới nhất trước. ticketId được che (null) khi người nhận không còn quyền xem ticket.
  findNotificationPage(viewer: Viewer, query: NotificationListQuery): Promise<NotificationPage>;
  // Đánh dấu đã đọc thông báo của chính người dùng. Lần đầu ghi readAt, lần sau giữ nguyên. null: không tồn tại hoặc của người khác.
  markNotificationRead(viewer: Viewer, notificationId: string, at: Date): Promise<NotificationRecord | null>;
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
    case "REQUESTER":
      return { requesterId: BigInt(scope.requesterId) };
  }
}

// `relation` chỉ là bộ lọc thu hẹp, nằm trong AND cùng phạm vi quyền.
function relationFilter(scope: TicketListScope, query: TicketListQuery): Prisma.TicketWhereInput {
  return scope.kind === "AGENT" && query.relation ? relationWhere(scope.agentId, query.relation) : {};
}

function detailWhere(ticketId: string, scope: TicketDetailScope): Prisma.TicketWhereInput {
  const id = BigInt(ticketId);
  return { AND: [{ id }, scopeFilter(scope)] };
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

// Phạm vi đọc trao đổi và lịch sử. Agent chỉ đọc khi đang phụ trách: ứng viên chưa giao chưa được đọc trao đổi.
function conversationScope(ticketId: string, viewer: Viewer): Prisma.TicketWhereInput {
  const id = BigInt(ticketId);
  switch (viewer.role) {
    case "CUSTOMER":
      return { id, requesterId: BigInt(viewer.userId) };
    case "AGENT":
      return { AND: [{ id }, assignedToWhere(viewer.userId)] };
    case "ADMIN":
      return { id };
  }
}

const notificationTicketSelect = {
  requesterId: true,
  assignedAgentId: true,
  intakeStatus: true,
  processingStatus: true,
} satisfies Prisma.TicketSelect;

type NotificationRow = Prisma.UserNotificationGetPayload<{
  include: { ticket: { select: typeof notificationTicketSelect } };
}>;

// Người nhận phải còn quyền xem ticket thì mới nhận ticketId (docs/04 mục 4.11). Dữ liệu đã lưu không đổi.
function canViewTicket(viewer: Viewer, ticket: NonNullable<NotificationRow["ticket"]>): boolean {
  switch (viewer.role) {
    case "ADMIN":
      return true;
    case "CUSTOMER":
      return String(ticket.requesterId) === viewer.userId;
    case "AGENT":
      return (
        relationOf(
          {
            intakeStatus: ticket.intakeStatus,
            processingStatus: ticket.processingStatus,
            assignedAgentId: idOrNull(ticket.assignedAgentId),
          },
          viewer.userId,
        ) !== null
      );
  }
}

function toNotificationRecord(row: NotificationRow, viewer: Viewer): NotificationRecord {
  return {
    id: String(row.id),
    eventType: row.eventType,
    title: row.title,
    body: row.body,
    ticketId: row.ticketId !== null && row.ticket && canViewTicket(viewer, row.ticket) ? String(row.ticketId) : null,
    readAt: row.readAt,
    createdAt: row.createdAt,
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

function createProcessingOps(tx: Prisma.TransactionClient): ProcessingOps {
  return {
    async lockTicketForProcessing(ticketId) {
      // ID bind tham số. CAST sang CHAR để kiểu trả về không phụ thuộc cách driver đọc BIGINT UNSIGNED và ENUM.
      const rows = await tx.$queryRaw<
        {
          requesterId: string;
          intakeStatus: IntakeStatus;
          processingStatus: ProcessingStatus | null;
          assignedAgentId: string | null;
        }[]
      >`
        SELECT CAST(requester_id AS CHAR) AS requesterId,
               CAST(intake_status AS CHAR) AS intakeStatus,
               CAST(processing_status AS CHAR) AS processingStatus,
               CAST(assigned_agent_id AS CHAR) AS assignedAgentId
        FROM tickets WHERE id = ${BigInt(ticketId)} FOR UPDATE`;
      return rows[0] ?? null;
    },

    lockAgentForProcessing: (agentId) => lockUserRow(tx, agentId),

    async lockSlaCycle(ticketId, slaType) {
      // Khóa bằng truy vấn thô chỉ lấy ID, rồi đọc các trường bằng Prisma để không phụ thuộc cách driver đọc DATETIME.
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT CAST(id AS CHAR) AS id FROM ticket_sla_cycles
        WHERE ticket_id = ${BigInt(ticketId)} AND sla_type = ${slaType} AND cycle_number = 1 FOR UPDATE`;
      const locked = rows[0];
      if (!locked) return null;
      const cycle = await tx.ticketSlaCycle.findUniqueOrThrow({
        where: { id: BigInt(locked.id) },
        select: { slaType: true, status: true, dueAt: true, completedAt: true, breachedAt: true },
      });
      return { id: locked.id, ...cycle };
    },

    async lockOpenPause(cycleId) {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT CAST(id AS CHAR) AS id FROM ticket_sla_pauses
        WHERE sla_cycle_id = ${BigInt(cycleId)} AND resumed_at IS NULL FOR UPDATE`;
      const locked = rows[0];
      if (!locked) return null;
      const pause = await tx.ticketSlaPause.findUniqueOrThrow({
        where: { id: BigInt(locked.id) },
        select: { pausedAt: true },
      });
      return { id: locked.id, pausedAt: pause.pausedAt };
    },

    async transitionStatus(input) {
      const { count } = await tx.ticket.updateMany({
        where: {
          id: BigInt(input.ticketId),
          intakeStatus: "ACCEPTED",
          processingStatus: input.from,
          assignedAgentId: BigInt(input.agentId),
        },
        data: { processingStatus: input.to, updatedAt: input.at },
      });
      return count === 1;
    },

    async insertMessage(input) {
      const row = await tx.ticketMessage.create({
        data: {
          ticketId: BigInt(input.ticketId),
          authorUserId: BigInt(input.authorId),
          visibility: input.visibility,
          body: input.body,
          createdAt: input.at,
          updatedAt: input.at,
        },
        include: { author: { select: { fullName: true, role: true } } },
      });
      return {
        id: String(row.id),
        ticketId: String(row.ticketId),
        body: row.body,
        visibility: row.visibility,
        createdAt: row.createdAt,
        author: { fullName: row.author.fullName, role: row.author.role },
      };
    },

    async hasResolutionSummary(ticketId) {
      const count = await tx.ticketEvent.count({
        where: { ticketId: BigInt(ticketId), eventType: "TICKET_RESOLVED", relatedMessageId: { not: null } },
      });
      return count > 0;
    },

    async closeResolved(input) {
      const { count } = await tx.ticket.updateMany({
        where: { id: BigInt(input.ticketId), intakeStatus: "ACCEPTED", processingStatus: "RESOLVED" },
        data: { processingStatus: "CLOSED", updatedAt: input.at },
      });
      return count === 1;
    },

    async insertPublicMessage(input) {
      const message = await tx.ticketMessage.create({
        data: {
          ticketId: BigInt(input.ticketId),
          authorUserId: BigInt(input.authorId),
          visibility: "PUBLIC",
          body: input.body,
          createdAt: input.at,
          updatedAt: input.at,
        },
        select: { id: true },
      });
      return String(message.id);
    },

    async openPause(input) {
      await tx.ticketSlaPause.create({
        data: {
          slaCycleId: BigInt(input.cycleId),
          pausedAt: input.pausedAt,
          createdAt: input.pausedAt,
          updatedAt: input.pausedAt,
        },
      });
    },

    async insertNotification(input) {
      await tx.userNotification.create({
        data: {
          recipientUserId: BigInt(input.recipientId),
          ticketId: BigInt(input.ticketId),
          eventType: input.eventType,
          title: input.title,
          body: input.body,
          createdAt: input.at,
        },
      });
    },

    async closePause(input) {
      const { count } = await tx.ticketSlaPause.updateMany({
        where: { id: BigInt(input.pauseId), resumedAt: null },
        data: { resumedAt: input.resumedAt, updatedAt: input.resumedAt },
      });
      return count === 1;
    },

    async updateCycle(input) {
      const { count } = await tx.ticketSlaCycle.updateMany({
        where: {
          id: BigInt(input.cycleId),
          status: { in: [...input.from] },
          ...(input.requireIncomplete && { completedAt: null }),
        },
        data: {
          status: input.status,
          ...(input.dueAt && { dueAt: input.dueAt }),
          ...(input.completedAt && { completedAt: input.completedAt }),
          ...(input.breachedAt && { breachedAt: input.breachedAt }),
          ...(input.qualifyingMessageId !== undefined && { qualifyingMessageId: BigInt(input.qualifyingMessageId) }),
          updatedAt: input.at,
        },
      });
      return count === 1;
    },

    async recordEvents(input) {
      for (const event of input.events) {
        await tx.ticketEvent.create({
          data: {
            ticketId: BigInt(input.ticketId),
            actorUserId: BigInt(input.actorId),
            eventType: event.eventType,
            visibility: event.visibility,
            ...(event.relatedMessageId !== undefined && { relatedMessageId: BigInt(event.relatedMessageId) }),
            beforeData: event.beforeData,
            afterData: event.afterData,
            ...(event.metadata && { metadata: event.metadata }),
            createdAt: input.at,
          },
        });
      }
    },

    async readCycles(ticketId) {
      const rows = await tx.ticketSlaCycle.findMany({
        where: { ticketId: BigInt(ticketId) },
        orderBy: [{ slaType: "asc" }, { cycleNumber: "asc" }],
        include: { pauses: { where: { resumedAt: null }, select: { pausedAt: true }, take: 1 } },
      });
      return rows.map((row) => ({
        slaType: row.slaType,
        status: row.status,
        targetMinutes: row.targetMinutes,
        startedAt: row.startedAt,
        dueAt: row.dueAt,
        completedAt: row.completedAt,
        breachedAt: row.breachedAt,
        pausedAt: row.pauses[0]?.pausedAt ?? null,
      }));
    },
  };
}

export function createTicketRepository(
  prisma: Pick<
    PrismaClient,
    "$transaction" | "ticket" | "ticketClaimRequest" | "ticketMessage" | "ticketEvent" | "userNotification"
  >,
): TicketRepository {
  return {
    inTransaction: (run) => prisma.$transaction((tx) => run(createOps(tx))),
    inProcessingTransaction: (run) => prisma.$transaction((tx) => run(createProcessingOps(tx))),
    inAssignmentTransaction: (run) => prisma.$transaction((tx) => run(createAssignmentOps(tx))),
    inClaimTransaction: (run) => prisma.$transaction((tx) => run(createClaimOps(tx))),
    inClaimDecisionTransaction: (run) => prisma.$transaction((tx) => run(createClaimDecisionOps(tx))),

    async findMessagePage(ticketId, viewer, query) {
      const where = {
        ticketId: BigInt(ticketId),
        // Customer không bao giờ thấy INTERNAL: lọc trong truy vấn nên cả total lẫn trang đều theo quyền.
        ...(viewer.role === "CUSTOMER" && { visibility: "PUBLIC" as const }),
      } satisfies Prisma.TicketMessageWhereInput;
      const [ticketCount, total, rows] = await prisma.$transaction(
        [
          prisma.ticket.count({ where: conversationScope(ticketId, viewer) }),
          prisma.ticketMessage.count({ where }),
          prisma.ticketMessage.findMany({
            where,
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
            include: { author: { select: { fullName: true, role: true } } },
          }),
        ],
        { isolationLevel: "RepeatableRead" },
      );
      if (ticketCount === 0) return null;
      return {
        total,
        items: rows.map((row) => ({
          id: String(row.id),
          ticketId: String(row.ticketId),
          body: row.body,
          visibility: row.visibility,
          createdAt: row.createdAt,
          author: { fullName: row.author.fullName, role: row.author.role },
        })),
      };
    },

    async findEventPage(ticketId, viewer, query) {
      const where = {
        ticketId: BigInt(ticketId),
        ...(viewer.role === "CUSTOMER" && { visibility: "CUSTOMER_VISIBLE" as const }),
      } satisfies Prisma.TicketEventWhereInput;
      const [ticketCount, total, rows] = await prisma.$transaction(
        [
          prisma.ticket.count({ where: conversationScope(ticketId, viewer) }),
          prisma.ticketEvent.count({ where }),
          prisma.ticketEvent.findMany({
            where,
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
            include: { relatedMessage: { select: { visibility: true } } },
          }),
        ],
        { isolationLevel: "RepeatableRead" },
      );
      if (ticketCount === 0) return null;
      return {
        total,
        items: rows.map((row) => ({
          id: String(row.id),
          eventType: row.eventType,
          visibility: row.visibility,
          createdAt: row.createdAt,
          relatedMessageId: idOrNull(row.relatedMessageId),
          relatedMessageVisibility: row.relatedMessage?.visibility ?? null,
          beforeData: row.beforeData,
          afterData: row.afterData,
        })),
      };
    },

    async findNotificationPage(viewer, query) {
      const where = {
        recipientUserId: BigInt(viewer.userId),
        ...(query.unreadOnly && { readAt: null }),
      } satisfies Prisma.UserNotificationWhereInput;
      const [total, rows] = await prisma.$transaction(
        [
          prisma.userNotification.count({ where }),
          prisma.userNotification.findMany({
            where,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
            include: { ticket: { select: notificationTicketSelect } },
          }),
        ],
        { isolationLevel: "RepeatableRead" },
      );
      return { total, items: rows.map((row) => toNotificationRecord(row, viewer)) };
    },

    async markNotificationRead(viewer, notificationId, at) {
      const id = BigInt(notificationId);
      const recipientUserId = BigInt(viewer.userId);
      return prisma.$transaction(async (tx) => {
        // Chỉ ghi readAt khi còn trống: gọi lại giữ nguyên giá trị đã ghi lần đầu.
        await tx.userNotification.updateMany({ where: { id, recipientUserId, readAt: null }, data: { readAt: at } });
        const row = await tx.userNotification.findFirst({
          where: { id, recipientUserId },
          include: { ticket: { select: notificationTicketSelect } },
        });
        return row && toNotificationRecord(row, viewer);
      });
    },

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
