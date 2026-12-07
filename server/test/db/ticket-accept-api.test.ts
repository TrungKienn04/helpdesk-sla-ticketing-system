// Mức kiểm: API trong tiến trình (supertest + createApp thật) chạy trên MySQL thật, đích helpdesk_test.
// Fixture và ticket được COMMIT thật rồi dọn theo ID đã ghi (xem ticket-fixtures.ts). Policy MEDIUM do test tự tạo
// cũng nằm trong registry. Không sửa fixture dùng chung. Không có đường xóa theo tiền tố: DB không sạch thì
// beforeAll dừng và không xóa gì.
//
// Giới hạn bằng chứng của ca Accept đối đầu Reject (xem cuối file):
// - Dùng ba PrismaClient độc lập (ba pool). helpdesk_app không có quyền PROCESS nên không đọc INNODB_TRX, và test
//   không dùng tài khoản đặc quyền nào khác.
// - SELECT ... FOR UPDATE NOWAIT từ kết nối thứ ba nhận lỗi 3572 xác nhận dòng ticket đang bị giao dịch đầu khóa.
// - Tín hiệu "request hai tới bước khóa/cập nhật" được phát NGAY TRƯỚC khi gọi câu lệnh, không phải sau khi MySQL
//   nhận câu lệnh. NOWAIT, tín hiệu và kết quả HTTP KHÔNG chứng minh trực tiếp request hai đã vào LOCK WAIT.
// - Bằng chứng còn lại là bằng chứng kết quả: đúng một quyết định commit, bên thua nhận 409, bản ghi phụ khớp bên thắng.
// - Chưa chạy qua UI hay npm start.
import { randomUUID } from "node:crypto";

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { Prisma, PrismaClient } from "../../src/generated/prisma/client.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { MAX_DUE_AT } from "../../src/modules/sla/sla-decision.js";
import { createSlaRepository } from "../../src/modules/sla/sla.repository.js";
import { createTicketRepository } from "../../src/modules/tickets/ticket.repository.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { connectTestDatabase, rejectedByMysql } from "./helpers.js";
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
const REASON = "Giữ mốc mặc định vì cần thời gian tái hiện lỗi.";
const REJECT_REASON = "Vấn đề thuộc phần cứng của khách hàng.";
const ACCEPT_TITLE = "Yêu cầu hỗ trợ của bạn đã được chấp nhận";
const ADJUSTED_TITLE = "Yêu cầu hỗ trợ của bạn đã được chấp nhận kèm điều chỉnh";
const MEDIUM_BASE = { first: 100, resolution: 400 };

let client: PrismaClient;
let fx: Fixtures;
let mediumPolicyId: bigint;
let adminEmail = "";
let baseline: Record<string, number> | undefined;
// Đặt true khi không xác nhận được mọi request/transaction đã kết thúc. Khi đó afterAll KHÔNG dọn và KHÔNG đóng client.
let unsafeToClean = false;
const registry: Registry = emptyRegistry();

const iso = (value: Date) => value.toISOString();
const minutesAfter = (start: Date, minutes: number) => new Date(start.getTime() + minutes * 60_000);

// Số dòng của mọi bảng nghiệp vụ, dùng để đối chiếu DB trước và sau cả lượt chạy.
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

// Policy ACTIVE ở các Priority mà test này tự quản lý (MEDIUM) hoặc dùng làm "chưa cấu hình" (URGENT).
async function assertPrioritiesFree(db: PrismaClient): Promise<void> {
  const active = await db.slaPolicy.count({ where: { status: "ACTIVE", priority: { in: ["MEDIUM", "URGENT"] } } });
  if (active > 0) {
    throw new Error(
      `helpdesk_test không sạch: có ${active} SLA policy ACTIVE ở MEDIUM hoặc URGENT. Test dừng và không xóa gì. Báo chủ repo.`,
    );
  }
}

beforeAll(async () => {
  ({ client } = await connectTestDatabase());
  await assertCleanSlate(client);
  await assertPrioritiesFree(client);
  baseline = await tableCounts(client);
  fx = await createFixtures(client, registry);
  adminEmail = (await client.user.findUniqueOrThrow({ where: { id: fx.admin.id } })).email;
  const medium = await client.slaPolicy.create({
    data: {
      name: `${FIXTURE_PREFIX}medium-${randomUUID().slice(0, 8)}`,
      priority: "MEDIUM",
      firstResponseTargetMinutes: MEDIUM_BASE.first,
      resolutionTargetMinutes: MEDIUM_BASE.resolution,
      status: "ACTIVE",
      createdByUserId: fx.admin.id,
      updatedByUserId: fx.admin.id,
    },
  });
  registry.slaPolicies.push(medium.id);
  mediumPolicyId = medium.id;
});

afterAll(async () => {
  if (unsafeToClean) {
    // Không dọn và không đóng client: có thể còn transaction đang giữ khóa. Để chủ repo xử lý.
    throw new Error(
      `Chưa xác nhận mọi request/transaction đã kết thúc, KHÔNG dọn fixture. ID đã ghi: ${JSON.stringify(
        Object.fromEntries(Object.entries(registry).map(([key, ids]) => [key, ids.map(String)])),
      )}.`,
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

interface PendingOptions {
  priority?: "HIGH" | "MEDIUM";
  firstResponse?: number;
  resolution?: number;
}

// Tạo ticket PENDING_REVIEW qua API thật, ghi ID vào registry ngay khi response trả về để afterAll dọn đúng.
async function createPending(options: PendingOptions = {}): Promise<{ id: string; ticketId: bigint }> {
  const response = await request(appOn(client))
    .post("/api/v1/tickets")
    .set("Authorization", await tokenOf(fx.customerA.id))
    .send({
      projectCode: fx.projects.ok.code,
      subject: "Không xuất được báo cáo",
      description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
      priority: options.priority ?? "HIGH",
      firstResponseTargetMinutes: options.firstResponse ?? 54,
      resolutionTargetMinutes: options.resolution ?? 480,
    });
  if (response.status === 201) registry.tickets.push(BigInt(response.body.data.id));
  expect(response.status).toBe(201);
  return { id: response.body.data.id, ticketId: BigInt(response.body.data.id) };
}

const acceptAs = async (app: ReturnType<typeof appOn>, userId: bigint, id: string, body: unknown) =>
  request(app)
    .post(`/api/v1/tickets/${id}/accept`)
    .set("Authorization", await tokenOf(userId))
    .send(body as object);

const rejectAs = async (app: ReturnType<typeof appOn>, userId: bigint, id: string, body: unknown) =>
  request(app)
    .post(`/api/v1/tickets/${id}/reject`)
    .set("Authorization", await tokenOf(userId))
    .send(body as object);

const getAs = async (userId: bigint, id: string) =>
  request(appOn(client)).get(`/api/v1/tickets/${id}`).set("Authorization", await tokenOf(userId));

// Trạng thái DB của một ticket, đọc trực tiếp (không qua API).
async function snapshot(ticketId: bigint) {
  const [ticket, review, events, notifications, cycles, claims, assignments] = await Promise.all([
    client.ticket.findUniqueOrThrow({ where: { id: ticketId } }),
    client.ticketIntakeReview.findUniqueOrThrow({ where: { ticketId } }),
    client.ticketEvent.findMany({ where: { ticketId }, orderBy: { id: "asc" } }),
    client.userNotification.findMany({ where: { ticketId }, orderBy: { id: "asc" } }),
    client.ticketSlaCycle.findMany({ where: { ticketId } }),
    client.ticketClaimRequest.count({ where: { ticketId } }),
    client.ticketAssignmentHistory.count({ where: { ticketId } }),
  ]);
  cycles.sort((a, b) => (a.slaType < b.slaType ? -1 : 1));
  return { ticket, review, events, notifications, cycles, claims, assignments };
}

const rowCounts = async () => ({
  tickets: await client.ticket.count(),
  reviews: await client.ticketIntakeReview.count(),
  events: await client.ticketEvent.count(),
  notifications: await client.userNotification.count(),
  slaCycles: await client.ticketSlaCycle.count(),
  claims: await client.ticketClaimRequest.count(),
  assignments: await client.ticketAssignmentHistory.count(),
  messages: await client.ticketMessage.count(),
  slaPauses: await client.ticketSlaPause.count(),
  auditLogs: await client.auditLog.count(),
});

// Đổi policy MEDIUM do chính test này tạo (không đụng policy HIGH dùng chung). Luôn gọi restoreMedium trong finally.
const setMedium = (data: { firstResponseTargetMinutes?: number; resolutionTargetMinutes?: number }) =>
  client.slaPolicy.update({ where: { id: mediumPolicyId }, data });
const restoreMedium = () =>
  setMedium({ firstResponseTargetMinutes: MEDIUM_BASE.first, resolutionTargetMinutes: MEDIUM_BASE.resolution });

// Ticket PENDING_REVIEW chưa bị chạm: không SLA, không quyết định, chỉ có sự kiện tạo, không thông báo.
function expectStillPending(state: Awaited<ReturnType<typeof snapshot>>) {
  expect(state.ticket).toMatchObject({
    intakeStatus: "PENDING_REVIEW",
    processingStatus: null,
    priority: null,
    slaPolicyId: null,
    firstResponseTargetMinutes: null,
    resolutionTargetMinutes: null,
    acceptedAt: null,
    assignedAgentId: null,
  });
  expect(state.review).toMatchObject({ reviewedByUserId: null, reviewedAt: null, adjustmentReason: null, rejectionReason: null });
  expect(state.cycles).toEqual([]);
  expect(state.events.map((event) => event.eventType)).toEqual(["TICKET_CREATED"]);
  expect(state.notifications).toEqual([]);
}

// Nội dung body khi có điều chỉnh, dựng độc lập với sla-decision để test bắt được thay đổi ngoài ý muốn.
const adjustedBody = (id: string, at: Date, lines: string[], reason: string) =>
  [`Ticket #${id} đã được chấp nhận lúc ${iso(at)} kèm điều chỉnh.`, ...lines, `Lý do: ${reason}`].join(" ");

describe("POST /tickets/{id}/accept trên MySQL thật: giữ đề xuất", () => {
  it("PROPOSED còn hợp lệ: ticket, review, hai cycle, event, thông báo đúng giá trị, không audit, claim hay phân công", async () => {
    const { id, ticketId } = await createPending();
    const before = await snapshot(ticketId);
    expectStillPending(before);
    const counts = await rowCounts();

    const response = await acceptAs(appOn(client), fx.admin.id, id, { priority: "HIGH", slaDecision: "PROPOSED" });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.data).toMatchObject({
      id,
      requesterId: String(fx.customerA.id),
      assignedAgentId: null,
      intakeStatus: "ACCEPTED",
      processingStatus: "OPEN",
      priority: "HIGH",
      acceptedAt: iso(NOW),
      review: {
        proposed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
        confirmed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
        reviewedAt: iso(NOW),
        adjustmentReason: null,
        rejectionReason: null,
        reviewedByUserId: String(fx.admin.id),
      },
    });
    expect(response.body.data.sla).toEqual([
      {
        type: "FIRST_RESPONSE",
        status: "ACTIVE",
        targetMinutes: 54,
        startedAt: iso(NOW),
        dueAt: iso(minutesAfter(NOW, 54)),
        completedAt: null,
        breachedAt: null,
      },
      {
        type: "RESOLUTION",
        status: "ACTIVE",
        targetMinutes: 480,
        startedAt: iso(NOW),
        dueAt: iso(minutesAfter(NOW, 480)),
        completedAt: null,
        breachedAt: null,
      },
    ]);

    const after = await snapshot(ticketId);
    // Snapshot chính thức trên ticket, gắn với policy ACTIVE đã đọc trong giao dịch.
    expect(after.ticket).toMatchObject({
      intakeStatus: "ACCEPTED",
      processingStatus: "OPEN",
      priority: "HIGH",
      slaPolicyId: fx.highPolicy.id,
      firstResponseTargetMinutes: 54,
      resolutionTargetMinutes: 480,
      acceptedAt: NOW,
      assignedAgentId: null,
      updatedAt: NOW,
      subject: before.ticket.subject,
      description: before.ticket.description,
      requesterId: fx.customerA.id,
    });
    // Đề xuất gốc (proposed_*) giữ nguyên từng cột, chỉ thêm người duyệt và thời điểm.
    expect(after.review).toMatchObject({
      proposedPriority: before.review.proposedPriority,
      proposedSlaPolicyId: before.review.proposedSlaPolicyId,
      proposedFirstResponseTargetMinutes: before.review.proposedFirstResponseTargetMinutes,
      proposedResolutionTargetMinutes: before.review.proposedResolutionTargetMinutes,
      reviewedByUserId: fx.admin.id,
      reviewedAt: NOW,
      adjustmentReason: null,
      rejectionReason: null,
      createdAt: before.review.createdAt,
    });
    // Đúng hai cycle, chung một mốc bắt đầu.
    expect(after.cycles).toHaveLength(2);
    const [first, resolution] = after.cycles;
    expect(first).toMatchObject({
      slaType: "FIRST_RESPONSE",
      cycleNumber: 1,
      targetMinutes: 54,
      startedAt: NOW,
      dueAt: minutesAfter(NOW, 54),
      status: "ACTIVE",
      completedAt: null,
      breachedAt: null,
      qualifyingMessageId: null,
    });
    expect(resolution).toMatchObject({
      slaType: "RESOLUTION",
      cycleNumber: 1,
      targetMinutes: 480,
      startedAt: NOW,
      dueAt: minutesAfter(NOW, 480),
      status: "ACTIVE",
      completedAt: null,
      breachedAt: null,
      qualifyingMessageId: null,
    });
    // Đúng một event mới: INTAKE_ACCEPTED, hiển thị cho Customer, actor là Admin.
    expect(after.events.map((event) => event.eventType)).toEqual(["TICKET_CREATED", "INTAKE_ACCEPTED"]);
    expect(after.events[1]).toMatchObject({
      actorUserId: fx.admin.id,
      visibility: "CUSTOMER_VISIBLE",
      relatedMessageId: null,
      createdAt: NOW,
      beforeData: { intakeStatus: "PENDING_REVIEW", priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
      afterData: {
        intakeStatus: "ACCEPTED",
        processingStatus: "OPEN",
        priority: "HIGH",
        firstResponseTargetMinutes: 54,
        resolutionTargetMinutes: 480,
        slaPolicyId: String(fx.highPolicy.id),
      },
      metadata: { slaDecision: "PROPOSED", adjustmentReason: null },
    });
    // Đúng một thông báo cho requester.
    expect(after.notifications).toHaveLength(1);
    expect(after.notifications[0]).toMatchObject({
      recipientUserId: fx.customerA.id,
      ticketId,
      eventType: "INTAKE_ACCEPTED",
      title: ACCEPT_TITLE,
      body: `Ticket #${id} đã được chấp nhận lúc ${iso(NOW)}. Priority: HIGH. First Response: 54 phút. Resolution: 480 phút.`,
      readAt: null,
      createdAt: NOW,
    });
    expect(after.notifications[0]!.body).not.toContain(before.ticket.subject);
    // Không audit, claim, phân công, tin nhắn hay khoảng tạm dừng. Số dòng toàn DB chỉ tăng đúng phần của Accept.
    expect([after.claims, after.assignments]).toEqual([0, 0]);
    expect(await rowCounts()).toEqual({
      ...counts,
      events: counts.events + 1,
      notifications: counts.notifications + 1,
      slaCycles: counts.slaCycles + 2,
    });
  });

  it("DEFAULT trùng đúng hai số phút đề xuất: không điều chỉnh. Gửi kèm lý do thì 422 và DB không đổi", async () => {
    const { id, ticketId } = await createPending({ firstResponse: 60, resolution: 480 });
    const before = await snapshot(ticketId);
    const counts = await rowCounts();

    const extra = await acceptAs(appOn(client), fx.admin.id, id, { priority: "HIGH", slaDecision: "DEFAULT", adjustmentReason: REASON });
    expect(extra.status).toBe(422);
    expect(extra.body.error.details).toEqual([{ field: "adjustmentReason", message: expect.any(String) }]);
    expect(await snapshot(ticketId)).toEqual(before);
    expect(await rowCounts()).toEqual(counts);

    const response = await acceptAs(appOn(client), fx.admin.id, id, { priority: "HIGH", slaDecision: "DEFAULT" });
    expect(response.status).toBe(200);
    const after = await snapshot(ticketId);
    expect(after.review).toMatchObject({ adjustmentReason: null, proposedFirstResponseTargetMinutes: 60 });
    expect(after.ticket).toMatchObject({ firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480, slaPolicyId: fx.highPolicy.id });
    expect(after.events.map((event) => event.eventType)).toEqual(["TICKET_CREATED", "INTAKE_ACCEPTED"]);
  });
});

describe("POST /tickets/{id}/accept trên MySQL thật: điều chỉnh và fallback", () => {
  it("DEFAULT khác đề xuất: INTAKE_ADJUSTED, lý do ở review, event và thông báo; thông báo không có tên, email hay ID Admin (D7)", async () => {
    const { id, ticketId } = await createPending();

    const response = await acceptAs(appOn(client), fx.admin.id, id, {
      priority: "HIGH",
      slaDecision: "DEFAULT",
      adjustmentReason: `  ${REASON} `,
    });

    expect(response.status).toBe(200);
    expect(response.body.data.review).toMatchObject({
      proposed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
      confirmed: { priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
      adjustmentReason: REASON,
    });

    const after = await snapshot(ticketId);
    expect(after.review).toMatchObject({
      proposedFirstResponseTargetMinutes: 54,
      proposedResolutionTargetMinutes: 480,
      adjustmentReason: REASON,
    });
    expect(after.cycles.map((cycle) => [cycle.slaType, cycle.targetMinutes, cycle.dueAt])).toEqual([
      ["FIRST_RESPONSE", 60, minutesAfter(NOW, 60)],
      ["RESOLUTION", 480, minutesAfter(NOW, 480)],
    ]);
    expect(after.events.map((event) => event.eventType)).toEqual(["TICKET_CREATED", "INTAKE_ADJUSTED"]);
    expect(after.events[1]).toMatchObject({
      beforeData: { intakeStatus: "PENDING_REVIEW", priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
      afterData: { intakeStatus: "ACCEPTED", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
      metadata: { slaDecision: "DEFAULT", adjustmentReason: REASON },
    });

    expect(after.notifications).toHaveLength(1);
    const [notification] = after.notifications;
    expect(notification).toMatchObject({ recipientUserId: fx.customerA.id, eventType: "INTAKE_ADJUSTED", title: ADJUSTED_TITLE });
    expect(notification!.body).toBe(
      adjustedBody(
        id,
        NOW,
        [
          "Priority: đề xuất HIGH, chính thức HIGH.",
          "First Response: đề xuất 54 phút, chính thức 60 phút.",
          "Resolution: đề xuất 480 phút, chính thức 480 phút.",
        ],
        REASON,
      ),
    );
    expect(notification!.payload).toEqual({
      slaDecision: "DEFAULT",
      slaPolicyId: String(fx.highPolicy.id),
      proposed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
      confirmed: { priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
      adjustmentReason: REASON,
      decidedAt: iso(NOW),
    });
    // D7: body và tiêu đề không chứa tên hiển thị hay email của Admin. Payload không có khóa nào về Admin.
    const visible = `${notification!.title} ${notification!.body}`;
    expect(visible).not.toContain("G6 admin");
    expect(visible).not.toContain(adminEmail);
    expect(JSON.stringify(notification!.payload)).not.toMatch(/admin|reviewedBy|actor/i);
  });

  it("policy đổi sau khi Customer gửi: chỉ một mốc hết hợp lệ vẫn thay CẢ cặp bằng mặc định hiện hành, cần lý do", async () => {
    // Đề xuất 80 (−20% của 100) và 400. Sau đó Resolution mặc định đổi 400 → 800: 400 ngoài 640..960 nên hết hợp lệ,
    // còn 80 vẫn thuộc 80..120 nhưng cũng bị thay vì cả cặp theo mặc định.
    const { id, ticketId } = await createPending({ priority: "MEDIUM", firstResponse: 80, resolution: 400 });
    try {
      await setMedium({ resolutionTargetMinutes: 800 });
      const before = await snapshot(ticketId);
      const counts = await rowCounts();

      const missingReason = await acceptAs(appOn(client), fx.admin.id, id, { priority: "MEDIUM", slaDecision: "PROPOSED" });
      expect(missingReason.status).toBe(422);
      expect(missingReason.body.error.details).toEqual([{ field: "adjustmentReason", message: expect.any(String) }]);
      expect(await snapshot(ticketId)).toEqual(before);
      expect(await rowCounts()).toEqual(counts);

      const response = await acceptAs(appOn(client), fx.admin.id, id, {
        priority: "MEDIUM",
        slaDecision: "PROPOSED",
        adjustmentReason: REASON,
      });
      expect(response.status).toBe(200);
      expect(response.body.data.review.confirmed).toEqual({ priority: "MEDIUM", firstResponseTargetMinutes: 100, resolutionTargetMinutes: 800 });

      const after = await snapshot(ticketId);
      expect(after.ticket).toMatchObject({ slaPolicyId: mediumPolicyId, firstResponseTargetMinutes: 100, resolutionTargetMinutes: 800 });
      expect(after.review).toMatchObject({ proposedFirstResponseTargetMinutes: 80, proposedResolutionTargetMinutes: 400 });
      expect(after.cycles.map((cycle) => cycle.targetMinutes)).toEqual([100, 800]);
      expect(after.events.map((event) => event.eventType)).toEqual(["TICKET_CREATED", "INTAKE_ADJUSTED"]);
      expect(after.notifications[0]!.body).toContain("First Response: đề xuất 80 phút, chính thức 100 phút.");
      expect(after.notifications[0]!.body).toContain("Resolution: đề xuất 400 phút, chính thức 800 phút.");
    } finally {
      await restoreMedium();
    }
  });

  it("đổi Priority: dùng cặp mặc định và gắn policy của Priority cuối, đề xuất gốc vẫn trỏ policy cũ", async () => {
    const { id, ticketId } = await createPending();

    const response = await acceptAs(appOn(client), fx.admin.id, id, {
      priority: "MEDIUM",
      slaDecision: "PROPOSED",
      adjustmentReason: REASON,
    });

    expect(response.status).toBe(200);
    const after = await snapshot(ticketId);
    expect(after.ticket).toMatchObject({
      priority: "MEDIUM",
      slaPolicyId: mediumPolicyId,
      firstResponseTargetMinutes: MEDIUM_BASE.first,
      resolutionTargetMinutes: MEDIUM_BASE.resolution,
    });
    expect(after.review).toMatchObject({
      proposedPriority: "HIGH",
      proposedSlaPolicyId: fx.highPolicy.id,
      proposedFirstResponseTargetMinutes: 54,
      adjustmentReason: REASON,
    });
    expect(after.notifications[0]!.body).toContain("Priority: đề xuất HIGH, chính thức MEDIUM.");
  });

  it("điều chỉnh mà thiếu lý do, hoặc không điều chỉnh mà có lý do: 422 tại adjustmentReason và DB không đổi", async () => {
    const { id, ticketId } = await createPending();
    const before = await snapshot(ticketId);
    const counts = await rowCounts();

    for (const body of [
      { priority: "HIGH", slaDecision: "DEFAULT" },
      { priority: "HIGH", slaDecision: "PROPOSED", adjustmentReason: REASON },
    ]) {
      const response = await acceptAs(appOn(client), fx.admin.id, id, body);
      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
      expect(response.body.error.details).toEqual([{ field: "adjustmentReason", message: expect.any(String) }]);
    }
    expect(await snapshot(ticketId)).toEqual(before);
    expect(await rowCounts()).toEqual(counts);
  });
});

describe("POST /tickets/{id}/accept trên MySQL thật: thiếu policy và giới hạn dueAt", () => {
  it("Priority cuối chưa có policy ACTIVE: 422 tại priority, ticket vẫn PENDING_REVIEW, sau đó Accept hợp lệ vẫn thành công", async () => {
    const { id, ticketId } = await createPending();
    const before = await snapshot(ticketId);
    const counts = await rowCounts();

    const response = await acceptAs(appOn(client), fx.admin.id, id, {
      priority: "URGENT",
      slaDecision: "DEFAULT",
      adjustmentReason: REASON,
    });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.body.error.details).toEqual([{ field: "priority", message: expect.any(String) }]);
    expectStillPending(await snapshot(ticketId));
    expect(await snapshot(ticketId)).toEqual(before);
    expect(await rowCounts()).toEqual(counts);

    const retry = await acceptAs(appOn(client), fx.admin.id, id, { priority: "HIGH", slaDecision: "PROPOSED" });
    expect(retry.status).toBe(200);
  });

  it("hạn vượt giới hạn DATETIME(3) một phút: 422 tại priority, không ghi gì. Đúng giới hạn: 200 và dueAt đọc lại đúng", async () => {
    const exactMinutes = Math.floor((MAX_DUE_AT.getTime() - NOW.getTime()) / 60_000);
    const { id, ticketId } = await createPending({ priority: "MEDIUM", firstResponse: 80, resolution: 400 });
    try {
      await setMedium({ resolutionTargetMinutes: exactMinutes + 1 });
      const before = await snapshot(ticketId);
      const counts = await rowCounts();

      const over = await acceptAs(appOn(client), fx.admin.id, id, { priority: "MEDIUM", slaDecision: "DEFAULT", adjustmentReason: REASON });
      expect(over.status).toBe(422);
      expect(over.body.error.details).toEqual([{ field: "priority", message: expect.any(String) }]);
      expect(await snapshot(ticketId)).toEqual(before);
      expect(await rowCounts()).toEqual(counts);

      await setMedium({ resolutionTargetMinutes: exactMinutes });
      const exact = await acceptAs(appOn(client), fx.admin.id, id, { priority: "MEDIUM", slaDecision: "DEFAULT", adjustmentReason: REASON });
      expect(exact.status).toBe(200);
      const after = await snapshot(ticketId);
      const resolution = after.cycles.find((cycle) => cycle.slaType === "RESOLUTION")!;
      expect(resolution.targetMinutes).toBe(exactMinutes);
      expect(resolution.dueAt).toEqual(minutesAfter(NOW, exactMinutes));
      expect(resolution.dueAt.getTime()).toBeLessThanOrEqual(MAX_DUE_AT.getTime());
    } finally {
      await restoreMedium();
    }
  });
});

describe("POST /tickets/{id}/accept trên MySQL thật: quyền, input, projection", () => {
  it("Customer sở hữu thấy giá trị chính thức, lý do và SLA nhưng không thấy trường vận hành; Customer khác nhận 404; Agent đọc như ứng viên; Admin thấy đủ", async () => {
    const { id } = await createPending();
    expect(
      (await acceptAs(appOn(client), fx.admin.id, id, { priority: "HIGH", slaDecision: "DEFAULT", adjustmentReason: REASON })).status,
    ).toBe(200);

    const owner = await getAs(fx.customerA.id, id);
    expect(owner.status).toBe(200);
    expect(owner.body.data).toMatchObject({
      intakeStatus: "ACCEPTED",
      processingStatus: "OPEN",
      priority: "HIGH",
      acceptedAt: iso(NOW),
      review: {
        proposed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
        confirmed: { priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
        reviewedAt: iso(NOW),
        adjustmentReason: REASON,
        rejectionReason: null,
      },
    });
    expect(owner.body.data.sla).toHaveLength(2);
    expect(owner.body.data).not.toHaveProperty("requesterId");
    expect(owner.body.data).not.toHaveProperty("assignedAgentId");
    expect(owner.body.data.review).not.toHaveProperty("reviewedByUserId");

    expect((await getAs(fx.customerB.id, id)).status).toBe(404);

    // Vừa Accept nên ticket là ACCEPTED/OPEN và chưa giao: Agent đọc được như ứng viên (TicketCandidate, đúng 6 trường).
    // Quyền đọc đầy đủ của Agent được kiểm ở ticket-agent-read-api.test.ts.
    const agent = await getAs(fx.agent.id, id);
    expect(agent.status).toBe(200);
    expect(agent.body).toEqual({
      data: {
        id,
        subject: "Không xuất được báo cáo",
        description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
        priority: "HIGH",
        processingStatus: "OPEN",
        relation: "CANDIDATE",
      },
    });

    const admin = await getAs(fx.admin.id, id);
    expect(admin.status).toBe(200);
    expect(admin.body.data).toMatchObject({
      requesterId: String(fx.customerA.id),
      assignedAgentId: null,
      review: { reviewedByUserId: String(fx.admin.id) },
    });
  });

  it("sai vai trò: 403. ID hoặc body sai: 400 hoặc 422. Không tồn tại: 404. DB không đổi", async () => {
    const { id, ticketId } = await createPending();
    const before = await snapshot(ticketId);
    const counts = await rowCounts();
    const valid = { priority: "HIGH", slaDecision: "PROPOSED" };
    const app = appOn(client);

    for (const userId of [fx.customerA.id, fx.customerB.id, fx.agent.id]) {
      const response = await acceptAs(app, userId, id, valid);
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("FORBIDDEN");
    }
    expect((await acceptAs(app, fx.admin.id, "abc", valid)).status).toBe(400);
    expect((await acceptAs(app, fx.admin.id, "0", valid)).status).toBe(400);
    for (const bad of [
      {},
      { priority: "HIGH" },
      { slaDecision: "PROPOSED" },
      { priority: "CRITICAL", slaDecision: "PROPOSED" },
      { ...valid, adjustmentReason: "   " },
      { ...valid, adjustmentReason: "a".repeat(4001) },
      { ...valid, intakeStatus: "ACCEPTED" },
    ]) {
      const response = await acceptAs(app, fx.admin.id, id, bad);
      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
    }
    const missing = await acceptAs(app, fx.admin.id, MAX_ID, valid);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("NOT_FOUND");

    expect(await snapshot(ticketId)).toEqual(before);
    expect(await rowCounts()).toEqual(counts);
  });

  it("Accept lần hai và Reject sau Accept: 409, mọi bản ghi giữ nguyên. Accept sau Reject: 409", async () => {
    const accepted = await createPending();
    expect((await acceptAs(appOn(client), fx.admin.id, accepted.id, { priority: "HIGH", slaDecision: "PROPOSED" })).status).toBe(200);
    const afterAccept = await snapshot(accepted.ticketId);
    const counts = await rowCounts();

    const again = await acceptAs(appOn(client), fx.admin.id, accepted.id, { priority: "HIGH", slaDecision: "DEFAULT", adjustmentReason: REASON });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("STATE_CONFLICT");
    const rejectAfter = await rejectAs(appOn(client), fx.admin.id, accepted.id, { rejectionReason: REJECT_REASON });
    expect(rejectAfter.status).toBe(409);
    expect(rejectAfter.body.error.code).toBe("STATE_CONFLICT");
    expect(await snapshot(accepted.ticketId)).toEqual(afterAccept);
    expect(await rowCounts()).toEqual(counts);

    const rejected = await createPending();
    expect((await rejectAs(appOn(client), fx.admin.id, rejected.id, { rejectionReason: REJECT_REASON })).status).toBe(200);
    const afterReject = await snapshot(rejected.ticketId);
    const countsAfterReject = await rowCounts();

    // Body thiếu lý do và Priority không có policy: nếu trạng thái không được xét trước sẽ ra 422 thay vì 409.
    const acceptAfter = await acceptAs(appOn(client), fx.admin.id, rejected.id, { priority: "URGENT", slaDecision: "DEFAULT" });
    expect(acceptAfter.status).toBe(409);
    expect(acceptAfter.body.error.code).toBe("STATE_CONFLICT");
    expect(await snapshot(rejected.ticketId)).toEqual(afterReject);
    expect(await rowCounts()).toEqual(countsAfterReject);
  });
});

// ---- Rollback ----

class InjectedFailure extends Error {
  override name = "InjectedFailure";
}

interface FailPoint {
  name: "ticketIntakeReview.update" | "ticketSlaCycle.create" | "ticketEvent.create" | "userNotification.create";
  // Lần gọi thứ mấy của `name` thì bị ép lỗi (1 = lần đầu).
  nth: number;
}

// Proxy chỉ có trong test: mọi lần ghi của Accept chạy THẬT trong $transaction và được ghi vào trace;
// riêng lần gọi failOn bị ép ném lỗi ngay khi gọi (chưa ghi dòng nào cho lần gọi đó).
function tracingClient(db: PrismaClient, trace: string[], failOn: FailPoint): PrismaClient {
  const watched: Record<string, string[]> = {
    ticket: ["updateMany"],
    ticketIntakeReview: ["update"],
    ticketSlaCycle: ["create"],
    ticketEvent: ["create"],
    userNotification: ["create"],
  };
  const seen = new Map<string, number>();
  const wrapTx = (tx: Prisma.TransactionClient): Prisma.TransactionClient =>
    new Proxy(tx, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (prop === "$queryRaw") {
          return (...args: unknown[]) => {
            trace.push("$queryRaw");
            return Reflect.apply(value as (...a: unknown[]) => unknown, target, args);
          };
        }
        const methods = typeof prop === "string" ? watched[prop] : undefined;
        if (!methods) return value;
        return new Proxy(value, {
          get(model, method) {
            if (typeof method !== "string" || !methods.includes(method)) return Reflect.get(model, method, model);
            const name = `${String(prop)}.${method}`;
            return async (args: unknown) => {
              trace.push(name);
              const count = (seen.get(name) ?? 0) + 1;
              seen.set(name, count);
              if (name === failOn.name && count === failOn.nth) throw new InjectedFailure(`Ngắt có chủ đích tại ${name}.`);
              return (model as Record<string, (a: unknown) => Promise<unknown>>)[method]!(args);
            };
          },
        });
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

describe("rollback khi một lần ghi bắt buộc của accept thất bại", () => {
  const upToReview = ["$queryRaw", "ticket.updateMany", "ticketIntakeReview.update"];
  const cases: { failOn: FailPoint; expectedTrace: string[] }[] = [
    { failOn: { name: "ticketIntakeReview.update", nth: 1 }, expectedTrace: upToReview },
    {
      // Cycle đầu đã ghi thật trong giao dịch; cycle thứ hai lỗi nên cả cycle đầu cũng phải biến mất.
      failOn: { name: "ticketSlaCycle.create", nth: 2 },
      expectedTrace: [...upToReview, "ticketSlaCycle.create", "ticketSlaCycle.create"],
    },
    {
      failOn: { name: "ticketEvent.create", nth: 1 },
      expectedTrace: [...upToReview, "ticketSlaCycle.create", "ticketSlaCycle.create", "ticketEvent.create"],
    },
    {
      failOn: { name: "userNotification.create", nth: 1 },
      expectedTrace: [
        ...upToReview,
        "ticketSlaCycle.create",
        "ticketSlaCycle.create",
        "ticketEvent.create",
        "userNotification.create",
      ],
    },
  ];

  it.each(cases)(
    "lỗi tại $failOn.name (lần $failOn.nth): toàn bộ nhóm bị rollback (kiểm TRƯỚC khi dọn), sau đó Accept hợp lệ vẫn thành công",
    async ({ failOn, expectedTrace }) => {
      const { id, ticketId } = await createPending();
      const before = await snapshot(ticketId);
      const counts = await rowCounts();
      const trace: string[] = [];
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const response = await acceptAs(appOn(tracingClient(client, trace, failOn)), fx.admin.id, id, {
          priority: "HIGH",
          slaDecision: "PROPOSED",
        });

        // 1. Các lần ghi trước điểm lỗi đã chạy thật, điểm lỗi là lần gọi cuối.
        expect(trace).toEqual(expectedTrace);

        // 2. Phản hồi lỗi chung, không lộ chi tiết ngắt, không có dữ liệu thành công.
        expect(response.status).toBe(500);
        expect(response.body.error).toMatchObject({ code: "INTERNAL_ERROR", requestId: expect.any(String) });
        expect(response.body.data).toBeUndefined();
        expect(response.text).not.toContain("Ngắt có chủ đích");
        expect(logged).toHaveBeenCalled();

        // 3. Rollback: ticket còn PENDING_REVIEW nguyên vẹn, không cycle, event hay thông báo mới.
        const after = await snapshot(ticketId);
        expectStillPending(after);
        expect(after).toEqual(before);
        expect(await rowCounts()).toEqual(counts);

        // 4. Ticket vẫn duyệt được: không còn khóa hay trạng thái nửa chừng.
        const retry = await acceptAs(appOn(client), fx.admin.id, id, { priority: "HIGH", slaDecision: "PROPOSED" });
        expect(retry.status).toBe(200);
        const done = await snapshot(ticketId);
        expect(done.ticket.intakeStatus).toBe("ACCEPTED");
        expect(done.cycles).toHaveLength(2);
        expect(done.events.map((event) => event.eventType)).toEqual(["TICKET_CREATED", "INTAKE_ACCEPTED"]);
        expect(done.notifications).toHaveLength(1);
      } finally {
        logged.mockRestore();
      }
    },
  );
});

// ---- Accept đối đầu Reject qua hai kết nối độc lập ----

const WAIT_BUDGET_MS = 15_000;
// Giao dịch giữ khóa sống lâu hơn mặc định 5 giây của Prisma, nhưng vẫn hữu hạn.
const HELD_TX_TIMEOUT_MS = 40_000;
const SETTLE_BUDGET_MS = 30_000;
// MySQL: ER_LOCK_NOWAIT, "Statement aborted because lock(s) could not be acquired immediately".
const LOCK_NOWAIT = "3572";

// Quá hạn chỉ làm Promise.race từ chối. Nó KHÔNG hủy request hay transaction đang chạy phía sau.
const withDeadline = async <T>(promise: Promise<T>, what: string, ms = WAIT_BUDGET_MS): Promise<T> => {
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

// Chờ mọi request đã khởi chạy kết thúc. Hết hạn nghĩa là KHÔNG biết transaction đã kết thúc chưa: đánh dấu không an
// toàn để dọn, không đóng client phụ, và làm hỏng test thay vì đi tiếp.
async function settleAll(started: Promise<unknown>[]): Promise<void> {
  try {
    await withDeadline(Promise.allSettled(started), "mọi request đã khởi chạy kết thúc", SETTLE_BUDGET_MS);
  } catch (error) {
    unsafeToClean = true;
    throw error;
  }
}

// Bằng chứng giao dịch đã kết thúc là khóa hàng đã được nhả, không phải việc promise HTTP đã settle.
async function assertRowUnlocked(probeDb: PrismaClient, ticketId: bigint): Promise<void> {
  try {
    await probeDb.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM tickets WHERE id = ${ticketId} FOR UPDATE NOWAIT`;
      },
      { timeout: 10_000 },
    );
  } catch (error) {
    unsafeToClean = true;
    throw new Error(
      `Dòng ticket ${ticketId} vẫn bị khóa sau khi request kết thúc, giao dịch có thể chưa kết thúc: ${
        error instanceof Error ? error.name : "lỗi không rõ"
      }.`,
    );
  }
}

interface StatementHooks {
  // Gọi ngay trước khi câu lệnh được phát đi (chưa chắc MySQL đã nhận câu lệnh).
  before?: () => void;
  // Được await sau khi câu lệnh thật đã xong, nghĩa là giao dịch đang giữ khóa hàng.
  after?: () => Promise<void>;
}

interface RaceHooks {
  // Câu SELECT ... FOR UPDATE của Accept ($queryRaw).
  lock?: StatementHooks;
  // Câu ticket.updateMany có điều kiện của Reject.
  update?: StatementHooks;
}

// Proxy chỉ có trong test, bọc hai câu lệnh giành khóa hàng ticket bằng hook.
function hookedClient(db: PrismaClient, hooks: RaceHooks): PrismaClient {
  const wrapTx = (tx: Prisma.TransactionClient): Prisma.TransactionClient =>
    new Proxy(tx, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (prop === "$queryRaw" && hooks.lock) {
          const lock = hooks.lock;
          return async (...args: unknown[]) => {
            lock.before?.();
            const result = await Reflect.apply(value as (...a: unknown[]) => unknown, target, args);
            await lock.after?.();
            return result;
          };
        }
        if (prop === "ticket" && hooks.update) {
          const update = hooks.update;
          return new Proxy(value, {
            get(model, method) {
              if (method !== "updateMany") return Reflect.get(model, method, model);
              return async (args: Parameters<typeof model.updateMany>[0]) => {
                update.before?.();
                const result = await model.updateMany(args);
                await update.after?.();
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
          target.$transaction((tx) => run(wrapTx(tx)), { timeout: HELD_TX_TIMEOUT_MS, ...options } as never);
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function expectAcceptWon(ticketId: bigint) {
  const after = await snapshot(ticketId);
  expect(after.ticket).toMatchObject({ intakeStatus: "ACCEPTED", processingStatus: "OPEN", priority: "HIGH" });
  expect(after.review).toMatchObject({ reviewedByUserId: fx.admin.id, rejectionReason: null });
  expect(after.cycles).toHaveLength(2);
  expect(after.events.map((event) => event.eventType)).toEqual(["TICKET_CREATED", "INTAKE_ACCEPTED"]);
  expect(after.notifications).toHaveLength(1);
  expect(after.notifications[0]).toMatchObject({ eventType: "INTAKE_ACCEPTED", recipientUserId: fx.customerA.id });
  expect(after.notifications[0]!.body).not.toContain(REJECT_REASON);
  expect([after.claims, after.assignments]).toEqual([0, 0]);
}

async function expectRejectWon(ticketId: bigint) {
  const after = await snapshot(ticketId);
  expect(after.ticket).toMatchObject({
    intakeStatus: "REJECTED",
    processingStatus: null,
    priority: null,
    slaPolicyId: null,
    acceptedAt: null,
  });
  expect(after.review).toMatchObject({ reviewedByUserId: fx.admin.id, rejectionReason: REJECT_REASON, adjustmentReason: null });
  expect(after.cycles).toEqual([]);
  expect(after.events.map((event) => event.eventType)).toEqual(["TICKET_CREATED", "INTAKE_REJECTED"]);
  expect(after.notifications).toHaveLength(1);
  expect(after.notifications[0]).toMatchObject({ eventType: "INTAKE_REJECTED", recipientUserId: fx.customerA.id });
  expect(after.notifications[0]!.body).toContain(REJECT_REASON);
  expect([after.claims, after.assignments]).toEqual([0, 0]);
}

type Holder = "ACCEPT" | "REJECT";

// holder: bên giữ khóa trước (request 1, kết nối chính). Bên còn lại là request 2 trên kết nối riêng.
async function raceScenario(holder: Holder): Promise<void> {
  // Kết nối 1 là kết nối chính, kết nối 2 và 3 tạo riêng cho ca này và chỉ đóng sau khi mọi request đã kết thúc.
  const secondDb = (await connectTestDatabase()).client;
  let probeDb: PrismaClient | undefined;
  const { id, ticketId } = await createPending();

  const secondLabel = holder === "ACCEPT" ? "req2-at-update" : "req2-at-lock";
  // Thứ tự các mốc, dùng để kiểm quan hệ trước/sau thay cho sleep.
  const order: string[] = [];
  const mark = (event: string) => order.push(event);

  let markHeld!: () => void;
  let release!: () => void;
  let markSecondAtStatement!: () => void;
  const held = new Promise<void>((resolve) => (markHeld = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  const secondAtStatement = new Promise<void>((resolve) => (markSecondAtStatement = resolve));

  const started: Promise<request.Response>[] = [];
  let first: Promise<request.Response> | undefined;
  let second: Promise<request.Response> | undefined;
  let probeCode: string | undefined;
  let cleanExit = false;

  const hold: StatementHooks = {
    after: async () => {
      mark("tx1-held");
      markHeld();
      await withDeadline(released, "cổng nhả giao dịch đầu", HELD_TX_TIMEOUT_MS - 5_000);
    },
  };
  const secondProbe: StatementHooks = {
    before: () => {
      mark(secondLabel);
      markSecondAtStatement();
    },
  };

  try {
    probeDb = (await connectTestDatabase()).client;

    // Request 1: sau câu lệnh giành khóa thật, giữ giao dịch tại cổng cho tới khi test nhả.
    const firstApp = appOn(hookedClient(client, holder === "ACCEPT" ? { lock: hold } : { update: hold }));
    first =
      holder === "ACCEPT"
        ? acceptAs(firstApp, fx.admin.id, id, { priority: "HIGH", slaDecision: "PROPOSED" })
        : rejectAs(firstApp, fx.admin.id, id, { rejectionReason: REJECT_REASON });
    started.push(first);
    await withDeadline(held, "giao dịch đầu giữ khóa hàng");

    // Kết nối 3: NOWAIT phải bị từ chối với 3572 vì dòng ticket đang bị giao dịch đầu khóa.
    // Giao dịch quan sát tự kết thúc (commit) khi callback trả về, trước khi test đi tiếp.
    const probe = await probeDb.$transaction(
      async (tx) => rejectedByMysql(tx.$queryRaw`SELECT id FROM tickets WHERE id = ${ticketId} FOR UPDATE NOWAIT`),
      { timeout: 10_000 },
    );
    probeCode = probe.code;
    mark("probe-nowait-rejected");
    expect(probe.code, probe.message).toBe(LOCK_NOWAIT);

    // Request 2: phát tín hiệu ngay trước khi gọi câu lệnh giành khóa. Tín hiệu này không xác nhận LOCK WAIT.
    const secondApp = appOn(hookedClient(secondDb, holder === "ACCEPT" ? { update: secondProbe } : { lock: secondProbe }));
    second = (
      holder === "ACCEPT"
        ? rejectAs(secondApp, fx.admin.id, id, { rejectionReason: REJECT_REASON })
        : acceptAs(secondApp, fx.admin.id, id, { priority: "HIGH", slaDecision: "PROPOSED" })
    ).then((response) => {
      mark("req2-settled");
      return response;
    });
    started.push(second);
    await withDeadline(secondAtStatement, "request hai tới bước giành khóa");
    cleanExit = true;
  } finally {
    // Luôn nhả cổng, kể cả khi thăm dò hoặc assertion lỗi.
    mark("release");
    release();
    // Chờ mọi request đã khởi chạy kết thúc. Hết hạn thì đánh dấu không an toàn và KHÔNG đóng client phụ.
    await settleAll(started);
    // Promise đã settle chưa đủ: xác nhận khóa hàng đã được nhả bằng NOWAIT thành công.
    if (probeDb) await assertRowUnlocked(probeDb, ticketId);
    // Chỉ ngắt các client riêng sau khi hai bước trên đạt.
    await Promise.allSettled([secondDb.$disconnect(), probeDb?.$disconnect()]);
  }
  expect(cleanExit).toBe(true);

  // Từ đây mọi request đã kết thúc và khóa đã nhả. Kết quả HTTP:
  const [firstResponse, secondResponse] = await Promise.all([first!, second!]);
  expect(firstResponse.status).toBe(200);
  expect(secondResponse.status).toBe(409);
  expect(secondResponse.body.error.code).toBe("STATE_CONFLICT");

  // Quan hệ trước/sau: khóa đã giữ trước khi thăm dò, thăm dò trước khi request hai tới bước giành khóa,
  // và request hai chỉ được trả lời sau khi khóa được nhả.
  expect(probeCode).toBe(LOCK_NOWAIT);
  expect(order).toEqual(["tx1-held", "probe-nowait-rejected", secondLabel, "release", "req2-settled"]);

  // Bằng chứng kết quả: đúng một quyết định commit, của giao dịch giữ khóa, bản ghi phụ khớp bên thắng.
  if (holder === "ACCEPT") await expectAcceptWon(ticketId);
  else await expectRejectWon(ticketId);
}

describe("Accept và Reject cạnh tranh trên cùng ticket qua hai kết nối độc lập", () => {
  it("Accept giữ khóa trước (NOWAIT báo 3572), Reject tới bước cập nhật rồi chỉ trả lời sau khi nhả khóa: 200 và 409, một quyết định", async () => {
    await raceScenario("ACCEPT");
  });

  it("Reject giữ khóa trước (NOWAIT báo 3572), Accept tới bước khóa rồi chỉ trả lời sau khi nhả khóa: 200 và 409, một quyết định", async () => {
    await raceScenario("REJECT");
  });
});
