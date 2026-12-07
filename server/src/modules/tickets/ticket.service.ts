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
  TicketDetailScope,
  TicketListQuery,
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

export interface AcceptTicketInput {
  priority: Priority;
  slaDecision: SlaDecisionChoice;
  // Đã trim và có từ 1 đến 4000 code point khi có mặt.
  adjustmentReason?: string;
}

const notFound = () => new AppError(404, "NOT_FOUND", "Không tìm thấy ticket.");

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
          // Không chép tiêu đề, mô tả ticket hay lý do của Admin (docs/04 mục 4.11).
          notification: {
            title: "Bạn được phân công một ticket",
            body: `Ticket #${ticketId} đã được phân công cho bạn.`,
          },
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
