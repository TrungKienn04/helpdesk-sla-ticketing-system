// Mức kiểm: POST /tickets/{id}/claim-requests qua createApp thật trên MySQL thật, đích helpdesk_test. Fixture và ticket
// được COMMIT thật rồi dọn theo ID đã ghi (xem ticket-fixtures.ts). Không có đường xóa theo tiền tố: DB không sạch thì
// beforeAll dừng và không xóa gì. Claim, event, thông báo, lịch sử phân công và chu kỳ SLA đều thuộc ticket fixture nên
// cleanupFixtures dọn theo ticket. Cuối suite đối chiếu 14 bảng và lịch sử migration với mốc trước khi chạy.
//
// Cách dựng dữ liệu. Ticket được tạo, duyệt, từ chối, phân công và gửi claim qua API thật. Các trạng thái chưa có endpoint
// được dựng TRỰC TIẾP bằng client trên dòng thuộc fixture, và mỗi ca ghi rõ khi dùng (không phải kiểm workflow):
//   - claim REJECTED / CANCELLED của lịch sử (chưa có API Admin quyết định claim);
//   - processing_status IN_PROGRESS / CLOSED của ticket (chưa có endpoint xử lý);
//   - ca "phân công commit giữa lần đọc phạm vi và lúc khóa" dùng UPDATE trực tiếp assigned_agent_id trong giao dịch giữ
//     khóa của test. Ca đó CHỈ kiểm nhánh tranh chấp của claim, không kiểm luồng phân công (đã có suite phân công riêng);
//   - probe unique chèn trực tiếp hai claim PENDING trùng (hợp lệ: các CHECK của DB không cấm dựng này).
// Mọi ca khác (kể cả cả hai thứ tự commit claim/phân công ở nhánh "claim trước") đi qua API thật.
//
// Giới hạn bằng chứng:
// - Các ca đồng thời dùng hai PrismaClient độc lập (hai pool) và chỉ kết luận về KẾT QUẢ COMMIT và trạng thái cuối.
//   Tín hiệu từ proxy ("claim đã phát lệnh khóa") KHÔNG chứng minh MySQL đã đưa request vào LOCK WAIT, và test không dùng
//   quyền DB nào ngoài helpdesk_app để quan sát khóa.
// - SELECT ... FOR UPDATE NOWAIT chỉ dùng SAU khi mọi request đã kết thúc, để xác nhận khóa hàng đã nhả.
// - Ca "làm mù bước kiểm claim PENDING" kiểm lớp chặn cuối (unique index) bằng cách chặn lệnh kiểm trong proxy. Đó không
//   phải luồng thật của người dùng.
// - Chưa chạy qua UI hay npm start.
import { randomUUID } from "node:crypto";

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { Prisma, PrismaClient } from "../../src/generated/prisma/client.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createSlaRepository } from "../../src/modules/sla/sla.repository.js";
import {
  PENDING_CLAIM_INDEX,
  createTicketRepository,
  isPendingClaimViolation,
} from "../../src/modules/tickets/ticket.repository.js";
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
const CANCEL_REASON = "Ticket đã được phân công trực tiếp.";
const INTERNAL_ERROR_DETAIL = "Lỗi ghi giả lập chứa chi tiết nội bộ.";
const HOUR_MS = 60 * 60 * 1000;
const SETTLE_BUDGET_MS = 30_000;
const SIGNAL_BUDGET_MS = 15_000;

let client: PrismaClient;
let fx: Fixtures;
// Agent B do test này tạo (trong registry.users). Agent A là fx.agent.
let agentB: { id: bigint };
let baseline: Record<string, number> | undefined;
let migrationsBefore: string | undefined;
// Đặt true khi không xác nhận được mọi request/transaction đã kết thúc. Khi đó afterAll KHÔNG dọn và KHÔNG đóng client.
let unsafeToClean = false;
const registry: Registry = emptyRegistry();
// Claim do test chèn trực tiếp. Dọn theo ticketId, danh sách này chỉ để báo ID khi dừng trước khi dọn.
const claimIds: bigint[] = [];

const iso = (value: Date) => value.toISOString();

// Số dòng của 14 bảng nghiệp vụ, dùng để đối chiếu DB trước và sau.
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

// Lịch sử migration dưới dạng một chuỗi so sánh được: tên, đã xong, đã rollback, theo thứ tự tên.
async function migrationHistory(db: PrismaClient): Promise<string> {
  const rows = await db.$queryRaw<{ name: string; finished: bigint; rolledBack: bigint }[]>`
    SELECT CAST(migration_name AS CHAR) AS name,
           (finished_at IS NOT NULL) AS finished,
           (rolled_back_at IS NOT NULL) AS rolledBack
    FROM _prisma_migrations
    ORDER BY migration_name`;
  return JSON.stringify(rows.map((row) => [row.name, Number(row.finished), Number(row.rolledBack)]));
}

beforeAll(async () => {
  ({ client } = await connectTestDatabase());
  await assertCleanSlate(client);
  baseline = await tableCounts(client);
  migrationsBefore = await migrationHistory(client);
  fx = await createFixtures(client, registry);

  // Agent B: một user AGENT ACTIVE thứ hai, ghi vào registry ngay sau khi tạo.
  const created = await client.user.create({
    data: {
      fullName: "G9 Agent B",
      email: `${FIXTURE_PREFIX}agent-b-${randomUUID().slice(0, 8)}@example.test`,
      passwordHash: "khong-phai-hash-that",
      role: "AGENT",
      status: "ACTIVE",
    },
  });
  registry.users.push(created.id);
  agentB = { id: created.id };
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
    if (!client) return;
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
    const claimsLeft = await client.ticketClaimRequest.count({ where: { ticketId: { in: registry.tickets } } });
    if (claimsLeft > 0) throw new Error(`Còn ${claimsLeft} claim của ticket fixture sau khi dọn.`);
    if (baseline) {
      const after = await tableCounts(client);
      const diff = Object.entries(baseline).filter(([table, count]) => after[table] !== count);
      if (diff.length > 0) {
        throw new Error(
          `Số dòng sau dọn khác trước khi chạy: ${diff.map(([table, count]) => `${table} ${count} → ${after[table]}`).join("; ")}.`,
        );
      }
    }
    if (migrationsBefore !== undefined && (await migrationHistory(client)) !== migrationsBefore) {
      throw new Error("Lịch sử migration thay đổi trong lúc chạy suite.");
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

const withoutRequestId = ({ error: { requestId: _omit, ...rest } }: { error: { requestId: string } }) => rest;

// ---- Dựng dữ liệu qua API thật ----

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

async function createRejected(): Promise<{ id: string; ticketId: bigint }> {
  const ticket = await createPending();
  const response = await request(appOn(client))
    .post(`/api/v1/tickets/${ticket.id}/reject`)
    .set("Authorization", await tokenOf(fx.admin.id))
    .send({ rejectionReason: "Vấn đề thuộc phần cứng của khách hàng." });
  expect(response.status).toBe(200);
  return ticket;
}

const assignAs = async (db: PrismaClient, id: string, agentId: bigint) =>
  request(appOn(db))
    .post(`/api/v1/tickets/${id}/assignment`)
    .set("Authorization", await tokenOf(fx.admin.id))
    .send({ agentId: String(agentId) });

async function assign(id: string, agentId: bigint): Promise<void> {
  expect((await assignAs(client, id, agentId)).status).toBe(201);
}

const claimAs = async (db: PrismaClient, userId: bigint, id: string, body?: object) => {
  const call = request(appOn(db)).post(`/api/v1/tickets/${id}/claim-requests`).set("Authorization", await tokenOf(userId));
  return body === undefined ? call : call.send(body);
};

const getAs = async (userId: bigint, id: string) =>
  request(appOn(client)).get(`/api/v1/tickets/${id}`).set("Authorization", await tokenOf(userId));

// DỰNG TRẠNG THÁI TRỰC TIẾP, không đi qua workflow. Chỉ được cập nhật dòng thuộc fixture.
async function setDirect(ticketId: bigint, data: { processingStatus: "IN_PROGRESS" | "CLOSED" }): Promise<void> {
  if (!registry.tickets.includes(ticketId)) throw new Error("Chỉ được cập nhật trực tiếp ticket thuộc fixture.");
  await client.ticket.update({ where: { id: ticketId }, data });
}

// Claim lịch sử chèn trực tiếp bằng client (chưa có API Admin quyết định claim). Dọn theo ticketId.
async function addHistoricClaim(ticketId: bigint, agentId: bigint, status: "REJECTED" | "CANCELLED"): Promise<bigint> {
  if (!registry.tickets.includes(ticketId)) throw new Error("Chỉ được chèn claim cho ticket thuộc fixture.");
  const created = await client.ticketClaimRequest.create({
    data: {
      ticketId,
      agentId,
      status,
      requestedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
      reviewedByUserId: fx.admin.id,
      reviewedAt: new Date(NOW.getTime() - HOUR_MS),
      decisionReason: status === "REJECTED" ? "Đã chọn Agent khác." : "Ticket đã được phân công trực tiếp.",
    },
  });
  claimIds.push(created.id);
  return created.id;
}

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

// Thông báo có sẵn ở mốc before (ví dụ INTAKE_ACCEPTED gửi Customer khi Accept) phải giữ nguyên. Thông báo MỚI được xác
// định bằng ID chưa có ở mốc before, và phải là đúng một bản ghi TICKET_ASSIGNED gửi cho Agent được giao.
function expectOnlyNewAssignedNotification(
  before: Awaited<ReturnType<typeof state>>,
  after: Awaited<ReturnType<typeof state>>,
  assigneeId: bigint,
): void {
  const knownIds = new Set(before.notifications.map((notification) => notification.id));
  expect(after.notifications.filter((notification) => knownIds.has(notification.id))).toEqual(before.notifications);
  const added = after.notifications.filter((notification) => !knownIds.has(notification.id));
  expect(added).toHaveLength(1);
  expect(added[0]).toMatchObject({ recipientUserId: assigneeId, eventType: "TICKET_ASSIGNED" });
}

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

// ---- Điều phối đồng thời ----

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

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// Xác nhận khóa hàng ticket đã nhả sau khi mọi request kết thúc. NOWAIT chỉ kiểm giao dịch đã kết thúc, không phải
// bằng chứng về thứ tự hay LOCK WAIT.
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

// Chờ mọi request đã khởi chạy kết thúc rồi xác nhận khóa đã nhả. Hết hạn nghĩa là KHÔNG biết transaction đã kết thúc chưa.
async function settle<T>(started: Promise<T>[], ticketId: bigint, what: string): Promise<PromiseSettledResult<T>[]> {
  const settled = await withDeadline(Promise.allSettled(started), what, SETTLE_BUDGET_MS);
  await assertLockReleased(ticketId);
  return settled;
}

const fulfilled = <T>(result: PromiseSettledResult<T>): T => {
  if (result.status !== "fulfilled") throw new Error("Request bị từ chối ở tầng truyền tải.");
  return result.value;
};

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

// ---- Proxy client chỉ có trong test ----

const WRITE_MODELS = new Set(["ticket", "ticketClaimRequest", "ticketAssignmentHistory", "ticketEvent", "userNotification"]);

interface ClientHooks {
  // Ghi lại thứ tự các lệnh trong giao dịch.
  writes?: string[];
  // Gọi ngay trước lệnh $queryRaw đầu tiên của giao dịch claim (lệnh khóa ticket).
  onQueryRaw?: () => void;
  // Trả { value } để thay kết quả mà không gọi DB, ném lỗi để ép lỗi, undefined để chạy bình thường.
  intercept?: (label: string, args: unknown[]) => { value: unknown } | undefined;
}

function wrapClient(db: PrismaClient, hooks: ClientHooks): PrismaClient {
  const writes = hooks.writes ?? [];
  const wrapTx = (tx: Prisma.TransactionClient): Prisma.TransactionClient =>
    new Proxy(tx, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (prop === "$queryRaw") {
          return (...args: unknown[]) => {
            writes.push("$queryRaw");
            hooks.onQueryRaw?.();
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
                let hit: { value: unknown } | undefined;
                try {
                  hit = hooks.intercept?.(label, args);
                } catch (error) {
                  writes.push(`${label} (lỗi ép)`);
                  throw error;
                }
                if (hit) {
                  writes.push(`${label} (thay kết quả)`);
                  return hit.value;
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

// Hình dạng đã lọc của metadata lỗi: chỉ khóa và kiểu, không in giá trị (trừ việc đánh dấu chuỗi trùng tên chỉ mục).
function shapeOf(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value === PENDING_CLAIM_INDEX ? "<tên chỉ mục claim PENDING>" : `<chuỗi ${value.length} ký tự>`;
  if (value === null) return "null";
  if (typeof value !== "object") return typeof value;
  if (depth > 5) return "<quá sâu>";
  if (Array.isArray(value)) return value.map((item) => shapeOf(item, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shapeOf(item, depth + 1)]));
}

// ============================================================================================================
// 201: bản ghi và không đổi gì ngoài claim và event
// ============================================================================================================

describe("POST /tickets/{id}/claim-requests trên MySQL thật: thành công", () => {
  it("201 đúng shape; một claim PENDING và một event CLAIM_REQUESTED STAFF_ONLY; ticket, thông báo, audit, lịch sử phân công không đổi", async () => {
    const { id, ticketId } = await createAccepted();
    const before = await state(ticketId);
    const counts = await tableCounts(client);

    const response = await claimAs(client, fx.agent.id, id);

    expect(response.status).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    const after = await state(ticketId);
    expect(after.claims).toHaveLength(1);
    const row = after.claims[0]!;
    expect(response.body).toEqual({
      data: {
        id: String(row.id),
        ticketId: id,
        agentId: String(fx.agent.id),
        status: "PENDING",
        requestedAt: iso(NOW),
        reviewedAt: null,
        decisionReason: null,
      },
    });
    expect(Object.keys(response.body.data).sort()).toEqual([
      "agentId", "decisionReason", "id", "requestedAt", "reviewedAt", "status", "ticketId",
    ]);
    expect(row).toMatchObject({
      ticketId,
      agentId: fx.agent.id,
      status: "PENDING",
      pendingMarker: 1,
      reviewedByUserId: null,
      reviewedAt: null,
      decisionReason: null,
    });
    expect(row.requestedAt.getTime()).toBe(NOW.getTime());

    // Đúng một event mới, cùng mốc requestedAt, STAFF_ONLY, actor là Agent, metadata có claimRequestId dạng chuỗi.
    const added = after.events.slice(before.events.length);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      ticketId,
      actorUserId: fx.agent.id,
      eventType: "CLAIM_REQUESTED",
      visibility: "STAFF_ONLY",
      relatedMessageId: null,
      beforeData: null,
      afterData: { claimStatus: "PENDING" },
      metadata: { claimRequestId: String(row.id) },
    });
    expect(added[0]!.createdAt.getTime()).toBe(NOW.getTime());

    // Không ghi gì khác: dòng ticket không đổi (kể cả updatedAt), không thông báo, không lịch sử phân công, không SLA.
    expect(after.ticket).toEqual(before.ticket);
    expect(after.ticket.assignedAgentId).toBeNull();
    expect(after.notifications).toEqual(before.notifications);
    expect(after.history).toEqual([]);
    expect(after.cycles).toEqual(before.cycles);
    expect(diffCounts(counts, await tableCounts(client))).toEqual({ ...NO_CHANGE, claims: 1, events: 1 });
  });

  it("claim PENDING chưa cấp quyền xử lý: Agent vẫn đọc ticket như ứng viên và không có assignee", async () => {
    const { id, ticketId } = await createAccepted();

    expect((await claimAs(client, fx.agent.id, id)).status).toBe(201);

    const detail = await getAs(fx.agent.id, id);
    expect(detail.status).toBe(200);
    expect(detail.body.data.relation).toBe("CANDIDATE");
    expect(Object.keys(detail.body.data).sort()).toEqual(
      ["description", "id", "priority", "processingStatus", "relation", "subject"],
    );
    expect((await state(ticketId)).ticket.assignedAgentId).toBeNull();
  });
});

// ============================================================================================================
// Từ chối: DB không đổi
// ============================================================================================================

describe("POST /tickets/{id}/claim-requests trên MySQL thật: bị từ chối, DB không đổi", () => {
  it("không tồn tại, PENDING_REVIEW, REJECTED, giao cho Agent khác, chưa giao không còn OPEN: 404 cùng một envelope", async () => {
    const pending = await createPending();
    const rejected = await createRejected();
    const ofB = await createAccepted();
    await assign(ofB.id, agentB.id);
    // Dựng trực tiếp: ticket ACCEPTED chưa giao nhưng đã sang IN_PROGRESS (chưa có endpoint xử lý).
    const notOpen = await createAccepted();
    await setDirect(notOpen.ticketId, { processingStatus: "IN_PROGRESS" });
    const counts = await tableCounts(client);

    const missing = await claimAs(client, fx.agent.id, MAX_ID);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("NOT_FOUND");

    for (const id of [pending.id, rejected.id, ofB.id, notOpen.id]) {
      const response = await claimAs(client, fx.agent.id, id);
      expect(response.status).toBe(404);
      expect(withoutRequestId(response.body)).toEqual(withoutRequestId(missing.body));
    }
    expect(diffCounts(counts, await tableCounts(client))).toEqual(NO_CHANGE);
  });

  it("đã giao cho chính Agent (cả OPEN và CLOSED): 409 ALREADY_ASSIGNED", async () => {
    const open = await createAccepted();
    await assign(open.id, fx.agent.id);
    const closed = await createAccepted();
    await assign(closed.id, fx.agent.id);
    // Dựng trực tiếp: processing_status CLOSED (chưa có endpoint đóng ticket). Không phải kiểm workflow.
    await setDirect(closed.ticketId, { processingStatus: "CLOSED" });
    const counts = await tableCounts(client);

    for (const id of [open.id, closed.id]) {
      const response = await claimAs(client, fx.agent.id, id);
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("ALREADY_ASSIGNED");
      expect(response.body.data).toBeUndefined();
    }
    expect(diffCounts(counts, await tableCounts(client))).toEqual(NO_CHANGE);
  });

  it("không token 401, Customer và Admin 403 (kể cả ID và body sai), ID sai 400, body có trường lạ 422", async () => {
    const { id } = await createAccepted();
    const counts = await tableCounts(client);
    const post = (path: string) => request(appOn(client)).post(path);

    expect((await post(`/api/v1/tickets/${id}/claim-requests`)).status).toBe(401);
    for (const userId of [fx.customerA.id, fx.admin.id]) {
      expect((await claimAs(client, userId, id)).status).toBe(403);
      const invalid = await request(appOn(client))
        .post("/api/v1/tickets/khong-phai-id/claim-requests")
        .set("Authorization", await tokenOf(userId))
        .send({ agentId: "1" });
      expect(invalid.status).toBe(403);
    }
    const badId = await claimAs(client, fx.agent.id, "khong-phai-id");
    expect(badId.status).toBe(400);
    const extra = await claimAs(client, fx.agent.id, id, { agentId: String(agentB.id) });
    expect(extra.status).toBe(422);
    expect(extra.body.error.code).toBe("VALIDATION_ERROR");
    expect(diffCounts(counts, await tableCounts(client))).toEqual(NO_CHANGE);
  });
});

// ============================================================================================================
// Claim trùng và nhiều Agent
// ============================================================================================================

describe("claim trùng và nhiều Agent trên MySQL thật", () => {
  it("cùng Agent gửi lặp tuần tự: 201 rồi 409 CLAIM_ALREADY_PENDING; đúng một PENDING và một event", async () => {
    const { id, ticketId } = await createAccepted();
    const before = await state(ticketId);

    const first = await claimAs(client, fx.agent.id, id);
    const afterFirst = await state(ticketId);
    const second = await claimAs(client, fx.agent.id, id);

    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("CLAIM_ALREADY_PENDING");
    expect(second.body.data).toBeUndefined();
    const after = await state(ticketId);
    expect(after).toEqual(afterFirst);
    expect(after.claims.filter((claim) => claim.status === "PENDING")).toHaveLength(1);
    expect(after.events.slice(before.events.length).map((event) => event.eventType)).toEqual(["CLAIM_REQUESTED"]);
  });

  it("cùng Agent gửi đồng thời qua hai kết nối độc lập: đúng một 201 và một 409; một PENDING và một event (chỉ kết luận kết quả commit)", async () => {
    const { id, ticketId } = await createAccepted();
    const before = await state(ticketId);

    const settled = await withSecondClient((second) =>
      settle([claimAs(client, fx.agent.id, id), claimAs(second, fx.agent.id, id)], ticketId, "hai request claim của cùng Agent"),
    );

    const responses = settled.map(fulfilled);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    const loser = responses.find((response) => response.status === 409)!;
    expect(loser.body.error.code).toBe("CLAIM_ALREADY_PENDING");
    const after = await state(ticketId);
    expect(after.claims.map((claim) => [claim.agentId, claim.status, claim.pendingMarker])).toEqual([[fx.agent.id, "PENDING", 1]]);
    const added = after.events.slice(before.events.length);
    expect(added.map((event) => event.eventType)).toEqual(["CLAIM_REQUESTED"]);
    expect(added[0]!.metadata).toEqual({ claimRequestId: String(after.claims[0]!.id) });
    expect(after.notifications).toEqual(before.notifications);
    expect(after.ticket.assignedAgentId).toBeNull();
  });

  it("hai Agent claim cùng ticket tuần tự: cả hai 201, hai PENDING độc lập, hai event với actor tương ứng", async () => {
    const { id, ticketId } = await createAccepted();
    const before = await state(ticketId);

    const a = await claimAs(client, fx.agent.id, id);
    const b = await claimAs(client, agentB.id, id);

    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.data.id).not.toBe(b.body.data.id);
    const after = await state(ticketId);
    expect(after.claims.map((claim) => [claim.agentId, claim.status, claim.pendingMarker])).toEqual([
      [fx.agent.id, "PENDING", 1],
      [agentB.id, "PENDING", 1],
    ]);
    const added = after.events.slice(before.events.length);
    expect(added.map((event) => [event.eventType, event.actorUserId])).toEqual([
      ["CLAIM_REQUESTED", fx.agent.id],
      ["CLAIM_REQUESTED", agentB.id],
    ]);
    expect(after.ticket.assignedAgentId).toBeNull();
  });

  it("hai Agent claim đồng thời qua hai kết nối độc lập: cả hai 201, hai PENDING (chỉ kết luận kết quả commit)", async () => {
    const { id, ticketId } = await createAccepted();
    const before = await state(ticketId);

    const settled = await withSecondClient((second) =>
      settle([claimAs(client, fx.agent.id, id), claimAs(second, agentB.id, id)], ticketId, "hai request claim của hai Agent"),
    );

    expect(settled.map(fulfilled).map((response) => response.status)).toEqual([201, 201]);
    const after = await state(ticketId);
    expect(after.claims.map((claim) => claim.agentId).sort()).toEqual([fx.agent.id, agentB.id].sort());
    expect(after.claims.every((claim) => claim.status === "PENDING" && claim.pendingMarker === 1)).toBe(true);
    const added = after.events.slice(before.events.length);
    expect(added.map((event) => event.eventType)).toEqual(["CLAIM_REQUESTED", "CLAIM_REQUESTED"]);
    expect(added.map((event) => event.actorUserId).sort()).toEqual([fx.agent.id, agentB.id].sort());
  });
});

// ============================================================================================================
// Lịch sử claim
// ============================================================================================================

describe("lịch sử claim được giữ nguyên", () => {
  it("DỰNG TRỰC TIẾP claim REJECTED và CANCELLED của cùng Agent: claim mới 201, dòng cũ không đổi, marker cũ null", async () => {
    const { id, ticketId } = await createAccepted();
    const rejectedId = await addHistoricClaim(ticketId, fx.agent.id, "REJECTED");
    const cancelledId = await addHistoricClaim(ticketId, fx.agent.id, "CANCELLED");
    const historic = (await state(ticketId)).claims;
    expect(historic.map((claim) => [claim.id, claim.status, claim.pendingMarker])).toEqual([
      [rejectedId, "REJECTED", null],
      [cancelledId, "CANCELLED", null],
    ]);
    const before = await state(ticketId);

    const response = await claimAs(client, fx.agent.id, id);

    expect(response.status).toBe(201);
    const after = await state(ticketId);
    // Hai dòng lịch sử giữ nguyên từng trường, kể cả reviewedBy, reviewedAt, decisionReason và updatedAt.
    expect(after.claims.slice(0, 2)).toEqual(historic);
    expect(after.claims).toHaveLength(3);
    expect(after.claims[2]).toMatchObject({ agentId: fx.agent.id, status: "PENDING", pendingMarker: 1 });
    expect(after.events.slice(before.events.length).map((event) => event.eventType)).toEqual(["CLAIM_REQUESTED"]);

    // Lặp lại khi đã có PENDING mới: 409 và không đổi gì.
    const again = await claimAs(client, fx.agent.id, id);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("CLAIM_ALREADY_PENDING");
    expect(await state(ticketId)).toEqual(after);
  });

  it("DỰNG TRỰC TIẾP: claim PENDING đã chuyển REJECTED thì Agent gửi lại được và các dòng REJECTED cùng cặp cùng tồn tại", async () => {
    const { id, ticketId } = await createAccepted();
    const first = await claimAs(client, fx.agent.id, id);
    expect(first.status).toBe(201);
    // Chuyển trạng thái trực tiếp, chưa có API Admin từ chối claim: giữ nguyên các cột khác như một quyết định thật.
    await client.ticketClaimRequest.update({
      where: { id: BigInt(first.body.data.id) },
      data: { status: "REJECTED", reviewedByUserId: fx.admin.id, reviewedAt: NOW, decisionReason: "Đã chọn Agent khác." },
    });
    const rejected = (await state(ticketId)).claims;
    expect(rejected[0]).toMatchObject({ status: "REJECTED", pendingMarker: null });

    const second = await claimAs(client, fx.agent.id, id);

    expect(second.status).toBe(201);
    expect(second.body.data.id).not.toBe(first.body.data.id);
    const after = await state(ticketId);
    expect(after.claims).toHaveLength(2);
    expect(after.claims[0]).toEqual(rejected[0]);
    expect(after.claims[1]).toMatchObject({ status: "PENDING", pendingMarker: 1 });
  });
});

// ============================================================================================================
// Lỗi ghi event: rollback
// ============================================================================================================

describe("lỗi ghi event CLAIM_REQUESTED: rollback cả nhóm", () => {
  it("500 đã lọc, claim đã INSERT trong giao dịch bị rollback trước khi dọn; request bình thường ngay sau đó thành công", async () => {
    const { id, ticketId } = await createAccepted();
    const before = await state(ticketId);
    const counts = await tableCounts(client);
    const writes: string[] = [];
    const failing = wrapClient(client, {
      writes,
      intercept(label) {
        if (label === "ticketEvent.create") throw new Error(INTERNAL_ERROR_DETAIL);
        return undefined;
      },
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let response: request.Response;
    try {
      response = await claimAs(failing, fx.agent.id, id);
    } finally {
      logged.mockRestore();
    }

    // Claim đã thật sự được INSERT trong giao dịch, rồi lỗi ép ở event làm rollback nó.
    expect(writes).toEqual([
      "$queryRaw",
      "$queryRaw",
      "ticketClaimRequest.findFirst",
      "ticketClaimRequest.create",
      "ticketEvent.create (lỗi ép)",
    ]);
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    expect(response.body.data).toBeUndefined();
    expect(JSON.stringify(response.body)).not.toContain("chi tiết nội bộ");

    // Trước khi dọn: không còn claim, không event mới, mọi bảng về mốc trước request.
    const after = await state(ticketId);
    expect(after.claims).toEqual([]);
    expect(after).toEqual(before);
    expect(diffCounts(counts, await tableCounts(client))).toEqual(NO_CHANGE);

    // Giao dịch lỗi đã kết thúc và nhả khóa: request bình thường ngay sau đó thành công.
    const retry = await claimAs(client, fx.agent.id, id);
    expect(retry.status).toBe(201);
    const final = await state(ticketId);
    expect(final.claims).toHaveLength(1);
    expect(final.events.slice(before.events.length).map((event) => event.eventType)).toEqual(["CLAIM_REQUESTED"]);
  });
});

// ============================================================================================================
// Unique index: probe và lớp chặn cuối
// ============================================================================================================

describe("unique index của claim PENDING", () => {
  it("probe: hai lần chèn PENDING cùng (ticket, Agent) bị MySQL từ chối và lỗi thật đi qua isPendingClaimViolation", async () => {
    const { ticketId } = await createAccepted();
    const data = { ticketId, agentId: fx.agent.id, status: "PENDING" as const, requestedAt: NOW };
    claimIds.push((await client.ticketClaimRequest.create({ data })).id);

    let caught: unknown;
    try {
      await client.ticketClaimRequest.create({ data });
    } catch (error) {
      caught = error;
    }
    if (caught === undefined) throw new Error("MySQL lẽ ra phải từ chối claim PENDING trùng nhưng lần chèn thứ hai đã thành công.");

    // Chỉ báo mã lỗi và hình dạng metadata đã lọc, không in lỗi thô hay giá trị.
    const { code, meta } = caught as { code?: unknown; meta?: unknown };
    if (!isPendingClaimViolation(caught)) {
      throw new Error(
        `isPendingClaimViolation không nhận lỗi unique thật. code=${String(code)}; metadata đã lọc=${JSON.stringify(shapeOf(meta))}`,
      );
    }
    expect(code).toBe("P2002");
    const pending = await client.ticketClaimRequest.count({ where: { ticketId, agentId: fx.agent.id, status: "PENDING" } });
    expect(pending).toBe(1);
  });

  it("probe: lỗi khóa ngoại (Agent không tồn tại) không bị nhận nhầm là claim PENDING trùng", async () => {
    const { ticketId } = await createAccepted();

    let caught: unknown;
    try {
      await client.ticketClaimRequest.create({
        data: { ticketId, agentId: BigInt(MAX_ID), status: "PENDING", requestedAt: NOW },
      });
    } catch (error) {
      caught = error;
    }
    if (caught === undefined) throw new Error("MySQL lẽ ra phải từ chối claim của Agent không tồn tại.");

    expect(isPendingClaimViolation(caught)).toBe(false);
    expect((caught as { code?: unknown }).code).toBe("P2003");
    expect(await client.ticketClaimRequest.count({ where: { ticketId } })).toBe(0);
  });

  it("lớp chặn cuối: làm mù bước kiểm claim PENDING thì INSERT trùng bị MySQL từ chối và API vẫn trả 409 CLAIM_ALREADY_PENDING", async () => {
    const { id, ticketId } = await createAccepted();
    expect((await claimAs(client, fx.agent.id, id)).status).toBe(201);
    const before = await state(ticketId);
    const counts = await tableCounts(client);
    const writes: string[] = [];
    // Không phải luồng thật: proxy trả "không có claim chờ" để request chạm thẳng vào unique index.
    const blind = wrapClient(client, {
      writes,
      intercept(label) {
        return label === "ticketClaimRequest.findFirst" ? { value: null } : undefined;
      },
    });

    const response = await claimAs(blind, fx.agent.id, id);

    // Lần INSERT bị MySQL từ chối nên không có nhãn ghi thành công, và event không được ghi.
    expect(writes).toEqual(["$queryRaw", "$queryRaw", "ticketClaimRequest.findFirst (thay kết quả)"]);
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("CLAIM_ALREADY_PENDING");
    expect(response.body.data).toBeUndefined();
    expect(await state(ticketId)).toEqual(before);
    expect(diffCounts(counts, await tableCounts(client))).toEqual(NO_CHANGE);
  });
});

// ============================================================================================================
// Cạnh tranh với phân công
// ============================================================================================================

describe("claim và phân công trực tiếp", () => {
  it("claim commit TRƯỚC: Admin phân công qua API, mọi claim PENDING chuyển CANCELLED, event đúng, chỉ Agent được giao nhận thông báo", async () => {
    const { id, ticketId } = await createAccepted();
    const claimA = await claimAs(client, fx.agent.id, id);
    const claimB = await claimAs(client, agentB.id, id);
    expect([claimA.status, claimB.status]).toEqual([201, 201]);
    const before = await state(ticketId);

    const assigned = await assignAs(client, id, fx.agent.id);

    expect(assigned.status).toBe(201);
    const after = await state(ticketId);
    expect(after.ticket.assignedAgentId).toBe(fx.agent.id);
    expect(after.claims.map((claim) => [claim.agentId, claim.status, claim.pendingMarker])).toEqual([
      [fx.agent.id, "CANCELLED", null],
      [agentB.id, "CANCELLED", null],
    ]);
    for (const claim of after.claims) {
      expect(claim).toMatchObject({ reviewedByUserId: fx.admin.id, decisionReason: CANCEL_REASON });
      expect(claim.reviewedAt?.getTime()).toBe(NOW.getTime());
    }
    expect(after.history).toHaveLength(1);
    expect(after.history[0]).toMatchObject({ newAgentId: fx.agent.id, source: "ADMIN_DIRECT_ASSIGNMENT" });
    const added = after.events.slice(before.events.length);
    expect(added.map((event) => [event.eventType, event.visibility])).toEqual([
      ["TICKET_ASSIGNED", "STAFF_ONLY"],
      ["CLAIM_CANCELLED", "STAFF_ONLY"],
      ["CLAIM_CANCELLED", "STAFF_ONLY"],
    ]);
    expect(added.slice(1).map((event) => event.metadata)).toEqual([
      { claimRequestId: claimA.body.data.id },
      { claimRequestId: claimB.body.data.id },
    ]);
    // Đúng một thông báo cho Agent được giao. Agent có claim bị hủy không nhận gì, Customer cũng không.
    expectOnlyNewAssignedNotification(before, after, fx.agent.id);

    // Sau phân công: Agent B nằm ngoài phạm vi (404), Agent A thuộc phạm vi nhưng đã được giao (409).
    const missing = await claimAs(client, agentB.id, MAX_ID);
    const late = await claimAs(client, agentB.id, id);
    expect(late.status).toBe(404);
    expect(withoutRequestId(late.body)).toEqual(withoutRequestId(missing.body));
    const own = await claimAs(client, fx.agent.id, id);
    expect(own.status).toBe(409);
    expect(own.body.error.code).toBe("ALREADY_ASSIGNED");
    expect((await state(ticketId)).claims).toEqual(after.claims);
  });

  it("DỰNG TRỰC TIẾP, chỉ kiểm nhánh tranh chấp: phân công commit sau lần đọc phạm vi và trước khi claim lấy được khóa → 409 ALREADY_ASSIGNED, không có claim; request mới của Agent ngoài phạm vi → 404", async () => {
    const { id, ticketId } = await createAccepted();
    const before = await state(ticketId);
    const counts = await tableCounts(client);

    const settled = await withSecondClient(async (second) => {
      const locked = deferred();
      const gate = deferred();
      const claimAtLock = deferred();
      // Giao dịch của test giữ khóa ticket, rồi UPDATE TRỰC TIẾP assigned_agent_id (không phải luồng phân công thật,
      // không ghi lịch sử, event hay thông báo) và commit. Ca này chỉ tạo thứ tự để kiểm nhánh tranh chấp của claim.
      const holder = client.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM tickets WHERE id = ${ticketId} FOR UPDATE`;
          locked.resolve();
          await gate.promise;
          const { count } = await tx.ticket.updateMany({
            where: { id: ticketId, assignedAgentId: null },
            data: { assignedAgentId: fx.agent.id },
          });
          return count;
        },
        { timeout: SETTLE_BUDGET_MS, maxWait: SIGNAL_BUDGET_MS },
      );
      // Tránh unhandled rejection nếu giao dịch lỗi khi chưa ai chờ nó. Kết quả thật vẫn đọc qua settle().
      holder.catch(() => undefined);
      let claimPromise: Promise<request.Response> | undefined;
      try {
        await withDeadline(locked.promise, "giao dịch của test giữ khóa ticket", SIGNAL_BUDGET_MS);
        // findReadableFacts chạy TRƯỚC giao dịch claim, nên khi tín hiệu này phát ra (ngay trước lệnh khóa ticket) request
        // đã qua lần đọc phạm vi. Tín hiệu KHÔNG chứng minh MySQL đã đưa request vào LOCK WAIT.
        claimPromise = claimAs(wrapClient(second, { onQueryRaw: claimAtLock.resolve }), agentB.id, id);
        await withDeadline(claimAtLock.promise, "claim phát lệnh khóa ticket", SIGNAL_BUDGET_MS);
      } finally {
        // Luôn nhả cổng để giao dịch giữ khóa kết thúc.
        gate.resolve();
      }
      if (!claimPromise) throw new Error("Request claim chưa được khởi chạy.");
      return settle<number | request.Response>([holder, claimPromise], ticketId, "giao dịch giữ khóa và request claim");
    });

    // Giao dịch giữ khóa đã cập nhật đúng một dòng. Kết quả của claim không phụ thuộc việc nó có vào LOCK WAIT hay không.
    expect(fulfilled(settled[0]!)).toBe(1);
    const lost = fulfilled(settled[1]!) as request.Response;
    expect(lost.status).toBe(409);
    expect(lost.body.error.code).toBe("ALREADY_ASSIGNED");
    expect(lost.body.data).toBeUndefined();

    const after = await state(ticketId);
    expect(after.ticket.assignedAgentId).toBe(fx.agent.id);
    expect(after.claims).toEqual([]);
    expect(after.events).toEqual(before.events);
    expect(after.notifications).toEqual(before.notifications);
    expect(after.history).toEqual([]);
    expect(diffCounts(counts, await tableCounts(client))).toEqual(NO_CHANGE);

    // Request mới của Agent B sau khi ticket đã có assignee: ngoài phạm vi đọc nên 404, cùng envelope với ID không tồn tại.
    const missing = await claimAs(client, agentB.id, MAX_ID);
    const late = await claimAs(client, agentB.id, id);
    expect(late.status).toBe(404);
    expect(withoutRequestId(late.body)).toEqual(withoutRequestId(missing.body));
    // Agent được giao thấy ticket trong phạm vi của mình nên nhận 409 chứ không phải 404.
    const own = await claimAs(client, fx.agent.id, id);
    expect(own.status).toBe(409);
    expect(own.body.error.code).toBe("ALREADY_ASSIGNED");
    expect((await state(ticketId)).claims).toEqual([]);
  });

  it("chạy đồng thời tự do (claim của A và Admin gán cho B qua hai kết nối): chấp nhận mọi thứ tự thực tế, kiểm trạng thái cuối theo thứ tự đã xảy ra", async () => {
    const { id, ticketId } = await createAccepted();
    const before = await state(ticketId);

    const settled = await withSecondClient((second) =>
      settle([claimAs(client, fx.agent.id, id), assignAs(second, id, agentB.id)], ticketId, "claim và phân công đồng thời"),
    );

    const [claimed, assigned] = settled.map(fulfilled);
    // Phân công luôn thắng ticket (không ai khác giành được) và không được lỗi vì có claim cạnh tranh.
    expect(assigned!.status).toBe(201);
    const after = await state(ticketId);
    expect(after.ticket.assignedAgentId).toBe(agentB.id);
    expect(after.history).toHaveLength(1);
    expect(after.history[0]).toMatchObject({ newAgentId: agentB.id, source: "ADMIN_DIRECT_ASSIGNMENT" });
    expectOnlyNewAssignedNotification(before, after, agentB.id);
    const added = after.events.slice(before.events.length);

    if (claimed!.status === 201) {
      // Claim commit trước: phân công đến sau và hủy claim đó.
      expect(added.map((event) => event.eventType)).toEqual(["CLAIM_REQUESTED", "TICKET_ASSIGNED", "CLAIM_CANCELLED"]);
      expect(after.claims.map((claim) => [claim.agentId, claim.status, claim.pendingMarker])).toEqual([
        [fx.agent.id, "CANCELLED", null],
      ]);
      expect(added[2]!.metadata).toEqual({ claimRequestId: claimed!.body.data.id });
    } else {
      // Phân công commit trước khi claim lấy được khóa (409) hoặc trước cả lần đọc phạm vi (404): không có claim.
      expect([404, 409]).toContain(claimed!.status);
      expect(claimed!.body.data).toBeUndefined();
      expect(after.claims).toEqual([]);
      expect(added.map((event) => event.eventType)).toEqual(["TICKET_ASSIGNED"]);
      expect(added[0]!.metadata).toMatchObject({ cancelledClaimCount: 0 });
    }
    // Chỉ để người chạy biết thứ tự đã xảy ra. Không in dữ liệu.
    console.info(`[claim x phân công đồng thời] kết quả claim: ${claimed!.status}`);
  });
});
