import type { AuthContext } from "../../shared/auth/authenticate.js";
import { AppError } from "../../shared/errors.js";
import {
  type SlaDecisionChoice,
  buildAcceptanceMessages,
  checkAdjustmentReason,
  computeDueAt,
  decideTargets,
} from "../sla/sla-decision.js";
import { type Priority, isAllowedTarget } from "../sla/sla-options.js";
import { isClaimable, relationOf } from "./ticket-access.js";
import type { TicketRecord } from "./ticket.mapper.js";
import type {
  ClaimListQuery,
  ClaimPage,
  ClaimRecord,
  TicketDetailScope,
  TicketListQuery,
  TicketClaimListQuery,
  TicketPage,
  TicketRepository,
} from "./ticket.repository.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface EligibilityInput {
  handedOverAt: Date | null;
  supportPolicyStatus: "ACTIVE" | "INACTIVE";
  warrantyDurationDays: number | null;
}

// Còn hạn khi now <= handedOverAt + warrantyDurationDays. Ngày bàn giao trong tương lai coi như chưa bàn giao.
// Không có số ngày bảo hành thì không chặn theo hạn (docs/01, README mục Tạo ticket).
export function isProjectEligible(project: EligibilityInput, now: Date): boolean {
  if (project.supportPolicyStatus !== "ACTIVE") return false;
  if (project.handedOverAt === null || project.handedOverAt.getTime() > now.getTime()) return false;
  if (project.warrantyDurationDays === null) return true;
  return now.getTime() <= project.handedOverAt.getTime() + project.warrantyDurationDays * DAY_MS;
}

export interface CreateTicketInput {
  projectCode: string;
  subject: string;
  description: string;
  priority: Priority;
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
}

export interface TicketService {
  // Thứ tự kiểm tra: mã dự án theo Customer → điều kiện hỗ trợ → policy và lựa chọn SLA.
  createTicket(customerId: string, input: CreateTicketInput): Promise<TicketRecord>;
  // Customer chỉ đọc ticket của mình. Agent đọc ứng viên và ticket giao cho chính mình (ticket-access.ts).
  // Ngoài phạm vi: 404, giống ticket không tồn tại.
  getTicket(auth: AuthContext, ticketId: string): Promise<TicketRecord>;
  // Admin xem tất cả, Agent xem trong phạm vi đọc. Customer nhận 403 cho đến khi nhóm danh sách của Customer được duyệt.
  listTickets(auth: AuthContext, query: TicketListQuery): Promise<TicketPage>;
  // Chỉ Admin, chỉ từ PENDING_REVIEW (docs/04 mục 8.3). Không tồn tại: 404. Đã xét duyệt: 409 STATE_CONFLICT.
  rejectTicket(auth: AuthContext, ticketId: string, rejectionReason: string): Promise<TicketRecord>;
  // Chỉ Admin, chỉ từ PENDING_REVIEW (docs/04 mục 8.2). Thứ tự: khóa ticket (404/409) → policy → quyết định SLA
  // → lý do → hạn → ghi. Mọi lỗi 422 xảy ra trước lần ghi đầu tiên.
  acceptTicket(auth: AuthContext, ticketId: string, input: AcceptTicketInput): Promise<TicketRecord>;
  // Chỉ Admin, phân công ban đầu (docs/04 mục 8.6). Thứ tự: khóa ticket (404) → đã có assignee (409 ALREADY_ASSIGNED)
  // → ACCEPTED/OPEN (409 STATE_CONFLICT) → khóa Agent (422 INVALID_AGENT) → ghi. Mọi lỗi kiểm tra xảy ra trước lần ghi đầu.
  assignTicket(auth: AuthContext, ticketId: string, input: AssignTicketInput): Promise<Assignment>;
  // Chỉ Agent (docs/04 mục 8.4). Phạm vi đọc kiểm trước giao dịch: không tồn tại hoặc ngoài phạm vi → 404. Trong giao dịch:
  // khóa ticket (404) → đã có assignee (409 ALREADY_ASSIGNED) → còn là ứng viên (409 STATE_CONFLICT) → khóa user,
  // phải là Agent ACTIVE (403) → claim PENDING của chính Agent (409 CLAIM_ALREADY_PENDING) → ghi claim và event.
  // Mọi lỗi kiểm tra xảy ra trước lần ghi đầu. Claim PENDING không đổi assignee và không cấp quyền xử lý.
  requestClaim(auth: AuthContext, ticketId: string): Promise<Claim>;
  // Chỉ Agent, chỉ đọc claim của chính mình (docs/05 mục 11). Không tra ticket và không kiểm quyền đọc ticket:
  // ticket không tồn tại hoặc chỉ có claim của người khác cho danh sách rỗng, không phải 404.
  listMyClaims(auth: AuthContext, query: ClaimListQuery): Promise<ClaimPage>;
  // Chỉ Admin, claim mọi trạng thái của ticket (docs/05 mục 11 #12). Ticket không tồn tại: 404. Không có claim: trang rỗng.
  listTicketClaims(auth: AuthContext, ticketId: string, query: TicketClaimListQuery): Promise<ClaimPage>;
  // Chỉ Admin, từ chối claim PENDING (docs/04 mục 8.5). Trong giao dịch: khóa ticket (404) → khóa claim kèm ticket_id
  // (404 khi không tồn tại hoặc thuộc ticket khác) → còn PENDING (409 STATE_CONFLICT) → ghi claim, sự kiện, thông báo.
  // Không ghi bảng tickets và không kiểm trạng thái ticket. Lý do đã trim, 1 đến 4000 code point, chỉ lưu ở claim.
  rejectClaim(auth: AuthContext, ticketId: string, claimId: string, decisionReason: string): Promise<ClaimRecord>;
  // Chỉ Admin, duyệt claim PENDING (docs/04 mục 8.5). Thứ tự: khóa ticket (404) → khóa claim kèm ticket_id (404) → ticket đã
  // có assignee (409 ALREADY_ASSIGNED) → claim còn PENDING và ticket ACCEPTED/OPEN (409 STATE_CONFLICT) → khóa Agent,
  // phải là Agent ACTIVE (422 INVALID_AGENT, rollback, claim giữ PENDING) → ghi. Mọi lỗi kiểm tra xảy ra trước lần ghi đầu.
  approveClaim(auth: AuthContext, ticketId: string, claimId: string): Promise<ClaimApproval>;
}

// docs/05 mục 10: ClaimApproval. reviewedAt của claim và assignedAt của phân công là cùng một mốc.
export interface ClaimApproval {
  claim: ClaimRecord;
  assignment: Assignment;
}

// docs/05 mục 10: Claim ở trạng thái vừa tạo. Chưa có quyết định nên reviewedAt và decisionReason luôn null.
export interface Claim {
  id: string;
  ticketId: string;
  agentId: string;
  status: "PENDING";
  requestedAt: Date;
  reviewedAt: null;
  decisionReason: null;
}

export interface AssignTicketInput {
  agentId: string;
  // Đã trim và có từ 1 đến 4000 code point khi có mặt.
  reason?: string;
}

// docs/05 mục 10: Assignment.
export interface Assignment {
  ticketId: string;
  assignedAgentId: string;
  assignedAt: Date;
}

// Lý do hệ thống cố định cho claim bị hủy. Không chứa dữ liệu do người dùng nhập.
export const CLAIM_CANCELLED_BY_DIRECT_ASSIGNMENT_REASON = "Ticket đã được phân công trực tiếp.";
// Lý do hệ thống cho claim cạnh tranh bị hủy khi Admin duyệt một claim khác.
export const CLAIM_CANCELLED_BY_CLAIM_APPROVAL_REASON = "Ticket đã được phân công cho Agent khác.";

// Không chép tiêu đề, mô tả ticket hay lý do của Admin (docs/04 mục 4.11). Dùng chung cho phân công trực tiếp và duyệt claim.
const ticketAssignedNotification = (ticketId: string) => ({
  title: "Bạn được phân công một ticket",
  body: `Ticket #${ticketId} đã được phân công cho bạn.`,
});

export interface AcceptTicketInput {
  priority: Priority;
  slaDecision: SlaDecisionChoice;
  // Đã trim và có từ 1 đến 4000 code point khi có mặt.
  adjustmentReason?: string;
}

const notFound = () => new AppError(404, "NOT_FOUND", "Không tìm thấy ticket.");
const claimNotFound = () => new AppError(404, "NOT_FOUND", "Không tìm thấy yêu cầu đăng ký nhận.");

// Nội dung thông báo từ chối claim. Câu chung: không chép lý do, tiêu đề hay mô tả ticket (docs/04 mục 4.11).
export const CLAIM_REJECTED_NOTIFICATION = {
  title: "Yêu cầu nhận ticket bị từ chối",
  body: "Yêu cầu nhận ticket của bạn đã bị từ chối.",
} as const;

export function createTicketService(deps: { repository: TicketRepository; now?: () => Date }): TicketService {
  const { repository } = deps;
  const now = deps.now ?? (() => new Date());

  return {
    createTicket(customerId, input) {
      const createdAt = now();
      return repository.inTransaction(async (ops) => {
        const project = await ops.findProjectForCustomer(input.projectCode, customerId);
        if (!project) throw new AppError(404, "PROJECT_CODE_INVALID", "Mã dự án không hợp lệ.");
        if (!isProjectEligible(project, createdAt)) {
          throw new AppError(422, "PROJECT_NOT_ELIGIBLE", "Dự án này hiện không đủ điều kiện hỗ trợ.");
        }

        const optionsInvalid = "Lựa chọn SLA không còn hợp lệ. Vui lòng tải lại các lựa chọn.";
        const policy = await ops.findActiveSlaPolicy(input.priority);
        if (!policy) {
          throw new AppError(422, "SLA_OPTION_INVALID", optionsInvalid, [
            { field: "priority", message: "Priority chưa có cấu hình SLA đang hoạt động." },
          ]);
        }
        const details = [
          ...(isAllowedTarget(policy.firstResponseTargetMinutes, input.firstResponseTargetMinutes)
            ? []
            : [{ field: "firstResponseTargetMinutes", message: "Giá trị không thuộc các lựa chọn hiện hành." }]),
          ...(isAllowedTarget(policy.resolutionTargetMinutes, input.resolutionTargetMinutes)
            ? []
            : [{ field: "resolutionTargetMinutes", message: "Giá trị không thuộc các lựa chọn hiện hành." }]),
        ];
        if (details.length > 0) throw new AppError(422, "SLA_OPTION_INVALID", optionsInvalid, details);

        return ops.insertPendingTicket({
          project,
          requesterId: customerId,
          subject: input.subject,
          description: input.description,
          priority: input.priority,
          slaPolicyId: policy.id,
          firstResponseTargetMinutes: input.firstResponseTargetMinutes,
          resolutionTargetMinutes: input.resolutionTargetMinutes,
          createdAt,
        });
      });
    },

    async getTicket(auth, ticketId) {
      // Agent ID lấy từ danh tính đã xác thực. Phạm vi quyền được áp ngay trong truy vấn của repository.
      const scope: TicketDetailScope =
        auth.role === "CUSTOMER"
          ? { kind: "REQUESTER", requesterId: auth.userId }
          : auth.role === "AGENT"
            ? { kind: "AGENT", agentId: auth.userId }
            : { kind: "ALL" };
      const record = await repository.findDetail(ticketId, scope);
      if (!record) throw notFound();
      // Phòng thủ nhiều lớp: nếu repository trả nhầm bản ghi ngoài phạm vi thì vẫn không lộ dữ liệu.
      if (auth.role === "AGENT" && relationOf(record, auth.userId) === null) throw notFound();
      return record;
    },

    async listTickets(auth, query) {
      // Route đã chặn vai trò. Kiểm lại ở đây để phạm vi đọc không phụ thuộc vào cấu hình route.
      if (auth.role === "ADMIN") {
        // `relation` chỉ dành cho Agent. Route đã từ chối, kiểm lại để phạm vi Admin không bị đổi ngầm.
        if (query.relation !== undefined) {
          throw new AppError(400, "INVALID_REQUEST", "Tham số yêu cầu không hợp lệ.", [
            { field: "relation", message: "Trường không được chấp nhận." },
          ]);
        }
        return repository.findPage({ kind: "ALL" }, query);
      }
      if (auth.role === "AGENT") return repository.findPage({ kind: "AGENT", agentId: auth.userId }, query);
      throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
    },

    async listMyClaims(auth, query) {
      // Route đã chặn vai trò. Kiểm lại để phạm vi đọc không phụ thuộc vào cấu hình route.
      if (auth.role !== "AGENT") throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
      return repository.findClaimPage(auth.userId, query);
    },

    async listTicketClaims(auth, ticketId, query) {
      // Route đã chặn vai trò. Kiểm lại để phạm vi đọc không phụ thuộc vào cấu hình route.
      if (auth.role !== "ADMIN") throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
      const page = await repository.findTicketClaimPage(ticketId, query);
      if (!page) throw notFound();
      return page;
    },

    async rejectClaim(auth, ticketId, claimId, decisionReason) {
      if (auth.role !== "ADMIN") throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");

      return repository.inClaimDecisionTransaction(async (ops) => {
        // 1. Khóa ticket trước mọi truy cập khác, rồi mới khóa claim: cùng thứ tự với phân công và tạo claim.
        const ticket = await ops.lockTicketForClaimDecision(ticketId);
        if (!ticket) throw notFound();
        // 2. Claim phải thuộc đúng ticket trong URL. Không tồn tại và thuộc ticket khác cùng nhận 404.
        const claim = await ops.lockClaim(ticketId, claimId);
        if (!claim) throw claimNotFound();
        if (claim.status !== "PENDING") {
          throw new AppError(409, "STATE_CONFLICT", "Yêu cầu đăng ký nhận không còn ở trạng thái chờ.");
        }

        // 3. decidedAt lấy đúng một lần, sau khi giữ khóa và qua mọi kiểm tra. Dùng cho claim, sự kiện và thông báo.
        const decidedAt = now();
        const input = {
          ticketId,
          claimId,
          agentId: claim.agentId,
          adminId: auth.userId,
          decidedAt,
          decisionReason,
          notification: CLAIM_REJECTED_NOTIFICATION,
        };
        const rejected = await ops.rejectClaimIfPending(input);
        // Không khớp dòng nào dù đã giữ khóa: điều kiện đã đổi, coi là xung đột.
        if (!rejected) throw new AppError(409, "STATE_CONFLICT", "Yêu cầu đăng ký nhận không còn ở trạng thái chờ.");
        await ops.recordClaimRejected(input);
        return rejected;
      });
    },

    async approveClaim(auth, ticketId, claimId) {
      if (auth.role !== "ADMIN") throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");

      return repository.inClaimDecisionTransaction(async (ops) => {
        // 1. Khóa ticket trước mọi truy cập khác, rồi claim, rồi user: ticket luôn là khóa đầu tiên ở mọi luồng.
        const ticket = await ops.lockTicketForClaimDecision(ticketId);
        if (!ticket) throw notFound();
        // 2. Claim phải thuộc đúng ticket trong URL. Không tồn tại và thuộc ticket khác cùng nhận 404.
        const claim = await ops.lockClaim(ticketId, claimId);
        if (!claim) throw claimNotFound();

        // 3. Đã có assignee luôn trả ALREADY_ASSIGNED, kể cả khi claim đã bị hủy: bên thua cuộc đua nhận mã này.
        if (ticket.assignedAgentId !== null) {
          throw new AppError(409, "ALREADY_ASSIGNED", "Ticket đã có người phụ trách.");
        }
        if (claim.status !== "PENDING" || ticket.intakeStatus !== "ACCEPTED" || ticket.processingStatus !== "OPEN") {
          throw new AppError(409, "STATE_CONFLICT", "Yêu cầu đăng ký nhận hoặc ticket không ở trạng thái có thể duyệt.");
        }

        // 4. Khóa chia sẻ dòng user. Không tồn tại, sai role và INACTIVE dùng chung một lỗi. Không có details.
        const agent = await ops.lockAgentForClaimDecision(claim.agentId);
        if (!agent || agent.role !== "AGENT" || agent.status !== "ACTIVE") {
          throw new AppError(422, "INVALID_AGENT", "Agent đăng ký không còn hoạt động.");
        }

        // 5. approvedAt lấy đúng một lần, sau khi giữ khóa và qua mọi kiểm tra. Dùng cho mọi lần ghi bên dưới.
        const approvedAt = now();
        const assigned = await ops.assignIfUnassigned({ ticketId, agentId: claim.agentId, assignedAt: approvedAt });
        // Không khớp dòng nào dù đã giữ khóa: điều kiện đã đổi, coi là xung đột.
        if (!assigned) throw new AppError(409, "STATE_CONFLICT", "Yêu cầu đăng ký nhận hoặc ticket không ở trạng thái có thể duyệt.");

        // 6. Claim thắng sang APPROVED trước khi hủy các claim cạnh tranh (docs/03 mục 8, docs/04 mục 8.5).
        const approved = await ops.approveClaimIfPending({ ticketId, claimId, adminId: auth.userId, approvedAt });
        if (!approved) throw new AppError(409, "STATE_CONFLICT", "Yêu cầu đăng ký nhận hoặc ticket không ở trạng thái có thể duyệt.");

        // 7. Hủy mọi claim PENDING còn lại. Claim thắng đã rời PENDING nên không nằm trong danh sách.
        const cancelledIds = await ops.findPendingClaimIds(ticketId);
        if (cancelledIds.length > 0) {
          const cancelled = await ops.cancelClaims({
            claimIds: cancelledIds,
            adminId: auth.userId,
            at: approvedAt,
            reason: CLAIM_CANCELLED_BY_CLAIM_APPROVAL_REASON,
          });
          if (cancelled !== cancelledIds.length) throw new Error("Số claim bị hủy không khớp danh sách claim đang chờ.");
        }

        // 8. Lịch sử, sự kiện và đúng một thông báo. Sự kiện không chứa lý do nào do người dùng nhập.
        await ops.recordClaimApproval({
          ticketId,
          claimId,
          agentId: claim.agentId,
          adminId: auth.userId,
          approvedAt,
          events: [
            {
              eventType: "CLAIM_APPROVED",
              beforeData: { claimStatus: "PENDING" },
              afterData: { claimStatus: "APPROVED" },
              metadata: { claimRequestId: claimId, agentId: claim.agentId },
            },
            {
              eventType: "TICKET_ASSIGNED",
              beforeData: { assignedAgentId: null },
              afterData: { assignedAgentId: claim.agentId },
              metadata: { source: "CLAIM_APPROVAL", claimRequestId: claimId, cancelledClaimCount: cancelledIds.length },
            },
            ...cancelledIds.map((cancelledId) => ({
              eventType: "CLAIM_CANCELLED" as const,
              beforeData: { claimStatus: "PENDING" },
              afterData: { claimStatus: "CANCELLED" },
              metadata: { claimRequestId: cancelledId },
            })),
          ],
          notification: ticketAssignedNotification(ticketId),
        });
        return { claim: approved, assignment: { ticketId, assignedAgentId: claim.agentId, assignedAt: approvedAt } };
      });
    },

    async rejectTicket(auth, ticketId, rejectionReason) {
      if (auth.role !== "ADMIN") throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
      // Một thời điểm quyết định dùng cho mọi bản ghi của thao tác.
      const decidedAt = now();
      return repository.inTransaction(async (ops) => {
        // Cập nhật có điều kiện giành quyền quyết định. Request đến sau chờ khóa hàng rồi nhận null.
        const claimed = await ops.rejectIfPending(ticketId, decidedAt);
        if (!claimed) {
          if (!(await ops.ticketExists(ticketId))) throw notFound();
          throw new AppError(409, "STATE_CONFLICT", "Ticket đã được xét duyệt.");
        }
        return ops.recordRejection({
          ticketId,
          requesterId: claimed.requesterId,
          adminId: auth.userId,
          rejectionReason,
          decidedAt,
        });
      });
    },

    async acceptTicket(auth, ticketId, input) {
      if (auth.role !== "ADMIN") throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
      return repository.inTransaction(async (ops) => {
        // 1. Khóa ticket trước mọi truy cập khác. Không có dòng: 404. Đã xét duyệt: 409.
        const locked = await ops.lockTicketForDecision(ticketId);
        if (!locked) throw notFound();
        if (locked.intakeStatus !== "PENDING_REVIEW") throw new AppError(409, "STATE_CONFLICT", "Ticket đã được xét duyệt.");

        // 2. Đề xuất gốc, đọc sau khóa ticket (cùng thứ tự ticket → review với Reject).
        const proposal = await ops.findIntakeProposal(ticketId);
        if (!proposal) throw new Error("Thiếu bản ghi xét duyệt của ticket.");

        // 3. Policy ACTIVE của Priority cuối, đọc trong giao dịch. Quyết định chốt theo bản đọc này: nếu policy đổi
        // sau lần đọc, ticket vẫn giữ số phút và sla_policy_id của bản đã đọc (policy không bị xóa, chỉ INACTIVE).
        const policy = await ops.findActiveSlaPolicy(input.priority);
        if (!policy) {
          throw new AppError(422, "VALIDATION_ERROR", "Không thể chấp nhận: Priority chưa có cấu hình SLA đang hoạt động.", [
            { field: "priority", message: "Priority chưa có cấu hình SLA đang hoạt động." },
          ]);
        }

        // 4. Quyết định SLA rồi kiểm lý do.
        const { targets, adjusted } = decideTargets({
          choice: input.slaDecision,
          priority: input.priority,
          proposal,
          policy,
        });
        const reasonProblem = checkAdjustmentReason(adjusted, input.adjustmentReason);
        if (reasonProblem) {
          throw new AppError(422, "VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [reasonProblem]);
        }

        // 5. acceptedAt lấy đúng một lần, SAU khi đã giữ được khóa ticket và qua mọi kiểm tra ở bước 1-4, ngay trước
        // khi tính hạn. Cùng một giá trị cho accepted_at, reviewed_at, hai started_at, nền của hai due_at, event và
        // notification, nên không bị lệch bởi thời gian chờ khóa. Hạn phải vừa DATETIME(3), kiểm trước khi ghi.
        const acceptedAt = now();
        const firstResponseDueAt = computeDueAt(acceptedAt, targets.firstResponseTargetMinutes);
        const resolutionDueAt = computeDueAt(acceptedAt, targets.resolutionTargetMinutes);
        if (!firstResponseDueAt || !resolutionDueAt) {
          throw new AppError(422, "VALIDATION_ERROR", "Không thể chấp nhận: thời hạn SLA vượt giới hạn lưu trữ.", [
            { field: "priority", message: "Cấu hình SLA của Priority cho thời hạn vượt giới hạn lưu trữ." },
          ]);
        }

        const adjustmentReason = adjusted ? (input.adjustmentReason ?? null) : null;
        const confirmed = { priority: input.priority, ...targets };
        const record = await ops.recordAcceptance({
          ticketId,
          requesterId: locked.requesterId,
          adminId: auth.userId,
          acceptedAt,
          priority: input.priority,
          slaPolicyId: policy.id,
          firstResponseTargetMinutes: targets.firstResponseTargetMinutes,
          resolutionTargetMinutes: targets.resolutionTargetMinutes,
          firstResponseDueAt,
          resolutionDueAt,
          adjustmentReason,
          messages: buildAcceptanceMessages({
            ticketId,
            decidedAt: acceptedAt,
            slaDecision: input.slaDecision,
            slaPolicyId: policy.id,
            proposal,
            confirmed,
            adjusted,
            adjustmentReason,
          }),
        });
        // Cập nhật có điều kiện không khớp dòng nào dù đã giữ khóa: trạng thái đã đổi, coi là xung đột.
        if (!record) throw new AppError(409, "STATE_CONFLICT", "Ticket đã được xét duyệt.");
        return record;
      });
    },

    async assignTicket(auth, ticketId, input) {
      if (auth.role !== "ADMIN") throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
      const { agentId } = input;

      return repository.inAssignmentTransaction(async (ops) => {
        // 1. Khóa ticket trước mọi truy cập khác.
        const locked = await ops.lockTicketForAssignment(ticketId);
        if (!locked) throw notFound();
        // Đã có assignee luôn trả ALREADY_ASSIGNED, kể cả khi ticket đã sang trạng thái xử lý khác.
        if (locked.assignedAgentId !== null) {
          throw new AppError(409, "ALREADY_ASSIGNED", "Ticket đã có người phụ trách.");
        }
        if (locked.intakeStatus !== "ACCEPTED" || locked.processingStatus !== "OPEN") {
          throw new AppError(409, "STATE_CONFLICT", "Ticket không ở trạng thái có thể phân công.");
        }

        // 2. Khóa chia sẻ dòng user. Không tồn tại, sai role và INACTIVE dùng chung một lỗi.
        const agent = await ops.lockAgentForAssignment(agentId);
        if (!agent || agent.role !== "AGENT" || agent.status !== "ACTIVE") {
          throw new AppError(422, "INVALID_AGENT", "Agent được chọn không hợp lệ.", [
            { field: "agentId", message: "Agent không hợp lệ." },
          ]);
        }

        // 3. assignedAt lấy đúng một lần, sau khi giữ khóa và qua mọi kiểm tra. Dùng cho mọi lần ghi bên dưới.
        const assignedAt = now();
        const assigned = await ops.assignIfUnassigned({ ticketId, agentId, assignedAt });
        // Không khớp dòng nào dù đã giữ khóa: điều kiện đã đổi, coi là xung đột.
        if (!assigned) throw new AppError(409, "STATE_CONFLICT", "Ticket không ở trạng thái có thể phân công.");

        // 4. Hủy mọi claim PENDING. Số dòng cập nhật phải khớp danh sách đã đọc (ticket đang bị khóa nên không đổi).
        const claimIds = await ops.findPendingClaimIds(ticketId);
        if (claimIds.length > 0) {
          const cancelled = await ops.cancelClaims({
            claimIds,
            adminId: auth.userId,
            at: assignedAt,
            reason: CLAIM_CANCELLED_BY_DIRECT_ASSIGNMENT_REASON,
          });
          if (cancelled !== claimIds.length) throw new Error("Số claim bị hủy không khớp danh sách claim đang chờ.");
        }

        // 5. Lịch sử, sự kiện và thông báo. `reason` của Admin chỉ nằm ở lịch sử.
        await ops.recordAssignment({
          ticketId,
          agentId,
          adminId: auth.userId,
          assignedAt,
          reason: input.reason ?? null,
          events: [
            {
              eventType: "TICKET_ASSIGNED",
              beforeData: { assignedAgentId: null },
              afterData: { assignedAgentId: agentId },
              metadata: { source: "ADMIN_DIRECT_ASSIGNMENT", cancelledClaimCount: claimIds.length },
            },
            ...claimIds.map((claimId) => ({
              eventType: "CLAIM_CANCELLED" as const,
              beforeData: { claimStatus: "PENDING" },
              afterData: { claimStatus: "CANCELLED" },
              metadata: { claimRequestId: claimId },
            })),
          ],
          notification: ticketAssignedNotification(ticketId),
        });
        return { ticketId, assignedAgentId: agentId, assignedAt };
      });
    },

    async requestClaim(auth, ticketId) {
      if (auth.role !== "AGENT") throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
      const agentId = auth.userId;

      // Phạm vi đọc xác định khi tiếp nhận, ngoài giao dịch để lần đọc này không tạo snapshot cho giao dịch bên dưới.
      // Chưa đủ để ghi: mọi điều kiện được kiểm lại sau khi giữ khóa.
      const facts = await repository.findReadableFacts(ticketId, agentId);
      if (!facts || relationOf(facts, agentId) === null) throw notFound();

      return repository.inClaimTransaction(async (ops) => {
        // 1. Khóa ticket trước mọi truy cập khác.
        const locked = await ops.lockTicketForClaim(ticketId);
        if (!locked) throw notFound();
        // Đã có assignee (kể cả chính Agent, mọi trạng thái xử lý) luôn trả ALREADY_ASSIGNED.
        if (locked.assignedAgentId !== null) {
          throw new AppError(409, "ALREADY_ASSIGNED", "Ticket đã có người phụ trách.");
        }
        if (!isClaimable(locked)) {
          throw new AppError(409, "STATE_CONFLICT", "Ticket không ở trạng thái có thể đăng ký nhận.");
        }

        // 2. Khóa chia sẻ dòng user: tài khoản có thể bị vô hiệu hóa sau khi qua authenticate.
        const agent = await ops.lockAgentForClaim(agentId);
        if (!agent || agent.role !== "AGENT" || agent.status !== "ACTIVE") {
          throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
        }

        // 3. Chỉ claim PENDING của chính Agent chặn. Claim của Agent khác hoặc đã kết thúc không chặn.
        const duplicate = new AppError(409, "CLAIM_ALREADY_PENDING", "Bạn đã có yêu cầu đăng ký nhận ticket này đang chờ.");
        if (await ops.hasPendingClaim(ticketId, agentId)) throw duplicate;

        // 4. requestedAt lấy đúng một lần, sau khi giữ khóa và qua mọi kiểm tra. Dùng cho claim và event.
        const requestedAt = now();
        const created = await ops.insertPendingClaim({ ticketId, agentId, requestedAt });
        // Lớp chặn cuối: DB báo đúng chỉ mục unique của claim PENDING. Lỗi khác đã đi lên qua xử lý lỗi chung.
        if (created.kind === "DUPLICATE_PENDING") throw duplicate;
        await ops.recordClaimRequested({ ticketId, agentId, claimId: created.claimId, requestedAt });

        return {
          id: created.claimId,
          ticketId,
          agentId,
          status: "PENDING",
          requestedAt,
          reviewedAt: null,
          decisionReason: null,
        };
      });
    },
  };
}
