// Mức kiểm: API trong tiến trình (supertest + createApp thật) chạy trên MySQL thật, đích helpdesk_test.
// Mỗi ca chạy trong một transaction luôn bị hủy: fixture, repository của app và lệnh UPDATE trực tiếp
// cùng dùng một tx client, nên không có dòng nào được commit. Argon2 và JWT là thật.
// Chưa kiểm: npm start, UI, tài khoản seed demo.
import { randomUUID } from "node:crypto";

import { decodeJwt } from "jose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { Prisma, PrismaClient } from "../../src/generated/prisma/client.js";
import { createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { hashPassword } from "../../src/shared/password.js";
import { unusedDeps } from "../support/app-deps.js";
import { connectTestDatabase, inRollback } from "./helpers.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const PASSWORD = "mat-khau-demo-gia";
const WRONG = "MatKhauSai-Rieng-Tu-Qx7";
const EMAIL_PREFIX = "auth-api-";

let client: PrismaClient;
let passwordHash: string;
let usersBefore: number;

beforeAll(async () => {
  ({ client } = await connectTestDatabase());
  passwordHash = await hashPassword(PASSWORD);
  usersBefore = await client.user.count();
});

afterAll(async () => {
  try {
    // Đối chiếu: transaction đã hủy hết, không còn user của file này và tổng số user không đổi.
    expect(await client.user.count({ where: { email: { startsWith: EMAIL_PREFIX } } })).toBe(0);
    expect(await client.user.count()).toBe(usersBefore);
  } finally {
    await client?.$disconnect();
  }
});

type Role = "CUSTOMER" | "AGENT" | "ADMIN";

async function createAccount(tx: Prisma.TransactionClient, role: Role, status: "ACTIVE" | "INACTIVE" = "ACTIVE") {
  const user = await tx.user.create({
    data: {
      fullName: `Auth API ${role}`,
      email: `${EMAIL_PREFIX}${role.toLowerCase()}-${randomUUID()}@example.test`,
      passwordHash,
      role,
      status,
    },
  });
  return { id: String(user.id), email: user.email, role };
}

// App của test dùng tx làm kết nối của repository, nên mọi lần đọc của app thấy fixture chưa commit.
function appOn(tx: Prisma.TransactionClient) {
  return createApp({
    authConfig: config,
    authRepository: createAuthRepository(tx),
    ...unusedDeps,
  });
}

const login = (app: ReturnType<typeof appOn>, email: string, password: string) =>
  request(app).post("/api/v1/auth/login").send({ email, password });
const me = (app: ReturnType<typeof appOn>, token: string) =>
  request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${token}`);

describe("auth API trên MySQL thật", () => {
  it.each(["CUSTOMER", "AGENT", "ADMIN"] as const)("login và /me cho %s", async (role) => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, role);
      const app = appOn(tx);

      const result = await login(app, account.email, PASSWORD);
      expect(result.status).toBe(200);
      expect(result.body.data.user).toEqual({
        id: account.id,
        fullName: `Auth API ${role}`,
        email: account.email,
        role,
      });
      expect(decodeJwt(result.body.data.accessToken).sub).toBe(account.id);

      const profile = await me(app, result.body.data.accessToken);
      expect(profile.status).toBe(200);
      expect(profile.headers["cache-control"]).toBe("no-store");
      expect(profile.body.data).toEqual(result.body.data.user);
    });
  });

  it("tăng auth_version trong DB: token mới mang version mới, token cũ bị INVALID_TOKEN", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "CUSTOMER");
      const app = appOn(tx);

      const before = await login(app, account.email, PASSWORD);
      expect(decodeJwt(before.body.data.accessToken).authVersion).toBe(0);
      expect((await me(app, before.body.data.accessToken)).status).toBe(200);

      await tx.user.update({ where: { id: BigInt(account.id) }, data: { authVersion: { increment: 1 } } });

      const stale = await me(app, before.body.data.accessToken);
      expect(stale.status).toBe(401);
      expect(stale.body.error.code).toBe("INVALID_TOKEN");

      const after = await login(app, account.email, PASSWORD);
      expect(decodeJwt(after.body.data.accessToken).authVersion).toBe(1);
      expect((await me(app, after.body.data.accessToken)).status).toBe(200);
    });
  });

  it("tài khoản INACTIVE: login bị từ chối và token cấp trước đó bị INVALID_TOKEN", async () => {
    await inRollback(client, async (tx) => {
      const active = await createAccount(tx, "AGENT");
      const inactive = await createAccount(tx, "CUSTOMER", "INACTIVE");
      const app = appOn(tx);

      const token = (await login(app, active.email, PASSWORD)).body.data.accessToken as string;
      await tx.user.update({ where: { id: BigInt(active.id) }, data: { status: "INACTIVE" } });

      for (const email of [active.email, inactive.email]) {
        const response = await login(app, email, PASSWORD);
        expect(response.status).toBe(401);
        expect(response.body.error.code).toBe("INVALID_CREDENTIALS");
      }
      const stale = await me(app, token);
      expect(stale.status).toBe(401);
      expect(stale.body.error.code).toBe("INVALID_TOKEN");
    });
  });

  it("email viết hoa hoặc có khoảng trắng tìm đúng bản ghi", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "CUSTOMER");
      const app = appOn(tx);

      for (const variant of [account.email.toUpperCase(), `  ${account.email}\t`]) {
        const response = await login(app, variant, PASSWORD);
        expect(response.status).toBe(200);
        expect(response.body.data.user.id).toBe(account.id);
        expect(response.body.data.user.email).toBe(account.email);
      }
    });
  });

  it("mật khẩu sai, email lạ và tài khoản INACTIVE cho cùng status, mã lỗi và thông báo", async () => {
    await inRollback(client, async (tx) => {
      const active = await createAccount(tx, "CUSTOMER");
      const inactive = await createAccount(tx, "CUSTOMER", "INACTIVE");
      const app = appOn(tx);

      const responses = [
        await login(app, active.email, WRONG),
        await login(app, `${EMAIL_PREFIX}khong-co-${randomUUID()}@example.test`, PASSWORD),
        await login(app, inactive.email, PASSWORD),
      ];

      const shapes = responses.map(({ status, body }) => {
        const { requestId: _requestId, ...error } = body.error;
        return { status, error };
      });
      expect(shapes[0]).toEqual({
        status: 401,
        error: { code: "INVALID_CREDENTIALS", message: expect.any(String) },
      });
      expect(shapes[1]).toEqual(shapes[0]);
      expect(shapes[2]).toEqual(shapes[0]);
    });
  });
});
