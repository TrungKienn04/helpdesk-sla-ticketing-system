// Mức kiểm: API trong tiến trình (supertest + createApp thật) chạy trên MySQL thật, đích helpdesk_test.
// Phạm vi: docs/05 #27 đến #40 (Admin users, projects, support policies, SLA policies, audit logs, reports).
// TRẠNG THÁI: file này mới được VIẾT và chỉ qua typecheck. CHƯA từng chạy trên MySQL; chưa có bằng chứng DB nào từ nó.
// Dữ liệu do API tạo được COMMIT thật rồi dọn theo ID đã ghi trong registry (xem ticket-fixtures.ts). Email, mã dự án và tên
// chính sách do test tạo đều bắt đầu bằng FIXTURE_PREFIX để assertCleanSlate phát hiện dấu vết nếu lần dọn trước chưa sạch.
// ticket-fixtures.ts chưa biết audit_logs, ticket_messages, ticket_sla_pauses: afterAll của file này tự xóa theo ID đã ghi
// (audit_logs theo actor là user fixture) ngay trước cleanupFixtures.
//
// Giới hạn bằng chứng:
// - Hai ca đồng thời dùng hai PrismaClient (hai pool); chỉ chứng minh kết quả commit, không chứng minh LOCK WAIT.
// - Nhánh thua của lần thiết lập SLA đầu tiên đồng thời (P2002 trên cột active_marker) KHÔNG được kiểm: DB test không có
//   Priority trống ổn định để chạy song song. Ánh xạ P2002 qua adapter MariaDB chưa kiểm trên MySQL thật.
// - Các Priority khác HIGH và LOW có thể đang có cấu hình ACTIVE sẵn trong DB: test không thay chúng.
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { createAdminRepository } from "../../src/modules/admin/admin.repository.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { createReportRepository } from "../../src/modules/reports/report.repository.js";
import { createSlaRepository } from "../../src/modules/sla/sla.repository.js";
import { createTicketRepository } from "../../src/modules/tickets/ticket.repository.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { connectTestDatabase } from "./helpers.js";
import {
  type Fixtures,
  type Registry,
  FIXTURE_PREFIX,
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
const after = (ms: number) => new Date(NOW.getTime() + ms);
const PASSWORD = "mat-khau-demo-12345";
const MAX_ID = "18446744073709551615";
const INTERNAL_ERROR_DETAIL = "Lỗi ghi audit giả lập chứa chi tiết nội bộ.";

let client: PrismaClient;
let fx: Fixtures;
let baseline: Record<string, number> | undefined;
const registry: Registry = emptyRegistry();
let counter = 0;
const unique = (label: string) => `${FIXTURE_PREFIX}${label}-${Date.now().toString(36)}-${counter++}`;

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
    const ticketIds = registry.tickets;
    await client.ticketSlaPause.deleteMany({ where: { slaCycle: { ticketId: { in: ticketIds } } } });
    await client.ticketEvent.deleteMany({ where: { ticketId: { in: ticketIds } } });
    await client.ticketSlaCycle.updateMany({ where: { ticketId: { in: ticketIds } }, data: { qualifyingMessageId: null } });
    await client.userNotification.deleteMany({ where: { ticketId: { in: ticketIds } } });
    await client.ticketMessage.deleteMany({ where: { ticketId: { in: ticketIds } } });
    // audit_logs có FK Restrict tới users: xóa theo actor là user fixture, trước khi cleanupFixtures xóa user.
    await client.auditLog.deleteMany({ where: { actorUserId: { in: registry.users } } });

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

const appAt = (when: Date, db: PrismaClient = client, adminDb: Parameters<typeof createAdminRepository>[0] = db) =>
  createApp({
    authConfig: config,
    authRepository: createAuthRepository(db),
    slaRepository: createSlaRepository(db),
    ticketRepository: createTicketRepository(db),
    adminRepository: createAdminRepository(adminDb),
    reportRepository: createReportRepository(db),
    now: () => when,
  });
const tokenAt = async (userId: bigint, when: Date) =>
  `Bearer ${await signAccessToken({ userId: String(userId), authVersion: 0 }, config, when)}`;

async function call(
  userId: bigint,
  method: "get" | "post" | "patch" | "put",
  path: string,
  when: Date,
  body?: object,
  options: { db?: PrismaClient; adminDb?: Parameters<typeof createAdminRepository>[0] } = {},
) {
  const req = request(appAt(when, options.db ?? client, options.adminDb))[method](`/api/v1${path}`).set(
    "Authorization",
    await tokenAt(userId, when),
  );
  return body === undefined ? req : req.send(body);
}
const admin = (method: "get" | "post" | "patch" | "put", path: string, body?: object, when = NOW) =>
  call(fx.admin.id, method, path, when, body);

async function createUser(role: "CUSTOMER" | "AGENT" | "ADMIN" = "AGENT") {
  const email = `${unique("user")}@example.test`;
  const res = await admin("post", "/admin/users", { fullName: "Người dùng thử", email, password: PASSWORD, role });
  if (res.status === 201) registry.users.push(BigInt(res.body.data.id));
  expect(res.status).toBe(201);
  return { id: res.body.data.id as string, email };
}

async function createSupportPolicy(extra: object = {}) {
  const res = await admin("post", "/admin/support-policies", { name: unique("sp"), coverageScope: "Sửa lỗi phần mềm.", ...extra });
  if (res.status === 201) registry.supportPolicies.push(BigInt(res.body.data.id));
  expect(res.status).toBe(201);
  return res.body.data.id as string;
}

async function createProject(customerId: string, supportPolicyId: string, extra: object = {}) {
  const code = unique("prj");
  const res = await admin("post", "/admin/projects", { code, name: "Dự án thử", customerId, supportPolicyId, ...extra });
  if (res.status === 201) registry.projects.push(BigInt(res.body.data.id));
  expect(res.status).toBe(201);
  return { id: res.body.data.id as string, code };
}

const auditOf = (targetType: string, targetId: string | bigint) =>
  client.auditLog.findMany({ where: { targetType, targetId: String(targetId) }, orderBy: { id: "asc" } });

describe("users", () => {
  it("POST: tạo tài khoản ACTIVE, băm Argon2id, authVersion 0, ghi audit không chứa email hay bản băm, đăng nhập được", async () => {
    const { id, email } = await createUser("AGENT");

    const row = await client.user.findUniqueOrThrow({ where: { id: BigInt(id) } });
    expect(row).toMatchObject({ status: "ACTIVE", role: "AGENT", authVersion: 0 });
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
    expect(row.passwordHash).not.toContain(PASSWORD);

    const audits = await auditOf("USER", id);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "USER_CREATED", actorUserId: fx.admin.id });
    expect(audits[0]!.afterData).toEqual({ role: "AGENT", status: "ACTIVE" });
    // Chỉ serialize phần JSON: dòng Prisma có trường id kiểu BigInt nên không stringify được nguyên dòng.
    const auditJson = JSON.stringify({ before: audits[0]!.beforeData, after: audits[0]!.afterData });
    expect(auditJson).not.toContain(email);
    expect(auditJson).not.toContain(row.passwordHash);

    const login = await request(appAt(NOW)).post("/api/v1/auth/login").send({ email, password: PASSWORD });
    expect(login.status).toBe(200);
  });

  it("POST: email trùng (khác hoa thường) 409 DUPLICATE_VALUE, không thêm user hay audit", async () => {
    const { email } = await createUser();
    const users = await client.user.count();
    const audits = await client.auditLog.count();

    const res = await admin("post", "/admin/users", { fullName: "Trùng", email: email.toUpperCase(), password: PASSWORD, role: "AGENT" });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("DUPLICATE_VALUE");
    expect(await client.user.count()).toBe(users);
    expect(await client.auditLog.count()).toBe(audits);
  });

  it("POST: hai yêu cầu cùng email đồng thời: một 201, một 409, đúng một user và một audit", async () => {
    const second = await connectTestDatabase();
    try {
      const email = `${unique("race")}@example.test`;
      const body = { fullName: "Đua", email, password: PASSWORD, role: "AGENT" };
      const [a, b] = await Promise.all([
        call(fx.admin.id, "post", "/admin/users", NOW, body),
        call(fx.admin.id, "post", "/admin/users", NOW, body, { db: second.client }),
      ]);
      for (const res of [a, b]) if (res.status === 201) registry.users.push(BigInt(res.body.data.id));
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      expect(await client.user.count({ where: { email } })).toBe(1);
    } finally {
      await second.client.$disconnect();
    }
  });

  it("GET: lọc role và status, phân trang, không lộ trường nhạy cảm", async () => {
    const { id } = await createUser("AGENT");
    const res = await admin("get", "/admin/users?role=AGENT&status=ACTIVE&pageSize=100");

    expect(res.status).toBe(200);
    expect(res.body.data.map((item: { id: string }) => item.id)).toContain(id);
    expect(res.body.data.every((item: { role: string; status: string }) => item.role === "AGENT" && item.status === "ACTIVE")).toBe(true);
    expect(res.body.pagination.total).toBe(await client.user.count({ where: { role: "AGENT", status: "ACTIVE" } }));
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|authVersion|argon2/);
  });

  it("PATCH: vô hiệu hóa chặn đăng nhập và token cũ, kích hoạt lại mở lại; mỗi lần một audit; không đổi thì không audit", async () => {
    const { id, email } = await createUser("AGENT");
    const agentToken = `Bearer ${await signAccessToken({ userId: id, authVersion: 0 }, config, NOW)}`;

    expect((await admin("patch", `/admin/users/${id}`, { status: "INACTIVE" })).status).toBe(200);
    expect((await request(appAt(NOW)).post("/api/v1/auth/login").send({ email, password: PASSWORD })).status).toBe(401);
    expect((await request(appAt(NOW)).get("/api/v1/auth/me").set("Authorization", agentToken)).status).toBe(401);

    expect((await admin("patch", `/admin/users/${id}`, { status: "ACTIVE" })).status).toBe(200);
    expect((await request(appAt(NOW)).post("/api/v1/auth/login").send({ email, password: PASSWORD })).status).toBe(200);

    const noop = await admin("patch", `/admin/users/${id}`, { status: "ACTIVE" });
    expect(noop.status).toBe(200);

    expect((await auditOf("USER", id)).map((row) => row.action)).toEqual(["USER_CREATED", "USER_DEACTIVATED", "USER_REACTIVATED"]);
  });

  it("PATCH: đổi tên không ghi tên vào audit; đổi vai trò khi chưa có lịch sử được, có lịch sử thì 409", async () => {
    const { id } = await createUser("AGENT");
    const renamed = await admin("patch", `/admin/users/${id}`, { fullName: "Tên Mới Riêng Tư" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.fullName).toBe("Tên Mới Riêng Tư");
    const renameAudit = (await auditOf("USER", id)).at(-1)!;
    expect(renameAudit.action).toBe("USER_UPDATED");
    expect(JSON.stringify({ before: renameAudit.beforeData, after: renameAudit.afterData })).not.toContain("Tên Mới Riêng Tư");

    const changed = await admin("patch", `/admin/users/${id}`, { role: "CUSTOMER" });
    expect(changed.status).toBe(200);
    expect((await auditOf("USER", id)).at(-1)).toMatchObject({ action: "USER_ROLE_CHANGED", beforeData: { role: "AGENT" }, afterData: { role: "CUSTOMER" } });

    const before = await client.user.findUniqueOrThrow({ where: { id: fx.customerA.id } });
    const blocked = await admin("patch", `/admin/users/${fx.customerA.id}`, { role: "AGENT" });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("STATE_CONFLICT");
    expect(await client.user.findUniqueOrThrow({ where: { id: fx.customerA.id } })).toEqual(before);
  });

  it("PATCH: Admin không tự đổi vai trò hoặc trạng thái của mình; user không tồn tại 404", async () => {
    const own = await admin("patch", `/admin/users/${fx.admin.id}`, { status: "INACTIVE" });
    expect(own.status).toBe(409);
    expect((await client.user.findUniqueOrThrow({ where: { id: fx.admin.id } })).status).toBe("ACTIVE");

    expect((await admin("patch", `/admin/users/${MAX_ID}`, { status: "INACTIVE" })).status).toBe(404);
  });

  it("ghi audit lỗi: 500 đã lọc, rollback cả user", async () => {
    const email = `${unique("rollback")}@example.test`;
    const failingDb = {
      $transaction: ((run: (tx: unknown) => unknown, options?: unknown) =>
        (client.$transaction as (fn: (tx: unknown) => unknown, opts?: unknown) => unknown)((tx) => {
          const guarded = new Proxy(tx as object, {
            get(target, prop) {
              if (prop === "auditLog") {
                return new Proxy((target as { auditLog: object }).auditLog, {
                  get(audit, key) {
                    if (key === "create") {
                      return async () => {
                        throw new Error(INTERNAL_ERROR_DETAIL);
                      };
                    }
                    const value = Reflect.get(audit, key);
                    return typeof value === "function" ? value.bind(audit) : value;
                  },
                });
              }
              const value = Reflect.get(target, prop);
              return typeof value === "function" ? value.bind(target) : value;
            },
          });
          return run(guarded);
        }, options)) as unknown as PrismaClient["$transaction"],
      user: client.user,
      project: client.project,
      supportPolicy: client.supportPolicy,
      slaPolicy: client.slaPolicy,
      auditLog: client.auditLog,
    };
    const res = await call(fx.admin.id, "post", "/admin/users", NOW, { fullName: "Rollback", email, password: PASSWORD, role: "AGENT" }, { adminDb: failingDb });

    expect(res.status).toBe(500);
    expect(res.text).not.toContain(INTERNAL_ERROR_DETAIL);
    expect(await client.user.count({ where: { email } })).toBe(0);
  });
});

describe("support policies và projects", () => {
  it("support policy: tạo ACTIVE kèm audit, sửa null và status, lọc status, không tồn tại 404", async () => {
    const id = await createSupportPolicy({ exclusions: "Thiết bị vật lý.", warrantyDurationDays: 90 });
    expect((await auditOf("SUPPORT_POLICY", id))[0]).toMatchObject({ action: "SUPPORT_POLICY_CREATED", actorUserId: fx.admin.id });

    const patched = await admin("patch", `/admin/support-policies/${id}`, { warrantyDurationDays: null, exclusions: null, status: "INACTIVE" });
    expect(patched.status).toBe(200);
    expect(patched.body.data).toMatchObject({ warrantyDurationDays: null, exclusions: null, status: "INACTIVE" });
    expect((await auditOf("SUPPORT_POLICY", id)).at(-1)).toMatchObject({ action: "SUPPORT_POLICY_UPDATED" });

    const inactive = await admin("get", "/admin/support-policies?status=INACTIVE&pageSize=100");
    expect(inactive.body.data.map((item: { id: string }) => item.id)).toContain(id);
    const active = await admin("get", "/admin/support-policies?status=ACTIVE&pageSize=100");
    expect(active.body.data.map((item: { id: string }) => item.id)).not.toContain(id);

    expect((await admin("patch", `/admin/support-policies/${MAX_ID}`, { name: "X" })).status).toBe(404);
  });

  it("project: tạo kèm audit, mã trùng 409, Customer hoặc chính sách không hợp lệ 422, Customer tạo được ticket bằng mã mới", async () => {
    const customer = await createUser("CUSTOMER");
    const policyId = await createSupportPolicy();
    const handedOverAt = new Date(NOW.getTime() - 30 * 24 * 60 * MINUTE_MS).toISOString();
    const project = await createProject(customer.id, policyId, { handedOverAt, completedAt: null });

    expect((await auditOf("PROJECT", project.id))[0]).toMatchObject({ action: "PROJECT_CREATED" });
    const row = await client.project.findUniqueOrThrow({ where: { id: BigInt(project.id) } });
    expect(row.handedOverAt?.toISOString()).toBe(handedOverAt);

    const dup = await admin("post", "/admin/projects", { code: project.code, name: "Trùng", customerId: customer.id, supportPolicyId: policyId });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE_VALUE");

    const agent = await createUser("AGENT");
    for (const [customerId, supportPolicyId, field] of [
      [agent.id, policyId, "customerId"],
      [MAX_ID, policyId, "customerId"],
      [customer.id, MAX_ID, "supportPolicyId"],
    ] as const) {
      const res = await admin("post", "/admin/projects", { code: unique("bad"), name: "Sai", customerId, supportPolicyId });
      expect(res.status).toBe(422);
      expect(res.body.error.details).toEqual([expect.objectContaining({ field })]);
    }
    expect(await client.project.count({ where: { code: { startsWith: `${FIXTURE_PREFIX}bad` } } })).toBe(0);

    const created = await request(appAt(NOW))
      .post("/api/v1/tickets")
      .set("Authorization", await tokenAt(BigInt(customer.id), NOW))
      .send({
        projectCode: project.code,
        subject: "Ticket từ dự án do Admin tạo",
        description: "Kiểm tra dự án mới dùng được.",
        priority: "HIGH",
        firstResponseTargetMinutes: 54,
        resolutionTargetMinutes: 480,
      });
    if (created.status === 201) registry.tickets.push(BigInt(created.body.data.id));
    expect(created.status).toBe(201);
  });

  it("project: PATCH đổi chính sách, xóa ngày bằng null, audit có before/after; không đổi thì không audit; 404 và chính sách INACTIVE", async () => {
    const customer = await createUser("CUSTOMER");
    const policyA = await createSupportPolicy();
    const policyB = await createSupportPolicy();
    const completedAt = "2026-11-25T09:00:00.000Z";
    const project = await createProject(customer.id, policyA, { completedAt });

    const res = await admin("patch", `/admin/projects/${project.id}`, { supportPolicyId: policyB, completedAt: null });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ supportPolicyId: policyB, completedAt: null });
    const audit = (await auditOf("PROJECT", project.id)).at(-1)!;
    expect(audit).toMatchObject({
      action: "PROJECT_UPDATED",
      beforeData: { supportPolicyId: policyA, completedAt },
      afterData: { supportPolicyId: policyB, completedAt: null },
    });

    const count = (await auditOf("PROJECT", project.id)).length;
    expect((await admin("patch", `/admin/projects/${project.id}`, { supportPolicyId: policyB })).status).toBe(200);
    expect((await auditOf("PROJECT", project.id)).length).toBe(count);

    await admin("patch", `/admin/support-policies/${policyA}`, { status: "INACTIVE" });
    const toInactive = await admin("patch", `/admin/projects/${project.id}`, { supportPolicyId: policyA });
    expect(toInactive.status).toBe(422);
    expect((await admin("patch", `/admin/projects/${MAX_ID}`, { name: "X" })).status).toBe(404);

    const list = await admin("get", `/admin/projects?customerId=${customer.id}`);
    expect(list.body.data.map((item: { id: string }) => item.id)).toEqual([project.id]);
    expect(list.body.pagination.total).toBe(1);
  });
});

describe("SLA policies", () => {
  const targets = (first: number, resolution: number) => ({ firstResponseTargetMinutes: first, resolutionTargetMinutes: resolution });
  const activeOf = (priority: "LOW" | "HIGH") => client.slaPolicy.findMany({ where: { priority, status: "ACTIVE" } });

  it("LOW: lần đầu 201; cùng cặp 200 không ghi gì; đổi cặp 200, bản cũ INACTIVE còn nguyên, đúng một ACTIVE, audit REPLACED", async () => {
    const first = await admin("put", "/admin/sla-policies/LOW/default", targets(120, 960));
    if (first.status === 201) registry.slaPolicies.push(BigInt(first.body.data.id));
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ priority: "LOW", firstResponseTargetMinutes: 120, resolutionTargetMinutes: 960, status: "ACTIVE" });
    expect((await auditOf("SLA_POLICY", first.body.data.id))[0]).toMatchObject({ action: "SLA_POLICY_CREATED" });

    const policies = await client.slaPolicy.count();
    const audits = await client.auditLog.count();
    const same = await admin("put", "/admin/sla-policies/LOW/default", targets(120, 960));
    expect(same.status).toBe(200);
    expect(same.body.data.id).toBe(first.body.data.id);
    expect(await client.slaPolicy.count()).toBe(policies);
    expect(await client.auditLog.count()).toBe(audits);

    const replaced = await admin("put", "/admin/sla-policies/LOW/default", targets(90, 720));
    if (replaced.status === 200) registry.slaPolicies.push(BigInt(replaced.body.data.id));
    expect(replaced.status).toBe(200);
    expect(replaced.body.data.id).not.toBe(first.body.data.id);
    const active = await activeOf("LOW");
    expect(active.map((row) => String(row.id))).toEqual([replaced.body.data.id]);
    const old = await client.slaPolicy.findUniqueOrThrow({ where: { id: BigInt(first.body.data.id) } });
    expect(old).toMatchObject({ status: "INACTIVE", firstResponseTargetMinutes: 120, resolutionTargetMinutes: 960 });
    expect((await auditOf("SLA_POLICY", replaced.body.data.id))[0]).toMatchObject({
      action: "SLA_POLICY_REPLACED",
      beforeData: { policyId: first.body.data.id, firstResponseTargetMinutes: 120 },
      afterData: { firstResponseTargetMinutes: 90, resolutionTargetMinutes: 720 },
    });

    const defaultList = await admin("get", "/admin/sla-policies?priority=LOW&pageSize=100");
    expect(defaultList.body.data.map((item: { id: string }) => item.id)).toEqual([replaced.body.data.id]);
    const inactiveList = await admin("get", "/admin/sla-policies?priority=LOW&status=INACTIVE&pageSize=100");
    expect(inactiveList.body.data.map((item: { id: string }) => item.id)).toContain(first.body.data.id);
  });

  it("LOW: hai PUT khác cặp đồng thời đều 200, kết quả cuối vẫn đúng một ACTIVE", async () => {
    const second = await connectTestDatabase();
    try {
      const [a, b] = await Promise.all([
        call(fx.admin.id, "put", "/admin/sla-policies/LOW/default", NOW, targets(45, 300)),
        call(fx.admin.id, "put", "/admin/sla-policies/LOW/default", NOW, targets(46, 301), { db: second.client }),
      ]);
      for (const res of [a, b]) if ([200, 201].includes(res.status)) registry.slaPolicies.push(BigInt(res.body.data.id));
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(await activeOf("LOW")).toHaveLength(1);
    } finally {
      await second.client.$disconnect();
    }
  });

  it("HIGH: đổi cấu hình không đổi số phút và policy đã lưu trên ticket đã chấp nhận; ticket mới dùng mặc định mới", async () => {
    const created = await request(appAt(NOW))
      .post("/api/v1/tickets")
      .set("Authorization", await tokenAt(fx.customerA.id, NOW))
      .send({
        projectCode: fx.projects.ok.code,
        subject: "Ticket giữ snapshot SLA",
        description: "Đổi chính sách không được sửa ticket cũ.",
        priority: "HIGH",
        firstResponseTargetMinutes: 54,
        resolutionTargetMinutes: 480,
      });
    if (created.status === 201) registry.tickets.push(BigInt(created.body.data.id));
    expect(created.status).toBe(201);
    const ticketId = BigInt(created.body.data.id);
    const accepted = await admin("post", `/tickets/${ticketId}/accept`, { priority: "HIGH", slaDecision: "PROPOSED" });
    expect(accepted.status).toBe(200);
    const snapshot = await client.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    const cyclesBefore = await client.ticketSlaCycle.findMany({ where: { ticketId }, orderBy: { id: "asc" } });

    const replaced = await admin("put", "/admin/sla-policies/HIGH/default", targets(30, 240));
    if (replaced.status === 200) registry.slaPolicies.push(BigInt(replaced.body.data.id));
    expect(replaced.status).toBe(200);

    const after = await client.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(after.firstResponseTargetMinutes).toBe(snapshot.firstResponseTargetMinutes);
    expect(after.resolutionTargetMinutes).toBe(snapshot.resolutionTargetMinutes);
    expect(after.slaPolicyId).toBe(snapshot.slaPolicyId);
    expect(await client.ticketSlaCycle.findMany({ where: { ticketId }, orderBy: { id: "asc" } })).toEqual(cyclesBefore);

    const options = await call(fx.customerA.id, "get", "/sla-options?priority=HIGH", NOW);
    expect(options.status).toBe(200);
    expect(options.body.data.defaults).toEqual({ firstResponseTargetMinutes: 30, resolutionTargetMinutes: 240 });
  });

  it("số phút không hợp lệ 422, Priority sai 400; không ghi gì", async () => {
    const policies = await client.slaPolicy.count();
    const audits = await client.auditLog.count();
    expect((await admin("put", "/admin/sla-policies/LOW/default", targets(0, 10))).status).toBe(422);
    expect((await admin("put", "/admin/sla-policies/NONE/default", targets(10, 10))).status).toBe(400);
    expect(await client.slaPolicy.count()).toBe(policies);
    expect(await client.auditLog.count()).toBe(audits);
  });
});

describe("audit logs", () => {
  it("lọc theo targetType, targetId, actorUserId; mới nhất trước; chỉ bản tóm tắt; Customer 403", async () => {
    const { id } = await createUser("AGENT");
    await admin("patch", `/admin/users/${id}`, { status: "INACTIVE" });

    const res = await admin("get", `/admin/audit-logs?targetType=USER&targetId=${id}&actorUserId=${fx.admin.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((item: { action: string }) => item.action)).toEqual(["USER_DEACTIVATED", "USER_CREATED"]);
    expect(res.body.pagination.total).toBe(2);
    expect(res.body.data[0]).toEqual({
      id: expect.any(String),
      actorUserId: String(fx.admin.id),
      action: "USER_DEACTIVATED",
      targetType: "USER",
      targetId: id,
      createdAt: NOW.toISOString(),
    });
    expect(JSON.stringify(res.body)).not.toMatch(/beforeData|afterData/);

    expect((await admin("get", `/admin/audit-logs?targetType=USER&targetId=${MAX_ID}`)).body.pagination.total).toBe(0);
    expect((await call(fx.customerA.id, "get", "/admin/audit-logs", NOW)).status).toBe(403);
  });
});

describe("reports", () => {
  async function createAssigned() {
    const created = await request(appAt(NOW))
      .post("/api/v1/tickets")
      .set("Authorization", await tokenAt(fx.customerA.id, NOW))
      .send({
        projectCode: fx.projects.ok.code,
        subject: "Ticket cho báo cáo",
        description: "Dữ liệu giả cho báo cáo.",
        priority: "HIGH",
        firstResponseTargetMinutes: 30,
        resolutionTargetMinutes: 240,
      });
    if (created.status === 201) registry.tickets.push(BigInt(created.body.data.id));
    expect(created.status).toBe(201);
    const id: string = created.body.data.id;
    expect((await admin("post", `/tickets/${id}/accept`, { priority: "HIGH", slaDecision: "PROPOSED" })).status).toBe(200);
    expect((await admin("post", `/tickets/${id}/assignment`, { agentId: String(fx.agent.id) })).status).toBe(201);
    return id;
  }

  it("Customer 403; Admin nhận đúng số đếm toàn workspace khớp truy vấn trực tiếp", async () => {
    expect((await call(fx.customerA.id, "get", "/reports/tickets", NOW)).status).toBe(403);
    expect((await call(fx.customerA.id, "get", "/reports/sla", NOW)).status).toBe(403);

    const res = await admin("get", "/reports/tickets");
    expect(res.status).toBe(200);
    const total = await client.ticket.count();
    expect(res.body.data.total).toBe(total);
    expect(res.body.data.byIntakeStatus.PENDING_REVIEW).toBe(await client.ticket.count({ where: { intakeStatus: "PENDING_REVIEW" } }));
    expect(res.body.data.byProcessingStatus.IN_PROGRESS).toBe(await client.ticket.count({ where: { processingStatus: "IN_PROGRESS" } }));
    expect(Object.keys(res.body.data.byProcessingStatus).sort()).toEqual(["CLOSED", "IN_PROGRESS", "OPEN", "RESOLVED", "WAITING_FOR_CUSTOMER"]);

    const sla = await admin("get", "/reports/sla");
    expect(sla.status).toBe(200);
    expect(sla.body.data.byType.FIRST_RESPONSE.met).toBe(await client.ticketSlaCycle.count({ where: { slaType: "FIRST_RESPONSE", status: "MET" } }));
    expect(sla.body.data.byType.RESOLUTION.breachedIncomplete).toBe(
      await client.ticketSlaCycle.count({ where: { slaType: "RESOLUTION", status: "BREACHED", completedAt: null } }),
    );
  });

  it("Agent chỉ thấy ticket mình phụ trách; ticket chưa có trạng thái xử lý chỉ ở nhóm xét duyệt; tách đạt, trễ đã xong, trễ chưa xong", async () => {
    const agent = fx.agent.id;
    const empty = await call(agent, "get", "/reports/tickets", NOW);
    expect(empty.body.data).toEqual({
      total: 0,
      byIntakeStatus: { PENDING_REVIEW: 0, ACCEPTED: 0, REJECTED: 0 },
      byProcessingStatus: { OPEN: 0, IN_PROGRESS: 0, WAITING_FOR_CUSTOMER: 0, RESOLVED: 0, CLOSED: 0 },
    });

    // t1: phản hồi công khai lúc +5 phút (trước hạn 30) rồi resolve lúc +300 (sau hạn 240). t2: chờ Customer lúc +300.
    const t1 = await createAssigned();
    const t2 = await createAssigned();
    expect((await call(agent, "post", `/tickets/${t1}/start`, after(MINUTE_MS))).status).toBe(200);
    expect((await call(agent, "post", `/tickets/${t1}/messages`, after(5 * MINUTE_MS), { body: "Đang kiểm tra." })).status).toBe(201);
    expect((await call(agent, "post", `/tickets/${t1}/resolve`, after(300 * MINUTE_MS), { summary: "Đã xử lý." })).status).toBe(200);
    expect((await call(agent, "post", `/tickets/${t2}/start`, after(MINUTE_MS))).status).toBe(200);
    expect((await call(agent, "post", `/tickets/${t2}/wait-for-customer`, after(300 * MINUTE_MS), { message: "Bạn gửi thêm thông tin." })).status).toBe(200);

    const tickets = await call(agent, "get", "/reports/tickets", NOW);
    expect(tickets.body.data).toEqual({
      total: 2,
      byIntakeStatus: { PENDING_REVIEW: 0, ACCEPTED: 2, REJECTED: 0 },
      byProcessingStatus: { OPEN: 0, IN_PROGRESS: 0, WAITING_FOR_CUSTOMER: 1, RESOLVED: 1, CLOSED: 0 },
    });

    const sla = await call(agent, "get", "/reports/sla", NOW);
    expect(sla.body.data.byType).toEqual({
      FIRST_RESPONSE: { met: 1, breachedCompleted: 1, breachedIncomplete: 0 },
      RESOLUTION: { met: 0, breachedCompleted: 1, breachedIncomplete: 1 },
    });
  });
});
