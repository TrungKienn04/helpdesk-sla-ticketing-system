// Mức kiểm: API trong tiến trình bằng supertest, hàm tra tài khoản là mock.
// Chưa kiểm tra cứu MySQL thật hay route đăng nhập thật (thuộc nhóm nối route).
import { SignJWT } from "jose";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { readAuthConfig } from "../../src/config/auth-env.js";
import {
  type AuthAccount,
  createAuthenticate,
  getAuth,
  requireRole,
} from "../../src/shared/auth/authenticate.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { errorHandler } from "../../src/shared/error-handler.js";
import { assignRequestId } from "../../src/shared/request-id.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const NOW = new Date("2026-12-06T12:00:00.000Z");

const accounts = new Map<string, AuthAccount>();
const findAccount = vi.fn(async (userId: string) => accounts.get(userId) ?? null);

function app() {
  const instance = express();
  instance.use(assignRequestId);
  const authenticate = createAuthenticate({ config, findAccount, now: () => NOW });
  instance.get("/me", authenticate, (_req, res) => {
    res.json({ data: getAuth(res) });
  });
  instance.get("/admin", authenticate, requireRole("ADMIN"), (_req, res) => {
    res.json({ data: "ok" });
  });
  instance.get("/staff", authenticate, requireRole("ADMIN", "AGENT"), (_req, res) => {
    res.json({ data: "ok" });
  });
  instance.get("/no-auth-role", requireRole("ADMIN"), (_req, res) => {
    res.json({ data: "khong-duoc-toi-day" });
  });
  instance.use(errorHandler);
  return instance;
}

const bearer = (token: string) => `Bearer ${token}`;
const tokenFor = (userId: string, authVersion: number) => signAccessToken({ userId, authVersion }, config, NOW);

beforeEach(() => {
  accounts.clear();
  accounts.set("1", { id: "1", role: "ADMIN", status: "ACTIVE", authVersion: 0 });
  accounts.set("2", { id: "2", role: "AGENT", status: "ACTIVE", authVersion: 3 });
  accounts.set("3", { id: "3", role: "CUSTOMER", status: "ACTIVE", authVersion: 0 });
  accounts.set("4", { id: "4", role: "AGENT", status: "INACTIVE", authVersion: 0 });
  findAccount.mockClear();
});

describe("authenticate", () => {
  it("cho qua token hợp lệ, danh tính lấy từ tài khoản hiện tại", async () => {
    const response = await request(app()).get("/me").set("Authorization", bearer(await tokenFor("2", 3)));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { userId: "2", role: "AGENT" } });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it.each([
    ["thiếu header", undefined],
    ["header rỗng", ""],
    ["scheme khác Bearer", "Basic dXNlcjpwYXNz"],
    ["Bearer không có token", "Bearer "],
    ["Bearer có hai phần", "Bearer abc def"],
    ["token không có scheme", "abc.def.ghi"],
  ])("%s trả 401 AUTH_REQUIRED", async (_label, header) => {
    const req = request(app()).get("/me");
    const response = await (header === undefined ? req : req.set("Authorization", header));
    expect(response.status).toBe(401);
    expect(response.body.error).toMatchObject({ code: "AUTH_REQUIRED", requestId: expect.any(String) });
    expect(response.headers["www-authenticate"]).toBe("Bearer");
    expect(findAccount).not.toHaveBeenCalled();
  });

  it("chấp nhận scheme Bearer không phân biệt hoa thường", async () => {
    const response = await request(app())
      .get("/me")
      .set("Authorization", `bearer ${await tokenFor("1", 0)}`);
    expect(response.status).toBe(200);
  });

  it("token sai chữ ký, hỏng hoặc hết hạn trả 401 INVALID_TOKEN", async () => {
    const expired = await signAccessToken({ userId: "1", authVersion: 0 }, config, new Date(NOW.getTime() - 3601_000));
    const forged = await new SignJWT({ authVersion: 0 })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("1")
      .setIssuer(config.issuer)
      .setAudience(config.audience)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("khoa-gia-mao-".padEnd(40, "g")));
    for (const token of ["khong-phai-token", expired, forged]) {
      const response = await request(app()).get("/me").set("Authorization", bearer(token));
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("INVALID_TOKEN");
      expect(response.headers["www-authenticate"]).toBe("Bearer");
    }
    expect(findAccount).not.toHaveBeenCalled();
  });

  it("token thiếu hoặc sai kiểu authVersion trả 401 INVALID_TOKEN", async () => {
    const make = (payload: Record<string, unknown>) =>
      new SignJWT(payload)
        .setProtectedHeader({ alg: "HS256" })
        .setSubject("1")
        .setIssuer(config.issuer)
        .setAudience(config.audience)
        .setIssuedAt(Math.floor(NOW.getTime() / 1000))
        .setExpirationTime(Math.floor(NOW.getTime() / 1000) + 3600)
        .sign(config.secret);
    for (const payload of [{}, { authVersion: "0" }, { authVersion: null }, { authVersion: -1 }, { authVersion: 0.5 }]) {
      const response = await request(app())
        .get("/me")
        .set("Authorization", bearer(await make(payload)));
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("INVALID_TOKEN");
    }
    expect(findAccount).not.toHaveBeenCalled();
  });

  it("token cũ lệch authVersion trả 401 INVALID_TOKEN, cả khi tài khoản đã tăng hoặc lùi phiên bản", async () => {
    const old = await tokenFor("2", 3);
    accounts.set("2", { id: "2", role: "AGENT", status: "ACTIVE", authVersion: 4 });
    let response = await request(app()).get("/me").set("Authorization", bearer(old));
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("INVALID_TOKEN");

    accounts.set("2", { id: "2", role: "AGENT", status: "ACTIVE", authVersion: 2 });
    response = await request(app()).get("/me").set("Authorization", bearer(old));
    expect(response.status).toBe(401);

    response = await request(app())
      .get("/me")
      .set("Authorization", bearer(await tokenFor("2", 2)));
    expect(response.status).toBe(200);
  });

  it("tài khoản INACTIVE hoặc không còn tồn tại trả 401 INVALID_TOKEN", async () => {
    for (const id of ["4", "999"]) {
      const response = await request(app())
        .get("/me")
        .set("Authorization", bearer(await tokenFor(id, 0)));
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("INVALID_TOKEN");
      expect(response.headers["www-authenticate"]).toBe("Bearer");
    }
  });

  it("tài khoản bị vô hiệu hóa sau khi cấp token thì token bị từ chối", async () => {
    const token = await tokenFor("3", 0);
    expect((await request(app()).get("/me").set("Authorization", bearer(token))).status).toBe(200);
    accounts.set("3", { id: "3", role: "CUSTOMER", status: "INACTIVE", authVersion: 0 });
    expect((await request(app()).get("/me").set("Authorization", bearer(token))).status).toBe(401);
  });

  it("dùng vai trò hiện tại trong DB, không phải vai trò lúc cấp token", async () => {
    const token = await tokenFor("3", 0);
    expect((await request(app()).get("/admin").set("Authorization", bearer(token))).status).toBe(403);
    accounts.set("3", { id: "3", role: "ADMIN", status: "ACTIVE", authVersion: 0 });
    expect((await request(app()).get("/admin").set("Authorization", bearer(token))).status).toBe(200);
    accounts.set("3", { id: "3", role: "CUSTOMER", status: "ACTIVE", authVersion: 0 });
    expect((await request(app()).get("/admin").set("Authorization", bearer(token))).status).toBe(403);
  });

  it("lỗi tra cứu DB trả 500 INTERNAL_ERROR, không biến thành 401", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    findAccount.mockRejectedValueOnce(new Error("mat ket noi"));
    const response = await request(app())
      .get("/me")
      .set("Authorization", bearer(await tokenFor("1", 0)));
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    expect(response.headers["www-authenticate"]).toBeUndefined();
    vi.restoreAllMocks();
  });
});

describe("requireRole", () => {
  it("cho qua đúng vai trò và từ chối vai trò khác bằng 403 FORBIDDEN", async () => {
    const admin = bearer(await tokenFor("1", 0));
    const agent = bearer(await tokenFor("2", 3));
    const customer = bearer(await tokenFor("3", 0));

    expect((await request(app()).get("/admin").set("Authorization", admin)).status).toBe(200);
    for (const header of [agent, customer]) {
      const response = await request(app()).get("/admin").set("Authorization", header);
      expect(response.status).toBe(403);
      expect(response.body.error).toMatchObject({ code: "FORBIDDEN", requestId: expect.any(String) });
    }

    expect((await request(app()).get("/staff").set("Authorization", agent)).status).toBe(200);
    expect((await request(app()).get("/staff").set("Authorization", customer)).status).toBe(403);
  });

  it("không có token thì chặn ở authenticate (401), không phải 403", async () => {
    const response = await request(app()).get("/admin");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("AUTH_REQUIRED");
  });

  it("gắn không sau authenticate thì trả 500 thay vì cho qua", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await request(app()).get("/no-auth-role");
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    vi.restoreAllMocks();
  });
});
