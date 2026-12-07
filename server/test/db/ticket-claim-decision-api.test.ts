// Mức kiểm: API trong tiến trình (supertest + createApp thật) chạy trên MySQL thật, đích helpdesk_test.
// Phạm vi: Admin reject và approve claim. Hồi quy phân công trực tiếp nằm ở ticket-assignment-api.test.ts, chạy nguyên trạng.
// Fixture và ticket được COMMIT thật rồi dọn theo ID đã ghi (xem ticket-fixtures.ts). Không có đường xóa theo tiền tố:
// DB không sạch thì beforeAll dừng và không xóa gì. Không dùng inRollback vì API tự mở transaction và ca đồng thời cần commit thật.
//
// Giới hạn bằng chứng của các ca hai request đồng thời:
// - Dùng hai PrismaClient độc lập (hai pool). Test KHÔNG chứng minh request thua đã vào LOCK WAIT, không chứng minh thứ tự khóa
//   hay việc không có deadlock trong mọi tổ hợp, và không dùng quyền DB nào ngoài helpdesk_app.
// - SELECT ... FOR UPDATE NOWAIT chỉ dùng SAU khi các request đã kết thúc, để xác nhận khóa hàng đã nhả.
// - Kết luận: chỉ về kết quả commit và các bản ghi phụ khớp bên thắng. Chưa chạy qua UI hay npm start.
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
const REJECT_REASON = "LY-DO-NOI-BO: yêu cầu chưa phù hợp phạm vi nhóm.";
const REJECTED_TITLE = "Yêu cầu nhận ticket bị từ chối";
const REJECTED_BODY = "Yêu cầu nhận ticket của bạn đã bị từ chối.";
const APPROVAL_CANCEL_REASON = "Ticket đã được phân công cho Agent khác.";
const DIRECT_CANCEL_REASON = "Ticket đã được phân công trực tiếp.";
const ASSIGNED_TITLE = "Bạn được phân công một ticket";
const INTERNAL_ERROR_DETAIL = "Lỗi ghi giả lập chứa chi tiết nội bộ.";
const TICKET_NOT_FOUND = "Không tìm thấy ticket.";
const CLAIM_NOT_FOUND = "Không tìm thấy yêu cầu đăng ký nhận.";
const HOUR_MS = 60 * 60 * 1000;

let client: PrismaClient;
let fx: Fixtures;
// Các user phụ do test này tạo (đều trong registry.users): hai Agent ACTIVE thêm và một Agent INACTIVE.
let agent2: { id: bigint };
let agent3: { id: bigint };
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
  const extraAgent = async (label: string, status: "ACTIVE" | "INACTIVE") => {
    const created = await client.user.create({
      data: {
        fullName: `G8 ${label}`,
        email: `${FIXTURE_PREFIX}${label}-${run}@example.test`,
        passwordHash: "khong-phai-hash-that",
        role: "AGENT",
        status,
      },
    });
    registry.users.push(created.id);
    return { id: created.id };
  };
  agent2 = await extraAgent("agent2", "ACTIVE");
  agent3 = await extraAgent("agent3", "ACTIVE");
  inactiveAgent = await extraAgent("agent-inactive", "INACTIVE");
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

type SeedStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";

// DỰNG TRỰC TIẾP claim bằng client (chưa có API Admin dựng sẵn mọi trạng thái). Mốc requestedAt cũ hơn NOW một giờ.
async function addClaim(ticketId: bigint, agentId: bigint, status: SeedStatus = "PENDING"): Promise<bigint> {
  const created = await client.ticketClaimRequest.create({
    data: {
      ticketId,
      agentId,
      status,
      requestedAt: new Date(NOW.getTime() - HOUR_MS),
      ...(status !== "PENDING" && {
        reviewedByUserId: fx.admin.id,
        reviewedAt: new Date(NOW.getTime() - HOUR_MS / 2),
        decisionReason: status === "APPROVED" ? null : "Dữ liệu dựng sẵn.",
      }),
    },
  });
  claimIds.push(created.id);
  return created.id;
}

const rejectAs = async (db: PrismaClient, userId: bigint, id: string, claimId: string | bigint, body: unknown = { decisionReason: REJECT_REASON }) =>
  request(appOn(db))
    .post(`/api/v1/tickets/${id}/claim-requests/${claimId}/reject`)
    .set("Authorization", await tokenOf(userId))
    .send(body as object);

const approveAs = async (db: PrismaClient, userId: bigint, id: string, claimId: string | bigint, body?: unknown) => {
  const call = request(appOn(db))
    .post(`/api/v1/tickets/${id}/claim-requests/${claimId}/approve`)
    .set("Authorization", await tokenOf(userId));
  return body === undefined ? call : call.send(body as object);
};

const assignAs = async (db: PrismaClient, id: string, agentId: bigint) =>
  request(appOn(db))
    .post(`/api/v1/tickets/${id}/assignment`)
    .set("Authorization", await tokenOf(fx.admin.id))
    .send({ agentId: String(agentId) });

const claimAs = async (db: PrismaClient, userId: bigint, id: string) =>
  request(appOn(db)).post(`/api/v1/tickets/${id}/claim-requests`).set("Authorization", await tokenOf(userId));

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

type State = Awaited<ReturnType<typeof state>>;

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

const stringify = (value: unknown) => JSON.stringify(value, (_key, item: unknown) => (typeof item === "bigint" ? String(item) : item));

const claimOf = (after: State, claimId: bigint) => after.claims.find((claim) => claim.id === claimId);

// ---- Reject ----

describe("POST /tickets/{id}/claim-requests/{claimId}/reject trên MySQL thật: thành công", () => {
  it("200; claim REJECTED lưu lý do; ticket không đổi; một CLAIM_REJECTED STAFF_ONLY không chứa lý do; một thông báo cho Agent; không audit", async () => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    const other = await addClaim(ticketId, agent2.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);

    const response = await rejectAs(client, fx.admin.id, id, target);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: {
        id: String(target),
        ticketId: id,
        agentId: String(fx.agent.id),
        status: "REJECTED",
        requestedAt: iso(new Date(NOW.getTime() - HOUR_MS)),
        reviewedAt: iso(NOW),
        decisionReason: REJECT_REASON,
      },
    });

    const after = await state(ticketId);
    // Reject không ghi bảng tickets và không đụng SLA.
    expect(after.ticket).toEqual(before.ticket);
    expect(after.cycles).toEqual(before.cycles);
    expect(after.history).toEqual([]);

    expect(claimOf(after, target)).toMatchObject({
      status: "REJECTED",
      pendingMarker: null,
      reviewedByUserId: fx.admin.id,
      reviewedAt: NOW,
      decisionReason: REJECT_REASON,
      updatedAt: NOW,
    });
    // Claim PENDING của Agent khác không bị đụng tới.
    expect(claimOf(after, other)).toEqual(before.claims.find((claim) => claim.id === other));
    expect(claimOf(after, other)).toMatchObject({ status: "PENDING", pendingMarker: 1 });

    expect(after.events.slice(0, before.events.length)).toEqual(before.events);
    const added = after.events.slice(before.events.length);
    expect(added.map((event) => event.eventType)).toEqual(["CLAIM_REJECTED"]);
    expect(added[0]).toMatchObject({
      ticketId,
      actorUserId: fx.admin.id,
      visibility: "STAFF_ONLY",
      beforeData: { claimStatus: "PENDING" },
      afterData: { claimStatus: "REJECTED" },
      createdAt: NOW,
    });
    expect(added[0]!.relatedMessageId).toBeNull();
    expect(added[0]!.metadata).toEqual({ claimRequestId: String(target), agentId: String(fx.agent.id) });

    expect(after.notifications.slice(0, before.notifications.length)).toEqual(before.notifications);
    const added2 = after.notifications.slice(before.notifications.length);
    expect(added2).toHaveLength(1);
    expect(added2[0]).toMatchObject({
      recipientUserId: fx.agent.id,
      ticketId,
      eventType: "CLAIM_REJECTED",
      title: REJECTED_TITLE,
      body: REJECTED_BODY,
      readAt: null,
      createdAt: NOW,
    });

    // Lý do của Admin chỉ nằm ở claim: không có trong event, thông báo hay màn hình Customer.
    const customerDetail = await getAs(fx.customerA.id, id);
    expect(customerDetail.status).toBe(200);
    const elsewhere = stringify({ events: after.events, notifications: after.notifications, customer: customerDetail.body });
    expect(elsewhere).not.toContain("LY-DO-NOI-BO");

    expect(diffCounts(counts, await tableCounts(client))).toEqual({ ...NO_CHANGE, events: 1, notifications: 1 });
  });

  it("lý do dài đúng 4000 ký tự có khoảng trắng hai đầu: được trim và lưu nguyên vẹn", async () => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    const reason = "đ".repeat(4000);

    const response = await rejectAs(client, fx.admin.id, id, target, { decisionReason: `  ${reason}  ` });

    expect(response.status).toBe(200);
    expect(response.body.data.decisionReason).toBe(reason);
    expect(claimOf(await state(ticketId), target)?.decisionReason).toBe(reason);
  });
});

describe("POST /tickets/{id}/claim-requests/{claimId}/reject trên MySQL thật: bị từ chối, DB không đổi", () => {
  it("ticket không tồn tại: 404 với thông báo ticket", async () => {
    const counts = await tableCounts(client);

    const response = await rejectAs(client, fx.admin.id, MAX_ID, MAX_ID);

    expect(response.status).toBe(404);
    expect(response.body.error).toMatchObject({ code: "NOT_FOUND", message: TICKET_NOT_FOUND });
    expect(await tableCounts(client)).toEqual(counts);
  });

  it("claim không tồn tại, hoặc thuộc ticket khác: 404 cùng thông báo claim; cả hai ticket và claim giữ nguyên", async () => {
    const first = await createAccepted();
    const second = await createAccepted();
    const claimOnSecond = await addClaim(second.ticketId, fx.agent.id);
    await addClaim(first.ticketId, agent2.id);
    const beforeFirst = await state(first.ticketId);
    const beforeSecond = await state(second.ticketId);
    const counts = await tableCounts(client);

    const missing = await rejectAs(client, fx.admin.id, first.id, MAX_ID);
    const foreign = await rejectAs(client, fx.admin.id, first.id, claimOnSecond);

    for (const response of [missing, foreign]) {
      expect(response.status).toBe(404);
      expect(response.body.error).toMatchObject({ code: "NOT_FOUND", message: CLAIM_NOT_FOUND });
    }
    // Không so requestId: mỗi request có mã riêng.
    expect([foreign.status, foreign.body.error.code, foreign.body.error.message]).toEqual([
      missing.status,
      missing.body.error.code,
      missing.body.error.message,
    ]);
    expect(await state(first.ticketId)).toEqual(beforeFirst);
    expect(await state(second.ticketId)).toEqual(beforeSecond);
    expect(await tableCounts(client)).toEqual(counts);
  });

  it.each<SeedStatus>(["APPROVED", "REJECTED", "CANCELLED"])(
    "claim đã %s (dựng trực tiếp): 409 STATE_CONFLICT, không ghi",
    async (status) => {
      const { id, ticketId } = await createAccepted();
      const target = await addClaim(ticketId, fx.agent.id, status);
      const before = await state(ticketId);
      const counts = await tableCounts(client);

      const response = await rejectAs(client, fx.admin.id, id, target);

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("STATE_CONFLICT");
      expect(response.body.data).toBeUndefined();
      expect(await state(ticketId)).toEqual(before);
      expect(await tableCounts(client)).toEqual(counts);
    },
  );

  it("reject lần hai trên claim đã reject: 409 STATE_CONFLICT, không ghi thêm event hay thông báo", async () => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    expect((await rejectAs(client, fx.admin.id, id, target)).status).toBe(200);
    const afterFirst = await state(ticketId);
    const counts = await tableCounts(client);

    const second = await rejectAs(client, fx.admin.id, id, target, { decisionReason: "Lý do khác." });

    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("STATE_CONFLICT");
    expect(await state(ticketId)).toEqual(afterFirst);
    expect(await tableCounts(client)).toEqual(counts);
  });

  it.each([
    ["thiếu body", {}],
    ["lý do rỗng", { decisionReason: "" }],
    ["lý do chỉ có khoảng trắng", { decisionReason: "   " }],
    ["lý do dài hơn 4000 ký tự", { decisionReason: "đ".repeat(4001) }],
    ["lý do không phải chuỗi", { decisionReason: 5 }],
    ["trường lạ", { decisionReason: "Lý do hợp lệ.", agentId: "1" }],
  ])("%s: 422 VALIDATION_ERROR, claim vẫn PENDING", async (_name, body) => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);

    const response = await rejectAs(client, fx.admin.id, id, target, body);

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(await state(ticketId)).toEqual(before);
    expect(await tableCounts(client)).toEqual(counts);
  });

  it("không token 401; Agent và Customer 403 kể cả ID sai; ID sai với Admin 400", async () => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);
    const url = (ticket: string, claim: string) => `/api/v1/tickets/${ticket}/claim-requests/${claim}/reject`;

    const anonymous = await request(appOn(client)).post(url(id, String(target))).send({ decisionReason: REJECT_REASON });
    const asAgent = await rejectAs(client, fx.agent.id, id, target);
    const asCustomer = await rejectAs(client, fx.customerA.id, id, target);
    const agentBadId = await request(appOn(client))
      .post(url("abc", "abc"))
      .set("Authorization", await tokenOf(fx.agent.id))
      .send({});
    const adminBadTicket = await request(appOn(client))
      .post(url("abc", String(target)))
      .set("Authorization", await tokenOf(fx.admin.id))
      .send({ decisionReason: REJECT_REASON });
    const adminBadClaim = await request(appOn(client))
      .post(url(id, "18446744073709551616"))
      .set("Authorization", await tokenOf(fx.admin.id))
      .send({ decisionReason: REJECT_REASON });

    expect(anonymous.status).toBe(401);
    expect([asAgent.status, asCustomer.status, agentBadId.status]).toEqual([403, 403, 403]);
    for (const response of [adminBadTicket, adminBadClaim]) {
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("INVALID_REQUEST");
    }
    expect(await state(ticketId)).toEqual(before);
    expect(await tableCounts(client)).toEqual(counts);
  });
});

// ---- Proxy client chỉ có trong test: ép lỗi ở một lần ghi trong giao dịch ----

const WRITE_MODELS = new Set(["ticket", "ticketClaimRequest", "ticketAssignmentHistory", "ticketEvent", "userNotification"]);

// Ghi lại các lần ghi trong giao dịch quyết định claim và ép lỗi ở lần gọi có nhãn `failOn`.
// Lần ghi trước đó chạy thật trong giao dịch, rồi lỗi ép làm rollback chúng.
function failingClient(db: PrismaClient, writes: string[], failOn: string): PrismaClient {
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
                if (label === failOn) {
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

async function withSilencedErrorLog<T>(run: () => Promise<T>): Promise<T> {
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    return await run();
  } finally {
    logged.mockRestore();
  }
}

const REJECT_WRITES = ["$queryRaw", "$queryRaw", "ticketClaimRequest.updateMany", "ticketClaimRequest.findUniqueOrThrow"];

describe("reject trên MySQL thật: lỗi ghi bản ghi bắt buộc, rollback cả nhóm", () => {
  it.each([
    ["ticketEvent.create", [...REJECT_WRITES, "ticketEvent.create (lỗi ép)"]],
    ["userNotification.create", [...REJECT_WRITES, "ticketEvent.create", "userNotification.create (lỗi ép)"]],
  ])("lỗi ở %s: 500 đã lọc, claim về PENDING, DB về mốc trước; request sau đó thành công", async (failOn, expectedWrites) => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);
    const writes: string[] = [];

    const response = await withSilencedErrorLog(() =>
      rejectAs(failingClient(client, writes, failOn) as PrismaClient, fx.admin.id, id, target),
    );

    expect(writes).toEqual(expectedWrites);
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(response.body)).not.toContain("chi tiết nội bộ");
    expect(response.body.data).toBeUndefined();

    const after = await state(ticketId);
    expect(claimOf(after, target)).toMatchObject({ status: "PENDING", pendingMarker: 1, decisionReason: null, reviewedByUserId: null });
    expect(after).toEqual(before);
    expect(await tableCounts(client)).toEqual(counts);

    // Giao dịch lỗi đã kết thúc và nhả khóa: request bình thường ngay sau đó thành công.
    const retry = await rejectAs(client, fx.admin.id, id, target);
    expect(retry.status).toBe(200);
    expect(claimOf(await state(ticketId), target)?.status).toBe("REJECTED");
  });
});

// ---- Approve ----

describe("POST /tickets/{id}/claim-requests/{claimId}/approve trên MySQL thật: thành công", () => {
  it("200; ticket có assignee; claim APPROVED; claim cạnh tranh CANCELLED; history CLAIM_APPROVAL kèm claim_request_id; đúng một thông báo; không audit", async () => {
    const { id, ticketId } = await createAccepted();
    const winning = await addClaim(ticketId, fx.agent.id);
    const competitorB = await addClaim(ticketId, agent2.id);
    const competitorC = await addClaim(ticketId, agent3.id);
    const oldRejected = await addClaim(ticketId, agent2.id, "REJECTED");
    const before = await state(ticketId);
    const counts = await tableCounts(client);
    expect(before.ticket.assignedAgentId).toBeNull();
    expect(before.claims.map((claim) => [claim.status, claim.pendingMarker])).toEqual([
      ["PENDING", 1],
      ["PENDING", 1],
      ["PENDING", 1],
      ["REJECTED", null],
    ]);

    const response = await approveAs(client, fx.admin.id, id, winning);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: {
        claim: {
          id: String(winning),
          ticketId: id,
          agentId: String(fx.agent.id),
          status: "APPROVED",
          requestedAt: iso(new Date(NOW.getTime() - HOUR_MS)),
          reviewedAt: iso(NOW),
          decisionReason: null,
        },
        assignment: { ticketId: id, assignedAgentId: String(fx.agent.id), assignedAt: iso(NOW) },
      },
    });

    // Mapper detail cố ý không trả assignedAgentId, nên việc gán thật được kiểm trực tiếp trên hàng DB.
    expect((await client.ticket.findUniqueOrThrow({ where: { id: ticketId } })).assignedAgentId).toBe(fx.agent.id);
    // Admin và chính Agent được giao vẫn đọc được ticket qua API.
    for (const userId of [fx.admin.id, fx.agent.id]) {
      const detail = await getAs(userId, id);
      expect(detail.status).toBe(200);
      expect(detail.body.data).toMatchObject({ id, intakeStatus: "ACCEPTED", processingStatus: "OPEN" });
    }

    const after = await state(ticketId);
    expect(after.ticket).toEqual({ ...before.ticket, assignedAgentId: fx.agent.id, updatedAt: NOW });
    expect(after.cycles).toEqual(before.cycles);

    expect(after.history).toHaveLength(1);
    expect(after.history[0]).toMatchObject({
      ticketId,
      previousAgentId: null,
      newAgentId: fx.agent.id,
      changedByUserId: fx.admin.id,
      claimRequestId: winning,
      source: "CLAIM_APPROVAL",
      reason: null,
      changedAt: NOW,
    });

    expect(claimOf(after, winning)).toMatchObject({
      status: "APPROVED",
      pendingMarker: null,
      reviewedByUserId: fx.admin.id,
      reviewedAt: NOW,
      decisionReason: null,
      updatedAt: NOW,
    });
    for (const cancelled of [competitorB, competitorC]) {
      expect(claimOf(after, cancelled)).toMatchObject({
        status: "CANCELLED",
        pendingMarker: null,
        reviewedByUserId: fx.admin.id,
        reviewedAt: NOW,
        decisionReason: APPROVAL_CANCEL_REASON,
        updatedAt: NOW,
      });
    }
    expect(claimOf(after, oldRejected)).toEqual(before.claims.find((claim) => claim.id === oldRejected));
    expect(after.claims.filter((claim) => claim.status === "PENDING")).toEqual([]);

    // Sự kiện theo thứ tự ghi, đều STAFF_ONLY, không chứa lý do do người dùng nhập.
    expect(after.events.slice(0, before.events.length)).toEqual(before.events);
    const added = after.events.slice(before.events.length);
    expect(added.map((event) => event.eventType)).toEqual(["CLAIM_APPROVED", "TICKET_ASSIGNED", "CLAIM_CANCELLED", "CLAIM_CANCELLED"]);
    for (const event of added) {
      expect(event).toMatchObject({ ticketId, actorUserId: fx.admin.id, visibility: "STAFF_ONLY", createdAt: NOW });
      expect(event.relatedMessageId).toBeNull();
    }
    expect(added[0]).toMatchObject({
      beforeData: { claimStatus: "PENDING" },
      afterData: { claimStatus: "APPROVED" },
      metadata: { claimRequestId: String(winning), agentId: String(fx.agent.id) },
    });
    expect(added[1]).toMatchObject({
      beforeData: { assignedAgentId: null },
      afterData: { assignedAgentId: String(fx.agent.id) },
      metadata: { source: "CLAIM_APPROVAL", claimRequestId: String(winning), cancelledClaimCount: 2 },
    });
    expect(added[2]).toMatchObject({
      beforeData: { claimStatus: "PENDING" },
      afterData: { claimStatus: "CANCELLED" },
      metadata: { claimRequestId: String(competitorB) },
    });
    expect(added[3]).toMatchObject({ metadata: { claimRequestId: String(competitorC) } });

    // Đúng một thông báo mới, cho Agent được duyệt. Customer và hai Agent bị hủy không nhận gì mới.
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
    expect(after.notifications.filter((n) => [agent2.id, agent3.id].includes(n.recipientUserId))).toEqual([]);
    expect(after.notifications.filter((n) => n.recipientUserId === fx.customerA.id)).toEqual(
      before.notifications.filter((n) => n.recipientUserId === fx.customerA.id),
    );

    expect(diffCounts(counts, await tableCounts(client))).toEqual({ ...NO_CHANGE, assignments: 1, events: 4, notifications: 1 });
  });

  it("không có claim cạnh tranh, gửi body {}: cancelledClaimCount 0, chỉ hai event CLAIM_APPROVED và TICKET_ASSIGNED", async () => {
    const { id, ticketId } = await createAccepted();
    const winning = await addClaim(ticketId, agent2.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);

    const response = await approveAs(client, fx.admin.id, id, winning, {});

    expect(response.status).toBe(200);
    expect(response.body.data.assignment).toEqual({ ticketId: id, assignedAgentId: String(agent2.id), assignedAt: iso(NOW) });
    const after = await state(ticketId);
    expect(after.ticket.assignedAgentId).toBe(agent2.id);
    expect(after.history).toHaveLength(1);
    expect(after.history[0]).toMatchObject({ newAgentId: agent2.id, claimRequestId: winning, source: "CLAIM_APPROVAL", reason: null });
    const added = after.events.slice(before.events.length);
    expect(added.map((event) => event.eventType)).toEqual(["CLAIM_APPROVED", "TICKET_ASSIGNED"]);
    expect(added[1]!.metadata).toEqual({ source: "CLAIM_APPROVAL", claimRequestId: String(winning), cancelledClaimCount: 0 });
    expect(after.claims.map((claim) => [claim.status, claim.pendingMarker])).toEqual([["APPROVED", null]]);
    expect(diffCounts(counts, await tableCounts(client))).toEqual({ ...NO_CHANGE, assignments: 1, events: 2, notifications: 1 });
  });
});

describe("POST /tickets/{id}/claim-requests/{claimId}/approve trên MySQL thật: bị từ chối, DB không đổi", () => {
  it("ticket không tồn tại: 404 với thông báo ticket", async () => {
    const counts = await tableCounts(client);

    const response = await approveAs(client, fx.admin.id, MAX_ID, MAX_ID);

    expect(response.status).toBe(404);
    expect(response.body.error).toMatchObject({ code: "NOT_FOUND", message: TICKET_NOT_FOUND });
    expect(await tableCounts(client)).toEqual(counts);
  });

  it("claim không tồn tại, hoặc thuộc ticket khác: 404 cùng thông báo claim; không ghi", async () => {
    const first = await createAccepted();
    const second = await createAccepted();
    const claimOnSecond = await addClaim(second.ticketId, fx.agent.id);
    await addClaim(first.ticketId, agent2.id);
    const beforeFirst = await state(first.ticketId);
    const beforeSecond = await state(second.ticketId);
    const counts = await tableCounts(client);

    const missing = await approveAs(client, fx.admin.id, first.id, MAX_ID);
    const foreign = await approveAs(client, fx.admin.id, first.id, claimOnSecond);

    for (const response of [missing, foreign]) {
      expect(response.status).toBe(404);
      expect(response.body.error).toMatchObject({ code: "NOT_FOUND", message: CLAIM_NOT_FOUND });
    }
    // Không so requestId: mỗi request có mã riêng.
    expect([foreign.status, foreign.body.error.code, foreign.body.error.message]).toEqual([
      missing.status,
      missing.body.error.code,
      missing.body.error.message,
    ]);
    expect(await state(first.ticketId)).toEqual(beforeFirst);
    expect(await state(second.ticketId)).toEqual(beforeSecond);
    expect(await tableCounts(client)).toEqual(counts);
  });

  it.each<[string, SeedStatus]>([
    ["PENDING", "PENDING"],
    ["CANCELLED", "CANCELLED"],
  ])(
    "ticket đã được phân công trực tiếp, claim %s: 409 ALREADY_ASSIGNED (đứng trước STATE_CONFLICT), không ghi thêm",
    async (_name, status) => {
      const { id, ticketId } = await createAccepted();
      expect((await assignAs(client, id, agent3.id)).status).toBe(201);
      const target = await addClaim(ticketId, fx.agent.id, status);
      const before = await state(ticketId);
      const counts = await tableCounts(client);

      const response = await approveAs(client, fx.admin.id, id, target);

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("ALREADY_ASSIGNED");
      expect(await state(ticketId)).toEqual(before);
      expect(await tableCounts(client)).toEqual(counts);
    },
  );

  it.each<SeedStatus>(["APPROVED", "REJECTED", "CANCELLED"])(
    "ticket chưa có assignee, claim đã %s (dựng trực tiếp): 409 STATE_CONFLICT, không ghi",
    async (status) => {
      const { id, ticketId } = await createAccepted();
      const target = await addClaim(ticketId, fx.agent.id, status);
      const before = await state(ticketId);
      const counts = await tableCounts(client);

      const response = await approveAs(client, fx.admin.id, id, target);

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("STATE_CONFLICT");
      expect(await state(ticketId)).toEqual(before);
      expect(await tableCounts(client)).toEqual(counts);
    },
  );

  it("ticket đã sang IN_PROGRESS nhưng chưa có assignee, claim PENDING: 409 STATE_CONFLICT, claim còn PENDING", async () => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    await client.ticket.update({ where: { id: ticketId }, data: { processingStatus: "IN_PROGRESS" } });
    const before = await state(ticketId);
    const counts = await tableCounts(client);

    const response = await approveAs(client, fx.admin.id, id, target);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STATE_CONFLICT");
    expect(claimOf(await state(ticketId), target)).toMatchObject({ status: "PENDING", pendingMarker: 1 });
    expect(await state(ticketId)).toEqual(before);
    expect(await tableCounts(client)).toEqual(counts);
  });

  it("duyệt lần hai cùng claim hoặc một claim cạnh tranh sau khi đã duyệt: 409 ALREADY_ASSIGNED, không ghi thêm", async () => {
    const { id, ticketId } = await createAccepted();
    const winning = await addClaim(ticketId, fx.agent.id);
    const competitor = await addClaim(ticketId, agent2.id);
    expect((await approveAs(client, fx.admin.id, id, winning)).status).toBe(200);
    const afterFirst = await state(ticketId);
    const counts = await tableCounts(client);

    const again = await approveAs(client, fx.admin.id, id, winning);
    const cancelled = await approveAs(client, fx.admin.id, id, competitor);

    for (const response of [again, cancelled]) {
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("ALREADY_ASSIGNED");
    }
    expect(await state(ticketId)).toEqual(afterFirst);
    expect(await tableCounts(client)).toEqual(counts);
  });

  it.each([
    ["Agent INACTIVE", () => inactiveAgent.id],
    ["tài khoản Customer", () => fx.customerB.id],
    ["tài khoản Admin", () => fx.admin.id],
  ])(
    "claim của %s: 422 INVALID_AGENT không có details; rollback, claim vẫn PENDING, claim cạnh tranh không bị hủy",
    async (_name, agentId) => {
      const { id, ticketId } = await createAccepted();
      const target = await addClaim(ticketId, agentId());
      const competitor = await addClaim(ticketId, agent3.id);
      const before = await state(ticketId);
      const counts = await tableCounts(client);

      const response = await approveAs(client, fx.admin.id, id, target);

      expect(response.status).toBe(422);
      expect(response.body.error).toMatchObject({ code: "INVALID_AGENT", message: "Agent đăng ký không còn hoạt động." });
      expect(response.body.error.details).toBeUndefined();
      const after = await state(ticketId);
      expect(claimOf(after, target)).toMatchObject({ status: "PENDING", pendingMarker: 1 });
      expect(claimOf(after, competitor)).toMatchObject({ status: "PENDING", pendingMarker: 1 });
      expect(after).toEqual(before);
      expect(await tableCounts(client)).toEqual(counts);
    },
  );

  it.each([
    ["trường lạ", { agentId: "1" }],
    ["trường lạ cùng tên với kết quả", { claimId: "1" }],
    ["mảng", []],
  ])("body %s: 422 VALIDATION_ERROR, claim vẫn PENDING", async (_name, body) => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);

    const response = await approveAs(client, fx.admin.id, id, target, body);

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(await state(ticketId)).toEqual(before);
    expect(await tableCounts(client)).toEqual(counts);
  });

  it("không token 401; Agent và Customer 403 kể cả ID sai; ID sai với Admin 400", async () => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);
    const url = (ticket: string, claim: string) => `/api/v1/tickets/${ticket}/claim-requests/${claim}/approve`;

    const anonymous = await request(appOn(client)).post(url(id, String(target)));
    const asAgent = await approveAs(client, fx.agent.id, id, target);
    const asCustomer = await approveAs(client, fx.customerA.id, id, target);
    const agentBadId = await request(appOn(client)).post(url("abc", "abc")).set("Authorization", await tokenOf(fx.agent.id));
    const adminBadTicket = await request(appOn(client)).post(url("abc", String(target))).set("Authorization", await tokenOf(fx.admin.id));
    const adminBadClaim = await request(appOn(client))
      .post(url(id, "18446744073709551616"))
      .set("Authorization", await tokenOf(fx.admin.id));

    expect(anonymous.status).toBe(401);
    expect([asAgent.status, asCustomer.status, agentBadId.status]).toEqual([403, 403, 403]);
    for (const response of [adminBadTicket, adminBadClaim]) {
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("INVALID_REQUEST");
    }
    expect(await state(ticketId)).toEqual(before);
    expect(await tableCounts(client)).toEqual(counts);
  });
});

// Thứ tự ghi của approve khi có đúng một claim cạnh tranh.
const APPROVE_WRITES = [
  "$queryRaw",
  "$queryRaw",
  "$queryRaw",
  "ticket.updateMany",
  "ticketClaimRequest.updateMany",
  "ticketClaimRequest.findUniqueOrThrow",
  "ticketClaimRequest.findMany",
  "ticketClaimRequest.updateMany",
];

describe("approve trên MySQL thật: lỗi ghi bản ghi bắt buộc, rollback cả nhóm", () => {
  it.each([
    ["ticketAssignmentHistory.create", [...APPROVE_WRITES, "ticketAssignmentHistory.create (lỗi ép)"]],
    [
      "userNotification.create",
      [
        ...APPROVE_WRITES,
        "ticketAssignmentHistory.create",
        "ticketEvent.create",
        "ticketEvent.create",
        "ticketEvent.create",
        "userNotification.create (lỗi ép)",
      ],
    ],
  ])("lỗi ở %s: 500 đã lọc, ticket chưa có assignee, hai claim về PENDING; request sau đó thành công", async (failOn, expectedWrites) => {
    const { id, ticketId } = await createAccepted();
    const winning = await addClaim(ticketId, fx.agent.id);
    const competitor = await addClaim(ticketId, agent2.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);
    const writes: string[] = [];

    const response = await withSilencedErrorLog(() =>
      approveAs(failingClient(client, writes, failOn) as PrismaClient, fx.admin.id, id, winning),
    );

    expect(writes).toEqual(expectedWrites);
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(response.body)).not.toContain("chi tiết nội bộ");
    expect(response.body.data).toBeUndefined();

    const after = await state(ticketId);
    expect(after.ticket.assignedAgentId).toBeNull();
    expect(after.history).toEqual([]);
    for (const pending of [winning, competitor]) {
      expect(claimOf(after, pending)).toMatchObject({ status: "PENDING", pendingMarker: 1, decisionReason: null, reviewedByUserId: null });
    }
    expect(after).toEqual(before);
    expect(await tableCounts(client)).toEqual(counts);

    // Giao dịch lỗi đã kết thúc và nhả khóa: request bình thường ngay sau đó thành công.
    const retry = await approveAs(client, fx.admin.id, id, winning);
    expect(retry.status).toBe(200);
    expect((await state(ticketId)).ticket.assignedAgentId).toBe(fx.agent.id);
  });
});

// ---- Hai request đồng thời qua hai kết nối độc lập ----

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

// Promise đã settle chưa đủ: xác nhận khóa hàng đã nhả. NOWAIT chỉ kiểm giao dịch đã kết thúc, không chứng minh thứ tự khóa.
async function assertLockReleased(ticketId: bigint): Promise<void> {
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
}

async function settle(started: PromiseLike<request.Response>[], ticketId: bigint, what: string): Promise<request.Response[]> {
  const settled = await withDeadline(Promise.allSettled(started), what, SETTLE_BUDGET_MS);
  await assertLockReleased(ticketId);
  return settled.map((result) => {
    if (result.status !== "fulfilled") throw new Error("Request bị từ chối ở tầng truyền tải.");
    return result.value;
  });
}

// Chạy phần đồng thời với một client thứ hai (pool riêng). Nếu phần này lỗi hoặc hết hạn thì không biết transaction đã
// kết thúc chưa: đánh dấu không dọn và không đóng client phụ. Mọi assertion đặt SAU khi hàm này trả về.
async function withSecondClient<T>(run: (second: PrismaClient) => Promise<T>): Promise<T> {
  const second = (await connectTestDatabase()).client;
  let finished = false;
  try {
    const result = await run(second);
    finished = true;
    return result;
  } finally {
    if (finished) await second.$disconnect();
    else unsafeToClean = true;
  }
}

describe("claim đồng thời qua hai kết nối độc lập (chỉ kết luận kết quả commit)", () => {
  it("approve hai claim của hai Agent: đúng một 200 và một 409 ALREADY_ASSIGNED; bản ghi phụ khớp bên thắng", async () => {
    const { id, ticketId } = await createAccepted();
    const claimA = await addClaim(ticketId, fx.agent.id);
    const claimB = await addClaim(ticketId, agent2.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);

    const responses = await withSecondClient((second) =>
      settle([approveAs(client, fx.admin.id, id, claimA), approveAs(second, fx.admin.id, id, claimB)], ticketId, "hai request approve"),
    );

    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const winner = responses.find((response) => response.status === 200)!;
    const loser = responses.find((response) => response.status === 409)!;
    expect(loser.body.error.code).toBe("ALREADY_ASSIGNED");
    expect(loser.body.data).toBeUndefined();

    const winnerAgentId = BigInt(winner.body.data.assignment.assignedAgentId);
    const [winnerClaim, loserClaim, loserAgentId] =
      winnerAgentId === fx.agent.id ? [claimA, claimB, agent2.id] : [claimB, claimA, fx.agent.id];
    expect([fx.agent.id, agent2.id]).toContain(winnerAgentId);
    expect(winner.body.data.claim.id).toBe(String(winnerClaim));

    const after = await state(ticketId);
    expect(after.ticket.assignedAgentId).toBe(winnerAgentId);
    expect(after.history).toHaveLength(1);
    expect(after.history[0]).toMatchObject({ newAgentId: winnerAgentId, claimRequestId: winnerClaim, source: "CLAIM_APPROVAL" });
    expect(claimOf(after, winnerClaim)).toMatchObject({ status: "APPROVED", pendingMarker: null });
    expect(claimOf(after, loserClaim)).toMatchObject({ status: "CANCELLED", pendingMarker: null, decisionReason: APPROVAL_CANCEL_REASON });
    const added = after.events.slice(before.events.length);
    expect(added.map((event) => event.eventType)).toEqual(["CLAIM_APPROVED", "TICKET_ASSIGNED", "CLAIM_CANCELLED"]);
    expect(added[2]!.metadata).toEqual({ claimRequestId: String(loserClaim) });
    const newNotifications = after.notifications.slice(before.notifications.length);
    expect(newNotifications).toHaveLength(1);
    expect(newNotifications[0]).toMatchObject({ recipientUserId: winnerAgentId, eventType: "TICKET_ASSIGNED" });
    expect(after.notifications.filter((n) => n.recipientUserId === loserAgentId)).toEqual([]);
    expect(diffCounts(counts, await tableCounts(client))).toEqual({ ...NO_CHANGE, assignments: 1, events: 3, notifications: 1 });
  });

  it("approve cùng một claim hai lần: đúng một 200 và một 409 ALREADY_ASSIGNED; một history, một thông báo", async () => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);

    const responses = await withSecondClient((second) =>
      settle([approveAs(client, fx.admin.id, id, target), approveAs(second, fx.admin.id, id, target)], ticketId, "hai approve cùng claim"),
    );

    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(responses.find((response) => response.status === 409)!.body.error.code).toBe("ALREADY_ASSIGNED");
    const after = await state(ticketId);
    expect(after.ticket.assignedAgentId).toBe(fx.agent.id);
    expect(after.history).toHaveLength(1);
    expect(after.events.slice(before.events.length).map((event) => event.eventType)).toEqual(["CLAIM_APPROVED", "TICKET_ASSIGNED"]);
    expect(after.notifications.slice(before.notifications.length)).toHaveLength(1);
    expect(diffCounts(counts, await tableCounts(client))).toEqual({ ...NO_CHANGE, assignments: 1, events: 2, notifications: 1 });
  });

  it("approve và phân công trực tiếp cho Agent khác: đúng một bên thắng, bên kia 409 ALREADY_ASSIGNED; bản ghi khớp bên thắng", async () => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);

    const [approved, assigned] = await withSecondClient((second) =>
      settle([approveAs(client, fx.admin.id, id, target), assignAs(second, id, agent3.id)], ticketId, "approve và phân công trực tiếp"),
    );

    const after = await state(ticketId);
    expect(after.history).toHaveLength(1);
    const added = after.events.slice(before.events.length);
    const newNotifications = after.notifications.slice(before.notifications.length);
    expect(newNotifications).toHaveLength(1);
    if (approved!.status === 200) {
      expect(assigned!.status).toBe(409);
      expect(assigned!.body.error.code).toBe("ALREADY_ASSIGNED");
      expect(after.ticket.assignedAgentId).toBe(fx.agent.id);
      expect(after.history[0]).toMatchObject({ newAgentId: fx.agent.id, claimRequestId: target, source: "CLAIM_APPROVAL" });
      expect(claimOf(after, target)).toMatchObject({ status: "APPROVED", pendingMarker: null });
      expect(added.map((event) => event.eventType)).toEqual(["CLAIM_APPROVED", "TICKET_ASSIGNED"]);
      expect(newNotifications[0]).toMatchObject({ recipientUserId: fx.agent.id, eventType: "TICKET_ASSIGNED" });
    } else {
      expect(approved!.status).toBe(409);
      expect(approved!.body.error.code).toBe("ALREADY_ASSIGNED");
      expect(assigned!.status).toBe(201);
      expect(after.ticket.assignedAgentId).toBe(agent3.id);
      expect(after.history[0]).toMatchObject({ newAgentId: agent3.id, claimRequestId: null, source: "ADMIN_DIRECT_ASSIGNMENT" });
      expect(claimOf(after, target)).toMatchObject({ status: "CANCELLED", pendingMarker: null, decisionReason: DIRECT_CANCEL_REASON });
      expect(added.map((event) => event.eventType)).toEqual(["TICKET_ASSIGNED", "CLAIM_CANCELLED"]);
      expect(newNotifications[0]).toMatchObject({ recipientUserId: agent3.id, eventType: "TICKET_ASSIGNED" });
    }
    expect(diffCounts(counts, await tableCounts(client))).toEqual({ ...NO_CHANGE, assignments: 1, events: added.length, notifications: 1 });
    // Chỉ để người chạy biết thứ tự đã xảy ra. Không in dữ liệu.
    console.info(`[approve x phân công trực tiếp] approve: ${approved!.status}, phân công: ${assigned!.status}`);
  });

  it("approve và reject cùng một claim: đúng một bên 200, bên kia 409 STATE_CONFLICT; trạng thái cuối nhất quán với bên thắng", async () => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);

    const [approved, rejected] = await withSecondClient((second) =>
      settle([approveAs(client, fx.admin.id, id, target), rejectAs(second, fx.admin.id, id, target)], ticketId, "approve và reject"),
    );

    const after = await state(ticketId);
    const added = after.events.slice(before.events.length);
    const newNotifications = after.notifications.slice(before.notifications.length);
    expect(newNotifications).toHaveLength(1);
    if (approved!.status === 200) {
      expect(rejected!.status).toBe(409);
      expect(rejected!.body.error.code).toBe("STATE_CONFLICT");
      expect(after.ticket.assignedAgentId).toBe(fx.agent.id);
      expect(claimOf(after, target)).toMatchObject({ status: "APPROVED", decisionReason: null });
      expect(after.history).toHaveLength(1);
      expect(added.map((event) => event.eventType)).toEqual(["CLAIM_APPROVED", "TICKET_ASSIGNED"]);
      expect(newNotifications[0]).toMatchObject({ eventType: "TICKET_ASSIGNED" });
      expect(diffCounts(counts, await tableCounts(client))).toEqual({ ...NO_CHANGE, assignments: 1, events: 2, notifications: 1 });
    } else {
      expect(approved!.status).toBe(409);
      expect(approved!.body.error.code).toBe("STATE_CONFLICT");
      expect(rejected!.status).toBe(200);
      expect(after.ticket.assignedAgentId).toBeNull();
      expect(claimOf(after, target)).toMatchObject({ status: "REJECTED", decisionReason: REJECT_REASON });
      expect(after.history).toEqual([]);
      expect(added.map((event) => event.eventType)).toEqual(["CLAIM_REJECTED"]);
      expect(newNotifications[0]).toMatchObject({ eventType: "CLAIM_REJECTED" });
      expect(diffCounts(counts, await tableCounts(client))).toEqual({ ...NO_CHANGE, events: 1, notifications: 1 });
    }
    // Chỉ để người chạy biết thứ tự đã xảy ra. Không in dữ liệu.
    console.info(`[approve x reject] approve: ${approved!.status}, reject: ${rejected!.status}`);
  });

  it("approve và Agent khác tạo claim mới: approve luôn 200; claim mới hoặc bị hủy (đến trước) hoặc không được tạo (đến sau)", async () => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);

    const [approved, claimed] = await withSecondClient((second) =>
      settle([approveAs(client, fx.admin.id, id, target), claimAs(second, agent3.id, id)], ticketId, "approve và tạo claim mới"),
    );

    expect(approved!.status).toBe(200);
    const after = await state(ticketId);
    expect(after.ticket.assignedAgentId).toBe(fx.agent.id);
    expect(after.history).toHaveLength(1);
    expect(claimOf(after, target)).toMatchObject({ status: "APPROVED", pendingMarker: null });
    const added = after.events.slice(before.events.length);
    expect(after.claims.filter((claim) => claim.status === "PENDING")).toEqual([]);
    if (claimed!.status === 201) {
      // Claim mới commit trước: approve đến sau và hủy nó.
      expect(added.map((event) => event.eventType)).toEqual(["CLAIM_REQUESTED", "CLAIM_APPROVED", "TICKET_ASSIGNED", "CLAIM_CANCELLED"]);
      expect(after.claims.filter((claim) => claim.agentId === agent3.id).map((claim) => [claim.status, claim.pendingMarker])).toEqual([
        ["CANCELLED", null],
      ]);
    } else {
      // Approve commit trước: ticket đã có assignee nên Agent ngoài phạm vi không tạo được claim (404 hoặc 409).
      expect([404, 409]).toContain(claimed!.status);
      expect(claimed!.body.data).toBeUndefined();
      expect(after.claims.filter((claim) => claim.agentId === agent3.id)).toEqual([]);
      expect(added.map((event) => event.eventType)).toEqual(["CLAIM_APPROVED", "TICKET_ASSIGNED"]);
    }
    // Chỉ để người chạy biết thứ tự đã xảy ra. Không in dữ liệu.
    console.info(`[approve x claim mới] kết quả claim: ${claimed!.status}`);
  });

  it("reject cùng một claim hai lần: đúng một 200 và một 409 STATE_CONFLICT; một event, một thông báo", async () => {
    const { id, ticketId } = await createAccepted();
    const target = await addClaim(ticketId, fx.agent.id);
    const before = await state(ticketId);
    const counts = await tableCounts(client);

    const responses = await withSecondClient((second) =>
      settle([rejectAs(client, fx.admin.id, id, target), rejectAs(second, fx.admin.id, id, target)], ticketId, "hai reject cùng claim"),
    );

    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(responses.find((response) => response.status === 409)!.body.error.code).toBe("STATE_CONFLICT");
    const after = await state(ticketId);
    expect(claimOf(after, target)).toMatchObject({ status: "REJECTED", pendingMarker: null, decisionReason: REJECT_REASON });
    expect(after.events.slice(before.events.length).map((event) => event.eventType)).toEqual(["CLAIM_REJECTED"]);
    expect(after.notifications.slice(before.notifications.length)).toHaveLength(1);
    expect(diffCounts(counts, await tableCounts(client))).toEqual({ ...NO_CHANGE, events: 1, notifications: 1 });
  });
});
