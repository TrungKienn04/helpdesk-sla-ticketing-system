import type { AuthContext } from "../../shared/auth/authenticate.js";
import { AppError } from "../../shared/errors.js";
import { type Priority, isAllowedTarget } from "../sla/sla-options.js";
import type { TicketRecord } from "./ticket.mapper.js";
import type { TicketListQuery, TicketPage, TicketRepository } from "./ticket.repository.js";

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
  // Customer chỉ đọc ticket của mình. Agent chưa có quyền đọc trong phạm vi này nên luôn nhận 404.
  getTicket(auth: AuthContext, ticketId: string): Promise<TicketRecord>;
  // Tạm thời chỉ Admin. Customer và Agent nhận 403 cho đến khi nhóm danh sách theo quyền của họ được duyệt.
  listTickets(auth: AuthContext, query: TicketListQuery): Promise<TicketPage>;
  // Chỉ Admin, chỉ từ PENDING_REVIEW (docs/04 mục 8.3). Không tồn tại: 404. Đã xét duyệt: 409 STATE_CONFLICT.
  rejectTicket(auth: AuthContext, ticketId: string, rejectionReason: string): Promise<TicketRecord>;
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
      if (auth.role === "AGENT") throw notFound();
      const record = await repository.findDetail(ticketId, auth.role === "CUSTOMER" ? auth.userId : undefined);
      if (!record) throw notFound();
      return record;
    },

    async listTickets(auth, query) {
      // Route đã chặn vai trò. Kiểm lại ở đây để phạm vi đọc không phụ thuộc vào cấu hình route.
      if (auth.role !== "ADMIN") throw new AppError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
      return repository.findPage({ kind: "ALL" }, query);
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
  };
}
