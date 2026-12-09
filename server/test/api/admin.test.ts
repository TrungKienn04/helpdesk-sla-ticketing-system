// Mức kiểm: API trong tiến trình (supertest trên createApp thật, JWT thật) cho docs/05 #27 đến #38.
// Repository là bản giả ghi lại input và trả kết quả đặt trước: kiểm vai trò, validation, ánh xạ lỗi, mã 200/201 và dạng response.
// Điều kiện nghiệp vụ trong giao dịch (khóa, audit, ràng buộc unique) kiểm trên MySQL ở test/db/admin-api.test.ts.
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import {
  type AdminRepository,
  ConcurrentSlaPolicyError,
} from "../../src/modules/admin/admin.repository.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type { Role } from "../../src/shared/auth/authenticate.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { unusedSlaRepository, unusedTicketRepository } from "../support/app-deps.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const NOW = new Date("2026-12-06T08:00:00.000Z");
const CUSTOMER = "1";
const AGENT = "3";
const ADMIN = "4";
const ACCOUNTS: Record<string, Role> = { [CUSTOMER]: "CUSTOMER", [AGENT]: "AGENT", [ADMIN]: "ADMIN" };
const PASSWORD = "mat-khau-demo-12345";

const authRepository: AuthRepository = {
  findLoginRecordByEmail: async () => null,
  findProfileById: async () => null,
  findCredentialsById: async () => null,
  updateFullName: async () => false,
  changePassword: async () => false,
  findAccount: async (id) => {
    const role = ACCOUNTS[id];
    return role ? { id, role, status: "ACTIVE", authVersion: 0 } : null;
  },
};

const user = { id: "17", fullName: "Agent Demo", email: "agent@example.test", role: "AGENT" as const, status: "ACTIVE" as const };
const project = {
  id: "5",
  code: "PRJ-1",
  name: "Cổng báo cáo",
  customerId: "42",
  supportPolicyId: "6",
  completedAt: new Date("2026-11-25T09:00:00.000Z"),
  handedOverAt: null,
};
const supportPolicy = {
  id: "6",
  name: "Bảo trì cơ bản",
  coverageScope: "Sửa lỗi.",
  exclusions: null,
  warrantyDurationDays: 90,
  status: "ACTIVE" as const,
};
const slaPolicy = {
  id: "9",
  priority: "HIGH" as const,
  firstResponseTargetMinutes: 60,
  resolutionTargetMinutes: 480,
  status: "ACTIVE" as const,
};

let calls: { method: string; input: unknown }[];
let results: Record<string, unknown>;

// Mọi phương thức ghi lại lời gọi rồi trả kết quả đặt trước trong `results` (hoặc ném nếu là Error).
function fake(): AdminRepository {
  const handler = (method: string) => async (input: unknown) => {
    calls.push({ method, input });
    const result = results[method];
    if (result instanceof Error) throw result;
    return result;
  };
  const methods = [
    "listUsers",
    "createUser",
    "updateUser",
    "listProjects",
    "createProject",
    "updateProject",
    "listSupportPolicies",
    "createSupportPolicy",
    "updateSupportPolicy",
    "listSlaPolicies",
    "putDefaultSlaPolicy",
    "listAuditLogs",
  ] as const;
  return Object.fromEntries(methods.map((name) => [name, handler(name)])) as unknown as AdminRepository;
}

const app = () =>
  createApp({
    authConfig: config,
    authRepository,
    slaRepository: unusedSlaRepository,
    ticketRepository: unusedTicketRepository,
    adminRepository: fake(),
    now: () => NOW,
  });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;
const send = async (method: "get" | "post" | "patch" | "put", userId: string | null, path: string, body?: object) => {
  const call = request(app())[method](`/api/v1/admin${path}`);
  if (userId) call.set("Authorization", await bearer(userId));
  return body === undefined ? call : call.send(body);
};
const lastInput = () => calls.at(-1)?.input as Record<string, unknown>;

beforeEach(() => {
  calls = [];
  results = {
    listUsers: { items: [user], total: 1 },
    createUser: { kind: "OK", record: user },
    updateUser: { kind: "OK", record: user },
    listProjects: { items: [project], total: 1 },
    createProject: { kind: "OK", record: project },
    updateProject: { kind: "OK", record: project },
    listSupportPolicies: { items: [supportPolicy], total: 1 },
    createSupportPolicy: supportPolicy,
    updateSupportPolicy: { kind: "OK", record: supportPolicy },
    listSlaPolicies: { items: [slaPolicy], total: 1 },
    putDefaultSlaPolicy: { created: true, record: slaPolicy },
    listAuditLogs: {
      items: [{ id: "1", actorUserId: "4", action: "USER_CREATED", targetType: "USER", targetId: "17", createdAt: NOW }],
      total: 1,
    },
  };
});

const ENDPOINTS: { name: string; method: "get" | "post" | "patch" | "put"; path: string; body?: object }[] = [
  { name: "GET /admin/users", method: "get", path: "/users" },
  { name: "POST /admin/users", method: "post", path: "/users", body: {} },
  { name: "PATCH /admin/users/:id", method: "patch", path: "/users/17", body: {} },
  { name: "GET /admin/projects", method: "get", path: "/projects" },
  { name: "POST /admin/projects", method: "post", path: "/projects", body: {} },
  { name: "PATCH /admin/projects/:id", method: "patch", path: "/projects/5", body: {} },
  { name: "GET /admin/support-policies", method: "get", path: "/support-policies" },
  { name: "POST /admin/support-policies", method: "post", path: "/support-policies", body: {} },
  { name: "PATCH /admin/support-policies/:id", method: "patch", path: "/support-policies/6", body: {} },
  { name: "GET /admin/sla-policies", method: "get", path: "/sla-policies" },
  { name: "PUT /admin/sla-policies/:priority/default", method: "put", path: "/sla-policies/HIGH/default", body: {} },
  { name: "GET /admin/audit-logs", method: "get", path: "/audit-logs" },
];

describe("quyền: chỉ Admin", () => {
  it.each(ENDPOINTS)("$name: không token 401; Customer và Agent 403 kể cả khi body sai; không gọi repository", async (endpoint) => {
    const anonymous = await send(endpoint.method, null, endpoint.path, endpoint.body);
    expect(anonymous.status).toBe(401);
    for (const who of [CUSTOMER, AGENT]) {
      const response = await send(endpoint.method, who, endpoint.path, endpoint.body);
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("FORBIDDEN");
    }
    expect(calls).toEqual([]);
  });
});

describe("users (#27 đến #29)", () => {
  it("GET: phân trang mặc định, lọc role và status, response không có trường nhạy cảm", async () => {
    const response = await send("get", ADMIN, "/users?role=AGENT&status=ACTIVE&page=2&pageSize=5");

    expect(response.status).toBe(200);
    expect(lastInput()).toEqual({ page: 2, pageSize: 5, role: "AGENT", status: "ACTIVE" });
    expect(response.body.data).toEqual([user]);
    expect(response.body.pagination).toEqual({ page: 2, pageSize: 5, total: 1 });
    expect(JSON.stringify(response.body)).not.toMatch(/password|authVersion/i);

    await send("get", ADMIN, "/users");
    expect(lastInput()).toEqual({ page: 1, pageSize: 20 });
  });

  it("GET: role, status hoặc tham số lạ sai thì 400", async () => {
    for (const query of ["?role=ROOT", "?status=DELETED", "?x=1", "?pageSize=101", "?page=0"]) {
      const response = await send("get", ADMIN, `/users${query}`);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("INVALID_REQUEST");
    }
    expect(calls).toEqual([]);
  });

  it("POST: 201, băm mật khẩu Argon2id trước khi gọi repository, chuẩn hóa email, không trả mật khẩu hay bản băm", async () => {
    const response = await send("post", ADMIN, "/users", {
      fullName: "  Agent Demo ",
      email: "  Agent@Example.TEST ",
      password: PASSWORD,
      role: "AGENT",
    });

    expect(response.status).toBe(201);
    expect(response.body.data).toEqual(user);
    const input = lastInput();
    expect(input).toMatchObject({ actorId: ADMIN, fullName: "Agent Demo", email: "agent@example.test", role: "AGENT", at: NOW });
    expect(String(input.passwordHash)).toMatch(/^\$argon2id\$/);
    expect(JSON.stringify(response.body)).not.toContain(PASSWORD);
    expect(JSON.stringify(response.body)).not.toContain("argon2");
  });

  it("POST: email trùng 409 DUPLICATE_VALUE", async () => {
    results.createUser = { kind: "DUPLICATE_EMAIL" };
    const response = await send("post", ADMIN, "/users", { fullName: "A", email: "a@example.test", password: PASSWORD, role: "AGENT" });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("DUPLICATE_VALUE");
  });

  it("POST: thiếu trường, mật khẩu ngắn, email sai, vai trò lạ, trường thừa thì 422 và không băm hay ghi", async () => {
    const valid = { fullName: "A", email: "a@example.test", password: PASSWORD, role: "AGENT" };
    const bodies = [
      {},
      { ...valid, password: "ngan" },
      { ...valid, email: "khong-phai-email" },
      { ...valid, role: "ROOT" },
      { ...valid, status: "INACTIVE" },
      { ...valid, fullName: "x".repeat(151) },
    ];
    for (const body of bodies) {
      const response = await send("post", ADMIN, "/users", body);
      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
      expect(JSON.stringify(response.body)).not.toContain(PASSWORD);
    }
    expect(calls).toEqual([]);
  });

  it("PATCH: nhận từng trường, 200 với tài khoản đã lưu", async () => {
    const response = await send("patch", ADMIN, "/users/17", { status: "INACTIVE" });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual(user);
    expect(lastInput()).toEqual({ actorId: ADMIN, userId: "17", changes: { status: "INACTIVE" }, at: NOW });
  });

  it("PATCH: body rỗng, email, mật khẩu hoặc trường lạ thì 422; ID sai 400", async () => {
    for (const body of [{}, { email: "x@example.test" }, { password: PASSWORD }, { status: "DELETED" }]) {
      expect((await send("patch", ADMIN, "/users/17", body)).status).toBe(422);
    }
    expect((await send("patch", ADMIN, "/users/abc", { status: "ACTIVE" })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it.each([
    ["NOT_FOUND", 404, "NOT_FOUND"],
    ["SELF_CHANGE", 409, "STATE_CONFLICT"],
    ["HAS_HISTORY", 409, "STATE_CONFLICT"],
  ])("PATCH: kết quả %s trả %i %s", async (kind, status, code) => {
    results.updateUser = { kind };
    const response = await send("patch", ADMIN, "/users/17", { role: "ADMIN" });
    expect(response.status).toBe(status);
    expect(response.body.error.code).toBe(code);
  });
});

describe("projects (#30 đến #32)", () => {
  const valid = { code: "PRJ-1", name: "Cổng báo cáo", customerId: "42", supportPolicyId: "6" };

  it("GET: lọc customerId, response ISO UTC và null", async () => {
    const response = await send("get", ADMIN, "/projects?customerId=42&page=1");

    expect(response.status).toBe(200);
    expect(lastInput()).toEqual({ page: 1, pageSize: 20, customerId: "42" });
    expect(response.body.data[0]).toEqual({
      id: "5",
      code: "PRJ-1",
      name: "Cổng báo cáo",
      customerId: "42",
      supportPolicyId: "6",
      completedAt: "2026-11-25T09:00:00.000Z",
      handedOverAt: null,
    });
    expect((await send("get", ADMIN, "/projects?customerId=0")).status).toBe(400);
  });

  it("POST: 201; ngày tùy chọn thiếu thì thành null, có thì thành Date", async () => {
    expect((await send("post", ADMIN, "/projects", valid)).status).toBe(201);
    expect(lastInput()).toMatchObject({ ...valid, completedAt: null, handedOverAt: null, actorId: ADMIN, at: NOW });

    await send("post", ADMIN, "/projects", { ...valid, completedAt: "2026-11-25T09:00:00.000Z", handedOverAt: null });
    expect(lastInput().completedAt).toEqual(new Date("2026-11-25T09:00:00.000Z"));
    expect(lastInput().handedOverAt).toBeNull();
  });

  it("POST: thời điểm sai định dạng, có offset hoặc ngoài phạm vi thì 422", async () => {
    for (const completedAt of ["2026-11-25", "2026-11-25T09:00:00+07:00", "not-a-date", "0001-01-01T00:00:00.000Z"]) {
      expect((await send("post", ADMIN, "/projects", { ...valid, completedAt })).status).toBe(422);
    }
    expect(calls).toEqual([]);
  });

  it("POST: thiếu trường, ID sai, trường thừa thì 422", async () => {
    for (const body of [{}, { ...valid, customerId: "abc" }, { ...valid, status: "ACTIVE" }, { ...valid, code: "" }]) {
      expect((await send("post", ADMIN, "/projects", body)).status).toBe(422);
    }
    expect(calls).toEqual([]);
  });

  it.each([
    [{ kind: "DUPLICATE_CODE" }, 409, "DUPLICATE_VALUE", undefined],
    [{ kind: "INVALID_CUSTOMER" }, 422, "VALIDATION_ERROR", "customerId"],
    [{ kind: "INVALID_SUPPORT_POLICY" }, 422, "VALIDATION_ERROR", "supportPolicyId"],
  ])("POST: kết quả %j trả %i %s", async (result, status, code, field) => {
    results.createProject = result;
    const response = await send("post", ADMIN, "/projects", valid);
    expect(response.status).toBe(status);
    expect(response.body.error.code).toBe(code);
    if (field) expect(response.body.error.details).toEqual([expect.objectContaining({ field })]);
  });

  it("PATCH: cho phép xóa ngày bằng null; không cho sửa code hoặc customerId", async () => {
    const response = await send("patch", ADMIN, "/projects/5", { completedAt: null, supportPolicyId: "7" });
    expect(response.status).toBe(200);
    expect(lastInput()).toEqual({ actorId: ADMIN, projectId: "5", changes: { completedAt: null, supportPolicyId: "7" }, at: NOW });

    for (const body of [{}, { code: "NEW" }, { customerId: "9" }]) {
      expect((await send("patch", ADMIN, "/projects/5", body)).status).toBe(422);
    }
  });

  it("PATCH: không tồn tại 404; chính sách không hợp lệ 422", async () => {
    results.updateProject = { kind: "NOT_FOUND" };
    expect((await send("patch", ADMIN, "/projects/5", { name: "Mới" })).status).toBe(404);
    results.updateProject = { kind: "INVALID_SUPPORT_POLICY" };
    expect((await send("patch", ADMIN, "/projects/5", { supportPolicyId: "7" })).status).toBe(422);
  });
});

describe("support policies (#33 đến #35)", () => {
  it("GET: lọc status; response đủ trường", async () => {
    const response = await send("get", ADMIN, "/support-policies?status=ACTIVE");
    expect(response.status).toBe(200);
    expect(lastInput()).toEqual({ page: 1, pageSize: 20, status: "ACTIVE" });
    expect(response.body.data[0]).toEqual(supportPolicy);
    expect((await send("get", ADMIN, "/support-policies?status=X")).status).toBe(400);
  });

  it("POST: 201; exclusions và warrantyDurationDays mặc định null", async () => {
    const response = await send("post", ADMIN, "/support-policies", { name: "Bảo trì", coverageScope: "Sửa lỗi." });
    expect(response.status).toBe(201);
    expect(lastInput()).toEqual({
      actorId: ADMIN,
      name: "Bảo trì",
      coverageScope: "Sửa lỗi.",
      exclusions: null,
      warrantyDurationDays: null,
      at: NOW,
    });
  });

  it("POST: số ngày không dương, không nguyên hoặc quá lớn, thiếu phạm vi, trường thừa thì 422", async () => {
    const valid = { name: "Bảo trì", coverageScope: "Sửa lỗi." };
    for (const body of [
      { ...valid, warrantyDurationDays: 0 },
      { ...valid, warrantyDurationDays: 1.5 },
      { ...valid, warrantyDurationDays: 36_501 },
      { name: "Bảo trì" },
      { ...valid, status: "INACTIVE" },
    ]) {
      expect((await send("post", ADMIN, "/support-policies", body)).status).toBe(422);
    }
    expect(calls).toEqual([]);
  });

  it("PATCH: cho phép đặt warrantyDurationDays và exclusions về null, đổi status", async () => {
    const response = await send("patch", ADMIN, "/support-policies/6", {
      warrantyDurationDays: null,
      exclusions: null,
      status: "INACTIVE",
    });
    expect(response.status).toBe(200);
    expect(lastInput().changes).toEqual({ warrantyDurationDays: null, exclusions: null, status: "INACTIVE" });
    expect((await send("patch", ADMIN, "/support-policies/6", {})).status).toBe(422);

    results.updateSupportPolicy = { kind: "NOT_FOUND" };
    expect((await send("patch", ADMIN, "/support-policies/6", { name: "X" })).status).toBe(404);
  });
});

describe("SLA policies (#36, #37)", () => {
  it("GET: lọc priority, status; không lọc thì để repository dùng mặc định (chỉ ACTIVE)", async () => {
    const response = await send("get", ADMIN, "/sla-policies?priority=HIGH&status=ACTIVE&page=1");
    expect(response.status).toBe(200);
    expect(lastInput()).toEqual({ page: 1, pageSize: 20, priority: "HIGH", status: "ACTIVE" });
    expect(response.body.data[0]).toEqual(slaPolicy);

    await send("get", ADMIN, "/sla-policies");
    expect(lastInput()).toEqual({ page: 1, pageSize: 20 });
    expect((await send("get", ADMIN, "/sla-policies?priority=NONE")).status).toBe(400);
  });

  it("PUT: 201 khi thiết lập lần đầu, 200 khi giữ hoặc thay", async () => {
    const body = { firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 };
    const first = await send("put", ADMIN, "/sla-policies/HIGH/default", body);
    expect(first.status).toBe(201);
    expect(first.body.data).toEqual(slaPolicy);
    expect(lastInput()).toEqual({ actorId: ADMIN, priority: "HIGH", ...body, at: NOW });

    results.putDefaultSlaPolicy = { created: false, record: slaPolicy };
    expect((await send("put", ADMIN, "/sla-policies/HIGH/default", body)).status).toBe(200);
  });

  it("PUT: số phút không hợp lệ thì 422; Priority sai thì 400; không gọi repository", async () => {
    const good = { firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 };
    for (const body of [
      {},
      { ...good, firstResponseTargetMinutes: 0 },
      { ...good, resolutionTargetMinutes: -1 },
      { ...good, resolutionTargetMinutes: 1.5 },
      { ...good, firstResponseTargetMinutes: "60" },
      { ...good, firstResponseTargetMinutes: 3_579_139_413 },
      { ...good, status: "INACTIVE" },
    ]) {
      const response = await send("put", ADMIN, "/sla-policies/HIGH/default", body);
      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
    }
    expect((await send("put", ADMIN, "/sla-policies/NONE/default", good)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("PUT: thiết lập đầu tiên đồng thời thua trả 409 STATE_CONFLICT", async () => {
    results.putDefaultSlaPolicy = new ConcurrentSlaPolicyError();
    const response = await send("put", ADMIN, "/sla-policies/LOW/default", {
      firstResponseTargetMinutes: 60,
      resolutionTargetMinutes: 480,
    });
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STATE_CONFLICT");
  });
});

describe("audit logs (#38)", () => {
  it("GET: lọc targetType, targetId, actorUserId; response chỉ có bản tóm tắt, không có before/after", async () => {
    const response = await send("get", ADMIN, "/audit-logs?targetType=USER&targetId=17&actorUserId=4&page=1");

    expect(response.status).toBe(200);
    expect(lastInput()).toEqual({ page: 1, pageSize: 20, targetType: "USER", targetId: "17", actorUserId: "4" });
    expect(response.body.data[0]).toEqual({
      id: "1",
      actorUserId: "4",
      action: "USER_CREATED",
      targetType: "USER",
      targetId: "17",
      createdAt: "2026-12-06T08:00:00.000Z",
    });
    expect(JSON.stringify(response.body)).not.toMatch(/beforeData|afterData/);
  });

  it("GET: actorUserId sai, tham số lạ, chuỗi quá dài thì 400", async () => {
    for (const query of ["?actorUserId=abc", "?foo=1", `?targetType=${"x".repeat(81)}`, `?targetId=${"1".repeat(65)}`]) {
      expect((await send("get", ADMIN, `/audit-logs${query}`)).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });
});
