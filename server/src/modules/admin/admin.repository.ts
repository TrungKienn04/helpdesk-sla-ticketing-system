import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import type { Role } from "../../shared/auth/authenticate.js";
import type { Priority } from "../sla/sla-options.js";

// docs/05 mục 8 và 11.6. Mỗi thao tác ghi là MỘT giao dịch gồm kiểm tra điều kiện, ghi nghiệp vụ và ghi audit_logs.
// Ghi audit lỗi thì rollback cả thao tác (docs/04 mục 7.5). Thời điểm `at` do service cấp, dùng cho mọi bản ghi của thao tác.

export type AccountStatus = "ACTIVE" | "INACTIVE";

export interface PageQuery {
  page: number;
  pageSize: number;
}

export interface Page<T> {
  items: T[];
  total: number;
}

export interface UserRecord {
  id: string;
  fullName: string;
  email: string;
  role: Role;
  status: AccountStatus;
}

export interface ProjectRecord {
  id: string;
  code: string;
  name: string;
  customerId: string;
  supportPolicyId: string;
  completedAt: Date | null;
  handedOverAt: Date | null;
}

export interface SupportPolicyRecord {
  id: string;
  name: string;
  coverageScope: string;
  exclusions: string | null;
  warrantyDurationDays: number | null;
  status: AccountStatus;
}

export interface SlaPolicyRecord {
  id: string;
  priority: Priority;
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
  status: AccountStatus;
}

// Bản tóm tắt trên danh sách: không có before_data, after_data (docs/05 mục 10).
export interface AuditLogRecord {
  id: string;
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  createdAt: Date;
}

export interface UserListQuery extends PageQuery {
  role?: Role;
  status?: AccountStatus;
}
export interface ProjectListQuery extends PageQuery {
  customerId?: string;
}
export interface SupportPolicyListQuery extends PageQuery {
  status?: AccountStatus;
}
export interface SlaPolicyListQuery extends PageQuery {
  priority?: Priority;
  status?: AccountStatus;
}
export interface AuditLogListQuery extends PageQuery {
  targetType?: string;
  targetId?: string;
  actorUserId?: string;
}

export interface UserChanges {
  fullName?: string;
  role?: Role;
  status?: AccountStatus;
}
export interface ProjectChanges {
  name?: string;
  completedAt?: Date | null;
  handedOverAt?: Date | null;
  supportPolicyId?: string;
}
export interface SupportPolicyChanges {
  name?: string;
  coverageScope?: string;
  exclusions?: string | null;
  warrantyDurationDays?: number | null;
  status?: AccountStatus;
}

export type CreateUserResult = { kind: "OK"; record: UserRecord } | { kind: "DUPLICATE_EMAIL" };
export type UpdateUserResult =
  | { kind: "OK"; record: UserRecord }
  | { kind: "NOT_FOUND" }
  // Admin không tự đổi vai trò hoặc trạng thái của chính mình để tránh tự khóa quyền quản trị.
  | { kind: "SELF_CHANGE" }
  // Đổi vai trò khi tài khoản đã có tham chiếu lịch sử sẽ làm sai các bất biến của dữ liệu cũ (docs/04 mục 4.1).
  | { kind: "HAS_HISTORY" };
export type CreateProjectResult =
  | { kind: "OK"; record: ProjectRecord }
  | { kind: "DUPLICATE_CODE" }
  | { kind: "INVALID_CUSTOMER" }
  | { kind: "INVALID_SUPPORT_POLICY" };
export type UpdateProjectResult =
  | { kind: "OK"; record: ProjectRecord }
  | { kind: "NOT_FOUND" }
  | { kind: "INVALID_SUPPORT_POLICY" };
export type UpdateSupportPolicyResult = { kind: "OK"; record: SupportPolicyRecord } | { kind: "NOT_FOUND" };
// created = true khi chưa có cấu hình ACTIVE của Priority đó. Cặp mốc giữ nguyên thì không ghi gì.
export type PutSlaPolicyResult = { created: boolean; record: SlaPolicyRecord };

export interface AdminRepository {
  listUsers(query: UserListQuery): Promise<Page<UserRecord>>;
  createUser(input: {
    actorId: string;
    fullName: string;
    email: string;
    passwordHash: string;
    role: Role;
    at: Date;
  }): Promise<CreateUserResult>;
  updateUser(input: { actorId: string; userId: string; changes: UserChanges; at: Date }): Promise<UpdateUserResult>;

  listProjects(query: ProjectListQuery): Promise<Page<ProjectRecord>>;
  createProject(input: {
    actorId: string;
    code: string;
    name: string;
    customerId: string;
    supportPolicyId: string;
    completedAt: Date | null;
    handedOverAt: Date | null;
    at: Date;
  }): Promise<CreateProjectResult>;
  updateProject(input: {
    actorId: string;
    projectId: string;
    changes: ProjectChanges;
    at: Date;
  }): Promise<UpdateProjectResult>;

  listSupportPolicies(query: SupportPolicyListQuery): Promise<Page<SupportPolicyRecord>>;
  createSupportPolicy(input: {
    actorId: string;
    name: string;
    coverageScope: string;
    exclusions: string | null;
    warrantyDurationDays: number | null;
    at: Date;
  }): Promise<SupportPolicyRecord>;
  updateSupportPolicy(input: {
    actorId: string;
    policyId: string;
    changes: SupportPolicyChanges;
    at: Date;
  }): Promise<UpdateSupportPolicyResult>;

  listSlaPolicies(query: SlaPolicyListQuery): Promise<Page<SlaPolicyRecord>>;
  putDefaultSlaPolicy(input: {
    actorId: string;
    priority: Priority;
    firstResponseTargetMinutes: number;
    resolutionTargetMinutes: number;
    at: Date;
  }): Promise<PutSlaPolicyResult>;

  listAuditLogs(query: AuditLogListQuery): Promise<Page<AuditLogRecord>>;
}

type Db = Pick<
  PrismaClient,
  "$transaction" | "user" | "project" | "supportPolicy" | "slaPolicy" | "auditLog"
>;

const SNAPSHOT = { isolationLevel: "RepeatableRead" } as const;
const pageArgs = (query: PageQuery) => ({ skip: (query.page - 1) * query.pageSize, take: query.pageSize });

// Mã P2002 qua adapter MariaDB: chỉ dựa vào `code`, vì mỗi lệnh create dưới đây chỉ có đúng một ràng buộc unique
// có thể vi phạm (email, code dự án, hoặc cặp Priority đang hoạt động). Chưa kiểm trên MySQL thật.
export function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

const toUser = (row: { id: bigint; fullName: string; email: string; role: Role; status: AccountStatus }): UserRecord => ({
  id: String(row.id),
  fullName: row.fullName,
  email: row.email,
  role: row.role,
  status: row.status,
});
const userSelect = { id: true, fullName: true, email: true, role: true, status: true } as const;

const toProject = (row: {
  id: bigint;
  code: string;
  name: string;
  customerId: bigint;
  supportPolicyId: bigint;
  completedAt: Date | null;
  handedOverAt: Date | null;
}): ProjectRecord => ({
  id: String(row.id),
  code: row.code,
  name: row.name,
  customerId: String(row.customerId),
  supportPolicyId: String(row.supportPolicyId),
  completedAt: row.completedAt,
  handedOverAt: row.handedOverAt,
});

const toSupportPolicy = (row: {
  id: bigint;
  name: string;
  coverageScope: string;
  exclusions: string | null;
  warrantyDurationDays: number | null;
  status: AccountStatus;
}): SupportPolicyRecord => ({
  id: String(row.id),
  name: row.name,
  coverageScope: row.coverageScope,
  exclusions: row.exclusions,
  warrantyDurationDays: row.warrantyDurationDays,
  status: row.status,
});

const toSlaPolicy = (row: {
  id: bigint;
  priority: Priority;
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
  status: AccountStatus;
}): SlaPolicyRecord => ({
  id: String(row.id),
  priority: row.priority,
  firstResponseTargetMinutes: row.firstResponseTargetMinutes,
  resolutionTargetMinutes: row.resolutionTargetMinutes,
  status: row.status,
});

interface AuditInput {
  actorId: string;
  action: string;
  targetType: string;
  targetId: bigint;
  before: Prisma.InputJsonValue | null;
  after: Prisma.InputJsonValue | null;
  at: Date;
}

// Chỉ ghi các trường nghiệp vụ đã chọn. Không bao giờ ghi mật khẩu, bản băm, email hay tên người dùng (docs/04 mục 4.12).
async function writeAudit(tx: Prisma.TransactionClient, input: AuditInput): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorUserId: BigInt(input.actorId),
      action: input.action,
      targetType: input.targetType,
      targetId: String(input.targetId),
      ...(input.before !== null && { beforeData: input.before }),
      ...(input.after !== null && { afterData: input.after }),
      createdAt: input.at,
    },
  });
}

// Chỉ giữ các khóa có trong `changes`, để audit ghi đúng phần đã đổi.
function pick<T extends object>(source: T, keys: readonly (keyof T)[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of keys) if (key in source) result[String(key)] = source[key] as unknown;
  return result;
}

const iso = (value: Date | null | undefined) => (value instanceof Date ? value.toISOString() : (value ?? null));

// Tài khoản đã xuất hiện trong dữ liệu nghiệp vụ hoặc lịch sử thì không đổi vai trò.
async function hasHistory(tx: Prisma.TransactionClient, userId: bigint): Promise<boolean> {
  const found = await Promise.all([
    tx.project.findFirst({ where: { customerId: userId }, select: { id: true } }),
    tx.ticket.findFirst({
      where: { OR: [{ requesterId: userId }, { createdByUserId: userId }, { assignedAgentId: userId }] },
      select: { id: true },
    }),
    tx.ticketClaimRequest.findFirst({
      where: { OR: [{ agentId: userId }, { reviewedByUserId: userId }] },
      select: { id: true },
    }),
    tx.ticketAssignmentHistory.findFirst({
      where: { OR: [{ newAgentId: userId }, { previousAgentId: userId }, { changedByUserId: userId }] },
      select: { id: true },
    }),
    tx.ticketIntakeReview.findFirst({ where: { reviewedByUserId: userId }, select: { ticketId: true } }),
    tx.ticketMessage.findFirst({ where: { authorUserId: userId }, select: { id: true } }),
    tx.ticketEvent.findFirst({ where: { actorUserId: userId }, select: { id: true } }),
    tx.userNotification.findFirst({ where: { recipientUserId: userId }, select: { id: true } }),
    tx.slaPolicy.findFirst({
      where: { OR: [{ createdByUserId: userId }, { updatedByUserId: userId }] },
      select: { id: true },
    }),
    tx.auditLog.findFirst({ where: { actorUserId: userId }, select: { id: true } }),
  ]);
  return found.some((row) => row !== null);
}

export function createAdminRepository(prisma: Db): AdminRepository {
  return {
    // ---------------------------------------------------------------- users
    listUsers: (query) =>
      prisma.$transaction(async (tx) => {
        const where: Prisma.UserWhereInput = {
          ...(query.role && { role: query.role }),
          ...(query.status && { status: query.status }),
        };
        const total = await tx.user.count({ where });
        const rows = await tx.user.findMany({ where, select: userSelect, orderBy: { id: "asc" }, ...pageArgs(query) });
        return { total, items: rows.map(toUser) };
      }, SNAPSHOT),

    async createUser(input) {
      try {
        return await prisma.$transaction(async (tx) => {
          const existing = await tx.user.findUnique({ where: { email: input.email }, select: { id: true } });
          if (existing) return { kind: "DUPLICATE_EMAIL" } as const;
          const created = await tx.user.create({
            data: {
              fullName: input.fullName,
              email: input.email,
              passwordHash: input.passwordHash,
              role: input.role,
              status: "ACTIVE",
              createdAt: input.at,
              updatedAt: input.at,
            },
            select: userSelect,
          });
          await writeAudit(tx, {
            actorId: input.actorId,
            action: "USER_CREATED",
            targetType: "USER",
            targetId: created.id,
            before: null,
            after: { role: created.role, status: created.status },
            at: input.at,
          });
          return { kind: "OK", record: toUser(created) } as const;
        });
      } catch (error) {
        // Hai yêu cầu cùng email: bên thua vi phạm unique, kết quả như bên thấy email có sẵn.
        if (isUniqueViolation(error)) return { kind: "DUPLICATE_EMAIL" };
        throw error;
      }
    },

    updateUser: ({ actorId, userId, changes, at }) =>
      prisma.$transaction(async (tx): Promise<UpdateUserResult> => {
        const id = BigInt(userId);
        // Khóa hàng trước khi đọc để hai lần sửa đồng thời không ghi đè nhau.
        const locked = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;
        if (locked.length === 0) return { kind: "NOT_FOUND" };
        const current = await tx.user.findUniqueOrThrow({ where: { id }, select: userSelect });

        const roleChanged = changes.role !== undefined && changes.role !== current.role;
        const statusChanged = changes.status !== undefined && changes.status !== current.status;
        const nameChanged = changes.fullName !== undefined && changes.fullName !== current.fullName;
        if (!roleChanged && !statusChanged && !nameChanged) return { kind: "OK", record: toUser(current) };

        if (userId === actorId && (roleChanged || statusChanged)) return { kind: "SELF_CHANGE" };
        if (roleChanged && (await hasHistory(tx, id))) return { kind: "HAS_HISTORY" };

        const updated = await tx.user.update({
          where: { id },
          data: {
            ...(nameChanged && { fullName: changes.fullName! }),
            ...(roleChanged && { role: changes.role! }),
            ...(statusChanged && { status: changes.status! }),
            updatedAt: at,
          },
          select: userSelect,
        });

        const action = roleChanged
          ? "USER_ROLE_CHANGED"
          : statusChanged
            ? updated.status === "INACTIVE"
              ? "USER_DEACTIVATED"
              : "USER_REACTIVATED"
            : "USER_UPDATED";
        await writeAudit(tx, {
          actorId,
          action,
          targetType: "USER",
          targetId: id,
          before: { ...(roleChanged && { role: current.role }), ...(statusChanged && { status: current.status }), ...(nameChanged && { fullNameChanged: true }) },
          after: { ...(roleChanged && { role: updated.role }), ...(statusChanged && { status: updated.status }), ...(nameChanged && { fullNameChanged: true }) },
          at,
        });
        return { kind: "OK", record: toUser(updated) };
      }),

    // ------------------------------------------------------------- projects
    listProjects: (query) =>
      prisma.$transaction(async (tx) => {
        const where: Prisma.ProjectWhereInput = query.customerId ? { customerId: BigInt(query.customerId) } : {};
        const total = await tx.project.count({ where });
        const rows = await tx.project.findMany({ where, orderBy: { id: "asc" }, ...pageArgs(query) });
        return { total, items: rows.map(toProject) };
      }, SNAPSHOT),

    async createProject(input) {
      try {
        return await prisma.$transaction(async (tx): Promise<CreateProjectResult> => {
          const customer = await tx.user.findUnique({
            where: { id: BigInt(input.customerId) },
            select: { role: true, status: true },
          });
          if (!customer || customer.role !== "CUSTOMER" || customer.status !== "ACTIVE") return { kind: "INVALID_CUSTOMER" };
          const policy = await tx.supportPolicy.findUnique({
            where: { id: BigInt(input.supportPolicyId) },
            select: { status: true },
          });
          if (!policy || policy.status !== "ACTIVE") return { kind: "INVALID_SUPPORT_POLICY" };
          if (await tx.project.findUnique({ where: { code: input.code }, select: { id: true } })) {
            return { kind: "DUPLICATE_CODE" };
          }
          const created = await tx.project.create({
            data: {
              code: input.code,
              name: input.name,
              customerId: BigInt(input.customerId),
              supportPolicyId: BigInt(input.supportPolicyId),
              completedAt: input.completedAt,
              handedOverAt: input.handedOverAt,
            },
          });
          await writeAudit(tx, {
            actorId: input.actorId,
            action: "PROJECT_CREATED",
            targetType: "PROJECT",
            targetId: created.id,
            before: null,
            after: {
              code: created.code,
              customerId: String(created.customerId),
              supportPolicyId: String(created.supportPolicyId),
              completedAt: iso(created.completedAt),
              handedOverAt: iso(created.handedOverAt),
            },
            at: input.at,
          });
          return { kind: "OK", record: toProject(created) };
        });
      } catch (error) {
        if (isUniqueViolation(error)) return { kind: "DUPLICATE_CODE" };
        throw error;
      }
    },

    updateProject: ({ actorId, projectId, changes, at }) =>
      prisma.$transaction(async (tx): Promise<UpdateProjectResult> => {
        const id = BigInt(projectId);
        const locked = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM projects WHERE id = ${id} FOR UPDATE`;
        if (locked.length === 0) return { kind: "NOT_FOUND" };
        const current = await tx.project.findUniqueOrThrow({ where: { id } });

        if (changes.supportPolicyId !== undefined && changes.supportPolicyId !== String(current.supportPolicyId)) {
          const policy = await tx.supportPolicy.findUnique({
            where: { id: BigInt(changes.supportPolicyId) },
            select: { status: true },
          });
          if (!policy || policy.status !== "ACTIVE") return { kind: "INVALID_SUPPORT_POLICY" };
        }

        const data: Prisma.ProjectUncheckedUpdateInput = {};
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        if (changes.name !== undefined && changes.name !== current.name) {
          data.name = changes.name;
          before.name = current.name;
          after.name = changes.name;
        }
        const sameTime = (a: Date | null, b: Date | null) => (a === null || b === null ? a === b : a.getTime() === b.getTime());
        if (changes.completedAt !== undefined && !sameTime(changes.completedAt, current.completedAt)) {
          data.completedAt = changes.completedAt;
          before.completedAt = iso(current.completedAt);
          after.completedAt = iso(changes.completedAt);
        }
        if (changes.handedOverAt !== undefined && !sameTime(changes.handedOverAt, current.handedOverAt)) {
          data.handedOverAt = changes.handedOverAt;
          before.handedOverAt = iso(current.handedOverAt);
          after.handedOverAt = iso(changes.handedOverAt);
        }
        if (changes.supportPolicyId !== undefined && changes.supportPolicyId !== String(current.supportPolicyId)) {
          data.supportPolicyId = BigInt(changes.supportPolicyId);
          before.supportPolicyId = String(current.supportPolicyId);
          after.supportPolicyId = changes.supportPolicyId;
        }
        if (Object.keys(data).length === 0) return { kind: "OK", record: toProject(current) };

        const updated = await tx.project.update({ where: { id }, data });
        await writeAudit(tx, {
          actorId,
          action: "PROJECT_UPDATED",
          targetType: "PROJECT",
          targetId: id,
          before: before as Prisma.InputJsonValue,
          after: after as Prisma.InputJsonValue,
          at,
        });
        return { kind: "OK", record: toProject(updated) };
      }),

    // ------------------------------------------------------ support policies
    listSupportPolicies: (query) =>
      prisma.$transaction(async (tx) => {
        const where: Prisma.SupportPolicyWhereInput = query.status ? { status: query.status } : {};
        const total = await tx.supportPolicy.count({ where });
        const rows = await tx.supportPolicy.findMany({ where, orderBy: { id: "asc" }, ...pageArgs(query) });
        return { total, items: rows.map(toSupportPolicy) };
      }, SNAPSHOT),

    createSupportPolicy: (input) =>
      prisma.$transaction(async (tx) => {
        const created = await tx.supportPolicy.create({
          data: {
            name: input.name,
            coverageScope: input.coverageScope,
            exclusions: input.exclusions,
            warrantyDurationDays: input.warrantyDurationDays,
            status: "ACTIVE",
          },
        });
        await writeAudit(tx, {
          actorId: input.actorId,
          action: "SUPPORT_POLICY_CREATED",
          targetType: "SUPPORT_POLICY",
          targetId: created.id,
          before: null,
          after: { name: created.name, warrantyDurationDays: created.warrantyDurationDays, status: created.status },
          at: input.at,
        });
        return toSupportPolicy(created);
      }),

    updateSupportPolicy: ({ actorId, policyId, changes, at }) =>
      prisma.$transaction(async (tx): Promise<UpdateSupportPolicyResult> => {
        const id = BigInt(policyId);
        const locked = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM support_policies WHERE id = ${id} FOR UPDATE`;
        if (locked.length === 0) return { kind: "NOT_FOUND" };
        const current = await tx.supportPolicy.findUniqueOrThrow({ where: { id } });

        const data: Prisma.SupportPolicyUpdateInput = {};
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        const apply = <K extends keyof SupportPolicyChanges & keyof typeof current>(key: K) => {
          const next = changes[key];
          if (next === undefined || next === current[key]) return;
          (data as Record<string, unknown>)[key] = next;
          before[key] = current[key];
          after[key] = next;
        };
        apply("name");
        apply("coverageScope");
        apply("exclusions");
        apply("warrantyDurationDays");
        apply("status");
        if (Object.keys(data).length === 0) return { kind: "OK", record: toSupportPolicy(current) };

        const updated = await tx.supportPolicy.update({ where: { id }, data });
        // Nội dung dài (phạm vi, loại trừ) không đưa vào audit: chỉ ghi các trường đã đổi ở dạng ngắn.
        const short = (values: Record<string, unknown>) =>
          pick(values, ["name", "warrantyDurationDays", "status"]) as Prisma.InputJsonObject;
        await writeAudit(tx, {
          actorId,
          action: "SUPPORT_POLICY_UPDATED",
          targetType: "SUPPORT_POLICY",
          targetId: id,
          before: { ...short(before), changedFields: Object.keys(before) },
          after: short(after),
          at,
        });
        return { kind: "OK", record: toSupportPolicy(updated) };
      }),

    // ---------------------------------------------------------- SLA policies
    listSlaPolicies: (query) =>
      prisma.$transaction(async (tx) => {
        // Không lọc status: chỉ cấu hình đang hiệu lực. Cấu hình đã vô hiệu hóa chỉ hiện khi lọc status=INACTIVE.
        const where: Prisma.SlaPolicyWhereInput = {
          status: query.status ?? "ACTIVE",
          ...(query.priority && { priority: query.priority }),
        };
        const total = await tx.slaPolicy.count({ where });
        const rows = await tx.slaPolicy.findMany({
          where,
          orderBy: [{ priority: "asc" }, { id: "asc" }],
          ...pageArgs(query),
        });
        return { total, items: rows.map(toSlaPolicy) };
      }, SNAPSHOT),

    async putDefaultSlaPolicy(input) {
      try {
        return await prisma.$transaction(async (tx): Promise<PutSlaPolicyResult> => {
          // Khóa dòng ACTIVE của Priority (nếu có) trước khi đọc: hai PUT đồng thời nối tiếp nhau.
          await tx.$queryRaw`SELECT id FROM sla_policies WHERE priority = ${input.priority} AND status = 'ACTIVE' FOR UPDATE`;
          const current = await tx.slaPolicy.findFirst({ where: { priority: input.priority, status: "ACTIVE" } });
          const actor = BigInt(input.actorId);

          if (
            current &&
            current.firstResponseTargetMinutes === input.firstResponseTargetMinutes &&
            current.resolutionTargetMinutes === input.resolutionTargetMinutes
          ) {
            return { created: false, record: toSlaPolicy(current) };
          }

          // Vô hiệu hóa bản cũ trước khi thêm bản mới để giữ đúng một cấu hình ACTIVE mỗi Priority. Bản cũ vẫn được
          // ticket và bản ghi xét duyệt tham chiếu.
          if (current) {
            await tx.slaPolicy.update({
              where: { id: current.id },
              data: { status: "INACTIVE", updatedByUserId: actor, updatedAt: input.at },
            });
          }
          const created = await tx.slaPolicy.create({
            data: {
              name: `SLA ${input.priority} mặc định`,
              priority: input.priority,
              firstResponseTargetMinutes: input.firstResponseTargetMinutes,
              resolutionTargetMinutes: input.resolutionTargetMinutes,
              status: "ACTIVE",
              createdByUserId: actor,
              updatedByUserId: actor,
              createdAt: input.at,
              updatedAt: input.at,
            },
          });
          await writeAudit(tx, {
            actorId: input.actorId,
            action: current ? "SLA_POLICY_REPLACED" : "SLA_POLICY_CREATED",
            targetType: "SLA_POLICY",
            targetId: created.id,
            before: current
              ? {
                  policyId: String(current.id),
                  priority: current.priority,
                  firstResponseTargetMinutes: current.firstResponseTargetMinutes,
                  resolutionTargetMinutes: current.resolutionTargetMinutes,
                }
              : null,
            after: {
              priority: created.priority,
              firstResponseTargetMinutes: created.firstResponseTargetMinutes,
              resolutionTargetMinutes: created.resolutionTargetMinutes,
            },
            at: input.at,
          });
          return { created: current === null, record: toSlaPolicy(created) };
        });
      } catch (error) {
        // Hai lần thiết lập đầu tiên đồng thời: không có dòng để khóa, bên thua vi phạm unique (priority, active_marker).
        // Ném lại dạng lỗi nghiệp vụ để service trả 409; client gọi lại sẽ thấy cấu hình đã có.
        if (isUniqueViolation(error)) throw new ConcurrentSlaPolicyError();
        throw error;
      }
    },

    // ------------------------------------------------------------ audit logs
    listAuditLogs: (query) =>
      prisma.$transaction(async (tx) => {
        const where: Prisma.AuditLogWhereInput = {
          ...(query.targetType !== undefined && { targetType: query.targetType }),
          ...(query.targetId !== undefined && { targetId: query.targetId }),
          ...(query.actorUserId !== undefined && { actorUserId: BigInt(query.actorUserId) }),
        };
        const total = await tx.auditLog.count({ where });
        const rows = await tx.auditLog.findMany({
          where,
          select: { id: true, actorUserId: true, action: true, targetType: true, targetId: true, createdAt: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          ...pageArgs(query),
        });
        return {
          total,
          items: rows.map(
            (row): AuditLogRecord => ({
              id: String(row.id),
              actorUserId: row.actorUserId === null ? null : String(row.actorUserId),
              action: row.action,
              targetType: row.targetType,
              targetId: row.targetId,
              createdAt: row.createdAt,
            }),
          ),
        };
      }, SNAPSHOT),
  };
}

export class ConcurrentSlaPolicyError extends Error {
  override name = "ConcurrentSlaPolicyError";
}
