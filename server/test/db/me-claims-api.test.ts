// Mức kiểm: GET /api/v1/me/claim-requests qua createApp thật với repository thật trên MySQL thật, đích helpdesk_test.
// Fixture và ticket được COMMIT thật rồi dọn theo ID đã ghi (xem ticket-fixtures.ts). Không có đường xóa theo tiền tố:
// DB không sạch thì beforeAll dừng và không xóa gì. Claim, event, thông báo, lịch sử phân công và chu kỳ SLA đều thuộc
// ticket fixture nên cleanupFixtures dọn theo ticket. Cuối suite đối chiếu 14 bảng và lịch sử migration với mốc trước.
//
// Cách dựng dữ liệu. Ticket được tạo, duyệt và phân công qua API thật. Riêng claim:
//   - claim của ticket T4 (PENDING rồi CANCELLED) đi qua API thật: Agent A gửi claim, Admin phân công trực tiếp cho
//     Agent B, và việc hủy claim chờ do chính luồng phân công thực hiện;
//   - các claim còn lại (REJECTED, CANCELLED, APPROVED, PENDING của Agent A/B) là DỮ LIỆU MỒI chèn TRỰC TIẾP bằng client
//     trên ticket thuộc fixture, vì chưa có API Admin quyết định claim và để điều khiển chính xác requestedAt/id. Chúng chỉ
//     dùng để kiểm QUYỀN ĐỌC, lọc, thứ tự và phân trang; KHÔNG chứng minh workflow duyệt hay từ chối claim. Claim APPROVED
//     của T3 không có liên kết thật với lần phân công T3 (T3 được phân công trực tiếp).
//
// Giới hạn bằng chứng:
// - Ca phân trang chạy trên dữ liệu tĩnh: chỉ kiểm data và total nhất quán trong ca đó. Suite KHÔNG chứng minh snapshot
//   RepeatableRead khi có ghi đồng thời.
// - Suite chỉ qua typecheck cho đến khi được duyệt chạy. Chưa kiểm EXPLAIN/hiệu năng, chưa chạy qua UI hay npm start.
// - "Dữ liệu không đổi" được kết luận từ so sánh NỘI DUNG từng dòng claim và ticket của fixture (không chỉ số dòng) cộng với
//   số dòng của 14 bảng. Các bảng khác (event, thông báo...) chỉ được so số dòng.
import { randomUUID } from "node:crypto";

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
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
const URL = "/api/v1/me/claim-requests";
const MAX_ID = "18446744073709551615";
const TICKET_SUBJECT = "Không xuất được báo cáo";
const CANCEL_REASON = "Ticket đã được phân công trực tiếp.";
const REJECT_REASON = "Đã chọn Agent khác.";
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const CLAIM_FIELDS = ["agentId", "decisionReason", "id", "requestedAt", "reviewedAt", "status", "ticketId"];
const EMPTY_PAGE = { data: [], pagination: { page: 1, pageSize: 20, total: 0 } };

type Status = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";

let client: PrismaClient;
let fx: Fixtures;
let agentB: { id: bigint };
let baseline: Record<string, number> | undefined;
let migrationsBefore: string | undefined;
// Mốc sau khi dựng fixture, trước mọi lần GET của suite. Ca cuối so sánh lại.
let seeded: { counts: Record<string, number>; content: Awaited<ReturnType<typeof fixtureContent>> } | undefined;
const registry: Registry = emptyRegistry();
const claimIds: bigint[] = [];

// Các ticket fixture (ACCEPTED/OPEN trừ khi ghi chú). ID là chuỗi như trong API.
let t1: string; // ứng viên, nhiều claim lịch sử của A và claim PENDING của cả A lẫn B
let t2: string; // ứng viên, claim REJECTED của A và B (cùng requestedAt)
let t3: string; // phân công trực tiếp cho A, claim APPROVED mồi của A
let t4: string; // A gửi claim (API), rồi Admin phân công cho B: claim của A bị hủy bởi luồng thật
let t5: string; // ứng viên, chỉ có claim PENDING của B
// Nhãn claim theo ID (chuỗi). Thứ tự mong đợi được viết tay theo nhãn, không lấy từ kết quả truy vấn.
const claim: Record<string, string> = {};

const BASE = new Date(NOW.getTime() - 10 * HOUR_MS);

const iso = (value: Date) => value.toISOString();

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

async function migrationHistory(db: PrismaClient): Promise<string> {
  const rows = await db.$queryRaw<{ name: string; finished: bigint; rolledBack: bigint }[]>`
    SELECT CAST(migration_name AS CHAR) AS name,
           (finished_at IS NOT NULL) AS finished,
           (rolled_back_at IS NOT NULL) AS rolledBack
    FROM _prisma_migrations
    ORDER BY migration_name`;
  return JSON.stringify(rows.map((row) => [row.name, Number(row.finished), Number(row.rolledBack)]));
}

// Nội dung đầy đủ từng dòng claim và ticket thuộc fixture (gồm updatedAt), đọc trực tiếp bằng client.
async function fixtureContent() {
  const [claims, tickets] = await Promise.all([
    client.ticketClaimRequest.findMany({ where: { ticketId: { in: registry.tickets } }, orderBy: { id: "asc" } }),
    client.ticket.findMany({ where: { id: { in: registry.tickets } }, orderBy: { id: "asc" } }),
  ]);
  return { claims, tickets };
}

beforeAll(async () => {
  ({ client } = await connectTestDatabase());
  await assertCleanSlate(client);
  baseline = await tableCounts(client);
  migrationsBefore = await migrationHistory(client);
  fx = await createFixtures(client, registry);

  const created = await client.user.create({
    data: {
      fullName: "G10 Agent B",
      email: `${FIXTURE_PREFIX}agent-b-${randomUUID().slice(0, 8)}@example.test`,
      passwordHash: "khong-phai-hash-that",
      role: "AGENT",
      status: "ACTIVE",
    },
  });
  registry.users.push(created.id);
  agentB = { id: created.id };

  // Năm ticket ACCEPTED/OPEN qua API thật (ID vào registry ngay khi API trả về).
  [t1, t2, t3, t4, t5] = [await createAccepted(), await createAccepted(), await createAccepted(), await createAccepted(), await createAccepted()];

  // Dữ liệu mồi của Agent A. a1, a2, a3 CÙNG requestedAt (nhóm hòa), chèn lần lượt nên id tăng dần a1 < a2 < a3.
  claim.a1 = await seed(t1, fx.agent.id, "REJECTED", BASE);
  claim.a2 = await seed(t1, fx.agent.id, "CANCELLED", BASE);
  claim.a3 = await seed(t2, fx.agent.id, "REJECTED", BASE);
  // Claim của Agent B xen giữa, cùng requestedAt với nhóm hòa của A: lọc theo agent phải loại nó khỏi danh sách của A.
  claim.b4 = await seed(t2, agentB.id, "REJECTED", BASE);
  claim.a4 = await seed(t1, fx.agent.id, "PENDING", new Date(BASE.getTime() + HOUR_MS));
  claim.b1 = await seed(t1, agentB.id, "PENDING", new Date(BASE.getTime() + HOUR_MS));
  claim.b2 = await seed(t5, agentB.id, "PENDING", new Date(BASE.getTime() + 30 * MINUTE_MS));
  // T3: phân công trực tiếp cho A qua API, rồi claim APPROVED mồi (không có liên kết workflow thật).
  expect((await assignAs(t3, fx.agent.id)).status).toBe(201);
  claim.a5 = await seed(t3, fx.agent.id, "APPROVED", new Date(BASE.getTime() + 2 * HOUR_MS));

  // T4 qua API thật: A gửi claim, Admin phân công cho B, luồng phân công hủy claim chờ của A.
  const posted = await request(appOn(client))
    .post(`/api/v1/tickets/${t4}/claim-requests`)
    .set("Authorization", await tokenOf(fx.agent.id));
  expect(posted.status).toBe(201);
  claimIds.push(BigInt(posted.body.data.id));
  claim.a6 = posted.body.data.id;
  expect((await assignAs(t4, agentB.id)).status).toBe(201);
  const cancelled = await client.ticketClaimRequest.findUniqueOrThrow({ where: { id: BigInt(claim.a6 as string) } });
  expect(cancelled.status).toBe("CANCELLED");

  seeded = { counts: await tableCounts(client), content: await fixtureContent() };
});

afterAll(async () => {
  try {
    if (!client) return;
    const report = await cleanupFixtures(client, registry);
    const leftovers = Object.entries(report.residual).filter(([, count]) => count > 0);
    if (report.failures.length > 0 || leftovers.length > 0) {
      throw new Error(
        `Dọn fixture chưa sạch. Lỗi: [${report.failures.join("; ")}]. Còn sót theo ID đã ghi: ${JSON.stringify(report.residual)}. ` +
          `ID đã ghi: ${JSON.stringify({
            ...Object.fromEntries(Object.entries(registry).map(([key, ids]) => [key, ids.map(String)])),
            claims: claimIds.map(String),
          })}.`,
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

// ---- Dựng dữ liệu ----

// Tạo ticket qua API, duyệt qua API. ID vào registry ngay khi response trả về để afterAll dọn đúng.
async function createAccepted(): Promise<string> {
  const created = await request(appOn(client))
    .post("/api/v1/tickets")
    .set("Authorization", await tokenOf(fx.customerA.id))
    .send({
      projectCode: fx.projects.ok.code,
      subject: TICKET_SUBJECT,
      description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
      priority: "HIGH",
      firstResponseTargetMinutes: 54,
      resolutionTargetMinutes: 480,
    });
  if (created.status === 201) registry.tickets.push(BigInt(created.body.data.id));
  expect(created.status).toBe(201);
  const id = created.body.data.id as string;
  const accepted = await request(appOn(client))
    .post(`/api/v1/tickets/${id}/accept`)
    .set("Authorization", await tokenOf(fx.admin.id))
    .send({ priority: "HIGH", slaDecision: "PROPOSED" });
  expect(accepted.status).toBe(200);
  return id;
}

const assignAs = async (ticketId: string, agentId: bigint) =>
  request(appOn(client))
    .post(`/api/v1/tickets/${ticketId}/assignment`)
    .set("Authorization", await tokenOf(fx.admin.id))
    .send({ agentId: String(agentId) });

// DỮ LIỆU MỒI chèn trực tiếp bằng client, chỉ trên ticket thuộc fixture. Dọn theo ticketId.
async function seed(ticketId: string, agentId: bigint, status: Status, requestedAt: Date): Promise<string> {
  if (!registry.tickets.includes(BigInt(ticketId))) throw new Error("Chỉ được chèn claim cho ticket thuộc fixture.");
  const decided = status !== "PENDING";
  const created = await client.ticketClaimRequest.create({
    data: {
      ticketId: BigInt(ticketId),
      agentId,
      status,
      requestedAt,
      reviewedByUserId: decided ? fx.admin.id : null,
      reviewedAt: decided ? new Date(requestedAt.getTime() + 30 * MINUTE_MS) : null,
      decisionReason: status === "REJECTED" ? REJECT_REASON : status === "CANCELLED" ? CANCEL_REASON : null,
    },
  });
  claimIds.push(created.id);
  return String(created.id);
}

// ---- Gọi API và dựng kỳ vọng ----

const listAs = async (userId: bigint, query = "") =>
  request(appOn(client)).get(`${URL}${query}`).set("Authorization", await tokenOf(userId));

const detailAs = async (userId: bigint, ticketId: string) =>
  request(appOn(client)).get(`/api/v1/tickets/${ticketId}`).set("Authorization", await tokenOf(userId));

// Kỳ vọng của một claim lấy từ dòng DB (không từ kết quả API), theo nhãn.
async function expected(label: string) {
  const row = await client.ticketClaimRequest.findUniqueOrThrow({ where: { id: BigInt(claim[label] as string) } });
  return {
    id: String(row.id),
    ticketId: String(row.ticketId),
    agentId: String(row.agentId),
    status: row.status,
    requestedAt: iso(row.requestedAt),
    reviewedAt: row.reviewedAt ? iso(row.reviewedAt) : null,
    decisionReason: row.decisionReason,
  };
}

const expectedList = (labels: string[]) => Promise.all(labels.map(expected));
const idsOf = (body: { data: { id: string }[] }) => body.data.map((item) => item.id);
const idsOfLabels = (labels: string[]) => labels.map((label) => claim[label]);

// Thứ tự đầy đủ của Agent A: requestedAt giảm dần, cùng requestedAt thì id giảm dần.
//   a6 (NOW, qua API) > a5 (BASE+2h) > a4 (BASE+1h) > nhóm hòa BASE: a3 > a2 > a1 (id giảm dần).
const A_ALL = ["a6", "a5", "a4", "a3", "a2", "a1"];
// Agent B: b1 (BASE+1h) > b2 (BASE+30m) > b4 (BASE).
const B_ALL = ["b1", "b2", "b4"];

describe("GET /me/claim-requests trên MySQL thật: xác thực và vai trò", () => {
  it("thiếu token: 401. Customer và Admin: 403 kể cả khi query sai", async () => {
    expect((await request(appOn(client)).get(URL)).status).toBe(401);
    for (const userId of [fx.customerA.id, fx.admin.id]) {
      const res = await listAs(userId, "?status=SAI&agentId=1");
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("FORBIDDEN");
    }
  });
});

describe("GET /me/claim-requests trên MySQL thật: phạm vi theo Agent", () => {
  it("Agent A chỉ thấy claim của mình, đúng thứ tự, đúng bảy trường, total đúng", async () => {
    const res = await listAs(fx.agent.id);
    expect(res.status).toBe(200);
    expect(res.body.pagination).toEqual({ page: 1, pageSize: 20, total: 6 });
    expect(idsOf(res.body)).toEqual(idsOfLabels(A_ALL));
    expect(res.body.data).toEqual(await expectedList(A_ALL));
    for (const item of res.body.data) {
      expect(Object.keys(item).sort()).toEqual(CLAIM_FIELDS);
      expect(item.agentId).toBe(String(fx.agent.id));
    }
  });

  it("Agent B chỉ thấy claim của mình, đúng thứ tự, total đúng", async () => {
    const res = await listAs(agentB.id);
    expect(res.status).toBe(200);
    expect(res.body.pagination).toEqual({ page: 1, pageSize: 20, total: 3 });
    expect(idsOf(res.body)).toEqual(idsOfLabels(B_ALL));
    expect(res.body.data).toEqual(await expectedList(B_ALL));
    for (const item of res.body.data) expect(item.agentId).toBe(String(agentB.id));
  });

  it("danh sách của A và B rời nhau và không bỏ sót claim nào của fixture", async () => {
    const [a, b] = [await listAs(fx.agent.id), await listAs(agentB.id)];
    const together = [...idsOf(a.body), ...idsOf(b.body)];
    expect(new Set(together).size).toBe(together.length);
    expect([...together].sort()).toEqual(claimIds.map(String).sort());
  });

  it("lọc status: data và total đúng cho cả bốn trạng thái của A", async () => {
    const cases: [Status, string[]][] = [
      ["PENDING", ["a4"]],
      ["APPROVED", ["a5"]],
      ["REJECTED", ["a3", "a1"]],
      ["CANCELLED", ["a6", "a2"]],
    ];
    for (const [status, labels] of cases) {
      const res = await listAs(fx.agent.id, `?status=${status}`);
      expect(res.status, status).toBe(200);
      expect(idsOf(res.body), status).toEqual(idsOfLabels(labels));
      expect(res.body.pagination.total, status).toBe(labels.length);
      expect(res.body.data, status).toEqual(await expectedList(labels));
    }
  });

  it("lọc status của B: PENDING và REJECTED có dữ liệu, APPROVED và CANCELLED rỗng với total 0", async () => {
    const cases: [Status, string[]][] = [
      ["PENDING", ["b1", "b2"]],
      ["REJECTED", ["b4"]],
      ["APPROVED", []],
      ["CANCELLED", []],
    ];
    for (const [status, labels] of cases) {
      const res = await listAs(agentB.id, `?status=${status}`);
      expect(res.status, status).toBe(200);
      expect(idsOf(res.body), status).toEqual(idsOfLabels(labels));
      expect(res.body.pagination.total, status).toBe(labels.length);
    }
  });

  it("lọc ticketId và kết hợp ticketId với status chỉ thu hẹp claim của chính Agent", async () => {
    const cases: [bigint, string, string[]][] = [
      [fx.agent.id, `?ticketId=${t1}`, ["a4", "a2", "a1"]],
      [fx.agent.id, `?ticketId=${t1}&status=REJECTED`, ["a1"]],
      [fx.agent.id, `?ticketId=${t1}&status=PENDING`, ["a4"]],
      [fx.agent.id, `?status=PENDING&ticketId=${t1}`, ["a4"]],
      [fx.agent.id, `?ticketId=${t2}`, ["a3"]],
      [fx.agent.id, `?ticketId=${t3}&status=APPROVED`, ["a5"]],
      [fx.agent.id, `?ticketId=${t3}&status=PENDING`, []],
      [agentB.id, `?ticketId=${t1}`, ["b1"]],
      [agentB.id, `?ticketId=${t2}`, ["b4"]],
      [agentB.id, `?ticketId=${t5}&status=PENDING`, ["b2"]],
      [agentB.id, `?ticketId=${t5}&status=REJECTED`, []],
    ];
    for (const [userId, query, labels] of cases) {
      const res = await listAs(userId, query);
      expect(res.status, query).toBe(200);
      expect(idsOf(res.body), query).toEqual(idsOfLabels(labels));
      expect(res.body.pagination.total, query).toBe(labels.length);
    }
  });
});

describe("GET /me/claim-requests trên MySQL thật: thứ tự và phân trang (dữ liệu tĩnh)", () => {
  it("ba claim cùng requestedAt được phá hòa theo id giảm dần", async () => {
    const res = await listAs(fx.agent.id);
    const tied = res.body.data.filter((item: { id: string }) => ["a3", "a2", "a1"].some((label) => claim[label] === item.id));
    expect(tied).toHaveLength(3);
    // Cùng requestedAt thật sự, nên thứ tự chỉ có thể do id quyết định.
    expect(new Set(tied.map((item: { requestedAt: string }) => item.requestedAt))).toEqual(new Set([iso(BASE)]));
    const tiedIds = tied.map((item: { id: string }) => BigInt(item.id));
    expect(tiedIds[0]! > tiedIds[1]! && tiedIds[1]! > tiedIds[2]!).toBe(true);
    expect(tiedIds.map(String)).toEqual(idsOfLabels(["a3", "a2", "a1"]));
  });

  it("nhiều trang: thứ tự nối lại khớp danh sách đầy đủ, total không đổi, trang quá cuối rỗng", async () => {
    // pageSize 2 và 4 cắt nhóm hòa giữa hai trang (a3 | a2 với pageSize 2; a3 | a2 với pageSize 4).
    for (const pageSize of [1, 2, 4]) {
      const pages = Math.ceil(A_ALL.length / pageSize);
      const joined: string[] = [];
      for (let page = 1; page <= pages; page += 1) {
        const res = await listAs(fx.agent.id, `?page=${page}&pageSize=${pageSize}`);
        expect(res.status).toBe(200);
        expect(res.body.pagination, `pageSize ${pageSize} trang ${page}`).toEqual({ page, pageSize, total: 6 });
        expect(res.body.data.length, `pageSize ${pageSize} trang ${page}`).toBe(Math.min(pageSize, A_ALL.length - (page - 1) * pageSize));
        joined.push(...idsOf(res.body));
      }
      expect(joined, `pageSize ${pageSize}`).toEqual(idsOfLabels(A_ALL));
      const beyond = await listAs(fx.agent.id, `?page=${pages + 1}&pageSize=${pageSize}`);
      expect(beyond.status).toBe(200);
      expect(beyond.body).toEqual({ data: [], pagination: { page: pages + 1, pageSize, total: 6 } });
    }
  });

  it("phân trang kết hợp bộ lọc: total là tổng sau lọc, không phải tổng của Agent", async () => {
    const first = await listAs(fx.agent.id, "?status=CANCELLED&pageSize=1&page=1");
    const second = await listAs(fx.agent.id, "?status=CANCELLED&pageSize=1&page=2");
    const third = await listAs(fx.agent.id, "?status=CANCELLED&pageSize=1&page=3");
    expect(idsOf(first.body)).toEqual(idsOfLabels(["a6"]));
    expect(idsOf(second.body)).toEqual(idsOfLabels(["a2"]));
    expect(third.body).toEqual({ data: [], pagination: { page: 3, pageSize: 1, total: 2 } });
    expect(first.body.pagination.total).toBe(2);
    expect(second.body.pagination.total).toBe(2);
  });
});

describe("GET /me/claim-requests trên MySQL thật: claim còn đọc được khi ticket ngoài phạm vi đọc", () => {
  it("ticket đã giao cho B: A vẫn thấy claim CANCELLED của mình khi lọc theo ticketId, nhưng GET detail của A trả 404", async () => {
    const list = await listAs(fx.agent.id, `?ticketId=${t4}`);
    expect(list.status).toBe(200);
    expect(list.body.pagination).toEqual({ page: 1, pageSize: 20, total: 1 });
    expect(list.body.data).toEqual(await expectedList(["a6"]));
    // Claim này do luồng phân công thật hủy: có lý do hệ thống và thời điểm quyết định.
    expect(list.body.data[0]).toMatchObject({ status: "CANCELLED", decisionReason: CANCEL_REASON });
    expect(list.body.data[0].reviewedAt).not.toBeNull();

    const detail = await detailAs(fx.agent.id, t4);
    expect(detail.status).toBe(404);
    expect(detail.body.error.code).toBe("NOT_FOUND");
    // Đối chứng: ticket có thật và người phụ trách (B) đọc được, nên 404 của A là do phạm vi chứ không phải do ticket mất.
    expect((await detailAs(agentB.id, t4)).status).toBe(200);
  });

  it("response danh sách chỉ có bảy trường Claim, không chứa dữ liệu ticket hay trường nội bộ", async () => {
    for (const userId of [fx.agent.id, agentB.id]) {
      const res = await listAs(userId);
      for (const item of res.body.data) expect(Object.keys(item).sort()).toEqual(CLAIM_FIELDS);
      const text = JSON.stringify(res.body);
      expect(text).not.toContain(TICKET_SUBJECT);
      expect(text).not.toMatch(/subject|description|assignedAgentId|processingStatus|intakeStatus|reviewedByUserId|pendingMarker|createdAt|updatedAt/);
    }
  });
});

describe("GET /me/claim-requests trên MySQL thật: không lộ sự tồn tại của ticket", () => {
  it("ID hợp lệ không tồn tại và ticket chỉ có claim của B cho A cùng một response 200 rỗng", async () => {
    // Xác nhận hai ID "không tồn tại" thật sự không có trong DB (DB đã được kiểm sạch trước khi tạo fixture).
    for (const id of [MAX_ID, "9999999999"]) expect(await client.ticket.count({ where: { id: BigInt(id) } })).toBe(0);
    // T5 tồn tại và chỉ có claim của B.
    expect(await client.ticketClaimRequest.count({ where: { ticketId: BigInt(t5), agentId: fx.agent.id } })).toBe(0);

    const queries = [
      `?ticketId=${t5}`,
      `?ticketId=${MAX_ID}`,
      "?ticketId=9999999999",
      `?ticketId=${t5}&status=PENDING`,
      `?ticketId=${MAX_ID}&status=PENDING`,
    ];
    const responses = [];
    for (const query of queries) {
      const res = await listAs(fx.agent.id, query);
      expect(res.status, query).toBe(200);
      responses.push(res);
    }
    for (const res of responses) expect(res.body).toEqual(EMPTY_PAGE);
    // Cùng header phản hồi theo hợp đồng chung: không có dấu hiệu khác nhau giữa hai loại ID.
    expect(responses[0]?.headers["content-type"]).toBe(responses[1]?.headers["content-type"]);

    // Cùng pagination khi có tham số trang.
    const paged = await Promise.all(
      [t5, MAX_ID].map(async (id) => (await listAs(fx.agent.id, `?ticketId=${id}&page=2&pageSize=5`)).body),
    );
    expect(paged[0]).toEqual({ data: [], pagination: { page: 2, pageSize: 5, total: 0 } });
    expect(paged[1]).toEqual(paged[0]);
  });
});

describe("GET /me/claim-requests trên MySQL thật: chỉ đọc", () => {
  it("sau toàn bộ các GET của suite, nội dung claim và ticket fixture và số dòng 14 bảng vẫn như lúc dựng xong", async () => {
    expect(seeded).toBeDefined();
    const content = await fixtureContent();
    // So sánh nội dung từng dòng (kể cả updatedAt), vì số dòng bằng nhau không phát hiện được UPDATE.
    expect(content.claims).toEqual(seeded?.content.claims);
    expect(content.tickets).toEqual(seeded?.content.tickets);
    expect(await tableCounts(client)).toEqual(seeded?.counts);
  });
});
