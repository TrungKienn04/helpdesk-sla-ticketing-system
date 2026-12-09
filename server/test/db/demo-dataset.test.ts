// Mức kiểm: bộ dữ liệu demo đầy đủ (scripts/seed/demo-dataset*.ts) COMMIT THẬT vào helpdesk_test, rồi kiểm bằng SQL
// và qua createApp thật (Customer A/B, Agent, Admin, thông báo, sự kiện, ghi chú nội bộ, báo cáo).
// CHỈ chạy trên MySQL dùng một lần đã được duyệt (TEST_DB_DISPOSABLE=1). Cần database CHƯA có dữ liệu demo:
// nếu đã có, beforeAll dừng và không xóa gì. Dọn dẹp ở afterAll chỉ xóa theo dấu hiệu demo (email @demo.example.test,
// mã dự án DEMO-P*, subject [DEMO-*], chính sách có tiền tố [Demo]/[DEMO]) và chỉ khi chính lượt chạy này đã ghi dữ liệu,
// để các file test DB khác (assertCleanSlate, seed.test) vẫn thấy DB sạch.
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  DEMO_COUNTS,
  DEMO_EMAIL_DOMAIN,
  PROJECT_CODE_PREFIX,
  SLA_POLICY_PREFIX,
  SUPPORT_POLICY_PREFIX,
  ACTIVE_RUNWAY_MS,
} from "../../scripts/seed/demo-dataset.js";
import { assertSandboxDatabase, writeDemoDataset } from "../../scripts/seed/demo-dataset-writer.js";
import { SeedConflictError } from "../../scripts/seed/demo-seed.js";
import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { Prisma, PrismaClient } from "../../src/generated/prisma/client.js";
import { createAdminRepository } from "../../src/modules/admin/admin.repository.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createReportRepository } from "../../src/modules/reports/report.repository.js";
import { createSlaBreachRepository } from "../../src/modules/sla/sla-breach.repository.js";
import { createSlaRepository } from "../../src/modules/sla/sla.repository.js";
import { createTicketRepository } from "../../src/modules/tickets/ticket.repository.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { hashPassword } from "../../src/shared/password.js";
import { connectTestDatabase, createUser, inRollback } from "./helpers.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const PASSWORD = "mat-khau-demo-gia";
const FAKE_HASH = "khong-phai-hash-that";
const domain = `@${DEMO_EMAIL_DOMAIN}`;
const NOW = new Date();

let client: PrismaClient;
let committed = false;
let customer01Hash = "";
let baseline: { tickets: Awaited<ReturnType<ReturnType<typeof createReportRepository>["ticketReport"]>>; sla: Awaited<ReturnType<ReturnType<typeof createReportRepository>["slaReport"]>> };
let ids: Record<string, bigint> = {};

const reports = () => createReportRepository(client);
const app = () =>
  createApp({
    authConfig: config,
    authRepository: createAuthRepository(client),
    slaRepository: createSlaRepository(client),
    ticketRepository: createTicketRepository(client),
    adminRepository: createAdminRepository(client),
    reportRepository: reports(),
    now: () => NOW,
  });
const bearer = async (key: string) =>
  `Bearer ${await signAccessToken({ userId: String(ids[key]), authVersion: 0 }, config, NOW)}`;
const get = async (key: string, path: string) =>
  request(app()).get(`/api/v1${path}`).set("Authorization", await bearer(key));

class RollbackSignal extends Error {}
// Như inRollback nhưng timeout dài vì writer ghi vài nghìn dòng.
async function rollingBack(run: (tx: Prisma.TransactionClient) => Promise<void>): Promise<void> {
  try {
    await client.$transaction(
      async (tx) => {
        await run(tx);
        throw new RollbackSignal();
      },
      { timeout: 120_000 },
    );
  } catch (error) {
    if (!(error instanceof RollbackSignal)) throw error;
  }
}

const passwordHash = (key: string) => (key === "customer01" ? customer01Hash : FAKE_HASH);
const write = (tx: Prisma.TransactionClient) => writeDemoDataset(tx, { now: NOW, passwordHash });

async function demoCounts(db: Prisma.TransactionClient | PrismaClient) {
  return {
    users: await db.user.count({ where: { email: { endsWith: domain } } }),
    projects: await db.project.count({ where: { code: { startsWith: PROJECT_CODE_PREFIX } } }),
    tickets: await db.ticket.count({ where: { subject: { startsWith: "[DEMO-" } } }),
    supportPolicies: await db.supportPolicy.count({ where: { name: { startsWith: SUPPORT_POLICY_PREFIX } } }),
  };
}

// Xóa CHỈ theo dấu hiệu demo, theo thứ tự khóa ngoại. Không bao giờ chạy khi lượt này chưa ghi dữ liệu.
async function cleanupDemo(db: PrismaClient): Promise<void> {
  const tickets = await db.ticket.findMany({ where: { subject: { startsWith: "[DEMO-" } }, select: { id: true } });
  const ticketIds = tickets.map((ticket) => ticket.id);
  const users = await db.user.findMany({ where: { email: { endsWith: domain } }, select: { id: true } });
  const userIds = users.map((user) => user.id);
  await db.$transaction(
    async (tx) => {
      await tx.ticketEvent.deleteMany({ where: { ticketId: { in: ticketIds } } });
      await tx.ticketSlaPause.deleteMany({ where: { slaCycle: { ticketId: { in: ticketIds } } } });
      await tx.ticketSlaCycle.deleteMany({ where: { ticketId: { in: ticketIds } } });
      await tx.userNotification.deleteMany({ where: { OR: [{ ticketId: { in: ticketIds } }, { recipientUserId: { in: userIds } }] } });
      await tx.ticketMessage.deleteMany({ where: { ticketId: { in: ticketIds } } });
      await tx.ticketAssignmentHistory.deleteMany({ where: { ticketId: { in: ticketIds } } });
      await tx.ticketClaimRequest.deleteMany({ where: { ticketId: { in: ticketIds } } });
      await tx.ticketIntakeReview.deleteMany({ where: { ticketId: { in: ticketIds } } });
      await tx.ticket.deleteMany({ where: { id: { in: ticketIds } } });
      await tx.auditLog.deleteMany({
        where: {
          OR: [
            { actorUserId: { in: userIds } },
            { actorUserId: null, targetType: "USER", targetId: { in: userIds.map(String) } },
          ],
        },
      });
      await tx.project.deleteMany({ where: { code: { startsWith: PROJECT_CODE_PREFIX } } });
      await tx.supportPolicy.deleteMany({ where: { name: { startsWith: SUPPORT_POLICY_PREFIX } } });
      await tx.slaPolicy.deleteMany({ where: { name: { startsWith: SLA_POLICY_PREFIX } } });
      await tx.user.deleteMany({ where: { id: { in: userIds } } });
    },
    { timeout: 120_000 },
  );
}

beforeAll(async () => {
  ({ client } = await connectTestDatabase());
  const existing = await demoCounts(client);
  if (Object.values(existing).some((count) => count > 0)) {
    throw new Error("Database đã có dữ liệu demo: dừng và không xóa gì. Dọn bằng quy trình riêng rồi chạy lại.");
  }
  customer01Hash = await hashPassword(PASSWORD);
  baseline = { tickets: await reports().ticketReport({ kind: "ALL" }), sla: await reports().slaReport({ kind: "ALL" }) };

  // Xung đột phải dừng TRƯỚC khi ghi bất cứ thứ gì (tài khoản trùng email, khác vai trò).
  await rollingBack(async (tx) => {
    await tx.user.create({
      data: { fullName: "Trùng email", email: `customer01${domain}`, passwordHash: FAKE_HASH, role: "AGENT", status: "ACTIVE" },
    });
    const before = await tx.ticket.count();
    await expect(write(tx)).rejects.toBeInstanceOf(SeedConflictError);
    expect(await tx.ticket.count()).toBe(before);
  });

  const report = await client.$transaction((tx) => write(tx), { isolationLevel: "Serializable", timeout: 120_000, maxWait: 30_000 });
  committed = true;
  expect(report.status).toBe("WRITTEN");
  const keyed = await client.user.findMany({ where: { email: { endsWith: domain } }, select: { id: true, email: true } });
  ids = Object.fromEntries(keyed.map((user) => [user.email.replace(domain, ""), user.id]));
}, 180_000);

afterAll(async () => {
  try {
    if (committed) await cleanupDemo(client);
  } finally {
    await client?.$disconnect();
  }
}, 180_000);

describe("số lượng và phân bố", () => {
  it("2 Admin, 40 Agent, 25 Customer; 50 dự án, mỗi Customer đúng 2", async () => {
    for (const [role, count] of [["ADMIN", 2], ["AGENT", 40], ["CUSTOMER", 25]] as const) {
      expect(await client.user.count({ where: { email: { endsWith: domain }, role, status: "ACTIVE" } })).toBe(count);
    }
    expect(await client.project.count({ where: { code: { startsWith: PROJECT_CODE_PREFIX } } })).toBe(50);
    const perCustomer = await client.project.groupBy({ by: ["customerId"], where: { code: { startsWith: PROJECT_CODE_PREFIX } }, _count: { _all: true } });
    expect(perCustomer).toHaveLength(25);
    expect(perCustomer.every((row) => row._count._all === 2)).toBe(true);
  });

  it("120 ticket đúng phân bố trạng thái; ticket thuộc đúng Customer và dự án", async () => {
    const where = { subject: { startsWith: "[DEMO-" } };
    expect(await client.ticket.count({ where })).toBe(DEMO_COUNTS.tickets);
    for (const status of ["PENDING_REVIEW", "REJECTED"] as const) {
      expect(await client.ticket.count({ where: { ...where, intakeStatus: status } })).toBe(DEMO_COUNTS.byGroup[status]);
    }
    for (const status of ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "RESOLVED", "CLOSED"] as const) {
      expect(await client.ticket.count({ where: { ...where, processingStatus: status } }), status).toBe(DEMO_COUNTS.byGroup[status]);
    }
    const [mismatch] = await client.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) AS n FROM tickets t JOIN projects p ON p.id = t.project_id
      WHERE t.subject LIKE '[DEMO-%' AND (t.requester_id <> p.customer_id OR t.created_by_user_id <> t.requester_id)`;
    expect(Number(mismatch!.n)).toBe(0);
  });

  it("80 ticket phân công, mỗi Agent đúng 2; 8 OPEN chưa giao; claim PENDING chỉ ở OPEN chưa giao", async () => {
    const where = { subject: { startsWith: "[DEMO-" } };
    const perAgent = await client.ticket.groupBy({ by: ["assignedAgentId"], where: { ...where, assignedAgentId: { not: null } }, _count: { _all: true } });
    expect(perAgent).toHaveLength(40);
    expect(perAgent.every((row) => row._count._all === 2)).toBe(true);
    expect(await client.ticket.count({ where: { ...where, processingStatus: "OPEN", assignedAgentId: null } })).toBe(8);
    const pending = await client.ticketClaimRequest.count({ where: { status: "PENDING", ticket: where } });
    expect(pending).toBeGreaterThan(0);
    expect(
      await client.ticketClaimRequest.count({
        where: { status: "PENDING", ticket: { ...where, OR: [{ assignedAgentId: { not: null } }, { processingStatus: { not: "OPEN" } }] } },
      }),
    ).toBe(0);
    // Mỗi ticket đã giao có đúng một dòng lịch sử phân công và đúng một nguồn hợp lệ.
    const history = await client.ticketAssignmentHistory.groupBy({ by: ["ticketId"], where: { ticket: where }, _count: { _all: true } });
    expect(history).toHaveLength(80);
    expect(history.every((row) => row._count._all === 1)).toBe(true);
  });
});

describe("bất biến nghiệp vụ trong DB", () => {
  const demo = { ticket: { subject: { startsWith: "[DEMO-" } } };

  it("WAITING: Resolution PAUSED với đúng một khoảng chờ mở; First Response không bao giờ PAUSED", async () => {
    const waiting = await client.ticket.findMany({ where: { subject: { startsWith: "[DEMO-" }, processingStatus: "WAITING_FOR_CUSTOMER" }, select: { id: true, slaCycles: { include: { pauses: true } } } });
    expect(waiting).toHaveLength(14);
    for (const ticket of waiting) {
      const resolution = ticket.slaCycles.find((cycle) => cycle.slaType === "RESOLUTION")!;
      expect(resolution.status).toBe("PAUSED");
      expect(resolution.pauses.filter((pause) => pause.resumedAt === null)).toHaveLength(1);
    }
    expect(await client.ticketSlaCycle.count({ where: { ...demo, slaType: "FIRST_RESPONSE", status: "PAUSED" } })).toBe(0);
  });

  it("REJECTED/PENDING_REVIEW không có chu kỳ SLA, trạng thái xử lý hay assignee", async () => {
    const tickets = await client.ticket.findMany({
      where: { subject: { startsWith: "[DEMO-" }, intakeStatus: { not: "ACCEPTED" } },
      include: { slaCycles: true, claimRequests: true },
    });
    expect(tickets).toHaveLength(32);
    for (const ticket of tickets) {
      expect(ticket.slaCycles).toHaveLength(0);
      expect(ticket.claimRequests).toHaveLength(0);
      expect(ticket.processingStatus).toBeNull();
      expect(ticket.assignedAgentId).toBeNull();
    }
  });

  it("RESOLVED/CLOSED hoàn tất cả hai SLA và có tóm tắt công khai; CLOSED có sự kiện đóng", async () => {
    const done = await client.ticket.findMany({
      where: { subject: { startsWith: "[DEMO-" }, processingStatus: { in: ["RESOLVED", "CLOSED"] } },
      include: { slaCycles: true, events: { include: { relatedMessage: true } } },
    });
    expect(done).toHaveLength(40);
    for (const ticket of done) {
      expect(ticket.slaCycles.every((cycle) => cycle.completedAt !== null)).toBe(true);
      const resolved = ticket.events.find((event) => event.eventType === "TICKET_RESOLVED");
      expect(resolved?.relatedMessage?.visibility).toBe("PUBLIC");
      expect(ticket.events.some((event) => event.eventType === "TICKET_CLOSED")).toBe(ticket.processingStatus === "CLOSED");
    }
  });

  it("đủ MET, BREACHED đã hoàn tất, BREACHED chưa hoàn tất, ACTIVE; breachedAt giữ cùng bằng chứng", async () => {
    for (const slaType of ["FIRST_RESPONSE", "RESOLUTION"] as const) {
      expect(await client.ticketSlaCycle.count({ where: { ...demo, slaType, status: "MET" } })).toBeGreaterThan(0);
      expect(await client.ticketSlaCycle.count({ where: { ...demo, slaType, status: "BREACHED", completedAt: { not: null } } })).toBeGreaterThan(0);
      expect(await client.ticketSlaCycle.count({ where: { ...demo, slaType, status: "BREACHED", completedAt: null } })).toBeGreaterThan(0);
      expect(await client.ticketSlaCycle.count({ where: { ...demo, slaType, status: "ACTIVE" } })).toBeGreaterThan(0);
    }
    expect(await client.ticketSlaCycle.count({ where: { ...demo, status: "BREACHED", breachedAt: null } })).toBe(0);
  });

  it("chu kỳ ACTIVE còn ít nhất 2 giờ: worker không đổi dữ liệu lúc khởi động", async () => {
    const first = await client.ticketSlaCycle.findFirst({ where: { ...demo, status: "ACTIVE" }, orderBy: { dueAt: "asc" } });
    expect(first!.dueAt.getTime() - NOW.getTime()).toBeGreaterThanOrEqual(ACTIVE_RUNWAY_MS);
    const scan = await createSlaBreachRepository(client).markDueCycles(new Date(NOW.getTime() + 3_600_000), 500);
    expect(scan).toMatchObject({ scanned: 0, marked: 0, failed: 0 });
  });

  it("thông báo có cả đã đọc lẫn chưa đọc; sự kiện STAFF_ONLY gồm ghi chú nội bộ; audit đủ", async () => {
    const owners = { recipient: { email: { endsWith: domain } } };
    expect(await client.userNotification.count({ where: { ...owners, readAt: null } })).toBeGreaterThan(0);
    expect(await client.userNotification.count({ where: { ...owners, readAt: { not: null } } })).toBeGreaterThan(0);
    expect(await client.ticketEvent.count({ where: { ...demo, eventType: "INTERNAL_NOTE_ADDED", visibility: "STAFF_ONLY" } })).toBeGreaterThan(0);
    expect(await client.ticketEvent.count({ where: { ...demo, eventType: "INTERNAL_NOTE_ADDED", visibility: "CUSTOMER_VISIBLE" } })).toBe(0);
    expect(await client.ticketMessage.count({ where: { ...demo, visibility: "INTERNAL", author: { role: "CUSTOMER" } } })).toBe(0);
    // 67 USER_CREATED + 5 SUPPORT_POLICY_CREATED + 50 PROJECT_CREATED (+ SLA_POLICY_CREATED nếu seed phải tạo policy).
    const audits = await client.auditLog.count({ where: { action: { in: ["USER_CREATED", "SUPPORT_POLICY_CREATED", "PROJECT_CREATED"] }, createdAt: { lte: NOW } } });
    expect(audits).toBeGreaterThanOrEqual(122);
  });
});

describe("idempotency và an toàn ghi", () => {
  it("chạy lại khi đã đủ bộ: không ghi gì thêm", async () => {
    const before = { ...(await demoCounts(client)), events: await client.ticketEvent.count(), notifications: await client.userNotification.count(), audits: await client.auditLog.count() };
    const second = await client.$transaction((tx) => write(tx), { isolationLevel: "Serializable", timeout: 120_000 });
    expect(second).toEqual({ status: "ALREADY_PRESENT", created: {} });
    expect({ ...(await demoCounts(client)), events: await client.ticketEvent.count(), notifications: await client.userNotification.count(), audits: await client.auditLog.count() }).toEqual(before);
  });

  it("bộ demo thiếu một ticket: dừng với SeedConflictError, không ghi thêm gì", async () => {
    await rollingBack(async (tx) => {
      const victim = await tx.ticket.findFirstOrThrow({ where: { subject: { startsWith: "[DEMO-" }, intakeStatus: "PENDING_REVIEW" }, select: { id: true } });
      await tx.ticketEvent.deleteMany({ where: { ticketId: victim.id } });
      await tx.ticketIntakeReview.delete({ where: { ticketId: victim.id } });
      await tx.ticket.delete({ where: { id: victim.id } });
      const before = await tx.ticket.count();
      await expect(write(tx)).rejects.toBeInstanceOf(SeedConflictError);
      expect(await tx.ticket.count()).toBe(before);
    });
  });

  it("assertSandboxDatabase từ chối DB có tài khoản ngoài miền .test", async () => {
    await inRollback(client, async (tx) => {
      const real = await createUser(tx, "CUSTOMER");
      await tx.user.update({ where: { id: real.id }, data: { email: "nguoi-that@congty.com" } });
      await expect(assertSandboxDatabase(tx)).rejects.toBeInstanceOf(SeedConflictError);
    });
  });
});

describe("qua API thật", () => {
  it("đăng nhập được bằng tài khoản seed (mật khẩu do người vận hành cấp, không có trong code)", async () => {
    const res = await request(app()).post("/api/v1/auth/login").send({ email: `customer01${domain}`, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(PASSWORD);
    const wrong = await request(app()).post("/api/v1/auth/login").send({ email: `customer01${domain}`, password: "sai-mat-khau-demo" });
    expect(wrong.status).toBe(401);
  });

  it("Customer A chỉ thấy ticket của mình; ticket của Customer B nhận 404", async () => {
    const mine = await client.ticket.findMany({ where: { requesterId: ids.customer01 }, select: { id: true } });
    const list = await get("customer01", "/tickets?pageSize=100");
    expect(list.status).toBe(200);
    expect(new Set(list.body.data.map((item: { id: string }) => item.id))).toEqual(new Set(mine.map((t) => String(t.id))));
    const others = await client.ticket.findMany({ where: { requesterId: ids.customer02 }, select: { id: true }, take: 1 });
    const detail = await get("customer01", `/tickets/${others[0]!.id}`);
    expect(detail.status).toBe(404);
    expect((await get("customer02", `/tickets/${others[0]!.id}`)).status).toBe(200);
  });

  it("Customer không thấy ghi chú nội bộ lẫn sự kiện chỉ dành cho nhân viên; Agent phụ trách thấy", async () => {
    const note = await client.ticketMessage.findFirstOrThrow({
      where: { ticket: { subject: { startsWith: "[DEMO-" }, assignedAgentId: { not: null } }, visibility: "INTERNAL" },
      include: { ticket: { include: { requester: true, assignedAgent: true } } },
    });
    const customer = note.ticket.requester.email.replace(domain, "");
    const agent = note.ticket.assignedAgent!.email.replace(domain, "");
    const path = `/tickets/${note.ticketId}`;

    const asCustomer = await get(customer, `${path}/messages?pageSize=100`);
    expect(asCustomer.status).toBe(200);
    expect(JSON.stringify(asCustomer.body)).not.toContain(note.body);
    const customerEvents = await get(customer, `${path}/events?pageSize=100`);
    expect(customerEvents.status).toBe(200);
    const types = customerEvents.body.data.map((event: { eventType: string }) => event.eventType);
    for (const staffOnly of ["INTERNAL_NOTE_ADDED", "CLAIM_REQUESTED", "CLAIM_APPROVED", "TICKET_ASSIGNED", "SLA_BREACHED"]) {
      expect(types).not.toContain(staffOnly);
    }

    const asAgent = await get(agent, `${path}/messages?pageSize=100`);
    expect(asAgent.status).toBe(200);
    expect(JSON.stringify(asAgent.body)).toContain(note.body);
    const agentEvents = await get(agent, `${path}/events?pageSize=100`);
    expect(agentEvents.body.data.map((event: { eventType: string }) => event.eventType)).toContain("INTERNAL_NOTE_ADDED");
  });

  it("Agent chỉ đọc ticket được phép: của mình hoặc ứng viên; ticket của Agent khác nhận 404", async () => {
    const mine = await client.ticket.findMany({ where: { assignedAgentId: ids.agent01 }, select: { id: true } });
    expect(mine).toHaveLength(2);
    const list = await get("agent01", "/tickets?pageSize=100");
    expect(list.status).toBe(200);
    const returned = list.body.data.map((item: { id: string }) => item.id);
    for (const ticket of mine) expect(returned).toContain(String(ticket.id));
    const rows = await client.ticket.findMany({ where: { id: { in: returned.map((id: string) => BigInt(id)) } } });
    for (const row of rows) {
      const own = row.assignedAgentId === ids.agent01;
      const candidate = row.assignedAgentId === null && row.processingStatus === "OPEN";
      expect(own || candidate, `ticket ${row.id}`).toBe(true);
    }
    const foreign = await client.ticket.findFirstOrThrow({
      where: { subject: { startsWith: "[DEMO-" }, assignedAgentId: { notIn: [ids.agent01!] }, processingStatus: "IN_PROGRESS" },
    });
    expect((await get("agent01", `/tickets/${foreign.id}`)).status).toBe(404);
  });

  it("thông báo: số lượng khớp DB; lọc chưa đọc; Agent nhận thông báo phân công", async () => {
    const total = await client.userNotification.count({ where: { recipientUserId: ids.customer01 } });
    const unread = await client.userNotification.count({ where: { recipientUserId: ids.customer01, readAt: null } });
    const all = await get("customer01", "/notifications?pageSize=100");
    expect(all.status).toBe(200);
    expect(all.body.data).toHaveLength(total);
    const unreadOnly = await get("customer01", "/notifications?pageSize=100&unreadOnly=true");
    expect(unreadOnly.body.data).toHaveLength(unread);
    const agent = await get("agent01", "/notifications?pageSize=100");
    expect(agent.body.data.map((item: { eventType: string }) => item.eventType)).toContain("TICKET_ASSIGNED");
  });

  it("claim: Agent thấy claim của mình, Admin thấy hàng chờ của ticket chưa giao", async () => {
    const agentIdx = await client.ticketClaimRequest.findFirstOrThrow({ where: { status: "PENDING", ticket: { subject: { startsWith: "[DEMO-" } } }, include: { agent: true } });
    const agentKey = agentIdx.agent.email.replace(domain, "");
    const mine = await get(agentKey, "/me/claim-requests?pageSize=100");
    expect(mine.status).toBe(200);
    expect(mine.body.data.length).toBe(await client.ticketClaimRequest.count({ where: { agentId: agentIdx.agentId } }));
    const queue = await get("admin01", `/tickets/${agentIdx.ticketId}/claim-requests?pageSize=100`);
    expect(queue.status).toBe(200);
    const pending = queue.body.data.filter((item: { status: string }) => item.status === "PENDING");
    expect(pending.length).toBe(await client.ticketClaimRequest.count({ where: { ticketId: agentIdx.ticketId, status: "PENDING" } }));
  });

  it("báo cáo: phần tăng thêm so với trước khi seed đúng bằng bộ demo; Agent chỉ thấy phạm vi của mình", async () => {
    const tickets = await get("admin01", "/reports/tickets");
    expect(tickets.status).toBe(200);
    const delta = (key: keyof typeof tickets.body.data.byProcessingStatus) => tickets.body.data.byProcessingStatus[key] - baseline.tickets.byProcessingStatus[key as keyof typeof baseline.tickets.byProcessingStatus];
    expect(tickets.body.data.total - baseline.tickets.total).toBe(DEMO_COUNTS.tickets);
    for (const status of ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "RESOLVED", "CLOSED"] as const) expect(delta(status), status).toBe(DEMO_COUNTS.byGroup[status]);
    expect(tickets.body.data.byIntakeStatus.PENDING_REVIEW - baseline.tickets.byIntakeStatus.PENDING_REVIEW).toBe(20);
    expect(tickets.body.data.byIntakeStatus.REJECTED - baseline.tickets.byIntakeStatus.REJECTED).toBe(12);

    const sla = await get("admin01", "/reports/sla");
    expect(sla.status).toBe(200);
    for (const slaType of ["FIRST_RESPONSE", "RESOLUTION"] as const) {
      const now = sla.body.data.byType[slaType];
      const was = baseline.sla.byType[slaType];
      expect(now.met - was.met).toBe(await client.ticketSlaCycle.count({ where: { slaType, status: "MET", ticket: { subject: { startsWith: "[DEMO-" } } } }));
      expect(now.breachedIncomplete - was.breachedIncomplete).toBeGreaterThan(0);
      expect(now.breachedCompleted - was.breachedCompleted).toBeGreaterThan(0);
    }

    const agent = await get("agent01", "/reports/tickets");
    expect(agent.status).toBe(200);
    expect(agent.body.data.total).toBe(2);
    expect((await get("customer01", "/reports/tickets")).status).toBe(403);
  });
});
