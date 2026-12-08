import type { AuthContext, Role } from "../../shared/auth/authenticate.js";
import { AppError } from "../../shared/errors.js";
import { hashPassword } from "../../shared/password.js";
import type { Priority } from "../sla/sla-options.js";
import {
  type AdminRepository,
  type AuditLogListQuery,
  type AuditLogRecord,
  ConcurrentSlaPolicyError,
  type Page,
  type ProjectChanges,
  type ProjectListQuery,
  type ProjectRecord,
  type SlaPolicyListQuery,
  type SlaPolicyRecord,
  type SupportPolicyChanges,
  type SupportPolicyListQuery,
  type SupportPolicyRecord,
  type UserChanges,
  type UserListQuery,
  type UserRecord,
} from "./admin.repository.js";

const validation = (field: string, message: string) =>
  new AppError(422, "VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [{ field, message }]);
const notFound = (what: string) => new AppError(404, "NOT_FOUND", `Không tìm thấy ${what}.`);

export interface AdminService {
  listUsers(query: UserListQuery): Promise<Page<UserRecord>>;
  createUser(auth: AuthContext, input: { fullName: string; email: string; password: string; role: Role }): Promise<UserRecord>;
  updateUser(auth: AuthContext, userId: string, changes: UserChanges): Promise<UserRecord>;

  listProjects(query: ProjectListQuery): Promise<Page<ProjectRecord>>;
  createProject(
    auth: AuthContext,
    input: {
      code: string;
      name: string;
      customerId: string;
      supportPolicyId: string;
      completedAt: Date | null;
      handedOverAt: Date | null;
    },
  ): Promise<ProjectRecord>;
  updateProject(auth: AuthContext, projectId: string, changes: ProjectChanges): Promise<ProjectRecord>;

  listSupportPolicies(query: SupportPolicyListQuery): Promise<Page<SupportPolicyRecord>>;
  createSupportPolicy(
    auth: AuthContext,
    input: { name: string; coverageScope: string; exclusions: string | null; warrantyDurationDays: number | null },
  ): Promise<SupportPolicyRecord>;
  updateSupportPolicy(auth: AuthContext, policyId: string, changes: SupportPolicyChanges): Promise<SupportPolicyRecord>;

  listSlaPolicies(query: SlaPolicyListQuery): Promise<Page<SlaPolicyRecord>>;
  putDefaultSlaPolicy(
    auth: AuthContext,
    priority: Priority,
    targets: { firstResponseTargetMinutes: number; resolutionTargetMinutes: number },
  ): Promise<{ created: boolean; record: SlaPolicyRecord }>;

  listAuditLogs(query: AuditLogListQuery): Promise<Page<AuditLogRecord>>;
}

export function createAdminService(deps: { repository: AdminRepository; now?: () => Date }): AdminService {
  const { repository } = deps;
  const now = deps.now ?? (() => new Date());

  return {
    listUsers: (query) => repository.listUsers(query),

    async createUser(auth, input) {
      // Băm trước khi mở giao dịch: Argon2 chậm, không giữ khóa trong lúc băm.
      const passwordHash = await hashPassword(input.password);
      const result = await repository.createUser({
        actorId: auth.userId,
        fullName: input.fullName,
        email: input.email,
        passwordHash,
        role: input.role,
        at: now(),
      });
      if (result.kind === "DUPLICATE_EMAIL") {
        throw new AppError(409, "DUPLICATE_VALUE", "Email đã được sử dụng.");
      }
      return result.record;
    },

    async updateUser(auth, userId, changes) {
      const result = await repository.updateUser({ actorId: auth.userId, userId, changes, at: now() });
      switch (result.kind) {
        case "OK":
          return result.record;
        case "NOT_FOUND":
          throw notFound("tài khoản");
        case "SELF_CHANGE":
          throw new AppError(409, "STATE_CONFLICT", "Không thể tự đổi vai trò hoặc trạng thái của chính mình.");
        case "HAS_HISTORY":
          throw new AppError(
            409,
            "STATE_CONFLICT",
            "Tài khoản đã có dữ liệu lịch sử nên không thể đổi vai trò. Hãy vô hiệu hóa và tạo tài khoản mới.",
          );
      }
    },

    listProjects: (query) => repository.listProjects(query),

    async createProject(auth, input) {
      const result = await repository.createProject({ actorId: auth.userId, ...input, at: now() });
      switch (result.kind) {
        case "OK":
          return result.record;
        case "DUPLICATE_CODE":
          throw new AppError(409, "DUPLICATE_VALUE", "Mã dự án đã tồn tại.");
        case "INVALID_CUSTOMER":
          throw validation("customerId", "Phải là tài khoản Customer đang hoạt động.");
        case "INVALID_SUPPORT_POLICY":
          throw validation("supportPolicyId", "Phải là chính sách hỗ trợ đang hoạt động.");
      }
    },

    async updateProject(auth, projectId, changes) {
      const result = await repository.updateProject({ actorId: auth.userId, projectId, changes, at: now() });
      switch (result.kind) {
        case "OK":
          return result.record;
        case "NOT_FOUND":
          throw notFound("dự án");
        case "INVALID_SUPPORT_POLICY":
          throw validation("supportPolicyId", "Phải là chính sách hỗ trợ đang hoạt động.");
      }
    },

    listSupportPolicies: (query) => repository.listSupportPolicies(query),
    createSupportPolicy: (auth, input) => repository.createSupportPolicy({ actorId: auth.userId, ...input, at: now() }),

    async updateSupportPolicy(auth, policyId, changes) {
      const result = await repository.updateSupportPolicy({ actorId: auth.userId, policyId, changes, at: now() });
      if (result.kind === "NOT_FOUND") throw notFound("chính sách hỗ trợ");
      return result.record;
    },

    listSlaPolicies: (query) => repository.listSlaPolicies(query),

    async putDefaultSlaPolicy(auth, priority, targets) {
      try {
        return await repository.putDefaultSlaPolicy({ actorId: auth.userId, priority, ...targets, at: now() });
      } catch (error) {
        if (error instanceof ConcurrentSlaPolicyError) {
          throw new AppError(409, "STATE_CONFLICT", "Cấu hình SLA vừa được thiết lập bởi yêu cầu khác. Hãy tải lại và thử lại.");
        }
        throw error;
      }
    },

    listAuditLogs: (query) => repository.listAuditLogs(query),
  };
}
