// Mức kiểm: API trong tiến trình (supertest + createApp thật) chạy trên MySQL thật, đích helpdesk_test.
// Mỗi ca chạy trong một transaction luôn bị hủy: fixture, repository của app và lệnh đọc trực tiếp
// cùng dùng một tx client, nên không có dòng nào được commit. Argon2 và JWT là thật.
// Giới hạn: mọi request của một ca dùng chung MỘT connection. Ca "đồng thời" chỉ chứng minh nhánh cập nhật
// có điều kiện trả count = 0 khi hai request đã xác minh cùng phiên bản; nó chưa chứng minh hai connection
// tranh khóa dòng trên MySQL. Phép thử hai connection cần duyệt riêng.
// Chưa kiểm: npm start, UI, tài khoản seed demo.
import { randomUUID } from "node:crypto";

import { decodeJwt } from "jose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { Prisma, PrismaClient } from "../../src/generated/prisma/client.js";
import { type AuthRepository, createAuthRepository } from "../../src/modules/auth/auth.repository.js";
import { hashPassword, verifyPassword } from "../../src/shared/password.js";
import { unusedDeps } from "../support/app-deps.js";
import { connectTestDatabase, inRollback } from "./helpers.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const CURRENT = "mat-khau-hien-tai-dung";
const WRONG = "MatKhauSai-Rieng-Tu-Qx7";
const NEW_A = "mat-khau-moi-so-mot-A";
const NEW_B = "mat-khau-moi-so-hai-B";
const EMAIL_PREFIX = "account-settings-";

let client: PrismaClient;
let passwordHash: string;
let usersBefore: number;

beforeAll(async () => {
  ({ client } = await connectTestDatabase());
  passwordHash = await hashPassword(CURRENT);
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
      fullName: `Account Settings ${role}`,
      email: `${EMAIL_PREFIX}${role.toLowerCase()}-${randomUUID()}@example.test`,
      passwordHash,
      role,
      status,
    },
  });
  return { id: String(user.id), email: user.email, role };
}

const appOn = (tx: Prisma.TransactionClient, overrides: Partial<AuthRepository> = {}) =>
  createApp({ authConfig: config, authRepository: { ...createAuthRepository(tx), ...overrides }, ...unusedDeps });
type TestApp = ReturnType<typeof appOn>;

const login = (app: TestApp, email: string, password: string) =>
  request(app).post("/api/v1/auth/login").send({ email, password });
const me = (app: TestApp, token: string) =>
  request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${token}`);
const patchMe = (app: TestApp, token: string, body: object) =>
  request(app).patch("/api/v1/auth/me").set("Authorization", `Bearer ${token}`).send(body);
const changePassword = (app: TestApp, token: string, body: object) =>
  request(app).post("/api/v1/auth/change-password").set("Authorization", `Bearer ${token}`).send(body);

async function loginToken(app: TestApp, email: string, password = CURRENT) {
  const response = await login(app, email, password);
  expect(response.status).toBe(200);
  return response.body.data.accessToken as string;
}

const row = (tx: Prisma.TransactionClient, id: string) =>
  tx.user.findUniqueOrThrow({ where: { id: BigInt(id) } });

const expectInvalidToken = (response: request.Response) => {
  expect(response.status).toBe(401);
  expect(response.body.error.code).toBe("INVALID_TOKEN");
  expect(response.headers["www-authenticate"]).toBe("Bearer");
  expect(response.headers["cache-control"]).toBe("no-store");
};

describe("PATCH /auth/me trên MySQL thật", () => {
  it.each(["CUSTOMER", "AGENT", "ADMIN"] as const)(
    "%s đổi fullName, tăng auth_version một lần, token cũ bị từ chối, đăng nhập lại cho token mới đọc được tên mới",
    async (role) => {
      await inRollback(client, async (tx) => {
        const account = await createAccount(tx, role);
        const app = appOn(tx);
        const token = await loginToken(app, account.email);
        expect(decodeJwt(token).authVersion).toBe(0);

        const response = await patchMe(app, token, { fullName: "  Tên Mới Được Trim  " });

        expect(response.status).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.body.data).toEqual({
          id: account.id,
          fullName: "Tên Mới Được Trim",
          email: account.email,
          role,
        });
        expect(response.body.data.accessToken).toBeUndefined();
        const stored = await row(tx, account.id);
        expect(stored.fullName).toBe("Tên Mới Được Trim");
        expect(stored.authVersion).toBe(1);
        // Hash mật khẩu giữ nguyên: đổi tên không đụng tới mật khẩu.
        expect(stored.passwordHash).toBe(passwordHash);

        // Token cũ bị từ chối ở cả đọc lẫn ghi, và lần ghi bị từ chối không tăng phiên bản.
        expectInvalidToken(await me(app, token));
        expectInvalidToken(await patchMe(app, token, { fullName: "Tên Khác" }));
        const afterRejected = await row(tx, account.id);
        expect(afterRejected).toMatchObject({ fullName: "Tên Mới Được Trim", authVersion: 1, passwordHash });

        // Đăng nhập lại bằng mật khẩu hiện tại cho token mang phiên bản mới và đọc được tên mới.
        const relogin = await login(app, account.email, CURRENT);
        expect(relogin.status).toBe(200);
        expect(relogin.body.data.user.fullName).toBe("Tên Mới Được Trim");
        const newToken = relogin.body.data.accessToken as string;
        expect(decodeJwt(newToken).authVersion).toBe(1);
        const profile = await me(app, newToken);
        expect(profile.status).toBe(200);
        expect(profile.body.data.fullName).toBe("Tên Mới Được Trim");
      });
    },
  );

  it("body cố sửa email hoặc role bị từ chối và dữ liệu không đổi", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "CUSTOMER");
      const app = appOn(tx);
      const token = await loginToken(app, account.email);

      for (const extra of [{ email: "khac@example.test" }, { role: "ADMIN" }, { status: "INACTIVE" }]) {
        const response = await patchMe(app, token, { fullName: "Tên Mới", ...extra });
        expect(response.status).toBe(422);
        expect(response.body.error.code).toBe("VALIDATION_ERROR");
      }
      const stored = await row(tx, account.id);
      expect(stored).toMatchObject({
        fullName: "Account Settings CUSTOMER",
        email: account.email,
        role: "CUSTOMER",
        status: "ACTIVE",
        authVersion: 0,
        passwordHash,
      });
    });
  });

  it("tên 150 ký tự được lưu, tên 151 ký tự bị 422 và không ghi gì", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "AGENT");
      const app = appOn(tx);
      const token = await loginToken(app, account.email);

      // Tên sai bị từ chối trước khi ghi nên token vẫn dùng được cho ca hợp lệ ngay sau đó.
      expect((await patchMe(app, token, { fullName: "é".repeat(151) })).status).toBe(422);
      expect((await patchMe(app, token, { fullName: "   " })).status).toBe(422);
      expect(await row(tx, account.id)).toMatchObject({ fullName: "Account Settings AGENT", authVersion: 0 });

      const ok = await patchMe(app, token, { fullName: "é".repeat(150) });
      expect(ok.status).toBe(200);
      expect(await row(tx, account.id)).toMatchObject({ fullName: "é".repeat(150), authVersion: 1 });
    });
  });

  it("tài khoản bị vô hiệu hóa sau khi đăng nhập: 401 INVALID_TOKEN, tên và auth_version không đổi", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "CUSTOMER");
      const app = appOn(tx);
      const token = await loginToken(app, account.email);
      await tx.user.update({ where: { id: BigInt(account.id) }, data: { status: "INACTIVE" } });

      expectInvalidToken(await patchMe(app, token, { fullName: "Tên Mới" }));
      expect(await row(tx, account.id)).toMatchObject({ fullName: "Account Settings CUSTOMER", authVersion: 0 });
    });
  });

  it("phiên bản đổi giữa middleware và lệnh ghi: ghi có điều kiện không khớp, 401, tên không đổi", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "CUSTOMER");
      const real = createAuthRepository(tx);
      const app = appOn(tx, {
        updateFullName: async (input) => {
          await tx.user.update({ where: { id: BigInt(account.id) }, data: { authVersion: { increment: 1 } } });
          return real.updateFullName(input);
        },
      });
      const token = await loginToken(app, account.email);

      expectInvalidToken(await patchMe(app, token, { fullName: "Tên Mới" }));
      // Phiên bản chỉ tăng do lần đổi chen vào, không do lệnh ghi thất bại.
      expect(await row(tx, account.id)).toMatchObject({ fullName: "Account Settings CUSTOMER", authVersion: 1 });
    });
  });

  it("hai request đổi tên đồng thời (một connection): cùng phiên bản trước khi ghi, đúng một request thành công", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "CUSTOMER");
      const real = createAuthRepository(tx);
      // Cổng chờ: cả hai request đã qua xác thực ở cùng phiên bản rồi mới được ghi.
      const writes: number[] = [];
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const app = appOn(tx, {
        updateFullName: async (input) => {
          writes.push(input.authVersion);
          if (writes.length === 2) release();
          await gate;
          return real.updateFullName(input);
        },
      });
      const token = await loginToken(app, account.email);

      const [first, second] = await Promise.all([
        patchMe(app, token, { fullName: "Tên request A" }),
        patchMe(app, token, { fullName: "Tên request B" }),
      ]);

      expect(writes).toEqual([0, 0]);
      expect([first.status, second.status].sort()).toEqual([200, 401]);
      const [winner, loser] = first.status === 200 ? [first, second] : [second, first];
      const winnerName = first.status === 200 ? "Tên request A" : "Tên request B";
      expect(winner.body.data.fullName).toBe(winnerName);
      expectInvalidToken(loser);
      expect(await row(tx, account.id)).toMatchObject({ fullName: winnerName, authVersion: 1, passwordHash });
    });
  });

  it("hồi quy: đổi tên rồi đổi mật khẩu bằng token cũ bị từ chối, hash không đổi", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "CUSTOMER");
      const app = appOn(tx);
      const token = await loginToken(app, account.email);
      expect((await patchMe(app, token, { fullName: "Tên Mới" })).status).toBe(200);

      expectInvalidToken(await changePassword(app, token, { currentPassword: CURRENT, newPassword: NEW_A }));
      expect(await row(tx, account.id)).toMatchObject({ passwordHash, authVersion: 1 });
    });
  });
});

describe("POST /auth/change-password trên MySQL thật", () => {
  it.each(["CUSTOMER", "AGENT", "ADMIN"] as const)(
    "%s đổi mật khẩu: tăng auth_version một lần, token cũ mất hiệu lực, đăng nhập bằng mật khẩu mới",
    async (role) => {
      await inRollback(client, async (tx) => {
        const account = await createAccount(tx, role);
        const app = appOn(tx);
        const oldToken = await loginToken(app, account.email);
        expect(decodeJwt(oldToken).authVersion).toBe(0);

        const response = await changePassword(app, oldToken, { currentPassword: CURRENT, newPassword: NEW_A });

        expect(response.status).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.body).toEqual({ data: { reauthenticationRequired: true } });
        const stored = await row(tx, account.id);
        expect(stored.authVersion).toBe(1);
        expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
        expect(await verifyPassword(NEW_A, stored.passwordHash)).toBe(true);
        expect(await verifyPassword(CURRENT, stored.passwordHash)).toBe(false);

        expectInvalidToken(await me(app, oldToken));
        expect((await login(app, account.email, CURRENT)).status).toBe(401);
        const newToken = await loginToken(app, account.email, NEW_A);
        expect(decodeJwt(newToken).authVersion).toBe(1);
        expect((await me(app, newToken)).status).toBe(200);
      });
    },
  );

  it("mật khẩu mới trùng mật khẩu hiện tại vẫn thành công và tăng auth_version đúng một lần", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "CUSTOMER");
      const app = appOn(tx);
      const token = await loginToken(app, account.email);

      const response = await changePassword(app, token, { currentPassword: CURRENT, newPassword: CURRENT });

      expect(response.status).toBe(200);
      const stored = await row(tx, account.id);
      expect(stored.authVersion).toBe(1);
      expect(stored.passwordHash).not.toBe(passwordHash);
      expect(await verifyPassword(CURRENT, stored.passwordHash)).toBe(true);
    });
  });

  it("mật khẩu hiện tại sai: 422 tại currentPassword, hash và auth_version không đổi", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "CUSTOMER");
      const app = appOn(tx);
      const token = await loginToken(app, account.email);

      const response = await changePassword(app, token, { currentPassword: WRONG, newPassword: NEW_A });

      expect(response.status).toBe(422);
      expect(response.body.error.details).toEqual([{ field: "currentPassword", message: expect.any(String) }]);
      expect(response.text).not.toContain(WRONG);
      expect(await row(tx, account.id)).toMatchObject({ passwordHash, authVersion: 0 });
    });
  });

  it("body cố sửa email hoặc role bị từ chối và dữ liệu không đổi", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "AGENT");
      const app = appOn(tx);
      const token = await loginToken(app, account.email);

      for (const extra of [{ email: "khac@example.test" }, { role: "ADMIN" }]) {
        const response = await changePassword(app, token, { currentPassword: CURRENT, newPassword: NEW_A, ...extra });
        expect(response.status).toBe(422);
      }
      expect(await row(tx, account.id)).toMatchObject({
        email: account.email,
        role: "AGENT",
        passwordHash,
        authVersion: 0,
      });
    });
  });

  it("tài khoản bị vô hiệu hóa sau khi đăng nhập: 401 INVALID_TOKEN và hash không đổi", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "CUSTOMER");
      const app = appOn(tx);
      const token = await loginToken(app, account.email);
      await tx.user.update({ where: { id: BigInt(account.id) }, data: { status: "INACTIVE" } });

      expectInvalidToken(await changePassword(app, token, { currentPassword: CURRENT, newPassword: NEW_A }));
      expect(await row(tx, account.id)).toMatchObject({ passwordHash, authVersion: 0, status: "INACTIVE" });
    });
  });

  it("hai request đồng thời (một connection): cùng xác minh một phiên bản, chỉ một request thành công", async () => {
    await inRollback(client, async (tx) => {
      const account = await createAccount(tx, "CUSTOMER");
      const real = createAuthRepository(tx);
      // Cổng chờ: cả hai request đã xác minh mật khẩu hiện tại ở cùng phiên bản rồi mới được ghi.
      const writes: number[] = [];
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const app = appOn(tx, {
        changePassword: async (input) => {
          writes.push(input.authVersion);
          if (writes.length === 2) release();
          await gate;
          return real.changePassword(input);
        },
      });
      const token = await loginToken(app, account.email);

      const [first, second] = await Promise.all([
        changePassword(app, token, { currentPassword: CURRENT, newPassword: NEW_A }),
        changePassword(app, token, { currentPassword: CURRENT, newPassword: NEW_B }),
      ]);

      expect(writes).toEqual([0, 0]);
      expect([first.status, second.status].sort()).toEqual([200, 401]);
      const [winner, loser] = first.status === 200 ? [first, second] : [second, first];
      const winnerPassword = first.status === 200 ? NEW_A : NEW_B;
      const loserPassword = first.status === 200 ? NEW_B : NEW_A;
      expect(winner.body).toEqual({ data: { reauthenticationRequired: true } });
      expectInvalidToken(loser);
      const stored = await row(tx, account.id);
      expect(stored.authVersion).toBe(1);
      expect(await verifyPassword(winnerPassword, stored.passwordHash)).toBe(true);
      expect(await verifyPassword(loserPassword, stored.passwordHash)).toBe(false);
    });
  });
});
