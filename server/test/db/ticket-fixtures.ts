// Fixture COMMIT THẬT cho test/db/tickets-api.test.ts, đích helpdesk_test.
// Không có bước xóa tự động theo tiền tố: nếu phát hiện fixture sót hoặc policy ACTIVE ở HIGH/LOW thì dừng và báo.
// Mọi bản ghi do lượt test tạo được ghi ID vào Registry ngay sau khi tạo (kể cả khi setup chỉ chạy được một phần);
// dọn dẹp chỉ dùng các ID đó, theo thứ tự khóa ngoại.
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "../../src/generated/prisma/client.js";

export const FIXTURE_PREFIX = "g6-tickets-";
export const NOW = new Date("2026-12-06T08:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

export class FixtureStateError extends Error {
  override name = "FixtureStateError";
}

export interface Registry {
  users: bigint[];
  supportPolicies: bigint[];
  slaPolicies: bigint[];
  projects: bigint[];
  tickets: bigint[];
}

export const emptyRegistry = (): Registry => ({
  users: [],
  supportPolicies: [],
  slaPolicies: [],
  projects: [],
  tickets: [],
});

export interface Fixtures {
  admin: { id: bigint };
  customerA: { id: bigint };
  customerB: { id: bigint };
  agent: { id: bigint };
  highPolicy: { id: bigint };
  projects: {
    ok: { id: bigint; code: string };
    warrantyExact: { id: bigint; code: string };
    warrantyExpired: { id: bigint; code: string };
    notHandedOver: { id: bigint; code: string };
    handedOverInFuture: { id: bigint; code: string };
    inactiveSupportPolicy: { id: bigint; code: string };
    ofCustomerB: { id: bigint; code: string };
  };
}

// Chỉ đọc. Dừng nếu có dấu vết của lần chạy trước hoặc policy ACTIVE làm sai điều kiện đầu của test.
export async function assertCleanSlate(client: PrismaClient): Promise<void> {
  const startsWith = { startsWith: FIXTURE_PREFIX };
  const [users, supportPolicies, slaPolicies, projects, activeHighOrLow] = await Promise.all([
    client.user.count({ where: { email: startsWith } }),
    client.supportPolicy.count({ where: { name: startsWith } }),
    client.slaPolicy.count({ where: { name: startsWith } }),
    client.project.count({ where: { code: startsWith } }),
    client.slaPolicy.count({ where: { status: "ACTIVE", priority: { in: ["HIGH", "LOW"] } } }),
  ]);
  const problems = [
    users > 0 && `${users} user có email bắt đầu bằng ${FIXTURE_PREFIX}`,
    supportPolicies > 0 && `${supportPolicies} chính sách hỗ trợ có tên bắt đầu bằng ${FIXTURE_PREFIX}`,
    slaPolicies > 0 && `${slaPolicies} SLA policy có tên bắt đầu bằng ${FIXTURE_PREFIX}`,
    projects > 0 && `${projects} dự án có mã bắt đầu bằng ${FIXTURE_PREFIX}`,
    activeHighOrLow > 0 && `${activeHighOrLow} SLA policy đang ACTIVE ở HIGH hoặc LOW`,
  ].filter((problem): problem is string => problem !== false);
  if (problems.length > 0) {
    throw new FixtureStateError(
      `helpdesk_test không sạch, test dừng và không tự xóa gì: ${problems.join("; ")}. Báo chủ repo để xử lý.`,
    );
  }
}

// Ghi ID vào registry ngay sau mỗi lần tạo để dọn được cả khi setup dừng giữa chừng.
export async function createFixtures(client: PrismaClient, registry: Registry): Promise<Fixtures> {
  const run = randomUUID().slice(0, 8);

  async function user(role: "CUSTOMER" | "AGENT" | "ADMIN", label: string) {
    const created = await client.user.create({
      data: {
        fullName: `G6 ${label}`,
        email: `${FIXTURE_PREFIX}${label}-${run}@example.test`,
        passwordHash: "khong-phai-hash-that",
        role,
        status: "ACTIVE",
      },
    });
    registry.users.push(created.id);
    return { id: created.id };
  }

  async function supportPolicy(label: string, status: "ACTIVE" | "INACTIVE", warrantyDurationDays: number | null) {
    const created = await client.supportPolicy.create({
      data: { name: `${FIXTURE_PREFIX}${label}-${run}`, coverageScope: "Lỗi phần mềm", warrantyDurationDays, status },
    });
    registry.supportPolicies.push(created.id);
    return created.id;
  }

  async function project(
    label: string,
    customerId: bigint,
    supportPolicyId: bigint,
    handedOverAt: Date | null,
  ) {
    const code = `${FIXTURE_PREFIX}${run}-${label}`;
    const created = await client.project.create({
      data: { code, name: `Dự án G6 ${label}`, customerId, supportPolicyId, handedOverAt },
    });
    registry.projects.push(created.id);
    return { id: created.id, code };
  }

  const admin = await user("ADMIN", "admin");
  const customerA = await user("CUSTOMER", "customer-a");
  const customerB = await user("CUSTOMER", "customer-b");
  const agent = await user("AGENT", "agent");

  const highPolicyRow = await client.slaPolicy.create({
    data: {
      name: `${FIXTURE_PREFIX}high-${run}`,
      priority: "HIGH",
      firstResponseTargetMinutes: 60,
      resolutionTargetMinutes: 480,
      status: "ACTIVE",
      createdByUserId: admin.id,
      updatedByUserId: admin.id,
    },
  });
  registry.slaPolicies.push(highPolicyRow.id);

  const unlimited = await supportPolicy("unlimited", "ACTIVE", null);
  const warranty90 = await supportPolicy("warranty90", "ACTIVE", 90);
  const inactive = await supportPolicy("inactive", "INACTIVE", null);

  return {
    admin,
    customerA,
    customerB,
    agent,
    highPolicy: { id: highPolicyRow.id },
    projects: {
      ok: await project("ok", customerA.id, unlimited, new Date(NOW.getTime() - 30 * DAY_MS)),
      warrantyExact: await project("warranty-exact", customerA.id, warranty90, new Date(NOW.getTime() - 90 * DAY_MS)),
      warrantyExpired: await project("warranty-expired", customerA.id, warranty90, new Date(NOW.getTime() - 90 * DAY_MS - 1)),
      notHandedOver: await project("not-handed", customerA.id, unlimited, null),
      handedOverInFuture: await project("future", customerA.id, unlimited, new Date(NOW.getTime() + DAY_MS)),
      inactiveSupportPolicy: await project("inactive-policy", customerA.id, inactive, new Date(NOW.getTime() - 30 * DAY_MS)),
      ofCustomerB: await project("of-b", customerB.id, unlimited, new Date(NOW.getTime() - 30 * DAY_MS)),
    },
  };
}

export interface CleanupReport {
  failures: string[];
  residual: Record<string, number>;
}

// Chỉ xóa theo ID trong registry (và ticket thuộc các dự án trong registry), theo thứ tự khóa ngoại.
// Mỗi bước độc lập để một bước lỗi không chặn các bước còn lại; lỗi được gom lại để báo.
export async function cleanupFixtures(client: PrismaClient, registry: Registry): Promise<CleanupReport> {
  const failures: string[] = [];
  const step = async (name: string, action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (error) {
      failures.push(`${name}: ${error instanceof Error ? error.name : "lỗi không rõ"}`);
    }
  };

  let ticketIds = [...registry.tickets];
  await step("tìm ticket của dự án fixture", async () => {
    const rows = await client.ticket.findMany({ where: { projectId: { in: registry.projects } }, select: { id: true } });
    ticketIds = [...new Set([...ticketIds, ...rows.map((row) => row.id)])];
  });

  // Thông báo FK Restrict tới tickets và users nên phải xóa trước hai bảng đó. Chỉ xóa dòng thuộc ticket của
  // fixture hoặc gửi cho user của fixture (user có email tiền tố FIXTURE_PREFIX, đã qua assertCleanSlate).
  await step("user_notifications", () =>
    client.userNotification.deleteMany({
      where: { OR: [{ ticketId: { in: ticketIds } }, { recipientUserId: { in: registry.users } }] },
    }),
  );
  // Lịch sử phân công có FK tới claim nên xóa trước claim. Cả hai FK Restrict tới tickets và users, nên phải xóa
  // trước hai bảng đó. Chỉ xóa dòng thuộc ticket của fixture.
  await step("ticket_assignment_history", () =>
    client.ticketAssignmentHistory.deleteMany({ where: { ticketId: { in: ticketIds } } }),
  );
  await step("ticket_claim_requests", () =>
    client.ticketClaimRequest.deleteMany({ where: { ticketId: { in: ticketIds } } }),
  );
  await step("ticket_sla_cycles", () => client.ticketSlaCycle.deleteMany({ where: { ticketId: { in: ticketIds } } }));
  await step("ticket_events", () => client.ticketEvent.deleteMany({ where: { ticketId: { in: ticketIds } } }));
  await step("ticket_intake_reviews", () => client.ticketIntakeReview.deleteMany({ where: { ticketId: { in: ticketIds } } }));
  await step("tickets", () => client.ticket.deleteMany({ where: { id: { in: ticketIds } } }));
  await step("projects", () => client.project.deleteMany({ where: { id: { in: registry.projects } } }));
  await step("support_policies", () => client.supportPolicy.deleteMany({ where: { id: { in: registry.supportPolicies } } }));
  await step("sla_policies", () => client.slaPolicy.deleteMany({ where: { id: { in: registry.slaPolicies } } }));
  await step("users", () => client.user.deleteMany({ where: { id: { in: registry.users } } }));

  // Đối chiếu sau dọn: không còn dòng nào theo ID đã ghi.
  const residual: Record<string, number> = {};
  await step("đối chiếu sau dọn", async () => {
    residual.tickets = await client.ticket.count({ where: { id: { in: ticketIds } } });
    residual.ticketIntakeReviews = await client.ticketIntakeReview.count({ where: { ticketId: { in: ticketIds } } });
    residual.ticketEvents = await client.ticketEvent.count({ where: { ticketId: { in: ticketIds } } });
    residual.userNotifications = await client.userNotification.count({
      where: { OR: [{ ticketId: { in: ticketIds } }, { recipientUserId: { in: registry.users } }] },
    });
    // Tính cả dòng tham chiếu tới user fixture trên ticket ngoài fixture: chúng chặn xóa user (FK Restrict) và
    // không được tự xóa, nên phải hiện ra là còn sót.
    residual.ticketAssignmentHistory = await client.ticketAssignmentHistory.count({
      where: {
        OR: [
          { ticketId: { in: ticketIds } },
          { newAgentId: { in: registry.users } },
          { previousAgentId: { in: registry.users } },
          { changedByUserId: { in: registry.users } },
        ],
      },
    });
    residual.ticketClaimRequests = await client.ticketClaimRequest.count({
      where: {
        OR: [
          { ticketId: { in: ticketIds } },
          { agentId: { in: registry.users } },
          { reviewedByUserId: { in: registry.users } },
        ],
      },
    });
    residual.projects = await client.project.count({ where: { id: { in: registry.projects } } });
    residual.supportPolicies = await client.supportPolicy.count({ where: { id: { in: registry.supportPolicies } } });
    residual.slaPolicies = await client.slaPolicy.count({ where: { id: { in: registry.slaPolicies } } });
    residual.users = await client.user.count({ where: { id: { in: registry.users } } });
  });

  return { failures, residual };
}
