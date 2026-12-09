// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (route, limiter, validation, error handler).
// Repository là bản giả trong bộ nhớ có đếm số lần gọi; Argon2 và JWT là thật.
// Chưa chạm MySQL thật: ca qua database thuộc test/db và cần duyệt riêng.
import { decodeJwt } from "jose";
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository, LoginRecord } from "../../src/modules/auth/auth.repository.js";
import { LOGIN_IP_LIMIT, PASSWORD_FAILURE_LIMIT } from "../../src/shared/auth/auth-rate-limit.js";
import { hashPassword } from "../../src/shared/password.js";
import { unusedDeps } from "../support/app-deps.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
  JWT_ACCESS_TTL_SECONDS: "900",
});
const NOW = new Date("2026-12-06T12:00:00.000Z");
const PASSWORD = "mat-khau-demo-gia";
const WRONG = "MatKhauSai-Rieng-Tu-Qx7";
const EMAIL = "customer@example.test";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let hash: string;
let records: Map<string, LoginRecord>;
let calls: { byEmail: string[]; profile: string[]; account: string[] };

beforeAll(async () => {
  hash = await hashPassword(PASSWORD);
});

function record(overrides: Partial<LoginRecord> & Pick<LoginRecord, "id" | "email">): LoginRecord {
  return {
    fullName: "Người dùng test",
    passwordHash: hash,
    role: "CUSTOMER",
    status: "ACTIVE",
    authVersion: 0,
    ...overrides,
  };
}

beforeEach(() => {
  records = new Map(
    [
      record({ id: "1", email: EMAIL, authVersion: 7 }),
      record({ id: "2", email: "agent@example.test", role: "AGENT" }),
      record({ id: "3", email: "admin@example.test", role: "ADMIN" }),
      record({ id: "4", email: "inactive@example.test", status: "INACTIVE" }),
      record({ id: "5", email: "other@example.test" }),
    ].map((r) => [r.email, r]),
  );
  calls = { byEmail: [], profile: [], account: [] };
});

function repository(): AuthRepository {
  const byId = (id: string) => [...records.values()].find((r) => r.id === id) ?? null;
  return {
    findLoginRecordByEmail: async (email) => {
      calls.byEmail.push(email);
      return records.get(email) ?? null;
    },
    findProfileById: async (id) => {
      calls.profile.push(id);
      const { passwordHash: _omit, ...profile } = byId(id) ?? ({} as LoginRecord);
      return byId(id) ? profile : null;
    },
    findAccount: async (id) => {
      calls.account.push(id);
      const found = byId(id);
      return found && { id: found.id, role: found.role, status: found.status, authVersion: found.authVersion };
    },
    findCredentialsById: async () => null,
    updateFullName: async () => false,
    changePassword: async () => false,
  };
}

// Mỗi app có limiter riêng nên bộ đếm không rò giữa các ca.
const app = () => createApp({ authConfig: config, authRepository: repository(), ...unusedDeps, now: () => NOW });
const login = (instance: ReturnType<typeof app>, email: string, password: string) =>
  request(instance).post("/api/v1/auth/login").send({ email, password });

describe("POST /api/v1/auth/login", () => {
  it.each([
    ["customer@example.test", "CUSTOMER", "1"],
    ["agent@example.test", "AGENT", "2"],
    ["admin@example.test", "ADMIN", "3"],
  ])("đăng nhập thành công cho %s", async (email, role, id) => {
    const response = await login(app(), email, PASSWORD);

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      data: {
        accessToken: expect.any(String),
        tokenType: "Bearer",
        expiresIn: 900,
        user: { id, fullName: "Người dùng test", email, role },
      },
    });
    expect(JSON.stringify(response.body)).not.toMatch(/passwordHash|argon2|authVersion/);
  });

  it("token mang authVersion của đúng bản ghi đã xác minh mật khẩu và chỉ đọc bản ghi một lần", async () => {
    const response = await login(app(), EMAIL, PASSWORD);

    const claims = decodeJwt(response.body.data.accessToken);
    expect(claims.sub).toBe("1");
    expect(claims.authVersion).toBe(7);
    expect(claims.iss).toBe("helpdesk-api");
    expect(claims.aud).toBe("helpdesk-client");
    expect(claims.exp).toBe(Math.floor(NOW.getTime() / 1000) + 900);
    expect(calls.byEmail).toEqual([EMAIL]);
    expect(calls.profile).toEqual([]);
    expect(calls.account).toEqual([]);
  });

  it("chuẩn hóa email trước khi tra cứu", async () => {
    const response = await login(app(), "  Customer@Example.TEST ", PASSWORD);

    expect(response.status).toBe(200);
    expect(calls.byEmail).toEqual([EMAIL]);
  });

  it("mật khẩu sai, email lạ và tài khoản INACTIVE (mật khẩu đúng) cho cùng status, mã lỗi và thông báo", async () => {
    const instance = app();
    const wrongPassword = await login(instance, EMAIL, WRONG);
    const unknownEmail = await login(instance, "khong-co@example.test", PASSWORD);
    const inactive = await login(instance, "inactive@example.test", PASSWORD);

    for (const response of [wrongPassword, unknownEmail, inactive]) {
      expect(response.status).toBe(401);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.headers["www-authenticate"]).toBeUndefined();
      expect(response.body.error.requestId).toMatch(UUID);
    }
    const { requestId: _a, ...first } = wrongPassword.body.error;
    const { requestId: _b, ...second } = unknownEmail.body.error;
    const { requestId: _c, ...third } = inactive.body.error;
    expect(first.code).toBe("INVALID_CREDENTIALS");
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(JSON.stringify([first, second, third])).not.toContain(WRONG);
  });

  it.each([
    ["thiếu mật khẩu", { email: EMAIL }],
    ["thiếu email", { password: PASSWORD }],
    ["email sai định dạng", { email: "khong-phai-email", password: PASSWORD }],
    ["mật khẩu rỗng", { email: EMAIL, password: "" }],
    ["trường ngoài hợp đồng", { email: EMAIL, password: PASSWORD, role: "ADMIN" }],
    ["email không phải chuỗi", { email: 1, password: PASSWORD }],
  ])("%s trả 422 VALIDATION_ERROR và không tra cứu tài khoản", async (_name, body) => {
    const response = await request(app()).post("/api/v1/auth/login").send(body);

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.body.error.details.length).toBeGreaterThan(0);
    expect(JSON.stringify(response.body)).not.toContain(PASSWORD);
    expect(calls.byEmail).toEqual([]);
  });

  it("JSON hỏng trả 400 INVALID_REQUEST trước limiter IP", async () => {
    const response = await request(app())
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send('{"email":');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(calls.byEmail).toEqual([]);
  });
});

describe("giới hạn đăng nhập", () => {
  const VARIANTS = [
    "customer@example.test",
    "Customer@Example.test",
    "CUSTOMER@EXAMPLE.TEST",
    " customer@example.test ",
    "\tCustomer@example.test",
  ];

  it("các biến thể viết hoa và khoảng trắng của cùng email dùng chung bộ đếm lần sai", async () => {
    expect(VARIANTS).toHaveLength(PASSWORD_FAILURE_LIMIT);
    const instance = app();

    for (const variant of VARIANTS) {
      expect((await login(instance, variant, WRONG)).status).toBe(401);
    }

    for (const variant of [...VARIANTS, EMAIL]) {
      const blocked = await login(instance, variant, PASSWORD);
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe("RATE_LIMITED");
      expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    }
    // Chỉ 5 lần sai đầu đến được bước tra cứu và Argon2; các lần bị chặn thì không.
    expect(calls.byEmail).toEqual(Array(PASSWORD_FAILURE_LIMIT).fill(EMAIL));
  });

  it("email khác cùng IP vẫn đăng nhập được khi một email đã bị chặn", async () => {
    const instance = app();
    for (let i = 0; i < PASSWORD_FAILURE_LIMIT; i += 1) await login(instance, EMAIL, WRONG);

    expect((await login(instance, EMAIL, PASSWORD)).status).toBe(429);
    expect((await login(instance, "other@example.test", PASSWORD)).status).toBe(200);
  });

  it("đăng nhập đúng không tiêu hao lượt sai", async () => {
    const instance = app();
    for (let i = 0; i < PASSWORD_FAILURE_LIMIT - 1; i += 1) await login(instance, EMAIL, WRONG);

    for (let i = 0; i < 3; i += 1) expect((await login(instance, EMAIL, PASSWORD)).status).toBe(200);
    expect((await login(instance, EMAIL, WRONG)).status).toBe(401);
  });

  it("email không tồn tại và tài khoản INACTIVE cũng bị tính lần sai", async () => {
    const instance = app();
    for (let i = 0; i < PASSWORD_FAILURE_LIMIT; i += 1) await login(instance, "inactive@example.test", PASSWORD);

    expect((await login(instance, "inactive@example.test", PASSWORD)).status).toBe(429);
    expect(calls.byEmail).toHaveLength(PASSWORD_FAILURE_LIMIT);
  });

  it("limiter IP đứng trước validation: body sai cũng tốn lượt rồi bị chặn 429", async () => {
    const instance = app();

    for (let i = 0; i < LOGIN_IP_LIMIT; i += 1) {
      expect((await request(instance).post("/api/v1/auth/login").send({})).status).toBe(422);
    }
    const blocked = await login(instance, EMAIL, PASSWORD);

    expect(blocked.status).toBe(429);
    expect(calls.byEmail).toEqual([]);
  });
});

describe("GET /api/v1/auth/me", () => {
  const tokenOf = async (email = EMAIL, instance = app()) =>
    `Bearer ${(await login(instance, email, PASSWORD)).body.data.accessToken}`;

  it.each([
    ["customer@example.test", "CUSTOMER"],
    ["agent@example.test", "AGENT"],
    ["admin@example.test", "ADMIN"],
  ])("trả đúng User cho %s, không kèm trường nhạy cảm", async (email, role) => {
    const instance = app();
    const response = await request(instance).get("/api/v1/auth/me").set("Authorization", await tokenOf(email, instance));

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      data: { id: records.get(email)!.id, fullName: "Người dùng test", email, role },
    });
  });

  it("thiếu token trả 401 AUTH_REQUIRED kèm WWW-Authenticate", async () => {
    const response = await request(app()).get("/api/v1/auth/me");

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("AUTH_REQUIRED");
    expect(response.headers["www-authenticate"]).toBe("Bearer");
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it.each([
    ["rác", "Bearer khong-phai-jwt"],
    ["sai scheme", "Basic abc"],
  ])("token %s bị từ chối", async (_name, header) => {
    const response = await request(app()).get("/api/v1/auth/me").set("Authorization", header);

    expect(response.status).toBe(401);
    expect(["AUTH_REQUIRED", "INVALID_TOKEN"]).toContain(response.body.error.code);
  });

  it("token đã hết hạn trả INVALID_TOKEN", async () => {
    const instance = app();
    const header = await tokenOf(EMAIL, instance);
    const later = createApp({
      authConfig: config,
      authRepository: repository(),
      ...unusedDeps,
      now: () => new Date(NOW.getTime() + 901_000),
    });

    const response = await request(later).get("/api/v1/auth/me").set("Authorization", header);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("INVALID_TOKEN");
  });

  it("authVersion đổi sau khi cấp token thì token cũ bị từ chối", async () => {
    const instance = app();
    const header = await tokenOf(EMAIL, instance);
    records.set(EMAIL, { ...records.get(EMAIL)!, authVersion: 8 });

    const response = await request(instance).get("/api/v1/auth/me").set("Authorization", header);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("INVALID_TOKEN");
  });

  it("tài khoản bị vô hiệu hóa sau khi cấp token thì token bị từ chối", async () => {
    const instance = app();
    const header = await tokenOf(EMAIL, instance);
    records.set(EMAIL, { ...records.get(EMAIL)!, status: "INACTIVE" });

    const response = await request(instance).get("/api/v1/auth/me").set("Authorization", header);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("INVALID_TOKEN");
  });

  it("vai trò lấy từ bản ghi hiện tại, không từ token", async () => {
    const instance = app();
    const header = await tokenOf(EMAIL, instance);
    records.set(EMAIL, { ...records.get(EMAIL)!, role: "ADMIN" });

    const response = await request(instance).get("/api/v1/auth/me").set("Authorization", header);

    expect(response.body.data.role).toBe("ADMIN");
  });

  it("đổi trạng thái hoặc phiên bản giữa hai lần đọc bị bắt ở lần đọc profile", async () => {
    const instance = createApp({
      authConfig: config,
      authRepository: {
        ...repository(),
        // Lần đọc của middleware thấy tài khoản hợp lệ; lần đọc profile thấy phiên bản đã đổi.
        findProfileById: async (id) => {
          const { passwordHash: _omit, ...profile } = records.get(EMAIL)!;
          return id === "1" ? { ...profile, authVersion: profile.authVersion + 1 } : null;
        },
      },
      ...unusedDeps,
      now: () => NOW,
    });
    const header = await tokenOf(EMAIL, app());

    const response = await request(instance).get("/api/v1/auth/me").set("Authorization", header);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("INVALID_TOKEN");
  });
});
