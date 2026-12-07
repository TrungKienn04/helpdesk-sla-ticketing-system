// Mức kiểm: API trong tiến trình (supertest + createApp thật) chạy trên MySQL thật, đích helpdesk_test.
// Fixture và ticket được COMMIT thật rồi dọn theo ID đã ghi (xem ticket-fixtures.ts). Không có đường xóa theo tiền tố:
// DB không sạch thì beforeAll dừng và không xóa gì. Dấu vết nghiệp vụ của phân công nằm ở ticket_assignment_history và
// ticket_events, nên mọi ca đều kiểm audit_logs không tăng.
//
// Giới hạn bằng chứng của ca hai request gán đồng thời (cuối file):
// - Dùng hai PrismaClient độc lập (hai pool). Test KHÔNG chứng minh request thua đã vào LOCK WAIT và không dùng quyền
//   DB nào ngoài helpdesk_app.
// - SELECT ... FOR UPDATE NOWAIT chỉ dùng SAU khi cả hai request đã kết thúc, để xác nhận khóa hàng đã nhả
//   (giao dịch đã kết thúc). Nó không phải bằng chứng về thứ tự hay LOCK WAIT.
// - Kết luận duy nhất: đúng một thao tác phân công commit, bên thua nhận 409 ALREADY_ASSIGNED, bản ghi phụ khớp bên thắng.
// - Chưa chạy qua UI hay npm start.
import { randomUUID } from "node:crypto";

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { Prisma, PrismaClient } from "../../src/generated/prisma/client.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createSlaRepository } from "../../src/modules/sla/sla.repository.js";
import { createTicketRepository } from "../../src/modules/tickets/ticket.repository.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { connectTestDatabase } from "./helpers.js";
import {
  FIXTURE_PREFIX,
  type Fixtures,
  type Registry,
  NOW,
  assertCleanSlate,
  cleanupFixtures,
  createFixtures,
  emptyRegistry,
} from "./ticket-fixtures.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const MAX_ID = "18446744073709551615";
const ADMIN_REASON = "LY-DO-NOI-BO: Agent phụ trách nhóm báo cáo.";
const CANCEL_REASON = "Ticket đã được phân công trực tiếp.";
const ASSIGNED_TITLE = "Bạn được phân công một ticket";
const INTERNAL_ERROR_DETAIL = "Lỗi ghi giả lập chứa chi tiết nội bộ.";
const HOUR_MS = 60 * 60 * 1000;

let client: PrismaClient;
let fx: Fixtures;
// Hai user phụ do test này tạo (đều trong registry.users): một Agent ACTIVE thứ hai và một Agent INACTIVE.
let agent2: { id: bigint };
let inactiveAgent: { id: bigint };
let baseline: Record<string, number> | undefined;
// Đặt true khi không xác nhận được mọi request/transaction đã kết thúc. Khi đó afterAll KHÔNG dọn và KHÔNG đóng client.
let unsafeToClean = false;
const registry: Registry = emptyRegistry();
// Claim do test chèn trực tiếp. Dọn theo ticketId, danh sách này chỉ để báo ID khi dừng trước khi dọn.
const claimIds: bigint[] = [];

const iso = (value: Date) => value.toISOString();

// Số dòng của 14 bảng nghiệp vụ, dùng để đối chiếu DB trước và sau cả lượt chạy.
async function tableCounts(db: PrismaClient): Promise<Record<string, number>> {
  return {
    users: await db.user.count(),
    supportPolicies: await db.supportPolicy.count(),
    projects: await db.project.count(),
    slaPolicies: await db.slaPolicy.count(),
    tickets: await db.ticket.count(),
    intakeReviews: await db.ticketIntakeReview.count(),
    claims: await db.ticketClaimRequest.count(),
    assignments: await db.ticketAssignmentHistory.count(),
    messages: await db.ticketMessage.count(),
    slaCycles: await db.ticketSlaCycle.count(),
    slaPauses: await db.ticketSlaPause.count(),
    events: await db.ticketEvent.count(),
    notifications: await db.userNotification.count(),
    auditLogs: await db.auditLog.count(),
  };
}

beforeAll(async () => {
  ({ client } = await connectTestDatabase());
  await assertCleanSlate(client);
  baseline = await tableCounts(client);
  fx = await createFixtures(client, registry);

  // Ghi ID vào registry ngay sau mỗi lần tạo để dọn được cả khi setup dừng giữa chừng.
  const run = randomUUID().slice(0, 8);
  const extraUser = async (label: string, status: "ACTIVE" | "INACTIVE") => {
    const created = await client.user.create({
      data: {
        fullName: `G7 ${label}`,
        email: `${FIXTURE_PREFIX}${label}-${run}@example.test`,
        passwordHash: "khong-phai-hash-that",
        role: "AGENT",
        status,
      },
    });
    registry.users.push(created.id);
    return { id: created.id };
  };
  agent2 = await extraUser("agent2", "ACTIVE");
  inactiveAgent = await extraUser("agent-inactive", "INACTIVE");
});

afterAll(async () => {
  if (unsafeToClean) {
    // Không dọn và không đóng client: có thể còn transaction đang giữ khóa. Để chủ repo xử lý.
    throw new Error(
      `Chưa xác nhận mọi request/transaction đã kết thúc, KHÔNG dọn fixture. ID đã ghi: ${JSON.stringify({
        ...Object.fromEntries(Object.entries(registry).map(([key, ids]) => [key, ids.map(String)])),
        claims: claimIds.map(String),
      })}.`,
    );
  }
  try {
    const report = await cleanupFixtures(client, registry);
    const leftovers = Object.entries(report.residual).filter(([, count]) => count > 0);
    if (report.failures.length > 0 || leftovers.length > 0) {
      throw new Error(
        `Dọn fixture chưa sạch. Lỗi: [${report.failures.join("; ")}]. Còn sót theo ID đã ghi: ${JSON.stringify(report.residual)}.`,
      );
    }
    // cleanupFixtures không đếm ticket_sla_cycles trong residual, nên đối chiếu riêng, rồi đối chiếu toàn DB.
    const cycles = await client.ticketSlaCycle.count({ where: { ticketId: { in: registry.tickets } } });
    if (cycles > 0) throw new Error(`Còn ${cycles} ticket_sla_cycles của ticket fixture sau khi dọn.`);
    if (baseline) {
      const after = await tableCounts(client);
      const diff = Object.entries(baseline).filter(([table, count]) => after[table] !== count);
      if (diff.length > 0) {
        throw new Error(
          `Số dòng sau dọn khác trước khi chạy: ${diff.map(([table, count]) => `${table} ${count} → ${after[table]}`).join("; ")}.`,
        );
      }
    }
  } finally {
    await client?.$disconnect();
  }
});

const appOn = (db: PrismaClient) =>
  createApp({
    authConfig: config,
    authRepository: createAuthRepository(db),
    slaRepository: createSlaRepository(db),
    ticketRepository: createTicketRepository(db),
    now: () => NOW,
  });

const tokenOf = async (userId: bigint) =>
  `Bearer ${await signAccessToken({ userId: String(userId), authVersion: 0 }, config, NOW)}`;

// Tạo ticket PENDING_REVIEW qua API thật, ghi ID vào registry ngay khi response trả về để afterAll dọn đúng.
async function createPending(): Promise<{ id: string; ticketId: bigint }> {
  const response = await request(appOn(client))
    .post("/api/v1/tickets")
    .set("Authorization", await tokenOf(fx.customerA.id))
    .send({
      projectCode: fx.projects.ok.code,
      subject: "Không xuất được báo cáo",
      description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
      priority: "HIGH",
      firstResponseTargetMinutes: 54,
      resolutionTargetMinutes: 480,
    });
  if (response.status === 201) registry.tickets.push(BigInt(response.body.data.id));
  expect(response.status).toBe(201);
  return { id: response.body.data.id, ticketId: BigInt(response.body.data.id) };
}

// Ticket ACCEPTED/OPEN chưa có assignee, đi qua API tạo và Accept.
async function createAccepted(): Promise<{ id: string; ticketId: bigint }> {
  const ticket = await createPending();
  const response = await request(appOn(client))
    .post(`/api/v1/tickets/${ticket.id}/accept`)
    .set("Authorization", await tokenOf(fx.admin.id))
    .send({ priority: "HIGH", slaDecision: "PROPOSED" });
  expect(response.status).toBe(200);
  return ticket;
}

// Claim chèn trực tiếp bằng client (chưa có API claim). Mốc requestedAt cũ hơn NOW một giờ.
async function addClaim(
  ticketId: bigint,
  agentId: bigint,
  status: "PENDING" | "REJECTED" = "PENDING",
): Promise<bigint> {
  const created = await client.ticketClaimRequest.create({
    data: {
      ticketId,
      agentId,
      status,
      requestedAt: new Date(NOW.getTime() - HOUR_MS),
      ...(status === "REJECTED" && {
        reviewedByUserId: fx.admin.id,
        reviewedAt: new Date(NOW.getTime() - HOUR_MS / 2),
        decisionReason: "Đã chọn Agent khác.",
      }),
    },
  });
  claimIds.push(created.id);
  return created.id;
}

const assignAs = async (app: ReturnType<typeof appOn>, userId: bigint, id: string, body: unknown) =>
  request(app)
    .post(`/api/v1/tickets/${id}/assignment`)
    .set("Authorization", await tokenOf(userId))
    .send(body as object);

const getAs = async (userId: bigint, id: string) =>
  request(appOn(client)).get(`/api/v1/tickets/${id}`).set("Authorization", await tokenOf(userId));

// Toàn bộ trạng thái DB liên quan tới một ticket, đọc trực tiếp (không qua API).
async function state(ticketId: bigint) {
  const [ticket, events, notifications, history, claims, cycles] = await Promise.all([
    client.ticket.findUniqueOrThrow({ where: { id: ticketId } }),
    client.ticketEvent.findMany({ where: { ticketId }, orderBy: { id: "asc" } }),
    client.userNotification.findMany({ where: { ticketId }, orderBy: { id: "asc" } }),
    client.ticketAssignmentHistory.findMany({ where: { ticketId }, orderBy: { id: "asc" } }),
    client.ticketClaimRequest.findMany({ where: { ticketId }, orderBy: { id: "asc" } }),
    client.ticketSlaCycle.findMany({ where: { ticketId }, orderBy: { slaType: "asc" } }),
  ]);
  return { ticket, events, notifications, history, claims, cycles };
}

const rowCounts = tableCounts;

const diffCounts = (before: Record<string, number>, after: Record<string, number>) =>
  Object.fromEntries(Object.entries(after).map(([table, count]) => [table, count - (before[table] ?? 0)]));

const NO_CHANGE = {
  users: 0,
  supportPolicies: 0,
  projects: 0,
  slaPolicies: 0,
  tickets: 0,
  intakeReviews: 0,
  claims: 0,
  assignments: 0,
  messages: 0,
  slaCycles: 0,
  slaPauses: 0,
  events: 0,
  notifications: 0,
  auditLogs: 0,
};

describe("POST /tickets/{id}/assignment trên MySQL thật: thành công", () => {
  it("201, Admin đọc lại đúng assignee; một history, TICKET_ASSIGNED, một thông báo; claim PENDING bị hủy; không audit", async () => {
    const { id, ticketId } = await createAccepted();
    const claimOfAssignee = await addClaim(ticketId, fx.agent.id);
    const claimOfOther = await addClaim(ticketId, agent2.id);
    const oldRejected = await addClaim(ticketId, agent2.id, "REJECTED");
    const before = await state(ticketId);
    const counts = await rowCounts(client);
    expect(before.ticket.assignedAgentId).toBeNull();
    expect(before.events.map((event) => event.eventType)).toEqual(["TICKET_CREATED", "INTAKE_ACCEPTED"]);
    expect(before.claims.map((claim) => [claim.status, claim.pendingMarker])).toEqual([
      ["PENDING", 1],
      ["PENDING", 1],
      ["REJECTED", null],
    ]);

    const response = await assignAs(appOn(client), fx.admin.id, id, { agentId: String(fx.agent.id), reason: ADMIN_REASON });

    expect(response.status).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({ data: { ticketId: id, assignedAgentId: String(fx.agent.id), assignedAt: iso(NOW) } });

    // Admin đọc lại đúng assignee qua GET detail.
    const detail = await getAs(fx.admin.id, id);
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({
      id,
      assignedAgentId: String(fx.agent.id),
      intakeStatus: "ACCEPTED",
      processingStatus: "OPEN",
    });

    const after = await state(ticketId);
    // Ticket: chỉ assignee và updatedAt đổi. SLA giữ nguyên.
    expect(after.ticket).toEqual({ ...before.ticket, assignedAgentId: fx.agent.id, updatedAt: NOW });
    expect(after.cycles).toEqual(before.cycles);

    // Đúng một history, theo quy ước phân công ban đầu.
    expect(after.history).toHaveLength(1);
    expect(after.history[0]).toMatchObject({
      ticketId,
      previousAgentId: null,
      newAgentId: fx.agent.id,
      changedByUserId: fx.admin.id,
      claimRequestId: null,
      source: "ADMIN_DIRECT_ASSIGNMENT",
      reason: ADMIN_REASON,
      changedAt: NOW,
    });

    // Sự kiện mới theo thứ tự ghi: TICKET_ASSIGNED rồi một CLAIM_CANCELLED cho mỗi claim bị hủy, đều STAFF_ONLY.
    expect(after.events.slice(0, before.events.length)).toEqual(before.events);
    const added = after.events.slice(before.events.length);
    expect(added.map((event) => event.eventType)).toEqual(["TICKET_ASSIGNED", "CLAIM_CANCELLED", "CLAIM_CANCELLED"]);
    for (const event of added) {
      expect(event).toMatchObject({ ticketId, actorUserId: fx.admin.id, visibility: "STAFF_ONLY", createdAt: NOW });
      expect(event.relatedMessageId).toBeNull();
    }
    expect(added[0]).toMatchObject({
      beforeData: { assignedAgentId: null },
      afterData: { assignedAgentId: String(fx.agent.id) },
      metadata: { source: "ADMIN_DIRECT_ASSIGNMENT", cancelledClaimCount: 2 },
    });
    expect(added[1]).toMatchObject({
      beforeData: { claimStatus: "PENDING" },
      afterData: { claimStatus: "CANCELLED" },
      metadata: { claimRequestId: String(claimOfAssignee) },
    });
    expect(added[2]).toMatchObject({ metadata: { claimRequestId: String(claimOfOther) } });

    // Đúng một thông báo mới, cho Agent được giao. Customer và Agent có claim bị hủy không nhận gì mới.
    expect(after.notifications.slice(0, before.notifications.length)).toEqual(before.notifications);
    const newNotifications = after.notifications.slice(before.notifications.length);
    expect(newNotifications).toHaveLength(1);
    expect(newNotifications[0]).toMatchObject({
      recipientUserId: fx.agent.id,
      ticketId,
      eventType: "TICKET_ASSIGNED",
      title: ASSIGNED_TITLE,
      body: `Ticket #${id} đã được phân công cho bạn.`,
      readAt: null,
      createdAt: NOW,
    });
    expect(after.notifications.filter((n) => n.recipientUserId === agent2.id)).toEqual([]);
    expect(after.notifications.filter((n) => n.recipientUserId === fx.customerA.id)).toHaveLength(1);

    // Claim PENDING chuyển CANCELLED với dữ liệu review hệ thống. Claim cũ đã REJECTED giữ nguyên.
    const byId = new Map(after.claims.map((claim) => [claim.id, claim]));
    for (const cancelled of [claimOfAssignee, claimOfOther]) {
      expect(byId.get(cancelled)).toMatchObject({
        status: "CANCELLED",
        pendingMarker: null,
        reviewedByUserId: fx.admin.id,
        reviewedAt: NOW,
        decisionReason: CANCEL_REASON,
        updatedAt: NOW,
      });
    }
    expect(byId.get(oldRejected)).toEqual(before.claims.find((claim) => claim.id === oldRejected));
    expect(after.claims.filter((claim) => claim.status === "PENDING")).toEqual([]);

    // Lý do Admin chỉ nằm trong lịch sử phân công.
    // Dòng Prisma có trường BigInt, JSON.stringify không tự serialize được nên đổi sang chuỗi.
    const elsewhere = JSON.stringify(
      {
        events: after.events,
        notifications: after.notifications,
        claims: after.claims,
        response: response.body,
        detail: detail.body,
      },
      (_key, value: unknown) => (typeof value === "bigint" ? String(value) : value),
    );
    expect(elsewhere).not.toContain("LY-DO-NOI-BO");

    // Không audit_logs. Số dòng đổi đúng theo thao tác.
    expect(diffCounts(counts, await rowCounts(client))).toEqual({
      ...NO_CHANGE,
      assignments: 1,
      events: 3,
      notifications: 1,
    });
  });

  it("không có claim và không gửi reason: history.reason null, một TICKET_ASSIGNED với cancelledClaimCount 0", async () => {
    const { id, ticketId } = await createAccepted();
    const before = await state(ticketId);
    const counts = await rowCounts(client);

    const response = await assignAs(appOn(client), fx.admin.id, id, { agentId: String(agent2.id) });

    expect(response.status).toBe(201);
    expect(response.body.data).toEqual({ ticketId: id, assignedAgentId: String(agent2.id), assignedAt: iso(NOW) });
    const after = await state(ticketId);
    expect(after.ticket.assignedAgentId).toBe(agent2.id);
    expect(after.history).toHaveLength(1);
    expect(after.history[0]).toMatchObject({ newAgentId: agent2.id, reason: null, source: "ADMIN_DIRECT_ASSIGNMENT" });
    const added = after.events.slice(before.events.length);
    expect(added.map((event) => event.eventType)).toEqual(["TICKET_ASSIGNED"]);
    expect(added[0]!.metadata).toEqual({ source: "ADMIN_DIRECT_ASSIGNMENT", cancelledClaimCount: 0 });
    expect(after.claims).toEqual([]);
    expect(diffCounts(counts, await rowCounts(client))).toEqual({
      ...NO_CHANGE,
      assignments: 1,
      events: 1,
      notifications: 1,
    });
  });
});

describe("POST /tickets/{id}/assignment trên MySQL thật: bị từ chối, DB không đổi", () => {
  it.each([
    ["Agent không tồn tại", () => MAX_ID],
    ["tài khoản Customer", () => String(fx.customerB.id)],
    ["tài khoản Admin", () => String(fx.admin.id)],
    ["Agent INACTIVE", () => String(inactiveAgent.id)],
  ])("%s: 422 INVALID_AGENT với cùng một thông báo, claim PENDING còn nguyên", async (_name, agentId) => {
    const { id, ticketId } = await createAccepted();
    await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);
    const counts = await rowCounts(client);

    const response = await assignAs(appOn(client), fx.admin.id, id, { agentId: agentId() });

    expect(response.status).toBe(422);
    expect(response.body.error).toMatchObject({
      code: "INVALID_AGENT",
      message: "Agent được chọn không hợp lệ.",
      details: [{ field: "agentId", message: "Agent không hợp lệ." }],
    });
    expect(await state(ticketId)).toEqual(before);
    expect(await rowCounts(client)).toEqual(counts);
  });

  it("ticket không tồn tại: 404 NOT_FOUND", async () => {
    const counts = await rowCounts(client);

    const response = await assignAs(appOn(client), fx.admin.id, MAX_ID, { agentId: String(fx.agent.id) });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
    expect(await rowCounts(client)).toEqual(counts);
  });

  it("ticket PENDING_REVIEW: 409 STATE_CONFLICT, không ghi", async () => {
    const { id, ticketId } = await createPending();
    const before = await state(ticketId);
    const counts = await rowCounts(client);

    const response = await assignAs(appOn(client), fx.admin.id, id, { agentId: String(fx.agent.id) });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STATE_CONFLICT");
    expect(await state(ticketId)).toEqual(before);
    expect(await rowCounts(client)).toEqual(counts);
  });

  it("ticket REJECTED: 409 STATE_CONFLICT, không ghi", async () => {
    const { id, ticketId } = await createPending();
    const rejected = await request(appOn(client))
      .post(`/api/v1/tickets/${id}/reject`)
      .set("Authorization", await tokenOf(fx.admin.id))
      .send({ rejectionReason: "Vấn đề thuộc phần cứng của khách hàng." });
    expect(rejected.status).toBe(200);
    const before = await state(ticketId);
    const counts = await rowCounts(client);

    const response = await assignAs(appOn(client), fx.admin.id, id, { agentId: String(fx.agent.id) });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STATE_CONFLICT");
    expect(await state(ticketId)).toEqual(before);
    expect(await rowCounts(client)).toEqual(counts);
  });

  it("ACCEPTED nhưng đã sang IN_PROGRESS và chưa có assignee: 409 STATE_CONFLICT, claim PENDING còn nguyên", async () => {
    const { id, ticketId } = await createAccepted();
    await client.ticket.update({ where: { id: ticketId }, data: { processingStatus: "IN_PROGRESS" } });
    await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);
    const counts = await rowCounts(client);

    const response = await assignAs(appOn(client), fx.admin.id, id, { agentId: String(fx.agent.id) });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STATE_CONFLICT");
    expect(await state(ticketId)).toEqual(before);
    expect(await rowCounts(client)).toEqual(counts);
  });

  it("gán lại ticket đã có assignee (cùng Agent, Agent khác, và sau khi sang IN_PROGRESS): 409 ALREADY_ASSIGNED, không ghi thêm", async () => {
    const { id, ticketId } = await createAccepted();
    const first = await assignAs(appOn(client), fx.admin.id, id, { agentId: String(fx.agent.id), reason: ADMIN_REASON });
    expect(first.status).toBe(201);
    const afterFirst = await state(ticketId);
    const counts = await rowCounts(client);

    const sameAgent = await assignAs(appOn(client), fx.admin.id, id, { agentId: String(fx.agent.id) });
    const otherAgent = await assignAs(appOn(client), fx.admin.id, id, { agentId: String(agent2.id), reason: "Đổi người." });
    await client.ticket.update({ where: { id: ticketId }, data: { processingStatus: "IN_PROGRESS" } });
    const afterProgress = await state(ticketId);
    const inProgress = await assignAs(appOn(client), fx.admin.id, id, { agentId: String(agent2.id) });

    for (const response of [sameAgent, otherAgent, inProgress]) {
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("ALREADY_ASSIGNED");
    }
    // Assignee, history, event và thông báo vẫn đúng như sau lần gán đầu.
    expect(await state(ticketId)).toEqual(afterProgress);
    // Cập nhật trực tiếp của test làm @updatedAt đổi theo đồng hồ thật, nên bỏ updatedAt khỏi phép so sánh này.
    expect({ ...afterProgress.ticket, updatedAt: undefined }).toEqual({
      ...afterFirst.ticket,
      processingStatus: "IN_PROGRESS",
      updatedAt: undefined,
    });
    expect({ ...afterProgress, ticket: undefined }).toEqual({ ...afterFirst, ticket: undefined });
    expect(diffCounts(counts, await rowCounts(client))).toEqual(NO_CHANGE);
  });
});

// ---- Lỗi ghi thông báo: rollback cả nhóm ----

// Proxy chỉ có trong test: ghi lại các lần ghi trong giao dịch phân công và ép lỗi ở userNotification.create.
const WRITE_MODELS = new Set(["ticket", "ticketClaimRequest", "ticketAssignmentHistory", "ticketEvent", "userNotification"]);

function failingNotificationClient(db: PrismaClient, writes: string[]): PrismaClient {
  const wrapTx = (tx: Prisma.TransactionClient): Prisma.TransactionClient =>
    new Proxy(tx, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (prop === "$queryRaw") {
          return (...args: unknown[]) => {
            writes.push("$queryRaw");
            return Reflect.apply(value as (...a: unknown[]) => unknown, target, args);
          };
        }
        if (typeof prop === "string" && WRITE_MODELS.has(prop)) {
          return new Proxy(value, {
            get(model, method) {
              const member = Reflect.get(model, method, model);
              if (typeof member !== "function") return member;
              return async (...args: unknown[]) => {
                const label = `${prop}.${String(method)}`;
                if (label === "userNotification.create") {
                  writes.push(`${label} (lỗi ép)`);
                  throw new Error(INTERNAL_ERROR_DETAIL);
                }
                const result = await member.apply(model, args);
                writes.push(label);
                return result;
              };
            },
          });
        }
        return value;
      },
    });

  return new Proxy(db, {
    get(target, prop) {
      if (prop === "$transaction") {
        return (run: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) =>
          target.$transaction((tx) => run(wrapTx(tx)), options as never);
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

describe("POST /tickets/{id}/assignment trên MySQL thật: lỗi ghi thông báo", () => {
  it("500 đã lọc và mọi lần ghi trước đó được rollback; request sau đó trên cùng ticket vẫn thành công", async () => {
    const { id, ticketId } = await createAccepted();
    const pendingClaim = await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);
    const counts = await rowCounts(client);
    const writes: string[] = [];
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let response: request.Response;
    try {
      response = await assignAs(appOn(failingNotificationClient(client, writes)), fx.admin.id, id, {
        agentId: String(fx.agent.id),
        reason: ADMIN_REASON,
      });
    } finally {
      logged.mockRestore();
    }

    // Các lần ghi trước notification đã thật sự chạy trong giao dịch, rồi lỗi ép làm rollback chúng.
    expect(writes).toEqual([
      "$queryRaw",
      "$queryRaw",
      "ticket.updateMany",
      "ticketClaimRequest.findMany",
      "ticketClaimRequest.updateMany",
      "ticketAssignmentHistory.create",
      "ticketEvent.create",
      "ticketEvent.create",
      "userNotification.create (lỗi ép)",
    ]);
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(response.body)).not.toContain("chi tiết nội bộ");
    expect(response.body.data).toBeUndefined();

    // Trước khi dọn: assignee, claim, history, event và thông báo đều về mốc trước request.
    const after = await state(ticketId);
    expect(after.ticket.assignedAgentId).toBeNull();
    expect(after.claims.find((claim) => claim.id === pendingClaim)).toMatchObject({ status: "PENDING", pendingMarker: 1 });
    expect(after.history).toEqual([]);
    expect(after).toEqual(before);
    expect(await rowCounts(client)).toEqual(counts);

    // Giao dịch lỗi đã kết thúc và nhả khóa: một request bình thường ngay sau đó thành công.
    const retry = await assignAs(appOn(client), fx.admin.id, id, { agentId: String(fx.agent.id) });
    expect(retry.status).toBe(201);
    expect((await state(ticketId)).ticket.assignedAgentId).toBe(fx.agent.id);
  });
});

// ---- Hai request gán cho hai Agent khác nhau qua hai kết nối độc lập ----

const SETTLE_BUDGET_MS = 30_000;

// Quá hạn chỉ làm Promise.race từ chối. Nó KHÔNG hủy request hay transaction đang chạy phía sau.
const withDeadline = async <T>(promise: Promise<T>, what: string, ms: number): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Quá hạn ${ms} ms khi chờ: ${what}.`)), ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
};

describe("hai request gán đồng thời cho hai Agent khác nhau qua hai kết nối độc lập", () => {
  it("đúng một 201 và một 409 ALREADY_ASSIGNED; bản ghi phụ khớp bên thắng (chỉ kết luận một thao tác commit)", async () => {
    const secondDb = (await connectTestDatabase()).client;
    const { id, ticketId } = await createAccepted();
    // Mỗi Agent có một claim PENDING, nên bên thắng hủy cả hai claim bất kể ai thắng.
    const claimA = await addClaim(ticketId, fx.agent.id);
    const claimB = await addClaim(ticketId, agent2.id);
    const before = await state(ticketId);
    const counts = await rowCounts(client);

    let settled: PromiseSettledResult<request.Response>[] | undefined;
    const started = [
      assignAs(appOn(client), fx.admin.id, id, { agentId: String(fx.agent.id), reason: ADMIN_REASON }),
      assignAs(appOn(secondDb), fx.admin.id, id, { agentId: String(agent2.id), reason: ADMIN_REASON }),
    ];
    try {
      // Chờ cả hai request kết thúc. Hết hạn nghĩa là KHÔNG biết transaction đã kết thúc chưa.
      settled = await withDeadline(Promise.allSettled(started), "mọi request đã khởi chạy kết thúc", SETTLE_BUDGET_MS);
      // Promise đã settle chưa đủ: xác nhận khóa hàng đã nhả. NOWAIT ở đây chỉ kiểm giao dịch đã kết thúc.
      try {
        await client.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT id FROM tickets WHERE id = ${ticketId} FOR UPDATE NOWAIT`;
          },
          { timeout: 10_000 },
        );
      } catch (error) {
        throw new Error(
          `Dòng ticket ${ticketId} vẫn bị khóa sau khi request kết thúc: ${error instanceof Error ? error.name : "lỗi không rõ"}.`,
        );
      }
    } catch (error) {
      // Không xác nhận được giao dịch đã kết thúc: không dọn và không đóng client phụ.
      unsafeToClean = true;
      throw error;
    }
    await secondDb.$disconnect();

    const responses = settled.map((result) => {
      if (result.status !== "fulfilled") throw new Error("Request bị từ chối ở tầng truyền tải.");
      return result.value;
    });
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    const winner = responses.find((response) => response.status === 201)!;
    const loser = responses.find((response) => response.status === 409)!;
    expect(loser.body.error.code).toBe("ALREADY_ASSIGNED");
    expect(loser.body.data).toBeUndefined();

    const winnerAgentId = BigInt(winner.body.data.assignedAgentId);
    const loserAgentId = winnerAgentId === fx.agent.id ? agent2.id : fx.agent.id;
    expect([fx.agent.id, agent2.id]).toContain(winnerAgentId);
    expect(winner.body.data).toEqual({ ticketId: id, assignedAgentId: String(winnerAgentId), assignedAt: iso(NOW) });

    // Bản ghi phụ khớp bên thắng, không có bản ghi nào của bên thua.
    const after = await state(ticketId);
    expect(after.ticket.assignedAgentId).toBe(winnerAgentId);
    expect(after.history).toHaveLength(1);
    expect(after.history[0]).toMatchObject({ newAgentId: winnerAgentId, source: "ADMIN_DIRECT_ASSIGNMENT" });
    const added = after.events.slice(before.events.length);
    expect(added.map((event) => event.eventType)).toEqual(["TICKET_ASSIGNED", "CLAIM_CANCELLED", "CLAIM_CANCELLED"]);
    expect(added[0]!.afterData).toEqual({ assignedAgentId: String(winnerAgentId) });
    expect(added.slice(1).map((event) => event.metadata)).toEqual([
      { claimRequestId: String(claimA) },
      { claimRequestId: String(claimB) },
    ]);
    const newNotifications = after.notifications.slice(before.notifications.length);
    expect(newNotifications).toHaveLength(1);
    expect(newNotifications[0]).toMatchObject({ recipientUserId: winnerAgentId, eventType: "TICKET_ASSIGNED" });
    expect(after.notifications.filter((n) => n.recipientUserId === loserAgentId)).toEqual([]);
    expect(after.claims.map((claim) => [claim.status, claim.pendingMarker])).toEqual([
      ["CANCELLED", null],
      ["CANCELLED", null],
    ]);
    expect(diffCounts(counts, await rowCounts(client))).toEqual({
      ...NO_CHANGE,
      assignments: 1,
      events: 3,
      notifications: 1,
    });
  });
});
