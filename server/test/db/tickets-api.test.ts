// Mức kiểm: API trong tiến trình (supertest + createApp thật) chạy trên MySQL thật, đích helpdesk_test.
// Khác các test API cũ: fixture và ticket được COMMIT thật để $transaction của service chạy thật, rồi dọn theo ID.
// Không xóa tự động theo tiền tố: fixture sót hoặc policy ACTIVE ở HIGH/LOW làm bộ test dừng ngay ở beforeAll.
// Giới hạn: một connection pool, chưa có phép thử hai connection tranh khóa; chưa chạy qua UI hay npm start.
// Lượt viết này mới qua typecheck, chưa chạy trên MySQL (cần duyệt riêng).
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

const body = (overrides: Record<string, unknown> = {}) => ({
  projectCode: fx.projects.ok.code,
  subject: "Không xuất được báo cáo",
  description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
  priority: "HIGH",
  firstResponseTargetMinutes: 54,
  resolutionTargetMinutes: 480,
  ...overrides,
});

// Ghi ID ticket vào registry ngay khi response trả về để afterAll dọn đúng.
async function postTicket(app: ReturnType<typeof appOn>, userId: bigint, payload: unknown) {
  const response = await request(app).post("/api/v1/tickets").set("Authorization", await tokenOf(userId)).send(payload as object);
  if (response.status === 201) registry.tickets.push(BigInt(response.body.data.id));
  return response;
}

const getTicket = async (app: ReturnType<typeof appOn>, userId: bigint, id: string) =>
  request(app).get(`/api/v1/tickets/${id}`).set("Authorization", await tokenOf(userId));

const rowCounts = async () => ({
  tickets: await client.ticket.count(),
  reviews: await client.ticketIntakeReview.count(),
  events: await client.ticketEvent.count(),
});

const withoutRequestId = ({ error: { requestId: _omit, ...rest } }: { error: { requestId: string } }) => rest;

describe("GET /sla-options trên MySQL thật", () => {
  it("Customer đọc lựa chọn từ policy ACTIVE của HIGH, LOW chưa có policy trả 404", async () => {
    const app = appOn(client);
    const high = await request(app).get("/api/v1/sla-options?priority=HIGH").set("Authorization", await tokenOf(fx.customerA.id));
    const low = await request(app).get("/api/v1/sla-options?priority=LOW").set("Authorization", await tokenOf(fx.customerA.id));

    expect(high.status).toBe(200);
    expect(high.body.data.defaults).toEqual({ firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 });
    const first = high.body.data.options.firstResponseMinutes as { adjustmentPercent: number; targetMinutes: number }[];
    const resolution = high.body.data.options.resolutionMinutes as { adjustmentPercent: number; targetMinutes: number }[];
    for (const list of [first, resolution]) {
      expect(list).toHaveLength(41);
      expect(list.map((option) => option.adjustmentPercent)).toEqual(Array.from({ length: 41 }, (_, i) => i - 20));
    }
    expect([first[0], first[20], first[40]].map((o) => o!.targetMinutes)).toEqual([48, 60, 72]);
    expect([resolution[0], resolution[20], resolution[40]].map((o) => o!.targetMinutes)).toEqual([384, 480, 576]);
    // Giữ mục trùng: −19% và −18% cùng 49 phút.
    expect(first.filter((o) => o.targetMinutes === 49).map((o) => o.adjustmentPercent)).toEqual([-19, -18]);
    expect(low.status).toBe(404);
    expect(low.body.error.code).toBe("NOT_FOUND");
  });
});

describe("POST /tickets và GET /tickets/{id} trên MySQL thật", () => {
  it("tạo ticket: ba bản ghi đúng giá trị, các trường vận hành null, không SLA cycle, thông báo hay phân công", async () => {
    const app = appOn(client);
    const response = await postTicket(app, fx.customerA.id, body());

    expect(response.status).toBe(201);
    const id = BigInt(response.body.data.id);
    expect(response.headers.location).toBe(`/api/v1/tickets/${id}`);
    expect(response.body.data).toMatchObject({
      intakeStatus: "PENDING_REVIEW",
      processingStatus: null,
      priority: null,
      acceptedAt: null,
      createdAt: NOW.toISOString(),
      project: { code: fx.projects.ok.code, name: "Dự án G6 ok" },
      review: {
        proposed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
        confirmed: null,
        reviewedAt: null,
        adjustmentReason: null,
        rejectionReason: null,
      },
      sla: [],
    });

    expect(await client.ticket.findUniqueOrThrow({ where: { id } })).toMatchObject({
      projectId: fx.projects.ok.id,
      requesterId: fx.customerA.id,
      createdByUserId: fx.customerA.id,
      intakeStatus: "PENDING_REVIEW",
      processingStatus: null,
      priority: null,
      slaPolicyId: null,
      firstResponseTargetMinutes: null,
      resolutionTargetMinutes: null,
      acceptedAt: null,
      assignedAgentId: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(await client.ticketIntakeReview.findUniqueOrThrow({ where: { ticketId: id } })).toMatchObject({
      proposedPriority: "HIGH",
      proposedSlaPolicyId: fx.highPolicy.id,
      proposedFirstResponseTargetMinutes: 54,
      proposedResolutionTargetMinutes: 480,
      reviewedByUserId: null,
      reviewedAt: null,
      adjustmentReason: null,
      rejectionReason: null,
    });
    const events = await client.ticketEvent.findMany({ where: { ticketId: id } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: "TICKET_CREATED",
      visibility: "CUSTOMER_VISIBLE",
      actorUserId: fx.customerA.id,
      relatedMessageId: null,
      beforeData: null,
      afterData: null,
      metadata: null,
      createdAt: NOW,
    });
    expect(await client.ticketSlaCycle.count({ where: { ticketId: id } })).toBe(0);
    expect(await client.userNotification.count({ where: { ticketId: id } })).toBe(0);
    expect(await client.ticketMessage.count({ where: { ticketId: id } })).toBe(0);
    expect(await client.ticketClaimRequest.count({ where: { ticketId: id } })).toBe(0);
    expect(await client.ticketAssignmentHistory.count({ where: { ticketId: id } })).toBe(0);
  });

  it("Customer sở hữu và Admin đọc được, Customer khác và Agent nhận 404 giống ID không tồn tại", async () => {
    const app = appOn(client);
    const created = await postTicket(app, fx.customerA.id, body());
    const id = created.body.data.id as string;

    const owner = await getTicket(app, fx.customerA.id, id);
    const admin = await getTicket(app, fx.admin.id, id);
    const otherCustomer = await getTicket(app, fx.customerB.id, id);
    const missing = await getTicket(app, fx.customerB.id, MAX_ID);
    const agent = await getTicket(app, fx.agent.id, id);

    expect(owner.status).toBe(200);
    expect(owner.body).toEqual({ data: created.body.data });
    expect(admin.status).toBe(200);
    expect(admin.body.data).toMatchObject({
      id,
      requesterId: String(fx.customerA.id),
      assignedAgentId: null,
      review: { reviewedByUserId: null, confirmed: null },
    });
    expect(otherCustomer.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(withoutRequestId(otherCustomer.body)).toEqual(withoutRequestId(missing.body));
    expect(agent.status).toBe(404);
    expect(agent.body.error.code).toBe("NOT_FOUND");
  });

  it("hai request hợp lệ gửi riêng tạo hai ticket với hai ID khác nhau", async () => {
    const app = appOn(client);
    const before = await rowCounts();

    const first = await postTicket(app, fx.customerA.id, body());
    const second = await postTicket(app, fx.customerA.id, body());

    expect([first.status, second.status]).toEqual([201, 201]);
    expect(second.body.data.id).not.toBe(first.body.data.id);
    expect(await rowCounts()).toEqual({ tickets: before.tickets + 2, reviews: before.reviews + 2, events: before.events + 2 });
  });

  it("mã không tồn tại và mã của Customer khác trả cùng status, code, message và không ghi gì", async () => {
    const app = appOn(client);
    const before = await rowCounts();

    const missing = await postTicket(app, fx.customerA.id, body({ projectCode: `${fx.projects.ok.code}-khong-co` }));
    const otherCustomers = await postTicket(app, fx.customerA.id, body({ projectCode: fx.projects.ofCustomerB.code }));

    expect(missing.status).toBe(404);
    expect(otherCustomers.status).toBe(404);
    expect(otherCustomers.body.error.code).toBe("PROJECT_CODE_INVALID");
    expect(withoutRequestId(otherCustomers.body)).toEqual(withoutRequestId(missing.body));
    expect(otherCustomers.body.error.message).toBe("Mã dự án không hợp lệ.");
    expect(await rowCounts()).toEqual(before);
  });

  it.each([
    ["chưa bàn giao", "notHandedOver"],
    ["ngày bàn giao ở tương lai", "handedOverInFuture"],
    ["chính sách hỗ trợ INACTIVE", "inactiveSupportPolicy"],
    ["hết bảo hành quá 1 ms", "warrantyExpired"],
  ] as const)("dự án %s trả 422 PROJECT_NOT_ELIGIBLE và không ghi gì", async (_name, key) => {
    const app = appOn(client);
    const before = await rowCounts();

    const response = await postTicket(app, fx.customerA.id, body({ projectCode: fx.projects[key].code }));

    expect(response.status).toBe(422);
    expect(response.body.error).toMatchObject({
      code: "PROJECT_NOT_ELIGIBLE",
      message: "Dự án này hiện không đủ điều kiện hỗ trợ.",
    });
    expect(await rowCounts()).toEqual(before);
  });

  it("đúng hạn bảo hành (now = bàn giao + 90 ngày) vẫn tạo được ticket", async () => {
    const response = await postTicket(appOn(client), fx.customerA.id, body({ projectCode: fx.projects.warrantyExact.code }));

    expect(response.status).toBe(201);
    expect(response.body.data.project.code).toBe(fx.projects.warrantyExact.code);
  });

  it.each([
    ["Priority chưa có policy ACTIVE", { priority: "LOW" }],
    ["mốc First Response dưới −20% (47)", { firstResponseTargetMinutes: 47 }],
    ["mốc First Response trên +20% (73)", { firstResponseTargetMinutes: 73 }],
    ["mốc Resolution nằm giữa hai mức (479)", { resolutionTargetMinutes: 479 }],
    ["mốc Resolution trên +20% (577)", { resolutionTargetMinutes: 577 }],
  ])("%s trả 422 SLA_OPTION_INVALID và không ghi gì", async (_name, override) => {
    const app = appOn(client);
    const before = await rowCounts();

    const response = await postTicket(app, fx.customerA.id, body(override));

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("SLA_OPTION_INVALID");
    expect(await rowCounts()).toEqual(before);
  });

  it("số phút thuộc tập 41 mức như 55 (−9%) và 68 (+13%) được nhận và lưu nguyên giá trị", async () => {
    const app = appOn(client);

    for (const minutes of [55, 68]) {
      const response = await postTicket(app, fx.customerA.id, body({ firstResponseTargetMinutes: minutes }));

      expect(response.status).toBe(201);
      const review = await client.ticketIntakeReview.findUniqueOrThrow({ where: { ticketId: BigInt(response.body.data.id) } });
      expect(review.proposedFirstResponseTargetMinutes).toBe(minutes);
    }
  });

  it("policy ACTIVE đổi giữa lúc tải lựa chọn và lúc gửi: số phút cũ bị từ chối, số phút thuộc tập mới được nhận", async () => {
    const app = appOn(client);
    await client.slaPolicy.update({ where: { id: fx.highPolicy.id }, data: { firstResponseTargetMinutes: 90 } });
    try {
      const before = await rowCounts();

      // 54 hợp lệ với policy 60 phút nhưng nằm dưới −20% (72) của policy 90 phút.
      const stale = await postTicket(app, fx.customerA.id, body({ firstResponseTargetMinutes: 54 }));
      expect(stale.status).toBe(422);
      expect(stale.body.error.code).toBe("SLA_OPTION_INVALID");
      expect(stale.body.error.details).toEqual([{ field: "firstResponseTargetMinutes", message: expect.any(String) }]);
      expect(await rowCounts()).toEqual(before);

      const fresh = await postTicket(app, fx.customerA.id, body({ firstResponseTargetMinutes: 81 }));
      expect(fresh.status).toBe(201);
      expect(fresh.body.data.review.proposed.firstResponseTargetMinutes).toBe(81);
    } finally {
      // Khôi phục policy fixture do chính lượt test tạo, để các ca sau dùng lại mốc 60 phút.
      await client.slaPolicy.update({ where: { id: fx.highPolicy.id }, data: { firstResponseTargetMinutes: 60 } });
    }
  });

  it("đọc ticket đã được chấp nhận: giá trị chính thức, lý do điều chỉnh và hai chu kỳ SLA", async () => {
    const acceptedAt = new Date(NOW.getTime() + 60_000);
    const ticket = await client.ticket.create({
      data: {
        projectId: fx.projects.ok.id,
        requesterId: fx.customerA.id,
        createdByUserId: fx.customerA.id,
        subject: "Ticket đã duyệt",
        description: "Mô tả",
        intakeStatus: "ACCEPTED",
        processingStatus: "OPEN",
        priority: "HIGH",
        slaPolicyId: fx.highPolicy.id,
        firstResponseTargetMinutes: 60,
        resolutionTargetMinutes: 480,
        acceptedAt,
        createdAt: NOW,
        updatedAt: acceptedAt,
      },
    });
    registry.tickets.push(ticket.id);
    await client.ticketIntakeReview.create({
      data: {
        ticketId: ticket.id,
        proposedPriority: "HIGH",
        proposedSlaPolicyId: fx.highPolicy.id,
        proposedFirstResponseTargetMinutes: 54,
        proposedResolutionTargetMinutes: 480,
        reviewedByUserId: fx.admin.id,
        reviewedAt: acceptedAt,
        adjustmentReason: "Giữ mốc mặc định.",
      },
    });
    for (const [slaType, targetMinutes] of [["FIRST_RESPONSE", 60], ["RESOLUTION", 480]] as const) {
      await client.ticketSlaCycle.create({
        data: {
          ticketId: ticket.id,
          slaType,
          cycleNumber: 1,
          targetMinutes,
          startedAt: acceptedAt,
          dueAt: new Date(acceptedAt.getTime() + targetMinutes * 60_000),
          status: "ACTIVE",
        },
      });
    }
    const app = appOn(client);

    const customer = await getTicket(app, fx.customerA.id, String(ticket.id));
    const admin = await getTicket(app, fx.admin.id, String(ticket.id));

    expect(customer.status).toBe(200);
    expect(customer.body.data).toMatchObject({
      intakeStatus: "ACCEPTED",
      processingStatus: "OPEN",
      priority: "HIGH",
      acceptedAt: acceptedAt.toISOString(),
      review: {
        proposed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
        confirmed: { priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
        reviewedAt: acceptedAt.toISOString(),
        adjustmentReason: "Giữ mốc mặc định.",
        rejectionReason: null,
      },
    });
    expect(customer.body.data.sla.map((cycle: { type: string }) => cycle.type)).toEqual(["FIRST_RESPONSE", "RESOLUTION"]);
    expect(customer.body.data.sla[0]).toEqual({
      type: "FIRST_RESPONSE",
      status: "ACTIVE",
      targetMinutes: 60,
      startedAt: acceptedAt.toISOString(),
      dueAt: new Date(acceptedAt.getTime() + 60 * 60_000).toISOString(),
      completedAt: null,
      breachedAt: null,
    });
    expect(customer.text).not.toContain("reviewedByUserId");
    expect(customer.text).not.toContain("requesterId");
    expect(admin.body.data.review.reviewedByUserId).toBe(String(fx.admin.id));
  });
});

class InjectedFailure extends Error {
  override name = "InjectedFailure";
}

// Proxy chỉ có trong test: cho ticket.create và ticketIntakeReview.create chạy THẬT trong $transaction,
// rồi làm ticketEvent.create ném lỗi. Ghi lại thứ tự và ID ticket đã được MySQL cấp.
function failingEventClient(db: PrismaClient, trace: { order: string[]; ticketId: bigint | null }): PrismaClient {
  const wrapTx = (tx: Prisma.TransactionClient): Prisma.TransactionClient =>
    new Proxy(tx, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (prop === "ticket") {
          return new Proxy(value, {
            get(model, method) {
              if (method !== "create") return Reflect.get(model, method, model);
              return async (args: unknown) => {
                const row = await model.create(args);
                trace.order.push("ticket.create");
                trace.ticketId = row.id;
                return row;
              };
            },
          });
        }
        if (prop === "ticketIntakeReview") {
          return new Proxy(value, {
            get(model, method) {
              if (method !== "create") return Reflect.get(model, method, model);
              return async (args: unknown) => {
                const row = await model.create(args);
                trace.order.push("ticketIntakeReview.create");
                return row;
              };
            },
          });
        }
        if (prop === "ticketEvent") {
          return new Proxy(value, {
            get(model, method) {
              if (method !== "create") return Reflect.get(model, method, model);
              return async () => {
                trace.order.push("ticketEvent.create");
                throw new InjectedFailure("Ngắt có chủ đích khi ghi TICKET_CREATED.");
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

describe("rollback khi ghi TICKET_CREATED thất bại", () => {
  it("ticket và intake review đã chạy thật nhưng bị rollback, kiểm TRƯỚC khi dọn fixture", async () => {
    const trace: { order: string[]; ticketId: bigint | null } = { order: [], ticketId: null };
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const before = await rowCounts();

      const response = await request(appOn(failingEventClient(client, trace)))
        .post("/api/v1/tickets")
        .set("Authorization", await tokenOf(fx.customerA.id))
        .send(body());

      // Ghi ID MySQL đã cấp vào registry trước mọi khẳng định, để dọn được cả khi khẳng định thất bại.
      if (trace.ticketId !== null) registry.tickets.push(trace.ticketId);

      // 1. Hai lệnh tạo ticket và review đã chạy thật, rồi lệnh ghi sự kiện mới bị ép lỗi.
      expect(trace.order).toEqual(["ticket.create", "ticketIntakeReview.create", "ticketEvent.create"]);
      expect(trace.ticketId).not.toBeNull();

      // 2. Phản hồi là lỗi chung, không lộ chi tiết ngắt.
      expect(response.status).toBe(500);
      expect(response.body.error).toMatchObject({ code: "INTERNAL_ERROR", requestId: expect.any(String) });
      expect(response.text).not.toContain("Ngắt có chủ đích");
      expect(response.headers.location).toBeUndefined();
      expect(logged).toHaveBeenCalled();

      // 3. Rollback: dòng đã insert không còn, tổng số dòng các bảng không đổi. Chưa dọn gì ở bước này.
      const ticketId = trace.ticketId!;
      expect(await client.ticket.findUnique({ where: { id: ticketId } })).toBeNull();
      expect(await client.ticketIntakeReview.findUnique({ where: { ticketId } })).toBeNull();
      expect(await client.ticketEvent.count({ where: { ticketId } })).toBe(0);
      expect(await rowCounts()).toEqual(before);
    } finally {
      logged.mockRestore();
    }
  });
});
