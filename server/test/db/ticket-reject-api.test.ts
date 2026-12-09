// Mức kiểm: API trong tiến trình (supertest + createApp thật) chạy trên MySQL thật, đích helpdesk_test.
// Fixture và ticket được COMMIT thật, rồi dọn theo ID đã ghi (xem ticket-fixtures.ts). Ticket cần reject được tạo
// qua POST /tickets thật. Không có đường xóa theo tiền tố: DB không sạch thì beforeAll dừng và không xóa gì.
//
// Giới hạn đã biết:
// - Lượt viết này mới qua typecheck, chưa chạy trên MySQL (cần duyệt riêng).
// - Ca cạnh tranh dùng ba PrismaClient độc lập (ba pool): hai cho hai request Reject, một cho phép thăm dò khóa.
//   helpdesk_app không có quyền PROCESS nên không đọc được INNODB_TRX. Thay vào đó:
//   (1) kết nối thứ ba chạy SELECT ... FOR UPDATE NOWAIT và phải nhận lỗi MySQL 3572, xác nhận dòng ticket đang bị
//       giao dịch đầu khóa;
//   (2) tín hiệu từ test cho biết request thứ hai đã tới bước cập nhật có điều kiện trong lúc khóa còn giữ;
//   (3) request thứ hai chỉ được trả lời SAU khi khóa được nhả (kiểm bằng thứ tự sự kiện, không bằng sleep).
//   Giới hạn: NOWAIT, tín hiệu và kết quả HTTP KHÔNG chứng minh trực tiếp request thứ hai ở trạng thái LOCK WAIT.
//   Tín hiệu được phát ngay trước khi gọi cập nhật, không phải sau khi MySQL nhận câu lệnh.
// - Chưa chạy qua UI hay npm start.
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { Prisma, PrismaClient } from "../../src/generated/prisma/client.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createSlaRepository } from "../../src/modules/sla/sla.repository.js";
import { createTicketRepository } from "../../src/modules/tickets/ticket.repository.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { connectTestDatabase, rejectedByMysql } from "./helpers.js";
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
const MAX_ID = "18446744073709551615";
const REASON = "Vấn đề thuộc phần cứng của khách hàng.";
const NOTIFICATION_TITLE = "Yêu cầu hỗ trợ của bạn đã bị từ chối";

let client: PrismaClient;
let fx: Fixtures;
const registry: Registry = emptyRegistry();

beforeAll(async () => {
  ({ client } = await connectTestDatabase());
  await assertCleanSlate(client);
  fx = await createFixtures(client, registry);
});

afterAll(async () => {
  try {
    const report = await cleanupFixtures(client, registry);
    const leftovers = Object.entries(report.residual).filter(([, count]) => count > 0);
    if (report.failures.length > 0 || leftovers.length > 0) {
      throw new Error(
        `Dọn fixture chưa sạch. Lỗi: [${report.failures.join("; ")}]. Còn sót theo ID đã ghi: ${JSON.stringify(report.residual)}.`,
      );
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

const createBody = () => ({
  projectCode: fx.projects.ok.code,
  subject: "Không xuất được báo cáo",
  description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
  priority: "HIGH",
  firstResponseTargetMinutes: 54,
  resolutionTargetMinutes: 480,
});

// Tạo ticket PENDING_REVIEW qua API thật, ghi ID vào registry ngay khi response trả về để afterAll dọn đúng.
async function createPending(): Promise<{ id: string; ticketId: bigint }> {
  const response = await request(appOn(client))
    .post("/api/v1/tickets")
    .set("Authorization", await tokenOf(fx.customerA.id))
    .send(createBody());
  if (response.status === 201) registry.tickets.push(BigInt(response.body.data.id));
  expect(response.status).toBe(201);
  return { id: response.body.data.id, ticketId: BigInt(response.body.data.id) };
}

const rejectAs = async (app: ReturnType<typeof appOn>, userId: bigint, id: string, body: unknown) =>
  request(app)
    .post(`/api/v1/tickets/${id}/reject`)
    .set("Authorization", await tokenOf(userId))
    .send(body as object);

const getAs = async (userId: bigint, id: string) =>
  request(appOn(client)).get(`/api/v1/tickets/${id}`).set("Authorization", await tokenOf(userId));

// Trạng thái DB của một ticket, đọc trực tiếp (không qua API).
async function snapshot(ticketId: bigint) {
  const [ticket, review, events, notifications, slaCycles, claims, assignments] = await Promise.all([
    client.ticket.findUniqueOrThrow({ where: { id: ticketId } }),
    client.ticketIntakeReview.findUniqueOrThrow({ where: { ticketId } }),
    client.ticketEvent.findMany({ where: { ticketId }, orderBy: { id: "asc" } }),
    client.userNotification.findMany({ where: { ticketId }, orderBy: { id: "asc" } }),
    client.ticketSlaCycle.count({ where: { ticketId } }),
    client.ticketClaimRequest.count({ where: { ticketId } }),
    client.ticketAssignmentHistory.count({ where: { ticketId } }),
  ]);
  return { ticket, review, events, notifications, slaCycles, claims, assignments };
}

const rowCounts = async () => ({
  tickets: await client.ticket.count(),
  reviews: await client.ticketIntakeReview.count(),
  events: await client.ticketEvent.count(),
  notifications: await client.userNotification.count(),
  slaCycles: await client.ticketSlaCycle.count(),
  auditLogs: await client.auditLog.count(),
});

describe("POST /tickets/{id}/reject trên MySQL thật", () => {
  it("Admin từ chối: ticket, review, event, thông báo đúng giá trị, không SLA, claim, phân công hay audit", async () => {
    const { id, ticketId } = await createPending();
    const before = await snapshot(ticketId);
    const auditBefore = await client.auditLog.count();

    const response = await rejectAs(appOn(client), fx.admin.id, id, { rejectionReason: `  ${REASON} ` });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.data).toMatchObject({
      id,
      requesterId: String(fx.customerA.id),
      assignedAgentId: null,
      intakeStatus: "REJECTED",
      processingStatus: null,
      priority: null,
      acceptedAt: null,
      review: {
        proposed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
        confirmed: null,
        reviewedAt: NOW.toISOString(),
        adjustmentReason: null,
        rejectionReason: REASON,
        reviewedByUserId: String(fx.admin.id),
      },
      sla: [],
    });

    const after = await snapshot(ticketId);
    // ticket: chỉ intake_status và updated_at đổi; các trường vận hành vẫn null.
    expect(after.ticket).toMatchObject({
      intakeStatus: "REJECTED",
      processingStatus: null,
      priority: null,
      slaPolicyId: null,
      firstResponseTargetMinutes: null,
      resolutionTargetMinutes: null,
      acceptedAt: null,
      assignedAgentId: null,
      subject: before.ticket.subject,
      description: before.ticket.description,
      requesterId: fx.customerA.id,
      updatedAt: NOW,
    });
    // review: đề xuất gốc giữ nguyên, thêm Admin, thời điểm và lý do đã trim.
    expect(after.review).toMatchObject({
      proposedPriority: before.review.proposedPriority,
      proposedSlaPolicyId: before.review.proposedSlaPolicyId,
      proposedFirstResponseTargetMinutes: before.review.proposedFirstResponseTargetMinutes,
      proposedResolutionTargetMinutes: before.review.proposedResolutionTargetMinutes,
      reviewedByUserId: fx.admin.id,
      reviewedAt: NOW,
      adjustmentReason: null,
      rejectionReason: REASON,
    });
    // event: TICKET_CREATED giữ nguyên, thêm đúng một INTAKE_REJECTED.
    expect(after.events.map((event) => event.eventType)).toEqual(["TICKET_CREATED", "INTAKE_REJECTED"]);
    expect(after.events[1]).toMatchObject({
      actorUserId: fx.admin.id,
      visibility: "CUSTOMER_VISIBLE",
      relatedMessageId: null,
      beforeData: { intakeStatus: "PENDING_REVIEW" },
      afterData: { intakeStatus: "REJECTED" },
      metadata: null,
      createdAt: NOW,
    });
    // thông báo: đúng một dòng cho requester.
    expect(after.notifications).toHaveLength(1);
    expect(after.notifications[0]).toMatchObject({
      recipientUserId: fx.customerA.id,
      ticketId,
      eventType: "INTAKE_REJECTED",
      title: NOTIFICATION_TITLE,
      body: `Ticket #${id} đã bị từ chối. Lý do: ${REASON}`,
      payload: null,
      readAt: null,
      createdAt: NOW,
    });
    expect(after.notifications[0]!.body).not.toContain(before.ticket.subject);
    // không có SLA, claim, phân công hay audit_logs.
    expect([after.slaCycles, after.claims, after.assignments]).toEqual([0, 0, 0]);
    expect(await client.auditLog.count()).toBe(auditBefore);
    expect(await client.auditLog.count({ where: { actorUserId: fx.admin.id } })).toBe(0);
  });

  it("Customer sở hữu thấy lý do và không thấy Admin, Customer khác và Agent nhận 404", async () => {
    const { id } = await createPending();
    expect((await rejectAs(appOn(client), fx.admin.id, id, { rejectionReason: REASON })).status).toBe(200);

    const owner = await getAs(fx.customerA.id, id);
    expect(owner.status).toBe(200);
    expect(owner.body.data).toMatchObject({
      intakeStatus: "REJECTED",
      processingStatus: null,
      review: { confirmed: null, rejectionReason: REASON, reviewedAt: NOW.toISOString() },
      sla: [],
    });
    expect(owner.body.data.review).not.toHaveProperty("reviewedByUserId");
    expect(owner.body.data).not.toHaveProperty("requesterId");

    expect((await getAs(fx.customerB.id, id)).status).toBe(404);
    expect((await getAs(fx.agent.id, id)).status).toBe(404);
  });

  it("sai vai trò: 403 và DB không đổi", async () => {
    const { id } = await createPending();
    const before = await rowCounts();

    for (const userId of [fx.customerA.id, fx.customerB.id, fx.agent.id]) {
      const response = await rejectAs(appOn(client), userId, id, { rejectionReason: REASON });
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("FORBIDDEN");
    }
    expect((await snapshot(BigInt(id))).ticket.intakeStatus).toBe("PENDING_REVIEW");
    expect(await rowCounts()).toEqual(before);
  });

  it("ID hoặc body sai: 400 hoặc 422 và DB không đổi", async () => {
    const { id } = await createPending();
    const before = await rowCounts();
    const app = appOn(client);

    expect((await rejectAs(app, fx.admin.id, "abc", { rejectionReason: REASON })).status).toBe(400);
    expect((await rejectAs(app, fx.admin.id, "0", { rejectionReason: REASON })).status).toBe(400);
    for (const bad of [{}, { rejectionReason: "   " }, { rejectionReason: "a".repeat(1001) }, { rejectionReason: REASON, x: 1 }]) {
      const response = await rejectAs(app, fx.admin.id, id, bad);
      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
    }
    expect((await snapshot(BigInt(id))).ticket.intakeStatus).toBe("PENDING_REVIEW");
    expect(await rowCounts()).toEqual(before);
  });

  it("ticket không tồn tại: 404 NOT_FOUND và DB không đổi", async () => {
    const before = await rowCounts();

    const response = await rejectAs(appOn(client), fx.admin.id, MAX_ID, { rejectionReason: REASON });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
    expect(await rowCounts()).toEqual(before);
  });

  it("reject lần hai trên ticket đã REJECTED: 409, lý do và thời điểm đầu giữ nguyên, không thêm event hay thông báo", async () => {
    const { id, ticketId } = await createPending();
    expect((await rejectAs(appOn(client), fx.admin.id, id, { rejectionReason: REASON })).status).toBe(200);
    const afterFirst = await snapshot(ticketId);
    const counts = await rowCounts();

    const second = await rejectAs(appOn(client), fx.admin.id, id, { rejectionReason: "Lý do khác." });

    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("STATE_CONFLICT");
    expect(await snapshot(ticketId)).toEqual(afterFirst);
    expect(await rowCounts()).toEqual(counts);
  });

  it("ticket đã ACCEPTED (dựng trực tiếp vì Accept chưa có): 409 và ticket, review, event, thông báo không đổi", async () => {
    const { id, ticketId } = await createPending();
    // Đủ trường theo CHECK tickets_intake_fields_chk và tickets_intake_refs_chk của migration init:
    // ACCEPTED/OPEN, priority chính thức, sla_policy_id, hai target và accepted_at đều khác null.
    const policy = await client.slaPolicy.findUniqueOrThrow({ where: { id: fx.highPolicy.id } });
    await client.ticket.update({
      where: { id: ticketId },
      data: {
        intakeStatus: "ACCEPTED",
        processingStatus: "OPEN",
        priority: policy.priority,
        slaPolicyId: policy.id,
        firstResponseTargetMinutes: policy.firstResponseTargetMinutes,
        resolutionTargetMinutes: policy.resolutionTargetMinutes,
        acceptedAt: NOW,
      },
    });
    // Mốc ngay trước request, sau khi fixture hợp lệ đã được dựng.
    const before = await snapshot(ticketId);
    expect(before.ticket).toMatchObject({ intakeStatus: "ACCEPTED", processingStatus: "OPEN", priority: "HIGH" });
    const counts = await rowCounts();

    const response = await rejectAs(appOn(client), fx.admin.id, id, { rejectionReason: REASON });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STATE_CONFLICT");
    expect(await snapshot(ticketId)).toEqual(before);
    expect(await rowCounts()).toEqual(counts);
  });
});

class InjectedFailure extends Error {
  override name = "InjectedFailure";
}

type FailPoint = "ticketEvent.create" | "userNotification.create";

// Proxy chỉ có trong test: mọi lần ghi của reject chạy THẬT trong $transaction và được ghi vào trace;
// riêng điểm failOn bị ép ném lỗi ngay khi gọi (chưa ghi dòng nào cho điểm đó).
function tracingClient(db: PrismaClient, trace: string[], failOn: FailPoint | null): PrismaClient {
  const watched: Record<string, string[]> = {
    ticket: ["updateMany"],
    ticketIntakeReview: ["update"],
    ticketEvent: ["create"],
    userNotification: ["create"],
  };
  const wrapTx = (tx: Prisma.TransactionClient): Prisma.TransactionClient =>
    new Proxy(tx, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        const methods = typeof prop === "string" ? watched[prop] : undefined;
        if (!methods) return value;
        return new Proxy(value, {
          get(model, method) {
            if (typeof method !== "string" || !methods.includes(method)) return Reflect.get(model, method, model);
            const name = `${String(prop)}.${method}`;
            return async (args: unknown) => {
              trace.push(name);
              if (name === failOn) throw new InjectedFailure(`Ngắt có chủ đích tại ${name}.`);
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

describe("rollback khi một lần ghi bắt buộc của reject thất bại", () => {
  const cases: { failOn: FailPoint; expectedTrace: string[] }[] = [
    {
      failOn: "ticketEvent.create",
      expectedTrace: ["ticket.updateMany", "ticketIntakeReview.update", "ticketEvent.create"],
    },
    {
      failOn: "userNotification.create",
      expectedTrace: ["ticket.updateMany", "ticketIntakeReview.update", "ticketEvent.create", "userNotification.create"],
    },
  ];

  it.each(cases)(
    "lỗi tại $failOn: toàn bộ nhóm bị rollback (kiểm TRƯỚC khi dọn fixture), sau đó reject hợp lệ vẫn thành công",
    async ({ failOn, expectedTrace }) => {
      const { id, ticketId } = await createPending();
      const before = await snapshot(ticketId);
      const counts = await rowCounts();
      const trace: string[] = [];
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const response = await rejectAs(appOn(tracingClient(client, trace, failOn)), fx.admin.id, id, {
          rejectionReason: REASON,
        });

        // 1. Các lần ghi trước điểm lỗi đã chạy thật, điểm lỗi là lần gọi cuối.
        expect(trace).toEqual(expectedTrace);

        // 2. Phản hồi lỗi chung, không lộ chi tiết ngắt.
        expect(response.status).toBe(500);
        expect(response.body.error).toMatchObject({ code: "INTERNAL_ERROR", requestId: expect.any(String) });
        expect(response.text).not.toContain("Ngắt có chủ đích");
        expect(logged).toHaveBeenCalled();

        // 3. Rollback: ticket còn PENDING_REVIEW, review chưa có quyết định, không event hay thông báo mới.
        const after = await snapshot(ticketId);
        expect(after.ticket.intakeStatus).toBe("PENDING_REVIEW");
        expect(after.review).toEqual(before.review);
        expect(after.review).toMatchObject({ reviewedByUserId: null, reviewedAt: null, rejectionReason: null });
        expect(after.events.map((event) => event.eventType)).toEqual(["TICKET_CREATED"]);
        expect(after.notifications).toEqual([]);
        expect(await rowCounts()).toEqual(counts);

        // 4. Ticket vẫn duyệt được: không còn khóa hay trạng thái nửa chừng.
        const retry = await rejectAs(appOn(client), fx.admin.id, id, { rejectionReason: REASON });
        expect(retry.status).toBe(200);
        const done = await snapshot(ticketId);
        expect(done.ticket.intakeStatus).toBe("REJECTED");
        expect(done.events.map((event) => event.eventType)).toEqual(["TICKET_CREATED", "INTAKE_REJECTED"]);
        expect(done.notifications).toHaveLength(1);
      } finally {
        logged.mockRestore();
      }
    },
  );
});

// ---- Ca cạnh tranh qua ba kết nối độc lập ----

const WAIT_BUDGET_MS = 15_000;
// Giao dịch giữ khóa sống lâu hơn mặc định 5 giây của Prisma, nhưng vẫn hữu hạn.
const HELD_TX_TIMEOUT_MS = 40_000;
// MySQL: ER_LOCK_NOWAIT, "Statement aborted because lock(s) could not be acquired immediately".
const LOCK_NOWAIT = "3572";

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

interface UpdateHooks {
  // Gọi ngay trước khi ticket.updateMany được phát đi (chưa chắc MySQL đã nhận câu lệnh).
  before?: () => void;
  // Được await sau khi ticket.updateMany thật đã xong, nghĩa là giao dịch đang giữ khóa hàng.
  after?: () => Promise<void>;
}

// Proxy chỉ có trong test, bọc ticket.updateMany (câu cập nhật có điều kiện của reject) bằng hook.
function hookedClient(db: PrismaClient, hooks: UpdateHooks): PrismaClient {
  const wrapTx = (tx: Prisma.TransactionClient): Prisma.TransactionClient =>
    new Proxy(tx, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (prop !== "ticket") return value;
        return new Proxy(value, {
          get(model, method) {
            if (method !== "updateMany") return Reflect.get(model, method, model);
            return async (args: Parameters<typeof model.updateMany>[0]) => {
              hooks.before?.();
              const result = await model.updateMany(args);
              await hooks.after?.();
              return result;
            };
          },
        });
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

describe("hai Admin cùng từ chối một ticket qua hai kết nối độc lập", () => {
  it("giao dịch đầu giữ khóa (NOWAIT báo 3572), request hai tới bước cập nhật rồi chỉ trả lời sau khi nhả khóa: 200 và 409, một quyết định", async () => {
    // Kết nối 1 là kết nối chính, kết nối 2 và 3 tạo riêng cho ca này và chỉ đóng sau khi mọi request đã kết thúc.
    const secondDb = (await connectTestDatabase()).client;
    let probeDb: PrismaClient | undefined;
    const { id, ticketId } = await createPending();

    const reasonFirst = "Lý do của giao dịch đầu.";
    const reasonSecond = "Lý do của giao dịch hai.";
    // Thứ tự các mốc, dùng để kiểm quan hệ trước/sau thay cho sleep.
    const order: string[] = [];
    const mark = (event: string) => order.push(event);

    let markHeld!: () => void;
    let release!: () => void;
    let markSecondAtUpdate!: () => void;
    const held = new Promise<void>((resolve) => (markHeld = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    const secondAtUpdate = new Promise<void>((resolve) => (markSecondAtUpdate = resolve));

    const started: Promise<request.Response>[] = [];
    let first: Promise<request.Response> | undefined;
    let second: Promise<request.Response> | undefined;
    let probeCode: string | undefined;

    try {
      probeDb = (await connectTestDatabase()).client;

      // Request 1 (kết nối 1): sau cập nhật có điều kiện thật, giữ giao dịch tại cổng cho tới khi test nhả.
      const firstApp = appOn(
        hookedClient(client, {
          after: async () => {
            mark("tx1-held");
            markHeld();
            await withDeadline(released, "cổng nhả giao dịch đầu", HELD_TX_TIMEOUT_MS - 5_000);
          },
        }),
      );
      first = rejectAs(firstApp, fx.admin.id, id, { rejectionReason: reasonFirst });
      started.push(first);
      await withDeadline(held, "giao dịch đầu giữ khóa hàng");

      // Kết nối 3: NOWAIT phải bị từ chối với 3572 vì dòng ticket đang bị giao dịch đầu khóa.
      // Giao dịch quan sát tự kết thúc (commit) khi callback trả về, trước khi test đi tiếp.
      const probe = await probeDb.$transaction(
        async (tx) =>
          rejectedByMysql(tx.$queryRaw`SELECT id FROM tickets WHERE id = ${ticketId} FOR UPDATE NOWAIT`),
        { timeout: 10_000 },
      );
      probeCode = probe.code;
      mark("probe-nowait-rejected");
      expect(probe.code, probe.message).toBe(LOCK_NOWAIT);

      // Request 2 (kết nối 2): phát tín hiệu ngay trước khi gọi cập nhật có điều kiện.
      const secondApp = appOn(hookedClient(secondDb, { before: () => (mark("req2-at-update"), markSecondAtUpdate()) }));
      second = rejectAs(secondApp, fx.admin.id, id, { rejectionReason: reasonSecond }).then((response) => {
        mark("req2-settled");
        return response;
      });
      started.push(second);
      await withDeadline(secondAtUpdate, "request hai tới bước cập nhật có điều kiện");
    } finally {
      // Luôn nhả cổng, kể cả khi thăm dò hoặc assertion lỗi, rồi đợi mọi request đã khởi chạy kết thúc
      // trước khi test kết thúc (để afterAll không dọn đua với giao dịch còn dở). Mọi bước chờ đều hữu hạn.
      mark("release");
      release();
      await Promise.allSettled(
        started.map((promise, index) => withDeadline(promise, `request Reject thứ ${index + 1} kết thúc`, 30_000)),
      );
      // Chỉ ngắt các client riêng sau khi request đã kết thúc.
      await Promise.allSettled([secondDb.$disconnect(), probeDb?.$disconnect()]);
    }

    // Từ đây mọi request đã kết thúc. Kết quả HTTP:
    const [firstResponse, secondResponse] = await Promise.all([first!, second!]);
    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(409);
    expect(secondResponse.body.error.code).toBe("STATE_CONFLICT");

    // Quan hệ trước/sau: khóa đã giữ trước khi thăm dò, thăm dò trước khi request hai tới bước cập nhật,
    // và request hai chỉ được trả lời sau khi khóa được nhả.
    expect(probeCode).toBe(LOCK_NOWAIT);
    expect(order).toEqual(["tx1-held", "probe-nowait-rejected", "req2-at-update", "release", "req2-settled"]);

    // Số bản ghi cuối: đúng một quyết định, của giao dịch giữ khóa.
    const after = await snapshot(ticketId);
    expect(after.ticket.intakeStatus).toBe("REJECTED");
    expect(after.review).toMatchObject({ reviewedByUserId: fx.admin.id, rejectionReason: reasonFirst });
    expect(after.events.filter((event) => event.eventType === "INTAKE_REJECTED")).toHaveLength(1);
    expect(after.events).toHaveLength(2);
    expect(after.notifications).toHaveLength(1);
    expect(after.notifications[0]!.body).toContain(reasonFirst);
    expect(after.notifications[0]!.body).not.toContain(reasonSecond);
  });
});
