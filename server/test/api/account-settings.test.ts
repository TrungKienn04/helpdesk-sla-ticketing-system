// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (route, middleware, limiter, validation,
// controller, service, error handler). Repository là bản giả trong bộ nhớ với phép ghi có điều kiện giống
// repository thật; Argon2 và JWT là thật. Chưa chạm MySQL: ca qua database thuộc test/db.
// Ca đồng thời ở đây chỉ chứng minh nhánh "ghi có điều kiện không khớp dòng nào", không chứng minh khóa của MySQL.
import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository, LoginRecord } from "../../src/modules/auth/auth.repository.js";
import { PASSWORD_FAILURE_LIMIT } from "../../src/shared/auth/auth-rate-limit.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { unusedDeps } from "../support/app-deps.js";
import { hashPassword, verifyPassword } from "../../src/shared/password.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const NOW = new Date("2026-12-06T12:00:00.000Z");
const CURRENT = "mat-khau-hien-tai-dung";
const WRONG = "MatKhauSai-Rieng-Tu-Qx7";
const NEW_A = "mat-khau-moi-so-mot-A";
const NEW_B = "mat-khau-moi-so-hai-B";
const VERSION = 7;

const ROLES = [
  ["1", "customer@example.test", "CUSTOMER"],
  ["2", "agent@example.test", "AGENT"],
  ["3", "admin@example.test", "ADMIN"],
] as const;

let hash: string;
let records: Map<string, LoginRecord>;
let calls: { credentials: string[]; updateName: number; changePassword: number };

beforeAll(async () => {
  hash = await hashPassword(CURRENT);
});

beforeEach(() => {
  const make = (overrides: Partial<LoginRecord> & Pick<LoginRecord, "id" | "email">): LoginRecord => ({
    fullName: "Người dùng test",
    passwordHash: hash,
    role: "CUSTOMER",
    status: "ACTIVE",
    authVersion: VERSION,
    ...overrides,
  });
  records = new Map(
    [
      make({ id: "1", email: "customer@example.test", role: "CUSTOMER" }),
      make({ id: "2", email: "agent@example.test", role: "AGENT" }),
      make({ id: "3", email: "admin@example.test", role: "ADMIN" }),
      make({ id: "4", email: "inactive@example.test", status: "INACTIVE" }),
    ].map((r) => [r.id, r]),
  );
  calls = { credentials: [], updateName: 0, changePassword: 0 };
});

// Bản giả có cùng ngữ nghĩa với updateMany của repository thật: chỉ ghi khi ACTIVE và đúng authVersion.
function fakeRepository(): AuthRepository {
  const profileOf = (id: string) => {
    const found = records.get(id);
    if (!found) return null;
    const { passwordHash: _omit, ...profile } = found;
    return profile;
  };
  return {
    findLoginRecordByEmail: async (email) => [...records.values()].find((r) => r.email === email) ?? null,
    findProfileById: async (id) => profileOf(id),
    findCredentialsById: async (id) => {
      calls.credentials.push(id);
      const found = records.get(id);
      return found ? { ...found } : null;
    },
    updateFullName: async ({ userId, authVersion, fullName }) => {
      calls.updateName += 1;
      const found = records.get(userId);
      if (!found || found.status !== "ACTIVE" || found.authVersion !== authVersion) return false;
      records.set(userId, { ...found, fullName, authVersion: found.authVersion + 1 });
      return true;
    },
    changePassword: async ({ userId, authVersion, passwordHash }) => {
      calls.changePassword += 1;
      const found = records.get(userId);
      if (!found || found.status !== "ACTIVE" || found.authVersion !== authVersion) return false;
      records.set(userId, { ...found, passwordHash, authVersion: found.authVersion + 1 });
      return true;
    },
    findAccount: async (id) => {
      const found = records.get(id);
      return found
        ? { id: found.id, role: found.role, status: found.status, authVersion: found.authVersion }
        : null;
    },
  };
}

// Mỗi app có limiter riêng nên bộ đếm không rò giữa các ca.
const appOn = (overrides: Partial<AuthRepository> = {}) =>
  createApp({ authConfig: config, authRepository: { ...fakeRepository(), ...overrides }, ...unusedDeps, now: () => NOW });
type TestApp = ReturnType<typeof appOn>;

const tokenFor = async (userId: string, authVersion = VERSION) =>
  `Bearer ${await signAccessToken({ userId, authVersion }, config, NOW)}`;
const patchMe = (app: TestApp, auth: string | null, body: unknown) => {
  const call = request(app).patch("/api/v1/auth/me");
  return (auth ? call.set("Authorization", auth) : call).send(body as object);
};
const changePassword = (app: TestApp, auth: string | null, body: unknown) => {
  const call = request(app).post("/api/v1/auth/change-password");
  return (auth ? call.set("Authorization", auth) : call).send(body as object);
};
const getMe = (app: TestApp, auth: string) => request(app).get("/api/v1/auth/me").set("Authorization", auth);
const login = (app: TestApp, email: string, password: string) =>
  request(app).post("/api/v1/auth/login").send({ email, password });

const expectInvalidToken = (response: request.Response) => {
  expect(response.status).toBe(401);
  expect(response.body.error.code).toBe("INVALID_TOKEN");
  expect(response.headers["www-authenticate"]).toBe("Bearer");
  expect(response.headers["cache-control"]).toBe("no-store");
};

describe("PATCH /api/v1/auth/me", () => {
  it.each(ROLES)(
    "tài khoản %s (%s, %s) đổi được fullName, tăng authVersion đúng một lần và vô hiệu token cũ",
    async (id, email, role) => {
      const app = appOn();
      const auth = await tokenFor(id);

      const response = await patchMe(app, auth, { fullName: "  Nguyễn Văn Mới  " });

      expect(response.status).toBe(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toEqual({ data: { id, fullName: "Nguyễn Văn Mới", email, role } });
      expect(records.get(id)).toMatchObject({ fullName: "Nguyễn Văn Mới", authVersion: VERSION + 1 });
      expect(calls.updateName).toBe(1);
      // Token cũ bị từ chối ở cả đọc lẫn ghi, và không có lần ghi thứ hai.
      expectInvalidToken(await getMe(app, auth));
      expectInvalidToken(await patchMe(app, auth, { fullName: "Tên khác" }));
      expect(calls.updateName).toBe(1);
      expect(records.get(id)!.fullName).toBe("Nguyễn Văn Mới");
    },
  );

  it("đăng nhập lại bằng mật khẩu hiện tại cho token mới đọc được tên mới", async () => {
    const app = appOn();
    expect((await patchMe(app, await tokenFor("1"), { fullName: "Tên Sau Đổi" })).status).toBe(200);
    expect(records.get("1")!.passwordHash).toBe(hash);

    const relogin = await login(app, "customer@example.test", CURRENT);

    expect(relogin.status).toBe(200);
    expect(relogin.body.data.user.fullName).toBe("Tên Sau Đổi");
    const fresh = `Bearer ${relogin.body.data.accessToken as string}`;
    const profile = await getMe(app, fresh);
    expect(profile.status).toBe(200);
    expect(profile.body.data.fullName).toBe("Tên Sau Đổi");
  });

  it.each(["email", "role", "status", "id", "authVersion", "passwordHash"])(
    "body có thêm trường %s trả 422 và không ghi gì",
    async (field) => {
      const before = { ...records.get("1")! };
      const response = await patchMe(appOn(), await tokenFor("1"), { fullName: "Tên mới", [field]: "ADMIN" });

      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
      expect(response.body.error.details).toEqual([{ field, message: expect.any(String) }]);
      expect(calls.updateName).toBe(0);
      expect(records.get("1")).toEqual(before);
    },
  );

  it.each([
    ["rỗng", { fullName: "" }],
    ["toàn khoảng trắng", { fullName: "   \t " }],
    ["dài 151 ký tự", { fullName: "a".repeat(151) }],
    ["không phải chuỗi", { fullName: 123 }],
    ["null", { fullName: null }],
    ["thiếu trường", {}],
  ])("fullName %s trả 422 tại trường fullName", async (_name, body) => {
    const response = await patchMe(appOn(), await tokenFor("1"), body);

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.body.error.details).toEqual([{ field: "fullName", message: expect.any(String) }]);
    expect(calls.updateName).toBe(0);
    expect(records.get("1")).toMatchObject({ fullName: "Người dùng test", authVersion: VERSION });
  });

  it("tên dài đúng 150 ký tự, tính theo code point, được chấp nhận", async () => {
    const name = "𝒳".repeat(150);
    const response = await patchMe(appOn(), await tokenFor("1"), { fullName: name });

    expect(response.status).toBe(200);
    expect(response.body.data.fullName).toBe(name);
  });

  it("thiếu token trả 401 AUTH_REQUIRED kèm WWW-Authenticate và no-store", async () => {
    const response = await patchMe(appOn(), null, { fullName: "Tên mới" });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("AUTH_REQUIRED");
    expect(response.headers["www-authenticate"]).toBe("Bearer");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(calls.updateName).toBe(0);
  });

  it("tài khoản INACTIVE bị chặn 401 INVALID_TOKEN, không ghi", async () => {
    const response = await patchMe(appOn(), await tokenFor("4"), { fullName: "Tên mới" });

    expectInvalidToken(response);
    expect(calls.updateName).toBe(0);
    expect(records.get("4")!.fullName).toBe("Người dùng test");
  });

  it("token mang authVersion cũ bị từ chối 401 INVALID_TOKEN", async () => {
    const response = await patchMe(appOn(), await tokenFor("1", VERSION - 1), { fullName: "Tên mới" });

    expectInvalidToken(response);
    expect(calls.updateName).toBe(0);
  });

  it("phiên bản đổi giữa middleware và lệnh ghi: ghi có điều kiện không khớp, trả 401 INVALID_TOKEN", async () => {
    const base = fakeRepository();
    const app = appOn({
      updateFullName: async (input) => {
        records.set("1", { ...records.get("1")!, authVersion: VERSION + 1 });
        return base.updateFullName(input);
      },
    });

    const response = await patchMe(app, await tokenFor("1"), { fullName: "Tên mới" });

    expectInvalidToken(response);
    // Phiên bản là của lần đổi chen vào, không bị lệnh ghi thất bại tăng thêm.
    expect(records.get("1")).toMatchObject({ fullName: "Người dùng test", authVersion: VERSION + 1 });
  });

  it("hai request đổi tên đồng thời: cùng phiên bản trước khi ghi, đúng một request thành công", async () => {
    const base = fakeRepository();
    // Cổng chờ: cả hai request đã qua xác thực ở cùng phiên bản rồi mới được ghi.
    const writes: number[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const app = appOn({
      updateFullName: async (input) => {
        writes.push(input.authVersion);
        if (writes.length === 2) release();
        await gate;
        return base.updateFullName(input);
      },
    });
    const auth = await tokenFor("1");

    const [first, second] = await Promise.all([
      patchMe(app, auth, { fullName: "Tên request A" }),
      patchMe(app, auth, { fullName: "Tên request B" }),
    ]);

    expect(writes).toEqual([VERSION, VERSION]);
    expect([first.status, second.status].sort()).toEqual([200, 401]);
    const [winner, loser] = first.status === 200 ? [first, second] : [second, first];
    const winnerName = first.status === 200 ? "Tên request A" : "Tên request B";
    expect(winner.body.data.fullName).toBe(winnerName);
    expectInvalidToken(loser);
    expect(records.get("1")).toMatchObject({ fullName: winnerName, authVersion: VERSION + 1 });
  });

  it("hồi quy: đổi tên rồi đổi mật khẩu bằng token cũ bị từ chối, không ghi hash", async () => {
    const app = appOn();
    const auth = await tokenFor("1");
    expect((await patchMe(app, auth, { fullName: "Tên Mới" })).status).toBe(200);

    expectInvalidToken(await changePassword(app, auth, { currentPassword: CURRENT, newPassword: NEW_A }));
    expect(calls.changePassword).toBe(0);
    expect(records.get("1")).toMatchObject({ passwordHash: hash, authVersion: VERSION + 1 });
  });
});

describe("POST /api/v1/auth/change-password", () => {
  it.each(ROLES)("tài khoản %s (%s, %s) đổi thành công, tăng authVersion đúng một lần", async (id, email) => {
    const app = appOn();
    const auth = await tokenFor(id);

    const response = await changePassword(app, auth, { currentPassword: CURRENT, newPassword: NEW_A });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({ data: { reauthenticationRequired: true } });
    expect(response.text).not.toMatch(/accessToken|argon2|passwordHash/);
    expect(response.text).not.toContain(NEW_A);
    const stored = records.get(id)!;
    expect(stored.authVersion).toBe(VERSION + 1);
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(NEW_A, stored.passwordHash)).toBe(true);
    expect(await verifyPassword(CURRENT, stored.passwordHash)).toBe(false);

    // Token cũ mất hiệu lực trên mọi endpoint cần xác thực.
    expectInvalidToken(await getMe(app, auth));
    expectInvalidToken(await patchMe(app, auth, { fullName: "Tên mới" }));
    expectInvalidToken(await changePassword(app, auth, { currentPassword: NEW_A, newPassword: NEW_B }));
    // Đăng nhập lại: mật khẩu cũ bị từ chối, mật khẩu mới được nhận và cấp token dùng được.
    expect((await login(app, email, CURRENT)).status).toBe(401);
    const relogin = await login(app, email, NEW_A);
    expect(relogin.status).toBe(200);
    const fresh = `Bearer ${relogin.body.data.accessToken}`;
    expect((await getMe(app, fresh)).status).toBe(200);
  });

  it("mật khẩu mới trùng mật khẩu hiện tại vẫn được nhận và vẫn tăng authVersion đúng một lần", async () => {
    const app = appOn();
    const auth = await tokenFor("1");

    const response = await changePassword(app, auth, { currentPassword: CURRENT, newPassword: CURRENT });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { reauthenticationRequired: true } });
    expect(records.get("1")!.authVersion).toBe(VERSION + 1);
    expect(records.get("1")!.passwordHash).not.toBe(hash);
    expectInvalidToken(await getMe(app, auth));
    expect((await login(app, "customer@example.test", CURRENT)).status).toBe(200);
  });

  it("mật khẩu hiện tại sai trả 422 tại currentPassword, không ghi, không lặp lại mật khẩu đã gửi", async () => {
    const response = await changePassword(appOn(), await tokenFor("1"), {
      currentPassword: WRONG,
      newPassword: NEW_A,
    });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.body.error.details).toEqual([{ field: "currentPassword", message: expect.any(String) }]);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.text).not.toContain(WRONG);
    expect(response.text).not.toContain(NEW_A);
    expect(calls.changePassword).toBe(0);
    expect(records.get("1")).toMatchObject({ passwordHash: hash, authVersion: VERSION });
  });

  it.each(["email", "role", "status", "authVersion", "fullName"])(
    "body có thêm trường %s trả 422, không đọc thông tin đăng nhập và không ghi",
    async (field) => {
      const before = { ...records.get("1")! };
      const response = await changePassword(appOn(), await tokenFor("1"), {
        currentPassword: CURRENT,
        newPassword: NEW_A,
        [field]: "ADMIN",
      });

      expect(response.status).toBe(422);
      expect(response.body.error.details).toEqual([{ field, message: expect.any(String) }]);
      expect(calls.credentials).toEqual([]);
      expect(records.get("1")).toEqual(before);
    },
  );

  it.each([
    ["mật khẩu mới ngắn hơn 12 ký tự", { currentPassword: CURRENT, newPassword: "ngan-qua" }, "newPassword"],
    ["mật khẩu mới dài hơn 128 ký tự", { currentPassword: CURRENT, newPassword: "x".repeat(129) }, "newPassword"],
    ["thiếu mật khẩu mới", { currentPassword: CURRENT }, "newPassword"],
    ["mật khẩu mới không phải chuỗi", { currentPassword: CURRENT, newPassword: 123456789012 }, "newPassword"],
    ["thiếu mật khẩu hiện tại", { newPassword: NEW_A }, "currentPassword"],
    ["mật khẩu hiện tại rỗng", { currentPassword: "", newPassword: NEW_A }, "currentPassword"],
    ["mật khẩu hiện tại dài hơn 128 ký tự", { currentPassword: "x".repeat(129), newPassword: NEW_A }, "currentPassword"],
  ])("%s trả 422, không đọc thông tin đăng nhập", async (_name, body, field) => {
    const response = await changePassword(appOn(), await tokenFor("1"), body);

    expect(response.status).toBe(422);
    expect(response.body.error.details).toEqual([{ field, message: expect.any(String) }]);
    expect(calls.credentials).toEqual([]);
    expect(records.get("1")).toMatchObject({ passwordHash: hash, authVersion: VERSION });
  });

  it("thiếu token trả 401 AUTH_REQUIRED kèm WWW-Authenticate và no-store", async () => {
    const response = await changePassword(appOn(), null, { currentPassword: CURRENT, newPassword: NEW_A });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("AUTH_REQUIRED");
    expect(response.headers["www-authenticate"]).toBe("Bearer");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(calls.credentials).toEqual([]);
  });

  it("tài khoản INACTIVE bị chặn 401 INVALID_TOKEN trước khi kiểm mật khẩu", async () => {
    const response = await changePassword(appOn(), await tokenFor("4"), {
      currentPassword: CURRENT,
      newPassword: NEW_A,
    });

    expectInvalidToken(response);
    expect(calls.credentials).toEqual([]);
    expect(records.get("4")!.authVersion).toBe(VERSION);
  });

  it("phiên bản đổi giữa middleware và lần đọc thông tin đăng nhập: 401 INVALID_TOKEN, không ghi", async () => {
    const base = fakeRepository();
    const app = appOn({
      findCredentialsById: async (id) => {
        const found = await base.findCredentialsById(id);
        return found && { ...found, authVersion: found.authVersion + 1 };
      },
    });

    const response = await changePassword(app, await tokenFor("1"), { currentPassword: CURRENT, newPassword: NEW_A });

    expectInvalidToken(response);
    expect(calls.changePassword).toBe(0);
  });

  it("tài khoản bị vô hiệu hóa sau lần đọc: ghi có điều kiện không khớp, trả 401 INVALID_TOKEN, không đổi hash", async () => {
    const base = fakeRepository();
    const app = appOn({
      changePassword: async (input) => {
        records.set("1", { ...records.get("1")!, status: "INACTIVE" });
        return base.changePassword(input);
      },
    });

    const response = await changePassword(app, await tokenFor("1"), { currentPassword: CURRENT, newPassword: NEW_A });

    expectInvalidToken(response);
    expect(records.get("1")).toMatchObject({ passwordHash: hash, authVersion: VERSION });
  });

  it("hai request đổi mật khẩu đồng thời: cùng xác minh một phiên bản, chỉ một request thành công", async () => {
    const base = fakeRepository();
    // Cổng chờ: cả hai request đã đọc và xác minh mật khẩu hiện tại ở cùng phiên bản rồi mới được ghi.
    const writes: number[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const app = appOn({
      changePassword: async (input) => {
        writes.push(input.authVersion);
        if (writes.length === 2) release();
        await gate;
        return base.changePassword(input);
      },
    });
    const auth = await tokenFor("1");

    const [first, second] = await Promise.all([
      changePassword(app, auth, { currentPassword: CURRENT, newPassword: NEW_A }),
      changePassword(app, auth, { currentPassword: CURRENT, newPassword: NEW_B }),
    ]);

    // Cả hai đều xác minh ở phiên bản VERSION trước khi ghi, nên chỉ nhánh count = 0 mới phân thắng thua.
    expect(writes).toEqual([VERSION, VERSION]);
    expect(calls.credentials).toEqual(["1", "1"]);
    const [winner, loser] = first.status === 200 ? [first, second] : [second, first];
    const winnerPassword = first.status === 200 ? NEW_A : NEW_B;
    const loserPassword = first.status === 200 ? NEW_B : NEW_A;
    expect([first.status, second.status].sort()).toEqual([200, 401]);
    expect(winner.body).toEqual({ data: { reauthenticationRequired: true } });
    expectInvalidToken(loser);
    const stored = records.get("1")!;
    expect(stored.authVersion).toBe(VERSION + 1);
    expect(await verifyPassword(winnerPassword, stored.passwordHash)).toBe(true);
    expect(await verifyPassword(loserPassword, stored.passwordHash)).toBe(false);
  });
});

describe("giới hạn thử đổi mật khẩu qua route", () => {
  it("sau 5 lần sai, lần thứ 6 (kể cả đúng) nhận 429 trước khi đọc thông tin đăng nhập", async () => {
    const app = appOn();
    const auth = await tokenFor("1");
    for (let i = 0; i < PASSWORD_FAILURE_LIMIT; i += 1) {
      const response = await changePassword(app, auth, { currentPassword: WRONG, newPassword: NEW_A });
      expect(response.status).toBe(422);
      expect(response.body.error.details).toEqual([{ field: "currentPassword", message: expect.any(String) }]);
    }
    expect(calls.credentials).toHaveLength(PASSWORD_FAILURE_LIMIT);

    const blocked = await changePassword(app, auth, { currentPassword: CURRENT, newPassword: NEW_A });

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(blocked.headers["cache-control"]).toBe("no-store");
    expect(calls.credentials).toHaveLength(PASSWORD_FAILURE_LIMIT);
    expect(records.get("1")).toMatchObject({ passwordHash: hash, authVersion: VERSION });
  });

  it("tính riêng theo tài khoản: tài khoản khác không bị chặn", async () => {
    const app = appOn();
    const customer = await tokenFor("1");
    for (let i = 0; i < PASSWORD_FAILURE_LIMIT; i += 1) {
      await changePassword(app, customer, { currentPassword: WRONG, newPassword: NEW_A });
    }

    expect((await changePassword(app, customer, { currentPassword: WRONG, newPassword: NEW_A })).status).toBe(429);
    expect(
      (await changePassword(app, await tokenFor("2"), { currentPassword: WRONG, newPassword: NEW_A })).status,
    ).toBe(422);
  });

  it("request sai validation hoặc chưa xác thực không bị tính vào hạn mức", async () => {
    const app = appOn();
    const auth = await tokenFor("1");
    for (let i = 0; i < 2 * PASSWORD_FAILURE_LIMIT; i += 1) {
      expect(
        (await changePassword(app, auth, { currentPassword: WRONG, newPassword: "ngan" })).status,
      ).toBe(422);
      expect((await changePassword(app, null, { currentPassword: WRONG, newPassword: NEW_A })).status).toBe(401);
    }
    expect(calls.credentials).toEqual([]);

    expect((await changePassword(app, auth, { currentPassword: WRONG, newPassword: NEW_A })).status).toBe(422);
  });

  it("lần đổi thành công không tiêu hao lượt sai", async () => {
    const app = appOn();
    const auth = await tokenFor("1");
    for (let i = 0; i < PASSWORD_FAILURE_LIMIT - 1; i += 1) {
      await changePassword(app, auth, { currentPassword: WRONG, newPassword: NEW_A });
    }

    expect((await changePassword(app, auth, { currentPassword: CURRENT, newPassword: NEW_A })).status).toBe(200);
    // Token cũ mất hiệu lực nên dùng token mới theo phiên bản mới để thử tiếp.
    const next = await tokenFor("1", VERSION + 1);
    expect((await changePassword(app, next, { currentPassword: WRONG, newPassword: NEW_B })).status).toBe(422);
  });
});
