// Dữ liệu demo giả và cách ghi. Chỉ tạo bản ghi còn thiếu, không sửa hay xóa bản ghi đã có.
import type { Prisma, TicketPriority, UserRole } from "../../src/generated/prisma/client.js";
import { hashPassword } from "../../src/shared/password.js";

export const DEMO_USERS = [
  { email: "admin@example.test", fullName: "Quản trị viên demo", role: "ADMIN" },
  { email: "agent@example.test", fullName: "Agent demo A", role: "AGENT" },
  { email: "agent-b@example.test", fullName: "Agent demo B", role: "AGENT" },
  { email: "customer@example.test", fullName: "Khách hàng demo A", role: "CUSTOMER" },
  { email: "customer-b@example.test", fullName: "Khách hàng demo B", role: "CUSTOMER" },
] as const satisfies readonly { email: string; fullName: string; role: UserRole }[];

const UNLIMITED_POLICY = "Bảo trì phần mềm không giới hạn thời hạn";
const WARRANTY_POLICY = "Bảo trì phần mềm cơ bản";
const RETIRED_POLICY = "Gói hỗ trợ đã ngừng";

export const DEMO_SUPPORT_POLICIES = [
  { name: UNLIMITED_POLICY, warrantyDurationDays: null, status: "ACTIVE" },
  { name: WARRANTY_POLICY, warrantyDurationDays: 90, status: "ACTIVE" },
  { name: RETIRED_POLICY, warrantyDurationDays: null, status: "INACTIVE" },
].map((policy) => ({
  ...policy,
  status: policy.status as "ACTIVE" | "INACTIVE",
  coverageScope: "Sửa lỗi phần mềm đã bàn giao.",
  exclusions: "Thiết bị vật lý.",
}));

const CUSTOMER_A = "customer@example.test";
const CUSTOMER_B = "customer-b@example.test";

// Ngày bàn giao tính lùi từ lần seed tạo ra dự án. null nghĩa là chưa bàn giao.
export const DEMO_PROJECTS = [
  { code: "PRJ-DEMO-001", name: "Cổng đặt lịch", customer: CUSTOMER_A, policy: UNLIMITED_POLICY, handedOverDaysAgo: 30 },
  { code: "PRJ-DEMO-002", name: "Quản lý kho, còn bảo hành", customer: CUSTOMER_A, policy: WARRANTY_POLICY, handedOverDaysAgo: 10 },
  { code: "PRJ-DEMO-003", name: "Website cũ, hết bảo hành", customer: CUSTOMER_A, policy: WARRANTY_POLICY, handedOverDaysAgo: 200 },
  { code: "PRJ-DEMO-004", name: "Ứng dụng chưa bàn giao", customer: CUSTOMER_A, policy: UNLIMITED_POLICY, handedOverDaysAgo: null },
  { code: "PRJ-DEMO-005", name: "Hệ thống dùng gói đã ngừng", customer: CUSTOMER_A, policy: RETIRED_POLICY, handedOverDaysAgo: 30 },
  { code: "PRJ-DEMO-101", name: "Cổng thông tin của Customer B", customer: CUSTOMER_B, policy: UNLIMITED_POLICY, handedOverDaysAgo: 30 },
] as const;

// Số phút theo bảng "Mốc mặc định theo Priority" trong README.md.
export const DEMO_SLA_POLICIES = [
  { priority: "LOW", firstResponseTargetMinutes: 480, resolutionTargetMinutes: 4320 },
  { priority: "MEDIUM", firstResponseTargetMinutes: 240, resolutionTargetMinutes: 1440 },
  { priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
  { priority: "URGENT", firstResponseTargetMinutes: 15, resolutionTargetMinutes: 240 },
] as const satisfies readonly {
  priority: TicketPriority;
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
}[];

// Thông báo của lỗi này chỉ chứa email, mã dự án và tên chính sách demo nên in ra được.
export class SeedConflictError extends Error {
  override name = "SeedConflictError";

  constructor(readonly conflicts: string[]) {
    super(`Dữ liệu hiện có xung đột với bộ demo:\n- ${conflicts.join("\n- ")}`);
  }
}

export interface SeedCounts {
  users: number;
  supportPolicies: number;
  projects: number;
  slaPolicies: number;
}

export interface SeedReport {
  created: SeedCounts;
  // Bản ghi đã có nhưng khác bộ demo. Seed giữ nguyên và chỉ báo lại.
  differences: string[];
}

async function readExisting(tx: Prisma.TransactionClient) {
  const users = await tx.user.findMany({ where: { email: { in: DEMO_USERS.map((user) => user.email) } } });
  const supportPolicies = await tx.supportPolicy.findMany({
    where: { name: { in: DEMO_SUPPORT_POLICIES.map((policy) => policy.name) } },
  });
  const projects = await tx.project.findMany({
    where: { code: { in: DEMO_PROJECTS.map((project) => project.code) } },
  });
  const slaPolicies = await tx.slaPolicy.findMany({ where: { status: "ACTIVE" } });

  // Collation của MySQL không phân biệt hoa thường, nên so khóa ở dạng chữ thường.
  const key = (value: string) => value.toLowerCase();
  return {
    userByEmail: new Map(users.map((user) => [key(user.email), user])),
    policiesByName: Map.groupBy(supportPolicies, (policy) => key(policy.name)),
    projectByCode: new Map(projects.map((project) => [key(project.code), project])),
    slaByPriority: new Map(slaPolicies.map((policy) => [policy.priority, policy])),
    key,
  };
}

type Existing = Awaited<ReturnType<typeof readExisting>>;

function findConflicts({ userByEmail, policiesByName, projectByCode, key }: Existing): string[] {
  const conflicts: string[] = [];
  for (const spec of DEMO_USERS) {
    const user = userByEmail.get(key(spec.email));
    if (user && (user.role !== spec.role || user.status !== "ACTIVE")) {
      conflicts.push(`Email ${spec.email} đã tồn tại với vai trò hoặc trạng thái khác.`);
    }
  }
  for (const spec of DEMO_SUPPORT_POLICIES) {
    const count = policiesByName.get(key(spec.name))?.length ?? 0;
    if (count > 1) conflicts.push(`Có ${count} chính sách hỗ trợ cùng tên "${spec.name}".`);
  }
  for (const spec of DEMO_PROJECTS) {
    const project = projectByCode.get(key(spec.code));
    if (project && project.customerId !== userByEmail.get(key(spec.customer))?.id) {
      conflicts.push(`Mã dự án ${spec.code} đã thuộc Customer khác.`);
    }
  }
  return conflicts;
}

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000);

// Người gọi phải truyền transaction client để cả nhóm được ghi hoặc hủy cùng nhau.
export async function seedDemoData(
  tx: Prisma.TransactionClient,
  options: { password: string; now?: Date },
): Promise<SeedReport> {
  const now = options.now ?? new Date();
  const existing = await readExisting(tx);
  const { userByEmail, policiesByName, projectByCode, slaByPriority, key } = existing;

  // Kiểm toàn bộ xung đột trước lệnh ghi đầu tiên.
  const conflicts = findConflicts(existing);
  if (conflicts.length > 0) throw new SeedConflictError(conflicts);

  const created: SeedCounts = { users: 0, supportPolicies: 0, projects: 0, slaPolicies: 0 };
  const differences: string[] = [];

  const userIds = new Map<string, bigint>();
  for (const spec of DEMO_USERS) {
    let user = userByEmail.get(key(spec.email));
    if (!user) {
      // Mỗi lần băm sinh muối riêng.
      user = await tx.user.create({
        data: { ...spec, passwordHash: await hashPassword(options.password), status: "ACTIVE" },
      });
      created.users += 1;
    }
    userIds.set(spec.email, user.id);
  }

  const policyIds = new Map<string, bigint>();
  for (const spec of DEMO_SUPPORT_POLICIES) {
    let policy = policiesByName.get(key(spec.name))?.[0];
    if (!policy) {
      policy = await tx.supportPolicy.create({ data: spec });
      created.supportPolicies += 1;
    } else if (policy.status !== spec.status || policy.warrantyDurationDays !== spec.warrantyDurationDays) {
      differences.push(`Chính sách hỗ trợ "${spec.name}" khác trạng thái hoặc số ngày bảo hành.`);
    }
    policyIds.set(spec.name, policy.id);
  }

  for (const spec of DEMO_PROJECTS) {
    const supportPolicyId = policyIds.get(spec.policy)!;
    const project = projectByCode.get(key(spec.code));
    if (project) {
      const handedOver = project.handedOverAt !== null;
      if (project.supportPolicyId !== supportPolicyId || handedOver !== (spec.handedOverDaysAgo !== null)) {
        differences.push(`Dự án ${spec.code} khác chính sách hỗ trợ hoặc tình trạng bàn giao.`);
      }
      continue;
    }
    const handedOverAt = spec.handedOverDaysAgo === null ? null : daysBefore(now, spec.handedOverDaysAgo);
    await tx.project.create({
      data: {
        code: spec.code,
        name: spec.name,
        customerId: userIds.get(spec.customer)!,
        supportPolicyId,
        completedAt: handedOverAt,
        handedOverAt,
      },
    });
    created.projects += 1;
  }

  const adminId = userIds.get("admin@example.test")!;
  for (const spec of DEMO_SLA_POLICIES) {
    const active = slaByPriority.get(spec.priority);
    if (!active) {
      await tx.slaPolicy.create({
        data: {
          ...spec,
          name: `SLA demo ${spec.priority}`,
          status: "ACTIVE",
          createdByUserId: adminId,
          updatedByUserId: adminId,
        },
      });
      created.slaPolicies += 1;
    } else if (
      active.firstResponseTargetMinutes !== spec.firstResponseTargetMinutes ||
      active.resolutionTargetMinutes !== spec.resolutionTargetMinutes
    ) {
      differences.push(
        `SLA ACTIVE ${spec.priority} đang là ${active.firstResponseTargetMinutes}/${active.resolutionTargetMinutes} phút, ` +
          `bộ demo là ${spec.firstResponseTargetMinutes}/${spec.resolutionTargetMinutes} phút.`,
      );
    }
  }

  return { created, differences };
}
