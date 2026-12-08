// Mức kiểm: quyền ĐỌC ticket của Agent (GET /tickets và GET /tickets/{id}) qua createApp thật trên MySQL thật,
// đích helpdesk_test. Fixture và ticket được COMMIT thật rồi dọn theo ID đã ghi (xem ticket-fixtures.ts).
// Không có đường xóa theo tiền tố: DB không sạch thì beforeAll dừng và không xóa gì.
//
// Cách dựng dữ liệu. Ticket được tạo, duyệt, từ chối và phân công qua API thật. Ba nhóm trạng thái chưa có endpoint
// nên được dựng TRỰC TIẾP bằng client.ticket.update trên dòng thuộc fixture (không phải kiểm workflow):
//   - processing_status IN_PROGRESS / WAITING_FOR_CUSTOMER / RESOLVED / CLOSED của ticket đã giao hoặc chưa giao;
//   - priority MEDIUM của một ứng viên, để kiểm bộ lọc priority.
// CHECK đã xác minh trong migration: tickets_intake_fields_chk buộc ticket ACCEPTED luôn có processing_status, priority,
// hai mốc SLA và accepted_at khác null; tickets_intake_refs_chk buộc ACCEPTED có sla_policy_id và chỉ ACCEPTED mới có
// assignee. Không có CHECK hay trigger nào ràng buộc việc chuyển giữa các processing_status. Các cập nhật này giữ nguyên
// những cột đó nên hợp lệ. Chu kỳ SLA của các ticket này vẫn ở ACTIVE, không khớp với RESOLVED/CLOSED, và test không đọc SLA.
//
// Mọi phép đếm dùng token duy nhất của lượt chạy trong `q`, nên đúng cả khi DB còn ticket khác (ứng viên là dữ liệu dùng
// chung của mọi Agent). Mọi request được await tuần tự, không có ca ghi đồng thời.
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

const RUN = randomUUID().slice(0, 8);
// Hai token không là chuỗi con của nhau: g8r- cho dữ liệu chỉ đọc, g8m- cho ca gán làm đổi dữ liệu.
const READ = `g8r-${RUN}`;
const MUT = `g8m-${RUN}`;
const DESCRIPTION = "Mô tả giả cho test quyền đọc của Agent.";
const MAX_ID = "18446744073709551615";

type Processing = "OPEN" | "IN_PROGRESS" | "WAITING_FOR_CUSTOMER" | "RESOLVED" | "CLOSED";
type Key =
  | "cand1"
  | "cand2"
  | "aOpen"
  | "aProg"
  | "aWait"
  | "aRes"
  | "aClosed"
  | "bOpen"
  | "bProg"
  | "pending"
  | "rejected"
  | "unassignedProg";

interface Made {
  id: string;
  ticketId: bigint;
  subject: string;
}

let client: PrismaClient;
let fx: Fixtures;
let agentB: { id: bigint };
let baseline: Record<string, number> | undefined;
const registry: Registry = emptyRegistry();
const T = {} as Record<Key, Made>;

const MINE_A: Key[] = ["aOpen", "aProg", "aWait", "aRes", "aClosed"];
const MINE_B: Key[] = ["bOpen", "bProg"];
const CANDIDATES: Key[] = ["cand1", "cand2"];
const STATUS_OF_A: Record<string, Processing> = {
  aOpen: "OPEN",
  aProg: "IN_PROGRESS",
  aWait: "WAITING_FOR_CUSTOMER",
  aRes: "RESOLVED",
  aClosed: "CLOSED",
};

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

const appOn = () =>
  createApp({
    authConfig: config,
    authRepository: createAuthRepository(client),
    slaRepository: createSlaRepository(client),
    ticketRepository: createTicketRepository(client),
    now: () => NOW,
  });

const tokenOf = async (userId: bigint) =>
  `Bearer ${await signAccessToken({ userId: String(userId), authVersion: 0 }, config, NOW)}`;

const listAs = async (userId: bigint, query = "") =>
  request(appOn()).get(`/api/v1/tickets${query}`).set("Authorization", await tokenOf(userId));
const getAs = async (userId: bigint, id: string) =>
  request(appOn()).get(`/api/v1/tickets/${id}`).set("Authorization", await tokenOf(userId));

const qOf = (token: string, extra = "") => `?q=${encodeURIComponent(token)}${extra}`;
const idsOf = (response: request.Response): string[] => response.body.data.map((item: { id: string }) => item.id);
const relationsOf = (response: request.Response): Record<string, string> =>
  Object.fromEntries(response.body.data.map((item: { id: string; relation: string }) => [item.id, item.relation]));
const idsOfKeys = (keys: Key[]) => keys.map((key) => T[key].id);
const byIdDesc = (ids: string[]) => [...ids].sort((left, right) => (BigInt(left) < BigInt(right) ? 1 : -1));
const withoutRequestId = ({ error: { requestId: _omit, ...rest } }: { error: { requestId: string } }) => rest;

// ---- Dựng dữ liệu qua API thật ----

async function createPending(token: string, suffix: string): Promise<Made> {
  const subject = `${token} ${suffix}`;
  const response = await request(appOn())
    .post("/api/v1/tickets")
    .set("Authorization", await tokenOf(fx.customerA.id))
    .send({
      projectCode: fx.projects.ok.code,
      subject,
      description: DESCRIPTION,
      priority: "HIGH",
      firstResponseTargetMinutes: 54,
      resolutionTargetMinutes: 480,
    });
  // Ghi ID vào registry ngay khi response trả về để afterAll dọn đúng.
  if (response.status === 201) registry.tickets.push(BigInt(response.body.data.id));
  expect(response.status).toBe(201);
  return { id: response.body.data.id, ticketId: BigInt(response.body.data.id), subject };
}

async function accept(ticket: Made): Promise<void> {
  const response = await request(appOn())
    .post(`/api/v1/tickets/${ticket.id}/accept`)
    .set("Authorization", await tokenOf(fx.admin.id))
    .send({ priority: "HIGH", slaDecision: "PROPOSED" });
  expect(response.status).toBe(200);
}

async function reject(ticket: Made): Promise<void> {
  const response = await request(appOn())
    .post(`/api/v1/tickets/${ticket.id}/reject`)
    .set("Authorization", await tokenOf(fx.admin.id))
    .send({ rejectionReason: "Vấn đề thuộc phần cứng của khách hàng." });
  expect(response.status).toBe(200);
}

const assignRequest = async (ticket: Made, agentId: bigint) =>
  request(appOn())
    .post(`/api/v1/tickets/${ticket.id}/assignment`)
    .set("Authorization", await tokenOf(fx.admin.id))
    .send({ agentId: String(agentId) });

async function assign(ticket: Made, agentId: bigint): Promise<void> {
  expect((await assignRequest(ticket, agentId)).status).toBe(201);
}

// DỰNG TRẠNG THÁI TRỰC TIẾP, không đi qua workflow. Chỉ được cập nhật dòng thuộc fixture.
async function setDirect(
  ticket: Made,
  data: { processingStatus?: Processing; priority?: "MEDIUM" },
): Promise<void> {
  if (!registry.tickets.includes(ticket.ticketId)) throw new Error("Chỉ được cập nhật trực tiếp ticket thuộc fixture.");
  await client.ticket.update({ where: { id: ticket.ticketId }, data });
}

async function makeCandidate(token: string, suffix: string): Promise<Made> {
  const ticket = await createPending(token, suffix);
  await accept(ticket);
  return ticket;
}

async function makeAssigned(token: string, suffix: string, agentId: bigint, status: Processing): Promise<Made> {
  const ticket = await makeCandidate(token, suffix);
  await assign(ticket, agentId);
  if (status !== "OPEN") await setDirect(ticket, { processingStatus: status });
  return ticket;
}

beforeAll(async () => {
  ({ client } = await connectTestDatabase());
  await assertCleanSlate(client);
  baseline = await tableCounts(client);
  fx = await createFixtures(client, registry);

  // Agent B: một user AGENT ACTIVE thứ hai, ghi vào registry ngay sau khi tạo.
  const created = await client.user.create({
    data: {
      fullName: "G8 Agent B",
      email: `${FIXTURE_PREFIX}agent-b-${RUN}@example.test`,
      passwordHash: "khong-phai-hash-that",
      role: "AGENT",
      status: "ACTIVE",
    },
  });
  registry.users.push(created.id);
  agentB = { id: created.id };

  // Ứng viên (ACCEPTED/OPEN chưa giao). cand2 đổi priority sang MEDIUM bằng cập nhật trực tiếp.
  T.cand1 = await makeCandidate(READ, "cand-1");
  T.cand2 = await makeCandidate(READ, "cand-2");
  await setDirect(T.cand2, { priority: "MEDIUM" });
  // Ticket giao cho Agent A (fx.agent) ở cả năm trạng thái xử lý.
  T.aOpen = await makeAssigned(READ, "alpha-open", fx.agent.id, "OPEN");
  T.aProg = await makeAssigned(READ, "alpha-prog", fx.agent.id, "IN_PROGRESS");
  T.aWait = await makeAssigned(READ, "alpha-wait", fx.agent.id, "WAITING_FOR_CUSTOMER");
  T.aRes = await makeAssigned(READ, "alpha-res", fx.agent.id, "RESOLVED");
  T.aClosed = await makeAssigned(READ, "alpha-closed", fx.agent.id, "CLOSED");
  // Ticket giao cho Agent B. Subject có "zeta" để q khớp riêng ticket của B.
  T.bOpen = await makeAssigned(READ, "zeta-open", agentB.id, "OPEN");
  T.bProg = await makeAssigned(READ, "zeta-prog", agentB.id, "IN_PROGRESS");
  // Ticket ngoài phạm vi của mọi Agent.
  T.pending = await createPending(READ, "pending");
  T.rejected = await createPending(READ, "rejected");
  await reject(T.rejected);
  T.unassignedProg = await makeCandidate(READ, "unassigned-prog");
  await setDirect(T.unassignedProg, { processingStatus: "IN_PROGRESS" });
});

afterAll(async () => {
  if (!client) return;
  try {
    const report = await cleanupFixtures(client, registry);
    const leftovers = Object.entries(report.residual).filter(([, count]) => count > 0);
    if (report.failures.length > 0 || leftovers.length > 0) {
      throw new Error(
        `Dọn fixture chưa sạch. Lỗi: [${report.failures.join("; ")}]. Còn sót theo ID đã ghi: ${JSON.stringify(report.residual)}. ID đã ghi: ${JSON.stringify(
          Object.fromEntries(Object.entries(registry).map(([key, ids]) => [key, ids.map(String)])),
        )}.`,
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
    await client.$disconnect();
  }
});

const SUMMARY_KEYS = ["createdAt", "id", "intakeStatus", "priority", "processingStatus", "subject", "updatedAt"];
const TICKET_DETAIL_KEYS = [
  "acceptedAt", "createdAt", "description", "id", "intakeStatus", "priority", "processingStatus",
  "project", "review", "sla", "subject", "updatedAt",
];
const FORBIDDEN = ["requesterId", "assignedAgentId", "reviewedByUserId"];

describe("Agent A và B: phạm vi danh sách và total trên MySQL thật", () => {
  it("A thấy ứng viên và ticket của mình ở cả năm trạng thái, total khớp; B thấy ứng viên và ticket của B", async () => {
    const a = await listAs(fx.agent.id, qOf(READ));
    const b = await listAs(agentB.id, qOf(READ));

    expect(a.status).toBe(200);
    expect(byIdDesc(idsOf(a))).toEqual(byIdDesc(idsOfKeys([...CANDIDATES, ...MINE_A])));
    expect(a.body.pagination).toEqual({ page: 1, pageSize: 20, total: 7 });
    expect(relationsOf(a)).toEqual(
      Object.fromEntries([
        ...CANDIDATES.map((key) => [T[key].id, "CANDIDATE"]),
        ...MINE_A.map((key) => [T[key].id, "ASSIGNED_TO_ME"]),
      ]),
    );
    // Ticket của mình đủ năm trạng thái xử lý, kể cả CLOSED.
    const statusOf = Object.fromEntries(a.body.data.map((item: { id: string; processingStatus: string }) => [item.id, item.processingStatus]));
    for (const key of MINE_A) expect(statusOf[T[key].id]).toBe(STATUS_OF_A[key]);

    expect(b.status).toBe(200);
    expect(byIdDesc(idsOf(b))).toEqual(byIdDesc(idsOfKeys([...CANDIDATES, ...MINE_B])));
    expect(b.body.pagination.total).toBe(4);
    expect(relationsOf(b)).toEqual(
      Object.fromEntries([
        ...CANDIDATES.map((key) => [T[key].id, "CANDIDATE"]),
        ...MINE_B.map((key) => [T[key].id, "ASSIGNED_TO_ME"]),
      ]),
    );
  });

  it("ticket chưa duyệt, đã Reject, chưa giao nhưng không còn OPEN và ticket của Agent khác bị loại khỏi list và total", async () => {
    const a = await listAs(fx.agent.id, qOf(READ));
    const b = await listAs(agentB.id, qOf(READ));

    for (const key of ["pending", "rejected", "unassignedProg", "bOpen", "bProg"] as Key[]) {
      expect(idsOf(a)).not.toContain(T[key].id);
    }
    for (const key of ["pending", "rejected", "unassignedProg", ...MINE_A] as Key[]) {
      expect(idsOf(b)).not.toContain(T[key].id);
    }
    expect(a.body.pagination.total).toBe(idsOf(a).length);
    expect(b.body.pagination.total).toBe(idsOf(b).length);
  });

  it("mỗi mục có đúng 7 trường TicketSummary cộng relation, không lộ trường nội bộ", async () => {
    const response = await listAs(fx.agent.id, qOf(READ));

    expect(response.headers["cache-control"]).toBe("no-store");
    for (const item of response.body.data) expect(Object.keys(item).sort()).toEqual([...SUMMARY_KEYS, "relation"].sort());
    for (const field of [...FORBIDDEN, "description", "project", "review", "sla"]) {
      expect(response.text).not.toContain(field);
    }
  });

  it("Admin vẫn thấy toàn bộ 12 ticket của lượt chạy, mục không có relation và không lộ assignedAgentId", async () => {
    const response = await listAs(fx.admin.id, qOf(READ));

    expect(response.status).toBe(200);
    expect(response.body.pagination.total).toBe(12);
    expect(idsOf(response).length).toBe(12);
    for (const item of response.body.data) expect(Object.keys(item).sort()).toEqual(SUMMARY_KEYS);
    expect(response.text).not.toContain("relation");
    expect(response.text).not.toContain("assignedAgentId");
  });
});

describe("relation, q và bộ lọc chỉ thu hẹp phạm vi", () => {
  it.each([
    ["A relation=CANDIDATE", "A", "&relation=CANDIDATE", ["cand1", "cand2"]],
    ["A relation=ASSIGNED_TO_ME", "A", "&relation=ASSIGNED_TO_ME", ["aOpen", "aProg", "aWait", "aRes", "aClosed"]],
    ["B relation=CANDIDATE", "B", "&relation=CANDIDATE", ["cand1", "cand2"]],
    ["B relation=ASSIGNED_TO_ME", "B", "&relation=ASSIGNED_TO_ME", ["bOpen", "bProg"]],
    ["A processingStatus=OPEN", "A", "&processingStatus=OPEN", ["cand1", "cand2", "aOpen"]],
    ["A processingStatus=IN_PROGRESS (không lấy ticket chưa giao hay của B)", "A", "&processingStatus=IN_PROGRESS", ["aProg"]],
    ["B processingStatus=IN_PROGRESS", "B", "&processingStatus=IN_PROGRESS", ["bProg"]],
    ["A processingStatus=CLOSED", "A", "&processingStatus=CLOSED", ["aClosed"]],
    ["A intakeStatus=ACCEPTED", "A", "&intakeStatus=ACCEPTED", ["cand1", "cand2", "aOpen", "aProg", "aWait", "aRes", "aClosed"]],
    ["A priority=MEDIUM", "A", "&priority=MEDIUM", ["cand2"]],
    ["A priority=HIGH", "A", "&priority=HIGH", ["cand1", "aOpen", "aProg", "aWait", "aRes", "aClosed"]],
    ["A relation=ASSIGNED_TO_ME + processingStatus=OPEN", "A", "&relation=ASSIGNED_TO_ME&processingStatus=OPEN", ["aOpen"]],
    ["A relation=CANDIDATE + priority=MEDIUM", "A", "&relation=CANDIDATE&priority=MEDIUM", ["cand2"]],
  ] as [string, "A" | "B", string, Key[]][])("%s", async (_name, agent, extra, keys) => {
    const response = await listAs(agent === "A" ? fx.agent.id : agentB.id, qOf(READ, extra));

    expect(response.status).toBe(200);
    expect(byIdDesc(idsOf(response))).toEqual(byIdDesc(idsOfKeys(keys)));
    expect(response.body.pagination.total).toBe(keys.length);
  });

  it.each([
    ["intakeStatus=PENDING_REVIEW (có ticket này trong DB nhưng ngoài phạm vi)", "&intakeStatus=PENDING_REVIEW"],
    ["intakeStatus=REJECTED (có ticket này trong DB nhưng ngoài phạm vi)", "&intakeStatus=REJECTED"],
    ["priority=LOW", "&priority=LOW"],
    ["relation=ASSIGNED_TO_ME + processingStatus=OPEN + priority=MEDIUM", "&relation=ASSIGNED_TO_ME&processingStatus=OPEN&priority=MEDIUM"],
  ])("A với %s: 200, data rỗng, total 0", async (_name, extra) => {
    const response = await listAs(fx.agent.id, qOf(READ, extra));

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([]);
    expect(response.body.pagination.total).toBe(0);
  });

  it("q khớp riêng ticket của B: A nhận data rỗng và total 0, B nhận đúng hai ticket", async () => {
    const q = `${READ} zeta`;

    const a = await listAs(fx.agent.id, qOf(q));
    const b = await listAs(agentB.id, qOf(q));
    const admin = await listAs(fx.admin.id, qOf(q));

    expect(a.status).toBe(200);
    expect(a.body.data).toEqual([]);
    expect(a.body.pagination.total).toBe(0);
    expect(byIdDesc(idsOf(b))).toEqual(byIdDesc(idsOfKeys(MINE_B)));
    expect(b.body.pagination.total).toBe(2);
    // Admin thấy cả hai: dòng này chứng minh q có khớp thật trong DB, nên "0" của A là do phạm vi quyền.
    expect(byIdDesc(idsOf(admin))).toEqual(byIdDesc(idsOfKeys(MINE_B)));
  });

  it("q khớp riêng ticket của A: B nhận data rỗng và total 0", async () => {
    const q = `${READ} alpha`;

    const a = await listAs(fx.agent.id, qOf(q));
    const b = await listAs(agentB.id, qOf(q));

    expect(byIdDesc(idsOf(a))).toEqual(byIdDesc(idsOfKeys(MINE_A)));
    expect(a.body.pagination.total).toBe(5);
    expect(b.body.data).toEqual([]);
    expect(b.body.pagination.total).toBe(0);
  });

  it("q khớp ticket chưa duyệt, đã Reject hoặc chưa giao không còn OPEN: Agent nhận data rỗng, Admin nhận ticket", async () => {
    for (const suffix of ["pending", "rejected", "unassigned-prog"]) {
      const q = `${READ} ${suffix}`;
      const a = await listAs(fx.agent.id, qOf(q));
      const b = await listAs(agentB.id, qOf(q));
      const admin = await listAs(fx.admin.id, qOf(q));

      expect(a.body.data).toEqual([]);
      expect(a.body.pagination.total).toBe(0);
      expect(b.body.pagination.total).toBe(0);
      expect(admin.body.pagination.total).toBe(1);
    }
  });

  it("nhiều trang: ID theo thứ tự, total đã lọc không đổi qua các trang, trang quá cuối rỗng nhưng giữ total", async () => {
    const expectedDesc = byIdDesc(idsOfKeys([...CANDIDATES, ...MINE_A]));

    const pages = [];
    for (const page of [1, 2, 3, 4]) pages.push(await listAs(fx.agent.id, qOf(READ, `&pageSize=3&page=${page}`)));

    expect(pages.map((response) => response.status)).toEqual([200, 200, 200, 200]);
    expect(pages.map((response) => idsOf(response))).toEqual([
      expectedDesc.slice(0, 3),
      expectedDesc.slice(3, 6),
      expectedDesc.slice(6, 7),
      [],
    ]);
    expect(pages.map((response) => response.body.pagination)).toEqual([
      { page: 1, pageSize: 3, total: 7 },
      { page: 2, pageSize: 3, total: 7 },
      { page: 3, pageSize: 3, total: 7 },
      { page: 4, pageSize: 3, total: 7 },
    ]);
  });

  it("sort createdAt:asc đảo đúng thứ tự, cùng total", async () => {
    const desc = await listAs(fx.agent.id, qOf(READ, "&sort=createdAt%3Adesc"));
    const asc = await listAs(fx.agent.id, qOf(READ, "&sort=createdAt%3Aasc"));

    expect(idsOf(asc)).toEqual([...idsOf(desc)].reverse());
    expect(idsOf(desc)).toEqual(byIdDesc(idsOf(desc)));
    expect(asc.body.pagination.total).toBe(7);
  });

  it("relation lọc kết hợp phân trang: total là số đã lọc, không phải 7", async () => {
    const response = await listAs(fx.agent.id, qOf(READ, "&relation=ASSIGNED_TO_ME&pageSize=2&page=3"));

    expect(response.status).toBe(200);
    expect(response.body.pagination).toEqual({ page: 3, pageSize: 2, total: 5 });
    expect(idsOf(response)).toHaveLength(1);
  });

  it("agentId trên query bị từ chối (400) nên Agent không thể đọc phạm vi của Agent khác", async () => {
    const response = await listAs(agentB.id, qOf(READ, `&agentId=${fx.agent.id}`));

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
  });
});

describe("Agent: detail theo hợp đồng và ngoài phạm vi", () => {
  it("detail ứng viên: đúng 6 trường, cả A và B đều đọc được", async () => {
    for (const agent of [fx.agent.id, agentB.id]) {
      const response = await getAs(agent, T.cand1.id);

      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toEqual({
        data: {
          id: T.cand1.id,
          subject: T.cand1.subject,
          description: DESCRIPTION,
          priority: "HIGH",
          processingStatus: "OPEN",
          relation: "CANDIDATE",
        },
      });
      for (const field of [...FORBIDDEN, "project", "review", "sla", "acceptedAt", "createdAt", "updatedAt"]) {
        expect(response.text).not.toContain(field);
      }
    }
  });

  it("detail ứng viên phản ánh priority của dòng trong DB (ứng viên đã đổi sang MEDIUM)", async () => {
    const response = await getAs(fx.agent.id, T.cand2.id);

    expect(response.body.data.priority).toBe("MEDIUM");
    expect(response.body.data.relation).toBe("CANDIDATE");
  });

  it.each(MINE_A)("detail ticket %s giao cho A: TicketDetail kèm relation ASSIGNED_TO_ME", async (key) => {
    const response = await getAs(fx.agent.id, T[key].id);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      id: T[key].id,
      subject: T[key].subject,
      description: DESCRIPTION,
      intakeStatus: "ACCEPTED",
      processingStatus: STATUS_OF_A[key],
      priority: "HIGH",
      project: { code: fx.projects.ok.code },
      relation: "ASSIGNED_TO_ME",
    });
    expect(Object.keys(response.body.data).sort()).toEqual([...TICKET_DETAIL_KEYS, "relation"].sort());
    expect(Object.keys(response.body.data.review).sort()).toEqual(
      ["adjustmentReason", "confirmed", "proposed", "rejectionReason", "reviewedAt"],
    );
    for (const field of FORBIDDEN) expect(response.text).not.toContain(field);
  });

  it.each([
    ["ticket giao cho B, OPEN", "bOpen"],
    ["ticket giao cho B, IN_PROGRESS", "bProg"],
    ["PENDING_REVIEW", "pending"],
    ["REJECTED", "rejected"],
    ["ACCEPTED chưa giao nhưng không còn OPEN", "unassignedProg"],
  ] as [string, Key][])("A đọc %s: 404 NOT_FOUND giống hệt ID không tồn tại, chỉ khác requestId", async (_name, key) => {
    const outside = await getAs(fx.agent.id, T[key].id);
    const missing = await getAs(fx.agent.id, MAX_ID);

    expect(outside.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(outside.body.error.code).toBe("NOT_FOUND");
    expect(withoutRequestId(outside.body)).toEqual(withoutRequestId(missing.body));
    expect(outside.text).not.toContain(DESCRIPTION);
  });

  it.each(MINE_A)("B đọc ticket %s của A: 404 giống ID không tồn tại", async (key) => {
    const outside = await getAs(agentB.id, T[key].id);
    const missing = await getAs(agentB.id, MAX_ID);

    expect(outside.status).toBe(404);
    expect(withoutRequestId(outside.body)).toEqual(withoutRequestId(missing.body));
  });

  it("B đọc ticket của chính B ở cả OPEN và IN_PROGRESS", async () => {
    for (const key of MINE_B) {
      const response = await getAs(agentB.id, T[key].id);

      expect(response.status).toBe(200);
      expect(response.body.data.relation).toBe("ASSIGNED_TO_ME");
    }
  });
});

describe("Admin gán ứng viên cho A: phạm vi của A và B đổi đúng một", () => {
  it("A thấy ASSIGNED_TO_ME, B mất ticket khỏi list, total của B giảm đúng một và detail của B trả 404", async () => {
    // Token riêng của ca này (MUT) để phép đếm không phụ thuộc ticket khác. Hai ứng viên, chỉ gán một.
    const target = await makeCandidate(MUT, "to-assign");
    const other = await makeCandidate(MUT, "stays-candidate");

    const aBefore = await listAs(fx.agent.id, qOf(MUT));
    const bBefore = await listAs(agentB.id, qOf(MUT));
    expect(relationsOf(aBefore)).toEqual({ [target.id]: "CANDIDATE", [other.id]: "CANDIDATE" });
    expect(aBefore.body.pagination.total).toBe(2);
    expect(bBefore.body.pagination.total).toBe(2);
    expect((await getAs(agentB.id, target.id)).status).toBe(200);

    await assign(target, fx.agent.id);

    const aAfter = await listAs(fx.agent.id, qOf(MUT));
    const bAfter = await listAs(agentB.id, qOf(MUT));
    expect(relationsOf(aAfter)).toEqual({ [target.id]: "ASSIGNED_TO_ME", [other.id]: "CANDIDATE" });
    expect(aAfter.body.pagination.total).toBe(2);
    expect(relationsOf(bAfter)).toEqual({ [other.id]: "CANDIDATE" });
    expect(bAfter.body.pagination.total).toBe(bBefore.body.pagination.total - 1);

    const aDetail = await getAs(fx.agent.id, target.id);
    expect(aDetail.status).toBe(200);
    expect(aDetail.body.data).toMatchObject({ id: target.id, relation: "ASSIGNED_TO_ME", processingStatus: "OPEN" });
    expect(Object.keys(aDetail.body.data).sort()).toEqual([...TICKET_DETAIL_KEYS, "relation"].sort());

    const bDetail = await getAs(agentB.id, target.id);
    const missing = await getAs(agentB.id, MAX_ID);
    expect(bDetail.status).toBe(404);
    expect(withoutRequestId(bDetail.body)).toEqual(withoutRequestId(missing.body));
    // Ứng viên còn lại không đổi với cả hai Agent.
    expect((await getAs(agentB.id, other.id)).body.data.relation).toBe("CANDIDATE");
  });
});

describe("hồi quy Admin và Customer", () => {
  it("Customer list: 200 và chỉ ticket của mình; Customer khác không thấy; relation hoặc query sai: 400 INVALID_REQUEST", async () => {
    const mineA = await listAs(fx.customerA.id, "?pageSize=100");
    expect(mineA.status).toBe(200);
    expect(idsOf(mineA)).toContain(T.aOpen.id);
    expect(mineA.body.pagination.total).toBe(await client.ticket.count({ where: { requesterId: fx.customerA.id } }));
    expect(mineA.body.data.every((item: Record<string, unknown>) => !("relation" in item))).toBe(true);

    const mineB = await listAs(fx.customerB.id, "?pageSize=100");
    expect(mineB.status).toBe(200);
    expect(idsOf(mineB)).not.toContain(T.aOpen.id);
    expect(mineB.body.pagination.total).toBe(await client.ticket.count({ where: { requesterId: fx.customerB.id } }));

    for (const query of ["?relation=CANDIDATE", "?page=0&unknown=1"]) {
      const response = await listAs(fx.customerA.id, query);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("INVALID_REQUEST");
    }
  });

  it("Customer detail theo ownership: chủ ticket 200 không có relation, Customer khác 404 giống ID không tồn tại", async () => {
    const owner = await getAs(fx.customerA.id, T.aOpen.id);
    const other = await getAs(fx.customerB.id, T.aOpen.id);
    const missing = await getAs(fx.customerB.id, MAX_ID);

    expect(owner.status).toBe(200);
    expect(Object.keys(owner.body.data).sort()).toEqual(TICKET_DETAIL_KEYS);
    expect(owner.text).not.toContain("relation");
    for (const field of FORBIDDEN) expect(owner.text).not.toContain(field);
    expect(other.status).toBe(404);
    expect(withoutRequestId(other.body)).toEqual(withoutRequestId(missing.body));
  });

  it("Customer đọc được ticket PENDING_REVIEW và REJECTED của mình", async () => {
    expect((await getAs(fx.customerA.id, T.pending.id)).status).toBe(200);
    expect((await getAs(fx.customerA.id, T.rejected.id)).status).toBe(200);
  });

  it("Admin detail: AdminTicketDetail có requesterId, assignedAgentId, reviewedByUserId và không có relation", async () => {
    const response = await getAs(fx.admin.id, T.aOpen.id);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      id: T.aOpen.id,
      requesterId: String(fx.customerA.id),
      assignedAgentId: String(fx.agent.id),
      review: { reviewedByUserId: String(fx.admin.id) },
    });
    expect(response.body.data).not.toHaveProperty("relation");
  });

  it("Admin đọc được cả ticket ngoài phạm vi của Agent", async () => {
    for (const key of ["bOpen", "bProg", "pending", "rejected", "unassignedProg"] as Key[]) {
      expect((await getAs(fx.admin.id, T[key].id)).status).toBe(200);
    }
  });

  it("Admin gửi relation: 400 INVALID_REQUEST", async () => {
    const response = await listAs(fx.admin.id, qOf(READ, "&relation=CANDIDATE"));

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
  });

  it("các request đọc không ghi gì: số dòng của 14 bảng không đổi sau một loạt GET", async () => {
    const before = await tableCounts(client);

    await listAs(fx.agent.id, qOf(READ));
    await listAs(agentB.id, qOf(READ, "&relation=CANDIDATE"));
    await listAs(fx.admin.id, qOf(READ));
    await getAs(fx.agent.id, T.cand1.id);
    await getAs(fx.agent.id, T.aOpen.id);
    await getAs(agentB.id, T.aOpen.id);
    await getAs(fx.customerA.id, T.aOpen.id);

    expect(await tableCounts(client)).toEqual(before);
  });
});
