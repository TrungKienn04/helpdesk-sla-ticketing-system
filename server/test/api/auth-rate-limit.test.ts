// Mức kiểm: API trong tiến trình bằng supertest. Hàm tra tài khoản và bước kiểm mật khẩu (thay cho Argon2)
// là mock đếm số lần gọi. Bộ đếm của limiter là bộ nhớ thật của express-rate-limit.
// Chưa kiểm route đăng nhập hay đổi mật khẩu thật, và chưa chạm MySQL.
import express, { type RequestHandler } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { readAuthConfig } from "../../src/config/auth-env.js";
import {
  createChangePasswordLimiter,
  createLoginFailureLimiter,
  createLoginIpLimiter,
  LIMIT_WINDOW_MS,
  markPasswordFailed,
} from "../../src/shared/auth/auth-rate-limit.js";
import { type AuthAccount, createAuthenticate } from "../../src/shared/auth/authenticate.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { emailSchema } from "../../src/shared/email.js";
import { errorHandler } from "../../src/shared/error-handler.js";
import { AppError } from "../../src/shared/errors.js";
import { existingPasswordSchema, newPasswordSchema } from "../../src/shared/password-policy.js";
import { assignRequestId } from "../../src/shared/request-id.js";
import { validateBody } from "../../src/shared/validate.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const NOW = new Date("2026-12-06T12:00:00.000Z");
const CORRECT = "mat-khau-hien-tai-dung";
const WRONG = "MatKhauSai-Rieng-Tu-Qx7";
const NEW_PASSWORD = "mat-khau-moi-du-dai";

const accounts = new Map<string, AuthAccount>([
  ["1", { id: "1", role: "CUSTOMER", status: "ACTIVE", authVersion: 0 }],
  ["2", { id: "2", role: "AGENT", status: "ACTIVE", authVersion: 0 }],
]);
const authenticate = createAuthenticate({
  config,
  findAccount: async (id) => accounts.get(id) ?? null,
  now: () => NOW,
});
const tokenFor = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Thay cho bước Argon2: đếm số lần được gọi và chờ để dựng ca đồng thời.
function passwordCheck(delayMs: number) {
  const calls = vi.fn();
  const handler = (field: "currentPassword" | "password", failure: () => AppError): RequestHandler =>
    async (req, res, next) => {
      calls();
      if (delayMs > 0) await sleep(delayMs);
      if (req.body[field] !== CORRECT) {
        markPasswordFailed(res);
        next(failure());
        return;
      }
      res.json({ data: { ok: true } });
    };
  return { calls, handler };
}

function changePasswordApp(delayMs = 0, limiter: RequestHandler[] = [createChangePasswordLimiter()]) {
  const check = passwordCheck(delayMs);
  const instance = express();
  instance.use(assignRequestId);
  instance.use(express.json());
  instance.post(
    "/change-password",
    authenticate,
    validateBody(z.strictObject({ currentPassword: existingPasswordSchema, newPassword: newPasswordSchema })),
    ...limiter,
    check.handler(
      "currentPassword",
      () =>
        new AppError(422, "VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [
          { field: "currentPassword", message: "Mật khẩu hiện tại không đúng." },
        ]),
    ),
  );
  instance.use(errorHandler);
  return { app: instance, calls: check.calls };
}

function loginApp(options: { withValidation?: boolean } = {}) {
  const check = passwordCheck(0);
  const instance = express();
  instance.use(assignRequestId);
  instance.use(express.json());
  instance.post(
    "/login",
    createLoginIpLimiter(),
    ...(options.withValidation === false
      ? []
      : [validateBody(z.strictObject({ email: emailSchema, password: existingPasswordSchema }))]),
    createLoginFailureLimiter(),
    check.handler("password", () => new AppError(401, "INVALID_CREDENTIALS", "Email hoặc mật khẩu không đúng.")),
  );
  instance.use(errorHandler);
  return { app: instance, calls: check.calls };
}

const change = (app: express.Express, auth: string, currentPassword: string, newPassword = NEW_PASSWORD) =>
  request(app).post("/change-password").set("Authorization", auth).send({ currentPassword, newPassword });
const login = (app: express.Express, email: string, password: string) =>
  request(app).post("/login").send({ email, password });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("limiter đổi mật khẩu", () => {
  it("5 lần sai rồi lần kế tiếp nhận 429 có Retry-After, bước kiểm mật khẩu không chạy thêm", async () => {
    const { app, calls } = changePasswordApp();
    const auth = await tokenFor("1");
    for (let i = 0; i < 5; i += 1) {
      const response = await change(app, auth, WRONG);
      expect(response.status).toBe(422);
      expect(response.body.error.details).toEqual([{ field: "currentPassword", message: expect.any(String) }]);
    }
    expect(calls).toHaveBeenCalledTimes(5);

    // Ngay cả khi lần thứ 6 gửi đúng mật khẩu, nó vẫn bị chặn trước khi băm.
    const blocked = await change(app, auth, CORRECT);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatchObject({ code: "RATE_LIMITED", requestId: expect.any(String) });
    const retryAfter = Number(blocked.headers["retry-after"]);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(LIMIT_WINDOW_MS / 1000);
    expect(calls).toHaveBeenCalledTimes(5);

    expect((await change(app, auth, CORRECT)).status).toBe(429);
    expect(calls).toHaveBeenCalledTimes(5);
  });

  it("lần thành công trả lại lượt", async () => {
    const { app, calls } = changePasswordApp();
    const auth = await tokenFor("1");
    for (let i = 0; i < 4; i += 1) expect((await change(app, auth, WRONG)).status).toBe(422);
    expect((await change(app, auth, CORRECT)).status).toBe(200);
    await sleep(30);

    // Sau lần đúng, hạn mức vẫn là 4 lần sai: còn đúng một lần sai nữa rồi mới bị chặn.
    expect((await change(app, auth, WRONG)).status).toBe(422);
    expect((await change(app, auth, WRONG)).status).toBe(429);
    expect(calls).toHaveBeenCalledTimes(6);
  });

  it("tính riêng theo tài khoản", async () => {
    const { app } = changePasswordApp();
    const first = await tokenFor("1");
    const second = await tokenFor("2");
    for (let i = 0; i < 5; i += 1) await change(app, first, WRONG);
    expect((await change(app, first, WRONG)).status).toBe(429);
    expect((await change(app, second, WRONG)).status).toBe(422);
  });

  it("request vi phạm validation không bị tính và không chạm bước kiểm mật khẩu", async () => {
    const { app, calls } = changePasswordApp();
    const auth = await tokenFor("1");
    for (let i = 0; i < 10; i += 1) {
      const response = await change(app, auth, WRONG, "ngan");
      expect(response.status).toBe(422);
      expect(response.body.error.details).toEqual([{ field: "newPassword", message: expect.any(String) }]);
    }
    expect(calls).not.toHaveBeenCalled();
    expect((await change(app, auth, WRONG)).status).toBe(422);
  });

  it("request chưa xác thực bị chặn 401 trước limiter, không tiêu hao hạn mức của ai", async () => {
    const { app, calls } = changePasswordApp();
    for (let i = 0; i < 8; i += 1) {
      const response = await request(app)
        .post("/change-password")
        .send({ currentPassword: WRONG, newPassword: NEW_PASSWORD });
      expect(response.status).toBe(401);
    }
    const forged = await request(app)
      .post("/change-password")
      .set("Authorization", "Bearer khong-phai-token")
      .send({ currentPassword: WRONG, newPassword: NEW_PASSWORD });
    expect(forged.status).toBe(401);
    expect(calls).not.toHaveBeenCalled();
    expect((await change(app, await tokenFor("1"), WRONG)).status).toBe(422);
  });

  it("limiter đặt sai chỗ (thiếu authenticate) báo lỗi 500, không dùng IP thay thế", async () => {
    const check = passwordCheck(0);
    const instance = express();
    instance.use(assignRequestId);
    instance.use(express.json());
    instance.post("/change-password", createChangePasswordLimiter(), check.handler("currentPassword", () => new AppError(422, "VALIDATION_ERROR", "x")));
    instance.use(errorHandler);

    const response = await request(instance).post("/change-password").send({ currentPassword: WRONG });
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    expect(check.calls).not.toHaveBeenCalled();
  });

  it("request đồng thời: chỉ 5 request được vào bước kiểm mật khẩu, các request còn lại nhận 429", async () => {
    const { app, calls } = changePasswordApp(60);
    const auth = await tokenFor("1");
    const responses = await Promise.all(Array.from({ length: 8 }, () => change(app, auth, WRONG)));
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([422, 422, 422, 422, 422, 429, 429, 429]);
    expect(calls).toHaveBeenCalledTimes(5);
  });

  it("request đồng thời thành công trả lại lượt sau khi phản hồi xong", async () => {
    const { app, calls } = changePasswordApp(30);
    const auth = await tokenFor("1");
    const batch = () => Promise.all(Array.from({ length: 5 }, () => change(app, auth, CORRECT)));
    expect((await batch()).map((response) => response.status)).toEqual([200, 200, 200, 200, 200]);
    await sleep(40);
    expect((await batch()).map((response) => response.status)).toEqual([200, 200, 200, 200, 200]);
    expect(calls).toHaveBeenCalledTimes(10);
  });

  it("response không lặp lại mật khẩu hiện tại hay mật khẩu mới đã gửi", async () => {
    const { app } = changePasswordApp();
    const auth = await tokenFor("1");
    const response = await change(app, auth, WRONG, NEW_PASSWORD);
    expect(response.status).toBe(422);
    expect(response.text).not.toContain(WRONG);
    expect(response.text).not.toContain(NEW_PASSWORD);
    const blockedAfter = await (async () => {
      for (let i = 0; i < 4; i += 1) await change(app, auth, WRONG);
      return change(app, auth, WRONG);
    })();
    expect(blockedAfter.status).toBe(429);
    expect(blockedAfter.text).not.toContain(WRONG);
  });

  it("hết cửa sổ 15 phút thì được thử lại", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const { app } = changePasswordApp();
    const auth = await tokenFor("1");
    for (let i = 0; i < 5; i += 1) await change(app, auth, WRONG);
    expect((await change(app, auth, WRONG)).status).toBe(429);

    vi.setSystemTime(new Date(NOW.getTime() + LIMIT_WINDOW_MS + 1000));
    expect((await change(app, auth, WRONG)).status).toBe(422);
  });
});

describe("limiter đăng nhập", () => {
  it("5 lần sai theo IP + email rồi lần kế tiếp nhận 429 trước bước kiểm mật khẩu", async () => {
    const { app, calls } = loginApp();
    for (let i = 0; i < 5; i += 1) {
      const response = await login(app, "customer@example.test", WRONG);
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("INVALID_CREDENTIALS");
    }
    const blocked = await login(app, "customer@example.test", CORRECT);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(calls).toHaveBeenCalledTimes(5);
  });

  it("lần đăng nhập đúng trả lại lượt", async () => {
    const { app } = loginApp();
    for (let i = 0; i < 4; i += 1) await login(app, "customer@example.test", WRONG);
    expect((await login(app, "customer@example.test", CORRECT)).status).toBe(200);
    await sleep(30);
    expect((await login(app, "customer@example.test", WRONG)).status).toBe(401);
    expect((await login(app, "customer@example.test", WRONG)).status).toBe(429);
  });

  it("email khác cùng IP không bị ảnh hưởng, email viết hoa hoặc có khoảng trắng dùng chung hạn mức", async () => {
    const { app } = loginApp();
    const variants = ["customer@example.test", "  CUSTOMER@Example.TEST ", "Customer@example.test", "customer@example.test", " customer@example.test"];
    for (const email of variants) expect((await login(app, email, WRONG)).status).toBe(401);
    expect((await login(app, "CUSTOMER@EXAMPLE.TEST", WRONG)).status).toBe(429);
    expect((await login(app, "agent@example.test", WRONG)).status).toBe(401);
  });

  it("giới hạn 50 request mỗi IP, kể cả request thành công", async () => {
    const { app, calls } = loginApp();
    for (let i = 0; i < 50; i += 1) {
      const response = await login(app, `user${i}@example.test`, CORRECT);
      expect(response.status).toBe(200);
    }
    const blocked = await login(app, "user-moi@example.test", CORRECT);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
    expect(calls).toHaveBeenCalledTimes(50);
  });

  it("limiter IP đứng trước validation: body sai cũng bị tính và bị chặn", async () => {
    const { app, calls } = loginApp();
    for (let i = 0; i < 50; i += 1) {
      const response = await request(app).post("/login").send({ email: "khong-hop-le", password: "" });
      expect(response.status).toBe(422);
    }
    const blocked = await request(app).post("/login").send({ email: "khong-hop-le", password: "" });
    expect(blocked.status).toBe(429);
    expect(calls).not.toHaveBeenCalled();
  });

  it("limiter theo email báo lỗi 500 khi body chưa có email đã kiểm (thiếu validateBody)", async () => {
    const { app, calls } = loginApp({ withValidation: false });
    const response = await request(app).post("/login").send({ password: WRONG });
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    expect(calls).not.toHaveBeenCalled();
  });
});
