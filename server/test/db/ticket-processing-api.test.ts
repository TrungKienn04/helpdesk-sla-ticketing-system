// Mức kiểm: API trong tiến trình (supertest + createApp thật) chạy trên MySQL thật, đích helpdesk_test.
// Phạm vi: Agent start, wait-for-customer, resume, resolve (docs/05 #16 đến #19, docs/04 mục 8.7 đến 8.9, 8.11).
// TRẠNG THÁI: file này mới được VIẾT và chỉ qua typecheck. CHƯA từng chạy trên MySQL; chưa có bằng chứng DB nào từ nó.
// Fixture và ticket được COMMIT thật rồi dọn theo ID đã ghi (xem ticket-fixtures.ts). Không có đường xóa theo tiền tố:
// DB không sạch thì beforeAll dừng và không xóa gì. ticket-fixtures.ts chưa biết ticket_messages và ticket_sla_pauses,
// nên afterAll của file này tự xóa hai bảng đó (và gỡ tham chiếu tới tin nhắn) theo ID ticket đã ghi, ngay trước khi gọi
// cleanupFixtures. Không dùng inRollback vì API tự mở transaction và ca đồng thời cần commit thật.
//
// Giới hạn bằng chứng của các ca hai request đồng thời:
// - Dùng hai PrismaClient độc lập (hai pool). Test KHÔNG chứng minh request thua đã vào LOCK WAIT, không chứng minh thứ tự khóa
//   hay việc không có deadlock trong mọi tổ hợp. Kết luận chỉ về kết quả commit và các bản ghi phụ khớp bên thắng.
// - Mốc thời gian do app inject (now) để kiểm trước, đúng và sau hạn; đồng hồ MySQL không tham gia.
// - Chưa chạy qua UI hay npm start.
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createSlaRepository } from "../../src/modules/sla/sla.repository.js";
import { type TicketRepository, createTicketRepository } from "../../src/modules/tickets/ticket.repository.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { connectTestDatabase } from "./helpers.js";
import {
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
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const after = (ms: number) => new Date(NOW.getTime() + ms);
// Policy HIGH của fixture: First Response đề xuất 54 phút, Resolution 480 phút (createAccepted dùng PROPOSED).
const FIRST_RESPONSE_DUE = after(54 * MINUTE_MS);
const RESOLUTION_DUE = after(480 * MINUTE_MS);
const INTERNAL_ERROR_DETAIL = "Lỗi ghi giả lập chứa chi tiết nội bộ.";
const INFO_TITLE = "Yêu cầu hỗ trợ cần bổ sung thông tin";
const WAIT_MESSAGE = "LOI-NHAN-CONG-KHAI: bạn gửi giúp tên báo cáo cần xuất.";
const SUMMARY = "Đã sửa lỗi xuất báo cáo.";

let client: PrismaClient;
let fx: Fixtures;
let baseline: Record<string, number> | undefined;
const registry: Registry = emptyRegistry();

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
});

afterAll(async () => {
  try {
    // Thứ tự khóa ngoại: khoảng chờ → sự kiện → gỡ tham chiếu từ chu kỳ → tin nhắn. Chỉ theo ticket đã ghi trong registry.
    const ticketIds = registry.tickets;
    await client.ticketSlaPause.deleteMany({ where: { slaCycle: { ticketId: { in: ticketIds } } } });
    await client.ticketEvent.deleteMany({ where: { ticketId: { in: ticketIds } } });
    await client.ticketSlaCycle.updateMany({ where: { ticketId: { in: ticketIds } }, data: { qualifyingMessageId: null } });
    await client.userNotification.deleteMany({ where: { ticketId: { in: ticketIds } } });
    await client.ticketMessage.deleteMany({ where: { ticketId: { in: ticketIds } } });

    const report = await cleanupFixtures(client, registry);
    const leftovers = Object.entries(report.residual).filter(([, count]) => count > 0);
    if (report.failures.length > 0 || leftovers.length > 0) {
      throw new Error(
        `Dọn fixture chưa sạch. Lỗi: [${report.failures.join("; ")}]. Còn sót theo ID đã ghi: ${JSON.stringify(report.residual)}.`,
      );
    }
    if (baseline) {
      const afterRun = await tableCounts(client);
      const diff = Object.entries(baseline).filter(([table, count]) => afterRun[table] !== count);
      if (diff.length > 0) {
        throw new Error(
          `Số dòng sau dọn khác trước khi chạy: ${diff.map(([table, count]) => `${table} ${count} → ${afterRun[table]}`).join("; ")}.`,
        );
      }
    }
  } finally {
    await client?.$disconnect();
  }
});

// Mỗi request chạy với đồng hồ cố định `when`; token ký đúng mốc đó để không hết hạn.
const appAt = (when: Date, db: PrismaClient = client, ticketRepository?: TicketRepository) =>
  createApp({
    authConfig: config,
    authRepository: createAuthRepository(db),
    slaRepository: createSlaRepository(db),
    ticketRepository: ticketRepository ?? createTicketRepository(db),
    now: () => when,
  });

const tokenAt = async (userId: bigint, when: Date) =>
  `Bearer ${await signAccessToken({ userId: String(userId), authVersion: 0 }, config, when)}`;

async function act(
  userId: bigint,
  ticketId: string,
  action: string,
  when: Date,
  body?: object,
  options: { db?: PrismaClient; repository?: TicketRepository } = {},
) {
  const call = request(appAt(when, options.db ?? client, options.repository))
    .post(`/api/v1/tickets/${ticketId}/${action}`)
    .set("Authorization", await tokenAt(userId, when));
  return body === undefined ? call : call.send(body);
}

// Customer gửi ticket → Admin accept (PROPOSED) → ghi ID vào registry ngay khi response trả về.
async function createAccepted(): Promise<{ id: string; ticketId: bigint }> {
  const created = await request(appAt(NOW))
    .post("/api/v1/tickets")
    .set("Authorization", await tokenAt(fx.customerA.id, NOW))
    .send({
      projectCode: fx.projects.ok.code,
      subject: "Không xuất được báo cáo",
      description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
      priority: "HIGH",
      firstResponseTargetMinutes: 54,
      resolutionTargetMinutes: 480,
    });
  if (created.status === 201) registry.tickets.push(BigInt(created.body.data.id));
  expect(created.status).toBe(201);
  const id: string = created.body.data.id;
  const accepted = await request(appAt(NOW))
    .post(`/api/v1/tickets/${id}/accept`)
    .set("Authorization", await tokenAt(fx.admin.id, NOW))
    .send({ priority: "HIGH", slaDecision: "PROPOSED" });
  expect(accepted.status).toBe(200);
  return { id, ticketId: BigInt(id) };
}

// Thêm phân công ban đầu qua API Admin thật.
async function createAssigned() {
  const ticket = await createAccepted();
  const assigned = await request(appAt(NOW))
    .post(`/api/v1/tickets/${ticket.id}/assignment`)
    .set("Authorization", await tokenAt(fx.admin.id, NOW))
    .send({ agentId: String(fx.agent.id) });
  expect(assigned.status).toBe(201);
  return ticket;
}

// Thêm start tại `when`.
async function createInProgress(when = after(MINUTE_MS)) {
  const ticket = await createAssigned();
  const started = await act(fx.agent.id, ticket.id, "start", when);
  expect(started.status).toBe(200);
  return ticket;
}

const cycleOf = (ticketId: bigint, slaType: "FIRST_RESPONSE" | "RESOLUTION") =>
  client.ticketSlaCycle.findFirstOrThrow({ where: { ticketId, slaType } });
const ticketOf = (ticketId: bigint) => client.ticket.findUniqueOrThrow({ where: { id: ticketId } });
const messagesOf = (ticketId: bigint) =>
  client.ticketMessage.findMany({ where: { ticketId }, orderBy: { id: "asc" } });
const pausesOf = (ticketId: bigint) =>
  client.ticketSlaPause.findMany({ where: { slaCycle: { ticketId } }, orderBy: { id: "asc" } });
const eventsOf = (ticketId: bigint, types: string[]) =>
  client.ticketEvent.findMany({ where: { ticketId, eventType: { in: types } }, orderBy: { id: "asc" } });
const notificationsOf = (ticketId: bigint) =>
  client.userNotification.findMany({ where: { ticketId, eventType: "INFO_REQUESTED" }, orderBy: { id: "asc" } });
const PROCESSING_EVENTS = ["STATUS_CHANGED", "SLA_PAUSED", "SLA_RESUMED", "SLA_BREACHED", "TICKET_RESOLVED"];

// Ảnh chụp mọi bảng bị tác động, để chứng minh một request bị từ chối không ghi gì.
async function snapshot(ticketId: bigint) {
  return {
    ticket: await ticketOf(ticketId),
    first: await cycleOf(ticketId, "FIRST_RESPONSE"),
    resolution: await cycleOf(ticketId, "RESOLUTION"),
    messages: await messagesOf(ticketId),
    pauses: await pausesOf(ticketId),
    events: await client.ticketEvent.count({ where: { ticketId } }),
    notifications: await client.userNotification.count({ where: { ticketId } }),
  };
}

describe("start", () => {
  it("Agent được giao: OPEN → IN_PROGRESS, đúng một sự kiện STATUS_CHANGED, không tin nhắn, SLA giữ nguyên", async () => {
    const ticket = await createAssigned();
    const when = after(MINUTE_MS);
    const res = await act(fx.agent.id, ticket.id, "start", when, {});
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ ticketId: ticket.id, processingStatus: "IN_PROGRESS", occurredAt: when.toISOString() });

    expect((await ticketOf(ticket.ticketId)).processingStatus).toBe("IN_PROGRESS");
    const events = await eventsOf(ticket.ticketId, PROCESSING_EVENTS);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: "STATUS_CHANGED",
      visibility: "CUSTOMER_VISIBLE",
      actorUserId: fx.agent.id,
      relatedMessageId: null,
      createdAt: when,
    });
    expect(await messagesOf(ticket.ticketId)).toEqual([]);
    expect(await cycleOf(ticket.ticketId, "FIRST_RESPONSE")).toMatchObject({ status: "ACTIVE", completedAt: null });
  });

  it("Customer: 403; Agent khác chưa thấy ticket: 404; ứng viên chưa giao: 403; không ghi gì", async () => {
    const assigned = await createAssigned();
    const candidate = await createAccepted();
    const beforeAssigned = await snapshot(assigned.ticketId);
    const beforeCandidate = await snapshot(candidate.ticketId);

    const asCustomer = await act(fx.customerA.id, assigned.id, "start", after(MINUTE_MS));
    expect(asCustomer.status).toBe(403);

    // fx.agent là Agent duy nhất của fixture. Agent khác không thấy ticket đã giao: dùng ID rất lớn để chứng minh 404.
    const missing = await act(fx.agent.id, "18446744073709551615", "start", after(MINUTE_MS));
    expect(missing.status).toBe(404);

    const asCandidate = await act(fx.agent.id, candidate.id, "start", after(MINUTE_MS));
    expect(asCandidate.status).toBe(403);
    expect(asCandidate.body.error.code).toBe("FORBIDDEN");

    expect(await snapshot(assigned.ticketId)).toEqual(beforeAssigned);
    expect(await snapshot(candidate.ticketId)).toEqual(beforeCandidate);
  });

  it("start lần hai: 409 STATE_CONFLICT, không ghi thêm", async () => {
    const ticket = await createInProgress();
    const before = await snapshot(ticket.ticketId);
    const res = await act(fx.agent.id, ticket.id, "start", after(2 * MINUTE_MS));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(await snapshot(ticket.ticketId)).toEqual(before);
  });
});

describe("wait-for-customer", () => {
  it("ghi tin nhắn PUBLIC, hoàn tất First Response, tạm dừng Resolution, sự kiện và đúng một thông báo cho Customer", async () => {
    const ticket = await createInProgress();
    const when = after(10 * MINUTE_MS);
    const res = await act(fx.agent.id, ticket.id, "wait-for-customer", when, { message: `  ${WAIT_MESSAGE}  ` });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      ticketId: ticket.id,
      processingStatus: "WAITING_FOR_CUSTOMER",
      occurredAt: when.toISOString(),
    });

    const messages = await messagesOf(ticket.ticketId);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ authorUserId: fx.agent.id, visibility: "PUBLIC", body: WAIT_MESSAGE, createdAt: when });
    expect(res.body.data.messageId).toBe(String(messages[0]!.id));

    expect((await ticketOf(ticket.ticketId)).processingStatus).toBe("WAITING_FOR_CUSTOMER");
    expect(await cycleOf(ticket.ticketId, "FIRST_RESPONSE")).toMatchObject({
      status: "MET",
      completedAt: when,
      breachedAt: null,
      qualifyingMessageId: messages[0]!.id,
    });
    expect(await cycleOf(ticket.ticketId, "RESOLUTION")).toMatchObject({
      status: "PAUSED",
      completedAt: null,
      breachedAt: null,
      dueAt: RESOLUTION_DUE,
    });
    const pauses = await pausesOf(ticket.ticketId);
    expect(pauses).toHaveLength(1);
    expect(pauses[0]).toMatchObject({ pausedAt: when, resumedAt: null });

    const events = await eventsOf(ticket.ticketId, PROCESSING_EVENTS);
    expect(events.map((event) => [event.eventType, event.visibility])).toEqual([
      ["STATUS_CHANGED", "CUSTOMER_VISIBLE"], // start
      ["STATUS_CHANGED", "CUSTOMER_VISIBLE"],
      ["SLA_PAUSED", "CUSTOMER_VISIBLE"],
    ]);
    expect(events[1]).toMatchObject({ relatedMessageId: messages[0]!.id, actorUserId: fx.agent.id, createdAt: when });

    // Đúng một thông báo cho Customer gửi ticket, nội dung chung, không chép lời nhắn.
    const notifications = await notificationsOf(ticket.ticketId);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      recipientUserId: fx.customerA.id,
      title: INFO_TITLE,
      body: `Ticket #${ticket.id} cần bạn bổ sung thông tin. Vui lòng xem lời nhắn trên ticket.`,
      readAt: null,
      createdAt: when,
    });
    expect(notifications[0]!.body).not.toContain(WAIT_MESSAGE);
  });

  it("thiếu lời nhắn: 422, không ghi gì", async () => {
    const ticket = await createInProgress();
    const before = await snapshot(ticket.ticketId);
    const res = await act(fx.agent.id, ticket.id, "wait-for-customer", after(10 * MINUTE_MS), { message: "   " });
    expect(res.status).toBe(422);
    expect(await snapshot(ticket.ticketId)).toEqual(before);
  });

  it("ticket còn OPEN hoặc đang chờ: 409 STATE_CONFLICT, không ghi gì", async () => {
    const open = await createAssigned();
    const waiting = await createInProgress();
    expect((await act(fx.agent.id, waiting.id, "wait-for-customer", after(5 * MINUTE_MS), { message: "Cần thêm." })).status).toBe(200);
    const beforeOpen = await snapshot(open.ticketId);
    const beforeWaiting = await snapshot(waiting.ticketId);

    const fromOpen = await act(fx.agent.id, open.id, "wait-for-customer", after(6 * MINUTE_MS), { message: "Cần thêm." });
    const fromWaiting = await act(fx.agent.id, waiting.id, "wait-for-customer", after(6 * MINUTE_MS), { message: "Cần thêm." });
    expect([fromOpen.status, fromWaiting.status]).toEqual([409, 409]);
    expect(await snapshot(open.ticketId)).toEqual(beforeOpen);
    expect(await snapshot(waiting.ticketId)).toEqual(beforeWaiting);
  });

  it("quá hạn trước khi chờ: đánh giá vi phạm trước, breached_at là mốc thao tác, khoảng chờ vẫn mở", async () => {
    const ticket = await createInProgress();
    const when = after(9 * HOUR_MS);
    const res = await act(fx.agent.id, ticket.id, "wait-for-customer", when, { message: WAIT_MESSAGE });
    expect(res.status).toBe(200);
    expect(await cycleOf(ticket.ticketId, "FIRST_RESPONSE")).toMatchObject({
      status: "BREACHED",
      completedAt: when,
      breachedAt: when,
    });
    expect(await cycleOf(ticket.ticketId, "RESOLUTION")).toMatchObject({
      status: "BREACHED",
      completedAt: null,
      breachedAt: when,
    });
    expect((await pausesOf(ticket.ticketId)).filter((pause) => pause.resumedAt === null)).toHaveLength(1);
    const breaches = await eventsOf(ticket.ticketId, ["SLA_BREACHED"]);
    expect(breaches).toHaveLength(2);
    expect(breaches.every((event) => event.visibility === "STAFF_ONLY")).toBe(true);
  });

  it("lỗi khi ghi thông báo bắt buộc: 500 đã lọc, rollback cả tin nhắn, SLA, khoảng chờ, sự kiện và trạng thái", async () => {
    const ticket = await createInProgress();
    const before = await snapshot(ticket.ticketId);
    const real = createTicketRepository(client);
    const failing: TicketRepository = {
      ...real,
      inProcessingTransaction: (run) =>
        real.inProcessingTransaction((ops) =>
          run({
            ...ops,
            async insertNotification() {
              throw new Error(INTERNAL_ERROR_DETAIL);
            },
          }),
        ),
    };
    const res = await act(fx.agent.id, ticket.id, "wait-for-customer", after(10 * MINUTE_MS), { message: WAIT_MESSAGE }, { repository: failing });
    expect(res.status).toBe(500);
    expect(res.text).not.toContain(INTERNAL_ERROR_DETAIL);
    expect(await snapshot(ticket.ticketId)).toEqual(before);
  });

  it("hai yêu cầu đồng thời: đúng một bên thắng, chỉ một tin nhắn, một khoảng chờ, một thông báo, một lần hoàn tất First Response", async () => {
    const ticket = await createInProgress();
    const second = await connectTestDatabase();
    try {
      const when = after(10 * MINUTE_MS);
      const [a, b] = await Promise.all([
        act(fx.agent.id, ticket.id, "wait-for-customer", when, { message: "Lời nhắn A." }),
        act(fx.agent.id, ticket.id, "wait-for-customer", when, { message: "Lời nhắn B." }, { db: second.client }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      expect(await messagesOf(ticket.ticketId)).toHaveLength(1);
      expect(await pausesOf(ticket.ticketId)).toHaveLength(1);
      expect(await notificationsOf(ticket.ticketId)).toHaveLength(1);
      expect(await eventsOf(ticket.ticketId, ["SLA_PAUSED"])).toHaveLength(1);
      const [message] = await messagesOf(ticket.ticketId);
      expect((await cycleOf(ticket.ticketId, "FIRST_RESPONSE")).qualifyingMessageId).toBe(message!.id);
    } finally {
      await second.client.$disconnect();
    }
  });
});

describe("resume", () => {
  it("đóng khoảng chờ và gia hạn due_at đúng thời lượng đã chờ; không thêm tin nhắn hay thông báo", async () => {
    const ticket = await createInProgress();
    const waitAt = after(10 * MINUTE_MS);
    expect((await act(fx.agent.id, ticket.id, "wait-for-customer", waitAt, { message: WAIT_MESSAGE })).status).toBe(200);
    const resumeAt = after(40 * MINUTE_MS);
    const res = await act(fx.agent.id, ticket.id, "resume", resumeAt, {});
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ ticketId: ticket.id, processingStatus: "IN_PROGRESS" });
    expect(res.body.data.sla).toHaveLength(1);
    expect(res.body.data).not.toHaveProperty("messageId");

    // Chờ 30 phút: hạn Resolution gia hạn 30 phút.
    expect(await cycleOf(ticket.ticketId, "RESOLUTION")).toMatchObject({
      status: "ACTIVE",
      dueAt: new Date(RESOLUTION_DUE.getTime() + 30 * MINUTE_MS),
      breachedAt: null,
    });
    expect(await pausesOf(ticket.ticketId)).toEqual([expect.objectContaining({ pausedAt: waitAt, resumedAt: resumeAt })]);
    expect((await ticketOf(ticket.ticketId)).processingStatus).toBe("IN_PROGRESS");
    const events = await eventsOf(ticket.ticketId, ["STATUS_CHANGED", "SLA_RESUMED"]);
    // start, wait, resume (STATUS_CHANGED) và SLA_RESUMED, theo thứ tự ghi.
    expect(events.map((event) => event.eventType)).toEqual([
      "STATUS_CHANGED",
      "STATUS_CHANGED",
      "STATUS_CHANGED",
      "SLA_RESUMED",
    ]);
    expect(await messagesOf(ticket.ticketId)).toHaveLength(1);
    expect(await notificationsOf(ticket.ticketId)).toHaveLength(1);
    // First Response giữ nguyên kết quả đã ghi lúc chờ.
    expect(await cycleOf(ticket.ticketId, "FIRST_RESPONSE")).toMatchObject({ status: "MET", completedAt: waitAt });
  });

  it("Resolution đã vi phạm trước khi chờ: resume vẫn gia hạn, giữ BREACHED và breached_at đã ghi", async () => {
    const ticket = await createInProgress();
    const waitAt = after(9 * HOUR_MS);
    expect((await act(fx.agent.id, ticket.id, "wait-for-customer", waitAt, { message: WAIT_MESSAGE })).status).toBe(200);
    const resumeAt = after(10 * HOUR_MS);
    expect((await act(fx.agent.id, ticket.id, "resume", resumeAt)).status).toBe(200);
    expect(await cycleOf(ticket.ticketId, "RESOLUTION")).toMatchObject({
      status: "BREACHED",
      breachedAt: waitAt,
      dueAt: new Date(RESOLUTION_DUE.getTime() + HOUR_MS),
      completedAt: null,
    });
  });

  it("ticket không ở trạng thái chờ: 409 STATE_CONFLICT, không ghi gì", async () => {
    const ticket = await createInProgress();
    const before = await snapshot(ticket.ticketId);
    const res = await act(fx.agent.id, ticket.id, "resume", after(5 * MINUTE_MS));
    expect(res.status).toBe(409);
    expect(await snapshot(ticket.ticketId)).toEqual(before);
  });

  it("hai yêu cầu đồng thời: đúng một bên thắng, khoảng chờ chỉ đóng và gia hạn một lần", async () => {
    const ticket = await createInProgress();
    expect((await act(fx.agent.id, ticket.id, "wait-for-customer", after(10 * MINUTE_MS), { message: WAIT_MESSAGE })).status).toBe(200);
    const second = await connectTestDatabase();
    try {
      const when = after(40 * MINUTE_MS);
      const [a, b] = await Promise.all([
        act(fx.agent.id, ticket.id, "resume", when),
        act(fx.agent.id, ticket.id, "resume", when, undefined, { db: second.client }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      expect(await eventsOf(ticket.ticketId, ["SLA_RESUMED"])).toHaveLength(1);
      expect((await cycleOf(ticket.ticketId, "RESOLUTION")).dueAt).toEqual(new Date(RESOLUTION_DUE.getTime() + 30 * MINUTE_MS));
    } finally {
      await second.client.$disconnect();
    }
  });
});

describe("resolve", () => {
  it("trước hạn sau một lần chờ: hai SLA MET, First Response giữ nguyên lời nhắn đầu, TICKET_RESOLVED tham chiếu tóm tắt, không thêm thông báo", async () => {
    const ticket = await createInProgress();
    const waitAt = after(10 * MINUTE_MS);
    expect((await act(fx.agent.id, ticket.id, "wait-for-customer", waitAt, { message: WAIT_MESSAGE })).status).toBe(200);
    expect((await act(fx.agent.id, ticket.id, "resume", after(20 * MINUTE_MS))).status).toBe(200);
    const when = after(30 * MINUTE_MS);
    const res = await act(fx.agent.id, ticket.id, "resolve", when, { summary: `  ${SUMMARY}  ` });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ processingStatus: "RESOLVED", occurredAt: when.toISOString() });

    const messages = await messagesOf(ticket.ticketId);
    expect(messages.map((message) => message.body)).toEqual([WAIT_MESSAGE, SUMMARY]);
    expect(res.body.data.messageId).toBe(String(messages[1]!.id));
    expect(messages[1]).toMatchObject({ visibility: "PUBLIC", authorUserId: fx.agent.id });

    // First Response không bị ghi đè bởi tóm tắt.
    expect(await cycleOf(ticket.ticketId, "FIRST_RESPONSE")).toMatchObject({
      status: "MET",
      completedAt: waitAt,
      qualifyingMessageId: messages[0]!.id,
    });
    expect(await cycleOf(ticket.ticketId, "RESOLUTION")).toMatchObject({
      status: "MET",
      completedAt: when,
      breachedAt: null,
      qualifyingMessageId: null,
    });
    expect((await ticketOf(ticket.ticketId)).processingStatus).toBe("RESOLVED");

    const [resolved] = await eventsOf(ticket.ticketId, ["TICKET_RESOLVED"]);
    expect(resolved).toMatchObject({
      visibility: "CUSTOMER_VISIBLE",
      relatedMessageId: messages[1]!.id,
      createdAt: when,
    });
    // Resolve không thêm STATUS_CHANGED và không tạo thông báo (thông báo hoàn tất ở CLOSED).
    expect(await eventsOf(ticket.ticketId, ["STATUS_CHANGED"])).toHaveLength(3); // start, wait, resume
    expect(await notificationsOf(ticket.ticketId)).toHaveLength(1);
    // Chỉ ba loại thông báo, đều có trước resolve: accept, phân công và yêu cầu bổ sung. Resolve không thêm gì.
    const notes = await client.userNotification.findMany({ where: { ticketId: ticket.ticketId } });
    expect(notes.map((note) => note.eventType).sort()).toEqual(["INFO_REQUESTED", "INTAKE_ACCEPTED", "TICKET_ASSIGNED"]);
  });

  it("resolve thẳng từ IN_PROGRESS: tóm tắt là phản hồi đầu tiên", async () => {
    const ticket = await createInProgress();
    const when = after(30 * MINUTE_MS);
    expect((await act(fx.agent.id, ticket.id, "resolve", when, { summary: SUMMARY })).status).toBe(200);
    const [message] = await messagesOf(ticket.ticketId);
    expect(await cycleOf(ticket.ticketId, "FIRST_RESPONSE")).toMatchObject({
      status: "MET",
      completedAt: when,
      qualifyingMessageId: message!.id,
    });
  });

  it("đúng hạn: MET; sau hạn: BREACHED với breached_at và completed_at là mốc thao tác", async () => {
    const onTime = await createInProgress();
    expect((await act(fx.agent.id, onTime.id, "resolve", RESOLUTION_DUE, { summary: SUMMARY })).status).toBe(200);
    expect(await cycleOf(onTime.ticketId, "RESOLUTION")).toMatchObject({ status: "MET", breachedAt: null, completedAt: RESOLUTION_DUE });
    // First Response hoàn tất lúc 8 giờ, sau hạn 54 phút.
    expect(await cycleOf(onTime.ticketId, "FIRST_RESPONSE")).toMatchObject({ status: "BREACHED", breachedAt: RESOLUTION_DUE });

    const late = await createInProgress();
    const lateAt = new Date(RESOLUTION_DUE.getTime() + 1);
    expect((await act(fx.agent.id, late.id, "resolve", lateAt, { summary: SUMMARY })).status).toBe(200);
    expect(await cycleOf(late.ticketId, "RESOLUTION")).toMatchObject({ status: "BREACHED", breachedAt: lateAt, completedAt: lateAt });
    const breaches = await eventsOf(late.ticketId, ["SLA_BREACHED"]);
    expect(breaches).toHaveLength(2);
    expect(breaches.every((event) => event.visibility === "STAFF_ONLY")).toBe(true);
  });

  it("Resolution đã BREACHED từ lúc chờ: resolve giữ breached_at đã ghi và lưu thời điểm hoàn tất thực tế", async () => {
    const ticket = await createInProgress();
    const waitAt = after(9 * HOUR_MS);
    expect((await act(fx.agent.id, ticket.id, "wait-for-customer", waitAt, { message: WAIT_MESSAGE })).status).toBe(200);
    expect((await act(fx.agent.id, ticket.id, "resume", after(10 * HOUR_MS))).status).toBe(200);
    const when = after(11 * HOUR_MS);
    expect((await act(fx.agent.id, ticket.id, "resolve", when, { summary: SUMMARY })).status).toBe(200);
    expect(await cycleOf(ticket.ticketId, "RESOLUTION")).toMatchObject({ status: "BREACHED", breachedAt: waitAt, completedAt: when });
    // Vi phạm đã ghi một lần ở lúc chờ, không ghi lại SLA_BREACHED lúc resolve cho Resolution.
    expect(await eventsOf(ticket.ticketId, ["SLA_BREACHED"])).toHaveLength(2);
  });

  it.each(["OPEN", "WAITING_FOR_CUSTOMER"] as const)("ticket đang %s: 409 STATE_CONFLICT, không ghi gì", async (status) => {
    const ticket = status === "OPEN" ? await createAssigned() : await createInProgress();
    if (status === "WAITING_FOR_CUSTOMER") {
      expect((await act(fx.agent.id, ticket.id, "wait-for-customer", after(5 * MINUTE_MS), { message: WAIT_MESSAGE })).status).toBe(200);
    }
    const before = await snapshot(ticket.ticketId);
    const res = await act(fx.agent.id, ticket.id, "resolve", after(10 * MINUTE_MS), { summary: SUMMARY });
    expect(res.status).toBe(409);
    expect(await snapshot(ticket.ticketId)).toEqual(before);
  });

  it("Customer và ứng viên chưa giao không resolve được: 403, không ghi gì", async () => {
    const assigned = await createInProgress();
    const candidate = await createAccepted();
    const beforeAssigned = await snapshot(assigned.ticketId);
    const beforeCandidate = await snapshot(candidate.ticketId);
    expect((await act(fx.customerA.id, assigned.id, "resolve", after(5 * MINUTE_MS), { summary: SUMMARY })).status).toBe(403);
    expect((await act(fx.agent.id, candidate.id, "resolve", after(5 * MINUTE_MS), { summary: SUMMARY })).status).toBe(403);
    expect(await snapshot(assigned.ticketId)).toEqual(beforeAssigned);
    expect(await snapshot(candidate.ticketId)).toEqual(beforeCandidate);
  });

  it("lỗi khi ghi sự kiện bắt buộc: 500 đã lọc, rollback cả tin nhắn, hai SLA và trạng thái", async () => {
    const ticket = await createInProgress();
    const before = await snapshot(ticket.ticketId);
    const real = createTicketRepository(client);
    const failing: TicketRepository = {
      ...real,
      inProcessingTransaction: (run) =>
        real.inProcessingTransaction((ops) =>
          run({
            ...ops,
            async recordEvents() {
              throw new Error(INTERNAL_ERROR_DETAIL);
            },
          }),
        ),
    };
    const res = await act(fx.agent.id, ticket.id, "resolve", after(30 * MINUTE_MS), { summary: SUMMARY }, { repository: failing });
    expect(res.status).toBe(500);
    expect(res.text).not.toContain(INTERNAL_ERROR_DETAIL);
    expect(await snapshot(ticket.ticketId)).toEqual(before);
  });

  it("hai yêu cầu đồng thời: đúng một bên thắng, một tin nhắn, một sự kiện TICKET_RESOLVED, First Response chỉ ghi một lần", async () => {
    const ticket = await createInProgress();
    const second = await connectTestDatabase();
    try {
      const when = after(30 * MINUTE_MS);
      const [a, b] = await Promise.all([
        act(fx.agent.id, ticket.id, "resolve", when, { summary: "Tóm tắt A." }),
        act(fx.agent.id, ticket.id, "resolve", when, { summary: "Tóm tắt B." }, { db: second.client }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const messages = await messagesOf(ticket.ticketId);
      expect(messages).toHaveLength(1);
      expect(await eventsOf(ticket.ticketId, ["TICKET_RESOLVED"])).toHaveLength(1);
      expect((await cycleOf(ticket.ticketId, "FIRST_RESPONSE")).qualifyingMessageId).toBe(messages[0]!.id);
      expect((await ticketOf(ticket.ticketId)).processingStatus).toBe("RESOLVED");
    } finally {
      await second.client.$disconnect();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Nhóm A–D: close, messages, internal-notes, events, notifications, GET /tickets của Customer.
// CHƯA CHẠY trên MySQL: chỉ qua typecheck. Cần duyệt riêng (be-db-write-gate) trước khi chạy test:db.
// ---------------------------------------------------------------------------------------------------------------
const authed = async (userId: bigint, when: Date, method: "get" | "post" | "put", path: string, body?: object) => {
  const call = request(appAt(when))[method](`/api/v1${path}`).set("Authorization", await tokenAt(userId, when));
  return body === undefined ? call : call.send(body);
};
const bodyOf = (res: { body: { data: { body: string }[] } }) => res.body.data.map((item) => item.body);

async function createResolved() {
  const ticket = await createInProgress();
  const resolved = await act(fx.agent.id, ticket.id, "resolve", after(30 * MINUTE_MS), { summary: SUMMARY });
  expect(resolved.status).toBe(200);
  return ticket;
}

describe("close", () => {
  it("Admin đóng ticket RESOLVED: CLOSED, sự kiện TICKET_CLOSED, thông báo cho Customer, SLA giữ nguyên, không sao chép tóm tắt", async () => {
    const ticket = await createResolved();
    const slaBefore = [await cycleOf(ticket.ticketId, "FIRST_RESPONSE"), await cycleOf(ticket.ticketId, "RESOLUTION")];
    const when = after(2 * HOUR_MS);

    const res = await act(fx.admin.id, ticket.id, "close", when, {});

    expect(res.status).toBe(200);
    expect((await ticketOf(ticket.ticketId)).processingStatus).toBe("CLOSED");
    const events = await eventsOf(ticket.ticketId, ["TICKET_CLOSED"]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ visibility: "CUSTOMER_VISIBLE", actorUserId: fx.admin.id, createdAt: when });
    const notes = await client.userNotification.findMany({ where: { ticketId: ticket.ticketId, eventType: "TICKET_CLOSED" } });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      recipientUserId: fx.customerA.id,
      title: "Ticket đã đóng",
      body: `Ticket #${ticket.id} đã được xử lý xong. Xem tóm tắt trong ticket.`,
    });
    expect(notes[0]!.body).not.toContain(SUMMARY);
    expect([await cycleOf(ticket.ticketId, "FIRST_RESPONSE"), await cycleOf(ticket.ticketId, "RESOLUTION")]).toEqual(slaBefore);
  });

  it("Customer, Agent: 403; ticket chưa RESOLVED: 409; đóng lần hai: 409; không ghi gì", async () => {
    const inProgress = await createInProgress();
    const resolved = await createResolved();
    const before = await snapshot(inProgress.ticketId);

    expect((await act(fx.customerA.id, resolved.id, "close", after(HOUR_MS), {})).status).toBe(403);
    expect((await act(fx.agent.id, resolved.id, "close", after(HOUR_MS), {})).status).toBe(403);
    expect((await act(fx.admin.id, inProgress.id, "close", after(HOUR_MS), {})).status).toBe(409);
    expect(await snapshot(inProgress.ticketId)).toEqual(before);

    expect((await act(fx.admin.id, resolved.id, "close", after(HOUR_MS), {})).status).toBe(200);
    const closed = await snapshot(resolved.ticketId);
    expect((await act(fx.admin.id, resolved.id, "close", after(2 * HOUR_MS), {})).status).toBe(409);
    expect(await snapshot(resolved.ticketId)).toEqual(closed);
  });

  it("hai yêu cầu đóng đồng thời: đúng một bên thắng, một sự kiện, một thông báo", async () => {
    const ticket = await createResolved();
    const second = await connectTestDatabase();
    try {
      const when = after(HOUR_MS);
      const [a, b] = await Promise.all([
        act(fx.admin.id, ticket.id, "close", when, {}),
        act(fx.admin.id, ticket.id, "close", when, {}, { db: second.client }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      expect(await eventsOf(ticket.ticketId, ["TICKET_CLOSED"])).toHaveLength(1);
      expect(await client.userNotification.count({ where: { ticketId: ticket.ticketId, eventType: "TICKET_CLOSED" } })).toBe(1);
    } finally {
      await second.client.$disconnect();
    }
  });
});

describe("messages và internal-notes", () => {
  it("Customer gửi PUBLIC khi đang xử lý: 201, không hoàn tất First Response; Customer khác 404; RESOLVED 409", async () => {
    const ticket = await createInProgress();

    const sent = await authed(fx.customerA.id, after(2 * MINUTE_MS), "post", `/tickets/${ticket.id}/messages`, { body: "Bổ sung thông tin." });
    expect(sent.status).toBe(201);
    expect(sent.body.data.visibility).toBe("PUBLIC");
    expect(await cycleOf(ticket.ticketId, "FIRST_RESPONSE")).toMatchObject({ status: "ACTIVE", completedAt: null, qualifyingMessageId: null });

    const other = await authed(fx.customerB.id, after(3 * MINUTE_MS), "post", `/tickets/${ticket.id}/messages`, { body: "Xin chào." });
    expect(other.status).toBe(404);

    const note = await authed(fx.customerA.id, after(3 * MINUTE_MS), "post", `/tickets/${ticket.id}/internal-notes`, { body: "Ghi chú." });
    expect(note.status).toBe(403);

    expect((await act(fx.agent.id, ticket.id, "resolve", after(30 * MINUTE_MS), { summary: SUMMARY })).status).toBe(200);
    const late = await authed(fx.customerA.id, after(40 * MINUTE_MS), "post", `/tickets/${ticket.id}/messages`, { body: "Muộn." });
    expect(late.status).toBe(409);
    expect(await messagesOf(ticket.ticketId)).toHaveLength(2);
  });

  it("Agent phụ trách gửi PUBLIC hoàn tất First Response một lần; tin sau không ghi đè; ghi chú nội bộ không hoàn tất", async () => {
    const ticket = await createInProgress();

    const note = await authed(fx.agent.id, after(2 * MINUTE_MS), "post", `/tickets/${ticket.id}/internal-notes`, { body: "Ghi chú nội bộ." });
    expect(note.status).toBe(201);
    expect(await cycleOf(ticket.ticketId, "FIRST_RESPONSE")).toMatchObject({ status: "ACTIVE", completedAt: null });

    const when = after(5 * MINUTE_MS);
    const first = await authed(fx.agent.id, when, "post", `/tickets/${ticket.id}/messages`, { body: "Chúng tôi đang kiểm tra." });
    expect(first.status).toBe(201);
    const cycle = await cycleOf(ticket.ticketId, "FIRST_RESPONSE");
    expect(cycle).toMatchObject({ status: "MET", completedAt: when });
    expect(cycle.qualifyingMessageId).toBe(BigInt(first.body.data.id));

    const again = await authed(fx.agent.id, after(10 * MINUTE_MS), "post", `/tickets/${ticket.id}/messages`, { body: "Cập nhật thêm." });
    expect(again.status).toBe(201);
    expect(await cycleOf(ticket.ticketId, "FIRST_RESPONSE")).toEqual(cycle);
  });

  it("Admin gửi PUBLIC và ghi chú nội bộ mà không hoàn tất First Response", async () => {
    const ticket = await createInProgress();
    expect((await authed(fx.admin.id, after(2 * MINUTE_MS), "post", `/tickets/${ticket.id}/messages`, { body: "Admin trả lời." })).status).toBe(201);
    expect((await authed(fx.admin.id, after(3 * MINUTE_MS), "post", `/tickets/${ticket.id}/internal-notes`, { body: "Admin ghi chú." })).status).toBe(201);
    expect(await cycleOf(ticket.ticketId, "FIRST_RESPONSE")).toMatchObject({ status: "ACTIVE", completedAt: null, qualifyingMessageId: null });
  });

  it("Agent chưa được giao: 403 (ứng viên) hoặc 404 (ngoài phạm vi đọc); không ghi gì", async () => {
    const candidate = await createAccepted();
    const before = await snapshot(candidate.ticketId);
    const res = await authed(fx.agent.id, after(MINUTE_MS), "post", `/tickets/${candidate.id}/messages`, { body: "Thử." });
    expect([403, 404]).toContain(res.status);
    expect(await snapshot(candidate.ticketId)).toEqual(before);
  });

  it("Customer không bao giờ đọc được INTERNAL; total và phân trang chỉ đếm tin được phép", async () => {
    const ticket = await createInProgress();
    await authed(fx.agent.id, after(2 * MINUTE_MS), "post", `/tickets/${ticket.id}/internal-notes`, { body: "NOI-BO-BI-MAT" });
    await authed(fx.agent.id, after(3 * MINUTE_MS), "post", `/tickets/${ticket.id}/messages`, { body: "Công khai 1" });
    await authed(fx.customerA.id, after(4 * MINUTE_MS), "post", `/tickets/${ticket.id}/messages`, { body: "Công khai 2" });

    const asCustomer = await authed(fx.customerA.id, after(5 * MINUTE_MS), "get", `/tickets/${ticket.id}/messages?pageSize=1`);
    expect(asCustomer.status).toBe(200);
    expect(asCustomer.body.pagination).toEqual({ page: 1, pageSize: 1, total: 2 });
    const second = await authed(fx.customerA.id, after(5 * MINUTE_MS), "get", `/tickets/${ticket.id}/messages?pageSize=1&page=2`);
    expect(JSON.stringify([asCustomer.body, second.body])).not.toContain("NOI-BO-BI-MAT");
    expect(second.body.data).toHaveLength(1);

    const asAdmin = await authed(fx.admin.id, after(5 * MINUTE_MS), "get", `/tickets/${ticket.id}/messages`);
    expect(asAdmin.body.pagination.total).toBe(3);
    expect(bodyOf(asAdmin)).toContain("NOI-BO-BI-MAT");

    expect((await authed(fx.customerB.id, after(5 * MINUTE_MS), "get", `/tickets/${ticket.id}/messages`)).status).toBe(404);
  });

  it("lỗi khi ghi sự kiện bắt buộc: 500 đã lọc, rollback tin nhắn và First Response", async () => {
    const ticket = await createInProgress();
    const before = await snapshot(ticket.ticketId);
    const real = createTicketRepository(client);
    const failing: TicketRepository = {
      ...real,
      inProcessingTransaction: (run) =>
        real.inProcessingTransaction((ops) =>
          run({
            ...ops,
            async recordEvents() {
              throw new Error(INTERNAL_ERROR_DETAIL);
            },
          }),
        ),
    };
    const res = await act(fx.agent.id, ticket.id, "messages", after(MINUTE_MS), { body: "Phản hồi công khai." }, { repository: failing });
    expect(res.status).toBe(500);
    expect(res.text).not.toContain(INTERNAL_ERROR_DETAIL);
    expect(await snapshot(ticket.ticketId)).toEqual(before);
  });
});

describe("events", () => {
  it("Customer chỉ thấy CUSTOMER_VISIBLE; ghi chú nội bộ chỉ nhân viên thấy; relatedMessageId chỉ khi đọc được tin", async () => {
    const ticket = await createInProgress();
    const note = await authed(fx.agent.id, after(2 * MINUTE_MS), "post", `/tickets/${ticket.id}/internal-notes`, { body: "NOI-BO-BI-MAT" });
    const reply = await authed(fx.agent.id, after(3 * MINUTE_MS), "post", `/tickets/${ticket.id}/messages`, { body: "Công khai" });

    const asCustomer = await authed(fx.customerA.id, after(4 * MINUTE_MS), "get", `/tickets/${ticket.id}/events?pageSize=100`);
    expect(asCustomer.status).toBe(200);
    const types: string[] = asCustomer.body.data.map((item: { eventType: string }) => item.eventType);
    expect(types).toContain("PUBLIC_REPLY_ADDED");
    expect(types).not.toContain("INTERNAL_NOTE_ADDED");
    const text = JSON.stringify(asCustomer.body);
    expect(text).not.toContain(`"relatedMessageId":"${note.body.data.id}"`);
    expect(text).not.toContain("beforeData");
    expect(text).not.toContain("afterData");

    const asAdmin = await authed(fx.admin.id, after(4 * MINUTE_MS), "get", `/tickets/${ticket.id}/events?pageSize=100`);
    const adminTypes: string[] = asAdmin.body.data.map((item: { eventType: string }) => item.eventType);
    expect(adminTypes).toContain("INTERNAL_NOTE_ADDED");
    expect(asAdmin.body.pagination.total).toBeGreaterThan(asCustomer.body.pagination.total);

    expect((await authed(fx.customerB.id, after(4 * MINUTE_MS), "get", `/tickets/${ticket.id}/events`)).status).toBe(404);
  });
});

describe("notifications và GET /tickets của Customer", () => {
  it("danh sách mới nhất trước, unreadOnly, PUT read idempotent, người khác 404", async () => {
    const ticket = await createResolved();
    expect((await act(fx.admin.id, ticket.id, "close", after(HOUR_MS), {})).status).toBe(200);

    const all = await authed(fx.customerA.id, after(2 * HOUR_MS), "get", "/notifications?pageSize=100");
    expect(all.status).toBe(200);
    const mine = all.body.data.filter((item: { ticketId: string | null }) => item.ticketId === ticket.id);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine[0]).not.toHaveProperty("payload");
    const rows: { id: string; createdAt: string }[] = all.body.data;
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1]!;
      const cur = rows[i]!;
      const prevAt = Date.parse(prev.createdAt);
      const curAt = Date.parse(cur.createdAt);
      expect(prevAt).toBeGreaterThanOrEqual(curAt);
      if (prevAt === curAt) expect(BigInt(prev.id)).toBeGreaterThan(BigInt(cur.id));
    }

    const target = mine[0].id as string;
    const readAt = after(3 * HOUR_MS);
    const first = await authed(fx.customerA.id, readAt, "put", `/notifications/${target}/read`, {});
    expect(first.status).toBe(200);
    expect(first.body.data.readAt).toBe(readAt.toISOString());
    const second = await authed(fx.customerA.id, after(4 * HOUR_MS), "put", `/notifications/${target}/read`, {});
    expect(second.body.data.readAt).toBe(readAt.toISOString());

    const unread = await authed(fx.customerA.id, after(5 * HOUR_MS), "get", "/notifications?unreadOnly=true&pageSize=100");
    expect(unread.body.data.map((item: { id: string }) => item.id)).not.toContain(target);

    expect((await authed(fx.customerB.id, after(5 * HOUR_MS), "put", `/notifications/${target}/read`, {})).status).toBe(404);
    expect((await authed(fx.customerB.id, after(5 * HOUR_MS), "get", "/notifications?pageSize=100")).body.data.map((item: { id: string }) => item.id)).not.toContain(target);
  });

  it("GET /tickets: Customer chỉ thấy ticket của chính mình; total khớp; relation bị từ chối", async () => {
    const ticket = await createAccepted();

    const mine = await authed(fx.customerA.id, after(MINUTE_MS), "get", "/tickets?pageSize=100");
    expect(mine.status).toBe(200);
    const ids: string[] = mine.body.data.map((item: { id: string }) => item.id);
    expect(ids).toContain(ticket.id);
    expect(mine.body.pagination.total).toBe(await client.ticket.count({ where: { requesterId: fx.customerA.id } }));

    const theirs = await authed(fx.customerB.id, after(MINUTE_MS), "get", "/tickets?pageSize=100");
    expect(theirs.body.data.map((item: { id: string }) => item.id)).not.toContain(ticket.id);

    expect((await authed(fx.customerA.id, after(MINUTE_MS), "get", "/tickets?relation=CANDIDATE")).status).toBe(400);
  });
});

describe("notifications: ticketId theo quyền xem của người nhận", () => {
  // CHƯA CHẠY trên MySQL. Hàng thông báo được chèn trực tiếp (dữ liệu giả, dọn theo ticketId bởi afterAll).
  it("ticketId = null khi người nhận không còn quyền xem ticket; title và body giữ nguyên; Admin và chủ ticket vẫn có ID", async () => {
    const created = await request(appAt(NOW))
      .post("/api/v1/tickets")
      .set("Authorization", await tokenAt(fx.customerA.id, NOW))
      .send({
        projectCode: fx.projects.ok.code,
        subject: "Ticket chờ duyệt để kiểm thông báo",
        description: "Agent chưa được thấy ticket ở PENDING_REVIEW.",
        priority: "HIGH",
        firstResponseTargetMinutes: 54,
        resolutionTargetMinutes: 480,
      });
    if (created.status === 201) registry.tickets.push(BigInt(created.body.data.id));
    expect(created.status).toBe(201);
    const ticketId = BigInt(created.body.data.id);

    const recipients = [fx.customerA.id, fx.customerB.id, fx.agent.id, fx.admin.id];
    for (const recipientUserId of recipients) {
      await client.userNotification.create({
        data: { recipientUserId, ticketId, eventType: "CLAIM_REJECTED", title: "Tiêu đề giữ nguyên", body: "Nội dung giữ nguyên", createdAt: NOW },
      });
    }

    const ticketIdSeenBy = async (userId: bigint) => {
      const res = await authed(userId, after(MINUTE_MS), "get", "/notifications?pageSize=100");
      expect(res.status).toBe(200);
      const own = res.body.data.filter((item: { title: string }) => item.title === "Tiêu đề giữ nguyên");
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({ title: "Tiêu đề giữ nguyên", body: "Nội dung giữ nguyên" });
      return own[0].ticketId as string | null;
    };

    expect(await ticketIdSeenBy(fx.customerA.id)).toBe(String(ticketId));
    expect(await ticketIdSeenBy(fx.admin.id)).toBe(String(ticketId));
    expect(await ticketIdSeenBy(fx.customerB.id)).toBeNull();
    expect(await ticketIdSeenBy(fx.agent.id)).toBeNull();
  });
});
